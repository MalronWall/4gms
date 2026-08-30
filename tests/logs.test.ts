import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createDatabase, insertLocation } from '../src/backend/lib/database.js'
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
      const locationId = insertLocation(database, { label: 'Escape Journalisé', baseUrl: 'https://logs.4escape.io' })
      logs.write('error', 'planning', 'Planning test failure', { locationId })
      const archive = await logs.exportZip()

      expect(logs.getRetentionSetting()).toEqual({ value: 7, unit: 'days' })
      expect(getLogRetentionMilliseconds({ value: 90, unit: 'minutes' })).toBe(90 * 60 * 1000)
      expect(archive.subarray(0, 2).toString()).toBe('PK')
      const dailyText = readFileSync(path.join(dataDir, 'logs', `${new Date().toISOString().slice(0, 10)}.txt`), 'utf8')
      expect(dailyText).toContain('Planning test failure')
      expect(dailyText).toContain('"escapeName":"Escape Journalisé"')
      expect(() => normalizeLogRetention(8, 'days')).toThrow(/7 jours/)
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })
  it('paginates logs, searches title/message text and exposes existing categories', () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-logs-pagination-'))
    const database = createDatabase(dataDir)
    const logs = new LogService(dataDir, database)

    try {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2026-08-14T10:00:00.000Z'))
      for (let index = 0; index < 25; index += 1) {
        logs.write('info', index % 2 === 0 ? 'planning-sync' : 'stats-sync', `Entrée ${index}`)
      }

      const firstPage = logs.query({ page: 1, pageSize: 20 })
      expect(firstPage.entries).toHaveLength(20)
      expect(firstPage.total).toBe(25)
      expect(firstPage.totalPages).toBe(2)
      expect(firstPage.categories).toEqual(['planning-sync', 'stats-sync'])

      const secondPage = logs.query({ page: 2, pageSize: 20 })
      expect(secondPage.entries).toHaveLength(5)
      expect(secondPage.page).toBe(2)

      const filtered = logs.query({ search: 'stats-sync', page: 1, pageSize: 20 })
      expect(filtered.total).toBe(12)
      expect(filtered.entries.every(entry => entry.category === 'stats-sync')).toBe(true)

      const messageFiltered = logs.query({ search: 'Entrée 24', page: 1, pageSize: 20 })
      expect(messageFiltered.total).toBe(1)
      expect(messageFiltered.entries[0]?.message).toBe('Entrée 24')

      const clamped = logs.query({ page: 99, pageSize: 20 })
      expect(clamped.page).toBe(2)
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

})
