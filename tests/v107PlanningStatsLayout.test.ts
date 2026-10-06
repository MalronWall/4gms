import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_PLANNING_FIELDS,
  PLANNING_FIELD_OPTIONS,
  PLANNING_SUMMARY_FIELD_OPTIONS,
  PLANNING_TABLE_MIN_WIDTH,
  PLANNING_VIEW_OPTIONS,
  getResponsivePlanningView,
  isPlanningTableViewAvailable
} from '../src/frontend/planningPreferences.js'

const read = (path: string) => readFileSync(path, 'utf8')

describe('current planning and Stats refinements', () => {
  it('orders planning views and falls back from table to Timeline below the desktop breakpoint', () => {
    expect(PLANNING_VIEW_OPTIONS.map(view => view.value)).toEqual(['timeline', 'cards', 'table'])
    expect(PLANNING_TABLE_MIN_WIDTH).toBe(980)
    expect(isPlanningTableViewAvailable(979)).toBe(false)
    expect(isPlanningTableViewAvailable(980)).toBe(true)
    expect(getResponsivePlanningView('table', 640)).toBe('timeline')
    expect(getResponsivePlanningView('table', 1200)).toBe('table')

    const planning = read('src/frontend/views/PlanningView.vue')
    const settings = read('src/frontend/views/SettingsView.vue')
    expect(planning).toContain('v-for="view in availablePlanningViews"')
    expect(settings).toContain('v-for="view in availablePlanningViews"')
    expect(planning).toContain("if (!available && viewMode.value === 'table')")
    expect(settings).toContain("if (!available && selectedView.value === 'table')")
  })

  it('uses the requested field order and new-account defaults without a booking-link checkbox', () => {
    expect(PLANNING_FIELD_OPTIONS.map(field => field.value)).toEqual([
      'status',
      'customer',
      'payment',
      'players',
      'phone',
      'icons',
      'comments',
      'onCall',
      'launchCountdown',
      'remainingCountdown',
      'email',
      'end'
    ])
    expect(PLANNING_SUMMARY_FIELD_OPTIONS.map(field => field.value)).toEqual([
      'reservedCount',
      'dayTimeRange'
    ])
    expect(DEFAULT_PLANNING_FIELDS).toEqual([
      'date',
      'start',
      'room',
      'reservedCount',
      'dayTimeRange',
      'status',
      'customer',
      'payment',
      'players',
      'phone',
      'icons',
      'comments',
      'onCall',
      'launchCountdown',
      'remainingCountdown'
    ])

    const planning = read('src/frontend/views/PlanningView.vue')
    const backendTypes = read('src/backend/types.ts')
    const frontendTypes = read('src/frontend/types.ts')
    expect(planning).not.toContain('bookingLink')
    expect(backendTypes).not.toContain('bookingLink')
    expect(frontendTypes).not.toContain('bookingLink')
  })

  it('renders the on-call phone only before a game becomes payment-incomplete or reserved', () => {
    const planning = read('src/frontend/views/PlanningView.vue')

    expect(planning).toContain("const shouldShowOnCall = (item: PlanningItem) => visibleFieldSet.value.has('onCall')")
    expect(planning).toContain('&& !hasConfirmedPlanningReservationStatus(item)')
    expect(planning.match(/v-if="shouldShowOnCall\(item\)"/g)).toHaveLength(3)
    expect(planning).toContain('class="planning-on-call-icon"')
    expect(planning).toContain('class="planning-status-with-on-call"')
    expect(planning).toContain('class="planning-on-call-icon timeline-on-call-icon"')
    expect(planning).toContain('<PhoneCall :size="15"')
  })

  it('renders client-side launch and remaining timers after comments in every planning layout', () => {
    const planning = read('src/frontend/views/PlanningView.vue')
    const styles = read('src/frontend/styles.css')

    expect(planning).toContain("visibleFieldSet.value.has('remainingCountdown')")
    expect(planning).toContain("visibleFieldSet.value.has('launchCountdown')")
    expect(planning).toContain('resolvePlanningCountdownDisplays(')
    expect(planning).toMatch(/resolvePlanningCountdownDisplays\(\s*items\.value,/s)
    expect(planning).not.toContain('currentPlanningDayItems')
    expect(planning).toContain('class="planning-countdown-field"')
    expect(planning).toContain('class="planning-countdown-line"')
    expect(planning).toContain('class="planning-countdown-line timeline-countdown-line"')
    expect(planning.indexOf('class="planning-comment-field"')).toBeLessThan(planning.indexOf('class="planning-countdown-field"'))
    expect(styles).toContain('font-variant-numeric: tabular-nums;')
    expect(styles).toMatch(/\.planning-countdown-field \{[^}]*white-space:\s*nowrap;/s)
    expect(styles).toMatch(/\.planning-countdown-field dt,[\s\S]*?\.planning-countdown-field dd \{[^}]*font-size:\s*clamp\([^;]+\);[^}]*white-space:\s*nowrap;/s)
  })

  it('sorts Stats newest first and opens only the latest day by default', () => {
    const stats = read('src/frontend/views/StatsView.vue')

    expect(stats).toContain('.sort(([left], [right]) => right.localeCompare(left))')
    expect(stats).toContain('sessions: [...sessions].sort((a, b) => b.start.localeCompare(a.start))')
    expect(stats).toContain('const latestDay = dayStats.value[0]')
    expect(stats).toContain(':open="openStatsDayKeys.has(day.date)"')
    expect(stats).toContain('@toggle="handleStatsDayToggle(day.date, $event)"')
  })

  it('keeps exactly four settings tabs on one row or two per row when space is tighter', () => {
    const styles = read('src/frontend/styles.css')

    expect(styles).toContain('grid-template-columns: repeat(4, minmax(0, 1fr));')
    expect(styles).toMatch(/@media \(max-width: 760px\)[\s\S]*?\.settings-tabs \{[\s\S]*?grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/)
  })
})
