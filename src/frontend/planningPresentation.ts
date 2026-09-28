import type { AdminOtherSyncSchedule, PlanningItem } from './types'

type PlanningInstant = string | number | null | undefined

// Accept only absolute ISO strings or numeric instants so the browser timezone cannot alter comparisons.
const normalizePlanningInstant = (value: PlanningInstant) => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (!value || !/(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return null
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : null
}

// Advance an authoritative server instant with elapsed browser time, including while API refreshes fail.
export const getAnchoredPlanningNow = (
  serverInstant: PlanningInstant,
  receivedAt: number,
  browserNow: number
) => {
  const serverTime = normalizePlanningInstant(serverInstant)

  if (serverTime === null || !Number.isFinite(receivedAt) || !Number.isFinite(browserNow)) return null
  return serverTime + browserNow - receivedAt
}

// Estimate the server instant at response receipt while excluding measured backend processing time.
export const estimatePlanningServerNowAtReceipt = (
  requestReceivedInstant: string,
  responseSentInstant: string,
  clientRequestStartedAt: number,
  clientResponseReceivedAt: number
) => {
  const serverReceived = normalizePlanningInstant(requestReceivedInstant)
  const serverSent = normalizePlanningInstant(responseSentInstant)

  if (
    serverReceived === null
    || serverSent === null
    || serverSent < serverReceived
    || !Number.isFinite(clientRequestStartedAt)
    || !Number.isFinite(clientResponseReceivedAt)
    || clientResponseReceivedAt < clientRequestStartedAt
  ) return null

  const roundTrip = clientResponseReceivedAt - clientRequestStartedAt
  const serverProcessing = serverSent - serverReceived
  const estimatedResponseTransit = Math.max(0, roundTrip - serverProcessing) / 2
  return serverSent + estimatedResponseTransit
}

// Hide a session only after its absolute end instant has passed.
export const isPlanningSessionPast = (endInstant: PlanningInstant, currentInstant: PlanningInstant) => {
  const normalizedEnd = normalizePlanningInstant(endInstant)
  const normalizedCurrent = normalizePlanningInstant(currentInstant)
  return normalizedEnd !== null && normalizedCurrent !== null && normalizedEnd < normalizedCurrent
}

// Highlight a session throughout its inclusive absolute start/end window.
export const isPlanningSessionCurrent = (
  startInstant: PlanningInstant,
  endInstant: PlanningInstant,
  currentInstant: PlanningInstant
) => {
  const normalizedStart = normalizePlanningInstant(startInstant)
  const normalizedEnd = normalizePlanningInstant(endInstant)
  const normalizedCurrent = normalizePlanningInstant(currentInstant)

  return (
    normalizedStart !== null
    && normalizedEnd !== null
    && normalizedCurrent !== null
    && normalizedStart <= normalizedCurrent
    && normalizedCurrent <= normalizedEnd
  )
}

// Format one client-side countdown with unbounded hours and fixed-width minutes/seconds.
export const formatPlanningCountdown = (targetInstant: PlanningInstant, currentInstant: PlanningInstant) => {
  const normalizedTarget = normalizePlanningInstant(targetInstant)
  const normalizedCurrent = normalizePlanningInstant(currentInstant)

  if (normalizedTarget === null || normalizedCurrent === null) return ''

  const totalSeconds = Math.max(0, Math.ceil((normalizedTarget - normalizedCurrent) / 1_000))
  const hours = Math.floor(totalSeconds / 3_600)
  const minutes = Math.floor(totalSeconds % 3_600 / 60)
  const seconds = totalSeconds % 60
  return `${hours}h${String(minutes).padStart(2, '0')}m${String(seconds).padStart(2, '0')}s`
}

// Select only the nearest future on-call session assigned to the current planning identity.
export const resolveNextOnCallPlanningItem = (items: PlanningItem[], currentInstant: PlanningInstant) => {
  const normalizedCurrent = normalizePlanningInstant(currentInstant)

  if (normalizedCurrent === null) return null

  return items.reduce<PlanningItem | null>((nearest, item) => {
    if (item.isNotificationTombstone || item.availableOnCall !== true) return nearest

    const itemStart = normalizePlanningInstant(item.startInstant)
    if (itemStart === null || itemStart <= normalizedCurrent) return nearest

    const nearestStart = nearest ? normalizePlanningInstant(nearest.startInstant) : null
    return nearestStart === null || itemStart < nearestStart ? item : nearest
  }, null)
}

export interface PlanningCountdownDisplay {
  label: 'Lancement dans :' | 'Temps restant :'
  value: string
}

const LAUNCH_COUNTDOWN_WINDOW_MS = 3 * 60 * 60 * 1_000
const LAUNCH_COUNTDOWN_LIMIT = 2

// Select the next two future on-call sessions starting within the visible three-hour launch window.
export const resolveUpcomingOnCallPlanningItems = (
  items: PlanningItem[],
  currentInstant: PlanningInstant,
  windowMs = LAUNCH_COUNTDOWN_WINDOW_MS,
  limit = LAUNCH_COUNTDOWN_LIMIT
) => {
  const normalizedCurrent = normalizePlanningInstant(currentInstant)

  if (normalizedCurrent === null || !Number.isFinite(windowMs) || windowMs < 0 || !Number.isFinite(limit) || limit < 1) return []

  return items
    .filter(item => {
      if (item.isNotificationTombstone || item.availableOnCall !== true) return false
      const itemStart = normalizePlanningInstant(item.startInstant)
      return itemStart !== null && itemStart > normalizedCurrent && itemStart - normalizedCurrent <= windowMs
    })
    .sort((left, right) => (
      (normalizePlanningInstant(left.startInstant) ?? Number.POSITIVE_INFINITY)
      - (normalizePlanningInstant(right.startInstant) ?? Number.POSITIVE_INFINITY)
    ))
    .slice(0, Math.floor(limit))
}

// Match the shared Anonymous/En cours classification used by Planning and notifications.
export const isAnonymousPlanningReservation = (item: PlanningItem) => item.isBooked && (
  item.customerName?.trim().toUpperCase() === 'ANONYMOUS'
  || item.playerCount === 0
  || item.amountPaid === 0
  || item.paymentStatus === 'unknown'
)

// A non-anonymous booking is displayed either as payment-incomplete or reserved.
export const hasConfirmedPlanningReservationStatus = (item: PlanningItem) => (
  item.isBooked && !isAnonymousPlanningReservation(item)
)

// Give active confirmed games priority over the next two on-call games launching within three hours.
export const resolvePlanningCountdownDisplays = (
  items: PlanningItem[],
  currentInstant: PlanningInstant,
  showLaunchCountdown: boolean,
  showRemainingCountdown: boolean
) => {
  const countdowns = new Map<string, PlanningCountdownDisplay>()
  const activeConfirmedItems = showRemainingCountdown
    ? items.filter(item => (
      !item.isNotificationTombstone
      && (item.isClosing === true || hasConfirmedPlanningReservationStatus(item))
      && isPlanningSessionCurrent(item.startInstant, item.endInstant, currentInstant)
    ))
    : []

  if (activeConfirmedItems.length > 0) {
    for (const item of activeConfirmedItems) {
      const value = formatPlanningCountdown(item.endInstant, currentInstant)
      if (value) countdowns.set(item.cacheKey, { label: 'Temps restant :', value })
    }

    return countdowns
  }

  const upcomingItems = showLaunchCountdown ? resolveUpcomingOnCallPlanningItems(items, currentInstant) : []

  for (const item of upcomingItems) {
    const value = formatPlanningCountdown(item.startInstant, currentInstant)
    if (value) countdowns.set(item.cacheKey, { label: 'Lancement dans :', value })
  }

  return countdowns
}

// Resolve a notification target after cache-key changes by falling back to the stable booking id.
export const resolvePlanningFocusItem = (
  items: PlanningItem[],
  cacheKey: string,
  bookingId: string,
  start = '',
  roomId = '',
  roomName = ''
) => {
  const direct = items.find(item => cacheKey && item.cacheKey === cacheKey)
    ?? items.find(item => bookingId && item.bookingId === bookingId)

  if (direct) return direct

  const sameStart = items.filter(item => start && item.start === start)
  const physicalMatch = sameStart.find(item => (
    (roomId && item.roomId === roomId)
    || (roomName && item.roomName === roomName)
  ))

  return physicalMatch ?? (sameStart.length === 1 ? sameStart[0] ?? null : null)
}

const WEEKDAY_LABELS: Record<string, string> = {
  '0': 'dimanche',
  '1': 'lundi',
  '2': 'mardi',
  '3': 'mercredi',
  '4': 'jeudi',
  '5': 'vendredi',
  '6': 'samedi',
  '7': 'dimanche',
  sun: 'dimanche',
  mon: 'lundi',
  tue: 'mardi',
  wed: 'mercredi',
  thu: 'jeudi',
  fri: 'vendredi',
  sat: 'samedi'
}

const parseBoundedInteger = (value: string, min: number, max: number) => {
  if (!/^\d+$/.test(value)) return null
  const parsed = Number(value)
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : null
}

const formatClock = (hour: number, minute: number) => `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`

// Translate only CRON shapes whose meaning is short and unambiguous; complex expressions stay hidden.
export const formatPlanningCronCadence = (expression: string) => {
  const fields = expression.trim().toLowerCase().split(/\s+/)

  if (fields.length !== 5) return ''
  const [minuteField = '', hourField = '', dayField = '', monthField = '', weekdayField = ''] = fields

  if (hourField === '*' && dayField === '*' && monthField === '*' && weekdayField === '*') {
    if (minuteField === '*') return 'MAJ chaque minute'

    const stepMatch = minuteField.match(/^\*\/(\d+)$/)
    if (stepMatch) {
      const step = parseBoundedInteger(stepMatch[1] || '', 1, 59)
      if (step === 1) return 'MAJ chaque minute'
      if (step) return `MAJ toutes les ${step} min`
    }

    const minute = parseBoundedInteger(minuteField, 0, 59)
    if (minute !== null) {
      return minute === 0 ? 'MAJ toutes les heures' : `MAJ chaque heure à la minute ${String(minute).padStart(2, '0')}`
    }

    return ''
  }

  const minute = parseBoundedInteger(minuteField, 0, 59)
  if (minute === null || monthField !== '*') return ''

  if (dayField === '*' && weekdayField === '*') {
    const hourStepMatch = hourField.match(/^\*\/(\d+)$/)
    if (hourStepMatch) {
      const step = parseBoundedInteger(hourStepMatch[1] || '', 1, 23)
      if (!step) return ''
      if (step === 1 && minute === 0) return 'MAJ toutes les heures'
      return minute === 0
        ? `MAJ toutes les ${step} h`
        : `MAJ toutes les ${step} h à la minute ${String(minute).padStart(2, '0')}`
    }
  }

  const hour = parseBoundedInteger(hourField, 0, 23)
  if (hour === null) return ''
  const clock = formatClock(hour, minute)

  if (dayField === '*' && weekdayField === '*') {
    return `MAJ chaque jour à ${clock}`
  }

  if (dayField === '*') {
    const weekday = WEEKDAY_LABELS[weekdayField]
    return weekday ? `MAJ chaque ${weekday} à ${clock}` : ''
  }

  if (weekdayField === '*') {
    const day = parseBoundedInteger(dayField, 1, 31)
    return day === null ? '' : `MAJ le ${day} de chaque mois à ${clock}`
  }

  return ''
}

// Format the Planning maintenance schedule without exposing untranslated CRON syntax.
export const formatPlanningSyncCadence = (schedule: AdminOtherSyncSchedule) => {
  if (schedule.unit === 'minutes') return schedule.every === 1 ? 'MAJ chaque minute' : `MAJ toutes les ${schedule.every} min`
  if (schedule.unit === 'hours') return schedule.every === 1 ? 'MAJ chaque heure' : `MAJ toutes les ${schedule.every} h`
  if (schedule.unit === 'days') return `MAJ tous les ${schedule.every} jour(s) à ${schedule.time}`

  if (schedule.unit === 'weeks') {
    const weekday = WEEKDAY_LABELS[schedule.weekday] || schedule.weekday
    return `MAJ toutes les ${schedule.every} semaine(s) le ${weekday} à ${schedule.time}`
  }

  if (schedule.unit === 'months') return `MAJ tous les ${schedule.every} mois le ${schedule.dayOfMonth} à ${schedule.time}`
  return formatPlanningCronCadence(schedule.cron)
}
