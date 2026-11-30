import { afterEach, describe, expect, it, vi } from 'vitest'
import { formatPlanningComments, getDistinctPlanningObservations, refreshCachedPlanningComments } from '../src/backend/lib/planningComments.js'
import { FourEscapeClient } from '../src/backend/services/fourEscapeClient.js'
import { enrichPlanningItemsWithOrderComments } from '../src/backend/services/planningSyncService.js'
import type { PlanningItem, PlanningOrderComment } from '../src/backend/types.js'

const originalFetch = globalThis.fetch

const createItem = (id: string, orderId: string, overrides: Partial<PlanningItem> = {}): PlanningItem => ({
  id,
  cacheKey: id,
  start: '2026-08-10 18:00:00',
  end: '2026-08-10 19:00:00',
  roomId: `room-${id}`,
  roomName: `Salle ${id}`,
  gmExternalIds: ['gm-comments'],
  isBooked: true,
  playerCount: 4,
  teamCount: null,
  customerName: 'Client',
  bookingObservation: 'Observation GM',
  clientObservation: 'Commentaire client',
  orderId,
  observations: 'Observation : Observation GM\nClient : Commentaire client',
  paymentStatus: 'paid',
  remainingDue: 0,
  amountPaid: 80,
  amountTotal: 80,
  bookingId: `booking-${id}`,
  bookingReference: null,
  bookingSource: null,
  ...overrides
})

afterEach(() => {
  globalThis.fetch = originalFetch
})

describe('planning order comments', () => {
  it('keeps an order comment only once when the observation repeats it, including legacy cache rows', () => {
    const comment = { author: 'Alice Test', createdAt: '2026-08-10 12:30', content: 'Prévoir une chaise' }
    const legacy = 'Observation : Prévoir une chaise\n💬 Prévoir une chaise\n- 10/08/26 12:30 -> Alice T. : Prévoir une chaise'
    const expected = '💬 Commentaire\n- 10/08/26 12:30 -> Alice T. : Prévoir une chaise'

    expect(formatPlanningComments('Prévoir   une chaise', null, [comment])).toBe(expected)
    expect(refreshCachedPlanningComments(legacy, comment.content, null, [comment])).toBe(expected)
    expect(getDistinctPlanningObservations(comment.content, comment.content, [comment]))
      .toEqual({ bookingObservation: null, clientObservation: null })
    expect(formatPlanningComments(comment.content, comment.content)).toBe('Client : Prévoir une chaise')
  })

  it('deduplicates requests, clears successful empty listings and preserves cached comments on failures', async () => {
    const oldComment: PlanningOrderComment = {
      author: 'Ancien AUTEUR',
      createdAt: '2026-08-09 10:00',
      content: 'Commentaire conservé'
    }
    const freshComment: PlanningOrderComment = {
      author: 'Alexandre DAGNEAUX',
      createdAt: '2026-08-10 12:30',
      content: 'Commentaire actualisé'
    }
    const client = {
      fetchOrderComments: vi.fn(async (orderId: string) => {
        if (orderId === 'order-failed') throw new Error('upstream unavailable')
        if (orderId === 'order-empty') return []
        return [freshComment]
      })
    }
    const previous = [
      createItem('failed', 'order-failed', { orderComments: [oldComment] }),
      createItem('empty', 'order-empty', { orderComments: [oldComment] }),
      createItem('now-free', 'order-now-free', { orderComments: [oldComment] })
    ]
    const current = [
      createItem('failed', 'order-failed'),
      createItem('empty', 'order-empty'),
      createItem('shared-a', 'order-shared'),
      createItem('shared-b', 'order-shared'),
      createItem('now-free', 'order-now-free', {
        isBooked: false,
        bookingId: null,
        orderId: null,
        bookingObservation: null,
        clientObservation: null
      })
    ]

    const result = await enrichPlanningItemsWithOrderComments(client, current, previous)

    expect(client.fetchOrderComments).toHaveBeenCalledTimes(3)
    expect(new Set(client.fetchOrderComments.mock.calls.map(call => call[0]))).toEqual(
      new Set(['order-failed', 'order-empty', 'order-shared'])
    )
    expect(result).toMatchObject({ requestedOrderCount: 3, failedOrderCount: 1 })
    expect(result.items.find(item => item.id === 'failed')?.orderComments).toEqual([oldComment])
    expect(result.items.find(item => item.id === 'failed')?.observations).toContain('Commentaire conservé')
    expect(result.items.find(item => item.id === 'empty')?.orderComments).toEqual([])
    expect(result.items.find(item => item.id === 'empty')?.observations).not.toContain('Commentaire conservé')
    expect(result.items.find(item => item.id === 'now-free')).toMatchObject({
      orderId: null,
      orderComments: [],
      observations: null
    })
    expect(result.items.filter(item => item.orderId === 'order-shared').every(item =>
      item.orderComments?.[0]?.content === 'Commentaire actualisé'
    )).toBe(true)
  })

  it('bounds concurrent listing requests to five orders', async () => {
    let active = 0
    let maximumActive = 0
    const client = {
      fetchOrderComments: vi.fn(async () => {
        active += 1
        maximumActive = Math.max(maximumActive, active)
        await new Promise(resolve => setTimeout(resolve, 5))
        active -= 1
        return []
      })
    }
    const items = Array.from({ length: 12 }, (_, index) => createItem(`item-${index}`, `order-${index}`))

    await enrichPlanningItemsWithOrderComments(client, items, [])

    expect(client.fetchOrderComments).toHaveBeenCalledTimes(12)
    expect(maximumActive).toBe(5)
  })

  it('keeps the shared planning acquisition free of comment N+1 calls and uses the authenticated POST explicitly', async () => {
    const commentRequests: Array<{ method?: string; headers: Headers }> = []

    globalThis.fetch = async (input, init = {}) => {
      const url = String(input)

      if (url.endsWith('/login') && init.method === 'POST') return new Response('', { status: 302 })
      if (url.endsWith('/login')) return new Response('<html><body><select name="premise"></select></body></html>')
      if (url.endsWith('/admin/rooms/members')) return new Response('<html><body>members</body></html>')
      if (url.includes('/admin/planning?date=')) return new Response('<html><body>planning</body></html>')
      if (url.endsWith('/admin/planning/json')) {
        return Response.json({
          eventsData: [{
            id: 'slot-comment',
            slotId: 'slot-comment',
            start: '2026-08-10 18:00:00',
            roomId: 'room-comment',
            className: 'booked-event booking-booking-comment gamemaster-gm-comments',
            booking: {
              _id: 'booking-comment',
              game_master: ['gm-comments'],
              order: { _id: 'order-comment' }
            }
          }]
        })
      }
      if (url.endsWith('/admin/comments/listing/order/order-comment/template')) {
        commentRequests.push({ method: init.method, headers: new Headers(init.headers) })
        return Response.json({
          success: true,
          templateLoaded: '<table><tr class="bg-body-light"><td><a>Alexandre DAGNEAUX</a> Le 09 juin 2026 à 19:32</td></tr><tr><td><p>Déplacé</p></td></tr></table>'
        })
      }

      return new Response('Not found', { status: 404 })
    }

    const client = new FourEscapeClient('https://comments.4escape.io')
    const snapshot = await client.fetchPlanningSnapshot({
      username: 'user',
      password: 'password',
      premiseIds: ['premise-1'],
      timezone: 'Europe/Paris',
      start: '2026-08-10T06:00:00',
      end: '2026-08-11T06:00:00'
    })

    expect(snapshot.items[0]?.orderId).toBe('order-comment')
    expect(commentRequests).toHaveLength(0)

    const comments = await client.fetchOrderComments('order-comment', '2026-08-10')

    expect(comments).toEqual([{
      author: 'Alexandre DAGNEAUX',
      createdAt: '2026-06-09 19:32',
      content: 'Déplacé'
    }])
    expect(commentRequests).toHaveLength(1)
    expect(commentRequests[0]?.method).toBe('POST')
    expect(commentRequests[0]?.headers.get('x-requested-with')).toBe('XMLHttpRequest')
  })
})
