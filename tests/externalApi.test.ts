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
  getSetting,
  insertLocation,
  markPlanningStatsBackfill,
  replaceGmMembers,
  setUserStatsRoomRates,
  upsertPlanningHistory,
  upsertUserGmProfile
} from '../src/backend/lib/database.js'
import type { PlanningItem } from '../src/backend/types.js'

const directories: string[] = []

afterEach(() => {
  while (directories.length) {
    const directory = directories.pop()
    if (directory) rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})

const createStatsItem = (
  bookingId: string,
  start: string,
  gmExternalId: string,
  roomId: string,
  roomName: string,
  end: string
): PlanningItem => ({
  id: bookingId,
  cacheKey: `booking:${bookingId}`,
  start,
  end,
  roomId,
  roomName,
  gmExternalIds: [gmExternalId],
  isBooked: true,
  playerCount: 4,
  teamCount: 1,
  customerName: 'Client masqué',
  paymentStatus: 'paid',
  remainingDue: 0,
  amountPaid: 120,
  amountTotal: 120,
  bookingId,
  bookingReference: `REF-${bookingId}`,
  bookingSource: 'public',
  iconUrls: []
})

describe('external API administration and Stats route', () => {
  it('creates an encrypted key, exposes the route catalog and filters several Stats months for one GM', async () => {
    const dataDir = mkdtempSync(path.join(tmpdir(), '4gms-external-api-'))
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
    const encryptionKey = Buffer.alloc(32, 12)
    const adminId = createUser(database, 'api-admin@example.com', 'hash', true)
    const token = 'api-admin-token'
    createSession(database, hashSessionToken(token), adminId, '2099-01-01T00:00:00.000Z')
    const locationId = insertLocation(database, { label: 'The Hostel', baseUrl: 'https://mock.4escape.test' })
    replaceGmMembers(database, locationId, [
      { externalId: 'gm-thibaut', name: 'Thibaut Tourte' },
      { externalId: 'gm-pauline', name: 'Pauline Gatellier' }
    ])
    upsertUserGmProfile(database, adminId, locationId, 'gm-thibaut')
    upsertPlanningHistory(database, locationId, [
      createStatsItem('july-thibaut', '2026-07-10 14:00:00', 'gm-thibaut', 'room-a', 'Salle A', '2026-07-10 15:30:00'),
      createStatsItem('august-thibaut', '2026-08-11 15:00:00', 'gm-thibaut', 'room-b', 'Salle B', '2026-08-11 16:10:00'),
      createStatsItem('august-pauline', '2026-08-12 16:00:00', 'gm-pauline', 'room-a', 'Salle A', '2026-08-12 17:00:00')
    ], '2026-08-31T20:00:00.000Z')
    markPlanningStatsBackfill(database, locationId, '2026-07')
    markPlanningStatsBackfill(database, locationId, '2026-08')
    setUserStatsRoomRates(database, adminId, locationId, [
      { roomId: 'room-a', rateCents: 2500 },
      { roomId: 'room-b', rateCents: 3150 }
    ])
    const app = await createApp(config, { database, encryptionKey, logger: false })

    try {
      const adminResponse = await app.inject({
        method: 'GET',
        url: '/api/admin/external-api',
        headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` }
      })
      expect(adminResponse.statusCode).toBe(200)
      const adminPayload = adminResponse.json()
      expect(adminPayload.apiKey).toMatch(/^4gms_[A-Za-z0-9_-]+$/)
      expect(adminPayload.routes).toEqual(expect.arrayContaining([
        expect.objectContaining({ method: 'GET', path: '/api/external/v1/stats', key: 'gm-stats' })
      ]))
      expect(adminPayload.locations).toEqual(expect.arrayContaining([
        expect.objectContaining({
          id: locationId,
          label: 'The Hostel',
          selectedGmId: 'gm-thibaut',
          months: expect.arrayContaining(['2026-07', '2026-08']),
          gms: expect.arrayContaining([expect.objectContaining({ externalId: 'gm-thibaut', name: 'Thibaut Tourte' })])
        })
      ]))

      const storedKey = getSetting(database, 'external_api_key_v1') || ''
      expect(storedKey).not.toContain(adminPayload.apiKey)
      expect(storedKey).toContain('ciphertext')
      expect(storedKey).toContain('hash')

      const unauthenticated = await app.inject({
        method: 'GET',
        url: `/api/external/v1/stats?locationId=${locationId}&gmId=gm-thibaut&months=2026-07,2026-08`
      })
      expect(unauthenticated.statusCode).toBe(401)

      const response = await app.inject({
        method: 'GET',
        url: `/api/external/v1/stats?locationId=${locationId}&gmId=gm-thibaut&months=2026-07,2026-08`,
        headers: { authorization: `Bearer ${adminPayload.apiKey}` }
      })
      expect(response.statusCode).toBe(200)
      expect(response.json()).toMatchObject({
        location: { id: locationId, label: 'The Hostel' },
        gm: { externalId: 'gm-thibaut', name: 'Thibaut Tourte' },
        months: ['2026-07', '2026-08'],
        totalGames: 2,
        rooms: [
          expect.objectContaining({ games: 1, uniqueRate: 25 }),
          expect.objectContaining({ games: 1, uniqueRate: 31.5 })
        ],
        by_date: {
          '07-2026': expect.objectContaining({
            month: '2026-07',
            historyReady: true,
            totalGames: 1,
            timestamps: ['2026-07-10 14:00:00']
          }),
          '08-2026': expect.objectContaining({
            month: '2026-08',
            historyReady: true,
            totalGames: 1,
            timestamps: ['2026-08-11 15:00:00']
          })
        },
        by_room: {
          'room-a': expect.objectContaining({
            roomId: 'room-a', roomName: 'Salle A', totalGames: 1, uniqueRate: 25, timestamps: ['2026-07-10 14:00:00'],
            sessions: [{ start: '2026-07-10 14:00:00', end: '2026-07-10 15:30:00', durationMinutes: 90 }]
          }),
          'room-b': expect.objectContaining({
            roomId: 'room-b', roomName: 'Salle B', totalGames: 1, uniqueRate: 31.5, timestamps: ['2026-08-11 15:00:00'],
            sessions: [{ start: '2026-08-11 15:00:00', end: '2026-08-11 16:10:00', durationMinutes: 70 }]
          })
        }
      })
      expect(response.json().items.map((item: { bookingId: string }) => item.bookingId)).toEqual(['july-thibaut', 'august-thibaut'])
      expect(response.json().items[0]).toMatchObject({
        end: '2026-07-10 15:30:00',
        durationMinutes: 90,
        uniqueRate: 25
      })
      expect(response.json()).not.toHaveProperty('byMonth')
      expect(JSON.stringify(response.json())).not.toContain('Client masqué')
    } finally {
      await app.close()
    }
  })

  it('invalidates the previous Bearer key immediately after an administrator reroll', async () => {
    const dataDir = mkdtempSync(path.join(tmpdir(), '4gms-external-api-reroll-'))
    directories.push(dataDir)
    const config: AppConfig = {
      host: '127.0.0.1', port: 3000, dataDir, cookieSecure: false, sessionTtlDays: 30,
      timezone: 'Europe/Paris', isProduction: false
    }
    const database = createDatabase(dataDir)
    const encryptionKey = Buffer.alloc(32, 13)
    const adminId = createUser(database, 'api-reroll@example.com', 'hash', true)
    const token = 'api-reroll-token'
    createSession(database, hashSessionToken(token), adminId, '2099-01-01T00:00:00.000Z')
    const locationId = insertLocation(database, { label: 'Escape', baseUrl: 'https://reroll.4escape.test' })
    replaceGmMembers(database, locationId, [{ externalId: 'gm-a', name: 'Alice GM' }])
    markPlanningStatsBackfill(database, locationId, '2026-08')
    const app = await createApp(config, { database, encryptionKey, logger: false })

    try {
      const first = await app.inject({
        method: 'GET', url: '/api/admin/external-api', headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` }
      })
      const firstKey = first.json().apiKey as string
      const reroll = await app.inject({
        method: 'POST', url: '/api/admin/external-api/key/reroll', headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` }
      })
      expect(reroll.statusCode).toBe(200)
      const secondKey = reroll.json().apiKey as string
      expect(secondKey).not.toBe(firstKey)

      const url = `/api/external/v1/stats?locationId=${locationId}&gmId=gm-a&months=2026-08`
      expect((await app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${firstKey}` } })).statusCode).toBe(401)
      expect((await app.inject({ method: 'GET', url, headers: { authorization: `Bearer ${secondKey}` } })).statusCode).toBe(200)
    } finally {
      await app.close()
    }
  })
})
