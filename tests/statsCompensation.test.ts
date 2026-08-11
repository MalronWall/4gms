import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  createDatabase,
  getUserStatsNetPercent,
  insertLocation,
  listEscapeRooms,
  listUserStatsRoomRates,
  mergeEscapeRooms,
  setUserStatsNetPercent,
  setUserStatsRoomRates
} from '../src/backend/lib/database.js'

describe('Stats compensation settings', () => {
  it('stores all known rooms, per-room rates and the user net percentage', () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-stats-compensation-'))
    const database = createDatabase(dataDir)

    try {
      const locationId = insertLocation(database, { label: 'Escape', baseUrl: 'https://pay.4escape.io' })
      database.prepare('INSERT INTO users (email, password_hash, is_admin, created_at, updated_at) VALUES (?, ?, 0, ?, ?)')
        .run('gm@example.com', 'hash', new Date().toISOString(), new Date().toISOString())
      const user = database.prepare('SELECT id FROM users WHERE email = ?').get('gm@example.com') as { id: number }

      mergeEscapeRooms(database, locationId, [
        { externalId: 'room-a', name: 'Salle A' },
        { externalId: 'room-b', name: 'Salle B' }
      ])
      setUserStatsNetPercent(database, user.id, 78.6)
      setUserStatsRoomRates(database, user.id, locationId, [
        { roomId: 'room-a', rateCents: 2500 }
      ])

      expect(listEscapeRooms(database, locationId)).toHaveLength(2)

      mergeEscapeRooms(database, locationId, [
        { externalId: 'room-a', name: 'Salle A' }
      ])

      expect(listEscapeRooms(database, locationId)).toEqual([
        { externalId: 'room-a', name: 'Salle A' }
      ])
      expect(getUserStatsNetPercent(database, user.id)).toBe(78.6)
      expect(listUserStatsRoomRates(database, user.id, locationId)).toEqual([
        { roomId: 'room-a', rateCents: 2500 }
      ])
    } finally {
      database.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })
})
