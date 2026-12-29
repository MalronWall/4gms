import {
  findLocationById,
  getUserGmProfile,
  listGmMembers,
  listPlanningCache,
  listPlanningHistorySessionCandidates,
  listRecordedBookingSessionIds,
  markPlanningHistorySessionRecorded,
  type AppDatabase
} from '../lib/database.js'
import { FourEscapeActionError, FourEscapeClient, type BookingSessionActionInput } from './fourEscapeClient.js'
import { getFourEscapePlanningDate } from './fourEscapePlanningDate.js'
import { resolveGmExternalIds } from './gmAliases.js'
import { realtimeService } from './realtimeService.js'
import { shiftCivilDay } from './statsSyncService.js'
import { readUserEscapeCredentials } from './userEscapeCredentialService.js'
import type { PlanningItem } from '../types.js'

export const MAX_SESSION_PHOTO_BYTES = 12 * 1024 * 1024

export interface BookingSessionMutation {
  photo: BookingSessionActionInput['photo']
  missionSucceeded: boolean
  score: string
  timeMinutes: number
  timeSeconds: number
  ratingGameMaster: boolean
  videoUrl: string
  sendThanks: boolean
}

// Format one current instant as a sortable local planning timestamp.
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
  return `${values.year}-${values.month}-${values.day}T${values.hour}:${values.minute}:${values.second}`
}

// Return the exact two-week local wall-clock window displayed by the recording queue.
export const getUnrecordedSessionRange = (now: Date, timezone: string) => {
  const end = getLocalTimestamp(now, timezone)
  const startDay = shiftCivilDay(end.slice(0, 10), -14)
  return {
    start: `${startDay}${end.slice(10)}`,
    end
  }
}

interface SessionCandidateState {
  candidate: PlanningItem | null
  candidatePriority: number
  remotelyRecorded: boolean
}

// Merge the slower Stats history with today's fresher Planning cache without duplicating bookings.
const listUnrecordedSessionCandidates = (
  database: AppDatabase,
  locationId: number,
  timezone: string,
  now: Date
) => {
  const range = getUnrecordedSessionRange(now, timezone)
  const currentCivilDayStart = `${range.end.slice(0, 10)}T00:00:00`
  const durableRecordedIds = new Set(listRecordedBookingSessionIds(database, locationId))
  const candidates = new Map<string, SessionCandidateState>()

  const mergeItem = (item: PlanningItem, priority: number) => {
    const bookingId = item.bookingId?.trim()
    const start = item.start.replace(' ', 'T').slice(0, 19)

    if (!item.isBooked || !bookingId || start < range.start || start >= range.end) {
      return
    }

    const state = candidates.get(bookingId) ?? {
      candidate: null,
      candidatePriority: -1,
      remotelyRecorded: false
    }

    if (item.isSessionRecorded === true) {
      state.remotelyRecorded = true
    } else if (item.isSessionRecorded === false && priority >= state.candidatePriority) {
      state.candidate = item
      state.candidatePriority = priority
    }

    candidates.set(bookingId, state)
  }

  for (const item of listPlanningHistorySessionCandidates(database, locationId, range.start, range.end)) {
    mergeItem(item, 1)
  }

  // Planning is refreshed more often than Stats, so use its current civil-day rows as the
  // presentation source when the same booking exists in both stores. Older cache rows are not
  // merged because the multi-week Planning cache can intentionally outlive a daily refresh.
  for (const item of listPlanningCache(database, locationId)) {
    const start = item.start.replace(' ', 'T').slice(0, 19)

    if (start >= currentCivilDayStart && start < range.end) {
      mergeItem(item, 2)
    }
  }

  const items = [...candidates.entries()]
    .filter(([bookingId, state]) => !durableRecordedIds.has(bookingId) && !state.remotelyRecorded && state.candidate)
    .map(([, state]) => state.candidate as PlanningItem)
    .sort((left, right) => right.start.localeCompare(left.start) || left.roomName.localeCompare(right.roomName, 'fr'))

  return { range, items }
}

// Keep only sessions owned by the effective Game Master and already ended in APP_TIMEZONE.
export const listUserUnrecordedSessions = (
  database: AppDatabase,
  userId: number,
  locationId: number,
  timezone: string,
  now = new Date()
) => {
  const selectedGmId = getUserGmProfile(database, userId, locationId)

  if (!selectedGmId) {
    throw new FourEscapeActionError('Sélectionne d’abord ton identité Game Master', 409)
  }

  const aliases = new Set(resolveGmExternalIds(listGmMembers(database, locationId), selectedGmId))
  const { range, items: candidates } = listUnrecordedSessionCandidates(database, locationId, timezone, now)
  const ignored = new Set((database.prepare(
    'SELECT booking_id FROM ignored_recordings WHERE user_id = ? AND location_id = ?'
  ).all(userId, locationId) as { booking_id: string }[]).map(row => row.booking_id))
  const items = candidates
    .filter(item => !item.bookingId || !ignored.has(item.bookingId))
    .filter(item => item.gmExternalIds.some(id => aliases.has(id)))
    .filter(item => {
      const effectiveEnd = (item.end || item.start).replace(' ', 'T').slice(0, 19)
      return effectiveEnd <= range.end
    })

  return { range, items }
}

const activeBookingSessionMutations = new Set<string>()

// Execute an ordered personal-account mutation and never retry after the first remote write starts.
export const recordUserBookingSession = async (
  database: AppDatabase,
  encryptionKey: Buffer,
  userId: number,
  locationId: number,
  bookingId: string,
  mutation: BookingSessionMutation,
  timezone: string,
  now = new Date()
) => {
  const lockKey = `${userId}:${locationId}:${bookingId}`

  if (activeBookingSessionMutations.has(lockKey)) {
    throw new FourEscapeActionError('Cette session est déjà en cours d’enregistrement', 409)
  }

  const location = findLocationById(database, locationId)

  if (!location) {
    throw new FourEscapeActionError('Établissement introuvable', 404)
  }

  const selectedGmId = getUserGmProfile(database, userId, locationId)

  if (!selectedGmId) {
    throw new FourEscapeActionError('Sélectionne d’abord ton identité Game Master', 409)
  }

  const aliases = new Set(resolveGmExternalIds(listGmMembers(database, locationId), selectedGmId))
  const { range, items } = listUnrecordedSessionCandidates(database, locationId, timezone, now)
  const item = items.find(candidate => candidate.bookingId === bookingId) ?? null

  if (!item || !item.gmExternalIds.some(id => aliases.has(id))) {
    throw new FourEscapeActionError('Cette partie ne fait plus partie de tes sessions à enregistrer', 409)
  }

  const effectiveEnd = (item.end || item.start).replace(' ', 'T').slice(0, 19)

  if (effectiveEnd > range.end) {
    throw new FourEscapeActionError('Cette partie n’est pas encore terminée', 409)
  }

  const credentials = readUserEscapeCredentials(database, encryptionKey, userId, locationId)
  const premiseIds = location.premises.map(premise => premise.id)
  const loginPremises = premiseIds.length > 0 ? premiseIds : [undefined]
  let lastAuthenticationError: unknown = null

  activeBookingSessionMutations.add(lockKey)

  try {
    for (const premiseId of loginPremises) {
      const client = new FourEscapeClient(location.baseUrl)

      try {
        const result = await client.recordBookingSession({
          ...credentials,
          premiseId,
          bookingId,
          date: getFourEscapePlanningDate(item.start),
          ...mutation
        })
        const syncedAt = new Date().toISOString()
        markPlanningHistorySessionRecorded(database, locationId, bookingId, true, syncedAt)
        realtimeService.publish({ type: 'stats-updated', locationId, syncedAt })
        return result
      } catch (error) {
        if (error instanceof FourEscapeActionError && error.sessionRecorded) {
          const syncedAt = new Date().toISOString()
          markPlanningHistorySessionRecorded(database, locationId, bookingId, true, syncedAt)
          realtimeService.publish({ type: 'stats-updated', locationId, syncedAt })
          throw error
        }

        if (!(error instanceof FourEscapeActionError) || error.step !== 'authentication') {
          throw error
        }

        lastAuthenticationError = error
      }
    }

    throw lastAuthenticationError || new FourEscapeActionError('Impossible de se connecter à 4escape avec tes identifiants enregistrés', 401)
  } finally {
    activeBookingSessionMutations.delete(lockKey)
  }
}
