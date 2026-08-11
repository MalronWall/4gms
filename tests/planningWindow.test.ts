import { describe, expect, it } from 'vitest'
import { getPlanningWindow } from '../src/backend/services/planningWindow.js'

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
})
