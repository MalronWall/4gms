import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { createDatabase } from '../src/backend/lib/database.js'
import {
  getOtherSyncScopeValue,
  getOtherSyncSettings,
  isOtherSyncScheduleDue,
  normalizeOtherSyncSchedule,
  normalizeOtherSyncScopeValue,
  setOtherSyncSchedule,
  setOtherSyncScopeValue
} from '../src/backend/services/maintenanceSettings.js'
import { ApiError, apiRequest, getApiErrorMessage, setApiAdminDebugMode } from '../src/frontend/api.js'

describe('maintenance settings and readable errors', () => {
  it('lists every server-side automatic data refresh and stores calendar or CRON schedules', () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-other-syncs-'))
    const database = createDatabase(dataDir)

    try {
      expect(getOtherSyncSettings(database)).toMatchObject([
        {
          key: 'planningToday',
          schedule: { unit: 'minutes', every: 10 },
          scope: { kind: 'pastDays', unit: 'days', value: 0, defaultValue: 0, min: 0, max: 30 }
        },
        {
          key: 'planning',
          schedule: { unit: 'minutes', every: 30 },
          scope: { kind: 'calendarWeeks', unit: 'weeks', value: 3, defaultValue: 3, min: 1, max: 4 }
        },
        {
          key: 'stats',
          schedule: { unit: 'minutes', every: 30 },
          scope: { kind: 'pastDays', unit: 'days', value: 14, defaultValue: 14, min: 14, max: 92 }
        },
        { key: 'gmMembers', schedule: { unit: 'days', every: 1, time: '06:00' }, scope: null },
        { key: 'availabilityCatalog', schedule: { unit: 'weeks', every: 1, weekday: 'mon', time: '06:00' }, scope: null }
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

      setOtherSyncScopeValue(database, 'planningToday', 4)
      setOtherSyncScopeValue(database, 'planning', 2)
      setOtherSyncScopeValue(database, 'stats', 14)

      expect(getOtherSyncScopeValue(database, 'planningToday')).toBe(4)
      expect(getOtherSyncScopeValue(database, 'planning')).toBe(2)
      expect(getOtherSyncSettings(database).find(item => item.key === 'stats')).toMatchObject({
        description: 'Réactualise la journée civile en cours et les 14 journées précédentes, de 00:00 à 00:00, même après un changement de mois.',
        scope: { value: 14 }
      })
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('rejects invalid synchronization ranges without replacing the persisted value', () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-other-sync-scope-'))
    const database = createDatabase(dataDir)

    try {
      setOtherSyncScopeValue(database, 'stats', 21)

      expect(() => normalizeOtherSyncScopeValue('stats', 13)).toThrow('compris entre 14 et 92')
      expect(() => setOtherSyncScopeValue(database, 'stats', 93)).toThrow('compris entre 14 et 92')
      expect(() => setOtherSyncScopeValue(database, 'planning', 1.5)).toThrow('compris entre 1 et 4')
      expect(() => setOtherSyncScopeValue(database, 'gmMembers', 7)).toThrow('ne possède pas de durée configurable')
      expect(getOtherSyncScopeValue(database, 'stats')).toBe(21)
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('exposes one editable range and one forced-refresh action inside each synchronization row', () => {
    const admin = readFileSync(path.resolve('src/frontend/views/AdminView.vue'), 'utf8')
    const styles = readFileSync(path.resolve('src/frontend/styles.css'), 'utf8')

    expect(admin).toContain('v-model.number="setting.scope.value"')
    expect(admin).toContain(':min="setting.scope.min"')
    expect(admin).toContain(':max="setting.scope.max"')
    expect(admin).toContain("`/api/admin/settings/other-syncs/${setting.key}/force`")
    expect(admin).toContain("'Forcer actualisation'")
    expect(admin).toContain('body: JSON.stringify({ scopeValue: setting.scope?.value ?? null })')
    expect(styles).toContain('.admin-other-sync-force {')
    expect(styles).toMatch(/@media \(max-width: 760px\)[\s\S]*?\.admin-other-sync-force-button \{[\s\S]*?width: 100%;/)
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

  it('catches up calendar schedules after their exact minute was missed', () => {
    const daily = {
      unit: 'days' as const,
      every: 1,
      dayOfMonth: 15,
      weekday: 'mon' as const,
      time: '06:00',
      cron: '0 6 * * *'
    }
    const weekly = { ...daily, unit: 'weeks' as const }
    const monthly = { ...daily, unit: 'months' as const }

    expect(isOtherSyncScheduleDue(daily, '2026-08-12T04:00:00.000Z', new Date('2026-08-13T04:01:00.000Z'), 'Europe/Paris')).toBe(true)
    expect(isOtherSyncScheduleDue(weekly, '2026-08-10T04:00:00.000Z', new Date('2026-08-18T07:00:00.000Z'), 'Europe/Paris')).toBe(true)
    expect(isOtherSyncScheduleDue(monthly, '2026-07-15T04:00:00.000Z', new Date('2026-08-16T07:00:00.000Z'), 'Europe/Paris')).toBe(true)
    expect(isOtherSyncScheduleDue(daily, '2026-08-12T04:00:00.000Z', new Date('2026-08-13T03:59:00.000Z'), 'Europe/Paris')).toBe(false)
  })

  it.each([
    '0 6 L * *',
    '0 6 1W * *',
    '0 6 * * 1#2',
    '0 6 * * fri-mon',
    '0 6 * january *',
    '0 6 * * monday'
  ])('rejects CRON syntax that the runtime matcher cannot execute safely: %s', expression => {
    expect(() => normalizeOtherSyncSchedule({
      unit: 'cron',
      every: 1,
      dayOfMonth: 1,
      weekday: 'mon',
      time: '06:00',
      cron: expression
    })).toThrow(/non prise en charge/)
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

  it('adds sanitized developer details only for administrator accounts', () => {
    const error = new ApiError(403, 'Action refusée (code HTTP 403)', {}, 'PUT /api/admin/users/7 — dernier administrateur')

    setApiAdminDebugMode(false)
    expect(getApiErrorMessage(error, 'Erreur')).toBe('Action refusée (code HTTP 403)')

    setApiAdminDebugMode(true)
    expect(getApiErrorMessage(error, 'Erreur')).toBe('Action refusée (code HTTP 403)\nDétail développeur : PUT /api/admin/users/7 — dernier administrateur')
    setApiAdminDebugMode(false)
  })
})
