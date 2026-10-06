import type { PlanningField, PlanningViewMode } from './types'

export const PLANNING_TABLE_MIN_WIDTH = 980

export const PLANNING_VIEW_OPTIONS: Array<{
  value: PlanningViewMode
  label: string
  description: string
}> = [
  {
    value: 'timeline',
    label: 'Timeline',
    description: 'Une ligne chronologique compacte par journée avec les infos essentielles.'
  },
  {
    value: 'cards',
    label: 'Cartes',
    description: 'Une carte détaillée par créneau, confortable sur smartphone.'
  },
  {
    value: 'table',
    label: 'Tableau',
    description: 'Une vue dense avec colonnes, pratique pour comparer rapidement.'
  }
]

export const PLANNING_FIELD_OPTIONS: Array<{
  value: PlanningField
  label: string
}> = [
  { value: 'status', label: 'État de la réservation' },
  { value: 'customer', label: 'Nom de la réservation' },
  { value: 'payment', label: 'Paiement' },
  { value: 'players', label: 'Nombre de joueurs' },
  { value: 'phone', label: 'Téléphone de la réservation' },
  { value: 'icons', label: 'Icônes associées' },
  { value: 'comments', label: 'Commentaire' },
  { value: 'onCall', label: 'En appel' },
  { value: 'launchCountdown', label: 'Lancement dans :' },
  { value: 'remainingCountdown', label: 'Temps restant :' },
  { value: 'email', label: 'Adresse mail de la réservation' },
  { value: 'end', label: 'Heure de fin' }
]

export const PLANNING_SUMMARY_FIELD_OPTIONS: Array<{
  value: PlanningField
  label: string
}> = [
  { value: 'reservedCount', label: 'Nombre de sessions réservées' },
  { value: 'dayTimeRange', label: 'Heures du premier et du dernier créneau' }
]

export const DEFAULT_PLANNING_FIELDS: PlanningField[] = [
  'date',
  'start',
  'room',
  'reservedCount',
  'dayTimeRange',
  'status',
  'customer',
  'payment',
  'players',
  'phone',
  'icons',
  'comments',
  'onCall',
  'launchCountdown',
  'remainingCountdown'
]

// Keep the table layout restricted to viewports where all columns remain usable.
export const isPlanningTableViewAvailable = (viewportWidth: number) => viewportWidth >= PLANNING_TABLE_MIN_WIDTH

// Fall back to Timeline when a saved table preference is opened on a smaller screen.
export const getResponsivePlanningView = (view: PlanningViewMode, viewportWidth: number): PlanningViewMode => (
  view === 'table' && !isPlanningTableViewAvailable(viewportWidth) ? 'timeline' : view
)
