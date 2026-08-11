import { describe, expect, it } from 'vitest'
import { getFourEscapePlanningDate } from '../src/backend/services/fourEscapePlanningDate.js'

describe('4escape planning date', () => {
  it('opens sessions before 06:00 on the previous 4escape calendar day', () => {
    expect(getFourEscapePlanningDate('2026-08-12 00:00:00')).toBe('2026-08-11')
    expect(getFourEscapePlanningDate('2026-08-12T05:59:00')).toBe('2026-08-11')
    expect(getFourEscapePlanningDate('2026-08-12 06:00:00')).toBe('2026-08-12')
    expect(getFourEscapePlanningDate('2026-01-01 01:15:00')).toBe('2025-12-31')
  })
})
