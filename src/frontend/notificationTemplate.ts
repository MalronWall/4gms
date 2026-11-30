import { getTemplateVariables, renderNotificationText } from '../backend/lib/notificationTemplate'

// Validate preview fields with the same parser as the notification service.
export const renderNotificationTemplateText = (
  template: string,
  variables: Record<string, string>,
  allowedVariables: Iterable<string>
) => {
  const allowed = new Set(allowedVariables)
  const unknown = getTemplateVariables(template).find(variable => !allowed.has(variable))
  if (unknown) throw new Error(`Variable inconnue : {${unknown}}`)
  return renderNotificationText(template, variables)
}
