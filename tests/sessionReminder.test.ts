import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  createDatabase,
  createUser,
  insertLocation,
  markUserLocationVerified,
  replaceGmMembers,
  replacePlanningCache,
  setUserNotificationOptions
} from '../src/backend/lib/database.js'
import type { PlanningItem } from '../src/backend/types.js'
import {
  runSessionReminderStartupSequence,
  runSessionRemindersWhenReady
} from '../src/backend/jobs/sessionReminder.js'
import {
  formatSessionReminderLead,
  getDueSessionReminderCandidates,
  getFirstSessionByOperationalDay,
  getSessionReminderDelivery,
  parseSessionReminderInstant,
  purgeSessionReminderDeliveries,
  sendDueSessionReminders
} from '../src/backend/services/sessionReminderService.js'
import { LogService } from '../src/backend/services/logService.js'
import { NotificationService } from '../src/backend/services/notificationService.js'

// Build the smallest complete planning row needed by the reminder evaluator.
const createItem = (cacheKey: string, start: string, gmExternalId = 'gm-1'): PlanningItem => ({
  id: cacheKey,
  cacheKey,
  start,
  end: null,
  roomId: 'room-1',
  roomName: 'Salle test',
  gmExternalIds: [gmExternalId],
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
  bookingSource: null
})

describe('session reminder scheduling', () => {
  it('waits for startup planning synchronization before catch-up and cron evaluation', async () => {
    const events: string[] = []
    let releasePlanning = () => {}
    let releaseReadiness = () => {}
    const planningGate = new Promise<void>(resolve => {
      releasePlanning = resolve
    })
    const readiness = new Promise<void>(resolve => {
      releaseReadiness = resolve
    })
    const startup = runSessionReminderStartupSequence(
      async () => {
        events.push('planning-start')
        await planningGate
        events.push('planning-end')
      },
      async () => {
        events.push('startup-reminders')
      }
    )
    const cron = runSessionRemindersWhenReady(readiness, async () => {
      events.push('cron-reminders')
    })

    await Promise.resolve()
    expect(events).toEqual(['planning-start'])

    releasePlanning()
    await startup
    expect(events).toEqual(['planning-start', 'planning-end', 'startup-reminders'])

    releaseReadiness()
    await cron
    expect(events).toEqual(['planning-start', 'planning-end', 'startup-reminders', 'cron-reminders'])

    await runSessionRemindersWhenReady(Promise.resolve(), async () => {
      events.push('closing-reminders')
    }, () => true)
    expect(events).not.toContain('closing-reminders')
  })

  it('keeps only the first assigned session of each 06:00 operational day', () => {
    const firstByDay = getFirstSessionByOperationalDay([
      createItem('late', '2026-08-08 21:00:00'),
      createItem('after-midnight', '2026-08-09 00:20:00'),
      createItem('first', '2026-08-08 08:00:00'),
      createItem('next-day', '2026-08-09 06:00:00')
    ])

    expect([...firstByDay.entries()].map(([day, item]) => [day, item.cacheKey])).toEqual([
      ['2026-08-08', 'first'],
      ['2026-08-09', 'next-day']
    ])
  })

  it('fires at the exact lead boundary and never at or after the session start', () => {
    const schedule = [
      createItem('first', '2026-08-08 08:00:00'),
      createItem('second', '2026-08-08 10:00:00')
    ]

    expect(getDueSessionReminderCandidates(
      schedule,
      new Date('2026-08-08T03:59:59.000Z'),
      120,
      'Europe/Paris'
    )).toEqual([])
    expect(getDueSessionReminderCandidates(
      schedule,
      new Date('2026-08-08T04:00:00.000Z'),
      120,
      'Europe/Paris'
    )
      .map(candidate => candidate.item.cacheKey)).toEqual(['first'])
    expect(getDueSessionReminderCandidates(
      schedule,
      new Date('2026-08-08T06:00:00.000Z'),
      120,
      'Europe/Paris'
    )).toEqual([])
  })

  it('can remind before midnight for a first game after midnight on the previous GM day', () => {
    const candidates = getDueSessionReminderCandidates(
      [createItem('midnight', '2026-08-09 00:20:00')],
      new Date('2026-08-08T20:20:00.000Z'),
      120,
      'Europe/Paris'
    )

    expect(candidates).toHaveLength(1)
    expect(candidates[0]?.operationalDayKey).toBe('2026-08-08')
  })

  it('converts 4escape wall clocks to real instants across Europe/Paris DST changes', () => {
    expect(parseSessionReminderInstant('2026-03-29 03:30:00', 'Europe/Paris')?.toISOString())
      .toBe('2026-03-29T01:30:00.000Z')
    expect(parseSessionReminderInstant('2026-03-29 02:30:00', 'Europe/Paris')).toBeNull()
    expect(parseSessionReminderInstant('2026-10-25 02:30:00', 'Europe/Paris')?.toISOString())
      .toBe('2026-10-25T00:30:00.000Z')
    expect(parseSessionReminderInstant('2026-10-25 03:30:00', 'Europe/Paris')?.toISOString())
      .toBe('2026-10-25T02:30:00.000Z')
  })

  it('uses elapsed time rather than pseudo-UTC wall-clock differences at DST boundaries', () => {
    const springSession = [createItem('spring', '2026-03-29 03:30:00')]
    const autumnSession = [createItem('autumn', '2026-10-25 03:30:00')]

    expect(getDueSessionReminderCandidates(
      springSession,
      new Date('2026-03-29T00:30:00.000Z'),
      60,
      'Europe/Paris'
    ).map(candidate => candidate.item.cacheKey)).toEqual(['spring'])
    expect(getDueSessionReminderCandidates(
      autumnSession,
      new Date('2026-10-25T00:29:59.000Z'),
      120,
      'Europe/Paris'
    )).toEqual([])
    expect(getDueSessionReminderCandidates(
      autumnSession,
      new Date('2026-10-25T00:30:00.000Z'),
      120,
      'Europe/Paris'
    ).map(candidate => candidate.item.cacheKey)).toEqual(['autumn'])
  })

  it('renders the configured duration placeholder as HH:mm', () => {
    expect(formatSessionReminderLead(120)).toBe('02:00')
    expect(formatSessionReminderLead(95)).toBe('01:35')
  })

  it('sends one durable reminder for the first assigned game, including an unbooked slot', async () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-session-reminder-'))
    const database = createDatabase(dataDir)

    try {
      const userId = createUser(database, 'gm@example.com', 'hash', false)
      const locationId = insertLocation(database, { label: 'The Hostel', baseUrl: 'https://thehostel.4escape.io' })
      replaceGmMembers(database, locationId, [{ externalId: 'gm-1', name: 'Alexandre' }])
      markUserLocationVerified(database, userId, locationId, 'gm-1')
      setUserNotificationOptions(database, userId, locationId, {
        enabled: false,
        sessionReminderEnabled: true,
        sessionReminderLeadMinutes: 120,
        alertsOnShiftEnabled: false,
        supportAlertEnabled: false,
        supportDays: []
      })
      replacePlanningCache(database, locationId, [
        createItem('first-unbooked', '2026-08-08 08:00:00'),
        createItem('later-booked', '2026-08-08 11:00:00')
      ], { start: '2026-08-08 06:00:00', end: '2026-08-09 06:00:00' })

      const logService = new LogService(dataDir, database, 'Europe/Paris')
      const notificationService = new NotificationService(dataDir, database, logService, 'mailto:test@4gms.local')
      const sendSpy = vi.spyOn(notificationService, 'sendToUser').mockResolvedValue(1)
      const buildSpy = vi.spyOn(notificationService, 'buildTemplatePayload')
      const now = new Date('2026-08-08T04:00:00.000Z')

      await expect(sendDueSessionReminders(database, 'Europe/Paris', notificationService, logService, now))
        .resolves.toEqual({ attempted: 1, delivered: 1 })
      await expect(sendDueSessionReminders(database, 'Europe/Paris', notificationService, logService, now))
        .resolves.toEqual({ attempted: 0, delivered: 0 })

      expect(sendSpy).toHaveBeenCalledTimes(1)
      expect(buildSpy).toHaveBeenCalledWith(
        'sessionReminder',
        expect.objectContaining({
          etablissement: 'The Hostel',
          jour: 'sam.',
          date: '08/08',
          heure: '08:00',
          salle: 'Salle test',
          delai: '02:00'
        }),
        expect.objectContaining({
          bookingUrl: expect.stringContaining('focus=first-unbooked')
        })
      )
      expect(getSessionReminderDelivery(database, userId, locationId, '2026-08-08')).toMatchObject({
        attempts: 1,
        sessionCacheKey: 'first-unbooked',
        deliveredAt: now.toISOString()
      })
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('does not let an obsolete in-flight claim complete a replacement first session', async () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-session-reminder-claim-'))
    const database = createDatabase(dataDir)

    try {
      const userId = createUser(database, 'claim@example.com', 'hash', false)
      const locationId = insertLocation(database, { label: 'The Hostel', baseUrl: 'https://thehostel.4escape.io' })
      replaceGmMembers(database, locationId, [{ externalId: 'gm-1', name: 'Alexandre' }])
      markUserLocationVerified(database, userId, locationId, 'gm-1')
      setUserNotificationOptions(database, userId, locationId, {
        enabled: false,
        sessionReminderEnabled: true,
        sessionReminderLeadMinutes: 120,
        alertsOnShiftEnabled: false,
        supportAlertEnabled: false,
        supportDays: []
      })
      replacePlanningCache(database, locationId, [
        createItem('obsolete-first', '2026-08-08 08:00:00')
      ], { start: '2026-08-08 06:00:00', end: '2026-08-09 06:00:00' })

      const logService = new LogService(dataDir, database, 'Europe/Paris')
      const notificationService = new NotificationService(dataDir, database, logService, 'mailto:test@4gms.local')
      let resolveObsoleteSend = (_sent: number) => {}
      const obsoleteSend = new Promise<number>(resolve => {
        resolveObsoleteSend = resolve
      })
      const sendSpy = vi.spyOn(notificationService, 'sendToUser')
        .mockImplementationOnce(() => obsoleteSend)
        .mockResolvedValueOnce(1)
      const firstNow = new Date('2026-08-08T04:00:00.000Z')
      const replacementNow = new Date('2026-08-08T04:01:00.000Z')
      const obsoleteRun = sendDueSessionReminders(
        database,
        'Europe/Paris',
        notificationService,
        logService,
        firstNow
      )

      await vi.waitFor(() => expect(sendSpy).toHaveBeenCalledTimes(1))
      replacePlanningCache(database, locationId, [
        createItem('replacement-first', '2026-08-08 08:00:00')
      ], { start: '2026-08-08 06:00:00', end: '2026-08-09 06:00:00' })

      await expect(sendDueSessionReminders(
        database,
        'Europe/Paris',
        notificationService,
        logService,
        replacementNow
      )).resolves.toEqual({ attempted: 0, delivered: 0 })
      expect(sendSpy).toHaveBeenCalledTimes(1)

      resolveObsoleteSend(1)
      await expect(obsoleteRun).resolves.toEqual({ attempted: 1, delivered: 1 })
      expect(getSessionReminderDelivery(database, userId, locationId, '2026-08-08')).toMatchObject({
        sessionCacheKey: 'obsolete-first',
        attempts: 1,
        deliveredAt: firstNow.toISOString()
      })

      await expect(sendDueSessionReminders(
        database,
        'Europe/Paris',
        notificationService,
        logService,
        new Date(replacementNow.getTime() + 1_000)
      )).resolves.toEqual({ attempted: 1, delivered: 1 })
      expect(sendSpy).toHaveBeenCalledTimes(2)
      expect(getSessionReminderDelivery(database, userId, locationId, '2026-08-08')).toMatchObject({
        sessionCacheKey: 'replacement-first',
        attempts: 1,
        deliveredAt: new Date(replacementNow.getTime() + 1_000).toISOString()
      })
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it.each([
    ['the same session', 'first-session'],
    ['a replacement session', 'obsolete-session']
  ])('reclaims an orphaned in-flight claim for %s after ten minutes', async (_label, claimedCacheKey) => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-session-reminder-orphan-'))
    const database = createDatabase(dataDir)

    try {
      const userId = createUser(database, 'orphan@example.com', 'hash', false)
      const locationId = insertLocation(database, { label: 'The Hostel', baseUrl: 'https://thehostel.4escape.io' })
      replaceGmMembers(database, locationId, [{ externalId: 'gm-1', name: 'Alexandre' }])
      markUserLocationVerified(database, userId, locationId, 'gm-1')
      setUserNotificationOptions(database, userId, locationId, {
        enabled: false,
        sessionReminderEnabled: true,
        sessionReminderLeadMinutes: 120,
        alertsOnShiftEnabled: false,
        supportAlertEnabled: false,
        supportDays: []
      })
      replacePlanningCache(database, locationId, [
        createItem('first-session', '2026-08-08 08:00:00')
      ], { start: '2026-08-08 06:00:00', end: '2026-08-09 06:00:00' })
      database.prepare(`
        INSERT INTO session_reminder_deliveries (
          user_id, location_id, operational_day_key, session_cache_key,
          attempts, last_attempt_at, delivered_at, last_error
        ) VALUES (?, ?, ?, ?, 1, ?, NULL, NULL)
      `).run(userId, locationId, '2026-08-08', claimedCacheKey, '2026-08-08T03:49:59.000Z')

      const logService = new LogService(dataDir, database, 'Europe/Paris')
      const notificationService = new NotificationService(dataDir, database, logService, 'mailto:test@4gms.local')
      const sendSpy = vi.spyOn(notificationService, 'sendToUser').mockResolvedValue(1)
      const now = new Date('2026-08-08T04:00:00.000Z')

      await expect(sendDueSessionReminders(database, 'Europe/Paris', notificationService, logService, now))
        .resolves.toEqual({ attempted: 1, delivered: 1 })
      expect(sendSpy).toHaveBeenCalledTimes(1)
      expect(getSessionReminderDelivery(database, userId, locationId, '2026-08-08')).toMatchObject({
        sessionCacheKey: 'first-session',
        attempts: claimedCacheKey === 'first-session' ? 2 : 1,
        deliveredAt: now.toISOString()
      })
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('purges delivery claims older than 90 days while retaining the boundary', () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-session-reminder-purge-'))
    const database = createDatabase(dataDir)

    try {
      const userId = createUser(database, 'purge@example.com', 'hash', false)
      const locationId = insertLocation(database, { label: 'The Hostel', baseUrl: 'https://thehostel.4escape.io' })
      const now = new Date('2026-08-08T12:00:00.000Z')
      const oldTimestamp = new Date(now.getTime() - 91 * 24 * 60 * 60 * 1000).toISOString()
      const boundaryTimestamp = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000).toISOString()
      const insertDelivery = database.prepare(`
        INSERT INTO session_reminder_deliveries (
          user_id, location_id, operational_day_key, session_cache_key,
          attempts, last_attempt_at, delivered_at, last_error
        ) VALUES (?, ?, ?, ?, 1, ?, ?, NULL)
      `)

      insertDelivery.run(userId, locationId, '2026-05-09', 'old', oldTimestamp, oldTimestamp)
      insertDelivery.run(userId, locationId, '2026-05-10', 'boundary', boundaryTimestamp, boundaryTimestamp)

      expect(purgeSessionReminderDeliveries(database, now)).toBe(1)
      expect(getSessionReminderDelivery(database, userId, locationId, '2026-05-09')).toBeUndefined()
      expect(getSessionReminderDelivery(database, userId, locationId, '2026-05-10')).toMatchObject({
        sessionCacheKey: 'boundary'
      })
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })
})
