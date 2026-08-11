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

  it('keeps distinct bookings even when they share a room', () => {
    const items = dedupeStatsItems([
      { cacheKey: 'slot-a', start: '2026-07-19 13:05:00', roomId: 'room-1', roomName: 'Salle', bookingId: 'booking-a' },
      { cacheKey: 'slot-b', start: '2026-07-19 16:05:00', roomId: 'room-1', roomName: 'Salle', bookingId: 'booking-b' }
    ])

    expect(items).toHaveLength(2)
  })

  it('keeps only one physical session when 4escape exposes different booking ids for the same room and start', () => {
    const items = dedupeStatsItems([
      { cacheKey: 'slot-a', start: '2026-07-19 13:05:00', roomId: 'room-1', roomName: 'Salle', bookingId: 'booking-a' },
      { cacheKey: 'slot-b', start: '2026-07-19 13:05:00', roomId: 'room-1', roomName: 'Salle', bookingId: 'booking-b' }
    ])

    expect(items).toHaveLength(1)
  })

})
