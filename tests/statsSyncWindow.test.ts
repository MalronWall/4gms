import { describe, expect, it } from 'vitest'
import {
  getAllowedStatsMonths,
  filterStatsSnapshotRange,
  getCurrentStatsDayRange,
  getStatsFetchRange,
  getMutableStatsRange,
  getStatsMonthRange,
  normalizeStatsMonth,
  shiftCivilDay,
  splitStatsRangeByMonth,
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

  it('always refreshes the configured past civil days plus today', () => {
    expect(getMutableStatsRange('2026-08-09T21:30:00.000Z', AUGUST_TENTH, TIMEZONE)).toEqual({
      start: '2026-08-03T00:00:00',
      end: '2026-08-11T00:00:00'
    })
    expect(getMutableStatsRange('2026-08-10T10:30:00.000Z', AUGUST_TENTH, TIMEZONE, 0)).toEqual({
      start: '2026-08-10T00:00:00',
      end: '2026-08-11T00:00:00'
    })
    expect(getMutableStatsRange(null, AUGUST_TENTH, TIMEZONE, 7)).toEqual({
      start: '2026-08-03T00:00:00',
      end: '2026-08-11T00:00:00'
    })
  })

  it('also covers every civil day missed since an older successful refresh', () => {
    expect(getMutableStatsRange('2026-07-25T20:30:00.000Z', AUGUST_TENTH, TIMEZONE, 7)).toEqual({
      start: '2026-07-25T00:00:00',
      end: '2026-08-11T00:00:00'
    })
  })

  it('validates the configurable catch-up duration and accepts its 92-day ceiling', () => {
    expect(getMutableStatsRange(null, AUGUST_TENTH, TIMEZONE, 92)).toEqual({
      start: '2026-05-10T00:00:00',
      end: '2026-08-11T00:00:00'
    })

    for (const invalidValue of [-1, 1.5, 93]) {
      expect(() => getMutableStatsRange(null, AUGUST_TENTH, TIMEZONE, invalidValue)).toThrow(/0 et 92/)
    }
  })

  it('shifts civil keys without timezone side effects across year and leap-day boundaries', () => {
    expect(shiftCivilDay('2026-01-01', -1)).toBe('2025-12-31')
    expect(shiftCivilDay('2028-03-01', -1)).toBe('2028-02-29')
    expect(shiftCivilDay('2028-02-29', 1)).toBe('2028-03-01')
  })

  it.each([
    ['spring DST', new Date('2026-03-29T12:00:00.000Z'), '2026-03-22T00:00:00', '2026-03-30T00:00:00'],
    ['autumn DST', new Date('2026-10-25T12:00:00.000Z'), '2026-10-18T00:00:00', '2026-10-26T00:00:00']
  ])('keeps exact local-midnight boundaries over the Europe/Paris %s transition', (_label, now, start, end) => {
    expect(getMutableStatsRange(null, now, TIMEZONE, 7)).toEqual({ start, end })
  })

  it.each([
    [
      { start: '2026-08-26T00:00:00', end: '2026-09-03T00:00:00' },
      [
        { monthKey: '2026-08', start: '2026-08-26T00:00:00', end: '2026-09-01T00:00:00' },
        { monthKey: '2026-09', start: '2026-09-01T00:00:00', end: '2026-09-03T00:00:00' }
      ]
    ],
    [
      { start: '2025-12-30T00:00:00', end: '2026-01-03T00:00:00' },
      [
        { monthKey: '2025-12', start: '2025-12-30T00:00:00', end: '2026-01-01T00:00:00' },
        { monthKey: '2026-01', start: '2026-01-01T00:00:00', end: '2026-01-03T00:00:00' }
      ]
    ],
    [
      { start: '2028-02-27T00:00:00', end: '2028-03-02T00:00:00' },
      [
        { monthKey: '2028-02', start: '2028-02-27T00:00:00', end: '2028-03-01T00:00:00' },
        { monthKey: '2028-03', start: '2028-03-01T00:00:00', end: '2028-03-02T00:00:00' }
      ]
    ]
  ])('splits rolling range %# exactly at civil month boundaries', (range, expected) => {
    expect(splitStatsRangeByMonth(range)).toEqual(expected)
  })

  it('splits the maximum rolling duration into bounded monthly acquisitions', () => {
    expect(splitStatsRangeByMonth(getMutableStatsRange(null, AUGUST_TENTH, TIMEZONE, 92))).toEqual([
      { monthKey: '2026-05', start: '2026-05-10T00:00:00', end: '2026-06-01T00:00:00' },
      { monthKey: '2026-06', start: '2026-06-01T00:00:00', end: '2026-07-01T00:00:00' },
      { monthKey: '2026-07', start: '2026-07-01T00:00:00', end: '2026-08-01T00:00:00' },
      { monthKey: '2026-08', start: '2026-08-01T00:00:00', end: '2026-08-11T00:00:00' }
    ])
  })

  it('rejects malformed or reversed civil ranges before any acquisition', () => {
    expect(() => splitStatsRangeByMonth({
      start: '2026-08-10T00:00:00',
      end: '2026-08-10T00:00:00'
    })).toThrow(/invalide/)
    expect(() => splitStatsRangeByMonth({
      start: '2026-08-10T06:00:00',
      end: '2026-08-11T00:00:00'
    })).toThrow(/invalide/)
  })


  it('fetches the minimum 4escape source pages and filters back to the civil target range', () => {
    const target = {
      start: '2026-08-05T00:00:00',
      end: '2026-08-06T00:00:00'
    }

    expect(getStatsFetchRange(target)).toEqual({
      start: '2026-08-04T00:00:00',
      end: '2026-08-06T00:00:00'
    })
    expect(filterStatsSnapshotRange([
      { start: '2026-08-04 23:59:59', id: 'previous', sourcePage: '2026-08-04' },
      { start: '2026-08-05 00:00:00', id: 'midnight', sourcePage: '2026-08-04' },
      { start: '2026-08-05 05:59:59', id: 'before-6', sourcePage: '2026-08-04' },
      { start: '2026-08-05 06:00:00', id: 'at-6', sourcePage: '2026-08-05' },
      { start: '2026-08-05 23:59:59', id: 'end-of-day', sourcePage: '2026-08-05' },
      { start: '2026-08-06 00:00:00', id: 'next', sourcePage: '2026-08-05' }
    ], target).map(item => item.id)).toEqual(['midnight', 'before-6', 'at-6', 'end-of-day'])
  })

  it('rejects months older than M-2', () => {
    expect(() => normalizeStatsMonth('2026-05', AUGUST_TENTH, TIMEZONE)).toThrow(/deux mois précédents/)
  })
})
