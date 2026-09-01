import cron from 'node-cron'
import { getSetting, setSetting, type AppDatabase } from '../lib/database.js'

export type OtherSyncKey = 'planningToday' | 'planning' | 'stats' | 'gmMembers' | 'availabilityCatalog'
export type OtherSyncUnit = 'months' | 'weeks' | 'days' | 'hours' | 'minutes' | 'cron'
export type OtherSyncWeekday = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun'
export type OtherSyncScopeKind = 'pastDays' | 'calendarWeeks'
export type OtherSyncScopeUnit = 'days' | 'weeks'

export interface OtherSyncSchedule {
  unit: OtherSyncUnit
  every: number
  dayOfMonth: number
  weekday: OtherSyncWeekday
  time: string
  cron: string
}

export interface OtherSyncScope {
  kind: OtherSyncScopeKind
  label: string
  unit: OtherSyncScopeUnit
  value: number
  defaultValue: number
  min: number
  max: number
}

export interface OtherSyncSetting {
  key: OtherSyncKey
  label: string
  description: string
  schedule: OtherSyncSchedule
  defaultSchedule: OtherSyncSchedule
  scope: OtherSyncScope | null
}

const PLANNING_SYNC_INTERVAL_SETTING = 'planning_sync_interval_minutes'
const STATS_SYNC_INTERVAL_SETTING = 'stats_sync_interval_minutes'
const GM_SYNC_INTERVAL_SETTING = 'gm_sync_interval_minutes'
const AVAILABILITY_CATALOG_SYNC_INTERVAL_SETTING = 'availability_catalog_sync_interval_minutes'
const PLANNING_TODAY_SYNC_SCHEDULE_SETTING = 'planning_today_sync_schedule'
const PLANNING_SYNC_SCHEDULE_SETTING = 'planning_sync_schedule'
const STATS_SYNC_SCHEDULE_SETTING = 'stats_sync_schedule'
const GM_SYNC_SCHEDULE_SETTING = 'gm_sync_schedule'
const AVAILABILITY_CATALOG_SYNC_SCHEDULE_SETTING = 'availability_catalog_sync_schedule'
const PLANNING_TODAY_SYNC_SCOPE_SETTING = 'planning_today_sync_past_days'
const PLANNING_SYNC_SCOPE_SETTING = 'planning_sync_calendar_weeks'
const STATS_SYNC_SCOPE_SETTING = 'stats_sync_past_days'
export const DEFAULT_PLANNING_TODAY_SYNC_INTERVAL_MINUTES = 10
export const DEFAULT_PLANNING_SYNC_INTERVAL_MINUTES = 30
export const DEFAULT_STATS_SYNC_INTERVAL_MINUTES = 30
export const DEFAULT_GM_SYNC_INTERVAL_MINUTES = 24 * 60
export const DEFAULT_AVAILABILITY_CATALOG_SYNC_INTERVAL_MINUTES = 7 * 24 * 60

const WEEKDAYS: OtherSyncWeekday[] = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
const UNITS: OtherSyncUnit[] = ['months', 'weeks', 'days', 'hours', 'minutes', 'cron']
const CRON_MONTH_NAMES: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12
}
const CRON_WEEKDAY_NAMES: Record<string, number> = {
  sun: 0,
  mon: 1,
  tue: 2,
  wed: 3,
  thu: 4,
  fri: 5,
  sat: 6
}

const DEFAULT_SCHEDULE_BY_KEY: Record<OtherSyncKey, OtherSyncSchedule> = {
  planningToday: {
    unit: 'minutes',
    every: DEFAULT_PLANNING_TODAY_SYNC_INTERVAL_MINUTES,
    dayOfMonth: 1,
    weekday: 'mon',
    time: '06:00',
    cron: '*/10 * * * *'
  },
  planning: {
    unit: 'minutes',
    every: DEFAULT_PLANNING_SYNC_INTERVAL_MINUTES,
    dayOfMonth: 1,
    weekday: 'mon',
    time: '06:00',
    cron: '*/30 * * * *'
  },
  stats: {
    unit: 'minutes',
    every: DEFAULT_STATS_SYNC_INTERVAL_MINUTES,
    dayOfMonth: 1,
    weekday: 'mon',
    time: '06:00',
    cron: '*/30 * * * *'
  },
  gmMembers: {
    unit: 'days',
    every: 1,
    dayOfMonth: 1,
    weekday: 'mon',
    time: '06:00',
    cron: '0 6 * * *'
  },
  availabilityCatalog: {
    unit: 'weeks',
    every: 1,
    dayOfMonth: 1,
    weekday: 'mon',
    time: '06:00',
    cron: '0 6 * * 1'
  }
}

type OtherSyncScopeDefinition = Omit<OtherSyncScope, 'value'> & { settingKey: string }

const SCOPE_BY_KEY: Record<OtherSyncKey, OtherSyncScopeDefinition | null> = {
  planningToday: {
    kind: 'pastDays',
    label: 'Jours passés à inclure',
    unit: 'days',
    defaultValue: 0,
    min: 0,
    max: 30,
    settingKey: PLANNING_TODAY_SYNC_SCOPE_SETTING
  },
  planning: {
    kind: 'calendarWeeks',
    label: 'Semaines calendaires en cache',
    unit: 'weeks',
    defaultValue: 3,
    min: 1,
    max: 4,
    settingKey: PLANNING_SYNC_SCOPE_SETTING
  },
  stats: {
    kind: 'pastDays',
    label: 'Jours passés à réactualiser',
    unit: 'days',
    defaultValue: 14,
    min: 14,
    max: 92,
    settingKey: STATS_SYNC_SCOPE_SETTING
  },
  gmMembers: null,
  availabilityCatalog: null
}

const SETTING_BY_KEY: Record<OtherSyncKey, { scheduleKey: string; legacyIntervalKey?: string; defaultIntervalMinutes: number }> = {
  planningToday: {
    scheduleKey: PLANNING_TODAY_SYNC_SCHEDULE_SETTING,
    defaultIntervalMinutes: DEFAULT_PLANNING_TODAY_SYNC_INTERVAL_MINUTES
  },
  planning: {
    scheduleKey: PLANNING_SYNC_SCHEDULE_SETTING,
    legacyIntervalKey: PLANNING_SYNC_INTERVAL_SETTING,
    defaultIntervalMinutes: DEFAULT_PLANNING_SYNC_INTERVAL_MINUTES
  },
  stats: {
    scheduleKey: STATS_SYNC_SCHEDULE_SETTING,
    legacyIntervalKey: STATS_SYNC_INTERVAL_SETTING,
    defaultIntervalMinutes: DEFAULT_STATS_SYNC_INTERVAL_MINUTES
  },
  gmMembers: {
    scheduleKey: GM_SYNC_SCHEDULE_SETTING,
    legacyIntervalKey: GM_SYNC_INTERVAL_SETTING,
    defaultIntervalMinutes: DEFAULT_GM_SYNC_INTERVAL_MINUTES
  },
  availabilityCatalog: {
    scheduleKey: AVAILABILITY_CATALOG_SYNC_SCHEDULE_SETTING,
    legacyIntervalKey: AVAILABILITY_CATALOG_SYNC_INTERVAL_SETTING,
    defaultIntervalMinutes: DEFAULT_AVAILABILITY_CATALOG_SYNC_INTERVAL_MINUTES
  }
}

// Clone a schedule so callers never mutate shared defaults.
const cloneSchedule = (schedule: OtherSyncSchedule): OtherSyncSchedule => ({ ...schedule })

// Validate the editable range used by one synchronization without silently rounding it.
export const normalizeOtherSyncScopeValue = (key: OtherSyncKey, value: unknown) => {
  const definition = SCOPE_BY_KEY[key]

  if (!definition) {
    if (value !== undefined && value !== null) {
      throw new Error('Cette actualisation ne possède pas de durée configurable')
    }

    return null
  }

  const parsed = typeof value === 'number'
    ? value
    : typeof value === 'string' && value.trim()
      ? Number(value)
      : Number.NaN

  if (!Number.isInteger(parsed) || parsed < definition.min || parsed > definition.max) {
    throw new Error(`La durée doit être un nombre entier compris entre ${definition.min} et ${definition.max}`)
  }

  return parsed
}

// Read one persisted synchronization range, falling back safely when a legacy value is absent or invalid.
export const getOtherSyncScopeValue = (database: AppDatabase, key: OtherSyncKey) => {
  const definition = SCOPE_BY_KEY[key]

  if (!definition) return null

  const storedValue = getSetting(database, definition.settingKey)

  if (storedValue === null) return definition.defaultValue

  try {
    return normalizeOtherSyncScopeValue(key, storedValue) ?? definition.defaultValue
  } catch {
    return definition.defaultValue
  }
}

// Persist one validated synchronization range in the shared application settings table.
export const setOtherSyncScopeValue = (database: AppDatabase, key: OtherSyncKey, value: unknown) => {
  const scopeValue = normalizeOtherSyncScopeValue(key, value)
  const definition = SCOPE_BY_KEY[key]

  if (definition && scopeValue !== null) {
    setSetting(database, definition.settingKey, String(scopeValue))
  }

  return scopeValue
}

// Attach editable metadata to the persisted value returned to the administrator interface.
const getOtherSyncScope = (database: AppDatabase, key: OtherSyncKey): OtherSyncScope | null => {
  const definition = SCOPE_BY_KEY[key]

  if (!definition) return null

  const { settingKey: _settingKey, ...metadata } = definition
  return {
    ...metadata,
    value: getOtherSyncScopeValue(database, key) ?? definition.defaultValue
  }
}

// Validate a HH:mm value used by calendar-based schedules.
const normalizeTime = (value: unknown) => {
  const time = typeof value === 'string' ? value.trim() : ''

  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) {
    throw new Error('L’heure doit être au format HH:mm')
  }

  return time
}

// Accept only the CRON subset implemented by the minute matcher so validation and execution cannot diverge.
const isSupportedCronField = (
  expression: string,
  min: number,
  max: number,
  names: Record<string, number> = {}
) => expression.split(',').every(rawPart => {
  const part = rawPart.trim().toLowerCase()
  const match = /^(\*|[a-z]{3}|\d+)(?:-([a-z]{3}|\d+))?(?:\/([1-9]\d*))?$/.exec(part)

  if (!match) return false

  const [, rawStart, rawEnd, rawStep] = match
  if (rawStep && rawStart !== '*' && !rawEnd) return false

  const parse = (value: string) => value in names ? names[value] ?? null : /^\d+$/.test(value) ? Number(value) : null
  const start = rawStart === '*' ? min : parse(rawStart || '')
  const end = rawStart === '*' ? max : rawEnd ? parse(rawEnd) : start

  return start !== null && end !== null && start >= min && end <= max && start <= end
})

const isSupportedCronExpression = (expression: string) => {
  const fields = expression.trim().split(/\s+/)

  if (fields.length !== 5) return false

  return isSupportedCronField(fields[0] || '', 0, 59)
    && isSupportedCronField(fields[1] || '', 0, 23)
    && isSupportedCronField(fields[2] || '', 1, 31)
    && isSupportedCronField(fields[3] || '', 1, 12, CRON_MONTH_NAMES)
    && isSupportedCronField(fields[4] || '', 0, 7, CRON_WEEKDAY_NAMES)
}

// Validate an administrator-defined maintenance schedule.
export const normalizeOtherSyncSchedule = (value: unknown): OtherSyncSchedule => {
  if (!value || typeof value !== 'object') {
    throw new Error('Planification invalide')
  }

  const input = value as Partial<OtherSyncSchedule>
  const unit = input.unit

  if (!unit || !UNITS.includes(unit)) {
    throw new Error('Unité de planification invalide')
  }

  const every = Number(input.every ?? 1)
  const dayOfMonth = Number(input.dayOfMonth ?? 1)
  const weekday = input.weekday ?? 'mon'
  const time = typeof input.time === 'string' && input.time.trim() ? normalizeTime(input.time) : '06:00'
  const cronExpression = typeof input.cron === 'string' ? input.cron.trim() : ''

  if (unit !== 'cron' && (!Number.isInteger(every) || every < 1 || every > 525_600)) {
    throw new Error('La fréquence doit être un nombre entier supérieur ou égal à 1')
  }

  if (!Number.isInteger(dayOfMonth) || dayOfMonth < 1 || dayOfMonth > 31) {
    throw new Error('Le jour du mois doit être compris entre 1 et 31')
  }

  if (!WEEKDAYS.includes(weekday)) {
    throw new Error('Le jour de la semaine est invalide')
  }

  if (unit === 'cron' && (!cronExpression || !cron.validate(cronExpression) || !isSupportedCronExpression(cronExpression))) {
    throw new Error('Expression CRON invalide ou non prise en charge : utilise 5 champs simples (valeurs, listes, plages ou pas)')
  }

  return {
    unit,
    every: unit === 'cron' ? 1 : every,
    dayOfMonth,
    weekday,
    time,
    cron: cronExpression || '0 6 * * *'
  }
}

// Convert a legacy minute interval into the new schedule format without changing its elapsed-time behavior.
const scheduleFromLegacyInterval = (key: OtherSyncKey, intervalMinutes: number) => {
  const definition = SETTING_BY_KEY[key]

  if (intervalMinutes === definition.defaultIntervalMinutes) {
    return cloneSchedule(DEFAULT_SCHEDULE_BY_KEY[key])
  }

  return normalizeOtherSyncSchedule({
    ...DEFAULT_SCHEDULE_BY_KEY[key],
    unit: 'minutes',
    every: intervalMinutes
  })
}

// Read one automatic maintenance schedule, including transparent migration from the old minute interval.
export const getOtherSyncSchedule = (database: AppDatabase, key: OtherSyncKey) => {
  const definition = SETTING_BY_KEY[key]
  const storedSchedule = getSetting(database, definition.scheduleKey)

  if (storedSchedule) {
    try {
      return normalizeOtherSyncSchedule(JSON.parse(storedSchedule))
    } catch {
      return cloneSchedule(DEFAULT_SCHEDULE_BY_KEY[key])
    }
  }

  const legacyInterval = definition.legacyIntervalKey ? getSetting(database, definition.legacyIntervalKey) : null
  const parsedLegacyInterval = legacyInterval ? Number.parseInt(legacyInterval, 10) : definition.defaultIntervalMinutes
  return scheduleFromLegacyInterval(key, Number.isFinite(parsedLegacyInterval) && parsedLegacyInterval > 0
    ? parsedLegacyInterval
    : definition.defaultIntervalMinutes)
}

// Persist one automatic maintenance schedule as a single JSON setting.
export const setOtherSyncSchedule = (database: AppDatabase, key: OtherSyncKey, value: unknown) => {
  const schedule = normalizeOtherSyncSchedule(value)
  setSetting(database, SETTING_BY_KEY[key].scheduleKey, JSON.stringify(schedule))
  return schedule
}

// Keep the legacy interval accessor available for old internal callers and migration tests.
export const getOtherSyncInterval = (database: AppDatabase, key: OtherSyncKey) => {
  const schedule = getOtherSyncSchedule(database, key)

  if (schedule.unit === 'minutes') return schedule.every
  if (schedule.unit === 'hours') return schedule.every * 60
  if (schedule.unit === 'days') return schedule.every * 24 * 60
  if (schedule.unit === 'weeks') return schedule.every * 7 * 24 * 60
  if (schedule.unit === 'months') return schedule.every * 30 * 24 * 60
  return SETTING_BY_KEY[key].defaultIntervalMinutes
}

// Keep the old setter as a compatibility bridge by storing an equivalent minute schedule.
export const setOtherSyncInterval = (database: AppDatabase, key: OtherSyncKey, value: unknown) => {
  const parsed = typeof value === 'number' ? value : Number(value)

  if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < 1 || parsed > 525_600) {
    throw new Error('L’intervalle doit être un nombre entier supérieur ou égal à 1')
  }

  setOtherSyncSchedule(database, key, {
    ...DEFAULT_SCHEDULE_BY_KEY[key],
    unit: 'minutes',
    every: parsed
  })
  return parsed
}

// Return every background refresh in one administrator-editable list.
export const getOtherSyncSettings = (database: AppDatabase): OtherSyncSetting[] => {
  const planningTodayScope = getOtherSyncScope(database, 'planningToday')
  const planningScope = getOtherSyncScope(database, 'planning')
  const statsScope = getOtherSyncScope(database, 'stats')
  const planningTodayPastDays = planningTodayScope?.value ?? 0
  const planningCalendarWeeks = planningScope?.value ?? 3
  const statsPastDays = statsScope?.value ?? 14
  const previousPlanningDays = planningTodayPastDays === 1
    ? 'la journée précédente'
    : `les ${planningTodayPastDays} journées précédentes`
  const previousStatsDays = statsPastDays === 1
    ? 'la journée précédente'
    : `les ${statsPastDays} journées précédentes`
  const planningWeeks = planningCalendarWeeks === 1
    ? '1 semaine calendaire au total'
    : `${planningCalendarWeeks} semaines calendaires au total`

  return [
    {
      key: 'planningToday',
      label: 'Planning de la journée',
      description: planningTodayPastDays === 0
        ? 'Actualise la journée opérationnelle en cours. Sa frontière reste fixée de 06:00 à 06:00 le lendemain.'
        : `Actualise la journée opérationnelle en cours et ${previousPlanningDays}. Chaque journée reste fixée de 06:00 à 06:00 le lendemain.`,
      schedule: getOtherSyncSchedule(database, 'planningToday'),
      defaultSchedule: cloneSchedule(DEFAULT_SCHEDULE_BY_KEY.planningToday),
      scope: planningTodayScope
    },
    {
      key: 'planning',
      label: 'Plannings en cache',
      description: `Actualise ${planningWeeks}, semaine en cours comprise, pour tous les GMs de chaque établissement.`,
      schedule: getOtherSyncSchedule(database, 'planning'),
      defaultSchedule: cloneSchedule(DEFAULT_SCHEDULE_BY_KEY.planning),
      scope: planningScope
    },
    {
      key: 'stats',
      label: 'Stats',
      description: statsPastDays === 0
        ? 'Réactualise la journée civile en cours, de 00:00 à 00:00, sans dépendre des journées 4escape.'
        : `Réactualise la journée civile en cours et ${previousStatsDays}, de 00:00 à 00:00, même après un changement de mois.`,
      schedule: getOtherSyncSchedule(database, 'stats'),
      defaultSchedule: cloneSchedule(DEFAULT_SCHEDULE_BY_KEY.stats),
      scope: statsScope
    },
    {
      key: 'gmMembers',
      label: 'Game Masters',
      description: 'Actualise la liste des Game Masters connue pour chaque établissement.',
      schedule: getOtherSyncSchedule(database, 'gmMembers'),
      defaultSchedule: cloneSchedule(DEFAULT_SCHEDULE_BY_KEY.gmMembers),
      scope: null
    },
    {
      key: 'availabilityCatalog',
      label: 'Tâches et types de disponibilité',
      description: 'Actualise les choix proposés dans l’action « Disponibilités » du planning.',
      schedule: getOtherSyncSchedule(database, 'availabilityCatalog'),
      defaultSchedule: cloneSchedule(DEFAULT_SCHEDULE_BY_KEY.availabilityCatalog),
      scope: null
    }
  ]
}

// Store a per-location timestamp for automatic refreshes that do not already own a dedicated database state column.
const getOtherSyncLastRunSettingKey = (key: OtherSyncKey, locationId: number) => `other_sync_last_run:${key}:${locationId}`
const getOtherSyncLastAttemptSettingKey = (key: OtherSyncKey, locationId: number) => `other_sync_last_attempt:${key}:${locationId}`

// Read the last successful execution timestamp for one automatic refresh and location.
export const getOtherSyncLastRunAt = (database: AppDatabase, key: OtherSyncKey, locationId: number) =>
  getSetting(database, getOtherSyncLastRunSettingKey(key, locationId))

// Record one successful automatic refresh without altering unrelated cache metadata.
export const setOtherSyncLastRunAt = (
  database: AppDatabase,
  key: OtherSyncKey,
  locationId: number,
  syncedAt = new Date().toISOString()
) => {
  setSetting(database, getOtherSyncLastRunSettingKey(key, locationId), syncedAt)
  return syncedAt
}

// Read the latest automatic attempt independently from the last successful coverage checkpoint.
export const getOtherSyncLastAttemptAt = (database: AppDatabase, key: OtherSyncKey, locationId: number) =>
  getSetting(database, getOtherSyncLastAttemptSettingKey(key, locationId))

// Throttle failed automatic work according to its configured schedule without pretending it succeeded.
export const setOtherSyncLastAttemptAt = (
  database: AppDatabase,
  key: OtherSyncKey,
  locationId: number,
  attemptedAt = new Date().toISOString()
) => {
  setSetting(database, getOtherSyncLastAttemptSettingKey(key, locationId), attemptedAt)
  return attemptedAt
}

// Return the newest valid success/attempt timestamp used only for schedule eligibility.
export const getOtherSyncScheduleReferenceAt = (
  database: AppDatabase,
  key: OtherSyncKey,
  locationId: number,
  lastSuccessAt: string | null
) => [lastSuccessAt, getOtherSyncLastAttemptAt(database, key, locationId)]
  .filter((value): value is string => Boolean(value) && Number.isFinite(Date.parse(value as string)))
  .sort((left, right) => Date.parse(right) - Date.parse(left))[0] ?? null

// Convert one timezone-aware date into numeric parts used by every automatic schedule.
const getZonedDateParts = (date: Date, timezone: string) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(date).map(part => [part.type, part.value]))
  const weekday = CRON_WEEKDAY_NAMES[String(parts.weekday || '').slice(0, 3).toLowerCase()] ?? 0

  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    weekday,
    hour: Number(parts.hour),
    minute: Number(parts.minute)
  }
}

// Resolve numeric or named CRON tokens before range/step matching.
const parseCronNumber = (value: string, names: Record<string, number>) => {
  const normalized = value.trim().toLowerCase()

  if (normalized in names) {
    return names[normalized] ?? null
  }

  const parsed = Number.parseInt(normalized, 10)
  return Number.isInteger(parsed) ? parsed : null
}

// Match one standard five-field CRON field, including lists, ranges and steps.
const cronFieldMatches = (
  expression: string,
  current: number,
  min: number,
  max: number,
  names: Record<string, number> = {}
) => expression.split(',').some(rawPart => {
  const part = rawPart.trim().toLowerCase()
  const [rawRangeExpression, rawStep] = part.split('/')
  const rangeExpression = rawRangeExpression || ''
  const step = rawStep ? Number.parseInt(rawStep, 10) : 1

  if (!Number.isInteger(step) || step < 1) {
    return false
  }

  let start = min
  let end = max

  if (rangeExpression !== '*') {
    if (rangeExpression.includes('-')) {
      const [rawStart, rawEnd] = rangeExpression.split('-')
      const parsedStart = parseCronNumber(rawStart || '', names)
      const parsedEnd = parseCronNumber(rawEnd || '', names)

      if (parsedStart === null || parsedEnd === null) {
        return false
      }

      start = parsedStart
      end = parsedEnd
    } else {
      const parsed = parseCronNumber(rangeExpression || '', names)

      if (parsed === null) {
        return false
      }

      start = parsed
      end = parsed
    }
  }

  if (current < start || current > end) {
    return false
  }

  return (current - start) % step === 0
})

// Evaluate a standard five-field CRON expression against one timezone-aware minute.
const cronMatches = (expression: string, now: Date, timezone: string) => {
  const fields = expression.trim().split(/\s+/)

  if (fields.length !== 5) {
    return false
  }

  const [minute, hour, dayOfMonth, month, dayOfWeek] = fields
  const parts = getZonedDateParts(now, timezone)
  const normalizedWeekday = parts.weekday === 0 ? 0 : parts.weekday
  const weekdayMatches = cronFieldMatches(dayOfWeek || '', normalizedWeekday, 0, 7, CRON_WEEKDAY_NAMES)
    || (normalizedWeekday === 0 && cronFieldMatches(dayOfWeek || '', 7, 0, 7, CRON_WEEKDAY_NAMES))

  return cronFieldMatches(minute || '', parts.minute, 0, 59)
    && cronFieldMatches(hour || '', parts.hour, 0, 23)
    && cronFieldMatches(dayOfMonth || '', parts.day, 1, 31)
    && cronFieldMatches(month || '', parts.month, 1, 12, CRON_MONTH_NAMES)
    && weekdayMatches
}

// Compare timezone-local calendar occurrences through UTC containers so DST cannot move a scheduled wall-clock slot.
const getCalendarMinuteSerial = (
  parts: Pick<ReturnType<typeof getZonedDateParts>, 'year' | 'month' | 'day'>,
  hour: number,
  minute: number
) => Date.UTC(parts.year, parts.month - 1, parts.day, hour, minute)

const getShiftedDaySerial = (
  parts: ReturnType<typeof getZonedDateParts>,
  dayOffset: number,
  hour: number,
  minute: number
) => Date.UTC(parts.year, parts.month - 1, parts.day + dayOffset, hour, minute)

const getMonthlyOccurrenceSerial = (
  year: number,
  monthIndex: number,
  dayOfMonth: number,
  hour: number,
  minute: number
) => {
  const monthStart = new Date(Date.UTC(year, monthIndex, 1))
  const lastDay = new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() + 1, 0)).getUTCDate()
  return Date.UTC(
    monthStart.getUTCFullYear(),
    monthStart.getUTCMonth(),
    Math.min(dayOfMonth, lastDay),
    hour,
    minute
  )
}

// Decide whether one automatic refresh is due according to its persisted schedule and last successful run.
export const isOtherSyncScheduleDue = (
  schedule: OtherSyncSchedule,
  lastSyncAt: string | null,
  now: Date,
  timezone: string
) => {
  const current = getZonedDateParts(now, timezone)
  const lastDate = lastSyncAt ? new Date(lastSyncAt) : null
  const validLastDate = lastDate && Number.isFinite(lastDate.getTime()) ? lastDate : null
  const previous = validLastDate ? getZonedDateParts(validLastDate, timezone) : null

  if (schedule.unit === 'cron') {
    if (!cronMatches(schedule.cron, now, timezone)) {
      return false
    }

    if (!previous) {
      return true
    }

    return previous.year !== current.year
      || previous.month !== current.month
      || previous.day !== current.day
      || previous.hour !== current.hour
      || previous.minute !== current.minute
  }

  if (schedule.unit === 'minutes' || schedule.unit === 'hours') {
    if (!validLastDate) {
      return true
    }

    const minutes = schedule.unit === 'hours' ? schedule.every * 60 : schedule.every
    return now.getTime() - validLastDate.getTime() >= minutes * 60_000
  }

  const [scheduledHour, scheduledMinute] = schedule.time.split(':').map(Number)
  const hour = scheduledHour ?? 0
  const minute = scheduledMinute ?? 0

  if (!previous) return true

  const currentSerial = getCalendarMinuteSerial(current, current.hour, current.minute)
  const previousSerial = getCalendarMinuteSerial(previous, previous.hour, previous.minute)

  if (schedule.unit === 'months') {
    const previousOccurrence = getMonthlyOccurrenceSerial(
      previous.year,
      previous.month - 1,
      schedule.dayOfMonth,
      hour,
      minute
    )
    const monthOffset = previousSerial < previousOccurrence ? schedule.every - 1 : schedule.every
    const nextOccurrence = getMonthlyOccurrenceSerial(
      previous.year,
      previous.month - 1 + monthOffset,
      schedule.dayOfMonth,
      hour,
      minute
    )
    return currentSerial >= nextOccurrence
  }

  if (schedule.unit === 'weeks') {
    const targetWeekday = WEEKDAYS.indexOf(schedule.weekday) + 1
    const normalizedTargetWeekday = targetWeekday === 7 ? 0 : targetWeekday
    let daysUntilTarget = (normalizedTargetWeekday - previous.weekday + 7) % 7
    const sameDayOccurrence = getShiftedDaySerial(previous, 0, hour, minute)

    if (daysUntilTarget === 0 && previousSerial >= sameDayOccurrence) {
      daysUntilTarget = schedule.every * 7
    } else {
      daysUntilTarget += (schedule.every - 1) * 7
    }

    return currentSerial >= getShiftedDaySerial(previous, daysUntilTarget, hour, minute)
  }

  return currentSerial >= getShiftedDaySerial(previous, schedule.every, hour, minute)
}
