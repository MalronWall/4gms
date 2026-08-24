import type { FastifyInstance } from 'fastify'
import { requireAdmin } from '../lib/auth.js'
import type { AppDatabase } from '../lib/database.js'
import { LogService } from '../services/logService.js'
import { type OtherSyncKey } from '../services/maintenanceSettings.js'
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
  notificationService: NotificationService
) => {
  app.post<{ Params: OtherSyncParams }>('/api/admin/settings/other-syncs/:key/force', async (request, reply) => {
    if (!requireAdmin(database, request, reply)) {
      return
    }

    const key = request.params.key as OtherSyncKey

    if (!OTHER_SYNC_KEYS.has(key)) {
      return reply.code(404).send({ message: 'Actualisation automatique introuvable' })
    }

    try {
      const body = request.body as { scopeValue?: unknown } | null
      return await forceOtherSync(
        database,
        encryptionKey,
        timezone,
        logService,
        notificationService,
        key,
        body?.scopeValue
      )
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Actualisation forcée impossible'
      return reply.code(400).send({ message })
    }
  })
}
