import type { FastifyInstance } from 'fastify'
import { getSessionHash, requireAdmin, requireUser } from '../lib/auth.js'
import {
  deletePushSubscription,
  getLatestNotificationDeviceError,
  listAdminUsers,
  upsertPushSubscription,
  type AppDatabase
} from '../lib/database.js'
import { LogService } from '../services/logService.js'
import { NotificationService, type PushDeliveryReport } from '../services/notificationService.js'
import {
  parseNotificationTemplate,
  type NotificationTemplateKind
} from '../services/notificationSettings.js'

interface NotificationTemplateTestParams {
  kind: string
}

const NOTIFICATION_TEMPLATE_KINDS = new Set<NotificationTemplateKind>([
  'planningReservation',
  'planningClosure',
  'planningAssignment',
  'sessionReminder',
  'gmAlert',
  'gmArrival',
  'feedback'
])

const NOTIFICATION_TEMPLATE_TEST_VARIABLES: Record<NotificationTemplateKind, Record<string, string>> = {
  planningReservation: {
    etablissement: 'Escape démo',
    date: 'Lun. 24 Août',
    relative_date: 'Aujourd’hui',
    statut: 'Réservé',
    statut_precedent: 'Non réservé',
    heure: '18h30',
    salle: 'Salle démo',
    client: 'Camille MARTIN',
    reference: 'DEMO-123',
    nb_joueurs: '4',
    location_id: '1',
    cache_key: 'demo-session',
    booking_id: 'demo-booking',
    start: '2026-08-24 18:30:00',
    end: '2026-08-24 19:30:00',
    room_id: 'demo-room'
  },
  planningClosure: {
    etablissement: 'Escape démo',
    date: 'Lun. 24 Août',
    relative_date: 'Aujourd’hui',
    statut: 'FERMÉ',
    statut_precedent: 'OUVERT',
    heure: '18h30',
    salle: 'Salle démo',
    location_id: '1',
    cache_key: 'demo-session',
    booking_id: 'demo-booking',
    start: '2026-08-24 18:30:00',
    end: '2026-08-24 19:30:00',
    room_id: 'demo-room'
  },
  planningAssignment: {
    etablissement: 'Escape démo',
    type_attribution: 'Attribution',
    date: 'Lun. 24 Août',
    relative_date: 'Aujourd’hui',
    statut: 'Réservé',
    heure: '18h30',
    salle: 'Salle démo',
    client: 'Camille MARTIN',
    reference: 'DEMO-123',
    nb_joueurs: '4',
    location_id: '1',
    cache_key: 'demo-session',
    booking_id: 'demo-booking',
    start: '2026-08-24 18:30:00',
    end: '2026-08-24 19:30:00',
    room_id: 'demo-room'
  },
  sessionReminder: {
    etablissement: 'Escape démo',
    jour: 'mar.',
    date: 'Mar. 25 Août',
    relative_date: 'Demain',
    heure: '18h30',
    salle: 'Salle démo',
    client: 'Camille MARTIN',
    reference: 'DEMO-123',
    nb_joueurs: '4',
    delai: '02h00',
    type_rappel: 'Astreinte',
    statut: 'Non réservé',
    location_id: '1',
    cache_key: 'demo-session',
    booking_id: 'demo-booking',
    start: '2026-08-25 18:30:00',
    end: '2026-08-25 19:30:00',
    room_id: 'demo-room'
  },
  gmAlert: {
    etablissement: 'Escape démo',
    type: 'Joueurs compliqués',
    salle: 'Salle démo',
    gm: 'Camille GM',
    message: 'Ceci est une notification de test.',
    location_id: '1',
    room_id: 'demo-room'
  },
  gmArrival: {
    etablissement: 'Escape démo',
    type: 'Joueurs compliqués',
    salle: 'Salle démo',
    gm: 'Camille GM',
    message: "J'arrive",
    location_id: '1',
    room_id: 'demo-room'
  },
  feedback: {
    email: 'utilisateur@example.com',
    date: 'Lun. 24 Août',
    relative_date: 'Aujourd’hui',
    message: 'Ceci est un retour utilisateur de démonstration.',
    feedback_id: '1'
  }
}

const PUSH_DISPLAY_CAUSES = [
  'Les notifications sont désactivées pour 4GMs dans les réglages du téléphone ou du navigateur.',
  'Un mode Concentration ou Ne pas déranger masque la notification.',
  'L’appareil est hors ligne : le fournisseur peut conserver la notification et la remettre plus tard.',
  'Les restrictions de batterie ou d’activité en arrière-plan retardent le navigateur ou la PWA.',
  'Sur iPhone, 4GMs doit être installée sur l’écran d’accueil et autorisée à envoyer des notifications.'
]

// Build actionable provider failures while keeping operating-system display limitations explicit and separate.
const getPushFailureReasons = (report: PushDeliveryReport) => {
  if (report.registeredDevices === 0) {
    return ['Aucun appareil Push actif n’est enregistré pour ce compte.']
  }

  return report.devices
    .filter(device => device.status !== 'accepted')
    .map(device => `${device.label} : ${device.message || 'le service Push a refusé la notification.'}`)
}

// Convert a browser User-Agent and optional model hint into a concise admin-facing device label.
export const detectPushDeviceLabel = (userAgent: string, modelHint?: string) => {
  const model = modelHint?.trim().slice(0, 80)

  if (model) {
    return model
  }

  const androidMatch = userAgent.match(/Android[^;]*;\s*([^;)]+?)(?:\s+Build\/|;|\))/i)

  if (androidMatch?.[1]) {
    return androidMatch[1].trim().replace(/^wv$/i, 'Android')
  }

  if (/iPhone/i.test(userAgent)) {
    return 'iPhone'
  }

  if (/iPad/i.test(userAgent)) {
    return 'iPad'
  }

  if (/Edg\//i.test(userAgent)) {
    return 'Edge'
  }

  if (/OPR\//i.test(userAgent)) {
    return 'Opera'
  }

  if (/Firefox\//i.test(userAgent)) {
    return 'Firefox'
  }

  if (/Chrome\//i.test(userAgent)) {
    return 'Chrome'
  }

  if (/Safari\//i.test(userAgent)) {
    return 'Safari'
  }

  return 'Navigateur'
}

// Read a PushSubscription payload without trusting arbitrary browser input.
const parsePushSubscription = (value: unknown) => {
  if (!value || typeof value !== 'object') {
    throw new Error('Subscription Push invalide')
  }

  const record = value as Record<string, unknown>
  const keys = record.keys && typeof record.keys === 'object'
    ? record.keys as Record<string, unknown>
    : null
  const endpoint = typeof record.endpoint === 'string' ? record.endpoint.trim() : ''
  const p256dh = typeof keys?.p256dh === 'string' ? keys.p256dh : ''
  const auth = typeof keys?.auth === 'string' ? keys.auth : ''

  if (!endpoint.startsWith('https://') || !p256dh || !auth) {
    throw new Error('Subscription Push invalide')
  }

  const userAgent = typeof record.userAgent === 'string'
    ? record.userAgent.trim().slice(0, 500)
    : ''
  const expirationTime = typeof record.expirationTime === 'number' ? new Date(record.expirationTime) : null
  const providerExpiresAt = expirationTime && Number.isFinite(expirationTime.getTime()) ? expirationTime.toISOString() : null
  const replaceEndpoint = typeof record.replaceEndpoint === 'string' ? record.replaceEndpoint.trim() : null
  const model = typeof record.model === 'string'
    ? record.model.trim().slice(0, 80)
    : ''

  return {
    endpoint,
    p256dh,
    auth,
    deviceLabel: detectPushDeviceLabel(userAgent, model),
    providerExpiresAt,
    replaceEndpoint,
    userAgent: userAgent || null
  }
}

// Register Web Push subscription and test routes for authenticated users.
export const registerPushRoutes = (
  app: FastifyInstance,
  database: AppDatabase,
  notificationService: NotificationService,
  logService: LogService
) => {
  app.get('/api/push/public-key', async (request, reply) => {
    if (!requireUser(database, request, reply)) {
      return
    }

    return { publicKey: notificationService.getPublicKey() }
  })

  app.get('/api/push/device-warning', async (request, reply) => {
    const user = requireUser(database, request, reply)
    if (!user) return

    const warning = getLatestNotificationDeviceError(database, user.id)
    return { warning: warning ?? null }
  })

  app.post('/api/push/subscriptions', async (request, reply) => {
    const user = requireUser(database, request, reply)

    if (!user) {
      return
    }

    try {
      const sessionHash = getSessionHash(request)
      if (!sessionHash || user.isImpersonating) {
        return reply.code(403).send({ message: 'L’abonnement Push est réservé au compte connecté sur cet appareil.' })
      }
      const subscription = parsePushSubscription(request.body)
      const registered = upsertPushSubscription(database, user.id, { ...subscription, sessionHash })
      return registered ? { success: true } : { success: false, renew: true }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Subscription Push invalide'
      return reply.code(400).send({ message })
    }
  })

  app.delete('/api/push/subscriptions', async (request, reply) => {
    const user = requireUser(database, request, reply)

    if (!user) {
      return
    }

    const body = request.body as { endpoint?: unknown }
    const endpoint = typeof body.endpoint === 'string' ? body.endpoint.trim() : ''

    if (!endpoint) {
      return reply.code(400).send({ message: 'Endpoint Push invalide' })
    }

    if (user.isImpersonating) return reply.code(403).send({ message: 'Accès refusé pendant une impersonation.' })
    deletePushSubscription(database, endpoint, user.id)
    return { success: true }
  })

  app.post('/api/push/test', async (request, reply) => {
    const user = requireUser(database, request, reply)

    if (!user) {
      return
    }

    const notificationTag = `4gms-test-${Date.now()}`
    const historyBatchId = `4gms-test-${user.id}-${Date.now()}`
    const sent = await notificationService.sendToUser(user.id, {
      title: '4GMs',
      body: 'Les notifications fonctionnent sur cet appareil.',
      url: '/',
      tag: notificationTag
    }, { senderUserId: user.id, historyBatchId })

    if (sent === 0) {
      return reply.code(409).send({ message: 'Aucun appareil Push actif pour ce compte' })
    }

    return { success: true, sent }
  })

  app.post<{ Params: NotificationTemplateTestParams }>('/api/admin/settings/notifications/:kind/test', {
    config: { rateLimit: { max: 12, timeWindow: '5 minutes' } }
  }, async (request, reply) => {
    const admin = requireAdmin(database, request, reply)
    if (!admin) return

    const kind = request.params.kind as NotificationTemplateKind
    if (!NOTIFICATION_TEMPLATE_KINDS.has(kind)) {
      return reply.code(404).send({ message: 'Modèle de notification introuvable' })
    }

    try {
      const body = request.body as { template?: unknown; recipientUserId?: unknown }
      const recipientUserId = body?.recipientUserId === undefined ? admin.id : Number(body.recipientUserId)

      if (!Number.isInteger(recipientUserId) || recipientUserId <= 0) {
        return reply.code(400).send({ message: 'Destinataire de test invalide' })
      }

      const recipient = listAdminUsers(database).find(candidate => candidate.id === recipientUserId)
      if (!recipient) {
        return reply.code(404).send({ message: 'Compte destinataire introuvable' })
      }

      const template = parseNotificationTemplate(kind, body?.template)
      const now = Date.now()
      const payload = notificationService.buildTemplatePayload(
        kind,
        NOTIFICATION_TEMPLATE_TEST_VARIABLES[kind],
        {
          tag: `4gms-template-test-${kind}-${now}`
        },
        template
      )
      const delivery = await notificationService.sendToUserDetailed(recipient.id, payload, {
        senderUserId: admin.id,
        historyBatchId: `4gms-template-test-${kind}-${admin.id}-${recipient.id}-${now}`
      })
      const outcome = delivery.acceptedDevices === 0
        ? 'failed'
        : delivery.failedDevices > 0
          ? 'partial'
          : 'accepted'
      const failureReasons = getPushFailureReasons(delivery)

      logService.write(outcome === 'failed' ? 'warning' : 'ok', 'push', 'Notification de personnalisation testée', {
        adminUserId: admin.id,
        recipientUserId: recipient.id,
        kind,
        outcome,
        acceptedDevices: delivery.acceptedDevices,
        failedDevices: delivery.failedDevices
      })

      return {
        success: outcome !== 'failed',
        outcome,
        recipient: { id: recipient.id, email: recipient.email },
        delivery,
        failureReasons,
        possibleDisplayCauses: PUSH_DISPLAY_CAUSES,
        confirmationLimit: 'Une acceptation par le service Push ne garantit pas que le téléphone a effectivement affiché la notification.'
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Modèle de notification invalide'
      return reply.code(400).send({ message })
    }
  })
}
