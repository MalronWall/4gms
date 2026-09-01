import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { syncDueStatsLocations } from '../src/backend/jobs/statsSync.js'
import {
  createDatabase,
  insertLocation,
  replaceLocationPremises,
  setPlanningStatsSyncAt,
  upsertEncryptedCredentials
} from '../src/backend/lib/database.js'
import { encryptValue } from '../src/backend/lib/encryption.js'
import type { LogService } from '../src/backend/services/logService.js'
import {
  getOtherSyncLastAttemptAt,
  getOtherSyncLastRunAt,
  setOtherSyncLastRunAt,
  setOtherSyncScopeValue
} from '../src/backend/services/maintenanceSettings.js'

describe('automatic synchronization attempt throttling', () => {
  it('waits for the configured interval after failure without advancing the Stats success checkpoint', async () => {
    const directory = mkdtempSync(path.join(tmpdir(), '4gms-sync-attempt-'))
    const database = createDatabase(directory)
    const locationId = insertLocation(database, {
      label: 'Attempt Escape',
      baseUrl: 'https://attempt.4escape.io'
    })
    const logService = { write: vi.fn() } as unknown as LogService
    const firstAttempt = new Date('2026-08-24T10:00:00.000Z')

    try {
      await syncDueStatsLocations(
        database,
        Buffer.alloc(32, 21),
        'Europe/Paris',
        logService,
        'automatic',
        firstAttempt
      )

      expect(getOtherSyncLastAttemptAt(database, 'stats', locationId)).toBe(firstAttempt.toISOString())
      expect(getOtherSyncLastRunAt(database, 'stats', locationId)).toBeNull()

      await syncDueStatsLocations(
        database,
        Buffer.alloc(32, 21),
        'Europe/Paris',
        logService,
        'automatic',
        new Date('2026-08-24T10:01:00.000Z')
      )

      expect(getOtherSyncLastAttemptAt(database, 'stats', locationId)).toBe(firstAttempt.toISOString())

      const nextScheduledAttempt = new Date('2026-08-24T10:30:00.000Z')
      await syncDueStatsLocations(
        database,
        Buffer.alloc(32, 21),
        'Europe/Paris',
        logService,
        'automatic',
        nextScheduledAttempt
      )

      expect(getOtherSyncLastAttemptAt(database, 'stats', locationId)).toBe(nextScheduledAttempt.toISOString())
      expect(getOtherSyncLastRunAt(database, 'stats', locationId)).toBeNull()
    } finally {
      database.close()
      rmSync(directory, { recursive: true, force: true })
    }
  })

  it('uses the administrator Stats lookback scope in the real automatic job', async () => {
    const directory = mkdtempSync(path.join(tmpdir(), '4gms-sync-scope-job-'))
    const database = createDatabase(directory)
    const encryptionKey = Buffer.alloc(32, 22)
    const locationId = insertLocation(database, {
      label: 'Scoped Escape',
      baseUrl: 'https://scoped.4escape.io'
    })
    const username = encryptValue('admin@example.com', encryptionKey)
    const password = encryptValue('password', encryptionKey)
    const logService = { write: vi.fn() } as unknown as LogService
    const now = new Date('2026-08-24T10:00:00.000Z')
    const planningStarts: string[] = []
    const originalFetch = globalThis.fetch

    replaceLocationPremises(database, locationId, [{ id: 'premise-1', name: 'Main premise' }])
    upsertEncryptedCredentials(database, locationId, {
      usernameCiphertext: username.ciphertext,
      usernameIv: username.iv,
      usernameTag: username.tag,
      passwordCiphertext: password.ciphertext,
      passwordIv: password.iv,
      passwordTag: password.tag
    })
    setPlanningStatsSyncAt(database, locationId, '2026-08', '2026-08-24T09:30:00.000Z')
    setOtherSyncLastRunAt(database, 'stats', locationId, '2026-08-24T09:30:00.000Z')
    setOtherSyncScopeValue(database, 'stats', 14)

    globalThis.fetch = async (input, init = {}) => {
      const url = String(input)
      if (url.endsWith('/login') && init.method === 'POST') return new Response('', { status: 302 })
      if (url.endsWith('/login')) return new Response('<html><body><select name="premise"></select></body></html>')
      if (url.endsWith('/admin/rooms/members')) return new Response('<html><body>members</body></html>')
      if (url.includes('/admin/planning?date=')) return new Response('<html><body>planning</body></html>')
      if (url.endsWith('/admin/planning/json')) {
        planningStarts.push((init.body as URLSearchParams).get('start') || '')
        return Response.json({ eventsData: [] })
      }
      return new Response('Not found', { status: 404 })
    }

    try {
      await syncDueStatsLocations(
        database,
        encryptionKey,
        'Europe/Paris',
        logService,
        'automatic',
        now,
        now
      )

      expect(planningStarts).toEqual([
        '2026-08-09T00:00:00',
        '2026-08-10T00:00:00',
        '2026-08-11T00:00:00',
        '2026-08-12T00:00:00',
        '2026-08-13T00:00:00',
        '2026-08-14T00:00:00',
        '2026-08-15T00:00:00',
        '2026-08-16T00:00:00',
        '2026-08-17T00:00:00',
        '2026-08-18T00:00:00',
        '2026-08-19T00:00:00',
        '2026-08-20T00:00:00',
        '2026-08-21T00:00:00',
        '2026-08-22T00:00:00',
        '2026-08-23T00:00:00',
        '2026-08-24T00:00:00'
      ])
    } finally {
      globalThis.fetch = originalFetch
      database.close()
      rmSync(directory, { recursive: true, force: true })
    }
  })
})
