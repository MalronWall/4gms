import cron from 'node-cron'
import { getAvailabilityCatalog, listLocations, type AppDatabase } from '../lib/database.js'
import { syncAvailabilityCatalogForLocation } from '../services/availabilityService.js'
import {
  DEFAULT_AVAILABILITY_CATALOG_SYNC_INTERVAL_MINUTES,
  getOtherSyncInterval
} from '../services/maintenanceSettings.js'
import { LogService } from '../services/logService.js'

// Return local weekday and clock parts in the configured application timezone.
const getLocalClockParts = (date: Date, timezone: string) => Object.fromEntries(
  new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(date).map(part => [part.type, part.value])
)

// Return whether a custom interval is due from the last successful catalog refresh.
const isDue = (lastSyncAt: string | null, intervalMinutes: number, now: Date) => {
  if (!lastSyncAt) return true
  const last = Date.parse(lastSyncAt)
  return !Number.isFinite(last) || now.getTime() - last >= intervalMinutes * 60_000
}

// Refresh task/status catalogs, using Monday 06:00 as the exact default schedule.
export const syncDueAvailabilityCatalogs = async (
  database: AppDatabase,
  encryptionKey: Buffer,
  timezone: string,
  logService: LogService,
  now = new Date()
) => {
  const intervalMinutes = getOtherSyncInterval(database, 'availabilityCatalog')
  const parts = getLocalClockParts(now, timezone)
  const usesDefaultSchedule = intervalMinutes === DEFAULT_AVAILABILITY_CATALOG_SYNC_INTERVAL_MINUTES

  if (usesDefaultSchedule && (parts.weekday !== 'Mon' || parts.hour !== '06' || parts.minute !== '00')) {
    return
  }

  for (const location of listLocations(database)) {
    const cache = getAvailabilityCatalog(database, location.id)

    if (!usesDefaultSchedule && !isDue(cache.updatedAt, intervalMinutes, now)) {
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

// Check catalog refreshes every five minutes while keeping the weekly Monday 06:00 default exact.
export const scheduleAvailabilityCatalogSync = (
  database: AppDatabase,
  encryptionKey: Buffer,
  timezone: string,
  logService: LogService
) => cron.schedule('*/5 * * * *', async () => {
  await syncDueAvailabilityCatalogs(database, encryptionKey, timezone, logService)
}, {
  timezone,
  noOverlap: true
})
