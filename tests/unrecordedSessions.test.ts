import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  addUserLocationAffiliation,
  createDatabase,
  createUser,
  insertLocation,
  listUnrecordedPlanningHistory,
  markPlanningHistorySessionRecorded,
  markUserLocationVerified,
  replaceGmMembers,
  replacePlanningCache,
  upsertPlanningHistory
} from '../src/backend/lib/database.js'
import { getUnrecordedSessionRange, listUserUnrecordedSessions } from '../src/backend/services/bookingSessionService.js'
import { normalizePlanningSnapshotItems } from '../src/backend/services/fourEscapeClient.js'
import type { PlanningItem } from '../src/backend/types.js'

let directory: string | null = null

afterEach(() => {
  if (directory) rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  directory = null
})

const createItem = (id: string, overrides: Partial<PlanningItem> = {}): PlanningItem => ({
  id,
  cacheKey: id,
  start: '2026-08-30 21:35:00',
  end: '2026-08-30 22:35:00',
  roomId: 'room-1',
  roomName: 'Le Labyrinthe',
  gmExternalIds: ['gm-main'],
  isBooked: true,
  playerCount: 6,
  teamCount: 1,
  customerName: 'Alizee COENE',
  phoneNumber: '+33 7 77 93 45 86',
  customerEmail: 'alizee@example.com',
  bookingObservation: 'Anniversaire',
  clientObservation: 'Sans indice',
  observations: 'Observation : Anniversaire\nClient : Sans indice',
  paymentStatus: 'paid',
  remainingDue: 0,
  amountPaid: 160.25,
  amountTotal: 160.25,
  bookingId: `booking-${id}`,
  bookingReference: '2026-P6163',
  bookingSource: 'public',
  availableOnCall: false,
  isSessionRecorded: false,
  sessionStatus: null,
  iconUrls: ['https://cdn.example/icon.jpg'],
  ...overrides
})

describe('unrecorded session history', () => {
  it('keeps Chloe in the queue even when 4escape adds her exact customer room link', () => {
    directory = mkdtempSync(path.join(tmpdir(), '4gms-unrecorded-chloe-'))
    const database = createDatabase(directory)
    try {
      const locationId = insertLocation(database, { label: 'Escape', baseUrl: 'https://escape.4escape.io' })
      const event = {
        id: 'slot-chloe',
        roomId: '628b835fb02d25cfedfc9728',
        start: '2026-09-02 19:00:00',
        end: '2026-09-02 20:10:00',
        className: 'booked-event order-status-completed-event',
        game_master: ['666c47cd43dddd4276756c61'],
        booking: {
          _id: '6a97e446cad3ee704838e013',
          is_played: false,
          order: {
            uuid: '7c9de533-e135-4bfb-9596-4f870b99c703',
            session: '7c9de533-e135-4bfb-9596-4f870b99c703'
          },
          customer: { room_links: [] as Array<{ booking: string }> },
          session: { is_record: false, rating_game_master: true }
        }
      }

      const [unrecorded] = normalizePlanningSnapshotItems({ eventsData: [event] }, new Map())
      expect(unrecorded?.isSessionRecorded).toBe(false)
      upsertPlanningHistory(database, locationId, [unrecorded as PlanningItem])
      expect(listUnrecordedPlanningHistory(database, locationId, '2026-08-20T00:00:00', '2026-09-03T00:00:00'))
        .toHaveLength(1)

      event.booking.customer.room_links = [{ booking: event.booking._id }]
      const [withRoomLink] = normalizePlanningSnapshotItems({ eventsData: [event] }, new Map())
      expect(withRoomLink?.isSessionRecorded).toBe(false)
      upsertPlanningHistory(database, locationId, [withRoomLink as PlanningItem])
      expect(listUnrecordedPlanningHistory(database, locationId, '2026-08-20T00:00:00', '2026-09-03T00:00:00'))
        .toHaveLength(1)
    } finally {
      database.close()
    }
  })

  it('persists the complete Planning presentation and keeps only strict false values', () => {
    directory = mkdtempSync(path.join(tmpdir(), '4gms-unrecorded-history-'))
    const database = createDatabase(directory)
    try {
      const locationId = insertLocation(database, { label: 'Escape', baseUrl: 'https://escape.4escape.io' })
      const expected = createItem('false')
      upsertPlanningHistory(database, locationId, [
        expected,
        createItem('true', { isSessionRecorded: true }),
        createItem('unknown', { isSessionRecorded: null })
      ])

      const items = listUnrecordedPlanningHistory(
        database,
        locationId,
        '2026-08-18T12:00:00',
        '2026-09-01T12:00:00'
      )

      expect(items).toHaveLength(1)
      expect(items[0]).toMatchObject({
        ...expected,
        cacheKey: 'booking:booking-false',
        syncedAt: expect.any(String)
      })

      markPlanningHistorySessionRecorded(database, locationId, expected.bookingId as string)
      expect(listUnrecordedPlanningHistory(database, locationId, '2026-08-18T12:00:00', '2026-09-01T12:00:00')).toEqual([])

      upsertPlanningHistory(database, locationId, [expected])
      expect(listUnrecordedPlanningHistory(database, locationId, '2026-08-18T12:00:00', '2026-09-01T12:00:00')).toEqual([])
      expect(database.prepare(`
        SELECT booking_id AS bookingId
        FROM recorded_booking_sessions
        WHERE location_id = ?
      `).all(locationId)).toEqual([{ bookingId: expected.bookingId }])
    } finally {
      database.close()
    }
  })

  it("merges today's Planning sessions with Stats history, deduplicates bookings and keeps positive recorded evidence", () => {
    directory = mkdtempSync(path.join(tmpdir(), '4gms-unrecorded-merged-sources-'))
    const database = createDatabase(directory)
    try {
      const locationId = insertLocation(database, { label: 'Escape', baseUrl: 'https://escape.4escape.io' })
      const userId = createUser(database, 'gm@example.com', 'hash', false)
      addUserLocationAffiliation(database, userId, locationId)
      replaceGmMembers(database, locationId, [{ externalId: 'gm-main', name: 'Alex Martin' }])
      markUserLocationVerified(database, userId, locationId, 'gm-main')

      upsertPlanningHistory(database, locationId, [
        createItem('stats-yesterday', {
          start: '2026-09-02 16:00:00',
          end: '2026-09-02 17:00:00',
          bookingId: 'booking-yesterday',
          customerName: 'Stats Yesterday'
        }),
        createItem('duplicate-stats', {
          start: '2026-09-03 10:00:00',
          end: '2026-09-03 11:00:00',
          bookingId: 'booking-duplicate',
          customerName: 'Stats stale'
        }),
        createItem('remote-recorded-stats', {
          start: '2026-09-03 12:00:00',
          end: '2026-09-03 13:00:00',
          bookingId: 'booking-remote-recorded',
          customerName: 'Recorded remotely',
          isSessionRecorded: true
        })
      ])

      replacePlanningCache(database, locationId, [
        createItem('duplicate-planning', {
          start: '2026-09-03 10:00:00',
          end: '2026-09-03 11:00:00',
          bookingId: 'booking-duplicate',
          customerName: 'Planning fresh'
        }),
        createItem('planning-only', {
          start: '2026-09-03 14:00:00',
          end: '2026-09-03 15:00:00',
          bookingId: 'booking-planning-only',
          customerName: 'Planning only'
        }),
        createItem('remote-recorded-planning', {
          start: '2026-09-03 12:00:00',
          end: '2026-09-03 13:00:00',
          bookingId: 'booking-remote-recorded',
          customerName: 'Planning says false'
        }),
        createItem('still-running', {
          start: '2026-09-03 17:30:00',
          end: '2026-09-03 19:00:00',
          bookingId: 'booking-running',
          customerName: 'Still running',
          sessionStatus: 'started'
        }),
        createItem('future-finished-status', {
          start: '2026-09-03 17:00:00',
          end: '2026-09-03 19:00:00',
          bookingId: 'booking-future-finished-status',
          customerName: 'Technical finished only',
          sessionStatus: 'finished'
        })
      ], {
        start: '2026-09-03T00:00:00',
        end: '2026-09-04T06:00:00'
      })

      const now = new Date('2026-09-03T16:00:00.000Z')
      const items = listUserUnrecordedSessions(database, userId, locationId, 'Europe/Paris', now).items

      expect(items.map(item => item.bookingId)).toEqual([
        'booking-planning-only',
        'booking-duplicate',
        'booking-yesterday'
      ])
      expect(items.find(item => item.bookingId === 'booking-duplicate')?.customerName).toBe('Planning fresh')
      expect(items.filter(item => item.bookingId === 'booking-duplicate')).toHaveLength(1)
      expect(items.some(item => item.bookingId === 'booking-remote-recorded')).toBe(false)
      expect(items.some(item => item.bookingId === 'booking-running')).toBe(false)
      expect(items.some(item => item.bookingId === 'booking-future-finished-status')).toBe(false)
    } finally {
      database.close()
    }
  })

  it('rebuilds invalidated Stats states immediately so Chloe appears without waiting for the slower refresh', () => {
    directory = mkdtempSync(path.join(tmpdir(), '4gms-unrecorded-chloe-stale-stats-'))
    let database = createDatabase(directory)
    const locationId = insertLocation(database, { label: 'The Hostel', baseUrl: 'https://escape.4escape.io' })
    const userId = createUser(database, 'thibaut@example.com', 'hash', false)
    addUserLocationAffiliation(database, userId, locationId)
    replaceGmMembers(database, locationId, [{ externalId: '666c47cd43dddd4276756c61', name: 'Thibaut TOURTE' }])
    markUserLocationVerified(database, userId, locationId, '666c47cd43dddd4276756c61')
    upsertPlanningHistory(database, locationId, [
      createItem('chloe', {
        start: '2026-09-02 19:00:00',
        end: '2026-09-02 20:10:00',
        roomId: '628b835fb02d25cfedfc9728',
        bookingId: '6a97e446cad3ee704838e013',
        customerName: 'Chloe FLEURY',
        gmExternalIds: ['666c47cd43dddd4276756c61'],
        isSessionRecorded: true,
        sessionStatus: null
      }),
      createItem('already-recorded', {
        start: '2026-09-02 17:00:00',
        end: '2026-09-02 18:00:00',
        bookingId: 'booking-finished-session',
        customerName: 'Already recorded',
        gmExternalIds: ['666c47cd43dddd4276756c61'],
        isSessionRecorded: true,
        sessionStatus: 'finished'
      })
    ])

    // Reproduce a database where v14 already invalidated the old room_links classification.
    database.prepare(`
      UPDATE planning_history
      SET session_is_recorded = NULL
      WHERE location_id = ? AND booking_id IN ('6a97e446cad3ee704838e013', 'booking-finished-session')
    `).run(locationId)
    database.prepare("DELETE FROM app_settings WHERE key = 'migration_stats_sync_v15'").run()
    database.close()

    database = createDatabase(directory)
    try {
      expect(database.prepare(`
        SELECT booking_id AS bookingId, session_is_recorded AS isRecorded
        FROM planning_history
        WHERE location_id = ? AND booking_id IN ('6a97e446cad3ee704838e013', 'booking-finished-session')
        ORDER BY booking_id
      `).all(locationId)).toEqual([
        { bookingId: '6a97e446cad3ee704838e013', isRecorded: 0 },
        { bookingId: 'booking-finished-session', isRecorded: 1 }
      ])

      const now = new Date('2026-09-03T16:00:00.000Z')
      expect(listUserUnrecordedSessions(database, userId, locationId, 'Europe/Paris', now).items
        .map(item => item.bookingId)).toEqual(['6a97e446cad3ee704838e013'])
    } finally {
      database.close()
    }
  })

  it('removes only legacy durable entries seeded by v11 and preserves later 4GMs recording successes', () => {
    directory = mkdtempSync(path.join(tmpdir(), '4gms-unrecorded-registry-migration-'))
    let database = createDatabase(directory)
    const locationId = insertLocation(database, { label: 'Escape', baseUrl: 'https://escape.4escape.io' })
    const legacyBoundary = '2026-09-01T10:00:00.000Z'

    upsertPlanningHistory(database, locationId, [
      createItem('legacy-recorded', { bookingId: 'booking-legacy', isSessionRecorded: true }),
      createItem('trusted-recorded', { bookingId: 'booking-trusted', isSessionRecorded: true })
    ])
    database.prepare(`
      UPDATE app_settings
      SET updated_at = ?
      WHERE key = 'migration_stats_sync_v11'
    `).run(legacyBoundary)
    database.prepare(`
      INSERT INTO recorded_booking_sessions (location_id, booking_id, recorded_at)
      VALUES (?, 'booking-legacy', ?), (?, 'booking-trusted', ?)
    `).run(locationId, legacyBoundary, locationId, '2026-09-01T10:00:01.000Z')
    database.prepare("DELETE FROM app_settings WHERE key = 'migration_stats_sync_v15'").run()
    database.close()

    database = createDatabase(directory)
    try {
      expect(database.prepare(`
        SELECT booking_id AS bookingId
        FROM recorded_booking_sessions
        WHERE location_id = ?
        ORDER BY booking_id
      `).all(locationId)).toEqual([{ bookingId: 'booking-trusted' }])
      expect(database.prepare(`
        SELECT booking_id AS bookingId, session_is_recorded AS isRecorded
        FROM planning_history
        WHERE location_id = ? AND booking_id IN ('booking-legacy', 'booking-trusted')
        ORDER BY booking_id
      `).all(locationId)).toEqual([
        { bookingId: 'booking-legacy', isRecorded: 0 },
        { bookingId: 'booking-trusted', isRecorded: 1 }
      ])
    } finally {
      database.close()
    }
  })

  it('uses an exact two-week window, GM aliases and excludes active or foreign sessions', () => {
    directory = mkdtempSync(path.join(tmpdir(), '4gms-unrecorded-user-'))
    const database = createDatabase(directory)
    try {
      const locationId = insertLocation(database, { label: 'Escape', baseUrl: 'https://escape.4escape.io' })
      const userId = createUser(database, 'gm@example.com', 'hash', false)
      addUserLocationAffiliation(database, userId, locationId)
      replaceGmMembers(database, locationId, [
        { externalId: 'gm-main', name: 'Alex Martin' },
        { externalId: 'gm-alias', name: 'Martin Alex' },
        { externalId: 'gm-other', name: 'Autre GM' }
      ])
      markUserLocationVerified(database, userId, locationId, 'gm-main')
      upsertPlanningHistory(database, locationId, [
        createItem('edge', { start: '2026-08-18 12:00:00', end: '2026-08-18 13:00:00', gmExternalIds: ['gm-alias'] }),
        createItem('too-old', { start: '2026-08-18 11:59:59', end: '2026-08-18 12:59:59' }),
        createItem('recent', { start: '2026-09-01 10:00:00', end: '2026-09-01 11:00:00' }),
        createItem('active', { start: '2026-09-01 11:00:00', end: '2026-09-01 13:00:00', sessionStatus: 'started' }),
        createItem('foreign', { gmExternalIds: ['gm-other'] })
      ])
      const now = new Date('2026-09-01T10:00:00.000Z')

      expect(getUnrecordedSessionRange(now, 'Europe/Paris')).toEqual({
        start: '2026-08-18T12:00:00',
        end: '2026-09-01T12:00:00'
      })
      expect(listUserUnrecordedSessions(database, userId, locationId, 'Europe/Paris', now).items.map(item => item.id))
        .toEqual(['recent', 'edge'])
    } finally {
      database.close()
    }
  })
})
