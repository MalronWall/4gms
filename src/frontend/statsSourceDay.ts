// Explain only sessions whose civil date differs from the operational source page used by 4escape.
export const formatStatsSourceDay = (sourceDate: string, start: string) => {
  if (sourceDate === start.slice(0, 10)) return ''

  const [, , month, day] = sourceDate.match(/^(\d{4})-(\d{2})-(\d{2})$/) ?? []
  return month && day ? `Le ${day}/${month} sur 4escape` : ''
}
