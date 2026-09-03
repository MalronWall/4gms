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
  it('records the latest Stats session-signal rebuild migration', () => {
    directory = mkdtempSync(path.join(tmpdir(), '4gms-stats-migration-'))
    const database = createDatabase(directory)
    const migration = database.prepare("SELECT value FROM app_settings WHERE key = 'migration_stats_sync_v14'").get() as { value: string } | undefined

    expect(migration?.value).toBe('done')
    database.close()
  })

  it('invalidates recent Stats checkpoints and raises the recording lookback to fourteen days once', () => {
    directory = mkdtempSync(path.join(tmpdir(), '4gms-stats-recording-migration-'))
    let database = createDatabase(directory)
    const locationId = insertLocation(database, { label: 'Escape', baseUrl: 'https://escape.4escape.io' })
    setPlanningStatsSyncAt(database, locationId, '2026-08', '2026-08-24T01:00:00.000Z')
    database.prepare("INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES ('stats_sync_past_days', '7', '2026-08-24T01:00:00.000Z')").run()
    database.prepare("INSERT INTO app_settings (key, value, updated_at) VALUES ('other_sync_last_run:stats:1', '2026-08-24T01:00:00.000Z', '2026-08-24T01:00:00.000Z')").run()
    database.prepare("DELETE FROM app_settings WHERE key = 'migration_stats_sync_v10'").run()
    database.close()

    database = createDatabase(directory)
    expect(getPlanningStatsSyncAt(database, locationId, '2026-08')).toBeNull()
    expect(database.prepare("SELECT value FROM app_settings WHERE key = 'stats_sync_past_days'").get()).toEqual({ value: '14' })
    expect(database.prepare("SELECT value FROM app_settings WHERE key = 'other_sync_last_run:stats:1'").get()).toBeUndefined()
    expect(database.prepare("SELECT value FROM app_settings WHERE key = 'migration_stats_sync_v10'").get()).toEqual({ value: 'done' })
    database.close()
  })

  it('invalidates false is_record inferences while preserving confirmed session actions once', () => {
    directory = mkdtempSync(path.join(tmpdir(), '4gms-stats-recording-detection-'))
    let database = createDatabase(directory)
    const locationId = insertLocation(database, { label: 'Escape', baseUrl: 'https://escape.4escape.io' })
    database.prepare(`
      INSERT INTO planning_history (
        location_id, cache_key, event_id, start_at, room_id, room_name,
        gm_external_ids_json, is_booked, booking_id, session_is_recorded,
        icon_urls_json, synced_at
      ) VALUES
        (?, 'false', 'false', '2026-08-30 21:35:00', NULL, 'False', '["gm"]', 1, 'booking-false', 0, '[]', '2026-09-01T01:00:00.000Z'),
        (?, 'true', 'true', '2026-08-30 22:35:00', NULL, 'True', '["gm"]', 1, 'booking-true', 1, '[]', '2026-09-01T01:00:00.000Z')
    `).run(locationId, locationId)
    setPlanningStatsSyncAt(database, locationId, '2026-08', '2026-09-01T01:00:00.000Z')
    database.prepare("INSERT INTO app_settings (key, value, updated_at) VALUES ('other_sync_last_attempt:stats:1', '2026-09-01T01:00:00.000Z', '2026-09-01T01:00:00.000Z')").run()
    database.prepare("DELETE FROM app_settings WHERE key = 'migration_stats_sync_v11'").run()
    database.close()

    database = createDatabase(directory)
    expect(getPlanningStatsSyncAt(database, locationId, '2026-08')).toBeNull()
    expect(database.prepare("SELECT session_is_recorded AS state FROM planning_history WHERE booking_id = 'booking-false'").get())
      .toEqual({ state: null })
    expect(database.prepare("SELECT booking_id AS bookingId FROM recorded_booking_sessions WHERE location_id = ?").all(locationId))
      .toEqual([{ bookingId: 'booking-true' }])
    expect(database.prepare("SELECT value FROM app_settings WHERE key = 'other_sync_last_attempt:stats:1'").get()).toBeUndefined()
    expect(database.prepare("SELECT value FROM app_settings WHERE key = 'migration_stats_sync_v11'").get()).toEqual({ value: 'done' })
    database.close()
  })

  it('rebuilds false classifications after learning persisted order and participant signals once', () => {
    directory = mkdtempSync(path.join(tmpdir(), '4gms-stats-persisted-session-signals-'))
    let database = createDatabase(directory)
    const locationId = insertLocation(database, { label: 'Escape', baseUrl: 'https://escape.4escape.io' })
    database.prepare(`
      INSERT INTO planning_history (
        location_id, cache_key, event_id, start_at, room_id, room_name,
        gm_external_ids_json, is_booked, booking_id, session_is_recorded,
        icon_urls_json, synced_at
      ) VALUES
        (?, 'stale-false', 'stale-false', '2026-08-29 18:10:00', NULL, 'False', '["gm"]', 1, 'booking-stale-false', 0, '[]', '2026-09-02T01:00:00.000Z'),
        (?, 'confirmed-true', 'confirmed-true', '2026-08-29 19:10:00', NULL, 'True', '["gm"]', 1, 'booking-confirmed-true', 1, '[]', '2026-09-02T01:00:00.000Z')
    `).run(locationId, locationId)
    setPlanningStatsSyncAt(database, locationId, '2026-08', '2026-09-02T01:00:00.000Z')
    database.prepare("INSERT INTO app_settings (key, value, updated_at) VALUES ('other_sync_last_run:stats:1', '2026-09-02T01:00:00.000Z', '2026-09-02T01:00:00.000Z')").run()
    database.prepare("INSERT INTO app_settings (key, value, updated_at) VALUES ('other_sync_last_attempt:stats:1', '2026-09-02T01:01:00.000Z', '2026-09-02T01:01:00.000Z')").run()
    database.prepare("DELETE FROM app_settings WHERE key = 'migration_stats_sync_v12'").run()
    database.close()

    database = createDatabase(directory)
    expect(getPlanningStatsSyncAt(database, locationId, '2026-08')).toBeNull()
    expect(database.prepare('SELECT booking_id AS bookingId, session_is_recorded AS state FROM planning_history ORDER BY booking_id').all())
      .toEqual([
        { bookingId: 'booking-confirmed-true', state: 1 },
        { bookingId: 'booking-stale-false', state: null }
      ])
    expect(database.prepare("SELECT value FROM app_settings WHERE key = 'other_sync_last_run:stats:1'").get()).toBeUndefined()
    expect(database.prepare("SELECT value FROM app_settings WHERE key = 'other_sync_last_attempt:stats:1'").get()).toBeUndefined()
    expect(database.prepare("SELECT value FROM app_settings WHERE key = 'migration_stats_sync_v12'").get()).toEqual({ value: 'done' })

    database.prepare("UPDATE planning_history SET session_is_recorded = 0 WHERE booking_id = 'booking-stale-false'").run()
    database.close()
    database = createDatabase(directory)
    expect(database.prepare("SELECT session_is_recorded AS state FROM planning_history WHERE booking_id = 'booking-stale-false'").get())
      .toEqual({ state: 0 })
    database.close()
  })

  it('rebuilds every inferred session state while preserving only durable 4GMs successes once', () => {
    directory = mkdtempSync(path.join(tmpdir(), '4gms-stats-exact-recorded-signals-'))
    let database = createDatabase(directory)
    const locationId = insertLocation(database, { label: 'Escape', baseUrl: 'https://escape.4escape.io' })
    database.prepare(`
      INSERT INTO planning_history (
        location_id, cache_key, event_id, start_at, room_id, room_name,
        gm_external_ids_json, is_booked, booking_id, session_is_recorded,
        icon_urls_json, synced_at
      ) VALUES
        (?, 'chloe', 'chloe', '2026-09-02 19:00:00', NULL, 'Chloe', '["gm"]', 1, 'booking-chloe', 1, '[]', '2026-09-03T01:00:00.000Z'),
        (?, 'remote-recorded', 'remote-recorded', '2026-09-01 19:00:00', NULL, 'Remote', '["gm"]', 1, 'booking-remote', 1, '[]', '2026-09-03T01:00:00.000Z'),
        (?, 'local-recorded', 'local-recorded', '2026-08-31 19:00:00', NULL, 'Local', '["gm"]', 1, 'booking-local', 1, '[]', '2026-09-03T01:00:00.000Z')
    `).run(locationId, locationId, locationId)
    database.prepare(`
      INSERT INTO recorded_booking_sessions (location_id, booking_id, recorded_at)
      VALUES (?, 'booking-local', '2026-09-03T00:30:00.000Z')
    `).run(locationId)
    setPlanningStatsSyncAt(database, locationId, '2026-09', '2026-09-03T01:00:00.000Z')
    database.prepare("INSERT INTO app_settings (key, value, updated_at) VALUES ('other_sync_last_run:stats:1', '2026-09-03T01:00:00.000Z', '2026-09-03T01:00:00.000Z')").run()
    database.prepare("INSERT INTO app_settings (key, value, updated_at) VALUES ('other_sync_last_attempt:stats:1', '2026-09-03T01:01:00.000Z', '2026-09-03T01:01:00.000Z')").run()
    database.prepare("DELETE FROM app_settings WHERE key = 'migration_stats_sync_v13'").run()
    database.close()

    database = createDatabase(directory)
    expect(getPlanningStatsSyncAt(database, locationId, '2026-09')).toBeNull()
    expect(database.prepare('SELECT booking_id AS bookingId, session_is_recorded AS state FROM planning_history ORDER BY booking_id').all())
      .toEqual([
        { bookingId: 'booking-chloe', state: null },
        { bookingId: 'booking-local', state: 1 },
        { bookingId: 'booking-remote', state: null }
      ])
    expect(database.prepare("SELECT value FROM app_settings WHERE key = 'other_sync_last_run:stats:1'").get()).toBeUndefined()
    expect(database.prepare("SELECT value FROM app_settings WHERE key = 'other_sync_last_attempt:stats:1'").get()).toBeUndefined()
    expect(database.prepare("SELECT value FROM app_settings WHERE key = 'migration_stats_sync_v13'").get()).toEqual({ value: 'done' })

    database.prepare("UPDATE planning_history SET session_is_recorded = 0 WHERE booking_id = 'booking-chloe'").run()
    database.close()
    database = createDatabase(directory)
    expect(database.prepare("SELECT session_is_recorded AS state FROM planning_history WHERE booking_id = 'booking-chloe'").get())
      .toEqual({ state: 0 })
    database.close()
  })

  it('rebuilds room-link false positives while preserving durable 4GMs successes once', () => {
    directory = mkdtempSync(path.join(tmpdir(), '4gms-stats-room-link-rebuild-'))
    let database = createDatabase(directory)
    const locationId = insertLocation(database, { label: 'Escape', baseUrl: 'https://escape.4escape.io' })
    database.prepare(`
      INSERT INTO planning_history (
        location_id, cache_key, event_id, start_at, room_id, room_name,
        gm_external_ids_json, is_booked, booking_id, session_is_recorded,
        icon_urls_json, synced_at
      ) VALUES
        (?, 'chloe', 'chloe', '2026-09-02 19:00:00', NULL, 'Chloe', '["gm"]', 1, 'booking-chloe', 1, '[]', '2026-09-03T01:00:00.000Z'),
        (?, 'strict-false', 'strict-false', '2026-09-02 18:00:00', NULL, 'Strict false', '["gm"]', 1, 'booking-strict-false', 0, '[]', '2026-09-03T01:00:00.000Z'),
        (?, 'local', 'local', '2026-09-02 17:00:00', NULL, 'Local', '["gm"]', 1, 'booking-local', 1, '[]', '2026-09-03T01:00:00.000Z')
    `).run(locationId, locationId, locationId)
    database.prepare(`
      INSERT INTO recorded_booking_sessions (location_id, booking_id, recorded_at)
      VALUES (?, 'booking-local', '2026-09-03T00:30:00.000Z')
    `).run(locationId)
    setPlanningStatsSyncAt(database, locationId, '2026-09', '2026-09-03T01:00:00.000Z')
    database.prepare("INSERT INTO app_settings (key, value, updated_at) VALUES ('other_sync_last_run:stats:1', '2026-09-03T01:00:00.000Z', '2026-09-03T01:00:00.000Z')").run()
    database.prepare("DELETE FROM app_settings WHERE key = 'migration_stats_sync_v14'").run()
    database.close()

    database = createDatabase(directory)
    expect(getPlanningStatsSyncAt(database, locationId, '2026-09')).toBeNull()
    expect(database.prepare('SELECT booking_id AS bookingId, session_is_recorded AS state FROM planning_history ORDER BY booking_id').all())
      .toEqual([
        { bookingId: 'booking-chloe', state: null },
        { bookingId: 'booking-local', state: 1 },
        { bookingId: 'booking-strict-false', state: null }
      ])
    expect(database.prepare("SELECT value FROM app_settings WHERE key = 'other_sync_last_run:stats:1'").get()).toBeUndefined()
    expect(database.prepare("SELECT value FROM app_settings WHERE key = 'migration_stats_sync_v14'").get()).toEqual({ value: 'done' })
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
