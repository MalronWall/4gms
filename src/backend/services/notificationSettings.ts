import { getSetting, setSetting, type AppDatabase } from '../lib/database.js'

export type NotificationActionTarget = 'app' | 'arrive' | 'booking'
export type NotificationTemplateKind = 'planningReservation' | 'sessionReminder' | 'gmAlert' | 'gmArrival' | 'feedback'

export interface NotificationActionTemplate {
  label: string
  target: NotificationActionTarget
}

export interface NotificationTemplate {
  source: string
  title: string
  body: string
  requireInteraction: boolean
  clickTarget: NotificationActionTarget
  actions: NotificationActionTemplate[]
}

export interface NotificationTemplates {
  planningReservation: NotificationTemplate
  sessionReminder: NotificationTemplate
  gmAlert: NotificationTemplate
  gmArrival: NotificationTemplate
  feedback: NotificationTemplate
}

const NOTIFICATION_TEMPLATES_KEY = 'notification_templates_v1'
const ACTION_TARGETS = new Set<NotificationActionTarget>(['app', 'arrive', 'booking'])
const LEGACY_NAVIGATION_TARGETS = new Set(['planning', 'stats', 'settings'])
const COMMON_VARIABLES = new Set(['etablissement'])
const TEMPLATE_VARIABLES: Record<NotificationTemplateKind, Set<string>> = {
  planningReservation: new Set([...COMMON_VARIABLES, 'date', 'statut', 'statut_precedent', 'heure', 'salle', 'client', 'reference', 'nb_joueurs']),
  sessionReminder: new Set([...COMMON_VARIABLES, 'jour', 'date', 'heure', 'salle', 'client', 'reference', 'nb_joueurs', 'delai']),
  gmAlert: new Set([...COMMON_VARIABLES, 'type', 'salle', 'gm', 'message']),
  gmArrival: new Set([...COMMON_VARIABLES, 'type', 'salle', 'gm', 'message']),
  feedback: new Set(['email', 'date', 'message'])
}

export const DEFAULT_NOTIFICATION_TEMPLATES: NotificationTemplates = {
  planningReservation: {
    source: '',
    title: '{etablissement} · {statut}',
    body: '{date} à {heure} · {salle} · {client}',
    requireInteraction: false,
    clickTarget: 'booking',
    actions: []
  },
  sessionReminder: {
    source: '',
    title: 'Rappel de session',
    body: 'Prépare-toi pour être à l’heure : ta prochaine game est le {jour} {date} à {heure}.',
    requireInteraction: false,
    clickTarget: 'booking',
    actions: [{ label: 'Ouvrir réservation', target: 'booking' }]
  },
  gmAlert: {
    source: '',
    title: '{etablissement} · {type}',
    body: '{salle} · {gm} : {message}',
    requireInteraction: false,
    clickTarget: 'app',
    actions: []
  },
  gmArrival: {
    source: '{gm}',
    title: "J'arrive",
    body: '{etablissement} · {salle} · {type}',
    requireInteraction: false,
    clickTarget: 'app',
    actions: []
  },
  feedback: {
    source: '{email}',
    title: 'Nouveau retour utilisateur',
    body: '{date} · {message}',
    requireInteraction: false,
    clickTarget: 'app',
    actions: []
  }
}

// Clone notification templates so callers cannot mutate shared defaults.
const cloneTemplates = (templates: NotificationTemplates): NotificationTemplates => JSON.parse(JSON.stringify(templates)) as NotificationTemplates

// Return every placeholder referenced by one template field.
const getTemplateVariables = (value: string) => [...value.matchAll(/\{([a-zA-Z0-9_]+)\}/g)]
  .map(match => match[1])
  .filter((variable): variable is string => Boolean(variable))

// Normalize previous navigation actions to the single 4GMs entry point without discarding saved templates.
const normalizeActionTarget = (value: unknown): NotificationActionTarget | null => {
  if (typeof value !== 'string') {
    return null
  }

  if (LEGACY_NAVIGATION_TARGETS.has(value)) {
    return 'app'
  }

  // Previously saved close targets are retired from customization and safely become the app entry point.
  if (value === 'close') {
    return 'app'
  }

  return ACTION_TARGETS.has(value as NotificationActionTarget)
    ? value as NotificationActionTarget
    : null
}

// Return whether an action target has the runtime context required by one notification kind.
const actionTargetAllowedForKind = (kind: NotificationTemplateKind, target: NotificationActionTarget) => {
  if (target === 'arrive') {
    return kind === 'gmAlert'
  }

  if (target === 'booking') {
    return kind === 'planningReservation' || kind === 'sessionReminder'
  }

  return true
}

// Validate one editable notification action for the template that will execute it.
const parseAction = (kind: NotificationTemplateKind, value: unknown): NotificationActionTemplate => {
  if (!value || typeof value !== 'object') {
    throw new Error('Action de notification invalide')
  }

  const record = value as Record<string, unknown>
  const label = typeof record.label === 'string' ? record.label.trim() : ''
  const target = normalizeActionTarget(record.target)

  if (!label || label.length > 32 || !target || !actionTargetAllowedForKind(kind, target)) {
    throw new Error('Action de notification invalide')
  }

  return { label, target }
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
  const normalizedClickTarget = normalizeActionTarget(record.clickTarget) ?? 'app'
  const clickTarget = actionTargetAllowedForKind(kind, normalizedClickTarget) ? normalizedClickTarget : 'app'
  // Drop retired close buttons from persisted legacy templates without invalidating the remaining customization.
  const actions = Array.isArray(record.actions)
    ? record.actions
        .filter(action => !action || typeof action !== 'object' || (action as Record<string, unknown>).target !== 'close')
        .map(action => parseAction(kind, action))
    : []

  if (!title || title.length > 140 || !body || body.length > 300 || source.length > 80 || actions.length > 2) {
    throw new Error('Contenu de notification invalide')
  }

  const allowedVariables = TEMPLATE_VARIABLES[kind]

  for (const field of [source, title, body]) {
    for (const variable of getTemplateVariables(field)) {
      if (!allowedVariables.has(variable)) {
        throw new Error(`Variable de notification inconnue : {${variable}}`)
      }
    }
  }

  return { source, title, body, requireInteraction, clickTarget, actions }
}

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
    sessionReminder: record.sessionReminder === undefined
      ? cloneTemplates(DEFAULT_NOTIFICATION_TEMPLATES).sessionReminder
      : parseTemplate('sessionReminder', record.sessionReminder),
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

// Remove separators left behind by optional empty placeholders on one rendered line.
const cleanRenderedLine = (value: string) => value
  .replace(/[\t ]+/g, ' ')
  .replace(/(?:\s*·\s*){2,}/g, ' · ')
  .replace(/^\s*[·:–-]+\s*/, '')
  .replace(/\s*[·:–-]+\s*$/, '')
  .replace(/\s+([,:;.])/g, '$1')
  .trim()

// Preserve administrator-authored line breaks while cleaning each individual notification line.
const cleanRenderedText = (value: string) => value
  .replace(/\r\n?/g, '\n')
  .split('\n')
  .map(cleanRenderedLine)
  .join('\n')
  .replace(/^\n+|\n+$/g, '')

// Render one customizable field from a bounded placeholder dictionary.
export const renderNotificationText = (template: string, variables: Record<string, string>) => cleanRenderedText(
  template.replace(/\{([a-zA-Z0-9_]+)\}/g, (_, variable: string) => variables[variable] ?? '')
)
