import type { PlanningItem } from '../types.js'

export type ReservationStatusKey = 'open' | 'in_progress' | 'unpaid' | 'booked'

// Treat every incomplete zero-value booking shape requested by the business as an anonymous reservation.
export const isAnonymousReservation = (item: PlanningItem) => item.isBooked && (
  item.customerName?.trim().toUpperCase() === 'ANONYMOUS'
  || item.playerCount === 0
  || item.amountPaid === 0
  || item.paymentStatus === 'unknown'
)

// Return the canonical reservation state shared by the planning UI and Push transition detection.
export const getReservationStatusKey = (item: PlanningItem): ReservationStatusKey => {
  if (!item.isBooked) {
    return 'open'
  }

  if (isAnonymousReservation(item)) {
    return 'in_progress'
  }

  if (item.paymentStatus === 'unpaid') {
    return 'unpaid'
  }

  return 'booked'
}

// Translate one canonical reservation state into the French label shown to users.
export const getReservationStatusLabel = (status: ReservationStatusKey) => ({
  open: 'Non réservé',
  in_progress: 'En cours',
  unpaid: 'Paiement incomplet',
  booked: 'Réservé'
}[status])
