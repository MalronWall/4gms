import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { createDatabase } from '../src/backend/lib/database.js'
import {
  DEFAULT_AVAILABILITY_CATALOG_SYNC_INTERVAL_MINUTES,
  DEFAULT_GM_SYNC_INTERVAL_MINUTES,
  getOtherSyncSettings,
  setOtherSyncInterval
} from '../src/backend/services/maintenanceSettings.js'
import { ApiError, apiRequest, getApiErrorMessage } from '../src/frontend/api.js'

describe('maintenance settings and readable errors', () => {
  it('lists every server-side automatic data refresh other than Planning and Stats and makes it configurable', () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-other-syncs-'))
    const database = createDatabase(dataDir)

    try {
      expect(getOtherSyncSettings(database)).toMatchObject([
        { key: 'gmMembers', intervalMinutes: DEFAULT_GM_SYNC_INTERVAL_MINUTES },
        { key: 'availabilityCatalog', intervalMinutes: DEFAULT_AVAILABILITY_CATALOG_SYNC_INTERVAL_MINUTES }
      ])

      setOtherSyncInterval(database, 'availabilityCatalog', 2880)
      expect(getOtherSyncSettings(database).find(item => item.key === 'availabilityCatalog')?.intervalMinutes).toBe(2880)
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('keeps API errors in French and always includes the HTTP code', async () => {
    expect(getApiErrorMessage(new Error('Failed to fetch'), 'Erreur')).toBe('Aucune connexion au serveur 4GMs (code HTTP 503)')
    expect(getApiErrorMessage(new Error('4escape a répondu HTTP 403 sur /login'), 'Erreur')).toContain('code HTTP 403')
    expect(getApiErrorMessage(new ApiError(403, 'Tu n’as pas les droits nécessaires (code HTTP 403)'), 'Erreur')).toContain('code HTTP 403')

    const originalFetch = globalThis.fetch
    globalThis.fetch = async () => { throw new TypeError('Failed to fetch') }

    try {
      await expect(apiRequest('/api/offline')).rejects.toMatchObject({
        status: 503,
        message: 'Aucune connexion au serveur 4GMs (code HTTP 503)'
      })
    } finally {
      globalThis.fetch = originalFetch
    }
  })
})
