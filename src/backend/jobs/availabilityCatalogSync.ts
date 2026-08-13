import cron from 'node-cron'
import { getAvailabilityCatalog, listLocations, type AppDatabase } from '../lib/database.js'
import { syncAvailabilityCatalogForLocation } from '../services/availabilityService.js'
import {
  getOtherSyncSchedule,
  isOtherSyncScheduleDue
} from '../services/maintenanceSettings.js'
import { LogService } from '../services/logService.js'

// Refresh task/status catalogs according to the administrator-defined maintenance schedule.
export const syncDueAvailabilityCatalogs = async (
  database: AppDatabase,
  encryptionKey: Buffer,
  timezone: string,
  logService: LogService,
  now = new Date()
) => {
  const schedule = getOtherSyncSchedule(database, 'availabilityCatalog')

  for (const location of listLocations(database)) {
    const cache = getAvailabilityCatalog(database, location.id)

    if (!isOtherSyncScheduleDue(schedule, cache.updatedAt, now, timezone)) {
      continue
    }

    try {
      await syncAvailabilityCatalogForLocation(database, encryptionKey, location.id)
      logService.write('ok', 'availability-catalog', 'Tâches et types de disponibilité actualisés', { locationId: location.id })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Erreur inconnue'
      logService.write('error', 'availability-catalog', 'Actualisation des tâches et types de disponibilité impossible', { locationId: location.id, message })
    }
  }
}

// Check catalog refreshes every minute so calendar and CRON schedules can run at their exact configured minute.
export const scheduleAvailabilityCatalogSync = (
  database: AppDatabase,
  encryptionKey: Buffer,
  timezone: string,
  logService: LogService
) => cron.schedule('* * * * *', async () => {
  await syncDueAvailabilityCatalogs(database, encryptionKey, timezone, logService)
}, {
  timezone,
  noOverlap: true
})
