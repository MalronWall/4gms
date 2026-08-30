import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { createDatabase } from '../src/backend/lib/database.js'
import {
  getOtherSyncLastRunAt,
  getOtherSyncSchedule,
  getOtherSyncSettings,
  isOtherSyncScheduleDue,
  setOtherSyncLastRunAt,
  setOtherSyncSchedule
} from '../src/backend/services/maintenanceSettings.js'
import {
  getCurrentOperationalPlanningWindow,
  isPlanningItemInsideOperationalWindow
} from '../src/backend/services/planningWindow.js'

const read = (file: string) => readFileSync(file, 'utf8')

describe('v108 planning refresh separation', () => {
  it('keeps failed queued synchronizations handled so an upstream error cannot terminate the backend', () => {
    const service = read('src/backend/services/planningSyncService.ts')

    expect(service).toContain('const tracked = task.then(')
    expect(service).toContain('() => clearTrackedQueue(),')
    expect(service).toContain('() => clearTrackedQueue()')
    expect(service).not.toContain('const tracked = task.finally(')
  })

  it('uses ten minutes for the operational day and thirty minutes for the multi-week cache by default', () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-v108-sync-'))
    const database = createDatabase(dataDir)

    try {
      const settings = getOtherSyncSettings(database)
      expect(settings.slice(0, 2).map(setting => [setting.key, setting.schedule.unit, setting.schedule.every])).toEqual([
        ['planningToday', 'minutes', 10],
        ['planning', 'minutes', 30]
      ])

      setOtherSyncSchedule(database, 'planningToday', {
        unit: 'minutes',
        every: 15,
        dayOfMonth: 1,
        weekday: 'mon',
        time: '06:00',
        cron: '*/15 * * * *'
      })
      const planningTodaySchedule = getOtherSyncSchedule(database, 'planningToday')
      expect(planningTodaySchedule.every).toBe(15)
      expect(isOtherSyncScheduleDue(planningTodaySchedule, '2026-08-14T10:00:00.000Z', new Date('2026-08-14T10:14:00.000Z'), 'Europe/Paris')).toBe(false)
      expect(isOtherSyncScheduleDue(planningTodaySchedule, '2026-08-14T10:00:00.000Z', new Date('2026-08-14T10:15:00.000Z'), 'Europe/Paris')).toBe(true)

      setOtherSyncLastRunAt(database, 'planningToday', 7, '2026-08-14T10:15:00.000Z')
      expect(getOtherSyncLastRunAt(database, 'planningToday', 7)).toBe('2026-08-14T10:15:00.000Z')
      expect(getOtherSyncLastRunAt(database, 'planningToday', 8)).toBeNull()
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('keeps the operational day on the previous date before 06:00 and includes after-midnight sessions', () => {
    const beforeSix = getCurrentOperationalPlanningWindow(new Date('2026-08-14T03:30:00.000Z'), 'Europe/Paris')
    expect(beforeSix.start).toBe('2026-08-13T06:00:00')
    expect(beforeSix.end).toBe('2026-08-14T06:00:00')
    expect(isPlanningItemInsideOperationalWindow('2026-08-14 02:30:00', beforeSix)).toBe(true)
    expect(isPlanningItemInsideOperationalWindow('2026-08-14 06:00:00', beforeSix)).toBe(false)
  })
})

describe('v108 administrator logs', () => {
  it('keeps searchable dynamic categories, remembered page size and API action logging wired in the UI/backend', () => {
    const admin = read('src/frontend/views/AdminView.vue')
    const app = read('src/backend/app.ts')
    const gmSync = read('src/backend/jobs/gmSync.ts')

    expect(admin).toContain("4gms-admin-log-page-size")
    expect(admin).toContain('visibleLogCategories')
    expect(admin).toContain('log-pagination')
    expect(admin).toContain('pageSize: String(logPageSize.value)')
    expect(app).toContain("'api-request'")
    expect(app).toContain("!['GET', 'HEAD', 'OPTIONS'].includes(method)")
    expect(app).toContain('getRequestLocationId(request)')
    expect(app).toContain('...(locationId ? { locationId } : {})')
    expect(gmSync).toContain("'gm-sync'")
  })
})
