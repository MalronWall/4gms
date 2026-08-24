import type { FastifyInstance } from 'fastify'
import { requireAdmin, requireUser } from '../lib/auth.js'
import {
  findLocationById,
  getPlanningStatsSyncAt,
  getUserStatsNetPercent,
  getUserGmProfile,
  getUserLocationVerifiedAt,
  hasPlanningStatsBackfill,
  hasUserLocationAffiliation,
  listEscapeRooms,
  listGmMembers,
  listPlanningHistory,
  listUserStatsRoomRates,
  setUserStatsNetPercent,
  setUserStatsRoomRates,
  type AppDatabase
} from '../lib/database.js'
import { resolveGmExternalIds } from '../services/gmAliases.js'
import { LogService } from '../services/logService.js'
import { getFourEscapePlanningDate } from '../services/fourEscapePlanningDate.js'
import {
  getAllowedStatsMonths,
  normalizeStatsMonth,
  syncLocationStats
} from '../services/statsSyncService.js'

interface LocationIdParams {
  id: string
}

interface StatsQuery {
  month?: string
}

// Parse a positive location identifier.
const parseLocationId = (value: string) => {
  const id = Number.parseInt(value, 10)

  if (!Number.isInteger(id) || id <= 0) {
    throw new Error('Établissement invalide')
  }

  return id
}

// Keep normal accounts inside the escapes they explicitly unlocked by code.
const userCanAccessLocation = (database: AppDatabase, user: { id: number; isAdmin: boolean; isFreshPreview?: boolean }, locationId: number) =>
  user.isAdmin || user.isFreshPreview === true || hasUserLocationAffiliation(database, user.id, locationId)

// Return a sortable local timestamp for current-month filtering without moving 4escape local times through UTC.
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

// Normalize planning timestamps into the configured local timezone before comparing sessions.
const normalizePlanningLocalTimestamp = (value: string, timezone: string) => {
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(value)) {
    return value.slice(0, 19)
  }

  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?!.*Z$)/.test(value)) {
    return value.slice(0, 19).replace('T', ' ')
  }

  const parsed = new Date(value)

  if (Number.isNaN(parsed.getTime())) {
    return value.replace('T', ' ').slice(0, 19)
  }

  return getLocalTimestamp(parsed, timezone)
}

// Prefer the latest representation of one logical session, with canonical booking rows as the tie-breaker.
export const dedupeStatsItems = <T extends {
  cacheKey: string
  start: string
  roomId: string | null
  roomName: string
  bookingId: string | null
  syncedAt?: string
  isBooked?: boolean
}>(items: T[]) => {
  const preferItem = (existing: T | undefined, candidate: T) => {
    if (!existing) {
      return candidate
    }

    if (candidate.isBooked !== existing.isBooked) {
      return candidate.isBooked ? candidate : existing
    }

    const syncedAtComparison = (candidate.syncedAt ?? '').localeCompare(existing.syncedAt ?? '')

    if (syncedAtComparison !== 0) {
      return syncedAtComparison > 0 ? candidate : existing
    }

    const candidateIsCanonical = Boolean(candidate.bookingId && candidate.cacheKey === `booking:${candidate.bookingId}`)
    const existingIsCanonical = Boolean(existing.bookingId && existing.cacheKey === `booking:${existing.bookingId}`)

    if (candidateIsCanonical !== existingIsCanonical) {
      return candidateIsCanonical ? candidate : existing
    }

    return existing
  }

  const stableBookings = new Map<string, T>()
  const anonymousItems: T[] = []

  for (const item of items) {
    if (!item.bookingId) {
      anonymousItems.push(item)
      continue
    }

    stableBookings.set(item.bookingId, preferItem(stableBookings.get(item.bookingId), item))
  }

  const physicalKey = (item: T) => `${item.start}|${item.roomId || item.roomName}`
  const stableSessions = new Map<string, T>()

  for (const item of stableBookings.values()) {
    const key = item.roomId ? `room:${physicalKey(item)}` : `booking:${item.bookingId}`
    stableSessions.set(key, preferItem(stableSessions.get(key), item))
  }

  const stablePhysicalKeys = new Set([...stableSessions.values()].map(physicalKey))
  const anonymousSessions = new Map<string, T>()

  for (const item of anonymousItems) {
    const key = physicalKey(item)

    if (!stablePhysicalKeys.has(key)) {
      anonymousSessions.set(key, preferItem(anonymousSessions.get(key), item))
    }
  }

  return [...stableSessions.values(), ...anonymousSessions.values()]
    .sort((left, right) =>
      left.start.localeCompare(right.start)
      || left.roomName.localeCompare(right.roomName)
      || left.cacheKey.localeCompare(right.cacheKey)
    )
}

// Register cache-first Game Master statistics routes with background month backfills.
export const registerStatsRoutes = (
  app: FastifyInstance,
  database: AppDatabase,
  encryptionKey: Buffer,
  timezone: string,
  logService: LogService
) => {
  app.get<{ Params: LocationIdParams; Querystring: StatsQuery }>('/api/stats/locations/:id', async (request, reply) => {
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

      if (!gmExternalId || !getUserLocationVerifiedAt(database, user.id, locationId)) {
        return reply.code(409).send({ message: 'Vérifie d’abord ton affiliation 4escape dans Plannings' })
      }

      const now = new Date()
      const monthKey = normalizeStatsMonth(request.query.month, now, timezone)
      const allowedMonths = getAllowedStatsMonths(now, timezone)
      const historyReady = hasPlanningStatsBackfill(database, locationId, monthKey)
      const aliases = new Set(resolveGmExternalIds(listGmMembers(database, locationId), gmExternalId))
      const localNow = getLocalTimestamp(now, timezone)
      const isCurrentMonth = monthKey === allowedMonths[0]
      const items = dedupeStatsItems(
        allowedMonths
          .flatMap(allowedMonth => listPlanningHistory(database, locationId, allowedMonth))
          .filter(item => item.isBooked)
      )
        .filter(item => item.start.slice(0, 7) === monthKey)
        .filter(item => !isCurrentMonth || normalizePlanningLocalTimestamp(item.start, timezone) <= localNow)
        .filter(item => item.gmExternalIds.some(id => aliases.has(id)))
        .map(item => ({
          id: item.id,
          cacheKey: item.cacheKey,
          start: item.start,
          sourceDate: getFourEscapePlanningDate(item.start),
          roomId: item.roomId,
          roomName: item.roomName,
          bookingId: item.bookingId,
          iconUrls: item.iconUrls
        }))

      if (!historyReady) {
        void syncLocationStats(database, encryptionKey, timezone, logService, locationId, monthKey, 'view').catch(() => undefined)
      }

      return {
        month: monthKey,
        allowedMonths,
        historyReady,
        syncPending: !historyReady,
        items,
        lastSyncAt: getPlanningStatsSyncAt(database, locationId, monthKey)
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Impossible de lire les statistiques'
      return reply.code(400).send({ message })
    }
  })

  app.get<{ Params: LocationIdParams }>('/api/stats/locations/:id/compensation', async (request, reply) => {
    const user = requireUser(database, request, reply)

    if (!user) {
      return
    }

    try {
      const locationId = parseLocationId(request.params.id)

      if (!findLocationById(database, locationId)) {
        return reply.code(404).send({ message: 'Établissement introuvable' })
      }

      if (!userCanAccessLocation(database, user, locationId)) {
        return reply.code(403).send({ message: 'Cet établissement ne fait pas partie de tes affiliations' })
      }

      const configuredRates = new Map(
        listUserStatsRoomRates(database, user.id, locationId)
          .map(rate => [rate.roomId, rate.rateCents])
      )
      const rooms = listEscapeRooms(database, locationId).map(room => ({
        roomId: room.externalId,
        roomName: room.name,
        rate: (configuredRates.get(room.externalId) ?? 2000) / 100
      }))

      return {
        netPercent: getUserStatsNetPercent(database, user.id),
        rooms
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Impossible de lire les tarifs'
      return reply.code(400).send({ message })
    }
  })

  app.put<{ Params: LocationIdParams }>('/api/stats/locations/:id/compensation', async (request, reply) => {
    const user = requireUser(database, request, reply)

    if (!user) {
      return
    }

    try {
      const locationId = parseLocationId(request.params.id)

      if (!findLocationById(database, locationId)) {
        return reply.code(404).send({ message: 'Établissement introuvable' })
      }

      if (!userCanAccessLocation(database, user, locationId)) {
        return reply.code(403).send({ message: 'Cet établissement ne fait pas partie de tes affiliations' })
      }

      const body = request.body as { netPercent?: unknown; rates?: unknown }
      const netPercent = Number(body.netPercent)

      if (!Number.isFinite(netPercent) || netPercent < 0 || netPercent > 100) {
        return reply.code(400).send({ message: 'Pourcentage net invalide' })
      }

      const rooms = new Set(listEscapeRooms(database, locationId).map(room => room.externalId))
      const rawRates = Array.isArray(body.rates) ? body.rates : []
      const rates = rawRates.map(value => {
        const record = value as { roomId?: unknown; rate?: unknown }
        const roomId = typeof record.roomId === 'string' ? record.roomId : ''
        const rate = Number(record.rate)

        if (!rooms.has(roomId) || !Number.isFinite(rate) || rate < 0 || rate > 1000) {
          throw new Error('Tarif de salle invalide')
        }

        return { roomId, rateCents: Math.round(rate * 100) }
      })

      setUserStatsNetPercent(database, user.id, Math.round(netPercent * 100) / 100)
      setUserStatsRoomRates(database, user.id, locationId, rates)

      return { success: true }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Impossible d’enregistrer les tarifs'
      return reply.code(400).send({ message })
    }
  })

  app.post<{ Params: LocationIdParams; Querystring: StatsQuery }>('/api/admin/stats/locations/:id/sync', async (request, reply) => {
    if (!requireAdmin(database, request, reply)) {
      return
    }

    try {
      const locationId = parseLocationId(request.params.id)

      if (!findLocationById(database, locationId)) {
        return reply.code(404).send({ message: 'Établissement introuvable' })
      }

      const monthKey = normalizeStatsMonth(request.query.month, new Date(), timezone)
      const result = await syncLocationStats(database, encryptionKey, timezone, logService, locationId, monthKey, 'manual')
      return { success: true, ...result }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Synchronisation des statistiques impossible'
      return reply.code(502).send({ message })
    }
  })
}
