export class ApiError extends Error {
  status: number
  data: Record<string, unknown>

  constructor(status: number, message: string, data: Record<string, unknown> = {}) {
    super(message)
    this.status = status
    this.data = data
  }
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
    502: '4GMs n’arrive pas à communiquer correctement avec le service distant',
    503: 'Aucune connexion au serveur 4GMs',
    504: 'Le serveur a mis trop de temps à répondre'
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

// Return a user-facing French error for catches that may also receive non-API exceptions.
export const getApiErrorMessage = (error: unknown, fallback: string, fallbackStatus = 500) => {
  if (error instanceof ApiError) {
    return error.message
  }

  if (error instanceof Error) {
    const status = inferHttpStatusFromError(error, fallbackStatus)
    return buildUserFacingApiMessage(status, error.message || fallback)
  }

  return buildUserFacingApiMessage(fallbackStatus, fallback)
}

const pendingButtonRequests = new WeakMap<HTMLButtonElement, number>()
let currentActionButton: HTMLButtonElement | null = null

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
  const activeButton = beginActiveButtonLoading()
  const headers = new Headers(options.headers)

  if (options.body && !headers.has('content-type')) {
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
      throw new ApiError(status, buildUserFacingApiMessage(status, error instanceof Error ? error.message : ''), {})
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
      throw new ApiError(response.status, buildUserFacingApiMessage(response.status, rawMessage), data)
    }

    return payload as T
  } finally {
    endActiveButtonLoading(activeButton)
  }
}
