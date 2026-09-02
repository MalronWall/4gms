import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/backend/app.js'
import { createDatabase, insertLocation } from '../src/backend/lib/database.js'
import type { AppConfig } from '../src/backend/config.js'

const directories: string[] = []

// Create an isolated runtime configuration for each authentication test.
const createTestConfig = (): AppConfig => {
  const dataDir = mkdtempSync(path.join(tmpdir(), '4gms-test-'))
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

// Extract the first session cookie from a Fastify injection response.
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

describe('local authentication', () => {
  it('creates the first admin and affiliates later accounts to escape-specific codes', async () => {
    const config = createTestConfig()
    const database = createDatabase(config.dataDir)
    const firstLocationId = insertLocation(database, { label: 'The Hostel', baseUrl: 'https://thehostel.4escape.io' })
    const secondLocationId = insertLocation(database, { label: 'La Maison', baseUrl: 'https://lamaison.4escape.io' })
    const app = await createApp(config, { logger: false, database })

    try {
      const statusBefore = await app.inject({ method: 'GET', url: '/api/setup/status' })
      expect(statusBefore.json()).toEqual({ needsSetup: true })

      const setup = await app.inject({
        method: 'POST',
        url: '/api/setup',
        payload: { email: 'admin@example.com', password: 'admin-password-123' }
      })
      expect(setup.statusCode).toBe(200)
      const adminCookie = getCookie(setup.headers['set-cookie'])

      const configureFirstCode = await app.inject({
        method: 'PUT',
        url: `/api/admin/locations/${firstLocationId}/registration-code`,
        headers: { cookie: adminCookie },
        payload: { registrationCode: 'AB12-CD34' }
      })
      expect(configureFirstCode.statusCode).toBe(200)

      const adminInvitation = await app.inject({
        method: 'POST',
        url: '/api/settings/affiliations',
        headers: { cookie: adminCookie },
        payload: { registrationCode: 'AB12-CD34' }
      })
      expect(adminInvitation.statusCode).toBe(200)
      expect(adminInvitation.json()).toMatchObject({
        locationId: firstLocationId,
        locationLabel: 'The Hostel',
        alreadyAffiliated: true
      })

      const duplicateEscapeCode = await app.inject({
        method: 'PUT',
        url: `/api/admin/locations/${secondLocationId}/registration-code`,
        headers: { cookie: adminCookie },
        payload: { registrationCode: 'AB12-CD34' }
      })
      expect(duplicateEscapeCode.statusCode).toBe(409)

      const configureSecondCode = await app.inject({
        method: 'PUT',
        url: `/api/admin/locations/${secondLocationId}/registration-code`,
        headers: { cookie: adminCookie },
        payload: { registrationCode: 'EF56-GH78' }
      })
      expect(configureSecondCode.statusCode).toBe(200)

      const wrongCode = await app.inject({
        method: 'POST',
        url: '/api/auth/register',
        payload: { email: 'gm@example.com', password: 'player-password-123', registrationCode: 'ZZ99-YY88' }
      })
      expect(wrongCode.statusCode).toBe(403)

      const registration = await app.inject({
        method: 'POST',
        url: '/api/auth/register',
        payload: { email: 'gm@example.com', password: 'player-password-123', registrationCode: 'AB12-CD34' }
      })
      expect(registration.statusCode).toBe(200)
      expect(registration.json().user).toMatchObject({ email: 'gm@example.com', isAdmin: false })
      const userCookie = getCookie(registration.headers['set-cookie'])

      const adminVisibleLocations = await app.inject({ method: 'GET', url: '/api/planning/locations', headers: { cookie: adminCookie } })
      expect(adminVisibleLocations.json().locations.map((location: { id: number }) => location.id).sort((left: number, right: number) => left - right))
        .toEqual([firstLocationId, secondLocationId].sort((left, right) => left - right))

      const visibleLocations = await app.inject({ method: 'GET', url: '/api/planning/locations', headers: { cookie: userCookie } })
      expect(visibleLocations.json().locations.map((location: { id: number }) => location.id)).toEqual([firstLocationId])

      const addSecond = await app.inject({
        method: 'POST',
        url: '/api/settings/affiliations',
        headers: { cookie: userCookie },
        payload: { registrationCode: 'EF56-GH78' }
      })
      expect(addSecond.statusCode).toBe(200)
      expect(addSecond.json()).toMatchObject({ locationId: secondLocationId, locationLabel: 'La Maison' })

      const duplicate = await app.inject({
        method: 'POST',
        url: '/api/settings/affiliations',
        headers: { cookie: userCookie },
        payload: { registrationCode: 'EF56-GH78' }
      })
      expect(duplicate.statusCode).toBe(409)
      expect(duplicate.json().message).toBe('La Maison est déjà dans ta liste.')

      const adminRoute = await app.inject({ method: 'GET', url: '/api/admin/locations', headers: { cookie: userCookie } })
      expect(adminRoute.statusCode).toBe(403)
    } finally {
      await app.close()
    }
  })
})
