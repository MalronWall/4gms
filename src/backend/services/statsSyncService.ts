import {
  findLocationById,
  getPlanningStatsSyncAt,
  hasPlanningStatsBackfill,
  listPlanningHistoryRangeIdentities,
  mergeEscapeRooms,
  mergeGmMembers,
  replacePlanningHistoryRange,
  setPlanningStatsSyncAt,
  type AppDatabase
} from '../lib/database.js'
import {
  filterPlanningItemsToWindow,
  FourEscapeClient,
  getFourEscapeRequestWindow
} from './fourEscapeClient.js'
import { readLocationCredentials } from './locationService.js'
import { LogService } from './logService.js'
import {
  getOtherSyncLastRunAt,
  getOtherSyncScopeValue,
  setOtherSyncLastRunAt
} from './maintenanceSettings.js'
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

export interface StatsRollingSyncResult {
  locationId: number
  itemCount: number
  syncedAt: string
  range: { start: string; end: string }
  months: string[]
  segmentCount: number
  mode: 'rolling-days'
}

interface StatsRangeSegment {
  monthKey: string
  start: string
  end: string
}

type PlanningSnapshot = Awaited<ReturnType<FourEscapeClient['fetchPlanningSnapshot']>>

interface FetchedStatsRange {
  range: StatsRangeSegment
  items: PlanningSnapshot['items']
  planningMembers: PlanningSnapshot['planningMembers']
  rooms: PlanningSnapshot['rooms']
  widenedStart: string
}

const statsSyncQueues = new Map<number, Promise<unknown>>()
const coalescedStatsSyncs = new Map<string, Promise<unknown>>()
const statsViewRetryAfter = new WeakMap<AppDatabase, Map<string, number>>()
const STATS_VIEW_RETRY_DELAY_MS = 60_000

type StatsSyncNow = Date | (() => Date)

const resolveStatsSyncNow = (value: StatsSyncNow) => value instanceof Date ? value : value()

// Serialize every Stats write for one location so a forced range can never be absorbed by a narrower automatic refresh.
const enqueueLocationStatsSync = <T>(locationId: number, operation: () => Promise<T>): Promise<T> => {
  const previous = statsSyncQueues.get(locationId) ?? Promise.resolve()
  const task = previous
    .catch(() => undefined)
    .then(operation)
  const clearTrackedQueue = () => {
    if (statsSyncQueues.get(locationId) === tracked) {
      statsSyncQueues.delete(locationId)
    }
  }
  const tracked = task.then(
    () => clearTrackedQueue(),
    () => clearTrackedQueue()
  )

  statsSyncQueues.set(locationId, tracked)
  return task
}

// Share identical background/view work while it is active so polling cannot grow an unbounded queue.
const coalesceStatsSync = <T>(key: string, operation: () => Promise<T>): Promise<T> => {
  const existing = coalescedStatsSyncs.get(key) as Promise<T> | undefined

  if (existing) return existing

  let tracked: Promise<T>
  tracked = operation().finally(() => {
    if (coalescedStatsSyncs.get(key) === tracked) {
      coalescedStatsSyncs.delete(key)
    }
  })
  coalescedStatsSyncs.set(key, tracked)
  return tracked
}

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
export const shiftCivilDay = (dateKey: string, offset: number) => {
  const parts = dateKey.split('-').map(Number)
  const year = parts[0] ?? 1970
  const month = parts[1] ?? 1
  const day = parts[2] ?? 1
  const date = new Date(Date.UTC(year, month - 1, day + offset))
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`
}

const addCivilDay = (dateKey: string) => shiftCivilDay(dateKey, 1)

// Expose the shared 4escape source-page conversion for focused Stats boundary tests.
export const getStatsFetchRange = (range: { start: string; end: string }) => getFourEscapeRequestWindow(range)

// Keep only actual session starts inside the requested civil Stats range after the widened 4escape fetch.
export const filterStatsSnapshotRange = <T extends { start: string }>(
  items: T[],
  range: { start: string; end: string }
) => filterPlanningItemsToWindow(items, range)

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

// Re-fetch the configured past civil days plus today, while also covering every day missed since the last success.
export const getMutableStatsRange = (
  lastSyncAt: string | null,
  now: Date,
  timezone: string,
  pastDays = 7
) => {
  if (!Number.isInteger(pastDays) || pastDays < 0 || pastDays > 92) {
    throw new Error('Le nombre de jours Stats passés doit être compris entre 0 et 92')
  }

  const current = getCurrentStatsDayRange(now, timezone)
  const currentDay = current.start.slice(0, 10)
  const lookbackDay = shiftCivilDay(currentDay, -pastDays)
  let startDay = lookbackDay

  if (lastSyncAt) {
    const lastSyncDate = new Date(lastSyncAt)

    if (!Number.isNaN(lastSyncDate.getTime())) {
      const lastLocal = getLocalDateParts(lastSyncDate, timezone)
      const lastDay = `${lastLocal.year}-${String(lastLocal.month).padStart(2, '0')}-${String(lastLocal.day).padStart(2, '0')}`

      if (lastDay < startDay) {
        startDay = lastDay
      }
    }
  }

  return {
    start: `${startDay}T00:00:00`,
    end: current.end
  }
}

// Split a civil range at month boundaries so every 4escape acquisition remains below its safe page limit.
export const splitStatsRangeByMonth = (range: { start: string; end: string }): StatsRangeSegment[] => {
  const normalizedStart = range.start.replace(' ', 'T').slice(0, 19)
  const normalizedEnd = range.end.replace(' ', 'T').slice(0, 19)

  if (!/^\d{4}-\d{2}-\d{2}T00:00:00$/.test(normalizedStart)
    || !/^\d{4}-\d{2}-\d{2}T00:00:00$/.test(normalizedEnd)
    || normalizedStart >= normalizedEnd) {
    throw new Error('Fenêtre civile Stats invalide')
  }

  const segments: StatsRangeSegment[] = []
  let cursor = normalizedStart

  while (cursor < normalizedEnd && segments.length < 6) {
    const monthKey = cursor.slice(0, 7)
    const nextMonth = `${shiftMonthKey(monthKey, 1)}-01T00:00:00`
    const end = nextMonth < normalizedEnd ? nextMonth : normalizedEnd
    segments.push({ monthKey, start: cursor, end })
    cursor = end
  }

  if (cursor !== normalizedEnd) {
    throw new Error('La fenêtre Stats dépasse la période autorisée')
  }

  return segments
}

// Acquire and validate one bounded civil segment without mutating local Stats state.
const fetchStatsRange = async (
  database: AppDatabase,
  encryptionKey: Buffer,
  timezone: string,
  location: NonNullable<ReturnType<typeof findLocationById>>,
  range: StatsRangeSegment
) => {
  const credentials = readLocationCredentials(database, encryptionKey, location.id)
  const client = new FourEscapeClient(location.baseUrl)
  const acquire = async () => {
    const snapshot = await client.fetchPlanningSnapshot({
      ...credentials,
      premiseIds: location.premises.map(premise => premise.id),
      timezone,
      start: range.start,
      end: range.end
    })
    const items = filterStatsSnapshotRange(snapshot.items, range)
      .filter(item => item.isBooked)

    return { snapshot, items }
  }
  const identitySet = (items: PlanningSnapshot['items']) => new Set(items.map(item =>
    item.bookingId ? `booking:${item.bookingId}` : `cache:${item.cacheKey}`
  ))
  const first = await acquire()
  const previousIdentities = listPlanningHistoryRangeIdentities(database, location.id, range.start, range.end)
  const firstIdentities = identitySet(first.items)
  const removesExistingRows = previousIdentities.some(identity => !firstIdentities.has(identity))
  let acquired = first

  if (removesExistingRows) {
    const confirmation = await acquire()
    const confirmationIdentities = identitySet(confirmation.items)
    const responsesAgree = firstIdentities.size === confirmationIdentities.size
      && [...firstIdentities].every(identity => confirmationIdentities.has(identity))

    if (!responsesAgree) {
      throw new Error('4escape a renvoyÃ© deux plannings incohÃ©rents ; lâ€™historique Stats a Ã©tÃ© conservÃ©')
    }

    acquired = confirmation
  }

  return {
    range,
    items: acquired.items,
    planningMembers: acquired.snapshot.planningMembers,
    rooms: acquired.snapshot.rooms,
    widenedStart: getStatsFetchRange(range).start
  }
}

// Persist an already validated acquisition. Callers can wrap several writes in one database transaction.
const persistStatsRange = (
  database: AppDatabase,
  locationId: number,
  fetched: FetchedStatsRange,
  syncedAt: string
) => {
  mergeGmMembers(database, locationId, fetched.planningMembers)
  mergeEscapeRooms(database, locationId, fetched.rooms)
  replacePlanningHistoryRange(
    database,
    locationId,
    fetched.range.start,
    fetched.range.end,
    fetched.items,
    syncedAt
  )
}

// Synchronize one selected Stats month, using a full range for first backfills and administrator requests.
const performStatsSync = async (
  database: AppDatabase,
  encryptionKey: Buffer,
  timezone: string,
  logService: LogService,
  locationId: number,
  monthKey: string,
  trigger: StatsSyncTrigger,
  now: Date
): Promise<StatsSyncResult> => {
  const location = findLocationById(database, locationId)

  if (!location) {
    throw new Error('Établissement 4escape introuvable')
  }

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
  const mutableRange = getMutableStatsRange(
    previousSyncAt,
    now,
    timezone,
    getOtherSyncScopeValue(database, 'stats') ?? 7
  )
  const range = !forceFullRange && historyReady && monthRange.currentMonth
    ? {
        start: mutableRange.start < monthRange.start ? monthRange.start : mutableRange.start,
        end: mutableRange.end
      }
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
    const fetched = await fetchStatsRange(database, encryptionKey, timezone, location, {
      monthKey: normalizedMonth,
      ...range
    })
    const syncedAt = new Date().toISOString()
    const persist = database.transaction(() => {
      persistStatsRange(database, locationId, fetched, syncedAt)
      setPlanningStatsSyncAt(database, locationId, normalizedMonth, syncedAt)
    })

    persist()

    logService.write('ok', 'stats-sync', 'Synchronisation des statistiques terminée', {
      locationId,
      month: normalizedMonth,
      trigger,
      mode,
      itemCount: fetched.items.length,
      widenedStart: fetched.widenedStart
    })
    realtimeService.publish({ type: 'stats-updated', locationId, syncedAt })

    return {
      locationId,
      month: normalizedMonth,
      itemCount: fetched.items.length,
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

// Refresh the configured rolling civil range across month boundaries without falsely marking partial months complete.
const performStatsRollingSync = async (
  database: AppDatabase,
  encryptionKey: Buffer,
  timezone: string,
  logService: LogService,
  locationId: number,
  pastDays: number,
  trigger: 'manual' | 'automatic' | 'startup',
  now: Date
): Promise<StatsRollingSyncResult> => {
  const location = findLocationById(database, locationId)

  if (!location) {
    throw new Error('Établissement 4escape introuvable')
  }

  const allowedMonths = getAllowedStatsMonths(now, timezone)
  const currentMonth = allowedMonths[0] as string
  const previousRunAt = getOtherSyncLastRunAt(database, 'stats', locationId)
  const configuredRange = getMutableStatsRange(null, now, timezone, pastDays)
  const requestedRange = getMutableStatsRange(trigger === 'manual' ? null : previousRunAt, now, timezone, pastDays)
  const oldestAutomaticCatchupStart = `${allowedMonths[allowedMonths.length - 1]}-01T00:00:00`
  const catchupStart = requestedRange.start < oldestAutomaticCatchupStart
    ? oldestAutomaticCatchupStart
    : requestedRange.start
  const range = {
    start: configuredRange.start < catchupStart ? configuredRange.start : catchupStart,
    end: requestedRange.end
  }
  const currentBackfillReady = hasPlanningStatsBackfill(database, locationId, currentMonth)
  const requiresCurrentBackfill = !currentBackfillReady || !previousRunAt
  const currentMonthRange = getStatsMonthRange(currentMonth, now, timezone)
  const segments = splitStatsRangeByMonth(range)
    .map(segment => segment.monthKey === currentMonth && requiresCurrentBackfill && trigger !== 'manual'
      ? { monthKey: currentMonth, start: currentMonthRange.start, end: currentMonthRange.end }
      : segment)

  logService.write('info', 'stats-sync', 'Rattrapage glissant des statistiques démarré', {
    locationId,
    trigger,
    pastDays,
    start: range.start,
    end: range.end,
    segmentCount: segments.length
  })

  try {
    // Validate every 4escape response first so a later failed month cannot leave an earlier month half-refreshed.
    const fetchedSegments: FetchedStatsRange[] = []

    for (const segment of segments) {
      fetchedSegments.push(await fetchStatsRange(database, encryptionKey, timezone, location, segment))
    }

    const itemCount = fetchedSegments.reduce((total, fetched) => total + fetched.items.length, 0)
    const syncedAt = new Date().toISOString()
    const persist = database.transaction(() => {
      for (const fetched of fetchedSegments) {
        const segment = fetched.range
        const historyReady = hasPlanningStatsBackfill(database, locationId, segment.monthKey)
        const expectedMonthRange = getStatsMonthRange(segment.monthKey, now, timezone)
        const coversExpectedMonth = segment.start <= expectedMonthRange.start && segment.end >= expectedMonthRange.end

        persistStatsRange(database, locationId, fetched, syncedAt)

        if (historyReady || coversExpectedMonth) {
          setPlanningStatsSyncAt(database, locationId, segment.monthKey, syncedAt)
        }
      }

      if (trigger !== 'manual') {
        setOtherSyncLastRunAt(database, 'stats', locationId, syncedAt)
      }
    })

    persist()
    logService.write('ok', 'stats-sync', 'Rattrapage glissant des statistiques terminé', {
      locationId,
      trigger,
      pastDays,
      itemCount,
      segmentCount: segments.length
    })
    realtimeService.publish({ type: 'stats-updated', locationId, syncedAt })

    return {
      locationId,
      itemCount,
      syncedAt,
      range,
      months: segments.map(segment => segment.monthKey),
      segmentCount: segments.length,
      mode: 'rolling-days'
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Erreur Stats 4escape inconnue'
    logService.write('error', 'stats-sync', 'Rattrapage glissant des statistiques échoué', {
      locationId,
      trigger,
      pastDays,
      message
    })
    throw error
  }
}

// Queue one selected-month refresh without allowing another request to downgrade its range.
export const syncLocationStats = (
  database: AppDatabase,
  encryptionKey: Buffer,
  timezone: string,
  logService: LogService,
  locationId: number,
  monthKey: string,
  trigger: StatsSyncTrigger,
  now: StatsSyncNow = () => new Date()
) => {
  const operation = () => enqueueLocationStatsSync(locationId, () => performStatsSync(
    database,
    encryptionKey,
    timezone,
    logService,
    locationId,
    monthKey,
    trigger,
    resolveStatsSyncNow(now)
  ))

  if (trigger !== 'view') return operation()

  const key = `month:${locationId}:${monthKey}`
  const retryMap = statsViewRetryAfter.get(database) ?? new Map<string, number>()
  statsViewRetryAfter.set(database, retryMap)

  if ((retryMap.get(key) ?? 0) > Date.now()) {
    return Promise.reject(new Error('La synchronisation Stats attend avant de rÃ©essayer 4escape'))
  }

  return coalesceStatsSync(key, () => operation().then(result => {
    retryMap.delete(key)
    return result
  }, error => {
    retryMap.set(key, Date.now() + STATS_VIEW_RETRY_DELAY_MS)
    throw error
  }))
}

// Queue one configurable rolling refresh covering today and the requested preceding civil days.
export const syncLocationStatsRolling = (
  database: AppDatabase,
  encryptionKey: Buffer,
  timezone: string,
  logService: LogService,
  locationId: number,
  pastDays: number,
  trigger: 'manual' | 'automatic' | 'startup',
  now: StatsSyncNow = () => new Date()
) => {
  const operation = () => enqueueLocationStatsSync(locationId, () => performStatsRollingSync(
    database,
    encryptionKey,
    timezone,
    logService,
    locationId,
    pastDays,
    trigger,
    resolveStatsSyncNow(now)
  ))

  return trigger === 'manual'
    ? operation()
    : coalesceStatsSync(`rolling:${locationId}:${pastDays}`, operation)
}
