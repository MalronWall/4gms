const CACHE_NAME = '4gms-shell-v__4GMS_VERSION__-__4GMS_BUILD_ID__'
const NOTIFICATION_BADGE = '/icons/notification-badge.png'
const APP_SHELL = ['/', '/manifest.webmanifest', '/favicon.svg', '/logo.svg', '/logo-light.svg', NOTIFICATION_BADGE]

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

// Render the same white mark for every category, with a transparent Android badge.
const notificationMark = async (primary, badge = false) => {
  try {
    const canvas = new OffscreenCanvas(192, 192)
    const ctx = canvas.getContext('2d')
    const colors = { red: '#981b2b', purple: '#6d3ac7', orange: '#b95b16', green: '#18754f', blue: '#285f9f' }
    ctx.scale(1.5, 1.5)
    if (!badge) {
      ctx.fillStyle = colors[primary] || colors.red
      ctx.fillRect(0, 0, 128, 128)
    }
    ctx.fillStyle = ctx.strokeStyle = '#fff'
    ctx.fill(new Path2D('M7 77 30 39h16v37h9v14h-9v15H31V90H7V77Zm24-1V58L20 76h11Z'))
    ctx.lineWidth = 9
    ctx.beginPath()
    ctx.arc(89, 69, 29, 0, 2 * Math.PI)
    ctx.stroke()
    ctx.fillRect(81, 23, 16, 8)
    ctx.fillRect(86, 30, 6, 9)
    ctx.lineWidth = 5
    ctx.lineCap = 'round'
    ctx.stroke(new Path2D('M89 69L102 54M111 45L117 38'))
    const bytes = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer())
    return 'data:image/png;base64,' + btoa(String.fromCharCode(...bytes))
  } catch {
    return badge ? NOTIFICATION_BADGE : '/icons/icon-192.png'
  }
}

// Use a consistent monochrome badge and replace only repeated pushes for the same event.
const displayPushNotification = async (payload, actions) => {
  const tag = typeof payload.tag === 'string' && payload.tag ? payload.tag : '4gms-planning'
  await self.registration.showNotification(payload.title, {
    body: payload.body,
    icon: await notificationMark(payload.primary),
    badge: await notificationMark(payload.primary, true),
    tag,
    renotify: true,
    requireInteraction: payload.requireInteraction === true,
    actions: actions.map(action => ({ action: action.action, title: action.title })),
    data: {
      url: payload.url || '/',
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

// Persist subscriptions that the browser rotates while the application is closed.
self.addEventListener('pushsubscriptionchange', event => {
  const subscription = event.newSubscription
  if (!subscription) return

  event.waitUntil(fetch('/api/push/subscriptions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({
      ...subscription.toJSON(),
      endpoint: subscription.endpoint,
      expirationTime: subscription.expirationTime,
      replaceEndpoint: event.oldSubscription?.endpoint,
      userAgent: self.navigator.userAgent
    })
  }).catch(() => undefined))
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
