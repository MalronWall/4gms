import type { PlanningItem } from '../types.js'

export type ReservationStatusKey = 'open' | 'in_progress' | 'unpaid' | 'booked'

// Return the canonical reservation state shared by the planning UI and Push transition detection.
export const getReservationStatusKey = (item: PlanningItem): ReservationStatusKey => {
  if (!item.isBooked) {
    return 'open'
  }

  if (item.customerName?.trim().toUpperCase() === 'ANONYMOUS') {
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
