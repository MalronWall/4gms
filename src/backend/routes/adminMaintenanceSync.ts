import { getBackgroundTaskScope, prefersBackgroundTask, type BackgroundTasks } from '../services/backgroundTasks.js'
import type { FastifyInstance } from 'fastify'
import { requireAdmin } from '../lib/auth.js'
import type { AppDatabase } from '../lib/database.js'
import { LogService } from '../services/logService.js'
import { normalizeOtherSyncScopeValue, type OtherSyncKey } from '../services/maintenanceSettings.js'
import { forceOtherSync } from '../services/maintenanceSyncService.js'
import { NotificationService } from '../services/notificationService.js'

interface OtherSyncParams {
  key: string
}

const OTHER_SYNC_KEYS = new Set<OtherSyncKey>([
  'planningToday',
  'planning',
  'stats',
  'gmMembers',
  'availabilityCatalog'
])

// Register the administrator action that bypasses schedules for one maintenance category.
export const registerAdminMaintenanceSyncRoutes = (
  app: FastifyInstance,
  database: AppDatabase,
  encryptionKey: Buffer,
  timezone: string,
  logService: LogService,
  notificationService: NotificationService,
  tasks: BackgroundTasks
) => {
  const execute = (key: OtherSyncKey, scopeValue: unknown) =>
    forceOtherSync(database, encryptionKey, timezone, logService, notificationService, key, scopeValue)

  tasks.register<{ key: OtherSyncKey; scopeValue: unknown }>('maintenance', async ({ key, scopeValue }) => {
    const outcome = await execute(key, scopeValue)
    const details = outcome.failures.map(failure => failure.label + ' : ' + failure.message).join('\n')
    const summary = outcome.successCount + '/' + outcome.locationCount + ' établissement(s), ' + outcome.itemCount + ' élément(s) traité(s).'
    if (outcome.failureCount) {
      return {
        type: outcome.successCount ? 'warning' : 'error',
        status: outcome.successCount ? 207 : 502,
        message: 'Actualisation : ' + summary,
        developerMessage: details
      }
    }
    return { type: 'success', message: 'Actualisation terminée : ' + summary }
  })

  app.post<{ Params: OtherSyncParams }>('/api/admin/settings/other-syncs/:key/force', async (request, reply) => {
    const admin = requireAdmin(database, request, reply)
    if (!admin) return

    const key = request.params.key as OtherSyncKey

    if (!OTHER_SYNC_KEYS.has(key)) {
      return reply.code(404).send({ message: 'Actualisation automatique introuvable' })
    }

    try {
      const body = request.body as { scopeValue?: unknown } | null
      if (prefersBackgroundTask(request)) {
        const scopeValue = body?.scopeValue === undefined ? undefined : normalizeOtherSyncScopeValue(key, body.scopeValue)
        const task = tasks.enqueue(getBackgroundTaskScope(database, request, admin), 'maintenance', key + ':' + scopeValue, { key, scopeValue })
        return reply.header('Preference-Applied', 'respond-async').code(202).send({ task })
      }
      return await execute(key, body?.scopeValue)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Actualisation forcée impossible'
      return reply.code(400).send({ message })
    }
  })
}
