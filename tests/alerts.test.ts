import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createDatabase,
  createUser,
  insertLocation,
  mergeEscapeRooms,
  replaceGmMembers,
  replacePlanningCache,
  setUserNotificationOptions,
  upsertUserGmProfile
} from '../src/backend/lib/database.js'
import { getAlertOperationalDayKey, getAlertOperationalWeekday, getCurrentAlertRoomId, isInsideGmAlertShift, sendGmAlert, sendGmArrivalAlert } from '../src/backend/services/alertService.js'
import type { LogService } from '../src/backend/services/logService.js'
import type { NotificationService } from '../src/backend/services/notificationService.js'
import type { PlanningItem } from '../src/backend/types.js'

const directories: string[] = []

// Build one planning item with enough information for alert-window filtering.
const createPlanningItem = (cacheKey: string, start: string, end: string, gmExternalId: string, isBooked = false): PlanningItem => ({
  id: cacheKey,
  cacheKey,
  start,
  end,
  roomId: 'room-1',
  roomName: 'Salle test',
  gmExternalIds: [gmExternalId],
  isBooked,
  playerCount: null,
  teamCount: null,
  customerName: null,
  paymentStatus: 'not_applicable',
  remainingDue: null,
  amountPaid: null,
  amountTotal: null,
  bookingId: null,
  bookingReference: null,
  bookingSource: null
})

afterEach(() => {
  vi.useRealTimers()

  while (directories.length) {
    const directory = directories.pop()
    if (directory) rmSync(directory, { recursive: true, force: true })
  }
})

describe('GM alert operational windows', () => {
  it('keeps times before 06:00 on the previous operational day', () => {
    expect(getAlertOperationalDayKey('2026-08-08 05:59:00')).toBe('2026-08-07')
    expect(getAlertOperationalDayKey('2026-08-08 06:00:00')).toBe('2026-08-08')
    expect(getAlertOperationalWeekday('2026-08-08 02:00:00')).toBe('fri')
  })

  it('keeps long gaps inside the first-game to last-game alert window', () => {
    const schedule = [
      { start: '2026-08-08 10:00:00', end: '2026-08-08 11:00:00' },
      { start: '2026-08-08 22:00:00', end: '2026-08-08 23:00:00' },
      { start: '2026-08-09 01:00:00', end: '2026-08-09 02:00:00' }
    ]

    expect(isInsideGmAlertShift('2026-08-08 09:00:00', schedule)).toBe(true)
    expect(isInsideGmAlertShift('2026-08-08 16:00:00', schedule)).toBe(true)
    expect(isInsideGmAlertShift('2026-08-09 02:59:00', schedule)).toBe(true)
    expect(isInsideGmAlertShift('2026-08-09 03:01:00', schedule)).toBe(false)
  })


  it('suggests only the booked room currently assigned to the sender within the ten-minute tolerance', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-08-08T16:00:00.000Z'))

    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-alert-room-'))
    directories.push(dataDir)
    const database = createDatabase(dataDir)

    try {
      const locationId = insertLocation(database, { label: 'The Hostel', baseUrl: 'https://thehostel.4escape.io' })
      const senderId = createUser(database, 'sender-room@example.com', 'hash', false)
      replaceGmMembers(database, locationId, [
        { externalId: 'gm-sender', name: 'GM Sender' },
        { externalId: 'gm-other', name: 'GM Other' }
      ])
      upsertUserGmProfile(database, senderId, locationId, 'gm-sender')
      mergeEscapeRooms(database, locationId, [
        { externalId: 'room-1', name: 'Salle réservée' },
        { externalId: 'room-2', name: 'Salle libre' }
      ])
      replacePlanningCache(database, locationId, [
        createPlanningItem('unbooked-sender', '2026-08-08 17:30:00', '2026-08-08 18:30:00', 'gm-sender'),
        { ...createPlanningItem('booked-other', '2026-08-08 17:00:00', '2026-08-08 19:00:00', 'gm-other', true), roomId: 'room-2' },
        createPlanningItem('booked-sender', '2026-08-08 17:10:00', '2026-08-08 19:10:00', 'gm-sender', true)
      ], { start: '2026-08-08', end: '2026-08-09' })

      expect(getCurrentAlertRoomId(database, 'Europe/Paris', senderId, locationId)).toBe('room-1')

      vi.setSystemTime(new Date('2026-08-08T14:59:00.000Z'))
      expect(getCurrentAlertRoomId(database, 'Europe/Paris', senderId, locationId)).toBeNull()

      vi.setSystemTime(new Date('2026-08-08T17:20:00.000Z'))
      expect(getCurrentAlertRoomId(database, 'Europe/Paris', senderId, locationId)).toBe('room-1')

      vi.setSystemTime(new Date('2026-08-08T17:21:00.000Z'))
      expect(getCurrentAlertRoomId(database, 'Europe/Paris', senderId, locationId)).toBeNull()
    } finally {
      database.close()
    }
  })

  it('deduplicates a GM eligible both from the planning and from a support day', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-08-08T14:00:00.000Z'))

    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-alerts-'))
    directories.push(dataDir)
    const database = createDatabase(dataDir)

    try {
      const locationId = insertLocation(database, { label: 'The Hostel', baseUrl: 'https://thehostel.4escape.io' })
      const senderId = createUser(database, 'sender@example.com', 'hash', false)
      const onShiftAndSupportId = createUser(database, 'both@example.com', 'hash', false)
      const supportOnlyId = createUser(database, 'support@example.com', 'hash', false)
      const inactiveId = createUser(database, 'inactive@example.com', 'hash', false)

      replaceGmMembers(database, locationId, [
        { externalId: 'gm-sender', name: 'GM Sender' },
        { externalId: 'gm-both', name: 'GM Both' },
        { externalId: 'gm-inactive', name: 'GM Inactive' }
      ])
      upsertUserGmProfile(database, senderId, locationId, 'gm-sender')
      upsertUserGmProfile(database, onShiftAndSupportId, locationId, 'gm-both')
      upsertUserGmProfile(database, inactiveId, locationId, 'gm-inactive')

      mergeEscapeRooms(database, locationId, [{ externalId: 'room-1', name: 'Salle test' }])

      setUserNotificationOptions(database, onShiftAndSupportId, locationId, {
        enabled: false,
        alertsOnShiftEnabled: true,
        supportAlertEnabled: true,
        supportDays: ['sat']
      })
      setUserNotificationOptions(database, supportOnlyId, locationId, {
        enabled: true,
        alertsOnShiftEnabled: false,
        supportAlertEnabled: true,
        supportDays: ['sat']
      })
      setUserNotificationOptions(database, inactiveId, locationId, {
        enabled: true,
        alertsOnShiftEnabled: true,
        supportAlertEnabled: false,
        supportDays: ['fri', 'sat']
      })

      replacePlanningCache(database, locationId, [
        createPlanningItem('slot-morning', '2026-08-08 10:00:00', '2026-08-08 11:00:00', 'gm-both'),
        createPlanningItem('slot-evening', '2026-08-08 22:00:00', '2026-08-08 23:00:00', 'gm-both')
      ], { start: '2026-08-08', end: '2026-08-09' })

      const deliveredTo: number[] = []
      const notificationService = {
        buildTemplatePayload: vi.fn((
          _kind: 'gmAlert' | 'gmArrival',
          variables: Record<string, string>,
          options: { tag: string; url?: string; alertContext?: { locationId: number; roomId: string; alertType: string } }
        ) => ({
          title: variables.type,
          body: variables.message,
          tag: options.tag,
          url: options.url
        })),
        sendToUser: async (userId: number) => {
          deliveredTo.push(userId)
          return 1
        }
      } as unknown as NotificationService
      const logService = { write: () => undefined } as unknown as LogService

      const result = await sendGmAlert(
        database,
        notificationService,
        logService,
        'Europe/Paris',
        senderId,
        locationId,
        'room-1',
        'difficult_players'
      )

      expect(result).toEqual({ recipients: 2, sent: 2 })
      expect(deliveredTo.sort((a, b) => a - b)).toEqual([onShiftAndSupportId, supportOnlyId].sort((a, b) => a - b))
      expect(notificationService.buildTemplatePayload).toHaveBeenCalledTimes(2)
      expect(notificationService.buildTemplatePayload).toHaveBeenCalledWith(
        'gmAlert',
        expect.objectContaining({
          etablissement: 'The Hostel',
          type: 'Joueurs compliqués',
          salle: 'Salle test',
          gm: 'GM Sender'
        }),
        expect.objectContaining({
          url: '/',
          alertContext: {
            locationId,
            roomId: 'room-1',
            alertType: 'difficult_players'
          }
        })
      )

      deliveredTo.splice(0)
      vi.mocked(notificationService.buildTemplatePayload).mockClear()

      const arrivalResult = await sendGmArrivalAlert(
        database,
        notificationService,
        logService,
        'Europe/Paris',
        senderId,
        locationId,
        'room-1',
        'difficult_players'
      )

      expect(arrivalResult).toEqual({ recipients: 2, sent: 2 })
      expect(deliveredTo.sort((a, b) => a - b)).toEqual([onShiftAndSupportId, supportOnlyId].sort((a, b) => a - b))
      expect(notificationService.buildTemplatePayload).toHaveBeenCalledWith(
        'gmArrival',
        expect.objectContaining({
          etablissement: 'The Hostel',
          type: 'Joueurs compliqués',
          salle: 'Salle test',
          gm: 'GM Sender',
          message: "J'arrive"
        }),
        expect.objectContaining({ url: '/' })
      )
    } finally {
      database.close()
    }
  })
})
