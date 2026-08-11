import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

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
    expect(serviceWorker).toContain("'/logo-light.svg'")
  })
  it('generates a distinct tag for every test notification', () => {
    const pushRoute = readAsset('src/backend/routes/push.ts')

    expect(pushRoute).toContain('`4gms-test-${Date.now()}`')
  })

  it('checks for a waiting PWA update immediately after registration', () => {
    const pwaSource = readAsset('src/frontend/pwa.ts')

    expect(pwaSource).toContain('void registration.update()')
    expect(pwaSource).toContain('4gms-pwa-update-available')
  })

})
