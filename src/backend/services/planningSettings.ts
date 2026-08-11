import { getSetting, setSetting, type AppDatabase } from '../lib/database.js'

export const PLANNING_SYNC_INTERVAL_SETTING = 'planning_sync_interval_minutes'
export const DEFAULT_PLANNING_SYNC_INTERVAL_MINUTES = 30
export const PLANNING_SYNC_INTERVAL_SUGGESTIONS = [5, 10, 15, 30, 45, 60, 75, 90]

// Validate a synchronization interval while allowing custom values beyond the suggested list.
export const normalizePlanningSyncInterval = (value: unknown) => {
  const parsed = typeof value === 'number' ? value : Number(value)

  if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < 5 || parsed > 1440) {
    throw new Error('L’intervalle de synchronisation doit être un nombre entier entre 5 et 1440 minutes')
  }

  return parsed
}

// Read the configured planning synchronization interval.
export const getPlanningSyncInterval = (database: AppDatabase) => {
  const stored = getSetting(database, PLANNING_SYNC_INTERVAL_SETTING)

  if (!stored) {
    return DEFAULT_PLANNING_SYNC_INTERVAL_MINUTES
  }

  try {
    return normalizePlanningSyncInterval(stored)
  } catch {
    return DEFAULT_PLANNING_SYNC_INTERVAL_MINUTES
  }
}

// Save the planning synchronization interval.
export const setPlanningSyncInterval = (database: AppDatabase, value: unknown) => {
  const normalized = normalizePlanningSyncInterval(value)
  setSetting(database, PLANNING_SYNC_INTERVAL_SETTING, String(normalized))
  return normalized
}
