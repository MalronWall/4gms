import { describe, expect, it } from 'vitest'
import {
  filterPlanningItemsToWindow,
  FourEscapeClient,
  getFourEscapeRequestWindow
} from '../src/backend/services/fourEscapeClient.js'

const createBookedEvent = (id: string, start: string, roomId: string) => ({
  id,
  start,
  roomId,
  slotId: `slot-${id}`,
  className: `booked-event booking-${id} gamemaster-gm-window`,
  slot: { _id: `slot-${id}`, game_master: ['gm-window'] },
  booking: { _id: id, game_master: ['gm-window'], enabled: true }
})

const fetchSnapshotWithPlanningPayload = async (payload: unknown) => {
  const originalFetch = globalThis.fetch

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
      return Response.json(payload)
    }

    return new Response('Not found', { status: 404 })
  }

  try {
    const client = new FourEscapeClient('https://window.4escape.io')
    return await client.fetchPlanningSnapshot({
      username: 'user',
      password: 'password',
      premiseIds: ['premise-1'],
      timezone: 'Europe/Paris',
      start: '2026-08-11T06:00:00',
      end: '2026-08-12T06:00:00'
    })
  } finally {
    globalThis.fetch = originalFetch
  }
}

describe('4escape source-page request windows', () => {
  it('requests both source pages needed for one complete civil day', () => {
    expect(getFourEscapeRequestWindow({
      start: '2026-08-11T00:00:00',
      end: '2026-08-12T00:00:00'
    })).toEqual({
      start: '2026-08-10T00:00:00',
      end: '2026-08-12T00:00:00'
    })
  })

  it('requests exactly the matching source page for one complete 06:00 GM day', () => {
    const target = {
      start: '2026-08-10T06:00:00',
      end: '2026-08-11T06:00:00'
    }

    expect(getFourEscapeRequestWindow(target)).toEqual({
      start: '2026-08-10T00:00:00',
      end: '2026-08-11T00:00:00'
    })
    expect(filterPlanningItemsToWindow([
      { id: 'before', start: '2026-08-10 05:59:59' },
      { id: 'start', start: '2026-08-10 06:00:00' },
      { id: 'after-midnight', start: '2026-08-11 00:00:00' },
      { id: 'last', start: '2026-08-11 05:59:59' },
      { id: 'next', start: '2026-08-11 06:00:00' }
    ], target).map(item => item.id)).toEqual(['start', 'after-midnight', 'last'])
  })

  it.each([
    ['00:00:00', '2026-08-10T00:00:00'],
    ['05:59:59', '2026-08-10T00:00:00'],
    ['06:00:00', '2026-08-11T00:00:00'],
    ['23:59:59', '2026-08-11T00:00:00']
  ])('opens the source page containing a target that starts at %s', (time, expectedStart) => {
    expect(getFourEscapeRequestWindow({
      start: `2026-08-11T${time}`,
      end: '2026-08-12T00:00:00'
    }).start).toBe(expectedStart)
  })

  it.each([
    ['00:00:00', '2026-08-11T00:00:00'],
    ['05:59:59', '2026-08-11T00:00:00'],
    ['06:00:00', '2026-08-11T00:00:00'],
    ['06:00:01', '2026-08-12T00:00:00'],
    ['23:59:59', '2026-08-12T00:00:00']
  ])('keeps the source-page end minimal for an exclusive target end at %s', (time, expectedEnd) => {
    expect(getFourEscapeRequestWindow({
      start: '2026-08-10T06:00:00',
      end: `2026-08-11T${time}`
    }).end).toBe(expectedEnd)
  })

  it('keeps early civil-day sessions returned by the previous 4escape page', () => {
    const target = {
      start: '2026-08-11T00:00:00',
      end: '2026-08-12T00:00:00'
    }
    const items = [
      { id: 'before', sourcePage: '2026-08-10', start: '2026-08-10 23:59:59' },
      { id: 'midnight', sourcePage: '2026-08-10', start: '2026-08-11 00:00:00' },
      { id: 'before-6', sourcePage: '2026-08-10', start: '2026-08-11 05:59:59' },
      { id: 'at-6', sourcePage: '2026-08-11', start: '2026-08-11 06:00:00' },
      { id: 'end-of-day', sourcePage: '2026-08-11', start: '2026-08-11 23:59:59' },
      { id: 'after', sourcePage: '2026-08-11', start: '2026-08-12 00:00:00' }
    ]

    expect(filterPlanningItemsToWindow(items, target).map(item => item.id)).toEqual([
      'midnight',
      'before-6',
      'at-6',
      'end-of-day'
    ])
  })

  it.each([
    [
      { start: '2026-03-01T00:00:00', end: '2026-03-02T00:00:00' },
      { start: '2026-02-28T00:00:00', end: '2026-03-02T00:00:00' }
    ],
    [
      { start: '2026-01-01T00:00:00', end: '2026-01-02T00:00:00' },
      { start: '2025-12-31T00:00:00', end: '2026-01-02T00:00:00' }
    ],
    [
      { start: '2028-03-01T00:00:00', end: '2028-03-02T00:00:00' },
      { start: '2028-02-29T00:00:00', end: '2028-03-02T00:00:00' }
    ]
  ])('shifts source-page calendar keys safely across month, year, and leap-day boundaries', (target, expected) => {
    expect(getFourEscapeRequestWindow(target)).toEqual(expected)
  })

  it('keeps local civil timestamps intact across the Europe/Paris spring DST date', () => {
    const target = {
      start: '2026-03-29T00:00:00',
      end: '2026-03-30T00:00:00'
    }
    const items = [
      { id: 'previous-page', start: '2026-03-29 01:59:59' },
      { id: 'after-clock-change', start: '2026-03-29 03:00:00' },
      { id: 'last-second', start: '2026-03-29 23:59:59' },
      { id: 'next-day', start: '2026-03-30 00:00:00' }
    ]

    expect(getFourEscapeRequestWindow(target)).toEqual({
      start: '2026-03-28T00:00:00',
      end: '2026-03-30T00:00:00'
    })
    expect(filterPlanningItemsToWindow(items, target).map(item => item.id)).toEqual([
      'previous-page',
      'after-clock-change',
      'last-second'
    ])
  })

  it('wires the previous/current source pages through the authenticated client and trims their merged result', async () => {
    const originalFetch = globalThis.fetch
    const planningBodies: URLSearchParams[] = []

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
        planningBodies.push(body)
        const sourceDate = body.get('start')?.slice(0, 10)
        const eventsData = sourceDate === '2026-08-10'
          ? [
              createBookedEvent('before', '2026-08-10 23:59:59', 'room-before'),
              createBookedEvent('midnight', '2026-08-11 00:00:00', 'room-midnight'),
              createBookedEvent('early', '2026-08-11 05:59:59', 'room-early')
            ]
          : [
              createBookedEvent('daytime', '2026-08-11 06:00:00', 'room-daytime'),
              createBookedEvent('late', '2026-08-11 23:59:59', 'room-late'),
              createBookedEvent('after', '2026-08-12 00:00:00', 'room-after')
            ]

        return Response.json({ eventsData })
      }

      return new Response('Not found', { status: 404 })
    }

    try {
      const client = new FourEscapeClient('https://window.4escape.io')
      const snapshot = await client.fetchPlanningSnapshot({
        username: 'user',
        password: 'password',
        premiseIds: ['premise-1'],
        timezone: 'Europe/Paris',
        start: '2026-08-11T00:00:00',
        end: '2026-08-12T00:00:00'
      })

      expect(planningBodies.map(body => [body.get('start'), body.get('end')])).toEqual([
        ['2026-08-10T00:00:00', '2026-08-11T00:00:00'],
        ['2026-08-11T00:00:00', '2026-08-12T00:00:00']
      ])
      expect(snapshot.items.map(item => item.start)).toEqual([
        '2026-08-11 00:00:00',
        '2026-08-11 05:59:59',
        '2026-08-11 06:00:00',
        '2026-08-11 23:59:59'
      ])
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('rejects a successful HTTP response without an explicit planning collection', async () => {
    await expect(fetchSnapshotWithPlanningPayload({})).rejects.toThrow(
      '4escape a renvoyé un planning dans un format inattendu'
    )
  })

  it('accepts an explicit empty eventsData collection as an empty planning day', async () => {
    const snapshot = await fetchSnapshotWithPlanningPayload({ eventsData: [] })

    expect(snapshot.items).toEqual([])
    expect(snapshot.diagnostics).toMatchObject({
      daysRequested: 1,
      rawEventCount: 0,
      populatedDayCount: 0
    })
  })

  it('rejects an explicit 4escape error even when an empty collection is present', async () => {
    await expect(fetchSnapshotWithPlanningPayload({
      error: 'temporary upstream failure',
      eventsData: []
    })).rejects.toThrow('4escape a refusé la récupération du planning')
  })

  it.each([
    [[{ error: 'temporary upstream failure' }]],
    [{ metadata: { error: 'temporary upstream failure' }, eventsData: [] }]
  ])('rejects an explicit error nested in a successful HTTP payload', async payload => {
    await expect(fetchSnapshotWithPlanningPayload(payload)).rejects.toThrow(
      '4escape a refusé la récupération du planning'
    )
  })

  it('rejects an error wrapper even when it exposes a misleading start timestamp', async () => {
    await expect(fetchSnapshotWithPlanningPayload({
      start: '2026-08-11 06:00:00',
      error: 'temporary upstream failure',
      eventsData: []
    })).rejects.toThrow(/4escape a refus/)
  })

  it('rejects a non-empty top-level collection without events or an eventsData envelope', async () => {
    await expect(fetchSnapshotWithPlanningPayload([{}])).rejects.toThrow(/format inattendu/)
  })

  it('does not confuse an error-like business field on a real event with a transport failure', async () => {
    const event = {
      ...createBookedEvent('valid-with-error-field', '2026-08-11 12:00:00', 'room-valid'),
      error: 'legacy booking annotation'
    }
    const snapshot = await fetchSnapshotWithPlanningPayload([event])

    expect(snapshot.items).toHaveLength(1)
  })
})
