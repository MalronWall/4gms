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

// Hide the current outage until communication succeeds again, preventing background retries from reopening it immediately.
export const dismissServiceCommunicationAlert = () => {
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
  failureSequence: number
) => {
  serviceCommunicationState = { scope, path, failureSequence }

  if (!serviceCommunicationDismissed) {
    globalServiceCommunicationAlert.value = buildServiceCommunicationMessage(status)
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
  globalServiceCommunicationAlert.value = ''
}

// Prevent local view alerts from duplicating the global service communication fallback.
export const isServiceCommunicationMessage = (message: string) => message.startsWith(SERVICE_COMMUNICATION_MESSAGE)
