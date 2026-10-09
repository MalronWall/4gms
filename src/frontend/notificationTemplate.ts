interface NotificationConditionFrame {
  parentActive: boolean
  branchMatched: boolean
  active: boolean
  hasElse: boolean
}

const CONDITION_DIRECTIVE = /\{\{([\s\S]*?)\}\}/g

type NotificationConditionTokenType = 'identifier' | 'operator' | 'string' | 'and' | 'or' | 'leftParenthesis' | 'rightParenthesis'

interface NotificationConditionToken {
  type: NotificationConditionTokenType
  value: string
}

type NotificationConditionExpression =
  | { type: 'comparison'; variable: string; operator: '==' | '!='; expected: string }
  | { type: 'logical'; operator: 'and' | 'or'; left: NotificationConditionExpression; right: NotificationConditionExpression }

// Split one condition into the same safe token set accepted by the backend.
const tokenizeCondition = (expression: string) => {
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
const parseConditionExpression = (source: string): NotificationConditionExpression => {
  const tokens = tokenizeCondition(source)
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

// Evaluate every branch so unknown variables remain visible even when boolean evaluation could short-circuit.
const evaluateCondition = (
  expression: NotificationConditionExpression,
  variables: Record<string, string>,
  conditionalVariables: Set<string>
): boolean => {
  if (expression.type === 'comparison') {
    conditionalVariables.add(expression.variable)
    const equals = (variables[expression.variable] ?? '') === expression.expected
    return expression.operator === '==' ? equals : !equals
  }

  const left = evaluateCondition(expression.left, variables, conditionalVariables)
  const right = evaluateCondition(expression.right, variables, conditionalVariables)
  return expression.operator === 'and' ? left && right : left || right
}

// Evaluate the same bounded if/elsif/else syntax as the backend so the preview stays truthful while editing.
const renderConditions = (template: string, variables: Record<string, string>) => {
  const frames: NotificationConditionFrame[] = []
  const conditionalVariables = new Set<string>()
  let output = ''
  let cursor = 0
  let match: RegExpExecArray | null
  const isActive = () => frames.length === 0 || frames[frames.length - 1]?.active === true

  CONDITION_DIRECTIVE.lastIndex = 0
  while ((match = CONDITION_DIRECTIVE.exec(template)) !== null) {
    if (isActive()) output += template.slice(cursor, match.index)
    const directive = (match[1] || '').trim()

    const conditionalInstruction = directive.match(/^(if|elsif)\b([\s\S]*)$/)
    if (conditionalInstruction) {
      const instruction = conditionalInstruction[1]
      const expression = parseConditionExpression((conditionalInstruction[2] || '').trim())
      const conditionMatches = evaluateCondition(expression, variables, conditionalVariables)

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

const cleanRenderedLine = (value: string) => value
  .replace(/[\t ]+/g, ' ')
  .replace(/(?:\s*·\s*){2,}/g, ' · ')
  .replace(/^\s*[·:–-]+\s*/, '')
  .replace(/\s*[·:–-]+\s*$/, '')
  .replace(/\s+([,:;.])/g, '$1')
  .trim()

const cleanRenderedText = (value: string) => value
  .replace(/\r\n?/g, '\n')
  .replace(/·(?=\s*\n)/g, '\uE000')
  .split('\n')
  .map(cleanRenderedLine)
  .join('\n')
  .replace(/\uE000/g, '·')
  .replace(/^\n+|\n+$/g, '')

// Render one live preview and reject unknown placeholders or malformed conditions immediately.
export const renderNotificationTemplateText = (
  template: string,
  variables: Record<string, string>,
  allowedVariables: string[]
) => {
  const conditioned = renderConditions(template, variables)
  const allowed = new Set(allowedVariables)
  const plainTemplate = template.replace(CONDITION_DIRECTIVE, '')
  const referenced = [
    ...[...plainTemplate.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map(match => match[1] || ''),
    ...conditioned.conditionalVariables
  ]
  const unknown = referenced.find(variable => variable && !allowed.has(variable))
  if (unknown) throw new Error(`Variable inconnue : {${unknown}}`)

  return cleanRenderedText(conditioned.text.replace(
    /\{([a-zA-Z0-9_]+)\}/g,
    (_, variable: string) => variables[variable] ?? ''
  ))
}
