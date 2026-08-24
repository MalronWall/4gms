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
  it('records the latest Stats timezone and identity rebuild migration', () => {
    directory = mkdtempSync(path.join(tmpdir(), '4gms-stats-migration-'))
    const database = createDatabase(directory)
    const migration = database.prepare("SELECT value FROM app_settings WHERE key = 'migration_stats_sync_v9'").get() as { value: string } | undefined

    expect(migration?.value).toBe('done')
    database.close()
  })

  it('purges ambiguous history, completed months and every rolling timestamp once', () => {
    directory = mkdtempSync(path.join(tmpdir(), '4gms-stats-rebuild-'))
    let database = createDatabase(directory)
    const locationId = insertLocation(database, { label: 'Escape', baseUrl: 'https://escape.4escape.io' })
    setPlanningStatsSyncAt(database, locationId, '2026-08', '2026-08-24T01:00:00.000Z')
    database.prepare("INSERT INTO app_settings (key, value, updated_at) VALUES ('other_sync_last_run:stats:1', '2026-08-24T01:00:00.000Z', '2026-08-24T01:00:00.000Z')").run()
    database.prepare("INSERT INTO app_settings (key, value, updated_at) VALUES ('other_sync_last_attempt:stats:1', '2026-08-24T01:01:00.000Z', '2026-08-24T01:01:00.000Z')").run()
    database.prepare(`
      INSERT INTO planning_history (
        location_id, cache_key, event_id, start_at, room_id, room_name,
        gm_external_ids_json, is_booked, booking_id, icon_urls_json, synced_at
      ) VALUES (?, 'legacy', 'legacy', '2026-08-24 01:00:00', NULL, 'Legacy', '["gm"]', 1, 'legacy', '[]', '2026-08-24T01:00:00.000Z')
    `).run(locationId)
    database.prepare("DELETE FROM app_settings WHERE key = 'migration_stats_sync_v9'").run()
    database.close()

    database = createDatabase(directory)
    expect(getPlanningStatsSyncAt(database, locationId, '2026-08')).toBeNull()
    expect(database.prepare('SELECT COUNT(*) AS count FROM planning_history').get()).toEqual({ count: 0 })
    expect(database.prepare("SELECT value FROM app_settings WHERE key = 'other_sync_last_run:stats:1'").get()).toBeUndefined()
    expect(database.prepare("SELECT value FROM app_settings WHERE key = 'other_sync_last_attempt:stats:1'").get()).toBeUndefined()
    expect(database.prepare("SELECT value FROM app_settings WHERE key = 'migration_stats_sync_v9'").get()).toEqual({ value: 'done' })
    database.close()
  })
})
