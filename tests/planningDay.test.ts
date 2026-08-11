import { describe, expect, it } from 'vitest'
import { getPlanningDayKey } from '../src/frontend/planningDay'

describe('operational Game Master day', () => {
  it('keeps sessions before 06:00 on the previous day by default', () => {
    expect(getPlanningDayKey('2026-08-11 01:15:00', 6)).toBe('2026-08-10')
    expect(getPlanningDayKey('2026-08-11T05:59:00', 6)).toBe('2026-08-10')
    expect(getPlanningDayKey('2026-08-11 06:00:00', 6)).toBe('2026-08-11')
  })

  it('keeps civil calendar days when the user selects midnight', () => {
    expect(getPlanningDayKey('2026-08-11 01:15:00', 0)).toBe('2026-08-11')
  })
})
