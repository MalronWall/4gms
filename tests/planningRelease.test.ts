import { expect, it } from 'vitest'
import { formatNotificationRelativeDate } from '../src/backend/services/notificationSettings.js'
import { normalizePlanningSnapshotItems } from '../src/backend/services/fourEscapeClient.js'

it('uses the same operational day across midnight until 06:00', () => {
  const relative = (start: string, hour: 0 | 6) => formatNotificationRelativeDate(start, new Date('2026-10-18T20:00:00Z'), 'Europe/Paris', '-', hour)
  expect(relative('2026-10-19 00:30:00', 6)).toBe('Aujourd’hui')
  expect(relative('2026-10-19 00:30:00', 0)).toBe('Demain')
  expect(relative('2026-10-19T04:00:00Z', 6)).toBe('Demain')
  expect(relative('2026-10-19T05:59:59', 6)).toBe('Aujourd’hui')
})

it('keeps quotes out of bookings and prioritizes a real booking', () => {
  const slot = { id: 's1', start: '2027-01-08T10:30:00', end: '2027-01-08T11:30:00', resourceId: 'room-r1', className: 'empty-event slot-s1', title: 'Devis 2026-D0001 ?' }
  const rooms = new Map([['r1', 'Salle (Talence)']])
  expect(normalizePlanningSnapshotItems([slot], rooms)).toMatchObject([{ isBooked: false, isQuote: true }])
  const booking = { ...slot, id: 's2', bookingId: 'b1', className: 'booked-event slot-s1' }
  expect(normalizePlanningSnapshotItems([slot, booking], rooms)).toMatchObject([{ isBooked: true, isQuote: false }])
})
