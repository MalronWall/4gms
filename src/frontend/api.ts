export class ApiError extends Error {
  status: number
  data: Record<string, unknown>

  constructor(status: number, message: string, data: Record<string, unknown> = {}) {
    super(message)
    this.status = status
    this.data = data
  }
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
    const response = await fetch(path, {
      ...options,
      headers,
      credentials: 'same-origin'
    })

    let payload: unknown = null

    try {
      payload = await response.json()
    } catch {
      payload = null
    }

    if (!response.ok) {
      const data = payload && typeof payload === 'object' ? payload as Record<string, unknown> : {}
      const message = typeof data.message === 'string' ? data.message : `Erreur HTTP ${response.status}`
      throw new ApiError(response.status, message, data)
    }

    return payload as T
  } finally {
    endActiveButtonLoading(activeButton)
  }
}
