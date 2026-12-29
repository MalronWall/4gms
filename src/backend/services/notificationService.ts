import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import webpush from 'web-push'
import {
  createNotificationHistoryEntry,
  invalidatePushSubscription,
  getUserPrimaryColor,
  getUserPlanningPreferences,
  listPushSubscriptionsForUser,
  MISSING_PUSH_DEVICE_ERROR_MESSAGE,
  type AppDatabase
} from '../lib/database.js'
import type { PlanningItem } from '../types.js'
import { LogService } from './logService.js'
import { realtimeService } from './realtimeService.js'
import {
  formatNotificationDate,
  formatNotificationRelativeDate,
  getNotificationTemplates,
  renderNotificationPath,
  renderNotificationText,
  type NotificationTemplate,
  type NotificationTemplateKind
} from './notificationSettings.js'
import { getReservationStatusLabel, type ReservationStatusKey } from './reservationStatus.js'

interface VapidKeys {
  publicKey: string
  privateKey: string
}

export interface PushPayload {
  title: string
  body: string
  url?: string
  tag?: string
  requireInteraction?: boolean
  clickHandler?: {
    behavior: 'navigate'
    url: string
  }
}

interface TemplatePayloadOptions {
  tag: string
}

export interface NotificationSendOptions {
  senderUserId?: number | null
  historyBatchId?: string | null
  isRetry?: boolean
  sessionHash?: string
}

export type PushDeviceDeliveryStatus = 'accepted' | 'expired' | 'failed'

export interface PushDeviceDeliveryResult {
  label: string
  status: PushDeviceDeliveryStatus
  statusCode: number | null
  message: string | null
}

export interface PushDeliveryReport {
  registeredDevices: number
  acceptedDevices: number
  failedDevices: number
  devices: PushDeviceDeliveryResult[]
}

// Translate provider status codes into administrator-facing causes without exposing subscription secrets.
const describePushFailure = (statusCode: number, fallback: string) => {
  if (statusCode === 400) return 'Abonnement ou contenu Push refusé par le fournisseur (HTTP 400)'
  if (statusCode === 401 || statusCode === 403) return `Authentification Push refusée par le fournisseur (HTTP ${statusCode})`
  if (statusCode === 413) return 'Notification trop volumineuse pour le fournisseur Push (HTTP 413)'
  if (statusCode === 429) return 'Fournisseur Push temporairement saturé ou limité (HTTP 429)'
  if (statusCode >= 500) return `Fournisseur Push temporairement indisponible (HTTP ${statusCode})`
  if (statusCode > 0) return `${fallback} (HTTP ${statusCode})`
  return `Erreur réseau ou fournisseur Push inaccessible : ${fallback}`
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

// Send Web Push notifications and automatically remove expired browser subscriptions.
export class NotificationService {
  private readonly keys: VapidKeys

  constructor(
    dataDir: string,
    private readonly database: AppDatabase,
    private readonly logService: LogService,
    vapidSubject = 'mailto:noreply@4gms.local',
    private readonly timezone = 'Europe/Paris'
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
    options: TemplatePayloadOptions,
    templateOverride?: NotificationTemplate
  ): PushPayload {
    const template = templateOverride ?? getNotificationTemplates(this.database)[kind]
    const source = renderNotificationText(template.source, variables)
    const title = renderNotificationText(template.title, variables)
    const body = renderNotificationText(template.body, variables)
    const clickPath = renderNotificationPath(template.clickPath, variables)

    return {
      title: source ? `${source} · ${title}` : title,
      body,
      url: clickPath,
      tag: options.tag,
      requireInteraction: template.requireInteraction,
      clickHandler: { behavior: 'navigate', url: clickPath }
    }
  }

  // Send one arbitrary notification and retain a truthful provider-level result for every registered device.
  async sendToUserDetailed(userId: number, payload: PushPayload, options: NotificationSendOptions = {}): Promise<PushDeliveryReport> {
    const subscriptions = listPushSubscriptionsForUser(this.database, userId, options.sessionHash)
    const devices: PushDeviceDeliveryResult[] = []

    for (const subscription of subscriptions) {
      const sessionTtl = subscription.sessionExpiresAt
        ? Math.max(0, Math.floor((Date.parse(subscription.sessionExpiresAt) - Date.now()) / 1000))
        : 86_400

      try {
        await webpush.sendNotification({
          endpoint: subscription.endpoint,
          keys: {
            p256dh: subscription.p256dh,
            auth: subscription.auth
          }
        }, JSON.stringify({ ...payload, primary: getUserPrimaryColor(this.database, userId) }), {
          TTL: Math.min(86_400, sessionTtl),
          urgency: 'high',
          timeout: 10_000
        })
        devices.push({
          label: subscription.deviceLabel,
          status: 'accepted',
          statusCode: null,
          message: null
        })
      } catch (error) {
        const statusCode = typeof error === 'object' && error !== null && 'statusCode' in error
          ? Number((error as { statusCode?: unknown }).statusCode)
          : 0

        if (statusCode === 404 || statusCode === 410) {
          invalidatePushSubscription(this.database, subscription.endpoint, subscription.p256dh, subscription.auth)
          this.logService.write('warning', 'push', 'Abonnement Push à renouveler', { userId, statusCode })
          devices.push({
            label: subscription.deviceLabel,
            status: 'expired',
            statusCode,
            message: `Abonnement Push expiré, à renouveler à la réouverture de 4GMs (HTTP ${statusCode})`
          })
          continue
        }

        const message = error instanceof Error ? error.message : 'Erreur Web Push inconnue'
        devices.push({
          label: subscription.deviceLabel,
          status: 'failed',
          statusCode: statusCode || null,
          message: describePushFailure(statusCode, message)
        })
        this.logService.write('error', 'push', 'Échec d’envoi d’une notification Push', { userId, statusCode, message })
      }
    }

    const acceptedDevices = devices.filter(device => device.status === 'accepted').length
    const failedDevices = subscriptions.length - acceptedDevices
    const failedDeviceResults = devices.filter(device => device.status !== 'accepted')
    const lastErrorMessage = subscriptions.length === 0
      ? MISSING_PUSH_DEVICE_ERROR_MESSAGE
      : failedDeviceResults.length > 0
        ? `Échec sur ${failedDeviceResults.length} appareil${failedDeviceResults.length > 1 ? 's' : ''} :\n${failedDeviceResults
            .map(device => `• ${device.label} : ${device.message || 'le service Push a refusé la notification'}`)
            .join('\n')}`
        : null
    const status = acceptedDevices > 0 ? 'ok' : 'error'
    const historyCreatedAt = new Date().toISOString()

    try {
      createNotificationHistoryEntry(this.database, {
        userId,
        direction: 'received',
        status,
        counterpartUserId: options.senderUserId ?? null,
        title: payload.title,
        body: payload.body,
        errorMessage: status === 'error' ? lastErrorMessage : null,
        batchId: options.historyBatchId ?? null,
        url: payload.url ?? null,
        isRetry: options.isRetry,
        devices,
        createdAt: historyCreatedAt
      })

      if (options.senderUserId) {
        createNotificationHistoryEntry(this.database, {
          userId: options.senderUserId,
          direction: 'sent',
          status,
          counterpartUserId: userId,
          title: payload.title,
          body: payload.body,
          errorMessage: status === 'error' ? lastErrorMessage : null,
          batchId: options.historyBatchId ?? null,
          url: payload.url ?? null,
          isRetry: options.isRetry,
          devices,
          createdAt: historyCreatedAt
        })
      }
      realtimeService.publish({ type: 'notification-history-updated' })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Erreur d’historique inconnue'
      this.logService.write('warning', 'push', 'Impossible d’enregistrer l’historique de notification', { userId, message })
    }

    return {
      registeredDevices: subscriptions.length,
      acceptedDevices,
      failedDevices,
      devices
    }
  }

  // Preserve the numeric API used by automatic notifications while detailed administrator tests use the full report.
  async sendToUser(userId: number, payload: PushPayload, options: NotificationSendOptions = {}) {
    const report = await this.sendToUserDetailed(userId, payload, options)
    return report.acceptedDevices
  }

  // Build the shared planning placeholder dictionary used by status, closure and assignment templates.
  private getPlanningVariables(
    userId: number,
    locationId: number,
    locationLabel: string,
    item: PlanningItem,
    previousStatus: ReservationStatusKey,
    currentStatus: ReservationStatusKey
  ) {
    const time = item.start.match(/\b(\d{2}:\d{2})/)?.[1] || item.start
    const date = formatNotificationDate(item.start)
    const { dayStartHour } = getUserPlanningPreferences(this.database, userId)
    return {
      etablissement: locationLabel,
      date,
      relative_date: formatNotificationRelativeDate(item.start, new Date(), this.timezone, date, dayStartHour),
      statut: getReservationStatusLabel(currentStatus),
      statut_precedent: getReservationStatusLabel(previousStatus),
      heure: time.replace(':', 'h'),
      salle: item.roomName,
      client: item.customerName || '',
      reference: item.bookingReference || '',
      nb_joueurs: item.playerCount === null ? '' : String(item.playerCount),
      location_id: String(locationId),
      cache_key: item.cacheKey,
      booking_id: item.bookingId || '',
      start: item.start,
      end: item.end || '',
      room_id: item.roomId || ''
    }
  }

  // Send one reservation status transition with both the previous and current states available to customization.
  async sendPlanningTransition(
    userId: number,
    locationId: number,
    locationLabel: string,
    item: PlanningItem,
    previousStatus: ReservationStatusKey,
    currentStatus: ReservationStatusKey
  ) {
    const payload = this.buildTemplatePayload('planningReservation', this.getPlanningVariables(
      userId,
      locationId,
      locationLabel,
      item,
      previousStatus,
      currentStatus
    ), {
      tag: `planning-${item.cacheKey}`
    })

    return this.sendToUser(userId, payload)
  }

  // Send the dedicated notification when an assigned slot becomes a 4escape closure.
  async sendPlanningClosure(
    userId: number,
    locationId: number,
    locationLabel: string,
    item: PlanningItem,
    previousStatus: ReservationStatusKey,
    currentStatus: ReservationStatusKey
  ) {
    const variables = this.getPlanningVariables(
      userId,
      locationId,
      locationLabel,
      item,
      previousStatus,
      currentStatus
    )
    variables.statut = item.isClosing ? 'FERMÉ' : 'OUVERT'
    variables.statut_precedent = item.isClosing ? 'OUVERT' : 'FERMÉ'
    const payload = this.buildTemplatePayload('planningClosure', variables, {
      tag: `planning-closure-${item.cacheKey}`
    })

    return this.sendToUser(userId, payload)
  }

  // Send the dedicated notification when an existing booking is assigned to or removed from one GM.
  async sendPlanningAssignment(
    userId: number,
    locationId: number,
    locationLabel: string,
    item: PlanningItem,
    previousStatus: ReservationStatusKey,
    currentStatus: ReservationStatusKey,
    assignmentType: 'Attribution' | 'Désattribution' = 'Attribution'
  ) {
    const variables = {
      ...this.getPlanningVariables(
        userId,
        locationId,
        locationLabel,
        item,
        previousStatus,
        currentStatus
      ),
      type_attribution: assignmentType
    }
    const payload = this.buildTemplatePayload('planningAssignment', variables, {
      tag: `planning-assignment-${item.cacheKey}`
    })

    return this.sendToUser(userId, payload)
  }
}
