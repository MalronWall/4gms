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

// Return the operational day through the end of the two following calendar weeks.
// Before 06:00 local time, keep the previous calendar day visible in the cached planning.
export const getPlanningWindow = (now: Date, timezone: string) => {
  const currentDayKeys = getCurrentPlanningDayKeys(now, timezone)
  const today = new Date(`${currentDayKeys.operational}T00:00:00.000Z`)

  const daysSinceMonday = (today.getUTCDay() + 6) % 7
  const currentMonday = new Date(today)
  currentMonday.setUTCDate(currentMonday.getUTCDate() - daysSinceMonday)

  const endExclusive = new Date(currentMonday)
  endExclusive.setUTCDate(endExclusive.getUTCDate() + 21)

  return {
    start: formatCalendarDate(today),
    end: formatCalendarDate(endExclusive)
  }
}
// Return the currently active 06:00→06:00 operational planning day in local 4escape time.
export const getCurrentOperationalPlanningWindow = (now: Date, timezone: string) => {
  const currentDayKeys = getCurrentPlanningDayKeys(now, timezone)
  const operationalDate = new Date(`${currentDayKeys.operational}T00:00:00.000Z`)

  const nextDate = new Date(operationalDate)
  nextDate.setUTCDate(nextDate.getUTCDate() + 1)
  const dateOnly = (date: Date) => formatCalendarDate(date).slice(0, 10)

  return {
    start: `${dateOnly(operationalDate)}T06:00:00`,
    end: `${dateOnly(nextDate)}T06:00:00`
  }
}

// Compare a local 4escape planning timestamp against an operational range without UTC conversion side effects.
export const isPlanningItemInsideOperationalWindow = (value: string, range: { start: string; end: string }) => {
  const normalized = value.replace(' ', 'T')
  return normalized >= range.start && normalized < range.end
}
