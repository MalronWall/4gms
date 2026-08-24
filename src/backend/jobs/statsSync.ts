import cron from 'node-cron'
import { listLocations, type AppDatabase } from '../lib/database.js'
import { LogService } from '../services/logService.js'
import {
  getOtherSyncLastRunAt,
  getOtherSyncSchedule,
  getOtherSyncScheduleReferenceAt,
  getOtherSyncScopeValue,
  isOtherSyncScheduleDue,
  setOtherSyncLastAttemptAt
} from '../services/maintenanceSettings.js'
import { syncLocationStatsRolling } from '../services/statsSyncService.js'

// Refresh the configured rolling civil range, including the previous month when the lookback crosses a boundary.
export const syncDueStatsLocations = async (
  database: AppDatabase,
  encryptionKey: Buffer,
  timezone: string,
  logService: LogService,
  trigger: 'automatic' | 'startup' = 'automatic',
  now = new Date(),
  syncNow: Date | (() => Date) = () => new Date()
) => {
  const schedule = getOtherSyncSchedule(database, 'stats')
  const pastDays = getOtherSyncScopeValue(database, 'stats') ?? 7

  for (const location of listLocations(database)) {
    const lastSyncAt = getOtherSyncLastRunAt(database, 'stats', location.id)
    const scheduleReferenceAt = getOtherSyncScheduleReferenceAt(database, 'stats', location.id, lastSyncAt)

    if (!isOtherSyncScheduleDue(schedule, scheduleReferenceAt, now, timezone)) {
      continue
    }

    setOtherSyncLastAttemptAt(database, 'stats', location.id, now.toISOString())

    try {
      await syncLocationStatsRolling(database, encryptionKey, timezone, logService, location.id, pastDays, trigger, syncNow)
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
