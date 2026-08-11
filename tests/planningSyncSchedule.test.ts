import { describe, expect, it } from 'vitest'
import { isPlanningSyncDue } from '../src/backend/jobs/planningSync.js'
import { normalizePlanningSyncInterval } from '../src/backend/services/planningSettings.js'

describe('planning synchronization schedule', () => {
  it('uses thirty minutes by configuration but accepts suggested and custom intervals', () => {
    expect(normalizePlanningSyncInterval(30)).toBe(30)
    expect(normalizePlanningSyncInterval(75)).toBe(75)
    expect(normalizePlanningSyncInterval(37)).toBe(37)
    expect(() => normalizePlanningSyncInterval(4)).toThrow(/entre 5 et 1440/)
  })

  it('refreshes only when the cached snapshot is older than the selected interval', () => {
    const now = new Date('2026-08-10T10:30:00.000Z')

    expect(isPlanningSyncDue(null, 30, now)).toBe(true)
    expect(isPlanningSyncDue('2026-08-10T10:05:00.000Z', 30, now)).toBe(false)
    expect(isPlanningSyncDue('2026-08-10T10:00:00.000Z', 30, now)).toBe(true)
  })
})

describe('planning synchronization clock boundaries', () => {
  it('ignores seconds so a 30-minute refresh can run on the clean five-minute boundary', () => {
    const now = new Date('2026-08-10T18:45:00.000Z')

    expect(isPlanningSyncDue('2026-08-10T18:15:47.000Z', 30, now)).toBe(true)
  })
})
