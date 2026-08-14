import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  createDatabase,
  createNotificationHistoryEntry,
  createUser,
  listNotificationHistory
} from '../src/backend/lib/database.js'
import type { LogService } from '../src/backend/services/logService.js'
import { NotificationService } from '../src/backend/services/notificationService.js'

const root = path.resolve(process.cwd())
const read = (file: string) => readFileSync(path.join(root, file), 'utf8')

describe('administrator notification history', () => {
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
        expect.objectContaining({ userId: secondRecipientUserId, email: 'second@example.com', status: 'error' }),
        expect.objectContaining({ userId: firstRecipientUserId, email: 'first@example.com', status: 'error' })
      ])

      expect(listNotificationHistory(database, { userSearch: 'first@', direction: 'received' })).toEqual([
        expect.objectContaining({
          userId: firstRecipientUserId,
          direction: 'received',
          counterpartUserId: senderUserId,
          counterpartEmail: 'sender@example.com'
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
          counterpartEmail: null
        })
      ])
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

  it('keeps explicit history wording, direction chips and the recipient modal in Admin', () => {
    const admin = read('src/frontend/views/AdminView.vue')
    const styles = read('src/frontend/styles.css')
    const adminRoutes = read('src/backend/routes/admin.ts')
    const notificationService = read('src/backend/services/notificationService.ts')

    expect(adminRoutes).toContain("'/api/admin/notifications/history'")
    expect(admin).toContain('🕘 Historique')
    expect(admin).toContain('<span>Type de notification</span>')
    expect(admin).toContain('<option value="sent">Envoyées</option>')
    expect(admin).toContain('<option value="received">Reçues</option>')
    expect(admin).toContain('notification-direction-sent')
    expect(admin).toContain('notification-direction-received')
    expect(admin).toContain("entry.counterpartEmail || 'Serveur'")
    expect(admin).toContain('Plusieurs utilisateurs')
    expect(admin).toContain('Utilisateurs concernés')
    expect(styles).toMatch(/\.notification-direction-sent\s*\{[\s\S]*?background:\s*var\(--blue-bg\);[\s\S]*?color:\s*var\(--blue\);/)
    expect(styles).toMatch(/\.notification-direction-received\s*\{[\s\S]*?background:\s*var\(--success-bg\);[\s\S]*?color:\s*var\(--success\);/)
    expect(notificationService).toContain('if (options.senderUserId)')
  })
})
