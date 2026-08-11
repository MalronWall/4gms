import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createDatabase } from '../src/backend/lib/database.js'

let directory: string | null = null

afterEach(() => {
  if (directory) {
    rmSync(directory, { recursive: true, force: true })
    directory = null
  }
})

describe('Stats cache migrations', () => {
  it('records the latest Stats parser refresh migration', () => {
    directory = mkdtempSync(path.join(tmpdir(), '4gms-stats-migration-'))
    const database = createDatabase(directory)
    const migration = database.prepare("SELECT value FROM app_settings WHERE key = 'migration_stats_sync_v5'").get() as { value: string } | undefined

    expect(migration?.value).toBe('done')
    database.close()
  })
})
