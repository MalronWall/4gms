import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDatabase } from '../src/backend/lib/database.js'
import {
  getLogRetentionMilliseconds,
  LogService,
  normalizeLogRetention
} from '../src/backend/services/logService.js'

describe('application logs', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('uses one hour by default, filters levels and removes expired entries', () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-logs-'))
    const database = createDatabase(dataDir)
    const logs = new LogService(dataDir, database)

    try {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-08-10T10:00:00.000Z'))
      logs.write('info', 'test', 'Old info entry')

      vi.setSystemTime(new Date('2026-08-10T10:30:00.000Z'))
      logs.write('ok', 'test', 'Recent ok entry')

      vi.setSystemTime(new Date('2026-08-10T11:15:00.000Z'))
      expect(logs.getRetentionSetting()).toEqual({ value: 1, unit: 'hours' })
      expect(logs.list()).toEqual([
        expect.objectContaining({ level: 'ok', message: 'Recent ok entry' })
      ])
      expect(logs.list(['error'])).toEqual([])
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('names daily text files using the application timezone', () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-logs-timezone-'))
    const database = createDatabase(dataDir)
    const logs = new LogService(dataDir, database, 'Europe/Paris')

    try {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-08-10T22:30:00.000Z'))
      logs.write('info', 'test', 'Local day test')

      expect(readFileSync(path.join(dataDir, 'logs', '2026-08-11.txt'), 'utf8')).toContain('Local day test')
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('supports minutes, hours and days while rejecting retention beyond seven days', async () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-logs-export-'))
    const database = createDatabase(dataDir)
    const logs = new LogService(dataDir, database)

    try {
      logs.setRetention(7, 'days')
      logs.write('error', 'planning', 'Planning test failure', { locationId: 1 })
      const archive = await logs.exportZip()

      expect(logs.getRetentionSetting()).toEqual({ value: 7, unit: 'days' })
      expect(getLogRetentionMilliseconds({ value: 90, unit: 'minutes' })).toBe(90 * 60 * 1000)
      expect(archive.subarray(0, 2).toString()).toBe('PK')
      const dailyText = readFileSync(path.join(dataDir, 'logs', `${new Date().toISOString().slice(0, 10)}.txt`), 'utf8')
      expect(dailyText).toContain('Planning test failure')
      expect(() => normalizeLogRetention(8, 'days')).toThrow(/7 jours/)
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })
})
