import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import webpush from 'web-push'
import {
  deletePushSubscription,
  listPushSubscriptionsForUser,
  type AppDatabase
} from '../lib/database.js'
import type { PlanningItem } from '../types.js'
import { LogService } from './logService.js'
import {
  getNotificationTemplates,
  renderNotificationText,
  type NotificationActionTarget,
  type NotificationTemplateKind
} from './notificationSettings.js'

interface VapidKeys {
  publicKey: string
  privateKey: string
}

interface AlertActionContext {
  locationId: number
  roomId: string
  alertType: string
}

interface PushAction {
  action: string
  title: string
  behavior: 'navigate' | 'close' | 'arrive'
  url?: string
  request?: {
    url: string
    body: AlertActionContext
  }
}

interface PushPayload {
  title: string
  body: string
  url?: string
  tag?: string
  requireInteraction?: boolean
  actions?: PushAction[]
  clickHandler?: Omit<PushAction, 'action' | 'title'>
}

// Load persisted VAPID keys or generate them once inside the private data directory.
const loadOrCreateVapidKeys = (dataDir: string): VapidKeys => {
  const secretsDir = path.join(dataDir, 'secrets')
  const keyPath = path.join(secretsDir, 'vapid.json')
  mkdirSync(secretsDir, { recursive: true })

  if (existsSync(keyPath)) {
    const parsed = JSON.parse(readFileSync(keyPath, 'utf8')) as Partial<VapidKeys>

    if (parsed.publicKey && parsed.privateKey) {
      return { publicKey: parsed.publicKey, privateKey: parsed.privateKey }
    }
  }

  const keys = webpush.generateVAPIDKeys()
  writeFileSync(keyPath, `${JSON.stringify(keys, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })

  try {
    chmodSync(keyPath, 0o600)
  } catch {
    // Some mounted filesystems do not support POSIX permissions.
  }

  return keys
}

// Format a compact reservation status for push notifications.
const getReservationStatus = (item: PlanningItem) => item.paymentStatus === 'unpaid'
  ? 'Paiement incomplet'
  : 'Réservé'

// Convert one administrator action into a service-worker behavior and omit context-dependent actions when unavailable.
const buildPushAction = (
  kind: NotificationTemplateKind,
  index: number,
  label: string,
  target: NotificationActionTarget,
  alertContext?: AlertActionContext
): PushAction | null => {
  const action = `${kind}-${index}`

  if (target === 'close') {
    return { action, title: label, behavior: 'close' }
  }

  if (target === 'arrive') {
    if (!alertContext) {
      return null
    }

    return {
      action,
      title: label,
      behavior: 'arrive',
      request: {
        url: '/api/alerts/arriving',
        body: alertContext
      }
    }
  }

  return { action, title: label, behavior: 'navigate', url: '/' }
}

// Send Web Push notifications and automatically remove expired browser subscriptions.
export class NotificationService {
  private readonly keys: VapidKeys

  constructor(
    dataDir: string,
    private readonly database: AppDatabase,
    private readonly logService: LogService,
    vapidSubject = 'mailto:noreply@4gms.local'
  ) {
    this.keys = loadOrCreateVapidKeys(dataDir)
    webpush.setVapidDetails(vapidSubject, this.keys.publicKey, this.keys.privateKey)
  }

  // Return the browser-safe public VAPID key.
  getPublicKey() {
    return this.keys.publicKey
  }

  // Build one push payload from the administrator-managed template and runtime variables.
  buildTemplatePayload(
    kind: NotificationTemplateKind,
    variables: Record<string, string>,
    options: { tag: string; url?: string; alertContext?: AlertActionContext }
  ): PushPayload {
    const template = getNotificationTemplates(this.database)[kind]
    const source = renderNotificationText(template.source, variables)
    const title = renderNotificationText(template.title, variables)
    const body = renderNotificationText(template.body, variables)
    const actions = template.actions
      .map((action, index) => buildPushAction(kind, index, action.label, action.target, options.alertContext))
      .filter((action): action is PushAction => action !== null)
    const clickAction = buildPushAction(kind, -1, '', template.clickTarget, options.alertContext)
    const clickHandler = clickAction
      ? { behavior: clickAction.behavior, url: clickAction.url, request: clickAction.request }
      : { behavior: 'navigate' as const, url: options.url || '/' }

    return {
      title: source ? `${source} · ${title}` : title,
      body,
      url: options.url || '/',
      tag: options.tag,
      requireInteraction: template.requireInteraction,
      actions,
      clickHandler
    }
  }

  // Send one arbitrary notification to all devices registered for a user.
  async sendToUser(userId: number, payload: PushPayload) {
    const subscriptions = listPushSubscriptionsForUser(this.database, userId)
    let sent = 0

    for (const subscription of subscriptions) {
      try {
        await webpush.sendNotification({
          endpoint: subscription.endpoint,
          keys: {
            p256dh: subscription.p256dh,
            auth: subscription.auth
          }
        }, JSON.stringify(payload), { TTL: 300 })
        sent += 1
      } catch (error) {
        const statusCode = typeof error === 'object' && error !== null && 'statusCode' in error
          ? Number((error as { statusCode?: unknown }).statusCode)
          : 0

        if (statusCode === 404 || statusCode === 410) {
          deletePushSubscription(this.database, subscription.endpoint)
          this.logService.write('warning', 'push', 'Subscription Push expirée supprimée', { userId, statusCode })
          continue
        }

        const message = error instanceof Error ? error.message : 'Erreur Web Push inconnue'
        this.logService.write('error', 'push', 'Échec d’envoi d’une notification Push', { userId, statusCode, message })
      }
    }

    return sent
  }

  // Send the reservation transition notification requested by the user.
  async sendPlanningTransition(userId: number, locationLabel: string, item: PlanningItem) {
    const status = getReservationStatus(item)
    const time = item.start.match(/\b(\d{2}:\d{2})/)?.[1] || item.start
    const payload = this.buildTemplatePayload('planningReservation', {
      etablissement: locationLabel,
      statut: status,
      heure: time,
      salle: item.roomName,
      client: item.customerName || '',
      reference: item.bookingReference || ''
    }, {
      tag: `planning-${item.cacheKey}`,
      url: '/?tab=planning'
    })

    return this.sendToUser(userId, payload)
  }
}
