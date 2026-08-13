import type { FastifyInstance } from 'fastify'
import { requireUser } from '../lib/auth.js'
import {
  findLocationById,
  getUserGmProfile,
  getUserLocationVerifiedAt,
  hasUserEscapeCredentials,
  hasUserLocationAffiliation,
  type AppDatabase
} from '../lib/database.js'
import { LogService } from '../services/logService.js'
import {
  getAvailabilityErrorStatus,
  getUserAvailability,
  removeUserAvailability,
  saveUserAvailability
} from '../services/availabilityService.js'

interface LocationIdParams {
  id: string
}

interface AvailabilityQuery {
  date?: string
}

// Parse one positive location identifier from an availability route.
const parseLocationId = (value: string) => {
  const locationId = Number.parseInt(value, 10)

  if (!Number.isInteger(locationId) || locationId <= 0) {
    throw Object.assign(new Error('Établissement invalide'), { statusCode: 400 })
  }

  return locationId
}

// Validate that the connected user can execute personal 4escape actions for one platform.
const requireAvailabilityAccess = (
  database: AppDatabase,
  user: { id: number; isAdmin: boolean; isFreshPreview?: boolean },
  locationId: number
) => {
  const location = findLocationById(database, locationId)

  if (!location) {
    throw Object.assign(new Error('Établissement introuvable'), { statusCode: 404 })
  }

  if (!user.isAdmin && !user.isFreshPreview && !hasUserLocationAffiliation(database, user.id, locationId)) {
    throw Object.assign(new Error('Cet établissement ne fait pas partie de tes affiliations'), { statusCode: 403 })
  }

  if (!getUserLocationVerifiedAt(database, user.id, locationId) || !getUserGmProfile(database, user.id, locationId)) {
    throw Object.assign(new Error('Vérifie ton affiliation 4escape et ton identité GM avant d’utiliser cette action'), { statusCode: 409 })
  }

  if (!hasUserEscapeCredentials(database, user.id, locationId)) {
    throw Object.assign(new Error('Enregistre d’abord tes identifiants dans Paramètres → Établissements → Accès personnel 4escape'), { statusCode: 409 })
  }

  return location
}

// Return a stable HTTP status from either local validation or a 4escape action failure.
const resolveStatus = (error: unknown) => {
  if (error && typeof error === 'object' && 'statusCode' in error && Number.isInteger((error as { statusCode?: number }).statusCode)) {
    return (error as { statusCode: number }).statusCode
  }

  return getAvailabilityErrorStatus(error)
}

// Register personal 4escape availability read/write actions used by the Planning toolbar.
export const registerPlanningAvailabilityRoutes = (
  app: FastifyInstance,
  database: AppDatabase,
  encryptionKey: Buffer,
  logService: LogService
) => {
  app.get<{ Params: LocationIdParams; Querystring: AvailabilityQuery }>('/api/planning/locations/:id/availability', async (request, reply) => {
    const user = requireUser(database, request, reply)
    if (!user) return

    try {
      const locationId = parseLocationId(request.params.id)
      requireAvailabilityAccess(database, user, locationId)
      return await getUserAvailability(database, encryptionKey, user.id, locationId, request.query.date)
    } catch (error) {
      const status = resolveStatus(error)
      const message = error instanceof Error ? error.message : 'Impossible de charger tes disponibilités'
      logService.write('warning', 'availability', 'Chargement des disponibilités impossible', { userId: user.id, status, message })
      return reply.code(status).send({ message })
    }
  })

  app.put<{ Params: LocationIdParams }>('/api/planning/locations/:id/availability', async (request, reply) => {
    const user = requireUser(database, request, reply)
    if (!user) return

    try {
      const locationId = parseLocationId(request.params.id)
      requireAvailabilityAccess(database, user, locationId)
      const result = await saveUserAvailability(database, encryptionKey, user.id, locationId, request.body as Record<string, unknown>)
      logService.write('ok', 'availability', 'Disponibilité 4escape enregistrée', { userId: user.id, locationId })
      return result
    } catch (error) {
      const status = resolveStatus(error)
      const message = error instanceof Error ? error.message : 'Impossible d’enregistrer cette disponibilité'
      logService.write('warning', 'availability', 'Enregistrement de disponibilité impossible', { userId: user.id, status, message })
      return reply.code(status).send({ message })
    }
  })

  app.delete<{ Params: LocationIdParams }>('/api/planning/locations/:id/availability', async (request, reply) => {
    const user = requireUser(database, request, reply)
    if (!user) return

    try {
      const locationId = parseLocationId(request.params.id)
      requireAvailabilityAccess(database, user, locationId)
      const body = request.body as { date?: unknown; slotId?: unknown }
      const result = await removeUserAvailability(database, encryptionKey, user.id, locationId, body?.date, body?.slotId)
      logService.write('ok', 'availability', 'Disponibilité 4escape supprimée', { userId: user.id, locationId })
      return result
    } catch (error) {
      const status = resolveStatus(error)
      const message = status === 403
        ? 'Tu ne peux pas supprimer cette disponibilité car ton compte 4escape n’a pas les droits administrateur nécessaires'
        : error instanceof Error ? error.message : 'Impossible de supprimer cette disponibilité'
      logService.write('warning', 'availability', 'Suppression de disponibilité impossible', { userId: user.id, status, message })
      return reply.code(status).send({ message })
    }
  })
}
