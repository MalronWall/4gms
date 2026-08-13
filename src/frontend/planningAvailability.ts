// Format one local Date as a date-only value without UTC rollover.
export const formatLocalDateKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

// Return the Monday after next, never the immediately upcoming Monday.
export const getSecondUpcomingMonday = (source = new Date()) => {
  const date = new Date(source.getFullYear(), source.getMonth(), source.getDate(), 12)
  const daysUntilNextMonday = (8 - date.getDay()) % 7 || 7
  date.setDate(date.getDate() + daysUntilNextMonday + 7)
  return formatLocalDateKey(date)
}
