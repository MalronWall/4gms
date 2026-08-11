// Return the calendar date expected by 4escape, which groups sessions before 06:00 on the previous planning day.
export const getFourEscapePlanningDate = (value: string) => {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):/)

  if (!match) {
    return value.slice(0, 10)
  }

  const [, yearText, monthText, dayText, hourText] = match
  const hour = Number(hourText)

  if (hour >= 6) {
    return `${yearText}-${monthText}-${dayText}`
  }

  const date = new Date(Date.UTC(Number(yearText), Number(monthText) - 1, Number(dayText)))
  date.setUTCDate(date.getUTCDate() - 1)

  return date.toISOString().slice(0, 10)
}
