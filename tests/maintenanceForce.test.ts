import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/backend/app.js'
import type { AppConfig } from '../src/backend/config.js'
import { hashSessionToken, SESSION_COOKIE_NAME } from '../src/backend/lib/auth.js'
import {
  createDatabase,
  createSession,
  createUser,
  insertLocation,
  replaceLocationPremises,
  upsertEncryptedCredentials
} from '../src/backend/lib/database.js'
import { encryptValue } from '../src/backend/lib/encryption.js'
import {
  getOtherSyncSchedule,
  getOtherSyncScopeValue
} from '../src/backend/services/maintenanceSettings.js'

const directories: string[] = []
const originalFetch = globalThis.fetch

const createTestConfig = (): AppConfig => {
  const dataDir = mkdtempSync(path.join(tmpdir(), '4gms-maintenance-force-'))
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

const createAuthenticatedCookie = (
  database: ReturnType<typeof createDatabase>,
  email: string,
  isAdmin: boolean
) => {
  const userId = createUser(database, email, 'unused-test-hash', isAdmin)
  const token = `${isAdmin ? 'admin' : 'user'}-maintenance-token`
  createSession(database, hashSessionToken(token), userId, '2099-01-01T00:00:00.000Z')

  return `${SESSION_COOKIE_NAME}=${token}`
}

afterEach(() => {
  globalThis.fetch = originalFetch

  while (directories.length) {
    const directory = directories.pop()

    if (directory) {
      rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    }
  }
})

describe('forced administrator maintenance refresh', () => {
  it('stores schedule and scope together while preserving legacy schedule-only requests', async () => {
    const config = createTestConfig()
    const database = createDatabase(config.dataDir)
    const adminCookie = createAuthenticatedCookie(database, 'settings-admin@example.com', true)
    const app = await createApp(config, {
      database,
      encryptionKey: Buffer.alloc(32, 3),
      logger: false
    })

    try {
      const saved = await app.inject({
        method: 'PUT',
        url: '/api/admin/settings/other-syncs/stats',
        headers: { cookie: adminCookie },
        payload: {
          schedule: { unit: 'minutes', every: 45 },
          scopeValue: 14
        }
      })

      expect(saved.statusCode).toBe(200)
      expect(getOtherSyncSchedule(database, 'stats')).toMatchObject({ unit: 'minutes', every: 45 })
      expect(getOtherSyncScopeValue(database, 'stats')).toBe(14)

      const legacy = await app.inject({
        method: 'PUT',
        url: '/api/admin/settings/other-syncs/stats',
        headers: { cookie: adminCookie },
        payload: { schedule: { unit: 'minutes', every: 60 } }
      })

      expect(legacy.statusCode).toBe(200)
      expect(getOtherSyncSchedule(database, 'stats')).toMatchObject({ unit: 'minutes', every: 60 })
      expect(getOtherSyncScopeValue(database, 'stats')).toBe(14)

      const invalid = await app.inject({
        method: 'PUT',
        url: '/api/admin/settings/other-syncs/stats',
        headers: { cookie: adminCookie },
        payload: {
          schedule: { unit: 'minutes', every: 15 },
          scopeValue: 93
        }
      })

      expect(invalid.statusCode).toBe(400)
      expect(getOtherSyncSchedule(database, 'stats')).toMatchObject({ unit: 'minutes', every: 60 })
      expect(getOtherSyncScopeValue(database, 'stats')).toBe(14)
    } finally {
      await app.close()
    }
  })

  it('requires an administrator and validates both the synchronization key and its scope', async () => {
    const config = createTestConfig()
    const database = createDatabase(config.dataDir)
    const userCookie = createAuthenticatedCookie(database, 'gm@example.com', false)
    const adminCookie = createAuthenticatedCookie(database, 'admin@example.com', true)
    const app = await createApp(config, {
      database,
      encryptionKey: Buffer.alloc(32, 1),
      logger: false
    })

    try {
      const anonymous = await app.inject({
        method: 'POST',
        url: '/api/admin/settings/other-syncs/stats/force',
        payload: { scopeValue: 7 }
      })
      expect(anonymous.statusCode).toBe(401)

      const forbidden = await app.inject({
        method: 'POST',
        url: '/api/admin/settings/other-syncs/stats/force',
        headers: { cookie: userCookie },
        payload: { scopeValue: 7 }
      })
      expect(forbidden.statusCode).toBe(403)

      const unknownKey = await app.inject({
        method: 'POST',
        url: '/api/admin/settings/other-syncs/unknown/force',
        headers: { cookie: adminCookie },
        payload: { scopeValue: 7 }
      })
      expect(unknownKey.statusCode).toBe(404)

      const invalidScope = await app.inject({
        method: 'POST',
        url: '/api/admin/settings/other-syncs/stats/force',
        headers: { cookie: adminCookie },
        payload: { scopeValue: 93 }
      })
      expect(invalidScope.statusCode).toBe(400)
      expect(invalidScope.json().message).toContain('compris entre 14 et 92')
    } finally {
      await app.close()
    }
  })

  it('coordinates every forced refresh with no location and keeps unsaved scopes out of settings', async () => {
    const config = createTestConfig()
    const database = createDatabase(config.dataDir)
    const adminCookie = createAuthenticatedCookie(database, 'admin@example.com', true)
    const app = await createApp(config, {
      database,
      encryptionKey: Buffer.alloc(32, 2),
      logger: false
    })

    try {
      expect(getOtherSyncScopeValue(database, 'stats')).toBe(14)

      for (const request of [
        { key: 'planningToday', scopeValue: 2 },
        { key: 'planning', scopeValue: 4 },
        { key: 'stats', scopeValue: 14 },
        { key: 'gmMembers', scopeValue: null },
        { key: 'availabilityCatalog', scopeValue: null }
      ]) {
        const response = await app.inject({
          method: 'POST',
          url: `/api/admin/settings/other-syncs/${request.key}/force`,
          headers: { cookie: adminCookie },
          payload: { scopeValue: request.scopeValue }
        })

        expect(response.statusCode, request.key).toBe(200)
        expect(response.json()).toEqual({
          success: true,
          locationCount: 0,
          successCount: 0,
          failureCount: 0,
          itemCount: 0,
          failures: []
        })
      }

      expect(getOtherSyncScopeValue(database, 'stats')).toBe(14)
    } finally {
      await app.close()
    }
  })

  it('runs a forced Stats refresh through the endpoint for a configured location without saving its temporary scope', async () => {
    const config = createTestConfig()
    const database = createDatabase(config.dataDir)
    const encryptionKey = Buffer.alloc(32, 8)
    const adminCookie = createAuthenticatedCookie(database, 'force-location-admin@example.com', true)
    const locationId = insertLocation(database, {
      label: 'Forced Escape',
      baseUrl: 'https://forced.4escape.io'
    })
    const username = encryptValue('admin@example.com', encryptionKey)
    const password = encryptValue('password', encryptionKey)

    replaceLocationPremises(database, locationId, [{ id: 'premise-1', name: 'Main premise' }])
    upsertEncryptedCredentials(database, locationId, {
      usernameCiphertext: username.ciphertext,
      usernameIv: username.iv,
      usernameTag: username.tag,
      passwordCiphertext: password.ciphertext,
      passwordIv: password.iv,
      passwordTag: password.tag
    })

    globalThis.fetch = async (input, init = {}) => {
      const url = String(input)
      if (url.endsWith('/login') && init.method === 'POST') return new Response('', { status: 302 })
      if (url.endsWith('/login')) return new Response('<html><body><select name="premise"></select></body></html>')
      if (url.endsWith('/admin/rooms/members')) return new Response('<html><body>members</body></html>')
      if (url.includes('/admin/planning?date=')) return new Response('<html><body>planning</body></html>')
      if (url.endsWith('/admin/planning/json')) return Response.json({ eventsData: [] })
      return new Response('Not found', { status: 404 })
    }

    const app = await createApp(config, { database, encryptionKey, logger: false })

    try {
      const response = await app.inject({
        method: 'POST',
        url: '/api/admin/settings/other-syncs/stats/force',
        headers: { cookie: adminCookie },
        payload: { scopeValue: 14 }
      })

      expect(response.statusCode).toBe(200)
      expect(response.json()).toMatchObject({
        success: true,
        locationCount: 1,
        successCount: 1,
        failureCount: 0
      })
      expect(getOtherSyncScopeValue(database, 'stats')).toBe(14)
    } finally {
      await app.close()
    }
  })
})
