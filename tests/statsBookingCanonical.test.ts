import { describe, expect, it } from 'vitest'
import { normalizePlanningSnapshotItems } from '../src/backend/services/fourEscapeClient.js'

describe('4escape booked-session canonicalization', () => {
  it('collapses resource fragments of one booking and uses the booking local start/end', () => {
    const payload = {
      eventsData: [
        {
          start: '2026-07-23 16:30:00',
          end: '2026-07-23 17:00:00',
          roomId: 'room-1',
          slotId: 'slot-1',
          className: 'booked-event booking-booking-1 gamemaster-gm-1',
          slot: { _id: 'slot-1', game_master: ['gm-1'] },
          booking: {
            _id: 'booking-1',
            start: '2026-07-23T15:00:00.000Z',
            end: '2026-07-23T17:00:00.000Z',
            game_master: ['gm-1'],
            enabled: true
          }
        },
        {
          start: '2026-07-23 18:30:00',
          end: '2026-07-23 19:00:00',
          roomId: 'room-1',
          slotId: 'slot-2',
          className: 'booked-event booking-booking-1 gamemaster-gm-1',
          slot: { _id: 'slot-2', game_master: ['gm-1'] },
          booking: {
            _id: 'booking-1',
            start: '2026-07-23T15:00:00.000Z',
            end: '2026-07-23T17:00:00.000Z',
            game_master: ['gm-1'],
            enabled: true
          }
        }
      ]
    }

    const items = normalizePlanningSnapshotItems(payload, new Map([['room-1', 'Murder Party']]), 'Europe/Paris')

    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      cacheKey: 'booking:booking-1',
      start: '2026-07-23 17:00:00',
      end: '2026-07-23 19:00:00',
      bookingId: 'booking-1'
    })
  })

  it('extracts non-avatar Cloudinary icon URLs when present in an event payload', () => {
    const items = normalizePlanningSnapshotItems({
      eventsData: [{
        start: '2026-08-05 00:15:00',
        roomId: 'room-icon',
        className: 'booked-event booking-booking-icon gamemaster-gm-icon',
        booking: {
          _id: 'booking-icon',
          game_master: ['gm-icon'],
          note: '<img src="https://res.cloudinary.com/forescape/image/upload/dpr_auto,f_auto/oz0fujeei1ieeqloak0b" alt="" width="16px" height="16px">'
        }
      }]
    }, new Map())

    expect(items[0]?.iconUrls).toEqual([
      'https://res.cloudinary.com/forescape/image/upload/dpr_auto,f_auto/oz0fujeei1ieeqloak0b'
    ])
  })
})
