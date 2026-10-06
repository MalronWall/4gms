import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import {
  createDatabase,
  createUser,
  getUserNotificationPreference,
  getUserPlanningPreferences,
  getUserPrimaryColor,
  getUserThemeBackground,
  insertLocation,
  setUserNotificationOptions,
  setUserNotificationPreference,
  setUserPlanningPreferences,
  setUserLocationOrder,
  sortLocationsForUser,
  setUserPrimaryColor,
  setUserThemeBackground
} from '../src/backend/lib/database.js'

describe('user planning preferences', () => {
  it('stores view, visible fields and per-location notification preferences', () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-settings-'))
    const database = createDatabase(dataDir)

    try {
      const userId = createUser(database, 'gm@example.com', 'hash', false)
      const locationId = insertLocation(database, { label: 'Escape', baseUrl: 'https://escape.4escape.io' })
      const secondLocationId = insertLocation(database, { label: 'Second', baseUrl: 'https://second.4escape.io' })

      expect(getUserPlanningPreferences(database, userId)).toEqual({
        view: 'cards',
        fields: ['date', 'start', 'room', 'reservedCount', 'dayTimeRange', 'status', 'customer', 'payment', 'players', 'phone', 'icons', 'comments', 'onCall', 'launchCountdown', 'remainingCountdown'],
        dayStartHour: 6,
        reservedOnly: false,
        hidePast: false,
        locationOrder: []
      })
      expect(getUserPrimaryColor(database, userId)).toBe('red')
      expect(getUserThemeBackground(database, userId)).toBe('dark')
      expect(getUserNotificationPreference(database, userId, locationId)).toEqual({
        enabled: false,
        reservationBookedEnabled: true,
        reservationCancellationEnabled: true,
        reservationAnonymousEnabled: true,
        reservationUnfinalizedEnabled: true,
        reservationClosureEnabled: true,
        sessionReminderEnabled: false,
        sessionReminderLeadMinutes: 120,
        sessionReminders: [],
        alertsOnShiftEnabled: false,
        supportAlertEnabled: false,
        supportDays: []
      })
      setUserPlanningPreferences(database, userId, {
        view: 'timeline',
        fields: ['status', 'phone', 'email', 'icons', 'comments'],
        dayStartHour: 0,
        reservedOnly: true,
        hidePast: true
      })
      setUserNotificationPreference(database, userId, locationId, true)
      setUserPrimaryColor(database, userId, 'blue')
      setUserThemeBackground(database, userId, 'light')
      setUserLocationOrder(database, userId, [secondLocationId, locationId])
      expect(sortLocationsForUser(database, userId, [
        { id: locationId, label: 'Escape' },
        { id: secondLocationId, label: 'Second' }
      ]).map(location => location.id)).toEqual([secondLocationId, locationId])

      expect(getUserPlanningPreferences(database, userId)).toEqual({
        view: 'timeline',
        fields: ['date', 'start', 'room', 'status', 'phone', 'email', 'icons', 'comments'],
        dayStartHour: 0,
        reservedOnly: true,
        hidePast: true,
        locationOrder: [secondLocationId, locationId]
      })
      expect(getUserNotificationPreference(database, userId, locationId)).toEqual({
        enabled: true,
        reservationBookedEnabled: true,
        reservationCancellationEnabled: true,
        reservationAnonymousEnabled: true,
        reservationUnfinalizedEnabled: true,
        reservationClosureEnabled: true,
        sessionReminderEnabled: false,
        sessionReminderLeadMinutes: 120,
        sessionReminders: [],
        alertsOnShiftEnabled: false,
        supportAlertEnabled: false,
        supportDays: []
      })

      setUserNotificationOptions(database, userId, locationId, {
        enabled: true,
        reservationBookedEnabled: false,
        reservationCancellationEnabled: true,
        reservationAnonymousEnabled: false,
        reservationUnfinalizedEnabled: true,
        reservationClosureEnabled: false,
        sessionReminderEnabled: true,
        sessionReminderLeadMinutes: 90,
        sessionReminders: [{ target: 'on_call', leadMinutes: 90 }],
        alertsOnShiftEnabled: false,
        supportAlertEnabled: true,
        supportDays: ['wed', 'sun']
      })
      expect(getUserNotificationPreference(database, userId, locationId)).toEqual({
        enabled: true,
        reservationBookedEnabled: false,
        reservationCancellationEnabled: true,
        reservationAnonymousEnabled: false,
        reservationUnfinalizedEnabled: true,
        reservationClosureEnabled: false,
        sessionReminderEnabled: true,
        sessionReminderLeadMinutes: 90,
        sessionReminders: [{ target: 'on_call', leadMinutes: 90 }],
        alertsOnShiftEnabled: false,
        supportAlertEnabled: true,
        supportDays: ['wed', 'sun']
      })

      setUserNotificationOptions(database, userId, locationId, {
        enabled: false,
        alertsOnShiftEnabled: true,
        supportAlertEnabled: false,
        supportDays: []
      })
      expect(getUserNotificationPreference(database, userId, locationId)).toEqual({
        enabled: false,
        reservationBookedEnabled: false,
        reservationCancellationEnabled: true,
        reservationAnonymousEnabled: false,
        reservationUnfinalizedEnabled: true,
        reservationClosureEnabled: false,
        sessionReminderEnabled: true,
        sessionReminderLeadMinutes: 90,
        sessionReminders: [{ target: 'on_call', leadMinutes: 90 }],
        alertsOnShiftEnabled: true,
        supportAlertEnabled: false,
        supportDays: []
      })
      expect(getUserPrimaryColor(database, userId)).toBe('blue')
      expect(getUserThemeBackground(database, userId)).toBe('light')
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('enables both countdowns once for existing accounts and preserves later opt-outs', () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-settings-countdown-migration-'))
    const databaseDir = path.join(dataDir, 'database')
    mkdirSync(databaseDir)
    const legacy = new Database(path.join(databaseDir, '4gms.sqlite'))

    legacy.exec(`
      CREATE TABLE user_preferences (
        user_id INTEGER PRIMARY KEY,
        planning_view TEXT NOT NULL DEFAULT 'cards',
        planning_fields_json TEXT NOT NULL,
        planning_day_start_hour INTEGER NOT NULL DEFAULT 6,
        planning_reserved_only INTEGER NOT NULL DEFAULT 0,
        planning_hide_past INTEGER NOT NULL DEFAULT 0,
        planning_on_call_initialized INTEGER NOT NULL DEFAULT 1,
        primary_color TEXT NOT NULL DEFAULT 'red',
        background_theme TEXT NOT NULL DEFAULT 'dark',
        location_order_json TEXT NOT NULL DEFAULT '[]',
        updated_at TEXT NOT NULL
      );
      INSERT INTO user_preferences (user_id, planning_fields_json, updated_at)
      VALUES (77, '["date","start","room","comments","onCall"]', '2026-08-30T12:00:00.000Z');
    `)
    legacy.close()

    let database = createDatabase(dataDir)

    try {
      expect(database.prepare('SELECT planning_fields_json AS fields FROM user_preferences WHERE user_id = 77').get()).toEqual({
        fields: '["date","start","room","comments","onCall","launchCountdown","remainingCountdown","reservedCount","dayTimeRange"]'
      })
      expect(getUserPlanningPreferences(database, 77).fields).toEqual([
        'date', 'start', 'room', 'comments', 'onCall', 'launchCountdown', 'remainingCountdown', 'reservedCount', 'dayTimeRange'
      ])
      setUserPlanningPreferences(database, 77, {
        view: 'cards',
        fields: ['date', 'start', 'room', 'comments', 'onCall'],
        dayStartHour: 6,
        reservedOnly: false,
        hidePast: false
      })
      database.close()
      database = createDatabase(dataDir)
      expect(getUserPlanningPreferences(database, 77).fields).toEqual(['date', 'start', 'room', 'comments', 'onCall'])
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('migrates the legacy reminder once and never re-enables it after an opt-out', () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-settings-reminder-migration-'))
    const databaseDir = path.join(dataDir, 'database')
    mkdirSync(databaseDir)
    const legacy = new Database(path.join(databaseDir, '4gms.sqlite'))

    legacy.exec(`
      CREATE TABLE user_notification_preferences (
        user_id INTEGER NOT NULL,
        location_id INTEGER NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 0,
        session_reminder_enabled INTEGER NOT NULL DEFAULT 0,
        session_reminder_lead_minutes INTEGER NOT NULL DEFAULT 120,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, location_id)
      );
      INSERT INTO user_notification_preferences (
        user_id, location_id, enabled, session_reminder_enabled, session_reminder_lead_minutes, updated_at
      ) VALUES (77, 9, 0, 1, 95, '2026-08-30T12:00:00.000Z');
    `)
    legacy.close()

    let database = createDatabase(dataDir)

    try {
      expect(getUserNotificationPreference(database, 77, 9).sessionReminders)
        .toEqual([{ target: 'on_call', leadMinutes: 95 }])
      setUserNotificationOptions(database, 77, 9, {
        enabled: false,
        sessionReminders: [],
        alertsOnShiftEnabled: false,
        supportAlertEnabled: false,
        supportDays: []
      })
      database.close()
      database = createDatabase(dataDir)
      expect(getUserNotificationPreference(database, 77, 9).sessionReminders).toEqual([])
      expect(getUserNotificationPreference(database, 77, 9).sessionReminderEnabled).toBe(false)
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })
})
