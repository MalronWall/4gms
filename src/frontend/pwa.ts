let registration: ServiceWorkerRegistration | null = null
let reloadingForUpdate = false

const notifyUpdateAvailable = () => {
  window.dispatchEvent(new CustomEvent('4gms-pwa-update-available'))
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
