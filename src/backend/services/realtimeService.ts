export interface RealtimeEvent {
  type: 'planning-updated' | 'planning-sync-state' | 'background-tasks-updated' | 'stats-updated' | 'locations-updated' | 'affiliation-updated' | 'settings-updated' | 'feedback-updated' | 'notification-history-updated'
  locationId?: number
  userId?: number
  syncedAt?: string
  syncRunning?: boolean
  feedbackId?: number
}

type RealtimeListener = (event: RealtimeEvent) => void

// Keep a lightweight in-process event bus for Server-Sent Events without introducing WebSockets or Redis.
class RealtimeService {
  private readonly listeners = new Set<RealtimeListener>()

  // Subscribe one connected browser and return its cleanup callback.
  subscribe(listener: RealtimeListener) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  // Broadcast only non-sensitive cache/UI invalidation metadata to connected authenticated browsers.
  publish(event: RealtimeEvent) {
    for (const listener of this.listeners) {
      try {
        listener(event)
      } catch {
        // One disconnected client must never break application synchronization.
      }
    }
  }
}

export const realtimeService = new RealtimeService()
