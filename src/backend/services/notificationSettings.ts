import { getSetting, setSetting, type AppDatabase } from '../lib/database.js'

export type NotificationTemplateKind =
  | 'planningReservation'
  | 'planningClosure'
  | 'planningAssignment'
  | 'sessionReminder'
  | 'gmAlert'
  | 'gmArrival'
  | 'feedback'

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
const COMMON_VARIABLES = new Set(['etablissement'])
const TEMPLATE_VARIABLES: Record<NotificationTemplateKind, Set<string>> = {
  planningReservation: new Set([...COMMON_VARIABLES, 'date', 'relative_date', 'statut', 'statut_precedent', 'heure', 'salle', 'client', 'reference', 'nb_joueurs']),
  planningClosure: new Set([...COMMON_VARIABLES, 'date', 'relative_date', 'statut', 'statut_precedent', 'heure', 'salle']),
  planningAssignment: new Set([...COMMON_VARIABLES, 'date', 'relative_date', 'statut', 'heure', 'salle', 'client', 'reference', 'nb_joueurs', 'type_attribution']),
  sessionReminder: new Set([...COMMON_VARIABLES, 'jour', 'date', 'relative_date', 'heure', 'salle', 'client', 'reference', 'nb_joueurs', 'delai', 'type_rappel', 'statut']),
  gmAlert: new Set([...COMMON_VARIABLES, 'type', 'salle', 'gm', 'message']),
  gmArrival: new Set([...COMMON_VARIABLES, 'type', 'salle', 'gm', 'message']),
  feedback: new Set(['email', 'date', 'relative_date', 'message'])
}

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

interface NotificationConditionFrame {
  parentActive: boolean
  branchMatched: boolean
  active: boolean
  hasElse: boolean
}

const NOTIFICATION_CONDITION_DIRECTIVE = /\{\{([\s\S]*?)\}\}/g

type NotificationConditionTokenType = 'identifier' | 'operator' | 'string' | 'and' | 'or' | 'leftParenthesis' | 'rightParenthesis'

interface NotificationConditionToken {
  type: NotificationConditionTokenType
  value: string
}

type NotificationConditionExpression =
  | { type: 'comparison'; variable: string; operator: '==' | '!='; expected: string }
  | { type: 'logical'; operator: 'and' | 'or'; left: NotificationConditionExpression; right: NotificationConditionExpression }

// Split one condition into a deliberately small set of safe tokens.
const tokenizeNotificationCondition = (expression: string) => {
  const tokens: NotificationConditionToken[] = []
  let cursor = 0

  while (cursor < expression.length) {
    const character = expression[cursor] || ''
    if (/\s/.test(character)) {
      cursor += 1
      continue
    }

    if (character === '(' || character === ')') {
      tokens.push({
        type: character === '(' ? 'leftParenthesis' : 'rightParenthesis',
        value: character
      })
      cursor += 1
      continue
    }

    const operator = expression.slice(cursor, cursor + 2)
    if (operator === '==' || operator === '!=') {
      tokens.push({ type: 'operator', value: operator })
      cursor += 2
      continue
    }

    if (character === '"') {
      let closingQuote = -1
      let escaped = false
      for (let index = cursor + 1; index < expression.length; index += 1) {
        const candidate = expression[index] || ''
        if (escaped) {
          escaped = false
        } else if (candidate === '\\') {
          escaped = true
        } else if (candidate === '"') {
          closingQuote = index
          break
        }
      }
      if (closingQuote < 0) throw new Error('Condition invalide : guillemet double fermant manquant')

      const serialized = expression.slice(cursor, closingQuote + 1)
      try {
        const value = JSON.parse(serialized) as unknown
        if (typeof value !== 'string') throw new Error('invalid string')
        tokens.push({ type: 'string', value })
      } catch {
        throw new Error('Condition invalide : valeur entre guillemets doubles incorrecte')
      }
      cursor = closingQuote + 1
      continue
    }

    const identifier = expression.slice(cursor).match(/^[a-zA-Z][a-zA-Z0-9_]*/)?.[0]
    if (identifier) {
      const keyword = identifier.toUpperCase()
      tokens.push({
        type: keyword === 'AND' ? 'and' : keyword === 'OR' ? 'or' : 'identifier',
        value: identifier
      })
      cursor += identifier.length
      continue
    }

    throw new Error(`Condition invalide : caractère « ${character} » inattendu`)
  }

  return tokens
}

// Apply the usual AND-before-OR precedence while parentheses can override any grouping.
const parseNotificationConditionExpression = (source: string): NotificationConditionExpression => {
  const tokens = tokenizeNotificationCondition(source)
  let cursor = 0
  const current = () => tokens[cursor]

  const parsePrimary = (): NotificationConditionExpression => {
    const token = current()
    if (token?.type === 'leftParenthesis') {
      cursor += 1
      const expression = parseOr()
      if (current()?.type !== 'rightParenthesis') {
        throw new Error('Condition invalide : parenthèse fermante manquante')
      }
      cursor += 1
      return expression
    }

    if (token?.type !== 'identifier') {
      throw new Error('Condition invalide : comparaison ou groupe entre parenthèses attendu')
    }
    cursor += 1

    const operator = current()
    if (operator?.type !== 'operator') {
      throw new Error(`Condition invalide : ajoute == ou != après ${token.value}`)
    }
    cursor += 1

    const expected = current()
    if (expected?.type !== 'string') {
      throw new Error('Condition invalide : entoure la valeur comparée de guillemets doubles')
    }
    cursor += 1

    return {
      type: 'comparison',
      variable: token.value,
      operator: operator.value as '==' | '!=',
      expected: expected.value
    }
  }

  const parseAnd = (): NotificationConditionExpression => {
    let expression = parsePrimary()
    while (current()?.type === 'and') {
      cursor += 1
      expression = { type: 'logical', operator: 'and', left: expression, right: parsePrimary() }
    }
    return expression
  }

  function parseOr(): NotificationConditionExpression {
    let expression = parseAnd()
    while (current()?.type === 'or') {
      cursor += 1
      expression = { type: 'logical', operator: 'or', left: expression, right: parseAnd() }
    }
    return expression
  }

  if (tokens.length === 0) throw new Error('Condition invalide : ajoute au moins une comparaison')
  const expression = parseOr()
  const remaining = current()
  if (remaining) {
    if (remaining.type === 'rightParenthesis') throw new Error('Condition invalide : parenthèse fermante sans parenthèse ouvrante')
    throw new Error(`Condition invalide près de « ${remaining.value} » : utilise AND ou OR entre deux comparaisons`)
  }
  return expression
}

// Evaluate every branch so variables remain validated even when boolean evaluation could short-circuit.
const evaluateNotificationCondition = (
  expression: NotificationConditionExpression,
  variables: Record<string, string>,
  conditionalVariables: Set<string>
): boolean => {
  if (expression.type === 'comparison') {
    conditionalVariables.add(expression.variable)
    const equals = (variables[expression.variable] ?? '') === expression.expected
    return expression.operator === '==' ? equals : !equals
  }

  const left = evaluateNotificationCondition(expression.left, variables, conditionalVariables)
  const right = evaluateNotificationCondition(expression.right, variables, conditionalVariables)
  return expression.operator === 'and' ? left && right : left || right
}

// Parse and evaluate the intentionally small mobile-friendly if/elsif/else language used by notification fields.
const renderNotificationConditions = (template: string, variables: Record<string, string>) => {
  const frames: NotificationConditionFrame[] = []
  const conditionalVariables = new Set<string>()
  let output = ''
  let cursor = 0
  let match: RegExpExecArray | null
  const isActive = () => frames.length === 0 || frames[frames.length - 1]?.active === true

  NOTIFICATION_CONDITION_DIRECTIVE.lastIndex = 0
  while ((match = NOTIFICATION_CONDITION_DIRECTIVE.exec(template)) !== null) {
    if (isActive()) output += template.slice(cursor, match.index)
    const directive = (match[1] || '').trim()

    const conditionalInstruction = directive.match(/^(if|elsif)\b([\s\S]*)$/)
    if (conditionalInstruction) {
      const instruction = conditionalInstruction[1]
      const expression = parseNotificationConditionExpression((conditionalInstruction[2] || '').trim())
      const conditionMatches = evaluateNotificationCondition(expression, variables, conditionalVariables)

      if (instruction === 'if') {
        const parentActive = isActive()
        frames.push({ parentActive, branchMatched: conditionMatches, active: parentActive && conditionMatches, hasElse: false })
      } else {
        const frame = frames[frames.length - 1]
        if (!frame) throw new Error('{{elsif ...}} doit suivre une condition {{if ...}}')
        if (frame.hasElse) throw new Error('{{elsif ...}} doit apparaître avant {{else}}')
        frame.active = frame.parentActive && !frame.branchMatched && conditionMatches
        frame.branchMatched = frame.branchMatched || conditionMatches
      }
    } else if (directive === 'else') {
      const frame = frames[frames.length - 1]
      if (!frame) throw new Error('{{else}} doit suivre une condition {{if ...}}')
      if (frame.hasElse) throw new Error('Une condition ne peut contenir qu’un seul {{else}}')
      frame.hasElse = true
      frame.active = frame.parentActive && !frame.branchMatched
    } else if (directive === '/if') {
      if (!frames.pop()) throw new Error('{{/if}} ne correspond à aucune condition ouverte')
    } else {
      throw new Error(`Instruction de condition inconnue : {{${directive}}}`)
    }

    cursor = match.index + match[0].length
  }

  if (frames.length > 0) throw new Error('Condition incomplète : ajoute {{/if}}')
  output += template.slice(cursor)
  return { text: output, conditionalVariables }
}

// Return every placeholder and conditional variable referenced by one template field.
const getTemplateVariables = (value: string) => {
  const conditional = renderNotificationConditions(value, {})
  const plainTemplate = value.replace(NOTIFICATION_CONDITION_DIRECTIVE, '')
  const placeholders = [...plainTemplate.matchAll(/\{([a-zA-Z0-9_]+)\}/g)]
    .map(match => match[1])
    .filter((variable): variable is string => Boolean(variable))
  return [...new Set([...placeholders, ...conditional.conditionalVariables])]
}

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

  const allowedVariables = TEMPLATE_VARIABLES[kind]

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

  return { source, title, body, requireInteraction, clickPath }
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
  fallback: string
) => {
  const targetMatch = targetTimestamp.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (!targetMatch || !Number.isFinite(now.getTime())) return fallback

  try {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(now).map(part => [part.type, part.value]))
    const targetDay = Date.UTC(Number(targetMatch[1]), Number(targetMatch[2]) - 1, Number(targetMatch[3]))
    const currentDay = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day))
    const dayDifference = Math.round((targetDay - currentDay) / 86_400_000)
    if (dayDifference === 0) return 'Aujourd’hui'
    if (dayDifference === 1) return 'Demain'
  } catch {
    return fallback
  }

  return fallback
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
  .replace(/·(?=\s*\n)/g, '\uE000')
  .split('\n')
  .map(cleanRenderedLine)
  .join('\n')
  .replace(/\uE000/g, '·')
  .replace(/^\n+|\n+$/g, '')

// Render one customizable field from a bounded placeholder dictionary.
export const renderNotificationText = (template: string, variables: Record<string, string>) => cleanRenderedText(
  renderNotificationConditions(template, variables).text
    .replace(/\{([a-zA-Z0-9_]+)\}/g, (_, variable: string) => variables[variable] ?? '')
)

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
