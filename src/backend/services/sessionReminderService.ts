import {
  listGmMembers,
  listPlanningCache,
  type AppDatabase
} from '../lib/database.js'
import type { PlanningItem } from '../types.js'
import { getAlertOperationalDayKey } from './alertService.js'
import { resolveGmExternalIds } from './gmAliases.js'
import { LogService } from './logService.js'
import { NotificationService } from './notificationService.js'

const MAX_SESSION_REMINDER_ATTEMPTS = 3
const SESSION_REMINDER_RETRY_MINUTES = 10
const SESSION_REMINDER_RETENTION_DAYS = 90

interface SessionReminderPreferenceRow {
  userId: number
  locationId: number
  locationLabel: string
  gmExternalId: string
  leadMinutes: number
}

interface SessionReminderDeliveryRow {
  sessionCacheKey: string
  attempts: number
  lastAttemptAt: string | null
  deliveredAt: string | null
}

interface SessionReminderCandidate {
  operationalDayKey: string
  item: PlanningItem
  startsAt: number
  reminderAt: number
}

interface SessionReminderWallClock {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

const sessionReminderWallClockFormatters = new Map<string, Intl.DateTimeFormat>()

const parseSessionReminderWallClock = (value: string): SessionReminderWallClock | null => {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/)

  if (!match) return null

  const wallClock = {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
    hour: Number(match[4]),
    minute: Number(match[5]),
    second: Number(match[6] || 0)
  }
  const validationDate = new Date(Date.UTC(
    wallClock.year,
    wallClock.month - 1,
    wallClock.day,
    wallClock.hour,
    wallClock.minute,
    wallClock.second
  ))

  if (
    validationDate.getUTCFullYear() !== wallClock.year
    || validationDate.getUTCMonth() + 1 !== wallClock.month
    || validationDate.getUTCDate() !== wallClock.day
    || validationDate.getUTCHours() !== wallClock.hour
    || validationDate.getUTCMinutes() !== wallClock.minute
    || validationDate.getUTCSeconds() !== wallClock.second
  ) return null

  return wallClock
}

const getSessionReminderWallClock = (instant: Date, timezone: string): SessionReminderWallClock => {
  let formatter = sessionReminderWallClockFormatters.get(timezone)

  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23'
    })
    sessionReminderWallClockFormatters.set(timezone, formatter)
  }
  const values = Object.fromEntries(formatter.formatToParts(instant).map(part => [part.type, part.value]))
  return {
    year: Number(values.year),
    month: Number(values.month),
    day: Number(values.day),
    hour: Number(values.hour),
    minute: Number(values.minute),
    second: Number(values.second)
  }
}

const wallClocksMatch = (left: SessionReminderWallClock, right: SessionReminderWallClock) => (
  left.year === right.year
  && left.month === right.month
  && left.day === right.day
  && left.hour === right.hour
  && left.minute === right.minute
  && left.second === right.second
)

// Convert a timezone-less 4escape timestamp into a real instant in APP_TIMEZONE.
// Ambiguous autumn timestamps use their first occurrence; impossible spring timestamps are rejected.
export const parseSessionReminderInstant = (value: string, timezone: string) => {
  const wallClock = parseSessionReminderWallClock(value)

  if (!wallClock) return null

  const wallClockAsUtc = Date.UTC(
    wallClock.year,
    wallClock.month - 1,
    wallClock.day,
    wallClock.hour,
    wallClock.minute,
    wallClock.second
  )
  const possibleOffsets = new Set<number>()

  // Sampling both sides of the civil time captures every offset around DST transitions.
  for (let deltaHours = -36; deltaHours <= 36; deltaHours += 3) {
    const sampleTimestamp = wallClockAsUtc + deltaHours * 60 * 60 * 1000
    const sample = new Date(sampleTimestamp)
    const sampleWallClock = getSessionReminderWallClock(sample, timezone)
    const sampleWallClockAsUtc = Date.UTC(
      sampleWallClock.year,
      sampleWallClock.month - 1,
      sampleWallClock.day,
      sampleWallClock.hour,
      sampleWallClock.minute,
      sampleWallClock.second
    )
    possibleOffsets.add(sampleWallClockAsUtc - Math.floor(sampleTimestamp / 1000) * 1000)
  }

  const matches = [...possibleOffsets]
    .map(offset => new Date(wallClockAsUtc - offset))
    .filter(candidate => wallClocksMatch(getSessionReminderWallClock(candidate, timezone), wallClock))
    .sort((left, right) => left.getTime() - right.getTime())

  return matches[0] ?? null
}

// Pick only the first assigned session of each fixed 06:00-to-06:00 operational day.
export const getFirstSessionByOperationalDay = (items: PlanningItem[]) => {
  const firstSessions = new Map<string, PlanningItem>()

  for (const item of [...items].sort((left, right) => left.start.localeCompare(right.start))) {
    const operationalDayKey = getAlertOperationalDayKey(item.start)

    if (!firstSessions.has(operationalDayKey)) {
      firstSessions.set(operationalDayKey, item)
    }
  }

  return firstSessions
}

// Return reminders whose configured lead time has elapsed while the first session is still in the future.
export const getDueSessionReminderCandidates = (
  items: PlanningItem[],
  now: Date,
  leadMinutes: number,
  timezone: string
): SessionReminderCandidate[] => {
  const nowValue = now.getTime()

  if (!Number.isFinite(nowValue)) return []

  return [...getFirstSessionByOperationalDay(items).entries()]
    .map(([operationalDayKey, item]) => {
      const startsAt = parseSessionReminderInstant(item.start, timezone)?.getTime() ?? Number.NaN
      return {
        operationalDayKey,
        item,
        startsAt,
        reminderAt: startsAt - leadMinutes * 60 * 1000
      }
    })
    .filter(candidate =>
      Number.isFinite(candidate.startsAt)
      && nowValue >= candidate.reminderAt
      && nowValue < candidate.startsAt
    )
    .sort((left, right) => left.startsAt - right.startsAt)
}

// Render the administrator placeholder that explains the configured lead duration.
export const formatSessionReminderLead = (leadMinutes: number) => {
  const hours = Math.floor(leadMinutes / 60)
  const minutes = leadMinutes % 60
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`
}

// Format a cached local game timestamp without shifting its civil date through UTC.
const formatSessionReminderGameDate = (value: string) => {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/)

  if (!match) {
    return { weekday: '', date: value.slice(0, 10), time: value }
  }

  const calendar = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12))
  const weekday = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', timeZone: 'UTC' })
    .format(calendar)
    .replace(/^./, letter => letter.toLocaleLowerCase('fr'))

  return {
    weekday,
    date: `${match[3]}/${match[2]}`,
    time: `${match[4]}:${match[5]}`
  }
}

// Read every enabled reminder together with the verified GM identity required to filter the cache.
const listSessionReminderPreferences = (database: AppDatabase) => database.prepare(`
  SELECT
    preferences.user_id AS userId,
    preferences.location_id AS locationId,
    locations.label AS locationLabel,
    profiles.gm_external_id AS gmExternalId,
    preferences.session_reminder_lead_minutes AS leadMinutes
  FROM user_notification_preferences AS preferences
  INNER JOIN user_escape_profiles AS profiles
    ON profiles.user_id = preferences.user_id
    AND profiles.location_id = preferences.location_id
  INNER JOIN escape_locations AS locations
    ON locations.id = preferences.location_id
  WHERE preferences.session_reminder_enabled = 1
    AND profiles.verified_at IS NOT NULL
  ORDER BY preferences.location_id ASC, preferences.user_id ASC
`).all() as SessionReminderPreferenceRow[]

// Atomically reserve one delivery attempt so concurrent jobs and restarts cannot send the same reminder twice.
const claimSessionReminderAttempt = (
  database: AppDatabase,
  input: {
    userId: number
    locationId: number
    operationalDayKey: string
    cacheKey: string
    attemptedAt: string
    retryCutoff: string
  }
) => database.prepare(`
  INSERT INTO session_reminder_deliveries (
    user_id, location_id, operational_day_key, session_cache_key,
    attempts, last_attempt_at, delivered_at, last_error
  ) VALUES (?, ?, ?, ?, 1, ?, NULL, NULL)
  ON CONFLICT(user_id, location_id, operational_day_key) DO UPDATE SET
    session_cache_key = excluded.session_cache_key,
    attempts = CASE
      WHEN session_reminder_deliveries.session_cache_key <> excluded.session_cache_key THEN 1
      ELSE session_reminder_deliveries.attempts + 1
    END,
    last_attempt_at = excluded.last_attempt_at,
    delivered_at = CASE
      WHEN session_reminder_deliveries.session_cache_key <> excluded.session_cache_key THEN NULL
      ELSE session_reminder_deliveries.delivered_at
    END,
    last_error = NULL
  WHERE (
      session_reminder_deliveries.session_cache_key <> excluded.session_cache_key
      AND (
        session_reminder_deliveries.delivered_at IS NOT NULL
        OR session_reminder_deliveries.last_error IS NOT NULL
        OR session_reminder_deliveries.last_attempt_at <= ?
      )
    )
    OR (
      session_reminder_deliveries.session_cache_key = excluded.session_cache_key
      AND session_reminder_deliveries.delivered_at IS NULL
      AND (
        session_reminder_deliveries.attempts < ?
        AND (
          session_reminder_deliveries.last_attempt_at IS NULL
          OR session_reminder_deliveries.last_attempt_at <= ?
        )
      )
    )
`).run(
  input.userId,
  input.locationId,
  input.operationalDayKey,
  input.cacheKey,
  input.attemptedAt,
  input.retryCutoff,
  MAX_SESSION_REMINDER_ATTEMPTS,
  input.retryCutoff
).changes === 1

// Persist the final outcome without exposing booking or customer content in application logs.
const completeSessionReminderAttempt = (
  database: AppDatabase,
  userId: number,
  locationId: number,
  operationalDayKey: string,
  cacheKey: string,
  attemptedAt: string,
  deliveredAt: string | null,
  error: string | null
) => database.prepare(`
  UPDATE session_reminder_deliveries
  SET delivered_at = ?, last_error = ?
  WHERE user_id = ?
    AND location_id = ?
    AND operational_day_key = ?
    AND session_cache_key = ?
    AND last_attempt_at = ?
`).run(
  deliveredAt,
  error?.slice(0, 500) ?? null,
  userId,
  locationId,
  operationalDayKey,
  cacheKey,
  attemptedAt
).changes === 1

// Keep durable deduplication state long enough for late planning changes without growing forever.
export const purgeSessionReminderDeliveries = (
  database: AppDatabase,
  now = new Date()
) => {
  const cutoff = new Date(now.getTime() - SESSION_REMINDER_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString()
  return database.prepare(`
    DELETE FROM session_reminder_deliveries
    WHERE COALESCE(delivered_at, last_attempt_at) < ?
  `).run(cutoff).changes
}

// Expose reminder state for focused tests and future diagnostics without leaking notification content.
export const getSessionReminderDelivery = (
  database: AppDatabase,
  userId: number,
  locationId: number,
  operationalDayKey: string
) => database.prepare(`
  SELECT
    session_cache_key AS sessionCacheKey,
    attempts,
    last_attempt_at AS lastAttemptAt,
    delivered_at AS deliveredAt
  FROM session_reminder_deliveries
  WHERE user_id = ? AND location_id = ? AND operational_day_key = ?
`).get(userId, locationId, operationalDayKey) as SessionReminderDeliveryRow | undefined

// Evaluate all enabled reminders from the local planning cache and send each operational day at most once.
export const sendDueSessionReminders = async (
  database: AppDatabase,
  timezone: string,
  notificationService: NotificationService,
  logService: LogService,
  now = new Date()
) => {
  const attemptedAt = now.toISOString()
  const retryCutoff = new Date(now.getTime() - SESSION_REMINDER_RETRY_MINUTES * 60 * 1000).toISOString()
  let attempted = 0
  let delivered = 0

  purgeSessionReminderDeliveries(database, now)

  for (const preference of listSessionReminderPreferences(database)) {
    const members = listGmMembers(database, preference.locationId)
    const aliases = new Set(resolveGmExternalIds(members, preference.gmExternalId))
    const assignedItems = listPlanningCache(database, preference.locationId)
      .filter(item => item.gmExternalIds.some(id => aliases.has(id)))
    const candidates = getDueSessionReminderCandidates(assignedItems, now, preference.leadMinutes, timezone)

    for (const candidate of candidates) {
      const claimed = claimSessionReminderAttempt(database, {
        userId: preference.userId,
        locationId: preference.locationId,
        operationalDayKey: candidate.operationalDayKey,
        cacheKey: candidate.item.cacheKey,
        attemptedAt,
        retryCutoff
      })

      if (!claimed) continue
      attempted += 1

      const formatted = formatSessionReminderGameDate(candidate.item.start)
      const bookingSearch = new URLSearchParams({
        tab: 'planning',
        locationId: String(preference.locationId),
        focus: candidate.item.cacheKey,
        focusBookingId: candidate.item.bookingId || '',
        focusStart: candidate.item.start,
        focusEnd: candidate.item.end || '',
        focusRoomId: candidate.item.roomId || '',
        focusRoomName: candidate.item.roomName
      })
      const bookingUrl = `/?${bookingSearch.toString()}`
      const payload = notificationService.buildTemplatePayload('sessionReminder', {
        etablissement: preference.locationLabel,
        jour: formatted.weekday,
        date: formatted.date,
        heure: formatted.time,
        salle: candidate.item.roomName,
        client: candidate.item.customerName || '',
        reference: candidate.item.bookingReference || '',
        nb_joueurs: candidate.item.playerCount === null ? '' : String(candidate.item.playerCount),
        delai: formatSessionReminderLead(preference.leadMinutes)
      }, {
        tag: `session-reminder-${preference.userId}-${preference.locationId}-${candidate.operationalDayKey}`,
        appUrl: `/?tab=planning&locationId=${encodeURIComponent(String(preference.locationId))}`,
        bookingUrl
      })
      const sent = await notificationService.sendToUser(preference.userId, payload)
      const wasDelivered = sent > 0

      completeSessionReminderAttempt(
        database,
        preference.userId,
        preference.locationId,
        candidate.operationalDayKey,
        candidate.item.cacheKey,
        attemptedAt,
        wasDelivered ? attemptedAt : null,
        wasDelivered ? null : 'Aucun appareil Push n\u2019a accepté la notification'
      )

      if (wasDelivered) delivered += 1

      logService.write(wasDelivered ? 'ok' : 'warning', 'session-reminder', wasDelivered
        ? 'Rappel de session accepté par le service Push'
        : 'Rappel de session non accepté par le service Push', {
        userId: preference.userId,
        locationId: preference.locationId,
        operationalDayKey: candidate.operationalDayKey,
        acceptedDeviceCount: sent
      })
    }
  }

  return { attempted, delivered }
}
