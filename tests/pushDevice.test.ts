import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/backend/app.js'
import type { AppConfig } from '../src/backend/config.js'
import { hashSessionToken, SESSION_COOKIE_NAME } from '../src/backend/lib/auth.js'
import {
  createDatabase,
  createNotificationHistoryEntry,
  createSession,
  createUser,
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
