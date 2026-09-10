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
  it('sends every unsaved notification template to the selected registered account with device diagnostics', async () => {
    const config = createTestConfig()
    const database = createDatabase(config.dataDir)
    const admin = createAuthenticatedUser(database, 'preview-admin@example.com', true)
    const recipient = createAuthenticatedUser(database, 'preview-recipient@example.com', false)
    const buildTemplatePayload = vi.fn(() => ({ title: 'Test', body: 'Aperçu', tag: 'preview' }))
    const sendToUserDetailed = vi.fn().mockResolvedValue({
      registeredDevices: 1,
      acceptedDevices: 1,
      failedDevices: 0,
      devices: [{ label: 'iPhone', status: 'accepted', statusCode: null, message: null }]
    })
    const notificationService = {
      buildTemplatePayload,
      sendToUserDetailed,
      getPublicKey: () => 'test-public-key'
    } as unknown as NotificationService
    const app = await createApp(config, {
      database,
      encryptionKey: Buffer.alloc(32, 4),
      logger: false,
      notificationService
    })
    const kinds: NotificationTemplateKind[] = [
      'planningReservation',
      'planningClosure',
      'planningAssignment',
      'sessionReminder',
      'gmAlert',
      'gmArrival',
      'feedback'
    ]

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
          payload: { template, recipientUserId: recipient.userId }
        })

        expect(response.statusCode, kind).toBe(200)
        expect(response.json()).toMatchObject({
          success: true,
          outcome: 'accepted',
          recipient: { id: recipient.userId, email: 'preview-recipient@example.com' },
          delivery: { registeredDevices: 1, acceptedDevices: 1, failedDevices: 0 },
          failureReasons: []
        })
        expect(buildTemplatePayload).toHaveBeenLastCalledWith(
          kind,
          expect.any(Object),
          expect.objectContaining({ tag: expect.stringContaining(`4gms-template-test-${kind}`) }),
          expect.objectContaining({ title: `Brouillon ${kind}` })
        )
        expect(sendToUserDetailed).toHaveBeenLastCalledWith(
          recipient.userId,
          expect.objectContaining({ title: 'Test' }),
          expect.objectContaining({ senderUserId: admin.userId })
        )
      }

      expect(sendToUserDetailed).toHaveBeenCalledTimes(kinds.length)
    } finally {
      await app.close()
    }
  })

  it('rejects unauthorized or invalid requests and reports missing Push devices honestly', async () => {
    const config = createTestConfig()
    const database = createDatabase(config.dataDir)
    const admin = createAuthenticatedUser(database, 'preview-admin-errors@example.com', true)
    const user = createAuthenticatedUser(database, 'preview-user@example.com', false)
    const sendToUserDetailed = vi.fn().mockResolvedValue({
      registeredDevices: 0,
      acceptedDevices: 0,
      failedDevices: 0,
      devices: []
    })
    const notificationService = {
      buildTemplatePayload: vi.fn(() => ({ title: 'Test', body: 'Aperçu', tag: 'preview' })),
      sendToUserDetailed,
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
      expect(sendToUserDetailed).not.toHaveBeenCalled()

      const missingRecipient = await app.inject({
        method: 'POST',
        url: '/api/admin/settings/notifications/feedback/test',
        headers: { cookie: admin.cookie },
        payload: { template: DEFAULT_NOTIFICATION_TEMPLATES.feedback, recipientUserId: 999_999 }
      })
      expect(missingRecipient.statusCode).toBe(404)
      expect(sendToUserDetailed).not.toHaveBeenCalled()

      const noDevice = await app.inject({
        method: 'POST',
        url: '/api/admin/settings/notifications/feedback/test',
        headers: { cookie: admin.cookie },
        payload: { template: DEFAULT_NOTIFICATION_TEMPLATES.feedback }
      })
      expect(noDevice.statusCode).toBe(200)
      expect(noDevice.json()).toMatchObject({
        success: false,
        outcome: 'failed',
        delivery: { registeredDevices: 0, acceptedDevices: 0, failedDevices: 0 }
      })
      expect(noDevice.json().failureReasons).toContain('Aucun appareil Push actif n’est enregistré pour ce compte.')
      expect(sendToUserDetailed).toHaveBeenLastCalledWith(
        admin.userId,
        expect.any(Object),
        expect.objectContaining({ senderUserId: admin.userId })
      )

      sendToUserDetailed.mockResolvedValueOnce({
        registeredDevices: 2,
        acceptedDevices: 1,
        failedDevices: 1,
        devices: [
          { label: 'Pixel', status: 'accepted', statusCode: null, message: null },
          { label: 'iPhone', status: 'expired', statusCode: 410, message: 'Abonnement expiré' }
        ]
      })
      const partial = await app.inject({
        method: 'POST',
        url: '/api/admin/settings/notifications/feedback/test',
        headers: { cookie: admin.cookie },
        payload: { template: DEFAULT_NOTIFICATION_TEMPLATES.feedback, recipientUserId: user.userId }
      })
      expect(partial.statusCode).toBe(200)
      expect(partial.json()).toMatchObject({
        success: true,
        outcome: 'partial',
        recipient: { id: user.userId, email: 'preview-user@example.com' },
        delivery: { registeredDevices: 2, acceptedDevices: 1, failedDevices: 1 },
        failureReasons: ['iPhone : Abonnement expiré']
      })
    } finally {
      await app.close()
    }
  })
})
