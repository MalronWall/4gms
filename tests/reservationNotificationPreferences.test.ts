import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/backend/app.js'
import type { AppConfig } from '../src/backend/config.js'
import { hashSessionToken, SESSION_COOKIE_NAME } from '../src/backend/lib/auth.js'
import { createDatabase, createSession, createUser, insertLocation, markUserLocationVerified } from '../src/backend/lib/database.js'

const read = (relativePath: string) => readFileSync(path.resolve(process.cwd(), relativePath), 'utf8')

describe('reservation notification category preferences', () => {
  it('persists every category through the API and preserves it for legacy clients', async () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-reservation-preferences-'))
    const config: AppConfig = {
      host: '127.0.0.1',
      port: 3000,
      dataDir,
      cookieSecure: false,
      sessionTtlDays: 30,
      timezone: 'Europe/Paris',
      isProduction: false
    }
    const database = createDatabase(dataDir)
    const userId = createUser(database, 'reservation-preferences@example.com', 'hash', true)
    const locationId = insertLocation(database, {
      label: 'Escape préférences',
      baseUrl: 'https://preferences.4escape.io'
    })
    const token = 'reservation-preferences-token'
    createSession(database, hashSessionToken(token), userId, '2099-01-01T00:00:00.000Z')
    const cookie = `${SESSION_COOKIE_NAME}=${token}`
    const app = await createApp(config, {
      database,
      encryptionKey: Buffer.alloc(32, 7),
      logger: false
    })

    try {
      const rejectedWithoutIdentity = await app.inject({
        method: 'PUT',
        url: `/api/settings/locations/${locationId}/notifications`,
        headers: { cookie },
        payload: {
          enabled: false,
          sessionReminders: [{ target: 'on_call', leadMinutes: 120 }],
          alertsOnShiftEnabled: false,
          supportAlertEnabled: false,
          supportDays: []
        }
      })
      expect(rejectedWithoutIdentity.statusCode).toBe(409)

      markUserLocationVerified(database, userId, locationId, 'gm-session-reminder')

      const saved = await app.inject({
        method: 'PUT',
        url: `/api/settings/locations/${locationId}/notifications`,
        headers: { cookie },
        payload: {
          enabled: false,
          reservationBookedEnabled: false,
          reservationCancellationEnabled: true,
          reservationAnonymousEnabled: false,
          reservationUnfinalizedEnabled: true,
          sessionReminders: [
            { target: 'on_call', leadMinutes: 90 },
            { target: 'booked', leadMinutes: 60 },
            { target: 'booked', leadMinutes: 30 }
          ],
          alertsOnShiftEnabled: false,
          supportAlertEnabled: false,
          supportDays: []
        }
      })
      expect(saved.statusCode).toBe(200)
      expect(saved.json()).toMatchObject({
        reservationBookedEnabled: false,
        reservationCancellationEnabled: true,
        reservationAnonymousEnabled: false,
        reservationUnfinalizedEnabled: true,
        sessionReminderEnabled: true,
        sessionReminderLeadMinutes: 90,
        sessionReminders: [
          { target: 'on_call', leadMinutes: 90 },
          { target: 'booked', leadMinutes: 60 },
          { target: 'booked', leadMinutes: 30 }
        ]
      })

      const legacy = await app.inject({
        method: 'PUT',
        url: `/api/settings/locations/${locationId}/notifications`,
        headers: { cookie },
        payload: {
          enabled: false,
          sessionReminderEnabled: false,
          sessionReminderLeadMinutes: 120,
          alertsOnShiftEnabled: false,
          supportAlertEnabled: false,
          supportDays: []
        }
      })
      expect(legacy.statusCode).toBe(200)
      expect(legacy.json()).toMatchObject({
        sessionReminderEnabled: true,
        sessionReminderLeadMinutes: 90,
        sessionReminders: [
          { target: 'on_call', leadMinutes: 90 },
          { target: 'booked', leadMinutes: 60 },
          { target: 'booked', leadMinutes: 30 }
        ]
      })

      for (const sessionReminderLeadMinutes of [0, 1440, 12.5, '02:00']) {
        const invalid = await app.inject({
          method: 'PUT',
          url: `/api/settings/locations/${locationId}/notifications`,
          headers: { cookie },
          payload: {
            enabled: false,
            sessionReminders: [{ target: 'on_call', leadMinutes: sessionReminderLeadMinutes }],
            alertsOnShiftEnabled: false,
            supportAlertEnabled: false,
            supportDays: []
          }
        })
        expect(invalid.statusCode).toBe(400)
        expect(invalid.json().message).toContain('00:01')
      }

      const tooManyReminders = await app.inject({
        method: 'PUT',
        url: `/api/settings/locations/${locationId}/notifications`,
        headers: { cookie },
        payload: {
          enabled: false,
          sessionReminders: [120, 90, 60, 30].map(leadMinutes => ({ target: 'booked', leadMinutes })),
          alertsOnShiftEnabled: false,
          supportAlertEnabled: false,
          supportDays: []
        }
      })
      expect(tooManyReminders.statusCode).toBe(400)
      expect(tooManyReminders.json().message).toContain('maximum 3')

      const duplicateReminders = await app.inject({
        method: 'PUT',
        url: `/api/settings/locations/${locationId}/notifications`,
        headers: { cookie },
        payload: {
          enabled: false,
          sessionReminders: [
            { target: 'on_call', leadMinutes: 60 },
            { target: 'on_call', leadMinutes: 60 }
          ],
          alertsOnShiftEnabled: false,
          supportAlertEnabled: false,
          supportDays: []
        }
      })
      expect(duplicateReminders.statusCode).toBe(400)
      expect(duplicateReminders.json().message).toContain('identiques')

      const settings = await app.inject({ method: 'GET', url: '/api/settings', headers: { cookie } })
      expect(settings.statusCode).toBe(200)
      expect(settings.json().locations).toEqual(expect.arrayContaining([
        expect.objectContaining({
          id: locationId,
          reservationBookedEnabled: false,
          reservationCancellationEnabled: true,
          reservationAnonymousEnabled: false,
          reservationUnfinalizedEnabled: true,
          sessionReminderEnabled: true,
          sessionReminderLeadMinutes: 90,
          sessionReminders: [
            { target: 'on_call', leadMinutes: 90 },
            { target: 'booked', leadMinutes: 60 },
            { target: 'booked', leadMinutes: 30 }
          ]
        })
      ]))

      const savedPlanning = await app.inject({
        method: 'PUT',
        url: '/api/settings/planning',
        headers: { cookie },
        payload: {
          view: 'timeline',
          fields: ['comments'],
          dayStartHour: 0,
          reservedOnly: true,
          hidePast: true
        }
      })
      expect(savedPlanning.statusCode).toBe(200)
      expect(savedPlanning.json().planning).toMatchObject({
        view: 'timeline',
        dayStartHour: 0,
        reservedOnly: true,
        hidePast: true
      })

      const refreshedSettings = await app.inject({ method: 'GET', url: '/api/settings', headers: { cookie } })
      expect(refreshedSettings.statusCode).toBe(200)
      expect(refreshedSettings.json().planning).toMatchObject({ reservedOnly: true, hidePast: true })

      const singleRule = await app.inject({
        method: 'PUT',
        url: `/api/settings/locations/${locationId}/notifications`,
        headers: { cookie },
        payload: {
          enabled: false,
          sessionReminders: [{ target: 'on_call', leadMinutes: 95 }],
          alertsOnShiftEnabled: false,
          supportAlertEnabled: false,
          supportDays: []
        }
      })
      expect(singleRule.statusCode).toBe(200)

      const changedByOldPwa = await app.inject({
        method: 'PUT',
        url: `/api/settings/locations/${locationId}/notifications`,
        headers: { cookie },
        payload: {
          enabled: false,
          sessionReminderEnabled: true,
          sessionReminderLeadMinutes: 45,
          alertsOnShiftEnabled: false,
          supportAlertEnabled: false,
          supportDays: []
        }
      })
      expect(changedByOldPwa.statusCode).toBe(200)
      expect(changedByOldPwa.json().sessionReminders).toEqual([{ target: 'on_call', leadMinutes: 45 }])

      const disabledByOldPwa = await app.inject({
        method: 'PUT',
        url: `/api/settings/locations/${locationId}/notifications`,
        headers: { cookie },
        payload: {
          enabled: false,
          sessionReminderEnabled: false,
          sessionReminderLeadMinutes: 45,
          alertsOnShiftEnabled: false,
          supportAlertEnabled: false,
          supportDays: []
        }
      })
      expect(disabledByOldPwa.statusCode).toBe(200)
      expect(disabledByOldPwa.json().sessionReminders).toEqual([])
    } finally {
      await app.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('shows five disabled-by-master sub-checkboxes and wires every category to sync filtering', () => {
    const settings = read('src/frontend/views/SettingsView.vue')
    const sync = read('src/backend/services/planningSyncService.ts')

    expect(settings).toContain('<strong>Réservée</strong>')
    expect(settings).toContain('<strong>Annulation</strong>')
    expect(settings).toContain('<strong>Anonymous</strong>')
    expect(settings).toContain('<strong>Non finalisée</strong>')
    expect(settings).toContain('<strong>Créneau fermé/ouvert</strong>')
    expect(settings.match(/:disabled="!location\.notificationsEnabled \|\|/g)).toHaveLength(5)
    expect(sync).toContain('booked: preference.reservationBookedEnabled')
    expect(sync).toContain('cancellation: preference.reservationCancellationEnabled')
    expect(sync).toContain('anonymous: preference.reservationAnonymousEnabled')
    expect(sync).toContain('unfinalized: preference.reservationUnfinalizedEnabled')
    expect(sync).toContain('preference.reservationClosureEnabled')
  })

  it('shows two addable reminder sections between reservations and GM alerts with bounded HH:mm durations', () => {
    const settings = read('src/frontend/views/SettingsView.vue')
    const reminderIndex = settings.indexOf('<strong :id="`session-reminders-title-${location.id}`">Rappels de session</strong>')

    expect(reminderIndex).toBeGreaterThan(settings.indexOf('<strong>Réservations de mes créneaux</strong>'))
    expect(reminderIndex).toBeLessThan(settings.indexOf('<strong>Notification des alertes de la part d’autres GMs</strong>'))
    expect(settings).toContain("target: 'on_call'")
    expect(settings).toContain("target: 'booked'")
    expect(settings).toContain('getSessionReminders(location, section.target).length >= 3')
    expect(settings).toContain('Ajouter un rappel')
    expect(settings).toContain('type="time"')
    expect(settings).toContain('min="00:01"')
    expect(settings).toContain('max="23:59"')
    expect(settings).toContain('formatSessionReminderLeadTime(entry.reminder.leadMinutes)')
    expect(settings).toContain(':aria-labelledby="`session-reminders-title-${location.id}`"')
    expect(settings).toContain(':for="`session-reminder-${location.id}-${section.target}-${entry.index}`"')
    expect(settings).toContain(':id="`session-reminder-${location.id}-${section.target}-${entry.index}`"')
    expect(settings).not.toContain('<label v-for="entry in getSessionReminders(location, section.target)"')
    expect(settings).toContain('Ce délai est déjà configuré dans cette section.')
  })
})
