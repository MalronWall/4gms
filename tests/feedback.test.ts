import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  createDatabase,
  createUser,
  createUserFeedback,
  countOpenFeedback,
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
      const adminNoteId = createUserFeedback(database, userId, 'Note admin', 'todo')

      expect(listFeedback(database)).toHaveLength(3)
      expect(countOpenFeedback(database)).toBe(3)
      expect(listFeedback(database).map(entry => entry.email)).toEqual(['gm@example.com', 'gm@example.com', 'gm@example.com'])
      expect(listFeedback(database).find(entry => entry.id === adminNoteId)?.status).toBe('todo')
      expect(setFeedbackStatus(database, firstId, 'todo')).toMatchObject({ id: firstId, status: 'todo' })
      expect(setFeedbackStatus(database, firstId, 'done')).toMatchObject({ id: firstId, status: 'done' })
      expect(countOpenFeedback(database)).toBe(2)
      expect(deleteFeedback(database, secondId)).toBe(true)
      expect(listFeedback(database)).toHaveLength(2)
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })
})
