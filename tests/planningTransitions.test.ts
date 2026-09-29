import { describe, expect, it } from 'vitest'
import {
  classifyPlanningTransitionTemplate,
  classifyReservationNotification,
  findReservationTransitions
} from '../src/backend/services/planningSyncService.js'
import { getReservationStatusKey } from '../src/backend/services/reservationStatus.js'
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
  amountPaid: paymentStatus === 'paid' ? 90 : paymentStatus === 'unpaid' ? 10 : null,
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

  it('recognizes every anonymous signal without classifying a genuinely free slot', () => {
    expect(getReservationStatusKey(item(true, 'paid', { customerName: 'ANONYMOUS' }))).toBe('in_progress')
    expect(getReservationStatusKey(item(true, 'paid', { playerCount: 0 }))).toBe('in_progress')
    expect(getReservationStatusKey(item(true, 'unpaid', { amountPaid: 0 }))).toBe('in_progress')
    expect(getReservationStatusKey(item(true, 'unknown', { amountPaid: null }))).toBe('in_progress')
    expect(getReservationStatusKey(item(false, 'not_applicable', { playerCount: 0, amountPaid: 0 }))).toBe('open')
  })

  it('classifies reservation, cancellation, anonymous and unfinalized events per assigned GM', () => {
    const aliases = new Set(['gm-a'])
    const transition = (before: PlanningItem, after: PlanningItem | null) => findReservationTransitions(
      [before],
      after ? [after] : []
    )[0]

    expect(classifyReservationNotification(
      transition(item(false, 'not_applicable'), item(true, 'paid'))!,
      aliases
    )).toBe('booked')
    expect(classifyReservationNotification(
      transition(item(false, 'not_applicable'), item(true, 'paid', { playerCount: 0 }))!,
      aliases
    )).toBe('anonymous')
    expect(classifyReservationNotification(
      transition(item(true, 'paid', { playerCount: 0 }), item(false, 'not_applicable'))!,
      aliases
    )).toBe('unfinalized')
    expect(classifyReservationNotification(
      transition(item(true, 'paid'), null)!,
      aliases
    )).toBe('cancellation')
  })

  it('notifies the previous GM of a desassignment and the new GM of the existing reservation', () => {
    const transitions = findReservationTransitions(
      [item(true, 'paid', { gmExternalIds: ['gm-old'] })],
      [item(true, 'paid', { gmExternalIds: ['gm-new'] })]
    )

    expect(transitions).toHaveLength(1)
    expect(classifyReservationNotification(transitions[0]!, new Set(['gm-old']))).toBe('cancellation')
    expect(classifyReservationNotification(transitions[0]!, new Set(['gm-new']))).toBe('booked')
    expect(classifyPlanningTransitionTemplate(transitions[0]!, new Set(['gm-old']))).toBe('assignment')
    expect(classifyPlanningTransitionTemplate(transitions[0]!, new Set(['gm-new']))).toBe('assignment')
  })

  it('uses specialized templates for explicit closures and assignment of an existing unassigned booking', () => {
    const closure = findReservationTransitions(
      [item(false, 'not_applicable')],
      [item(false, 'not_applicable', { isClosing: true })]
    )[0]
    expect(closure).toBeDefined()
    expect(classifyPlanningTransitionTemplate(closure!, new Set(['gm-a']))).toBe('closure')

    const reopening = findReservationTransitions(
      [item(false, 'not_applicable', { isClosing: true })],
      [item(false, 'not_applicable', { isClosing: false })]
    )[0]
    expect(reopening).toBeDefined()
    expect(classifyPlanningTransitionTemplate(reopening!, new Set(['gm-a']))).toBe('closure')

    const removedClosure = findReservationTransitions(
      [item(false, 'not_applicable', { isClosing: true })],
      []
    )[0]
    expect(removedClosure).toBeDefined()
    expect(classifyPlanningTransitionTemplate(removedClosure!, new Set(['gm-a']))).toBe('closure')

    const assignment = findReservationTransitions(
      [item(true, 'paid', { gmExternalIds: [] })],
      [item(true, 'paid', { gmExternalIds: ['gm-a'] })]
    )[0]
    expect(assignment).toBeDefined()
    expect(classifyPlanningTransitionTemplate(assignment!, new Set(['gm-a']))).toBe('assignment')

    const desassignment = findReservationTransitions(
      [item(true, 'paid', { gmExternalIds: ['gm-a'] })],
      [item(true, 'paid', { gmExternalIds: [] })]
    )[0]
    expect(desassignment).toBeDefined()
    expect(classifyPlanningTransitionTemplate(desassignment!, new Set(['gm-a']))).toBe('assignment')
  })

  it('matches moved bookings by stable id and reports truly missing booked sessions once', () => {
    const moved = findReservationTransitions(
      [item(true, 'paid', { start: '2026-08-12 18:00:00', bookingId: 'stable-booking' })],
      [item(true, 'paid', { start: '2026-08-12 20:00:00', bookingId: 'stable-booking' })]
    )
    expect(moved).toHaveLength(0)

    const removed = findReservationTransitions(
      [item(true, 'paid', { bookingId: 'removed-booking' })],
      []
    )
    expect(removed).toEqual([
      expect.objectContaining({
        currentItem: null,
        previousStatus: 'booked',
        currentStatus: 'open'
      })
    ])
  })
})
