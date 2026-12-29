import { createHash } from 'node:crypto'
import * as cheerio from 'cheerio'
import type { AvailabilityCatalogOption, AvailabilitySlot, GmMember, PlanningItem, PlanningOrderComment } from '../types.js'
import { formatPlanningComments } from '../lib/planningComments.js'
import { APP_VERSION } from '../version.js'
import { getFourEscapePlanningDate } from './fourEscapePlanningDate.js'

export { formatPlanningComments } from '../lib/planningComments.js'

interface FourEscapePremise {
  id: string
  name: string
}

interface LoginInput {
  username: string
  password: string
  premiseId?: string
}

export interface BookingSessionActionInput extends LoginInput {
  bookingId: string
  date: string
  photo: {
    bytes: Uint8Array
    filename: string
    contentType: string
  } | null
  missionSucceeded: boolean
  score: string
  timeMinutes: number
  timeSeconds: number
  ratingGameMaster: boolean
  videoUrl: string
  sendThanks: boolean
}

interface PlanningWindow {
  start: string
  end: string
}

type UnknownRecord = Record<string, unknown>

export class FourEscapeActionError extends Error {
  statusCode: number
  step: 'authentication' | 'photo' | 'session' | 'thanks' | null
  upstreamStatus: number | null
  developerMessage: string
  sessionRecorded: boolean

  constructor(message: string, statusCode = 502, details: {
    step?: 'authentication' | 'photo' | 'session' | 'thanks'
    upstreamStatus?: number | null
    developerMessage?: string
    sessionRecorded?: boolean
  } = {}) {
    super(message)
    this.statusCode = statusCode
    this.step = details.step ?? null
    this.upstreamStatus = details.upstreamStatus ?? null
    this.developerMessage = details.developerMessage ?? message
    this.sessionRecorded = details.sessionRecorded === true
  }
}

// Return true when an unknown value is a plain object-like record.
const isRecord = (value: unknown): value is UnknownRecord => typeof value === 'object' && value !== null && !Array.isArray(value)

// Safely read a nested record property.
const getRecord = (record: UnknownRecord, key: string) => isRecord(record[key]) ? record[key] as UnknownRecord : null

// Safely read a string property from an unknown record.
const getString = (record: UnknownRecord, key: string) => typeof record[key] === 'string' ? record[key] as string : null

// Safely read a finite numeric property from an unknown record.
const getNumber = (record: UnknownRecord, key: string) => typeof record[key] === 'number' && Number.isFinite(record[key]) ? record[key] as number : null

// Safely read a boolean property from an unknown record.
const getBoolean = (record: UnknownRecord, key: string) => typeof record[key] === 'boolean' ? record[key] as boolean : null

// Detect a completed session-information save from session-specific values only.
const extractSessionRecordedState = (session: UnknownRecord | null) => {
  // customer.room_links is a visit-history relation created automatically by 4escape and can
  // appear for an unrecorded booking after the day rolls over. It is therefore never proof
  // that the session-information form was saved. order.session is equally non-authoritative.
  if (!session) {
    return null
  }

  const rawState = getBoolean(session, 'is_record')
  const status = getString(session, 'status')?.trim().toLowerCase()

  if (rawState === true || status === 'finished') {
    return true
  }

  const score = session.score
  const hasScore = typeof score === 'number' && Number.isFinite(score)
    || typeof score === 'string' && score.trim().length > 0
  const hasElapsedTime = [
    getNumber(session, 'time'),
    getNumber(session, 'time_minutes'),
    getNumber(session, 'time_seconds')
  ].some(value => value !== null && value > 0)
  const hasChangedSessionValues = hasScore
    || hasElapsedTime
    || getBoolean(session, 'success') === true
    || getBoolean(session, 'rating_game_master') === false
    || Boolean(getString(session, 'video_url')?.trim())

  if (hasChangedSessionValues) {
    return true
  }

  return rawState
}

// Normalize CSS class representations returned by different 4escape payloads.
const getClassName = (record: UnknownRecord) => {
  const value = record.className

  if (typeof value === 'string') {
    return value
  }

  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === 'string').join(' ')
  }

  return ''
}

// Extract one entity identifier encoded in a planning CSS class.
const getClassEntityId = (record: UnknownRecord, prefix: string) => {
  const escapedPrefix = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = getClassName(record).match(new RegExp(`(?:^|\\s)${escapedPrefix}-([a-zA-Z0-9_-]+)(?:\\s|$)`))
  return match?.[1] || null
}

// Extract individual Set-Cookie header values across Node fetch implementations.
const getSetCookieHeaders = (headers: Headers) => {
  const extendedHeaders = headers as Headers & { getSetCookie?: () => string[] }

  if (typeof extendedHeaders.getSetCookie === 'function') {
    return extendedHeaders.getSetCookie()
  }

  const combined = headers.get('set-cookie')
  return combined ? [combined] : []
}

// Maintain the minimal cookie jar required by the 4escape login flow.
class CookieJar {
  private readonly cookies = new Map<string, string>()

  // Capture cookies returned by a 4escape response.
  capture(response: Response) {
    for (const setCookie of getSetCookieHeaders(response.headers)) {
      const firstPart = setCookie.split(';', 1)[0]

      if (!firstPart) {
        continue
      }

      const separatorIndex = firstPart.indexOf('=')

      if (separatorIndex <= 0) {
        continue
      }

      this.cookies.set(firstPart.slice(0, separatorIndex).trim(), firstPart.slice(separatorIndex + 1).trim())
    }
  }

  // Serialize cookies into a standard Cookie request header.
  toHeader() {
    return [...this.cookies.entries()].map(([name, value]) => `${name}=${value}`).join('; ')
  }
}

// Detect whether 4escape returned its login page instead of an authenticated page.
const looksLikeLoginPage = (html: string) => {
  const normalized = html.toLowerCase()

  return normalized.includes('name="username"') && normalized.includes('name="password"') && normalized.includes('/login')
}

// Extract selectable premises from the 4escape login page.
export const parsePremisesFromLoginHtml = (html: string): FourEscapePremise[] => {
  const $ = cheerio.load(html)
  const premises: FourEscapePremise[] = []
  const seen = new Set<string>()

  $('select[name="premise"] option, select[name="premises"] option, select option').each((_, element) => {
    const id = ($(element).attr('value') || '').trim()
    const name = $(element).text().replace(/\s+/g, ' ').trim()

    if (!id || !name || seen.has(id)) {
      return
    }

    if (!/^[a-zA-Z0-9_-]{8,}$/.test(id)) {
      return
    }

    seen.add(id)
    premises.push({ id, name })
  })

  return premises
}

interface MemberPageLink extends GmMember {
  profilePath: string
}

// Extract Game Master identifiers, names and profile paths from the 4escape members page.
const parseMemberLinksFromHtml = (html: string): MemberPageLink[] => {
  const $ = cheerio.load(html)
  const members = new Map<string, MemberPageLink>()

  $('a[href*="/members/"]').each((_, element) => {
    const href = $(element).attr('href') || ''
    const match = href.match(/\/members\/([a-zA-Z0-9]+)\/show(?:$|[?#])/)

    if (!match?.[1]) {
      return
    }

    const name = $(element).text().replace(/\s+/g, ' ').trim()

    if (!name) return
    const profileUrl = new URL(href, 'https://4escape.local')
    members.set(match[1], {
      externalId: match[1],
      name,
      profilePath: `${profileUrl.pathname}${profileUrl.search}`
    })
  })

  return [...members.values()]
    .sort((a, b) => a.name.localeCompare(b.name, 'fr'))
}

// Extract Game Master identifiers and names from the 4escape members page.
export const parseMembersFromHtml = (html: string): GmMember[] => parseMemberLinksFromHtml(html)
  .map(({ externalId, name }) => ({ externalId, name }))

// Keep only French mobile numbers (06/07 or their +33 form) and store one stable E.164 value.
const normalizeFrenchMobilePhone = (value: string) => {
  let digits = value.replace(/\D/g, '')
  if (digits.startsWith('0033')) digits = digits.slice(2)
  if (/^33[67]\d{8}$/.test(digits)) return `+${digits}`
  if (/^0[67]\d{8}$/.test(digits)) return `+33${digits.slice(1)}`
  return null
}

// Read the viewed member's avatar color and mobile number without mistaking the signed-in user's navigation avatar for it.
export const parseMemberProfileHtml = (html: string, expectedMemberName = ''): Pick<GmMember, 'color' | 'mobilePhone'> => {
  const $ = cheerio.load(html)
  const normalizeMemberName = (value: string) => value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLocaleLowerCase('fr')
  const expectedName = normalizeMemberName(expectedMemberName)
  const avatars = $('img.avatar[data-color]').toArray()
  const isNavigationAvatar = (element: Parameters<typeof $>[0]) => $(element)
    .closest('nav, header, .navbar, .nav-profile, .nav-submenu')
    .length > 0
  const matchingProfileAvatar = expectedName
    ? avatars.find(element => !isNavigationAvatar(element)
      && normalizeMemberName($(element).attr('name') || '') === expectedName)
    : undefined
  const matchingAvatar = expectedName
    ? avatars.find(element => normalizeMemberName($(element).attr('name') || '') === expectedName)
    : undefined
  const profileAvatar = matchingProfileAvatar
    || matchingAvatar
    || avatars.find(element => !isNavigationAvatar(element))
  const rawColor = profileAvatar ? $(profileAvatar).attr('data-color')?.trim() || '' : ''
  const color = /^#[0-9a-f]+$/i.test(rawColor) && [4, 5, 7, 9].includes(rawColor.length)
    ? rawColor.toUpperCase()
    : null
  const phoneCandidates = new Set<string>()

  $('input, [data-field], a[href^="tel:"]').each((_, element) => {
    const attributes = [$(element).attr('name'), $(element).attr('id'), $(element).attr('data-field')]
      .filter((value): value is string => Boolean(value))
      .join(' ')
      .toLowerCase()
    const href = $(element).attr('href') || ''
    if (!attributes.includes('mobile') && !href.toLowerCase().startsWith('tel:')) return
    const candidate = $(element).attr('value') || href.replace(/^tel:/i, '') || $(element).text()
    if (candidate.trim()) phoneCandidates.add(candidate.trim())
  })

  for (const match of $.root().text().matchAll(/(?:\+33|0033|0)[\s.()-]*[1-9](?:[\s.()-]*\d{2}){4}/g)) {
    if (match[0]) phoneCandidates.add(match[0])
  }

  const mobilePhone = [...phoneCandidates]
    .map(normalizeFrenchMobilePhone)
    .find((phone): phone is string => Boolean(phone)) ?? null

  return { color, mobilePhone }
}

// Extract a balanced JavaScript array following one property marker without evaluating page scripts.
const extractBalancedArray = (source: string, marker: string) => {
  const markerIndex = source.indexOf(marker)

  if (markerIndex === -1) {
    return null
  }

  const start = source.indexOf('[', markerIndex + marker.length)

  if (start === -1) {
    return null
  }

  let depth = 0
  let quote: string | null = null
  let escaped = false

  for (let index = start; index < source.length; index += 1) {
    const character = source[index]

    if (quote) {
      if (escaped) {
        escaped = false
      } else if (character === '\\') {
        escaped = true
      } else if (character === quote) {
        quote = null
      }
      continue
    }

    if (character === '"' || character === "'" || character === '`') {
      quote = character
      continue
    }

    if (character === '[') {
      depth += 1
    } else if (character === ']') {
      depth -= 1

      if (depth === 0) {
        return source.slice(start + 1, index)
      }
    }
  }

  return null
}

// Split a JavaScript array body into its top-level object literals without evaluating the source.
const extractTopLevelObjects = (arrayBody: string) => {
  const objects: string[] = []
  let depth = 0
  let start = -1
  let quote: string | null = null
  let escaped = false

  for (let index = 0; index < arrayBody.length; index += 1) {
    const character = arrayBody[index]

    if (quote) {
      if (escaped) {
        escaped = false
      } else if (character === '\\') {
        escaped = true
      } else if (character === quote) {
        quote = null
      }
      continue
    }

    if (character === '"' || character === "'" || character === '`') {
      quote = character
      continue
    }

    if (character === '{') {
      if (depth === 0) {
        start = index
      }
      depth += 1
    } else if (character === '}') {
      depth -= 1

      if (depth === 0 && start >= 0) {
        objects.push(arrayBody.slice(start, index + 1))
        start = -1
      }
    }
  }

  return objects
}

// Decode the small JSON string literals used for IDs and display names in BookingData.
const decodeJsonString = (value: string) => {
  try {
    return JSON.parse(`"${value}"`) as string
  } catch {
    return value
  }
}

// Extract Game Master account IDs from BookingData.members, which are the IDs used in planning event game_master arrays.
export const parseMembersFromPlanningHtml = (html: string): GmMember[] => {
  const bookingDataIndex = html.indexOf('window.App.BookingData')
  const source = bookingDataIndex === -1 ? html : html.slice(bookingDataIndex)
  const membersBody = extractBalancedArray(source, 'members:')

  if (!membersBody) {
    return []
  }

  const members = new Map<string, string>()

  for (const object of extractTopLevelObjects(membersBody)) {
    const idMatch = object.match(/"_id"\s*:\s*"([a-fA-F0-9]{24})"/)
    const fullNameMatch = object.match(/"full"\s*:\s*"((?:\\.|[^"\\])+)"/)

    if (!idMatch?.[1] || !fullNameMatch?.[1]) {
      continue
    }

    members.set(idMatch[1], decodeJsonString(fullNameMatch[1]).replace(/\s+/g, ' ').trim())
  }

  return [...members.entries()]
    .map(([externalId, name]) => ({ externalId, name }))
    .filter(member => member.name)
    .sort((a, b) => a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' }))
}

// Read the authenticated 4escape account ID exposed by the planning document.
export const parseAuthenticatedUserFromPlanningHtml = (html: string) => {
  const idMatch = html.match(/\buserId\s*:\s*['"]([a-fA-F0-9]{24})['"]/i)
  const externalId = idMatch?.[1] || null

  if (!externalId) {
    return { externalId: null, name: null }
  }

  const member = parseMembersFromPlanningHtml(html).find(candidate => candidate.externalId === externalId)
  return { externalId, name: member?.name || null }
}

// Parse the tasks and availability-status lists embedded in the planning-organization document.
export const parsePlanningOrganizationCatalogFromHtml = (html: string) => {
  const parseOptions = (marker: string): AvailabilityCatalogOption[] => {
    const body = extractBalancedArray(html, marker)

    if (!body) {
      return []
    }

    try {
      const values = JSON.parse(`[${body}]`) as unknown

      if (!Array.isArray(values)) {
        return []
      }

      return values
        .filter(isRecord)
        .filter(value => value.enabled !== false)
        .map(value => ({
          id: getString(value, '_id') || '',
          reference: getString(value, 'reference') || getString(value, 'name') || '',
          name: getString(value, 'name') || getString(value, 'reference') || '',
          color: getString(value, 'color')
        }))
        .filter(option => option.id && option.name)
    } catch {
      return []
    }
  }

  return {
    tasks: parseOptions('window.App.BookingData.tasks'),
    statuses: parseOptions('window.App.BookingData.slotAccountStatus')
  }
}

// Normalize a 4escape planning-organization event into the editable availability form used by 4GMs.
export const parsePlanningOrganizationAvailability = (
  payload: unknown,
  gmExternalIds: Set<string>,
  gmName?: string | null
): AvailabilitySlot | null => {
  if (!isRecord(payload) || !Array.isArray(payload.eventsData)) {
    return null
  }

  const normalizedExpectedName = gmName ? normalizeGmNameSignature(gmName) : ''
  const candidates: Array<{ slot: AvailabilitySlot; start: string }> = []
  const seenSlotIds = new Set<string>()

  for (const value of payload.eventsData) {
    if (!isRecord(value)) {
      continue
    }

    const slot = getRecord(value, 'slot')
    const type = getString(value, 'type') || (slot ? getString(slot, 'type') : null)

    if (type !== 'organization') {
      continue
    }

    const account = getRecord(value, 'account') || (slot ? getRecord(slot, 'account') : null)

    if (!account) {
      continue
    }

    const accountId = getString(account, '_id') || ''
    const accountUser = getRecord(account, 'user')
    const accountName = accountUser ? getRecord(accountUser, 'name') : null
    const fullName = accountName ? getString(accountName, 'full') || '' : ''
    const idMatches = accountId && gmExternalIds.has(accountId)
    const nameMatches = normalizedExpectedName && fullName && normalizeGmNameSignature(fullName) === normalizedExpectedName

    if (!idMatches && !nameMatches) {
      continue
    }

    const slotId = getString(value, 'slotId') || (slot ? getString(slot, '_id') : null) || ''

    if (!slotId || seenSlotIds.has(slotId)) {
      continue
    }

    seenSlotIds.add(slotId)
    const start = extractDateValue(value.start) || ''
    const end = extractDateValue(value.end) || ''
    const startMinutes = slot ? getNumber(slot, 'starts_on') : null
    const endMinutes = slot ? getNumber(slot, 'ends_on') : null
    const task = getRecord(value, 'task') || (slot ? getRecord(slot, 'task') : null)
    const taskId = getString(value, 'taskId') || (task ? getString(task, '_id') : null) || ''
    const accountStatus = getString(value, 'account_status') || (slot ? getString(slot, 'account_status') : null) || ''
    const observations = (slot ? getString(slot, 'observations') : null) || getString(value, 'observations') || ''

    const minutesToTime = (minutes: number | null) => {
      if (minutes === null) return ''
      const normalized = ((minutes % 1440) + 1440) % 1440
      return `${String(Math.floor(normalized / 60)).padStart(2, '0')}:${String(normalized % 60).padStart(2, '0')}`
    }
    const extractTime = (dateValue: string, fallbackMinutes: number | null) => dateValue.match(/\b(\d{2}:\d{2})/)?.[1] || minutesToTime(fallbackMinutes)

    candidates.push({
      start,
      slot: {
        slotId,
        startsOn: extractTime(start, startMinutes),
        endsOn: extractTime(end, endMinutes),
        taskId,
        accountStatus,
        observations
      }
    })
  }

  candidates.sort((left, right) => left.start.localeCompare(right.start))
  return candidates[0]?.slot || null
}

// Extract only actual planning rooms from the dedicated room filter, with BookingData.rooms as a fallback.
export const parseRoomsFromPlanningHtml = (html: string) => {
  const rooms = new Map<string, string>()
  const $ = cheerio.load(html)

  $('option[value^="room-"]').each((_, element) => {
    const rawValue = ($(element).attr('value') || '').trim()
    const name = $(element).text().replace(/\s+/g, ' ').trim()
    const roomId = rawValue.slice(5)

    if (/^[a-fA-F0-9]{24}$/.test(roomId) && name) {
      rooms.set(roomId, name)
    }
  })

  if (rooms.size > 0) {
    return rooms
  }

  const bookingDataIndex = html.indexOf('window.App.BookingData')
  const source = bookingDataIndex === -1 ? html : html.slice(bookingDataIndex)
  const roomsBody = extractBalancedArray(source, 'rooms:')

  if (!roomsBody) {
    return rooms
  }

  try {
    const values = JSON.parse(`[${roomsBody}]`) as unknown

    if (Array.isArray(values)) {
      for (const value of values) {
        if (!isRecord(value)) {
          continue
        }

        const externalId = getString(value, '_id')
        const name = getString(value, 'name')

        if (externalId && /^[a-fA-F0-9]{24}$/.test(externalId) && name?.trim()) {
          rooms.set(externalId, name.replace(/\s+/g, ' ').trim())
        }
      }
    }
  } catch {
    // Keep an empty catalog rather than mixing unrelated 24-character selectors into room compensation settings.
  }

  return rooms
}

// Extract one external identifier from string or object representations.
const extractExternalId = (value: unknown): string | null => {
  if (typeof value === 'string' && value.trim()) {
    return value.trim()
  }

  if (!isRecord(value)) {
    return null
  }

  return getString(value, '_id')
    || getString(value, 'id')
    || getString(value, 'value')
    || getString(value, 'member_id')
    || getString(value, 'memberId')
}

// Extract all useful identifiers from Game Master scalar, array and nested object representations.
const extractExternalIds = (value: unknown) => {
  const ids = new Set<string>()
  const visited = new Set<unknown>()

  const walk = (candidate: unknown, depth = 0) => {
    if (candidate === undefined || candidate === null || depth > 3) {
      return
    }

    if (typeof candidate === 'string') {
      for (const part of candidate.split(/[\s,;]+/)) {
        const id = part.trim()

        if (id) {
          ids.add(id)
        }
      }
      return
    }

    if (typeof candidate !== 'object' || visited.has(candidate)) {
      return
    }

    visited.add(candidate)

    if (Array.isArray(candidate)) {
      for (const item of candidate) {
        walk(item, depth + 1)
      }
      return
    }

    const record = candidate as UnknownRecord
    const directId = extractExternalId(record)

    if (directId) {
      ids.add(directId)
    }

    for (const key of ['member', 'user', 'game_master', 'gameMaster']) {
      if (record[key] !== undefined) {
        walk(record[key], depth + 1)
      }
    }
  }

  walk(value)
  return [...ids]
}

// Extract Game Master IDs assigned to a planning event.
// For booked sessions, the booking-level assignment is authoritative because 4escape may keep a stale GM on the underlying slot.
const extractGmIds = (event: UnknownRecord) => {
  const slot = getRecord(event, 'slot')
  const booking = getRecord(event, 'booking')
  const session = getRecord(event, 'session')
  const bookingIds = new Set<string>()

  if (booking) {
    for (const candidate of [booking.game_master, booking.game_masters, booking.gameMaster, booking.gameMasters]) {
      for (const id of extractExternalIds(candidate)) {
        bookingIds.add(id)
      }
    }
  }

  if (bookingIds.size > 0) {
    return [...bookingIds]
  }

  const ids = new Set<string>()
  const candidateValues = [
    event.game_master,
    event.game_masters,
    event.gameMaster,
    event.gameMasters,
    session?.game_master,
    session?.game_masters,
    slot?.game_master,
    slot?.game_masters
  ]

  for (const candidate of candidateValues) {
    for (const id of extractExternalIds(candidate)) {
      ids.add(id)
    }
  }

  for (const match of getClassName(event).matchAll(/gamemaster-([a-zA-Z0-9_-]+)/g)) {
    if (match[1]) {
      ids.add(match[1])
    }
  }

  return [...ids]
}

// Read a 4escape date from strings, timestamps or common serialized moment-like objects.
const extractDateValue = (value: unknown): string | null => {
  if (typeof value === 'string' && value.trim()) {
    return value.trim()
  }

  if (typeof value === 'number' && Number.isFinite(value)) {
    return new Date(value).toISOString()
  }

  if (!isRecord(value)) {
    return null
  }

  for (const key of ['_i', '$d', 'date', 'value']) {
    const candidate = value[key]

    if (typeof candidate === 'string' && candidate.trim()) {
      return candidate.trim()
    }
  }

  return null
}

// Convert an absolute 4escape timestamp into the configured local planning time without changing already-local values.
const normalizePlanningTimestamp = (value: string | null, timezone: string) => {
  if (!value) {
    return null
  }

  const looksLikePlanningTimestamp = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}/.test(value)
  const hasExplicitTimezone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)

  if (looksLikePlanningTimestamp && !hasExplicitTimezone) {
    return value.slice(0, 19).replace('T', ' ')
  }

  const parsed = new Date(value.replace(/^(\d{4}-\d{2}-\d{2}) /, '$1T'))

  if (Number.isNaN(parsed.getTime())) {
    return value.replace('T', ' ').slice(0, 19)
  }

  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  })
  const parts = Object.fromEntries(formatter.formatToParts(parsed).map(part => [part.type, part.value]))
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`
}

// Prefer the booking's own start/end timestamps for booked events, which avoids 4escape resource-fragment duplicates.
const extractCanonicalBookedTimestamp = (
  event: UnknownRecord,
  key: 'start' | 'end',
  fallback: string | null,
  timezone: string
) => {
  const booking = getRecord(event, 'booking')
  const order = booking ? getRecord(booking, 'order') : null
  const bookingValue = booking ? extractDateValue(booking[key]) : null
  const orderValue = key === 'start' && order ? extractDateValue(order.play_date) : null
  return normalizePlanningTimestamp(bookingValue || orderValue, timezone)
    || normalizePlanningTimestamp(fallback, timezone)
}

// Extract reservation image URLs from HTML and structured planning metadata while ignoring avatars and room artwork.
const extractIconUrls = (event: UnknownRecord) => {
  const urls = new Set<string>()
  const visited = new Set<unknown>()
  const mediaKeyPattern = /(?:^|_)(?:photo|photos|image|images|picture|pictures|media|medias|attachment|attachments|thumbnail|thumbnails)(?:$|_)/
  const excludedContextKeys = new Set(['attachment', 'attachments', 'avatar', 'avatars', 'logo', 'logos', 'room', 'rooms', 'premise', 'premises', 'member', 'members', 'gamemaster', 'gamemasters', 'game_master', 'game_masters'])

  // Normalize object keys so camelCase, snake_case and kebab-case metadata are treated consistently.
  const normalizeKey = (value: string) => value
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .toLowerCase()

  // Keep only remote HTTP images because data URLs are used by 4escape for generated avatars.
  const addUrl = (value: string) => {
    const url = value.replace(/&amp;/g, '&').trim()

    if (/^https?:\/\//i.test(url)) {
      urls.add(url)
    }
  }

  // Convert 4escape bookingIcons public IDs into the exact Cloudinary URLs used by its planning UI.
  const addBookingIcons = (value: unknown) => {
    if (!Array.isArray(value)) {
      return
    }

    for (const icon of value) {
      if (typeof icon !== 'string') {
        continue
      }

      const publicId = icon.trim()

      if (!publicId || /^[A-Z0-9_]+$/.test(publicId)) {
        continue
      }

      if (/^https?:\/\//i.test(publicId)) {
        addUrl(publicId)
        continue
      }

      urls.add(`https://res.cloudinary.com/forescape/image/upload/dpr_auto,f_auto/${publicId}`)
    }
  }

  addBookingIcons(event.bookingIcons)
  addBookingIcons(event.booking_icons)

  // Read the final DOM-like HTML fragments returned by some planning payload variants.
  const readHtmlImages = (html: string) => {
    if (!html.includes('<img')) {
      return
    }

    const $ = cheerio.load(html)

    $('img').each((_, element) => {
      const classes = new Set(($(element).attr('class') || '').split(/\s+/).filter(Boolean))

      if (classes.has('avatar')) {
        return
      }

      addUrl($(element).attr('src') || '')
    })
  }

  // Walk unknown planning structures and keep only values that are actually image-shaped metadata.
  const walk = (value: unknown, context: string[] = [], mediaContext = false, depth = 0) => {
    if (value === null || value === undefined || depth > 8) {
      return
    }

    if (typeof value === 'string') {
      readHtmlImages(value)

      const normalizedContext = context.map(normalizeKey)
      const hasExcludedContext = normalizedContext.some(key => excludedContextKeys.has(key))
      const isForescapeCloudinaryUrl = /^https?:\/\/res\.cloudinary\.com\/forescape\/image\/upload\//i.test(value.trim())

      if (!hasExcludedContext && (mediaContext || isForescapeCloudinaryUrl)) {
        addUrl(value)
      }
      return
    }

    if (typeof value !== 'object' || visited.has(value)) {
      return
    }

    visited.add(value)

    if (Array.isArray(value)) {
      for (const item of value) {
        walk(item, context, mediaContext, depth + 1)
      }
      return
    }

    const record = value as UnknownRecord
    const recordClasses = new Set(getClassName(record).split(/\s+/).filter(Boolean))

    if (recordClasses.has('avatar')) {
      return
    }

    for (const [key, nested] of Object.entries(record)) {
      const normalizedKey = normalizeKey(key)

      if (normalizedKey === 'avatar' || normalizedKey === 'avatars') {
        continue
      }

      const keyIsMedia = mediaKeyPattern.test(`_${normalizedKey}_`)
        || mediaContext && (normalizedKey === 'src' || normalizedKey === 'url')
      walk(nested, [...context, normalizedKey], mediaContext || keyIsMedia, depth + 1)
    }
  }

  walk(event)
  return [...urls]
}

// Build the group-photo URL exclusively from booking.attachments[0].path, independently from booking icons.
const extractGroupPhotoUrl = (event: UnknownRecord) => {
  const booking = getRecord(event, 'booking')
  const attachments = booking?.attachments
  const firstAttachment = Array.isArray(attachments) && isRecord(attachments[0]) ? attachments[0] : null
  const rawPath = (firstAttachment ? getString(firstAttachment, 'path') : null)
    || getString(event, 'booking-attachments-0-path')
    || (booking ? getString(booking, 'attachments-0-path') : null)
  const path = rawPath?.trim().replace(/^\/+/, '')

  if (!path) return null
  if (/^https?:\/\//i.test(path)) return path
  return `https://res.cloudinary.com/forescape/image/upload/c_scale,w_400,q_80/${path}`
}

// Read the start date from the shapes observed in 4escape planning data.
const extractStart = (event: UnknownRecord) => extractDateValue(event.start) || extractDateValue(event.startMmt)

// Read the end date from the shapes observed in 4escape planning data.
const extractEnd = (event: UnknownRecord) => extractDateValue(event.end) || extractDateValue(event.endMmt)

// Determine whether a planning event was cancelled or archived.
const isCancelledEvent = (event: UnknownRecord) => {
  if (getBoolean(event, 'enabled') === false || getBoolean(event, 'archived') === true || getBoolean(event, 'cancelled') === true) {
    return true
  }

  const className = getClassName(event).toLowerCase()

  if (className.includes('cancelled') || className.includes('canceled')) {
    return true
  }

  const booking = getRecord(event, 'booking')

  if (!booking) {
    return false
  }

  if (getBoolean(booking, 'enabled') === false || getBoolean(booking, 'archived') === true || getBoolean(booking, 'cancelled') === true) {
    return true
  }

  const order = getRecord(booking, 'order')
  const orderStatus = order ? getString(order, 'status')?.toLowerCase() : null

  return orderStatus === 'cancelled' || orderStatus === 'canceled'
}

// Determine whether a planning event already has a reservation.
const extractBookedState = (event: UnknownRecord) => {
  const booking = getRecord(event, 'booking')
  const bookingValue = event.booking
  const className = getClassName(event)

  return Boolean(
    booking && Object.keys(booking).length > 0
    || typeof bookingValue === 'string' && bookingValue.length > 0
    || getString(event, 'bookingId')
    || getString(event, 'customerName')
    || className.includes('booked-event')
    || className.includes('played-event')
    || (getNumber(event, 'nbPlayers') ?? 0) > 0
  )
}

// Treat the explicit 4escape booking flags as authoritative and retain the CSS marker as a legacy fallback.
const extractClosingState = (event: UnknownRecord) => {
  const booking = getRecord(event, 'booking')

  return getBoolean(event, 'is_closing') === true
    || getBoolean(event, 'isClosing') === true
    || getBoolean(event, 'is_closing_holiday') === true
    || getBoolean(event, 'isClosingHoliday') === true
    || Boolean(booking && (
      getBoolean(booking, 'is_closing') === true
      || getBoolean(booking, 'isClosing') === true
      || getBoolean(booking, 'is_closing_holiday') === true
      || getBoolean(booking, 'isClosingHoliday') === true
    ))
    || getClassName(event).toLowerCase().split(/\s+/).includes('closing-event')
}

// Extract a reservation customer display name without exposing unrelated fields.
const extractCustomerName = (event: UnknownRecord, isBooked: boolean) => {
  if (!isBooked) {
    return null
  }

  const direct = getString(event, 'customerName')

  if (direct) {
    return direct.trim()
  }

  const booking = getRecord(event, 'booking')
  const customer = booking ? getRecord(booking, 'customer') : null
  const user = customer ? getRecord(customer, 'user') : null
  const userName = user ? getRecord(user, 'name') : null
  const customerName = customer ? getRecord(customer, 'name') : null
  const nestedName = userName?.full ?? customerName?.full

  if (typeof nestedName === 'string' && nestedName.trim()) {
    return nestedName.trim()
  }

  const bookingName = booking ? getString(booking, 'customerName') || getString(booking, 'name') : null

  if (bookingName) {
    return bookingName.trim()
  }

  const title = getString(event, 'title')
  return title ? title.split('\n')[0]?.trim() || null : null
}

// Extract a reservation phone from scalar, contact-object and HTML representations used by 4escape.
const extractPhoneNumber = (event: UnknownRecord, isBooked: boolean) => {
  if (!isBooked) {
    return null
  }

  const booking = getRecord(event, 'booking')
  const customer = booking ? getRecord(booking, 'customer') : null
  const user = customer ? getRecord(customer, 'user') : null
  const directPhone = user
    ? getString(user, 'phone_mobile')
      || getString(user, 'phoneMobile')
      || getString(user, 'mobile')
      || getString(user, 'phone')
    : null

  if (directPhone?.trim()) {
    return directPhone.trim()
  }

  const visited = new Set<unknown>()

  // Normalize metadata keys before checking whether they describe a phone value.
  const normalizeKey = (value: string) => value
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .toLowerCase()

  // Recognize the common phone field names without matching unrelated words such as "hotel".
  const isPhoneKey = (value: string) => {
    const compact = normalizeKey(value).replace(/_/g, '')
    return ['phone', 'phonenumber', 'telephone', 'tel', 'mobile', 'mobilephone', 'phonemobile', 'gsm', 'cellphone'].includes(compact)
  }

  // Keep a plausible dialable value while preserving the source formatting for display.
  const normalizeCandidate = (value: string | number) => {
    const candidate = String(value).replace(/\s+/g, ' ').trim()
    const digitCount = (candidate.match(/\d/g) || []).length
    return digitCount >= 6 && digitCount <= 18 && candidate.length <= 50 ? candidate : null
  }

  // Extract a phone embedded in modal/title HTML or a labeled plain-text fragment.
  const extractFromText = (value: string) => {
    if (/tel:/i.test(value) || /<[^>]+>/.test(value)) {
      const $ = cheerio.load(value)
      const href = $('a[href^="tel:"]').first().attr('href')

      if (href) {
        const candidate = normalizeCandidate(decodeURIComponent(href.replace(/^tel:/i, '')))

        if (candidate) {
          return candidate
        }
      }

      const inputValue = $('input[name*="phone" i], input[name*="tel" i], input[name*="mobile" i]').first().attr('value')

      if (inputValue) {
        const candidate = normalizeCandidate(inputValue)

        if (candidate) {
          return candidate
        }
      }
    }

    const labelMatch = value.match(/(?:t[ée]l(?:[ée]phone)?|telephone|phone|mobile|gsm)\s*[:=-]\s*([+()0-9][+()0-9 .\/-]{5,40})/i)
    return labelMatch?.[1] ? normalizeCandidate(labelMatch[1]) : null
  }

  // Recursively inspect the booking payload, including typed contact objects such as { type: 'mobile', value: '...' }.
  const walk = (value: unknown, insidePhoneField = false, depth = 0): string | null => {
    if (value === null || value === undefined || depth > 8) {
      return null
    }

    if (typeof value === 'string') {
      return insidePhoneField ? normalizeCandidate(value) : extractFromText(value)
    }

    if (typeof value === 'number') {
      return insidePhoneField ? normalizeCandidate(value) : null
    }

    if (typeof value !== 'object' || visited.has(value)) {
      return null
    }

    visited.add(value)

    if (Array.isArray(value)) {
      for (const item of value) {
        const match = walk(item, insidePhoneField, depth + 1)

        if (match) {
          return match
        }
      }

      return null
    }

    const record = value as UnknownRecord
    const descriptor = ['type', 'kind', 'label', 'name']
      .map(key => typeof record[key] === 'string' ? String(record[key]) : '')
      .find(candidate => isPhoneKey(candidate))
    const typedPhoneRecord = Boolean(descriptor)

    for (const [key, nested] of Object.entries(record)) {
      const phoneField = isPhoneKey(key) || typedPhoneRecord && ['value', 'number', 'content', 'text'].includes(normalizeKey(key))
      const match = walk(nested, insidePhoneField || phoneField, depth + 1)

      if (match) {
        return match
      }
    }

    return null
  }

  return walk(event)
}

// Extract the reservation email exposed by 4escape under booking.customer.user.
const extractCustomerEmail = (event: UnknownRecord, isBooked: boolean) => {
  if (!isBooked) {
    return null
  }

  const booking = getRecord(event, 'booking')
  const customer = booking ? getRecord(booking, 'customer') : null
  const user = customer ? getRecord(customer, 'user') : null
  const directEmail = user ? getString(user, 'email') : null
  const fallback = getString(event, 'customerEmail')
    || (booking ? getString(booking, 'customerEmail') : null)

  const email = (directEmail || fallback || '').trim()
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null
}

interface BookingCommentEntry {
  timestamp: string | null
  content: string
  ordinal: number
}

const BOOKING_COMMENT_CONTENT_KEYS = ['content', 'comment', 'message', 'text', 'note', 'observation', 'observations', 'description', 'value']
const BOOKING_COMMENT_TIMESTAMP_KEYS = [
  'createdAt',
  'created_at',
  'created',
  'creationDate',
  'dateCreated',
  'date',
  'datetime',
  'timestamp',
  'time',
  'updatedAt',
  'updated_at'
]

// Convert HTML or multiline comment content into one safe compact line.
const normalizeBookingCommentContent = (value: string) => {
  const source = value.trim()

  if (!source) return ''

  const text = /<[^>]+>/.test(source)
    ? cheerio.load(source.replace(/<br\s*\/?\s*>/gi, '\n')).text()
    : source

  return text.replace(/\s+/g, ' ').trim()
}

// Normalize comment timestamps in the configured timezone while accepting time-only legacy values.
const normalizeBookingCommentTimestamp = (value: unknown, timezone: string) => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const milliseconds = value < 10_000_000_000 ? value * 1000 : value
    return normalizePlanningTimestamp(new Date(milliseconds).toISOString(), timezone)
  }

  if (typeof value !== 'string') return null

  const timestamp = value.trim()
  if (!timestamp) return null

  const timeOnly = timestamp.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/)
  if (timeOnly) return `${String(Number(timeOnly[1])).padStart(2, '0')}:${timeOnly[2]}`

  return normalizePlanningTimestamp(timestamp, timezone)
}

// Read a timestamp from one 4escape comment record without relying on a single payload version.
const getBookingCommentTimestamp = (record: UnknownRecord, timezone: string) => {
  for (const key of BOOKING_COMMENT_TIMESTAMP_KEYS) {
    const normalized = normalizeBookingCommentTimestamp(record[key], timezone)
    if (normalized) return normalized
  }

  return null
}

// Collect comments from strings, arrays, records and timestamp-keyed maps returned by different 4escape versions.
const collectBookingComments = (
  value: unknown,
  timezone: string,
  entries: BookingCommentEntry[],
  ordinal: { value: number },
  inheritedTimestamp: string | null = null
) => {
  if (typeof value === 'string') {
    const trimmed = value.trim()

    if (/^[\[{]/.test(trimmed)) {
      try {
        collectBookingComments(JSON.parse(trimmed) as unknown, timezone, entries, ordinal, inheritedTimestamp)
        return
      } catch {
        // Keep non-JSON text as one comment.
      }
    }

    const lines = trimmed.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
    if (
      lines.length > 1
      && lines.every(line => /^[-–—]?\s*\d{1,2}:\d{2}(?:\s*[-–—:·]\s*|\s+)/.test(line))
    ) {
      for (const line of lines) collectBookingComments(line, timezone, entries, ordinal, inheritedTimestamp)
      return
    }

    const inlineTime = trimmed.match(/^[-–—]?\s*(\d{1,2}:\d{2})(?:\s*[-–—:·]\s*|\s+)(.+)$/s)
    const content = normalizeBookingCommentContent(inlineTime?.[2] || trimmed)

    if (content) {
      entries.push({
        timestamp: inheritedTimestamp || (inlineTime ? normalizeBookingCommentTimestamp(inlineTime[1], timezone) : null),
        content,
        ordinal: ordinal.value++
      })
    }
    return
  }

  if (Array.isArray(value)) {
    for (const item of value) collectBookingComments(item, timezone, entries, ordinal, inheritedTimestamp)
    return
  }

  if (!isRecord(value)) return

  const timestamp = getBookingCommentTimestamp(value, timezone) || inheritedTimestamp
  const contentKey = BOOKING_COMMENT_CONTENT_KEYS.find(key => typeof value[key] === 'string' && String(value[key]).trim())

  if (contentKey) {
    collectBookingComments(value[contentKey], timezone, entries, ordinal, timestamp)
  }

  for (const [key, nested] of Object.entries(value)) {
    if (BOOKING_COMMENT_TIMESTAMP_KEYS.includes(key) || key === contentKey) continue

    const timestampFromKey = normalizeBookingCommentTimestamp(key, timezone)
    if (timestampFromKey || Array.isArray(nested) || isRecord(nested)) {
      collectBookingComments(nested, timezone, entries, ordinal, timestampFromKey || timestamp)
    }
  }
}

// Return a deterministic chronological list rendered as "- HH:mm content" lines.
const formatBookingComments = (entries: BookingCommentEntry[]) => {
  const unique = new Map<string, BookingCommentEntry>()

  for (const entry of entries) {
    unique.set(`${entry.timestamp || ''}\u0000${entry.content}`, entry)
  }

  return [...unique.values()]
    .sort((left, right) => {
      if (left.timestamp && right.timestamp) return left.timestamp.localeCompare(right.timestamp) || left.ordinal - right.ordinal
      if (left.timestamp) return -1
      if (right.timestamp) return 1
      return left.ordinal - right.ordinal
    })
    .map(entry => {
      const hour = entry.timestamp?.match(/(?:^|[ T])(\d{2}:\d{2})(?::\d{2})?/)?.[1]
        || entry.timestamp?.match(/^(\d{2}:\d{2})$/)?.[1]
        || '--:--'
      return `- ${hour} ${entry.content}`
    })
    .join('\n') || null
}

// Extract every reservation comment stored by 4escape directly on the booked session.
const extractBookingObservations = (event: UnknownRecord, isBooked: boolean, timezone: string) => {
  if (!isBooked) {
    return null
  }

  const booking = getRecord(event, 'booking')
  const entries: BookingCommentEntry[] = []
  const ordinal = { value: 0 }
  const bookingTimestamp = booking ? getBookingCommentTimestamp(booking, timezone) : null
  const eventTimestamp = getBookingCommentTimestamp(event, timezone)

  if (booking) {
    collectBookingComments(booking.observations, timezone, entries, ordinal, bookingTimestamp)
    collectBookingComments(booking.comments, timezone, entries, ordinal, bookingTimestamp)
  }
  collectBookingComments(event.observations, timezone, entries, ordinal, eventTimestamp)
  collectBookingComments(event.comments, timezone, entries, ordinal, eventTimestamp)

  return formatBookingComments(entries)
}

const PLANNING_COMMENT_CONTENT_KEYS = ['content', 'comment', 'message', 'text', 'note', 'observation', 'observations', 'description', 'value']

// Read the first useful textual value from scalar and historical object variants.
const extractPlanningCommentContent = (value: unknown, depth = 0): string | null => {
  if (depth > 6 || value === null || value === undefined) return null

  if (typeof value === 'string') {
    const trimmed = value.trim()

    if (/^[\[{]/.test(trimmed)) {
      try {
        return extractPlanningCommentContent(JSON.parse(trimmed) as unknown, depth + 1)
      } catch {
        // Keep a non-JSON source as regular text.
      }
    }

    return normalizeBookingCommentContent(trimmed) || null
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      const content = extractPlanningCommentContent(item, depth + 1)
      if (content) return content
    }

    return null
  }

  if (!isRecord(value)) return null

  for (const key of PLANNING_COMMENT_CONTENT_KEYS) {
    const content = extractPlanningCommentContent(value[key], depth + 1)
    if (content) return content
  }

  return null
}

// Read the order object from the nested booking shape or its direct event fallback.
const extractOrderRecord = (event: UnknownRecord) => {
  const booking = getRecord(event, 'booking')
  return (booking ? getRecord(booking, 'order') : null) || getRecord(event, 'order')
}

// Read the stable order identifier needed by the separate 4escape comments endpoint.
const extractOrderId = (event: UnknownRecord) => {
  const booking = getRecord(event, 'booking')
  return extractExternalId(booking?.order) || extractExternalId(event.order)
}

// Extract the one Game Master observation embedded in the planning payload.
const extractBookingObservation = (event: UnknownRecord, isBooked: boolean) => {
  if (!isBooked) return null

  const booking = getRecord(event, 'booking')
  const candidates = [
    booking?.observation,
    booking?.observations,
    event.observation,
    event.observations
  ]

  for (const candidate of candidates) {
    const content = extractPlanningCommentContent(candidate)
    if (content) return content
  }

  return null
}

// Extract the customer-facing public observation from booking.order.
const extractClientObservation = (event: UnknownRecord, isBooked: boolean) => {
  if (!isBooked) return null

  const order = extractOrderRecord(event)
  if (!order) return null

  for (const key of ['public_observations', 'publicObservations', 'public_observation', 'publicObservation']) {
    const content = extractPlanningCommentContent(order[key])
    if (content) return content
  }

  return null
}

const FRENCH_MONTHS: Record<string, string> = {
  janvier: '01',
  fevrier: '02',
  mars: '03',
  avril: '04',
  mai: '05',
  juin: '06',
  juillet: '07',
  aout: '08',
  septembre: '09',
  octobre: '10',
  novembre: '11',
  decembre: '12'
}

// Convert French 4escape dates into a sortable local timestamp.
const parseOrderCommentDate = (value: string) => {
  const normalized = value.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim()
  const numeric = normalized.match(/\b(\d{1,2})[\/-](\d{1,2})[\/-](\d{2}|\d{4})\s+(?:[àa]\s*)?(\d{1,2}):(\d{2})\b/i)

  if (numeric) {
    const year = numeric[3]?.length === 2 ? `20${numeric[3]}` : numeric[3]
    return `${year}-${numeric[2]?.padStart(2, '0')}-${numeric[1]?.padStart(2, '0')} ${numeric[4]?.padStart(2, '0')}:${numeric[5]}`
  }

  const french = normalized.match(/\b(\d{1,2})\s+([\p{L}.]+)\s+(\d{4})\s+[àa]\s+(\d{1,2}):(\d{2})\b/iu)
  if (!french) return null

  const monthKey = french[2]
    ?.replace(/\./g, '')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('fr') || ''
  const month = FRENCH_MONTHS[monthKey]
  if (!month) return null

  return `${french[3]}-${month}-${french[1]?.padStart(2, '0')} ${french[4]?.padStart(2, '0')}:${french[5]}`
}

// Parse the HTML fragment returned by the 4escape order comments listing endpoint.
export const parseOrderCommentsTemplate = (html: string): PlanningOrderComment[] => {
  const $ = cheerio.load(html)
  const parsed: Array<PlanningOrderComment & { ordinal: number }> = []
  let pending: { author: string; createdAt: string | null } | null = null

  $('table tr').each((ordinal, element) => {
    const row = $(element)
    const rowText = row.text().replace(/\s+/g, ' ').trim()
    const linkedAuthor = normalizeBookingCommentContent(row.find('a.fw-medium, a').first().text())
    const avatarAuthor = normalizeBookingCommentContent(row.find('[name]').first().attr('name') || '')
    const author = linkedAuthor || avatarAuthor
    const createdAt = parseOrderCommentDate(rowText)
    const isHeader = row.hasClass('bg-body-light') || Boolean(createdAt && row.find('a').length)
    const bodyCell = row.find('td').last()
    const bodyContent = !isHeader && bodyCell.length > 0
      ? normalizeBookingCommentContent(bodyCell.html() || bodyCell.text())
      : ''

    if (author || createdAt) {
      pending = {
        author: author || pending?.author || 'Auteur inconnu',
        createdAt: createdAt || pending?.createdAt || null
      }
    }

    if (!bodyContent || !pending) return

    parsed.push({
      author: pending.author,
      createdAt: pending.createdAt,
      content: bodyContent,
      ordinal
    })
    pending = null
  })

  const unique = new Map<string, PlanningOrderComment & { ordinal: number }>()

  for (const comment of parsed) {
    unique.set(`${comment.createdAt || ''}\u0000${comment.author}\u0000${comment.content}`, comment)
  }

  return [...unique.values()]
    .sort((left, right) => {
      if (left.createdAt && right.createdAt) return left.createdAt.localeCompare(right.createdAt) || left.ordinal - right.ordinal
      if (left.createdAt) return -1
      if (right.createdAt) return 1
      return left.ordinal - right.ordinal
    })
    .map(({ ordinal: _ordinal, ...comment }) => comment)
}

// Extract the player count from known 4escape event shapes.
const extractPlayerCount = (event: UnknownRecord) => {
  const booking = getRecord(event, 'booking')
  const session = getRecord(event, 'session')
  const candidates = [
    getNumber(event, 'nbPlayers'),
    getNumber(event, 'nb_players'),
    getNumber(event, 'playerCount'),
    booking ? getNumber(booking, 'nbPlayers') : null,
    booking ? getNumber(booking, 'nb_players') : null,
    booking ? getNumber(booking, 'player_count') : null,
    booking ? getNumber(booking, 'playersCount') : null,
    booking ? getNumber(booking, 'room_players') : null,
    session ? getNumber(session, 'nbPlayers') : null
  ]

  return candidates.find(value => value !== null) ?? null
}

// Extract the team count from known 4escape event shapes.
const extractTeamCount = (event: UnknownRecord) => {
  const booking = getRecord(event, 'booking')
  const candidates = [
    getNumber(event, 'nbTeams'),
    getNumber(event, 'nb_teams'),
    getNumber(event, 'teamCount'),
    booking ? getNumber(booking, 'teams') : null,
    booking ? getNumber(booking, 'nbTeams') : null
  ]

  return candidates.find(value => value !== null) ?? null
}

// Extract the booking or order reference displayed by 4escape.
const extractBookingReference = (event: UnknownRecord) => {
  const booking = getRecord(event, 'booking')
  const order = booking ? getRecord(booking, 'order') : null
  const directOrder = getRecord(event, 'order')

  return (order ? getString(order, 'reference') : null)
    || (directOrder ? getString(directOrder, 'reference') : null)
    || (booking ? getString(booking, 'reference') : null)
}

// Extract the reservation source when 4escape exposes it.
const extractBookingSource = (event: UnknownRecord) => {
  const booking = getRecord(event, 'booking')
  const order = booking ? getRecord(booking, 'order') : null
  const directOrder = getRecord(event, 'order')

  return (order ? getString(order, 'source') : null)
    || (directOrder ? getString(directOrder, 'source') : null)
    || (booking ? getString(booking, 'origin') : null)
}

// Extract the remaining amount due in euros when the API exposes it in cents.
const extractRemainingDue = (event: UnknownRecord) => {
  const booking = getRecord(event, 'booking')
  const order = booking ? getRecord(booking, 'order') : null
  const directOrder = getRecord(event, 'order')
  const amountInCents = order?.aggregate_amount_due ?? directOrder?.aggregate_amount_due

  return typeof amountInCents === 'number' && Number.isFinite(amountInCents)
    ? amountInCents / 100
    : null
}

// Extract the total customer-facing amount in euros.
const extractAmountTotal = (event: UnknownRecord) => {
  const booking = getRecord(event, 'booking')
  const order = booking ? getRecord(booking, 'order') : null
  const directOrder = getRecord(event, 'order')
  const amountInCents = order?.amount_charged
    ?? directOrder?.amount_charged
    ?? booking?.amount_charged

  return typeof amountInCents === 'number' && Number.isFinite(amountInCents)
    ? amountInCents / 100
    : null
}

// Derive the amount already paid from the total charged amount and remaining due.
const extractAmountPaid = (amountTotal: number | null, remainingDue: number | null) => {
  if (amountTotal === null || remainingDue === null) {
    return null
  }

  return Math.max(0, Math.min(amountTotal, amountTotal - remainingDue))
}

// Determine payment status using due amount first, then known boolean flags.
const extractPaymentStatus = (event: UnknownRecord, isBooked: boolean, remainingDue: number | null): PlanningItem['paymentStatus'] => {
  if (!isBooked) {
    return 'not_applicable'
  }

  if (remainingDue !== null) {
    return remainingDue <= 0 ? 'paid' : 'unpaid'
  }

  const booking = getRecord(event, 'booking')
  const order = booking ? getRecord(booking, 'order') : null
  const paidFlag = booking ? getBoolean(booking, 'paid') ?? getBoolean(booking, 'is_paid') : null
  const orderPaidFlag = order ? getBoolean(order, 'paid') ?? getBoolean(order, 'is_paid') : null
  const resolved = paidFlag ?? orderPaidFlag

  return resolved === null ? 'unknown' : resolved ? 'paid' : 'unpaid'
}

// Extract a room identifier from known event shapes.
const extractRoomId = (event: UnknownRecord) => {
  const slot = getRecord(event, 'slot')
  const booking = getRecord(event, 'booking')
  const room = getRecord(event, 'room')
  const candidateValues = [
    event.roomId,
    event.resourceId,
    slot?.room,
    booking?.room,
    room
  ]

  for (const candidate of candidateValues) {
    const id = extractExternalId(candidate)

    if (id) {
      return id.startsWith('room-') ? id.slice(5) : id
    }
  }

  return null
}

// Extract a readable room label directly from an event when the HTML map is incomplete.
const extractRoomLabel = (event: UnknownRecord) => {
  const room = getRecord(event, 'room')
  const slot = getRecord(event, 'slot')
  const booking = getRecord(event, 'booking')
  const bookingRoom = booking ? getRecord(booking, 'room') : null

  return getString(event, 'roomName')
    || (room ? getString(room, 'name') || getString(room, 'title') || getString(room, 'label') : null)
    || (bookingRoom ? getString(bookingRoom, 'name') || getString(bookingRoom, 'title') || getString(bookingRoom, 'label') : null)
    || (slot ? getString(slot, 'roomName') : null)
}

// Recursively collect every object carrying a start date instead of assuming one fixed JSON envelope.
const collectPlanningCandidates = (payload: unknown) => {
  const candidates: UnknownRecord[] = []
  const visited = new Set<unknown>()

  const walk = (value: unknown) => {
    if (!value || typeof value !== 'object' || visited.has(value)) {
      return
    }

    visited.add(value)

    if (Array.isArray(value)) {
      for (const item of value) {
        walk(item)
      }
      return
    }

    const record = value as UnknownRecord
    const hasStart = Boolean(extractStart(record))

    if (hasStart) {
      candidates.push(record)
    }

    for (const [key, nested] of Object.entries(record)) {
      if (
        hasStart
        && ['slot', 'booking', 'customer', 'order'].includes(key)
      ) {
        continue
      }

      if (nested && typeof nested === 'object') {
        walk(nested)
      }
    }
  }

  walk(payload)
  return candidates
}

// Accept only payloads that explicitly expose a planning event collection.
const isPlanningPayloadEnvelope = (payload: unknown) => {
  const visited = new Set<unknown>()

  const containsEventsData = (value: unknown, depth: number): boolean => {
    if (depth > 6 || (!isRecord(value) && !Array.isArray(value)) || visited.has(value)) {
      return false
    }

    visited.add(value)

    if (Array.isArray(value)) {
      return value.some(item => containsEventsData(item, depth + 1))
    }

    if (Array.isArray(value.eventsData)) {
      return true
    }

    return Object.values(value).some(nested => containsEventsData(nested, depth + 1))
  }

  if (Array.isArray(payload) && payload.length === 0) {
    return true
  }

  return collectPlanningCandidates(payload).length > 0 || containsEventsData(payload, 0)
}

// Reject explicit error envelopes at any wrapper level without mistaking fields inside a real timestamped event for transport errors.
const hasExplicitPlanningPayloadError = (payload: unknown) => {
  const visited = new Set<unknown>()

  const walk = (value: unknown, depth: number): boolean => {
    if (depth > 6 || (!isRecord(value) && !Array.isArray(value)) || visited.has(value)) {
      return false
    }

    visited.add(value)

    if (Array.isArray(value)) {
      return value.some(item => walk(item, depth + 1))
    }

    const isTimestampedBusinessEvent = Boolean(extractStart(value)) && !Array.isArray(value.eventsData)

    if (value.success === false || Boolean(value.error) && !isTimestampedBusinessEvent) {
      return true
    }

    if (isTimestampedBusinessEvent) return false

    return Object.values(value).some(nested => walk(nested, depth + 1))
  }

  return walk(payload, 0)
}

// Extract the booking identifier used to merge duplicate 4escape representations.
const extractBookingId = (event: UnknownRecord) => {
  const booking = getRecord(event, 'booking')
  const bookingClassId = getClassName(event)
    .split(/\s+/)
    .filter(className => className.startsWith('booking-'))
    .map(className => className.slice('booking-'.length))
    .find(candidate => candidate
      && !/^(?:level|session-status(?:-|$)|status(?:-|$)|source(?:-|$)|type(?:-|$))/i.test(candidate)) ?? null

  return (booking ? getString(booking, '_id') || getString(booking, 'id') : null)
    || getString(event, 'bookingId')
    || extractExternalId(event.booking)
    || bookingClassId
}

// Extract the physical slot identifier used to match empty and booked representations of the same session.
const extractSlotId = (event: UnknownRecord) => {
  const slot = getRecord(event, 'slot')

  return getString(event, 'slotId')
    || (slot ? getString(slot, '_id') || getString(slot, 'id') : null)
    || getClassEntityId(event, 'slot')
}

// Index the distinct physical slots represented by each booking before choosing cache keys.
const collectBookedSlotIdsByBooking = (events: UnknownRecord[]) => {
  const bookedSlotIds = new Map<string, Set<string>>()

  for (const event of events) {
    if (!extractBookedState(event) || isCancelledEvent(event)) {
      continue
    }

    const bookingId = extractBookingId(event)
    const slotId = extractSlotId(event)

    if (!bookingId || !slotId) {
      continue
    }

    const slotIds = bookedSlotIds.get(bookingId) ?? new Set<string>()
    slotIds.add(slotId)
    bookedSlotIds.set(bookingId, slotIds)
  }

  return bookedSlotIds
}

// Merge additive reservation metadata found across several 4escape representations of the same cached session.
const mergePlanningObservations = (primary: string | null | undefined, secondary: string | null | undefined) => {
  const lines = [...(primary || '').split('\n'), ...(secondary || '').split('\n')]
    .map(line => line.trim())
    .filter(Boolean)
  const unique = [...new Set(lines)]

  return unique.sort((left, right) => {
    const leftTime = left.match(/^- (\d{2}:\d{2})/)?.[1]
    const rightTime = right.match(/^- (\d{2}:\d{2})/)?.[1]
    if (leftTime && rightTime) return leftTime.localeCompare(rightTime)
    if (leftTime) return -1
    if (rightTime) return 1
    return 0
  }).join('\n') || null
}

// A 4escape closure may retain a stale booking-shaped object. Keep only slot data that remains meaningful.
const sanitizeClosingPlanningItem = (item: PlanningItem): PlanningItem => item.isClosing === true
  ? {
      ...item,
      isBooked: false,
      playerCount: null,
      teamCount: null,
      customerName: null,
      phoneNumber: null,
      customerEmail: null,
      bookingObservation: null,
      clientObservation: null,
      orderId: null,
      orderComments: [],
      observations: null,
      paymentStatus: 'not_applicable',
      remainingDue: null,
      amountPaid: null,
      amountTotal: null,
      bookingId: null,
      bookingReference: null,
      bookingSource: null,
      isSessionRecorded: null,
      sessionStatus: null,
      iconUrls: [],
      groupPhotoUrl: null
    }
  : item

const mergePlanningItemMetadata = (primary: PlanningItem, secondary: PlanningItem): PlanningItem => sanitizeClosingPlanningItem({
  ...primary,
  isBooked: primary.isClosing === true || secondary.isClosing === true ? false : primary.isBooked,
  phoneNumber: primary.phoneNumber || secondary.phoneNumber || null,
  customerEmail: primary.customerEmail || secondary.customerEmail || null,
  bookingObservation: primary.bookingObservation || secondary.bookingObservation || null,
  clientObservation: primary.clientObservation || secondary.clientObservation || null,
  orderId: primary.orderId || secondary.orderId || null,
  orderComments: primary.orderComments ?? secondary.orderComments,
  observations: formatPlanningComments(
    primary.bookingObservation || secondary.bookingObservation,
    primary.clientObservation || secondary.clientObservation,
    primary.orderComments ?? secondary.orderComments ?? []
  ),
  iconUrls: [...new Set([...(primary.iconUrls ?? []), ...(secondary.iconUrls ?? [])])],
  groupPhotoUrl: primary.groupPhotoUrl || secondary.groupPhotoUrl || null,
  isClosing: primary.isClosing === true || secondary.isClosing === true,
  availableOnCall: primary.availableOnCall === true || secondary.availableOnCall === true,
  isSessionRecorded: primary.isSessionRecorded === true || secondary.isSessionRecorded === true
    ? true
    : primary.isSessionRecorded === false || secondary.isSessionRecorded === false ? false : null,
  sessionStatus: primary.sessionStatus || secondary.sessionStatus || null
})

// Rank normalized representations by the information that makes one physical session authoritative.
const getPlanningItemRichness = (item: PlanningItem) => (
  (item.isBooked ? 100 : item.isQuote ? 25 : 0)
  + (item.bookingId ? 40 : 0)
  + (item.customerName ? 20 : 0)
  + (item.amountTotal !== null ? 10 : 0)
  + (item.playerCount !== null && item.playerCount > 0 ? 5 : 0)
  + (item.phoneNumber ? 3 : 0)
  + (item.customerEmail ? 3 : 0)
  + (item.bookingObservation ? 3 : 0)
  + (item.clientObservation ? 3 : 0)
  + (item.orderId ? 2 : 0)
  + (item.observations ? 3 : 0)
  + ((item.iconUrls?.length ?? 0) * 2)
  + item.gmExternalIds.length
)

// Keep stable bookings distinct when 4escape omits a room id, while retaining a physical fallback for anonymous rows.
const getPlanningPhysicalFallbackKey = (item: PlanningItem) =>
  `${item.start}|${item.roomId ? `room:${item.roomId}` : `name:${item.roomName}`}`

const getPlanningPhysicalKey = (item: PlanningItem) => !item.roomId && item.bookingId
  ? `${item.start}|booking:${item.bookingId}`
  : getPlanningPhysicalFallbackKey(item)

// Give finished/played booking representations priority over stale or background variants returned for the same slot.
const getRawEventRichness = (event: UnknownRecord) => {
  const className = getClassName(event)
  const booking = getRecord(event, 'booking')
  const session = booking ? getRecord(booking, 'session') : getRecord(event, 'session')
  let score = 0

  if (className.includes('played-event')) score += 80
  if (className.includes('booking-session-status-finished-event')) score += 60
  if (className.includes('booked-event')) score += 30
  if (className.includes('empty-event')) score -= 20
  if (booking && getBoolean(booking, 'is_played') === true) score += 80
  if (session && getString(session, 'status') === 'finished') score += 60

  return score
}

// Convert raw 4escape events into the complete cache model needed by 4GMs.
export const normalizePlanningSnapshotItems = (
  payload: unknown,
  rooms: Map<string, string>,
  timezone = 'Europe/Paris'
): PlanningItem[] => {
  const items = new Map<string, PlanningItem>()
  const itemScores = new Map<string, number>()
  const roomOrder = new Map([...rooms.keys()].map((id, index) => [id, index]))
  const rawEvents = collectPlanningCandidates(payload)
  const bookedSlotIdsByBooking = collectBookedSlotIdsByBooking(rawEvents)

  for (const rawEvent of rawEvents) {
    const gmIds = extractGmIds(rawEvent)
    const rawBookedState = extractBookedState(rawEvent)
    const isClosing = extractClosingState(rawEvent)
    const classes = getClassName(rawEvent)
    const hasReservation = Boolean(extractBookingId(rawEvent) || /(?:booked|played)-event/.test(classes)
      || (rawBookedState && !classes.includes('empty-event') && (getRecord(rawEvent, 'booking') || (getNumber(rawEvent, 'nbPlayers') ?? 0) > 0)))
    const isQuote = !isClosing && !hasReservation && (
      rawEvent.isOffer === true || rawEvent.is_offer === true ||
      [rawEvent, getRecord(rawEvent, 'slot')].some(source => source &&
        ['title', 'label', 'customerName', 'comment', 'observations', 'description', 'name', 'text', 'notes'].some(key =>
          /\bdevis\s+(?:\d{4}-D\d+|n[°o]?\s*\d+)/i.test(getString(source, key) || '')))
    )
    const isBooked = rawBookedState && !isClosing && !isQuote

    if (isCancelledEvent(rawEvent) || gmIds.length === 0 && !isBooked && !isClosing && !isQuote) {
      continue
    }

    const rawStart = extractStart(rawEvent)

    if (!rawStart) {
      continue
    }

    const start = rawBookedState
      ? extractCanonicalBookedTimestamp(rawEvent, 'start', rawStart, timezone)
      : normalizePlanningTimestamp(rawStart, timezone)
    const end = rawBookedState
      ? extractCanonicalBookedTimestamp(rawEvent, 'end', extractEnd(rawEvent), timezone)
      : normalizePlanningTimestamp(extractEnd(rawEvent), timezone)

    if (!start) {
      continue
    }

    const roomId = extractRoomId(rawEvent)
    const directRoomLabel = extractRoomLabel(rawEvent)
    const roomName = roomId ? rooms.get(roomId) || directRoomLabel || roomId : directRoomLabel || 'Salle inconnue'
    const bookingId = extractBookingId(rawEvent)
    const slotId = extractSlotId(rawEvent)
    const bookingSlotIds = bookingId ? bookedSlotIdsByBooking.get(bookingId) : null
    const singleBookingSlotId = bookingSlotIds?.size === 1 ? [...bookingSlotIds][0] ?? null : null
    const effectiveSlotId = slotId || singleBookingSlotId
    const bookingSpansMultipleSlots = (bookingSlotIds?.size ?? 0) > 1
    const eventId = getString(rawEvent, '_id') || getString(rawEvent, 'id') || effectiveSlotId || bookingId
    const signature = `${start}|${end ?? ''}|${roomId ?? roomName}|${[...gmIds].sort().join(',')}`
    const cacheKey = effectiveSlotId && !bookingSpansMultipleSlots
      ? effectiveSlotId
      : isBooked && bookingId
        ? `booking:${bookingId}`
        : effectiveSlotId || eventId || createHash('sha1').update(signature).digest('hex')
    const remainingDue = extractRemainingDue(rawEvent)
    const amountTotal = extractAmountTotal(rawEvent)
    const amountPaid = extractAmountPaid(amountTotal, remainingDue)
    const bookingObservation = extractBookingObservation(rawEvent, isBooked)
    const clientObservation = extractClientObservation(rawEvent, isBooked)
    const booking = getRecord(rawEvent, 'booking')
    const session = booking ? getRecord(booking, 'session') : getRecord(rawEvent, 'session')
    const iconUrls = extractIconUrls(rawEvent)
    const sessionRecorded = extractSessionRecordedState(session)
    const stableId = eventId || cacheKey
    const item: PlanningItem = sanitizeClosingPlanningItem({
      id: stableId,
      cacheKey,
      start,
      end,
      roomId,
      roomName,
      roomOrder: roomId ? roomOrder.get(roomId) : undefined,
      premiseName: getString(getRecord(rawEvent, 'premise') || {}, 'name') || roomName.match(/\(([^()]+)\)(?:\s+Privatisé)?$/i)?.[1],
      isQuote,
      gmExternalIds: [...new Set(gmIds)].sort(),
      isBooked,
      playerCount: extractPlayerCount(rawEvent),
      teamCount: extractTeamCount(rawEvent),
      customerName: extractCustomerName(rawEvent, isBooked),
      phoneNumber: extractPhoneNumber(rawEvent, isBooked),
      customerEmail: extractCustomerEmail(rawEvent, isBooked),
      bookingObservation,
      clientObservation,
      orderId: isBooked ? extractOrderId(rawEvent) : null,
      observations: formatPlanningComments(bookingObservation, clientObservation),
      paymentStatus: extractPaymentStatus(rawEvent, isBooked, remainingDue),
      remainingDue,
      amountPaid,
      amountTotal,
      bookingId,
      bookingReference: extractBookingReference(rawEvent),
      bookingSource: extractBookingSource(rawEvent),
      availableOnCall: getBoolean(rawEvent, 'availableOnCall') === true,
      isSessionRecorded: sessionRecorded,
      sessionStatus: session ? getString(session, 'status') : null,
      iconUrls,
      groupPhotoUrl: extractGroupPhotoUrl(rawEvent),
      isClosing
    })
    const score = getPlanningItemRichness(item) + getRawEventRichness(rawEvent)
    const existing = items.get(cacheKey)
    const existingScore = itemScores.get(cacheKey)

    if (!existing || existingScore === undefined) {
      items.set(cacheKey, item)
      itemScores.set(cacheKey, score)
      continue
    }

    const itemWins = item.isBooked !== existing.isBooked ? item.isBooked
      : Boolean(item.isQuote) !== Boolean(existing.isQuote) ? Boolean(item.isQuote) : score > existingScore
    items.set(cacheKey, mergePlanningItemMetadata(itemWins ? item : existing, itemWins ? existing : item))
    itemScores.set(cacheKey, Math.max(score, existingScore))
  }

  const physicalSessions = new Map<string, PlanningItem>()
  const physicalScores = new Map<string, number>()
  const stableFallbackKeys = new Set(
    [...items.values()]
      .filter(item => !item.roomId && Boolean(item.bookingId))
      .map(getPlanningPhysicalFallbackKey)
  )

  for (const item of items.values()) {
    if (!item.roomId && !item.bookingId && stableFallbackKeys.has(getPlanningPhysicalFallbackKey(item))) {
      continue
    }

    const physicalKey = getPlanningPhysicalKey(item)
    const score = itemScores.get(item.cacheKey) ?? getPlanningItemRichness(item)
    const existing = physicalSessions.get(physicalKey)
    const existingScore = physicalScores.get(physicalKey)

    if (
      !existing
      || item.isBooked && !existing.isBooked
      || item.isBooked === existing.isBooked && (existingScore === undefined || score > existingScore)
    ) {
      physicalSessions.set(physicalKey, item)
      physicalScores.set(physicalKey, score)
    }
  }

  const sessions = [...physicalSessions.values()]
  const slot = (item: PlanningItem) => JSON.stringify([item.roomId || item.roomName, item.start])
  const reserved = new Set(sessions.filter(item => item.isBooked).map(slot))
  const quotes = new Set(sessions.filter(item => item.isQuote).map(slot))
  return sessions.filter(item => item.isBooked || item.isClosing || (item.isQuote ? !reserved.has(slot(item)) : !quotes.has(slot(item))))
    .sort((a, b) => a.start.localeCompare(b.start))
}

// Filter a normalized planning snapshot to one Game Master or any known aliases.
export const normalizePlanningItems = (
  payload: unknown,
  gmExternalId: string | string[],
  rooms: Map<string, string>
): PlanningItem[] => {
  const selectedGmIds = new Set(Array.isArray(gmExternalId) ? gmExternalId : [gmExternalId])

  return normalizePlanningSnapshotItems(payload, rooms)
    .filter(item => item.gmExternalIds.some(id => selectedGmIds.has(id)))
}

// Parse the calendar-only portion of a 4escape planning date as UTC for deterministic day splitting.
const parseCalendarDate = (value: string) => {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})/)

  if (!match) {
    throw new Error('Fenêtre de planning 4escape invalide')
  }

  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
}

// Format a pure UTC calendar container into the date-time syntax expected by 4escape.
const formatCalendarDate = (date: Date) => {
  const year = date.getUTCFullYear()
  const month = String(date.getUTCMonth() + 1).padStart(2, '0')
  const day = String(date.getUTCDate()).padStart(2, '0')
  return `${year}-${month}-${day}T00:00:00`
}

// Shift one date-only key without applying a runtime timezone conversion.
const shiftCalendarDate = (dateKey: string, offset: number) => {
  const date = parseCalendarDate(dateKey)
  date.setUTCDate(date.getUTCDate() + offset)
  return formatCalendarDate(date).slice(0, 10)
}

// Convert one real local-time target window into the 4escape pages that cover it.
// A page labelled J contains sessions from J 06:00 through J+1 06:00, not the civil day J.
export const getFourEscapeRequestWindow = (window: PlanningWindow): PlanningWindow => {
  const endMatch = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(window.end)

  if (!endMatch) {
    throw new Error('Fenêtre de planning 4escape invalide')
  }

  const endDate = endMatch[1] as string
  const endSeconds = Number(endMatch[2]) * 3600 + Number(endMatch[3]) * 60 + Number(endMatch[4])
  const requestEndDate = endSeconds > 6 * 3600 ? shiftCalendarDate(endDate, 1) : endDate

  return {
    start: `${getFourEscapePlanningDate(window.start)}T00:00:00`,
    end: `${requestEndDate}T00:00:00`
  }
}

// Keep only sessions whose real local start belongs to the requested target window.
export const filterPlanningItemsToWindow = <T extends { start: string }>(items: T[], window: PlanningWindow) => {
  const start = window.start.replace(' ', 'T').slice(0, 19)
  const end = window.end.replace(' ', 'T').slice(0, 19)

  return items.filter(item => {
    const value = item.start.replace(' ', 'T').slice(0, 19)
    return value >= start && value < end
  })
}

// Split a larger planning range into the one-day timelineDay requests already proven by the 4escape web flow.
export const splitPlanningWindowIntoDays = (window: PlanningWindow) => {
  const start = parseCalendarDate(window.start)
  const end = parseCalendarDate(window.end)
  const days: PlanningWindow[] = []

  for (const cursor = new Date(start); cursor < end && days.length < 35; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
    const next = new Date(cursor)
    next.setUTCDate(next.getUTCDate() + 1)
    days.push({ start: formatCalendarDate(cursor), end: formatCalendarDate(next) })
  }

  if (days.length === 0 || days.length >= 35 && days[days.length - 1]?.end !== formatCalendarDate(end)) {
    throw new Error('Fenêtre de planning 4escape invalide ou trop grande')
  }

  return days
}

// Merge normalized planning results while preserving the richest representation across adjacent 4escape day requests.
export const mergeNormalizedPlanningItems = (groups: PlanningItem[][]) => {
  const itemsByCacheKey = new Map<string, PlanningItem>()

  for (const group of groups) {
    for (const item of group) {
      const existing = itemsByCacheKey.get(item.cacheKey)

      if (!existing) {
        itemsByCacheKey.set(item.cacheKey, item)
        continue
      }

      const itemWins = item.isBooked !== existing.isBooked ? item.isBooked : getPlanningItemRichness(item) > getPlanningItemRichness(existing)
      itemsByCacheKey.set(item.cacheKey, mergePlanningItemMetadata(itemWins ? item : existing, itemWins ? existing : item))
    }
  }

  const physicalSessions = new Map<string, PlanningItem>()
  const stableFallbackKeys = new Set(
    [...itemsByCacheKey.values()]
      .filter(item => !item.roomId && Boolean(item.bookingId))
      .map(getPlanningPhysicalFallbackKey)
  )

  for (const item of itemsByCacheKey.values()) {
    if (!item.roomId && !item.bookingId && stableFallbackKeys.has(getPlanningPhysicalFallbackKey(item))) {
      continue
    }

    const physicalKey = getPlanningPhysicalKey(item)
    const existing = physicalSessions.get(physicalKey)

    if (!existing) {
      physicalSessions.set(physicalKey, item)
      continue
    }

    const itemWins = item.isBooked && !existing.isBooked
      || item.isBooked === existing.isBooked && getPlanningItemRichness(item) > getPlanningItemRichness(existing)
    physicalSessions.set(
      physicalKey,
      mergePlanningItemMetadata(itemWins ? item : existing, itemWins ? existing : item)
    )
  }

  return [...physicalSessions.values()].sort((a, b) => a.start.localeCompare(b.start))
}

// Build the exact x-www-form-urlencoded planning body observed in the 4escape browser request.
export const buildPlanningFormBody = (window: PlanningWindow, premiseIds: string[]) => {
  const body = new URLSearchParams()
  body.set('start', window.start)
  body.set('end', window.end)
  body.set('view', 'timelineDay')
  body.set('cache', 'false')

  for (const premiseId of premiseIds) {
    body.append('premises[]', premiseId)
  }

  return body
}

// Normalize a Game Master display name so harmless accents, punctuation or first/last-name order do not break alias matching.
const normalizeGmNameSignature = (name: string) => name
  .normalize('NFD')
  .replace(/\p{Diacritic}/gu, '')
  .toLocaleLowerCase('fr')
  .match(/[a-z0-9]+/g)
  ?.sort()
  .join(' ') || ''

// HTTP client that reproduces the minimal authenticated 4escape browser flow.
export class FourEscapeClient {
  private readonly baseUrl: string
  private readonly cookies = new CookieJar()

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl.replace(/\/$/, '')
  }

  // Send a request to 4escape while maintaining its session cookie.
  private async request(path: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers)
    const cookieHeader = this.cookies.toHeader()

    headers.set('user-agent', `4GMs/${APP_VERSION}`)

    if (cookieHeader) {
      headers.set('cookie', cookieHeader)
    }

    const response = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(20_000)
    })

    this.cookies.capture(response)
    return response
  }

  // Read premises from the public login page.
  async discoverPremises() {
    const response = await this.request('/login')

    if (!response.ok) {
      throw new Error(`4escape a répondu HTTP ${response.status} sur /login`)
    }

    return parsePremisesFromLoginHtml(await response.text())
  }

  // Create one authenticated 4escape session without assuming access to the members administration page.
  private async authenticate(input: LoginInput) {
    await this.discoverPremises()

    const body = new URLSearchParams({
      returnTo: '/admin/planning',
      ps: '4',
      username: input.username,
      password: input.password
    })

    if (input.premiseId) {
      body.set('premise', input.premiseId)
    }

    const response = await this.request('/login', {
      method: 'POST',
      headers: {
        accept: 'text/html,application/xhtml+xml',
        'content-type': 'application/x-www-form-urlencoded',
        origin: this.baseUrl,
        referer: `${this.baseUrl}/login`
      },
      body
    })

    if (response.status >= 400) {
      throw new Error(`Connexion 4escape refusée (HTTP ${response.status})`)
    }
  }

  // Authenticate and verify that the account can access the planning for this 4escape platform.
  async verifyIdentity(input: LoginInput) {
    await this.authenticate(input)
    const planningHtml = await this.fetchPlanningDocument()
    const identity = parseAuthenticatedUserFromPlanningHtml(planningHtml)

    if (!identity.externalId) {
      throw new Error('Connexion réussie mais identité 4escape impossible à identifier')
    }

    return identity
  }

  // Authenticate against 4escape and fetch the members administration page when the account has access.
  async login(input: LoginInput) {
    await this.authenticate(input)

    const membersResponse = await this.request('/admin/rooms/members', {
      headers: {
        accept: 'text/html,application/xhtml+xml',
        referer: `${this.baseUrl}/admin/planning`
      }
    })

    if (membersResponse.status >= 300 && membersResponse.status < 400) {
      throw new Error('Identifiants 4escape invalides ou accès administrateur insuffisant')
    }

    const membersHtml = await membersResponse.text()

    if (!membersResponse.ok || looksLikeLoginPage(membersHtml)) {
      throw new Error('Identifiants 4escape invalides ou accès administrateur insuffisant')
    }

    return membersHtml
  }

  // Fetch one planning document while keeping the authenticated cookie jar.
  private async fetchPlanningDocument(date?: string) {
    const path = date ? `/admin/planning?date=${encodeURIComponent(date)}` : '/admin/planning'
    const response = await this.request(path, {
      headers: {
        accept: 'text/html,application/xhtml+xml',
        referer: `${this.baseUrl}/login`
      }
    })

    if (!response.ok) {
      throw new Error(`Impossible de charger le planning 4escape (HTTP ${response.status})`)
    }

    const html = await response.text()

    if (looksLikeLoginPage(html)) {
      throw new Error('La session 4escape a expiré avant le chargement du planning')
    }

    return html
  }

  // Fetch the authenticated planning-organization document used to discover tasks and availability statuses.
  private async fetchPlanningOrganizationDocument(date: string) {
    const response = await this.request(`/admin/planning-organization?date=${encodeURIComponent(date)}`, {
      headers: {
        accept: 'text/html,application/xhtml+xml',
        referer: `${this.baseUrl}/admin/planning`
      }
    })

    if (!response.ok) {
      throw new FourEscapeActionError(`Impossible de charger les disponibilités 4escape`, response.status === 401 || response.status === 403 ? response.status : 502)
    }

    const html = await response.text()

    if (looksLikeLoginPage(html)) {
      throw new FourEscapeActionError('La session 4escape a expiré pendant le chargement des disponibilités', 401)
    }

    return html
  }

  // Execute one authenticated form action and normalize 4escape permission failures.
  private async submitPlanningOrganizationForm(path: string, body: URLSearchParams, refererDate: string) {
    const response = await this.request(path, {
      method: 'POST',
      headers: {
        accept: '*/*',
        'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
        origin: this.baseUrl,
        referer: `${this.baseUrl}/admin/planning-organization?date=${encodeURIComponent(refererDate)}`,
        'x-requested-with': 'XMLHttpRequest'
      },
      body
    })
    const text = await response.text()

    if (looksLikeLoginPage(text)) {
      throw new FourEscapeActionError('La session 4escape a expiré pendant l’action', 401)
    }

    if (!response.ok) {
      const statusCode = response.status === 401 || response.status === 403 ? response.status : 502
      throw new FourEscapeActionError('4escape a refusé cette action', statusCode)
    }

    if (/forbidden|unauthori[sz]ed|permission|access denied|not allowed|droit|administrateur/i.test(text)) {
      throw new FourEscapeActionError('Tu ne peux pas effectuer cette action car ton compte 4escape n’a pas les droits nécessaires', 403)
    }

    try {
      const payload = JSON.parse(text) as unknown

      if (isRecord(payload) && payload.success === false) {
        const rawMessage = getString(payload, 'message') || getString(payload, 'error') || ''
        const permissionDenied = /droit|permission|admin|forbidden|unauthor/i.test(rawMessage)
        throw new FourEscapeActionError(
          permissionDenied ? 'Tu ne peux pas effectuer cette action car ton compte 4escape n’a pas les droits nécessaires' : '4escape a refusé cette action',
          permissionDenied ? 403 : 502
        )
      }

      return payload
    } catch (error) {
      if (error instanceof FourEscapeActionError) {
        throw error
      }

      return text
    }
  }

  // Read the shared task and availability-status catalog with one authenticated user session.
  async fetchPlanningOrganizationCatalog(input: LoginInput & { date: string }) {
    await this.authenticate(input)
    const html = await this.fetchPlanningOrganizationDocument(input.date)
    const catalog = parsePlanningOrganizationCatalogFromHtml(html)

    if (catalog.tasks.length === 0 || catalog.statuses.length === 0) {
      throw new FourEscapeActionError('Les listes de tâches ou de disponibilités n’ont pas pu être récupérées', 502)
    }

    return catalog
  }

  // Read the selected day availability events for one authenticated user.
  async fetchPlanningOrganizationAvailability(input: LoginInput & { date: string; premiseIds: string[] }) {
    await this.authenticate(input)
    await this.fetchPlanningOrganizationDocument(input.date)
    const nextDate = new Date(`${input.date}T12:00:00Z`)
    nextDate.setUTCDate(nextDate.getUTCDate() + 1)
    const nextDateKey = `${nextDate.getUTCFullYear()}-${String(nextDate.getUTCMonth() + 1).padStart(2, '0')}-${String(nextDate.getUTCDate()).padStart(2, '0')}`
    const body = new URLSearchParams()
    body.set('start', `${input.date}T00:00:00`)
    body.set('end', `${nextDateKey}T02:30:00`)
    body.set('view', 'timelineDay')
    body.set('resourceType', 'resourceTypeMembers')
    body.set('account', '')
    body.set('cache', 'false')

    for (const premiseId of input.premiseIds) {
      body.append('premises[]', premiseId)
    }

    return this.submitPlanningOrganizationForm('/admin/planning-organization/json', body, input.date)
  }

  // Update one existing availability slot with the connected user's 4escape account.
  async updatePlanningOrganizationSlot(input: LoginInput & {
    date: string
    slotId: string
    startsOn: string
    endsOn: string
    accountStatus: string
    observations: string
    taskId: string
  }) {
    await this.authenticate(input)
    await this.fetchPlanningOrganizationDocument(input.date)
    const body = new URLSearchParams({
      slotId: input.slotId,
      starts_on: input.startsOn,
      ends_on: input.endsOn,
      account_status: input.accountStatus,
      observations: input.observations,
      task: input.taskId
    })
    return this.submitPlanningOrganizationForm('/admin/planning-organization/slot-update-json', body, input.date)
  }

  // Create one availability slot for the selected Game Master with the connected user's 4escape account.
  async addPlanningOrganizationSlot(input: LoginInput & {
    date: string
    accountId: string
    startsOn: string
    endsOn: string
    accountStatus: string
    observations: string
    taskId: string
  }) {
    await this.authenticate(input)
    await this.fetchPlanningOrganizationDocument(input.date)
    const date = new Date(`${input.date}T12:00:00Z`)
    const day = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][date.getUTCDay()] || 'mon'
    const body = new URLSearchParams({
      date: input.date,
      starts_on: input.startsOn,
      ends_on: input.endsOn,
      task: input.taskId,
      account: input.accountId,
      account_status: input.accountStatus,
      observations: input.observations
    })
    body.append('slot_days[]', day)
    return this.submitPlanningOrganizationForm('/admin/slots/organization-add', body, input.date)
  }

  // Remove one existing availability slot and surface 4escape permission failures explicitly.
  async removePlanningOrganizationSlot(input: LoginInput & { date: string; slotId: string }) {
    await this.authenticate(input)
    await this.fetchPlanningOrganizationDocument(input.date)
    return this.submitPlanningOrganizationForm(
      '/admin/planning-organization/slot-remove-json',
      new URLSearchParams({ slotId: input.slotId }),
      input.date
    )
  }

  // Normalize one authenticated booking mutation without exposing upstream HTML or cookies to callers.
  private async submitBookingAction(
    path: string,
    body: FormData | URLSearchParams,
    refererDate: string,
    step: 'photo' | 'session' | 'thanks'
  ) {
    const sessionRecorded = step === 'thanks'
    const userMessage = step === 'photo'
      ? 'La photo n’a pas pu être envoyée à 4escape'
      : step === 'session'
        ? 'Les informations de session n’ont pas pu être enregistrées dans 4escape'
        : 'La session est enregistrée, mais les emails de remerciement n’ont pas pu être envoyés'
    let response: Response

    try {
      response = await this.request(path, {
        method: 'POST',
        headers: {
          accept: '*/*',
          ...(body instanceof URLSearchParams
            ? { 'content-type': 'application/x-www-form-urlencoded; charset=UTF-8' }
            : {}),
          origin: this.baseUrl,
          referer: `${this.baseUrl}/admin/planning?date=${encodeURIComponent(refererDate)}`,
          'x-requested-with': 'XMLHttpRequest'
        },
        body
      })
    } catch (error) {
      const isTimeout = error instanceof DOMException && (error.name === 'AbortError' || error.name === 'TimeoutError')
      const detail = error instanceof Error ? `${error.name}: ${error.message}` : 'Erreur réseau inconnue'
      throw new FourEscapeActionError(userMessage, isTimeout ? 504 : 503, {
        step,
        developerMessage: `POST ${path} — ${detail}`,
        sessionRecorded
      })
    }

    const text = await response.text()

    if (looksLikeLoginPage(text)) {
      throw new FourEscapeActionError('Ta session 4escape a expiré pendant l’enregistrement', 401, {
        step,
        upstreamStatus: response.status,
        developerMessage: `POST ${path} — page de connexion reçue`,
        sessionRecorded
      })
    }

    if (!response.ok) {
      const statusCode = response.status === 401 || response.status === 403 || response.status === 429
        ? response.status
        : 502
      throw new FourEscapeActionError(userMessage, statusCode, {
        step,
        upstreamStatus: response.status,
        developerMessage: `POST ${path} — 4escape HTTP ${response.status}`,
        sessionRecorded
      })
    }

    if (/forbidden|unauthori[sz]ed|permission|access denied|not allowed|droit insuffisant/i.test(text)) {
      throw new FourEscapeActionError('Ton compte 4escape n’a pas les droits nécessaires pour cette action', 403, {
        step,
        upstreamStatus: response.status,
        developerMessage: `POST ${path} — refus de permission dans la réponse`,
        sessionRecorded
      })
    }

    try {
      const payload = JSON.parse(text) as unknown

      if (isRecord(payload) && payload.success === false) {
        const upstreamMessage = getString(payload, 'message') || getString(payload, 'error') || 'success=false'
        throw new FourEscapeActionError(userMessage, 502, {
          step,
          upstreamStatus: response.status,
          developerMessage: `POST ${path} — ${upstreamMessage.slice(0, 300)}`,
          sessionRecorded
        })
      }
    } catch (error) {
      if (error instanceof FourEscapeActionError) throw error
      // Some successful 4escape actions intentionally return an empty or HTML response.
    }
  }

  // Upload an optional photo, save the session and optionally send thanks in one non-retriable authenticated sequence.
  async recordBookingSession(input: BookingSessionActionInput) {
    try {
      await this.authenticate(input)
    } catch (error) {
      const detail = error instanceof Error ? `${error.name}: ${error.message}` : 'Erreur d’authentification inconnue'
      const isTimeout = error instanceof DOMException && (error.name === 'AbortError' || error.name === 'TimeoutError')
      const isNetworkError = error instanceof TypeError || /fetch|network|econn|socket/i.test(detail)
      throw new FourEscapeActionError('Impossible de se connecter à 4escape avec tes identifiants enregistrés', isTimeout ? 504 : isNetworkError ? 503 : 401, {
        step: 'authentication',
        developerMessage: detail
      })
    }

    const bookingId = encodeURIComponent(input.bookingId)
    if (input.photo) {
      const photoBody = new FormData()
      photoBody.append(
        'file',
        new Blob([new Uint8Array(input.photo.bytes)], { type: input.photo.contentType }),
        input.photo.filename
      )
      await this.submitBookingAction(`/admin/bookings/${bookingId}/icon/0`, photoBody, input.date, 'photo')
    }

    const sessionBody = new URLSearchParams({
      'session.score': input.score,
      'session.time_minutes': String(input.timeMinutes),
      'session.time_seconds': String(input.timeSeconds),
      'session.rating_game_master': input.ratingGameMaster ? '1' : '0',
      'session.video_url': input.videoUrl
    })

    // 4escape treats the presence of the checkbox field as truthy, even when its string value is "0".
    // Match the native unchecked-checkbox request instead: omit the field entirely when the mission failed.
    if (input.missionSucceeded) {
      sessionBody.set('session.success', '1')
    }
    await this.submitBookingAction(
      `/admin/bookings/${bookingId}/session-informations-edit-json`,
      sessionBody,
      input.date,
      'session'
    )

    if (input.sendThanks) {
      await this.submitBookingAction(
        `/admin/bookings/${bookingId}/trigger-thanks-json`,
        new URLSearchParams({ notifyAll: 'false' }),
        input.date,
        'thanks'
      )
    }

    return { sessionRecorded: true, thanksSent: input.sendThanks }
  }

  // Fetch Game Masters from the dedicated page and merge the account IDs exposed by BookingData.members.
  async fetchMembers(input: LoginInput) {
    const membersHtml = await this.login(input)
    const members = new Map<string, GmMember>()
    const memberLinks = parseMemberLinksFromHtml(membersHtml)

    for (const member of memberLinks) {
      members.set(member.externalId, { externalId: member.externalId, name: member.name })
    }

    for (let index = 0; index < memberLinks.length; index += 5) {
      const batch = memberLinks.slice(index, index + 5)
      const profiles = await Promise.all(batch.map(async member => {
        try {
          const response = await this.request(member.profilePath, {
            headers: {
              accept: 'text/html,application/xhtml+xml',
              referer: `${this.baseUrl}/admin/rooms/members`
            }
          })
          const html = await response.text()
          if (!response.ok || looksLikeLoginPage(html)) return { externalId: member.externalId, name: member.name }
          return {
            externalId: member.externalId,
            name: member.name,
            ...parseMemberProfileHtml(html, member.name)
          }
        } catch {
          return { externalId: member.externalId, name: member.name }
        }
      }))

      for (const member of profiles) {
        members.set(member.externalId, member)
      }
    }

    try {
      const planningHtml = await this.fetchPlanningDocument()

      for (const member of parseMembersFromPlanningHtml(planningHtml)) {
        const existing = members.get(member.externalId)
        const mergedMember: GmMember = { ...member }
        if (existing && Object.prototype.hasOwnProperty.call(existing, 'color')) mergedMember.color = existing.color ?? null
        if (existing && Object.prototype.hasOwnProperty.call(existing, 'mobilePhone')) mergedMember.mobilePhone = existing.mobilePhone ?? null
        members.set(member.externalId, mergedMember)
      }
    } catch {
      // The dedicated members page remains a valid fallback when planning metadata is unavailable.
    }

    return [...members.values()].sort((a, b) => a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' }))
  }

  // Fetch one raw timelineDay payload using the exact form-urlencoded shape emitted by 4escape.
  private async fetchPlanningPayload(premiseIds: string[], window: PlanningWindow) {
    const planningBody = buildPlanningFormBody(window, premiseIds)
    const refererDate = window.start.slice(0, 10)
    const jsonResponse = await this.request('/admin/planning/json', {
      method: 'POST',
      headers: {
        accept: '*/*',
        'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
        origin: this.baseUrl,
        referer: `${this.baseUrl}/admin/planning?date=${refererDate}`,
        'x-requested-with': 'XMLHttpRequest'
      },
      body: planningBody
    })

    if (!jsonResponse.ok) {
      throw new Error(`Impossible de charger les données du planning (HTTP ${jsonResponse.status})`)
    }

    const responseText = await jsonResponse.text()

    let payload: unknown

    try {
      payload = JSON.parse(responseText) as unknown
    } catch {
      if (looksLikeLoginPage(responseText)) {
        throw new Error('La session 4escape a expiré pendant le chargement du planning')
      }

      throw new Error('4escape a renvoyé un planning dans un format inattendu')
    }

    if (hasExplicitPlanningPayloadError(payload)) {
      throw new Error('4escape a refusé la récupération du planning')
    }

    if (!isPlanningPayloadEnvelope(payload)) {
      throw new Error('4escape a renvoyé un planning dans un format inattendu')
    }

    return payload
  }

  // Fetch comments attached to one order with the already authenticated planning session.
  async fetchOrderComments(orderId: string, refererDate: string): Promise<PlanningOrderComment[]> {
    const normalizedOrderId = orderId.trim()

    if (!normalizedOrderId || normalizedOrderId.length > 200) {
      throw new Error('Identifiant de commande 4escape invalide')
    }

    const response = await this.request(`/admin/comments/listing/order/${encodeURIComponent(normalizedOrderId)}/template`, {
      method: 'POST',
      headers: {
        accept: 'application/json, text/javascript, */*; q=0.01',
        'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
        origin: this.baseUrl,
        referer: `${this.baseUrl}/admin/planning?date=${encodeURIComponent(refererDate)}`,
        'x-requested-with': 'XMLHttpRequest'
      },
      body: new URLSearchParams()
    })

    if (!response.ok) {
      throw new Error(`Impossible de charger les commentaires 4escape (HTTP ${response.status})`)
    }

    const responseText = await response.text()

    if (looksLikeLoginPage(responseText)) {
      throw new Error('La session 4escape a expiré pendant le chargement des commentaires')
    }

    let payload: unknown

    try {
      payload = JSON.parse(responseText) as unknown
    } catch {
      throw new Error('4escape a renvoyé des commentaires dans un format inattendu')
    }

    if (!isRecord(payload) || payload.success !== true || typeof payload.templateLoaded !== 'string') {
      throw new Error('4escape a refusé la récupération des commentaires')
    }

    const comments = parseOrderCommentsTemplate(payload.templateLoaded)
    const visibleText = cheerio.load(payload.templateLoaded).text().replace(/\s+/g, ' ').trim()

    if (comments.length === 0 && visibleText && !/aucun commentaire|pas de commentaire|no comments?/i.test(visibleText)) {
      throw new Error('4escape a renvoyé des commentaires dans un format inattendu')
    }

    return comments
  }

  // Fetch the authenticated booking modal fragment for one cached booking.
  async fetchBookingModal(input: {
    username: string
    password: string
    premiseId?: string
    bookingId: string
    date: string
  }) {
    await this.authenticate({
      username: input.username,
      password: input.password,
      premiseId: input.premiseId
    })
    await this.fetchPlanningDocument(input.date)

    const body = new URLSearchParams({ bookingId: input.bookingId })
    const response = await this.request('/admin/planning/modal-slot-booked', {
      method: 'POST',
      headers: {
        accept: '*/*',
        'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
        origin: this.baseUrl,
        referer: `${this.baseUrl}/admin/planning?date=${encodeURIComponent(input.date)}`,
        'x-requested-with': 'XMLHttpRequest'
      },
      body
    })

    if (!response.ok) {
      throw new Error(`Impossible de charger la réservation 4escape (HTTP ${response.status})`)
    }

    const html = await response.text()

    if (looksLikeLoginPage(html)) {
      throw new Error('La session 4escape a expiré pendant le chargement de la réservation')
    }

    return html
  }

  // Fetch every 06:00-based source page covering the real target window, then trim by actual session starts.
  async fetchPlanningSnapshot(input: PlanningWindow & {
    username: string
    password: string
    premiseIds: string[]
    timezone?: string
  }) {
    const loginPremiseId = input.premiseIds[0]

    await this.login({
      username: input.username,
      password: input.password,
      premiseId: loginPremiseId
    })

    const requestWindow = getFourEscapeRequestWindow(input)
    const firstDate = requestWindow.start.slice(0, 10)
    const planningHtml = await this.fetchPlanningDocument(firstDate)
    const rooms = parseRoomsFromPlanningHtml(planningHtml)
    const planningMembers = parseMembersFromPlanningHtml(planningHtml)
    const dailyGroups: PlanningItem[][] = []
    let rawEventCount = 0
    let populatedDayCount = 0
    const days = splitPlanningWindowIntoDays(requestWindow)

    for (const day of days) {
      const payload = await this.fetchPlanningPayload(input.premiseIds, day)
      rawEventCount += collectPlanningCandidates(payload).length
      const normalized = normalizePlanningSnapshotItems(payload, rooms, input.timezone)

      if (normalized.length > 0) {
        populatedDayCount += 1
      }

      dailyGroups.push(normalized)
    }

    const items = filterPlanningItemsToWindow(mergeNormalizedPlanningItems(dailyGroups), input)

    return {
      items,
      planningMembers,
      rooms: [...rooms.entries()].map(([externalId, name]) => ({ externalId, name })),
      diagnostics: {
        daysRequested: days.length,
        rawEventCount,
        populatedDayCount,
        roomCount: rooms.size,
        planningMemberCount: planningMembers.length,
        requestStart: requestWindow.start,
        requestEnd: requestWindow.end
      }
    }
  }

  // Preserve the Game Master-filtered helper for focused tests and diagnostic tooling.
  async fetchPlanning(input: PlanningWindow & {
    username: string
    password: string
    premiseIds: string[]
    gmExternalIds: string[]
    gmName?: string
  }) {
    const snapshot = await this.fetchPlanningSnapshot(input)
    const resolvedGmIds = new Set(input.gmExternalIds)

    if (input.gmName) {
      const normalizedName = normalizeGmNameSignature(input.gmName)

      for (const member of snapshot.planningMembers) {
        if (normalizeGmNameSignature(member.name) === normalizedName) {
          resolvedGmIds.add(member.externalId)
        }
      }
    }

    return {
      items: snapshot.items.filter(item => item.gmExternalIds.some(id => resolvedGmIds.has(id))),
      diagnostics: {
        daysRequested: snapshot.diagnostics.daysRequested,
        rawEventCount: snapshot.diagnostics.rawEventCount,
        matchedDayCount: new Set(
          snapshot.items
            .filter(item => item.gmExternalIds.some(id => resolvedGmIds.has(id)))
            .map(item => item.start.slice(0, 10))
        ).size,
        roomCount: snapshot.diagnostics.roomCount,
        planningMemberCount: snapshot.diagnostics.planningMemberCount,
        resolvedGmAliasCount: resolvedGmIds.size
      }
    }
  }

}
