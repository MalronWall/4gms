import {
  findLocationById,
  getUserGmProfile,
  listEscapeRooms,
  listGmMembers,
  listLocationNotificationPreferences,
  listPlanningCache,
  listUserProfilesForLocation,
  type AppDatabase
} from '../lib/database.js'
import { resolveGmExternalIds } from './gmAliases.js'
import { LogService } from './logService.js'
import { NotificationService } from './notificationService.js'

export type GmAlertType = 'difficult_players' | 'partial_abandonment'

const ALERT_COPY: Record<GmAlertType, { label: string; description: string }> = {
  difficult_players: {
    label: 'Joueurs compliqués',
    description: 'Prévenir les autres GMs que vous avez des joueurs compliqués et que ça peut tourner au vinaigre'
  },
  partial_abandonment: {
    label: 'Abandon partiel',
    description: 'Préviens les autres GMs qu’au moins 1 joueur a abandonné et qu’il faudrait venir le chercher dans la salle'
  }
}

const WEEKDAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const

// Convert the current instant to a timezone-local SQL timestamp without changing the wall clock again.
const getLocalTimestamp = (now: Date, timezone: string) => {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  })
  const values = Object.fromEntries(formatter.formatToParts(now).map(part => [part.type, part.value]))
  return `${values.year}-${values.month}-${values.day} ${values.hour}:${values.minute}:${values.second}`
}

// Parse a local SQL-like timestamp into a numeric wall-clock value suitable for same-timezone comparisons.
const parseLocalWallClock = (value: string) => {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/)

  if (!match) {
    return Number.NaN
  }

  return Date.UTC(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
    Number(match[6] || 0)
  )
}

// Return the 06:00-to-06:00 operational day key used specifically by GM alerts.
export const getAlertOperationalDayKey = (localTimestamp: string) => {
  const value = parseLocalWallClock(localTimestamp)

  if (!Number.isFinite(value)) {
    return localTimestamp.slice(0, 10)
  }

  const date = new Date(value)

  if (date.getUTCHours() < 6) {
    date.setUTCDate(date.getUTCDate() - 1)
  }

  return date.toISOString().slice(0, 10)
}

// Return the support weekday associated with the 06:00 operational day.
export const getAlertOperationalWeekday = (localTimestamp: string) => {
  const dayKey = getAlertOperationalDayKey(localTimestamp)
  const value = parseLocalWallClock(`${dayKey} 12:00:00`)
  return WEEKDAY_KEYS[new Date(value).getUTCDay()] ?? 'sun'
}

// Check whether now is inside one GM's broad shift window, preserving long holes between assigned games.
export const isInsideGmAlertShift = (
  nowLocal: string,
  schedule: Array<{ start: string; end: string | null }>
) => {
  const operationalDay = getAlertOperationalDayKey(nowLocal)
  const relevant = schedule
    .filter(item => getAlertOperationalDayKey(item.start) === operationalDay)
    .map(item => ({
      start: parseLocalWallClock(item.start),
      end: item.end ? parseLocalWallClock(item.end) : parseLocalWallClock(item.start) + 60 * 60 * 1000
    }))
    .filter(item => Number.isFinite(item.start) && Number.isFinite(item.end))

  if (relevant.length === 0) {
    return false
  }

  const firstStart = Math.min(...relevant.map(item => item.start))
  const lastEnd = Math.max(...relevant.map(item => Math.max(item.start, item.end)))
  const nowValue = parseLocalWallClock(nowLocal)

  return nowValue >= firstStart - 60 * 60 * 1000 && nowValue <= lastEnd + 60 * 60 * 1000
}

// Detect the room of the sender's currently active assigned game, allowing ten minutes before and after the slot.
export const getCurrentAlertRoomId = (
  database: AppDatabase,
  timezone: string,
  userId: number,
  locationId: number,
  now = new Date()
) => {
  const selectedGmId = getUserGmProfile(database, userId, locationId)

  if (!selectedGmId) {
    return null
  }

  const members = listGmMembers(database, locationId)
  const aliases = new Set(resolveGmExternalIds(members, selectedGmId))
  const nowValue = parseLocalWallClock(getLocalTimestamp(now, timezone))
  const toleranceMs = 10 * 60 * 1000

  const matching = listPlanningCache(database, locationId)
    .filter(item => item.isBooked && item.roomId && item.gmExternalIds.some(id => aliases.has(id)))
    .map(item => {
      const start = parseLocalWallClock(item.start)
      const end = item.end ? parseLocalWallClock(item.end) : start + 60 * 60 * 1000
      return { item, start, end }
    })
    .filter(({ start, end }) =>
      Number.isFinite(start)
      && Number.isFinite(end)
      && nowValue >= start - toleranceMs
      && nowValue <= end + toleranceMs
    )
    .sort((left, right) => Math.abs(nowValue - left.start) - Math.abs(nowValue - right.start))

  return matching[0]?.item.roomId ?? null
}

// Return every room selectable when composing an alert plus the current-room suggestion when applicable.
export const getGmAlertContext = (
  database: AppDatabase,
  timezone: string,
  userId: number,
  locationId: number,
  now = new Date()
) => ({
  rooms: listEscapeRooms(database, locationId),
  suggestedRoomId: getCurrentAlertRoomId(database, timezone, userId, locationId, now)
})

// Resolve the exact alert audience used by both a manual alert and its "J'arrive" reply.
const getEligibleAlertRecipients = (
  database: AppDatabase,
  timezone: string,
  senderUserId: number,
  locationId: number
) => {
  const members = listGmMembers(database, locationId)
  const profiles = new Map(listUserProfilesForLocation(database, locationId).map(profile => [profile.userId, profile]))
  const preferences = listLocationNotificationPreferences(database, locationId)
  const planning = listPlanningCache(database, locationId)
  const nowLocal = getLocalTimestamp(new Date(), timezone)
  const operationalWeekday = getAlertOperationalWeekday(nowLocal)
  const recipients = new Set<number>()

  for (const preference of preferences) {
    if (preference.userId === senderUserId) {
      continue
    }

    const profile = profiles.get(preference.userId)
    let eligibleFromPlanning = false

    if (preference.alertsOnShiftEnabled && profile) {
      const aliases = new Set(resolveGmExternalIds(members, profile.gmExternalId))
      const schedule = planning.filter(item => item.gmExternalIds.some(id => aliases.has(id)))
      eligibleFromPlanning = isInsideGmAlertShift(nowLocal, schedule)
    }

    const eligibleFromSupport = preference.supportAlertEnabled
      && preference.supportDays.includes(operationalWeekday)

    if (eligibleFromPlanning || eligibleFromSupport) {
      recipients.add(preference.userId)
    }
  }

  return { recipients, members }
}

// Resolve the display name of the GM account sending an alert or an arrival reply.
const getSenderGmName = (
  database: AppDatabase,
  senderUserId: number,
  locationId: number,
  members: ReturnType<typeof listGmMembers>
) => {
  const senderGmId = getUserGmProfile(database, senderUserId, locationId)
  return senderGmId
    ? members.find(member => member.externalId === senderGmId)?.name || 'Un GM'
    : 'Un GM'
}

// Validate the common location, alert type and room context used by alert notifications.
const getAlertNotificationContext = (database: AppDatabase, locationId: number, roomId: string, alertType: GmAlertType) => {
  const location = findLocationById(database, locationId)

  if (!location) {
    throw new Error('Établissement introuvable')
  }

  const alert = ALERT_COPY[alertType]

  if (!alert) {
    throw new Error('Type d’alerte invalide')
  }

  const room = listEscapeRooms(database, locationId).find(candidate => candidate.externalId === roomId)

  if (!room) {
    throw new Error('Salle invalide pour cet escape')
  }

  return { location, alert, room }
}

// Resolve and notify every unique eligible GM for one manual alert.
export const sendGmAlert = async (
  database: AppDatabase,
  notificationService: NotificationService,
  logService: LogService,
  timezone: string,
  senderUserId: number,
  locationId: number,
  roomId: string,
  alertType: GmAlertType
) => {
  const { location, alert, room } = getAlertNotificationContext(database, locationId, roomId, alertType)
  const { recipients, members } = getEligibleAlertRecipients(database, timezone, senderUserId, locationId)
  const senderName = getSenderGmName(database, senderUserId, locationId, members)
  let sent = 0
  const historyBatchId = `gm-alert-${senderUserId}-${locationId}-${alertType}-${Date.now()}`

  for (const userId of recipients) {
    sent += await notificationService.sendToUser(userId, notificationService.buildTemplatePayload('gmAlert', {
      etablissement: location.label,
      type: alert.label,
      salle: room.name,
      gm: senderName,
      message: alert.description,
      location_id: String(locationId),
      room_id: roomId
    }, {
      tag: `gm-alert-${locationId}-${alertType}-${Date.now()}`
    }), { senderUserId, historyBatchId })
  }

  logService.write('ok', 'alerts', 'Alerte GM envoyée', {
    senderUserId,
    locationId,
    alertType,
    roomId,
    recipientCount: recipients.size,
    notificationCount: sent
  })

  return { recipients: recipients.size, sent }
}

// Notify the same eligible alert audience that one GM is coming to help after using the push action.
export const sendGmArrivalAlert = async (
  database: AppDatabase,
  notificationService: NotificationService,
  logService: LogService,
  timezone: string,
  senderUserId: number,
  locationId: number,
  roomId: string,
  alertType: GmAlertType
) => {
  const { location, alert, room } = getAlertNotificationContext(database, locationId, roomId, alertType)
  const { recipients, members } = getEligibleAlertRecipients(database, timezone, senderUserId, locationId)
  const senderName = getSenderGmName(database, senderUserId, locationId, members)
  let sent = 0
  const historyBatchId = `gm-arrival-${senderUserId}-${locationId}-${alertType}-${Date.now()}`

  for (const userId of recipients) {
    sent += await notificationService.sendToUser(userId, notificationService.buildTemplatePayload('gmArrival', {
      etablissement: location.label,
      type: alert.label,
      salle: room.name,
      gm: senderName,
      message: "J'arrive",
      location_id: String(locationId),
      room_id: roomId
    }, {
      tag: `gm-arrival-${locationId}-${alertType}-${Date.now()}`
    }), { senderUserId, historyBatchId })
  }

  logService.write('ok', 'alerts', 'Réponse J’arrive envoyée', {
    senderUserId,
    locationId,
    alertType,
    roomId,
    recipientCount: recipients.size,
    notificationCount: sent
  })

  return { recipients: recipients.size, sent }
}
