import { describe, expect, it } from 'vitest'
import {
  getCurrentOperationalPlanningWindow,
  getCurrentPlanningDayKeys,
  getPlanningWindow
} from '../src/backend/services/planningWindow.js'

describe('planning window', () => {
  it('ends after the two full calendar weeks following the current week', () => {
    const window = getPlanningWindow(new Date('2026-08-14T12:00:00Z'), 'Europe/Paris')

    expect(window).toEqual({
      start: '2026-08-14T00:00:00',
      end: '2026-08-31T00:00:00'
    })
  })

  it('keeps the same Sunday boundary when called on Monday', () => {
    const window = getPlanningWindow(new Date('2026-08-10T12:00:00Z'), 'Europe/Paris')

    expect(window).toEqual({
      start: '2026-08-10T00:00:00',
      end: '2026-08-31T00:00:00'
    })
  })

  it('keeps the previous operational date visible before 06:00 local time', () => {
    const window = getPlanningWindow(new Date('2026-08-11T03:59:00Z'), 'Europe/Paris')

    expect(window.start).toBe('2026-08-10T00:00:00')
  })

  it('moves to the new operational date at 06:00 local time', () => {
    const window = getPlanningWindow(new Date('2026-08-11T04:00:00Z'), 'Europe/Paris')

    expect(window.start).toBe('2026-08-11T00:00:00')
  })

  it('returns authoritative civil and operational keys in the configured timezone', () => {
    expect(getCurrentPlanningDayKeys(new Date('2026-08-11T03:59:00Z'), 'Europe/Paris')).toEqual({
      civil: '2026-08-11',
      operational: '2026-08-10'
    })
    expect(getCurrentPlanningDayKeys(new Date('2026-08-11T04:00:00Z'), 'Europe/Paris')).toEqual({
      civil: '2026-08-11',
      operational: '2026-08-11'
    })
  })

  it('keeps the 06:00 boundary stable across the Europe/Paris daylight-saving transition', () => {
    expect(getCurrentPlanningDayKeys(new Date('2026-03-29T03:59:00Z'), 'Europe/Paris')).toEqual({
      civil: '2026-03-29',
      operational: '2026-03-28'
    })
    expect(getCurrentPlanningDayKeys(new Date('2026-03-29T04:00:00Z'), 'Europe/Paris')).toEqual({
      civil: '2026-03-29',
      operational: '2026-03-29'
    })
  })

  it('returns the real operational target without leaking separate 4escape fetch dates', () => {
    expect(getCurrentOperationalPlanningWindow(new Date('2026-08-11T03:59:00Z'), 'Europe/Paris')).toEqual({
      start: '2026-08-10T06:00:00',
      end: '2026-08-11T06:00:00'
    })
  })
})
