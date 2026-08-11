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
