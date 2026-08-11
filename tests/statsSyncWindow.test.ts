import { describe, expect, it } from 'vitest'
import {
  getAllowedStatsMonths,
  filterStatsSnapshotRange,
  getCurrentStatsDayRange,
  getStatsFetchRange,
  getMutableStatsRange,
  getStatsMonthRange,
  normalizeStatsMonth,
  shiftMonthKey
} from '../src/backend/services/statsSyncService.js'

const TIMEZONE = 'Europe/Paris'
const AUGUST_TENTH = new Date('2026-08-10T12:00:00.000Z')

describe('Stats synchronization windows', () => {
  it('offers the current month plus M-1 and M-2', () => {
    expect(getAllowedStatsMonths(AUGUST_TENTH, TIMEZONE)).toEqual([
      '2026-08',
      '2026-07',
      '2026-06'
    ])
    expect(shiftMonthKey('2026-01', -1)).toBe('2025-12')
  })

  it('initially fetches the current month from day one through today inclusive', () => {
    expect(getStatsMonthRange('2026-08', AUGUST_TENTH, TIMEZONE)).toEqual({
      monthKey: '2026-08',
      start: '2026-08-01T00:00:00',
      end: '2026-08-11T00:00:00',
      currentMonth: true
    })
  })

  it('fetches complete historical months and resolves the current civil day', () => {
    expect(getStatsMonthRange('2026-07', AUGUST_TENTH, TIMEZONE)).toEqual({
      monthKey: '2026-07',
      start: '2026-07-01T00:00:00',
      end: '2026-08-01T00:00:00',
      currentMonth: false
    })
    expect(getCurrentStatsDayRange(AUGUST_TENTH, TIMEZONE)).toEqual({
      start: '2026-08-10T00:00:00',
      end: '2026-08-11T00:00:00'
    })
  })

  it('finalizes the previously mutable day after a date rollover without re-fetching older days', () => {
    expect(getMutableStatsRange('2026-08-09T21:30:00.000Z', AUGUST_TENTH, TIMEZONE)).toEqual({
      start: '2026-08-09T00:00:00',
      end: '2026-08-11T00:00:00'
    })
    expect(getMutableStatsRange('2026-08-10T10:30:00.000Z', AUGUST_TENTH, TIMEZONE)).toEqual({
      start: '2026-08-10T00:00:00',
      end: '2026-08-11T00:00:00'
    })
  })


  it('widens 4escape Stats fetches by one previous day and filters back to the civil target range', () => {
    const target = {
      start: '2026-08-05T00:00:00',
      end: '2026-08-06T00:00:00'
    }

    expect(getStatsFetchRange(target)).toEqual({
      start: '2026-08-04T00:00:00',
      end: '2026-08-07T00:00:00'
    })
    expect(filterStatsSnapshotRange([
      { start: '2026-08-04 23:30:00', id: 'previous' },
      { start: '2026-08-05 00:00:00', id: 'midnight' },
      { start: '2026-08-05 05:45:00', id: 'early' },
      { start: '2026-08-06 00:00:00', id: 'next' }
    ], target).map(item => item.id)).toEqual(['midnight', 'early'])
  })

  it('rejects months older than M-2', () => {
    expect(() => normalizeStatsMonth('2026-05', AUGUST_TENTH, TIMEZONE)).toThrow(/deux mois précédents/)
  })
})
