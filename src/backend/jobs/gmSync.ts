import cron from 'node-cron'
import type { AppDatabase } from '../lib/database.js'
import { listLocations } from '../lib/database.js'
import {
  getOtherSyncSchedule,
  getOtherSyncScheduleReferenceAt,
  isOtherSyncScheduleDue,
  setOtherSyncLastAttemptAt
} from '../services/maintenanceSettings.js'
import { syncLocationMembers } from '../services/locationService.js'
import { LogService } from '../services/logService.js'

// Refresh due Game Master catalogs according to the administrator-defined maintenance schedule.
export const syncDueGmLocations = async (
  database: AppDatabase,
  encryptionKey: Buffer,
  timezone: string,
  logService: LogService,
  now = new Date()
) => {
  const schedule = getOtherSyncSchedule(database, 'gmMembers')

  for (const location of listLocations(database)) {
    const scheduleReferenceAt = getOtherSyncScheduleReferenceAt(
      database,
      'gmMembers',
      location.id,
      location.lastMembersSyncAt
    )

    if (!isOtherSyncScheduleDue(schedule, scheduleReferenceAt, now, timezone)) {
      continue
    }

    setOtherSyncLastAttemptAt(database, 'gmMembers', location.id, now.toISOString())
    logService.write('info', 'gm-sync', 'Synchronisation des Game Masters démarrée', { locationId: location.id })

    try {
      const members = await syncLocationMembers(database, encryptionKey, location.id)
      logService.write('ok', 'gm-sync', 'Synchronisation des Game Masters terminée', {
        locationId: location.id,
        gmCount: members.length
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Erreur inconnue'
      logService.write('error', 'gm-sync', 'Synchronisation des Game Masters échouée', {
        locationId: location.id,
        message
      })
    }
  }
}

// Check Game Master refreshes every minute so calendar and CRON schedules can run at their exact configured minute.
export const scheduleDailyGmSync = (
  database: AppDatabase,
  encryptionKey: Buffer,
  timezone: string,
  logService: LogService
) => cron.schedule('* * * * *', async () => {
  await syncDueGmLocations(database, encryptionKey, timezone, logService)
}, {
  timezone,
  noOverlap: true
})
