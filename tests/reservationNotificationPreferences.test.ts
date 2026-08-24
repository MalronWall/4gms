import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/backend/app.js'
import type { AppConfig } from '../src/backend/config.js'
import { hashSessionToken, SESSION_COOKIE_NAME } from '../src/backend/lib/auth.js'
import { createDatabase, createSession, createUser, insertLocation } from '../src/backend/lib/database.js'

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
        reservationUnfinalizedEnabled: true
      })

      const legacy = await app.inject({
        method: 'PUT',
        url: `/api/settings/locations/${locationId}/notifications`,
        headers: { cookie },
        payload: {
          enabled: false,
          alertsOnShiftEnabled: false,
          supportAlertEnabled: false,
          supportDays: []
        }
      })
      expect(legacy.statusCode).toBe(200)

      const settings = await app.inject({ method: 'GET', url: '/api/settings', headers: { cookie } })
      expect(settings.statusCode).toBe(200)
      expect(settings.json().locations).toEqual(expect.arrayContaining([
        expect.objectContaining({
          id: locationId,
          reservationBookedEnabled: false,
          reservationCancellationEnabled: true,
          reservationAnonymousEnabled: false,
          reservationUnfinalizedEnabled: true
        })
      ]))
    } finally {
      await app.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('shows four disabled-by-master sub-checkboxes and wires every category to sync filtering', () => {
    const settings = read('src/frontend/views/SettingsView.vue')
    const sync = read('src/backend/services/planningSyncService.ts')

    expect(settings).toContain('<strong>Réservée</strong>')
    expect(settings).toContain('<strong>Annulation</strong>')
    expect(settings).toContain('<strong>Anonymous</strong>')
    expect(settings).toContain('<strong>Non finalisée</strong>')
    expect(settings.match(/:disabled="!location\.notificationsEnabled \|\|/g)).toHaveLength(4)
    expect(sync).toContain('booked: preference.reservationBookedEnabled')
    expect(sync).toContain('cancellation: preference.reservationCancellationEnabled')
    expect(sync).toContain('anonymous: preference.reservationAnonymousEnabled')
    expect(sync).toContain('unfinalized: preference.reservationUnfinalizedEnabled')
  })
})
