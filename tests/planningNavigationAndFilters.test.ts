import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import { buildBookingLauncher } from '../src/backend/routes/planning.js'
import {
  formatPlanningCronCadence,
  formatPlanningSyncCadence,
  isPlanningSessionPast,
  resolvePlanningFocusItem
} from '../src/frontend/planningPresentation.js'
import type { AdminOtherSyncSchedule, PlanningItem } from '../src/frontend/types.js'

const read = (path: string) => readFileSync(path, 'utf8')

const item = (overrides: Partial<PlanningItem> = {}): PlanningItem => ({
  id: 'slot-1',
  cacheKey: 'slot:slot-1',
  start: '2026-08-25 10:00:00',
  end: '2026-08-25 11:00:00',
  roomId: 'room-1',
  roomName: 'Salle test',
  gmExternalIds: ['gm-1'],
  isBooked: true,
  playerCount: 4,
  teamCount: null,
  customerName: 'Client',
  paymentStatus: 'paid',
  remainingDue: 0,
  amountPaid: 100,
  amountTotal: 100,
  bookingId: 'booking-stable',
  bookingReference: null,
  bookingSource: null,
  ...overrides
})

const cronSchedule = (cron: string): AdminOtherSyncSchedule => ({
  unit: 'cron',
  every: 1,
  dayOfMonth: 1,
  weekday: 'mon',
  time: '06:00',
  cron
})

describe('Planning navigation, focus and visibility', () => {
  it('compares explicit end times against the APP_TIMEZONE wall clock at the exact boundary', () => {
    expect(isPlanningSessionPast('2026-08-25 11:00:00', '2026-08-25 10:59:59')).toBe(false)
    expect(isPlanningSessionPast('2026-08-25T11:00:00', '2026-08-25 11:00:00')).toBe(true)
    expect(isPlanningSessionPast('2026-08-26 00:20:00', '2026-08-26 00:21:00')).toBe(true)
    expect(isPlanningSessionPast(null, '2026-08-25 12:00:00')).toBe(false)
    expect(isPlanningSessionPast('invalid', '2026-08-25 12:00:00')).toBe(false)
  })

  it('falls back from a stale cache key to the stable booking id', () => {
    const moved = item({ cacheKey: 'slot:new-slot', start: '2026-08-25 12:00:00' })
    const freed = item({ cacheKey: 'slot:free', bookingId: null, isBooked: false, start: '2026-08-25 14:00:00' })
    expect(resolvePlanningFocusItem([moved], 'slot:old-slot', 'booking-stable')).toBe(moved)
    expect(resolvePlanningFocusItem([moved], 'slot:new-slot', '')).toBe(moved)
    expect(resolvePlanningFocusItem([moved], 'slot:missing', 'booking-missing')).toBeNull()
    expect(resolvePlanningFocusItem([freed], 'slot:old', 'booking-old', freed.start, 'room-1', 'Salle test')).toBe(freed)
  })

  it('opens every personal 4escape launcher in the current history and returns through a bounded tab', () => {
    const planning = read('src/frontend/views/PlanningView.vue')
    const stats = read('src/frontend/views/StatsView.vue')
    const route = read('src/backend/routes/planning.ts')

    expect(planning).not.toContain('target="_blank"')
    expect(stats).not.toContain('target="_blank"')
    expect(planning).toContain('?returnTab=planning')
    expect(stats).toContain('?returnTab=stats')
    expect(route).toContain("value === 'stats' ? 'stats' : 'planning'")
    expect(route).toContain("const markerKey = '4gms-launcher:' + location.pathname + ':' + launcherReturnTab")
    expect(route).toContain("markerSubmitted = sessionStorage.getItem(markerKey) === 'submitted'")
    expect(route).toContain("sessionStorage.setItem(markerKey, 'submitted')")
    expect(route).toContain("navigationEntry?.type === 'back_forward'")
    expect(route).toContain('event.persisted')
    expect(route).not.toContain('randomUUID')
    expect(route).toContain("history.replaceState({ fourEscapeLauncher: true }, '', appReturnPath)")
    expect(route).toContain('history.back()')
    expect(route).toContain('location.replace(appReturnPath)')
  })

  it('submits again on a fresh click but returns to 4GMs after a non-BFCache history reload', () => {
    const html = buildBookingLauncher({
      baseUrl: 'https://escape.4escape.io',
      username: 'gm@example.com',
      password: 'secret',
      date: '2026-08-25',
      appReturnPath: '/?tab=planning&locationId=7'
    })
    const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1]
    expect(script).toBeTruthy()

    const storage = new Map<string, string>([[
      '4gms-launcher:/api/planning/locations/7/bookings/booking-1:planning',
      'submitted'
    ]])
    const runLauncher = (navigationType: 'navigate' | 'back_forward') => {
      const listeners: Record<string, (event: { persisted: boolean }) => void> = {}
      const submit = vi.fn()
      const back = vi.fn()
      const replaceState = vi.fn()
      const replace = vi.fn()
      const setTimeout = vi.fn(() => 1)
      const clearTimeout = vi.fn()
      const location = {
        pathname: '/api/planning/locations/7/bookings/booking-1',
        search: '?returnTab=planning',
        replace
      }
      const window = {
        addEventListener: (name: string, callback: (event: { persisted: boolean }) => void) => { listeners[name] = callback },
        setTimeout,
        clearTimeout
      }

      runInNewContext(script || '', {
        document: { getElementById: () => ({ submit }) },
        history: { length: 2, back, replaceState },
        location,
        performance: { getEntriesByType: () => [{ type: navigationType }] },
        sessionStorage: {
          getItem: (key: string) => storage.get(key) ?? null,
          setItem: (key: string, value: string) => storage.set(key, value),
          removeItem: (key: string) => storage.delete(key)
        },
        URLSearchParams,
        window
      })
      listeners.pageshow?.({ persisted: false })
      return { submit, back, replace, replaceState }
    }

    const freshClick = runLauncher('navigate')
    expect(freshClick.submit).toHaveBeenCalledOnce()
    expect(freshClick.back).not.toHaveBeenCalled()
    expect(freshClick.replaceState).toHaveBeenCalledWith(
      { fourEscapeLauncher: true },
      '',
      '/?tab=planning&locationId=7'
    )

    const historyReturn = runLauncher('back_forward')
    expect(historyReturn.submit).not.toHaveBeenCalled()
    expect(historyReturn.back).toHaveBeenCalledOnce()
    expect(historyReturn.replace).not.toHaveBeenCalled()
  })

  it('targets the exact rendered element and keeps mobile service-worker navigation resilient', () => {
    const planning = read('src/frontend/views/PlanningView.vue')
    const serviceWorker = read('public/sw.js')

    expect(planning).toContain("initialSearchParams.get('focusBookingId')")
    expect(planning).toContain("initialSearchParams.get('focusStart')")
    expect(planning).toContain("initialSearchParams.get('focusRoomId')")
    expect(planning).toContain('resolvePlanningFocusItem')
    expect(planning).toContain('createNotificationFocusTombstone')
    expect(planning).toContain('<div class="timeline-content" :data-planning-cache-key="item.cacheKey">')
    expect(planning).not.toContain('class="timeline-item" :data-planning-cache-key')
    expect(serviceWorker).toContain('if (navigated)')
    expect(serviceWorker).toContain('const opened = await self.clients.openWindow(targetUrl)')
    expect(serviceWorker.indexOf('client.focused')).toBeLessThan(serviceWorker.indexOf("client.visibilityState === 'visible'"))
  })

  it('combines the reserved and ended filters while preserving notification focus', () => {
    const planning = read('src/frontend/views/PlanningView.vue')

    expect(planning).toContain('Cacher passées')
    expect(planning).toContain('!hidePast.value || !isPlanningSessionPast(item.end, currentLocalTimestamp.value)')
    expect(planning).toContain('item.cacheKey === temporarilyVisibleFocusCacheKey.value')
    expect(planning).not.toContain('hidePast.value = false')
    expect(planning).not.toContain('reservedOnly.value = false')
    expect(planning).toContain('currentLocalTimestamp.value = entry.currentLocalTimestamp')
    expect(planning).toContain('hidePast: hidePast.value')
  })
})

describe('Planning synchronization wording', () => {
  it('translates only short and unambiguous CRON expressions', () => {
    expect(formatPlanningCronCadence('* * * * *')).toBe('MAJ chaque minute')
    expect(formatPlanningCronCadence('*/15 * * * *')).toBe('MAJ toutes les 15 min')
    expect(formatPlanningCronCadence('5 * * * *')).toBe('MAJ chaque heure à la minute 05')
    expect(formatPlanningCronCadence('0 */2 * * *')).toBe('MAJ toutes les 2 h')
    expect(formatPlanningCronCadence('0 6 * * *')).toBe('MAJ chaque jour à 06:00')
    expect(formatPlanningCronCadence('30 17 * * 1')).toBe('MAJ chaque lundi à 17:30')
    expect(formatPlanningCronCadence('15 7 12 * *')).toBe('MAJ le 12 de chaque mois à 07:15')
  })

  it('omits complex CRON syntax instead of exposing a generic or misleading label', () => {
    expect(formatPlanningCronCadence('0,30 6-18 * * 1-5')).toBe('')
    expect(formatPlanningCronCadence('0 6 * 1 *')).toBe('')
    expect(formatPlanningSyncCadence(cronSchedule('0,30 6-18 * * 1-5'))).toBe('')
    expect(formatPlanningSyncCadence(cronSchedule('0 6 * * mon'))).toBe('MAJ chaque lundi à 06:00')
  })
})
