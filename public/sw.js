const CACHE_NAME = '4gms-shell-v__4GMS_VERSION__-__4GMS_BUILD_ID__'
const NOTIFICATION_BADGE = '/icons/notification-badge.png'
const MULTIPLE_NOTIFICATION_BADGE = '/icons/notification-badge-multiple.png'
const GROUPED_NOTIFICATION_TAG = '4gms-grouped-notifications'
const APP_SHELL = ['/', '/manifest.webmanifest', '/favicon.svg', '/logo.svg', '/logo-light.svg', NOTIFICATION_BADGE, MULTIPLE_NOTIFICATION_BADGE]

// Cache only the public application shell during installation and wait for explicit user activation on updates.
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(APP_SHELL))
  )
})

// Remove obsolete shell caches when a new service worker activates.
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  )
})

// Activate a waiting update only after the application asks the user to apply it.
self.addEventListener('message', event => {
  const message = event.data

  if (message && message.type === 'SKIP_WAITING') {
    self.skipWaiting()
  }
})

// Never cache API responses; use cache fallback only for same-origin static GET requests.
self.addEventListener('fetch', event => {
  const request = event.request
  const url = new URL(request.url)

  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) {
    return
  }

  event.respondWith(
    fetch(request)
      .then(response => {
        if (response.ok && response.type === 'basic') {
          const clone = response.clone()
          caches.open(CACHE_NAME).then(cache => cache.put(request, clone))
        }

        return response
      })
      .catch(async () => {
        const cached = await caches.match(request)

        if (cached) {
          return cached
        }

        if (request.mode === 'navigate') {
          return caches.match('/')
        }

        throw new Error('Resource unavailable offline')
      })
  )
})

const readNotificationTags = notification => {
  const storedTags = notification.data?.notificationTags
  if (Array.isArray(storedTags)) return storedTags.filter(tag => typeof tag === 'string' && tag)
  return notification.tag && notification.tag !== GROUPED_NOTIFICATION_TAG ? [notification.tag] : []
}

const readNotificationCount = notification => {
  const storedCount = Number(notification.data?.notificationCount)
  return Number.isInteger(storedCount) && storedCount > 0 ? storedCount : 1
}

// Keep one branded status-bar entry when several distinct 4GMs notifications are active.
const displayPushNotification = async (payload, actions) => {
  const incomingTag = typeof payload.tag === 'string' && payload.tag ? payload.tag : '4gms-planning'
  const activeNotifications = typeof self.registration.getNotifications === 'function'
    ? await self.registration.getNotifications()
    : []
  const notificationTags = new Set(activeNotifications.flatMap(readNotificationTags))
  notificationTags.add(incomingTag)
  const notificationCount = Math.max(
    notificationTags.size,
    ...activeNotifications.map(readNotificationCount),
    1
  )
  const hasMultipleNotifications = notificationCount > 1

  if (hasMultipleNotifications) {
    activeNotifications.forEach(notification => notification.close())
  }

  await self.registration.showNotification(payload.title, {
    body: payload.body,
    icon: '/icons/icon-192.png',
    badge: hasMultipleNotifications ? MULTIPLE_NOTIFICATION_BADGE : NOTIFICATION_BADGE,
    tag: hasMultipleNotifications ? GROUPED_NOTIFICATION_TAG : incomingTag,
    renotify: true,
    requireInteraction: payload.requireInteraction === true,
    actions: actions.map(action => ({ action: action.action, title: action.title })),
    data: {
      url: payload.url || '/',
      notificationCount,
      notificationTags: [...notificationTags],
      clickHandler: payload.clickHandler || { behavior: 'navigate', url: payload.url || '/' },
      actionHandlers: Object.fromEntries(
        actions
          .filter(action => action && typeof action.action === 'string' && typeof action.behavior === 'string')
          .map(action => [action.action, action])
      )
    }
  })
}

let notificationDisplayQueue = Promise.resolve()

// Display server-generated Web Push notifications even when the PWA is closed.
self.addEventListener('push', event => {
  let payload = {
    title: '4GMs',
    body: 'Ton planning a été mis à jour.',
    url: '/',
    tag: '4gms-planning'
  }

  try {
    payload = { ...payload, ...event.data.json() }
  } catch {
    // Keep the safe fallback payload when a provider sends malformed data.
  }

  const actions = Array.isArray(payload.actions) ? payload.actions.slice(0, 2) : []
  const displayPromise = notificationDisplayQueue.then(() => displayPushNotification(payload, actions))
  notificationDisplayQueue = displayPromise.catch(() => undefined)
  event.waitUntil(displayPromise)
})

// Execute an action that replies to a GM alert without opening the application.
const sendArrivalReply = handler => {
  const request = handler?.request

  if (!request || typeof request.url !== 'string' || !request.body || typeof request.body !== 'object') {
    return Promise.resolve()
  }

  return fetch(request.url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(request.body)
  }).then(() => undefined).catch(() => undefined)
}

// Open the deep link even when an existing PWA client cannot be navigated on a mobile browser.
const openNotificationUrl = async targetUrl => {
  const windowClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
  const sameOriginClients = windowClients.filter(client => client.url.startsWith(self.location.origin))
  const existing = sameOriginClients.find(client => client.focused)
    || sameOriginClients.find(client => client.visibilityState === 'visible')
    || sameOriginClients[0]

  if (existing) {
    try {
      const navigated = await existing.navigate(targetUrl)
      if (navigated) {
        await navigated.focus()
        return
      }
    } catch {
      // Fall through to openWindow when WindowClient.navigate is unavailable or rejected.
    }
  }

  const opened = await self.clients.openWindow(targetUrl)
  if (opened) await opened.focus()
}

// Focus an existing 4GMs window or open one when the user taps a navigation action or the notification itself.
self.addEventListener('notificationclick', event => {
  event.notification.close()
  const explicitAction = event.action || ''
  const actionHandler = explicitAction
    ? event.notification.data?.actionHandlers?.[explicitAction]
    : event.notification.data?.clickHandler

  // An explicit close button or an unknown stale action must never fall back to opening 4GMs.
  if (
    explicitAction
    && (explicitAction.startsWith('close:') || actionHandler?.behavior === 'close' || !actionHandler)
  ) {
    event.waitUntil(Promise.resolve())
    return
  }

  if (actionHandler?.behavior === 'close') {
    event.waitUntil(Promise.resolve())
    return
  }

  if (actionHandler?.behavior === 'arrive') {
    event.waitUntil(sendArrivalReply(actionHandler))
    return
  }

  const actionUrl = actionHandler?.behavior === 'navigate' && typeof actionHandler.url === 'string'
    ? actionHandler.url
    : null
  const targetUrl = new URL(actionUrl || event.notification.data?.url || '/', self.location.origin).href

  event.waitUntil(openNotificationUrl(targetUrl))
})
