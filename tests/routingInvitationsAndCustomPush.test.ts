import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../src/backend/app.js'
import type { AppConfig } from '../src/backend/config.js'
import { hashSessionToken, SESSION_COOKIE_NAME } from '../src/backend/lib/auth.js'
import { createDatabase, createSession, createUser } from '../src/backend/lib/database.js'
import type { NotificationService } from '../src/backend/services/notificationService.js'
import {
  buildInvitationUrl,
  clearPendingInvitation,
  isMobileOrTablet,
  persistPendingInvitation,
  readPendingInvitation
} from '../src/frontend/invitation.js'
import { parseAppRoute, ROUTE_MODALS } from '../src/frontend/navigation.js'

const directories: string[] = []
const read = (relativePath: string) => readFileSync(path.resolve(process.cwd(), relativePath), 'utf8')

afterEach(() => {
  while (directories.length) {
    const directory = directories.pop()
    if (directory) rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})

describe('canonical application routes and invitations', () => {
  it('parses every page family, nested tab, modal and legacy deep link deterministically', () => {
    expect(parseAppRoute('/setup')).toMatchObject({ setupScreen: true, authScreen: null })
    expect(parseAppRoute('/planning?view=timeline')).toMatchObject({ appTab: 'planning', modal: null })
    expect(parseAppRoute('/stats?modal=stats-compensation')).toMatchObject({ appTab: 'stats', modal: 'stats-compensation' })
    expect(parseAppRoute('/settings/notifications?modal=notification-guide')).toMatchObject({
      appTab: 'settings',
      settingsTab: 'notifications',
      modal: 'notification-guide'
    })
    expect(parseAppRoute('/admin/history?modal=notification-recipients&historyId=sent-12')).toMatchObject({
      appTab: 'admin',
      adminTab: 'history',
      modal: 'notification-recipients'
    })
    expect(parseAppRoute('/invite/AB12-CD34')).toMatchObject({
      authScreen: 'register',
      invitationCode: 'AB12-CD34'
    })
    expect(parseAppRoute('/?tab=admin&adminTab=logs')).toMatchObject({
      appTab: 'admin',
      adminTab: 'logs',
      isLegacy: true
    })
    expect(() => parseAppRoute('/invite/%E0%A4%A')).not.toThrow()
    expect([...ROUTE_MODALS]).toEqual(expect.arrayContaining([
      'alerts',
      'availability',
      'unrecorded-sessions',
      'record-session',
      'full-planning',
      'full-planning-booking',
      'add-affiliation',
      'verify-affiliation',
      'stats-compensation',
      'notification-guide',
      'account',
      'notification-test',
      'feedback-create',
      'feedback',
      'notification-recipients'
    ]))
  })

  it('builds the public invitation URL and preserves its code across an installed-app restart', () => {
    const values = new Map<string, string>()
    const storage = {
      setItem: (key: string, value: string) => values.set(key, value),
      getItem: (key: string) => values.get(key) ?? null,
      removeItem: (key: string) => values.delete(key)
    }

    expect(buildInvitationUrl('ab12 cd34')).toBe('https://4gms.mwserver.fr/invite/AB12-CD34')
    expect(persistPendingInvitation('ab12-cd34', storage)).toBe('AB12-CD34')
    expect(readPendingInvitation(storage)).toBe('AB12-CD34')
    clearPendingInvitation(storage)
    expect(readPendingInvitation(storage)).toBeNull()
    expect(isMobileOrTablet('Mozilla/5.0 (Linux; Android 15; Pixel 9) Mobile')).toBe(true)
    expect(isMobileOrTablet('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5)).toBe(true)
    expect(isMobileOrTablet('Mozilla/5.0 (Windows NT 10.0; Win64; x64)', 0)).toBe(false)
  })

  it('binds each current routed modal and future routing rule in the application sources', () => {
    const app = read('src/frontend/App.vue')
    const planning = read('src/frontend/views/PlanningView.vue')
    const settings = read('src/frontend/views/SettingsView.vue')
    const stats = read('src/frontend/views/StatsView.vue')
    const admin = read('src/frontend/views/AdminView.vue')
    const projectPrompt = read('AI_PROJECT_PROMPT.txt')

    expect(app).toContain("openRouteModal('alerts')")
    expect(planning).toContain("openRouteModal('availability'")
    expect(planning).toContain("openRouteModal('record-session'")
    expect(planning).toContain("openRouteModal('full-planning'")
    expect(planning).toContain("openRouteModal('full-planning-booking'")
    expect(planning).toContain('day: fullPlanningDayKey.value')
    expect(planning).toContain("route.modal === 'verify-affiliation'")
    expect(settings).toContain("openRouteModal('notification-guide')")
    expect(stats).toContain("openRouteModal('stats-compensation')")
    expect(stats).toContain("navigateTo(routeUrl, { replace: true })")
    expect(stats).toContain("@click=\"selectStatsMode('rooms')\"")
    expect(admin).toContain("openRouteModal('account'")
    expect(admin).toContain("openRouteModal('feedback-create')")
    expect(admin).toContain("openRouteModal('notification-recipients'")
    expect(admin).toContain('NOTIFICATION_RECIPIENTS_STORAGE_KEY')
    expect(projectPrompt).toContain('Chaque page, vue, tab et modale possède obligatoirement une route canonique')
  })
})

describe('administrator custom Push notifications', () => {
  it('validates the target and sends the custom content to all devices through one audited service call', async () => {
    const dataDir = mkdtempSync(path.join(tmpdir(), '4gms-custom-push-'))
    directories.push(dataDir)
    const config: AppConfig = {
      host: '127.0.0.1',
      port: 3000,
      dataDir,
      cookieSecure: false,
      sessionTtlDays: 30,
      timezone: 'Europe/Paris',
      isProduction: false
    }
    const database = createDatabase(dataDir)
    const adminId = createUser(database, 'custom-push-admin@example.com', 'hash', true)
    const userId = createUser(database, 'custom-push-user@example.com', 'hash', false)
    const adminToken = 'custom-push-admin-token'
    const userToken = 'custom-push-user-token'
    createSession(database, hashSessionToken(adminToken), adminId, '2099-01-01T00:00:00.000Z')
    createSession(database, hashSessionToken(userToken), userId, '2099-01-01T00:00:00.000Z')
    const sendToUserDetailed = vi.fn().mockResolvedValue({
      registeredDevices: 3,
      acceptedDevices: 2,
      failedDevices: 1,
      devices: [
        { label: 'Pixel', status: 'accepted', statusCode: null, message: null },
        { label: 'iPad', status: 'accepted', statusCode: null, message: null },
        { label: 'PC', status: 'failed', statusCode: 500, message: 'Échec fournisseur' }
      ]
    })
    const notificationService = {
      sendToUserDetailed,
      getPublicKey: () => 'test-public-key',
      buildTemplatePayload: vi.fn()
    } as unknown as NotificationService
    const app = await createApp(config, {
      database,
      encryptionKey: Buffer.alloc(32, 24),
      logger: false,
      notificationService
    })

    try {
      const forbidden = await app.inject({
        method: 'POST',
        url: '/api/admin/notifications/custom',
        headers: { cookie: `${SESSION_COOKIE_NAME}=${userToken}` },
        payload: { userId, title: 'Maintenance', body: 'Fermeture à 22 h' }
      })
      expect(forbidden.statusCode).toBe(403)

      const invalid = await app.inject({
        method: 'POST',
        url: '/api/admin/notifications/custom',
        headers: { cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
        payload: { userId, title: '', body: 'Contenu' }
      })
      expect(invalid.statusCode).toBe(400)
      expect(sendToUserDetailed).not.toHaveBeenCalled()

      const response = await app.inject({
        method: 'POST',
        url: '/api/admin/notifications/custom',
        headers: { cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
        payload: { userId, title: 'Maintenance', body: 'Fermeture à 22 h' }
      })
      expect(response.statusCode).toBe(200)
      expect(response.json()).toMatchObject({
        success: true,
        outcome: 'partial',
        recipient: { id: userId, email: 'custom-push-user@example.com' },
        delivery: { registeredDevices: 3, acceptedDevices: 2, failedDevices: 1 }
      })
      expect(sendToUserDetailed).toHaveBeenCalledTimes(1)
      expect(sendToUserDetailed).toHaveBeenCalledWith(
        userId,
        expect.objectContaining({
          title: 'Maintenance',
          body: 'Fermeture à 22 h',
          url: '/planning',
          clickHandler: { behavior: 'navigate', url: '/planning' }
        }),
        expect.objectContaining({ senderUserId: adminId })
      )
    } finally {
      await app.close()
    }
  })
})
