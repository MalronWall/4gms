import {
  findLocationById,
  getUserNotificationPreference,
  listGmMembers,
  listPlanningCache,
  listUserProfilesForLocation,
  mergeEscapeRooms,
  mergeGmMembers,
  replacePlanningCache,
  replacePlanningCacheRange,
  setPlanningSyncError,
  type AppDatabase
} from '../lib/database.js'
import type { PlanningItem } from '../types.js'
import { FourEscapeClient, mergeNormalizedPlanningItems } from './fourEscapeClient.js'
import { resolveGmExternalIds } from './gmAliases.js'
import { LogService } from './logService.js'
import {
  getOtherSyncLastRunAt,
  setOtherSyncLastRunAt
} from './maintenanceSettings.js'
import { NotificationService } from './notificationService.js'
import {
  getCurrentOperationalPlanningWindow,
  getOperationalPlanningWindow,
  getPlanningWindow,
  isPlanningItemInsideOperationalWindow,
  splitPlanningCacheWindow
} from './planningWindow.js'
import { readLocationCredentials } from './locationService.js'
import { realtimeService } from './realtimeService.js'
import { getReservationStatusKey, type ReservationStatusKey } from './reservationStatus.js'

const syncQueues = new Map<number, Promise<unknown>>()

type PlanningSyncNow = Date | (() => Date)

const resolvePlanningSyncNow = (value: PlanningSyncNow) => value instanceof Date ? value : value()

export interface PlanningSyncResult {
  locationId: number
  itemCount: number
  syncedAt: string
  range: { start: string; end: string }
  notificationsSent: number
  diagnostics: {
    daysRequested: number
    rawEventCount: number
    populatedDayCount: number
    roomCount: number
    planningMemberCount: number
  }
}

export interface ReservationTransition {
  item: PlanningItem
  previousStatus: ReservationStatusKey
  currentStatus: ReservationStatusKey
}

// Match one current slot to its previous snapshot even when booking changes alter the cache key.
const findPreviousPlanningItem = (previous: PlanningItem[], item: PlanningItem, previousByKey: Map<string, PlanningItem>) => {
  const direct = previousByKey.get(item.cacheKey)

  if (direct) {
    return direct
  }

  return previous.find(before =>
    before.start === item.start
    && (before.roomId || before.roomName) === (item.roomId || item.roomName)
    && before.gmExternalIds.some(id => item.gmExternalIds.includes(id))
  ) ?? null
}

// Return every user-visible reservation status change between two complete planning snapshots.
export const findReservationTransitions = (previous: PlanningItem[], current: PlanningItem[]): ReservationTransition[] => {
  const previousByKey = new Map(previous.map(item => [item.cacheKey, item]))
  const transitions: ReservationTransition[] = []

  for (const item of current) {
    const before = findPreviousPlanningItem(previous, item, previousByKey)

    if (!before) {
      continue
    }

    const previousStatus = getReservationStatusKey(before)
    const currentStatus = getReservationStatusKey(item)

    if (previousStatus !== currentStatus) {
      transitions.push({ item, previousStatus, currentStatus })
    }
  }

  return transitions
}

// Notify only users who enabled reservation notifications and whose selected GM is assigned to the changed slot.
const notifyReservationTransitions = async (
  database: AppDatabase,
  notificationService: NotificationService,
  locationId: number,
  locationLabel: string,
  members: ReturnType<typeof listGmMembers>,
  transitions: ReservationTransition[]
) => {
  if (transitions.length === 0) {
    return 0
  }

  const profiles = listUserProfilesForLocation(database, locationId)
  let sent = 0

  for (const profile of profiles) {
    if (!getUserNotificationPreference(database, profile.userId, locationId).enabled) {
      continue
    }

    const aliases = new Set(resolveGmExternalIds(members, profile.gmExternalId))

    for (const transition of transitions) {
      if (!transition.item.gmExternalIds.some(id => aliases.has(id))) {
        continue
      }

      sent += await notificationService.sendPlanningTransition(
        profile.userId,
        locationId,
        locationLabel,
        transition.item,
        transition.previousStatus,
        transition.currentStatus
      )
    }
  }

  return sent
}

// Serialize planning refreshes per location so a short-day update can never race a full cache replacement.
const enqueueLocationPlanningSync = <T>(locationId: number, operation: () => Promise<T>): Promise<T> => {
  const previous = syncQueues.get(locationId) ?? Promise.resolve()
  const task = previous
    .catch(() => undefined)
    .then(operation)
  const clearTrackedQueue = () => {
    if (syncQueues.get(locationId) === tracked) {
      syncQueues.delete(locationId)
    }
  }
  const tracked = task.then(
    () => clearTrackedQueue(),
    () => clearTrackedQueue()
  )

  syncQueues.set(locationId, tracked)
  return task
}

// Perform one complete platform-level planning synchronization and atomically replace the cached snapshot.
const performLocationPlanningSync = async (
  database: AppDatabase,
  encryptionKey: Buffer,
  timezone: string,
  logService: LogService,
  notificationService: NotificationService,
  locationId: number,
  trigger: 'manual' | 'automatic' | 'startup',
  calendarWeeks: number,
  pastDays: number,
  now: Date
): Promise<PlanningSyncResult> => {
  const location = findLocationById(database, locationId)

  if (!location) {
    throw new Error('Établissement 4escape introuvable')
  }

  const range = getPlanningWindow(now, timezone, calendarWeeks, pastDays)
  const previous = listPlanningCache(database, locationId)

  logService.write('info', 'planning-sync', 'Synchronisation du cache planning démarrée', {
    locationId,
    trigger,
    premiseCount: location.premises.length,
    snapshotScope: 'all-game-masters',
    start: range.start,
    end: range.end
  })

  try {
    const credentials = readLocationCredentials(database, encryptionKey, locationId)
    const premiseIds = location.premises.map(premise => premise.id)
    const client = new FourEscapeClient(location.baseUrl)
    const snapshots = []

    for (const segment of splitPlanningCacheWindow(range)) {
      snapshots.push(await client.fetchPlanningSnapshot({
        ...credentials,
        premiseIds,
        timezone,
        start: segment.start,
        end: segment.end
      }))
    }

    const planningMembers = [...new Map(
      snapshots.flatMap(snapshot => snapshot.planningMembers).map(member => [member.externalId, member])
    ).values()]
    const rooms = [...new Map(
      snapshots.flatMap(snapshot => snapshot.rooms).map(room => [room.externalId, room])
    ).values()]
    const snapshot = {
      items: mergeNormalizedPlanningItems(snapshots.map(part => part.items)),
      planningMembers,
      rooms,
      diagnostics: {
        daysRequested: snapshots.reduce((total, part) => total + part.diagnostics.daysRequested, 0),
        rawEventCount: snapshots.reduce((total, part) => total + part.diagnostics.rawEventCount, 0),
        populatedDayCount: snapshots.reduce((total, part) => total + part.diagnostics.populatedDayCount, 0),
        roomCount: rooms.length,
        planningMemberCount: planningMembers.length
      }
    }
    const syncedAt = new Date().toISOString()

    mergeGmMembers(database, locationId, snapshot.planningMembers)
    mergeEscapeRooms(database, locationId, snapshot.rooms)
    replacePlanningCache(database, locationId, snapshot.items, range, syncedAt)
    setOtherSyncLastRunAt(database, 'planningToday', locationId, syncedAt)
    const members = listGmMembers(database, locationId)
    const transitions = previous.length > 0
      ? findReservationTransitions(previous, snapshot.items)
      : []
    const notificationsSent = await notifyReservationTransitions(
      database,
      notificationService,
      locationId,
      location.label,
      members,
      transitions
    )

    logService.write('ok', 'planning-sync', 'Synchronisation du cache planning terminée', {
      locationId,
      trigger,
      itemCount: snapshot.items.length,
      daysRequested: snapshot.diagnostics.daysRequested,
      rawEventCount: snapshot.diagnostics.rawEventCount,
      populatedDayCount: snapshot.diagnostics.populatedDayCount,
      notificationsSent
    })
    realtimeService.publish({ type: 'planning-updated', locationId, syncedAt })

    return {
      locationId,
      itemCount: snapshot.items.length,
      syncedAt,
      range,
      notificationsSent,
      diagnostics: snapshot.diagnostics
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Erreur de synchronisation inconnue'
    setPlanningSyncError(database, locationId, message)
    logService.write('error', 'planning-sync', 'Synchronisation du cache planning échouée', {
      locationId,
      trigger,
      message
    })
    throw error
  }
}

// Refresh the active operational day plus the configured preceding days while notifying only for the active day.
const performLocationPlanningTodaySync = async (
  database: AppDatabase,
  encryptionKey: Buffer,
  timezone: string,
  logService: LogService,
  notificationService: NotificationService,
  locationId: number,
  trigger: 'manual' | 'automatic' | 'startup',
  pastDays: number,
  now: Date
): Promise<PlanningSyncResult> => {
  const location = findLocationById(database, locationId)

  if (!location) {
    throw new Error('Établissement 4escape introuvable')
  }

  const currentRange = getCurrentOperationalPlanningWindow(now, timezone)
  const range = getOperationalPlanningWindow(now, timezone, pastDays)
  const previous = listPlanningCache(database, locationId)
    .filter(item => isPlanningItemInsideOperationalWindow(item.start, currentRange))

  logService.write('info', 'planning-today-sync', 'Synchronisation du planning de la journée démarrée', {
    locationId,
    trigger,
    start: range.start,
    end: range.end
  })

  try {
    const credentials = readLocationCredentials(database, encryptionKey, locationId)
    const premiseIds = location.premises.map(premise => premise.id)
    const client = new FourEscapeClient(location.baseUrl)
    const snapshot = await client.fetchPlanningSnapshot({
      ...credentials,
      premiseIds,
      timezone,
      start: range.start,
      end: range.end
    })
    const items = snapshot.items.filter(item => isPlanningItemInsideOperationalWindow(item.start, range))
    const currentItems = items.filter(item => isPlanningItemInsideOperationalWindow(item.start, currentRange))
    const syncedAt = new Date().toISOString()

    mergeGmMembers(database, locationId, snapshot.planningMembers)
    mergeEscapeRooms(database, locationId, snapshot.rooms)
    replacePlanningCacheRange(database, locationId, range.start, range.end, items, syncedAt)
    setOtherSyncLastRunAt(database, 'planningToday', locationId, syncedAt)
    const members = listGmMembers(database, locationId)
    const transitions = previous.length > 0
      ? findReservationTransitions(previous, currentItems)
      : []
    const notificationsSent = await notifyReservationTransitions(
      database,
      notificationService,
      locationId,
      location.label,
      members,
      transitions
    )

    logService.write('ok', 'planning-today-sync', 'Synchronisation du planning de la journée terminée', {
      locationId,
      trigger,
      itemCount: items.length,
      daysRequested: snapshot.diagnostics.daysRequested,
      notificationsSent
    })
    realtimeService.publish({ type: 'planning-updated', locationId, syncedAt })

    return {
      locationId,
      itemCount: items.length,
      syncedAt,
      range: { start: range.start, end: range.end },
      notificationsSent,
      diagnostics: snapshot.diagnostics
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Erreur de synchronisation inconnue'
    logService.write('error', 'planning-today-sync', 'Synchronisation du planning de la journée échouée', {
      locationId,
      trigger,
      message
    })
    throw error
  }
}

// Queue one complete multi-week planning refresh for the requested location.
export const syncLocationPlanning = (
  database: AppDatabase,
  encryptionKey: Buffer,
  timezone: string,
  logService: LogService,
  notificationService: NotificationService,
  locationId: number,
  trigger: 'manual' | 'automatic' | 'startup',
  calendarWeeks = 3,
  pastDays = 0,
  now: PlanningSyncNow = () => new Date()
) => enqueueLocationPlanningSync(locationId, () => performLocationPlanningSync(
  database,
  encryptionKey,
  timezone,
  logService,
  notificationService,
  locationId,
  trigger,
  calendarWeeks,
  pastDays,
  resolvePlanningSyncNow(now)
))

// Queue one lightweight refresh for the current operational planning day.
export const syncLocationPlanningToday = (
  database: AppDatabase,
  encryptionKey: Buffer,
  timezone: string,
  logService: LogService,
  notificationService: NotificationService,
  locationId: number,
  trigger: 'manual' | 'automatic' | 'startup',
  pastDays = 0,
  now: PlanningSyncNow = () => new Date()
) => enqueueLocationPlanningSync(locationId, () => performLocationPlanningTodaySync(
  database,
  encryptionKey,
  timezone,
  logService,
  notificationService,
  locationId,
  trigger,
  pastDays,
  resolvePlanningSyncNow(now)
))

// Return the most recent planning refresh timestamp visible to end users.
export const getLatestPlanningSyncAt = (database: AppDatabase, locationId: number, fullSyncAt: string | null) => {
  const todaySyncAt = getOtherSyncLastRunAt(database, 'planningToday', locationId)

  if (!todaySyncAt) return fullSyncAt
  if (!fullSyncAt) return todaySyncAt
  return Date.parse(todaySyncAt) > Date.parse(fullSyncAt) ? todaySyncAt : fullSyncAt
}
