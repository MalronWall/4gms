import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import webpush from 'web-push'
import {
  createDatabase,
  createNotificationHistoryEntry,
  createUser,
  countUnreadNotificationHistoryErrors,
  getLatestNotificationDeviceError,
  getNotificationHistoryRetryTarget,
  listNotificationHistory,
  listPushSubscriptionsForUser,
  markNotificationHistoryErrorsRead,
  MISSING_PUSH_DEVICE_ERROR_MESSAGE,
  setUserAdmin,
  upsertPushSubscription
} from '../src/backend/lib/database.js'
import type { LogService } from '../src/backend/services/logService.js'
import { NotificationService } from '../src/backend/services/notificationService.js'

const root = path.resolve(process.cwd())
const read = (file: string) => readFileSync(path.join(root, file), 'utf8')

describe('administrator notification history', () => {
  it('reports accepted and expired devices independently while invalidating stale subscriptions for renewal', async () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-notification-delivery-report-'))
    const database = createDatabase(dataDir)
    const logService = { write: vi.fn() } as unknown as LogService
    const sendNotification = vi.spyOn(webpush, 'sendNotification')
      .mockResolvedValueOnce({ statusCode: 201 } as never)
      .mockRejectedValueOnce(Object.assign(new Error('Gone'), { statusCode: 410 }))
      .mockRejectedValueOnce(Object.assign(new Error('Forbidden'), { statusCode: 403 }))

    try {
      const senderUserId = createUser(database, 'delivery-sender@example.com', 'hash', false)
      const userId = createUser(database, 'delivery-report@example.com', 'hash', false)
      upsertPushSubscription(database, userId, {
        endpoint: 'https://push.example.test/active',
        p256dh: 'active-key',
        auth: 'active-auth',
        deviceLabel: 'Pixel actif',
        userAgent: null
      })
      upsertPushSubscription(database, userId, {
        endpoint: 'https://push.example.test/expired',
        p256dh: 'expired-key',
        auth: 'expired-auth',
        deviceLabel: 'iPhone expiré',
        userAgent: null
      })
      upsertPushSubscription(database, userId, {
        endpoint: 'https://push.example.test/rejected',
        p256dh: 'rejected-key',
        auth: 'rejected-auth',
        deviceLabel: 'Safari refusé',
        userAgent: null
      })
      const service = new NotificationService(dataDir, database, logService)
      const report = await service.sendToUserDetailed(userId, { title: 'Test', body: 'Diagnostic' }, {
        senderUserId,
        historyBatchId: 'delivery-devices'
      })

      expect(report).toEqual({
        registeredDevices: 3,
        acceptedDevices: 1,
        failedDevices: 2,
        devices: [
          { label: 'Pixel actif', status: 'accepted', statusCode: null, message: null },
          {
            label: 'iPhone expiré',
            status: 'expired',
            statusCode: 410,
            message: 'Abonnement Push expiré, à renouveler à la réouverture de 4GMs (HTTP 410)'
          },
          {
            label: 'Safari refusé',
            status: 'failed',
            statusCode: 403,
            message: 'Authentification Push refusée par le fournisseur (HTTP 403)'
          }
        ]
      })
      expect(listPushSubscriptionsForUser(database, userId).map(subscription => subscription.deviceLabel)).toEqual([
        'Pixel actif',
        'Safari refusé'
      ])
      const receivedEntry = listNotificationHistory(database, { userSearch: 'delivery-report@', direction: 'received' })[0]
      const sentEntry = listNotificationHistory(database, { userSearch: 'delivery-sender@', direction: 'sent' })[0]
      expect(receivedEntry?.devices).toEqual(report.devices)
      expect(sentEntry?.devices).toEqual(report.devices)
      expect(sentEntry?.recipients[0]?.devices).toEqual(report.devices)
      expect(listNotificationHistory(database, { direction: 'received', search: 'Pixel actif' })).toHaveLength(1)
    } finally {
      sendNotification.mockRestore()
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('keeps one received row per recipient and groups one user-triggered send across all recipients', async () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-notification-history-'))
    const database = createDatabase(dataDir)
    const logService = { write: vi.fn() } as unknown as LogService

    try {
      const senderUserId = createUser(database, 'sender@example.com', 'hash', false)
      const firstRecipientUserId = createUser(database, 'first@example.com', 'hash', false)
      const secondRecipientUserId = createUser(database, 'second@example.com', 'hash', false)
      const service = new NotificationService(dataDir, database, logService)
      const historyBatchId = 'test-user-action'
      const payload = { title: 'Alerte test', body: 'Message test' }

      await service.sendToUser(firstRecipientUserId, payload, { senderUserId, historyBatchId })
      await service.sendToUser(secondRecipientUserId, payload, { senderUserId, historyBatchId })

      const sentEntries = listNotificationHistory(database, { userSearch: 'sender@', direction: 'sent' })
      expect(sentEntries).toHaveLength(1)
      expect(sentEntries[0]).toEqual(expect.objectContaining({
        userId: senderUserId,
        userEmail: 'sender@example.com',
        direction: 'sent',
        status: 'error',
        counterpartUserId: null,
        counterpartEmail: null,
        title: 'Alerte test',
        body: 'Message test'
      }))
      expect(sentEntries[0]?.recipients).toEqual([
        expect.objectContaining({ userId: secondRecipientUserId, email: 'second@example.com', status: 'error', devices: [] }),
        expect.objectContaining({ userId: firstRecipientUserId, email: 'first@example.com', status: 'error', devices: [] })
      ])
      expect(sentEntries[0]?.devices).toEqual([])

      expect(listNotificationHistory(database, { userSearch: 'first@', direction: 'received' })).toEqual([
        expect.objectContaining({
          userId: firstRecipientUserId,
          direction: 'received',
          counterpartUserId: senderUserId,
          counterpartEmail: 'sender@example.com',
          devices: []
        })
      ])
      expect(listNotificationHistory(database, { userSearch: 'second@', direction: 'received' })).toHaveLength(1)
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('records server notifications only as received history with no user sender', async () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-notification-history-server-'))
    const database = createDatabase(dataDir)
    const logService = { write: vi.fn() } as unknown as LogService

    try {
      const recipientUserId = createUser(database, 'recipient@example.com', 'hash', false)
      const service = new NotificationService(dataDir, database, logService)

      await service.sendToUser(recipientUserId, { title: 'Planning', body: 'Changement automatique' })

      expect(listNotificationHistory(database, { userSearch: 'recipient@', direction: 'sent' })).toEqual([])
      expect(listNotificationHistory(database, { userSearch: 'recipient@', direction: 'received' })).toEqual([
        expect.objectContaining({
          userId: recipientUserId,
          direction: 'received',
          counterpartUserId: null,
          counterpartEmail: null,
          errorMessage: MISSING_PUSH_DEVICE_ERROR_MESSAGE,
          devices: []
        })
      ])
      expect(getLatestNotificationDeviceError(database, recipientUserId)).toEqual(expect.objectContaining({
        id: expect.any(Number),
        createdAt: expect.any(String)
      }))

      createNotificationHistoryEntry(database, {
        userId: recipientUserId,
        direction: 'received',
        status: 'ok',
        title: 'Notification réparée',
        body: 'Livraison rétablie'
      })
      expect(getLatestNotificationDeviceError(database, recipientUserId)).toBeUndefined()
      expect(listNotificationHistory(database, { userSearch: 'recipient@', direction: 'received' })[0]?.devices).toBeNull()
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('places received rows above sent rows displayed in the same minute', () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-notification-history-order-'))
    const database = createDatabase(dataDir)

    try {
      const userId = createUser(database, 'ordered-history@example.com', 'hash', false)
      const counterpartUserId = createUser(database, 'ordered-target@example.com', 'hash', false)
      createNotificationHistoryEntry(database, {
        userId,
        direction: 'sent',
        status: 'ok',
        counterpartUserId,
        title: 'Envoyée',
        body: 'Même minute',
        createdAt: '2026-09-28T12:30:50.000Z'
      })
      createNotificationHistoryEntry(database, {
        userId,
        direction: 'received',
        status: 'ok',
        counterpartUserId,
        title: 'Reçue',
        body: 'Même minute',
        createdAt: '2026-09-28T12:30:10.000Z'
      })

      expect(listNotificationHistory(database, { userSearch: 'ordered-history@' }).map(entry => entry.direction))
        .toEqual(['received', 'sent'])
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('tracks unseen errors per administrator and preserves retry payloads and markers', () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-notification-history-retry-'))
    const database = createDatabase(dataDir)

    try {
      const adminUserId = createUser(database, 'admin-history@example.com', 'hash', true)
      const recipientUserId = createUser(database, 'retry-target@example.com', 'hash', false)
      const historyId = Number(createNotificationHistoryEntry(database, {
        userId: recipientUserId,
        direction: 'received',
        status: 'error',
        counterpartUserId: adminUserId,
        title: 'Notification à relancer',
        body: 'Corps identique',
        url: '/planning?locationId=1',
        isRetry: true
      }))

      expect(countUnreadNotificationHistoryErrors(database, adminUserId)).toBe(1)
      expect(getNotificationHistoryRetryTarget(database, 'received', historyId)).toEqual({
        senderUserId: adminUserId,
        recipientUserIds: [recipientUserId],
        title: 'Notification à relancer',
        body: 'Corps identique',
        url: '/planning?locationId=1'
      })
      expect(listNotificationHistory(database, { direction: 'received' })[0]).toMatchObject({ isRetry: true })

      markNotificationHistoryErrorsRead(database, adminUserId)
      expect(countUnreadNotificationHistoryErrors(database, adminUserId)).toBe(0)
      createNotificationHistoryEntry(database, {
        userId: recipientUserId,
        direction: 'received',
        status: 'error',
        title: 'Nouvelle erreur',
        body: 'Après lecture'
      })
      expect(countUnreadNotificationHistoryErrors(database, adminUserId)).toBe(1)
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('starts the unread error counter after an administrator is created or promoted', () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-notification-history-cursor-'))
    const database = createDatabase(dataDir)

    try {
      const recipientUserId = createUser(database, 'cursor-target@example.com', 'hash', false)
      createNotificationHistoryEntry(database, {
        userId: recipientUserId,
        direction: 'received',
        status: 'error',
        title: 'Erreur historique',
        body: 'Déjà présente'
      })

      const newAdminUserId = createUser(database, 'new-admin@example.com', 'hash', true)
      const promotedAdminUserId = createUser(database, 'promoted-admin@example.com', 'hash', false)
      setUserAdmin(database, promotedAdminUserId, true)

      expect(countUnreadNotificationHistoryErrors(database, newAdminUserId)).toBe(0)
      expect(countUnreadNotificationHistoryErrors(database, promotedAdminUserId)).toBe(0)

      createNotificationHistoryEntry(database, {
        userId: recipientUserId,
        direction: 'received',
        status: 'error',
        title: 'Nouvelle erreur',
        body: 'Après attribution du rôle'
      })
      expect(countUnreadNotificationHistoryErrors(database, newAdminUserId)).toBe(1)
      expect(countUnreadNotificationHistoryErrors(database, promotedAdminUserId)).toBe(1)
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('marks errors from before the unread-counter migration as already seen', () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-notification-history-migration-'))
    let database = createDatabase(dataDir)

    try {
      const adminUserId = createUser(database, 'existing-admin@example.com', 'hash', true)
      const recipientUserId = createUser(database, 'existing-target@example.com', 'hash', false)
      createNotificationHistoryEntry(database, {
        userId: recipientUserId,
        direction: 'received',
        status: 'error',
        title: 'Erreur antérieure',
        body: 'Ne doit pas créer de bulle au déploiement'
      })
      database.prepare('DELETE FROM notification_history_admin_state').run()
      database.prepare("DELETE FROM app_settings WHERE key = 'migration_notification_history_unread_v1'").run()
      database.close()

      database = createDatabase(dataDir)
      expect(countUnreadNotificationHistoryErrors(database, adminUserId)).toBe(0)

      createNotificationHistoryEntry(database, {
        userId: recipientUserId,
        direction: 'received',
        status: 'error',
        title: 'Erreur postérieure',
        body: 'Doit être signalée'
      })
      expect(countUnreadNotificationHistoryErrors(database, adminUserId)).toBe(1)
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('returns up to ten sent actions and ten received notifications for the same user', () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-notification-history-filter-'))
    const database = createDatabase(dataDir)

    try {
      const userId = createUser(database, 'history@example.com', 'hash', false)
      const recipientUserId = createUser(database, 'target@example.com', 'hash', false)

      for (let index = 0; index < 12; index += 1) {
        createNotificationHistoryEntry(database, {
          userId,
          direction: 'received',
          status: index === 0 ? 'error' : 'ok',
          title: `Received ${index}`,
          body: `Message ${index}`
        })
        createNotificationHistoryEntry(database, {
          userId,
          direction: 'sent',
          status: index === 1 ? 'error' : 'ok',
          counterpartUserId: recipientUserId,
          title: `Sent ${index}`,
          body: `Message ${index}`,
          batchId: `sent-${index}`
        })
      }

      expect(listNotificationHistory(database, { userSearch: 'history', direction: 'received' })).toHaveLength(10)
      expect(listNotificationHistory(database, { userSearch: 'history', direction: 'sent' })).toHaveLength(10)
      expect(listNotificationHistory(database, { userSearch: 'history', direction: 'all' })).toHaveLength(20)
      expect(listNotificationHistory(database, { userSearch: 'history', direction: 'received', status: 'error' })).toHaveLength(1)
      expect(listNotificationHistory(database, { userSearch: 'history', direction: 'sent', status: 'error' })).toHaveLength(1)
      expect(listNotificationHistory(database, { userSearch: 'unknown' })).toEqual([])
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('applies the sent and received limit independently for every user and searches content', () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-notification-history-per-user-'))
    const database = createDatabase(dataDir)

    try {
      const firstUserId = createUser(database, 'first-history@example.com', 'hash', false)
      const secondUserId = createUser(database, 'second-history@example.com', 'hash', false)
      const recipientUserId = createUser(database, 'history-target@example.com', 'hash', false)

      for (const userId of [firstUserId, secondUserId]) {
        for (let index = 0; index < 12; index += 1) {
          createNotificationHistoryEntry(database, {
            userId,
            direction: 'received',
            status: 'ok',
            title: `Réception ${index}`,
            body: index === 11 ? 'Mot unique à retrouver' : `Message reçu ${index}`
          })
          createNotificationHistoryEntry(database, {
            userId,
            direction: 'sent',
            status: 'ok',
            counterpartUserId: recipientUserId,
            title: `Envoi ${index}`,
            body: `Message envoyé ${index}`,
            batchId: `${userId}-sent-${index}`
          })
        }
      }

      const defaultEntries = listNotificationHistory(database)
      expect(defaultEntries).toHaveLength(40)
      expect(defaultEntries.filter(entry => entry.userId === firstUserId && entry.direction === 'received')).toHaveLength(10)
      expect(defaultEntries.filter(entry => entry.userId === firstUserId && entry.direction === 'sent')).toHaveLength(10)
      expect(defaultEntries.filter(entry => entry.userId === secondUserId && entry.direction === 'received')).toHaveLength(10)
      expect(defaultEntries.filter(entry => entry.userId === secondUserId && entry.direction === 'sent')).toHaveLength(10)

      expect(listNotificationHistory(database, { perUserLimit: 3 })).toHaveLength(12)
      expect(listNotificationHistory(database, { search: 'mot unique' })).toHaveLength(2)
      expect(listNotificationHistory(database, { search: 'history-target@', direction: 'sent' })).toHaveLength(20)
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('keeps explicit history wording, direction chips and the recipient modal in Admin', () => {
    const admin = read('src/frontend/views/AdminView.vue')
    const styles = read('src/frontend/styles.css')
    const adminRoutes = read('src/backend/routes/admin.ts')
    const notificationService = read('src/backend/services/notificationService.ts')

    expect(adminRoutes).toContain("'/api/admin/notifications/history'")
    expect(adminRoutes).toContain("'/api/admin/notifications/history/:direction/:id/retry'")
    expect(admin).toContain('🕘 Historique')
    expect(admin).toContain('<span>Type de notification</span>')
    expect(admin).toContain('<span>Par utilisateur et par type</span>')
    expect(admin).toContain('notificationHistoryTotalPages')
    expect(admin).toContain(':model-value="notificationHistoryDirection"')
    expect(admin).toContain("{ value: 'sent', label: 'Envoyées' }")
    expect(admin).toContain("{ value: 'received', label: 'Reçues' }")
    expect(admin).toContain('notification-direction-sent')
    expect(admin).toContain('notification-direction-received')
    expect(admin).toContain("entry.counterpartEmail || 'Serveur'")
    expect(admin).toContain('Plusieurs utilisateurs')
    expect(admin).toContain('Utilisateurs concernés')
    expect(admin).toContain('notificationHistoryUnreadErrors')
    expect(admin).toContain('notification-history-retry-chip')
    expect(admin).toContain('aria-label="Relancer cette notification"')
    expect(admin).toContain('Appareils ciblés')
    expect(admin).toContain('Information indisponible pour cet ancien envoi')
    expect(admin).toContain('recipient.devices?.length')
    expect(styles).toContain('.notification-history-device-list')
    expect(notificationService).toContain('devices,')
    expect(styles).toMatch(/\.notification-direction-sent\s*\{[\s\S]*?background:\s*var\(--blue-bg\);[\s\S]*?color:\s*var\(--blue\);/)
    expect(styles).toMatch(/\.notification-direction-received\s*\{[\s\S]*?background:\s*var\(--success-bg\);[\s\S]*?color:\s*var\(--success\);/)
    expect(notificationService).toContain('if (options.senderUserId)')
  })
})
