import {
  getUserPlanningPreferences,
  listGmMembers,
  listPlanningCache,
  type AppDatabase
} from '../lib/database.js'
import type { PlanningItem } from '../types.js'
import type { SessionReminderTarget } from '../types.js'
import { getAlertOperationalDayKey } from './alertService.js'
import { resolveGmExternalIds } from './gmAliases.js'
import { LogService } from './logService.js'
import { NotificationService } from './notificationService.js'
import { formatNotificationDate, formatNotificationRelativeDate } from './notificationSettings.js'
import { getReservationStatusKey, getReservationStatusLabel, isAnonymousReservation } from './reservationStatus.js'
import { DEFAULT_SESSION_REMINDER_LEAD_MINUTES, readSessionReminderPreferences } from './sessionReminderPreferences.js'
import { isPlanningSyncRunning } from './planningSyncHistory.js'
import { parseZonedLocalDateTime } from './zonedDateTime.js'

const MAX_SESSION_REMINDER_ATTEMPTS = 3
const SESSION_REMINDER_RETRY_MINUTES = 10
const SESSION_REMINDER_RETENTION_DAYS = 90
const SESSION_REMINDER_INITIAL_DUE_WINDOW_MINUTES = 2

interface SessionReminderPreferenceRow {
  userId: number
  locationId: number
  locationLabel: string
  gmExternalId: string
  target: SessionReminderTarget
  leadMinutes: number
}

interface SessionReminderDeliveryRow {
  sessionCacheKey: string
  attempts: number
  lastAttemptAt: string | null
  deliveredAt: string | null
  lastError?: string | null
}

interface SessionReminderCandidate {
  operationalDayKey: string
  item: PlanningItem
  startsAt: number
  reminderAt: number
}

export const parseSessionReminderInstant = parseZonedLocalDateTime

const sessionMatchesReminderTarget = (item: PlanningItem, target: SessionReminderTarget) => {
  if (target === 'on_call') {
    return item.isClosing !== true
  }

  // Fallen-game reminders must target real customer reservations only. 4escape can expose
  // technical booking-shaped events (for example FERMETURE) with isBooked=true but no
  // meaningful payment state; those must never be treated as a reserved game.
  if (!item.isBooked || isAnonymousReservation(item)) return false

  return item.paymentStatus === 'paid' || item.paymentStatus === 'unpaid'
}

// Select the first assigned daily slot, or the first reserved game of each block separated by an astreinte.
const getSessionReminderCandidates = (
  items: PlanningItem[],
  leadMinutes: number,
  timezone: string,
  target: SessionReminderTarget
): SessionReminderCandidate[] => {
  const chronologicalItems = items
    .map(item => {
      const startsAt = parseSessionReminderInstant(item.start, timezone)?.getTime() ?? Number.NaN
      return {
        operationalDayKey: getAlertOperationalDayKey(item.start),
        item,
        startsAt,
        reminderAt: startsAt - leadMinutes * 60 * 1000
      }
    })
    .filter(candidate => Number.isFinite(candidate.startsAt))
    .sort((left, right) => left.startsAt - right.startsAt)
  const dailyItems = new Map<string, typeof chronologicalItems>()

  for (const candidate of chronologicalItems) {
    const entries = dailyItems.get(candidate.operationalDayKey) ?? []
    entries.push(candidate)
    dailyItems.set(candidate.operationalDayKey, entries)
  }

  const eligibleCandidates: SessionReminderCandidate[] = []

  for (const entries of dailyItems.values()) {
    if (target === 'on_call') {
      const firstOnCall = entries.find(candidate => sessionMatchesReminderTarget(candidate.item, target))
      if (firstOnCall) eligibleCandidates.push(firstOnCall)
      continue
    }

    let mayStartBookedBlock = true
    for (const candidate of entries) {
      if (sessionMatchesReminderTarget(candidate.item, target)) {
        if (mayStartBookedBlock) eligibleCandidates.push(candidate)
        mayStartBookedBlock = false
        continue
      }

      if (candidate.item.availableOnCall === true) mayStartBookedBlock = true
    }
  }

  return eligibleCandidates
}

// New reminders are due only around their exact boundary; late-created reservations must not trigger catch-up spam.
export const getDueSessionReminderCandidates = (
  items: PlanningItem[],
  now: Date,
  leadMinutes: number,
  timezone: string,
  target: SessionReminderTarget
): SessionReminderCandidate[] => {
  const nowValue = now.getTime()
  if (!Number.isFinite(nowValue)) return []
  const dueWindow = SESSION_REMINDER_INITIAL_DUE_WINDOW_MINUTES * 60 * 1000

  return getSessionReminderCandidates(items, leadMinutes, timezone, target)
    .filter(candidate => nowValue >= candidate.reminderAt
      && nowValue < candidate.startsAt
      && nowValue < candidate.reminderAt + dueWindow)
}

// Render the administrator placeholder that explains the configured lead duration.
export const formatSessionReminderLead = (leadMinutes: number) => {
  if (leadMinutes < 60) return `${String(leadMinutes).padStart(2, '0')} min`

  const hours = Math.floor(leadMinutes / 60)
  const minutes = leadMinutes % 60
  return `${String(hours).padStart(2, '0')}h${String(minutes).padStart(2, '0')}`
}

// Format a cached local game timestamp without shifting its civil date through UTC.
const formatSessionReminderGameDate = (value: string, now: Date, timezone: string, dayStartHour: 0 | 6) => {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/)

  if (!match) {
    const date = value.slice(0, 10)
    return {
      weekday: '',
      date,
      relativeDate: formatNotificationRelativeDate(value, now, timezone, date, dayStartHour),
      time: value
    }
  }

  const calendar = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12))
  const weekday = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', timeZone: 'UTC' })
    .format(calendar)
    .replace(/^./, letter => letter.toLocaleLowerCase('fr'))

  const date = formatNotificationDate(value)
  return {
    weekday,
    date,
    relativeDate: formatNotificationRelativeDate(value, now, timezone, date, dayStartHour),
    time: `${match[4]}h${match[5]}`
  }
}

// Read every configured rule together with the verified GM identity required to filter the cache.
const listSessionReminderPreferences = (database: AppDatabase, locationId?: number) => {
  const rows = database.prepare(`
  SELECT
    preferences.user_id AS userId,
    preferences.location_id AS locationId,
    locations.label AS locationLabel,
    profiles.gm_external_id AS gmExternalId,
    preferences.session_reminder_enabled AS legacyEnabled,
    preferences.session_reminder_lead_minutes AS legacyLeadMinutes,
    preferences.session_reminders_json AS remindersJson
  FROM user_notification_preferences AS preferences
  INNER JOIN user_escape_profiles AS profiles
    ON profiles.user_id = preferences.user_id
    AND profiles.location_id = preferences.location_id
  INNER JOIN escape_locations AS locations
    ON locations.id = preferences.location_id
  WHERE profiles.verified_at IS NOT NULL
    AND (? IS NULL OR preferences.location_id = ?)
    AND (preferences.session_reminders_json <> '[]' OR preferences.session_reminder_enabled = 1)
  ORDER BY preferences.location_id ASC, preferences.user_id ASC
  `).all(locationId ?? null, locationId ?? null) as Array<{
    userId: number
    locationId: number
    locationLabel: string
    gmExternalId: string
    legacyEnabled: number
    legacyLeadMinutes: number
    remindersJson: string
  }>

  return rows.flatMap(row => {
    const stored = readSessionReminderPreferences(row.remindersJson)
    const reminders = stored.length > 0
      ? stored
      : row.legacyEnabled === 1
        ? [{
            target: 'on_call' as const,
            leadMinutes: Number.isInteger(row.legacyLeadMinutes) && row.legacyLeadMinutes >= 1 && row.legacyLeadMinutes <= 1439
              ? row.legacyLeadMinutes
              : DEFAULT_SESSION_REMINDER_LEAD_MINUTES
          }]
        : []
    return reminders.map(reminder => ({
      userId: row.userId,
      locationId: row.locationId,
      locationLabel: row.locationLabel,
      gmExternalId: row.gmExternalId,
      ...reminder
    }))
  }) satisfies SessionReminderPreferenceRow[]
}

// Atomically reserve one delivery attempt while serializing concurrent work for the same daily rule.
const claimSessionReminderAttempt = (
  database: AppDatabase,
  input: {
    userId: number
    locationId: number
    target: SessionReminderTarget
    leadMinutes: number
    operationalDayKey: string
    cacheKey: string
    attemptedAt: string
    retryCutoff: string
  }
  ) => database.prepare(`
  INSERT INTO session_reminder_deliveries_v3 (
    user_id, location_id, target, lead_minutes, operational_day_key, session_cache_key,
    attempts, last_attempt_at, delivered_at, last_error
  )
  SELECT ?, ?, ?, ?, ?, ?, 1, ?, NULL, NULL
  WHERE NOT EXISTS (
    SELECT 1
    FROM session_reminder_deliveries_v3 AS existing
    WHERE existing.user_id = ?
      AND existing.location_id = ?
      AND existing.target = ?
      AND existing.lead_minutes = ?
      AND existing.operational_day_key = ?
      AND (
        (? = 'on_call' AND existing.delivered_at IS NOT NULL)
        OR (existing.session_cache_key = ? AND existing.delivered_at IS NOT NULL)
        OR (
          existing.delivered_at IS NULL
          AND existing.last_error IS NULL
          AND existing.last_attempt_at > ?
        )
      )
  )
  ON CONFLICT(user_id, location_id, target, lead_minutes, operational_day_key, session_cache_key) DO UPDATE SET
    attempts = session_reminder_deliveries_v3.attempts + 1,
    last_attempt_at = excluded.last_attempt_at,
    last_error = NULL
  WHERE session_reminder_deliveries_v3.delivered_at IS NULL
    AND session_reminder_deliveries_v3.attempts < ?
    AND (
      session_reminder_deliveries_v3.last_attempt_at IS NULL
      OR session_reminder_deliveries_v3.last_attempt_at <= ?
    )
`).run(
  input.userId,
  input.locationId,
  input.target,
  input.leadMinutes,
  input.operationalDayKey,
  input.cacheKey,
  input.attemptedAt,
  input.userId,
  input.locationId,
  input.target,
  input.leadMinutes,
  input.operationalDayKey,
  input.target,
  input.cacheKey,
  input.retryCutoff,
  MAX_SESSION_REMINDER_ATTEMPTS,
  input.retryCutoff
).changes === 1

// Persist the final outcome without exposing booking or customer content in application logs.
const completeSessionReminderAttempt = (
  database: AppDatabase,
  userId: number,
  locationId: number,
  target: SessionReminderTarget,
  leadMinutes: number,
  operationalDayKey: string,
  cacheKey: string,
  attemptedAt: string,
  deliveredAt: string | null,
  error: string | null
) => database.prepare(`
  UPDATE session_reminder_deliveries_v3
  SET delivered_at = ?, last_error = ?
  WHERE user_id = ?
    AND location_id = ?
    AND target = ?
    AND lead_minutes = ?
    AND operational_day_key = ?
    AND session_cache_key = ?
    AND last_attempt_at = ?
`).run(
  deliveredAt,
  error?.slice(0, 500) ?? null,
  userId,
  locationId,
  target,
  leadMinutes,
  operationalDayKey,
  cacheKey,
  attemptedAt
).changes === 1

// Read one exact delivery state so only a genuine failed Push can be retried after the initial due window.
const getExactSessionReminderDelivery = (
  database: AppDatabase,
  userId: number,
  locationId: number,
  target: SessionReminderTarget,
  leadMinutes: number,
  operationalDayKey: string,
  cacheKey: string
) => database.prepare(`
  SELECT
    session_cache_key AS sessionCacheKey,
    attempts,
    last_attempt_at AS lastAttemptAt,
    delivered_at AS deliveredAt,
    last_error AS lastError
  FROM session_reminder_deliveries_v3
  WHERE user_id = ?
    AND location_id = ?
    AND target = ?
    AND lead_minutes = ?
    AND operational_day_key = ?
    AND session_cache_key = ?
`).get(userId, locationId, target, leadMinutes, operationalDayKey, cacheKey) as SessionReminderDeliveryRow | undefined

// Keep durable deduplication state long enough for late planning changes without growing forever.
export const purgeSessionReminderDeliveries = (
  database: AppDatabase,
  now = new Date(),
  locationId?: number
) => {
  const cutoff = new Date(now.getTime() - SESSION_REMINDER_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString()
  return database.prepare(`
    DELETE FROM session_reminder_deliveries_v3
    WHERE COALESCE(delivered_at, last_attempt_at) < ?
  `).run(cutoff).changes
}

// Expose reminder state for focused tests and future diagnostics without leaking notification content.
export const getSessionReminderDelivery = (
  database: AppDatabase,
  userId: number,
  locationId: number,
  operationalDayKey: string,
  target: SessionReminderTarget = 'on_call',
  leadMinutes?: number
) => database.prepare(`
  SELECT
    session_cache_key AS sessionCacheKey,
    attempts,
    last_attempt_at AS lastAttemptAt,
    delivered_at AS deliveredAt
  FROM session_reminder_deliveries_v3
  WHERE user_id = ? AND location_id = ? AND operational_day_key = ? AND target = ?
    AND (? IS NULL OR lead_minutes = ?)
  ORDER BY lead_minutes DESC, last_attempt_at DESC
  LIMIT 1
`).get(userId, locationId, operationalDayKey, target, leadMinutes ?? null, leadMinutes ?? null) as SessionReminderDeliveryRow | undefined

// Evaluate all reminder rules from the local cache and deduplicate astreintes by operational day while keeping booked games independent.
export const sendDueSessionReminders = async (
  database: AppDatabase,
  timezone: string,
  notificationService: NotificationService,
  logService: LogService,
  now = new Date(),
  locationId?: number
) => {
  const attemptedAt = now.toISOString()
  const retryCutoff = new Date(now.getTime() - SESSION_REMINDER_RETRY_MINUTES * 60 * 1000).toISOString()
  let attempted = 0
  let delivered = 0

  if (locationId === undefined) purgeSessionReminderDeliveries(database, now)

  for (const preference of listSessionReminderPreferences(database, locationId)) {
    // A concurrent refresh may change the first assigned reservation before this reminder is due.
    if (isPlanningSyncRunning(database, preference.locationId)) continue
    const members = listGmMembers(database, preference.locationId)
    const aliases = new Set(resolveGmExternalIds(members, preference.gmExternalId))
    const assignedItems = listPlanningCache(database, preference.locationId)
      .filter(item => item.gmExternalIds.some(id => aliases.has(id)))
    const initialCandidates = getDueSessionReminderCandidates(
      assignedItems,
      now,
      preference.leadMinutes,
      timezone,
      preference.target
    )
    const initialCandidateKeys = new Set(initialCandidates.map(candidate => `${candidate.operationalDayKey}:${candidate.item.cacheKey}`))
    const retryCandidates = getSessionReminderCandidates(
      assignedItems,
      preference.leadMinutes,
      timezone,
      preference.target
    ).filter(candidate => {
      if (now.getTime() < candidate.reminderAt || now.getTime() >= candidate.startsAt) return false
      const delivery = getExactSessionReminderDelivery(
        database,
        preference.userId,
        preference.locationId,
        preference.target,
        preference.leadMinutes,
        candidate.operationalDayKey,
        candidate.item.cacheKey
      )
      if (!delivery || delivery.deliveredAt || delivery.attempts >= MAX_SESSION_REMINDER_ATTEMPTS) return false
      const abandonedAttempt = !delivery.lastAttemptAt || delivery.lastAttemptAt <= retryCutoff
      return Boolean(delivery.lastError) || abandonedAttempt
    })
    const candidates = [...initialCandidates]

    for (const candidate of retryCandidates) {
      const key = `${candidate.operationalDayKey}:${candidate.item.cacheKey}`
      if (!initialCandidateKeys.has(key)) candidates.push(candidate)
    }

    for (const candidate of candidates) {
      const claimed = claimSessionReminderAttempt(database, {
        userId: preference.userId,
        locationId: preference.locationId,
        target: preference.target,
        leadMinutes: preference.leadMinutes,
        operationalDayKey: candidate.operationalDayKey,
        cacheKey: candidate.item.cacheKey,
        attemptedAt,
        retryCutoff
      })

      if (!claimed) continue
      attempted += 1

      const { dayStartHour } = getUserPlanningPreferences(database, preference.userId)
      const formatted = formatSessionReminderGameDate(candidate.item.start, now, timezone, dayStartHour)
      const payload = notificationService.buildTemplatePayload('sessionReminder', {
        etablissement: preference.locationLabel,
        jour: formatted.weekday,
        date: formatted.date,
        relative_date: formatted.relativeDate,
        heure: formatted.time,
        salle: candidate.item.roomName,
        client: candidate.item.customerName || '',
        reference: candidate.item.bookingReference || '',
        nb_joueurs: candidate.item.playerCount === null ? '' : String(candidate.item.playerCount),
        delai: formatSessionReminderLead(preference.leadMinutes),
        type_rappel: preference.target === 'on_call' ? 'Astreinte' : 'Partie réservée',
        statut: getReservationStatusLabel(getReservationStatusKey(candidate.item)),
        location_id: String(preference.locationId),
        cache_key: candidate.item.cacheKey,
        booking_id: candidate.item.bookingId || '',
        start: candidate.item.start,
        end: candidate.item.end || '',
        room_id: candidate.item.roomId || ''
      }, {
        tag: `session-reminder-${preference.userId}-${preference.locationId}-${preference.target}-${preference.leadMinutes}-${candidate.item.cacheKey}`
      })
      const sent = await notificationService.sendToUser(preference.userId, payload)
      const wasDelivered = sent > 0

      completeSessionReminderAttempt(
        database,
        preference.userId,
        preference.locationId,
        preference.target,
        preference.leadMinutes,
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
        target: preference.target,
        leadMinutes: preference.leadMinutes,
        operationalDayKey: candidate.operationalDayKey,
        acceptedDeviceCount: sent
      })
    }
  }

  return { attempted, delivered }
}
