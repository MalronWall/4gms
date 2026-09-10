import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createDatabase,
  insertLocation,
  listGmMembers,
  replaceGmMembers,
  replaceLocationPremises,
  upsertEncryptedCredentials
} from '../src/backend/lib/database.js'
import { encryptValue } from '../src/backend/lib/encryption.js'
import { syncLocationMembers } from '../src/backend/services/locationService.js'

const originalFetch = globalThis.fetch
const directories: string[] = []

afterEach(() => {
  globalThis.fetch = originalFetch

  while (directories.length > 0) {
    const directory = directories.pop()
    if (directory) rmSync(directory, { recursive: true, force: true })
  }
})

describe('Game Master synchronization safety', () => {
  it('keeps the previous catalog when a successful-looking 4escape page contains no members', async () => {
    const directory = mkdtempSync(path.join(tmpdir(), '4gms-gm-sync-safety-'))
    directories.push(directory)
    const database = createDatabase(directory)
    const encryptionKey = Buffer.alloc(32, 27)
    const locationId = insertLocation(database, {
      label: 'GM Safety Escape',
      baseUrl: 'https://gm-safety.4escape.io'
    })
    const username = encryptValue('admin@example.com', encryptionKey)
    const password = encryptValue('password', encryptionKey)

    replaceLocationPremises(database, locationId, [{ id: 'premise-1', name: 'Main premise' }])
    replaceGmMembers(database, locationId, [{ externalId: 'gm-existing', name: 'Existing GM' }])
    upsertEncryptedCredentials(database, locationId, {
      usernameCiphertext: username.ciphertext,
      usernameIv: username.iv,
      usernameTag: username.tag,
      passwordCiphertext: password.ciphertext,
      passwordIv: password.iv,
      passwordTag: password.tag
    })

    globalThis.fetch = async (input, init = {}) => {
      const url = String(input)

      if (url.endsWith('/login') && init.method === 'POST') return new Response('', { status: 302 })
      if (url.endsWith('/login')) return new Response('<html><body><select name="premise"></select></body></html>')
      if (url.endsWith('/admin/rooms/members')) return new Response('<html><body>No member catalog</body></html>')
      if (url.includes('/admin/planning')) return new Response('<html><body>No planning members</body></html>')
      return new Response('Not found', { status: 404 })
    }

    try {
      await expect(syncLocationMembers(database, encryptionKey, locationId)).rejects.toThrow(/aucun Game Master/)
      expect(listGmMembers(database, locationId)).toEqual([
        { externalId: 'gm-existing', name: 'Existing GM' }
      ])
    } finally {
      database.close()
    }
  })

  it('follows each member profile and persists avatar color plus mobile phone metadata', async () => {
    const directory = mkdtempSync(path.join(tmpdir(), '4gms-gm-profile-sync-'))
    directories.push(directory)
    const database = createDatabase(directory)
    const encryptionKey = Buffer.alloc(32, 28)
    const locationId = insertLocation(database, {
      label: 'GM Profile Escape',
      baseUrl: 'https://gm-profile.4escape.io'
    })
    const username = encryptValue('admin@example.com', encryptionKey)
    const password = encryptValue('password', encryptionKey)

    replaceLocationPremises(database, locationId, [{ id: 'premise-1', name: 'Main premise' }])
    upsertEncryptedCredentials(database, locationId, {
      usernameCiphertext: username.ciphertext,
      usernameIv: username.iv,
      usernameTag: username.tag,
      passwordCiphertext: password.ciphertext,
      passwordIv: password.iv,
      passwordTag: password.tag
    })

    globalThis.fetch = async (input, init = {}) => {
      const url = String(input)

      if (url.endsWith('/login') && init.method === 'POST') return new Response('', { status: 302 })
      if (url.endsWith('/login')) return new Response('<html><body><select name="premise"></select></body></html>')
      if (url.endsWith('/admin/rooms/members')) {
        return new Response('<a href="/admin/organizations/org-1/members/649da18bb5170c680549d995/show">Mathys GIMENEZ</a>')
      }
      if (url.endsWith('/admin/organizations/org-1/members/649da18bb5170c680549d995/show')) {
        return new Response(`
          <img class="avatar" data-color="#14b8a6">
          <input name="phone" value="05 56 00 00 00">
          <input name="phone_mobile" value="07 11 22 33 44">
        `)
      }
      if (url.includes('/admin/planning')) return new Response('<html><body>No planning members</body></html>')
      return new Response('Not found', { status: 404 })
    }

    try {
      await syncLocationMembers(database, encryptionKey, locationId)
      expect(listGmMembers(database, locationId)).toEqual([{
        externalId: '649da18bb5170c680549d995',
        name: 'Mathys GIMENEZ',
        color: '#14B8A6',
        mobilePhone: '+33711223344'
      }])
    } finally {
      database.close()
    }
  })
})
