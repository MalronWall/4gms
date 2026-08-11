import {
  findLocationById,
  getPlanningStatsSyncAt,
  hasPlanningStatsBackfill,
  mergeEscapeRooms,
  mergeGmMembers,
  replacePlanningHistoryRange,
  setPlanningStatsSyncAt,
  type AppDatabase
} from '../lib/database.js'
import { FourEscapeClient } from './fourEscapeClient.js'
import { readLocationCredentials } from './locationService.js'
import { LogService } from './logService.js'
import { realtimeService } from './realtimeService.js'

export type StatsSyncTrigger = 'manual' | 'automatic' | 'startup' | 'view'

export interface StatsMonthRange {
  monthKey: string
  start: string
  end: string
  currentMonth: boolean
}

export interface StatsSyncResult {
  locationId: number
  month: string
  itemCount: number
  syncedAt: string
  range: { start: string; end: string }
  mode: 'full-month' | 'mutable-days' | 'cached'
}

const activeStatsSyncs = new Map<string, Promise<StatsSyncResult>>()

// Read local calendar parts without converting 4escape's local planning strings through UTC.
const getLocalDateParts = (date: Date, timezone: string) => {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hourCycle: 'h23'
  })
  const parts = Object.fromEntries(formatter.formatToParts(date).map(part => [part.type, part.value]))

  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day)
  }
}

// Return a YYYY-MM key after applying a calendar-month offset.
export const shiftMonthKey = (monthKey: string, offset: number) => {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey)

  if (!match) {
    throw new Error('Mois invalide')
  }

  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1 + offset, 1))
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`
}

// Return the current month plus M-1 and M-2, in descending recency order.
export const getAllowedStatsMonths = (now: Date, timezone: string) => {
  const local = getLocalDateParts(now, timezone)
  const current = `${local.year}-${String(local.month).padStart(2, '0')}`
  return [current, shiftMonthKey(current, -1), shiftMonthKey(current, -2)]
}

// Validate that the requested Stats month is limited to the current month and previous two months.
export const normalizeStatsMonth = (monthKey: string | undefined, now: Date, timezone: string) => {
  const allowed = getAllowedStatsMonths(now, timezone)
  const currentMonth = allowed[0] as string
  const selected = monthKey && /^\d{4}-\d{2}$/.test(monthKey) ? monthKey : currentMonth

  if (!allowed.includes(selected)) {
    throw new Error('Les statistiques sont disponibles uniquement pour le mois actuel et les deux mois précédents')
  }

  return selected
}

// Shift a civil YYYY-MM-DD key without timezone side effects.
const shiftCivilDay = (dateKey: string, offset: number) => {
  const parts = dateKey.split('-').map(Number)
  const year = parts[0] ?? 1970
  const month = parts[1] ?? 1
  const day = parts[2] ?? 1
  const date = new Date(Date.UTC(year, month - 1, day + offset))
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`
}

const addCivilDay = (dateKey: string) => shiftCivilDay(dateKey, 1)

// 4escape may attach sessions between midnight and early morning to the previous planning day.
// Request one civil day on both sides, then keep only sessions whose real start belongs to the Stats range.
export const getStatsFetchRange = (range: { start: string; end: string }) => ({
  start: `${shiftCivilDay(range.start.slice(0, 10), -1)}T00:00:00`,
  end: `${shiftCivilDay(range.end.slice(0, 10), 1)}T00:00:00`
})

// Keep only actual session starts inside the requested civil Stats range after the widened 4escape fetch.
export const filterStatsSnapshotRange = <T extends { start: string }>(
  items: T[],
  range: { start: string; end: string }
) => {
  const start = range.start.replace(' ', 'T').slice(0, 19)
  const end = range.end.replace(' ', 'T').slice(0, 19)

  return items.filter(item => {
    const value = item.start.replace(' ', 'T').slice(0, 19)
    return value >= start && value < end
  })
}

// Resolve the initial month backfill: full past months, or first day through today inclusive for the current month.
export const getStatsMonthRange = (monthKey: string, now: Date, timezone: string): StatsMonthRange => {
  const current = getAllowedStatsMonths(now, timezone)[0] as string
  const currentMonth = monthKey === current
  const start = `${monthKey}-01T00:00:00`

  if (!currentMonth) {
    return {
      monthKey,
      start,
      end: `${shiftMonthKey(monthKey, 1)}-01T00:00:00`,
      currentMonth
    }
  }

  const local = getLocalDateParts(now, timezone)
  const today = `${local.year}-${String(local.month).padStart(2, '0')}-${String(local.day).padStart(2, '0')}`

  return {
    monthKey,
    start,
    end: `${addCivilDay(today)}T00:00:00`,
    currentMonth
  }
}

// Resolve today's mutable civil-day range.
export const getCurrentStatsDayRange = (now: Date, timezone: string) => {
  const local = getLocalDateParts(now, timezone)
  const today = `${local.year}-${String(local.month).padStart(2, '0')}-${String(local.day).padStart(2, '0')}`

  return {
    start: `${today}T00:00:00`,
    end: `${addCivilDay(today)}T00:00:00`
  }
}

// Re-fetch the day that was still mutable during the previous successful sync, plus any missed days and today.
export const getMutableStatsRange = (lastSyncAt: string | null, now: Date, timezone: string) => {
  const current = getCurrentStatsDayRange(now, timezone)

  if (!lastSyncAt) {
    return current
  }

  const lastSyncDate = new Date(lastSyncAt)

  if (Number.isNaN(lastSyncDate.getTime())) {
    return current
  }

  const lastLocal = getLocalDateParts(lastSyncDate, timezone)
  const lastDay = `${lastLocal.year}-${String(lastLocal.month).padStart(2, '0')}-${String(lastLocal.day).padStart(2, '0')}`
  const currentDay = current.start.slice(0, 10)
  const startDay = lastDay <= currentDay ? lastDay : currentDay

  return {
    start: `${startDay}T00:00:00`,
    end: current.end
  }
}

// Synchronize one Stats month while keeping completed historical days immutable after their first successful fetch.
const performStatsSync = async (
  database: AppDatabase,
  encryptionKey: Buffer,
  timezone: string,
  logService: LogService,
  locationId: number,
  monthKey: string,
  trigger: StatsSyncTrigger
): Promise<StatsSyncResult> => {
  const location = findLocationById(database, locationId)

  if (!location) {
    throw new Error('Établissement 4escape introuvable')
  }

  const now = new Date()
  const normalizedMonth = normalizeStatsMonth(monthKey, now, timezone)
  const monthRange = getStatsMonthRange(normalizedMonth, now, timezone)
  const historyReady = hasPlanningStatsBackfill(database, locationId, normalizedMonth)

  if (historyReady && !monthRange.currentMonth && trigger !== 'manual') {
    return {
      locationId,
      month: normalizedMonth,
      itemCount: 0,
      syncedAt: getPlanningStatsSyncAt(database, locationId, normalizedMonth) || new Date().toISOString(),
      range: { start: monthRange.start, end: monthRange.end },
      mode: 'cached'
    }
  }

  const previousSyncAt = getPlanningStatsSyncAt(database, locationId, normalizedMonth)
  const forceFullRange = trigger === 'manual'
  const range = !forceFullRange && historyReady && monthRange.currentMonth
    ? getMutableStatsRange(previousSyncAt, now, timezone)
    : { start: monthRange.start, end: monthRange.end }
  const mode: StatsSyncResult['mode'] = !forceFullRange && historyReady && monthRange.currentMonth ? 'mutable-days' : 'full-month'

  logService.write('info', 'stats-sync', 'Synchronisation des statistiques démarrée', {
    locationId,
    month: normalizedMonth,
    trigger,
    mode,
    start: range.start,
    end: range.end
  })

  try {
    const credentials = readLocationCredentials(database, encryptionKey, locationId)
    const client = new FourEscapeClient(location.baseUrl)
    const fetchRange = getStatsFetchRange(range)
    const snapshot = await client.fetchPlanningSnapshot({
      ...credentials,
      premiseIds: location.premises.map(premise => premise.id),
      timezone,
      start: fetchRange.start,
      end: fetchRange.end
    })
    const syncedAt = new Date().toISOString()
    const rangeItems = filterStatsSnapshotRange(snapshot.items, range)

    mergeGmMembers(database, locationId, snapshot.planningMembers)
    mergeEscapeRooms(database, locationId, snapshot.rooms)
    replacePlanningHistoryRange(database, locationId, range.start, range.end, rangeItems, syncedAt)
    setPlanningStatsSyncAt(database, locationId, normalizedMonth, syncedAt)

    logService.write('ok', 'stats-sync', 'Synchronisation des statistiques terminée', {
      locationId,
      month: normalizedMonth,
      trigger,
      mode,
      itemCount: rangeItems.length,
      widenedStart: fetchRange.start
    })
    realtimeService.publish({ type: 'stats-updated', locationId, syncedAt })

    return {
      locationId,
      month: normalizedMonth,
      itemCount: rangeItems.length,
      syncedAt,
      range,
      mode
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Erreur Stats 4escape inconnue'
    logService.write('error', 'stats-sync', 'Synchronisation des statistiques échouée', {
      locationId,
      month: normalizedMonth,
      trigger,
      message
    })
    throw error
  }
}

// Deduplicate concurrent Stats refreshes for the same location and month.
export const syncLocationStats = (
  database: AppDatabase,
  encryptionKey: Buffer,
  timezone: string,
  logService: LogService,
  locationId: number,
  monthKey: string,
  trigger: StatsSyncTrigger
) => {
  const key = `${locationId}:${monthKey}`
  const active = activeStatsSyncs.get(key)

  if (active) {
    return active
  }

  const task = performStatsSync(database, encryptionKey, timezone, logService, locationId, monthKey, trigger)
    .finally(() => activeStatsSyncs.delete(key))
  activeStatsSyncs.set(key, task)
  return task
}
