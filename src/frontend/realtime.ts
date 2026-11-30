interface RealtimeEventPayload {
  type: 'planning-updated' | 'planning-sync-state' | 'background-tasks-updated' | 'stats-updated' | 'locations-updated' | 'affiliation-updated' | 'settings-updated' | 'feedback-updated' | 'notification-history-updated'
  locationId?: number
  userId?: number
  syncedAt?: string
  syncRunning?: boolean
  feedbackId?: number
}

let eventSource: EventSource | null = null

// Start one cookie-authenticated SSE connection for the currently signed-in application shell.
export const startRealtimeUpdates = () => {
  if (eventSource || typeof EventSource === 'undefined') {
    return
  }

  eventSource = new EventSource('/api/events')
  eventSource.onopen = () => window.dispatchEvent(new Event('4gms-realtime-connected'))
  eventSource.onmessage = event => {
    try {
      const payload = JSON.parse(event.data) as RealtimeEventPayload
      window.dispatchEvent(new CustomEvent('4gms-realtime', { detail: payload }))

      if (payload.type === 'locations-updated') {
        window.dispatchEvent(new CustomEvent('4gms-locations-changed'))
      }
    } catch {
      // Ignore malformed SSE payloads and keep the stream alive.
    }
  }
}

// Close the SSE stream when the local account logs out or the application shell unmounts.
export const stopRealtimeUpdates = () => {
  eventSource?.close()
  eventSource = null
}
