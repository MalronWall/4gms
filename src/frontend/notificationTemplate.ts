interface NotificationConditionFrame {
  parentActive: boolean
  branchMatched: boolean
  active: boolean
  hasElse: boolean
}

const CONDITION_DIRECTIVE = /\{\{([\s\S]*?)\}\}/g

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

    if (directive === 'if' || directive.startsWith('if ') || directive === 'elsif' || directive.startsWith('elsif ')) {
      const condition = directive.match(/^(if|elsif)\s+([a-zA-Z][a-zA-Z0-9_]*)\s*(==|!=)\s*("(?:[^"\\]|\\.)*")$/)
      if (!condition) throw new Error('Condition invalide : utilise {{if variable == "valeur"}} ou {{elsif variable == "valeur"}}')
      const instruction = condition[1]
      const variable = condition[2] || ''
      let expected = ''
      try {
        expected = JSON.parse(condition[4] || '""') as string
      } catch {
        throw new Error('Valeur de condition invalide : entoure-la de guillemets doubles')
      }
      conditionalVariables.add(variable)
      const equals = (variables[variable] ?? '') === expected
      const conditionMatches = condition[3] === '==' ? equals : !equals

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
