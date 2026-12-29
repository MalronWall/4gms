import type { FastifyInstance } from 'fastify'
import { getSetting, setSetting } from '../lib/database.js'
import { isPlanningSyncRunning } from '../services/planningSyncHistory.js'
import { requireUser } from '../lib/auth.js'
import {
  findLocationById,
  findPlanningHistoryBooking,
  getUserGmProfile,
  getUserPlanningPreferences,
  getUserLocationVerifiedAt,
  gmMemberExists,
  hasPlanningStatsBackfill,
  hasUserEscapeCredentials,
  hasUserLocationAffiliation,
  listGmMembers,
  listLocations,
  sortLocationsForUser,
  listPlanningCache,
  listPlanningHistoryRange,
  markUserLocationVerified,
  mergeGmMembers,
  upsertUserGmProfile,
  type AppDatabase
} from '../lib/database.js'
import { resolveGmExternalIds } from '../services/gmAliases.js'
import { LogService } from '../services/logService.js'
import { FourEscapeClient } from '../services/fourEscapeClient.js'
import {
  clearUserEscapeCredentials,
  readUserEscapeCredentials,
  saveUserEscapeCredentials
} from '../services/userEscapeCredentialService.js'
import { getFourEscapePlanningDate } from '../services/fourEscapePlanningDate.js'
import { getCurrentPlanningDayKeys, getPlanningWindow } from '../services/planningWindow.js'
import { getOtherSyncInterval, getOtherSyncSchedule } from '../services/maintenanceSettings.js'
import { enrichPlanningItemsWithOrderComments, getLatestPlanningSyncAt } from '../services/planningSyncService.js'
import { readLocationCredentials } from '../services/locationService.js'
import { realtimeService } from '../services/realtimeService.js'
import { parseZonedLocalDateTime } from '../services/zonedDateTime.js'
import { getAllowedStatsMonths } from '../services/statsSyncService.js'

interface LocationIdParams {
  id: string
}

interface BookingParams extends LocationIdParams {
  bookingId: string
}

interface PlanningItemParams extends LocationIdParams {
  cacheKey: string
}

interface BookingLauncherQuery {
  returnTab?: string
  start?: string
}

interface FullPlanningQuery {
  date?: string
  probe?: string
  cacheOnly?: string
}

// Parse a location identifier from a planning route.
const parseLocationId = (value: string) => {
  const id = Number.parseInt(value, 10)

  if (!Number.isInteger(id) || id <= 0) {
    throw new Error('Identifiant d’établissement invalide')
  }

  return id
}

// Accept a planning timestamp supplied by the rendered global schedule only as a date fallback.
const parseLauncherStart = (value: unknown) => {
  if (typeof value !== 'string') return null
  const start = value.trim()
  return /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2})?$/.test(start) ? start : null
}

// Administrators can access every configured escape; normal users only see code-unlocked affiliations.
const userCanAccessLocation = (database: AppDatabase, user: { id: number; isAdmin: boolean; isFreshPreview?: boolean }, locationId: number) =>
  user.isAdmin || user.isFreshPreview === true || hasUserLocationAffiliation(database, user.id, locationId)

// Normalize credentials received only for the explicit affiliation check.
const parseUserCredentials = (value: unknown) => {
  if (!value || typeof value !== 'object') {
    throw new Error('Identifiants 4escape requis')
  }

  const record = value as Record<string, unknown>
  const username = typeof record.username === 'string' ? record.username.trim() : ''
  const password = typeof record.password === 'string' ? record.password : ''
  const saveCredentials = record.saveCredentials === true

  if (!username || !password || username.length > 200 || password.length > 500) {
    throw new Error('Identifiants 4escape invalides')
  }

  return { username, password, saveCredentials }
}

// Escape sensitive values before placing the user's own saved credentials in a one-time browser login form.
const escapeHtmlAttribute = (value: string) => value
  .replace(/&/g, '&amp;')
  .replace(/"/g, '&quot;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')

// Keep launcher return navigation on one known 4GMs tab and prevent open redirects.
const parseLauncherReturnTab = (value: unknown): 'planning' | 'stats' => value === 'stats' ? 'stats' : 'planning'
const getLauncherReturnPath = (value: unknown, locationId: number) => `/${parseLauncherReturnTab(value)}?locationId=${encodeURIComponent(String(locationId))}`

// Return the current wall-clock timestamp in the configured 4escape timezone.
const getLocalTimestamp = (now: Date, timezone: string) => {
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
  const values = Object.fromEntries(formatter.formatToParts(now).map(part => [part.type, part.value]))
  return `${values.year}-${values.month}-${values.day} ${values.hour}:${values.minute}:${values.second}`
}

// Send absolute boundaries alongside 4escape wall-clock values so browsers never reinterpret APP_TIMEZONE.
const getPlanningInstant = (value: string | null, timezone: string) => value
  ? parseZonedLocalDateTime(value, timezone)?.toISOString() ?? null
  : null

// Build a short-lived launcher that authenticates the user's browser directly on 4escape and opens the correct planning day.
export const buildBookingLauncher = (input: {
  baseUrl: string
  username: string
  password: string
  premiseId?: string
  date: string
  appReturnPath: string
}) => {
  const returnTo = `/admin/planning?date=${encodeURIComponent(input.date)}`
  const premiseField = input.premiseId
    ? `<input type="hidden" name="premise" value="${escapeHtmlAttribute(input.premiseId)}">`
    : ''

  return `<!doctype html>
<html lang="fr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Ouverture du planning 4escape…</title>
  <style>body{font-family:system-ui,sans-serif;background:#0b0b0d;color:#f5f5f7;display:grid;place-items:center;min-height:100vh;margin:0}p{opacity:.78}</style>
</head>
<body>
  <p>Connexion à 4escape et ouverture du planning…</p>
  <form id="fourEscapeLogin" method="post" action="${escapeHtmlAttribute(input.baseUrl)}/login">
    <input type="hidden" name="returnTo" value="${escapeHtmlAttribute(returnTo)}">
    <input type="hidden" name="ps" value="4">
    <input type="hidden" name="username" value="${escapeHtmlAttribute(input.username)}">
    <input type="hidden" name="password" value="${escapeHtmlAttribute(input.password)}">
    ${premiseField}
  </form>
  <script>
    (() => {
      const form = document.getElementById('fourEscapeLogin')
      const launcherReturnTab = new URLSearchParams(location.search).get('returnTab') === 'stats' ? 'stats' : 'planning'
      const markerKey = '4gms-launcher:' + location.pathname + ':' + launcherReturnTab
      const appReturnPath = ${JSON.stringify(input.appReturnPath)}
      let submitted = false

      const returnTo4Gms = () => {
        try { sessionStorage.removeItem(markerKey) } catch {}

        if (history.length > 1) {
          const fallbackTimer = window.setTimeout(() => location.replace(appReturnPath), 800)
          window.addEventListener('pagehide', () => window.clearTimeout(fallbackTimer), { once: true })
          history.back()
        } else {
          location.replace(appReturnPath)
        }
      }

      window.addEventListener('pageshow', event => {
        const navigationEntry = performance.getEntriesByType('navigation')[0]
        const isHistoryReturn = event.persisted || navigationEntry?.type === 'back_forward'
        let markerSubmitted = false
        try { markerSubmitted = sessionStorage.getItem(markerKey) === 'submitted' } catch {}

        if (submitted || (isHistoryReturn && markerSubmitted)) {
          returnTo4Gms()
          return
        }

        if (isHistoryReturn) {
          location.replace(appReturnPath)
          return
        }

        // Make a non-BFCache Back navigation reload 4GMs directly instead of refetching this credential launcher.
        history.replaceState({ fourEscapeLauncher: true }, '', appReturnPath)
        submitted = true
        try { sessionStorage.removeItem(markerKey) } catch {}
        try { sessionStorage.setItem(markerKey, 'submitted') } catch {}
        form.submit()
      })
    })()
  </script>
</body>
</html>`
}

// Shift a local planning day key without applying timezone conversion to the wall-clock value.
const shiftPlanningDayKey = (dayKey: string, days: number) => {
  const [year, month, day] = dayKey.split('-').map(Number)
  const date = new Date(Date.UTC(year || 1970, (month || 1) - 1, (day || 1) + days))
  return date.toISOString().slice(0, 10)
}

// Validate an explicit planning day without letting Date silently normalize invalid calendar dates.
const normalizeFullPlanningDayKey = (value: unknown, fallback: string) => {
  if (typeof value !== 'string' || !value.trim()) return fallback
  const dayKey = value.trim()

  if (!/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) {
    throw new Error('Date de planning invalide')
  }

  const parsed = new Date(`${dayKey}T00:00:00.000Z`)

  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== dayKey) {
    throw new Error('Date de planning invalide')
  }

  return dayKey
}

// Build one user-visible 00:00/06:00 planning window from an explicit local day key.
const getFullPlanningDayWindowForKey = (dayKey: string, dayStartHour: 0 | 6) => {
  const hour = String(dayStartHour).padStart(2, '0')

  return {
    dayKey,
    start: `${dayKey}T${hour}:00:00`,
    end: `${shiftPlanningDayKey(dayKey, 1)}T${hour}:00:00`
  }
}

// Build the current user-visible day window from the persisted 00:00/06:00 planning preference.
const getFullPlanningDayWindow = (now: Date, timezone: string, dayStartHour: 0 | 6) => {
  const dayKeys = getCurrentPlanningDayKeys(now, timezone)
  const dayKey = dayStartHour === 0 ? dayKeys.civil : dayKeys.operational
  return getFullPlanningDayWindowForKey(dayKey, dayStartHour)
}

// Tell whether the multi-week Planning cache fully covers one requested local day.
const isFullPlanningWindowCached = (rangeStart: string | null, rangeEnd: string | null, start: string, end: string) => {
  const normalizedStart = rangeStart?.replace(' ', 'T') ?? ''
  const normalizedEnd = rangeEnd?.replace(' ', 'T') ?? ''
  return Boolean(normalizedStart && normalizedEnd && normalizedStart <= start && normalizedEnd >= end)
}

// Stats can safely answer historical days only when every civil month touched by the user-visible window was backfilled.
const isFullPlanningWindowBackfilledInStats = (
  database: AppDatabase,
  locationId: number,
  dayKey: string,
  dayStartHour: 0 | 6,
  now: Date,
  timezone: string
) => {
  const monthKeys = new Set([dayKey.slice(0, 7)])
  const allowedMonths = new Set(getAllowedStatsMonths(now, timezone))

  if (dayStartHour === 6) {
    monthKeys.add(shiftPlanningDayKey(dayKey, 1).slice(0, 7))
  }

  return [...monthKeys].every(monthKey =>
    allowedMonths.has(monthKey) && hasPlanningStatsBackfill(database, locationId, monthKey)
  )
}

// Register fast cache-backed planning, affiliation and Game Master identity routes.
export const registerPlanningRoutes = (
  app: FastifyInstance,
  database: AppDatabase,
  encryptionKey: Buffer,
  timezone: string,
  logService: LogService
) => {
  app.put<{ Body: { places: string[]; alphabetical: boolean; quotes: boolean } }>('/api/planning/display', async (request, reply) => {
    const user = requireUser(database, request, reply)
    if (!user) return
    const { places, alphabetical, quotes } = request.body ?? {}
    if (!Array.isArray(places) || places.length > 200 || places.some(place => typeof place !== 'string' || place.length > 200)
      || typeof alphabetical !== 'boolean' || typeof quotes !== 'boolean') return reply.code(400).send({ message: 'Préférences invalides' })
    setSetting(database, 'planning-display-' + user.id, JSON.stringify({ places, alphabetical, quotes }))
    return { success: true }
  })

  app.get('/api/planning/locations', async (request, reply) => {
    const user = requireUser(database, request, reply)

    if (!user) {
      return
    }

    return {
      planningSyncIntervalMinutes: getOtherSyncInterval(database, 'planningToday'),
      planningSyncSchedule: getOtherSyncSchedule(database, 'planningToday'),
      locations: sortLocationsForUser(database, user.id, listLocations(database)
        .filter(location => userCanAccessLocation(database, user, location.id)))
        .map(location => ({
        id: location.id,
        label: location.label,
        baseUrl: location.baseUrl,
        premises: location.premises,
        gms: listGmMembers(database, location.id),
        selectedGmId: getUserGmProfile(database, user.id, location.id),
        verifiedAt: getUserLocationVerifiedAt(database, user.id, location.id),
        hasStoredCredentials: hasUserEscapeCredentials(database, user.id, location.id),
        lastSyncAt: getLatestPlanningSyncAt(database, location.id, location.lastPlanningSyncAt),
        lastSyncError: location.lastPlanningSyncError,
        syncRunning: isPlanningSyncRunning(database, location.id)
      }))
    }
  })

  app.post<{ Params: LocationIdParams }>('/api/planning/locations/:id/verify', {
    config: { rateLimit: { max: 10, timeWindow: '5 minutes' } }
  }, async (request, reply) => {
    const user = requireUser(database, request, reply)

    if (!user) {
      return
    }

    try {
      const locationId = parseLocationId(request.params.id)
      const location = findLocationById(database, locationId)

      if (!location) {
        return reply.code(404).send({ message: 'Établissement introuvable' })
      }

      if (!userCanAccessLocation(database, user, locationId)) {
        return reply.code(403).send({ message: 'Cet établissement ne fait pas partie de tes affiliations' })
      }

      const credentials = parseUserCredentials(request.body)
      const premiseIds = location.premises.length > 0
        ? location.premises.map(premise => premise.id)
        : [undefined]
      let identity: { externalId: string | null; name: string | null } | null = null
      let lastVerificationError: Error | null = null

      for (const premiseId of premiseIds) {
        try {
          const client = new FourEscapeClient(location.baseUrl)
          identity = await client.verifyIdentity({
            username: credentials.username,
            password: credentials.password,
            premiseId
          })
          break
        } catch (caughtError) {
          lastVerificationError = caughtError instanceof Error ? caughtError : new Error('Connexion 4escape impossible')
        }
      }

      if (!identity) {
        throw lastVerificationError || new Error('Connexion 4escape impossible')
      }
      if (identity.externalId && identity.name) {
        mergeGmMembers(database, locationId, [{ externalId: identity.externalId, name: identity.name }])
      }

      const members = listGmMembers(database, locationId)
      const directMember = identity.externalId
        ? members.find(member => member.externalId === identity.externalId)
        : null
      const nameMember = !directMember && identity.name
        ? members.find(member => member.name.localeCompare(identity.name || '', 'fr', { sensitivity: 'base' }) === 0)
        : null
      const member = directMember || nameMember

      if (!member) {
        throw new Error('Connexion réussie, mais ce compte 4escape n’est pas reconnu comme Game Master de cet établissement')
      }

      markUserLocationVerified(database, user.id, locationId, member.externalId)

      if (credentials.saveCredentials) {
        saveUserEscapeCredentials(database, encryptionKey, user.id, locationId, credentials)
      } else {
        clearUserEscapeCredentials(database, user.id, locationId)
      }

      logService.write('ok', 'planning-auth', 'Affiliation 4escape vérifiée', {
        userId: user.id,
        locationId,
        savedCredentials: credentials.saveCredentials
      })
      realtimeService.publish({ type: 'affiliation-updated', locationId, userId: user.id })

      return {
        success: true,
        gmExternalId: member.externalId,
        gmName: member.name,
        verifiedAt: new Date().toISOString(),
        hasStoredCredentials: credentials.saveCredentials
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Connexion 4escape impossible'
      logService.write('warning', 'planning-auth', 'Échec de vérification 4escape', {
        userId: user.id,
        message
      })
      return reply.code(400).send({ message })
    }
  })

  app.put<{ Params: LocationIdParams }>('/api/planning/locations/:id/profile', async (request, reply) => {
    const user = requireUser(database, request, reply)

    if (!user) {
      return
    }

    try {
      const locationId = parseLocationId(request.params.id)
      const body = request.body as { gmExternalId?: unknown }
      const gmExternalId = typeof body.gmExternalId === 'string' ? body.gmExternalId.trim() : ''

      if (!userCanAccessLocation(database, user, locationId)) {
        return reply.code(403).send({ message: 'Cet établissement ne fait pas partie de tes affiliations' })
      }

      if (!getUserLocationVerifiedAt(database, user.id, locationId)) {
        return reply.code(403).send({ message: 'Connecte-toi d’abord à 4escape pour vérifier ton affiliation à cet établissement' })
      }

      if (!gmExternalId || !gmMemberExists(database, locationId, gmExternalId)) {
        return reply.code(400).send({ message: 'Game Master invalide pour cet établissement' })
      }

      upsertUserGmProfile(database, user.id, locationId, gmExternalId)
      logService.write('ok', 'planning', 'Identité Game Master enregistrée', {
        userId: user.id,
        locationId
      })
      realtimeService.publish({ type: 'affiliation-updated', locationId, userId: user.id })
      return { success: true }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Requête invalide'
      logService.write('warning', 'planning', 'Impossible d’enregistrer l’identité Game Master', {
        userId: user.id,
        message
      })
      return reply.code(400).send({ message })
    }
  })

  app.get<{ Params: LocationIdParams; Querystring: FullPlanningQuery }>('/api/planning/locations/:id/full-schedule', async (request, reply) => {
    const user = requireUser(database, request, reply)

    if (!user) {
      return
    }

    try {
      const locationId = parseLocationId(request.params.id)
      const location = findLocationById(database, locationId)

      if (!location) {
        return reply.code(404).send({ message: 'Établissement introuvable' })
      }

      if (!userCanAccessLocation(database, user, locationId)) {
        return reply.code(403).send({ message: 'Cet établissement ne fait pas partie de tes affiliations' })
      }

      if (!getUserLocationVerifiedAt(database, user.id, locationId)) {
        return reply.code(403).send({ message: 'Vérifie d’abord ton affiliation 4escape à cet établissement' })
      }

      const dayStartHour = getUserPlanningPreferences(database, user.id).dayStartHour
      const now = new Date()
      const currentWindow = getFullPlanningDayWindow(now, timezone, dayStartHour)
      const dayKey = normalizeFullPlanningDayKey(request.query.date, currentWindow.dayKey)
      const window = getFullPlanningDayWindowForKey(dayKey, dayStartHour)
      const currentLocalTimestamp = getLocalTimestamp(now, timezone)
      const source = isFullPlanningWindowCached(location.planningRangeStart, location.planningRangeEnd, window.start, window.end)
        ? 'planning-cache'
        : dayKey < currentWindow.dayKey && isFullPlanningWindowBackfilledInStats(database, locationId, dayKey, dayStartHour, now, timezone)
          ? 'stats'
          : '4escape'

      if (request.query.probe === '1') {
        return {
          dayKey,
          dayStartHour,
          source,
          requiresRemoteFetch: source === '4escape',
          planningSyncedAt: getLatestPlanningSyncAt(database, locationId, location.lastPlanningSyncAt)
        }
      }

      if (request.query.cacheOnly === '1' && source === '4escape') return reply.code(409).send({ message: 'Journée hors cache' })
      const historyItems = source === 'stats'
        ? listPlanningHistoryRange(database, locationId, window.start, window.end)
        : []
      let items = source === 'planning-cache'
        ? listPlanningCache(database, locationId)
        : historyItems
      let responseMembers = listGmMembers(database, locationId)
      let loadedAt: string | null = source === 'planning-cache'
        ? getLatestPlanningSyncAt(database, location.id, location.lastPlanningSyncAt)
        : source === 'stats'
          ? historyItems.reduce<string | null>((latest, item) => {
              const syncedAt = item.syncedAt ?? null
              return !latest || syncedAt && syncedAt > latest ? syncedAt : latest
            }, null)
          : null

      if (source === '4escape') {
        const credentials = readLocationCredentials(database, encryptionKey, locationId)
        const client = new FourEscapeClient(location.baseUrl)
        const snapshot = await client.fetchPlanningSnapshot({
          ...credentials,
          premiseIds: location.premises.map(premise => premise.id),
          timezone,
          start: window.start,
          end: window.end
        })
        const enriched = await enrichPlanningItemsWithOrderComments(client, snapshot.items, [])
        items = enriched.items
        responseMembers = [...new Map(
          [...responseMembers, ...snapshot.planningMembers].map(member => [member.externalId, member])
        ).values()]
        loadedAt = new Date().toISOString()

        if (enriched.failedOrderCount > 0) {
          logService.write('warning', 'full-planning', 'Certains commentaires du planning consulté directement sur 4escape n’ont pas pu être chargés', {
            userId: user.id,
            locationId,
            dayKey,
            failedOrderCount: enriched.failedOrderCount
          })
        }
      }

      const scopedItems = items
        .filter(item => {
          const start = item.start.replace(' ', 'T').slice(0, 19)
          return start >= window.start && start < window.end
        })
        .sort((left, right) => left.start.localeCompare(right.start) || left.roomName.localeCompare(right.roomName, 'fr'))
        .map(item => ({
          ...item,
          startInstant: getPlanningInstant(item.start, timezone),
          endInstant: getPlanningInstant(item.end, timezone)
        }))

      return {
        dayKey: window.dayKey,
        dayStartHour,
        source,
        items: scopedItems,
        gms: responseMembers,
        currentLocalTimestamp,
        lastSyncAt: loadedAt,
        planningSyncedAt: getLatestPlanningSyncAt(database, locationId, location.lastPlanningSyncAt),
        lastSyncError: source === 'planning-cache' ? location.lastPlanningSyncError : null
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Impossible de lire le planning complet'
      logService.write('error', 'full-planning', 'Échec de chargement du planning complet', {
        userId: user.id,
        message
      })
      return reply.code(400).send({ message })
    }
  })

  app.get<{ Params: LocationIdParams }>('/api/planning/locations/:id/schedule', async (request, reply) => {
    const requestReceivedAt = new Date()
    const user = requireUser(database, request, reply)

    if (!user) {
      return
    }

    try {
      const locationId = parseLocationId(request.params.id)
      const location = findLocationById(database, locationId)

      if (!location) {
        return reply.code(404).send({ message: 'Établissement introuvable' })
      }

      if (!userCanAccessLocation(database, user, locationId)) {
        return reply.code(403).send({ message: 'Cet établissement ne fait pas partie de tes affiliations' })
      }

      const gmExternalId = getUserGmProfile(database, user.id, locationId)
      const members = listGmMembers(database, locationId)

      if (!getUserLocationVerifiedAt(database, user.id, locationId)) {
        return reply.code(403).send({ message: 'Vérifie d’abord ton affiliation 4escape à cet établissement' })
      }

      if (!gmExternalId || !gmMemberExists(database, locationId, gmExternalId)) {
        return reply.code(409).send({ message: 'Sélectionne d’abord ton identité Game Master' })
      }

      const aliases = new Set(resolveGmExternalIds(members, gmExternalId))
      const now = new Date()
      const fallbackRange = getPlanningWindow(now, timezone)
      const operationalStartDate = fallbackRange.start.slice(0, 10)
      const cached = listPlanningCache(database, locationId)
      const hour = getUserPlanningPreferences(database, user.id).dayStartHour
      const today = getFullPlanningDayWindow(now, timezone, hour)
      const warm = isFullPlanningWindowCached(location.planningRangeStart, location.planningRangeEnd, today.start, today.end)
      const items = cached
        .filter(item => item.start.slice(0, 10) >= operationalStartDate)
        .filter(item => item.gmExternalIds.some(id => aliases.has(id)))
        .map(item => ({
          ...item,
          startInstant: getPlanningInstant(item.start, timezone),
          endInstant: getPlanningInstant(item.end, timezone)
        }))
      const cachedRangeStart = location.planningRangeStart || fallbackRange.start
      const visibleRangeStart = cachedRangeStart > fallbackRange.start ? cachedRangeStart : fallbackRange.start
      const responseSentAt = new Date()

      return {
        range: {
          start: visibleRangeStart,
          end: location.planningRangeEnd || fallbackRange.end
        },
        displayOptions: JSON.parse(getSetting(database, 'planning-display-' + user.id) || 'null'),
        todaySchedule: warm ? {
          dayKey: today.dayKey, dayStartHour: hour, source: 'planning-cache', gms: members,
          currentLocalTimestamp: getLocalTimestamp(now, timezone),
          lastSyncAt: location.lastPlanningSyncAt, lastSyncError: location.lastPlanningSyncError,
          planningSyncedAt: getLatestPlanningSyncAt(database, location.id, location.lastPlanningSyncAt),
          items: cached.filter(item => {
            const start = item.start.replace(' ', 'T').slice(0, 19)
            return start >= today.start && start < today.end
          }).map(item => ({ ...item, startInstant: getPlanningInstant(item.start, timezone), endInstant: getPlanningInstant(item.end, timezone) }))
        } : null,
        currentDayKeys: getCurrentPlanningDayKeys(now, timezone),
        currentLocalTimestamp: getLocalTimestamp(now, timezone),
        currentInstant: responseSentAt.toISOString(),
        clock: {
          requestReceivedInstant: requestReceivedAt.toISOString(),
          responseSentInstant: responseSentAt.toISOString()
        },
        items,
        lastSyncAt: getLatestPlanningSyncAt(database, location.id, location.lastPlanningSyncAt),
        lastSyncError: location.lastPlanningSyncError,
        syncRunning: isPlanningSyncRunning(database, location.id)
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Impossible de lire le planning en cache'
      logService.write('error', 'planning', 'Échec de lecture du planning en cache', {
        userId: user.id,
        message
      })
      return reply.code(400).send({ message })
    }
  })

  app.get<{ Params: PlanningItemParams; Querystring: BookingLauncherQuery }>('/api/planning/locations/:id/items/:cacheKey', async (request, reply) => {
    const user = requireUser(database, request, reply)

    if (!user) {
      return
    }

    try {
      const locationId = parseLocationId(request.params.id)
      const cacheKey = request.params.cacheKey.trim()
      const location = findLocationById(database, locationId)

      if (!location || !cacheKey) {
        return reply.code(404).type('text/plain').send('Créneau introuvable')
      }

      if (!userCanAccessLocation(database, user, locationId)) {
        return reply.code(403).type('text/plain').send('Cet établissement ne fait pas partie de tes affiliations')
      }

      if (!getUserLocationVerifiedAt(database, user.id, locationId)) {
        return reply.code(403).type('text/plain').send('Affiliation 4escape non configurée')
      }

      const planningItem = listPlanningCache(database, locationId).find(item => item.cacheKey === cacheKey)
      const launcherStart = planningItem?.start || parseLauncherStart(request.query.start)

      if (!launcherStart) {
        return reply.code(404).type('text/plain; charset=utf-8').send('Créneau introuvable')
      }

      if (!hasUserEscapeCredentials(database, user.id, locationId)) {
        return reply.code(409).type('text/plain').send('Pour ouvrir le planning en ton nom, reconnecte cet escape et coche « Sauvegarder mes identifiants ».')
      }

      const credentials = readUserEscapeCredentials(database, encryptionKey, user.id, locationId)
      const premiseIds = location.premises.length > 0
        ? location.premises.map(premise => premise.id)
        : [undefined]
      let loginPremiseId: string | undefined
      let verified = false
      let lastBookingError: Error | null = null

      for (const premiseId of premiseIds) {
        try {
          const client = new FourEscapeClient(location.baseUrl)
          await client.verifyIdentity({ ...credentials, premiseId })
          loginPremiseId = premiseId
          verified = true
          break
        } catch (caughtError) {
          lastBookingError = caughtError instanceof Error ? caughtError : new Error('Impossible de se reconnecter à 4escape')
        }
      }

      if (!verified) {
        throw lastBookingError || new Error('Impossible de se reconnecter à 4escape')
      }

      const launcher = buildBookingLauncher({
        baseUrl: location.baseUrl,
        username: credentials.username,
        password: credentials.password,
        premiseId: loginPremiseId,
        date: getFourEscapePlanningDate(launcherStart),
        appReturnPath: getLauncherReturnPath(request.query.returnTab, locationId)
      })

      return reply
        .header('Cache-Control', 'no-store')
        .header('Content-Security-Policy', `default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action ${location.baseUrl}; frame-ancestors 'none'`)
        .type('text/html; charset=utf-8')
        .send(launcher)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Impossible de charger le planning'
      logService.write('error', 'planning-booking', 'Échec de chargement d’un créneau 4escape', {
        userId: user.id,
        message
      })
      return reply.code(502).type('text/plain').send(message)
    }
  })

  app.get<{ Params: BookingParams; Querystring: BookingLauncherQuery }>('/api/planning/locations/:id/bookings/:bookingId', async (request, reply) => {
    const user = requireUser(database, request, reply)

    if (!user) {
      return
    }

    try {
      const locationId = parseLocationId(request.params.id)
      const bookingId = request.params.bookingId.trim()
      const location = findLocationById(database, locationId)

      if (!location || !/^[a-zA-Z0-9_-]{6,}$/.test(bookingId)) {
        return reply.code(404).type('text/plain').send('Réservation introuvable')
      }

      if (!userCanAccessLocation(database, user, locationId)) {
        return reply.code(403).type('text/plain').send('Cet établissement ne fait pas partie de tes affiliations')
      }

      if (!getUserLocationVerifiedAt(database, user.id, locationId)) {
        return reply.code(403).type('text/plain').send('Affiliation 4escape non configurée')
      }

      const cachedItem = listPlanningCache(database, locationId).find(item => item.bookingId === bookingId)
      const historicalItem = findPlanningHistoryBooking(database, locationId, bookingId)
      const bookingItem = cachedItem || historicalItem
      const launcherStart = bookingItem?.start || parseLauncherStart(request.query.start)

      if (!launcherStart) {
        return reply.code(404).type('text/plain; charset=utf-8').send('Réservation introuvable')
      }

      if (!hasUserEscapeCredentials(database, user.id, locationId)) {
        return reply.code(409).type('text/plain').send('Pour ouvrir le planning 4escape à la date de cette réservation, reconnecte cet escape et coche « Sauvegarder mes identifiants ».')
      }

      const credentials = readUserEscapeCredentials(database, encryptionKey, user.id, locationId)
      const premiseIds = location.premises.length > 0
        ? location.premises.map(premise => premise.id)
        : [undefined]
      let loginPremiseId: string | undefined
      let verified = false
      let lastBookingError: Error | null = null

      for (const premiseId of premiseIds) {
        try {
          const client = new FourEscapeClient(location.baseUrl)
          await client.verifyIdentity({ ...credentials, premiseId })
          loginPremiseId = premiseId
          verified = true
          break
        } catch (caughtError) {
          lastBookingError = caughtError instanceof Error ? caughtError : new Error('Impossible de se reconnecter à 4escape')
        }
      }

      if (!verified) {
        throw lastBookingError || new Error('Impossible de se reconnecter à 4escape')
      }

      const launcher = buildBookingLauncher({
        baseUrl: location.baseUrl,
        username: credentials.username,
        password: credentials.password,
        premiseId: loginPremiseId,
        date: getFourEscapePlanningDate(launcherStart),
        appReturnPath: getLauncherReturnPath(request.query.returnTab, locationId)
      })

      return reply
        .header('Cache-Control', 'no-store')
        .header('Content-Security-Policy', `default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action ${location.baseUrl}; frame-ancestors 'none'`)
        .type('text/html; charset=utf-8')
        .send(launcher)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Impossible d’ouvrir le planning 4escape'
      logService.write('error', 'planning-booking', 'Échec d’ouverture du planning 4escape depuis une réservation', {
        userId: user.id,
        message
      })
      return reply.code(502).type('text/plain').send(message)
    }
  })
}
