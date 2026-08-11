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

interface VapidKeys {
  publicKey: string
  privateKey: string
}

interface PushPayload {
  title: string
  body: string
  url?: string
  tag?: string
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
    const customer = item.customerName ? ` · ${item.customerName}` : ''

    return this.sendToUser(userId, {
      title: `${locationLabel} · ${status}`,
      body: `${time} · ${item.roomName}${customer}`,
      url: '/',
      tag: `planning-${item.cacheKey}`
    })
  }
}
