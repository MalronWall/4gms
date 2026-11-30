import type { PlanningOrderComment } from '../types.js'

export const normalizePlanningComment = (value: string | null | undefined) => value?.normalize().replace(/\s+/g, ' ').trim() || ''

// Keep the source with the most information when an observation repeats a comment.
export const getDistinctPlanningObservations = (
  bookingObservation: string | null | undefined,
  clientObservation: string | null | undefined,
  orderComments: PlanningOrderComment[] = []
) => {
  const values = new Set(orderComments.map(comment => normalizePlanningComment(comment.content)))
  const bookingText = normalizePlanningComment(bookingObservation)
  const clientText = normalizePlanningComment(clientObservation)
  return {
    bookingObservation: bookingText && bookingText !== clientText && !values.has(bookingText) ? bookingObservation : null,
    clientObservation: clientText && !values.has(clientText) ? clientObservation : null
  }
}

// Shorten a 4escape author name without exposing more identity than requested in the planning.
const formatOrderCommentAuthor = (value: string) => {
  const parts = value.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
  if (parts.length <= 1) return parts[0] || 'Auteur inconnu'

  const initial = parts.at(-1)?.charAt(0).toLocaleUpperCase('fr') || ''
  return `${parts[0]} ${initial}.`
}

// Format the stored display string while keeping order comments and their metadata.
const formatCommentLines = (
  bookingObservation: string | null | undefined,
  clientObservation: string | null | undefined,
  orderComments: PlanningOrderComment[],
  legacy = false
) => {
  const lines: string[] = []

  const distinct = legacy ? { bookingObservation, clientObservation }
    : getDistinctPlanningObservations(bookingObservation, clientObservation, orderComments)

  if (distinct.bookingObservation) lines.push(`Observation : ${distinct.bookingObservation}`)
  if (distinct.clientObservation) lines.push(`Client : ${distinct.clientObservation}`)

  if (orderComments.length > 0) {
    lines.push(orderComments.length === 1
      ? legacy ? `💬 ${orderComments[0]?.content || ''}` : '💬 Commentaire'
      : `💬 ${orderComments.length} commentaires`)

    for (const comment of orderComments) {
      const match = comment.createdAt?.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/)
      const date = match
        ? `${match[3]}/${match[2]}/${match[1]?.slice(-2)} ${match[4]}:${match[5]}`
        : '--/--/-- --:--'
      lines.push(`- ${date} -> ${formatOrderCommentAuthor(comment.author)} : ${comment.content}`)
    }
  }

  return lines.join('\n') || null
}

export const formatPlanningComments = (
  bookingObservation: string | null | undefined,
  clientObservation: string | null | undefined,
  orderComments: PlanningOrderComment[] = []
) => formatCommentLines(bookingObservation, clientObservation, orderComments)

// Re-render existing generated descriptions on read, preserving separately stored legacy notes.
export const refreshCachedPlanningComments = (
  stored: string | null,
  bookingObservation: string | null,
  clientObservation: string | null,
  orderComments: PlanningOrderComment[] = []
) => stored === formatCommentLines(bookingObservation, clientObservation, orderComments, true)
  ? formatPlanningComments(bookingObservation, clientObservation, orderComments)
  : stored
