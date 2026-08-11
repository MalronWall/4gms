import { describe, expect, it } from 'vitest'
import { findReservationTransitions } from '../src/backend/services/planningSyncService.js'
import type { PlanningItem } from '../src/backend/types.js'

const item = (
  isBooked: boolean,
  paymentStatus: PlanningItem['paymentStatus'],
  overrides: Partial<PlanningItem> = {}
): PlanningItem => ({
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
  bookingSource: isBooked ? 'public' : null,
  ...overrides
})

describe('planning reservation transitions', () => {
  it('notifies on every user-visible reservation status change and exposes both states', () => {
    const booked = findReservationTransitions(
      [item(false, 'not_applicable')],
      [item(true, 'unpaid')]
    )
    expect(booked).toEqual([
      expect.objectContaining({ previousStatus: 'open', currentStatus: 'unpaid' })
    ])

    const paid = findReservationTransitions(
      [item(true, 'unpaid')],
      [item(true, 'paid')]
    )
    expect(paid).toEqual([
      expect.objectContaining({ previousStatus: 'unpaid', currentStatus: 'booked' })
    ])

    const inProgress = findReservationTransitions(
      [item(true, 'paid')],
      [item(true, 'paid', { customerName: 'ANONYMOUS' })]
    )
    expect(inProgress).toEqual([
      expect.objectContaining({ previousStatus: 'booked', currentStatus: 'in_progress' })
    ])

    expect(findReservationTransitions(
      [item(true, 'paid')],
      [item(true, 'paid')]
    )).toHaveLength(0)

    expect(findReservationTransitions([], [item(true, 'paid')])).toHaveLength(0)
  })

  it('still detects a transition when canonical booking cache keys differ from the previous free slot', () => {
    const before = item(false, 'not_applicable')
    const after = { ...item(true, 'paid'), cacheKey: 'booking:booking-a' }

    expect(findReservationTransitions([before], [after])).toEqual([
      expect.objectContaining({ previousStatus: 'open', currentStatus: 'booked' })
    ])
  })

  it('detects a cancellation back to the matching free slot', () => {
    const before = { ...item(true, 'paid'), cacheKey: 'booking:booking-a' }
    const after = item(false, 'not_applicable')

    expect(findReservationTransitions([before], [after])).toEqual([
      expect.objectContaining({ previousStatus: 'booked', currentStatus: 'open' })
    ])
  })
})
