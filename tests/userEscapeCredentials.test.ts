import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  createDatabase,
  createUser,
  getUserLocationVerifiedAt,
  hasUserEscapeCredentials,
  insertLocation,
  markUserLocationVerified,
  mergeGmMembers
} from '../src/backend/lib/database.js'
import {
  clearUserEscapeCredentials,
  readUserEscapeCredentials,
  saveUserEscapeCredentials
} from '../src/backend/services/userEscapeCredentialService.js'

describe('personal 4escape credentials', () => {
  it('stores them only on explicit opt-in and keeps affiliation separate', () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-user-4escape-'))
    const database = createDatabase(dataDir)
    const encryptionKey = randomBytes(32)

    try {
      const userId = createUser(database, 'gm@example.com', 'hash', false)
      const locationId = insertLocation(database, { label: 'Escape', baseUrl: 'https://escape.4escape.io' })
      mergeGmMembers(database, locationId, [{ externalId: 'gm-123', name: 'GM Test' }])
      markUserLocationVerified(database, userId, locationId, 'gm-123')

      expect(getUserLocationVerifiedAt(database, userId, locationId)).toBeTruthy()
      expect(hasUserEscapeCredentials(database, userId, locationId)).toBe(false)

      saveUserEscapeCredentials(database, encryptionKey, userId, locationId, {
        username: 'gm.test',
        password: 'dedicated-password'
      })

      expect(hasUserEscapeCredentials(database, userId, locationId)).toBe(true)
      expect(readUserEscapeCredentials(database, encryptionKey, userId, locationId)).toEqual({
        username: 'gm.test',
        password: 'dedicated-password'
      })

      clearUserEscapeCredentials(database, userId, locationId)
      expect(hasUserEscapeCredentials(database, userId, locationId)).toBe(false)
      expect(getUserLocationVerifiedAt(database, userId, locationId)).toBeTruthy()
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })
})
