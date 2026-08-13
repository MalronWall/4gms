import cron from 'node-cron'
import { getPlanningStatsSyncAt, listLocations, type AppDatabase } from '../lib/database.js'
import { LogService } from '../services/logService.js'
import { getOtherSyncSchedule, isOtherSyncScheduleDue } from '../services/maintenanceSettings.js'
import { getAllowedStatsMonths, syncLocationStats } from '../services/statsSyncService.js'

// Refresh only today's mutable Stats data when the configured automatic schedule is due.
export const syncDueStatsLocations = async (
  database: AppDatabase,
  encryptionKey: Buffer,
  timezone: string,
  logService: LogService,
  trigger: 'automatic' | 'startup' = 'automatic',
  now = new Date()
) => {
  const schedule = getOtherSyncSchedule(database, 'stats')
  const currentMonth = getAllowedStatsMonths(now, timezone)[0] as string

  for (const location of listLocations(database)) {
    const lastSyncAt = getPlanningStatsSyncAt(database, location.id, currentMonth)

    if (!isOtherSyncScheduleDue(schedule, lastSyncAt, now, timezone)) {
      continue
    }

    try {
      await syncLocationStats(database, encryptionKey, timezone, logService, location.id, currentMonth, trigger)
    } catch {
      // The service keeps the previous history and writes the detailed error log.
    }
  }
}

// Check Stats synchronization every minute so calendar and CRON schedules run at the configured minute.
export const scheduleStatsSync = (
  database: AppDatabase,
  encryptionKey: Buffer,
  timezone: string,
  logService: LogService
) => cron.schedule('* * * * *', async () => {
  await syncDueStatsLocations(database, encryptionKey, timezone, logService, 'automatic')
}, {
  timezone,
  noOverlap: true
})
