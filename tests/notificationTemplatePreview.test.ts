import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../src/backend/app.js'
import type { AppConfig } from '../src/backend/config.js'
import { hashSessionToken, SESSION_COOKIE_NAME } from '../src/backend/lib/auth.js'
import { createDatabase, createSession, createUser } from '../src/backend/lib/database.js'
import type { NotificationService } from '../src/backend/services/notificationService.js'
import {
  DEFAULT_NOTIFICATION_TEMPLATES,
  type NotificationTemplateKind
} from '../src/backend/services/notificationSettings.js'

const directories: string[] = []

const createTestConfig = (): AppConfig => {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-notification-preview-'))
  directories.push(dataDir)

  return {
    host: '127.0.0.1',
    port: 3000,
    dataDir,
    cookieSecure: false,
    sessionTtlDays: 30,
    timezone: 'Europe/Paris',
    isProduction: false
  }
}

const createAuthenticatedUser = (
  database: ReturnType<typeof createDatabase>,
  email: string,
  isAdmin: boolean
) => {
  const userId = createUser(database, email, 'unused-test-hash', isAdmin)
  const token = `${isAdmin ? 'admin' : 'user'}-notification-preview-token`
  createSession(database, hashSessionToken(token), userId, '2099-01-01T00:00:00.000Z')
  return { userId, cookie: `${SESSION_COOKIE_NAME}=${token}` }
}

afterEach(() => {
  while (directories.length) {
    const directory = directories.pop()
    if (directory) rmSync(directory, { recursive: true, force: true })
  }
})

describe('administrator notification template previews', () => {
  it('sends every unsaved notification template only to the requesting administrator', async () => {
    const config = createTestConfig()
    const database = createDatabase(config.dataDir)
    const admin = createAuthenticatedUser(database, 'preview-admin@example.com', true)
    const buildTemplatePayload = vi.fn(() => ({ title: 'Test', body: 'Aperçu', tag: 'preview' }))
    const sendToUser = vi.fn().mockResolvedValue(1)
    const notificationService = {
      buildTemplatePayload,
      sendToUser,
      getPublicKey: () => 'test-public-key'
    } as unknown as NotificationService
    const app = await createApp(config, {
      database,
      encryptionKey: Buffer.alloc(32, 4),
      logger: false,
      notificationService
    })
    const kinds: NotificationTemplateKind[] = ['planningReservation', 'gmAlert', 'gmArrival', 'feedback']

    try {
      for (const kind of kinds) {
        const template = {
          ...DEFAULT_NOTIFICATION_TEMPLATES[kind],
          title: `Brouillon ${kind}`
        }
        const response = await app.inject({
          method: 'POST',
          url: `/api/admin/settings/notifications/${kind}/test`,
          headers: { cookie: admin.cookie },
          payload: { template }
        })

        expect(response.statusCode, kind).toBe(200)
        expect(response.json()).toEqual({ success: true, sent: 1 })
        expect(buildTemplatePayload).toHaveBeenLastCalledWith(
          kind,
          expect.any(Object),
          expect.objectContaining({ previewActions: true }),
          expect.objectContaining({ title: `Brouillon ${kind}` })
        )
        expect(sendToUser).toHaveBeenLastCalledWith(
          admin.userId,
          expect.objectContaining({ title: 'Test' }),
          expect.objectContaining({ senderUserId: admin.userId })
        )
      }

      expect(sendToUser).toHaveBeenCalledTimes(kinds.length)
    } finally {
      await app.close()
    }
  })

  it('rejects non-admins, invalid drafts and missing active Push devices', async () => {
    const config = createTestConfig()
    const database = createDatabase(config.dataDir)
    const admin = createAuthenticatedUser(database, 'preview-admin-errors@example.com', true)
    const user = createAuthenticatedUser(database, 'preview-user@example.com', false)
    const sendToUser = vi.fn().mockResolvedValue(0)
    const notificationService = {
      buildTemplatePayload: vi.fn(() => ({ title: 'Test', body: 'Aperçu', tag: 'preview' })),
      sendToUser,
      getPublicKey: () => 'test-public-key'
    } as unknown as NotificationService
    const app = await createApp(config, {
      database,
      encryptionKey: Buffer.alloc(32, 5),
      logger: false,
      notificationService
    })

    try {
      const forbidden = await app.inject({
        method: 'POST',
        url: '/api/admin/settings/notifications/feedback/test',
        headers: { cookie: user.cookie },
        payload: { template: DEFAULT_NOTIFICATION_TEMPLATES.feedback }
      })
      expect(forbidden.statusCode).toBe(403)

      const unknown = await app.inject({
        method: 'POST',
        url: '/api/admin/settings/notifications/unknown/test',
        headers: { cookie: admin.cookie },
        payload: { template: DEFAULT_NOTIFICATION_TEMPLATES.feedback }
      })
      expect(unknown.statusCode).toBe(404)

      const invalid = await app.inject({
        method: 'POST',
        url: '/api/admin/settings/notifications/feedback/test',
        headers: { cookie: admin.cookie },
        payload: {
          template: {
            ...DEFAULT_NOTIFICATION_TEMPLATES.feedback,
            title: '{variable_inconnue}'
          }
        }
      })
      expect(invalid.statusCode).toBe(400)
      expect(sendToUser).not.toHaveBeenCalled()

      const noDevice = await app.inject({
        method: 'POST',
        url: '/api/admin/settings/notifications/feedback/test',
        headers: { cookie: admin.cookie },
        payload: { template: DEFAULT_NOTIFICATION_TEMPLATES.feedback }
      })
      expect(noDevice.statusCode).toBe(409)
      expect(noDevice.json().message).toContain('Aucun appareil Push actif')
    } finally {
      await app.close()
    }
  })
})
