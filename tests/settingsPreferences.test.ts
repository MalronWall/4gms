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

      expect(getUserPlanningPreferences(database, userId)).toMatchObject({ view: 'cards', dayStartHour: 6 })
      expect(getUserPrimaryColor(database, userId)).toBe('red')
      expect(getUserThemeBackground(database, userId)).toBe('dark')
      setUserPlanningPreferences(database, userId, {
        view: 'timeline',
        fields: ['start', 'room', 'status', 'reference', 'bookingLink'],
        dayStartHour: 0
      })
      setUserNotificationPreference(database, userId, locationId, true)
      setUserPrimaryColor(database, userId, 'blue')
      setUserThemeBackground(database, userId, 'light')

      expect(getUserPlanningPreferences(database, userId)).toEqual({
        view: 'timeline',
        fields: ['start', 'room', 'status', 'reference', 'bookingLink'],
        dayStartHour: 0
      })
      expect(getUserNotificationPreference(database, userId, locationId)).toEqual({
        enabled: true,
        alertsOnShiftEnabled: true,
        supportAlertEnabled: false,
        supportDays: ['fri', 'sat']
      })

      setUserNotificationOptions(database, userId, locationId, {
        enabled: true,
        alertsOnShiftEnabled: false,
        supportAlertEnabled: true,
        supportDays: ['wed', 'sun']
      })
      expect(getUserNotificationPreference(database, userId, locationId)).toEqual({
        enabled: true,
        alertsOnShiftEnabled: false,
        supportAlertEnabled: true,
        supportDays: ['wed', 'sun']
      })
      expect(getUserPrimaryColor(database, userId)).toBe('blue')
      expect(getUserThemeBackground(database, userId)).toBe('light')
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })
})
