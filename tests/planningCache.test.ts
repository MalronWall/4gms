import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  createDatabase,
  findLocationById,
  insertLocation,
  listPlanningCache,
  replacePlanningCache,
  replacePlanningCacheRange,
  setPlanningSyncError
} from '../src/backend/lib/database.js'
import type { PlanningItem } from '../src/backend/types.js'

const createItem = (overrides: Partial<PlanningItem> = {}): PlanningItem => ({
  id: 'slot-1',
  cacheKey: 'slot-1',
  start: '2026-08-10 17:20:00',
  end: '2026-08-10 18:20:00',
  roomId: 'room-1',
  roomName: 'La Chambre',
  gmExternalIds: ['gm-1'],
  isBooked: true,
  playerCount: 3,
  teamCount: 1,
  customerName: 'Client Test',
  phoneNumber: '+33 6 12 34 56 78',
  customerEmail: 'client@example.com',
  bookingObservation: 'Prévoir une chaise',
  clientObservation: 'Anniversaire',
  orderId: 'order-1',
  orderComments: [{ author: 'Alexandre DAGNEAUX', createdAt: '2026-08-09 19:32', content: 'Déplacé' }],
  observations: 'Observation : Prévoir une chaise\nClient : Anniversaire',
  iconUrls: ['https://res.cloudinary.com/forescape/image/upload/dpr_auto,f_auto/photo-1'],
  paymentStatus: 'paid',
  remainingDue: 0,
  amountPaid: 91,
  amountTotal: 91,
  bookingId: 'booking-1',
  bookingReference: '2026-P5502',
  bookingSource: 'public',
  availableOnCall: true,
  isSessionRecorded: false,
  sessionStatus: 'finished',
  ...overrides
})

describe('planning cache', () => {
  it('persists one platform snapshot and retains it when a later synchronization fails', () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-planning-cache-'))
    const database = createDatabase(dataDir)

    try {
      const locationId = insertLocation(database, { label: 'Escape', baseUrl: 'https://escape.4escape.io' })
      replacePlanningCache(database, locationId, [createItem()], {
        start: '2026-08-10T00:00:00',
        end: '2026-08-31T00:00:00'
      }, '2026-08-10T08:00:00.000Z')

      expect(listPlanningCache(database, locationId)).toEqual([createItem()])
      expect(findLocationById(database, locationId)).toMatchObject({
        lastPlanningSyncAt: '2026-08-10T08:00:00.000Z',
        planningRangeStart: '2026-08-10T00:00:00',
        planningRangeEnd: '2026-08-31T00:00:00'
      })

      setPlanningSyncError(database, locationId, 'Upstream unavailable')

      expect(listPlanningCache(database, locationId)).toHaveLength(1)
      expect(findLocationById(database, locationId)?.lastPlanningSyncError).toBe('Upstream unavailable')
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('keeps every Game Master identity in the same location snapshot', () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-planning-all-gms-'))
    const database = createDatabase(dataDir)

    try {
      const locationId = insertLocation(database, { label: 'Escape', baseUrl: 'https://escape.4escape.io' })
      replacePlanningCache(database, locationId, [
        createItem({ cacheKey: 'slot-gm-a', id: 'slot-gm-a', gmExternalIds: ['gm-a'] }),
        createItem({ cacheKey: 'slot-gm-b', id: 'slot-gm-b', gmExternalIds: ['gm-b'] })
      ], {
        start: '2026-08-10T00:00:00',
        end: '2026-08-31T00:00:00'
      })

      expect(listPlanningCache(database, locationId).map(item => item.gmExternalIds)).toEqual([['gm-a'], ['gm-b']])
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('replaces only the active operational day without deleting the remaining multi-week cache', () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-planning-day-range-'))
    const database = createDatabase(dataDir)

    try {
      const locationId = insertLocation(database, { label: 'Escape', baseUrl: 'https://escape.4escape.io' })
      replacePlanningCache(database, locationId, [
        createItem({ cacheKey: 'today-old', id: 'today-old', bookingId: 'booking-today-old', start: '2026-08-10 18:00:00' }),
        createItem({ cacheKey: 'after-midnight-old', id: 'after-midnight-old', bookingId: 'booking-after-midnight', start: '2026-08-11 02:00:00' }),
        createItem({ cacheKey: 'future', id: 'future', bookingId: 'booking-future', start: '2026-08-12 18:00:00' })
      ], {
        start: '2026-08-10T00:00:00',
        end: '2026-08-31T00:00:00'
      })

      replacePlanningCacheRange(
        database,
        locationId,
        '2026-08-10T06:00:00',
        '2026-08-11T06:00:00',
        [createItem({ cacheKey: 'today-new', id: 'today-new', bookingId: 'booking-today-new', start: '2026-08-10 19:00:00' })]
      )

      expect(listPlanningCache(database, locationId).map(item => item.cacheKey)).toEqual(['today-new', 'future'])
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('removes a moved cache identity outside the refreshed range before inserting its new start', () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-planning-moved-range-'))
    const database = createDatabase(dataDir)

    try {
      const locationId = insertLocation(database, { label: 'Escape', baseUrl: 'https://escape.4escape.io' })
      replacePlanningCache(database, locationId, [
        createItem({
          cacheKey: 'booking:moved',
          id: 'moved-old',
          bookingId: 'moved',
          start: '2026-08-12 18:00:00'
        })
      ], {
        start: '2026-08-10T00:00:00',
        end: '2026-08-31T00:00:00'
      })

      replacePlanningCacheRange(
        database,
        locationId,
        '2026-08-10T06:00:00',
        '2026-08-11T06:00:00',
        [createItem({
          cacheKey: 'booking:moved',
          id: 'moved-new',
          bookingId: 'moved',
          start: '2026-08-10 20:00:00'
        })]
      )

      expect(listPlanningCache(database, locationId)).toEqual([
        expect.objectContaining({ id: 'moved-new', start: '2026-08-10 20:00:00' })
      ])
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

})
