import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/backend/app.js'
import type { AppConfig } from '../src/backend/config.js'
import {
  createDatabase,
  getEncryptedLocationRegistrationCode,
  insertLocation,
  setUserNotificationPreference,
  upsertEncryptedCredentials,
  upsertPushSubscription
} from '../src/backend/lib/database.js'
import { decryptValue, encryptValue } from '../src/backend/lib/encryption.js'

const directories: string[] = []

// Create one isolated application directory for administrator account tests.
const createTestConfig = (): AppConfig => {
  const dataDir = mkdtempSync(path.join(tmpdir(), '4gms-admin-users-'))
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

// Extract the active Fastify session cookie from an injection response.
const getCookie = (setCookieHeader: string | string[] | undefined) => {
  const value = Array.isArray(setCookieHeader) ? setCookieHeader[0] : setCookieHeader
  return value?.split(';')[0] || ''
}

afterEach(() => {
  while (directories.length) {
    const directory = directories.pop()

    if (directory) {
      rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    }
  }
})

describe('administrator account management', () => {
  it('lists accounts with last login and lets an admin assign a Game Master profile', async () => {
    const config = createTestConfig()
    const database = createDatabase(config.dataDir)
    const app = await createApp(config, {
      database,
      encryptionKey: Buffer.alloc(32, 7),
      logger: false
    })

    try {
      const setup = await app.inject({
        method: 'POST',
        url: '/api/setup',
        payload: { email: 'admin@example.com', password: 'admin-password-123' }
      })
      const adminCookie = getCookie(setup.headers['set-cookie'])
      const locationId = insertLocation(database, { label: 'Test Escape', baseUrl: 'https://test.4escape.io' })
      const secondLocationId = insertLocation(database, { label: 'Second Escape', baseUrl: 'https://second.4escape.io' })

      await app.inject({
        method: 'PUT',
        url: `/api/admin/locations/${locationId}/registration-code`,
        headers: { cookie: adminCookie },
        payload: { registrationCode: 'AB12-CD34' }
      })

      const registration = await app.inject({
        method: 'POST',
        url: '/api/auth/register',
        payload: {
          email: 'gm@example.com',
          password: 'player-password-123',
          registrationCode: 'AB12-CD34'
        }
      })
      const userId = registration.json().user.id as number
      const userCookie = getCookie(registration.headers['set-cookie'])

      database.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run('2000-01-01T00:00:00.000Z', userId)
      const meResponse = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: userCookie } })
      const activityRow = database.prepare('SELECT last_login_at AS lastLoginAt FROM users WHERE id = ?').get(userId) as { lastLoginAt: string }
      expect(meResponse.statusCode).toBe(200)
      expect(activityRow.lastLoginAt).not.toBe('2000-01-01T00:00:00.000Z')

      const forbiddenUsersResponse = await app.inject({
        method: 'GET',
        url: '/api/admin/users',
        headers: { cookie: userCookie }
      })
      expect(forbiddenUsersResponse.statusCode).toBe(403)
      const now = new Date().toISOString()
      database.prepare(`
        INSERT INTO gm_members (location_id, external_id, name, updated_at)
        VALUES (?, ?, ?, ?)
      `).run(locationId, 'gm-external-123', 'Alice GM', now)

      setUserNotificationPreference(database, userId, locationId, true)
      upsertPushSubscription(database, userId, {
        endpoint: 'https://push.example.test/subscription-1',
        p256dh: 'p256dh-test',
        auth: 'auth-test',
        deviceLabel: 'Pixel 9 Pro',
        userAgent: 'Mozilla/5.0 Android'
      })

      const usersResponse = await app.inject({
        method: 'GET',
        url: '/api/admin/users',
        headers: { cookie: adminCookie }
      })

      const usersPayload = usersResponse.json() as {
        users: Array<{ id: number; email: string; isAdmin: boolean; lastLoginAt: string | null; notificationLocationIds: number[]; pushDevices: Array<{ label: string }> }>
        locations: Array<{ id: number; label: string; gms: Array<{ externalId: string; name: string }> }>
      }
      const registeredUser = usersPayload.users.find(user => user.id === userId)

      expect(usersResponse.statusCode).toBe(200)
      expect(usersPayload.users).toHaveLength(2)
      expect(registeredUser).toMatchObject({
        email: 'gm@example.com',
        isAdmin: false
      })
      expect(registeredUser?.lastLoginAt).toBeTruthy()
      expect(registeredUser?.notificationLocationIds).toEqual([locationId])
      expect(registeredUser?.pushDevices).toEqual([expect.objectContaining({ label: 'Pixel 9 Pro' })])
      expect(usersPayload.locations.find(location => location.id === locationId)).toMatchObject({
        id: locationId,
        label: 'Test Escape',
        gms: [{ externalId: 'gm-external-123', name: 'Alice GM' }]
      })

      const update = await app.inject({
        method: 'PUT',
        url: `/api/admin/users/${userId}`,
        headers: { cookie: adminCookie },
        payload: {
          isAdmin: false,
          affiliationLocationIds: [secondLocationId],
          profiles: [{ locationId, gmExternalId: 'gm-external-123' }]
        }
      })

      expect(update.statusCode).toBe(200)
      expect(database.prepare(`
        SELECT gm_external_id AS gmExternalId
        FROM user_escape_profiles
        WHERE user_id = ? AND location_id = ?
      `).get(userId, locationId)).toEqual({ gmExternalId: 'gm-external-123' })
      expect(database.prepare(`
        SELECT location_id AS locationId
        FROM user_location_affiliations
        WHERE user_id = ?
        ORDER BY location_id ASC
      `).all(userId)).toEqual([{ locationId: secondLocationId }])

      const impersonateUser = await app.inject({
        method: 'POST',
        url: '/api/admin/impersonate',
        headers: { cookie: adminCookie },
        payload: { mode: 'user', userId }
      })
      expect(impersonateUser.statusCode).toBe(200)

      const impersonatedMe = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: adminCookie } })
      expect(impersonatedMe.json().user).toMatchObject({
        id: userId,
        email: 'gm@example.com',
        isAdmin: false,
        isImpersonating: true,
        isFreshPreview: false
      })

      const impersonatedAdminAccess = await app.inject({ method: 'GET', url: '/api/admin/users', headers: { cookie: adminCookie } })
      expect(impersonatedAdminAccess.statusCode).toBe(403)

      const revertUser = await app.inject({ method: 'POST', url: '/api/auth/revert-admin', headers: { cookie: adminCookie } })
      expect(revertUser.statusCode).toBe(200)

      const restoredAdmin = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: adminCookie } })
      expect(restoredAdmin.json().user).toMatchObject({
        email: 'admin@example.com',
        isAdmin: true,
        isImpersonating: false
      })

      const adminSettingsBeforePreview = await app.inject({ method: 'GET', url: '/api/settings', headers: { cookie: adminCookie } })
      expect(adminSettingsBeforePreview.statusCode).toBe(200)

      const impersonateFresh = await app.inject({
        method: 'POST',
        url: '/api/admin/impersonate',
        headers: { cookie: adminCookie },
        payload: { mode: 'new' }
      })
      expect(impersonateFresh.statusCode).toBe(200)

      const freshPreview = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: adminCookie } })
      expect(freshPreview.json().user).toMatchObject({
        email: 'admin@example.com',
        isAdmin: false,
        isImpersonating: true,
        isFreshPreview: true
      })

      const freshLocations = await app.inject({ method: 'GET', url: '/api/planning/locations', headers: { cookie: adminCookie } })
      expect(freshLocations.statusCode).toBe(200)
      expect(freshLocations.json().locations.map((location: { id: number }) => location.id).sort((a: number, b: number) => a - b)).toEqual([locationId, secondLocationId].sort((a, b) => a - b))

      const freshSettings = await app.inject({ method: 'GET', url: '/api/settings', headers: { cookie: adminCookie } })
      expect(freshSettings.statusCode).toBe(200)
      expect(freshSettings.json().planning).toEqual(adminSettingsBeforePreview.json().planning)
      expect(freshSettings.json().theme).toEqual(adminSettingsBeforePreview.json().theme)
      expect(freshSettings.json().locations.map((location: { id: number }) => location.id).sort((a: number, b: number) => a - b)).toEqual([locationId, secondLocationId].sort((a, b) => a - b))
      expect(freshSettings.json().admin).toBeNull()

      const revertFresh = await app.inject({ method: 'POST', url: '/api/auth/revert-admin', headers: { cookie: adminCookie } })
      expect(revertFresh.statusCode).toBe(200)

      const selfDemotion = await app.inject({
        method: 'PUT',
        url: `/api/admin/users/${setup.json().user.id}`,
        headers: { cookie: adminCookie },
        payload: { isAdmin: false }
      })
      expect(selfDemotion.statusCode).toBe(400)
    } finally {
      await app.close()
    }
  })

  it('replaces and securely redisplays the single active registration code for one establishment', async () => {
    const config = createTestConfig()
    const database = createDatabase(config.dataDir)
    const encryptionKey = Buffer.alloc(32, 9)
    const app = await createApp(config, {
      database,
      encryptionKey,
      logger: false
    })

    try {
      const setup = await app.inject({
        method: 'POST',
        url: '/api/setup',
        payload: { email: 'admin@example.com', password: 'admin-password-123' }
      })
      const adminCookie = getCookie(setup.headers['set-cookie'])
      const locationId = insertLocation(database, { label: 'Code Escape', baseUrl: 'https://code.4escape.io' })
      const username = encryptValue('admin@example.com', encryptionKey)
      const password = encryptValue('four-escape-password', encryptionKey)

      upsertEncryptedCredentials(database, locationId, {
        usernameCiphertext: username.ciphertext,
        usernameIv: username.iv,
        usernameTag: username.tag,
        passwordCiphertext: password.ciphertext,
        passwordIv: password.iv,
        passwordTag: password.tag
      })

      const firstUpdate = await app.inject({
        method: 'PUT',
        url: `/api/admin/locations/${locationId}/registration-code`,
        headers: { cookie: adminCookie },
        payload: { registrationCode: 'AB12-CD34' }
      })
      expect(firstUpdate.statusCode).toBe(200)

      const secondUpdate = await app.inject({
        method: 'PUT',
        url: `/api/admin/locations/${locationId}/registration-code`,
        headers: { cookie: adminCookie },
        payload: { registrationCode: 'EF56-GH78' }
      })
      expect(secondUpdate.statusCode).toBe(200)

      const encryptedCode = getEncryptedLocationRegistrationCode(database, locationId)
      expect(encryptedCode?.ciphertext).toBeTruthy()
      expect(encryptedCode?.ciphertext).not.toContain('EF56-GH78')
      expect(decryptValue({
        ciphertext: encryptedCode?.ciphertext || '',
        iv: encryptedCode?.iv || '',
        tag: encryptedCode?.tag || ''
      }, encryptionKey)).toBe('EF56-GH78')

      const locationsResponse = await app.inject({
        method: 'GET',
        url: '/api/admin/locations',
        headers: { cookie: adminCookie }
      })
      expect(locationsResponse.statusCode).toBe(200)
      expect(locationsResponse.json().locations).toEqual([
        expect.objectContaining({
          id: locationId,
          hasRegistrationCode: true,
          registrationCode: 'EF56-GH78'
        })
      ])

      const replacedCodeRegistration = await app.inject({
        method: 'POST',
        url: '/api/auth/register',
        payload: {
          email: 'old-code@example.com',
          password: 'player-password-123',
          registrationCode: 'AB12-CD34'
        }
      })
      expect(replacedCodeRegistration.statusCode).toBe(403)

      const activeCodeRegistration = await app.inject({
        method: 'POST',
        url: '/api/auth/register',
        payload: {
          email: 'active-code@example.com',
          password: 'player-password-123',
          registrationCode: 'EF56-GH78'
        }
      })
      expect(activeCodeRegistration.statusCode).toBe(200)
    } finally {
      await app.close()
    }
  })

})
