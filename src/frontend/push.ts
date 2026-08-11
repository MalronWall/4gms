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
const persistSubscription = async (subscription: PushSubscription) => {
  const serialized = subscription.toJSON()
  const metadata = await getDeviceMetadata()

  await apiRequest('/api/push/subscriptions', {
    method: 'POST',
    body: JSON.stringify({
      endpoint: subscription.endpoint,
      keys: serialized.keys,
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

  const registration = await getServiceWorkerRegistration()
  const { publicKey } = await apiRequest<{ publicKey: string }>('/api/push/public-key')
  const applicationServerKey = urlBase64ToUint8Array(publicKey)
  let subscription = await registration.pushManager.getSubscription()

  if (subscription && (forceRenew || !hasMatchingApplicationServerKey(subscription, applicationServerKey))) {
    await removeSubscription(subscription)
    subscription = null
  }

  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey
    })
  }

  await persistSubscription(subscription)
  return subscription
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
