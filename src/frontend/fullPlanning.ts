import { formatPlanningComments, normalizePlanningComment, refreshCachedPlanningComments } from '../backend/lib/planningComments'
import type { GmMember, PlanningItem } from './types'

export type FullPlanningSlotState = 'quote' | 'empty' | 'recorded' | 'unrecorded' | 'unrecorded-comment'
export type FullPlanningListMode = 'gm' | 'room'

export interface FullPlanningListEntry {
  key: string
  label: string
  items: Array<{
    item: PlanningItem
    counterpart: string
  }>
}

export interface PlanningGmBadge {
  externalId: string
  name: string
  initials: string
  color: string | null
}

// Normalize text for accent-insensitive identity and planning searches.
export const normalizePlanningSearch = (value: string) => value
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .trim()
  .toLocaleLowerCase('fr')

// Match the compact identity search against Game Master display names.
export const filterGmMembers = (members: GmMember[], query: string) => {
  const normalizedQuery = normalizePlanningSearch(query)
  const sorted = [...members].sort((left, right) => left.name.localeCompare(right.name, 'fr', { sensitivity: 'base' }))

  if (!normalizedQuery) return sorted
  return sorted.filter(member => normalizePlanningSearch(member.name).includes(normalizedQuery))
}

// Resolve every external id to a stable display name while collapsing aliases sharing the same name.
export const getPlanningGmNames = (item: PlanningItem, members: GmMember[]) => {
  const names = item.gmExternalIds
    .map(id => members.find(member => member.externalId === id)?.name || '')
    .filter(Boolean)

  return [...new Map(names.map(name => [normalizePlanningSearch(name), name])).values()]
    .sort((left, right) => left.localeCompare(right, 'fr', { sensitivity: 'base' }))
}

const getPlanningGmNameInitials = (name: string) => {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 1) return parts[0]?.slice(0, 2).toUpperCase() || '—'
  return `${parts[0]?.[0] || ''}${parts[parts.length - 1]?.[0] || ''}`.toUpperCase()
}

// Build one colored badge per distinct Game Master name while collapsing cross-premise aliases.
export const getPlanningGmBadges = (item: PlanningItem, members: GmMember[]): PlanningGmBadge[] => {
  const badges = new Map<string, PlanningGmBadge>()

  for (const externalId of item.gmExternalIds) {
    const member = members.find(candidate => candidate.externalId === externalId)
    if (!member) continue
    const key = normalizePlanningSearch(member.name)
    const existing = badges.get(key)
    const coloredAlias = members.find(candidate => normalizePlanningSearch(candidate.name) === key && candidate.color)
    badges.set(key, {
      externalId: existing?.externalId || member.externalId,
      name: existing?.name || member.name,
      initials: getPlanningGmNameInitials(member.name),
      color: existing?.color || member.color || coloredAlias?.color || null
    })
  }

  return [...badges.values()].sort((left, right) => left.name.localeCompare(right.name, 'fr', { sensitivity: 'base' }))
}

// Choose the badge text color with the strongest WCAG contrast against the synchronized GM color.
export const getPlanningGmBadgeStyle = (color: string | null) => {
  const backgroundColor = color || '#6B7280'
  const hex = backgroundColor.match(/^#([0-9A-F]{3,4}|[0-9A-F]{6}|[0-9A-F]{8})$/i)?.[1] || ''
  const channels = hex.length === 3 || hex.length === 4
    ? [...hex.slice(0, 3)].map(value => Number.parseInt(`${value}${value}`, 16))
    : hex.length === 6 || hex.length === 8
      ? [hex.slice(0, 2), hex.slice(2, 4), hex.slice(4, 6)].map(value => Number.parseInt(value, 16))
      : []
  const linearChannels = channels.map(value => {
    const normalized = value / 255
    return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4
  })
  const luminance = linearChannels.length === 3
    ? linearChannels[0]! * 0.2126 + linearChannels[1]! * 0.7152 + linearChannels[2]! * 0.0722
    : 0
  const blackContrast = (luminance + 0.05) / 0.05
  const whiteContrast = 1.05 / (luminance + 0.05)

  return { backgroundColor, color: blackContrast >= whiteContrast ? '#000000' : '#FFFFFF' }
}

// Build short Game Master initials for the compact full-planning table cells.
export const getPlanningGmInitials = (item: PlanningItem, members: GmMember[]) => {
  const badges = getPlanningGmBadges(item, members)
  return badges.length > 0 ? badges.map(badge => badge.initials).join('/') : '—'
}

// Remove generated text already displayed in the dedicated observation and comment sections.
export const getUniquePlanningObservation = (item: PlanningItem) => {
  const { bookingObservation, clientObservation, orderComments } = item
  const planning = refreshCachedPlanningComments(item.observations ?? null, bookingObservation ?? null, clientObservation ?? null, orderComments)
  if (!planning || planning === formatPlanningComments(bookingObservation, clientObservation, orderComments)) return null

  const duplicates = new Set([
    bookingObservation,
    clientObservation,
    ...(orderComments ?? []).map(comment => comment.content)
  ].map(normalizePlanningComment))
  return planning.split('\n').filter(line => {
    const value = line.replace(/^(?:Observation|Client)\s*:\s*/i, '')
    return !duplicates.has(normalizePlanningComment(value))
  }).join('\n').trim() || null
}

// Treat every available comment-like source as a reason to highlight an unrecorded reservation.
export const hasPlanningComment = (item: PlanningItem) => Boolean(
  item.observations?.trim()
  || item.bookingObservation?.trim()
  || item.clientObservation?.trim()
  || item.orderComments?.some(comment => comment.content.trim())
)

// Classify one planning slot according to the legend requested by the full-planning view.
export const getFullPlanningSlotState = (item: PlanningItem): FullPlanningSlotState => {
  if (item.isQuote && !item.isBooked) return 'quote'
  if (!item.isBooked) return 'empty'
  if (item.isSessionRecorded === true) return 'recorded'
  if (hasPlanningComment(item)) return 'unrecorded-comment'
  return 'unrecorded'
}

// Detect an incomplete payment from either the normalized status or a positive outstanding balance.
export const isPlanningPaymentIncomplete = (item: PlanningItem) => item.paymentStatus === 'unpaid'
  || typeof item.remainingDue === 'number' && item.remainingDue > 0

// Keep the full planning chronologically stable everywhere it is rendered.
export const sortFullPlanningItems = (items: PlanningItem[]) => [...items].sort((left, right) =>
  left.start.localeCompare(right.start)
  || left.roomName.localeCompare(right.roomName, 'fr', { sensitivity: 'base' })
)

// Build the list view either by Game Master or by room without duplicating alias ids.
export const buildFullPlanningList = (
  items: PlanningItem[],
  members: GmMember[],
  mode: FullPlanningListMode
): FullPlanningListEntry[] => {
  const groups = new Map<string, FullPlanningListEntry>()

  for (const item of sortFullPlanningItems(items)) {
    if (mode === 'room') {
      const label = item.roomName || 'Salle inconnue'
      const key = (item.premiseName || '') + normalizePlanningSearch(label)
      const group = groups.get(key) ?? { key, label, items: [] }
      const gmNames = getPlanningGmNames(item, members)
      group.items.push({ item, counterpart: gmNames.join(', ') || 'Sans GM' })
      groups.set(key, group)
      continue
    }

    const gmNames = getPlanningGmNames(item, members)
    const effectiveNames = gmNames.length > 0 ? gmNames : ['Sans GM']

    for (const label of effectiveNames) {
      const key = normalizePlanningSearch(label)
      const group = groups.get(key) ?? { key, label, items: [] }
      group.items.push({ item, counterpart: item.roomName || 'Salle inconnue' })
      groups.set(key, group)
    }
  }

  return [...groups.values()]
    .sort((left, right) => left.label.localeCompare(right.label, 'fr', { sensitivity: 'base' }))
}

export const FULL_PLANNING_GRID_STEP_MINUTES = 30
export const FULL_PLANNING_PORTRAIT_GRID_STEP_MINUTES = 60

export interface FullPlanningGridTime {
  key: string
  label: string
}

export interface FullPlanningGrid {
  rooms: Array<{ id: string; name: string }>
  times: FullPlanningGridTime[]
  startTimestamp: number
  endTimestamp: number
  durationMinutes: number
  stepMinutes: number
}

export interface FullPlanningRoomLaneItem {
  item: PlanningItem
  lane: number
}

export interface FullPlanningRoomLayout {
  laneCount: number
  items: FullPlanningRoomLaneItem[]
}

export interface FullPlanningGridPosition {
  leftPercent: number
  widthPercent: number
}

const getGridStepMs = (stepMinutes: number) => stepMinutes * 60 * 1000

// Parse 4GMs local wall-clock timestamps without applying the browser timezone.
export const parsePlanningWallClock = (value: string | null | undefined) => {
  const match = value?.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/)
  if (!match) return null

  const [, year, month, day, hour, minute, second = '0'] = match
  return Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second))
}

// Advance the backend-provided local wall clock by browser elapsed time without timezone conversion.
export const advanceFullPlanningLocalTimestamp = (value: string, elapsedMs: number) => {
  const parsed = parsePlanningWallClock(value)
  if (parsed === null) return value
  const date = new Date(parsed + Math.max(0, elapsedMs))
  const part = (number: number) => String(number).padStart(2, '0')
  return `${date.getUTCFullYear()}-${part(date.getUTCMonth() + 1)}-${part(date.getUTCDate())} ${part(date.getUTCHours())}:${part(date.getUTCMinutes())}:${part(date.getUTCSeconds())}`
}

// Format one wall-clock timestamp as a compact French hour marker.
const formatPlanningGridTime = (timestamp: number) => {
  const date = new Date(timestamp)
  const hours = String(date.getUTCHours()).padStart(2, '0')
  const minutes = date.getUTCMinutes()
  return minutes === 0 ? `${hours}h` : `${hours}h${String(minutes).padStart(2, '0')}`
}

// Build fixed markers while preserving the real minute position of every booking.
export const buildFullPlanningGrid = (
  items: PlanningItem[],
  stepMinutes = FULL_PLANNING_GRID_STEP_MINUTES
): FullPlanningGrid => {
  const normalizedStepMinutes = Math.max(1, Math.floor(stepMinutes))
  const gridStepMs = getGridStepMs(normalizedStepMinutes)
  const rooms = [...new Map(
    items
      .filter(item => item.roomId || item.roomName)
      .map(item => [item.roomId || normalizePlanningSearch(item.roomName), { id: item.roomId || item.roomName, name: item.roomName || 'Salle inconnue' }])
  ).values()].sort((left, right) => left.name.localeCompare(right.name, 'fr', { sensitivity: 'base' }))

  const ranges = items
    .map(item => {
      const start = parsePlanningWallClock(item.start)
      if (start === null) return null
      const parsedEnd = parsePlanningWallClock(item.end)
      const end = parsedEnd !== null && parsedEnd > start ? parsedEnd : start + gridStepMs
      return { start, end }
    })
    .filter((range): range is { start: number; end: number } => range !== null)

  if (ranges.length === 0) {
    return { rooms, times: [], startTimestamp: 0, endTimestamp: 0, durationMinutes: 0, stepMinutes: normalizedStepMinutes }
  }

  const earliestStart = Math.min(...ranges.map(range => range.start))
  const latestEnd = Math.max(...ranges.map(range => range.end))
  const startTimestamp = Math.floor(earliestStart / gridStepMs) * gridStepMs
  const endTimestamp = Math.max(startTimestamp + gridStepMs, Math.ceil(latestEnd / gridStepMs) * gridStepMs)
  const times: FullPlanningGridTime[] = []

  for (let timestamp = startTimestamp; timestamp < endTimestamp; timestamp += gridStepMs) {
    times.push({ key: String(timestamp), label: formatPlanningGridTime(timestamp) })
  }

  return {
    rooms,
    times,
    startTimestamp,
    endTimestamp,
    durationMinutes: (endTimestamp - startTimestamp) / 60_000,
    stepMinutes: normalizedStepMinutes
  }
}

// Position a booking proportionally inside the current timeline without snapping its real start/end minutes.
export const getFullPlanningGridPosition = (item: PlanningItem, grid: FullPlanningGrid): FullPlanningGridPosition | null => {
  if (grid.durationMinutes <= 0 || grid.endTimestamp <= grid.startTimestamp) return null

  const parsedStart = parsePlanningWallClock(item.start)
  if (parsedStart === null) return null
  const parsedEnd = parsePlanningWallClock(item.end)
  const effectiveEnd = parsedEnd !== null && parsedEnd > parsedStart
    ? parsedEnd
    : parsedStart + getGridStepMs(grid.stepMinutes || FULL_PLANNING_GRID_STEP_MINUTES)
  const start = Math.max(grid.startTimestamp, Math.min(parsedStart, grid.endTimestamp))
  const end = Math.max(start, Math.min(effectiveEnd, grid.endTimestamp))
  if (end <= start) return null

  const total = grid.endTimestamp - grid.startTimestamp
  return {
    leftPercent: ((start - grid.startTimestamp) / total) * 100,
    widthPercent: ((end - start) / total) * 100
  }
}

// Position the real current time on the grid, hiding it when the viewed day is outside the grid.
export const getFullPlanningCurrentTimePosition = (currentLocalTimestamp: string, grid: FullPlanningGrid) => {
  if (grid.durationMinutes <= 0 || grid.endTimestamp <= grid.startTimestamp) return null
  const current = parsePlanningWallClock(currentLocalTimestamp)
  if (current === null || current < grid.startTimestamp || current > grid.endTimestamp) return null
  return { leftPercent: ((current - grid.startTimestamp) / (grid.endTimestamp - grid.startTimestamp)) * 100 }
}


// Allocate overlapping room slots to the minimum number of vertical lanes.
export const buildFullPlanningRoomLayout = (items: PlanningItem[]): FullPlanningRoomLayout => {
  const laneEnds: number[] = []
  const positionedItems: FullPlanningRoomLaneItem[] = []

  for (const item of sortFullPlanningItems(items)) {
    const start = parsePlanningWallClock(item.start)
    const parsedEnd = parsePlanningWallClock(item.end)
    if (start === null) {
      positionedItems.push({ item, lane: 0 })
      continue
    }

    const end = parsedEnd !== null && parsedEnd > start
      ? parsedEnd
      : start + getGridStepMs(FULL_PLANNING_GRID_STEP_MINUTES)
    let lane = laneEnds.findIndex(laneEnd => laneEnd <= start)

    if (lane === -1) {
      lane = laneEnds.length
      laneEnds.push(end)
    } else {
      laneEnds[lane] = end
    }

    positionedItems.push({ item, lane })
  }

  return {
    laneCount: Math.max(1, laneEnds.length),
    items: positionedItems
  }
}

export type FullPlanningTemporalState = 'past' | 'current' | 'future'

// Compare one planning entry against the backend-provided local wall clock without browser timezone drift.
export const getFullPlanningTemporalState = (item: PlanningItem, currentLocalTimestamp: string): FullPlanningTemporalState => {
  const now = currentLocalTimestamp.replace('T', ' ').slice(0, 19)
  const start = item.start.replace('T', ' ').slice(0, 19)
  const end = item.end?.replace('T', ' ').slice(0, 19) ?? start

  if (end <= now) return 'past'
  if (start <= now && end > now) return 'current'
  return 'future'
}

// “En appel” only describes a future, still-unbooked slot in the detail modal.
export const shouldShowFullPlanningDetailOnCall = (item: PlanningItem, currentLocalTimestamp: string) => Boolean(currentLocalTimestamp)
  && !item.isBooked
  && getFullPlanningTemporalState(item, currentLocalTimestamp) === 'future'

// Draw the current-time divider exactly once between the last past game and the first current/future game in one group.
export const shouldShowFullPlanningNowDivider = (
  entries: FullPlanningListEntry['items'],
  index: number,
  currentLocalTimestamp: string
) => index > 0
  && getFullPlanningTemporalState(entries[index - 1]!.item, currentLocalTimestamp) === 'past'
  && getFullPlanningTemporalState(entries[index]!.item, currentLocalTimestamp) !== 'past'

// Shift a YYYY-MM-DD planning key by whole calendar days without applying browser timezone conversion.
export const shiftFullPlanningDayKey = (dayKey: string, days: number) => {
  const [year, month, day] = dayKey.split('-').map(Number)
  const date = new Date(Date.UTC(year || 1970, (month || 1) - 1, (day || 1) + days))
  return date.toISOString().slice(0, 10)
}
