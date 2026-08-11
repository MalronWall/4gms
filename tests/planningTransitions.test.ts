import { describe, expect, it } from 'vitest'
import { findReservationTransitions } from '../src/backend/services/planningSyncService.js'
import type { PlanningItem } from '../src/backend/types.js'

const item = (isBooked: boolean, paymentStatus: PlanningItem['paymentStatus']): PlanningItem => ({
  id: 'slot-a',
  cacheKey: 'slot-a',
  start: '2026-08-12 18:00:00',
  end: '2026-08-12 19:00:00',
  roomId: 'room-a',
  roomName: 'Room A',
  gmExternalIds: ['gm-a'],
  isBooked,
  playerCount: isBooked ? 4 : 0,
  teamCount: isBooked ? 1 : 0,
  customerName: isBooked ? 'Client' : null,
  paymentStatus,
  remainingDue: paymentStatus === 'unpaid' ? 25 : paymentStatus === 'paid' ? 0 : null,
  amountPaid: paymentStatus === 'paid' ? 90 : paymentStatus === 'unpaid' ? 0 : null,
  amountTotal: isBooked ? 90 : null,
  bookingId: isBooked ? 'booking-a' : null,
  bookingReference: isBooked ? '2026-P1' : null,
  bookingSource: isBooked ? 'public' : null
})

describe('planning reservation transitions', () => {
  it('notifies only when an existing unbooked slot becomes booked', () => {
    expect(findReservationTransitions(
      [item(false, 'not_applicable')],
      [item(true, 'unpaid')]
    )).toHaveLength(1)

    expect(findReservationTransitions(
      [item(true, 'unpaid')],
      [item(true, 'paid')]
    )).toHaveLength(0)

    expect(findReservationTransitions([], [item(true, 'paid')])).toHaveLength(0)
  })

  it('still detects a booking when canonical booked cache keys differ from the previous free slot', () => {
    const before = item(false, 'not_applicable')
    const after = { ...item(true, 'paid'), cacheKey: 'booking:booking-a' }

    expect(findReservationTransitions([before], [after])).toHaveLength(1)
  })

})
