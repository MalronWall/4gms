import { ref } from 'vue'

export const SERVICE_COMMUNICATION_MESSAGE = '4GMs n’arrive pas à communiquer correctement avec le service distant'
export const SERVICE_COMMUNICATION_FALLBACK = 'Veuillez utiliser 4escape en attendant !'

export type ServiceCommunicationScope = 'backend' | 'remote'

interface ServiceCommunicationAlertState {
  scope: ServiceCommunicationScope
  path: string
  failureSequence: number
}

export const globalServiceCommunicationAlert = ref('')
let serviceCommunicationState: ServiceCommunicationAlertState | null = null
let serviceCommunicationDismissed = false
let serviceCommunicationAdminDebugMode = false
let serviceCommunicationDismissTimer: ReturnType<typeof setTimeout> | null = null

export const setServiceCommunicationAdminDebugMode = (enabled: boolean) => {
  serviceCommunicationAdminDebugMode = enabled
}

const clearServiceCommunicationDismissTimer = () => {
  if (serviceCommunicationDismissTimer !== null) {
    clearTimeout(serviceCommunicationDismissTimer)
    serviceCommunicationDismissTimer = null
  }
}

// Hide the current outage until communication succeeds again, preventing background retries from reopening it immediately.
export const dismissServiceCommunicationAlert = () => {
  clearServiceCommunicationDismissTimer()
  serviceCommunicationDismissed = true
  globalServiceCommunicationAlert.value = ''
}

// Build the shared fallback displayed whenever 4GMs can no longer rely on the backend or 4escape.
export const buildServiceCommunicationMessage = (status: number) => (
  `${SERVICE_COMMUNICATION_MESSAGE}\n${SERVICE_COMMUNICATION_FALLBACK} (code HTTP ${status})`
)

// Surface one deduplicated service communication alert above every application screen.
export const showServiceCommunicationAlert = (
  status: number,
  scope: ServiceCommunicationScope,
  path: string,
  failureSequence: number,
  developerMessage = ''
) => {
  serviceCommunicationState = { scope, path, failureSequence }

  if (!serviceCommunicationDismissed) {
    const wasHidden = !globalServiceCommunicationAlert.value
    const message = buildServiceCommunicationMessage(status)
    globalServiceCommunicationAlert.value = serviceCommunicationAdminDebugMode && developerMessage
      ? `${message}\nDétail développeur : ${developerMessage}`
      : message

    if (wasHidden) {
      clearServiceCommunicationDismissTimer()
      serviceCommunicationDismissTimer = setTimeout(dismissServiceCommunicationAlert, 5_000)
    }
  }
}

// Clear an outage only from a request that started after the failure, avoiding races with concurrent requests.
export const clearServiceCommunicationAlertAfterSuccess = (path: string, requestStartedSequence: number) => {
  if (!serviceCommunicationState || requestStartedSequence <= serviceCommunicationState.failureSequence) {
    return
  }

  if (serviceCommunicationState.scope === 'remote' && serviceCommunicationState.path !== path) {
    return
  }

  serviceCommunicationState = null
  serviceCommunicationDismissed = false
  clearServiceCommunicationDismissTimer()
  globalServiceCommunicationAlert.value = ''
}

// Prevent local view alerts from duplicating the global service communication fallback.
export const isServiceCommunicationMessage = (message: string) => message.startsWith(SERVICE_COMMUNICATION_MESSAGE)
