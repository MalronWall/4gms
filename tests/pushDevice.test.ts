import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import webpush from 'web-push'
import { sendDueSessionExpiryNotices } from '../src/backend/jobs/sessionExpiryNotice.js'
import { LogService } from '../src/backend/services/logService.js'
import { NotificationService } from '../src/backend/services/notificationService.js'
import { createApp } from '../src/backend/app.js'
import type { AppConfig } from '../src/backend/config.js'
import { hashSessionToken, SESSION_COOKIE_NAME } from '../src/backend/lib/auth.js'
import {
  createDatabase,
  createNotificationHistoryEntry,
  createSession,
  createUser,
  listPushSubscriptionsForUser,
  MISSING_PUSH_DEVICE_ERROR_MESSAGE
} from '../src/backend/lib/database.js'
import { detectPushDeviceLabel } from '../src/backend/routes/push.js'

describe('push device labels', () => {
  it('prefers the browser-provided smartphone model when available', () => {
    expect(detectPushDeviceLabel('Mozilla/5.0 (Linux; Android 16)', 'SM-S928B')).toBe('SM-S928B')
  })

  it('extracts a concise Android model from the user agent', () => {
    expect(detectPushDeviceLabel('Mozilla/5.0 (Linux; Android 15; Pixel 9 Pro Build/AP4A) Chrome/150.0')).toBe('Pixel 9 Pro')
  })

  it('returns only the browser name for desktop subscriptions', () => {
    expect(detectPushDeviceLabel('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/150.0 Safari/537.36')).toBe('Chrome')
    expect(detectPushDeviceLabel('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/150.0 Safari/537.36 Edg/150.0')).toBe('Edge')
  })
})

describe('push device warning', () => {
  it('exposes the latest missing-device history error only to its authenticated account', async () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-push-warning-'))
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
    const userId = createUser(database, 'push-warning@example.com', 'hash', false)
    const token = 'push-warning-token'
    createSession(database, hashSessionToken(token), userId, '2099-01-01T00:00:00.000Z')
    const warningId = Number(createNotificationHistoryEntry(database, {
      userId,
      direction: 'received',
      status: 'error',
      title: 'Rappel',
      body: 'Test',
      errorMessage: MISSING_PUSH_DEVICE_ERROR_MESSAGE
    }))
    const app = await createApp(config, { database, encryptionKey: Buffer.alloc(32, 27), logger: false })

    try {
      const anonymous = await app.inject({ method: 'GET', url: '/api/push/device-warning' })
      expect(anonymous.statusCode).toBe(401)

      const response = await app.inject({
        method: 'GET',
        url: '/api/push/device-warning',
        headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` }
      })
      expect(response.statusCode).toBe(200)
      expect(response.json()).toEqual({ warning: { id: warningId, createdAt: expect.any(String) } })
    } finally {
      await app.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })
})


describe('Push maintenance and session expiration', () => {
  it('warns only the expiring installation once, renews a valid session, and repairs an HTTP 410', async () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-push-repair-'))
    const config: AppConfig = {
      host: '127.0.0.1', port: 3000, dataDir, cookieSecure: false, sessionTtlDays: 30,
      timezone: 'Europe/Paris', isProduction: false
    }
    const database = createDatabase(dataDir)
    const logService = new LogService(dataDir, database)
    const notificationService = new NotificationService(dataDir, database, logService)
    const userId = createUser(database, 'devices@example.test', 'hash', false)
    const day = 86_400_000
    const sessionA = 'expiring-browser'
    const sessionB = 'another-browser'
    const expiresA = new Date(Date.now() + day / 2 - 60_000)
    createSession(database, hashSessionToken(sessionA), userId, expiresA.toISOString())
    createSession(database, hashSessionToken(sessionB), userId, new Date(Date.now() + day * 10).toISOString())
    const app = await createApp(config, { database, encryptionKey: Buffer.alloc(32, 32), logService, notificationService })
    const send = vi.spyOn(webpush, 'sendNotification').mockResolvedValue({ statusCode: 201, body: '', headers: {} })
    const auth = (token: string) => ({ cookie: SESSION_COOKIE_NAME + '=' + token })
    const subscribe = (token: string, endpoint: string, replaceEndpoint?: string) => app.inject({
      method: 'POST', url: '/api/push/subscriptions', headers: auth(token),
      payload: { endpoint, replaceEndpoint, userAgent: 'iPhone', keys: { p256dh: 'p256dh', auth: 'auth' } }
    })
    const oldEndpoint = 'https://push.example.test/old'
    const newEndpoint = 'https://push.example.test/new'
    const otherEndpoint = 'https://push.example.test/other'
    try {
      expect((await subscribe(sessionA, oldEndpoint)).json()).toEqual({ success: true })
      expect((await subscribe(sessionB, otherEndpoint)).json()).toEqual({ success: true })

      await sendDueSessionExpiryNotices(database, notificationService)
      await sendDueSessionExpiryNotices(database, notificationService)
      expect(send).toHaveBeenCalledTimes(1)
      expect(send).toHaveBeenCalledWith(
        expect.objectContaining({ endpoint: oldEndpoint }),
        expect.stringContaining('connexion 4GMs expire bientôt'),
        expect.objectContaining({ TTL: expect.any(Number) })
      )
      expect(listPushSubscriptionsForUser(database, userId, undefined, new Date(expiresA.getTime() + 1000)).map(device => device.endpoint))
        .toEqual([otherEndpoint])

      const renewal = await app.inject({ url: '/api/auth/me', headers: auth(sessionA) })
      expect(renewal.headers['set-cookie']).toContain(SESSION_COOKIE_NAME + '=' + sessionA)
      expect(listPushSubscriptionsForUser(database, userId, undefined, new Date(expiresA.getTime() + 1000))).toHaveLength(2)

      send.mockRejectedValueOnce({ statusCode: 410 })
      const expired = await notificationService.sendToUserDetailed(userId, { title: 'Test', body: 'Test' }, { sessionHash: hashSessionToken(sessionA) })
      expect(expired.devices).toMatchObject([{ status: 'expired', statusCode: 410 }])
      expect(await subscribe(sessionA, oldEndpoint)).toMatchObject({ statusCode: 200 })
      expect((await subscribe(sessionA, oldEndpoint)).json()).toEqual({ success: false, renew: true })
      expect((await subscribe(sessionA, newEndpoint, oldEndpoint)).json()).toEqual({ success: true })
      expect(listPushSubscriptionsForUser(database, userId).map(device => device.endpoint)).toEqual([otherEndpoint, newEndpoint])
    } finally {
      send.mockRestore()
      await app.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })
})
