import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../src/backend/app.js'
import type { AppConfig } from '../src/backend/config.js'
import { hashSessionToken, SESSION_COOKIE_NAME } from '../src/backend/lib/auth.js'
import {
  addUserLocationAffiliation,
  createDatabase,
  createSession,
  createUser,
  insertLocation,
  listPlanningCache,
  listPlanningHistoryRange,
  markPlanningStatsBackfill,
  markUserLocationVerified,
  replaceGmMembers,
  replacePlanningCache,
  setUserPlanningPreferences,
  upsertEncryptedCredentials,
  upsertPlanningHistory
} from '../src/backend/lib/database.js'
import { getCurrentPlanningDayKeys } from '../src/backend/services/planningWindow.js'
import { encryptValue } from '../src/backend/lib/encryption.js'
import { FourEscapeClient } from '../src/backend/services/fourEscapeClient.js'
import { saveUserEscapeCredentials } from '../src/backend/services/userEscapeCredentialService.js'
import type { PlanningItem } from '../src/backend/types.js'

const directories: string[] = []

afterEach(() => {
  vi.restoreAllMocks()
  while (directories.length) {
    const directory = directories.pop()
    if (directory) rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})

const shiftDay = (dayKey: string, days: number) => {
  const date = new Date(`${dayKey}T00:00:00.000Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

const saveLocationCredentials = (database: ReturnType<typeof createDatabase>, encryptionKey: Buffer, locationId: number) => {
  const username = encryptValue('planning@example.com', encryptionKey)
  const password = encryptValue('secret', encryptionKey)
  upsertEncryptedCredentials(database, locationId, {
    usernameCiphertext: username.ciphertext,
    usernameIv: username.iv,
    usernameTag: username.tag,
    passwordCiphertext: password.ciphertext,
    passwordIv: password.iv,
    passwordTag: password.tag
  })
}

const createItem = (id: string, start: string, gmExternalId: string): PlanningItem => ({
  id,
  cacheKey: id,
  start,
  end: null,
  roomId: `room-${id}`,
  roomName: `Salle ${id}`,
  gmExternalIds: [gmExternalId],
  isBooked: false,
  playerCount: null,
  teamCount: null,
  customerName: null,
  paymentStatus: 'not_applicable',
  remainingDue: null,
  amountPaid: null,
  amountTotal: null,
  bookingId: null,
  bookingReference: null,
  bookingSource: null,
  isSessionRecorded: null
})

describe('full planning route', () => {
  it('returns every GM for the current 06:00 planning day instead of filtering to the selected identity', async () => {
    const dataDir = mkdtempSync(path.join(tmpdir(), '4gms-full-planning-route-'))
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
    const userId = createUser(database, 'full-planning@example.com', 'hash', false)
    const token = 'full-planning-token'
    createSession(database, hashSessionToken(token), userId, '2099-01-01T00:00:00.000Z')
    const locationId = insertLocation(database, { label: 'The Hostel', baseUrl: 'https://mock.4escape.test' })
    addUserLocationAffiliation(database, userId, locationId)
    replaceGmMembers(database, locationId, [
      { externalId: 'gm-a', name: 'Alice GM' },
      { externalId: 'gm-b', name: 'Bob GM' }
    ])
    markUserLocationVerified(database, userId, locationId, 'gm-a')
    setUserPlanningPreferences(database, userId, {
      view: 'cards',
      fields: ['date', 'start', 'room'],
      dayStartHour: 6,
      reservedOnly: false,
      hidePast: false
    })

    const dayKey = getCurrentPlanningDayKeys(new Date(), 'Europe/Paris').operational
    const nextDay = shiftDay(dayKey, 1)
    replacePlanningCache(database, locationId, [
      createItem('a', `${dayKey} 08:00:00`, 'gm-a'),
      createItem('b', `${dayKey} 09:30:00`, 'gm-b'),
      createItem('night', `${nextDay} 02:00:00`, 'gm-b'),
      createItem('outside', `${nextDay} 06:00:00`, 'gm-a')
    ], {
      start: `${dayKey}T06:00:00`,
      end: `${shiftDay(dayKey, 2)}T06:00:00`
    })

    const app = await createApp(config, { database, encryptionKey: Buffer.alloc(32, 9), logger: false })

    try {
      const response = await app.inject({
        method: 'GET',
        url: `/api/planning/locations/${locationId}/full-schedule`,
        headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` }
      })

      expect(response.statusCode).toBe(200)
      expect(response.json()).toMatchObject({
        dayKey,
        dayStartHour: 6,
        gms: expect.arrayContaining([
          expect.objectContaining({ externalId: 'gm-a', name: 'Alice GM' }),
          expect.objectContaining({ externalId: 'gm-b', name: 'Bob GM' })
        ])
      })
      expect(response.json().items.map((item: PlanningItem) => item.cacheKey)).toEqual(['a', 'b', 'night'])

      const civilDayKey = getCurrentPlanningDayKeys(new Date(), 'Europe/Paris').civil
      const nextCivilDay = shiftDay(civilDayKey, 1)
      setUserPlanningPreferences(database, userId, {
        view: 'cards',
        fields: ['date', 'start', 'room'],
        dayStartHour: 0,
        reservedOnly: false,
        hidePast: false
      })
      replacePlanningCache(database, locationId, [
        createItem('civil', `${civilDayKey} 00:30:00`, 'gm-a'),
        createItem('civil-late', `${civilDayKey} 23:30:00`, 'gm-b'),
        createItem('next-civil', `${nextCivilDay} 00:00:00`, 'gm-b')
      ], {
        start: `${civilDayKey}T00:00:00`,
        end: `${nextCivilDay}T06:00:00`
      })

      const civilResponse = await app.inject({
        method: 'GET',
        url: `/api/planning/locations/${locationId}/full-schedule`,
        headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` }
      })
      expect(civilResponse.statusCode).toBe(200)
      expect(civilResponse.json()).toMatchObject({ dayKey: civilDayKey, dayStartHour: 0 })
      expect(civilResponse.json().items.map((item: PlanningItem) => item.cacheKey)).toEqual(['civil', 'civil-late'])
    } finally {
      await app.close()
    }
  })

  it('reads an older backfilled day from Stats instead of contacting 4escape', async () => {
    const dataDir = mkdtempSync(path.join(tmpdir(), '4gms-full-planning-stats-'))
    directories.push(dataDir)
    const config: AppConfig = {
      host: '127.0.0.1', port: 3000, dataDir, cookieSecure: false, sessionTtlDays: 30,
      timezone: 'Europe/Paris', isProduction: false
    }
    const database = createDatabase(dataDir)
    const userId = createUser(database, 'stats-full-planning@example.com', 'hash', false)
    const token = 'stats-full-planning-token'
    createSession(database, hashSessionToken(token), userId, '2099-01-01T00:00:00.000Z')
    const locationId = insertLocation(database, { label: 'The Hostel', baseUrl: 'https://mock.4escape.test' })
    addUserLocationAffiliation(database, userId, locationId)
    replaceGmMembers(database, locationId, [{ externalId: 'gm-a', name: 'Alice GM' }])
    markUserLocationVerified(database, userId, locationId, 'gm-a')
    setUserPlanningPreferences(database, userId, { view: 'cards', fields: ['date'], dayStartHour: 0, reservedOnly: false, hidePast: false })
    const dayKey = new Date(Date.now() - 15 * 86_400_000).toISOString().slice(0, 10)
    const historical = createItem('history', `${dayKey} 14:00:00`, 'gm-a')
    historical.isBooked = true
    historical.bookingId = 'booking-history'
    upsertPlanningHistory(database, locationId, [historical], dayKey + 'T20:00:00.000Z')
    markPlanningStatsBackfill(database, locationId, dayKey.slice(0, 7))
    const fetchSpy = vi.spyOn(FourEscapeClient.prototype, 'fetchPlanningSnapshot')
    const app = await createApp(config, { database, encryptionKey: Buffer.alloc(32, 4), logger: false })

    try {
      const response = await app.inject({
        method: 'GET',
        url: `/api/planning/locations/${locationId}/full-schedule?date=${dayKey}`,
        headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` }
      })
      expect(response.statusCode).toBe(200)
      expect(response.json()).toMatchObject({ dayKey, source: 'stats' })
      expect(response.json().items.map((item: PlanningItem) => item.bookingId)).toEqual(['booking-history'])
      expect(fetchSpy).not.toHaveBeenCalled()

      markPlanningStatsBackfill(database, locationId, '2020-01')
      upsertPlanningHistory(database, locationId, [createItem('too-old', '2020-01-15 14:00:00', 'gm-a')], '2020-01-15T20:00:00.000Z')
      const oldProbe = await app.inject({
        method: 'GET',
        url: `/api/planning/locations/${locationId}/full-schedule?date=2020-01-15&probe=1`,
        headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` }
      })
      expect(oldProbe.statusCode).toBe(200)
      expect(oldProbe.json()).toMatchObject({ source: '4escape', requiresRemoteFetch: true })
    } finally {
      await app.close()
    }
  })

  it('fetches an uncovered future day directly from 4escape without persisting the temporary snapshot', async () => {
    const dataDir = mkdtempSync(path.join(tmpdir(), '4gms-full-planning-remote-'))
    directories.push(dataDir)
    const config: AppConfig = {
      host: '127.0.0.1', port: 3000, dataDir, cookieSecure: false, sessionTtlDays: 30,
      timezone: 'Europe/Paris', isProduction: false
    }
    const database = createDatabase(dataDir)
    const encryptionKey = Buffer.alloc(32, 7)
    const userId = createUser(database, 'remote-full-planning@example.com', 'hash', false)
    const token = 'remote-full-planning-token'
    createSession(database, hashSessionToken(token), userId, '2099-01-01T00:00:00.000Z')
    const locationId = insertLocation(database, { label: 'The Hostel', baseUrl: 'https://mock.4escape.test' })
    addUserLocationAffiliation(database, userId, locationId)
    replaceGmMembers(database, locationId, [{ externalId: 'gm-a', name: 'Alice GM' }])
    markUserLocationVerified(database, userId, locationId, 'gm-a')
    setUserPlanningPreferences(database, userId, { view: 'cards', fields: ['date'], dayStartHour: 6, reservedOnly: false, hidePast: false })
    saveLocationCredentials(database, encryptionKey, locationId)
    const dayKey = '2030-05-12'
    const remoteItem = createItem('remote', `${dayKey} 10:00:00`, 'gm-a')
    vi.spyOn(FourEscapeClient.prototype, 'fetchPlanningSnapshot').mockResolvedValue({
      items: [remoteItem],
      planningMembers: [{ externalId: 'gm-a', name: 'Alice GM' }],
      rooms: [{ externalId: remoteItem.roomId!, name: remoteItem.roomName }],
      diagnostics: { daysRequested: 1, rawEventCount: 1, populatedDayCount: 1, roomCount: 1, planningMemberCount: 1, requestStart: `${dayKey}T06:00:00`, requestEnd: `${shiftDay(dayKey, 1)}T06:00:00` }
    })
    const app = await createApp(config, { database, encryptionKey, logger: false })

    try {
      const probe = await app.inject({
        method: 'GET',
        url: `/api/planning/locations/${locationId}/full-schedule?date=${dayKey}&probe=1`,
        headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` }
      })
      expect(probe.statusCode).toBe(200)
      expect(probe.json()).toMatchObject({ source: '4escape', requiresRemoteFetch: true })

      const response = await app.inject({
        method: 'GET',
        url: `/api/planning/locations/${locationId}/full-schedule?date=${dayKey}`,
        headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` }
      })
      expect(response.statusCode).toBe(200)
      expect(response.json()).toMatchObject({ dayKey, source: '4escape' })
      expect(response.json().items.map((item: PlanningItem) => item.cacheKey)).toEqual(['remote'])
      expect(listPlanningCache(database, locationId)).toEqual([])
      expect(listPlanningHistoryRange(database, locationId, `${dayKey}T06:00:00`, `${shiftDay(dayKey, 1)}T06:00:00`)).toEqual([])
    } finally {
      await app.close()
    }
  })

  it('opens any global-planning session with the connected user personal 4escape account', async () => {
    const dataDir = mkdtempSync(path.join(tmpdir(), '4gms-global-launcher-'))
    directories.push(dataDir)
    const config: AppConfig = {
      host: '127.0.0.1', port: 3000, dataDir, cookieSecure: false, sessionTtlDays: 30,
      timezone: 'Europe/Paris', isProduction: false
    }
    const database = createDatabase(dataDir)
    const encryptionKey = Buffer.alloc(32, 12)
    const userId = createUser(database, 'connected@example.com', 'hash', false)
    const token = 'global-launcher-token'
    createSession(database, hashSessionToken(token), userId, '2099-01-01T00:00:00.000Z')
    const locationId = insertLocation(database, { label: 'The Hostel', baseUrl: 'https://mock.4escape.test' })
    addUserLocationAffiliation(database, userId, locationId)
    replaceGmMembers(database, locationId, [
      { externalId: 'gm-connected', name: 'Connected GM' },
      { externalId: 'gm-other', name: 'Other GM' }
    ])
    markUserLocationVerified(database, userId, locationId, 'gm-connected')
    saveUserEscapeCredentials(database, encryptionKey, userId, locationId, {
      username: 'personal-login@example.com',
      password: 'personal-four-escape-password'
    })
    const otherGmBooking = {
      ...createItem('other-gm-session', '2030-05-12 10:00:00', 'gm-other'),
      isBooked: true,
      paymentStatus: 'paid' as const,
      bookingId: 'other-booking-123'
    }
    replacePlanningCache(database, locationId, [otherGmBooking], {
      start: '2030-05-12T06:00:00',
      end: '2030-05-13T06:00:00'
    })
    const identitySpy = vi.spyOn(FourEscapeClient.prototype, 'verifyIdentity').mockResolvedValue()
    const app = await createApp(config, { database, encryptionKey, logger: false })
    const headers = { cookie: `${SESSION_COOKIE_NAME}=${token}` }

    try {
      const response = await app.inject({
        method: 'GET',
        url: `/api/planning/locations/${locationId}/bookings/other-booking-123?returnTab=planning`,
        headers
      })
      expect(response.statusCode).toBe(200)
      expect(response.body).toContain('name="username" value="personal-login@example.com"')
      expect(response.body).toContain('name="password" value="personal-four-escape-password"')
      expect(response.body).toContain('/admin/planning?date=2030-05-12')
      expect(identitySpy).toHaveBeenCalledWith(expect.objectContaining({
        username: 'personal-login@example.com',
        password: 'personal-four-escape-password'
      }))

      const uncached = await app.inject({
        method: 'GET',
        url: `/api/planning/locations/${locationId}/bookings/uncached-booking-456?returnTab=planning&start=2030-05-13%2002%3A00%3A00`,
        headers
      })
      expect(uncached.statusCode).toBe(200)
      expect(uncached.body).toContain('/admin/planning?date=2030-05-12')
    } finally {
      await app.close()
    }
  })

})
