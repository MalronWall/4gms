import type { AdminOtherSyncSchedule, PlanningItem } from './types'

// Normalize 4escape local date-times without applying the browser timezone.
const normalizeLocalPlanningTimestamp = (value: string | null | undefined) => {
  const match = value?.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/)

  if (!match) {
    return ''
  }

  return `${match[1]}-${match[2]}-${match[3]} ${match[4]}:${match[5]}:${match[6] || '00'}`
}

// Hide a session only once its explicit end time has been reached in APP_TIMEZONE.
export const isPlanningSessionPast = (end: string | null, currentLocalTimestamp: string) => {
  const normalizedEnd = normalizeLocalPlanningTimestamp(end)
  const normalizedCurrent = normalizeLocalPlanningTimestamp(currentLocalTimestamp)
  return Boolean(normalizedEnd && normalizedCurrent && normalizedEnd <= normalizedCurrent)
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
