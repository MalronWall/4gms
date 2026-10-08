import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createDatabase,
  findLocationById,
  insertLocation,
  listPlanningCache,
  replaceLocationPremises,
  replacePlanningCache,
  upsertEncryptedCredentials,
  type AppDatabase
} from '../src/backend/lib/database.js'
import { encryptValue } from '../src/backend/lib/encryption.js'
import type { LogService } from '../src/backend/services/logService.js'
import type { NotificationService } from '../src/backend/services/notificationService.js'
import { syncLocationPlanning, syncLocationPlanningToday } from '../src/backend/services/planningSyncService.js'
import type { PlanningItem } from '../src/backend/types.js'

const TIMEZONE = 'Europe/Paris'
const originalFetch = globalThis.fetch
const fixtures: Array<{ database: AppDatabase; directory: string }> = []

const createPlanningItem = (id: string, start: string): PlanningItem => ({
  id,
  cacheKey: `booking:booking-${id}`,
  start,
  end: null,
  roomId: `room-${id}`,
  roomName: `Salle ${id}`,
  gmExternalIds: ['gm-planning'],
  isBooked: true,
  playerCount: 4,
  teamCount: null,
  customerName: 'Client Planning',
  paymentStatus: 'paid',
  remainingDue: 0,
  amountPaid: 80,
  amountTotal: 80,
  bookingId: `booking-${id}`,
  bookingReference: null,
  bookingSource: null
})

const createBookedEvent = (id: string, start: string, gmExternalId = 'gm-planning') => ({
  id,
  start,
  roomId: `room-${id}`,
  slotId: `slot-${id}`,
  className: `booked-event booking-${id} gamemaster-${gmExternalId}`,
  slot: {
    _id: `slot-${id}`,
    room: `room-${id}`,
    game_master: [gmExternalId]
  },
  booking: {
    _id: `booking-${id}`,
    room: `room-${id}`,
    game_master: [gmExternalId],
    enabled: true
  }
})

const createFixture = () => {
  const directory = mkdtempSync(path.join(tmpdir(), '4gms-planning-scopes-'))
  const database = createDatabase(directory)
  const encryptionKey = Buffer.alloc(32, 19)
  const locationId = insertLocation(database, {
    label: 'Planning Scopes Escape',
    baseUrl: 'https://planning-scopes.4escape.io'
  })
  const username = encryptValue('admin@example.com', encryptionKey)
  const password = encryptValue('four-escape-password', encryptionKey)

  replaceLocationPremises(database, locationId, [{ id: 'premise-1', name: 'Escape principal' }])
  upsertEncryptedCredentials(database, locationId, {
    usernameCiphertext: username.ciphertext,
    usernameIv: username.iv,
    usernameTag: username.tag,
    passwordCiphertext: password.ciphertext,
    passwordIv: password.iv,
    passwordTag: password.tag
  })
  fixtures.push({ database, directory })

  return {
    database,
    encryptionKey,
    locationId,
    logService: { write: vi.fn() } as unknown as LogService,
    notificationService: { sendPlanningTransition: vi.fn() } as unknown as NotificationService
  }
}

const installPlanningFetch = (
  payloadForSourceDay: (sourceDay: string, acquisition: number) => unknown | Promise<unknown>
) => {
  let acquisition = 0
  const planningCalls: Array<{ acquisition: number; start: string; end: string }> = []

  globalThis.fetch = async (input, init = {}) => {
    const url = String(input)

    if (url.endsWith('/login') && init.method === 'POST') {
      acquisition += 1
      return new Response('', { status: 302 })
    }

    if (url.endsWith('/login')) {
      return new Response('<html><body><select name="premise"></select></body></html>')
    }

    if (url.endsWith('/admin/rooms/members')) {
      return new Response('<html><body>members</body></html>')
    }

    if (url.includes('/admin/planning?date=')) {
      return new Response('<html><body>planning</body></html>')
    }

    if (url.endsWith('/admin/planning/json')) {
      const body = init.body as URLSearchParams
      const start = body.get('start') || ''
      const end = body.get('end') || ''

      planningCalls.push({ acquisition, start, end })
      return Response.json(await payloadForSourceDay(start.slice(0, 10), acquisition))
    }

    return new Response('Not found', { status: 404 })
  }

  return planningCalls
}

afterEach(() => {
  globalThis.fetch = originalFetch

  while (fixtures.length > 0) {
    const fixture = fixtures.pop()

    if (fixture) {
      fixture.database.close()
      rmSync(fixture.directory, { recursive: true, force: true })
    }
  }
})

describe('full planning synchronization scopes', () => {
  it('refreshes the maximum administrator range through bounded acquisitions and replaces the complete cache', async () => {
    const {
      database,
      encryptionKey,
      locationId,
      logService,
      notificationService
    } = createFixture()
    const eventsBySourceDay: Record<string, unknown[]> = {
      '2026-07-10': [createBookedEvent('first-boundary', '2026-07-11 00:00:00')],
      '2026-09-06': [createBookedEvent('last-boundary', '2026-09-07 05:59:59')]
    }
    const planningCalls = installPlanningFetch(sourceDay => ({
      eventsData: eventsBySourceDay[sourceDay] ?? []
    }))

    const result = await syncLocationPlanning(
      database,
      encryptionKey,
      TIMEZONE,
      logService,
      notificationService,
      locationId,
      'manual',
      4,
      30,
      new Date('2026-08-10T10:00:00.000Z')
    )

    expect(result).toMatchObject({
      itemCount: 2,
      range: {
        start: '2026-07-11T00:00:00',
        end: '2026-09-07T06:00:00'
      },
      diagnostics: {
        daysRequested: 60,
        rawEventCount: 2,
        populatedDayCount: 2
      }
    })
    const callsPerAcquisition = planningCalls.reduce<Record<number, number>>((counts, call) => {
      counts[call.acquisition] = (counts[call.acquisition] ?? 0) + 1
      return counts
    }, {})

    expect(callsPerAcquisition).toEqual({ 1: 31, 2: 29 })
    expect(Object.values(callsPerAcquisition).every(count => count < 35)).toBe(true)
    expect(planningCalls[0]).toEqual({
      acquisition: 1,
      start: '2026-07-10T00:00:00',
      end: '2026-07-11T00:00:00'
    })
    expect(planningCalls.at(-1)).toEqual({
      acquisition: 2,
      start: '2026-09-06T00:00:00',
      end: '2026-09-07T00:00:00'
    })
    expect(listPlanningCache(database, locationId)).toEqual([
      expect.objectContaining({
        cacheKey: 'slot-first-boundary',
        start: '2026-07-11 00:00:00'
      }),
      expect.objectContaining({
        cacheKey: 'slot-last-boundary',
        start: '2026-09-07 05:59:59'
      })
    ])
    expect(findLocationById(database, locationId)).toMatchObject({
      lastPlanningSyncAt: result.syncedAt,
      lastPlanningSyncError: null,
      planningRangeStart: '2026-07-11T00:00:00',
      planningRangeEnd: '2026-09-07T06:00:00'
    })
  })

  it('keeps every existing cache column unchanged when a later acquisition has an invalid payload', async () => {
    const {
      database,
      encryptionKey,
      locationId,
      logService,
      notificationService
    } = createFixture()
    replacePlanningCache(
      database,
      locationId,
      [createPlanningItem('preserved', '2026-08-10 18:00:00')],
      {
        start: '2026-08-10T00:00:00',
        end: '2026-08-31T00:00:00'
      },
      '2026-08-10T08:00:00.000Z'
    )
    const cacheBefore = database.prepare(`
      SELECT *
      FROM planning_cache
      WHERE location_id = ?
      ORDER BY cache_key
    `).all(locationId)
    const locationBefore = findLocationById(database, locationId)
    const planningCalls = installPlanningFetch((sourceDay, acquisition) => {
      if (acquisition === 2 && sourceDay === '2026-08-20') {
        return {}
      }

      return {
        eventsData: sourceDay === '2026-07-10'
          ? [createBookedEvent('not-committed', '2026-07-11 00:00:00')]
          : []
      }
    })

    await expect(syncLocationPlanning(
      database,
      encryptionKey,
      TIMEZONE,
      logService,
      notificationService,
      locationId,
      'manual',
      4,
      30,
      new Date('2026-08-10T10:00:00.000Z')
    )).rejects.toThrow(/planning/)

    expect(planningCalls.some(call => call.acquisition === 2 && call.start === '2026-08-20T00:00:00')).toBe(true)
    expect(database.prepare(`
      SELECT *
      FROM planning_cache
      WHERE location_id = ?
      ORDER BY cache_key
    `).all(locationId)).toEqual(cacheBefore)
    expect(listPlanningCache(database, locationId)).toEqual([
      expect.objectContaining(createPlanningItem('preserved', '2026-08-10 18:00:00'))
    ])
    expect(findLocationById(database, locationId)).toMatchObject({
      lastPlanningSyncAt: locationBefore?.lastPlanningSyncAt,
      planningRangeStart: locationBefore?.planningRangeStart,
      planningRangeEnd: locationBefore?.planningRangeEnd
    })
  })

  it('resolves the 06:00 operational boundary when a queued day refresh actually starts', async () => {
    const {
      database,
      encryptionKey,
      locationId,
      logService,
      notificationService
    } = createFixture()
    let releaseFirstCall: (() => void) | null = null
    let markFirstCallStarted: (() => void) | null = null
    const firstCallStarted = new Promise<void>(resolve => { markFirstCallStarted = resolve })
    const firstCallGate = new Promise<void>(resolve => { releaseFirstCall = resolve })
    let blocked = false

    installPlanningFetch(async () => {
      if (!blocked) {
        blocked = true
        markFirstCallStarted?.()
        await firstCallGate
      }

      return { eventsData: [] }
    })

    const first = syncLocationPlanningToday(
      database,
      encryptionKey,
      TIMEZONE,
      logService,
      notificationService,
      locationId,
      'manual',
      0,
      new Date('2026-08-11T03:59:00.000Z')
    )
    await firstCallStarted
    const second = syncLocationPlanningToday(
      database,
      encryptionKey,
      TIMEZONE,
      logService,
      notificationService,
      locationId,
      'automatic',
      0,
      () => new Date('2026-08-11T04:01:00.000Z')
    )

    releaseFirstCall?.()
    const [, secondResult] = await Promise.all([first, second])
    expect(secondResult.range).toEqual({
      start: '2026-08-11T06:00:00',
      end: '2026-08-12T06:00:00'
    })
  })

  it('refreshes every GM session in the global planning during a day-only sync', async () => {
    const { database, encryptionKey, locationId, logService, notificationService } = createFixture()
    installPlanningFetch(sourceDay => ({
      eventsData: sourceDay === '2026-08-10'
        ? [
            createBookedEvent('alice', '2026-08-10 10:00:00', 'gm-alice'),
            createBookedEvent('bob', '2026-08-10 11:30:00', 'gm-bob')
          ]
        : []
    }))

    const result = await syncLocationPlanningToday(
      database,
      encryptionKey,
      TIMEZONE,
      logService,
      notificationService,
      locationId,
      'manual',
      0,
      new Date('2026-08-10T10:00:00.000Z')
    )

    expect(result.itemCount).toBe(2)
    expect(listPlanningCache(database, locationId)).toEqual([
      expect.objectContaining({ cacheKey: 'slot-alice', gmExternalIds: ['gm-alice'] }),
      expect.objectContaining({ cacheKey: 'slot-bob', gmExternalIds: ['gm-bob'] })
    ])
  })
})
