export type NotificationTemplateKind =
  | 'planningReservation'
  | 'planningClosure'
  | 'planningAssignment'
  | 'sessionReminder'
  | 'gmAlert'
  | 'gmArrival'
  | 'feedback'

const COMMON_VARIABLES = new Set(['etablissement'])
export const NOTIFICATION_TEMPLATE_VARIABLES: Record<NotificationTemplateKind, Set<string>> = {
  planningReservation: new Set([...COMMON_VARIABLES, 'date', 'relative_date', 'statut', 'statut_precedent', 'heure', 'salle', 'client', 'reference', 'nb_joueurs']),
  planningClosure: new Set([...COMMON_VARIABLES, 'date', 'relative_date', 'statut', 'statut_precedent', 'heure', 'salle']),
  planningAssignment: new Set([...COMMON_VARIABLES, 'date', 'relative_date', 'statut', 'heure', 'salle', 'client', 'reference', 'nb_joueurs', 'type_attribution']),
  sessionReminder: new Set([...COMMON_VARIABLES, 'jour', 'date', 'relative_date', 'heure', 'salle', 'client', 'reference', 'nb_joueurs', 'delai', 'type_rappel', 'statut']),
  gmAlert: new Set([...COMMON_VARIABLES, 'type', 'salle', 'gm', 'message']),
  gmArrival: new Set([...COMMON_VARIABLES, 'type', 'salle', 'gm', 'message']),
  feedback: new Set(['email', 'date', 'relative_date', 'message'])
}

interface NotificationConditionFrame {
  parentActive: boolean
  branchMatched: boolean
  active: boolean
  hasElse: boolean
}

const NOTIFICATION_CONDITION_DIRECTIVE = /\{\{((?:"(?:\\[\s\S]|[^"\\])*"|“[^”]*”|«[^»]*»|[^"“«])*?)\}\}/g
const UNTERMINATED_DIRECTIVE = /\{\{\s*(?:if|elsif|else|endif|\/if)\b/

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

    if (character === '"' || character === '“' || character === '«') {
      const closingCharacter = character === '“' ? '”' : character === '«' ? '»' : '"'
      let closingQuote = -1
      let escaped = false
      for (let index = cursor + 1; index < expression.length; index += 1) {
        const candidate = expression[index] || ''
        if (escaped) {
          escaped = false
        } else if (candidate === '\\' && character === '"') {
          escaped = true
        } else if (candidate === closingCharacter) {
          closingQuote = index
          break
        }
      }
      if (closingQuote < 0) throw new Error('Condition invalide : guillemet double fermant manquant')

      const serialized = expression.slice(cursor, closingQuote + 1)
      try {
        const value = character === '"'
          ? JSON.parse(serialized) as unknown
          : serialized.slice(1, -1).trim()
        if (typeof value !== 'string') throw new Error('invalid string')
        tokens.push({ type: 'string', value })
      } catch {
        throw new Error('Condition invalide : valeur entre guillemets doubles incorrecte')
      }
      cursor = closingQuote + 1
      continue
    }

    const wrappedIdentifier = expression.slice(cursor).match(/^\{([a-zA-Z][a-zA-Z0-9_]*)\}/)
    if (wrappedIdentifier?.[1]) {
      tokens.push({ type: 'identifier', value: wrappedIdentifier[1] })
      cursor += wrappedIdentifier[0].length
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
    } else if ((directive === 'endif' || directive === '/if')) {
      if (!frames.pop()) throw new Error('{{endif}} ne correspond à aucune condition ouverte')
    } else {
      throw new Error(`Instruction de condition inconnue : {{${directive}}}`)
    }

    cursor = match.index + match[0].length
  }

  if (UNTERMINATED_DIRECTIVE.test(template.replace(NOTIFICATION_CONDITION_DIRECTIVE, ''))) {
    throw new Error('Instruction de condition incomplète : ajoute }}')
  }
  if (frames.length > 0) throw new Error('Condition incomplète : ajoute {{endif}}')
  output += template.slice(cursor)
  return { text: output, conditionalVariables }
}

// Return every placeholder and conditional variable referenced by one template field.
export const getTemplateVariables = (value: string) => {
  const conditional = renderNotificationConditions(value, {})
  const plainTemplate = value.replace(NOTIFICATION_CONDITION_DIRECTIVE, '')
  const placeholders = [...plainTemplate.matchAll(/\{([a-zA-Z0-9_]+)\}/g)]
    .map(match => match[1])
    .filter((variable): variable is string => Boolean(variable))
  return [...new Set([...placeholders, ...conditional.conditionalVariables])]
}

// Canonicalize legacy closing directives without changing text inside condition values.
export const normalizeNotificationTemplate = (value: string) => value.replace(
  NOTIFICATION_CONDITION_DIRECTIVE,
  (match, directive: string) => directive.trim() === '/if' ? '{{endif}}' : match
)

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
