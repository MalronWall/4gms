import cron from 'node-cron'
import type { AppDatabase } from '../lib/database.js'
import { listLocations } from '../lib/database.js'
import {
  DEFAULT_GM_SYNC_INTERVAL_MINUTES,
  getOtherSyncInterval
} from '../services/maintenanceSettings.js'
import { syncLocationMembers } from '../services/locationService.js'

// Return local clock parts in the configured application timezone.
const getLocalClockParts = (date: Date, timezone: string) => Object.fromEntries(
  new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(date).map(part => [part.type, part.value])
)

// Return whether an interval-based refresh is due from one persisted timestamp.
const isDue = (lastSyncAt: string | null, intervalMinutes: number, now: Date) => {
  if (!lastSyncAt) return true
  const last = Date.parse(lastSyncAt)
  return !Number.isFinite(last) || now.getTime() - last >= intervalMinutes * 60_000
}

// Refresh due Game Master catalogs while preserving the historical 06:00 default schedule.
export const syncDueGmLocations = async (
  database: AppDatabase,
  encryptionKey: Buffer,
  timezone: string,
  logError: (message: string) => void,
  now = new Date()
) => {
  const intervalMinutes = getOtherSyncInterval(database, 'gmMembers')
  const parts = getLocalClockParts(now, timezone)
  const usesDefaultSchedule = intervalMinutes === DEFAULT_GM_SYNC_INTERVAL_MINUTES

  if (usesDefaultSchedule && (parts.hour !== '06' || parts.minute !== '00')) {
    return
  }

  for (const location of listLocations(database)) {
    if (!usesDefaultSchedule && !isDue(location.lastMembersSyncAt, intervalMinutes, now)) {
      continue
    }

    try {
      await syncLocationMembers(database, encryptionKey, location.id)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Erreur inconnue'
      logError(`GM sync failed for location ${location.id}: ${message}`)
    }
  }
}

// Check Game Master refreshes on clean five-minute boundaries so custom administrator intervals apply without restart.
export const scheduleDailyGmSync = (
  database: AppDatabase,
  encryptionKey: Buffer,
  timezone: string,
  logError: (message: string) => void
) => cron.schedule('*/5 * * * *', async () => {
  await syncDueGmLocations(database, encryptionKey, timezone, logError)
}, {
  timezone,
  noOverlap: true
})
