import { getSetting, setSetting, type AppDatabase } from '../lib/database.js'
import { PLANNING_SYNC_INTERVAL_SUGGESTIONS, normalizePlanningSyncInterval } from './planningSettings.js'

export const STATS_SYNC_INTERVAL_SETTING = 'stats_sync_interval_minutes'
export const DEFAULT_STATS_SYNC_INTERVAL_MINUTES = 30
export const STATS_SYNC_INTERVAL_SUGGESTIONS = PLANNING_SYNC_INTERVAL_SUGGESTIONS

// Read the configured Stats refresh interval independently from planning synchronization.
export const getStatsSyncInterval = (database: AppDatabase) => {
  const stored = getSetting(database, STATS_SYNC_INTERVAL_SETTING)

  if (!stored) {
    return DEFAULT_STATS_SYNC_INTERVAL_MINUTES
  }

  try {
    return normalizePlanningSyncInterval(stored)
  } catch {
    return DEFAULT_STATS_SYNC_INTERVAL_MINUTES
  }
}

// Persist the Stats refresh interval while keeping the same flexible bounds as planning sync.
export const setStatsSyncInterval = (database: AppDatabase, value: unknown) => {
  const normalized = normalizePlanningSyncInterval(value)
  setSetting(database, STATS_SYNC_INTERVAL_SETTING, String(normalized))
  return normalized
}
