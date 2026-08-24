import cron from 'node-cron'
import { listLocations, type AppDatabase } from '../lib/database.js'
import { LogService } from '../services/logService.js'
import { NotificationService } from '../services/notificationService.js'
import {
  getOtherSyncLastRunAt,
  getOtherSyncSchedule,
  getOtherSyncScheduleReferenceAt,
  getOtherSyncScopeValue,
  isOtherSyncScheduleDue,
  setOtherSyncLastAttemptAt
} from '../services/maintenanceSettings.js'
import { syncLocationPlanning, syncLocationPlanningToday } from '../services/planningSyncService.js'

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

// Refresh the full planning cache when due, otherwise refresh only the active 06:00→06:00 operational day when needed.
export const syncDuePlanningLocations = async (
  database: AppDatabase,
  encryptionKey: Buffer,
  timezone: string,
  logService: LogService,
  notificationService: NotificationService,
  trigger: 'automatic' | 'startup' = 'automatic',
  now = new Date(),
  syncNow: Date | (() => Date) = () => new Date()
) => {
  const fullSchedule = getOtherSyncSchedule(database, 'planning')
  const todaySchedule = getOtherSyncSchedule(database, 'planningToday')
  const fullCalendarWeeks = getOtherSyncScopeValue(database, 'planning') ?? 3
  const todayPastDays = getOtherSyncScopeValue(database, 'planningToday') ?? 0

  for (const location of listLocations(database)) {
    const fullScheduleReferenceAt = getOtherSyncScheduleReferenceAt(
      database,
      'planning',
      location.id,
      location.lastPlanningSyncAt
    )

    if (isOtherSyncScheduleDue(fullSchedule, fullScheduleReferenceAt, now, timezone)) {
      setOtherSyncLastAttemptAt(database, 'planning', location.id, now.toISOString())

      try {
        await syncLocationPlanning(
          database,
          encryptionKey,
          timezone,
          logService,
          notificationService,
          location.id,
          trigger,
          fullCalendarWeeks,
          todayPastDays,
          syncNow
        )
      } catch {
        // The sync service already persisted a safe error log and retained the previous snapshot.
      }
      continue
    }

    const lastTodaySyncAt = getOtherSyncLastRunAt(database, 'planningToday', location.id)
    const todayScheduleReferenceAt = getOtherSyncScheduleReferenceAt(
      database,
      'planningToday',
      location.id,
      lastTodaySyncAt
    )

    if (!isOtherSyncScheduleDue(todaySchedule, todayScheduleReferenceAt, now, timezone)) {
      continue
    }

    setOtherSyncLastAttemptAt(database, 'planningToday', location.id, now.toISOString())

    try {
      await syncLocationPlanningToday(
        database,
        encryptionKey,
        timezone,
        logService,
        notificationService,
        location.id,
        trigger,
        todayPastDays,
        syncNow
      )
    } catch {
      // The day refresh keeps the existing multi-week cache intact and records the detailed error in application logs.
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
