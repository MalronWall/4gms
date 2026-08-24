import { describe, expect, it } from 'vitest'
import {
  getCurrentOperationalPlanningWindow,
  getCurrentPlanningDayKeys,
  getOperationalPlanningWindow,
  getPlanningWindow,
  isPlanningItemInsideOperationalWindow,
  splitPlanningCacheWindow
} from '../src/backend/services/planningWindow.js'
import {
  getFourEscapeRequestWindow,
  splitPlanningWindowIntoDays
} from '../src/backend/services/fourEscapeClient.js'

describe('planning window', () => {
  it('ends after the two full calendar weeks following the current week', () => {
    const window = getPlanningWindow(new Date('2026-08-14T12:00:00Z'), 'Europe/Paris')

    expect(window).toEqual({
      start: '2026-08-14T00:00:00',
      end: '2026-08-31T06:00:00'
    })
  })

  it('keeps the same Sunday boundary when called on Monday', () => {
    const window = getPlanningWindow(new Date('2026-08-10T12:00:00Z'), 'Europe/Paris')

    expect(window).toEqual({
      start: '2026-08-10T00:00:00',
      end: '2026-08-31T06:00:00'
    })
  })

  it.each([
    { calendarWeeks: 1, end: '2026-08-17T06:00:00' },
    { calendarWeeks: 3, end: '2026-08-31T06:00:00' },
    { calendarWeeks: 4, end: '2026-09-07T06:00:00' }
  ])('keeps exactly $calendarWeeks calendar week(s) in the planning cache', ({ calendarWeeks, end }) => {
    expect(getPlanningWindow(new Date('2026-08-14T12:00:00Z'), 'Europe/Paris', calendarWeeks)).toEqual({
      start: '2026-08-14T00:00:00',
      end
    })
  })

  it('extends a full planning refresh backwards without changing its calendar-week horizon', () => {
    expect(getPlanningWindow(
      new Date('2026-08-11T03:59:59Z'),
      'Europe/Paris',
      3,
      2
    )).toEqual({
      start: '2026-08-08T00:00:00',
      end: '2026-08-31T06:00:00'
    })
  })

  it('keeps the maximum combined administrator scopes below the 4escape page limit', () => {
    const range = getPlanningWindow(
      new Date('2026-08-10T12:00:00Z'),
      'Europe/Paris',
      4,
      30
    )
    const segments = splitPlanningCacheWindow(range)

    expect(range).toEqual({
      start: '2026-07-11T00:00:00',
      end: '2026-09-07T06:00:00'
    })
    expect(segments).toEqual([
      { start: '2026-07-11T00:00:00', end: '2026-08-10T00:00:00' },
      { start: '2026-08-10T00:00:00', end: '2026-09-07T06:00:00' }
    ])

    for (const segment of segments) {
      expect(splitPlanningWindowIntoDays(getFourEscapeRequestWindow(segment)).length).toBeLessThan(35)
    }
  })

  it('keeps the final Sunday operational day complete through Monday at 05:59', () => {
    const range = getPlanningWindow(
      new Date('2026-08-16T12:00:00Z'),
      'Europe/Paris',
      1
    )

    expect(range).toEqual({
      start: '2026-08-16T00:00:00',
      end: '2026-08-17T06:00:00'
    })
    expect(isPlanningItemInsideOperationalWindow('2026-08-17 05:59:59', range)).toBe(true)
    expect(isPlanningItemInsideOperationalWindow('2026-08-17 06:00:00', range)).toBe(false)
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

  it('keeps after-midnight games in the previous operational day and includes configured past days', () => {
    expect(getOperationalPlanningWindow(
      new Date('2026-08-10T22:30:00Z'),
      'Europe/Paris',
      2
    )).toEqual({
      start: '2026-08-08T06:00:00',
      end: '2026-08-11T06:00:00'
    })
  })

  it('changes the operational range exactly at 06:00 local time without losing the past-day scope', () => {
    expect(getOperationalPlanningWindow(
      new Date('2026-08-11T03:59:59Z'),
      'Europe/Paris',
      2
    )).toEqual({
      start: '2026-08-08T06:00:00',
      end: '2026-08-11T06:00:00'
    })

    expect(getOperationalPlanningWindow(
      new Date('2026-08-11T04:00:00Z'),
      'Europe/Paris',
      2
    )).toEqual({
      start: '2026-08-09T06:00:00',
      end: '2026-08-12T06:00:00'
    })
  })

  it('rejects cache and past-day scopes outside their administrator bounds', () => {
    expect(() => getPlanningWindow(new Date('2026-08-14T12:00:00Z'), 'Europe/Paris', 0)).toThrow()
    expect(() => getPlanningWindow(new Date('2026-08-14T12:00:00Z'), 'Europe/Paris', 5)).toThrow()
    expect(() => getPlanningWindow(new Date('2026-08-14T12:00:00Z'), 'Europe/Paris', 3, 31)).toThrow()
    expect(() => getOperationalPlanningWindow(new Date('2026-08-14T12:00:00Z'), 'Europe/Paris', -1)).toThrow()
    expect(() => getOperationalPlanningWindow(new Date('2026-08-14T12:00:00Z'), 'Europe/Paris', 31)).toThrow()
  })
})
