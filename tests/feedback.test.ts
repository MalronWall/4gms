import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  createDatabase,
  createUser,
  createUserFeedback,
  countFeedbackByStatus,
  countOpenFeedback,
  deleteFeedback,
  listFeedback,
  listFeedbackPage,
  listFeedbackUsers,
  setFeedbackStatus,
  updateFeedback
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
      expect(listFeedback(database).map(entry => entry.userId)).toEqual([userId, userId, userId])
      expect(listFeedback(database).find(entry => entry.id === firstId)?.status).toBe('pending')
      expect(listFeedback(database).find(entry => entry.id === adminNoteId)?.status).toBe('in_progress')
      expect(setFeedbackStatus(database, firstId, 'in_progress')).toMatchObject({ id: firstId, status: 'in_progress' })
      expect(setFeedbackStatus(database, firstId, 'to_check')).toMatchObject({ id: firstId, status: 'to_check' })
      expect(setFeedbackStatus(database, firstId, 'resolved')).toMatchObject({ id: firstId, status: 'resolved' })
      expect(countOpenFeedback(database)).toBe(2)
      expect(deleteFeedback(database, secondId)).toBe(true)
      expect(listFeedback(database)).toHaveLength(2)
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('stores optional titles and pages feedback by user, status and date order', () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-feedback-page-'))
    const database = createDatabase(dataDir)

    try {
      const firstUserId = createUser(database, 'alpha@example.com', 'hash', false)
      const secondUserId = createUser(database, 'beta@example.com', 'hash', false)
      const oldestId = createUserFeedback(database, firstUserId, 'Ancien message', 'backlog', 'Ancien titre')
      const newestId = createUserFeedback(database, firstUserId, 'Nouveau message', 'backlog')
      createUserFeedback(database, firstUserId, 'Résolu', 'resolved', 'Déjà traité')
      createUserFeedback(database, secondUserId, 'Autre utilisateur', 'backlog', 'Autre titre')

      database.prepare('UPDATE user_feedback SET created_at = ? WHERE id = ?').run('2026-08-01T08:00:00.000Z', oldestId)
      database.prepare('UPDATE user_feedback SET created_at = ? WHERE id = ?').run('2026-08-02T08:00:00.000Z', newestId)

      expect(listFeedback(database).find(entry => entry.id === oldestId)).toMatchObject({
        userId: firstUserId,
        title: 'Ancien titre'
      })
      expect(listFeedback(database).find(entry => entry.id === newestId)?.title).toBeNull()
      expect(listFeedbackUsers(database)).toEqual([
        { id: firstUserId, email: 'alpha@example.com' },
        { id: secondUserId, email: 'beta@example.com' }
      ])

      const firstPage = listFeedbackPage(database, {
        userId: firstUserId,
        status: 'backlog',
        sort: 'asc',
        page: 1,
        pageSize: 1
      })
      expect(firstPage).toMatchObject({ page: 1, pageSize: 1, total: 2, totalPages: 2 })
      expect(firstPage.entries.map(entry => entry.id)).toEqual([oldestId])

      const secondPage = listFeedbackPage(database, {
        userId: firstUserId,
        status: 'backlog',
        sort: 'asc',
        page: 2,
        pageSize: 1
      })
      expect(secondPage.entries.map(entry => entry.id)).toEqual([newestId])
      expect(listFeedbackPage(database, { userId: secondUserId }).entries).toHaveLength(1)
      expect(listFeedbackPage(database, { status: 'resolved' }).entries).toHaveLength(1)
      expect(listFeedbackPage(database, { search: 'Nouveau message' }).entries.map(entry => entry.id)).toEqual([newestId])
      expect(listFeedbackPage(database, { search: 'beta@example.com' }).entries).toHaveLength(1)
      expect(countFeedbackByStatus(database, { userId: firstUserId })).toEqual({
        pending: 0,
        backlog: 2,
        to_check: 0,
        in_progress: 0,
        resolved: 1
      })
      expect(countFeedbackByStatus(database, { search: 'beta@example.com' })).toEqual({
        pending: 0,
        backlog: 1,
        to_check: 0,
        in_progress: 0,
        resolved: 0
      })
      expect(updateFeedback(database, newestId, {
        title: 'Titre modifié',
        message: 'Message modifié'
      })).toMatchObject({ id: newestId, title: 'Titre modifié', message: 'Message modifié', status: 'backlog' })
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
