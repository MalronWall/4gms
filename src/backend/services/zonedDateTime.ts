interface ZonedWallClock {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
}

const MAX_ZONED_INSTANT_CACHE_SIZE = 10_000
const zonedWallClockFormatters = new Map<string, Intl.DateTimeFormat>()
const zonedInstantCache = new Map<string, number | null>()

const parseWallClock = (value: string): ZonedWallClock | null => {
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

const getWallClock = (instant: Date, timezone: string): ZonedWallClock => {
  let formatter = zonedWallClockFormatters.get(timezone)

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
    zonedWallClockFormatters.set(timezone, formatter)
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

const wallClocksMatch = (left: ZonedWallClock, right: ZonedWallClock) => (
  left.year === right.year
  && left.month === right.month
  && left.day === right.day
  && left.hour === right.hour
  && left.minute === right.minute
  && left.second === right.second
)

const rememberZonedInstant = (key: string, value: number | null) => {
  if (zonedInstantCache.size >= MAX_ZONED_INSTANT_CACHE_SIZE) {
    const oldestKey = zonedInstantCache.keys().next().value
    if (oldestKey !== undefined) zonedInstantCache.delete(oldestKey)
  }
  zonedInstantCache.set(key, value)
  return value === null ? null : new Date(value)
}

// Convert a timezone-less 4escape timestamp into a real instant in APP_TIMEZONE.
// Ambiguous autumn timestamps use their first occurrence; impossible spring timestamps are rejected.
export const parseZonedLocalDateTime = (value: string, timezone: string) => {
  const cacheKey = `${timezone}\u0000${value}`

  if (zonedInstantCache.has(cacheKey)) {
    const cached = zonedInstantCache.get(cacheKey)
    return cached === null || cached === undefined ? null : new Date(cached)
  }

  const wallClock = parseWallClock(value)

  if (!wallClock) return rememberZonedInstant(cacheKey, null)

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
    const sampleWallClock = getWallClock(new Date(sampleTimestamp), timezone)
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
    .filter(candidate => wallClocksMatch(getWallClock(candidate, timezone), wallClock))
    .sort((left, right) => left.getTime() - right.getTime())

  return rememberZonedInstant(cacheKey, matches[0]?.getTime() ?? null)
}
