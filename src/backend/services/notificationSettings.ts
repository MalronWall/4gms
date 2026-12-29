import { getSetting, setSetting, type AppDatabase } from '../lib/database.js'
import { getTemplateVariables, normalizeNotificationTemplate, NOTIFICATION_TEMPLATE_VARIABLES, type NotificationTemplateKind } from '../lib/notificationTemplate.js'
import { getFourEscapePlanningDate } from './fourEscapePlanningDate.js'
import { getCurrentPlanningDayKeys } from './planningWindow.js'

export { renderNotificationText, type NotificationTemplateKind } from '../lib/notificationTemplate.js'

export interface NotificationTemplate {
  source: string
  title: string
  body: string
  requireInteraction: boolean
  clickPath: string
}

export interface NotificationTemplates {
  planningReservation: NotificationTemplate
  planningClosure: NotificationTemplate
  planningAssignment: NotificationTemplate
  sessionReminder: NotificationTemplate
  gmAlert: NotificationTemplate
  gmArrival: NotificationTemplate
  feedback: NotificationTemplate
}

const NOTIFICATION_TEMPLATES_KEY = 'notification_templates_v1'
const CLICK_PATH_VARIABLES: Record<NotificationTemplateKind, Set<string>> = {
  planningReservation: new Set(['location_id', 'cache_key', 'booking_id', 'start', 'end', 'room_id']),
  planningClosure: new Set(['location_id', 'cache_key', 'booking_id', 'start', 'end', 'room_id']),
  planningAssignment: new Set(['location_id', 'cache_key', 'booking_id', 'start', 'end', 'room_id']),
  sessionReminder: new Set(['location_id', 'cache_key', 'booking_id', 'start', 'end', 'room_id']),
  gmAlert: new Set(['location_id', 'room_id']),
  gmArrival: new Set(['location_id', 'room_id']),
  feedback: new Set(['feedback_id'])
}

export const DEFAULT_NOTIFICATION_CLICK_PATHS: Record<NotificationTemplateKind, string> = {
  planningReservation: '/planning?locationId={location_id}&focus={cache_key}&focusBookingId={booking_id}&focusStart={start}&focusEnd={end}&focusRoomId={room_id}&focusRoomName={salle}',
  planningClosure: '/planning?locationId={location_id}&focus={cache_key}&focusBookingId={booking_id}&focusStart={start}&focusEnd={end}&focusRoomId={room_id}&focusRoomName={salle}',
  planningAssignment: '/planning?locationId={location_id}&focus={cache_key}&focusBookingId={booking_id}&focusStart={start}&focusEnd={end}&focusRoomId={room_id}&focusRoomName={salle}',
  sessionReminder: '/planning?locationId={location_id}&focus={cache_key}&focusBookingId={booking_id}&focusStart={start}&focusEnd={end}&focusRoomId={room_id}&focusRoomName={salle}',
  gmAlert: '/planning?locationId={location_id}',
  gmArrival: '/planning?locationId={location_id}',
  feedback: '/admin/feedback?modal=feedback&feedbackId={feedback_id}'
}

export const DEFAULT_NOTIFICATION_TEMPLATES: NotificationTemplates = {
  planningReservation: {
    source: '',
    title: '{etablissement} · {statut}',
    body: '{date} à {heure} · {salle} · {client}',
    requireInteraction: false,
    clickPath: DEFAULT_NOTIFICATION_CLICK_PATHS.planningReservation
  },
  planningClosure: {
    source: '',
    title: 'Créneau {statut} · {salle}',
    body: 'Le {date} à {heure}',
    requireInteraction: false,
    clickPath: DEFAULT_NOTIFICATION_CLICK_PATHS.planningClosure
  },
  planningAssignment: {
    source: '',
    title: '{type_attribution} · {salle}',
    body: 'Le {date} à {heure} ·\n{client} · {nb_joueurs} joueurs\n{statut}',
    requireInteraction: false,
    clickPath: DEFAULT_NOTIFICATION_CLICK_PATHS.planningAssignment
  },
  sessionReminder: {
    source: '',
    title: 'Rappel · {type_rappel}',
    body: 'Dans {delai}, ta prochaine game ({statut}) commence le {date} à {heure}.',
    requireInteraction: false,
    clickPath: DEFAULT_NOTIFICATION_CLICK_PATHS.sessionReminder
  },
  gmAlert: {
    source: '',
    title: '{etablissement} · {type}',
    body: '{salle} · {gm} : {message}',
    requireInteraction: false,
    clickPath: DEFAULT_NOTIFICATION_CLICK_PATHS.gmAlert
  },
  gmArrival: {
    source: '{gm}',
    title: "J'arrive",
    body: '{etablissement} · {salle} · {type}',
    requireInteraction: false,
    clickPath: DEFAULT_NOTIFICATION_CLICK_PATHS.gmArrival
  },
  feedback: {
    source: '{email}',
    title: 'Nouveau retour utilisateur',
    body: '{date} · {message}',
    requireInteraction: false,
    clickPath: DEFAULT_NOTIFICATION_CLICK_PATHS.feedback
  }
}

// Clone notification templates so callers cannot mutate shared defaults.
const cloneTemplates = (templates: NotificationTemplates): NotificationTemplates => JSON.parse(JSON.stringify(templates)) as NotificationTemplates

// Convert the retired click-target selector to the closest internal path during a transparent migration.
const resolveLegacyClickPath = (kind: NotificationTemplateKind, target: unknown) => {
  if (target === 'booking') return DEFAULT_NOTIFICATION_CLICK_PATHS[kind]
  if (kind === 'feedback') return '/admin/feedback'
  return '/planning'
}

// Decode path segments defensively because Fastify decodes percent escapes before route matching.
const getFullyDecodedPathname = (pathname: string) => {
  let decoded = pathname

  for (let pass = 0; pass < 4; pass += 1) {
    const next = decodeURIComponent(decoded)
    if (next === decoded) break
    decoded = next
  }

  return decoded
}

const isSafeNotificationUrl = (parsed: URL) => {
  if (parsed.origin !== 'https://4gms.local') return false

  try {
    const pathname = getFullyDecodedPathname(parsed.pathname)
    const lowerPathname = pathname.toLowerCase()
    return pathname.startsWith('/')
      && !pathname.startsWith('//')
      && lowerPathname !== '/api'
      && !lowerPathname.startsWith('/api/')
  } catch {
    return false
  }
}

// Accept only internal application paths; notification clicks must never become an open redirect or API request.
const parseNotificationClickPath = (value: unknown, fallback: string) => {
  const clickPath = typeof value === 'string' ? value.trim() : fallback

  if (clickPath.includes('{{')) {
    throw new Error('Les conditions sont disponibles dans le contenu, pas dans le chemin au clic')
  }

  if (!clickPath || clickPath.length > 500 || !clickPath.startsWith('/') || clickPath.startsWith('//') || /[\r\n]/.test(clickPath)) {
    throw new Error('Le chemin au clic doit être un chemin interne valide commençant par /')
  }

  const parsed = new URL(clickPath.replace(/\{[a-zA-Z0-9_]+\}/g, 'variable'), 'https://4gms.local')
  if (!isSafeNotificationUrl(parsed)) {
    throw new Error('Le chemin au clic doit mener vers une page de 4GMs')
  }

  return clickPath
}

// Validate one editable notification template and its allowed placeholders.
const parseTemplate = (kind: NotificationTemplateKind, value: unknown): NotificationTemplate => {
  if (!value || typeof value !== 'object') {
    throw new Error('Modèle de notification invalide')
  }

  const record = value as Record<string, unknown>
  const source = typeof record.source === 'string' ? record.source.trim() : ''
  const title = typeof record.title === 'string' ? record.title.trim() : ''
  const body = typeof record.body === 'string' ? record.body.trim() : ''
  const requireInteraction = record.requireInteraction === true
  const clickPath = parseNotificationClickPath(
    record.clickPath,
    resolveLegacyClickPath(kind, record.clickTarget)
  )

  if (!title || title.length > 600 || !body || body.length > 2000 || source.length > 300) {
    throw new Error('Contenu de notification invalide')
  }

  const allowedVariables = NOTIFICATION_TEMPLATE_VARIABLES[kind]

  for (const field of [source, title, body]) {
    for (const variable of getTemplateVariables(field)) {
      if (!allowedVariables.has(variable)) {
        throw new Error(`Variable de notification inconnue : {${variable}}`)
      }
    }
  }

  const allowedPathVariables = new Set([...allowedVariables, ...CLICK_PATH_VARIABLES[kind]])
  for (const variable of getTemplateVariables(clickPath)) {
    if (!allowedPathVariables.has(variable)) {
      throw new Error(`Variable de notification inconnue dans le chemin : {${variable}}`)
    }
  }

  return {
    source: normalizeNotificationTemplate(source),
    title: normalizeNotificationTemplate(title),
    body: normalizeNotificationTemplate(body),
    requireInteraction,
    clickPath
  }
}

// Upgrade the former closure default so reopening alerts cannot keep saying "Créneau fermé".
const migrateLegacyPlanningClosureTemplate = (template: NotificationTemplate): NotificationTemplate => (
  template.source === ''
  && template.title === 'Créneau fermé · {salle}'
  && template.body === 'Le {date} à {heure}'
  && template.requireInteraction === false
  && template.clickPath === DEFAULT_NOTIFICATION_CLICK_PATHS.planningClosure
)
  ? { ...template, title: DEFAULT_NOTIFICATION_TEMPLATES.planningClosure.title }
  : template

// Upgrade only the former untouched assignment default so removals name the action explicitly.
const migrateLegacyPlanningAssignmentTemplate = (template: NotificationTemplate): NotificationTemplate => (
  template.source === ''
  && template.title === 'Attribution · {salle}'
  && template.body === 'Le {date} à {heure} ·\n{client} · {nb_joueurs} joueurs\n{statut}'
  && template.requireInteraction === false
  && template.clickPath === DEFAULT_NOTIFICATION_CLICK_PATHS.planningAssignment
)
  ? { ...template, title: DEFAULT_NOTIFICATION_TEMPLATES.planningAssignment.title }
  : template

const LEGACY_SESSION_REMINDER_BODIES = new Set([
  'Prépare-toi : ta prochaine game ({statut}) est le {jour} {date} à {heure}.',
  'Dans {delai}, ta prochaine game ({statut}) commence le {jour} {date} à {heure}.'
])

// Upgrade untouched reminder defaults as lead time and date formatting evolve.
const migrateLegacySessionReminderTemplate = (template: NotificationTemplate): NotificationTemplate => (
  template.source === ''
  && template.title === 'Rappel · {type_rappel}'
  && LEGACY_SESSION_REMINDER_BODIES.has(template.body)
  && template.requireInteraction === false
  && template.clickPath === DEFAULT_NOTIFICATION_CLICK_PATHS.sessionReminder
)
  ? { ...template, body: DEFAULT_NOTIFICATION_TEMPLATES.sessionReminder.body }
  : template

// Validate one unsaved template independently for administrator test notifications.
export const parseNotificationTemplate = (kind: NotificationTemplateKind, value: unknown) => parseTemplate(kind, value)

// Parse the complete administrator notification customization payload while completing templates added after v1.0.0.
export const parseNotificationTemplates = (value: unknown): NotificationTemplates => {
  if (!value || typeof value !== 'object') {
    throw new Error('Personnalisation des notifications invalide')
  }

  const record = value as Record<string, unknown>

  return {
    planningReservation: parseTemplate('planningReservation', record.planningReservation),
    planningClosure: record.planningClosure === undefined
      ? cloneTemplates(DEFAULT_NOTIFICATION_TEMPLATES).planningClosure
      : migrateLegacyPlanningClosureTemplate(parseTemplate('planningClosure', record.planningClosure)),
    planningAssignment: record.planningAssignment === undefined
      ? cloneTemplates(DEFAULT_NOTIFICATION_TEMPLATES).planningAssignment
      : migrateLegacyPlanningAssignmentTemplate(parseTemplate('planningAssignment', record.planningAssignment)),
    sessionReminder: record.sessionReminder === undefined
      ? cloneTemplates(DEFAULT_NOTIFICATION_TEMPLATES).sessionReminder
      : migrateLegacySessionReminderTemplate(parseTemplate('sessionReminder', record.sessionReminder)),
    gmAlert: parseTemplate('gmAlert', record.gmAlert),
    gmArrival: record.gmArrival === undefined
      ? cloneTemplates(DEFAULT_NOTIFICATION_TEMPLATES).gmArrival
      : parseTemplate('gmArrival', record.gmArrival),
    feedback: record.feedback === undefined
      ? cloneTemplates(DEFAULT_NOTIFICATION_TEMPLATES).feedback
      : parseTemplate('feedback', record.feedback)
  }
}

// Read persisted notification customization and safely fall back to defaults after an invalid legacy value.
export const getNotificationTemplates = (database: AppDatabase): NotificationTemplates => {
  const stored = getSetting(database, NOTIFICATION_TEMPLATES_KEY)

  if (!stored) {
    return cloneTemplates(DEFAULT_NOTIFICATION_TEMPLATES)
  }

  try {
    return parseNotificationTemplates(JSON.parse(stored) as unknown)
  } catch {
    return cloneTemplates(DEFAULT_NOTIFICATION_TEMPLATES)
  }
}

// Persist validated notification customization as one atomic application setting.
export const setNotificationTemplates = (database: AppDatabase, value: unknown) => {
  const templates = parseNotificationTemplates(value)
  setSetting(database, NOTIFICATION_TEMPLATES_KEY, JSON.stringify(templates))
  return templates
}

// Format a local civil date without shifting it through the server timezone.
export const formatNotificationDate = (targetTimestamp: string) => {
  const match = targetTimestamp.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (!match) return targetTimestamp.slice(0, 10)

  const year = Number(match[1])
  const monthNumber = Number(match[2])
  const dayOfMonth = Number(match[3])
  const calendar = new Date(Date.UTC(year, monthNumber - 1, dayOfMonth, 12))
  if (
    calendar.getUTCFullYear() !== year
    || calendar.getUTCMonth() !== monthNumber - 1
    || calendar.getUTCDate() !== dayOfMonth
  ) return targetTimestamp.slice(0, 10)

  const parts = new Intl.DateTimeFormat('fr-FR', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC'
  }).formatToParts(calendar)
  const getPart = (type: Intl.DateTimeFormatPartTypes) => parts.find(part => part.type === type)?.value || ''
  const capitalize = (value: string) => value
    ? `${value.charAt(0).toLocaleUpperCase('fr-FR')}${value.slice(1)}`
    : value
  const weekday = capitalize(getPart('weekday'))
  const day = getPart('day')
  const month = capitalize(getPart('month'))
  return weekday && day && month ? `${weekday} ${day} ${month}` : targetTimestamp.slice(0, 10)
}

// Describe a local planning date relative to today while falling back to the regular formatted date.
export const formatNotificationRelativeDate = (
  targetTimestamp: string,
  now: Date,
  timezone: string,
  fallback: string,
  dayStartHour: 0 | 6 = 0
) => {
  if (!/^\d{4}-\d{2}-\d{2}/.test(targetTimestamp) || !Number.isFinite(now.getTime())) return fallback

  try {
    const keys = getCurrentPlanningDayKeys(now, timezone)
    const currentKey = dayStartHour === 6 ? keys.operational : keys.civil
    // Resolve offset-aware timestamps in the venue timezone before applying the operational boundary.
    const absolute = /(?:Z|[+-]\d\d:?\d\d)$/i.test(targetTimestamp)
    const target = absolute ? getCurrentPlanningDayKeys(new Date(targetTimestamp), timezone) : null
    const targetKey = dayStartHour === 6
      ? target?.operational ?? getFourEscapePlanningDate(targetTimestamp.replace(/([T ])(\d):/, '$10$2:'))
      : target?.civil ?? targetTimestamp.slice(0, 10)
    const dayDifference = (Date.parse(targetKey) - Date.parse(currentKey)) / 86_400_000
    if (dayDifference === 0) return 'Aujourd’hui'
    if (dayDifference === 1) return 'Demain'
  } catch {
    return fallback
  }

  return fallback
}

// Render placeholders as URL components while preserving the administrator-authored internal route.
export const renderNotificationPath = (template: string, variables: Record<string, string>) => {
  const rendered = template.replace(
    /\{([a-zA-Z0-9_]+)\}/g,
    (_, variable: string) => encodeURIComponent(variables[variable] ?? '')
  )
  const parsed = new URL(rendered, 'https://4gms.local')

  if (!isSafeNotificationUrl(parsed)) {
    return '/'
  }

  return `${parsed.pathname}${parsed.search}${parsed.hash}`
}
