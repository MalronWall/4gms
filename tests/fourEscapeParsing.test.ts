import { describe, expect, it } from 'vitest'
import {
  buildPlanningFormBody,
  normalizePlanningItems,
  normalizePlanningSnapshotItems,
  mergeNormalizedPlanningItems,
  parseAuthenticatedUserFromPlanningHtml,
  parseMembersFromHtml,
  parseMembersFromPlanningHtml,
  parsePremisesFromLoginHtml,
  parseRoomsFromPlanningHtml,
  splitPlanningWindowIntoDays
} from '../src/backend/services/fourEscapeClient.js'

describe('4escape parsing', () => {
  it('extracts premises from the login select', () => {
    const premises = parsePremisesFromLoginHtml(`
      <select name="premise">
        <option value="">Choisir</option>
        <option value="111111111111111111111111">Bordeaux Lac</option>
        <option value="222222222222222222222222">Bordeaux Centre</option>
      </select>
    `)

    expect(premises).toEqual([
      { id: '111111111111111111111111', name: 'Bordeaux Lac' },
      { id: '222222222222222222222222', name: 'Bordeaux Centre' }
    ])
  })

  it('accepts a login page without a premise selector', () => {
    expect(parsePremisesFromLoginHtml('<html><body><form action="/login"></form></body></html>')).toEqual([])
  })

  it('extracts member ids and names from the members page', () => {
    const members = parseMembersFromHtml(`
      <a href="/admin/rooms/members/68d4713b03fcc7135415f2a8/show">Alice GM</a>
      <a href="/admin/rooms/members/698b36a8dde4fbb320fbdddb/show">Bob GM</a>
    `)

    expect(members).toEqual([
      { externalId: '68d4713b03fcc7135415f2a8', name: 'Alice GM' },
      { externalId: '698b36a8dde4fbb320fbdddb', name: 'Bob GM' }
    ])
  })

  it('extracts planning member account ids and room names from BookingData JavaScript metadata', () => {
    const html = `
      <script>
        window.App.BookingData = {
          rooms: [{
            "_id": "aaaaaaaaaaaaaaaaaaaaaaaa",
            "name": "Room Alpha"
          }],
          members: [{
            "_id": "bbbbbbbbbbbbbbbbbbbbbbbb",
            "type": "organization",
            "user": {
              "name": {
                "family_name": "Martin",
                "given_name": "Alice",
                "full": "Alice MARTIN"
              }
            }
          }],
          premises: []
        }
      </script>
    `

    expect(parseMembersFromPlanningHtml(html)).toEqual([
      { externalId: 'bbbbbbbbbbbbbbbbbbbbbbbb', name: 'Alice MARTIN' }
    ])
    expect(parseRoomsFromPlanningHtml(html).get('aaaaaaaaaaaaaaaaaaaaaaaa')).toBe('Room Alpha')
  })



  it('keeps only room-prefixed planning options and ignores unrelated 24-character selectors', () => {
    const html = `
      <select>
        <option value="111111111111111111111111">Tarif classique</option>
        <option value="222222222222222222222222">Halloween</option>
        <option value="room-aaaaaaaaaaaaaaaaaaaaaaaa">13 : La Chambre du Marionnettiste</option>
      </select>
      <script>
        window.App.BookingData = {
          rooms: [{
            "_id": "aaaaaaaaaaaaaaaaaaaaaaaa",
            "picture": { "name": "Votre photo chambre" },
            "name": "13 : La Chambre du Marionnettiste"
          }],
          members: []
        }
      </script>
    `

    expect([...parseRoomsFromPlanningHtml(html).entries()]).toEqual([
      ['aaaaaaaaaaaaaaaaaaaaaaaa', '13 : La Chambre du Marionnettiste']
    ])
  })

  it('identifies the authenticated Game Master from planning metadata', () => {
    const html = `
      <script>
        window.App.Config = { userId: '666c47cd43dddd4276756c61' }
        window.App.BookingData = {
          members: [{
            "_id": "666c47cd43dddd4276756c61",
            "user": { "name": { "full": "Thibaut TOURTE" } }
          }]
        }
      </script>
    `

    expect(parseAuthenticatedUserFromPlanningHtml(html)).toEqual({
      externalId: '666c47cd43dddd4276756c61',
      name: 'Thibaut TOURTE'
    })
  })

  it('builds the exact form-urlencoded planning request with every premise repeated', () => {
    const body = buildPlanningFormBody({
      start: '2026-08-10T00:00:00',
      end: '2026-08-11T00:00:00'
    }, [
      '111111111111111111111111',
      '222222222222222222222222',
      '333333333333333333333333'
    ])

    expect(body.get('start')).toBe('2026-08-10T00:00:00')
    expect(body.get('end')).toBe('2026-08-11T00:00:00')
    expect(body.get('view')).toBe('timelineDay')
    expect(body.get('cache')).toBe('false')
    expect(body.getAll('premises[]')).toEqual([
      '111111111111111111111111',
      '222222222222222222222222',
      '333333333333333333333333'
    ])
    expect(body.toString()).toContain('premises%5B%5D=111111111111111111111111')
  })

  it('builds a planning request without a premises field when the platform has no selectable local', () => {
    const body = buildPlanningFormBody({
      start: '2026-08-10T00:00:00',
      end: '2026-08-11T00:00:00'
    }, [])

    expect(body.getAll('premises[]')).toEqual([])
    expect(body.get('view')).toBe('timelineDay')
  })

  it('keeps assignments for every Game Master in one unfiltered platform snapshot', () => {
    const payload = {
      eventsData: [
        { id: 'slot-a', start: '2026-08-10 10:00:00', game_master: ['gm-a'] },
        { id: 'slot-b', start: '2026-08-10 11:00:00', game_master: ['gm-b'] }
      ]
    }

    const items = normalizePlanningSnapshotItems(payload, new Map())

    expect(items.map(item => item.gmExternalIds)).toEqual([['gm-a'], ['gm-b']])
  })

  it('normalizes the real 4escape empty-event shape assigned to a Game Master', () => {
    const payload = {
      success: true,
      eventsData: [{
        title: '10:40\nICONS',
        resourceId: 'aaaaaaaaaaaaaaaaaaaaaaaa',
        roomId: 'aaaaaaaaaaaaaaaaaaaaaaaa',
        start: '2026-08-10 10:40:00',
        end: '2026-08-10 11:40:00',
        className: 'empty-event slot-cccccccccccccccccccccccc gamemaster-dddddddddddddddddddddddd',
        slot: {
          _id: 'cccccccccccccccccccccccc',
          room: 'aaaaaaaaaaaaaaaaaaaaaaaa',
          game_master: ['dddddddddddddddddddddddd'],
          enabled: true
        },
        nbPlayers: 0,
        disabled: false
      }]
    }

    const items = normalizePlanningItems(
      payload,
      'dddddddddddddddddddddddd',
      new Map([['aaaaaaaaaaaaaaaaaaaaaaaa', 'Room Alpha']])
    )

    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      start: '2026-08-10 10:40:00',
      roomName: 'Room Alpha',
      isBooked: false,
      playerCount: 0,
      paymentStatus: 'not_applicable'
    })
  })

  it('keeps assigned unbooked slots and extracts reservation details for booked slots', () => {
    const rooms = parseRoomsFromPlanningHtml(`
      <option value="room-aaaaaaaaaaaaaaaaaaaaaaaa">Room A</option>
      <option value="room-bbbbbbbbbbbbbbbbbbbbbbbb">Room B</option>
    `)
    const payload = {
      eventsData: [
        {
          id: 'slot-1',
          start: '2026-08-14 10:00:00',
          roomId: 'aaaaaaaaaaaaaaaaaaaaaaaa',
          slot: { game_master: ['gm-123456'] }
        },
        {
          id: 'slot-2',
          start: '2026-08-14 14:00:00',
          roomId: 'bbbbbbbbbbbbbbbbbbbbbbbb',
          className: 'booked-event',
          nbPlayers: 5,
          customerName: 'Jean Dupont',
          slot: { game_master: ['gm-123456'] },
          booking: {
            _id: 'booking-2',
            start: '2026-08-14T12:00:00.000Z',
            game_master: ['gm-123456'],
            teams: 1,
            customer: {
              user: {
                phone: '+33 6 12 34 56 78'
              }
            },
            order: {
              aggregate_amount_due: 2500,
              reference: '2026-P5502',
              source: 'public'
            }
          }
        },
        {
          id: 'other-gm',
          start: '2026-08-14 16:00:00',
          roomId: 'bbbbbbbbbbbbbbbbbbbbbbbb',
          slot: { game_master: ['gm-other'] }
        }
      ]
    }

    const items = normalizePlanningItems(payload, 'gm-123456', rooms)

    expect(items).toHaveLength(2)
    expect(items[0]).toMatchObject({
      roomName: 'Room A',
      isBooked: false,
      paymentStatus: 'not_applicable'
    })
    expect(items[1]).toMatchObject({
      roomName: 'Room B',
      isBooked: true,
      playerCount: 5,
      customerName: 'Jean Dupont',
      phoneNumber: '+33 6 12 34 56 78',
      paymentStatus: 'unpaid',
      remainingDue: 25,
      amountPaid: null,
      amountTotal: null,
      teamCount: 1,
      bookingReference: '2026-P5502',
      bookingSource: 'public'
    })
  })

  it('extracts phones from typed contact records and reservation images from structured planning metadata', () => {
    const items = normalizePlanningSnapshotItems({
      eventsData: [{
        id: 'event-rich-metadata',
        start: '2026-08-14 18:00:00',
        roomId: 'room-rich',
        className: 'booked-event booking-booking-rich gamemaster-gm-rich',
        slot: { _id: 'slot-rich', game_master: ['gm-rich'] },
        photos: [
          { url: 'https://res.cloudinary.com/forescape/image/upload/dpr_auto,f_auto/reservation-photo-1' },
          { imageUrl: 'https://res.cloudinary.com/forescape/image/upload/dpr_auto,f_auto/reservation-photo-2' }
        ],
        room: {
          picture: { url: 'https://res.cloudinary.com/forescape/image/upload/room-artwork' }
        },
        booking: {
          _id: 'booking-rich',
          game_master: ['gm-rich'],
          customer: {
            contacts: [{ type: 'mobile', value: '+33 6 98 76 54 32' }]
          },
          members: [{
            avatar: { url: 'https://res.cloudinary.com/forescape/image/upload/gm-avatar' }
          }]
        }
      }]
    }, new Map())

    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      phoneNumber: '+33 6 98 76 54 32',
      iconUrls: [
        'https://res.cloudinary.com/forescape/image/upload/dpr_auto,f_auto/reservation-photo-1',
        'https://res.cloudinary.com/forescape/image/upload/dpr_auto,f_auto/reservation-photo-2'
      ]
    })
  })

  it('reads 4escape bookingIcons public IDs plus customer phone and email from the planning JSON payload', () => {
    const items = normalizePlanningSnapshotItems({
      eventsData: [{
        title: 'Gulian GRELLARD\n3p\nICONS',
        resourceId: 'room-json',
        roomId: 'room-json',
        start: '2026-08-08 18:00:00',
        end: '2026-08-08 19:00:00',
        className: 'booked-event booking-booking-json gamemaster-gm-json',
        nbPlayers: 3,
        bookingIcons: [
          'ICON_PHOTO',
          'ccnisfykt3vic5iokx6z',
          'oz0fujeei1ieeqloak0b',
          'VOUCHER_USED',
          'AVATAR'
        ],
        booking: {
          _id: 'booking-json',
          game_master: ['gm-json'],
          observations: 'Client allergique au latex',
          customer: {
            user: {
              name: { full: 'Gulian GRELLARD' },
              email: 'gulian@example.com',
              phone_mobile: '+33 6 38 24 38 21'
            }
          }
        }
      }]
    }, new Map([['room-json', 'Salle JSON']]))

    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      customerName: 'Gulian GRELLARD',
      phoneNumber: '+33 6 38 24 38 21',
      customerEmail: 'gulian@example.com',
      observations: '- --:-- Client allergique au latex',
      iconUrls: [
        'https://res.cloudinary.com/forescape/image/upload/dpr_auto,f_auto/ccnisfykt3vic5iokx6z',
        'https://res.cloudinary.com/forescape/image/upload/dpr_auto,f_auto/oz0fujeei1ieeqloak0b'
      ]
    })
  })

  it('formats every structured booking comment with its local time from oldest to newest', () => {
    const items = normalizePlanningSnapshotItems({
      eventsData: [{
        start: '2026-08-08 18:00:00',
        roomId: 'room-comments',
        className: 'booked-event booking-booking-comments gamemaster-gm-comments',
        booking: {
          _id: 'booking-comments',
          game_master: ['gm-comments'],
          observations: [
            { message: 'Commentaire récent', created_at: '2026-08-08T16:42:00Z' },
            { content: 'Commentaire ancien', createdAt: '2026-08-08T14:15:00Z' },
            { comment: 'Commentaire récent', timestamp: '2026-08-08T16:42:00Z' }
          ]
        }
      }]
    }, new Map([['room-comments', 'Salle commentaires']]), 'Europe/Paris')

    expect(items).toHaveLength(1)
    expect(items[0]?.observations).toBe('- 16:15 Commentaire ancien\n- 18:42 Commentaire récent')
  })

  it('keeps every legacy time-prefixed comment line in chronological order', () => {
    const items = normalizePlanningSnapshotItems({
      eventsData: [{
        start: '2026-08-08 18:00:00',
        roomId: 'room-legacy-comments',
        className: 'booked-event booking-booking-legacy-comments gamemaster-gm-comments',
        booking: {
          _id: 'booking-legacy-comments',
          game_master: ['gm-comments'],
          observations: '18:42 - Commentaire récent\n- 16:15 Commentaire ancien'
        }
      }]
    }, new Map(), 'Europe/Paris')

    expect(items[0]?.observations).toBe('- 16:15 Commentaire ancien\n- 18:42 Commentaire récent')
  })

  it('merges comments exposed by duplicate representations of the same booking', () => {
    const baseEvent = {
      start: '2026-08-08 18:00:00',
      roomId: 'room-merged-comments',
      className: 'booked-event booking-booking-merged-comments gamemaster-gm-comments'
    }
    const items = normalizePlanningSnapshotItems({
      eventsData: [
        {
          ...baseEvent,
          booking: {
            _id: 'booking-merged-comments',
            game_master: ['gm-comments'],
            observations: [{ content: 'Commentaire récent', createdAt: '2026-08-08T16:42:00Z' }]
          }
        },
        {
          ...baseEvent,
          booking: {
            _id: 'booking-merged-comments',
            game_master: ['gm-comments'],
            comments: [
              { content: 'Commentaire ancien', createdAt: '2026-08-08T14:15:00Z' },
              { content: 'Commentaire récent', createdAt: '2026-08-08T16:42:00Z' }
            ]
          }
        }
      ]
    }, new Map(), 'Europe/Paris')

    expect(items).toHaveLength(1)
    expect(items[0]?.observations).toBe('- 16:15 Commentaire ancien\n- 18:42 Commentaire récent')
  })

  it('extracts a reservation phone from a tel link embedded in planning HTML metadata', () => {
    const items = normalizePlanningSnapshotItems({
      eventsData: [{
        start: '2026-08-14 19:00:00',
        roomId: 'room-phone-html',
        className: 'booked-event booking-booking-phone-html gamemaster-gm-phone-html',
        booking: {
          _id: 'booking-phone-html',
          game_master: ['gm-phone-html'],
          html: '<div><a href="tel:+33611223344">Appeler le client</a></div>'
        }
      }]
    }, new Map())

    expect(items[0]?.phoneNumber).toBe('+33611223344')
  })

  it('finds assigned slots recursively in nested planning payloads and keeps unbooked sessions', () => {
    const rooms = new Map([['aaaaaaaaaaaaaaaaaaaaaaaa', 'Room A']])
    const payload = {
      result: {
        groups: [
          {
            children: [
              {
                event: {
                  id: 'nested-slot',
                  startMmt: { _i: '2026-08-18 11:30:00' },
                  end: '2026-08-18 12:30:00',
                  room: { _id: 'aaaaaaaaaaaaaaaaaaaaaaaa', name: 'Fallback room' },
                  game_master: [{ _id: 'gm-nested-123' }]
                }
              }
            ]
          }
        ]
      }
    }

    const items = normalizePlanningItems(payload, 'gm-nested-123', rooms)

    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      id: 'nested-slot',
      start: '2026-08-18 11:30:00',
      roomName: 'Room A',
      isBooked: false,
      paymentStatus: 'not_applicable'
    })
  })

  it('finds Game Master assignments encoded in className and removes recursive duplicates', () => {
    const sharedEvent = {
      start: '2026-08-20 15:00:00',
      roomId: 'bbbbbbbbbbbbbbbbbbbbbbbb',
      className: ['planning-event', 'gamemaster-abc123456', 'booked-event'],
      customerName: 'Client test',
      nbPlayers: 4
    }
    const payload = {
      eventsData: [
        sharedEvent,
        {
          wrapper: {
            ...sharedEvent
          }
        }
      ]
    }

    const items = normalizePlanningItems(payload, 'abc123456', new Map())

    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      roomId: 'bbbbbbbbbbbbbbbbbbbbbbbb',
      isBooked: true,
      playerCount: 4,
      customerName: 'Client test'
    })
  })

  it('deduplicates the two 4escape representations of the same booked slot and keeps payment details', () => {
    const payload = {
      eventsData: [
        {
          start: '2026-08-18 21:00:00',
          end: '2026-08-18 22:00:00',
          roomId: 'room-duplicate',
          slotId: 'slot-duplicate',
          className: 'booked-event room-room-duplicate booking-booking-duplicate slot-slot-duplicate',
          slot: {
            _id: 'slot-duplicate',
            game_master: ['gm-duplicate']
          },
          nbPlayers: 4,
          booking: {
            _id: 'booking-duplicate',
            game_master: ['gm-duplicate'],
            customer: { user: { name: { full: 'Client Duplicate' } } },
            order: {
              amount_charged: 9000,
              aggregate_amount_due: 3000
            }
          }
        },
        {
          start: '2026-08-18 21:00:00',
          end: '2026-08-18 22:00:00',
          roomId: 'room-duplicate',
          className: 'booked-event room-room-duplicate booking-booking-duplicate slot-slot-duplicate',
          nbPlayers: 4,
          booking: {
            _id: 'booking-duplicate',
            game_master: ['gm-duplicate'],
            customer: { user: { name: { full: 'Client Duplicate' } } },
            order: {
              amount_charged: 9000,
              aggregate_amount_due: 3000
            }
          }
        }
      ]
    }

    const items = normalizePlanningItems(payload, 'gm-duplicate', new Map())

    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      cacheKey: 'slot-duplicate',
      bookingId: 'booking-duplicate',
      amountPaid: 60,
      amountTotal: 90,
      paymentStatus: 'unpaid'
    })
  })

  it('ignores cancelled assigned sessions', () => {
    const payload = {
      data: {
        start: '2026-08-22 10:00:00',
        game_master: ['gm-123456'],
        cancelled: true
      }
    }

    expect(normalizePlanningItems(payload, 'gm-123456', new Map())).toEqual([])
  })

  it('splits a multi-week timelineDay range into one request per calendar day', () => {
    const days = splitPlanningWindowIntoDays({
      start: '2026-08-14T00:00:00',
      end: '2026-08-17T00:00:00'
    })

    expect(days).toEqual([
      { start: '2026-08-14T00:00:00', end: '2026-08-15T00:00:00' },
      { start: '2026-08-15T00:00:00', end: '2026-08-16T00:00:00' },
      { start: '2026-08-16T00:00:00', end: '2026-08-17T00:00:00' }
    ])
  })

  it('recognizes nested Game Master member ids and 4escape room_players values', () => {
    const payload = {
      eventsData: [{
        id: 'booking-nested-gm',
        start: '2026-08-24 09:30:00',
        booking: {
          game_master: [{
            member: { _id: 'member-123456' },
            user: { _id: 'user-999999' }
          }],
          room_players: 7,
          room: { _id: 'cccccccccccccccccccccccc', name: 'Room C' }
        }
      }]
    }

    const items = normalizePlanningItems(payload, 'member-123456', new Map())

    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      roomName: 'Room C',
      isBooked: true,
      playerCount: 7
    })
  })

  it('matches any external Game Master alias supplied for multi-premise locations', () => {
    const payload = {
      eventsData: [{
        id: 'alias-slot',
        start: '2026-08-25 18:00:00',
        game_master: ['premise-two-member-id']
      }]
    }

    const items = normalizePlanningItems(
      payload,
      ['premise-one-member-id', 'premise-two-member-id'],
      new Map()
    )

    expect(items).toHaveLength(1)
    expect(items[0]?.id).toBe('alias-slot')
  })
})

describe('4escape duplicate slot preference', () => {
  it('keeps the booked representation when an empty background event for the same midnight slot appears first', () => {
    const payload = {
      eventsData: [
        {
          start: '2026-08-09 00:00:00',
          end: '2026-08-09 01:00:00',
          roomId: 'room-midnight',
          slotId: 'slot-midnight',
          className: 'empty-event slot-slot-midnight gamemaster-gm-midnight',
          slot: { _id: 'slot-midnight', game_master: ['gm-midnight'] },
          nbPlayers: 0
        },
        {
          start: '2026-08-09 00:00:00',
          end: '2026-08-09 01:00:00',
          roomId: 'room-midnight',
          slotId: 'slot-midnight',
          className: 'booked-event slot-slot-midnight booking-booking-midnight',
          slot: { _id: 'slot-midnight', game_master: ['gm-midnight'] },
          nbPlayers: 4,
          booking: {
            _id: 'booking-midnight',
            game_master: ['gm-midnight'],
            customer: { user: { name: { full: 'Client Minuit' } } },
            order: { amount_charged: 8000, aggregate_amount_due: 0 }
          }
        }
      ]
    }

    const items = normalizePlanningItems(payload, 'gm-midnight', new Map())

    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      start: '2026-08-09 00:00:00',
      cacheKey: 'slot-midnight',
      isBooked: true,
      bookingId: 'booking-midnight',
      customerName: 'Client Minuit',
      amountPaid: 80,
      amountTotal: 80
    })
  })

  it('keeps the booked representation when the matching empty background event appears last', () => {
    const payload = {
      eventsData: [
        {
          start: '2026-08-09 00:00:00',
          end: '2026-08-09 01:00:00',
          roomId: 'room-midnight',
          slotId: 'slot-midnight',
          className: 'booked-event slot-slot-midnight booking-booking-midnight',
          slot: { _id: 'slot-midnight', game_master: ['gm-midnight'] },
          nbPlayers: 4,
          booking: {
            _id: 'booking-midnight',
            game_master: ['gm-midnight'],
            customer: { user: { name: { full: 'Client Minuit' } } },
            order: { amount_charged: 8000, aggregate_amount_due: 0 }
          }
        },
        {
          start: '2026-08-09 00:00:00',
          end: '2026-08-09 01:00:00',
          roomId: 'room-midnight',
          slotId: 'slot-midnight',
          className: 'empty-event slot-slot-midnight gamemaster-gm-midnight',
          slot: { _id: 'slot-midnight', game_master: ['gm-midnight'] },
          nbPlayers: 0
        }
      ]
    }

    const items = normalizePlanningItems(payload, 'gm-midnight', new Map())

    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      cacheKey: 'slot-midnight',
      isBooked: true,
      bookingId: 'booking-midnight',
      customerName: 'Client Minuit'
    })
  })
})

describe('played planning events', () => {
  it('keeps played midnight sessions as booked Stats entries', () => {
    const items = normalizePlanningSnapshotItems({
      eventsData: [{
        _id: 'played-midnight',
        start: '2026-08-09 00:00:00',
        end: '2026-08-09 01:00:00',
        roomId: 'room-midnight',
        className: 'played-event booking-booking-midnight gamemaster-gm-midnight',
        slot: {
          _id: 'slot-midnight',
          room: 'room-midnight',
          game_master: ['gm-midnight'],
          enabled: true
        },
        booking: {
          _id: 'booking-midnight',
          game_master: ['gm-midnight'],
          room_players: 4,
          enabled: true,
          archived: false
        }
      }]
    }, new Map([['room-midnight', 'Salle Minuit']]))

    expect(items).toHaveLength(1)
    expect(items[0]?.start).toBe('2026-08-09 00:00:00')
    expect(items[0]?.isBooked).toBe(true)
    expect(items[0]?.bookingId).toBe('booking-midnight')
  })

  it('does not mistake a finished-status CSS marker for a shared booking id', () => {
    const items = normalizePlanningSnapshotItems({
      eventsData: [
        {
          _id: 'played-morning',
          start: '2026-08-09 10:00:00',
          roomName: 'Played room',
          className: 'played-event booking-session-status-finished-event gamemaster-gm-played'
        },
        {
          _id: 'played-noon',
          start: '2026-08-09 12:00:00',
          roomName: 'Played room',
          className: 'played-event booking-session-status-finished-event gamemaster-gm-played'
        }
      ]
    }, new Map())

    expect(items.map(item => [item.cacheKey, item.bookingId])).toEqual([
      ['played-morning', null],
      ['played-noon', null]
    ])
  })

  it.each([
    '2026-08-31T23:30:00Z',
    '2026-08-31 23:30:00Z',
    '2026-08-31 23:30:00+00:00'
  ])('converts the absolute timestamp %s before assigning its civil Stats day', timestamp => {
    const items = normalizePlanningSnapshotItems({
      eventsData: [{
        _id: 'absolute-time',
        start: timestamp,
        roomId: 'room-absolute',
        className: 'played-event gamemaster-gm-absolute'
      }]
    }, new Map(), 'Europe/Paris')

    expect(items[0]?.start).toBe('2026-09-01 01:30:00')
  })

  it('keeps distinct stable bookings in homonymous rooms when 4escape omits room ids', () => {
    const items = normalizePlanningSnapshotItems({
      eventsData: [
        {
          _id: 'event-a',
          start: '2026-08-09 18:00:00',
          roomName: 'Shared room',
          className: 'booked-event booking-booking-a gamemaster-gm-shared',
          booking: { _id: 'booking-a', game_master: ['gm-shared'], enabled: true }
        },
        {
          _id: 'event-b',
          start: '2026-08-09 18:00:00',
          roomName: 'Shared room',
          className: 'booked-event booking-booking-b gamemaster-gm-shared',
          booking: { _id: 'booking-b', game_master: ['gm-shared'], enabled: true }
        }
      ]
    }, new Map())

    expect(items.map(item => item.bookingId).sort()).toEqual(['booking-a', 'booking-b'])
  })
})


describe('4escape booked Game Master authority and cross-day merge', () => {
  it('uses the booking Game Master instead of a stale slot assignment for a booked session', () => {
    const payload = {
      eventsData: [{
        start: '2026-08-08 16:25:00',
        end: '2026-08-08 17:25:00',
        roomId: 'room-marionnettiste',
        slotId: 'slot-marionnettiste',
        className: 'booked-event slot-slot-marionnettiste booking-booking-marionnettiste gamemaster-gm-slot',
        slot: { _id: 'slot-marionnettiste', game_master: ['gm-slot'] },
        booking: {
          _id: 'booking-marionnettiste',
          game_master: ['gm-booking'],
          enabled: true
        }
      }]
    }

    expect(normalizePlanningItems(payload, 'gm-slot', new Map())).toEqual([])
    expect(normalizePlanningItems(payload, 'gm-booking', new Map())).toHaveLength(1)
  })

  it('keeps a booked after-midnight representation returned by the previous 4escape day', () => {
    const bookedDay = normalizePlanningSnapshotItems({
      eventsData: [{
        start: '2026-08-09 00:00:00',
        end: '2026-08-09 01:00:00',
        roomId: 'room-midnight',
        slotId: 'slot-midnight',
        className: 'booked-event played-event slot-slot-midnight booking-booking-midnight',
        slot: { _id: 'slot-midnight', game_master: ['gm-stale'] },
        booking: {
          _id: 'booking-midnight',
          game_master: ['gm-real'],
          start: '2026-08-08T22:00:00.000Z',
          end: '2026-08-08T23:00:00.000Z',
          enabled: true,
          is_played: true
        }
      }]
    }, new Map([['room-midnight', 'Salle Minuit']]), 'Europe/Paris')
    const followingDay = normalizePlanningSnapshotItems({
      eventsData: [{
        start: '2026-08-09 00:00:00',
        end: '2026-08-09 01:00:00',
        roomId: 'room-midnight',
        slotId: 'slot-midnight',
        className: 'empty-event slot-slot-midnight gamemaster-gm-stale',
        slot: { _id: 'slot-midnight', game_master: ['gm-stale'] }
      }]
    }, new Map([['room-midnight', 'Salle Minuit']]), 'Europe/Paris')

    const items = mergeNormalizedPlanningItems([bookedDay, followingDay])

    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      start: '2026-08-09 00:00:00',
      isBooked: true,
      bookingId: 'booking-midnight',
      gmExternalIds: ['gm-real']
    })
  })
})
