import { getBackgroundTaskScope, prefersBackgroundTask, type BackgroundTasks } from '../services/backgroundTasks.js'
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

// Preserve the synchronous response for clients that do not request an accepted background task.
export const registerAdminPlanningSyncRoutes = (
  app: FastifyInstance,
  database: AppDatabase,
  encryptionKey: Buffer,
  timezone: string,
  logService: LogService,
  notificationService: NotificationService,
  tasks: BackgroundTasks
) => {
  const syncToday = (locationId: number) => syncLocationPlanningToday(
    database, encryptionKey, timezone, logService, notificationService, locationId, 'manual', 0
  )
  const syncAll = (locationId: number) => syncLocationPlanning(
    database, encryptionKey, timezone, logService, notificationService, locationId, 'manual',
    getOtherSyncScopeValue(database, 'planning') ?? 3,
    getOtherSyncScopeValue(database, 'planningToday') ?? 0
  )

  for (const { path, kind, execute } of [
    { path: '/api/admin/locations/:id/sync-planning-today', kind: 'planning-today', execute: syncToday },
    { path: '/api/admin/locations/:id/sync-planning', kind: 'planning-all', execute: syncAll }
  ] as const) {
    tasks.register<number>(kind, async locationId => {
      const location = findLocationById(database, locationId)
      if (!location) return { type: 'error', status: 404, message: 'Établissement introuvable' }
      try {
        await execute(locationId)
        return { type: 'success', message: 'Planning actualisé pour ' + location.label + '.' }
      } catch (error) {
        return {
          type: 'error',
          status: 502,
          message: 'Impossible d’actualiser le planning de ' + location.label + '.',
          developerMessage: error instanceof Error ? error.message : 'Erreur de synchronisation inconnue'
        }
      }
    })

    app.post<{ Params: LocationIdParams }>(path, async (request, reply) => {
      const admin = requireAdmin(database, request, reply)
      if (!admin) return
      const locationId = Number(request.params.id)
      if (!Number.isInteger(locationId) || locationId <= 0 || !findLocationById(database, locationId)) {
        return reply.code(404).send({ message: 'Établissement introuvable' })
      }
      try {
        if (prefersBackgroundTask(request)) {
          const task = tasks.enqueue(getBackgroundTaskScope(database, request, admin), kind, String(locationId), locationId, locationId)
          return reply.header('Preference-Applied', 'respond-async').code(202).send({ task })
        }
        return { success: true, ...await execute(locationId) }
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Synchronisation impossible'
        return reply.code(502).send({ message })
      }
    })
  }
}
