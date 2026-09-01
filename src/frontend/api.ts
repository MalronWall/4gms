import {
  SERVICE_COMMUNICATION_FALLBACK,
  SERVICE_COMMUNICATION_MESSAGE,
  buildServiceCommunicationMessage,
  clearServiceCommunicationAlertAfterSuccess,
  setServiceCommunicationAdminDebugMode,
  showServiceCommunicationAlert
} from './alerts'

export { SERVICE_COMMUNICATION_FALLBACK, SERVICE_COMMUNICATION_MESSAGE } from './alerts'

export class ApiError extends Error {
  status: number
  data: Record<string, unknown>
  developerMessage: string

  constructor(status: number, message: string, data: Record<string, unknown> = {}, developerMessage = '') {
    super(message)
    this.status = status
    this.data = data
    this.developerMessage = developerMessage
  }
}

let apiAdminDebugMode = false

// Enable sanitized developer details only for an administrator account context.
export const setApiAdminDebugMode = (enabled: boolean) => {
  apiAdminDebugMode = enabled
  setServiceCommunicationAdminDebugMode(enabled)
}

const appendAdminDeveloperMessage = (message: string, developerMessage: string) => {
  const detail = developerMessage.trim()
  return apiAdminDebugMode && detail ? `${message}\nDétail développeur : ${detail}` : message
}

// Translate transport and HTTP failures into concise French messages that always expose a debuggable HTTP code.
const buildUserFacingApiMessage = (status: number, rawMessage?: string) => {
  const trimmed = rawMessage?.trim() || ''
  const normalized = trimmed.toLowerCase()
  const genericByStatus: Record<number, string> = {
    400: 'La demande envoyée est invalide',
    401: 'Ta connexion a expiré ou doit être renouvelée',
    403: 'Tu n’as pas les droits nécessaires pour cette action',
    404: 'La donnée demandée est introuvable',
    409: 'Cette action n’est pas possible dans l’état actuel',
    429: 'Trop de demandes ont été envoyées, réessaie dans un instant',
    500: 'Le serveur 4GMs a rencontré une erreur',
    502: `${SERVICE_COMMUNICATION_MESSAGE}\n${SERVICE_COMMUNICATION_FALLBACK}`,
    503: `${SERVICE_COMMUNICATION_MESSAGE}\n${SERVICE_COMMUNICATION_FALLBACK}`,
    504: `${SERVICE_COMMUNICATION_MESSAGE}\n${SERVICE_COMMUNICATION_FALLBACK}`
  }
  const looksTechnicalEnglish = /failed to fetch|networkerror|network error|fetch failed|load failed|request failed|connection failed|connection refused|\bfailed\b|\bfailure\b|\berror\b|internal server error|bad gateway|service unavailable|gateway timeout|unauthorized|forbidden|not found|bad request|too many requests|request aborted|socket|econn|timeout|unexpected token/.test(normalized)
  const base = looksTechnicalEnglish || !trimmed
    ? genericByStatus[status] || 'Une erreur est survenue'
    : trimmed

  return `${base.replace(/\s*\(?(?:code\s+)?http\s*\d{3}\)?\s*$/i, '').trim()} (code HTTP ${status})`
}

// Infer the most useful HTTP status from a non-API exception before presenting it to the user.
const inferHttpStatusFromError = (error: Error, fallbackStatus: number) => {
  const explicitStatus = error.message.match(/(?:code\s+)?http\s*[:=-]?\s*(\d{3})/i)?.[1]
  const parsedStatus = explicitStatus ? Number.parseInt(explicitStatus, 10) : 0

  if (parsedStatus >= 400 && parsedStatus <= 599) {
    return parsedStatus
  }

  const normalized = `${error.name} ${error.message}`.toLowerCase()

  if (/abort|timeout|timed out/.test(normalized)) {
    return 504
  }

  if (/failed to fetch|fetch failed|networkerror|network error|load failed|econn|socket/.test(normalized)) {
    return 503
  }

  return fallbackStatus
}

// Identify failures that prevent 4GMs from reliably reaching its backend or the remote 4escape service.
export const getServiceCommunicationErrorStatus = (error: unknown) => {
  const status = error instanceof ApiError
    ? error.status
    : error instanceof Error
      ? inferHttpStatusFromError(error, 503)
      : 503

  return status === 502 || status === 503 || status === 504 ? status : null
}

// Build the prominent fallback message used when users should temporarily return to 4escape.
export const getServiceCommunicationErrorMessage = (error: unknown) => {
  const status = error instanceof ApiError
    ? error.status
    : error instanceof Error
      ? inferHttpStatusFromError(error, 503)
      : 503

  return buildServiceCommunicationMessage(status)
}

// Return a user-facing French error for catches that may also receive non-API exceptions.
export const getApiErrorMessage = (error: unknown, fallback: string, fallbackStatus = 500) => {
  if (error instanceof ApiError) {
    return appendAdminDeveloperMessage(error.message, error.developerMessage || `HTTP ${error.status}`)
  }

  if (error instanceof Error) {
    const status = inferHttpStatusFromError(error, fallbackStatus)
    return appendAdminDeveloperMessage(
      buildUserFacingApiMessage(status, error.message || fallback),
      `${error.name}: ${error.message || fallback}`
    )
  }

  return appendAdminDeveloperMessage(buildUserFacingApiMessage(fallbackStatus, fallback), 'Erreur inconnue')
}

// Format a known status with the same user-facing and administrator diagnostic contract as API errors.
export const getStatusErrorMessage = (status: number, message: string, developerMessage = message) => appendAdminDeveloperMessage(
  buildUserFacingApiMessage(status, message),
  developerMessage
)

// Format local form validation failures as HTTP 400 diagnostics.
export const getValidationErrorMessage = (message: string, developerMessage = message) => getStatusErrorMessage(400, message, `Validation: ${developerMessage}`)

const pendingButtonRequests = new WeakMap<HTMLButtonElement, number>()
let currentActionButton: HTMLButtonElement | null = null
let apiActivitySequence = 0

// Track only the button from the click currently being dispatched, including mobile browsers that do not focus tapped buttons.
if (typeof document !== 'undefined') {
  document.addEventListener('click', event => {
    const target = event.target
    const button = target instanceof Element ? target.closest('button') : null

    if (!(button instanceof HTMLButtonElement) || button.disabled) {
      return
    }

    currentActionButton = button
    queueMicrotask(() => {
      if (currentActionButton === button) {
        currentActionButton = null
      }
    })
  }, true)
}

// Mark the currently activated button as busy for the duration of one API call.
const beginActiveButtonLoading = () => {
  if (typeof document === 'undefined') {
    return null
  }

  const active = currentActionButton

  if (!active || active.disabled) {
    return null
  }

  const currentCount = pendingButtonRequests.get(active) ?? 0
  pendingButtonRequests.set(active, currentCount + 1)
  active.classList.add('api-button-loading')
  active.disabled = true
  return active
}

// Restore a button only after every API call started from it has finished.
const endActiveButtonLoading = (button: HTMLButtonElement | null) => {
  if (!button) {
    return
  }

  const remaining = Math.max(0, (pendingButtonRequests.get(button) ?? 1) - 1)

  if (remaining > 0) {
    pendingButtonRequests.set(button, remaining)
    return
  }

  pendingButtonRequests.delete(button)
  button.classList.remove('api-button-loading')
  button.disabled = false
}

// Send a same-origin request to the 4GMs backend and normalize API errors.
export const apiRequest = async <T>(path: string, options: RequestInit = {}): Promise<T> => {
  const requestStartedSequence = ++apiActivitySequence
  const activeButton = beginActiveButtonLoading()
  const headers = new Headers(options.headers)
  const bodyIsFormData = typeof FormData !== 'undefined' && options.body instanceof FormData

  if (options.body && !bodyIsFormData && !headers.has('content-type')) {
    headers.set('content-type', 'application/json')
  }

  try {
    let response: Response

    try {
      response = await fetch(path, {
        ...options,
        headers,
        credentials: 'same-origin'
      })
    } catch (error) {
      const isTimeout = error instanceof DOMException && (error.name === 'AbortError' || error.name === 'TimeoutError')
      const status = isTimeout ? 504 : 503
      const failureSequence = ++apiActivitySequence
      const detail = error instanceof Error ? `${error.name}: ${error.message}` : 'Erreur réseau inconnue'
      showServiceCommunicationAlert(status, 'backend', path, failureSequence, `${options.method || 'GET'} ${path} — ${detail}`)
      throw new ApiError(status, buildServiceCommunicationMessage(status), {}, `${options.method || 'GET'} ${path} — ${detail}`)
    }

    let payload: unknown = null

    try {
      payload = await response.json()
    } catch {
      payload = null
    }

    if (!response.ok) {
      const data = payload && typeof payload === 'object' ? payload as Record<string, unknown> : {}
      const rawMessage = typeof data.message === 'string' ? data.message : ''
      const isCommunicationFailure = response.status === 502 || response.status === 503 || response.status === 504 || (response.status >= 500 && payload === null)

      if (isCommunicationFailure) {
        const failureSequence = ++apiActivitySequence
        const scope = payload === null ? 'backend' : 'remote'
        const developerMessage = typeof data.developerMessage === 'string' && data.developerMessage.trim()
          ? data.developerMessage.trim()
          : `${options.method || 'GET'} ${path} — ${rawMessage || response.statusText || 'réponse sans détail'}`
        showServiceCommunicationAlert(response.status, scope, path, failureSequence, `${options.method || 'GET'} ${path} — ${rawMessage || response.statusText || 'réponse sans détail'}`)
        throw new ApiError(response.status, buildServiceCommunicationMessage(response.status), data, developerMessage)
      }

      clearServiceCommunicationAlertAfterSuccess(path, requestStartedSequence)
      const developerMessage = typeof data.developerMessage === 'string' && data.developerMessage.trim()
        ? data.developerMessage.trim()
        : `${options.method || 'GET'} ${path} — ${rawMessage || response.statusText || 'réponse sans détail'}`
      throw new ApiError(response.status, buildUserFacingApiMessage(response.status, rawMessage), data, developerMessage)
    }

    clearServiceCommunicationAlertAfterSuccess(path, requestStartedSequence)
    return payload as T
  } finally {
    endActiveButtonLoading(activeButton)
  }
}
