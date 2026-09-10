import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/backend/app.js'
import type { AppConfig } from '../src/backend/config.js'
import { hashSessionToken, SESSION_COOKIE_NAME } from '../src/backend/lib/auth.js'
import {
  createDatabase,
  createNotificationHistoryEntry,
  createSession,
  createUser,
  createUserFeedback
} from '../src/backend/lib/database.js'

const directories: string[] = []

afterEach(() => {
  while (directories.length > 0) {
    const directory = directories.pop()
    if (directory) rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})

describe('paginated administrator routes', () => {
  it('validates optional feedback titles and pages filtered feedback in the requested date order', async () => {
    const dataDir = mkdtempSync(path.join(tmpdir(), '4gms-admin-feedback-route-'))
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
    const adminId = createUser(database, 'admin-feedback@example.com', 'hash', true)
    const firstUserId = createUser(database, 'first-feedback@example.com', 'hash', false)
    const secondUserId = createUser(database, 'second-feedback@example.com', 'hash', false)
    const adminToken = 'admin-feedback-token'
    const userToken = 'first-feedback-token'
    createSession(database, hashSessionToken(adminToken), adminId, '2099-01-01T00:00:00.000Z')
    createSession(database, hashSessionToken(userToken), firstUserId, '2099-01-01T00:00:00.000Z')
    const app = await createApp(config, { database, encryptionKey: Buffer.alloc(32, 21), logger: false })

    try {
      const created = await app.inject({
        method: 'POST',
        url: '/api/feedback',
        headers: { cookie: `${SESSION_COOKIE_NAME}=${userToken}` },
        payload: { title: 'Titre facultatif', message: 'Premier message' }
      })
      expect(created.statusCode).toBe(201)

      const invalidTitle = await app.inject({
        method: 'POST',
        url: '/api/feedback',
        headers: { cookie: `${SESSION_COOKIE_NAME}=${userToken}` },
        payload: { title: 'x'.repeat(161), message: 'Message valide' }
      })
      expect(invalidTitle.statusCode).toBe(400)

      const secondId = createUserFeedback(database, firstUserId, 'Deuxième message', 'backlog')
      createUserFeedback(database, secondUserId, 'Autre compte', 'backlog', 'Autre titre')
      database.prepare('UPDATE user_feedback SET created_at = ? WHERE id = ?').run('2026-08-01T08:00:00.000Z', secondId)

      const response = await app.inject({
        method: 'GET',
        url: `/api/admin/feedback?userId=${firstUserId}&status=backlog&sort=asc&page=1&pageSize=10`,
        headers: { cookie: `${SESSION_COOKIE_NAME}=${adminToken}` }
      })
      const payload = response.json() as {
        feedback: Array<{ id: number; userId: number; title: string | null; status: string }>
        users: Array<{ id: number; email: string }>
        pendingCount: number
        page: number
        total: number
        totalPages: number
      }

      expect(response.statusCode).toBe(200)
      expect(payload.feedback).toEqual([{ id: secondId, userId: firstUserId, email: 'first-feedback@example.com', title: null, message: 'Deuxième message', status: 'backlog', createdAt: '2026-08-01T08:00:00.000Z', updatedAt: expect.any(String) }])
      expect(payload.users).toEqual(expect.arrayContaining([
        { id: firstUserId, email: 'first-feedback@example.com' },
        { id: secondUserId, email: 'second-feedback@example.com' }
      ]))
      expect(payload).toMatchObject({ pendingCount: 3, page: 1, total: 1, totalPages: 1 })

      const inProgressId = createUserFeedback(database, secondUserId, 'Travail en cours', 'in_progress')
      const multiStatusResponse = await app.inject({
        method: 'GET',
        url: '/api/admin/feedback?statuses=backlog,in_progress&sort=desc&page=1&pageSize=10',
        headers: { cookie: `${SESSION_COOKIE_NAME}=${adminToken}` }
      })
      const multiStatusPayload = multiStatusResponse.json() as { feedback: Array<{ id: number; status: string }>; total: number }
      expect(multiStatusResponse.statusCode).toBe(200)
      expect(multiStatusPayload.total).toBe(3)
      expect(multiStatusPayload.feedback.map(entry => entry.status).sort()).toEqual(['backlog', 'backlog', 'in_progress'])
      expect(multiStatusPayload.feedback.some(entry => entry.id === inProgressId)).toBe(true)

      const noStatusResponse = await app.inject({
        method: 'GET',
        url: '/api/admin/feedback?statuses=&page=1&pageSize=10',
        headers: { cookie: `${SESSION_COOKIE_NAME}=${adminToken}` }
      })
      expect(noStatusResponse.json()).toMatchObject({ feedback: [], total: 0 })

      const detailResponse = await app.inject({
        method: 'GET',
        url: `/api/admin/feedback/${inProgressId}`,
        headers: { cookie: `${SESSION_COOKIE_NAME}=${adminToken}` }
      })
      expect(detailResponse.statusCode).toBe(200)
      expect(detailResponse.json().feedback).toMatchObject({ id: inProgressId, status: 'in_progress' })

      const editedResponse = await app.inject({
        method: 'PUT',
        url: `/api/admin/feedback/${inProgressId}`,
        headers: { cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
        payload: { title: 'Titre édité', message: 'Contenu édité' }
      })
      expect(editedResponse.statusCode).toBe(200)
      expect(editedResponse.json().feedback).toMatchObject({
        id: inProgressId,
        title: 'Titre édité',
        message: 'Contenu édité',
        status: 'in_progress'
      })

      const searchResponse = await app.inject({
        method: 'GET',
        url: '/api/admin/feedback?statuses=in_progress&search=Contenu%20%C3%A9dit%C3%A9&page=1&pageSize=10',
        headers: { cookie: `${SESSION_COOKIE_NAME}=${adminToken}` }
      })
      expect(searchResponse.statusCode).toBe(200)
      expect(searchResponse.json()).toMatchObject({ total: 1 })
      expect(searchResponse.json().feedback[0]).toMatchObject({ id: inProgressId })

      const forbidden = await app.inject({
        method: 'GET',
        url: '/api/admin/feedback',
        headers: { cookie: `${SESSION_COOKIE_NAME}=${userToken}` }
      })
      expect(forbidden.statusCode).toBe(403)
    } finally {
      await app.close()
    }
  })

  it('pages notification history after applying an independent per-user and per-type quota', async () => {
    const dataDir = mkdtempSync(path.join(tmpdir(), '4gms-admin-history-route-'))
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
    const adminId = createUser(database, 'admin-history@example.com', 'hash', true)
    const firstUserId = createUser(database, 'first-history-route@example.com', 'hash', false)
    const secondUserId = createUser(database, 'second-history-route@example.com', 'hash', false)
    const adminToken = 'admin-history-token'
    createSession(database, hashSessionToken(adminToken), adminId, '2099-01-01T00:00:00.000Z')

    for (const userId of [firstUserId, secondUserId]) {
      for (let index = 0; index < 4; index += 1) {
        createNotificationHistoryEntry(database, {
          userId,
          direction: 'received',
          status: 'ok',
          title: `Planning ${index}`,
          body: `Recherche commune ${index}`
        })
      }
    }

    const app = await createApp(config, { database, encryptionKey: Buffer.alloc(32, 22), logger: false })

    try {
      const response = await app.inject({
        method: 'GET',
        url: '/api/admin/notifications/history?direction=received&search=recherche%20commune&perUserLimit=3&page=2&pageSize=10',
        headers: { cookie: `${SESSION_COOKIE_NAME}=${adminToken}` }
      })
      const payload = response.json() as {
        entries: Array<{ userId: number }>
        perUserLimit: number
        page: number
        pageSize: number
        total: number
        totalPages: number
      }

      expect(response.statusCode).toBe(200)
      expect(payload).toMatchObject({ perUserLimit: 3, page: 1, pageSize: 10, total: 6, totalPages: 1 })
      expect(payload.entries.filter(entry => entry.userId === firstUserId)).toHaveLength(3)
      expect(payload.entries.filter(entry => entry.userId === secondUserId)).toHaveLength(3)
    } finally {
      await app.close()
    }
  })
})
