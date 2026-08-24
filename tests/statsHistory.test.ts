import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  createDatabase,
  hasPlanningStatsBackfill,
  insertLocation,
  listPlanningHistory,
  markPlanningStatsBackfill,
  replacePlanningHistoryRange,
  upsertPlanningHistory
} from '../src/backend/lib/database.js'
import type { PlanningItem } from '../src/backend/types.js'

const createItem = (
  cacheKey: string,
  start: string,
  isBooked = true,
  overrides: Partial<PlanningItem> = {}
): PlanningItem => ({
  id: cacheKey,
  cacheKey,
  start,
  end: null,
  roomId: 'room-1',
  roomName: 'Salle test',
  gmExternalIds: ['gm-1'],
  isBooked,
  playerCount: isBooked ? 4 : 0,
  teamCount: null,
  customerName: isBooked ? 'Client' : null,
  paymentStatus: isBooked ? 'paid' : 'not_applicable',
  remainingDue: isBooked ? 0 : null,
  amountPaid: isBooked ? 80 : null,
  amountTotal: isBooked ? 80 : null,
  bookingId: isBooked ? `booking-${cacheKey}` : null,
  bookingReference: null,
  bookingSource: null,
  ...overrides
})

describe('planning stats history', () => {
  it('keeps operational Planning jobs from mutating the civil Stats history', () => {
    const planningSyncService = readFileSync('src/backend/services/planningSyncService.ts', 'utf8')

    expect(planningSyncService).not.toContain('upsertPlanningHistory')
    expect(planningSyncService).not.toContain('replacePlanningHistoryRange')
  })

  it('keeps month history separately from the future cache and updates changed slots', () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-stats-history-'))
    const database = createDatabase(dataDir)

    try {
      const locationId = insertLocation(database, { label: 'Escape', baseUrl: 'https://escape.4escape.io' })
      upsertPlanningHistory(database, locationId, [
        createItem('slot-1', '2026-08-03 19:00:00'),
        createItem('slot-2', '2026-08-04 20:00:00')
      ])
      replacePlanningHistoryRange(
        database,
        locationId,
        '2026-08-04T00:00:00',
        '2026-08-05T00:00:00',
        [createItem('slot-2', '2026-08-04 20:00:00', false)]
      )
      markPlanningStatsBackfill(database, locationId, '2026-08')

      expect(listPlanningHistory(database, locationId, '2026-08')).toEqual([
        expect.objectContaining({ cacheKey: 'booking:booking-slot-1', isBooked: true }),
        expect.objectContaining({ cacheKey: 'slot-2', isBooked: false })
      ])
      expect(hasPlanningStatsBackfill(database, locationId, '2026-08')).toBe(true)
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('replaces only the mutable civil-day range so stale bookings disappear', () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-stats-replace-'))
    const database = createDatabase(dataDir)

    try {
      const locationId = insertLocation(database, { label: 'Escape', baseUrl: 'https://replace.4escape.io' })
      upsertPlanningHistory(database, locationId, [
        createItem('past', '2026-08-09 21:00:00'),
        createItem('stale-today', '2026-08-10 18:00:00')
      ])

      replacePlanningHistoryRange(
        database,
        locationId,
        '2026-08-10T00:00:00',
        '2026-08-11T00:00:00',
        [createItem('fresh-today', '2026-08-10 20:00:00')]
      )

      expect(listPlanningHistory(database, locationId, '2026-08')).toEqual([
        expect.objectContaining({ cacheKey: 'booking:booking-past' }),
        expect.objectContaining({ cacheKey: 'booking:booking-fresh-today' })
      ])
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('moves one booking across days and months without keeping its stale representation', () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-stats-moved-booking-'))
    const database = createDatabase(dataDir)

    try {
      const locationId = insertLocation(database, { label: 'Escape', baseUrl: 'https://moved-booking.4escape.io' })
      upsertPlanningHistory(
        database,
        locationId,
        [createItem('legacy-slot', '2026-08-31 23:30:00', true, {
          bookingId: 'booking-moved',
          gmExternalIds: ['gm-old']
        })],
        '2026-08-31T22:00:00.000Z'
      )
      upsertPlanningHistory(
        database,
        locationId,
        [createItem('new-slot', '2026-09-01 00:30:00', true, {
          bookingId: 'booking-moved',
          gmExternalIds: ['gm-new']
        })],
        '2026-09-01T00:05:00.000Z'
      )

      expect(listPlanningHistory(database, locationId, '2026-08')).toEqual([])
      expect(listPlanningHistory(database, locationId, '2026-09')).toEqual([
        expect.objectContaining({
          cacheKey: 'booking:booking-moved',
          start: '2026-09-01 00:30:00',
          gmExternalIds: ['gm-new'],
          syncedAt: '2026-09-01T00:05:00.000Z'
        })
      ])
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })
})
