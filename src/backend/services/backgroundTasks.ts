import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { deserialize, serialize } from 'node:v8'
import type { FastifyRequest } from 'fastify'
import { getSessionHash } from '../lib/auth.js'
import { getSessionImpersonatorId, type AppDatabase } from '../lib/database.js'
import type { AuthenticatedUser } from '../types.js'
import { realtimeService } from './realtimeService.js'

type TaskKind = 'planning-today' | 'planning-all' | 'maintenance' | 'booking-session' | 'email-test' | 'password-reset-email' | 'password-recovery'
type TaskScope = { userId: number; actorUserId: number }
interface TaskResult {
  type: 'success' | 'warning' | 'error'
  message: string
  status?: number
  developerMessage?: string
}

interface TaskRow extends TaskScope {
  id: number
  kind: TaskKind
  locationId: number | null
  status: 'queued' | 'running' | 'finished'
  resultJson: string | null
}

interface TaskInputRow extends TaskRow {
  payload: Buffer
}

const TASK_COLUMNS = 'id, user_id AS userId, actor_user_id AS actorUserId, kind, location_id AS locationId, status, result_json AS resultJson'
const TASK_RETENTION_MS = 7 * 24 * 60 * 60 * 1000
const MAX_CONCURRENT_TASKS = 3

export const prefersBackgroundTask = (request: FastifyRequest) =>
  String(request.headers.prefer ?? '').split(',').some(value => value.trim().toLowerCase() === 'respond-async')

export const getBackgroundTaskScope = (database: AppDatabase, request: FastifyRequest, user: AuthenticatedUser): TaskScope => {
  const sessionHash = getSessionHash(request)
  const actorUserId = user.isImpersonating && sessionHash
    ? getSessionImpersonatorId(database, sessionHash)
    : null
  return { userId: user.id, actorUserId: actorUserId ?? user.id }
}

const publicTask = (row: TaskRow) => ({
  id: row.id,
  kind: row.kind,
  locationId: row.locationId,
  status: row.status,
  result: row.resultJson ? JSON.parse(row.resultJson) as TaskResult : null
})

export class BackgroundTasks {
  private readonly handlers = new Map<TaskKind, (input: unknown, scope: TaskScope) => Promise<TaskResult>>()
  private readonly active = new Set<Promise<void>>()
  private scheduled = false
  private stopped = true

  constructor(private readonly database: AppDatabase, private readonly key: Buffer) {}

  register<Input>(kind: TaskKind, handler: (input: Input, scope: TaskScope) => Promise<TaskResult>) {
    // Inputs have already been validated by the corresponding route before being encrypted.
    this.handlers.set(kind, (input, scope) => handler(input as Input, scope))
  }

  start() {
    this.stopped = false
    // Never replay an external write whose result could have been lost during a process restart.
    this.database.prepare(`
      UPDATE background_tasks SET status = 'finished', finished_at = ?, payload = NULL, result_json = ?
      WHERE status = 'running'
    `).run(new Date().toISOString(), JSON.stringify({
      type: 'error',
      status: 503,
      message: 'Le serveur a redémarré pendant cette action. Vérifie son résultat avant de la relancer.'
    }))
    this.cleanup()
    this.schedule()
  }

  async close() {
    this.stopped = true
    await Promise.allSettled(this.active)
  }

  private cleanup() {
    const cutoff = new Date(Date.now() - TASK_RETENTION_MS).toISOString()
    this.database.prepare('DELETE FROM background_tasks WHERE finished_at < ?').run(cutoff)
  }

  enqueue(scope: TaskScope, kind: TaskKind, dedupeKey: string, input: unknown, locationId: number | null = null) {
    this.cleanup()
    const insert = this.database.transaction(() => {
      const pending = this.database.prepare(`
        SELECT ${TASK_COLUMNS} FROM background_tasks
        WHERE user_id = ? AND actor_user_id = ? AND kind = ? AND dedupe_key = ? AND status IN ('queued', 'running')
        LIMIT 1
      `).get(scope.userId, scope.actorUserId, kind, dedupeKey) as TaskRow | undefined
      if (pending) return pending

      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', this.key, iv)
      const encrypted = Buffer.concat([cipher.update(serialize(input)), cipher.final()])
      const payload = Buffer.concat([iv, cipher.getAuthTag(), encrypted])
      const createdAt = new Date().toISOString()
      const { lastInsertRowid } = this.database.prepare(`
        INSERT INTO background_tasks (user_id, actor_user_id, kind, dedupe_key, location_id, payload, created_at, seen_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(scope.userId, scope.actorUserId, kind, dedupeKey, locationId, payload, createdAt, kind === 'password-recovery' ? createdAt : null)
      return {
        ...scope,
        id: Number(lastInsertRowid),
        kind,
        locationId,
        status: 'queued',
        resultJson: null
      } satisfies TaskRow
    })
    const task = insert.immediate()
    this.schedule()
    return publicTask(task)
  }

  list(scope: TaskScope) {
    const rows = this.database.prepare(`
      SELECT ${TASK_COLUMNS} FROM background_tasks
      WHERE user_id = ? AND actor_user_id = ? AND seen_at IS NULL
      ORDER BY status = 'finished', id DESC LIMIT 100
    `).all(scope.userId, scope.actorUserId) as TaskRow[]
    return rows.map(publicTask)
  }

  markSeen(scope: TaskScope, ids: number[]) {
    this.database.prepare(`
      UPDATE background_tasks SET seen_at = ? WHERE user_id = ? AND actor_user_id = ?
      AND status = 'finished' AND id IN (SELECT value FROM json_each(?))
    `).run(new Date().toISOString(), scope.userId, scope.actorUserId, JSON.stringify(ids))
  }

  private schedule() {
    if (this.stopped || this.scheduled || this.active.size >= MAX_CONCURRENT_TASKS) return
    this.scheduled = true
    setImmediate(() => {
      this.scheduled = false
      this.runQueued()
    })
  }

  private runQueued() {
    while (!this.stopped && this.active.size < MAX_CONCURRENT_TASKS) {
      const row = this.database.prepare(`
        UPDATE background_tasks SET status = 'running'
        WHERE id = (SELECT id FROM background_tasks WHERE status = 'queued' ORDER BY id LIMIT 1)
        RETURNING ${TASK_COLUMNS}, payload
      `).get() as TaskInputRow | undefined
      if (!row) return
      const task = this.run(row).finally(() => {
        this.active.delete(task)
        this.schedule()
      })
      this.active.add(task)
      void task.catch(error => console.error('Impossible de finaliser une tâche en arrière-plan', error))
    }
  }

  private async run(row: TaskInputRow) {
    let result: TaskResult
    try {
      const decipher = createDecipheriv('aes-256-gcm', this.key, row.payload.subarray(0, 12))
      decipher.setAuthTag(row.payload.subarray(12, 28))
      const input: unknown = deserialize(Buffer.concat([decipher.update(row.payload.subarray(28)), decipher.final()]))
      const handler = this.handlers.get(row.kind)
      if (!handler) throw new Error('Unknown background task')
      result = await handler(input, { userId: row.userId, actorUserId: row.actorUserId })
    } catch {
      result = { type: 'error', status: 500, message: 'Le serveur n’a pas pu terminer cette action.' }
    }

    this.database.prepare(`
      UPDATE background_tasks SET status = 'finished', finished_at = ?, payload = NULL, result_json = ? WHERE id = ?
    `).run(new Date().toISOString(), JSON.stringify(result), row.id)
    if (row.kind !== 'password-recovery') realtimeService.publish({ type: 'background-tasks-updated', userId: row.userId })
  }
}
