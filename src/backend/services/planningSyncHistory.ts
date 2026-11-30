import { setPlanningSyncError, type AppDatabase } from '../lib/database.js'
import { realtimeService } from './realtimeService.js'

const HISTORY_RETENTION_MS = 30 * 24 * 60 * 60 * 1000

export const isPlanningSyncRunning = (database: AppDatabase, locationId: number) => Boolean(database.prepare(`
  SELECT 1 FROM planning_sync_runs WHERE location_id = ? AND status = 'running' LIMIT 1
`).get(locationId))

export const beginPlanningSyncRun = (
  database: AppDatabase,
  locationId: number,
  scope: 'today' | 'all',
  trigger: 'manual' | 'automatic' | 'startup'
) => {
  const now = new Date()
  database.prepare("DELETE FROM planning_sync_runs WHERE started_at < ? AND status <> 'running'")
    .run(new Date(now.getTime() - HISTORY_RETENTION_MS).toISOString())
  const { lastInsertRowid } = database.prepare(`
    INSERT INTO planning_sync_runs (location_id, scope, trigger, status, started_at)
    VALUES (?, ?, ?, 'running', ?)
  `).run(locationId, scope, trigger, now.toISOString())
  realtimeService.publish({ type: 'planning-sync-state', locationId, syncRunning: true })
  return lastInsertRowid
}

export const finishPlanningSyncRun = (
  database: AppDatabase,
  locationId: number,
  runId: number | bigint,
  result: { syncedAt: string; itemCount: number } | { error: string }
) => {
  const finish = database.transaction(() => {
    const failed = 'error' in result
    const { changes } = database.prepare(`
      UPDATE planning_sync_runs SET status = ?, finished_at = ?, item_count = ?, error_message = ?
      WHERE id = ? AND status = 'running'
    `).run(
      failed ? 'error' : 'ok',
      failed ? new Date().toISOString() : result.syncedAt,
      failed ? null : result.itemCount,
      failed ? result.error.slice(0, 1000) : null,
      runId
    )
    if (changes && failed) setPlanningSyncError(database, locationId, result.error)
    return changes > 0
  })

  if (!finish()) return
  if ('syncedAt' in result) {
    realtimeService.publish({ type: 'planning-updated', locationId, syncedAt: result.syncedAt })
  } else {
    realtimeService.publish({ type: 'planning-sync-state', locationId, syncRunning: false })
  }
}

export const interruptPlanningSyncRuns = (database: AppDatabase) => {
  const interrupted = database.prepare("SELECT id, location_id AS locationId FROM planning_sync_runs WHERE status = 'running'")
    .all() as Array<{ id: number; locationId: number }>
  for (const run of interrupted) {
    finishPlanningSyncRun(database, run.locationId, run.id, { error: 'Synchronisation interrompue par l’arrêt du serveur.' })
  }
}

export const listPlanningSyncRuns = (database: AppDatabase, page: number, pageSize: number, status: string, search: string) => {
  const from = `
    FROM planning_sync_runs AS runs
    JOIN escape_locations AS locations ON locations.id = runs.location_id
    WHERE (? = '' OR runs.status = ?)
      AND (? = '' OR instr(lower(locations.label), lower(?)) > 0 OR instr(lower(runs.error_message), lower(?)) > 0)
  `
  const filters = [status, status, search, search, search]
  const { total } = database.prepare(`SELECT count(*) AS total ${from}`).get(...filters) as { total: number }
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const actualPage = Math.min(page, totalPages)
  const entries = database.prepare(`
    SELECT runs.id, locations.label AS locationLabel, runs.scope, runs.trigger, runs.status,
           runs.started_at AS startedAt, runs.finished_at AS finishedAt,
           runs.item_count AS itemCount, runs.error_message AS errorMessage
    ${from} ORDER BY runs.started_at DESC, runs.id DESC LIMIT ? OFFSET ?
  `).all(...filters, pageSize, (actualPage - 1) * pageSize)
  return { entries, page: actualPage, pageSize, total, totalPages }
}
