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
  type AppDatabase
} from '../lib/database.js'
import type { PlanningItem } from '../types.js'
import { FourEscapeClient, formatPlanningComments, mergeNormalizedPlanningItems } from './fourEscapeClient.js'
import { getFourEscapePlanningDate } from './fourEscapePlanningDate.js'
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
import { beginPlanningSyncRun, finishPlanningSyncRun } from './planningSyncHistory.js'
import { getReservationStatusKey, type ReservationStatusKey } from './reservationStatus.js'

const syncQueuesByDatabase = new WeakMap<AppDatabase, Map<number, Promise<unknown>>>()
const ORDER_COMMENT_CONCURRENCY = 5

type PlanningSyncNow = Date | (() => Date)

const resolvePlanningSyncNow = (value: PlanningSyncNow) => value instanceof Date ? value : value()

interface OrderCommentsClient {
  fetchOrderComments: FourEscapeClient['fetchOrderComments']
}

// Enrich only Planning snapshots, deduplicating order requests and preserving cached comments on partial failures.
export const enrichPlanningItemsWithOrderComments = async (
  client: OrderCommentsClient,
  items: PlanningItem[],
  previousItems: PlanningItem[]
) => {
  const previousByOrderId = new Map(
    previousItems
      .filter(item => Boolean(item.orderId))
      .map(item => [item.orderId as string, item])
  )
  const previousByBookingId = new Map(
    previousItems
      .filter(item => Boolean(item.bookingId))
      .map(item => [item.bookingId as string, item])
  )
  const previousByCacheKey = new Map(previousItems.map(item => [item.cacheKey, item]))
  const findPreviousItem = (item: PlanningItem) => {
    const direct = item.orderId ? previousByOrderId.get(item.orderId) : null
    if (direct) return direct

    const fallback = (item.bookingId ? previousByBookingId.get(item.bookingId) : null)
      || previousByCacheKey.get(item.cacheKey)

    return item.orderId && fallback?.orderId && fallback.orderId !== item.orderId
      ? undefined
      : fallback
  }
  const recoveredItems = items.map(item => {
    const previous = findPreviousItem(item)

    return {
      ...item,
      orderId: item.isBooked ? item.orderId || previous?.orderId || null : null
    }
  })
  const orders = new Map<string, string>()

  for (const item of recoveredItems) {
    if (item.orderId && !orders.has(item.orderId)) {
      orders.set(item.orderId, getFourEscapePlanningDate(item.start))
    }
  }

  const commentsByOrderId = new Map<string, Awaited<ReturnType<OrderCommentsClient['fetchOrderComments']>>>()
  const failedOrderIds = new Set<string>()
  const entries = [...orders.entries()]

  for (let index = 0; index < entries.length; index += ORDER_COMMENT_CONCURRENCY) {
    const batch = entries.slice(index, index + ORDER_COMMENT_CONCURRENCY)
    const results = await Promise.all(batch.map(async ([orderId, refererDate]) => {
      try {
        return { orderId, comments: await client.fetchOrderComments(orderId, refererDate), failed: false as const }
      } catch {
        return { orderId, comments: [], failed: true as const }
      }
    }))

    for (const result of results) {
      if (result.failed) {
        failedOrderIds.add(result.orderId)
      } else {
        commentsByOrderId.set(result.orderId, result.comments)
      }
    }
  }

  const enrichedItems = recoveredItems.map(item => {
    const previous = findPreviousItem(item)
    const orderComments = !item.isBooked
      ? []
      : item.orderId && commentsByOrderId.has(item.orderId)
        ? commentsByOrderId.get(item.orderId) || []
        : item.orderId && failedOrderIds.has(item.orderId)
          ? previous?.orderComments ?? []
          : item.orderComments ?? previous?.orderComments ?? []

    return {
      ...item,
      orderComments,
      observations: formatPlanningComments(item.bookingObservation, item.clientObservation, orderComments)
    }
  })

  return {
    items: enrichedItems,
    requestedOrderCount: orders.size,
    failedOrderCount: failedOrderIds.size
  }
}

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
  previousItem: PlanningItem
  currentItem: PlanningItem | null
  previousStatus: ReservationStatusKey
  currentStatus: ReservationStatusKey
}

export type ReservationNotificationKind = 'booked' | 'cancellation' | 'anonymous' | 'unfinalized'

const hasSamePlanningAssignments = (left: PlanningItem, right: PlanningItem) => (
  left.gmExternalIds.length === right.gmExternalIds.length
  && left.gmExternalIds.every(id => right.gmExternalIds.includes(id))
)

const hasSamePhysicalSlot = (left: PlanningItem, right: PlanningItem) => (
  left.start === right.start
  && (left.roomId ? `room:${left.roomId}` : `name:${left.roomName}`)
    === (right.roomId ? `room:${right.roomId}` : `name:${right.roomName}`)
)

// Match every current row only once, preferring cache key, stable booking id, then the physical slot.
const findPreviousPlanningItemIndex = (
  previous: PlanningItem[],
  item: PlanningItem,
  availableIndexes: Set<number>
) => {
  const find = (predicate: (candidate: PlanningItem) => boolean) => {
    for (const index of availableIndexes) {
      const candidate = previous[index]
      if (candidate && predicate(candidate)) return index
    }
    return -1
  }

  const directIndex = find(candidate => candidate.cacheKey === item.cacheKey)
  if (directIndex >= 0) return directIndex

  if (item.bookingId) {
    const bookingIndex = find(candidate => candidate.bookingId === item.bookingId)
    if (bookingIndex >= 0) return bookingIndex
  }

  return find(candidate => hasSamePhysicalSlot(candidate, item))
}

// Return every user-visible reservation status change between two complete planning snapshots.
export const findReservationTransitions = (previous: PlanningItem[], current: PlanningItem[]): ReservationTransition[] => {
  const availableIndexes = new Set(previous.map((_, index) => index))
  const transitions: ReservationTransition[] = []

  for (const item of current) {
    const previousIndex = findPreviousPlanningItemIndex(previous, item, availableIndexes)

    if (previousIndex < 0) continue

    const before = previous[previousIndex]
    if (!before) continue
    availableIndexes.delete(previousIndex)

    const previousStatus = getReservationStatusKey(before)
    const currentStatus = getReservationStatusKey(item)

    if (
      previousStatus !== currentStatus
      || !hasSamePlanningAssignments(before, item)
      || before.isClosing === true !== (item.isClosing === true)
    ) {
      transitions.push({ item, previousItem: before, currentItem: item, previousStatus, currentStatus })
    }
  }

  for (const previousIndex of availableIndexes) {
    const before = previous[previousIndex]
    if (!before) continue

    const previousStatus = getReservationStatusKey(before)
    if (previousStatus === 'open' && before.isClosing !== true) continue

    transitions.push({
      item: before,
      previousItem: before,
      currentItem: null,
      previousStatus,
      currentStatus: 'open'
    })
  }

  return transitions
}

// Classify one transition for a specific GM, including removals and assignment changes.
export const classifyReservationNotification = (
  transition: ReservationTransition,
  aliases: Set<string>
): ReservationNotificationKind | null => {
  const wasAssigned = transition.previousItem.gmExternalIds.some(id => aliases.has(id))
  const isAssigned = transition.currentItem?.gmExternalIds.some(id => aliases.has(id)) ?? false

  if (!wasAssigned && !isAssigned) return null

  if (wasAssigned && !isAssigned) {
    return transition.previousStatus === 'open' ? null : 'cancellation'
  }

  if (!wasAssigned && isAssigned) {
    if (transition.currentStatus === 'open') return null
    return transition.currentStatus === 'in_progress' ? 'anonymous' : 'booked'
  }

  if (transition.previousStatus === transition.currentStatus) return null

  if (transition.currentStatus === 'open') {
    return transition.previousStatus === 'in_progress' ? 'unfinalized' : 'cancellation'
  }

  return transition.currentStatus === 'in_progress' ? 'anonymous' : 'booked'
}

export type PlanningTransitionTemplate = 'reservation' | 'closure' | 'assignment'

// Choose the specialized visual template for reservation, assignment and closure-state changes.
export const classifyPlanningTransitionTemplate = (
  transition: ReservationTransition,
  aliases: Set<string>
): PlanningTransitionTemplate | null => {
  const wasAssigned = transition.previousItem.gmExternalIds.some(id => aliases.has(id))
  const isAssigned = transition.currentItem?.gmExternalIds.some(id => aliases.has(id)) ?? false

  if ((transition.previousItem.isClosing === true) !== (transition.currentItem?.isClosing === true)) {
    return wasAssigned || isAssigned ? 'closure' : null
  }

  if (
    wasAssigned !== isAssigned
    && transition.previousItem.isBooked
    && transition.currentItem?.isBooked
  ) {
    return 'assignment'
  }

  return classifyReservationNotification(transition, aliases) ? 'reservation' : null
}

const reservationNotificationEnabled = (
  preference: ReturnType<typeof getUserNotificationPreference>,
  kind: ReservationNotificationKind
) => ({
  booked: preference.reservationBookedEnabled,
  cancellation: preference.reservationCancellationEnabled,
  anonymous: preference.reservationAnonymousEnabled,
  unfinalized: preference.reservationUnfinalizedEnabled
}[kind])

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
    const preference = getUserNotificationPreference(database, profile.userId, locationId)
    if (!preference.enabled) continue

    const aliases = new Set(resolveGmExternalIds(members, profile.gmExternalId))

    for (const transition of transitions) {
      const kind = classifyReservationNotification(transition, aliases)
      const template = classifyPlanningTransitionTemplate(transition, aliases)
      if (!template) continue

      if (template === 'closure') {
        if (!preference.reservationClosureEnabled) continue
        const closureItem = {
          ...(transition.currentItem ?? transition.item),
          isClosing: transition.currentItem?.isClosing === true
        }
        sent += await notificationService.sendPlanningClosure(
          profile.userId,
          locationId,
          locationLabel,
          closureItem,
          transition.previousStatus,
          transition.currentStatus
        )
        continue
      }

      if (!kind || !reservationNotificationEnabled(preference, kind)) continue

      const parameters = [
        profile.userId,
        locationId,
        locationLabel,
        transition.item,
        transition.previousStatus,
        transition.currentStatus
      ] as const

      if (template === 'assignment') {
        const assignmentType = transition.currentItem?.gmExternalIds.some(id => aliases.has(id))
          ? 'Attribution'
          : 'Désattribution'
        sent += await notificationService.sendPlanningAssignment(...parameters, assignmentType)
      } else {
        sent += await notificationService.sendPlanningTransition(...parameters)
      }
    }
  }

  return sent
}

// Serialize planning refreshes per location so a short-day update can never race a full cache replacement.
const enqueueLocationPlanningSync = <T>(database: AppDatabase, locationId: number, operation: () => Promise<T>): Promise<T> => {
  const syncQueues = syncQueuesByDatabase.get(database) ?? new Map<number, Promise<unknown>>()
  syncQueuesByDatabase.set(database, syncQueues)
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

  const runId = beginPlanningSyncRun(database, locationId, 'all', trigger)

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
    const mergedItems = mergeNormalizedPlanningItems(snapshots.map(part => part.items))
    const commentEnrichment = await enrichPlanningItemsWithOrderComments(client, mergedItems, previous)
    const snapshot = {
      items: commentEnrichment.items,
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

    if (commentEnrichment.failedOrderCount > 0) {
      logService.write('warning', 'planning-comments', 'Certains commentaires 4escape n’ont pas pu être actualisés', {
        locationId,
        requestedOrderCount: commentEnrichment.requestedOrderCount,
        failedOrderCount: commentEnrichment.failedOrderCount
      })
    }
    const syncedAt = new Date().toISOString()

    database.transaction(() => {
      mergeGmMembers(database, locationId, snapshot.planningMembers)
      mergeEscapeRooms(database, locationId, snapshot.rooms)
      replacePlanningCache(database, locationId, snapshot.items, range, syncedAt)
      setOtherSyncLastRunAt(database, 'planningToday', locationId, syncedAt)
    })()
    finishPlanningSyncRun(database, locationId, runId, { syncedAt, itemCount: snapshot.items.length })
    const members = listGmMembers(database, locationId)
    const previousInRange = previous.filter(item => isPlanningItemInsideOperationalWindow(item.start, range))
    const transitions = previousInRange.length > 0
      ? findReservationTransitions(previousInRange, snapshot.items)
      : []
    const notificationsSent = await notifyReservationTransitions(
      database,
      notificationService,
      locationId,
      location.label,
      members,
      transitions
    ).catch(error => {
      logService.write('error', 'push', 'Échec des notifications après la synchronisation du planning', {
        locationId,
        message: error instanceof Error ? error.message : 'Erreur de notification inconnue'
      })
      return 0
    })

    logService.write('ok', 'planning-sync', 'Synchronisation du cache planning terminée', {
      locationId,
      trigger,
      itemCount: snapshot.items.length,
      daysRequested: snapshot.diagnostics.daysRequested,
      rawEventCount: snapshot.diagnostics.rawEventCount,
      populatedDayCount: snapshot.diagnostics.populatedDayCount,
      notificationsSent
    })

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
    finishPlanningSyncRun(database, locationId, runId, { error: message })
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
  const cachedPlanning = listPlanningCache(database, locationId)
  const previous = cachedPlanning.filter(item => isPlanningItemInsideOperationalWindow(item.start, currentRange))

  const runId = beginPlanningSyncRun(database, locationId, 'today', trigger)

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
    const scopedItems = snapshot.items.filter(item => isPlanningItemInsideOperationalWindow(item.start, range))
    const commentEnrichment = await enrichPlanningItemsWithOrderComments(client, scopedItems, cachedPlanning)
    const items = commentEnrichment.items
    const currentItems = items.filter(item => isPlanningItemInsideOperationalWindow(item.start, currentRange))
    const syncedAt = new Date().toISOString()

    if (commentEnrichment.failedOrderCount > 0) {
      logService.write('warning', 'planning-comments', 'Certains commentaires 4escape n’ont pas pu être actualisés', {
        locationId,
        requestedOrderCount: commentEnrichment.requestedOrderCount,
        failedOrderCount: commentEnrichment.failedOrderCount
      })
    }

    database.transaction(() => {
      mergeGmMembers(database, locationId, snapshot.planningMembers)
      mergeEscapeRooms(database, locationId, snapshot.rooms)
      replacePlanningCacheRange(database, locationId, range.start, range.end, items, syncedAt)
      setOtherSyncLastRunAt(database, 'planningToday', locationId, syncedAt)
    })()
    finishPlanningSyncRun(database, locationId, runId, { syncedAt, itemCount: items.length })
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
    ).catch(error => {
      logService.write('error', 'push', 'Échec des notifications après la synchronisation du planning', {
        locationId,
        message: error instanceof Error ? error.message : 'Erreur de notification inconnue'
      })
      return 0
    })

    logService.write('ok', 'planning-today-sync', 'Synchronisation du planning de la journée terminée', {
      locationId,
      trigger,
      itemCount: items.length,
      daysRequested: snapshot.diagnostics.daysRequested,
      notificationsSent
    })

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
    finishPlanningSyncRun(database, locationId, runId, { error: message })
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
) => enqueueLocationPlanningSync(database, locationId, () => performLocationPlanningSync(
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
) => enqueueLocationPlanningSync(database, locationId, () => performLocationPlanningTodaySync(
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
