import type { PlanningField, PlanningViewMode } from './types'

export const PLANNING_VIEW_OPTIONS: Array<{
  value: PlanningViewMode
  label: string
  description: string
}> = [
  {
    value: 'cards',
    label: 'Cartes',
    description: 'Une carte détaillée par créneau, confortable sur smartphone.'
  },
  {
    value: 'table',
    label: 'Tableau',
    description: 'Une vue dense avec colonnes, pratique pour comparer rapidement.'
  },
  {
    value: 'timeline',
    label: 'Timeline',
    description: 'Une ligne chronologique compacte par journée avec les infos essentielles.'
  }
]

export const PLANNING_FIELD_OPTIONS: Array<{
  value: PlanningField
  label: string
}> = [
  { value: 'date', label: 'Date' },
  { value: 'start', label: 'Heure de début' },
  { value: 'end', label: 'Heure de fin' },
  { value: 'room', label: 'Salle' },
  { value: 'status', label: 'État de réservation' },
  { value: 'players', label: 'Nombre de joueurs' },
  { value: 'customer', label: 'Nom de la réservation' },
  { value: 'payment', label: 'Paiement' },
  { value: 'bookingLink', label: 'Lien vers le planning' },
  { value: 'reference', label: 'Référence de réservation' },
  { value: 'source', label: 'Origine de réservation' }
]

export const DEFAULT_PLANNING_FIELDS: PlanningField[] = [
  'date',
  'start',
  'room',
  'status',
  'players',
  'customer',
  'payment',
  'bookingLink'
]
