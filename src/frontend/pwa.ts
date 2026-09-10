interface DeferredPwaInstallPrompt extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{
    outcome: 'accepted' | 'dismissed'
    platform: string
  }>
}

export type PwaInstallState = 'installed' | 'prompt' | 'ios' | 'manual'

let registration: ServiceWorkerRegistration | null = null
let deferredInstallPrompt: DeferredPwaInstallPrompt | null = null
let installPromptCaptureEnabled = false
let reloadingForUpdate = false
let updateReady = false
let updateCheckPromise: Promise<void> | null = null
let updateMonitoringStarted = false
const observedRegistrations = new WeakSet<ServiceWorkerRegistration>()
const observedWorkers = new WeakSet<ServiceWorker>()
const PWA_UPDATE_CHECK_INTERVAL_MS = 60_000
const PWA_UPDATE_ROUTE_STORAGE_KEY = '4gms-pwa-update-route'

// Save the exact SPA page and modal before the service worker replaces the running document.
const preservePwaUpdateRoute = () => {
  try {
    window.sessionStorage.setItem(
      PWA_UPDATE_ROUTE_STORAGE_KEY,
      `${window.location.pathname}${window.location.search}${window.location.hash}`
    )
  } catch {
    // A blocked session store must not prevent an accepted update.
  }
}

// Restore a one-shot route before Vue reads its initial page after an update reload.
export const restorePwaUpdateRoute = () => {
  if (typeof window === 'undefined') return

  try {
    const route = window.sessionStorage.getItem(PWA_UPDATE_ROUTE_STORAGE_KEY)
    window.sessionStorage.removeItem(PWA_UPDATE_ROUTE_STORAGE_KEY)
    if (!route || !route.startsWith('/') || route.startsWith('//') || /[\r\n]/.test(route)) return
    const current = `${window.location.pathname}${window.location.search}${window.location.hash}`
    if (route !== current) window.history.replaceState({}, '', route)
  } catch {
    // Keep the browser-provided URL when storage is unavailable or malformed.
  }
}

const notifyUpdateAvailable = () => {
  if (updateReady) return
  updateReady = true
  window.dispatchEvent(new CustomEvent('4gms-pwa-update-available'))
}

// Preserve update readiness even if the worker finishes before the Vue shell installs its listener.
export const isPwaUpdateAvailable = () => updateReady

// Notify the login screen whenever the browser install capability changes.
const notifyInstallStateChanged = () => {
  window.dispatchEvent(new CustomEvent('4gms-pwa-install-state-changed'))
}


// Capture Chromium's install event only while the login screen can actually expose the custom install action.
export const setPwaInstallPromptCaptureEnabled = (enabled: boolean) => {
  installPromptCaptureEnabled = enabled

  if (!enabled && deferredInstallPrompt) {
    deferredInstallPrompt = null
    notifyInstallStateChanged()
  }
}

// Detect whether 4GMs is already running as an installed standalone application.
export const isPwaInstalled = () => {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return false
  }

  const iosNavigator = navigator as Navigator & { standalone?: boolean }
  return window.matchMedia('(display-mode: standalone)').matches || iosNavigator.standalone === true
}

// Expose the best installation experience supported by the current browser.
export const getPwaInstallState = (): PwaInstallState => {
  if (isPwaInstalled()) {
    return 'installed'
  }

  if (deferredInstallPrompt) {
    return 'prompt'
  }

  if (typeof navigator !== 'undefined' && /iPad|iPhone|iPod/i.test(navigator.userAgent)) {
    return 'ios'
  }

  return 'manual'
}

// Trigger the browser-native PWA installation dialog after a user gesture.
export const promptPwaInstall = async () => {
  if (!deferredInstallPrompt) {
    return false
  }

  const prompt = deferredInstallPrompt
  await prompt.prompt()
  const choice = await prompt.userChoice
  deferredInstallPrompt = null
  notifyInstallStateChanged()

  return choice.outcome === 'accepted'
}

const observeInstallingWorker = (worker: ServiceWorker | null) => {
  if (!worker || observedWorkers.has(worker)) return
  observedWorkers.add(worker)

  const inspectWorkerState = () => {
    if (worker.state === 'installed' && navigator.serviceWorker.controller) {
      notifyUpdateAvailable()
    }
  }

  inspectWorkerState()
  worker.addEventListener('statechange', inspectWorkerState)
}

const inspectRegistration = (current: ServiceWorkerRegistration) => {
  if (current.waiting && navigator.serviceWorker.controller) {
    notifyUpdateAvailable()
  }

  observeInstallingWorker(current.installing)

  if (observedRegistrations.has(current)) return
  observedRegistrations.add(current)
  current.addEventListener('updatefound', () => {
    observeInstallingWorker(current.installing)
  })
}

// Check for a new build without allowing concurrent browser update jobs or surfacing transient network failures.
export const checkForPwaUpdate = () => {
  if (
    !registration
    || updateCheckPromise
    || document.visibilityState !== 'visible'
    || navigator.onLine === false
  ) {
    return updateCheckPromise ?? Promise.resolve()
  }

  updateCheckPromise = registration.update()
    .then(current => {
      registration = current
      inspectRegistration(current)
    })
    .catch(error => {
      console.warn('Service worker update check failed', error)
    })
    .finally(() => {
      updateCheckPromise = null
    })

  return updateCheckPromise
}

const requestVisiblePwaUpdateCheck = () => {
  void checkForPwaUpdate()
}

const startPwaUpdateMonitoring = () => {
  if (updateMonitoringStarted) return
  updateMonitoringStarted = true

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloadingForUpdate) {
      window.location.reload()
    }
  })

  document.addEventListener('visibilitychange', requestVisiblePwaUpdateCheck)
  window.addEventListener('focus', requestVisiblePwaUpdateCheck)
  window.addEventListener('online', requestVisiblePwaUpdateCheck)
  window.addEventListener('pageshow', requestVisiblePwaUpdateCheck)
  window.setInterval(requestVisiblePwaUpdateCheck, PWA_UPDATE_CHECK_INTERVAL_MS)
}

if (typeof window !== 'undefined') {
  // Defer Chromium's native prompt only when the login screen is present to avoid suppressing a banner elsewhere.
  window.addEventListener('beforeinstallprompt', event => {
    if (!installPromptCaptureEnabled) {
      return
    }

    event.preventDefault()
    deferredInstallPrompt = event as DeferredPwaInstallPrompt
    notifyInstallStateChanged()
  })

  // Hide the installation proposal immediately after the browser confirms installation.
  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null
    notifyInstallStateChanged()
  })
}

// Register the PWA service worker and surface updates without replacing the running app unexpectedly.
export const registerPwaServiceWorker = async () => {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) {
    return
  }

  registration = await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
  inspectRegistration(registration)
  startPwaUpdateMonitoring()
  await checkForPwaUpdate()
}

// Activate the waiting service worker only after the user accepts the update prompt.
export const applyPwaUpdate = () => {
  preservePwaUpdateRoute()

  if (!registration?.waiting) {
    window.location.reload()
    return
  }

  reloadingForUpdate = true
  registration.waiting.postMessage({ type: 'SKIP_WAITING' })
}
