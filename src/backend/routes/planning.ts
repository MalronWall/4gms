import type { FastifyInstance } from 'fastify'
import { requireUser } from '../lib/auth.js'
import {
  findLocationById,
  findPlanningHistoryBooking,
  getUserGmProfile,
  getUserLocationVerifiedAt,
  gmMemberExists,
  hasUserEscapeCredentials,
  hasUserLocationAffiliation,
  listGmMembers,
  listLocations,
  sortLocationsForUser,
  listPlanningCache,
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
import { getLatestPlanningSyncAt } from '../services/planningSyncService.js'
import { realtimeService } from '../services/realtimeService.js'
import { parseZonedLocalDateTime } from '../services/zonedDateTime.js'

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
}

// Parse a location identifier from a planning route.
const parseLocationId = (value: string) => {
  const id = Number.parseInt(value, 10)

  if (!Number.isInteger(id) || id <= 0) {
    throw new Error('Identifiant d’établissement invalide')
  }

  return id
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

// Register fast cache-backed planning, affiliation and Game Master identity routes.
export const registerPlanningRoutes = (
  app: FastifyInstance,
  database: AppDatabase,
  encryptionKey: Buffer,
  timezone: string,
  logService: LogService
) => {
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
        lastSyncError: location.lastPlanningSyncError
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
      const items = listPlanningCache(database, locationId)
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
        currentDayKeys: getCurrentPlanningDayKeys(now, timezone),
        currentLocalTimestamp: getLocalTimestamp(now, timezone),
        currentInstant: responseSentAt.toISOString(),
        clock: {
          requestReceivedInstant: requestReceivedAt.toISOString(),
          responseSentInstant: responseSentAt.toISOString()
        },
        items,
        lastSyncAt: getLatestPlanningSyncAt(database, location.id, location.lastPlanningSyncAt),
        lastSyncError: location.lastPlanningSyncError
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

      const gmExternalId = getUserGmProfile(database, user.id, locationId)
      const members = listGmMembers(database, locationId)

      if (!gmExternalId || !getUserLocationVerifiedAt(database, user.id, locationId)) {
        return reply.code(403).type('text/plain').send('Affiliation 4escape non configurée')
      }

      const aliases = new Set(resolveGmExternalIds(members, gmExternalId))
      const planningItem = listPlanningCache(database, locationId).find(item =>
        item.cacheKey === cacheKey
        && item.gmExternalIds.some(id => aliases.has(id))
      )

      if (!planningItem) {
        return reply.code(403).type('text/plain').send('Ce créneau ne fait pas partie de ton planning')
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
        date: getFourEscapePlanningDate(planningItem.start),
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

      const gmExternalId = getUserGmProfile(database, user.id, locationId)
      const members = listGmMembers(database, locationId)

      if (!gmExternalId || !getUserLocationVerifiedAt(database, user.id, locationId)) {
        return reply.code(403).type('text/plain').send('Affiliation 4escape non configurée')
      }

      const aliases = new Set(resolveGmExternalIds(members, gmExternalId))
      const cachedItem = listPlanningCache(database, locationId).find(item =>
        item.bookingId === bookingId
        && item.gmExternalIds.some(id => aliases.has(id))
      )
      const historicalItem = findPlanningHistoryBooking(database, locationId, bookingId)
      const bookingItem = cachedItem
        || (historicalItem && historicalItem.gmExternalIds.some(id => aliases.has(id)) ? historicalItem : null)

      if (!bookingItem) {
        return reply.code(403).type('text/plain').send('Cette réservation ne fait pas partie de ton planning ou de tes statistiques')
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
        date: getFourEscapePlanningDate(bookingItem.start),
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
