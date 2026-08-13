import { getSetting, setSetting, type AppDatabase } from '../lib/database.js'

export type OtherSyncKey = 'gmMembers' | 'availabilityCatalog'

export interface OtherSyncSetting {
  key: OtherSyncKey
  label: string
  description: string
  intervalMinutes: number
  defaultIntervalMinutes: number
  defaultSchedule: string
}

const GM_SYNC_INTERVAL_SETTING = 'gm_sync_interval_minutes'
const AVAILABILITY_CATALOG_SYNC_INTERVAL_SETTING = 'availability_catalog_sync_interval_minutes'
export const DEFAULT_GM_SYNC_INTERVAL_MINUTES = 24 * 60
export const DEFAULT_AVAILABILITY_CATALOG_SYNC_INTERVAL_MINUTES = 7 * 24 * 60
export const OTHER_SYNC_INTERVAL_SUGGESTIONS = [60, 180, 360, 720, 1440, 2880, 4320, 10080]

const SETTING_BY_KEY: Record<OtherSyncKey, { settingKey: string; defaultIntervalMinutes: number }> = {
  gmMembers: {
    settingKey: GM_SYNC_INTERVAL_SETTING,
    defaultIntervalMinutes: DEFAULT_GM_SYNC_INTERVAL_MINUTES
  },
  availabilityCatalog: {
    settingKey: AVAILABILITY_CATALOG_SYNC_INTERVAL_SETTING,
    defaultIntervalMinutes: DEFAULT_AVAILABILITY_CATALOG_SYNC_INTERVAL_MINUTES
  }
}

// Validate an administrator-defined maintenance synchronization interval.
export const normalizeOtherSyncInterval = (value: unknown) => {
  const parsed = typeof value === 'number' ? value : Number(value)

  if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < 60 || parsed > 43_200) {
    throw new Error('L’intervalle doit être un nombre entier entre 60 et 43200 minutes')
  }

  return parsed
}

// Read one automatic maintenance interval with its stable default.
export const getOtherSyncInterval = (database: AppDatabase, key: OtherSyncKey) => {
  const definition = SETTING_BY_KEY[key]
  const stored = getSetting(database, definition.settingKey)

  if (!stored) {
    return definition.defaultIntervalMinutes
  }

  try {
    return normalizeOtherSyncInterval(stored)
  } catch {
    return definition.defaultIntervalMinutes
  }
}

// Persist one automatic maintenance interval.
export const setOtherSyncInterval = (database: AppDatabase, key: OtherSyncKey, value: unknown) => {
  const intervalMinutes = normalizeOtherSyncInterval(value)
  setSetting(database, SETTING_BY_KEY[key].settingKey, String(intervalMinutes))
  return intervalMinutes
}

// Return every background refresh other than Planning and Stats for administrator customization.
export const getOtherSyncSettings = (database: AppDatabase): OtherSyncSetting[] => [
  {
    key: 'gmMembers',
    label: 'Game Masters',
    description: 'Actualise la liste des Game Masters connue pour chaque établissement.',
    intervalMinutes: getOtherSyncInterval(database, 'gmMembers'),
    defaultIntervalMinutes: DEFAULT_GM_SYNC_INTERVAL_MINUTES,
    defaultSchedule: 'Par défaut : tous les jours à 06:00.'
  },
  {
    key: 'availabilityCatalog',
    label: 'Tâches et types de disponibilité',
    description: 'Actualise les choix proposés dans l’action « Disponibilités » du planning.',
    intervalMinutes: getOtherSyncInterval(database, 'availabilityCatalog'),
    defaultIntervalMinutes: DEFAULT_AVAILABILITY_CATALOG_SYNC_INTERVAL_MINUTES,
    defaultSchedule: 'Par défaut : chaque lundi à 06:00.'
  }
]
