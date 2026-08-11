import {
  findLocationById,
  getUserNotificationPreference,
  listGmMembers,
  listPlanningCache,
  listUserProfilesForLocation,
  mergeEscapeRooms,
  mergeGmMembers,
  replacePlanningCache,
  setPlanningSyncError,
  upsertPlanningHistory,
  type AppDatabase
} from '../lib/database.js'
import type { PlanningItem } from '../types.js'
import { FourEscapeClient } from './fourEscapeClient.js'
import { resolveGmExternalIds } from './gmAliases.js'
import { LogService } from './logService.js'
import { NotificationService } from './notificationService.js'
import { getPlanningWindow } from './planningWindow.js'
import { readLocationCredentials } from './locationService.js'
import { realtimeService } from './realtimeService.js'
import { getReservationStatusKey, type ReservationStatusKey } from './reservationStatus.js'

const activeSyncs = new Map<number, Promise<PlanningSyncResult>>()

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

// Perform one complete platform-level planning synchronization and atomically replace the cached snapshot.
const performLocationPlanningSync = async (
  database: AppDatabase,
  encryptionKey: Buffer,
  timezone: string,
  logService: LogService,
  notificationService: NotificationService,
  locationId: number,
  trigger: 'manual' | 'automatic' | 'startup'
): Promise<PlanningSyncResult> => {
  const location = findLocationById(database, locationId)

  if (!location) {
    throw new Error('Établissement 4escape introuvable')
  }

  const range = getPlanningWindow(new Date(), timezone)
  const previous = listPlanningCache(database, locationId)

  logService.write('info', 'planning-sync', 'Synchronisation du planning démarrée', {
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
    const snapshot = await client.fetchPlanningSnapshot({
      ...credentials,
      premiseIds,
      timezone,
      start: range.start,
      end: range.end
    })

    const syncedAt = new Date().toISOString()

    mergeGmMembers(database, locationId, snapshot.planningMembers)
    mergeEscapeRooms(database, locationId, snapshot.rooms)
    upsertPlanningHistory(database, locationId, snapshot.items, syncedAt)
    replacePlanningCache(database, locationId, snapshot.items, range, syncedAt)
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

    logService.write('ok', 'planning-sync', 'Synchronisation du planning terminée', {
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
    logService.write('error', 'planning-sync', 'Synchronisation du planning échouée', {
      locationId,
      trigger,
      message
    })
    throw error
  }
}

// Reuse an in-flight synchronization so manual and automatic refreshes never duplicate expensive 4escape requests.
export const syncLocationPlanning = (
  database: AppDatabase,
  encryptionKey: Buffer,
  timezone: string,
  logService: LogService,
  notificationService: NotificationService,
  locationId: number,
  trigger: 'manual' | 'automatic' | 'startup'
) => {
  const active = activeSyncs.get(locationId)

  if (active) {
    return active
  }

  const task = performLocationPlanningSync(
    database,
    encryptionKey,
    timezone,
    logService,
    notificationService,
    locationId,
    trigger
  ).finally(() => activeSyncs.delete(locationId))

  activeSyncs.set(locationId, task)
  return task
}
