import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  createDatabase,
  createUser,
  getUserNotificationPreference,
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
  getSessionReminderDelivery,
  parseSessionReminderInstant,
  purgeSessionReminderDeliveries,
  sendDueSessionReminders
} from '../src/backend/services/sessionReminderService.js'
import { beginPlanningSyncRun, finishPlanningSyncRun } from '../src/backend/services/planningSyncHistory.js'
import { parseSessionReminderPreferences } from '../src/backend/services/sessionReminderPreferences.js'
import { LogService } from '../src/backend/services/logService.js'
import { NotificationService } from '../src/backend/services/notificationService.js'

const createItem = (cacheKey: string, start: string, overrides: Partial<PlanningItem> = {}): PlanningItem => ({
  id: cacheKey,
  cacheKey,
  start,
  end: null,
  roomId: 'room-1',
  roomName: 'Salle test',
  gmExternalIds: ['gm-1'],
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
  availableOnCall: true,
  ...overrides
})

const createBookedItem = (
  cacheKey: string,
  start: string,
  paymentStatus: PlanningItem['paymentStatus'] = 'paid',
  overrides: Partial<PlanningItem> = {}
) => createItem(cacheKey, start, {
  isBooked: true,
  playerCount: 4,
  customerName: 'Camille',
  paymentStatus,
  amountPaid: 100,
  amountTotal: 120,
  bookingId: `booking-${cacheKey}`,
  availableOnCall: false,
  ...overrides
})

describe('session reminder scheduling', () => {
  it('waits for startup planning synchronization before catch-up and cron evaluation', async () => {
    const events: string[] = []
    let releasePlanning = () => {}
    let releaseReadiness = () => {}
    const planningGate = new Promise<void>(resolve => { releasePlanning = resolve })
    const readiness = new Promise<void>(resolve => { releaseReadiness = resolve })
    const startup = runSessionReminderStartupSequence(
      async () => {
        events.push('planning-start')
        await planningGate
        events.push('planning-end')
      },
      async () => { events.push('startup-reminders') }
    )
    const cron = runSessionRemindersWhenReady(readiness, async () => { events.push('cron-reminders') })

    await Promise.resolve()
    expect(events).toEqual(['planning-start'])
    releasePlanning()
    await startup
    releaseReadiness()
    await cron
    expect(events).toEqual(['planning-start', 'planning-end', 'startup-reminders', 'cron-reminders'])

    await runSessionRemindersWhenReady(Promise.resolve(), async () => {
      events.push('closing-reminders')
    }, () => true)
    expect(events).not.toContain('closing-reminders')
  })

  it('selects the first assigned slot of the day even when it is free and not marked on-call', () => {
    const items = [
      createItem('regular-earlier', '2026-08-08 07:30:00', { availableOnCall: false }),
      createItem('next-on-call', '2026-08-08 08:00:00'),
      createItem('later-on-call', '2026-08-08 10:00:00')
    ]

    expect(getDueSessionReminderCandidates(
      items,
      new Date('2026-08-08T03:29:59.000Z'),
      120,
      'Europe/Paris',
      'on_call'
    )).toEqual([])
    expect(getDueSessionReminderCandidates(
      items,
      new Date('2026-08-08T03:30:00.000Z'),
      120,
      'Europe/Paris',
      'on_call'
    ).map(candidate => candidate.item.cacheKey)).toEqual(['regular-earlier'])
    expect(getDueSessionReminderCandidates(
      items,
      new Date('2026-08-08T06:00:00.000Z'),
      120,
      'Europe/Paris',
      'on_call'
    )).toEqual([])
  })

  it('does not catch up a missed reminder after the configured boundary', () => {
    expect(getDueSessionReminderCandidates(
      [createItem('on-call-1355', '2026-10-29 13:55:00')],
      new Date('2026-10-29T11:27:00.000Z'),
      720,
      'Europe/Paris',
      'on_call'
    )).toEqual([])

    expect(getDueSessionReminderCandidates(
      [createBookedItem('new-booking-1345', '2026-10-29 13:45:00')],
      new Date('2026-10-29T11:00:00.000Z'),
      120,
      'Europe/Paris',
      'booked'
    )).toEqual([])
  })

  it('selects only the first reserved game of each block separated by an astreinte', () => {
    const items = [
      createItem('open', '2026-08-08 07:00:00', { availableOnCall: false }),
      createBookedItem('anonymous', '2026-08-08 07:15:00', 'paid', { customerName: 'ANONYMOUS' }),
      createBookedItem('technical-closure', '2026-08-08 07:30:00', 'unknown', {
        customerName: 'FERMETURE',
        playerCount: null,
        amountPaid: null,
        amountTotal: null,
        remainingDue: null,
        bookingReference: null
      }),
      createBookedItem('unknown-payment', '2026-08-08 07:45:00', 'unknown'),
      createBookedItem('first-booked', '2026-08-08 08:00:00', 'unpaid'),
      createBookedItem('consecutive-booked', '2026-08-08 09:00:00', 'paid'),
      createItem('separator-on-call', '2026-08-08 10:00:00'),
      createBookedItem('separated-booked', '2026-08-08 11:00:00', 'paid'),
      createBookedItem('second-consecutive', '2026-08-08 12:00:00', 'paid')
    ]

    expect(getDueSessionReminderCandidates(
      items,
      new Date('2026-08-08T05:00:00.000Z'),
      60,
      'Europe/Paris',
      'booked'
    ).map(candidate => candidate.item.cacheKey)).toEqual(['first-booked'])

    expect(getDueSessionReminderCandidates(
      items,
      new Date('2026-08-08T08:00:00.000Z'),
      60,
      'Europe/Paris',
      'booked'
    ).map(candidate => candidate.item.cacheKey)).toEqual(['separated-booked'])
  })

  it('converts wall clocks to real instants and uses elapsed time across Europe/Paris DST changes', () => {
    expect(parseSessionReminderInstant('2026-03-29 03:30:00', 'Europe/Paris')?.toISOString())
      .toBe('2026-03-29T01:30:00.000Z')
    expect(parseSessionReminderInstant('2026-03-29 02:30:00', 'Europe/Paris')).toBeNull()
    expect(parseSessionReminderInstant('2026-10-25 02:30:00', 'Europe/Paris')?.toISOString())
      .toBe('2026-10-25T00:30:00.000Z')
    expect(parseSessionReminderInstant('2026-10-25 03:30:00', 'Europe/Paris')?.toISOString())
      .toBe('2026-10-25T02:30:00.000Z')

    expect(getDueSessionReminderCandidates(
      [createItem('autumn', '2026-10-25 03:30:00')],
      new Date('2026-10-25T00:30:00.000Z'),
      120,
      'Europe/Paris',
      'on_call'
    ).map(candidate => candidate.item.cacheKey)).toEqual(['autumn'])
  })

  it('validates at most three unique reminders per category and renders their readable delay', () => {
    expect(formatSessionReminderLead(120)).toBe('02h00')
    expect(formatSessionReminderLead(95)).toBe('01h35')
    expect(formatSessionReminderLead(5)).toBe('05 min')
    expect(formatSessionReminderLead(45)).toBe('45 min')
    expect(parseSessionReminderPreferences([
      { target: 'on_call', leadMinutes: 120 },
      { target: 'on_call', leadMinutes: 60 },
      { target: 'on_call', leadMinutes: 30 },
      { target: 'booked', leadMinutes: 45 }
    ])).toHaveLength(4)
    expect(() => parseSessionReminderPreferences([
      { target: 'booked', leadMinutes: 120 },
      { target: 'booked', leadMinutes: 90 },
      { target: 'booked', leadMinutes: 60 },
      { target: 'booked', leadMinutes: 30 }
    ])).toThrow('maximum 3')
    expect(() => parseSessionReminderPreferences([
      { target: 'on_call', leadMinutes: 60 },
      { target: 'on_call', leadMinutes: 60 }
    ])).toThrow('identiques')
    expect(() => parseSessionReminderPreferences([{ target: 'unknown', leadMinutes: 60 }])).toThrow('00:01')
  })

  it('sends and deduplicates multiple astreinte and booked reminders independently', async () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-session-reminder-'))
    const database = createDatabase(dataDir)

    try {
      const userId = createUser(database, 'gm@example.com', 'hash', false)
      const locationId = insertLocation(database, { label: 'The Hostel', baseUrl: 'https://thehostel.4escape.io' })
      replaceGmMembers(database, locationId, [{ externalId: 'gm-1', name: 'Alexandre' }])
      markUserLocationVerified(database, userId, locationId, 'gm-1')
      setUserNotificationOptions(database, userId, locationId, {
        enabled: false,
        sessionReminders: [
          { target: 'on_call', leadMinutes: 120 },
          { target: 'on_call', leadMinutes: 30 },
          { target: 'booked', leadMinutes: 60 }
        ],
        alertsOnShiftEnabled: false,
        supportAlertEnabled: false,
        supportDays: []
      })
      replacePlanningCache(database, locationId, [
        createItem('first-on-call', '2026-08-08 08:00:00'),
        createBookedItem('next-booked', '2026-08-08 09:00:00', 'unpaid')
      ], { start: '2026-08-08 06:00:00', end: '2026-08-09 06:00:00' })

      const logService = new LogService(dataDir, database, 'Europe/Paris')
      const notificationService = new NotificationService(dataDir, database, logService, 'mailto:test@4gms.local')
      const sendSpy = vi.spyOn(notificationService, 'sendToUser').mockResolvedValue(1)
      const buildSpy = vi.spyOn(notificationService, 'buildTemplatePayload')

      await expect(sendDueSessionReminders(database, 'Europe/Paris', notificationService, logService, new Date('2026-08-08T04:00:00.000Z')))
        .resolves.toEqual({ attempted: 1, delivered: 1 })
      await expect(sendDueSessionReminders(database, 'Europe/Paris', notificationService, logService, new Date('2026-08-08T05:30:00.000Z')))
        .resolves.toEqual({ attempted: 1, delivered: 1 })
      await expect(sendDueSessionReminders(database, 'Europe/Paris', notificationService, logService, new Date('2026-08-08T06:00:00.000Z')))
        .resolves.toEqual({ attempted: 1, delivered: 1 })
      await expect(sendDueSessionReminders(database, 'Europe/Paris', notificationService, logService, new Date('2026-08-08T06:00:01.000Z')))
        .resolves.toEqual({ attempted: 0, delivered: 0 })

      expect(sendSpy).toHaveBeenCalledTimes(3)
      expect(buildSpy).toHaveBeenCalledWith(
        'sessionReminder',
        expect.objectContaining({ type_rappel: 'Astreinte', statut: 'Non réservé', delai: '02h00', heure: '08h00', relative_date: 'Aujourd’hui' }),
        expect.objectContaining({ tag: expect.stringContaining('on_call-120-first-on-call') })
      )
      expect(buildSpy).toHaveBeenCalledWith(
        'sessionReminder',
        expect.objectContaining({ type_rappel: 'Partie réservée', statut: 'Paiement incomplet', delai: '01h00', heure: '09h00', relative_date: 'Aujourd’hui' }),
        expect.objectContaining({ tag: expect.stringContaining('booked-60-next-booked') })
      )
      expect(getSessionReminderDelivery(database, userId, locationId, '2026-08-08', 'on_call', 120)).toMatchObject({
        attempts: 1,
        sessionCacheKey: 'first-on-call',
        deliveredAt: '2026-08-08T04:00:00.000Z'
      })
      expect(getSessionReminderDelivery(database, userId, locationId, '2026-08-08', 'booked', 60)).toMatchObject({
        attempts: 1,
        sessionCacheKey: 'next-booked',
        deliveredAt: '2026-08-08T06:00:00.000Z'
      })
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('retries one failed rule only after ten minutes and stops after delivery', async () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-session-reminder-retry-'))
    const database = createDatabase(dataDir)

    try {
      const userId = createUser(database, 'retry@example.com', 'hash', false)
      const locationId = insertLocation(database, { label: 'The Hostel', baseUrl: 'https://retry.4escape.io' })
      replaceGmMembers(database, locationId, [{ externalId: 'gm-1', name: 'Alexandre' }])
      markUserLocationVerified(database, userId, locationId, 'gm-1')
      setUserNotificationOptions(database, userId, locationId, {
        enabled: false,
        sessionReminders: [{ target: 'on_call', leadMinutes: 120 }],
        alertsOnShiftEnabled: false,
        supportAlertEnabled: false,
        supportDays: []
      })
      replacePlanningCache(database, locationId, [createItem('retry-session', '2026-08-08 08:00:00')], {
        start: '2026-08-08 06:00:00',
        end: '2026-08-09 06:00:00'
      })

      const logService = new LogService(dataDir, database, 'Europe/Paris')
      const notificationService = new NotificationService(dataDir, database, logService, 'mailto:test@4gms.local')
      vi.spyOn(notificationService, 'sendToUser').mockResolvedValueOnce(0).mockResolvedValue(1)
      const firstAttempt = new Date('2026-08-08T04:00:00.000Z')

      await expect(sendDueSessionReminders(database, 'Europe/Paris', notificationService, logService, firstAttempt))
        .resolves.toEqual({ attempted: 1, delivered: 0 })
      await expect(sendDueSessionReminders(database, 'Europe/Paris', notificationService, logService, new Date('2026-08-08T04:09:59.000Z')))
        .resolves.toEqual({ attempted: 0, delivered: 0 })
      await expect(sendDueSessionReminders(database, 'Europe/Paris', notificationService, logService, new Date('2026-08-08T04:10:00.000Z')))
        .resolves.toEqual({ attempted: 1, delivered: 1 })
      await expect(sendDueSessionReminders(database, 'Europe/Paris', notificationService, logService, new Date('2026-08-08T04:11:00.000Z')))
        .resolves.toEqual({ attempted: 0, delivered: 0 })
      expect(getSessionReminderDelivery(database, userId, locationId, '2026-08-08', 'on_call', 120)).toMatchObject({
        attempts: 2,
        deliveredAt: '2026-08-08T04:10:00.000Z'
      })
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('recovers an abandoned delivery lease without reopening late reminders that were never claimed', async () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-session-reminder-abandoned-'))
    const database = createDatabase(dataDir)

    try {
      const userId = createUser(database, 'abandoned@example.com', 'hash', false)
      const locationId = insertLocation(database, { label: 'The Hostel', baseUrl: 'https://abandoned.4escape.io' })
      replaceGmMembers(database, locationId, [{ externalId: 'gm-1', name: 'Alexandre' }])
      markUserLocationVerified(database, userId, locationId, 'gm-1')
      setUserNotificationOptions(database, userId, locationId, {
        enabled: false,
        sessionReminders: [{ target: 'on_call', leadMinutes: 120 }],
        alertsOnShiftEnabled: false,
        supportAlertEnabled: false,
        supportDays: []
      })
      replacePlanningCache(database, locationId, [createItem('abandoned-session', '2026-08-08 08:00:00')], {
        start: '2026-08-08 06:00:00',
        end: '2026-08-09 06:00:00'
      })
      database.prepare(`
        INSERT INTO session_reminder_deliveries_v3 (
          user_id, location_id, target, lead_minutes, operational_day_key, session_cache_key,
          attempts, last_attempt_at, delivered_at, last_error
        ) VALUES (?, ?, 'on_call', 120, '2026-08-08', 'abandoned-session', 1, '2026-08-08T04:00:00.000Z', NULL, NULL)
      `).run(userId, locationId)

      const logService = new LogService(dataDir, database, 'Europe/Paris')
      const notificationService = new NotificationService(dataDir, database, logService, 'mailto:test@4gms.local')
      const sendSpy = vi.spyOn(notificationService, 'sendToUser').mockResolvedValue(1)

      await expect(sendDueSessionReminders(database, 'Europe/Paris', notificationService, logService, new Date('2026-08-08T04:09:59.000Z')))
        .resolves.toEqual({ attempted: 0, delivered: 0 })
      await expect(sendDueSessionReminders(database, 'Europe/Paris', notificationService, logService, new Date('2026-08-08T04:10:00.000Z')))
        .resolves.toEqual({ attempted: 1, delivered: 1 })
      expect(sendSpy).toHaveBeenCalledTimes(1)
      expect(getSessionReminderDelivery(database, userId, locationId, '2026-08-08', 'on_call', 120)).toMatchObject({
        attempts: 2,
        deliveredAt: '2026-08-08T04:10:00.000Z'
      })
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('sends only one astreinte target per operational day and configured lead time', async () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-session-reminder-daily-on-call-'))
    const database = createDatabase(dataDir)

    try {
      const userId = createUser(database, 'daily-on-call@example.com', 'hash', false)
      const locationId = insertLocation(database, { label: 'The Hostel', baseUrl: 'https://daily-on-call.4escape.io' })
      replaceGmMembers(database, locationId, [{ externalId: 'gm-1', name: 'Alexandre' }])
      markUserLocationVerified(database, userId, locationId, 'gm-1')
      setUserNotificationOptions(database, userId, locationId, {
        enabled: false,
        sessionReminders: [{ target: 'on_call', leadMinutes: 120 }],
        alertsOnShiftEnabled: false,
        supportAlertEnabled: false,
        supportDays: []
      })
      replacePlanningCache(database, locationId, [
        createItem('first-on-call', '2026-08-08 08:00:00'),
        createItem('later-on-call', '2026-08-08 10:00:00'),
        createItem('next-day-on-call', '2026-08-09 08:00:00')
      ], { start: '2026-08-08 06:00:00', end: '2026-08-10 06:00:00' })

      const logService = new LogService(dataDir, database, 'Europe/Paris')
      const notificationService = new NotificationService(dataDir, database, logService, 'mailto:test@4gms.local')
      const sendSpy = vi.spyOn(notificationService, 'sendToUser').mockResolvedValue(1)

      await expect(sendDueSessionReminders(database, 'Europe/Paris', notificationService, logService, new Date('2026-08-08T04:00:00.000Z')))
        .resolves.toEqual({ attempted: 1, delivered: 1 })
      await expect(sendDueSessionReminders(database, 'Europe/Paris', notificationService, logService, new Date('2026-08-08T06:00:00.000Z')))
        .resolves.toEqual({ attempted: 0, delivered: 0 })
      await expect(sendDueSessionReminders(database, 'Europe/Paris', notificationService, logService, new Date('2026-08-09T04:00:00.000Z')))
        .resolves.toEqual({ attempted: 1, delivered: 1 })

      expect(sendSpy).toHaveBeenCalledTimes(2)
      expect(getSessionReminderDelivery(database, userId, locationId, '2026-08-08', 'on_call', 120)).toMatchObject({
        sessionCacheKey: 'first-on-call'
      })
      expect(getSessionReminderDelivery(database, userId, locationId, '2026-08-09', 'on_call', 120)).toMatchObject({
        sessionCacheKey: 'next-day-on-call'
      })
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('sends the hour-before reminder for a newly assigned 21:00 game and suppresses the two-hour reminder for 22:00', async () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-session-reminder-takeover-'))
    const database = createDatabase(dataDir)
    try {
      const userId = createUser(database, 'takeover@example.test', 'hash', false)
      const locationId = insertLocation(database, { label: 'Escape test', baseUrl: 'https://takeover.example.test' })
      replaceGmMembers(database, locationId, [{ externalId: 'gm-1', name: 'Alice' }, { externalId: 'gm-2', name: 'Camille' }])
      markUserLocationVerified(database, userId, locationId, 'gm-1')
      setUserNotificationOptions(database, userId, locationId, {
        enabled: false, alertsOnShiftEnabled: false, supportAlertEnabled: false, supportDays: [],
        sessionReminders: [{ target: 'booked', leadMinutes: 60 }, { target: 'booked', leadMinutes: 120 }]
      })
      const earlier = createBookedItem('takeover', '2026-10-18 21:00:00', 'paid', { gmExternalIds: ['gm-2'] })
      const later = createBookedItem('next-game', '2026-10-18 22:00:00')
      const range = { start: '2026-10-18T06:00:00', end: '2026-10-19T06:00:00' }
      replacePlanningCache(database, locationId, [earlier, later], range)
      const logService = new LogService(dataDir, database)
      const notifications = new NotificationService(dataDir, database, logService)
      const send = vi.spyOn(notifications, 'sendToUser').mockResolvedValue(1)
      const time = new Date('2026-10-18T18:00:00.000Z')

      const runId = beginPlanningSyncRun(database, locationId, 'today', 'automatic')
      await expect(sendDueSessionReminders(database, 'Europe/Paris', notifications, logService, time))
        .resolves.toEqual({ attempted: 0, delivered: 0 })
      replacePlanningCache(database, locationId, [{ ...earlier, gmExternalIds: ['gm-1'] }, later], range)
      finishPlanningSyncRun(database, locationId, runId, { syncedAt: time.toISOString(), itemCount: 2 })
      await expect(sendDueSessionReminders(database, 'Europe/Paris', notifications, logService, time))
        .resolves.toEqual({ attempted: 1, delivered: 1 })
      expect(send).toHaveBeenCalledExactlyOnceWith(userId, expect.objectContaining({ tag: expect.stringContaining('booked-60-takeover') }))
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('serializes a replaced booked session while the same reminder rule is in flight', async () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-session-reminder-replacement-'))
    const database = createDatabase(dataDir)

    try {
      const userId = createUser(database, 'replacement@example.com', 'hash', false)
      const locationId = insertLocation(database, { label: 'The Hostel', baseUrl: 'https://replacement.4escape.io' })
      replaceGmMembers(database, locationId, [{ externalId: 'gm-1', name: 'Alexandre' }])
      markUserLocationVerified(database, userId, locationId, 'gm-1')
      setUserNotificationOptions(database, userId, locationId, {
        enabled: false,
        sessionReminders: [{ target: 'booked', leadMinutes: 120 }],
        alertsOnShiftEnabled: false,
        supportAlertEnabled: false,
        supportDays: []
      })
      replacePlanningCache(database, locationId, [createBookedItem('obsolete-next', '2026-08-08 08:00:00')], {
        start: '2026-08-08 06:00:00',
        end: '2026-08-09 06:00:00'
      })

      const logService = new LogService(dataDir, database, 'Europe/Paris')
      const notificationService = new NotificationService(dataDir, database, logService, 'mailto:test@4gms.local')
      let finishFirstSend = (_sent: number) => {}
      const firstSend = new Promise<number>(resolve => { finishFirstSend = resolve })
      const sendSpy = vi.spyOn(notificationService, 'sendToUser')
        .mockImplementationOnce(() => firstSend)
        .mockResolvedValueOnce(1)
      const firstNow = new Date('2026-08-08T04:00:00.000Z')
      const firstRun = sendDueSessionReminders(database, 'Europe/Paris', notificationService, logService, firstNow)

      await vi.waitFor(() => expect(sendSpy).toHaveBeenCalledTimes(1))
      replacePlanningCache(database, locationId, [createBookedItem('replacement-next', '2026-08-08 08:00:00')], {
        start: '2026-08-08 06:00:00',
        end: '2026-08-09 06:00:00'
      })

      await expect(sendDueSessionReminders(
        database,
        'Europe/Paris',
        notificationService,
        logService,
        new Date('2026-08-08T04:01:00.000Z')
      )).resolves.toEqual({ attempted: 0, delivered: 0 })
      expect(sendSpy).toHaveBeenCalledTimes(1)

      finishFirstSend(1)
      await expect(firstRun).resolves.toEqual({ attempted: 1, delivered: 1 })
      await expect(sendDueSessionReminders(
        database,
        'Europe/Paris',
        notificationService,
        logService,
        new Date('2026-08-08T04:01:01.000Z')
      )).resolves.toEqual({ attempted: 1, delivered: 1 })
      expect(sendSpy).toHaveBeenCalledTimes(2)
      expect(getSessionReminderDelivery(database, userId, locationId, '2026-08-08', 'booked', 120)).toMatchObject({
        sessionCacheKey: 'replacement-next',
        attempts: 1,
        deliveredAt: '2026-08-08T04:01:01.000Z'
      })
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('migrates the legacy single reminder and purges v3 delivery claims after ninety days', () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-session-reminder-purge-'))
    const database = createDatabase(dataDir)

    try {
      const userId = createUser(database, 'purge@example.com', 'hash', false)
      const locationId = insertLocation(database, { label: 'The Hostel', baseUrl: 'https://purge.4escape.io' })
      setUserNotificationOptions(database, userId, locationId, {
        enabled: false,
        sessionReminderEnabled: true,
        sessionReminderLeadMinutes: 95,
        alertsOnShiftEnabled: false,
        supportAlertEnabled: false,
        supportDays: []
      })
      expect(getUserNotificationPreference(database, userId, locationId).sessionReminders)
        .toEqual([{ target: 'on_call', leadMinutes: 95 }])

      const now = new Date('2026-08-08T12:00:00.000Z')
      const oldTimestamp = new Date(now.getTime() - 91 * 24 * 60 * 60 * 1000).toISOString()
      const boundaryTimestamp = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000).toISOString()
      const insertDelivery = database.prepare(`
        INSERT INTO session_reminder_deliveries_v3 (
          user_id, location_id, target, lead_minutes, operational_day_key, session_cache_key,
          attempts, last_attempt_at, delivered_at, last_error
        ) VALUES (?, ?, 'on_call', 95, ?, ?, 1, ?, ?, NULL)
      `)
      insertDelivery.run(userId, locationId, '2026-05-09', 'old', oldTimestamp, oldTimestamp)
      insertDelivery.run(userId, locationId, '2026-05-10', 'boundary', boundaryTimestamp, boundaryTimestamp)

      expect(purgeSessionReminderDeliveries(database, now)).toBe(1)
      expect(getSessionReminderDelivery(database, userId, locationId, '2026-05-09', 'on_call', 95)).toBeUndefined()
      expect(getSessionReminderDelivery(database, userId, locationId, '2026-05-10', 'on_call', 95)).toMatchObject({ sessionCacheKey: 'boundary' })
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('migrates legacy delivery deduplication once without poisoning a later lead-time rule', () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-session-reminder-delivery-migration-'))
    let database = createDatabase(dataDir)

    try {
      const userId = createUser(database, 'migration@example.com', 'hash', false)
      const locationId = insertLocation(database, { label: 'The Hostel', baseUrl: 'https://migration.4escape.io' })
      setUserNotificationOptions(database, userId, locationId, {
        enabled: false,
        sessionReminders: [{ target: 'on_call', leadMinutes: 95 }],
        alertsOnShiftEnabled: false,
        supportAlertEnabled: false,
        supportDays: []
      })
      database.prepare(`
        INSERT INTO session_reminder_deliveries (
          user_id, location_id, operational_day_key, session_cache_key,
          attempts, last_attempt_at, delivered_at, last_error
        ) VALUES (?, ?, '2026-08-08', 'legacy-session', 1, '2026-08-08T04:00:00.000Z', '2026-08-08T04:00:00.000Z', NULL)
      `).run(userId, locationId)
      database.prepare("DELETE FROM app_settings WHERE key = 'migration_session_reminder_deliveries_v2'").run()
      database.close()

      database = createDatabase(dataDir)
      expect(database.prepare(`
        SELECT lead_minutes AS leadMinutes, session_cache_key AS sessionCacheKey
        FROM session_reminder_deliveries_v2
      `).all()).toEqual([{ leadMinutes: 95, sessionCacheKey: 'legacy-session' }])

      setUserNotificationOptions(database, userId, locationId, {
        enabled: false,
        sessionReminders: [{ target: 'on_call', leadMinutes: 60 }],
        alertsOnShiftEnabled: false,
        supportAlertEnabled: false,
        supportDays: []
      })
      database.close()
      database = createDatabase(dataDir)

      expect(database.prepare(`
        SELECT lead_minutes AS leadMinutes, session_cache_key AS sessionCacheKey
        FROM session_reminder_deliveries_v2
        ORDER BY lead_minutes
      `).all()).toEqual([{ leadMinutes: 95, sessionCacheKey: 'legacy-session' }])
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })
})
