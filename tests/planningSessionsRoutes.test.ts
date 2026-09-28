import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../src/backend/app.js'
import type { AppConfig } from '../src/backend/config.js'
import { hashSessionToken, SESSION_COOKIE_NAME } from '../src/backend/lib/auth.js'
import {
  addUserLocationAffiliation,
  createDatabase,
  createSession,
  createUser,
  insertLocation,
  markUserLocationVerified,
  replaceGmMembers,
  replaceLocationPremises,
  replacePlanningCache,
  upsertPlanningHistory
} from '../src/backend/lib/database.js'
import { getUnrecordedSessionRange } from '../src/backend/services/bookingSessionService.js'
import { saveUserEscapeCredentials } from '../src/backend/services/userEscapeCredentialService.js'
import type { LogService } from '../src/backend/services/logService.js'
import type { PlanningItem } from '../src/backend/types.js'

const directories: string[] = []
const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch

  while (directories.length) {
    const directory = directories.pop()
    if (directory) rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})

const createFixture = async (isAdmin = false) => {
  const dataDir = mkdtempSync(path.join(tmpdir(), '4gms-planning-sessions-route-'))
  directories.push(dataDir)
  const config: AppConfig = {
    host: '127.0.0.1',
    port: 3000,
    dataDir,
    cookieSecure: false,
    sessionTtlDays: 30,
    timezone: 'Europe/Paris',
    isProduction: false
  }
  const database = createDatabase(dataDir)
  const encryptionKey = Buffer.alloc(32, 44)
  const userId = createUser(database, 'client@example.com', 'hash', isAdmin)
  const token = `planning-session-${isAdmin ? 'admin' : 'client'}-token`
  createSession(database, hashSessionToken(token), userId, '2099-01-01T00:00:00.000Z')
  const locationId = insertLocation(database, { label: 'The Hostel', baseUrl: 'https://mock.4escape.test' })
  addUserLocationAffiliation(database, userId, locationId)
  replaceLocationPremises(database, locationId, [{ id: 'premise-1', name: 'Principal' }])
  replaceGmMembers(database, locationId, [{ externalId: 'gm-client', name: 'Client GM' }])
  markUserLocationVerified(database, userId, locationId, 'gm-client')
  saveUserEscapeCredentials(database, encryptionKey, userId, locationId, {
    username: 'client@example.com',
    password: 'personal-password'
  })
  const planningDay = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
  const item: PlanningItem = {
    id: 'event-1',
    cacheKey: 'event-1',
    start: `${planningDay} 21:35:00`,
    end: `${planningDay} 22:35:00`,
    roomId: 'room-1',
    roomName: 'Le Labyrinthe',
    gmExternalIds: ['gm-client'],
    isBooked: true,
    playerCount: 6,
    teamCount: 1,
    customerName: 'Alizee COENE',
    paymentStatus: 'paid',
    remainingDue: 0,
    amountPaid: 160.25,
    amountTotal: 160.25,
    bookingId: '6a8e25c541c8a552afe09a5d',
    bookingReference: '2026-P6163',
    bookingSource: 'public',
    isSessionRecorded: false,
    sessionStatus: 'finished'
  }
  upsertPlanningHistory(database, locationId, [item])
  const logService = {
    write: vi.fn(),
    cleanup: vi.fn()
  } as unknown as LogService
  const app = await createApp(config, { database, encryptionKey, logger: false, logService })

  return {
    app,
    database,
    item,
    locationId,
    cookie: `${SESSION_COOKIE_NAME}=${token}`,
    logService
  }
}

const encodeMultipart = async (sendThanks = false, includePhoto = true) => {
  const photoBytes = new Uint8Array(200 * 1024)
  photoBytes.set([0xff, 0xd8, 0xff, 0xe0])
  const formData = new FormData()

  if (includePhoto) {
    formData.set('photo', new File([photoBytes], 'session.jpg', { type: 'image/jpeg' }))
  }

  formData.set('missionSucceeded', 'false')
  formData.set('score', '')
  formData.set('timeMinutes', '0')
  formData.set('timeSeconds', '0')
  formData.set('ratingGameMaster', 'true')
  formData.set('videoUrl', '')
  formData.set('sendThanks', String(sendThanks))
  const request = new Request('http://4gms.test', { method: 'POST', body: formData })
  return {
    payload: Buffer.from(await request.arrayBuffer()),
    contentType: request.headers.get('content-type') || ''
  }
}

describe('planning session routes', () => {
  it('loads the local queue and records it with the effective client credentials only', async () => {
    const { app, locationId, cookie } = await createFixture()
    const upstreamPaths: string[] = []
    globalThis.fetch = async (input, init = {}) => {
      const path = new URL(String(input)).pathname
      upstreamPaths.push(`${init.method || 'GET'} ${path}`)
      if (path === '/login' && init.method !== 'POST') return new Response('<form action="/login"><input name="username"><input name="password"></form>')
      if (path === '/login') return new Response('', { status: 302 })
      return Response.json({ success: true })
    }

    try {
      const before = await app.inject({
        method: 'GET',
        url: `/api/planning/locations/${locationId}/unrecorded-sessions`,
        headers: { cookie }
      })
      expect(before.statusCode).toBe(200)
      expect(before.json().items).toEqual([expect.objectContaining({
        bookingId: '6a8e25c541c8a552afe09a5d',
        customerName: 'Alizee COENE',
        isSessionRecorded: false
      })])
      expect(upstreamPaths).toEqual([])

      const encoded = await encodeMultipart()
      const saved = await app.inject({
        method: 'POST',
        url: `/api/planning/locations/${locationId}/bookings/6a8e25c541c8a552afe09a5d/session`,
        headers: { cookie, 'content-type': encoded.contentType },
        payload: encoded.payload
      })
      expect(saved.statusCode).toBe(200)
      expect(saved.json()).toEqual({ success: true, sessionRecorded: true, thanksSent: false })
      expect(upstreamPaths.filter(path => path.startsWith('POST'))).toEqual([
        'POST /login',
        'POST /admin/bookings/6a8e25c541c8a552afe09a5d/icon/0',
        'POST /admin/bookings/6a8e25c541c8a552afe09a5d/session-informations-edit-json'
      ])

      const after = await app.inject({
        method: 'GET',
        url: `/api/planning/locations/${locationId}/unrecorded-sessions`,
        headers: { cookie }
      })
      expect(after.json().items).toEqual([])
    } finally {
      await app.close()
    }
  })

  it('records a completed session sourced only from the fresh Planning cache before Stats catches up', async () => {
    const { app, database, item, locationId, cookie } = await createFixture()
    const currentRange = getUnrecordedSessionRange(new Date(), 'Europe/Paris')
    const currentDay = currentRange.end.slice(0, 10)
    const planningOnly = {
      ...item,
      id: 'event-planning-only',
      cacheKey: 'event-planning-only',
      start: `${currentDay} 00:00:00`,
      end: currentRange.end.replace('T', ' '),
      bookingId: '6a8e25c541c8a552afe09fff',
      customerName: 'Planning Only'
    }
    replacePlanningCache(database, locationId, [planningOnly], {
      start: `${currentDay}T00:00:00`,
      end: `${currentDay}T23:59:59`
    })
    const upstreamPaths: string[] = []
    globalThis.fetch = async (input, init = {}) => {
      const requestPath = new URL(String(input)).pathname
      upstreamPaths.push(`${init.method || 'GET'} ${requestPath}`)
      if (requestPath === '/login' && init.method !== 'POST') return new Response('<form action="/login"><input name="username"><input name="password"></form>')
      if (requestPath === '/login') return new Response('', { status: 302 })
      return Response.json({ success: true })
    }
    try {
      const before = await app.inject({
        method: 'GET',
        url: `/api/planning/locations/${locationId}/unrecorded-sessions`,
        headers: { cookie }
      })
      expect(before.statusCode).toBe(200)
      expect(before.json().items).toEqual(expect.arrayContaining([expect.objectContaining({
        bookingId: planningOnly.bookingId,
        customerName: 'Planning Only'
      })]))

      const encoded = await encodeMultipart(false, false)
      const saved = await app.inject({
        method: 'POST',
        url: `/api/planning/locations/${locationId}/bookings/${planningOnly.bookingId}/session`,
        headers: { cookie, 'content-type': encoded.contentType },
        payload: encoded.payload
      })
      expect(saved.statusCode).toBe(200)
      expect(upstreamPaths.filter(requestPath => requestPath.startsWith('POST'))).toEqual([
        'POST /login',
        `POST /admin/bookings/${planningOnly.bookingId}/session-informations-edit-json`
      ])

      const after = await app.inject({
        method: 'GET',
        url: `/api/planning/locations/${locationId}/unrecorded-sessions`,
        headers: { cookie }
      })
      expect(after.json().items.some((candidate: PlanningItem) => candidate.bookingId === planningOnly.bookingId)).toBe(false)
    } finally {
      await app.close()
    }
  })

  it('records neutral optional values without calling the photo endpoint', async () => {
    const { app, locationId, cookie } = await createFixture()
    const upstreamPaths: string[] = []
    globalThis.fetch = async (input, init = {}) => {
      const path = new URL(String(input)).pathname
      upstreamPaths.push(`${init.method || 'GET'} ${path}`)
      if (path === '/login' && init.method !== 'POST') return new Response('<form action="/login"><input name="username"><input name="password"></form>')
      if (path === '/login') return new Response('', { status: 302 })
      return Response.json({ success: true })
    }
    const encoded = await encodeMultipart(false, false)

    try {
      const response = await app.inject({
        method: 'POST',
        url: `/api/planning/locations/${locationId}/bookings/6a8e25c541c8a552afe09a5d/session`,
        headers: { cookie, 'content-type': encoded.contentType },
        payload: encoded.payload
      })

      expect(response.statusCode).toBe(200)
      expect(response.json()).toEqual({ success: true, sessionRecorded: true, thanksSent: false })
      expect(upstreamPaths.filter(path => path.startsWith('POST'))).toEqual([
        'POST /login',
        'POST /admin/bookings/6a8e25c541c8a552afe09a5d/session-informations-edit-json'
      ])
    } finally {
      await app.close()
    }
  })

  it('rejects an invalid image before any upstream request', async () => {
    const { app, locationId, cookie } = await createFixture()
    globalThis.fetch = vi.fn(async () => {
      throw new Error('No upstream request expected')
    })
    const formData = new FormData()
    formData.set('photo', new File(['fake'], 'fake.jpg', { type: 'image/jpeg' }))
    for (const [key, value] of Object.entries({
      missionSucceeded: 'false', score: '', timeMinutes: '0', timeSeconds: '0', ratingGameMaster: 'true', videoUrl: '', sendThanks: 'false'
    })) formData.set(key, value)
    const request = new Request('http://4gms.test', { method: 'POST', body: formData })

    try {
      const response = await app.inject({
        method: 'POST',
        url: `/api/planning/locations/${locationId}/bookings/6a8e25c541c8a552afe09a5d/session`,
        headers: { cookie, 'content-type': request.headers.get('content-type') || '' },
        payload: Buffer.from(await request.arrayBuffer())
      })
      expect(response.statusCode).toBe(400)
      expect(response.json().message).toContain('JPEG, PNG ou WebP')
      expect(globalThis.fetch).not.toHaveBeenCalled()
    } finally {
      await app.close()
    }
  })

  it('removes a recorded session when only the optional thanks request fails', async () => {
    const { app, locationId, cookie } = await createFixture()
    globalThis.fetch = async (input, init = {}) => {
      const path = new URL(String(input)).pathname
      if (path === '/login' && init.method !== 'POST') return new Response('<form action="/login"><input name="username"><input name="password"></form>')
      if (path === '/login') return new Response('', { status: 302 })
      if (path.endsWith('/trigger-thanks-json')) return new Response('failure', { status: 500 })
      return Response.json({ success: true })
    }
    const encoded = await encodeMultipart(true)

    try {
      const response = await app.inject({
        method: 'POST',
        url: `/api/planning/locations/${locationId}/bookings/6a8e25c541c8a552afe09a5d/session`,
        headers: { cookie, 'content-type': encoded.contentType },
        payload: encoded.payload
      })
      expect(response.statusCode).toBe(424)
      expect(response.json()).toMatchObject({
        sessionRecorded: true,
        step: 'thanks'
      })
      expect(response.json()).not.toHaveProperty('developerMessage')

      const queue = await app.inject({
        method: 'GET',
        url: `/api/planning/locations/${locationId}/unrecorded-sessions`,
        headers: { cookie }
      })
      expect(queue.json().items).toEqual([])
    } finally {
      await app.close()
    }
  })

  it('returns sanitized developer details only to an administrator and logs the failing escape step', async () => {
    const { app, locationId, cookie, logService } = await createFixture(true)
    globalThis.fetch = async (input, init = {}) => {
      const path = new URL(String(input)).pathname
      if (path === '/login' && init.method !== 'POST') return new Response('<form action="/login"><input name="username"><input name="password"></form>')
      if (path === '/login') return new Response('', { status: 302 })
      if (path.endsWith('/icon/0')) return new Response('failure', { status: 500 })
      return Response.json({ success: true })
    }
    const encoded = await encodeMultipart()

    try {
      const response = await app.inject({
        method: 'POST',
        url: `/api/planning/locations/${locationId}/bookings/6a8e25c541c8a552afe09a5d/session`,
        headers: { cookie, 'content-type': encoded.contentType },
        payload: encoded.payload
      })
      expect(response.statusCode).toBe(424)
      expect(response.json().developerMessage).toContain('4escape HTTP 500')
      expect(logService.write).toHaveBeenCalledWith(
        'error',
        'booking-session',
        'Enregistrement de session 4escape impossible',
        expect.objectContaining({
          userId: expect.any(Number),
          locationId,
          bookingId: '6a8e25c541c8a552afe09a5d',
          step: 'photo',
          upstreamStatus: 500,
          sessionRecorded: false
        })
      )
    } finally {
      await app.close()
    }
  })
})
