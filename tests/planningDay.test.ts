import { describe, expect, it } from 'vitest'
import {
  filterPlanningItemsForDay,
  getCurrentPlanningDayKey,
  getPlanningDayKey,
  groupVisiblePlanningItems
} from '../src/frontend/planningDay'

describe('operational Game Master day', () => {
  it('keeps sessions before 06:00 on the previous day by default', () => {
    expect(getPlanningDayKey('2026-08-11 01:15:00', 6)).toBe('2026-08-10')
    expect(getPlanningDayKey('2026-08-11T05:59:00', 6)).toBe('2026-08-10')
    expect(getPlanningDayKey('2026-08-11 06:00:00', 6)).toBe('2026-08-11')
  })

  it('keeps civil calendar days when the user selects midnight', () => {
    expect(getPlanningDayKey('2026-08-11 01:15:00', 0)).toBe('2026-08-11')
  })

  it('selects every session from the active configured day and no adjacent-day session', () => {
    const items = [
      { id: 'before', start: '2026-08-10 05:59:00' },
      { id: 'start', start: '2026-08-10 06:00:00' },
      { id: 'late', start: '2026-08-10 23:59:00' },
      { id: 'early', start: '2026-08-11 05:59:00' },
      { id: 'after', start: '2026-08-11 06:00:00' }
    ]

    expect(filterPlanningItemsForDay(items, 6, '2026-08-10').map(item => item.id)).toEqual([
      'start',
      'late',
      'early'
    ])
    expect(filterPlanningItemsForDay(items, 0, '2026-08-10').map(item => item.id)).toEqual([
      'before',
      'start',
      'late'
    ])
  })

  it('starts at the active 06:00 GM day and keeps all of its sessions regardless of civil date', () => {
    const groups = groupVisiblePlanningItems([
      { id: 'old-early', start: '2026-08-10 05:59:00' },
      { id: 'start', start: '2026-08-10 06:00:00' },
      { id: 'late', start: '2026-08-10 23:59:00' },
      { id: 'next-midnight', start: '2026-08-11 00:00:00' },
      { id: 'next-early', start: '2026-08-11 05:59:00' },
      { id: 'next-day', start: '2026-08-11 06:00:00' }
    ], 6, '2026-08-10')

    expect(groups.map(group => group.date)).toEqual(['2026-08-10', '2026-08-11'])
    expect(groups[0]?.schedule.map(item => item.id)).toEqual(['start', 'late', 'next-midnight', 'next-early'])
    expect(groups[1]?.schedule.map(item => item.id)).toEqual(['next-day'])
  })

  it('drops the previous GM day exactly when the 06:00 boundary is crossed', () => {
    const groups = groupVisiblePlanningItems([
      { id: 'previous-midnight', start: '2026-08-11 00:00:00' },
      { id: 'previous-early', start: '2026-08-11 05:59:00' },
      { id: 'current', start: '2026-08-11 06:00:00' }
    ], 6, '2026-08-11')

    expect(groups).toEqual([{
      date: '2026-08-11',
      schedule: [{ id: 'current', start: '2026-08-11 06:00:00' }]
    }])
  })

  it('starts a civil planning on today and retains early sessions returned by yesterday in 4escape', () => {
    const groups = groupVisiblePlanningItems([
      { id: 'yesterday', start: '2026-08-10 23:59:00' },
      { id: 'source-yesterday-midnight', start: '2026-08-11 00:00:00' },
      { id: 'source-yesterday-early', start: '2026-08-11 05:59:00' },
      { id: 'today-daytime', start: '2026-08-11 06:00:00' },
      { id: 'today-late', start: '2026-08-11 23:59:00' }
    ], 0, '2026-08-11')

    expect(groups).toHaveLength(1)
    expect(groups[0]?.date).toBe('2026-08-11')
    expect(groups[0]?.schedule.map(item => item.id)).toEqual([
      'source-yesterday-midnight',
      'source-yesterday-early',
      'today-daytime',
      'today-late'
    ])
  })

  it('hides a terminal civil day when the cache stops at 06:00 but keeps the complete operational Sunday', () => {
    const items = [
      { id: 'sunday-late', start: '2026-08-16 23:59:00' },
      { id: 'monday-early', start: '2026-08-17 05:59:00' }
    ]
    const range = {
      start: '2026-08-10T00:00:00',
      end: '2026-08-17T06:00:00'
    }

    expect(groupVisiblePlanningItems(items, 0, '2026-08-16', range)).toEqual([{
      date: '2026-08-16',
      schedule: [{ id: 'sunday-late', start: '2026-08-16 23:59:00' }]
    }])
    expect(groupVisiblePlanningItems(items, 6, '2026-08-16', range)).toEqual([{
      date: '2026-08-16',
      schedule: items
    }])
  })

  it('resolves local midnight and 06:00 rollovers without UTC conversion', () => {
    expect(getCurrentPlanningDayKey(new Date(2026, 7, 11, 0, 0), 0)).toBe('2026-08-11')
    expect(getCurrentPlanningDayKey(new Date(2026, 7, 11, 5, 59), 6)).toBe('2026-08-10')
    expect(getCurrentPlanningDayKey(new Date(2026, 7, 11, 6, 0), 6)).toBe('2026-08-11')
    expect(getCurrentPlanningDayKey(new Date(2027, 0, 1, 5, 59), 6)).toBe('2026-12-31')
  })
})
