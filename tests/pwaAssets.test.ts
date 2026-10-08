import { existsSync, readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import { setStaticAssetHeaders } from '../src/backend/app.js'

// Read a project text asset from the repository root.
const readAsset = (path: string) => readFileSync(path, 'utf8')

describe('PWA branding assets', () => {
  it('ships the redesigned 4GMs SVG logo and favicon', () => {
    expect(readAsset('public/logo.svg')).toContain('<title id="title">4GMs</title>')
    expect(readAsset('public/logo.svg')).toContain('chronomètre')
    expect(readAsset('public/logo.svg')).toContain('fill="url(#fourRed)"')
    expect(readAsset('public/logo.svg')).toContain('<rect x="40" y="0" width="18" height="8"')
    expect(readAsset('public/favicon.svg')).toContain('aria-label="4GMs"')
    expect(readAsset('public/favicon.svg')).toContain('fill="#e5233f"')
    expect(readAsset('public/logo-light.svg')).toContain('<title id="title">4GMs</title>')
    expect(existsSync('public/icons/icon-192.png')).toBe(true)
    expect(existsSync('public/icons/icon-512.png')).toBe(true)
    expect(existsSync('public/icons/notification-badge.png')).toBe(true)
  })

  it('keeps manifest icons and the neutral dark theme configured', () => {
    const manifest = JSON.parse(readAsset('public/manifest.webmanifest')) as {
      theme_color: string
      icons: Array<{ src: string; sizes: string }>
    }

    expect(manifest.theme_color).toBe('#0b0b0c')
    expect(manifest.icons).toEqual(expect.arrayContaining([
      expect.objectContaining({ src: '/icons/icon-192.png', sizes: '192x192' }),
      expect.objectContaining({ src: '/icons/icon-512.png', sizes: '512x512' })
    ]))
  })

  it('handles Web Push notifications in the service worker', () => {
    const serviceWorker = readAsset('public/sw.js')

    expect(serviceWorker).toContain("addEventListener('push'")
    expect(serviceWorker).toContain("addEventListener('notificationclick'")
    expect(serviceWorker).toContain('const message = event.data')
    expect(serviceWorker).toContain("message.type === 'SKIP_WAITING'")
    expect(serviceWorker).toContain('renotify: true')
    expect(serviceWorker).toContain("badge: '/icons/notification-badge.png'")
    expect(serviceWorker).toContain('actionHandlers: Object.fromEntries(')
    expect(serviceWorker).toContain("actionHandler?.behavior === 'close'")
    expect(serviceWorker).toContain("explicitAction.startsWith('close:')")
    expect(serviceWorker).toContain("actionHandler?.behavior === 'close' || !actionHandler")
    expect(serviceWorker).toContain("actionHandler?.behavior === 'arrive'")
    expect(serviceWorker).toContain("credentials: 'include'")
    expect(serviceWorker).toContain("'/logo-light.svg'")
  })

  it('closes explicit and stale notification actions without opening the application', async () => {
    const listeners = new Map<string, (event: Record<string, unknown>) => void>()
    const matchAll = vi.fn().mockResolvedValue([])
    const openWindow = vi.fn()
    const self = {
      addEventListener: (type: string, listener: (event: Record<string, unknown>) => void) => listeners.set(type, listener),
      clients: { claim: vi.fn(), matchAll, openWindow },
      location: { origin: 'https://4gms.test' },
      registration: { showNotification: vi.fn() },
      skipWaiting: vi.fn()
    }
    const caches = {
      open: vi.fn(),
      keys: vi.fn().mockResolvedValue([]),
      delete: vi.fn(),
      match: vi.fn()
    }

    runInNewContext(readAsset('public/sw.js'), { self, caches, fetch: vi.fn(), URL, Promise })
    const notificationClick = listeners.get('notificationclick')
    expect(notificationClick).toBeTypeOf('function')

    for (const action of ['close:gmArrival:0', 'legacy-action-without-handler']) {
      const waits: Promise<unknown>[] = []
      const close = vi.fn()
      notificationClick?.({
        action,
        notification: {
          close,
          data: {
            url: '/should-never-open',
            actionHandlers: action.startsWith('close:')
              ? { [action]: { behavior: 'navigate', url: '/should-never-open' } }
              : {}
          }
        },
        waitUntil: (promise: Promise<unknown>) => waits.push(promise)
      })

      await Promise.all(waits)
      expect(close).toHaveBeenCalledOnce()
    }

    expect(matchAll).not.toHaveBeenCalled()
    expect(openWindow).not.toHaveBeenCalled()
  })

  it('generates a distinct tag for every test notification', () => {
    const pushRoute = readAsset('src/backend/routes/push.ts')

    expect(pushRoute).toContain('`4gms-test-${Date.now()}`')
  })

  it('replaces duplicate planning notifications instead of creating Android group placeholders', () => {
    const notificationService = readAsset('src/backend/services/notificationService.ts')

    expect(notificationService).toContain('tag: `planning-${item.cacheKey}`')
    expect(notificationService).toContain('tag: `planning-closure-${item.cacheKey}`')
    expect(notificationService).toContain('tag: `planning-assignment-${item.cacheKey}`')
    expect(notificationService).not.toMatch(/planning[^`]*\$\{Date\.now\(\)\}/)
  })

  it('checks for a waiting PWA update immediately after registration', () => {
    const pwaSource = readAsset('src/frontend/pwa.ts')
    const appSource = readAsset('src/frontend/App.vue')
    const backendSource = readAsset('src/backend/app.ts')

    expect(pwaSource).toContain('await checkForPwaUpdate()')
    expect(pwaSource).toContain('4gms-pwa-update-available')
    expect(pwaSource).toContain('observeInstallingWorker(current.installing)')
    expect(pwaSource).toContain('const PWA_UPDATE_CHECK_INTERVAL_MS = 60_000')
    expect(pwaSource).toContain("window.addEventListener('focus', requestVisiblePwaUpdateCheck)")
    expect(pwaSource).toContain("window.addEventListener('online', requestVisiblePwaUpdateCheck)")
    expect(pwaSource).toContain("window.addEventListener('pageshow', requestVisiblePwaUpdateCheck)")
    expect(pwaSource).toContain('updateCheckPromise = registration.update()')
    expect(pwaSource).toContain("const PWA_UPDATE_ROUTE_STORAGE_KEY = '4gms-pwa-update-route'")
    expect(pwaSource).toContain('export const restorePwaUpdateRoute')
    expect(pwaSource).toMatch(/export const applyPwaUpdate[\s\S]*?preservePwaUpdateRoute\(\)/)
    expect(readAsset('src/frontend/App.vue')).toMatch(/restorePwaUpdateRoute\(\)[\s\S]*?startBrowserNavigation\(\)/)
    expect(appSource).toContain('watch(activeTab, () => {')
    expect(appSource).toContain('void checkForPwaUpdate()')
    expect(appSource).toContain('if (isPwaUpdateAvailable()) showUpdatePrompt()')
    expect(backendSource).toContain("path.basename(filePath) !== 'sw.js'")
    expect(backendSource).toContain("response.header('Cache-Control', 'no-store, no-cache, must-revalidate')")
    expect(readAsset('public/sw.js')).toContain('__4GMS_BUILD_ID__')
  })

  it('serves only the service worker with explicit anti-cache headers', () => {
    const header = vi.fn()
    setStaticAssetHeaders({ header }, 'C:/app/dist/frontend/sw.js')
    expect(header).toHaveBeenCalledWith('Cache-Control', 'no-store, no-cache, must-revalidate')
    expect(header).toHaveBeenCalledWith('Service-Worker-Allowed', '/')

    header.mockClear()
    setStaticAssetHeaders({ header }, 'C:/app/dist/frontend/assets/index.js')
    expect(header).not.toHaveBeenCalled()
  })

  it('offers explicit PWA installation from the login screen with browser and iOS fallbacks', () => {
    const pwaSource = readAsset('src/frontend/pwa.ts')
    const login = readAsset('src/frontend/views/LoginView.vue')

    expect(pwaSource).toContain("addEventListener('beforeinstallprompt'")
    expect(pwaSource).toContain("addEventListener('appinstalled'")
    expect(pwaSource).toContain('export const promptPwaInstall')
    expect(pwaSource).toContain('export const setPwaInstallPromptCaptureEnabled')
    expect(pwaSource).toContain('if (!installPromptCaptureEnabled)')
    expect(pwaSource).toContain("window.matchMedia('(display-mode: standalone)').matches")
    expect(login).toContain('Installer l’application 4GMs')
    expect(login).toContain('Pour bénéficier au mieux de toutes les fonctionnalités')
    expect(login).toContain("pwaInstallState === 'prompt'")
    expect(login).toContain('setPwaInstallPromptCaptureEnabled(true)')
    expect(login).toContain('setPwaInstallPromptCaptureEnabled(false)')
    expect(login).toContain('Sur iPhone ou iPad')
  })

})
