import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createDatabase,
  findLocationById,
  insertLocation,
  replaceLocationPremises
} from '../src/backend/lib/database.js'

const directories: string[] = []

afterEach(() => {
  while (directories.length) {
    const directory = directories.pop()

    if (directory) {
      rmSync(directory, { recursive: true, force: true })
    }
  }
})

describe('4escape premises storage', () => {
  it('stores several premises under a single configured platform', () => {
    const dataDir = mkdtempSync(path.join(tmpdir(), '4gms-premises-'))
    directories.push(dataDir)
    const database = createDatabase(dataDir)
    const locationId = insertLocation(database, {
      label: 'The Hostel',
      baseUrl: 'https://thehostel.4escape.io'
    })

    replaceLocationPremises(database, locationId, [
      { id: 'premise-a', name: 'Bordeaux Lac' },
      { id: 'premise-b', name: 'Bordeaux Centre' }
    ])

    expect(findLocationById(database, locationId)?.premises).toEqual([
      { id: 'premise-b', name: 'Bordeaux Centre' },
      { id: 'premise-a', name: 'Bordeaux Lac' }
    ])

    database.close()
  })
})
