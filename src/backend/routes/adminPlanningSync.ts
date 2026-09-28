import type { FastifyInstance } from 'fastify'
import { requireAdmin } from '../lib/auth.js'
import { findLocationById, type AppDatabase } from '../lib/database.js'
import { LogService } from '../services/logService.js'
import { getOtherSyncScopeValue } from '../services/maintenanceSettings.js'
import { NotificationService } from '../services/notificationService.js'
import { syncLocationPlanning, syncLocationPlanningToday } from '../services/planningSyncService.js'

interface LocationIdParams {
  id: string
}

// Register administrator-only manual planning synchronization.
export const registerAdminPlanningSyncRoutes = (
  app: FastifyInstance,
  database: AppDatabase,
  encryptionKey: Buffer,
  timezone: string,
  logService: LogService,
  notificationService: NotificationService
) => {
  app.post<{ Params: LocationIdParams }>('/api/admin/locations/:id/sync-planning-today', async (request, reply) => {
    if (!requireAdmin(database, request, reply)) return

    const locationId = Number.parseInt(request.params.id, 10)
    if (!Number.isInteger(locationId) || locationId <= 0 || !findLocationById(database, locationId)) {
      return reply.code(404).send({ message: 'Établissement introuvable' })
    }

    try {
      const result = await syncLocationPlanningToday(
        database,
        encryptionKey,
        timezone,
        logService,
        notificationService,
        locationId,
        'manual',
        0
      )
      return { success: true, ...result }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Synchronisation impossible'
      return reply.code(502).send({ message })
    }
  })

  app.post<{ Params: LocationIdParams }>('/api/admin/locations/:id/sync-planning', async (request, reply) => {
    if (!requireAdmin(database, request, reply)) {
      return
    }

    const locationId = Number.parseInt(request.params.id, 10)

    if (!Number.isInteger(locationId) || locationId <= 0 || !findLocationById(database, locationId)) {
      return reply.code(404).send({ message: 'Établissement introuvable' })
    }

    try {
      const result = await syncLocationPlanning(
        database,
        encryptionKey,
        timezone,
        logService,
        notificationService,
        locationId,
        'manual',
        getOtherSyncScopeValue(database, 'planning') ?? 3,
        getOtherSyncScopeValue(database, 'planningToday') ?? 0
      )
      return { success: true, ...result }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Synchronisation impossible'
      return reply.code(502).send({ message })
    }
  })
}
