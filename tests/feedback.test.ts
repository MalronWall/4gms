import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  createDatabase,
  createUser,
  createUserFeedback,
  deleteFeedback,
  listFeedback,
  setFeedbackStatus
} from '../src/backend/lib/database.js'

describe('user feedback', () => {
  it('stores multiple dated messages per user and lets administrators triage or delete them', () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-feedback-'))
    const database = createDatabase(dataDir)

    try {
      const userId = createUser(database, 'gm@example.com', 'hash', false)
      const firstId = createUserFeedback(database, userId, 'Premier retour')
      const secondId = createUserFeedback(database, userId, 'Deuxième retour')

      expect(listFeedback(database)).toHaveLength(2)
      expect(listFeedback(database).map(entry => entry.email)).toEqual(['gm@example.com', 'gm@example.com'])
      expect(setFeedbackStatus(database, firstId, 'todo')).toMatchObject({ id: firstId, status: 'todo' })
      expect(setFeedbackStatus(database, firstId, 'done')).toMatchObject({ id: firstId, status: 'done' })
      expect(deleteFeedback(database, secondId)).toBe(true)
      expect(listFeedback(database)).toHaveLength(1)
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })
})
