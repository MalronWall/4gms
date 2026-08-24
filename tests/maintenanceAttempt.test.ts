import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { syncDueStatsLocations } from '../src/backend/jobs/statsSync.js'
import { createDatabase, insertLocation } from '../src/backend/lib/database.js'
import type { LogService } from '../src/backend/services/logService.js'
import {
  getOtherSyncLastAttemptAt,
  getOtherSyncLastRunAt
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
})
