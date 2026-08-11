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
let reloadingForUpdate = false

const notifyUpdateAvailable = () => {
  window.dispatchEvent(new CustomEvent('4gms-pwa-update-available'))
}

// Notify the login screen whenever the browser install capability changes.
const notifyInstallStateChanged = () => {
  window.dispatchEvent(new CustomEvent('4gms-pwa-install-state-changed'))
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

const inspectRegistration = (current: ServiceWorkerRegistration) => {
  if (current.waiting && navigator.serviceWorker.controller) {
    notifyUpdateAvailable()
  }

  current.addEventListener('updatefound', () => {
    const worker = current.installing

    if (!worker) {
      return
    }

    worker.addEventListener('statechange', () => {
      if (worker.state === 'installed' && navigator.serviceWorker.controller) {
        notifyUpdateAvailable()
      }
    })
  })
}

if (typeof window !== 'undefined') {
  // Save Chromium's one-shot install event so the login screen can offer an explicit install button.
  window.addEventListener('beforeinstallprompt', event => {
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
  void registration.update()

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloadingForUpdate) {
      window.location.reload()
    }
  })

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      void registration?.update()
    }
  })

  window.setInterval(() => {
    void registration?.update()
  }, 30 * 60 * 1000)
}

// Activate the waiting service worker only after the user accepts the update prompt.
export const applyPwaUpdate = () => {
  if (!registration?.waiting) {
    window.location.reload()
    return
  }

  reloadingForUpdate = true
  registration.waiting.postMessage({ type: 'SKIP_WAITING' })
}
