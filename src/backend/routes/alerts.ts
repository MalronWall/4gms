import type { FastifyInstance } from 'fastify'
import { requireUser } from '../lib/auth.js'
import { findLocationById, getUserGmProfile, getUserLocationVerifiedAt, hasUserLocationAffiliation, type AppDatabase } from '../lib/database.js'
import { getGmAlertContext, sendGmAlert, type GmAlertType } from '../services/alertService.js'
import { LogService } from '../services/logService.js'
import { NotificationService } from '../services/notificationService.js'

const ALERT_TYPES = new Set<GmAlertType>(['difficult_players', 'partial_abandonment'])

const parseLocationId = (value: unknown) => {
  const locationId = Number(value)

  if (!Number.isInteger(locationId) || locationId <= 0) {
    throw new Error('Établissement invalide')
  }

  return locationId
}


// Register manual GM alert delivery through existing Web Push subscriptions.
export const registerAlertRoutes = (
  app: FastifyInstance,
  database: AppDatabase,
  timezone: string,
  notificationService: NotificationService,
  logService: LogService
) => {
  app.get('/api/alerts/context', async (request, reply) => {
    const user = requireUser(database, request, reply)

    if (!user) {
      return
    }

    try {
      const query = request.query as { locationId?: unknown }
      const locationId = parseLocationId(query.locationId)
      const location = findLocationById(database, locationId)

      if (!location) {
        return reply.code(404).send({ message: 'Établissement introuvable' })
      }

      if (user.isFreshPreview || (!user.isAdmin && !hasUserLocationAffiliation(database, user.id, locationId))) {
        return reply.code(403).send({ message: 'Cet établissement ne fait pas partie de tes affiliations' })
      }

      return getGmAlertContext(database, timezone, user.id, locationId)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Impossible de charger les salles'
      return reply.code(400).send({ message })
    }
  })

  app.post('/api/alerts', {
    config: { rateLimit: { max: 12, timeWindow: '5 minutes' } }
  }, async (request, reply) => {
    const user = requireUser(database, request, reply)

    if (!user) {
      return
    }

    try {
      const body = request.body as { locationId?: unknown; roomId?: unknown; type?: unknown }
      const locationId = parseLocationId(body.locationId)
      const roomId = typeof body.roomId === 'string' ? body.roomId.trim() : ''
      const alertType = typeof body.type === 'string' && ALERT_TYPES.has(body.type as GmAlertType)
        ? body.type as GmAlertType
        : null

      if (!roomId || !alertType) {
        throw new Error('Alerte invalide')
      }

      if (!findLocationById(database, locationId)) {
        return reply.code(404).send({ message: 'Établissement introuvable' })
      }

      if (user.isFreshPreview || (!user.isAdmin && !hasUserLocationAffiliation(database, user.id, locationId))) {
        return reply.code(403).send({ message: 'Cet établissement ne fait pas partie de tes affiliations' })
      }

      if (!user.isAdmin && (!getUserLocationVerifiedAt(database, user.id, locationId) || !getUserGmProfile(database, user.id, locationId))) {
        return reply.code(409).send({ message: 'Vérifie d’abord ton affiliation et ton identité GM pour cet escape' })
      }

      const result = await sendGmAlert(
        database,
        notificationService,
        logService,
        timezone,
        user.id,
        locationId,
        roomId,
        alertType
      )

      return { success: true, ...result }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Impossible d’envoyer l’alerte'
      return reply.code(400).send({ message })
    }
  })
}
