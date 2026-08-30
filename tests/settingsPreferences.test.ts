import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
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
        fields: ['date', 'start', 'room', 'status', 'customer', 'payment', 'players', 'phone', 'icons', 'comments', 'onCall'],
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
        sessionReminderEnabled: false,
        sessionReminderLeadMinutes: 120,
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
        sessionReminderEnabled: false,
        sessionReminderLeadMinutes: 120,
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
        sessionReminderEnabled: true,
        sessionReminderLeadMinutes: 90,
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
        sessionReminderEnabled: true,
        sessionReminderLeadMinutes: 90,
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
        sessionReminderEnabled: true,
        sessionReminderLeadMinutes: 90,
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
})
