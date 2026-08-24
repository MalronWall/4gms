import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createDatabase,
  getPlanningStatsSyncAt,
  insertLocation,
  setPlanningStatsSyncAt
} from '../src/backend/lib/database.js'

let directory: string | null = null

afterEach(() => {
  if (directory) {
    rmSync(directory, { recursive: true, force: true })
    directory = null
  }
})

describe('Stats cache migrations', () => {
  it('records the latest Stats parser refresh migration', () => {
    directory = mkdtempSync(path.join(tmpdir(), '4gms-stats-migration-'))
    const database = createDatabase(directory)
    const migration = database.prepare("SELECT value FROM app_settings WHERE key = 'migration_stats_sync_v7'").get() as { value: string } | undefined

    expect(migration?.value).toBe('done')
    database.close()
  })

  it('invalidates completed months once so corrected civil windows are backfilled again', () => {
    directory = mkdtempSync(path.join(tmpdir(), '4gms-stats-rebuild-'))
    let database = createDatabase(directory)
    const locationId = insertLocation(database, { label: 'Escape', baseUrl: 'https://escape.4escape.io' })
    setPlanningStatsSyncAt(database, locationId, '2026-08', '2026-08-24T01:00:00.000Z')
    database.prepare("DELETE FROM app_settings WHERE key = 'migration_stats_sync_v7'").run()
    database.close()

    database = createDatabase(directory)
    expect(getPlanningStatsSyncAt(database, locationId, '2026-08')).toBeNull()
    expect(database.prepare("SELECT value FROM app_settings WHERE key = 'migration_stats_sync_v7'").get()).toEqual({ value: 'done' })
    database.close()
  })
})
