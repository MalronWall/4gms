import { refreshCachedPlanningComments } from './planningComments.js'
import { mkdirSync } from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import type { AdminNotificationHistoryDevice, AdminNotificationHistoryEntry, AdminUser, AuthenticatedUser, AvailabilityCatalog, AvailabilityCatalogOption, EscapeLocation, EscapePremise, GmMember, NotificationHistoryDirection, NotificationHistoryStatus, PlanningField, PlanningItem, PlanningOrderComment, PlanningViewMode, SessionReminderPreference, ThemeBackground, ThemePrimaryColor, UserPlanningPreferences } from '../types.js'
import { DEFAULT_SESSION_REMINDER_LEAD_MINUTES, parseSessionReminderPreferences, readSessionReminderPreferences } from '../services/sessionReminderPreferences.js'

export type AppDatabase = Database.Database

interface UserRow {
  id: number
  email: string
  password_hash: string
  is_admin: number
  created_at: string
  updated_at: string
  last_login_at: string | null
}

interface LocationRow {
  id: number
  label: string
  base_url: string
  last_connection_test_at: string | null
  last_connection_ok: number | null
  last_members_sync_at: string | null
  last_members_sync_error: string | null
  last_planning_sync_at: string | null
  last_planning_sync_error: string | null
  planning_range_start: string | null
  planning_range_end: string | null
  created_at: string
  updated_at: string
}

// Convert a database location row into the public backend model.
const mapLocationRow = (database: AppDatabase, row: LocationRow): EscapeLocation => ({
  id: row.id,
  label: row.label,
  baseUrl: row.base_url,
  premises: listLocationPremises(database, row.id),
  lastConnectionTestAt: row.last_connection_test_at,
  lastConnectionOk: row.last_connection_ok === null ? null : row.last_connection_ok === 1,
  lastMembersSyncAt: row.last_members_sync_at,
  lastMembersSyncError: row.last_members_sync_error,
  lastPlanningSyncAt: row.last_planning_sync_at,
  lastPlanningSyncError: row.last_planning_sync_error,
  planningRangeStart: row.planning_range_start,
  planningRangeEnd: row.planning_range_end,
  createdAt: row.created_at,
  updatedAt: row.updated_at
})

// Initialize the SQLite database and create the initial schema.
export const createDatabase = (dataDir: string) => {
  const databaseDir = path.join(dataDir, 'database')
  mkdirSync(databaseDir, { recursive: true })

  const database = new Database(path.join(databaseDir, '4gms.sqlite'))
  database.pragma('journal_mode = WAL')
  database.pragma('foreign_keys = ON')
  database.pragma('busy_timeout = 5000')

  database.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      is_admin INTEGER NOT NULL DEFAULT 0,
      last_login_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      impersonator_user_id INTEGER,
      impersonation_mode TEXT,
      expires_at TEXT NOT NULL,
      expiration_notice_sent_for TEXT,
      expiration_notice_attempt_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (impersonator_user_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

    CREATE TABLE IF NOT EXISTS password_reset_tokens (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_user_id ON password_reset_tokens(user_id);
    CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_expires_at ON password_reset_tokens(expires_at);

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS escape_locations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      label TEXT NOT NULL,
      base_url TEXT NOT NULL UNIQUE,
      premise_id TEXT,
      premise_name TEXT,
      last_connection_test_at TEXT,
      last_connection_ok INTEGER,
      last_members_sync_at TEXT,
      last_members_sync_error TEXT,
      last_planning_sync_at TEXT,
      last_planning_sync_error TEXT,
      planning_range_start TEXT,
      planning_range_end TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS escape_premises (
      location_id INTEGER NOT NULL,
      external_id TEXT NOT NULL,
      name TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (location_id, external_id),
      FOREIGN KEY (location_id) REFERENCES escape_locations(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_escape_premises_location_id ON escape_premises(location_id);

    CREATE TABLE IF NOT EXISTS escape_rooms (
      location_id INTEGER NOT NULL,
      external_id TEXT NOT NULL,
      name TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (location_id, external_id),
      FOREIGN KEY (location_id) REFERENCES escape_locations(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_escape_rooms_location_id ON escape_rooms(location_id);

    CREATE TABLE IF NOT EXISTS escape_credentials (
      location_id INTEGER PRIMARY KEY,
      username_ciphertext TEXT NOT NULL,
      username_iv TEXT NOT NULL,
      username_tag TEXT NOT NULL,
      password_ciphertext TEXT NOT NULL,
      password_iv TEXT NOT NULL,
      password_tag TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (location_id) REFERENCES escape_locations(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS gm_members (
      location_id INTEGER NOT NULL,
      external_id TEXT NOT NULL,
      name TEXT NOT NULL,
      color TEXT,
      mobile_phone TEXT,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (location_id, external_id),
      FOREIGN KEY (location_id) REFERENCES escape_locations(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS user_escape_profiles (
      user_id INTEGER NOT NULL,
      location_id INTEGER NOT NULL,
      gm_external_id TEXT NOT NULL,
      verified_at TEXT,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (user_id, location_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (location_id) REFERENCES escape_locations(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS user_escape_credentials (
      user_id INTEGER NOT NULL,
      location_id INTEGER NOT NULL,
      username_ciphertext TEXT NOT NULL,
      username_iv TEXT NOT NULL,
      username_tag TEXT NOT NULL,
      password_ciphertext TEXT NOT NULL,
      password_iv TEXT NOT NULL,
      password_tag TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (user_id, location_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (location_id) REFERENCES escape_locations(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS planning_cache (
      location_id INTEGER NOT NULL,
      cache_key TEXT NOT NULL,
      event_id TEXT NOT NULL,
      start_at TEXT NOT NULL,
      end_at TEXT,
      room_id TEXT,
      room_name TEXT NOT NULL,
      gm_external_ids_json TEXT NOT NULL,
      is_booked INTEGER NOT NULL,
      player_count INTEGER,
      team_count INTEGER,
      customer_name TEXT,
      phone_number TEXT,
      customer_email TEXT,
      booking_observation TEXT,
      client_observation TEXT,
      order_id TEXT,
      order_comments_json TEXT NOT NULL DEFAULT '[]',
      observations TEXT,
      icon_urls_json TEXT NOT NULL DEFAULT '[]',
      payment_status TEXT NOT NULL,
      remaining_due REAL,
      amount_paid REAL,
      amount_total REAL,
      booking_id TEXT,
      booking_reference TEXT,
      booking_source TEXT,
      available_on_call INTEGER NOT NULL DEFAULT 0,
      session_is_recorded INTEGER,
      session_status TEXT,
      group_photo_url TEXT,
      is_closing INTEGER NOT NULL DEFAULT 0,
      synced_at TEXT NOT NULL,
      PRIMARY KEY (location_id, cache_key),
      FOREIGN KEY (location_id) REFERENCES escape_locations(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_planning_cache_location_start
      ON planning_cache(location_id, start_at);

    CREATE TABLE IF NOT EXISTS background_tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      actor_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      dedupe_key TEXT NOT NULL,
      location_id INTEGER,
      status TEXT NOT NULL DEFAULT 'queued',
      payload BLOB,
      created_at TEXT NOT NULL,
      finished_at TEXT,
      result_json TEXT,
      seen_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_background_tasks_status ON background_tasks(status, id);
    CREATE INDEX IF NOT EXISTS idx_background_tasks_owner ON background_tasks(user_id, actor_user_id, seen_at, id);
    CREATE INDEX IF NOT EXISTS idx_background_tasks_finished ON background_tasks(finished_at);

    CREATE TABLE IF NOT EXISTS planning_sync_runs (
      id INTEGER PRIMARY KEY,
      location_id INTEGER NOT NULL REFERENCES escape_locations(id) ON DELETE CASCADE,
      scope TEXT NOT NULL,
      trigger TEXT NOT NULL,
      status TEXT NOT NULL,
      started_at TEXT NOT NULL,
      finished_at TEXT,
      item_count INTEGER,
      error_message TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_planning_sync_runs_location_status ON planning_sync_runs(location_id, status);
    CREATE INDEX IF NOT EXISTS idx_planning_sync_runs_started ON planning_sync_runs(started_at DESC);

    CREATE TABLE IF NOT EXISTS planning_history (
      location_id INTEGER NOT NULL,
      cache_key TEXT NOT NULL,
      event_id TEXT NOT NULL,
      start_at TEXT NOT NULL,
      end_at TEXT,
      room_id TEXT,
      room_name TEXT NOT NULL,
      gm_external_ids_json TEXT NOT NULL,
      is_booked INTEGER NOT NULL,
      player_count INTEGER,
      team_count INTEGER,
      customer_name TEXT,
      phone_number TEXT,
      customer_email TEXT,
      booking_observation TEXT,
      client_observation TEXT,
      observations TEXT,
      payment_status TEXT NOT NULL DEFAULT 'unknown',
      remaining_due REAL,
      amount_paid REAL,
      amount_total REAL,
      booking_id TEXT,
      booking_reference TEXT,
      booking_source TEXT,
      available_on_call INTEGER NOT NULL DEFAULT 0,
      session_is_recorded INTEGER,
      session_status TEXT,
      icon_urls_json TEXT NOT NULL DEFAULT '[]',
      group_photo_url TEXT,
      is_closing INTEGER NOT NULL DEFAULT 0,
      synced_at TEXT NOT NULL,
      PRIMARY KEY (location_id, cache_key),
      FOREIGN KEY (location_id) REFERENCES escape_locations(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_planning_history_location_start
      ON planning_history(location_id, start_at);

    CREATE INDEX IF NOT EXISTS idx_planning_history_location_booking
      ON planning_history(location_id, booking_id);

    CREATE TABLE IF NOT EXISTS recorded_booking_sessions (
      location_id INTEGER NOT NULL,
      booking_id TEXT NOT NULL,
      recorded_at TEXT NOT NULL,
      PRIMARY KEY (location_id, booking_id),
      FOREIGN KEY (location_id) REFERENCES escape_locations(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS stats_sync_state (
      location_id INTEGER NOT NULL,
      month_key TEXT NOT NULL,
      synced_at TEXT NOT NULL,
      PRIMARY KEY (location_id, month_key),
      FOREIGN KEY (location_id) REFERENCES escape_locations(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS user_stats_settings (
      user_id INTEGER PRIMARY KEY,
      net_percent REAL NOT NULL DEFAULT 78.6,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS user_stats_room_rates (
      user_id INTEGER NOT NULL,
      location_id INTEGER NOT NULL,
      room_id TEXT NOT NULL,
      rate_cents INTEGER NOT NULL DEFAULT 2000,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (user_id, location_id, room_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (location_id) REFERENCES escape_locations(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS user_preferences (
      user_id INTEGER PRIMARY KEY,
      planning_view TEXT NOT NULL DEFAULT 'cards',
      planning_fields_json TEXT NOT NULL,
      planning_day_start_hour INTEGER NOT NULL DEFAULT 6,
      planning_reserved_only INTEGER NOT NULL DEFAULT 0,
      planning_hide_past INTEGER NOT NULL DEFAULT 0,
      planning_on_call_initialized INTEGER NOT NULL DEFAULT 1,
      planning_countdowns_initialized INTEGER NOT NULL DEFAULT 1,
      planning_summary_fields_initialized INTEGER NOT NULL DEFAULT 1,
      primary_color TEXT NOT NULL DEFAULT 'red',
      background_theme TEXT NOT NULL DEFAULT 'dark',
      location_order_json TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS location_registration_codes (
      location_id INTEGER PRIMARY KEY,
      code_hash TEXT NOT NULL,
      code_ciphertext TEXT,
      code_iv TEXT,
      code_tag TEXT,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (location_id) REFERENCES escape_locations(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS user_location_affiliations (
      user_id INTEGER NOT NULL,
      location_id INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, location_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (location_id) REFERENCES escape_locations(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_user_location_affiliations_user_id
      ON user_location_affiliations(user_id);

    CREATE TABLE IF NOT EXISTS user_notification_preferences (
      user_id INTEGER NOT NULL,
      location_id INTEGER NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 0,
      reservation_booked_enabled INTEGER NOT NULL DEFAULT 1,
      reservation_cancellation_enabled INTEGER NOT NULL DEFAULT 1,
      reservation_anonymous_enabled INTEGER NOT NULL DEFAULT 1,
      reservation_unfinalized_enabled INTEGER NOT NULL DEFAULT 1,
      reservation_closure_enabled INTEGER NOT NULL DEFAULT 1,
      session_reminder_enabled INTEGER NOT NULL DEFAULT 0,
      session_reminder_lead_minutes INTEGER NOT NULL DEFAULT 120,
      session_reminders_json TEXT NOT NULL DEFAULT '[]',
      alerts_on_shift_enabled INTEGER NOT NULL DEFAULT 0,
      support_alert_enabled INTEGER NOT NULL DEFAULT 0,
      support_days_json TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT NOT NULL,
      PRIMARY KEY (user_id, location_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (location_id) REFERENCES escape_locations(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS session_reminder_deliveries (
      user_id INTEGER NOT NULL,
      location_id INTEGER NOT NULL,
      operational_day_key TEXT NOT NULL,
      session_cache_key TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      last_attempt_at TEXT,
      delivered_at TEXT,
      last_error TEXT,
      PRIMARY KEY (user_id, location_id, operational_day_key),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (location_id) REFERENCES escape_locations(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_session_reminder_delivery_cleanup
      ON session_reminder_deliveries(operational_day_key);

    CREATE TABLE IF NOT EXISTS session_reminder_deliveries_v2 (
      user_id INTEGER NOT NULL,
      location_id INTEGER NOT NULL,
      target TEXT NOT NULL,
      lead_minutes INTEGER NOT NULL,
      operational_day_key TEXT NOT NULL,
      session_cache_key TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      last_attempt_at TEXT,
      delivered_at TEXT,
      last_error TEXT,
      PRIMARY KEY (user_id, location_id, target, lead_minutes, operational_day_key),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (location_id) REFERENCES escape_locations(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_session_reminder_delivery_v2_cleanup
      ON session_reminder_deliveries_v2(COALESCE(delivered_at, last_attempt_at));

    CREATE TABLE IF NOT EXISTS session_reminder_deliveries_v3 (
      user_id INTEGER NOT NULL,
      location_id INTEGER NOT NULL,
      target TEXT NOT NULL,
      lead_minutes INTEGER NOT NULL,
      operational_day_key TEXT NOT NULL,
      session_cache_key TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      last_attempt_at TEXT,
      delivered_at TEXT,
      last_error TEXT,
      PRIMARY KEY (user_id, location_id, target, lead_minutes, operational_day_key, session_cache_key),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (location_id) REFERENCES escape_locations(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_session_reminder_delivery_v3_cleanup
      ON session_reminder_deliveries_v3(COALESCE(delivered_at, last_attempt_at));

    CREATE TABLE IF NOT EXISTS ignored_recordings (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      location_id INTEGER NOT NULL REFERENCES escape_locations(id) ON DELETE CASCADE,
      booking_id TEXT NOT NULL,
      PRIMARY KEY (user_id, location_id, booking_id)
    );

    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      endpoint TEXT NOT NULL UNIQUE,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      device_label TEXT NOT NULL DEFAULT 'Appareil',
      user_agent TEXT,
      session_hash TEXT,
      provider_expires_at TEXT,
      invalidated_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user_id
      ON push_subscriptions(user_id);

    CREATE TABLE IF NOT EXISTS notification_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      direction TEXT NOT NULL,
      status TEXT NOT NULL,
      counterpart_user_id INTEGER,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      error_message TEXT,
      batch_id TEXT,
      url TEXT,
      is_retry INTEGER NOT NULL DEFAULT 0,
      devices_json TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (counterpart_user_id) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_notification_history_user_created
      ON notification_history(user_id, created_at DESC, id DESC);

    CREATE INDEX IF NOT EXISTS idx_notification_history_filters
      ON notification_history(direction, status, created_at DESC, id DESC);

    CREATE TABLE IF NOT EXISTS notification_history_admin_state (
      user_id INTEGER PRIMARY KEY,
      last_seen_error_id INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS availability_catalog_cache (
      location_id INTEGER PRIMARY KEY,
      tasks_json TEXT NOT NULL DEFAULT '[]',
      statuses_json TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT,
      last_error TEXT,
      FOREIGN KEY (location_id) REFERENCES escape_locations(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS user_feedback (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      title TEXT,
      message TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_user_feedback_status_created
      ON user_feedback(status, created_at DESC);
  `)

  const userColumns = database.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>

  if (!userColumns.some(column => column.name === 'last_login_at')) {
    database.exec('ALTER TABLE users ADD COLUMN last_login_at TEXT')
  }

  const sessionColumns = database.prepare('PRAGMA table_info(sessions)').all() as Array<{ name: string }>

  if (!sessionColumns.some(column => column.name === 'impersonator_user_id')) {
    database.exec('ALTER TABLE sessions ADD COLUMN impersonator_user_id INTEGER')
  }

  if (!sessionColumns.some(column => column.name === 'impersonation_mode')) {
    database.exec('ALTER TABLE sessions ADD COLUMN impersonation_mode TEXT')
  }

  for (const column of ['expiration_notice_sent_for', 'expiration_notice_attempt_at']) {
    if (!sessionColumns.some(existing => existing.name === column)) database.exec('ALTER TABLE sessions ADD COLUMN ' + column + ' TEXT')
  }

  const profileColumns = database.prepare('PRAGMA table_info(user_escape_profiles)').all() as Array<{ name: string }>

  if (!profileColumns.some(column => column.name === 'verified_at')) {
    database.exec('ALTER TABLE user_escape_profiles ADD COLUMN verified_at TEXT')
  }

  const preferenceColumns = database.prepare('PRAGMA table_info(user_preferences)').all() as Array<{ name: string }>

  if (!preferenceColumns.some(column => column.name === 'planning_day_start_hour')) {
    database.exec('ALTER TABLE user_preferences ADD COLUMN planning_day_start_hour INTEGER NOT NULL DEFAULT 6')
  }

  if (!preferenceColumns.some(column => column.name === 'planning_reserved_only')) {
    database.exec('ALTER TABLE user_preferences ADD COLUMN planning_reserved_only INTEGER NOT NULL DEFAULT 0')
  }

  if (!preferenceColumns.some(column => column.name === 'planning_hide_past')) {
    database.exec('ALTER TABLE user_preferences ADD COLUMN planning_hide_past INTEGER NOT NULL DEFAULT 0')
  }

  if (!preferenceColumns.some(column => column.name === 'planning_on_call_initialized')) {
    database.exec('ALTER TABLE user_preferences ADD COLUMN planning_on_call_initialized INTEGER NOT NULL DEFAULT 0')
    const rows = database.prepare('SELECT user_id AS userId, planning_fields_json AS fieldsJson FROM user_preferences').all() as Array<{ userId: number; fieldsJson: string }>
    const update = database.prepare('UPDATE user_preferences SET planning_fields_json = ?, planning_on_call_initialized = 1 WHERE user_id = ?')

    for (const row of rows) {
      try {
        const fields = JSON.parse(row.fieldsJson) as unknown
        const migrated = Array.isArray(fields) && !fields.includes('onCall') ? [...fields, 'onCall'] : fields
        update.run(JSON.stringify(migrated), row.userId)
      } catch {
        database.prepare('UPDATE user_preferences SET planning_on_call_initialized = 1 WHERE user_id = ?').run(row.userId)
      }
    }
  }

  if (!preferenceColumns.some(column => column.name === 'planning_countdowns_initialized')) {
    database.exec('ALTER TABLE user_preferences ADD COLUMN planning_countdowns_initialized INTEGER NOT NULL DEFAULT 0')
    const rows = database.prepare('SELECT user_id AS userId, planning_fields_json AS fieldsJson FROM user_preferences').all() as Array<{ userId: number; fieldsJson: string }>
    const update = database.prepare('UPDATE user_preferences SET planning_fields_json = ?, planning_countdowns_initialized = 1 WHERE user_id = ?')

    for (const row of rows) {
      try {
        const fields = JSON.parse(row.fieldsJson) as unknown
        const migrated = Array.isArray(fields)
          ? [...new Set([...fields, 'launchCountdown', 'remainingCountdown'])]
          : fields
        update.run(JSON.stringify(migrated), row.userId)
      } catch {
        database.prepare('UPDATE user_preferences SET planning_countdowns_initialized = 1 WHERE user_id = ?').run(row.userId)
      }
    }
  }

  if (!preferenceColumns.some(column => column.name === 'planning_summary_fields_initialized')) {
    database.exec('ALTER TABLE user_preferences ADD COLUMN planning_summary_fields_initialized INTEGER NOT NULL DEFAULT 0')
    const rows = database.prepare('SELECT user_id AS userId, planning_fields_json AS fieldsJson FROM user_preferences').all() as Array<{ userId: number; fieldsJson: string }>
    const update = database.prepare('UPDATE user_preferences SET planning_fields_json = ?, planning_summary_fields_initialized = 1 WHERE user_id = ?')

    for (const row of rows) {
      try {
        const fields = JSON.parse(row.fieldsJson) as unknown
        const migrated = Array.isArray(fields)
          ? [...new Set([...fields, 'reservedCount', 'dayTimeRange'])]
          : fields
        update.run(JSON.stringify(migrated), row.userId)
      } catch {
        database.prepare('UPDATE user_preferences SET planning_summary_fields_initialized = 1 WHERE user_id = ?').run(row.userId)
      }
    }
  }

  if (!preferenceColumns.some(column => column.name === 'primary_color')) {
    database.exec("ALTER TABLE user_preferences ADD COLUMN primary_color TEXT NOT NULL DEFAULT 'red'")
  }

  if (!preferenceColumns.some(column => column.name === 'background_theme')) {
    database.exec("ALTER TABLE user_preferences ADD COLUMN background_theme TEXT NOT NULL DEFAULT 'dark'")
  }

  if (!preferenceColumns.some(column => column.name === 'location_order_json')) {
    database.exec("ALTER TABLE user_preferences ADD COLUMN location_order_json TEXT NOT NULL DEFAULT '[]'")
  }

  const locationColumns = database.prepare('PRAGMA table_info(escape_locations)').all() as Array<{ name: string }>
  const locationMigrations = [
    ['last_planning_sync_at', 'TEXT'],
    ['last_planning_sync_error', 'TEXT'],
    ['planning_range_start', 'TEXT'],
    ['planning_range_end', 'TEXT']
  ] as const

  for (const [column, type] of locationMigrations) {
    if (!locationColumns.some(existing => existing.name === column)) {
      database.exec(`ALTER TABLE escape_locations ADD COLUMN ${column} ${type}`)
    }
  }

  const planningCacheColumns = database.prepare('PRAGMA table_info(planning_cache)').all() as Array<{ name: string }>
  const planningCacheMigrations = [
    ['amount_paid', 'REAL'],
    ['amount_total', 'REAL'],
    ['booking_id', 'TEXT'],
    ['phone_number', 'TEXT'],
    ['customer_email', 'TEXT'],
    ['booking_observation', 'TEXT'],
    ['client_observation', 'TEXT'],
    ['order_id', 'TEXT'],
    ['room_order', 'INTEGER'],
    ['premise_name', 'TEXT'],
    ['is_quote', 'INTEGER NOT NULL DEFAULT 0'],
    ['order_comments_json', "TEXT NOT NULL DEFAULT '[]'"],
    ['observations', 'TEXT'],
    ['icon_urls_json', "TEXT NOT NULL DEFAULT '[]'"],
    ['available_on_call', 'INTEGER NOT NULL DEFAULT 0'],
    ['session_is_recorded', 'INTEGER'],
    ['session_status', 'TEXT'],
    ['group_photo_url', 'TEXT'],
    ['is_closing', 'INTEGER NOT NULL DEFAULT 0']
  ] as const
  const planningCacheSchemaChanged = planningCacheMigrations.some(([column]) =>
    !planningCacheColumns.some(existing => existing.name === column)
  )

  for (const [column, type] of planningCacheMigrations) {
    if (!planningCacheColumns.some(existing => existing.name === column)) {
      database.exec(`ALTER TABLE planning_cache ADD COLUMN ${column} ${type}`)
    }
  }

  if (planningCacheSchemaChanged) {
    database.prepare('UPDATE escape_locations SET last_planning_sync_at = NULL').run()
  }

  const planningHistoryColumns = database.prepare('PRAGMA table_info(planning_history)').all() as Array<{ name: string }>

  const planningHistoryMigrations = [
    ['end_at', 'TEXT'],
    ['player_count', 'INTEGER'],
    ['team_count', 'INTEGER'],
    ['customer_name', 'TEXT'],
    ['phone_number', 'TEXT'],
    ['customer_email', 'TEXT'],
    ['booking_observation', 'TEXT'],
    ['client_observation', 'TEXT'],
    ['observations', 'TEXT'],
    ['payment_status', "TEXT NOT NULL DEFAULT 'unknown'"],
    ['remaining_due', 'REAL'],
    ['amount_paid', 'REAL'],
    ['amount_total', 'REAL'],
    ['booking_reference', 'TEXT'],
    ['booking_source', 'TEXT'],
    ['available_on_call', 'INTEGER NOT NULL DEFAULT 0'],
    ['session_is_recorded', 'INTEGER'],
    ['session_status', 'TEXT'],
    ['icon_urls_json', "TEXT NOT NULL DEFAULT '[]'"],
    ['group_photo_url', 'TEXT'],
    ['is_closing', 'INTEGER NOT NULL DEFAULT 0']
  ] as const

  for (const [column, type] of planningHistoryMigrations) {
    if (!planningHistoryColumns.some(existing => existing.name === column)) {
      database.exec(`ALTER TABLE planning_history ADD COLUMN ${column} ${type}`)
    }
  }

  const gmMemberColumns = database.prepare('PRAGMA table_info(gm_members)').all() as Array<{ name: string }>
  const gmMemberMigrations = [
    ['color', 'TEXT'],
    ['mobile_phone', 'TEXT']
  ] as const

  for (const [column, type] of gmMemberMigrations) {
    if (!gmMemberColumns.some(existing => existing.name === column)) {
      database.exec(`ALTER TABLE gm_members ADD COLUMN ${column} ${type}`)
    }
  }

  const notificationColumns = database.prepare('PRAGMA table_info(user_notification_preferences)').all() as Array<{ name: string }>
  const sessionRemindersColumnMissing = !notificationColumns.some(existing => existing.name === 'session_reminders_json')
  const notificationMigrations = [
    ['reservation_booked_enabled', 'INTEGER NOT NULL DEFAULT 1'],
    ['reservation_cancellation_enabled', 'INTEGER NOT NULL DEFAULT 1'],
    ['reservation_anonymous_enabled', 'INTEGER NOT NULL DEFAULT 1'],
    ['reservation_unfinalized_enabled', 'INTEGER NOT NULL DEFAULT 1'],
    ['reservation_closure_enabled', 'INTEGER NOT NULL DEFAULT 1'],
    ['session_reminder_enabled', 'INTEGER NOT NULL DEFAULT 0'],
    ['session_reminder_lead_minutes', 'INTEGER NOT NULL DEFAULT 120'],
    ['session_reminders_json', "TEXT NOT NULL DEFAULT '[]'"],
    ['alerts_on_shift_enabled', 'INTEGER NOT NULL DEFAULT 0'],
    ['support_alert_enabled', 'INTEGER NOT NULL DEFAULT 0'],
    ['support_days_json', "TEXT NOT NULL DEFAULT '[]'"]
  ] as const

  for (const [column, type] of notificationMigrations) {
    if (!notificationColumns.some(existing => existing.name === column)) {
      database.exec(`ALTER TABLE user_notification_preferences ADD COLUMN ${column} ${type}`)
    }
  }

  const notificationHistoryColumns = database.prepare('PRAGMA table_info(notification_history)').all() as Array<{ name: string }>

  if (!notificationHistoryColumns.some(column => column.name === 'batch_id')) {
    database.exec('ALTER TABLE notification_history ADD COLUMN batch_id TEXT')
  }

  if (!notificationHistoryColumns.some(column => column.name === 'url')) {
    database.exec('ALTER TABLE notification_history ADD COLUMN url TEXT')
  }

  if (!notificationHistoryColumns.some(column => column.name === 'is_retry')) {
    database.exec('ALTER TABLE notification_history ADD COLUMN is_retry INTEGER NOT NULL DEFAULT 0')
  }

  if (!notificationHistoryColumns.some(column => column.name === 'devices_json')) {
    database.exec('ALTER TABLE notification_history ADD COLUMN devices_json TEXT')
  }

  database.exec(`
    CREATE INDEX IF NOT EXISTS idx_notification_history_batch
      ON notification_history(batch_id, user_id, direction, created_at DESC, id DESC)
  `)

  const registrationCodeColumns = database.prepare('PRAGMA table_info(location_registration_codes)').all() as Array<{ name: string }>
  const registrationCodeMigrations = [
    ['code_ciphertext', 'TEXT'],
    ['code_iv', 'TEXT'],
    ['code_tag', 'TEXT']
  ] as const

  for (const [column, type] of registrationCodeMigrations) {
    if (!registrationCodeColumns.some(existing => existing.name === column)) {
      database.exec(`ALTER TABLE location_registration_codes ADD COLUMN ${column} ${type}`)
    }
  }

  // Existing verified profiles are already valid application affiliations after upgrading.
  database.prepare(`
    INSERT OR IGNORE INTO user_location_affiliations (user_id, location_id, created_at)
    SELECT user_id, location_id, updated_at
    FROM user_escape_profiles
  `).run()

  const pushSubscriptionColumns = database.prepare('PRAGMA table_info(push_subscriptions)').all() as Array<{ name: string }>
  const pushSubscriptionMigrations = [
    ['device_label', "TEXT NOT NULL DEFAULT 'Appareil'"],
    ['user_agent', 'TEXT'],
    ['session_hash', 'TEXT'],
    ['provider_expires_at', 'TEXT'],
    ['invalidated_at', 'TEXT']
  ] as const

  for (const [column, type] of pushSubscriptionMigrations) {
    if (!pushSubscriptionColumns.some(existing => existing.name === column)) {
      database.exec(`ALTER TABLE push_subscriptions ADD COLUMN ${column} ${type}`)
    }
  }

  database.exec('CREATE INDEX IF NOT EXISTS idx_push_subscriptions_session ON push_subscriptions(session_hash)')

  const statsHistoryMigrationKey = 'migration_stats_history_v1'
  const statsHistoryMigration = database.prepare('SELECT value FROM app_settings WHERE key = ?').get(statsHistoryMigrationKey) as { value: string } | undefined

  if (!statsHistoryMigration) {
    database.prepare('UPDATE escape_locations SET last_planning_sync_at = NULL').run()
    database.prepare(`
      INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `).run(statsHistoryMigrationKey, 'done', new Date().toISOString())
  }

  const statsSyncV2MigrationKey = 'migration_stats_sync_v2'
  const statsSyncV2Migration = database.prepare('SELECT value FROM app_settings WHERE key = ?').get(statsSyncV2MigrationKey) as { value: string } | undefined

  if (!statsSyncV2Migration) {
    database.prepare('DELETE FROM stats_sync_state').run()
    database.prepare(`
      INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `).run(statsSyncV2MigrationKey, 'done', new Date().toISOString())
  }

  const statsSyncV3MigrationKey = 'migration_stats_sync_v3'
  const statsSyncV3Migration = database.prepare('SELECT value FROM app_settings WHERE key = ?').get(statsSyncV3MigrationKey) as { value: string } | undefined

  if (!statsSyncV3Migration) {
    database.prepare('DELETE FROM stats_sync_state').run()
    database.prepare(`
      INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `).run(statsSyncV3MigrationKey, 'done', new Date().toISOString())
  }

  const statsSyncV4MigrationKey = 'migration_stats_sync_v4'
  const statsSyncV4Migration = database.prepare('SELECT value FROM app_settings WHERE key = ?').get(statsSyncV4MigrationKey) as { value: string } | undefined

  if (!statsSyncV4Migration) {
    database.prepare('DELETE FROM stats_sync_state').run()
    database.prepare(`
      INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `).run(statsSyncV4MigrationKey, 'done', new Date().toISOString())
  }

  const statsSyncV5MigrationKey = 'migration_stats_sync_v5'
  const statsSyncV5Migration = database.prepare('SELECT value FROM app_settings WHERE key = ?').get(statsSyncV5MigrationKey) as { value: string } | undefined

  if (!statsSyncV5Migration) {
    database.prepare('DELETE FROM stats_sync_state').run()
    database.prepare(`
      INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `).run(statsSyncV5MigrationKey, 'done', new Date().toISOString())
  }

  const statsSyncV6MigrationKey = 'migration_stats_sync_v6'
  const statsSyncV6Migration = database.prepare('SELECT value FROM app_settings WHERE key = ?').get(statsSyncV6MigrationKey) as { value: string } | undefined

  if (!statsSyncV6Migration) {
    database.prepare('DELETE FROM stats_sync_state').run()
    database.prepare(`
      INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `).run(statsSyncV6MigrationKey, 'done', new Date().toISOString())
  }

  const statsSyncV7MigrationKey = 'migration_stats_sync_v7'
  const statsSyncV7Migration = database.prepare('SELECT value FROM app_settings WHERE key = ?').get(statsSyncV7MigrationKey) as { value: string } | undefined

  if (!statsSyncV7Migration) {
    // Rebuild every civil month after centralizing 4escape's 06:00 source-page boundaries.
    database.prepare('DELETE FROM stats_sync_state').run()
    database.prepare(`
      INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `).run(statsSyncV7MigrationKey, 'done', new Date().toISOString())
  }

  const statsSyncV8MigrationKey = 'migration_stats_sync_v8'
  const statsSyncV8Migration = database.prepare('SELECT value FROM app_settings WHERE key = ?').get(statsSyncV8MigrationKey) as { value: string } | undefined

  if (!statsSyncV8Migration) {
    // Rebuild visible months with canonical booking identities and restart the new rolling lookback state.
    database.prepare('DELETE FROM stats_sync_state').run()
    database.prepare("DELETE FROM app_settings WHERE key LIKE 'other_sync_last_run:stats:%'").run()
    database.prepare(`
      INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `).run(statsSyncV8MigrationKey, 'done', new Date().toISOString())
  }

  const statsSyncV9MigrationKey = 'migration_stats_sync_v9'
  const statsSyncV9Migration = database.prepare('SELECT value FROM app_settings WHERE key = ?').get(statsSyncV9MigrationKey) as { value: string } | undefined

  if (!statsSyncV9Migration) {
    // Remove ambiguous legacy rows before rebuilding them with fixed timezone and booking identities.
    database.prepare('DELETE FROM planning_history').run()
    database.prepare('DELETE FROM stats_sync_state').run()
    database.prepare("DELETE FROM app_settings WHERE key LIKE 'other_sync_last_run:stats:%' OR key LIKE 'other_sync_last_attempt:stats:%'").run()
    database.prepare(`
      INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `).run(statsSyncV9MigrationKey, 'done', new Date().toISOString())
  }

  if (sessionRemindersColumnMissing) {
    const legacyReminders = database.prepare(`
      SELECT user_id AS userId, location_id AS locationId,
             session_reminder_lead_minutes AS leadMinutes
      FROM user_notification_preferences
      WHERE session_reminder_enabled = 1
    `).all() as Array<{ userId: number; locationId: number; leadMinutes: number }>
    const migrateReminder = database.prepare(`
      UPDATE user_notification_preferences
      SET session_reminders_json = ?
      WHERE user_id = ? AND location_id = ?
    `)

    for (const reminder of legacyReminders) {
      const leadMinutes = Number.isInteger(reminder.leadMinutes) && reminder.leadMinutes >= 1 && reminder.leadMinutes <= 1439
        ? reminder.leadMinutes
        : DEFAULT_SESSION_REMINDER_LEAD_MINUTES
      migrateReminder.run(JSON.stringify([{ target: 'on_call', leadMinutes }]), reminder.userId, reminder.locationId)
    }
  }

  const sessionReminderDeliveriesV2MigrationKey = 'migration_session_reminder_deliveries_v2'
  const sessionReminderDeliveriesV2Migration = database.prepare('SELECT value FROM app_settings WHERE key = ?')
    .get(sessionReminderDeliveriesV2MigrationKey) as { value: string } | undefined

  if (!sessionReminderDeliveriesV2Migration) {
    const migrateSessionReminderDeliveries = database.transaction(() => {
      // Preserve deduplication for reminders sent before multi-rule preferences exactly once.
      // Replaying this copy after a lead-time change would incorrectly mark the new rule sent.
      database.prepare(`
        INSERT OR IGNORE INTO session_reminder_deliveries_v2 (
          user_id, location_id, target, lead_minutes, operational_day_key,
          session_cache_key, attempts, last_attempt_at, delivered_at, last_error
        )
        SELECT deliveries.user_id, deliveries.location_id, 'on_call',
               COALESCE(preferences.session_reminder_lead_minutes, 120),
               deliveries.operational_day_key, deliveries.session_cache_key,
               deliveries.attempts, deliveries.last_attempt_at, deliveries.delivered_at, deliveries.last_error
        FROM session_reminder_deliveries AS deliveries
        LEFT JOIN user_notification_preferences AS preferences
          ON preferences.user_id = deliveries.user_id
          AND preferences.location_id = deliveries.location_id
      `).run()
      database.prepare(`
        INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
      `).run(sessionReminderDeliveriesV2MigrationKey, 'done', new Date().toISOString())
    })
    migrateSessionReminderDeliveries()
  }

  const sessionReminderDeliveriesV3MigrationKey = 'migration_session_reminder_deliveries_v3'
  const sessionReminderDeliveriesV3Migration = database.prepare('SELECT value FROM app_settings WHERE key = ?')
    .get(sessionReminderDeliveriesV3MigrationKey) as { value: string } | undefined

  if (!sessionReminderDeliveriesV3Migration) {
    // Preserve every delivery already known by the former one-row-per-day model once.
    // The v3 key adds the session itself so distinct reserved-game blocks can each be reminded.
    const migrateSessionReminderDeliveriesV3 = database.transaction(() => {
      database.prepare(`
        INSERT OR IGNORE INTO session_reminder_deliveries_v3 (
          user_id, location_id, target, lead_minutes, operational_day_key,
          session_cache_key, attempts, last_attempt_at, delivered_at, last_error
        )
        SELECT user_id, location_id, target, lead_minutes, operational_day_key,
               session_cache_key, attempts, last_attempt_at, delivered_at, last_error
        FROM session_reminder_deliveries_v2
      `).run()
      database.prepare(`
        INSERT INTO app_settings (key, value, updated_at) VALUES (?, 'done', ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
      `).run(sessionReminderDeliveriesV3MigrationKey, new Date().toISOString())
    })
    migrateSessionReminderDeliveriesV3()
  }

  const statsSyncV10MigrationKey = 'migration_stats_sync_v10'
  const statsSyncV10Migration = database.prepare('SELECT value FROM app_settings WHERE key = ?').get(statsSyncV10MigrationKey) as { value: string } | undefined

  if (!statsSyncV10Migration) {
    // Re-fetch the recent Stats window with the session-recording state required by the Planning action.
    database.prepare('DELETE FROM stats_sync_state').run()
    database.prepare("DELETE FROM app_settings WHERE key LIKE 'other_sync_last_run:stats:%' OR key LIKE 'other_sync_last_attempt:stats:%'").run()
    database.prepare(`
      INSERT INTO app_settings (key, value, updated_at) VALUES ('stats_sync_past_days', '14', ?)
      ON CONFLICT(key) DO UPDATE SET
        value = CASE WHEN CAST(value AS INTEGER) < 14 THEN '14' ELSE value END,
        updated_at = excluded.updated_at
    `).run(new Date().toISOString())
    database.prepare(`
      INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `).run(statsSyncV10MigrationKey, 'done', new Date().toISOString())
  }

  const statsSyncV11MigrationKey = 'migration_stats_sync_v11'
  const statsSyncV11Migration = database.prepare('SELECT value FROM app_settings WHERE key = ?').get(statsSyncV11MigrationKey) as { value: string } | undefined

  if (!statsSyncV11Migration) {
    const migrateSessionRecordingDetection = database.transaction(() => {
      // Keep confirmed successes outside the replaceable Stats cache and discard false states
      // inferred from session.is_record before rebuilding with the reliable composite signal.
      database.prepare(`
        INSERT OR IGNORE INTO recorded_booking_sessions (location_id, booking_id, recorded_at)
        SELECT location_id, booking_id, synced_at
        FROM planning_history
        WHERE booking_id IS NOT NULL AND session_is_recorded = 1
      `).run()
      database.prepare('UPDATE planning_history SET session_is_recorded = NULL WHERE session_is_recorded = 0').run()
      database.prepare('DELETE FROM stats_sync_state').run()
      database.prepare("DELETE FROM app_settings WHERE key LIKE 'other_sync_last_run:stats:%' OR key LIKE 'other_sync_last_attempt:stats:%'").run()
      database.prepare(`
        INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
      `).run(statsSyncV11MigrationKey, 'done', new Date().toISOString())
    })
    migrateSessionRecordingDetection()
  }

  const statsSyncV12MigrationKey = 'migration_stats_sync_v12'
  const statsSyncV12Migration = database.prepare('SELECT value FROM app_settings WHERE key = ?').get(statsSyncV12MigrationKey) as { value: string } | undefined

  if (!statsSyncV12Migration) {
    const migratePersistedSessionSignals = database.transaction(() => {
      // Hide classifications made before order session references and finished participant
      // materialization were understood, then rebuild the replaceable Stats cache once.
      database.prepare('UPDATE planning_history SET session_is_recorded = NULL WHERE session_is_recorded = 0').run()
      database.prepare('DELETE FROM stats_sync_state').run()
      database.prepare("DELETE FROM app_settings WHERE key LIKE 'other_sync_last_run:stats:%' OR key LIKE 'other_sync_last_attempt:stats:%'").run()
      database.prepare(`
        INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
      `).run(statsSyncV12MigrationKey, 'done', new Date().toISOString())
    })
    migratePersistedSessionSignals()
  }

  const statsSyncV13MigrationKey = 'migration_stats_sync_v13'
  const statsSyncV13Migration = database.prepare('SELECT value FROM app_settings WHERE key = ?').get(statsSyncV13MigrationKey) as { value: string } | undefined

  if (!statsSyncV13Migration) {
    const rebuildExactRecordedSessionSignals = database.transaction(() => {
      // order.session, CSS state, players and attachment timestamps are not reliable proof
      // that the form was saved. Rebuild every replaceable classification while preserving
      // only bookings explicitly confirmed through 4GMs' durable success registry.
      database.prepare(`
        UPDATE planning_history
        SET session_is_recorded = NULL
        WHERE booking_id IS NULL
          OR NOT EXISTS (
            SELECT 1
            FROM recorded_booking_sessions recorded
            WHERE recorded.location_id = planning_history.location_id
              AND recorded.booking_id = planning_history.booking_id
          )
      `).run()
      database.prepare('DELETE FROM stats_sync_state').run()
      database.prepare("DELETE FROM app_settings WHERE key LIKE 'other_sync_last_run:stats:%' OR key LIKE 'other_sync_last_attempt:stats:%'").run()
      database.prepare(`
        INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
      `).run(statsSyncV13MigrationKey, 'done', new Date().toISOString())
    })
    rebuildExactRecordedSessionSignals()
  }

  const statsSyncV14MigrationKey = 'migration_stats_sync_v14'
  const statsSyncV14Migration = database.prepare('SELECT value FROM app_settings WHERE key = ?').get(statsSyncV14MigrationKey) as { value: string } | undefined

  if (!statsSyncV14Migration) {
    const rebuildSessionSignalsWithoutRoomLinks = database.transaction(() => {
      // customer.room_links is populated automatically by 4escape and can falsely mark an
      // untouched booking as recorded. Discard every replaceable classification and rebuild
      // Stats while preserving only sessions durably confirmed after a successful 4GMs write.
      database.prepare(`
        UPDATE planning_history
        SET session_is_recorded = NULL
        WHERE booking_id IS NULL
          OR NOT EXISTS (
            SELECT 1
            FROM recorded_booking_sessions recorded
            WHERE recorded.location_id = planning_history.location_id
              AND recorded.booking_id = planning_history.booking_id
          )
      `).run()
      database.prepare('DELETE FROM stats_sync_state').run()
      database.prepare("DELETE FROM app_settings WHERE key LIKE 'other_sync_last_run:stats:%' OR key LIKE 'other_sync_last_attempt:stats:%'").run()
      database.prepare(`
        INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
      `).run(statsSyncV14MigrationKey, 'done', new Date().toISOString())
    })
    rebuildSessionSignalsWithoutRoomLinks()
  }

  const statsSyncV15MigrationKey = 'migration_stats_sync_v15'
  const statsSyncV15Migration = database.prepare('SELECT value FROM app_settings WHERE key = ?').get(statsSyncV15MigrationKey) as { value: string } | undefined

  if (!statsSyncV15Migration) {
    const migrateReliableRecordedSessionRegistry = database.transaction(() => {
      const legacyBoundary = database.prepare(`
        SELECT updated_at AS updatedAt
        FROM app_settings
        WHERE key = 'migration_stats_sync_v11'
      `).get() as { updatedAt: string } | undefined

      if (legacyBoundary?.updatedAt) {
        // v11 seeded this durable table from the then-unreliable remote classification.
        // Entries written at or before the migration boundary cannot be user actions because
        // the migration completes before the server starts accepting recording requests.
        database.prepare(`
          DELETE FROM recorded_booking_sessions
          WHERE recorded_at <= ?
        `).run(legacyBoundary.updatedAt)
      }

      // v14 deliberately invalidated the old boolean while waiting for Stats to refresh.
      // Reconstruct an immediately usable queue from the session status already stored in the
      // historical row: 4escape keeps status=finished only after session information was saved.
      database.prepare(`
        UPDATE planning_history
        SET session_is_recorded = CASE
          WHEN lower(trim(COALESCE(session_status, ''))) = 'finished' THEN 1
          ELSE 0
        END
        WHERE is_booked = 1
          AND booking_id IS NOT NULL
          AND NOT EXISTS (
            SELECT 1
            FROM recorded_booking_sessions recorded
            WHERE recorded.location_id = planning_history.location_id
              AND recorded.booking_id = planning_history.booking_id
          )
      `).run()
      database.prepare('DELETE FROM stats_sync_state').run()
      database.prepare("DELETE FROM app_settings WHERE key LIKE 'other_sync_last_run:stats:%' OR key LIKE 'other_sync_last_attempt:stats:%'").run()
      database.prepare(`
        INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
      `).run(statsSyncV15MigrationKey, 'done', new Date().toISOString())
    })
    migrateReliableRecordedSessionRegistry()
  }

  const feedbackStatusV2MigrationKey = 'migration_feedback_status_v2'
  const feedbackStatusV2Migration = database.prepare('SELECT value FROM app_settings WHERE key = ?').get(feedbackStatusV2MigrationKey) as { value: string } | undefined

  if (!feedbackStatusV2Migration) {
    const migrateFeedbackStatuses = database.transaction(() => {
      database.prepare("UPDATE user_feedback SET status = 'in_progress' WHERE status = 'todo'").run()
      database.prepare("UPDATE user_feedback SET status = 'resolved' WHERE status = 'done'").run()
      database.prepare(`
        INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
      `).run(feedbackStatusV2MigrationKey, 'done', new Date().toISOString())
    })
    migrateFeedbackStatuses()
  }

  const feedbackColumns = database.prepare('PRAGMA table_info(user_feedback)').all() as Array<{ name: string }>

  if (!feedbackColumns.some(column => column.name === 'title')) {
    database.exec('ALTER TABLE user_feedback ADD COLUMN title TEXT')
  }

  const notificationHistoryUnreadV1MigrationKey = 'migration_notification_history_unread_v1'
  const notificationHistoryUnreadV1Migration = database.prepare('SELECT value FROM app_settings WHERE key = ?')
    .get(notificationHistoryUnreadV1MigrationKey) as { value: string } | undefined

  if (!notificationHistoryUnreadV1Migration) {
    const initializeNotificationHistoryCursors = database.transaction(() => {
      const now = new Date().toISOString()
      database.prepare(`
        INSERT OR IGNORE INTO notification_history_admin_state (user_id, last_seen_error_id, updated_at)
        SELECT users.id,
               COALESCE((SELECT MAX(history.id) FROM notification_history AS history WHERE history.status = 'error'), 0),
               ?
        FROM users
        WHERE users.is_admin = 1
      `).run(now)
      database.prepare(`
        INSERT INTO app_settings (key, value, updated_at) VALUES (?, 'done', ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
      `).run(notificationHistoryUnreadV1MigrationKey, now)
    })
    initializeNotificationHistoryCursors()
  }

  // Migrate any location created by an earlier schema to the multi-premise table.
  database.prepare(`
    INSERT OR IGNORE INTO escape_premises (location_id, external_id, name, updated_at)
    SELECT id, premise_id, COALESCE(premise_name, premise_id), updated_at
    FROM escape_locations
    WHERE premise_id IS NOT NULL AND premise_id <> ''
  `).run()

  return database
}

export type FeedbackStatus = 'pending' | 'backlog' | 'to_check' | 'in_progress' | 'resolved'

export interface FeedbackEntry {
  id: number
  userId: number
  email: string
  title: string | null
  message: string
  status: FeedbackStatus
  createdAt: string
  updatedAt: string
}

// Store one user feedback message for administrator review.
export const createUserFeedback = (
  database: AppDatabase,
  userId: number,
  message: string,
  status: FeedbackStatus = 'pending',
  title: string | null = null
) => {
  const now = new Date().toISOString()
  const result = database.prepare('INSERT INTO user_feedback (user_id, title, message, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(userId, title, message, status, now, now)
  return Number(result.lastInsertRowid)
}

// List all feedback newest first with the sender email.
export const listFeedback = (database: AppDatabase): FeedbackEntry[] => database.prepare(`
  SELECT feedback.id, feedback.user_id AS userId, users.email, feedback.title, feedback.message, feedback.status,
         feedback.created_at AS createdAt, feedback.updated_at AS updatedAt
  FROM user_feedback feedback
  INNER JOIN users ON users.id = feedback.user_id
  ORDER BY feedback.created_at DESC, feedback.id DESC
`).all().map(row => row as FeedbackEntry)

// Return feedback senders for the administrator filter without exposing unrelated account data.
export const listFeedbackUsers = (database: AppDatabase) => database.prepare(`
  SELECT DISTINCT users.id, users.email
  FROM user_feedback feedback
  INNER JOIN users ON users.id = feedback.user_id
  ORDER BY users.email COLLATE NOCASE ASC
`).all() as Array<{ id: number; email: string }>

// Count every workflow state with the same sender/text filters as the list, independently of the active status filter.
export const countFeedbackByStatus = (
  database: AppDatabase,
  filters: { userId?: number | null; search?: string } = {}
): Record<FeedbackStatus, number> => {
  const clauses: string[] = []
  const values: Array<string | number> = []
  const userId = Number.isInteger(filters.userId) && Number(filters.userId) > 0 ? Number(filters.userId) : null
  const search = filters.search?.trim().slice(0, 200) || ''

  if (userId !== null) {
    clauses.push('feedback.user_id = ?')
    values.push(userId)
  }

  if (search) {
    const pattern = `%${search.replace(/[\\%_]/g, '$&')}%`
    clauses.push(`(
      COALESCE(feedback.title, '') LIKE ? ESCAPE '\\' COLLATE NOCASE
      OR feedback.message LIKE ? ESCAPE '\\' COLLATE NOCASE
      OR users.email LIKE ? ESCAPE '\\' COLLATE NOCASE
    )`)
    values.push(pattern, pattern, pattern)
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''
  const rows = database.prepare(`
    SELECT feedback.status, COUNT(*) AS count
    FROM user_feedback AS feedback
    INNER JOIN users ON users.id = feedback.user_id
    ${where}
    GROUP BY feedback.status
  `).all(...values) as Array<{ status: FeedbackStatus; count: number }>
  const counts: Record<FeedbackStatus, number> = { pending: 0, backlog: 0, to_check: 0, in_progress: 0, resolved: 0 }

  for (const row of rows) counts[row.status] = row.count
  return counts
}

// Page feedback with safe server-side filters and a stable date order.
export const listFeedbackPage = (
  database: AppDatabase,
  filters: {
    userId?: number | null
    status?: 'all' | FeedbackStatus | FeedbackStatus[]
    search?: string
    sort?: 'asc' | 'desc'
    page?: number
    pageSize?: number
  } = {}
) => {
  const clauses: string[] = []
  const values: Array<string | number> = []
  const userId = Number.isInteger(filters.userId) && Number(filters.userId) > 0 ? Number(filters.userId) : null
  const status = filters.status ?? 'all'
  const sort = filters.sort === 'asc' ? 'ASC' : 'DESC'
  const pageSize = Math.min(Math.max(filters.pageSize ?? 10, 1), 100)
  const requestedPage = Math.max(filters.page ?? 1, 1)
  const search = filters.search?.trim().slice(0, 200) || ''

  if (userId !== null) {
    clauses.push('feedback.user_id = ?')
    values.push(userId)
  }

  if (Array.isArray(status)) {
    const statuses = [...new Set(status)]
    if (statuses.length === 0) {
      clauses.push('1 = 0')
    } else {
      clauses.push(`feedback.status IN (${statuses.map(() => '?').join(', ')})`)
      values.push(...statuses)
    }
  } else if (status !== 'all') {
    clauses.push('feedback.status = ?')
    values.push(status)
  }

  if (search) {
    const pattern = `%${search.replace(/[\\%_]/g, '$&')}%`
    clauses.push(`(
      COALESCE(feedback.title, '') LIKE ? ESCAPE '\\' COLLATE NOCASE
      OR feedback.message LIKE ? ESCAPE '\\' COLLATE NOCASE
      OR users.email LIKE ? ESCAPE '\\' COLLATE NOCASE
    )`)
    values.push(pattern, pattern, pattern)
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''
  const countRow = database.prepare(`
    SELECT COUNT(*) AS count
    FROM user_feedback feedback
    INNER JOIN users ON users.id = feedback.user_id
    ${where}
  `).get(...values) as { count: number }
  const total = countRow.count
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const page = Math.min(requestedPage, totalPages)
  const entries = database.prepare(`
    SELECT feedback.id, feedback.user_id AS userId, users.email, feedback.title, feedback.message, feedback.status,
           feedback.created_at AS createdAt, feedback.updated_at AS updatedAt
    FROM user_feedback feedback
    INNER JOIN users ON users.id = feedback.user_id
    ${where}
    ORDER BY feedback.created_at ${sort}, feedback.id ${sort}
    LIMIT ? OFFSET ?
  `).all(...values, pageSize, (page - 1) * pageSize).map(row => row as FeedbackEntry)

  return { entries, page, pageSize, total, totalPages }
}

// Edit feedback content and/or workflow state as one database update.
export const updateFeedback = (
  database: AppDatabase,
  id: number,
  values: { title?: string | null; message?: string; status?: FeedbackStatus }
) => {
  const existing = listFeedback(database).find(entry => entry.id === id)
  if (!existing) return null

  database.prepare(`
    UPDATE user_feedback
    SET title = ?, message = ?, status = ?, updated_at = ?
    WHERE id = ?
  `).run(
    values.title === undefined ? existing.title : values.title,
    values.message === undefined ? existing.message : values.message,
    values.status ?? existing.status,
    new Date().toISOString(),
    id
  )
  return listFeedback(database).find(entry => entry.id === id) ?? null
}

// Change the triage state of one feedback entry.
export const setFeedbackStatus = (database: AppDatabase, id: number, status: FeedbackStatus) => updateFeedback(database, id, { status })

// Remove one feedback entry permanently.
export const deleteFeedback = (database: AppDatabase, id: number) => database.prepare('DELETE FROM user_feedback WHERE id = ?').run(id).changes > 0

// Count feedback entries that still require administrator attention.
export const countOpenFeedback = (database: AppDatabase) => {
  const row = database.prepare("SELECT COUNT(*) AS count FROM user_feedback WHERE status <> 'resolved'").get() as { count: number }
  return row.count
}

// Count registered users to determine whether initial setup is required.
export const countUsers = (database: AppDatabase) => {
  const row = database.prepare('SELECT COUNT(*) AS count FROM users').get() as { count: number }

  return row.count
}

// Create a local 4GMs user.
export const createUser = (
  database: AppDatabase,
  email: string,
  passwordHash: string,
  isAdmin: boolean
) => {
  const now = new Date().toISOString()
  const result = database.prepare(`
    INSERT INTO users (email, password_hash, is_admin, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(email, passwordHash, isAdmin ? 1 : 0, now, now)

  const userId = Number(result.lastInsertRowid)
  if (isAdmin) {
    database.prepare(`
      INSERT OR IGNORE INTO notification_history_admin_state (user_id, last_seen_error_id, updated_at)
      VALUES (?, (SELECT COALESCE(MAX(id), 0) FROM notification_history WHERE status = 'error'), ?)
    `).run(userId, now)
  }

  return userId
}

// Find a user by email for authentication.
export const findUserByEmail = (database: AppDatabase, email: string) => database
  .prepare('SELECT id, email, password_hash, is_admin, created_at, updated_at, last_login_at FROM users WHERE email = ?')
  .get(email) as UserRow | undefined

// Find a local account by id for administrator-triggered password recovery.
export const findUserById = (database: AppDatabase, userId: number) => database
  .prepare('SELECT id, email, password_hash, is_admin, created_at, updated_at, last_login_at FROM users WHERE id = ?')
  .get(userId) as UserRow | undefined

// Store one hashed, expiring password-reset token while invalidating older links for the account.
export const replacePasswordResetToken = (
  database: AppDatabase,
  userId: number,
  tokenHash: string,
  expiresAt: string
) => {
  const transaction = database.transaction(() => {
    database.prepare('DELETE FROM password_reset_tokens WHERE user_id = ?').run(userId)
    database.prepare(`
      INSERT INTO password_reset_tokens (token_hash, user_id, expires_at, created_at)
      VALUES (?, ?, ?, ?)
    `).run(tokenHash, userId, expiresAt, new Date().toISOString())
  })
  transaction()
}

// Read a still-valid reset token without ever storing or returning its clear value.
export const findPasswordResetToken = (database: AppDatabase, tokenHash: string) => database.prepare(`
  SELECT token_hash AS tokenHash, user_id AS userId, expires_at AS expiresAt
  FROM password_reset_tokens
  WHERE token_hash = ? AND expires_at > ?
`).get(tokenHash, new Date().toISOString()) as { tokenHash: string; userId: number; expiresAt: string } | undefined

// Remove one password-reset token after a failed delivery or successful use.
export const deletePasswordResetToken = (database: AppDatabase, tokenHash: string) => {
  database.prepare('DELETE FROM password_reset_tokens WHERE token_hash = ?').run(tokenHash)
}

// Change a local password, revoke sessions and invalidate every recovery link for that account.
export const updateUserPassword = (
  database: AppDatabase,
  userId: number,
  passwordHash: string,
  preservedSessionHash?: string
) => {
  const now = new Date().toISOString()
  database.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(passwordHash, now, userId)
  if (preservedSessionHash) {
    database.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?').run(userId, preservedSessionHash)
  } else {
    database.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId)
  }
  database.prepare('DELETE FROM password_reset_tokens WHERE user_id = ?').run(userId)
}

// Find an authenticated user from a stored session token hash, including optional administrator impersonation state.
export const findUserBySessionHash = (database: AppDatabase, tokenHash: string) => {
  const row = database.prepare(`
    SELECT users.id, users.email, users.is_admin,
           sessions.impersonator_user_id AS impersonatorUserId,
           sessions.impersonation_mode AS impersonationMode
    FROM sessions
    INNER JOIN users ON users.id = sessions.user_id
    WHERE sessions.token_hash = ? AND sessions.expires_at > ?
  `).get(tokenHash, new Date().toISOString()) as {
    id: number
    email: string
    is_admin: number
    impersonatorUserId: number | null
    impersonationMode: string | null
  } | undefined

  if (!row) {
    return null
  }

  const isImpersonating = row.impersonatorUserId !== null
  const isFreshPreview = row.impersonationMode === 'new'

  return {
    id: row.id,
    email: row.email,
    isAdmin: isImpersonating ? false : row.is_admin === 1,
    isImpersonating,
    isFreshPreview
  } satisfies AuthenticatedUser
}

// Persist a hashed session token.
export const createSession = (
  database: AppDatabase,
  tokenHash: string,
  userId: number,
  expiresAt: string
) => {
  database.prepare(`
    INSERT INTO sessions (token_hash, user_id, expires_at, created_at)
    VALUES (?, ?, ?, ?)
  `).run(tokenHash, userId, expiresAt, new Date().toISOString())
}

// Switch the current browser session to another account while retaining the original administrator for a safe return.
export const startSessionImpersonation = (
  database: AppDatabase,
  tokenHash: string,
  adminUserId: number,
  targetUserId: number,
  mode: 'user' | 'new'
) => {
  database.prepare(`
    UPDATE sessions
    SET user_id = ?, impersonator_user_id = ?, impersonation_mode = ?
    WHERE token_hash = ? AND user_id = ? AND impersonator_user_id IS NULL
  `).run(targetUserId, adminUserId, mode, tokenHash, adminUserId)
}

// Return an impersonated session to the administrator account that initiated it.
export const revertSessionImpersonation = (database: AppDatabase, tokenHash: string) => {
  const row = database.prepare(`
    SELECT impersonator_user_id AS impersonatorUserId
    FROM sessions
    WHERE token_hash = ? AND impersonator_user_id IS NOT NULL
  `).get(tokenHash) as { impersonatorUserId: number } | undefined

  if (!row) {
    return false
  }

  database.prepare(`
    UPDATE sessions
    SET user_id = ?, impersonator_user_id = NULL, impersonation_mode = NULL
    WHERE token_hash = ?
  `).run(row.impersonatorUserId, tokenHash)

  return true
}

// Read the original administrator id attached to an impersonated browser session.
export const getSessionImpersonatorId = (database: AppDatabase, tokenHash: string) => {
  const row = database.prepare(`
    SELECT impersonator_user_id AS impersonatorUserId
    FROM sessions
    WHERE token_hash = ? AND expires_at > ?
  `).get(tokenHash, new Date().toISOString()) as { impersonatorUserId: number | null } | undefined

  return row?.impersonatorUserId ?? null
}

// Remove a single session during logout.
export const deleteSession = (database: AppDatabase, tokenHash: string) => {
  database.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash)
}

// Delete expired sessions opportunistically.
export const deleteExpiredSessions = (database: AppDatabase) => {
  database.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(new Date().toISOString())
}

// Delete expired password recovery links opportunistically at application startup.
export const deleteExpiredPasswordResetTokens = (database: AppDatabase) => {
  database.prepare('DELETE FROM password_reset_tokens WHERE expires_at <= ?').run(new Date().toISOString())
}

// Read a generic application setting.
export const getSetting = (database: AppDatabase, key: string) => {
  const row = database.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as { value: string } | undefined

  return row?.value ?? null
}

// Upsert a generic application setting.
export const setSetting = (database: AppDatabase, key: string, value: string) => {
  database.prepare(`
    INSERT INTO app_settings (key, value, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `).run(key, value, new Date().toISOString())
}

// Store the registration-code hash and encrypted display value dedicated to one configured escape.
export const setLocationRegistrationCode = (
  database: AppDatabase,
  locationId: number,
  codeHash: string,
  encryptedCode: { ciphertext: string; iv: string; tag: string }
) => {
  database.prepare(`
    INSERT INTO location_registration_codes (location_id, code_hash, code_ciphertext, code_iv, code_tag, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(location_id) DO UPDATE SET
      code_hash = excluded.code_hash,
      code_ciphertext = excluded.code_ciphertext,
      code_iv = excluded.code_iv,
      code_tag = excluded.code_tag,
      updated_at = excluded.updated_at
  `).run(
    locationId,
    codeHash,
    encryptedCode.ciphertext,
    encryptedCode.iv,
    encryptedCode.tag,
    new Date().toISOString()
  )
}

// Read the encrypted registration code so an administrator can redisplay the single active value.
export const getEncryptedLocationRegistrationCode = (database: AppDatabase, locationId: number) => database
  .prepare(`
    SELECT code_ciphertext AS ciphertext, code_iv AS iv, code_tag AS tag
    FROM location_registration_codes
    WHERE location_id = ?
  `)
  .get(locationId) as { ciphertext: string | null; iv: string | null; tag: string | null } | undefined

// List configured escape registration hashes for secure code resolution.
export const listLocationRegistrationCodeHashes = (database: AppDatabase) => database
  .prepare(`
    SELECT location_id AS locationId, code_hash AS codeHash
    FROM location_registration_codes
    ORDER BY location_id ASC
  `)
  .all() as Array<{ locationId: number; codeHash: string }>

// Return whether an escape has an administrator-configured affiliation code.
export const hasLocationRegistrationCode = (database: AppDatabase, locationId: number) => Boolean(
  database.prepare('SELECT 1 AS found FROM location_registration_codes WHERE location_id = ?').get(locationId)
)

// Associate one local account with an escape without implying that 4escape credentials were verified.
export const addUserLocationAffiliation = (database: AppDatabase, userId: number, locationId: number) => {
  database.prepare(`
    INSERT OR IGNORE INTO user_location_affiliations (user_id, location_id, created_at)
    VALUES (?, ?, ?)
  `).run(userId, locationId, new Date().toISOString())
}

// Replace the establishments affiliated with one local account without altering unrelated user preferences.
export const replaceUserLocationAffiliations = (database: AppDatabase, userId: number, locationIds: number[]) => {
  database.prepare('DELETE FROM user_location_affiliations WHERE user_id = ?').run(userId)
  const insert = database.prepare(`
    INSERT INTO user_location_affiliations (user_id, location_id, created_at)
    VALUES (?, ?, ?)
  `)
  const now = new Date().toISOString()

  for (const locationId of [...new Set(locationIds)]) {
    insert.run(userId, locationId, now)
  }
}

// Test whether a normal account has unlocked one escape through its dedicated code.
export const hasUserLocationAffiliation = (database: AppDatabase, userId: number, locationId: number) => Boolean(
  database.prepare(`
    SELECT 1 AS found
    FROM user_location_affiliations
    WHERE user_id = ? AND location_id = ?
  `).get(userId, locationId)
)

// List every escape currently unlocked for one normal account.
export const listUserLocationAffiliationIds = (database: AppDatabase, userId: number) => database
  .prepare(`
    SELECT location_id AS locationId
    FROM user_location_affiliations
    WHERE user_id = ?
    ORDER BY location_id ASC
  `)
  .all(userId)
  .map(row => (row as { locationId: number }).locationId)

// List all premises attached to one configured 4escape platform.
export const listLocationPremises = (database: AppDatabase, locationId: number) => database
  .prepare(`
    SELECT external_id AS id, name
    FROM escape_premises
    WHERE location_id = ?
    ORDER BY name COLLATE NOCASE
  `)
  .all(locationId) as EscapePremise[]

// Replace all premises attached to one 4escape platform atomically.
export const replaceLocationPremises = (
  database: AppDatabase,
  locationId: number,
  premises: EscapePremise[]
) => {
  const now = new Date().toISOString()
  const transaction = database.transaction(() => {
    database.prepare('DELETE FROM escape_premises WHERE location_id = ?').run(locationId)
    const insert = database.prepare(`
      INSERT INTO escape_premises (location_id, external_id, name, updated_at)
      VALUES (?, ?, ?, ?)
    `)

    for (const premise of premises) {
      insert.run(locationId, premise.id, premise.name, now)
    }
  })

  transaction()
}

// List all configured 4escape platforms.
export const listLocations = (database: AppDatabase) => {
  const rows = database.prepare('SELECT * FROM escape_locations ORDER BY label COLLATE NOCASE').all() as LocationRow[]

  return rows.map(row => mapLocationRow(database, row))
}

// Find one configured 4escape platform.
export const findLocationById = (database: AppDatabase, locationId: number) => {
  const row = database.prepare('SELECT * FROM escape_locations WHERE id = ?').get(locationId) as LocationRow | undefined

  return row ? mapLocationRow(database, row) : null
}

// Create a 4escape platform record.
export const insertLocation = (
  database: AppDatabase,
  input: { label: string; baseUrl: string }
) => {
  const now = new Date().toISOString()
  const result = database.prepare(`
    INSERT INTO escape_locations (
      label, base_url, last_connection_test_at, last_connection_ok, created_at, updated_at
    ) VALUES (?, ?, ?, 1, ?, ?)
  `).run(input.label, input.baseUrl, now, now, now)

  return Number(result.lastInsertRowid)
}

// Update 4escape platform metadata after a successful connection.
export const updateLocation = (
  database: AppDatabase,
  locationId: number,
  input: { label: string; baseUrl: string }
) => {
  const now = new Date().toISOString()
  database.prepare(`
    UPDATE escape_locations
    SET label = ?, base_url = ?, last_connection_test_at = ?, last_connection_ok = 1,
        last_members_sync_error = NULL, updated_at = ?
    WHERE id = ?
  `).run(input.label, input.baseUrl, now, now, locationId)
}

// Record a connection test result without changing credentials.
export const updateLocationConnectionStatus = (
  database: AppDatabase,
  locationId: number,
  isOk: boolean
) => {
  database.prepare(`
    UPDATE escape_locations
    SET last_connection_test_at = ?, last_connection_ok = ?, updated_at = ?
    WHERE id = ?
  `).run(new Date().toISOString(), isOk ? 1 : 0, new Date().toISOString(), locationId)
}

// Delete a configured 4escape location and all dependent data.
export const deleteLocation = (database: AppDatabase, locationId: number) => {
  database.prepare('DELETE FROM escape_locations WHERE id = ?').run(locationId)
}

// Replace encrypted credentials for a 4escape location.
export const upsertEncryptedCredentials = (
  database: AppDatabase,
  locationId: number,
  values: {
    usernameCiphertext: string
    usernameIv: string
    usernameTag: string
    passwordCiphertext: string
    passwordIv: string
    passwordTag: string
  }
) => {
  database.prepare(`
    INSERT INTO escape_credentials (
      location_id, username_ciphertext, username_iv, username_tag,
      password_ciphertext, password_iv, password_tag, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(location_id) DO UPDATE SET
      username_ciphertext = excluded.username_ciphertext,
      username_iv = excluded.username_iv,
      username_tag = excluded.username_tag,
      password_ciphertext = excluded.password_ciphertext,
      password_iv = excluded.password_iv,
      password_tag = excluded.password_tag,
      updated_at = excluded.updated_at
  `).run(
    locationId,
    values.usernameCiphertext,
    values.usernameIv,
    values.usernameTag,
    values.passwordCiphertext,
    values.passwordIv,
    values.passwordTag,
    new Date().toISOString()
  )
}

// Read encrypted 4escape credentials without exposing them through route models.
export const getEncryptedCredentials = (database: AppDatabase, locationId: number) => database
  .prepare('SELECT * FROM escape_credentials WHERE location_id = ?')
  .get(locationId) as {
    username_ciphertext: string
    username_iv: string
    username_tag: string
    password_ciphertext: string
    password_iv: string
    password_tag: string
  } | undefined

// Replace the cached Game Master list for one location atomically.
export const replaceGmMembers = (database: AppDatabase, locationId: number, members: GmMember[]) => {
  const now = new Date().toISOString()
  const existingMembers = new Map((database.prepare(`
    SELECT external_id AS externalId, name, color, mobile_phone AS mobilePhone
    FROM gm_members
    WHERE location_id = ?
  `).all(locationId) as GmMember[]).map(member => [member.externalId, member]))
  const transaction = database.transaction(() => {
    database.prepare('DELETE FROM gm_members WHERE location_id = ?').run(locationId)
    const insert = database.prepare(`
      INSERT INTO gm_members (location_id, external_id, name, color, mobile_phone, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `)

    for (const member of members) {
      const existing = existingMembers.get(member.externalId)
      const hasColor = Object.prototype.hasOwnProperty.call(member, 'color')
      const hasMobilePhone = Object.prototype.hasOwnProperty.call(member, 'mobilePhone')
      insert.run(
        locationId,
        member.externalId,
        member.name,
        hasColor ? member.color ?? null : existing?.color ?? null,
        hasMobilePhone ? member.mobilePhone ?? null : existing?.mobilePhone ?? null,
        now
      )
    }

    database.prepare(`
      UPDATE escape_locations
      SET last_members_sync_at = ?, last_members_sync_error = NULL, updated_at = ?
      WHERE id = ?
    `).run(now, now, locationId)
  })

  transaction()
}

// Record a Game Master synchronization error.
export const setGmSyncError = (database: AppDatabase, locationId: number, error: string) => {
  database.prepare(`
    UPDATE escape_locations
    SET last_members_sync_error = ?, updated_at = ?
    WHERE id = ?
  `).run(error.slice(0, 500), new Date().toISOString(), locationId)
}

// List cached Game Masters for one location.
export const listGmMembers = (database: AppDatabase, locationId: number) => database
  .prepare(`
    SELECT external_id AS externalId, name, color, mobile_phone AS mobilePhone
    FROM gm_members
    WHERE location_id = ?
    ORDER BY name COLLATE NOCASE
  `)
  .all(locationId)
  .map(row => {
    const member = row as { externalId: string; name: string; color: string | null; mobilePhone: string | null }
    return {
      externalId: member.externalId,
      name: member.name,
      ...(member.color ? { color: member.color } : {}),
      ...(member.mobilePhone ? { mobilePhone: member.mobilePhone } : {})
    }
  }) as GmMember[]

// Check whether a Game Master belongs to a location.
export const gmMemberExists = (database: AppDatabase, locationId: number, gmExternalId: string) => {
  const row = database.prepare(`
    SELECT 1 AS found FROM gm_members WHERE location_id = ? AND external_id = ?
  `).get(locationId, gmExternalId) as { found: number } | undefined

  return Boolean(row)
}

// Store the Game Master identity selected by a 4GMs user for a location.
export const upsertUserGmProfile = (
  database: AppDatabase,
  userId: number,
  locationId: number,
  gmExternalId: string
) => {
  database.prepare(`
    INSERT INTO user_escape_profiles (user_id, location_id, gm_external_id, verified_at, updated_at)
    VALUES (?, ?, ?, NULL, ?)
    ON CONFLICT(user_id, location_id) DO UPDATE SET
      gm_external_id = excluded.gm_external_id,
      updated_at = excluded.updated_at
  `).run(userId, locationId, gmExternalId, new Date().toISOString())
}

// Mark a user as having successfully authenticated against one 4escape platform.
export const markUserLocationVerified = (
  database: AppDatabase,
  userId: number,
  locationId: number,
  gmExternalId?: string | null
) => {
  const now = new Date().toISOString()

  if (gmExternalId) {
    database.prepare(`
      INSERT INTO user_escape_profiles (user_id, location_id, gm_external_id, verified_at, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(user_id, location_id) DO UPDATE SET
        gm_external_id = excluded.gm_external_id,
        verified_at = excluded.verified_at,
        updated_at = excluded.updated_at
    `).run(userId, locationId, gmExternalId, now, now)
    return
  }

  database.prepare(`
    UPDATE user_escape_profiles
    SET verified_at = ?, updated_at = ?
    WHERE user_id = ? AND location_id = ?
  `).run(now, now, userId, locationId)
}

// Return the verification timestamp for one user's 4escape platform affiliation.
export const getUserLocationVerifiedAt = (database: AppDatabase, userId: number, locationId: number) => {
  const row = database.prepare(`
    SELECT verified_at AS verifiedAt
    FROM user_escape_profiles
    WHERE user_id = ? AND location_id = ?
  `).get(userId, locationId) as { verifiedAt: string | null } | undefined

  return row?.verifiedAt ?? null
}

// Read the selected Game Master identity for a 4GMs user and location.
export const getUserGmProfile = (database: AppDatabase, userId: number, locationId: number) => {
  const row = database.prepare(`
    SELECT gm_external_id AS gmExternalId
    FROM user_escape_profiles
    WHERE user_id = ? AND location_id = ?
  `).get(userId, locationId) as { gmExternalId: string } | undefined

  return row?.gmExternalId ?? null
}


// Record the most recent successful authentication for an account.
export const touchUserLastLogin = (database: AppDatabase, userId: number) => {
  const now = new Date().toISOString()
  database.prepare('UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?').run(now, now, userId)
}

// Return all accounts with their configured 4escape identities for administrator management.
const ACTIVE_PUSH_DEVICE = `
  push.invalidated_at IS NULL
  AND (push.provider_expires_at IS NULL OR push.provider_expires_at > @now)
  AND (push.session_hash IS NULL OR (COALESCE(session.impersonator_user_id, session.user_id) = push.user_id AND session.expires_at > @now))
`

export const listAdminUsers = (database: AppDatabase): AdminUser[] => {
  const users = database.prepare(`
    SELECT id, email, is_admin, created_at, last_login_at
    FROM users
    ORDER BY created_at ASC, id ASC
  `).all() as Array<{
    id: number
    email: string
    is_admin: number
    created_at: string
    last_login_at: string | null
  }>

  const profileQuery = database.prepare(`
    SELECT
      profiles.location_id AS locationId,
      profiles.gm_external_id AS gmExternalId,
      members.name AS gmName,
      profiles.verified_at AS verifiedAt
    FROM user_escape_profiles AS profiles
    LEFT JOIN gm_members AS members
      ON members.location_id = profiles.location_id
      AND members.external_id = profiles.gm_external_id
    WHERE profiles.user_id = ?
    ORDER BY profiles.location_id ASC
  `)
  const affiliationQuery = database.prepare(`
    SELECT location_id AS locationId
    FROM user_location_affiliations
    WHERE user_id = ?
    ORDER BY location_id ASC
  `)
  const notificationQuery = database.prepare(`
    SELECT
      location_id AS locationId,
      enabled,
      reservation_booked_enabled AS reservationBookedEnabled,
      reservation_cancellation_enabled AS reservationCancellationEnabled,
      reservation_anonymous_enabled AS reservationAnonymousEnabled,
      reservation_unfinalized_enabled AS reservationUnfinalizedEnabled,
      reservation_closure_enabled AS reservationClosureEnabled,
      session_reminder_enabled AS sessionReminderEnabled,
      session_reminder_lead_minutes AS sessionReminderLeadMinutes,
      session_reminders_json AS sessionRemindersJson,
      alerts_on_shift_enabled AS alertsOnShiftEnabled,
      support_alert_enabled AS supportAlertEnabled,
      support_days_json AS supportDaysJson
    FROM user_notification_preferences
    WHERE user_id = ?
    ORDER BY location_id ASC
  `)
  const deviceQuery = database.prepare(`
    SELECT push.device_label AS label, push.updated_at AS updatedAt, push.provider_expires_at AS expiresAt
    FROM push_subscriptions AS push LEFT JOIN sessions AS session ON session.token_hash = push.session_hash
    WHERE push.user_id = @userId AND ${ACTIVE_PUSH_DEVICE}
    ORDER BY push.updated_at DESC, push.id DESC
  `)
  const now = new Date().toISOString()

  return users.map(user => {
    const notificationPreferences = (notificationQuery.all(user.id) as Array<{
      locationId: number
      enabled: number
      reservationBookedEnabled: number
      reservationCancellationEnabled: number
      reservationAnonymousEnabled: number
      reservationUnfinalizedEnabled: number
      reservationClosureEnabled: number
      sessionReminderEnabled: number
      sessionReminderLeadMinutes: number
      sessionRemindersJson: string
      alertsOnShiftEnabled: number
      supportAlertEnabled: number
      supportDaysJson: string
    }>).map(row => {
      let supportDays: string[] = []

      try {
        const parsed = JSON.parse(row.supportDaysJson) as unknown
        supportDays = Array.isArray(parsed)
          ? parsed.filter((value): value is string => typeof value === 'string')
          : []
      } catch {
        supportDays = []
      }

      const sessionReminders = readSessionReminderPreferences(row.sessionRemindersJson)

      if (sessionReminders.length === 0 && row.sessionReminderEnabled === 1) {
        sessionReminders.push({
          target: 'on_call',
          leadMinutes: Number.isInteger(row.sessionReminderLeadMinutes)
            ? row.sessionReminderLeadMinutes
            : DEFAULT_SESSION_REMINDER_LEAD_MINUTES
        })
      }

      return {
        locationId: row.locationId,
        reservationEnabled: row.enabled === 1,
        reservationBookedEnabled: row.reservationBookedEnabled === 1,
        reservationCancellationEnabled: row.reservationCancellationEnabled === 1,
        reservationAnonymousEnabled: row.reservationAnonymousEnabled === 1,
        reservationUnfinalizedEnabled: row.reservationUnfinalizedEnabled === 1,
        reservationClosureEnabled: row.reservationClosureEnabled === 1,
        sessionReminderEnabled: row.sessionReminderEnabled === 1,
        sessionReminderLeadMinutes: row.sessionReminderLeadMinutes,
        sessionReminders,
        alertsOnShiftEnabled: row.alertsOnShiftEnabled === 1,
        supportAlertEnabled: row.supportAlertEnabled === 1,
        supportDays
      }
    })

    return {
      id: user.id,
      email: user.email,
      isAdmin: user.is_admin === 1,
      createdAt: user.created_at,
      lastLoginAt: user.last_login_at,
      profiles: profileQuery.all(user.id) as AdminUser['profiles'],
      affiliationLocationIds: (affiliationQuery.all(user.id) as Array<{ locationId: number }>).map(row => row.locationId),
      notificationLocationIds: notificationPreferences
        .filter(preference => preference.reservationEnabled)
        .map(preference => preference.locationId),
      notificationPreferences,
      pushDevices: deviceQuery.all({ userId: user.id, now }) as AdminUser['pushDevices']
    }
  })
}

// Check that a local account exists before applying administrator changes.
export const userExists = (database: AppDatabase, userId: number) => Boolean(
  database.prepare('SELECT 1 AS found FROM users WHERE id = ?').get(userId)
)

// Count administrator accounts to avoid locking the application without an administrator.
export const countAdmins = (database: AppDatabase) => {
  const row = database.prepare('SELECT COUNT(*) AS count FROM users WHERE is_admin = 1').get() as { count: number }
  return row.count
}

// Change the administrator role of an existing account.
export const setUserAdmin = (database: AppDatabase, userId: number, isAdmin: boolean) => {
  const now = new Date().toISOString()
  const previousUser = database.prepare('SELECT is_admin FROM users WHERE id = ?').get(userId) as
    | { is_admin: number }
    | undefined
  database.prepare('UPDATE users SET is_admin = ?, updated_at = ? WHERE id = ?').run(isAdmin ? 1 : 0, now, userId)
  if (isAdmin && previousUser) {
    const conflictClause = previousUser.is_admin === 1
      ? 'DO NOTHING'
      : `DO UPDATE SET
          last_seen_error_id = excluded.last_seen_error_id,
          updated_at = excluded.updated_at`
    database.prepare(`
      INSERT INTO notification_history_admin_state (user_id, last_seen_error_id, updated_at)
      VALUES (?, (SELECT COALESCE(MAX(id), 0) FROM notification_history WHERE status = 'error'), ?)
      ON CONFLICT(user_id) ${conflictClause}
    `).run(userId, now)
  }
}

// Remove one selected Game Master identity from an account.
export const deleteUserGmProfile = (database: AppDatabase, userId: number, locationId: number) => {
  database.prepare('DELETE FROM user_escape_profiles WHERE user_id = ? AND location_id = ?').run(userId, locationId)
}

// Delete a local account and all dependent sessions/profiles through foreign keys.
export const deleteUser = (database: AppDatabase, userId: number) => {
  database.prepare('DELETE FROM users WHERE id = ?').run(userId)
}

const DEFAULT_PLANNING_FIELDS: PlanningField[] = [
  'date',
  'start',
  'room',
  'reservedCount',
  'dayTimeRange',
  'status',
  'customer',
  'payment',
  'players',
  'phone',
  'icons',
  'comments',
  'onCall',
  'launchCountdown',
  'remainingCountdown'
]

const PERSISTED_PLANNING_FIELDS = new Set<PlanningField>([
  'date',
  'start',
  'end',
  'room',
  'status',
  'players',
  'customer',
  'phone',
  'email',
  'icons',
  'comments',
  'onCall',
  'launchCountdown',
  'remainingCountdown',
  'payment',
  'reservedCount',
  'dayTimeRange'
])

interface PlanningCacheRow {
  cache_key: string
  event_id: string
  start_at: string
  end_at: string | null
  room_id: string | null
  room_name: string
  gm_external_ids_json: string
  is_booked: number
  player_count: number | null
  team_count: number | null
  customer_name: string | null
  phone_number: string | null
  customer_email: string | null
  booking_observation: string | null
  client_observation: string | null
  order_id: string | null
  room_order: number | null
  premise_name: string | null
  is_quote: number
  order_comments_json: string
  observations: string | null
  icon_urls_json: string
  payment_status: PlanningItem['paymentStatus']
  remaining_due: number | null
  amount_paid: number | null
  amount_total: number | null
  booking_id: string | null
  booking_reference: string | null
  booking_source: string | null
  available_on_call: number
  session_is_recorded: number | null
  session_status: string | null
  group_photo_url: string | null
  is_closing: number
}

// Convert one persisted planning cache row into the shared application model.
const mapPlanningCacheRow = (row: PlanningCacheRow): PlanningItem => {
  let gmExternalIds: string[] = []
  let iconUrls: string[] = []
  let orderComments: PlanningOrderComment[] = []

  try {
    const parsed = JSON.parse(row.gm_external_ids_json) as unknown
    gmExternalIds = Array.isArray(parsed)
      ? parsed.filter((value): value is string => typeof value === 'string')
      : []
  } catch {
    gmExternalIds = []
  }

  try {
    const parsed = JSON.parse(row.icon_urls_json) as unknown
    iconUrls = Array.isArray(parsed)
      ? parsed.filter((value): value is string => typeof value === 'string')
      : []
  } catch {
    iconUrls = []
  }

  try {
    const parsed = JSON.parse(row.order_comments_json) as unknown
    orderComments = Array.isArray(parsed)
      ? parsed.filter((value): value is PlanningOrderComment => {
          if (!value || typeof value !== 'object') return false
          const record = value as Record<string, unknown>
          return typeof record.author === 'string'
            && typeof record.content === 'string'
            && (record.createdAt === null || typeof record.createdAt === 'string')
        })
      : []
  } catch {
    orderComments = []
  }

  return {
    id: row.event_id,
    cacheKey: row.cache_key,
    start: row.start_at,
    end: row.end_at,
    roomId: row.room_id,
    roomName: row.room_name,
    gmExternalIds,
    isBooked: row.is_booked === 1,
    playerCount: row.player_count,
    teamCount: row.team_count,
    customerName: row.customer_name,
    phoneNumber: row.phone_number,
    customerEmail: row.customer_email,
    bookingObservation: row.booking_observation,
    clientObservation: row.client_observation,
    ...(row.room_order != null ? { roomOrder: row.room_order } : {}),
    ...(row.premise_name ? { premiseName: row.premise_name } : {}),
    ...(row.is_quote === 1 ? { isQuote: true } : {}),
    orderId: row.order_id,
    orderComments,
    observations: refreshCachedPlanningComments(row.observations, row.booking_observation, row.client_observation, orderComments),
    iconUrls,
    paymentStatus: row.payment_status,
    remainingDue: row.remaining_due,
    amountPaid: row.amount_paid,
    amountTotal: row.amount_total,
    bookingId: row.booking_id,
    bookingReference: row.booking_reference,
    bookingSource: row.booking_source,
    availableOnCall: row.available_on_call === 1,
    isSessionRecorded: row.session_is_recorded === null ? null : row.session_is_recorded === 1,
    sessionStatus: row.session_status,
    ...(row.group_photo_url ? { groupPhotoUrl: row.group_photo_url } : {}),
    ...(row.is_closing === 1 ? { isClosing: true } : {})
  }
}

// Read the entire cached planning snapshot for one configured location.
export const listPlanningCache = (database: AppDatabase, locationId: number) => database
  .prepare(`
    SELECT
      cache_key,
      event_id,
      start_at,
      end_at,
      room_id,
      room_name,
      gm_external_ids_json,
      is_booked,
      player_count,
      team_count,
      customer_name,
      phone_number,
      customer_email,
      booking_observation,
      client_observation,
      order_id,
      room_order, premise_name, is_quote,
      order_comments_json,
      observations,
      icon_urls_json,
      payment_status,
      remaining_due,
      amount_paid,
      amount_total,
      booking_id,
      booking_reference,
      booking_source,
      available_on_call,
      session_is_recorded,
      session_status,
      group_photo_url,
      is_closing
    FROM planning_cache
    WHERE location_id = ?
    ORDER BY start_at ASC, room_name COLLATE NOCASE ASC
  `)
  .all(locationId)
  .map(row => mapPlanningCacheRow(row as PlanningCacheRow))

// Replace one location planning snapshot atomically and record successful synchronization metadata.
export const replacePlanningCache = (
  database: AppDatabase,
  locationId: number,
  items: PlanningItem[],
  range: { start: string; end: string },
  syncedAt = new Date().toISOString()
) => {
  const transaction = database.transaction(() => {
    database.prepare('DELETE FROM planning_cache WHERE location_id = ?').run(locationId)
    const insert = database.prepare(`
      INSERT INTO planning_cache (
        location_id,
        cache_key,
        event_id,
        start_at,
        end_at,
        room_id,
        room_name,
        gm_external_ids_json,
        is_booked,
        player_count,
        team_count,
        customer_name,
        phone_number,
        customer_email,
        booking_observation,
        client_observation,
        order_id,
        room_order, premise_name, is_quote,
        order_comments_json,
        observations,
        icon_urls_json,
        payment_status,
        remaining_due,
        amount_paid,
        amount_total,
        booking_id,
        booking_reference,
        booking_source,
        available_on_call,
        session_is_recorded,
        session_status,
        group_photo_url,
        is_closing,
        synced_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)

    for (const item of items) {
      insert.run(
        locationId,
        item.cacheKey,
        item.id,
        item.start,
        item.end,
        item.roomId,
        item.roomName,
        JSON.stringify(item.gmExternalIds),
        item.isBooked ? 1 : 0,
        item.playerCount,
        item.teamCount,
        item.customerName,
        item.phoneNumber ?? null,
        item.customerEmail ?? null,
        item.bookingObservation ?? null,
        item.clientObservation ?? null,
        item.orderId ?? null,
        item.roomOrder ?? null, item.premiseName ?? null, item.isQuote ? 1 : 0,
        JSON.stringify(item.orderComments ?? []),
        item.observations ?? null,
        JSON.stringify(item.iconUrls ?? []),
        item.paymentStatus,
        item.remainingDue,
        item.amountPaid,
        item.amountTotal,
        item.bookingId,
        item.bookingReference,
        item.bookingSource,
        item.availableOnCall ? 1 : 0,
        item.isSessionRecorded === true ? 1 : item.isSessionRecorded === false ? 0 : null,
        item.sessionStatus ?? null,
        item.groupPhotoUrl ?? null,
        item.isClosing ? 1 : 0,
        syncedAt
      )
    }

    database.prepare(`
      UPDATE escape_locations
      SET last_planning_sync_at = ?,
          last_planning_sync_error = NULL,
          planning_range_start = ?,
          planning_range_end = ?,
          updated_at = ?
      WHERE id = ?
    `).run(syncedAt, range.start, range.end, syncedAt, locationId)
  })

  transaction()
}

// Replace only one operational planning range while preserving the rest of the multi-week cache.
export const replacePlanningCacheRange = (
  database: AppDatabase,
  locationId: number,
  start: string,
  end: string,
  items: PlanningItem[],
  syncedAt = new Date().toISOString()
) => {
  const transaction = database.transaction(() => {
    database.prepare(`
      DELETE FROM planning_cache
      WHERE location_id = ?
        AND replace(start_at, ' ', 'T') >= ?
        AND replace(start_at, ' ', 'T') < ?
    `).run(locationId, start, end)

    const deleteMovedIdentity = database.prepare(`
      DELETE FROM planning_cache
      WHERE location_id = ?
        AND (cache_key = ? OR (? IS NOT NULL AND booking_id = ?))
    `)

    for (const item of items) {
      deleteMovedIdentity.run(locationId, item.cacheKey, item.bookingId, item.bookingId)
    }

    const insert = database.prepare(`
      INSERT INTO planning_cache (
        location_id,
        cache_key,
        event_id,
        start_at,
        end_at,
        room_id,
        room_name,
        gm_external_ids_json,
        is_booked,
        player_count,
        team_count,
        customer_name,
        phone_number,
        customer_email,
        booking_observation,
        client_observation,
        order_id,
        room_order, premise_name, is_quote,
        order_comments_json,
        observations,
        icon_urls_json,
        payment_status,
        remaining_due,
        amount_paid,
        amount_total,
        booking_id,
        booking_reference,
        booking_source,
        available_on_call,
        session_is_recorded,
        session_status,
        group_photo_url,
        is_closing,
        synced_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)

    for (const item of items) {
      insert.run(
        locationId,
        item.cacheKey,
        item.id,
        item.start,
        item.end,
        item.roomId,
        item.roomName,
        JSON.stringify(item.gmExternalIds),
        item.isBooked ? 1 : 0,
        item.playerCount,
        item.teamCount,
        item.customerName,
        item.phoneNumber ?? null,
        item.customerEmail ?? null,
        item.bookingObservation ?? null,
        item.clientObservation ?? null,
        item.orderId ?? null,
        item.roomOrder ?? null, item.premiseName ?? null, item.isQuote ? 1 : 0,
        JSON.stringify(item.orderComments ?? []),
        item.observations ?? null,
        JSON.stringify(item.iconUrls ?? []),
        item.paymentStatus,
        item.remainingDue,
        item.amountPaid,
        item.amountTotal,
        item.bookingId,
        item.bookingReference,
        item.bookingSource,
        item.availableOnCall ? 1 : 0,
        item.isSessionRecorded === true ? 1 : item.isSessionRecorded === false ? 0 : null,
        item.sessionStatus ?? null,
        item.groupPhotoUrl ?? null,
        item.isClosing ? 1 : 0,
        syncedAt
      )
    }
    // Expand only contiguous coverage. A disjoint refresh establishes a new known window around today.
    database.prepare(`
      UPDATE escape_locations
      SET planning_range_start = CASE
            WHEN planning_range_end >= @start AND planning_range_start <= @end THEN min(planning_range_start, @start)
            ELSE @start
          END,
          planning_range_end = CASE
            WHEN planning_range_end >= @start AND planning_range_start <= @end THEN max(planning_range_end, @end)
            ELSE @end
          END,
          last_planning_sync_error = NULL
      WHERE id = @locationId
    `).run({ locationId, start, end })
  })

  transaction()
}

// Record a planning synchronization failure without discarding the last valid cached snapshot.
export const setPlanningSyncError = (database: AppDatabase, locationId: number, error: string) => {
  database.prepare(`
    UPDATE escape_locations
    SET last_planning_sync_error = ?, updated_at = ?
    WHERE id = ?
  `).run(error.slice(0, 500), new Date().toISOString(), locationId)
}

// Merge newly discovered Game Masters without deleting identities that remain useful for cached aliases.
export const mergeGmMembers = (database: AppDatabase, locationId: number, members: GmMember[]) => {
  const now = new Date().toISOString()
  const upsert = database.prepare(`
    INSERT INTO gm_members (location_id, external_id, name, color, mobile_phone, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(location_id, external_id) DO UPDATE SET
      name = excluded.name,
      color = COALESCE(excluded.color, gm_members.color),
      mobile_phone = COALESCE(excluded.mobile_phone, gm_members.mobile_phone),
      updated_at = excluded.updated_at
  `)
  const transaction = database.transaction(() => {
    for (const member of members) {
      upsert.run(locationId, member.externalId, member.name, member.color ?? null, member.mobilePhone ?? null, now)
    }

    if (members.length > 0) {
      database.prepare(`
        UPDATE escape_locations
        SET last_members_sync_at = ?, last_members_sync_error = NULL, updated_at = ?
        WHERE id = ?
      `).run(now, now, locationId)
    }
  })

  transaction()
}


// Merge the complete room catalog discovered in 4escape planning HTML.
export const mergeEscapeRooms = (
  database: AppDatabase,
  locationId: number,
  rooms: Array<{ externalId: string; name: string }>
) => {
  const validRooms = rooms.filter(room => room.externalId && room.name)
  const now = new Date().toISOString()
  const upsert = database.prepare(`
    INSERT INTO escape_rooms (location_id, external_id, name, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(location_id, external_id) DO UPDATE SET
      name = excluded.name,
      updated_at = excluded.updated_at
  `)
  const transaction = database.transaction(() => {
    for (const room of validRooms) {
      upsert.run(locationId, room.externalId, room.name, now)
    }

    if (validRooms.length > 0) {
      const placeholders = validRooms.map(() => '?').join(', ')
      database.prepare(`
        DELETE FROM escape_rooms
        WHERE location_id = ?
          AND external_id NOT IN (${placeholders})
      `).run(locationId, ...validRooms.map(room => room.externalId))
    }
  })

  transaction()
}

// List every room known for one configured escape.
export const listEscapeRooms = (database: AppDatabase, locationId: number) => database
  .prepare(`
    SELECT external_id AS externalId, name
    FROM escape_rooms
    WHERE location_id = ?
    ORDER BY name COLLATE NOCASE ASC
  `)
  .all(locationId) as Array<{ externalId: string; name: string }>

// Return every local account that selected a Game Master identity for one location.
export const listUserProfilesForLocation = (database: AppDatabase, locationId: number) => database
  .prepare(`
    SELECT user_id AS userId, gm_external_id AS gmExternalId
    FROM user_escape_profiles
    WHERE location_id = ?
  `)
  .all(locationId) as Array<{ userId: number; gmExternalId: string }>

// Return all notification options for one user and escape with safe defaults.
export const getUserNotificationPreference = (database: AppDatabase, userId: number, locationId: number) => {
  const row = database.prepare(`
    SELECT enabled,
           reservation_booked_enabled AS reservationBookedEnabled,
           reservation_cancellation_enabled AS reservationCancellationEnabled,
           reservation_anonymous_enabled AS reservationAnonymousEnabled,
           reservation_unfinalized_enabled AS reservationUnfinalizedEnabled,
           reservation_closure_enabled AS reservationClosureEnabled,
           session_reminder_enabled AS sessionReminderEnabled,
           session_reminder_lead_minutes AS sessionReminderLeadMinutes,
           session_reminders_json AS sessionRemindersJson,
           alerts_on_shift_enabled AS alertsOnShiftEnabled,
           support_alert_enabled AS supportAlertEnabled, support_days_json AS supportDaysJson
    FROM user_notification_preferences
    WHERE user_id = ? AND location_id = ?
  `).get(userId, locationId) as {
    enabled: number
    reservationBookedEnabled: number
    reservationCancellationEnabled: number
    reservationAnonymousEnabled: number
    reservationUnfinalizedEnabled: number
    reservationClosureEnabled: number
    sessionReminderEnabled: number
    sessionReminderLeadMinutes: number
    sessionRemindersJson: string
    alertsOnShiftEnabled: number
    supportAlertEnabled: number
    supportDaysJson: string
  } | undefined

  let supportDays: string[] = []

  if (row?.supportDaysJson) {
    try {
      const parsed = JSON.parse(row.supportDaysJson) as unknown
      if (Array.isArray(parsed)) {
        supportDays = parsed.filter((value): value is string => typeof value === 'string')
      }
    } catch {
      supportDays = []
    }
  }

  const sessionReminders = readSessionReminderPreferences(row?.sessionRemindersJson)

  if (sessionReminders.length === 0 && row?.sessionReminderEnabled === 1) {
    sessionReminders.push({
      target: 'on_call',
      leadMinutes: Number.isInteger(row.sessionReminderLeadMinutes)
        ? row.sessionReminderLeadMinutes
        : DEFAULT_SESSION_REMINDER_LEAD_MINUTES
    })
  }

  return {
    enabled: row?.enabled === 1,
    reservationBookedEnabled: row ? row.reservationBookedEnabled === 1 : true,
    reservationCancellationEnabled: row ? row.reservationCancellationEnabled === 1 : true,
    reservationAnonymousEnabled: row ? row.reservationAnonymousEnabled === 1 : true,
    reservationUnfinalizedEnabled: row ? row.reservationUnfinalizedEnabled === 1 : true,
    reservationClosureEnabled: row ? row.reservationClosureEnabled === 1 : true,
    sessionReminderEnabled: row?.sessionReminderEnabled === 1,
    sessionReminderLeadMinutes: row?.sessionReminderLeadMinutes ?? DEFAULT_SESSION_REMINDER_LEAD_MINUTES,
    sessionReminders,
    alertsOnShiftEnabled: row?.alertsOnShiftEnabled === 1,
    supportAlertEnabled: row?.supportAlertEnabled === 1,
    supportDays
  }
}

// Update only the master Push preference while preserving detailed alert options.
export const setUserNotificationPreference = (
  database: AppDatabase,
  userId: number,
  locationId: number,
  enabled: boolean
) => {
  const current = getUserNotificationPreference(database, userId, locationId)
  setUserNotificationOptions(database, userId, locationId, { ...current, enabled })
}

// Persist the complete per-escape notification configuration.
export const setUserNotificationOptions = (
  database: AppDatabase,
  userId: number,
  locationId: number,
  options: {
    enabled: boolean
    reservationBookedEnabled?: boolean
    reservationCancellationEnabled?: boolean
    reservationAnonymousEnabled?: boolean
    reservationUnfinalizedEnabled?: boolean
    reservationClosureEnabled?: boolean
    sessionReminderEnabled?: boolean
    sessionReminderLeadMinutes?: number
    sessionReminders?: SessionReminderPreference[]
    alertsOnShiftEnabled: boolean
    supportAlertEnabled: boolean
    supportDays: string[]
  }
) => {
  const current = getUserNotificationPreference(database, userId, locationId)
  const reservationBookedEnabled = options.reservationBookedEnabled ?? current.reservationBookedEnabled
  const reservationCancellationEnabled = options.reservationCancellationEnabled ?? current.reservationCancellationEnabled
  const reservationAnonymousEnabled = options.reservationAnonymousEnabled ?? current.reservationAnonymousEnabled
  const reservationUnfinalizedEnabled = options.reservationUnfinalizedEnabled ?? current.reservationUnfinalizedEnabled
  const reservationClosureEnabled = options.reservationClosureEnabled ?? current.reservationClosureEnabled
  const requestedLegacyLead = options.sessionReminderLeadMinutes ?? current.sessionReminderLeadMinutes
  const sessionReminders = options.sessionReminders !== undefined
    ? parseSessionReminderPreferences(options.sessionReminders)
    : options.sessionReminderEnabled !== undefined || options.sessionReminderLeadMinutes !== undefined
      ? options.sessionReminderEnabled === false
        ? []
        : parseSessionReminderPreferences([{ target: 'on_call', leadMinutes: requestedLegacyLead }])
      : current.sessionReminders
  const sessionReminderEnabled = sessionReminders.length > 0
  const sessionReminderLeadMinutes = sessionReminders[0]?.leadMinutes ?? DEFAULT_SESSION_REMINDER_LEAD_MINUTES

  database.prepare(`
    INSERT INTO user_notification_preferences (
      user_id, location_id, enabled,
      reservation_booked_enabled, reservation_cancellation_enabled,
      reservation_anonymous_enabled, reservation_unfinalized_enabled, reservation_closure_enabled,
      session_reminder_enabled, session_reminder_lead_minutes,
      session_reminders_json, alerts_on_shift_enabled, support_alert_enabled, support_days_json, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, location_id) DO UPDATE SET
      enabled = excluded.enabled,
      reservation_booked_enabled = excluded.reservation_booked_enabled,
      reservation_cancellation_enabled = excluded.reservation_cancellation_enabled,
      reservation_anonymous_enabled = excluded.reservation_anonymous_enabled,
      reservation_unfinalized_enabled = excluded.reservation_unfinalized_enabled,
      reservation_closure_enabled = excluded.reservation_closure_enabled,
      session_reminder_enabled = excluded.session_reminder_enabled,
      session_reminder_lead_minutes = excluded.session_reminder_lead_minutes,
      session_reminders_json = excluded.session_reminders_json,
      alerts_on_shift_enabled = excluded.alerts_on_shift_enabled,
      support_alert_enabled = excluded.support_alert_enabled,
      support_days_json = excluded.support_days_json,
      updated_at = excluded.updated_at
  `).run(
    userId,
    locationId,
    options.enabled ? 1 : 0,
    reservationBookedEnabled ? 1 : 0,
    reservationCancellationEnabled ? 1 : 0,
    reservationAnonymousEnabled ? 1 : 0,
    reservationUnfinalizedEnabled ? 1 : 0,
    reservationClosureEnabled ? 1 : 0,
    sessionReminderEnabled ? 1 : 0,
    sessionReminderLeadMinutes,
    JSON.stringify(sessionReminders),
    options.alertsOnShiftEnabled ? 1 : 0,
    options.supportAlertEnabled ? 1 : 0,
    JSON.stringify(options.supportDays),
    new Date().toISOString()
  )
}

// Return all location notification preferences for one user.
export const listUserNotificationPreferences = (database: AppDatabase, userId: number) => database
  .prepare(`
    SELECT location_id AS locationId
    FROM user_notification_preferences
    WHERE user_id = ?
    ORDER BY location_id ASC
  `)
  .all(userId)
  .map(row => {
    const locationId = (row as { locationId: number }).locationId
    return { locationId, ...getUserNotificationPreference(database, userId, locationId) }
  })

// Return every user notification configuration that can receive manual GM alerts for one escape.
export const listLocationNotificationPreferences = (database: AppDatabase, locationId: number) => database
  .prepare(`
    SELECT user_id AS userId
    FROM user_notification_preferences
    WHERE location_id = ?
      AND (alerts_on_shift_enabled = 1 OR support_alert_enabled = 1)
    ORDER BY user_id ASC
  `)
  .all(locationId)
  .map(row => {
    const userId = (row as { userId: number }).userId
    return { userId, ...getUserNotificationPreference(database, userId, locationId) }
  })

export const MISSING_PUSH_DEVICE_ERROR_MESSAGE = 'Aucun appareil Push actif pour ce compte'

const NOTIFICATION_HISTORY_DEVICE_STATUSES = new Set(['accepted', 'expired', 'failed'])

// Decode stored delivery snapshots defensively so a malformed legacy value never breaks the history screen.
const parseNotificationHistoryDevices = (value: string | null): AdminNotificationHistoryDevice[] | null => {
  if (value === null) return null

  try {
    const parsed = JSON.parse(value) as unknown
    if (!Array.isArray(parsed)) return null

    const isValid = parsed.every(device => {
      if (!device || typeof device !== 'object') return false
      const candidate = device as Record<string, unknown>
      return typeof candidate.label === 'string'
        && typeof candidate.status === 'string'
        && NOTIFICATION_HISTORY_DEVICE_STATUSES.has(candidate.status)
        && (candidate.statusCode === null || typeof candidate.statusCode === 'number')
        && (candidate.message === null || typeof candidate.message === 'string')
    })

    return isValid ? parsed as AdminNotificationHistoryDevice[] : null
  } catch {
    return null
  }
}

// Store one user-facing notification history entry without coupling delivery code to SQL details.
export const createNotificationHistoryEntry = (
  database: AppDatabase,
  entry: {
    userId: number
    direction: NotificationHistoryDirection
    status: NotificationHistoryStatus
    counterpartUserId?: number | null
    title: string
    body: string
    errorMessage?: string | null
    batchId?: string | null
    url?: string | null
    isRetry?: boolean
    devices?: AdminNotificationHistoryDevice[] | null
    createdAt?: string
  }
) => database.prepare(`
  INSERT INTO notification_history (
    user_id, direction, status, counterpart_user_id, title, body, error_message, batch_id, url, is_retry, devices_json, created_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`).run(
  entry.userId,
  entry.direction,
  entry.status,
  entry.counterpartUserId ?? null,
  entry.title,
  entry.body,
  entry.errorMessage ?? null,
  entry.batchId ?? null,
  entry.url ?? null,
  entry.isRetry ? 1 : 0,
  entry.devices === undefined || entry.devices === null ? null : JSON.stringify(entry.devices),
  entry.createdAt ?? new Date().toISOString()
).lastInsertRowid

// Return the latest missing-device delivery error for the authenticated account.
export const getLatestNotificationDeviceError = (database: AppDatabase, userId: number) => database.prepare(`
  SELECT id, created_at AS createdAt
  FROM notification_history
  WHERE id = (
    SELECT id
    FROM notification_history
    WHERE user_id = ? AND direction = 'received'
    ORDER BY id DESC
    LIMIT 1
  )
    AND status = 'error'
    AND (error_message = ? OR (
      EXISTS (SELECT 1 FROM json_each(notification_history.devices_json) WHERE json_extract(value, '$.status') = 'expired')
      AND NOT EXISTS (
        SELECT 1 FROM push_subscriptions AS push LEFT JOIN sessions AS session ON session.token_hash = push.session_hash
        WHERE push.user_id = notification_history.user_id AND ${ACTIVE_PUSH_DEVICE}
      )
    ))
`).get(userId, MISSING_PUSH_DEVICE_ERROR_MESSAGE, { now: new Date().toISOString() }) as { id: number; createdAt: string } | undefined

// Count errors created since this administrator last opened the history tab.
export const countUnreadNotificationHistoryErrors = (database: AppDatabase, adminUserId: number) => {
  const row = database.prepare(`
    SELECT COUNT(*) AS count
    FROM (
      SELECT history.id
      FROM notification_history AS history
      WHERE history.direction = 'received'
        AND history.status = 'error'
        AND history.id > COALESCE((
          SELECT last_seen_error_id
          FROM notification_history_admin_state
          WHERE user_id = ?
        ), 0)
      UNION ALL
      SELECT MAX(history.id)
      FROM notification_history AS history
      WHERE history.direction = 'sent'
        AND history.status = 'error'
        AND history.id > COALESCE((
        SELECT last_seen_error_id
        FROM notification_history_admin_state
        WHERE user_id = ?
        ), 0)
      GROUP BY history.user_id, COALESCE(history.batch_id, 'legacy-' || history.id)
    ) AS unread_errors
  `).get(adminUserId, adminUserId) as { count: number }
  return row.count
}

// Advance the per-administrator error cursor when the history tab is opened.
export const markNotificationHistoryErrorsRead = (database: AppDatabase, adminUserId: number) => {
  const latest = database.prepare("SELECT COALESCE(MAX(id), 0) AS id FROM notification_history WHERE status = 'error'")
    .get() as { id: number }
  database.prepare(`
    INSERT INTO notification_history_admin_state (user_id, last_seen_error_id, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      last_seen_error_id = excluded.last_seen_error_id,
      updated_at = excluded.updated_at
  `).run(adminUserId, latest.id, new Date().toISOString())
  return latest.id
}

export interface NotificationHistoryRetryTarget {
  senderUserId: number | null
  recipientUserIds: number[]
  title: string
  body: string
  url: string | null
}

// Resolve the original audience and payload represented by one rendered history card.
export const getNotificationHistoryRetryTarget = (
  database: AppDatabase,
  direction: NotificationHistoryDirection,
  id: number
): NotificationHistoryRetryTarget | null => {
  const row = database.prepare(`
    SELECT id, user_id AS userId, counterpart_user_id AS counterpartUserId,
           title, body, batch_id AS batchId, url
    FROM notification_history
    WHERE id = ? AND direction = ?
  `).get(id, direction) as {
    id: number
    userId: number
    counterpartUserId: number | null
    title: string
    body: string
    batchId: string | null
    url: string | null
  } | undefined

  if (!row) return null

  if (direction === 'received') {
    return {
      senderUserId: row.counterpartUserId,
      recipientUserIds: [row.userId],
      title: row.title,
      body: row.body,
      url: row.url
    }
  }

  const recipients = row.batchId
    ? database.prepare(`
        SELECT DISTINCT counterpart_user_id AS userId
        FROM notification_history
        WHERE direction = 'sent' AND user_id = ? AND batch_id = ? AND counterpart_user_id IS NOT NULL
        ORDER BY counterpart_user_id ASC
      `).all(row.userId, row.batchId) as Array<{ userId: number }>
    : row.counterpartUserId
      ? [{ userId: row.counterpartUserId }]
      : []

  return {
    senderUserId: row.userId,
    recipientUserIds: recipients.map(recipient => recipient.userId),
    title: row.title,
    body: row.body,
    url: row.url
  }
}

// Return lightweight account choices for the administrator notification-history filter.
export const listNotificationHistoryUsers = (database: AppDatabase) => database
  .prepare('SELECT id, email FROM users ORDER BY email COLLATE NOCASE ASC')
  .all() as Array<{ id: number; email: string }>

// Return the ten latest sent actions and ten latest received notifications matching administrator filters.
export const listNotificationHistory = (
  database: AppDatabase,
  filters: {
    userSearch?: string
    search?: string
    direction?: 'all' | NotificationHistoryDirection
    status?: 'all' | NotificationHistoryStatus
    limit?: number
    perUserLimit?: number
  } = {}
) => {
  interface HistoryRow {
    id: number
    userId: number
    userEmail: string
    direction: NotificationHistoryDirection
    status: NotificationHistoryStatus
    counterpartUserId: number | null
    counterpartEmail: string | null
    batchId: string | null
    title: string
    body: string
    errorMessage: string | null
    isRetry: number
    devicesJson: string | null
    createdAt: string
  }

  const userSearch = filters.userSearch?.trim().toLocaleLowerCase('fr') || ''
  const search = filters.search?.trim().toLocaleLowerCase('fr') || ''
  const perUserLimit = Math.min(Math.max(filters.perUserLimit ?? filters.limit ?? 10, 1), 100)
  const direction = filters.direction ?? 'all'
  const status = filters.status ?? 'all'
  const entries: AdminNotificationHistoryEntry[] = []

  if (direction === 'all' || direction === 'received') {
    const clauses = ["history.direction = 'received'"]
    const values: Array<string | number> = []

    if (userSearch) {
      clauses.push('LOWER(users.email) LIKE ?')
      values.push(`%${userSearch}%`)
    }

    if (status !== 'all') {
      clauses.push('history.status = ?')
      values.push(status)
    }

    const rows = database.prepare(`
      SELECT
        history.id,
        history.user_id AS userId,
        users.email AS userEmail,
        history.direction,
        history.status,
        history.counterpart_user_id AS counterpartUserId,
        counterpart.email AS counterpartEmail,
        history.batch_id AS batchId,
        history.title,
        history.body,
        history.error_message AS errorMessage,
        history.is_retry AS isRetry,
        history.devices_json AS devicesJson,
        history.created_at AS createdAt
      FROM notification_history AS history
      INNER JOIN users ON users.id = history.user_id
      LEFT JOIN users AS counterpart ON counterpart.id = history.counterpart_user_id
      WHERE ${clauses.join(' AND ')}
      ORDER BY history.created_at DESC, history.id DESC
    `).all(...values) as HistoryRow[]

    entries.push(...rows.map(row => ({
      id: row.id,
      userId: row.userId,
      userEmail: row.userEmail,
      direction: 'received' as const,
      status: row.status,
      counterpartUserId: row.counterpartUserId,
      counterpartEmail: row.counterpartEmail,
      recipients: [],
      devices: parseNotificationHistoryDevices(row.devicesJson),
      title: row.title,
      body: row.body,
      errorMessage: row.errorMessage,
      isRetry: row.isRetry === 1,
      createdAt: row.createdAt
    })))
  }

  if (direction === 'all' || direction === 'sent') {
    const clauses = ["history.direction = 'sent'"]
    const values: Array<string | number> = []

    if (userSearch) {
      clauses.push('LOWER(users.email) LIKE ?')
      values.push(`%${userSearch}%`)
    }

    const sentRows = database.prepare(`
      SELECT
        history.id,
        history.user_id AS userId,
        users.email AS userEmail,
        history.direction,
        history.status,
        history.counterpart_user_id AS counterpartUserId,
        counterpart.email AS counterpartEmail,
        history.batch_id AS batchId,
        history.title,
        history.body,
        history.error_message AS errorMessage,
        history.is_retry AS isRetry,
        history.devices_json AS devicesJson,
        history.created_at AS createdAt
      FROM notification_history AS history
      INNER JOIN users ON users.id = history.user_id
      LEFT JOIN users AS counterpart ON counterpart.id = history.counterpart_user_id
      WHERE ${clauses.join(' AND ')}
      ORDER BY history.created_at DESC, history.id DESC
    `).all(...values) as HistoryRow[]

    const grouped = new Map<string, AdminNotificationHistoryEntry>()

    for (const row of sentRows) {
      const groupKey = `${row.userId}:${row.batchId || `legacy-${row.id}`}`
      let group = grouped.get(groupKey)

      if (!group) {
        group = {
          id: row.id,
          userId: row.userId,
          userEmail: row.userEmail,
          direction: 'sent',
          status: row.status,
          counterpartUserId: null,
          counterpartEmail: null,
          recipients: [],
          devices: null,
          title: row.title,
          body: row.body,
          errorMessage: row.errorMessage,
          isRetry: row.isRetry === 1,
          createdAt: row.createdAt
        }
        grouped.set(groupKey, group)
      }

      if (row.counterpartUserId && row.counterpartEmail) {
        group.recipients.push({
          userId: row.counterpartUserId,
          email: row.counterpartEmail,
          status: row.status,
          errorMessage: row.errorMessage,
          devices: parseNotificationHistoryDevices(row.devicesJson)
        })
      }

      if (row.status === 'error') {
        group.status = 'error'
      }

      if (row.isRetry === 1) group.isRetry = true
    }

    const sentEntries = [...grouped.values()]
      .filter(entry => status === 'all' || entry.status === status)
      .map(entry => {
        const failedRecipients = entry.recipients.filter(recipient => recipient.status === 'error')
        const recipientsWithKnownDevices = entry.recipients.filter(recipient => recipient.devices !== null)
        const devices = recipientsWithKnownDevices.length > 0
          ? recipientsWithKnownDevices.flatMap(recipient => recipient.devices ?? [])
          : null
        const errorMessage = entry.status === 'error'
          ? failedRecipients.length === 1
            ? failedRecipients[0]?.errorMessage || entry.errorMessage
            : `${failedRecipients.length} destinataire${failedRecipients.length > 1 ? 's' : ''} en erreur sur ${entry.recipients.length}`
          : null

        return { ...entry, devices, errorMessage }
      })

    entries.push(...sentEntries)
  }

  const sortedEntries = entries
    .filter(entry => !search || [
      entry.userEmail,
      entry.counterpartEmail || '',
      entry.title,
      entry.body,
      entry.errorMessage || '',
      ...(entry.devices ?? []).flatMap(device => [device.label, device.message || '']),
      ...entry.recipients.flatMap(recipient => [
        recipient.email,
        recipient.errorMessage || '',
        ...(recipient.devices ?? []).flatMap(device => [device.label, device.message || ''])
      ])
    ].some(value => value.toLocaleLowerCase('fr').includes(search)))
    .sort((left, right) => {
      const displayedMinuteComparison = right.createdAt.slice(0, 16).localeCompare(left.createdAt.slice(0, 16))
      if (displayedMinuteComparison !== 0) return displayedMinuteComparison
      if (left.direction !== right.direction) return left.direction === 'received' ? -1 : 1
      const dateComparison = right.createdAt.localeCompare(left.createdAt)
      return dateComparison !== 0 ? dateComparison : right.id - left.id
    })

  const counts = new Map<string, number>()

  return sortedEntries.filter(entry => {
    const key = `${entry.userId}:${entry.direction}`
    const count = counts.get(key) ?? 0
    if (count >= perUserLimit) return false
    counts.set(key, count + 1)
    return true
  })
}

// Read planning display preferences with safe defaults for users created before this feature.
export const getUserPlanningPreferences = (database: AppDatabase, userId: number): UserPlanningPreferences => {
  const row = database.prepare(`
    SELECT planning_view AS planningView, planning_fields_json AS planningFieldsJson, planning_day_start_hour AS planningDayStartHour,
           planning_reserved_only AS planningReservedOnly, planning_hide_past AS planningHidePast,
           location_order_json AS locationOrderJson
    FROM user_preferences
    WHERE user_id = ?
  `).get(userId) as { planningView: string; planningFieldsJson: string; planningDayStartHour: number; planningReservedOnly: number; planningHidePast: number; locationOrderJson: string } | undefined

  if (!row) {
    return { view: 'cards', fields: [...DEFAULT_PLANNING_FIELDS], dayStartHour: 6, reservedOnly: false, hidePast: false, locationOrder: [] }
  }

  let fields = [...DEFAULT_PLANNING_FIELDS]

  try {
    const parsed = JSON.parse(row.planningFieldsJson) as unknown

    if (Array.isArray(parsed)) {
      fields = parsed.filter((value): value is PlanningField => typeof value === 'string' && PERSISTED_PLANNING_FIELDS.has(value as PlanningField))
    }
  } catch {
    fields = [...DEFAULT_PLANNING_FIELDS]
  }

  const view: PlanningViewMode = ['cards', 'table', 'timeline'].includes(row.planningView)
    ? row.planningView as PlanningViewMode
    : 'cards'

  const dayStartHour = row.planningDayStartHour === 0 ? 0 : 6
  let locationOrder: number[] = []

  try {
    const parsed = JSON.parse(row.locationOrderJson) as unknown
    if (Array.isArray(parsed)) locationOrder = parsed.filter((value): value is number => Number.isInteger(value) && value > 0)
  } catch {
    locationOrder = []
  }

  fields = [...new Set<PlanningField>(['date', 'start', 'room', ...fields])]
  return {
    view,
    fields,
    dayStartHour,
    reservedOnly: row.planningReservedOnly === 1,
    hidePast: row.planningHidePast === 1,
    locationOrder
  }
}

// Persist a user's planning view and visible field selection.
export const setUserPlanningPreferences = (
  database: AppDatabase,
  userId: number,
  preferences: Pick<UserPlanningPreferences, 'view' | 'fields' | 'dayStartHour' | 'reservedOnly' | 'hidePast'>
) => {
  database.prepare(`
    INSERT INTO user_preferences (user_id, planning_view, planning_fields_json, planning_day_start_hour, planning_reserved_only, planning_hide_past, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      planning_view = excluded.planning_view,
      planning_fields_json = excluded.planning_fields_json,
      planning_day_start_hour = excluded.planning_day_start_hour,
      planning_reserved_only = excluded.planning_reserved_only,
      planning_hide_past = excluded.planning_hide_past,
      updated_at = excluded.updated_at
  `).run(
    userId,
    preferences.view,
    JSON.stringify(preferences.fields),
    preferences.dayStartHour,
    preferences.reservedOnly ? 1 : 0,
    preferences.hidePast ? 1 : 0,
    new Date().toISOString()
  )
}


// Persist the preferred order of establishments for this user.
export const setUserLocationOrder = (database: AppDatabase, userId: number, locationOrder: number[]) => {
  const existing = getUserPlanningPreferences(database, userId)
  database.prepare(`
    INSERT INTO user_preferences (user_id, planning_view, planning_fields_json, planning_day_start_hour, planning_reserved_only, planning_hide_past, primary_color, background_theme, location_order_json, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      location_order_json = excluded.location_order_json,
      updated_at = excluded.updated_at
  `).run(userId, existing.view, JSON.stringify(existing.fields), existing.dayStartHour, existing.reservedOnly ? 1 : 0, existing.hidePast ? 1 : 0, getUserPrimaryColor(database, userId), getUserThemeBackground(database, userId), JSON.stringify(locationOrder), new Date().toISOString())
}

// Sort locations according to the user's saved order while keeping new establishments at the end.
export const sortLocationsForUser = <T extends { id: number }>(database: AppDatabase, userId: number, locations: T[]) => {
  const order = getUserPlanningPreferences(database, userId).locationOrder
  const rank = new Map(order.map((id, index) => [id, index]))
  return [...locations].sort((left, right) => (rank.get(left.id) ?? Number.MAX_SAFE_INTEGER) - (rank.get(right.id) ?? Number.MAX_SAFE_INTEGER) || left.id - right.id)
}



// Read the shared tasks and availability-status catalog cached for one 4escape platform.
export const getAvailabilityCatalog = (database: AppDatabase, locationId: number): AvailabilityCatalog => {
  const row = database.prepare(`
    SELECT tasks_json AS tasksJson, statuses_json AS statusesJson, updated_at AS updatedAt, last_error AS lastError
    FROM availability_catalog_cache
    WHERE location_id = ?
  `).get(locationId) as { tasksJson: string; statusesJson: string; updatedAt: string | null; lastError: string | null } | undefined

  if (!row) {
    return { tasks: [], statuses: [], updatedAt: null, lastError: null }
  }

  const parseOptions = (value: string) => {
    try {
      const parsed = JSON.parse(value) as unknown
      return Array.isArray(parsed)
        ? parsed.filter((item): item is AvailabilityCatalogOption => Boolean(item) && typeof item === 'object' && typeof (item as AvailabilityCatalogOption).id === 'string' && typeof (item as AvailabilityCatalogOption).name === 'string')
        : []
    } catch {
      return []
    }
  }

  return {
    tasks: parseOptions(row.tasksJson),
    statuses: parseOptions(row.statusesJson),
    updatedAt: row.updatedAt,
    lastError: row.lastError
  }
}

// Replace one availability catalog after a successful authenticated 4escape refresh.
export const setAvailabilityCatalog = (
  database: AppDatabase,
  locationId: number,
  catalog: Pick<AvailabilityCatalog, 'tasks' | 'statuses'>,
  updatedAt = new Date().toISOString()
) => {
  database.prepare(`
    INSERT INTO availability_catalog_cache (location_id, tasks_json, statuses_json, updated_at, last_error)
    VALUES (?, ?, ?, ?, NULL)
    ON CONFLICT(location_id) DO UPDATE SET
      tasks_json = excluded.tasks_json,
      statuses_json = excluded.statuses_json,
      updated_at = excluded.updated_at,
      last_error = NULL
  `).run(locationId, JSON.stringify(catalog.tasks), JSON.stringify(catalog.statuses), updatedAt)
}

// Keep the last valid availability catalog while recording a failed automatic refresh.
export const setAvailabilityCatalogError = (database: AppDatabase, locationId: number, error: string) => {
  const existing = getAvailabilityCatalog(database, locationId)
  database.prepare(`
    INSERT INTO availability_catalog_cache (location_id, tasks_json, statuses_json, updated_at, last_error)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(location_id) DO UPDATE SET last_error = excluded.last_error
  `).run(
    locationId,
    JSON.stringify(existing.tasks),
    JSON.stringify(existing.statuses),
    existing.updatedAt,
    error.slice(0, 500)
  )
}

const THEME_BACKGROUNDS = new Set<ThemeBackground>(['dark', 'gray', 'light'])

// Read the user's background palette with the current dark appearance as the stable default.
export const getUserThemeBackground = (database: AppDatabase, userId: number): ThemeBackground => {
  const row = database.prepare('SELECT background_theme AS background FROM user_preferences WHERE user_id = ?')
    .get(userId) as { background: string } | undefined

  return row && THEME_BACKGROUNDS.has(row.background as ThemeBackground)
    ? row.background as ThemeBackground
    : 'dark'
}

// Persist the user's background palette without changing planning display preferences.
export const setUserThemeBackground = (database: AppDatabase, userId: number, background: ThemeBackground) => {
  if (!THEME_BACKGROUNDS.has(background)) {
    throw new Error('Fond invalide')
  }

  const existing = getUserPlanningPreferences(database, userId)
  const primaryColor = getUserPrimaryColor(database, userId)
  database.prepare(`
    INSERT INTO user_preferences (
      user_id, planning_view, planning_fields_json, planning_day_start_hour, planning_reserved_only, planning_hide_past, primary_color, background_theme, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      background_theme = excluded.background_theme,
      updated_at = excluded.updated_at
  `).run(
    userId,
    existing.view,
    JSON.stringify(existing.fields),
    existing.dayStartHour,
    existing.reservedOnly ? 1 : 0,
    existing.hidePast ? 1 : 0,
    primaryColor,
    background,
    new Date().toISOString()
  )

  return background
}

const THEME_PRIMARY_COLORS = new Set<ThemePrimaryColor>(['red', 'purple', 'orange', 'green', 'blue'])

// Read the user's primary accent color with a stable dark-theme default.
export const getUserPrimaryColor = (database: AppDatabase, userId: number): ThemePrimaryColor => {
  const row = database.prepare('SELECT primary_color AS primaryColor FROM user_preferences WHERE user_id = ?')
    .get(userId) as { primaryColor: string } | undefined

  return row && THEME_PRIMARY_COLORS.has(row.primaryColor as ThemePrimaryColor)
    ? row.primaryColor as ThemePrimaryColor
    : 'red'
}

// Persist the user's primary accent color without changing planning display preferences.
export const setUserPrimaryColor = (database: AppDatabase, userId: number, primaryColor: ThemePrimaryColor) => {
  if (!THEME_PRIMARY_COLORS.has(primaryColor)) {
    throw new Error('Couleur principale invalide')
  }

  const existing = getUserPlanningPreferences(database, userId)
  database.prepare(`
    INSERT INTO user_preferences (
      user_id, planning_view, planning_fields_json, planning_day_start_hour, planning_reserved_only, planning_hide_past, primary_color, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      primary_color = excluded.primary_color,
      updated_at = excluded.updated_at
  `).run(
    userId,
    existing.view,
    JSON.stringify(existing.fields),
    existing.dayStartHour,
    existing.reservedOnly ? 1 : 0,
    existing.hidePast ? 1 : 0,
    primaryColor,
    new Date().toISOString()
  )

  return primaryColor
}

// Store reversible per-user 4escape credentials only when the user explicitly opts in.
export const upsertEncryptedUserEscapeCredentials = (
  database: AppDatabase,
  userId: number,
  locationId: number,
  values: {
    usernameCiphertext: string
    usernameIv: string
    usernameTag: string
    passwordCiphertext: string
    passwordIv: string
    passwordTag: string
  }
) => {
  database.prepare(`
    INSERT INTO user_escape_credentials (
      user_id, location_id, username_ciphertext, username_iv, username_tag,
      password_ciphertext, password_iv, password_tag, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id, location_id) DO UPDATE SET
      username_ciphertext = excluded.username_ciphertext,
      username_iv = excluded.username_iv,
      username_tag = excluded.username_tag,
      password_ciphertext = excluded.password_ciphertext,
      password_iv = excluded.password_iv,
      password_tag = excluded.password_tag,
      updated_at = excluded.updated_at
  `).run(
    userId,
    locationId,
    values.usernameCiphertext,
    values.usernameIv,
    values.usernameTag,
    values.passwordCiphertext,
    values.passwordIv,
    values.passwordTag,
    new Date().toISOString()
  )
}

// Read one encrypted per-user credential row without returning it to the frontend.
export const getEncryptedUserEscapeCredentials = (database: AppDatabase, userId: number, locationId: number) => database
  .prepare(`
    SELECT username_ciphertext, username_iv, username_tag, password_ciphertext, password_iv, password_tag
    FROM user_escape_credentials
    WHERE user_id = ? AND location_id = ?
  `)
  .get(userId, locationId) as {
    username_ciphertext: string
    username_iv: string
    username_tag: string
    password_ciphertext: string
    password_iv: string
    password_tag: string
  } | undefined

// Return whether a user opted in to persisted 4escape credentials.
export const hasUserEscapeCredentials = (database: AppDatabase, userId: number, locationId: number) => Boolean(
  database.prepare('SELECT 1 AS found FROM user_escape_credentials WHERE user_id = ? AND location_id = ?').get(userId, locationId)
)

// Delete persisted per-user credentials while preserving the verified affiliation marker.
export const deleteUserEscapeCredentials = (database: AppDatabase, userId: number, locationId: number) => {
  database.prepare('DELETE FROM user_escape_credentials WHERE user_id = ? AND location_id = ?').run(userId, locationId)
}

// Upsert planning items into the lightweight month history used by the Stats tab.
export const upsertPlanningHistory = (
  database: AppDatabase,
  locationId: number,
  items: PlanningItem[],
  syncedAt = new Date().toISOString()
) => {
  const deletePreviousBookingRows = database.prepare(`
    DELETE FROM planning_history
    WHERE location_id = ? AND booking_id = ?
  `)
  const upsert = database.prepare(`
    INSERT INTO planning_history (
      location_id, cache_key, event_id, start_at, end_at, room_id, room_name,
      gm_external_ids_json, is_booked, player_count, team_count, customer_name,
      phone_number, customer_email, booking_observation, client_observation,
      observations, payment_status, remaining_due, amount_paid, amount_total,
      booking_id, booking_reference, booking_source, available_on_call,
      session_is_recorded, session_status, icon_urls_json, group_photo_url,
      is_closing, synced_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(location_id, cache_key) DO UPDATE SET
      event_id = excluded.event_id,
      start_at = excluded.start_at,
      end_at = excluded.end_at,
      room_id = excluded.room_id,
      room_name = excluded.room_name,
      gm_external_ids_json = excluded.gm_external_ids_json,
      is_booked = excluded.is_booked,
      player_count = excluded.player_count,
      team_count = excluded.team_count,
      customer_name = excluded.customer_name,
      phone_number = excluded.phone_number,
      customer_email = excluded.customer_email,
      booking_observation = excluded.booking_observation,
      client_observation = excluded.client_observation,
      observations = excluded.observations,
      payment_status = excluded.payment_status,
      remaining_due = excluded.remaining_due,
      amount_paid = excluded.amount_paid,
      amount_total = excluded.amount_total,
      booking_id = excluded.booking_id,
      booking_reference = excluded.booking_reference,
      booking_source = excluded.booking_source,
      available_on_call = excluded.available_on_call,
      session_is_recorded = excluded.session_is_recorded,
      session_status = excluded.session_status,
      icon_urls_json = excluded.icon_urls_json,
      group_photo_url = excluded.group_photo_url,
      is_closing = excluded.is_closing,
      synced_at = excluded.synced_at
  `)
  const transaction = database.transaction(() => {
    const bookingIds = new Set(
      items
        .map(item => item.bookingId)
        .filter((bookingId): bookingId is string => Boolean(bookingId))
    )

    for (const bookingId of bookingIds) {
      deletePreviousBookingRows.run(locationId, bookingId)
    }

    for (const item of items) {
      const cacheKey = item.isBooked && item.bookingId
        ? `booking:${item.bookingId}`
        : item.cacheKey

      upsert.run(
        locationId,
        cacheKey,
        item.id,
        item.start,
        item.end,
        item.roomId,
        item.roomName,
        JSON.stringify(item.gmExternalIds),
        item.isBooked ? 1 : 0,
        item.playerCount,
        item.teamCount,
        item.customerName,
        item.phoneNumber ?? null,
        item.customerEmail ?? null,
        item.bookingObservation ?? null,
        item.clientObservation ?? null,
        item.observations ?? null,
        item.paymentStatus,
        item.remainingDue,
        item.amountPaid,
        item.amountTotal,
        item.bookingId,
        item.bookingReference,
        item.bookingSource,
        item.availableOnCall ? 1 : 0,
        item.isSessionRecorded === true ? 1 : item.isSessionRecorded === false ? 0 : null,
        item.sessionStatus ?? null,
        JSON.stringify(item.iconUrls ?? []),
        item.groupPhotoUrl ?? null,
        item.isClosing ? 1 : 0,
        syncedAt
      )
    }
  })

  transaction()
}

// Replace one civil-date range in the Stats history so cancelled or moved bookings cannot survive as stale rows.
export const replacePlanningHistoryRange = (
  database: AppDatabase,
  locationId: number,
  start: string,
  end: string,
  items: PlanningItem[],
  syncedAt = new Date().toISOString()
) => {
  const transaction = database.transaction(() => {
    database.prepare(`
      DELETE FROM planning_history
      WHERE location_id = ?
        AND replace(start_at, ' ', 'T') >= ?
        AND replace(start_at, ' ', 'T') < ?
    `).run(locationId, start, end)

    upsertPlanningHistory(database, locationId, items, syncedAt)
  })

  transaction()
}

// Return stable identities already stored in one civil range so destructive upstream changes can be confirmed.
export const listPlanningHistoryRangeIdentities = (
  database: AppDatabase,
  locationId: number,
  start: string,
  end: string
) => (database.prepare(`
  SELECT cache_key, booking_id
  FROM planning_history
  WHERE location_id = ?
    AND replace(start_at, ' ', 'T') >= ?
    AND replace(start_at, ' ', 'T') < ?
`).all(locationId, start, end) as Array<{ cache_key: string; booking_id: string | null }>)
  .map(row => row.booking_id ? `booking:${row.booking_id}` : `cache:${row.cache_key}`)

interface PlanningHistoryRow {
  cache_key: string
  event_id: string
  start_at: string
  end_at: string | null
  room_id: string | null
  room_name: string
  gm_external_ids_json: string
  is_booked: number
  player_count: number | null
  team_count: number | null
  customer_name: string | null
  phone_number: string | null
  customer_email: string | null
  booking_observation: string | null
  client_observation: string | null
  observations: string | null
  payment_status: PlanningItem['paymentStatus']
  remaining_due: number | null
  amount_paid: number | null
  amount_total: number | null
  booking_id: string | null
  booking_reference: string | null
  booking_source: string | null
  available_on_call: number
  session_is_recorded: number | null
  session_status: string | null
  icon_urls_json: string
  group_photo_url: string | null
  is_closing: number
  synced_at: string
}

const planningHistorySelect = `
  cache_key, event_id, start_at, end_at, room_id, room_name,
  gm_external_ids_json, is_booked, player_count, team_count, customer_name,
  phone_number, customer_email, booking_observation, client_observation,
  observations, payment_status, remaining_due, amount_paid, amount_total,
  booking_id, booking_reference, booking_source, available_on_call,
  session_is_recorded, session_status, icon_urls_json, group_photo_url,
  is_closing, synced_at
`

// Convert one Stats history row back into the complete Planning item used by every layout.
const mapPlanningHistoryRow = (row: PlanningHistoryRow) => {
  let gmExternalIds: string[] = []
  let iconUrls: string[] = []

  try {
    const parsed = JSON.parse(row.gm_external_ids_json) as unknown
    gmExternalIds = Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []
  } catch {
    gmExternalIds = []
  }

  try {
    const parsed = JSON.parse(row.icon_urls_json) as unknown
    iconUrls = Array.isArray(parsed) ? parsed.filter((url): url is string => typeof url === 'string') : []
  } catch {
    iconUrls = []
  }

  return {
    id: row.event_id,
    cacheKey: row.cache_key,
    start: row.start_at,
    end: row.end_at,
    roomId: row.room_id,
    roomName: row.room_name,
    gmExternalIds,
    isBooked: row.is_booked === 1,
    playerCount: row.player_count,
    teamCount: row.team_count,
    customerName: row.customer_name,
    phoneNumber: row.phone_number,
    customerEmail: row.customer_email,
    bookingObservation: row.booking_observation,
    clientObservation: row.client_observation,
    observations: refreshCachedPlanningComments(row.observations, row.booking_observation, row.client_observation),
    paymentStatus: row.payment_status,
    remainingDue: row.remaining_due,
    amountPaid: row.amount_paid,
    amountTotal: row.amount_total,
    bookingId: row.booking_id,
    bookingReference: row.booking_reference,
    bookingSource: row.booking_source,
    availableOnCall: row.available_on_call === 1,
    isSessionRecorded: row.session_is_recorded === null ? null : row.session_is_recorded === 1,
    sessionStatus: row.session_status,
    iconUrls,
    ...(row.group_photo_url ? { groupPhotoUrl: row.group_photo_url } : {}),
    ...(row.is_closing === 1 ? { isClosing: true } : {}),
    syncedAt: row.synced_at
  }
}

// Read planning history for one calendar month.
export const listPlanningHistory = (database: AppDatabase, locationId: number, monthKey: string) => (database
  .prepare(`
    SELECT ${planningHistorySelect}
    FROM planning_history
    WHERE location_id = ? AND substr(start_at, 1, 7) = ?
    ORDER BY start_at ASC, room_name COLLATE NOCASE ASC
  `)
  .all(locationId, monthKey) as PlanningHistoryRow[])
  .map(row => {
    const item = mapPlanningHistoryRow(row)
    return {
      cacheKey: item.cacheKey,
      id: item.id,
      start: item.start,
      roomId: item.roomId,
      roomName: item.roomName,
      gmExternalIds: item.gmExternalIds,
      isBooked: item.isBooked,
      bookingId: item.bookingId,
      iconUrls: item.iconUrls,
      syncedAt: item.syncedAt
    }
  })

// Read one calendar month for external consumers that also need the stored end timestamp.
export const listPlanningHistoryWithEnd = (database: AppDatabase, locationId: number, monthKey: string) => (database
  .prepare(`
    SELECT ${planningHistorySelect}
    FROM planning_history
    WHERE location_id = ? AND substr(start_at, 1, 7) = ?
    ORDER BY start_at ASC, room_name COLLATE NOCASE ASC
  `)
  .all(locationId, monthKey) as PlanningHistoryRow[])
  .map(row => {
    const item = mapPlanningHistoryRow(row)
    return {
      cacheKey: item.cacheKey,
      id: item.id,
      start: item.start,
      end: item.end,
      roomId: item.roomId,
      roomName: item.roomName,
      gmExternalIds: item.gmExternalIds,
      isBooked: item.isBooked,
      bookingId: item.bookingId,
      iconUrls: item.iconUrls,
      syncedAt: item.syncedAt
    }
  })

// Read the complete Stats-backed planning rows inside one arbitrary local planning window.
export const listPlanningHistoryRange = (
  database: AppDatabase,
  locationId: number,
  start: string,
  end: string
) => (database.prepare(`
  SELECT ${planningHistorySelect}
  FROM planning_history
  WHERE location_id = ?
    AND replace(start_at, ' ', 'T') >= ?
    AND replace(start_at, ' ', 'T') < ?
  ORDER BY start_at ASC, room_name COLLATE NOCASE ASC
`).all(locationId, start, end) as PlanningHistoryRow[]).map(mapPlanningHistoryRow)

// Read recent booked Stats rows before source-level recording-state reconciliation.
export const listPlanningHistorySessionCandidates = (
  database: AppDatabase,
  locationId: number,
  start: string,
  end: string
) => (database.prepare(`
  SELECT ${planningHistorySelect}
  FROM planning_history
  WHERE location_id = ?
    AND is_booked = 1
    AND booking_id IS NOT NULL
    AND replace(start_at, ' ', 'T') >= ?
    AND replace(start_at, ' ', 'T') < ?
  ORDER BY start_at DESC, room_name COLLATE NOCASE ASC
`).all(locationId, start, end) as PlanningHistoryRow[]).map(mapPlanningHistoryRow)

// Read the durable booking identities already confirmed by a successful 4GMs session write.
export const listRecordedBookingSessionIds = (database: AppDatabase, locationId: number) => (database.prepare(`
  SELECT booking_id AS bookingId
  FROM recorded_booking_sessions
  WHERE location_id = ?
`).all(locationId) as Array<{ bookingId: string }>).map(row => row.bookingId)

// Read only recent booked sessions that are not remotely or locally confirmed as recorded.
export const listUnrecordedPlanningHistory = (
  database: AppDatabase,
  locationId: number,
  start: string,
  end: string
) => (database.prepare(`
  SELECT ${planningHistorySelect}
  FROM planning_history
  WHERE location_id = ?
    AND is_booked = 1
    AND booking_id IS NOT NULL
    AND session_is_recorded = 0
    AND NOT EXISTS (
      SELECT 1
      FROM recorded_booking_sessions recorded
      WHERE recorded.location_id = planning_history.location_id
        AND recorded.booking_id = planning_history.booking_id
    )
    AND replace(start_at, ' ', 'T') >= ?
    AND replace(start_at, ' ', 'T') < ?
  ORDER BY start_at DESC, room_name COLLATE NOCASE ASC
`).all(locationId, start, end) as PlanningHistoryRow[]).map(mapPlanningHistoryRow)

// Find one still-unrecorded recent booking before allowing a remote mutation.
export const findUnrecordedPlanningHistoryBooking = (
  database: AppDatabase,
  locationId: number,
  bookingId: string,
  start: string,
  end: string
) => listUnrecordedPlanningHistory(database, locationId, start, end)
  .find(item => item.bookingId === bookingId) ?? null

// Persist a successful action outside the replaceable Stats cache so it can never reappear after a sync.
export const markPlanningHistorySessionRecorded = (
  database: AppDatabase,
  locationId: number,
  bookingId: string,
  recorded = true,
  syncedAt = new Date().toISOString()
) => {
  const transaction = database.transaction(() => {
    database.prepare(`
      UPDATE planning_history
      SET session_is_recorded = ?, synced_at = ?
      WHERE location_id = ? AND booking_id = ?
    `).run(recorded ? 1 : 0, syncedAt, locationId, bookingId)

    if (recorded) {
      database.prepare(`
        INSERT INTO recorded_booking_sessions (location_id, booking_id, recorded_at)
        VALUES (?, ?, ?)
        ON CONFLICT(location_id, booking_id) DO UPDATE SET recorded_at = excluded.recorded_at
      `).run(locationId, bookingId, syncedAt)
    } else {
      database.prepare('DELETE FROM recorded_booking_sessions WHERE location_id = ? AND booking_id = ?')
        .run(locationId, bookingId)
    }
  })

  transaction()
}

// Find a historical booked session by booking id for user-initiated reservation opening.
export const findPlanningHistoryBooking = (
  database: AppDatabase,
  locationId: number,
  bookingId: string
) => {
  const row = database.prepare(`
    SELECT ${planningHistorySelect}
    FROM planning_history
    WHERE location_id = ? AND booking_id = ?
    ORDER BY start_at ASC
    LIMIT 1
  `).get(locationId, bookingId) as PlanningHistoryRow | undefined

  return row ? mapPlanningHistoryRow(row) : null
}

// Read the user's Stats net percentage with a safe default.
export const getUserStatsNetPercent = (database: AppDatabase, userId: number) => {
  const row = database.prepare('SELECT net_percent AS netPercent FROM user_stats_settings WHERE user_id = ?')
    .get(userId) as { netPercent: number } | undefined

  return row?.netPercent ?? 78.6
}

// Persist the user's Stats net percentage.
export const setUserStatsNetPercent = (database: AppDatabase, userId: number, netPercent: number) => {
  database.prepare(`
    INSERT INTO user_stats_settings (user_id, net_percent, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      net_percent = excluded.net_percent,
      updated_at = excluded.updated_at
  `).run(userId, netPercent, new Date().toISOString())
}

// Resolve the 4GMs account associated with one Game Master identity for a location.
export const findUserIdByGmProfiles = (database: AppDatabase, locationId: number, gmExternalIds: string[]) => {
  const ids = [...new Set(gmExternalIds.map(id => id.trim()).filter(Boolean))]
  if (ids.length === 0) return null

  const placeholders = ids.map(() => '?').join(', ')
  const row = database.prepare(`
    SELECT user_id AS userId
    FROM user_escape_profiles
    WHERE location_id = ?
      AND gm_external_id IN (${placeholders})
    ORDER BY
      CASE WHEN verified_at IS NULL THEN 1 ELSE 0 END ASC,
      updated_at DESC,
      user_id ASC
    LIMIT 1
  `).get(locationId, ...ids) as { userId: number } | undefined

  return row?.userId ?? null
}

// Return configured per-room rates, defaulting to 20 euros when no override exists.
export const listUserStatsRoomRates = (database: AppDatabase, userId: number, locationId: number) => database
  .prepare(`
    SELECT room_id AS roomId, rate_cents AS rateCents
    FROM user_stats_room_rates
    WHERE user_id = ? AND location_id = ?
  `)
  .all(userId, locationId) as Array<{ roomId: string; rateCents: number }>

// Replace the user's room rate overrides for one escape.
export const setUserStatsRoomRates = (
  database: AppDatabase,
  userId: number,
  locationId: number,
  rates: Array<{ roomId: string; rateCents: number }>
) => {
  const transaction = database.transaction(() => {
    database.prepare('DELETE FROM user_stats_room_rates WHERE user_id = ? AND location_id = ?').run(userId, locationId)
    const insert = database.prepare(`
      INSERT INTO user_stats_room_rates (user_id, location_id, room_id, rate_cents, updated_at)
      VALUES (?, ?, ?, ?, ?)
    `)
    const now = new Date().toISOString()

    for (const rate of rates) {
      insert.run(userId, locationId, rate.roomId, rate.rateCents, now)
    }
  })

  transaction()
}

// List every Stats month known either from cached rows or from an explicit completed backfill, including empty months.
export const listPlanningStatsMonths = (database: AppDatabase, locationId: number) => (database.prepare(`
  SELECT month_key AS monthKey
  FROM stats_sync_state
  WHERE location_id = ?
  UNION
  SELECT substr(start_at, 1, 7) AS monthKey
  FROM planning_history
  WHERE location_id = ? AND length(start_at) >= 7
  ORDER BY monthKey DESC
`).all(locationId, locationId) as Array<{ monthKey: string }>).map(row => row.monthKey)

// Track whether the current calendar month received its one-time historical backfill.
export const hasPlanningStatsBackfill = (database: AppDatabase, locationId: number, monthKey: string) => Boolean(
  database.prepare('SELECT 1 AS found FROM stats_sync_state WHERE location_id = ? AND month_key = ?').get(locationId, monthKey)
)

// Mark a calendar month as backfilled for Stats.
export const markPlanningStatsBackfill = (database: AppDatabase, locationId: number, monthKey: string) => {
  database.prepare(`
    INSERT INTO stats_sync_state (location_id, month_key, synced_at) VALUES (?, ?, ?)
    ON CONFLICT(location_id, month_key) DO UPDATE SET synced_at = excluded.synced_at
  `).run(locationId, monthKey, new Date().toISOString())
}


// Return the last successful Stats synchronization timestamp for one month.
export const getPlanningStatsSyncAt = (database: AppDatabase, locationId: number, monthKey: string) => {
  const row = database.prepare(`
    SELECT synced_at AS syncedAt
    FROM stats_sync_state
    WHERE location_id = ? AND month_key = ?
  `).get(locationId, monthKey) as { syncedAt: string } | undefined

  return row?.syncedAt ?? null
}

// Update a Stats synchronization timestamp after a successful month/day refresh.
export const setPlanningStatsSyncAt = (
  database: AppDatabase,
  locationId: number,
  monthKey: string,
  syncedAt = new Date().toISOString()
) => {
  database.prepare(`
    INSERT INTO stats_sync_state (location_id, month_key, synced_at) VALUES (?, ?, ?)
    ON CONFLICT(location_id, month_key) DO UPDATE SET synced_at = excluded.synced_at
  `).run(locationId, monthKey, syncedAt)
}

// Register a valid endpoint against the browser's current authenticated session.
export const upsertPushSubscription = (
  database: AppDatabase,
  userId: number,
  subscription: {
    endpoint: string
    p256dh: string
    auth: string
    deviceLabel: string
    userAgent: string | null
    sessionHash?: string
    providerExpiresAt?: string | null
    replaceEndpoint?: string | null
  }
) => {
  const now = new Date().toISOString()
  if (subscription.providerExpiresAt && subscription.providerExpiresAt <= now) return false
  const update = database.transaction(() => {
    const { changes } = database.prepare(`
      INSERT INTO push_subscriptions (
        user_id, endpoint, p256dh, auth, device_label, user_agent, session_hash, provider_expires_at, created_at, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(endpoint) DO UPDATE SET
        user_id = excluded.user_id,
        p256dh = excluded.p256dh,
        auth = excluded.auth,
        device_label = excluded.device_label,
        user_agent = COALESCE(excluded.user_agent, push_subscriptions.user_agent),
        session_hash = excluded.session_hash,
        provider_expires_at = excluded.provider_expires_at,
        invalidated_at = NULL,
        updated_at = excluded.updated_at
      WHERE push_subscriptions.invalidated_at IS NULL
         OR push_subscriptions.p256dh <> excluded.p256dh
         OR push_subscriptions.auth <> excluded.auth
    `).run(
      userId, subscription.endpoint, subscription.p256dh, subscription.auth, subscription.deviceLabel, subscription.userAgent,
      subscription.sessionHash ?? null, subscription.providerExpiresAt ?? null, now, now
    )
    if (changes && subscription.replaceEndpoint && subscription.replaceEndpoint !== subscription.endpoint) {
      deletePushSubscription(database, subscription.replaceEndpoint, userId)
    }
    return changes > 0
  })
  return update()
}

// Remember a provider-rejected endpoint so the browser can replace it on the next check.
export const invalidatePushSubscription = (database: AppDatabase, endpoint: string, p256dh: string, auth: string) => {
  database.prepare(`
    UPDATE push_subscriptions SET invalidated_at = ?
    WHERE endpoint = ? AND p256dh = ? AND auth = ?
  `).run(new Date().toISOString(), endpoint, p256dh, auth)
}

export const deletePushSubscription = (database: AppDatabase, endpoint: string, userId: number) => {
  database.prepare('DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?').run(endpoint, userId)
}

// Exclude provider-rejected endpoints and devices linked to expired or revoked login sessions.
export const listPushSubscriptionsForUser = (database: AppDatabase, userId: number, sessionHash?: string, now = new Date()) => database
  .prepare(`
    SELECT push.endpoint, push.p256dh, push.auth, push.device_label AS deviceLabel, push.user_agent AS userAgent,
           session.expires_at AS sessionExpiresAt
    FROM push_subscriptions AS push LEFT JOIN sessions AS session ON session.token_hash = push.session_hash
    WHERE push.user_id = @userId AND (@sessionHash IS NULL OR push.session_hash = @sessionHash)
      AND ${ACTIVE_PUSH_DEVICE}
    ORDER BY push.id ASC
  `)
  .all({ userId, sessionHash: sessionHash ?? null, now: now.toISOString() }) as Array<{
    endpoint: string
    p256dh: string
    auth: string
    deviceLabel: string
    userAgent: string | null
    sessionExpiresAt: string | null
  }>
