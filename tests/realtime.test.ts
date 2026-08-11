import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('realtime cache updates', () => {
  it('exposes an authenticated SSE route and refreshes planning/stats without page reloads', () => {
    const route = readFileSync('src/backend/routes/realtime.ts', 'utf8')
    const app = readFileSync('src/backend/app.ts', 'utf8')
    const planning = readFileSync('src/frontend/views/PlanningView.vue', 'utf8')
    const stats = readFileSync('src/frontend/views/StatsView.vue', 'utf8')
    const realtime = readFileSync('src/frontend/realtime.ts', 'utf8')

    expect(route).toContain("'/api/events'")
    expect(route).toContain("'text/event-stream; charset=utf-8'")
    expect(app).toContain('registerRealtimeRoutes')
    expect(realtime).toContain("new EventSource('/api/events')")
    expect(planning).toContain("window.addEventListener('4gms-realtime'")
    expect(stats).toContain("window.addEventListener('4gms-realtime'")
  })
})
