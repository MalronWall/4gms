// Format one local Date as a date-only value without UTC rollover.
export const formatLocalDateKey = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

// Return the Monday after next, never the immediately upcoming Monday.
export const getSecondUpcomingMonday = (source = new Date()) => {
  const date = new Date(source.getFullYear(), source.getMonth(), source.getDate(), 12)
  const daysUntilNextMonday = (8 - date.getDay()) % 7 || 7
  date.setDate(date.getDate() + daysUntilNextMonday + 7)
  return formatLocalDateKey(date)
}

// Move the availability editor to the following local calendar day.
export const getNextAvailabilityDate = (value: string) => {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/)

  if (!match) return value

  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12)
  date.setDate(date.getDate() + 1)
  return formatLocalDateKey(date)
}


// Normalize a keyboard-entered time into the HH:mm format expected by 4escape.
export const normalizeAvailabilityTimeValue = (value: string) => {
  const trimmed = value.trim()

  if (!trimmed) return ''

  const colonMatch = trimmed.match(/^(\d{1,2}):(\d{1,2})$/)
  const compactMatch = trimmed.match(/^\d{3,4}$/)

  let hour = ''
  let minute = ''

  if (colonMatch) {
    hour = colonMatch[1] ?? ''
    minute = colonMatch[2] ?? ''
  } else if (compactMatch) {
    hour = trimmed.length === 3 ? trimmed.slice(0, 1) : trimmed.slice(0, 2)
    minute = trimmed.slice(-2)
  } else {
    return ''
  }

  const hourNumber = Number.parseInt(hour, 10)
  const minuteNumber = Number.parseInt(minute, 10)

  if (hourNumber < 0 || hourNumber > 23 || minuteNumber < 0 || minuteNumber > 59) {
    return ''
  }

  return `${String(hourNumber).padStart(2, '0')}:${String(minuteNumber).padStart(2, '0')}`
}

export interface AvailabilityFormMemory {
  startsOn: string
  endsOn: string
  taskId: string
  accountStatus: string
}

const AVAILABILITY_FORM_MEMORY_PREFIX = '4gms:availability-form'

// Build one browser-storage key scoped to the establishment and selected Game Master.
const getAvailabilityFormMemoryKey = (locationId: number, gmExternalId: string) => `${AVAILABILITY_FORM_MEMORY_PREFIX}:${locationId}:${gmExternalId}`

// Read remembered availability defaults without letting unavailable storage break the planning view.
export const readAvailabilityFormMemory = (
  storage: Pick<Storage, 'getItem'>,
  locationId: number,
  gmExternalId: string
): AvailabilityFormMemory | null => {
  if (!locationId || !gmExternalId) return null

  try {
    const raw = storage.getItem(getAvailabilityFormMemoryKey(locationId, gmExternalId))

    if (!raw) return null

    const parsed = JSON.parse(raw) as Partial<AvailabilityFormMemory>
    return {
      startsOn: typeof parsed.startsOn === 'string' ? parsed.startsOn : '',
      endsOn: typeof parsed.endsOn === 'string' ? parsed.endsOn : '',
      taskId: typeof parsed.taskId === 'string' ? parsed.taskId : '',
      accountStatus: typeof parsed.accountStatus === 'string' ? parsed.accountStatus : ''
    }
  } catch {
    return null
  }
}

// Persist the last availability choices locally so a later creation starts from familiar defaults.
export const writeAvailabilityFormMemory = (
  storage: Pick<Storage, 'setItem'>,
  locationId: number,
  gmExternalId: string,
  memory: AvailabilityFormMemory
) => {
  if (!locationId || !gmExternalId) return

  try {
    storage.setItem(getAvailabilityFormMemoryKey(locationId, gmExternalId), JSON.stringify(memory))
  } catch {
    // Local storage is an optional convenience and must never block availability editing.
  }
}
