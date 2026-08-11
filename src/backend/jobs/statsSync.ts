import cron from 'node-cron'
import { getPlanningStatsSyncAt, listLocations, type AppDatabase } from '../lib/database.js'
import { LogService } from '../services/logService.js'
import { getStatsSyncInterval } from '../services/statsSettings.js'
import { getAllowedStatsMonths, syncLocationStats } from '../services/statsSyncService.js'
import { isPlanningSyncDue } from './planningSync.js'

// Refresh only today's mutable Stats data when the configured interval has elapsed.
export const syncDueStatsLocations = async (
  database: AppDatabase,
  encryptionKey: Buffer,
  timezone: string,
  logService: LogService,
  trigger: 'automatic' | 'startup' = 'automatic'
) => {
  const intervalMinutes = getStatsSyncInterval(database)
  const currentMonth = getAllowedStatsMonths(new Date(), timezone)[0] as string

  for (const location of listLocations(database)) {
    const lastSyncAt = getPlanningStatsSyncAt(database, location.id, currentMonth)

    if (!isPlanningSyncDue(lastSyncAt, intervalMinutes)) {
      continue
    }

    try {
      await syncLocationStats(database, encryptionKey, timezone, logService, location.id, currentMonth, trigger)
    } catch {
      // The service keeps the previous history and writes the detailed error log.
    }
  }
}

// Check Stats synchronization on clean five-minute boundaries while honoring the configured interval.
export const scheduleStatsSync = (
  database: AppDatabase,
  encryptionKey: Buffer,
  timezone: string,
  logService: LogService
) => cron.schedule('*/5 * * * *', async () => {
  await syncDueStatsLocations(database, encryptionKey, timezone, logService, 'automatic')
}, {
  timezone,
  noOverlap: true
})
