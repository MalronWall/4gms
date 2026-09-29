// Shift early-morning 4escape sessions to the previous operational Game Master day when configured.
export const getPlanningDayKey = (value: string, dayStartHour: 0 | 6) => {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):/)

  if (!match) {
    return value.slice(0, 10)
  }

  const [, yearValue, monthValue, dayValue, hourValue] = match
  const date = `${yearValue}-${monthValue}-${dayValue}`

  if (dayStartHour === 0 || Number(hourValue) >= 6) {
    return date
  }

  const previous = new Date(Date.UTC(Number(yearValue), Number(monthValue) - 1, Number(dayValue)))
  previous.setUTCDate(previous.getUTCDate() - 1)
  return previous.toISOString().slice(0, 10)
}

// Resolve the current display day in the browser timezone when no authoritative server key is available yet.
export const getCurrentPlanningDayKey = (now: Date, dayStartHour: 0 | 6) => {
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate())

  if (dayStartHour === 6 && now.getHours() < 6) {
    date.setDate(date.getDate() - 1)
  }

  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

// Keep countdowns and other live-only features scoped to the configured active planning day.
export const filterPlanningItemsForDay = <T extends { start: string }>(
  items: T[],
  dayStartHour: 0 | 6,
  dayKey: string
) => items.filter(item => getPlanningDayKey(item.start, dayStartHour) === dayKey)

export interface VisiblePlanningDayGroup<T> {
  date: string
  schedule: T[]
}

interface PlanningDisplayRange {
  start: string
  end: string
}

const shiftPlanningDayKey = (dateKey: string, offset: number) => {
  const [year, month, day] = dateKey.split('-').map(Number)
  const date = new Date(Date.UTC(year || 1970, (month || 1) - 1, (day || 1) + offset))
  return date.toISOString().slice(0, 10)
}

const isCompletePlanningDay = (dateKey: string, dayStartHour: 0 | 6, range: PlanningDisplayRange) => {
  const hour = String(dayStartHour).padStart(2, '0')
  const dayStart = `${dateKey}T${hour}:00:00`
  const dayEnd = `${shiftPlanningDayKey(dateKey, 1)}T${hour}:00:00`
  const rangeStart = range.start.replace(' ', 'T').slice(0, 19)
  const rangeEnd = range.end.replace(' ', 'T').slice(0, 19)
  return rangeStart <= dayStart && rangeEnd >= dayEnd
}

// Group by the real session start and discard display days older than the current configured GM day.
export const groupVisiblePlanningItems = <T extends { start: string }>(
  items: T[],
  dayStartHour: 0 | 6,
  currentDayKey: string,
  range?: PlanningDisplayRange | null
): VisiblePlanningDayGroup<T>[] => {
  const groups = new Map<string, T[]>()

  for (const item of items) {
    const dateKey = getPlanningDayKey(item.start, dayStartHour)

    if (dateKey < currentDayKey) {
      continue
    }

    const schedule = groups.get(dateKey) ?? []
    schedule.push(item)
    groups.set(dateKey, schedule)
  }

  return [...groups.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .filter(([date]) => !range || isCompletePlanningDay(date, dayStartHour, range))
    .map(([date, schedule]) => ({
      date,
      schedule: [...schedule].sort((left, right) => left.start.localeCompare(right.start))
    }))
}
