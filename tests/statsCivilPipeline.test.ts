import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  createDatabase,
  insertLocation,
  listPlanningHistory,
  replacePlanningHistoryRange
} from '../src/backend/lib/database.js'
import { dedupeStatsItems } from '../src/backend/routes/stats.js'
import {
  filterPlanningItemsToWindow,
  mergeNormalizedPlanningItems,
  normalizePlanningSnapshotItems
} from '../src/backend/services/fourEscapeClient.js'

const gmExternalId = 'gm-civil-day'

const createRawBookedEvent = (bookingId: string, start: string, roomId: string) => ({
  _id: `event-${bookingId}`,
  start,
  roomId,
  slotId: `slot-${bookingId}`,
  className: `booked-event booking-${bookingId} gamemaster-${gmExternalId}`,
  slot: {
    _id: `slot-${bookingId}`,
    room: roomId,
    game_master: [gmExternalId],
    enabled: true
  },
  booking: {
    _id: bookingId,
    game_master: [gmExternalId],
    room_players: 4,
    enabled: true,
    archived: false
  }
})

describe('Stats civil-day pipeline across 4escape source pages', () => {
  it('counts every civil-day session once and preserves its local timestamp', () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-stats-civil-pipeline-'))
    const database = createDatabase(dataDir)

    try {
      const locationId = insertLocation(database, {
        label: 'Escape civil',
        baseUrl: 'https://civil-day.4escape.io'
      })
      const rooms = new Map([
        ['room-before', 'Salle avant'],
        ['room-midnight', 'Salle minuit'],
        ['room-before-six', 'Salle avant six heures'],
        ['room-six', 'Salle six heures'],
        ['room-end-of-day', 'Salle fin de journee'],
        ['room-after', 'Salle apres']
      ])

      // The 4escape page labelled A spans A 06:00 through B 06:00.
      const sourcePageA = {
        eventsData: [
          createRawBookedEvent('booking-before', '2026-08-10 23:59:59', 'room-before'),
          createRawBookedEvent('booking-midnight', '2026-08-11 00:00:00', 'room-midnight'),
          createRawBookedEvent('booking-before-six', '2026-08-11 05:59:59', 'room-before-six'),
          createRawBookedEvent('booking-six', '2026-08-11 06:00:00', 'room-six')
        ]
      }
      // The adjacent page repeats the boundary event and supplies the rest of civil day B.
      const sourcePageB = {
        eventsData: [
          createRawBookedEvent('booking-six', '2026-08-11 06:00:00', 'room-six'),
          createRawBookedEvent('booking-end-of-day', '2026-08-11 23:59:59', 'room-end-of-day'),
          createRawBookedEvent('booking-after', '2026-08-12 00:00:00', 'room-after')
        ]
      }
      const civilDayB = {
        start: '2026-08-11T00:00:00',
        end: '2026-08-12T00:00:00'
      }

      const normalizedPageA = normalizePlanningSnapshotItems(sourcePageA, rooms, 'Europe/Paris')
      const normalizedPageB = normalizePlanningSnapshotItems(sourcePageB, rooms, 'Europe/Paris')
      const mergedPages = mergeNormalizedPlanningItems([normalizedPageA, normalizedPageB])
      const civilDayItems = filterPlanningItemsToWindow(mergedPages, civilDayB)

      replacePlanningHistoryRange(
        database,
        locationId,
        civilDayB.start,
        civilDayB.end,
        civilDayItems,
        '2026-08-12T00:05:00.000Z'
      )

      const history = listPlanningHistory(database, locationId, '2026-08')
      const gmStatsItems = dedupeStatsItems(
        history
          .filter(item => item.isBooked)
          .filter(item => item.gmExternalIds.includes(gmExternalId))
          .map(item => ({
            cacheKey: item.cacheKey,
            start: item.start,
            roomId: item.roomId,
            roomName: item.roomName,
            bookingId: item.bookingId
          }))
      )

      expect(gmStatsItems).toHaveLength(4)
      expect(gmStatsItems.map(item => item.start)).toEqual([
        '2026-08-11 00:00:00',
        '2026-08-11 05:59:59',
        '2026-08-11 06:00:00',
        '2026-08-11 23:59:59'
      ])
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })
})
