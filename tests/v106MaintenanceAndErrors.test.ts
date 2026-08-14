import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { createDatabase } from '../src/backend/lib/database.js'
import {
  getOtherSyncSettings,
  isOtherSyncScheduleDue,
  setOtherSyncSchedule
} from '../src/backend/services/maintenanceSettings.js'
import { ApiError, apiRequest, getApiErrorMessage } from '../src/frontend/api.js'

describe('maintenance settings and readable errors', () => {
  it('lists every server-side automatic data refresh and stores calendar or CRON schedules', () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-other-syncs-'))
    const database = createDatabase(dataDir)

    try {
      expect(getOtherSyncSettings(database)).toMatchObject([
        { key: 'planningToday', schedule: { unit: 'minutes', every: 10 } },
        { key: 'planning', schedule: { unit: 'minutes', every: 30 } },
        { key: 'stats', schedule: { unit: 'minutes', every: 30 } },
        { key: 'gmMembers', schedule: { unit: 'days', every: 1, time: '06:00' } },
        { key: 'availabilityCatalog', schedule: { unit: 'weeks', every: 1, weekday: 'mon', time: '06:00' } }
      ])

      setOtherSyncSchedule(database, 'availabilityCatalog', {
        unit: 'cron',
        every: 1,
        dayOfMonth: 1,
        weekday: 'mon',
        time: '06:00',
        cron: '15 7 * * 2'
      })

      expect(getOtherSyncSettings(database).find(item => item.key === 'availabilityCatalog')?.schedule).toMatchObject({
        unit: 'cron',
        cron: '15 7 * * 2'
      })


      setOtherSyncSchedule(database, 'planning', {
        unit: 'hours',
        every: 2,
        dayOfMonth: 1,
        weekday: 'mon',
        time: '06:00',
        cron: '0 */2 * * *'
      })

      expect(getOtherSyncSettings(database).find(item => item.key === 'planning')?.schedule).toMatchObject({
        unit: 'hours',
        every: 2
      })
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('evaluates daily, weekly and CRON schedules in the configured timezone', () => {
    const daily = {
      unit: 'days' as const,
      every: 1,
      dayOfMonth: 1,
      weekday: 'mon' as const,
      time: '06:00',
      cron: '0 6 * * *'
    }
    const weekly = { ...daily, unit: 'weeks' as const, weekday: 'mon' as const }
    const cronSchedule = { ...daily, unit: 'cron' as const, cron: '30 16 * * 4' }

    expect(isOtherSyncScheduleDue(daily, '2026-08-12T04:00:00.000Z', new Date('2026-08-13T04:00:00.000Z'), 'Europe/Paris')).toBe(true)
    expect(isOtherSyncScheduleDue(weekly, '2026-08-10T04:00:00.000Z', new Date('2026-08-17T04:00:00.000Z'), 'Europe/Paris')).toBe(true)
    expect(isOtherSyncScheduleDue(cronSchedule, null, new Date('2026-08-13T14:30:00.000Z'), 'Europe/Paris')).toBe(true)
    expect(isOtherSyncScheduleDue(cronSchedule, null, new Date('2026-08-13T14:31:00.000Z'), 'Europe/Paris')).toBe(false)
  })

  it('keeps API errors in French and always includes the HTTP code', async () => {
    expect(getApiErrorMessage(new Error('Failed to fetch'), 'Erreur')).toBe('4GMs n’arrive pas à communiquer correctement avec le service distant\nVeuillez utiliser 4escape en attendant ! (code HTTP 503)')
    expect(getApiErrorMessage(new Error('4escape a répondu HTTP 403 sur /login'), 'Erreur')).toContain('code HTTP 403')
    expect(getApiErrorMessage(new ApiError(403, 'Tu n’as pas les droits nécessaires (code HTTP 403)'), 'Erreur')).toContain('code HTTP 403')

    const originalFetch = globalThis.fetch
    globalThis.fetch = async () => { throw new TypeError('Failed to fetch') }

    try {
      await expect(apiRequest('/api/offline')).rejects.toMatchObject({
        status: 503,
        message: '4GMs n’arrive pas à communiquer correctement avec le service distant\nVeuillez utiliser 4escape en attendant ! (code HTTP 503)'
      })
    } finally {
      globalThis.fetch = originalFetch
    }
  })
})
