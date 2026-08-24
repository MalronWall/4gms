import { describe, expect, it } from 'vitest'
import { dedupeStatsItems } from '../src/backend/routes/stats.js'

describe('Stats session deduplication', () => {
  it('keeps only one row per 4escape booking even when several resource fragments exist', () => {
    const items = dedupeStatsItems([
      { cacheKey: 'slot-a', start: '2026-07-23 16:30:00', roomId: 'room-1', roomName: 'Murder Party', bookingId: 'booking-1' },
      { cacheKey: 'slot-b', start: '2026-07-23 17:00:00', roomId: 'room-1', roomName: 'Murder Party', bookingId: 'booking-1' },
      { cacheKey: 'slot-c', start: '2026-07-23 18:30:00', roomId: 'room-1', roomName: 'Murder Party', bookingId: 'booking-1' }
    ])

    expect(items).toHaveLength(1)
  })

  it('keeps the newest stable booking when stale ids share the same physical room and start', () => {
    const items = dedupeStatsItems([
      { cacheKey: 'slot-a', start: '2026-07-19 13:05:00', roomId: 'room-1', roomName: 'Salle', bookingId: 'booking-a', syncedAt: '2026-07-19T13:10:00.000Z' },
      { cacheKey: 'slot-b', start: '2026-07-19 13:05:00', roomId: 'room-1', roomName: 'Salle', bookingId: 'booking-b', syncedAt: '2026-07-19T13:20:00.000Z' }
    ])

    expect(items).toEqual([expect.objectContaining({ bookingId: 'booking-b' })])
  })

  it('keeps distinct stable bookings for homonymous rooms when 4escape provides no room id', () => {
    const items = dedupeStatsItems([
      { cacheKey: 'slot-a', start: '2026-07-19 13:05:00', roomId: null, roomName: 'Salle', bookingId: 'booking-a' },
      { cacheKey: 'slot-b', start: '2026-07-19 13:05:00', roomId: null, roomName: 'Salle', bookingId: 'booking-b' }
    ])

    expect(items).toHaveLength(2)
  })

  it('uses the physical room and start fallback only for rows without a stable booking id', () => {
    const items = dedupeStatsItems([
      { cacheKey: 'slot-old', start: '2026-07-19 13:05:00', roomId: 'room-1', roomName: 'Salle', bookingId: null, syncedAt: '2026-07-19T13:10:00.000Z' },
      { cacheKey: 'slot-new', start: '2026-07-19 13:05:00', roomId: 'room-1', roomName: 'Salle', bookingId: null, syncedAt: '2026-07-19T13:20:00.000Z' }
    ])

    expect(items).toHaveLength(1)
    expect(items[0]?.cacheKey).toBe('slot-new')
  })

  it('never lets a newer empty legacy row hide a booked anonymous session', () => {
    const items = dedupeStatsItems([
      { cacheKey: 'booked', start: '2026-07-19 13:05:00', roomId: 'room-1', roomName: 'Salle', bookingId: null, isBooked: true, syncedAt: '2026-07-19T13:10:00.000Z' },
      { cacheKey: 'empty', start: '2026-07-19 13:05:00', roomId: 'room-1', roomName: 'Salle', bookingId: null, isBooked: false, syncedAt: '2026-07-19T13:20:00.000Z' }
    ])

    expect(items).toEqual([expect.objectContaining({ cacheKey: 'booked', isBooked: true })])
  })

  it('keeps the newest cross-month representation and its current GM assignment', () => {
    const items = dedupeStatsItems([
      {
        cacheKey: 'legacy-slot',
        start: '2026-07-31 23:30:00',
        roomId: 'room-1',
        roomName: 'Salle',
        bookingId: 'booking-moved',
        gmExternalIds: ['gm-old'],
        syncedAt: '2026-08-01T00:05:00.000Z'
      },
      {
        cacheKey: 'booking:booking-moved',
        start: '2026-08-01 00:30:00',
        roomId: 'room-1',
        roomName: 'Salle',
        bookingId: 'booking-moved',
        gmExternalIds: ['gm-new'],
        syncedAt: '2026-08-01T00:15:00.000Z'
      }
    ])

    expect(items).toEqual([
      expect.objectContaining({
        cacheKey: 'booking:booking-moved',
        start: '2026-08-01 00:30:00',
        gmExternalIds: ['gm-new']
      })
    ])
  })

  it('prefers the canonical booking row when synchronization timestamps tie', () => {
    const items = dedupeStatsItems([
      { cacheKey: 'legacy-slot', start: '2026-07-31 23:30:00', roomId: 'room-1', roomName: 'Salle', bookingId: 'booking-1', syncedAt: '2026-08-01T00:15:00.000Z' },
      { cacheKey: 'booking:booking-1', start: '2026-08-01 00:30:00', roomId: 'room-1', roomName: 'Salle', bookingId: 'booking-1', syncedAt: '2026-08-01T00:15:00.000Z' }
    ])

    expect(items).toEqual([
      expect.objectContaining({ cacheKey: 'booking:booking-1' })
    ])
  })

  it('never lets an anonymous physical fallback replace a stable booking', () => {
    const items = dedupeStatsItems([
      { cacheKey: 'booking:booking-1', start: '2026-07-19 13:05:00', roomId: 'room-1', roomName: 'Salle', bookingId: 'booking-1', syncedAt: '2026-07-19T13:10:00.000Z' },
      { cacheKey: 'slot-newer', start: '2026-07-19 13:05:00', roomId: 'room-1', roomName: 'Salle', bookingId: null, syncedAt: '2026-07-19T13:20:00.000Z' }
    ])

    expect(items).toEqual([
      expect.objectContaining({ cacheKey: 'booking:booking-1' })
    ])
  })
})
