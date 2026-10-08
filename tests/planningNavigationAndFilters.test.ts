import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import { buildBookingLauncher } from '../src/backend/routes/planning.js'
import {
  estimatePlanningServerNowAtReceipt,
  formatPlanningCountdown,
  formatPlanningCronCadence,
  formatPlanningSyncCadence,
  getAnchoredPlanningNow,
  hasConfirmedPlanningReservationStatus,
  isPlanningSessionCurrent,
  isPlanningSessionPast,
  resolveNextOnCallPlanningItem,
  resolvePlanningCountdownDisplays,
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
  it('compares absolute end instants at the exact inclusive boundary', () => {
    expect(isPlanningSessionPast('2026-08-25T09:00:00.000Z', '2026-08-25T08:59:59.000Z')).toBe(false)
    expect(isPlanningSessionPast('2026-08-25T09:00:00.000Z', '2026-08-25T09:00:00.000Z')).toBe(false)
    expect(isPlanningSessionPast('2026-08-25T09:00:00.000Z', '2026-08-25T09:00:01.000Z')).toBe(true)
    expect(isPlanningSessionPast('2026-08-25T22:20:00.000Z', '2026-08-25T22:21:00.000Z')).toBe(true)
    expect(isPlanningSessionPast(null, '2026-08-25T10:00:00.000Z')).toBe(false)
    expect(isPlanningSessionPast('2026-08-25 11:00:00', '2026-08-25T10:00:00.000Z')).toBe(false)
  })

  it('marks a session current at both inclusive boundaries using absolute server instants', () => {
    expect(isPlanningSessionCurrent('2026-08-25T08:00:00.000Z', '2026-08-25T09:00:00.000Z', '2026-08-25T07:59:59.000Z')).toBe(false)
    expect(isPlanningSessionCurrent('2026-08-25T08:00:00.000Z', '2026-08-25T09:00:00.000Z', '2026-08-25T08:00:00.000Z')).toBe(true)
    expect(isPlanningSessionCurrent('2026-08-25T08:00:00.000Z', '2026-08-25T09:00:00.000Z', '2026-08-25T09:00:00.000Z')).toBe(true)
    expect(isPlanningSessionCurrent('2026-08-25T08:00:00.000Z', '2026-08-25T09:00:00.000Z', '2026-08-25T09:00:01.000Z')).toBe(false)
    expect(isPlanningSessionCurrent('2026-08-25T21:30:00.000Z', '2026-08-25T22:30:00.000Z', '2026-08-25T22:00:00.000Z')).toBe(true)
    expect(isPlanningSessionCurrent('2026-10-25T00:30:00.000Z', '2026-10-25T02:30:00.000Z', '2026-10-25T01:30:00.000Z')).toBe(true)
    expect(isPlanningSessionCurrent('2026-08-25T08:00:00.000Z', null, '2026-08-25T08:30:00.000Z')).toBe(false)
    expect(isPlanningSessionCurrent('invalid', '2026-08-25T09:00:00.000Z', '2026-08-25T08:30:00.000Z')).toBe(false)
    expect(isPlanningSessionCurrent('2026-08-25 10:00:00', '2026-08-25T09:00:00.000Z', '2026-08-25T08:30:00.000Z')).toBe(false)
  })

  it('keeps the authoritative server clock moving when schedule refreshes are delayed or offline', () => {
    const serverInstant = '2026-08-25T08:00:00.000Z'
    expect(getAnchoredPlanningNow(serverInstant, 1_000, 61_000)).toBe(Date.parse(serverInstant) + 60_000)
    expect(getAnchoredPlanningNow('invalid', 1_000, 61_000)).toBeNull()
    expect(getAnchoredPlanningNow(serverInstant, Number.NaN, 61_000)).toBeNull()
  })

  it('formats client-side launch and remaining timers with stable minute and second widths', () => {
    const now = '2026-08-25T08:00:00.000Z'
    expect(formatPlanningCountdown(now, now)).toBe('0h00m00s')
    expect(formatPlanningCountdown('2026-08-25T09:02:03.000Z', now)).toBe('1h02m03s')
    expect(formatPlanningCountdown('2026-08-25T08:00:00.001Z', now)).toBe('0h00m01s')
    expect(formatPlanningCountdown('2026-08-25T07:59:59.000Z', now)).toBe('0h00m00s')
    expect(formatPlanningCountdown('2026-08-25 09:00:00', now)).toBe('')
    expect(formatPlanningCountdown(null, now)).toBe('')
  })

  it('selects only the nearest future strict on-call session for the current GM planning', () => {
    const now = '2026-08-25T08:00:00.000Z'
    const later = item({ cacheKey: 'later', availableOnCall: true, startInstant: '2026-08-25T10:00:00.000Z' })
    const nearest = item({ cacheKey: 'nearest', availableOnCall: true, startInstant: '2026-08-25T08:30:00.000Z' })
    const past = item({ cacheKey: 'past', availableOnCall: true, startInstant: '2026-08-25T07:30:00.000Z' })
    const regular = item({ cacheKey: 'regular', availableOnCall: false, startInstant: '2026-08-25T08:10:00.000Z' })
    const tombstone = item({ cacheKey: 'removed', availableOnCall: true, isNotificationTombstone: true, startInstant: '2026-08-25T08:05:00.000Z' })

    expect(resolveNextOnCallPlanningItem([later, past, regular, tombstone, nearest], now)).toBe(nearest)
    expect(resolveNextOnCallPlanningItem([later], 'invalid')).toBeNull()
    expect(resolveNextOnCallPlanningItem([past, regular], now)).toBeNull()
  })

  it('shows launch countdowns on every future session within the inclusive twelve-hour window', () => {
    const now = '2026-08-25T08:00:00.000Z'
    const past = item({ cacheKey: 'past', startInstant: '2026-08-25T06:00:00.000Z', endInstant: '2026-08-25T07:00:00.000Z' })
    const free = item({ cacheKey: 'free', isBooked: false, availableOnCall: false, startInstant: '2026-08-25T08:30:00.000Z' })
    const booked = item({ cacheKey: 'booked', availableOnCall: false, startInstant: '2026-08-25T12:15:00.000Z' })
    const onCall = item({ cacheKey: 'on-call', availableOnCall: true, startInstant: '2026-08-25T17:00:00.000Z' })
    const boundary = item({ cacheKey: 'boundary', startInstant: '2026-08-25T20:00:00.000Z' })
    const outside = item({ cacheKey: 'outside', startInstant: '2026-08-25T20:00:00.001Z' })
    const tombstone = item({ cacheKey: 'removed', isNotificationTombstone: true, startInstant: '2026-08-25T08:05:00.000Z' })

    expect([...resolvePlanningCountdownDisplays([past, free, booked, onCall, boundary, outside, tombstone], now, true, true)]).toEqual([
      ['free', { label: 'Lancement dans :', value: '0h30m00s' }],
      ['booked', { label: 'Lancement dans :', value: '4h15m00s' }],
      ['on-call', { label: 'Lancement dans :', value: '9h00m00s' }],
      ['boundary', { label: 'Lancement dans :', value: '12h00m00s' }]
    ])
  })

  it('shows an unbooked on-call countdown across the 06:00 operational-day boundary', () => {
    const now = '2026-09-29T01:40:00.000Z'
    const onCall = item({
      cacheKey: 'on-call-29-1430',
      start: '2026-09-29 14:30:00',
      end: '2026-09-29 15:30:00',
      isBooked: false,
      availableOnCall: true,
      startInstant: '2026-09-29T12:30:00.000Z',
      endInstant: '2026-09-29T13:30:00.000Z'
    })

    expect([...resolvePlanningCountdownDisplays([onCall], now, true, true)]).toEqual([
      ['on-call-29-1430', { label: 'Lancement dans :', value: '10h50m00s' }]
    ])
  })

  it('shows remaining and launch timers together for every current and future session', () => {
    const now = '2026-08-25T08:30:00.000Z'
    const active = item({
      cacheKey: 'active',
      startInstant: '2026-08-25T08:00:00.000Z',
      endInstant: '2026-08-25T09:30:00.000Z'
    })
    const future = item({
      cacheKey: 'future',
      availableOnCall: false,
      startInstant: '2026-08-25T14:00:00.000Z',
      endInstant: '2026-08-25T15:00:00.000Z'
    })

    expect([...resolvePlanningCountdownDisplays([active, future], now, true, true)]).toEqual([
      ['active', { label: 'Temps restant :', value: '1h00m00s' }],
      ['future', { label: 'Lancement dans :', value: '5h30m00s' }]
    ])
    expect([...resolvePlanningCountdownDisplays([active, future], now, true, false)]).toEqual([
      ['future', { label: 'Lancement dans :', value: '5h30m00s' }]
    ])
    expect([...resolvePlanningCountdownDisplays([active, future], now, false, true)]).toEqual([
      ['active', { label: 'Temps restant :', value: '1h00m00s' }]
    ])
  })

  it('keeps remaining time for an active closed slot without restoring booking data', () => {
    const closed = item({
      cacheKey: 'closed',
      isBooked: false,
      isClosing: true,
      paymentStatus: 'not_applicable',
      startInstant: '2026-08-25T08:00:00.000Z',
      endInstant: '2026-08-25T09:30:00.000Z'
    })

    expect([...resolvePlanningCountdownDisplays([closed], '2026-08-25T08:30:00.000Z', true, true)]).toEqual([
      ['closed', { label: 'Temps restant :', value: '1h00m00s' }]
    ])
  })

  it('shows remaining time for every active session regardless of its booking classification', () => {
    const now = '2026-08-25T08:30:00.000Z'
    const anonymous = item({
      cacheKey: 'anonymous',
      customerName: 'ANONYMOUS',
      availableOnCall: true,
      startInstant: '2026-08-25T08:00:00.000Z',
      endInstant: '2026-08-25T09:30:00.000Z'
    })
    const nextOnCall = item({
      cacheKey: 'next-on-call',
      availableOnCall: true,
      startInstant: '2026-08-25T10:00:00.000Z'
    })

    expect([...resolvePlanningCountdownDisplays([anonymous, nextOnCall], now, true, true)]).toEqual([
      ['anonymous', { label: 'Temps restant :', value: '1h00m00s' }],
      ['next-on-call', { label: 'Lancement dans :', value: '1h30m00s' }]
    ])
  })

  it('distinguishes confirmed statuses from non-reserved and in-progress games', () => {
    expect(hasConfirmedPlanningReservationStatus(item({ paymentStatus: 'paid' }))).toBe(true)
    expect(hasConfirmedPlanningReservationStatus(item({ paymentStatus: 'unpaid' }))).toBe(true)
    expect(hasConfirmedPlanningReservationStatus(item({ isBooked: false }))).toBe(false)
    expect(hasConfirmedPlanningReservationStatus(item({ customerName: 'ANONYMOUS' }))).toBe(false)
    expect(hasConfirmedPlanningReservationStatus(item({ playerCount: 0 }))).toBe(false)
    expect(hasConfirmedPlanningReservationStatus(item({ amountPaid: 0 }))).toBe(false)
  })

  it('shows zero remaining time at the inclusive end boundary and nothing after it', () => {
    const active = item({
      cacheKey: 'active',
      startInstant: '2026-08-25T08:00:00.000Z',
      endInstant: '2026-08-25T09:00:00.000Z'
    })

    expect([...resolvePlanningCountdownDisplays([active], '2026-08-25T09:00:00.000Z', true, true)]).toEqual([
      ['active', { label: 'Temps restant :', value: '0h00m00s' }]
    ])
    expect(resolvePlanningCountdownDisplays([active], '2026-08-25T09:00:00.001Z', true, true).size).toBe(0)
  })

  it('compensates response latency without counting backend processing as network transit', () => {
    expect(estimatePlanningServerNowAtReceipt(
      '2026-08-25T08:00:00.100Z',
      '2026-08-25T08:00:00.300Z',
      1_000,
      1_600
    )).toBe(Date.parse('2026-08-25T08:00:00.500Z'))
    expect(estimatePlanningServerNowAtReceipt('invalid', '2026-08-25T08:00:00.300Z', 1_000, 1_600)).toBeNull()
    expect(estimatePlanningServerNowAtReceipt(
      '2026-08-25T08:00:00.300Z',
      '2026-08-25T08:00:00.100Z',
      1_000,
      1_600
    )).toBeNull()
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
    expect(planning).toContain("new URLSearchParams({ returnTab: 'planning', start: item.start })")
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
      appReturnPath: '/planning?locationId=7'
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
      '/planning?locationId=7'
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
    expect(planning).toContain('class="timeline-content"')
    expect(planning).toContain(':data-planning-cache-key="item.cacheKey"')
    expect(planning).not.toContain('class="timeline-item" :data-planning-cache-key')
    expect(serviceWorker).toContain('if (navigated)')
    expect(serviceWorker).toContain('const opened = await self.clients.openWindow(targetUrl)')
    expect(serviceWorker.indexOf('client.focused')).toBeLessThan(serviceWorker.indexOf("client.visibilityState === 'visible'"))
  })

  it('combines the reserved and ended filters while preserving notification focus', () => {
    const planning = read('src/frontend/views/PlanningView.vue')

    expect(planning).toContain('Cacher passées')
    expect(planning).toContain('!hidePast.value || !isPlanningSessionPast(item.endInstant, currentInstant.value)')
    expect(planning).toContain('item.cacheKey === temporarilyVisibleFocusCacheKey.value')
    expect(planning).not.toContain('hidePast.value = false')
    expect(planning).not.toContain('reservedOnly.value = false')
    expect(planning).toContain('calibratePlanningClock(entry.clockServerTime ?? entry.currentInstant, entry.clockReceivedAt ?? Date.now())')
    expect(planning).toContain('estimatePlanningServerNowAtReceipt(')
    expect(planning).toContain('window.setInterval(refreshPlanningClock, 1_000)')
    expect(planning).toContain('hidePast: hidePast.value')
  })

  it('outlines only the live session target in cards, table and timeline layouts', () => {
    const planning = read('src/frontend/views/PlanningView.vue')
    const styles = read('src/frontend/styles.css')

    expect(planning).toContain('isPlanningSessionCurrent(item.startInstant, item.endInstant, currentInstant.value)')
    expect(planning.match(/'planning-current-session': isPlanningItemCurrent\(item\)/g)).toHaveLength(4)
    expect(planning).toContain('!item.isNotificationTombstone')
    expect(planning).toContain('planning-comment-row planning-current-session-comment')
    expect(styles).toContain('.schedule-card.planning-current-session')
    expect(styles).toContain('.timeline-content.planning-current-session')
    expect(styles).toContain('.planning-table tr.planning-current-session > td')
    expect(styles).toContain('.planning-table tr.planning-current-session.planning-current-session-comment > td:only-child')
    expect(styles).toContain('var(--primary)')
  })

  it('receives APP_TIMEZONE boundaries and an authoritative clock from the backend', () => {
    const route = read('src/backend/routes/planning.ts')

    expect(route).toContain('startInstant: getPlanningInstant(item.start, timezone)')
    expect(route).toContain('endInstant: getPlanningInstant(item.end, timezone)')
    expect(route).toContain('currentInstant: responseSentAt.toISOString()')
    expect(route).toContain('requestReceivedInstant: requestReceivedAt.toISOString()')
    expect(route).toContain('responseSentInstant: responseSentAt.toISOString()')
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
