import { describe, expect, it } from 'vitest'
import {
  buildFullPlanningGrid,
  buildFullPlanningList,
  buildFullPlanningRoomLayout,
  advanceFullPlanningLocalTimestamp,
  filterGmMembers,
  getFullPlanningGridPosition,
  getFullPlanningCurrentTimePosition,
  getFullPlanningSlotState,
  getFullPlanningTemporalState,
  getPlanningGmBadgeStyle,
  getPlanningGmBadges,
  getPlanningGmInitials,
  getUniquePlanningObservation,
  isPlanningPaymentIncomplete,
  shiftFullPlanningDayKey,
  shouldShowFullPlanningDetailOnCall,
  shouldShowFullPlanningNowDivider
} from '../src/frontend/fullPlanning.js'
import type { GmMember, PlanningItem } from '../src/frontend/types.js'

const members: GmMember[] = [
  { externalId: 'gm-thibaut', name: 'Thibaut Tourte', color: '#123456' },
  { externalId: 'gm-pauline', name: 'Pauline Gatellier', color: '#ABCDEF' }
]

const createItem = (overrides: Partial<PlanningItem> = {}): PlanningItem => ({
  id: 'slot-1',
  cacheKey: 'slot-1',
  start: '2026-09-03 10:00:00',
  end: '2026-09-03 11:00:00',
  roomId: 'room-1',
  roomName: 'La Chambre interdite',
  gmExternalIds: ['gm-thibaut'],
  isBooked: false,
  playerCount: null,
  teamCount: null,
  customerName: null,
  paymentStatus: 'not_applicable',
  remainingDue: null,
  amountPaid: null,
  amountTotal: null,
  bookingId: null,
  bookingReference: null,
  bookingSource: null,
  isSessionRecorded: null,
  ...overrides
})

describe('full planning presentation', () => {
  it('filters the searchable identity dropdown without accents or case sensitivity', () => {
    expect(filterGmMembers([
      ...members,
      { externalId: 'gm-chloe', name: 'Chloé Martin' }
    ], 'chloe').map(member => member.externalId)).toEqual(['gm-chloe'])
    expect(filterGmMembers(members, 'tour').map(member => member.externalId)).toEqual(['gm-thibaut'])
  })

  it('classifies the four requested table legend states and incomplete payments', () => {
    expect(getFullPlanningSlotState(createItem())).toBe('empty')
    expect(getFullPlanningSlotState(createItem({ isBooked: true, isSessionRecorded: true }))).toBe('recorded')
    expect(getFullPlanningSlotState(createItem({ isBooked: true, isSessionRecorded: false }))).toBe('unrecorded')
    expect(getFullPlanningSlotState(createItem({
      isBooked: true,
      isSessionRecorded: false,
      clientObservation: 'Anniversaire'
    }))).toBe('unrecorded-comment')
    expect(isPlanningPaymentIncomplete(createItem({ isBooked: true, paymentStatus: 'unpaid', remainingDue: 20 }))).toBe(true)
  })

  it('builds alphabetical GM/room lists with chronological entries and a compact grid', () => {
    const items = [
      createItem({ cacheKey: 'b', id: 'b', start: '2026-09-03 12:00:00', roomId: 'room-2', roomName: 'Zeta', gmExternalIds: ['gm-thibaut'] }),
      createItem({ cacheKey: 'a', id: 'a', start: '2026-09-03 09:00:00', roomId: 'room-1', roomName: 'Alpha', gmExternalIds: ['gm-pauline'] }),
      createItem({ cacheKey: 'c', id: 'c', start: '2026-09-03 10:00:00', roomId: 'room-1', roomName: 'Alpha', gmExternalIds: ['gm-pauline'] })
    ]

    const byGm = buildFullPlanningList(items, members, 'gm')
    expect(byGm.map(group => group.label)).toEqual(['Pauline Gatellier', 'Thibaut Tourte'])
    expect(byGm[0]?.items.map(entry => entry.item.start.slice(11, 16))).toEqual(['09:00', '10:00'])
    expect(byGm[0]?.items.map(entry => entry.counterpart)).toEqual(['Alpha', 'Alpha'])

    const byRoom = buildFullPlanningList(items, members, 'room')
    expect(byRoom.map(group => group.label)).toEqual(['Alpha', 'Zeta'])
    expect(byRoom[0]?.items.map(entry => entry.counterpart)).toEqual(['Pauline Gatellier', 'Pauline Gatellier'])

    const grid = buildFullPlanningGrid(items)
    expect(grid.rooms).toEqual([{ id: 'room-1', name: 'Alpha' }, { id: 'room-2', name: 'Zeta' }])
    expect(grid.times.map(time => time.label)).toEqual(['09h', '09h30', '10h', '10h30', '11h', '11h30', '12h'])
    expect(getPlanningGmInitials(items[0]!, members)).toBe('TT')
    expect(getPlanningGmBadges(items[0]!, members)).toEqual([{
      externalId: 'gm-thibaut',
      name: 'Thibaut Tourte',
      initials: 'TT',
      color: '#123456'
    }])
  })

  it('uses each GM color and chooses readable black or white initials', () => {
    expect(getPlanningGmBadgeStyle('#EDED0E')).toEqual({ backgroundColor: '#EDED0E', color: '#000000' })
    expect(getPlanningGmBadgeStyle('#123456')).toEqual({ backgroundColor: '#123456', color: '#FFFFFF' })
    expect(getPlanningGmBadgeStyle(null)).toEqual({ backgroundColor: '#6B7280', color: '#FFFFFF' })
  })

  it('uses responsive markers while keeping bookings positioned on their exact real duration', () => {
    const item = createItem({
      cacheKey: 'duration',
      id: 'duration',
      start: '2026-09-03 18:05:00',
      end: '2026-09-03 18:35:00',
      isBooked: true
    })
    const landscapeGrid = buildFullPlanningGrid([item], 30)
    const portraitGrid = buildFullPlanningGrid([item], 60)
    const landscapePosition = getFullPlanningGridPosition(item, landscapeGrid)
    const portraitPosition = getFullPlanningGridPosition(item, portraitGrid)

    expect(landscapeGrid.times.map(time => time.label)).toEqual(['18h', '18h30'])
    expect(portraitGrid.times.map(time => time.label)).toEqual(['18h'])
    expect(landscapeGrid.durationMinutes).toBe(60)
    expect(portraitGrid.durationMinutes).toBe(60)
    expect(landscapePosition?.leftPercent).toBeCloseTo(8.3333, 3)
    expect(landscapePosition?.widthPercent).toBeCloseTo(50, 3)
    expect(portraitPosition?.leftPercent).toBeCloseTo(8.3333, 3)
    expect(portraitPosition?.widthPercent).toBeCloseTo(50, 3)
  })

  it('positions and advances the real-time line only inside the displayed grid', () => {
    const grid = buildFullPlanningGrid([createItem({ start: '2026-09-03 10:00:00', end: '2026-09-03 12:00:00' })])
    expect(getFullPlanningCurrentTimePosition('2026-09-03 11:00:00', grid)?.leftPercent).toBeCloseTo(50)
    expect(getFullPlanningCurrentTimePosition('2026-09-04 11:00:00', grid)).toBeNull()
    expect(advanceFullPlanningLocalTimestamp('2026-09-03 10:59:30', 90_000)).toBe('2026-09-03 11:01:00')
  })

  it('stacks overlapping games into the minimum number of room lanes', () => {
    const layout = buildFullPlanningRoomLayout([
      createItem({ cacheKey: 'first', id: 'first', start: '2026-09-03 18:00:00', end: '2026-09-03 19:00:00' }),
      createItem({ cacheKey: 'second', id: 'second', start: '2026-09-03 18:30:00', end: '2026-09-03 19:30:00' }),
      createItem({ cacheKey: 'third', id: 'third', start: '2026-09-03 18:45:00', end: '2026-09-03 19:15:00' }),
      createItem({ cacheKey: 'fourth', id: 'fourth', start: '2026-09-03 19:30:00', end: '2026-09-03 20:00:00' })
    ])

    expect(layout.laneCount).toBe(3)
    expect(Object.fromEntries(layout.items.map(entry => [entry.item.cacheKey, entry.lane]))).toEqual({
      first: 0,
      second: 1,
      third: 2,
      fourth: 0
    })
  })

  it('keeps back-to-back games on the same room lane', () => {
    const layout = buildFullPlanningRoomLayout([
      createItem({ cacheKey: 'first', id: 'first', start: '2026-09-03 18:00:00', end: '2026-09-03 19:00:00' }),
      createItem({ cacheKey: 'second', id: 'second', start: '2026-09-03 19:00:00', end: '2026-09-03 20:00:00' })
    ])

    expect(layout.laneCount).toBe(1)
    expect(layout.items.map(entry => entry.lane)).toEqual([0, 0])
  })
  it('classifies past/current/future list entries and places one divider after past games', () => {
    const entries = [
      { item: createItem({ cacheKey: 'past', start: '2026-09-03 10:00:00', end: '2026-09-03 11:00:00' }), counterpart: 'Alpha' },
      { item: createItem({ cacheKey: 'current', start: '2026-09-03 11:30:00', end: '2026-09-03 12:30:00' }), counterpart: 'Beta' },
      { item: createItem({ cacheKey: 'future', start: '2026-09-03 13:00:00', end: '2026-09-03 14:00:00' }), counterpart: 'Gamma' }
    ]
    const now = '2026-09-03 12:00:00'

    expect(getFullPlanningTemporalState(entries[0]!.item, now)).toBe('past')
    expect(getFullPlanningTemporalState(entries[1]!.item, now)).toBe('current')
    expect(getFullPlanningTemporalState(entries[2]!.item, now)).toBe('future')
    expect(entries.map((_, index) => shouldShowFullPlanningNowDivider(entries, index, now))).toEqual([false, true, false])
  })

  it('only displays En appel for future unbooked slots in the detail modal', () => {
    const now = '2026-09-03 12:00:00'
    expect(shouldShowFullPlanningDetailOnCall(createItem({ start: '2026-09-03 13:00:00', end: '2026-09-03 14:00:00' }), now)).toBe(true)
    expect(shouldShowFullPlanningDetailOnCall(createItem({ isBooked: true, start: '2026-09-03 13:00:00', end: '2026-09-03 14:00:00' }), now)).toBe(false)
    expect(shouldShowFullPlanningDetailOnCall(createItem({ start: '2026-09-03 11:30:00', end: '2026-09-03 12:30:00' }), now)).toBe(false)
    expect(shouldShowFullPlanningDetailOnCall(createItem({ start: '2026-09-03 10:00:00', end: '2026-09-03 11:00:00' }), now)).toBe(false)
  })

  it('shifts planning header dates as calendar days across month boundaries', () => {
    expect(shiftFullPlanningDayKey('2026-09-01', -1)).toBe('2026-08-31')
    expect(shiftFullPlanningDayKey('2026-12-31', 1)).toBe('2027-01-01')
  })

  it('removes generated Planning comments already displayed in their dedicated sections', () => {
    const duplicate = createItem({
      bookingObservation: 'Prévoir une table',
      clientObservation: 'Anniversaire',
      observations: 'Observation : Prévoir une table\nClient : Anniversaire'
    })
    expect(getUniquePlanningObservation(duplicate)).toBeNull()
    expect(getUniquePlanningObservation(createItem({ observations: 'Information planning distincte' }))).toBe('Information planning distincte')
  })

})
