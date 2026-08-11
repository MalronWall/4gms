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

  it('extracts every reservation image while ignoring only images carrying the avatar class', () => {
    const items = normalizePlanningSnapshotItems({
      eventsData: [{
        start: '2026-08-05 00:15:00',
        roomId: 'room-icon',
        className: 'booked-event booking-booking-icon gamemaster-gm-icon',
        booking: {
          _id: 'booking-icon',
          game_master: ['gm-icon'],
          note: '<i class="icon icon--photo fas fa-camera-alt"></i><img src="https://res.cloudinary.com/forescape/image/upload/dpr_auto,f_auto/ccnisfykt3vic5iokx6z" alt="" width="16px" height="16px"><img src="https://res.cloudinary.com/forescape/image/upload/dpr_auto,f_auto/oz0fujeei1ieeqloak0b" alt="" width="16px" height="16px"><img class="avatar avatar--initials text-right" width="16" height="16" src="data:image/png;base64,avatar" alt="Tom CHATELAIN">'
        }
      }]
    }, new Map())

    expect(items[0]?.iconUrls).toEqual([
      'https://res.cloudinary.com/forescape/image/upload/dpr_auto,f_auto/ccnisfykt3vic5iokx6z',
      'https://res.cloudinary.com/forescape/image/upload/dpr_auto,f_auto/oz0fujeei1ieeqloak0b'
    ])
  })
  it('keeps reservation images when another representation of the same booking is otherwise richer', () => {
    const items = normalizePlanningSnapshotItems({
      eventsData: [
        {
          id: 'event-images',
          start: '2026-08-05 18:00:00',
          roomId: 'room-merge',
          slotId: 'slot-merge',
          className: 'booked-event booking-booking-merge gamemaster-gm-merge',
          slot: { _id: 'slot-merge', game_master: ['gm-merge'] },
          booking: {
            _id: 'booking-merge',
            game_master: ['gm-merge'],
            note: '<img src="https://res.cloudinary.com/forescape/image/upload/photo-merge" alt="">'
          }
        },
        {
          id: 'event-details',
          start: '2026-08-05 18:00:00',
          roomId: 'room-merge',
          slotId: 'slot-merge',
          customerName: 'Client plus riche',
          nbPlayers: 4,
          className: 'booked-event booking-booking-merge gamemaster-gm-merge',
          slot: { _id: 'slot-merge', game_master: ['gm-merge'] },
          booking: {
            _id: 'booking-merge',
            game_master: ['gm-merge']
          }
        }
      ]
    }, new Map())

    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      customerName: 'Client plus riche',
      playerCount: 4,
      iconUrls: ['https://res.cloudinary.com/forescape/image/upload/photo-merge']
    })
  })

})
