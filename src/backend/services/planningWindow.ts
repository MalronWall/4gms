interface DateParts {
  year: number
  month: number
  day: number
  hour: number
}

// Read a calendar date in a specific IANA timezone without third-party date libraries.
const getDatePartsInTimezone = (date: Date, timezone: string): DateParts => {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23'
  })
  const parts = formatter.formatToParts(date)
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]))

  return {
    year: Number(values.year),
    month: Number(values.month),
    day: Number(values.day),
    hour: Number(values.hour)
  }
}

// Format a UTC date used as a pure calendar container into 4escape local date-time syntax.
const formatCalendarDate = (date: Date) => {
  const year = date.getUTCFullYear()
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const day = String(date.getUTCDate()).padStart(2, '0')

  return `${year}-${month}-${day}T00:00:00`
}

// Return the civil and 06:00-based day keys in the server-configured 4escape timezone.
export const getCurrentPlanningDayKeys = (now: Date, timezone: string) => {
  const parts = getDatePartsInTimezone(now, timezone)
  const civilDate = new Date(Date.UTC(parts.year, parts.month - 1, parts.day))
  const operationalDate = new Date(civilDate)

  if (parts.hour < 6) {
    operationalDate.setUTCDate(operationalDate.getUTCDate() - 1)
  }

  return {
    civil: formatCalendarDate(civilDate).slice(0, 10),
    operational: formatCalendarDate(operationalDate).slice(0, 10)
  }
}

// Return the active partial calendar week plus the configured total number of calendar weeks.
// Before 06:00 local time, keep the previous calendar day visible in the cached planning.
export const getPlanningWindow = (now: Date, timezone: string, calendarWeeks = 3, pastDays = 0) => {
  if (!Number.isInteger(calendarWeeks) || calendarWeeks < 1 || calendarWeeks > 4) {
    throw new Error('La durée du cache planning doit être comprise entre 1 et 4 semaines')
  }

  if (!Number.isInteger(pastDays) || pastDays < 0 || pastDays > 30) {
    throw new Error('Le nombre de journées passées doit être compris entre 0 et 30')
  }

  const currentDayKeys = getCurrentPlanningDayKeys(now, timezone)
  const today = new Date(`${currentDayKeys.operational}T00:00:00.000Z`)
  const startDate = new Date(today)
  startDate.setUTCDate(startDate.getUTCDate() - pastDays)

  const daysSinceMonday = (today.getUTCDay() + 6) % 7
  const currentMonday = new Date(today)
  currentMonday.setUTCDate(currentMonday.getUTCDate() - daysSinceMonday)

  const endExclusive = new Date(currentMonday)
  endExclusive.setUTCDate(endExclusive.getUTCDate() + calendarWeeks * 7)
  const endDate = formatCalendarDate(endExclusive).slice(0, 10)

  return {
    start: formatCalendarDate(startDate),
    end: `${endDate}T06:00:00`
  }
}

// Split a long cache target into acquisitions that stay below 4escape's per-request source-page limit.
export const splitPlanningCacheWindow = (
  range: { start: string; end: string },
  maxTargetDays = 30
) => {
  if (!Number.isInteger(maxTargetDays) || maxTargetDays < 1 || maxTargetDays > 30) {
    throw new Error('Taille de segment planning invalide')
  }

  const normalizedStart = range.start.replace(' ', 'T').slice(0, 19)
  const normalizedEnd = range.end.replace(' ', 'T').slice(0, 19)
  const start = new Date(`${normalizedStart}Z`)
  const end = new Date(`${normalizedEnd}Z`)

  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(normalizedStart)
    || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(normalizedEnd)
    || Number.isNaN(start.getTime())
    || Number.isNaN(end.getTime())
    || start >= end) {
    throw new Error('Fenêtre de cache planning invalide')
  }

  const segments: Array<{ start: string; end: string }> = []

  for (const cursor = new Date(start); cursor < end;) {
    const next = new Date(cursor)
    next.setUTCDate(next.getUTCDate() + maxTargetDays)
    const segmentEnd = next < end ? next : end
    segments.push({
      start: cursor.toISOString().slice(0, 19),
      end: segmentEnd.toISOString().slice(0, 19)
    })
    cursor.setTime(segmentEnd.getTime())
  }

  return segments
}

// Return the active 06:00→06:00 operational day plus the configured number of preceding days.
export const getOperationalPlanningWindow = (now: Date, timezone: string, pastDays = 0) => {
  if (!Number.isInteger(pastDays) || pastDays < 0 || pastDays > 30) {
    throw new Error('Le nombre de journées passées doit être compris entre 0 et 30')
  }

  const currentDayKeys = getCurrentPlanningDayKeys(now, timezone)
  const operationalDate = new Date(`${currentDayKeys.operational}T00:00:00.000Z`)
  const startDate = new Date(operationalDate)
  startDate.setUTCDate(startDate.getUTCDate() - pastDays)

  const nextDate = new Date(operationalDate)
  nextDate.setUTCDate(nextDate.getUTCDate() + 1)
  const dateOnly = (date: Date) => formatCalendarDate(date).slice(0, 10)

  return {
    start: `${dateOnly(startDate)}T06:00:00`,
    end: `${dateOnly(nextDate)}T06:00:00`
  }
}

// Preserve the focused current-day helper used by display and boundary callers.
export const getCurrentOperationalPlanningWindow = (now: Date, timezone: string) =>
  getOperationalPlanningWindow(now, timezone, 0)

// Compare a local 4escape planning timestamp against an operational range without UTC conversion side effects.
export const isPlanningItemInsideOperationalWindow = (value: string, range: { start: string; end: string }) => {
  const normalized = value.replace(' ', 'T')
  return normalized >= range.start && normalized < range.end
}
