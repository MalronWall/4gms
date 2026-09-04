import type { FastifyInstance } from 'fastify'
import { requireAdmin } from '../lib/auth.js'
import {
  findLocationById,
  findUserIdByGmProfiles,
  getPlanningStatsSyncAt,
  getUserGmProfile,
  hasPlanningStatsBackfill,
  listGmMembers,
  listLocations,
  listUserStatsRoomRates,
  listPlanningHistoryWithEnd,
  listPlanningStatsMonths,
  type AppDatabase
} from '../lib/database.js'
import { resolveGmExternalIds } from '../services/gmAliases.js'
import { LogService } from '../services/logService.js'
import { getFourEscapePlanningDate } from '../services/fourEscapePlanningDate.js'
import { getAllowedStatsMonths } from '../services/statsSyncService.js'
import {
  getOrCreateExternalApiKey,
  readExternalApiKey,
  rotateExternalApiKey,
  verifyExternalApiKey
} from '../services/externalApiService.js'
import { dedupeStatsItems } from './stats.js'

interface ExternalStatsQuery {
  locationId?: string
  gmId?: string
  months?: string
}

const EXTERNAL_API_ROUTES = [
  {
    key: 'gm-stats',
    name: 'Stats d’un Game Master',
    method: 'GET',
    path: '/api/external/v1/stats',
    description: 'Retourne les sessions Stats d’un établissement pour un Game Master et un ou plusieurs mois, avec regroupements by_date et by_room, durées et tarifs uniques par salle.',
    authentication: 'Authorization: Bearer <API_KEY>'
  }
] as const

// Return the configured local wall-clock timestamp without reinterpreting 4escape local strings as UTC.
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

// Normalize one planning timestamp before current-month future sessions are filtered from Stats.
const normalizePlanningLocalTimestamp = (value: string, timezone: string) => {
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(value)) return value.slice(0, 19)
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?!.*Z$)/.test(value)) return value.slice(0, 19).replace('T', ' ')

  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return value.replace('T', ' ').slice(0, 19)
  return getLocalTimestamp(parsed, timezone)
}

// Validate one comma-separated month selection while keeping request order stable and duplicates out.
const parseMonths = (value: string | undefined) => {
  const months = [...new Set((value || '').split(',').map(month => month.trim()).filter(Boolean))]

  if (months.length === 0) throw new Error('Sélectionne au moins un mois')
  if (months.length > 24) throw new Error('La requête est limitée à 24 mois')
  if (months.some(month => !/^\d{4}-(0[1-9]|1[0-2])$/.test(month))) throw new Error('Format de mois invalide')

  return months
}

// Parse one positive configured-escape identifier.
const parseLocationId = (value: string | undefined) => {
  const locationId = Number.parseInt(value || '', 10)
  if (!Number.isInteger(locationId) || locationId <= 0) throw new Error('Établissement invalide')
  return locationId
}

// Convert the internal YYYY-MM key to the public MM-YYYY grouping requested by API consumers.
const formatExternalMonthKey = (month: string) => `${month.slice(5, 7)}-${month.slice(0, 4)}`

// Return the duration between two planning wall-clock timestamps without reinterpreting them as UTC.
const getDurationMinutes = (start: string, end: string | null) => {
  if (!end) return null

  const parseWallClock = (value: string) => {
    const match = value.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/)
    if (match) {
      return Date.UTC(
        Number(match[1]),
        Number(match[2]) - 1,
        Number(match[3]),
        Number(match[4]),
        Number(match[5]),
        Number(match[6])
      )
    }

    const parsed = Date.parse(value)
    return Number.isNaN(parsed) ? null : parsed
  }

  const startAt = parseWallClock(start)
  const endAt = parseWallClock(end)
  if (startAt === null || endAt === null || endAt <= startAt) return null
  return Math.round((endAt - startAt) / 60_000)
}

// Return the configured unique rate for one room, preserving the Stats default of 20 euros.
const getRoomUniqueRate = (roomId: string | null, rateByRoomId: Map<string, number>) => {
  if (!roomId) return 20
  return (rateByRoomId.get(roomId) ?? 2000) / 100
}

// Aggregate room counts without exposing customer details through the external Stats API.
const summarizeRooms = (
  items: Array<{ roomId: string | null; roomName: string }>,
  rateByRoomId: Map<string, number>
) => {
  const groups = new Map<string, { roomId: string | null; roomName: string; games: number; uniqueRate: number }>()

  for (const item of items) {
    const key = item.roomId || `name:${item.roomName}`
    const existing = groups.get(key)
    if (existing) existing.games += 1
    else groups.set(key, {
      roomId: item.roomId,
      roomName: item.roomName,
      games: 1,
      uniqueRate: getRoomUniqueRate(item.roomId, rateByRoomId)
    })
  }

  return [...groups.values()].sort((left, right) => right.games - left.games || left.roomName.localeCompare(right.roomName, 'fr'))
}

// Register the documented external API together with the administrator key/catalog controls used to test it.
export const registerExternalApiRoutes = (
  app: FastifyInstance,
  database: AppDatabase,
  encryptionKey: Buffer,
  timezone: string,
  logService: LogService
) => {
  app.get('/api/admin/external-api', async (request, reply) => {
    const admin = requireAdmin(database, request, reply)
    if (!admin) return

    const currentMonths = getAllowedStatsMonths(new Date(), timezone)
    return {
      apiKey: getOrCreateExternalApiKey(database, encryptionKey),
      routes: EXTERNAL_API_ROUTES,
      locations: listLocations(database).map(location => ({
        id: location.id,
        label: location.label,
        gms: listGmMembers(database, location.id),
        selectedGmId: getUserGmProfile(database, admin.id, location.id),
        months: [...new Set([...currentMonths, ...listPlanningStatsMonths(database, location.id)])].sort().reverse()
      }))
    }
  })

  app.post('/api/admin/external-api/key/reroll', async (request, reply) => {
    const admin = requireAdmin(database, request, reply)
    if (!admin) return

    const apiKey = rotateExternalApiKey(database, encryptionKey)
    logService.write('ok', 'external-api', 'Clé API externe régénérée', { adminUserId: admin.id })
    return { success: true, apiKey }
  })

  app.get<{ Querystring: ExternalStatsQuery }>('/api/external/v1/stats', {
    config: { rateLimit: { max: 120, timeWindow: '1 minute' } }
  }, async (request, reply) => {
    const candidateKey = readExternalApiKey(request)

    if (!verifyExternalApiKey(database, encryptionKey, candidateKey)) {
      reply.header('WWW-Authenticate', 'Bearer realm="4GMs API"')
      return reply.code(401).send({ message: 'Clé API invalide ou absente' })
    }

    try {
      const locationId = parseLocationId(request.query.locationId)
      const gmExternalId = request.query.gmId?.trim() || ''
      const months = parseMonths(request.query.months)
      const location = findLocationById(database, locationId)

      if (!location) return reply.code(404).send({ message: 'Établissement introuvable' })

      const members = listGmMembers(database, locationId)
      const selectedGm = members.find(member => member.externalId === gmExternalId)
      if (!selectedGm) return reply.code(404).send({ message: 'Game Master introuvable pour cet établissement' })

      const aliases = new Set(resolveGmExternalIds(members, gmExternalId))
      const statsUserId = findUserIdByGmProfiles(database, locationId, [...aliases])
      const rateByRoomId = new Map(
        statsUserId
          ? listUserStatsRoomRates(database, statsUserId, locationId).map(rate => [rate.roomId, rate.rateCents] as const)
          : []
      )
      const now = new Date()
      const localNow = getLocalTimestamp(now, timezone)
      const currentMonth = localNow.slice(0, 7)
      const items = dedupeStatsItems(
        months
          .flatMap(month => listPlanningHistoryWithEnd(database, locationId, month))
          .filter(item => item.isBooked)
      )
        .filter(item => item.gmExternalIds.some(id => aliases.has(id)))
        .filter(item => item.start.slice(0, 7) !== currentMonth || normalizePlanningLocalTimestamp(item.start, timezone) <= localNow)
        .map(item => ({
          id: item.id,
          cacheKey: item.cacheKey,
          start: item.start,
          end: item.end,
          durationMinutes: getDurationMinutes(item.start, item.end),
          sourceDate: getFourEscapePlanningDate(item.start),
          roomId: item.roomId,
          roomName: item.roomName,
          uniqueRate: getRoomUniqueRate(item.roomId, rateByRoomId),
          bookingId: item.bookingId,
          iconUrls: item.iconUrls
        }))

      const by_date = Object.fromEntries(months.map(month => {
        const monthItems = items.filter(item => item.start.slice(0, 7) === month)
        return [formatExternalMonthKey(month), {
          month,
          historyReady: hasPlanningStatsBackfill(database, locationId, month),
          lastSyncAt: getPlanningStatsSyncAt(database, locationId, month),
          totalGames: monthItems.length,
          rooms: summarizeRooms(monthItems, rateByRoomId),
          timestamps: monthItems.map(item => item.start).sort()
        }]
      }))

      const roomIds = [...new Set(items.map(item => item.roomId).filter((roomId): roomId is string => Boolean(roomId)))]
      const by_room = Object.fromEntries(roomIds.map(roomId => {
        const roomItems = items.filter(item => item.roomId === roomId)
        return [roomId, {
          roomId,
          roomName: roomItems[0]?.roomName ?? roomId,
          totalGames: roomItems.length,
          uniqueRate: getRoomUniqueRate(roomId, rateByRoomId),
          timestamps: roomItems.map(item => item.start).sort(),
          sessions: roomItems
            .map(item => ({ start: item.start, end: item.end, durationMinutes: item.durationMinutes }))
            .sort((left, right) => left.start.localeCompare(right.start))
        }]
      }))

      return {
        location: { id: location.id, label: location.label },
        gm: {
          externalId: selectedGm.externalId,
          name: selectedGm.name,
          aliasExternalIds: [...aliases]
        },
        months,
        totalGames: items.length,
        rooms: summarizeRooms(items, rateByRoomId),
        by_date,
        by_room,
        items
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Requête Stats invalide'
      return reply.code(400).send({ message })
    }
  })
}
