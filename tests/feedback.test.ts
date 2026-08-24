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
      const adminNoteId = createUserFeedback(database, userId, 'Note admin', 'in_progress')

      expect(listFeedback(database)).toHaveLength(3)
      expect(countOpenFeedback(database)).toBe(3)
      expect(listFeedback(database).map(entry => entry.email)).toEqual(['gm@example.com', 'gm@example.com', 'gm@example.com'])
      expect(listFeedback(database).find(entry => entry.id === firstId)?.status).toBe('pending')
      expect(listFeedback(database).find(entry => entry.id === adminNoteId)?.status).toBe('in_progress')
      expect(setFeedbackStatus(database, firstId, 'in_progress')).toMatchObject({ id: firstId, status: 'in_progress' })
      expect(setFeedbackStatus(database, firstId, 'resolved')).toMatchObject({ id: firstId, status: 'resolved' })
      expect(countOpenFeedback(database)).toBe(2)
      expect(deleteFeedback(database, secondId)).toBe(true)
      expect(listFeedback(database)).toHaveLength(2)
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('migrates every legacy feedback status without losing existing entries', () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-feedback-migration-'))
    let database = createDatabase(dataDir)

    try {
      const userId = createUser(database, 'legacy-feedback@example.com', 'hash', false)
      const now = '2026-08-24T18:00:00.000Z'
      const insert = database.prepare(`
        INSERT INTO user_feedback (user_id, message, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?)
      `)

      insert.run(userId, 'Nouveau', 'pending', now, now)
      insert.run(userId, 'À traiter', 'todo', now, now)
      insert.run(userId, 'Traité', 'done', now, now)
      database.prepare("DELETE FROM app_settings WHERE key = 'migration_feedback_status_v2'").run()
      database.close()

      database = createDatabase(dataDir)
      expect(database.prepare('SELECT message, status FROM user_feedback ORDER BY id').all()).toEqual([
        { message: 'Nouveau', status: 'pending' },
        { message: 'À traiter', status: 'in_progress' },
        { message: 'Traité', status: 'resolved' }
      ])
      expect(countOpenFeedback(database)).toBe(2)
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })
})
