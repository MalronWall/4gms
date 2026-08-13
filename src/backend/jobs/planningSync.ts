import cron from 'node-cron'
import { listLocations, type AppDatabase } from '../lib/database.js'
import { LogService } from '../services/logService.js'
import { NotificationService } from '../services/notificationService.js'
import { getOtherSyncSchedule, isOtherSyncScheduleDue } from '../services/maintenanceSettings.js'
import { syncLocationPlanning } from '../services/planningSyncService.js'

// Keep the legacy interval helper available for focused tests and compatibility callers.
export const isPlanningSyncDue = (lastSyncAt: string | null, intervalMinutes: number, now = new Date()) => {
  if (!lastSyncAt) {
    return true
  }

  const last = Date.parse(lastSyncAt)

  if (!Number.isFinite(last)) {
    return true
  }

  const minuteMs = 60 * 1000
  const lastMinute = Math.floor(last / minuteMs) * minuteMs
  const nowMinute = Math.floor(now.getTime() / minuteMs) * minuteMs
  return nowMinute - lastMinute >= intervalMinutes * minuteMs
}

// Synchronize only due locations while preserving the latest valid cache when one platform fails.
export const syncDuePlanningLocations = async (
  database: AppDatabase,
  encryptionKey: Buffer,
  timezone: string,
  logService: LogService,
  notificationService: NotificationService,
  trigger: 'automatic' | 'startup' = 'automatic',
  now = new Date()
) => {
  const schedule = getOtherSyncSchedule(database, 'planning')

  for (const location of listLocations(database)) {
    if (!isOtherSyncScheduleDue(schedule, location.lastPlanningSyncAt, now, timezone)) {
      continue
    }

    try {
      await syncLocationPlanning(
        database,
        encryptionKey,
        timezone,
        logService,
        notificationService,
        location.id,
        trigger
      )
    } catch {
      // The sync service already persisted a safe error log and retained the previous snapshot.
    }
  }
}

// Check Planning synchronization every minute so calendar and CRON schedules run at the configured minute.
export const schedulePlanningSync = (
  database: AppDatabase,
  encryptionKey: Buffer,
  timezone: string,
  logService: LogService,
  notificationService: NotificationService
) => cron.schedule('* * * * *', async () => {
  await syncDuePlanningLocations(database, encryptionKey, timezone, logService, notificationService, 'automatic')
}, {
  timezone,
  noOverlap: true
})
