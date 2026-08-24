import type { FastifyInstance } from 'fastify'
import { requireAdmin, requireUser } from '../lib/auth.js'
import {
  deletePushSubscription,
  upsertPushSubscription,
  type AppDatabase
} from '../lib/database.js'
import { LogService } from '../services/logService.js'
import { NotificationService } from '../services/notificationService.js'
import {
  parseNotificationTemplate,
  type NotificationTemplateKind
} from '../services/notificationSettings.js'

interface NotificationTemplateTestParams {
  kind: string
}

const NOTIFICATION_TEMPLATE_KINDS = new Set<NotificationTemplateKind>([
  'planningReservation',
  'gmAlert',
  'gmArrival',
  'feedback'
])

const NOTIFICATION_TEMPLATE_TEST_VARIABLES: Record<NotificationTemplateKind, Record<string, string>> = {
  planningReservation: {
    etablissement: 'Escape démo',
    date: '24/08/2026',
    statut: 'Réservé',
    statut_precedent: 'Non réservé',
    heure: '18:30',
    salle: 'Salle démo',
    client: 'Camille MARTIN',
    reference: 'DEMO-123',
    nb_joueurs: '4'
  },
  gmAlert: {
    etablissement: 'Escape démo',
    type: 'Joueurs compliqués',
    salle: 'Salle démo',
    gm: 'Camille GM',
    message: 'Ceci est une notification de test.'
  },
  gmArrival: {
    etablissement: 'Escape démo',
    type: 'Joueurs compliqués',
    salle: 'Salle démo',
    gm: 'Camille GM',
    message: "J'arrive"
  },
  feedback: {
    email: 'utilisateur@example.com',
    date: '24/08/26 18:30',
    message: 'Ceci est un retour utilisateur de démonstration.'
  }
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
  const model = typeof record.model === 'string'
    ? record.model.trim().slice(0, 80)
    : ''

  return {
    endpoint,
    p256dh,
    auth,
    deviceLabel: detectPushDeviceLabel(userAgent, model),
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

  app.post('/api/push/subscriptions', async (request, reply) => {
    const user = requireUser(database, request, reply)

    if (!user) {
      return
    }

    try {
      const subscription = parsePushSubscription(request.body)
      upsertPushSubscription(database, user.id, subscription)
      logService.write('ok', 'push', 'Subscription Push enregistrée', { userId: user.id })
      return { success: true }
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

    deletePushSubscription(database, endpoint)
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
      const body = request.body as { template?: unknown }
      const template = parseNotificationTemplate(kind, body?.template)
      const now = Date.now()
      const payload = notificationService.buildTemplatePayload(
        kind,
        NOTIFICATION_TEMPLATE_TEST_VARIABLES[kind],
        {
          tag: `4gms-template-test-${kind}-${now}`,
          appUrl: '/?tab=settings',
          bookingUrl: '/?tab=planning',
          previewActions: true
        },
        template
      )
      const sent = await notificationService.sendToUser(admin.id, payload, {
        senderUserId: admin.id,
        historyBatchId: `4gms-template-test-${kind}-${admin.id}-${now}`
      })

      if (sent === 0) {
        return reply.code(409).send({ message: 'Aucun appareil Push actif pour ton compte administrateur' })
      }

      logService.write('ok', 'push', 'Notification de personnalisation envoyée', { userId: admin.id, kind, sent })
      return { success: true, sent }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Modèle de notification invalide'
      return reply.code(400).send({ message })
    }
  })
}
