import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (path: string) => readFileSync(path, 'utf8')

describe('planning reserved-only filter', () => {
  it('adds an off-by-default reserved sessions filter below the planning view switcher', () => {
    const planning = read('src/frontend/views/PlanningView.vue')
    const styles = read('src/frontend/styles.css')

    expect(planning).toContain('const reservedOnly = ref(false)')
    expect(planning).toContain('class="planning-control-row"')
    expect(planning).toContain('class="planning-filter-row"')
    expect(planning).toContain('Parties réservées')
    expect(planning).toContain(':aria-pressed="reservedOnly"')
    expect(styles).toContain('.planning-filter-toggle.active')
  })

  it('hides unreserved sessions and entire days without reservations without changing day summary counts', () => {
    const planning = read('src/frontend/views/PlanningView.vue')

    expect(planning).toContain('(!reservedOnly.value || item.isBooked)')
    expect(planning).toContain('(!hidePast.value || !isPlanningSessionPast(item.endInstant, currentInstant.value))')
    expect(planning).toContain('.filter(group => group.visibleSchedule.length > 0)')
    expect(planning.match(/v-for="group in displayedGroupedItems"/g)).toHaveLength(3)
    expect(planning.match(/v-for="item in group.visibleSchedule"/g)).toHaveLength(3)
    expect(planning).toContain('formatReservedCount(group.schedule)')
    expect(planning).toContain("group.schedule.some(item => item.isBooked)")
  })

  it('keeps notification focus usable when the target is hidden by the reserved-only filter', () => {
    const planning = read('src/frontend/views/PlanningView.vue')

    expect(planning).toContain('item.cacheKey === temporarilyVisibleFocusCacheKey.value')
    expect(planning).toContain('temporarilyVisibleFocusCacheKey.value = item.cacheKey')
    expect(planning).not.toContain('reservedOnly.value = false')
  })

  it('aligns timeline icons and removes the separator above table comments', () => {
    const planning = read('src/frontend/views/PlanningView.vue')
    const styles = read('src/frontend/styles.css')

    expect(planning).toContain("'timeline-icon-field': field === 'icons'")
    expect(styles).toContain('.timeline-icon-field')
    expect(styles).toContain('align-items: center !important')
    expect(planning).toContain("'planning-row-has-comment': visibleFieldSet.has('comments') && item.observations")
    expect(styles).toContain('.planning-table tbody tr.planning-row-has-comment > td')
    expect(styles).toContain('border-bottom: 0')
  })
})
