import { ApiError, apiRequest } from './api'

interface UserAgentDataLike {
  getHighEntropyValues?: (hints: string[]) => Promise<{ model?: string }>
}

// Convert a URL-safe VAPID public key into the Uint8Array required by PushManager.
const urlBase64ToUint8Array = (value: string) => {
  const padding = '='.repeat((4 - value.length % 4) % 4)
  const base64 = (value + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = window.atob(base64)
  return Uint8Array.from(raw, character => character.charCodeAt(0))
}

// Compare an existing browser subscription key with the current VAPID public key.
const hasMatchingApplicationServerKey = (subscription: PushSubscription, publicKey: Uint8Array) => {
  const currentKey = subscription.options.applicationServerKey

  if (!currentKey) {
    return false
  }

  const currentBytes = new Uint8Array(currentKey)

  return currentBytes.length === publicKey.length
    && currentBytes.every((value, index) => value === publicKey[index])
}

// Read the most concise device metadata exposed by the browser without requesting extra permissions.
const getDeviceMetadata = async () => {
  const userAgentData = (navigator as Navigator & { userAgentData?: UserAgentDataLike }).userAgentData
  let model = ''

  try {
    const values = await userAgentData?.getHighEntropyValues?.(['model'])
    model = values?.model || ''
  } catch {
    // User-Agent parsing remains available when client hints are unavailable.
  }

  return {
    userAgent: navigator.userAgent,
    model
  }
}

// Ensure a service worker exists when the user explicitly enables Web Push.
const getServiceWorkerRegistration = async () => {
  if (!('serviceWorker' in navigator)) {
    throw new Error('Les Service Workers ne sont pas disponibles sur ce navigateur')
  }

  const existing = await navigator.serviceWorker.getRegistration()

  if (existing) {
    return existing
  }

  return navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
}

// Persist the browser subscription and compact device metadata on the backend.
const persistSubscription = async (subscription: PushSubscription, replaceEndpoint: string | null) => {
  const serialized = subscription.toJSON()
  const metadata = await getDeviceMetadata()

  return apiRequest<{ renew?: boolean }>('/api/push/subscriptions', {
    method: 'POST',
    body: JSON.stringify({
      endpoint: subscription.endpoint,
      keys: serialized.keys,
      expirationTime: subscription.expirationTime,
      replaceEndpoint,
      ...metadata
    })
  })
}

// Remove one local subscription and its backend copy when a clean renewal is required.
const removeSubscription = async (subscription: PushSubscription) => {
  try {
    await apiRequest('/api/push/subscriptions', {
      method: 'DELETE',
      body: JSON.stringify({ endpoint: subscription.endpoint })
    })
  } finally {
    await subscription.unsubscribe()
  }
}

// Request permission, repair stale subscriptions and persist the current browser endpoint.
export const enablePushOnCurrentDevice = async (forceRenew = false) => {
  const isLocalhost = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)

  if (!window.isSecureContext && !isLocalhost) {
    throw new Error('Les notifications Web Push nécessitent HTTPS sur mobile et sur le réseau local. Ouvre 4GMs en HTTPS puis réessaie.')
  }

  if (!('PushManager' in window) || !('Notification' in window)) {
    throw new Error('Les notifications Push ne sont pas disponibles sur ce navigateur')
  }

  const permission = Notification.permission === 'default'
    ? await Notification.requestPermission()
    : Notification.permission

  if (permission !== 'granted') {
    throw new Error('Autorisation de notification refusée dans le navigateur')
  }

  await getServiceWorkerRegistration()
  const registration = await navigator.serviceWorker.ready
  const { publicKey } = await apiRequest<{ publicKey: string }>('/api/push/public-key')
  const applicationServerKey = urlBase64ToUint8Array(publicKey)
  const subscribe = () => registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey })
  let subscription = await registration.pushManager.getSubscription()
  let replaceEndpoint: string | null = null
  const expiresSoon = subscription?.expirationTime != null && subscription.expirationTime <= Date.now() + 86_400_000

  if (subscription && (forceRenew || expiresSoon || !hasMatchingApplicationServerKey(subscription, applicationServerKey))) {
    replaceEndpoint = subscription.endpoint
    await subscription.unsubscribe()
    subscription = null
  }

  subscription ??= await subscribe()
  let result = await persistSubscription(subscription, replaceEndpoint)
  if (result.renew) {
    replaceEndpoint = subscription.endpoint
    await subscription.unsubscribe()
    subscription = await subscribe()
    result = await persistSubscription(subscription, replaceEndpoint)
    if (result.renew) throw new Error('Le fournisseur Push n’a pas encore renouvelé cet abonnement.')
  }

  return subscription
}

const DAILY_PUSH_CHECK_MS = 86_400_000
const pushChecks = new Map<number, Promise<boolean>>()
const pushCheckAttempts = new Map<number, number>()

// Reconcile an already authorized installation at most once per day across ordinary launches.
export const renewPushOnOpen = (userId: number, afterLogin = false) => {
  if (!('Notification' in window) || !('PushManager' in window) || Notification.permission !== 'granted' || !navigator.onLine) {
    return Promise.resolve(false)
  }

  const inProgress = pushChecks.get(userId)
  if (inProgress) return inProgress
  const storageKey = '4gms:push-checked:' + userId
  let lastSuccessfulCheck = 0
  try {
    lastSuccessfulCheck = Number(window.localStorage.getItem(storageKey)) || 0
  } catch {
    // In-memory throttling remains available for this browser window.
  }

  const now = Date.now()
  const retryAfter = pushCheckAttempts.get(userId) ?? 0
  if (!afterLogin && (lastSuccessfulCheck + DAILY_PUSH_CHECK_MS > now || retryAfter > now)) return Promise.resolve(false)

  pushCheckAttempts.set(userId, now + 5 * 60_000)
  const check = enablePushOnCurrentDevice().then(() => {
    pushCheckAttempts.set(userId, now + DAILY_PUSH_CHECK_MS)
    try {
      window.localStorage.setItem(storageKey, String(now))
    } catch {
      // Push repair remains available when browser storage is disabled.
    }
    return true
  }, () => false).finally(() => pushChecks.delete(userId))
  pushChecks.set(userId, check)
  return check
}

// Remove the current browser subscription both locally and from the backend.
export const disablePushOnCurrentDevice = async () => {
  if (!('serviceWorker' in navigator)) {
    return
  }

  const registration = await navigator.serviceWorker.getRegistration()
  const subscription = await registration?.pushManager.getSubscription()

  if (!subscription) {
    return
  }

  await removeSubscription(subscription)
}

// Send a test notification and automatically rebuild an invalid subscription once.
export const sendTestPushWithRepair = async () => {
  await enablePushOnCurrentDevice()

  try {
    return await apiRequest<{ success: true; sent: number }>('/api/push/test', { method: 'POST' })
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 409) {
      throw error
    }

    await enablePushOnCurrentDevice(true)
    return apiRequest<{ success: true; sent: number }>('/api/push/test', { method: 'POST' })
  }
}

export type NotificationGuideDevice = 'ios' | 'android' | 'samsung' | 'pixel' | 'xiaomi' | 'windows' | 'macos' | 'other'

export interface NotificationDeliveryGuide {
  deviceType: NotificationGuideDevice
  deviceLabel: string
  steps: string[]
}

export const NOTIFICATION_GUIDE_DEVICE_OPTIONS: Array<{ value: NotificationGuideDevice; label: string }> = [
  { value: 'ios', label: 'iPhone / iPad' },
  { value: 'android', label: 'Android' },
  { value: 'samsung', label: 'Samsung Galaxy' },
  { value: 'pixel', label: 'Google Pixel' },
  { value: 'xiaomi', label: 'Xiaomi / Redmi / POCO' },
  { value: 'windows', label: 'Windows' },
  { value: 'macos', label: 'macOS' },
  { value: 'other', label: 'Autre appareil' }
]

// Recover an Android model from the legacy User-Agent when Client Hints do not expose one.
const getAndroidModelFromUserAgent = (userAgent: string) => {
  const match = userAgent.match(/Android\s[^;)]*;\s*(?:[a-z]{2}(?:-[A-Z]{2})?;\s*)?([^;)]+?)(?:\s+Build\/[^;)]+)?[;)]/i)
  const candidate = match?.[1]?.trim() || ''

  if (!candidate || /^(wv|mobile)$/i.test(candidate)) {
    return ''
  }

  return candidate
}

// Detect the closest supported device family from browser metadata.
const detectNotificationGuideDevice = (userAgent: string, model: string): NotificationGuideDevice => {
  const normalizedDevice = `${model} ${userAgent}`.toLowerCase()

  if (/iPad|iPhone|iPod/i.test(userAgent)) return 'ios'
  if (/Windows/i.test(userAgent)) return 'windows'
  if (/Macintosh|Mac OS X/i.test(userAgent)) return 'macos'

  if (/Android/i.test(userAgent)) {
    if (/\bsm-|samsung/.test(normalizedDevice)) return 'samsung'
    if (/pixel/.test(normalizedDevice)) return 'pixel'
    if (/xiaomi|redmi|poco|mi \d/.test(normalizedDevice)) return 'xiaomi'
    return 'android'
  }

  return 'other'
}

// Build the instructions for one supported device family.
const buildNotificationDeliveryGuide = (deviceType: NotificationGuideDevice, detectedModel = ''): NotificationDeliveryGuide => {
  if (deviceType === 'ios') {
    return {
      deviceType,
      deviceLabel: detectedModel || 'iPhone / iPad',
      steps: [
        'Vérifie que 4GMs est bien installé sur l’écran d’accueil et ouvre-le depuis son icône.',
        'Ouvre Réglages → Notifications → 4GMs puis active « Autoriser les notifications » et les alertes souhaitées.',
        'Vérifie dans Réglages → Concentration que le mode actif ne masque pas les notifications de 4GMs.',
        'Après une modification, reviens dans 4GMs puis utilise « Tester les notifications ».'
      ]
    }
  }

  if (deviceType === 'android' || deviceType === 'samsung' || deviceType === 'pixel' || deviceType === 'xiaomi') {
    const steps = [
      'Ouvre Paramètres → Applications → 4GMs. Si 4GMs n’apparaît pas, ouvre la fiche de ton navigateur (Chrome, Edge, etc.).',
      'Dans Notifications, autorise toutes les notifications de 4GMs.',
      'Dans Batterie / Utilisation de la batterie, autorise l’activité en arrière-plan et choisis « Sans restriction » ou l’option équivalente.',
      'Après une modification, reviens dans 4GMs puis utilise « Tester les notifications ».'
    ]

    if (deviceType === 'samsung') {
      steps.splice(3, 0, 'Sur Samsung, vérifie aussi Batterie → Limites utilisation arrière-plan et retire 4GMs / ton navigateur des applications en veille ou en veille profonde.')
    } else if (deviceType === 'pixel') {
      steps.splice(3, 0, 'Sur Pixel, vérifie Informations sur l’application → Utilisation de la batterie → autoriser l’utilisation en arrière-plan.')
    } else if (deviceType === 'xiaomi') {
      steps.splice(3, 0, 'Sur Xiaomi / Redmi / POCO, mets l’économie de batterie de 4GMs / ton navigateur sur « Aucune restriction » et autorise le démarrage en arrière-plan si l’option existe.')
    }

    const labels: Record<'android' | 'samsung' | 'pixel' | 'xiaomi', string> = {
      android: 'Android',
      samsung: 'Samsung Galaxy',
      pixel: 'Google Pixel',
      xiaomi: 'Xiaomi / Redmi / POCO'
    }

    return {
      deviceType,
      deviceLabel: detectedModel || labels[deviceType],
      steps
    }
  }

  if (deviceType === 'windows') {
    return {
      deviceType,
      deviceLabel: 'Windows',
      steps: [
        'Ouvre Paramètres Windows → Système → Notifications et vérifie que les notifications sont activées.',
        'Vérifie que 4GMs ou ton navigateur est autorisé dans la liste des applications.',
        'Vérifie que « Ne pas déranger » ne masque pas les notifications.',
        'Reviens dans 4GMs puis utilise « Tester les notifications ».'
      ]
    }
  }

  if (deviceType === 'macos') {
    return {
      deviceType,
      deviceLabel: 'macOS',
      steps: [
        'Ouvre Réglages Système → Notifications et sélectionne 4GMs ou ton navigateur.',
        'Active « Autoriser les notifications » et vérifie les modes Concentration.',
        'Reviens dans 4GMs puis utilise « Tester les notifications ».'
      ]
    }
  }

  return {
    deviceType: 'other',
    deviceLabel: detectedModel || 'Cet appareil',
    steps: [
      'Ouvre les paramètres système des notifications et autorise 4GMs ou ton navigateur.',
      'Désactive les restrictions de batterie / arrière-plan pour 4GMs ou ton navigateur si ton système en propose.',
      'Reviens dans 4GMs puis utilise « Tester les notifications ».'
    ]
  }
}

// Build device-aware instructions, or preview a specific device family for administrators.
export const getNotificationDeliveryGuide = async (deviceOverride?: NotificationGuideDevice): Promise<NotificationDeliveryGuide> => {
  if (deviceOverride) {
    return buildNotificationDeliveryGuide(deviceOverride)
  }

  const metadata = await getDeviceMetadata()
  const userAgent = metadata.userAgent
  const model = metadata.model.trim() || getAndroidModelFromUserAgent(userAgent)
  const deviceType = detectNotificationGuideDevice(userAgent, model)
  return buildNotificationDeliveryGuide(deviceType, model)
}
