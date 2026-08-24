import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createDatabase,
  getPlanningStatsSyncAt,
  hasPlanningStatsBackfill,
  insertLocation,
  listPlanningHistory,
  replaceLocationPremises,
  setPlanningStatsSyncAt,
  upsertEncryptedCredentials,
  upsertPlanningHistory,
  type AppDatabase
} from '../src/backend/lib/database.js'
import { encryptValue } from '../src/backend/lib/encryption.js'
import type { LogService } from '../src/backend/services/logService.js'
import {
  getOtherSyncLastRunAt,
  setOtherSyncLastRunAt
} from '../src/backend/services/maintenanceSettings.js'
import { syncLocationStats, syncLocationStatsRolling } from '../src/backend/services/statsSyncService.js'
import type { PlanningItem } from '../src/backend/types.js'

const TIMEZONE = 'Europe/Paris'
const originalFetch = globalThis.fetch
const fixtures: Array<{ database: AppDatabase; directory: string }> = []

const createHistoryItem = (id: string, start: string): PlanningItem => ({
  id,
  cacheKey: id,
  start,
  end: null,
  roomId: `room-${id}`,
  roomName: `Salle ${id}`,
  gmExternalIds: ['gm-stats'],
  isBooked: true,
  playerCount: 4,
  teamCount: null,
  customerName: 'Client Stats',
  paymentStatus: 'paid',
  remainingDue: 0,
  amountPaid: 80,
  amountTotal: 80,
  bookingId: `booking-${id}`,
  bookingReference: null,
  bookingSource: null
})

const createBookedEvent = (id: string, start: string) => ({
  id,
  start,
  roomId: `room-${id}`,
  slotId: `slot-${id}`,
  className: `booked-event booking-${id} gamemaster-gm-stats`,
  slot: { _id: `slot-${id}`, room: `room-${id}`, game_master: ['gm-stats'] },
  booking: { _id: `booking-${id}`, room: `room-${id}`, game_master: ['gm-stats'], enabled: true }
})

const createFixture = () => {
  const directory = mkdtempSync(path.join(tmpdir(), '4gms-stats-rolling-'))
  const database = createDatabase(directory)
  const encryptionKey = Buffer.alloc(32, 13)
  const locationId = insertLocation(database, {
    label: 'Rolling Escape',
    baseUrl: 'https://rolling.4escape.io'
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
    logService: { write: vi.fn() } as unknown as LogService
  }
}

const installPlanningFetch = (payloadForSourceDay: (sourceDay: string) => unknown | Promise<unknown>) => {
  const planningCalls: Array<{ start: string | null; end: string | null }> = []

  globalThis.fetch = async (input, init = {}) => {
    const url = String(input)

    if (url.endsWith('/login') && init.method === 'POST') {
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
      const start = body.get('start')
      planningCalls.push({ start, end: body.get('end') })
      return Response.json(await payloadForSourceDay(start?.slice(0, 10) || ''))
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

describe('rolling Stats synchronization', () => {
  it('coalesces identical view backfills while one request is already active', async () => {
    const { database, encryptionKey, locationId, logService } = createFixture()
    const planningCalls = installPlanningFetch(() => ({ eventsData: [] }))
    const now = new Date('2026-08-10T10:00:00.000Z')
    const first = syncLocationStats(
      database,
      encryptionKey,
      TIMEZONE,
      logService,
      locationId,
      '2026-08',
      'view',
      now
    )
    const second = syncLocationStats(
      database,
      encryptionKey,
      TIMEZONE,
      logService,
      locationId,
      '2026-08',
      'view',
      now
    )

    expect(second).toBe(first)
    await Promise.all([first, second])
    expect(planningCalls).toHaveLength(11)
    expect(hasPlanningStatsBackfill(database, locationId, '2026-08')).toBe(true)
  })

  it('backs off repeated polling backfills after a view-triggered 4escape failure', async () => {
    const { database, encryptionKey, locationId, logService } = createFixture()
    const planningCalls = installPlanningFetch(() => ({}))
    const now = new Date('2026-08-10T10:00:00.000Z')

    await expect(syncLocationStats(
      database,
      encryptionKey,
      TIMEZONE,
      logService,
      locationId,
      '2026-08',
      'view',
      now
    )).rejects.toThrow(/planning/)
    const callsAfterFailure = planningCalls.length

    await expect(syncLocationStats(
      database,
      encryptionKey,
      TIMEZONE,
      logService,
      locationId,
      '2026-08',
      'view',
      now
    )).rejects.toThrow(/attend/)
    expect(planningCalls).toHaveLength(callsAfterFailure)
  })

  it('refreshes both month segments at rollover and keeps every after-midnight civil session', async () => {
    const { database, encryptionKey, locationId, logService } = createFixture()
    const previousMonthSyncAt = '2000-01-01T00:00:00.000Z'
    setPlanningStatsSyncAt(database, locationId, '2026-08', previousMonthSyncAt)
    setOtherSyncLastRunAt(database, 'stats', locationId, '2026-09-02T06:00:00.000Z')
    const eventsBySourceDay: Record<string, unknown[]> = {
      '2026-08-30': [
        createBookedEvent('outside-before', '2026-08-30 23:59:59'),
        createBookedEvent('aug-midnight', '2026-08-31 00:00:00'),
        createBookedEvent('aug-early', '2026-08-31 05:59:59')
      ],
      '2026-08-31': [
        createBookedEvent('aug-daytime', '2026-08-31 06:00:00'),
        createBookedEvent('aug-late', '2026-08-31 23:59:59'),
        createBookedEvent('sep1-midnight', '2026-09-01 00:00:00'),
        createBookedEvent('sep1-early', '2026-09-01 05:59:59')
      ],
      '2026-09-01': [
        createBookedEvent('sep1-daytime', '2026-09-01 06:00:00'),
        createBookedEvent('sep1-late', '2026-09-01 23:59:59'),
        createBookedEvent('sep2-midnight', '2026-09-02 00:00:00'),
        createBookedEvent('sep2-early', '2026-09-02 05:59:59')
      ],
      '2026-09-02': [
        createBookedEvent('sep2-daytime', '2026-09-02 06:00:00'),
        createBookedEvent('sep2-late', '2026-09-02 23:59:59'),
        createBookedEvent('outside-after', '2026-09-03 00:00:00')
      ]
    }
    const planningCalls = installPlanningFetch(sourceDay => ({ eventsData: eventsBySourceDay[sourceDay] ?? [] }))

    const result = await syncLocationStatsRolling(
      database,
      encryptionKey,
      TIMEZONE,
      logService,
      locationId,
      2,
      'automatic',
      new Date('2026-09-02T10:00:00.000Z')
    )

    expect(result).toMatchObject({
      range: { start: '2026-08-31T00:00:00', end: '2026-09-03T00:00:00' },
      months: ['2026-08', '2026-09'],
      segmentCount: 2,
      mode: 'rolling-days'
    })
    expect(planningCalls.map(call => call.start)).toEqual([
      '2026-08-30T00:00:00',
      '2026-08-31T00:00:00',
      '2026-08-31T00:00:00',
      '2026-09-01T00:00:00',
      '2026-09-02T00:00:00'
    ])
    expect(listPlanningHistory(database, locationId, '2026-08').map(item => item.start)).toEqual([
      '2026-08-31 00:00:00',
      '2026-08-31 05:59:59',
      '2026-08-31 06:00:00',
      '2026-08-31 23:59:59'
    ])
    expect(listPlanningHistory(database, locationId, '2026-09').map(item => item.start)).toEqual([
      '2026-09-01 00:00:00',
      '2026-09-01 05:59:59',
      '2026-09-01 06:00:00',
      '2026-09-01 23:59:59',
      '2026-09-02 00:00:00',
      '2026-09-02 05:59:59',
      '2026-09-02 06:00:00',
      '2026-09-02 23:59:59'
    ])
    expect(getPlanningStatsSyncAt(database, locationId, '2026-08')).not.toBe(previousMonthSyncAt)
    expect(hasPlanningStatsBackfill(database, locationId, '2026-09')).toBe(true)
  })

  it('performs a full current-month backfill before switching to rolling days', async () => {
    const { database, encryptionKey, locationId, logService } = createFixture()
    upsertPlanningHistory(
      database,
      locationId,
      [createHistoryItem('stale-first-day', '2026-09-01 12:00:00')],
      '2000-01-01T00:00:00.000Z'
    )
    const planningCalls = installPlanningFetch(sourceDay => ({
      eventsData: sourceDay === '2026-09-10'
        ? [createBookedEvent('fresh-today', '2026-09-10 18:00:00')]
        : []
    }))

    await syncLocationStatsRolling(
      database,
      encryptionKey,
      TIMEZONE,
      logService,
      locationId,
      0,
      'automatic',
      new Date('2026-09-10T10:00:00.000Z')
    )

    expect(planningCalls[0]).toEqual({
      start: '2026-08-31T00:00:00',
      end: '2026-09-01T00:00:00'
    })
    expect(planningCalls.at(-1)).toEqual({
      start: '2026-09-10T00:00:00',
      end: '2026-09-11T00:00:00'
    })
    expect(listPlanningHistory(database, locationId, '2026-09')).toEqual([
      expect.objectContaining({
        cacheKey: 'booking:booking-fresh-today',
        start: '2026-09-10 18:00:00'
      })
    ])
    expect(hasPlanningStatsBackfill(database, locationId, '2026-09')).toBe(true)
  })

  it('uses the exact requested civil duration for a forced refresh', async () => {
    const { database, encryptionKey, locationId, logService } = createFixture()
    setOtherSyncLastRunAt(database, 'stats', locationId, '2026-06-01T08:00:00.000Z')
    const planningCalls = installPlanningFetch(() => ({ eventsData: [] }))

    const result = await syncLocationStatsRolling(
      database,
      encryptionKey,
      TIMEZONE,
      logService,
      locationId,
      1,
      'manual',
      new Date('2026-08-10T10:00:00.000Z')
    )

    expect(result.range).toEqual({
      start: '2026-08-09T00:00:00',
      end: '2026-08-11T00:00:00'
    })
    expect(planningCalls.map(call => call.start)).toEqual([
      '2026-08-08T00:00:00',
      '2026-08-09T00:00:00',
      '2026-08-10T00:00:00'
    ])
    expect(hasPlanningStatsBackfill(database, locationId, '2026-08')).toBe(false)
    expect(getOtherSyncLastRunAt(database, 'stats', locationId)).toBe('2026-06-01T08:00:00.000Z')
  })

  it('does not truncate a configured force range at the oldest visible month', async () => {
    const { database, encryptionKey, locationId, logService } = createFixture()
    const planningCalls = installPlanningFetch(() => ({ eventsData: [] }))

    const result = await syncLocationStatsRolling(
      database,
      encryptionKey,
      TIMEZONE,
      logService,
      locationId,
      92,
      'manual',
      new Date('2026-08-10T10:00:00.000Z')
    )

    expect(result.range).toEqual({
      start: '2026-05-10T00:00:00',
      end: '2026-08-11T00:00:00'
    })
    expect(result.months).toEqual(['2026-05', '2026-06', '2026-07', '2026-08'])
    expect(planningCalls[0]?.start).toBe('2026-05-09T00:00:00')
    expect(planningCalls.at(-1)?.start).toBe('2026-08-10T00:00:00')
  })

  it('does not let a manual force become the fallback checkpoint for the next automatic run', async () => {
    const { database, encryptionKey, locationId, logService } = createFixture()
    setPlanningStatsSyncAt(database, locationId, '2026-08', '2026-08-01T08:00:00.000Z')
    const planningCalls = installPlanningFetch(() => ({ eventsData: [] }))

    await syncLocationStatsRolling(
      database,
      encryptionKey,
      TIMEZONE,
      logService,
      locationId,
      0,
      'manual',
      new Date('2026-08-10T10:00:00.000Z')
    )
    const callsBeforeAutomatic = planningCalls.length

    await syncLocationStatsRolling(
      database,
      encryptionKey,
      TIMEZONE,
      logService,
      locationId,
      0,
      'automatic',
      new Date('2026-08-12T10:00:00.000Z')
    )

    expect(planningCalls[callsBeforeAutomatic]?.start).toBe('2026-07-31T00:00:00')
    expect(getOtherSyncLastRunAt(database, 'stats', locationId)).not.toBeNull()
  })

  it('resolves an automatic rolling day only when its queued work actually starts', async () => {
    const { database, encryptionKey, locationId, logService } = createFixture()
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

    const first = syncLocationStatsRolling(
      database,
      encryptionKey,
      TIMEZONE,
      logService,
      locationId,
      0,
      'manual',
      new Date('2026-08-10T21:59:00.000Z')
    )
    await firstCallStarted
    const second = syncLocationStatsRolling(
      database,
      encryptionKey,
      TIMEZONE,
      logService,
      locationId,
      0,
      'automatic',
      () => new Date('2026-08-10T22:01:00.000Z')
    )

    releaseFirstCall?.()
    const [, secondResult] = await Promise.all([first, second])
    expect(secondResult.range).toEqual({
      start: '2026-08-11T00:00:00',
      end: '2026-08-12T00:00:00'
    })
  })

  it('does not mark a partially refreshed previous month as fully backfilled', async () => {
    const { database, encryptionKey, locationId, logService } = createFixture()
    const currentMonthSyncAt = '2000-01-01T00:00:00.000Z'
    setPlanningStatsSyncAt(database, locationId, '2026-09', currentMonthSyncAt)
    setOtherSyncLastRunAt(database, 'stats', locationId, '2026-09-02T06:00:00.000Z')
    upsertPlanningHistory(
      database,
      locationId,
      [createHistoryItem('partial-august', '2026-08-31 18:00:00')],
      '2000-01-01T00:00:00.000Z'
    )
    installPlanningFetch(() => ({ eventsData: [] }))

    await syncLocationStatsRolling(
      database,
      encryptionKey,
      TIMEZONE,
      logService,
      locationId,
      2,
      'automatic',
      new Date('2026-09-02T10:00:00.000Z')
    )

    expect(listPlanningHistory(database, locationId, '2026-08')).toEqual([])
    expect(hasPlanningStatsBackfill(database, locationId, '2026-08')).toBe(false)
    expect(getPlanningStatsSyncAt(database, locationId, '2026-09')).not.toBe(currentMonthSyncAt)
    expect(getOtherSyncLastRunAt(database, 'stats', locationId)).not.toBe('2026-09-02T06:00:00.000Z')
  })

  it('preserves history and synchronization state when 4escape returns an invalid planning payload', async () => {
    const { database, encryptionKey, locationId, logService } = createFixture()
    const monthSyncAt = '2000-01-01T00:00:00.000Z'
    const rollingSyncAt = '2026-08-10T08:00:00.000Z'
    setPlanningStatsSyncAt(database, locationId, '2026-08', monthSyncAt)
    setOtherSyncLastRunAt(database, 'stats', locationId, rollingSyncAt)
    upsertPlanningHistory(
      database,
      locationId,
      [createHistoryItem('preserved', '2026-08-10 18:00:00')],
      '2000-01-02T00:00:00.000Z'
    )
    const historyBefore = listPlanningHistory(database, locationId, '2026-08')
    installPlanningFetch(() => ({}))

    await expect(syncLocationStatsRolling(
      database,
      encryptionKey,
      TIMEZONE,
      logService,
      locationId,
      0,
      'automatic',
      new Date('2026-08-10T10:00:00.000Z')
    )).rejects.toThrow(/planning/)

    expect(listPlanningHistory(database, locationId, '2026-08')).toEqual(historyBefore)
    expect(getPlanningStatsSyncAt(database, locationId, '2026-08')).toBe(monthSyncAt)
    expect(getOtherSyncLastRunAt(database, 'stats', locationId)).toBe(rollingSyncAt)
  })

  it('keeps history when two valid responses disagree about a destructive removal', async () => {
    const { database, encryptionKey, locationId, logService } = createFixture()
    const monthSyncAt = '2026-08-10T08:00:00.000Z'
    const rollingSyncAt = '2026-08-10T08:00:00.000Z'
    setPlanningStatsSyncAt(database, locationId, '2026-08', monthSyncAt)
    setOtherSyncLastRunAt(database, 'stats', locationId, rollingSyncAt)
    upsertPlanningHistory(
      database,
      locationId,
      [createHistoryItem('preserved', '2026-08-10 18:00:00')],
      monthSyncAt
    )
    let currentPageCalls = 0

    installPlanningFetch(sourceDay => {
      if (sourceDay !== '2026-08-10') return { eventsData: [] }
      currentPageCalls += 1
      return {
        eventsData: currentPageCalls === 1
          ? []
          : [createBookedEvent('preserved', '2026-08-10 18:00:00')]
      }
    })

    await expect(syncLocationStatsRolling(
      database,
      encryptionKey,
      TIMEZONE,
      logService,
      locationId,
      0,
      'automatic',
      new Date('2026-08-10T10:00:00.000Z')
    )).rejects.toThrow(/incohÃ©rents/)

    expect(listPlanningHistory(database, locationId, '2026-08')).toEqual([
      expect.objectContaining({ bookingId: 'booking-preserved' })
    ])
    expect(getOtherSyncLastRunAt(database, 'stats', locationId)).toBe(rollingSyncAt)
  })

  it('accepts a genuinely empty civil day only after the destructive result is confirmed twice', async () => {
    const { database, encryptionKey, locationId, logService } = createFixture()
    setPlanningStatsSyncAt(database, locationId, '2026-08', '2026-08-10T08:00:00.000Z')
    setOtherSyncLastRunAt(database, 'stats', locationId, '2026-08-10T08:00:00.000Z')
    upsertPlanningHistory(
      database,
      locationId,
      [createHistoryItem('cancelled', '2026-08-10 18:00:00')],
      '2026-08-10T08:00:00.000Z'
    )
    const planningCalls = installPlanningFetch(() => ({ eventsData: [] }))

    await syncLocationStatsRolling(
      database,
      encryptionKey,
      TIMEZONE,
      logService,
      locationId,
      0,
      'automatic',
      new Date('2026-08-10T10:00:00.000Z')
    )

    expect(planningCalls).toHaveLength(4)
    expect(listPlanningHistory(database, locationId, '2026-08')).toEqual([])
  })

  it('keeps every month unchanged when a later segment returns an invalid payload', async () => {
    const { database, encryptionKey, locationId, logService } = createFixture()
    const augustSyncAt = '2026-08-31T08:00:00.000Z'
    const septemberSyncAt = '2026-09-02T08:00:00.000Z'
    const rollingSyncAt = '2026-09-02T09:00:00.000Z'
    setPlanningStatsSyncAt(database, locationId, '2026-08', augustSyncAt)
    setPlanningStatsSyncAt(database, locationId, '2026-09', septemberSyncAt)
    setOtherSyncLastRunAt(database, 'stats', locationId, rollingSyncAt)
    upsertPlanningHistory(
      database,
      locationId,
      [
        createHistoryItem('preserved-august', '2026-08-31 18:00:00'),
        createHistoryItem('preserved-september', '2026-09-01 18:00:00')
      ],
      '2026-09-02T08:30:00.000Z'
    )
    const augustBefore = listPlanningHistory(database, locationId, '2026-08')
    const septemberBefore = listPlanningHistory(database, locationId, '2026-09')
    let augustBoundaryCalls = 0

    installPlanningFetch(sourceDay => {
      if (sourceDay === '2026-08-31') {
        augustBoundaryCalls += 1

        if (augustBoundaryCalls > 1) {
          return [{ error: 'temporary upstream failure' }]
        }
      }

      return { eventsData: [] }
    })

    await expect(syncLocationStatsRolling(
      database,
      encryptionKey,
      TIMEZONE,
      logService,
      locationId,
      2,
      'automatic',
      new Date('2026-09-02T10:00:00.000Z')
    )).rejects.toThrow(/planning/)

    expect(listPlanningHistory(database, locationId, '2026-08')).toEqual(augustBefore)
    expect(listPlanningHistory(database, locationId, '2026-09')).toEqual(septemberBefore)
    expect(getPlanningStatsSyncAt(database, locationId, '2026-08')).toBe(augustSyncAt)
    expect(getPlanningStatsSyncAt(database, locationId, '2026-09')).toBe(septemberSyncAt)
    expect(getOtherSyncLastRunAt(database, 'stats', locationId)).toBe(rollingSyncAt)
  })
})
