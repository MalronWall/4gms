import type { SessionReminderPreference, SessionReminderTarget } from '../types.js'

export const MAX_SESSION_REMINDERS_PER_TARGET = 3
export const DEFAULT_SESSION_REMINDER_LEAD_MINUTES = 120

const SESSION_REMINDER_TARGETS = new Set<SessionReminderTarget>(['on_call', 'booked'])

// Validate the complete reminder list so persisted rules stay bounded and unambiguous.
export const parseSessionReminderPreferences = (value: unknown): SessionReminderPreference[] => {
  if (!Array.isArray(value)) {
    throw new Error('Configuration des rappels de session invalide')
  }

  const reminders = value.map(entry => {
    if (!entry || typeof entry !== 'object') {
      throw new Error('Configuration des rappels de session invalide')
    }

    const record = entry as Record<string, unknown>
    const target = typeof record.target === 'string' && SESSION_REMINDER_TARGETS.has(record.target as SessionReminderTarget)
      ? record.target as SessionReminderTarget
      : null
    const leadMinutes = record.leadMinutes

    if (!target || !Number.isInteger(leadMinutes) || (leadMinutes as number) < 1 || (leadMinutes as number) > 1439) {
      throw new Error('Chaque rappel doit avoir un délai compris entre 00:01 et 23:59')
    }

    return { target, leadMinutes: leadMinutes as number }
  })

  for (const target of SESSION_REMINDER_TARGETS) {
    if (reminders.filter(reminder => reminder.target === target).length > MAX_SESSION_REMINDERS_PER_TARGET) {
      throw new Error(`Tu peux configurer au maximum ${MAX_SESSION_REMINDERS_PER_TARGET} rappels par section`)
    }
  }

  const uniqueRules = new Set(reminders.map(reminder => `${reminder.target}:${reminder.leadMinutes}`))
  if (uniqueRules.size !== reminders.length) {
    throw new Error('Deux rappels identiques ne peuvent pas être configurés dans la même section')
  }

  return reminders
}

// Read stored JSON defensively; invalid legacy content must never enable unexpected notifications.
export const readSessionReminderPreferences = (value: string | null | undefined) => {
  if (!value) return []

  try {
    return parseSessionReminderPreferences(JSON.parse(value) as unknown)
  } catch {
    return []
  }
}
