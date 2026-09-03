import { afterEach, describe, expect, it } from 'vitest'
import { parseBookingSessionMultipart } from '../src/backend/routes/planningSessions.js'
import { FourEscapeActionError, FourEscapeClient } from '../src/backend/services/fourEscapeClient.js'

const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
})

const encodeFormData = async (formData: FormData) => {
  const request = new Request('http://4gms.test/upload', { method: 'POST', body: formData })
  return {
    body: Buffer.from(await request.arrayBuffer()),
    contentType: request.headers.get('content-type') || ''
  }
}

const createFrontendForm = (photo: File) => {
  const formData = new FormData()
  formData.set('photo', photo)
  formData.set('missionSucceeded', 'true')
  formData.set('score', '4200')
  formData.set('timeMinutes', '54')
  formData.set('timeSeconds', '7')
  formData.set('ratingGameMaster', 'true')
  formData.set('videoUrl', 'https://video.example/session')
  formData.set('sendThanks', 'false')
  return formData
}

describe('booking session multipart validation', () => {
  it('accepts a bounded binary JPEG and returns strict scalar values', async () => {
    const encoded = await encodeFormData(createFrontendForm(new File([
      new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x01])
    ], 'photo équipe.jpg', { type: 'image/jpeg' })))

    await expect(parseBookingSessionMultipart(encoded.body, encoded.contentType)).resolves.toMatchObject({
      photo: {
        bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x01]),
        contentType: 'image/jpeg'
      },
      missionSucceeded: true,
      score: '4200',
      timeMinutes: 54,
      timeSeconds: 7,
      ratingGameMaster: true,
      videoUrl: 'https://video.example/session',
      sendThanks: false
    })
  })

  it('accepts a completely empty optional form with neutral defaults', async () => {
    const encoded = await encodeFormData(new FormData())

    await expect(parseBookingSessionMultipart(encoded.body, encoded.contentType)).resolves.toEqual({
      photo: null,
      missionSucceeded: false,
      score: '',
      timeMinutes: 0,
      timeSeconds: 0,
      ratingGameMaster: true,
      videoUrl: '',
      sendThanks: false
    })
  })

  it('rejects a forged image MIME and invalid seconds before any upstream action', async () => {
    const forged = await encodeFormData(createFrontendForm(new File(['not-an-image'], 'photo.jpg', { type: 'image/jpeg' })))
    await expect(parseBookingSessionMultipart(forged.body, forged.contentType)).rejects.toThrow('JPEG, PNG ou WebP')

    const invalidTimeForm = createFrontendForm(new File([new Uint8Array([0xff, 0xd8, 0xff])], 'photo.jpg', { type: 'image/jpeg' }))
    invalidTimeForm.set('timeSeconds', '60')
    const invalidTime = await encodeFormData(invalidTimeForm)
    await expect(parseBookingSessionMultipart(invalidTime.body, invalidTime.contentType)).rejects.toThrow('timeSeconds')
  })
})

const actionInput = {
  username: 'client@example.com',
  password: 'personal-password',
  premiseId: 'premise-1',
  bookingId: '6a8e25c541c8a552afe09a5d',
  date: '2026-08-30',
  photo: {
    bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
    filename: 'session.jpg',
    contentType: 'image/jpeg'
  },
  missionSucceeded: false,
  score: '',
  timeMinutes: 0,
  timeSeconds: 0,
  ratingGameMaster: true,
  videoUrl: '',
  sendThanks: false
}

describe('4escape booking session sequence', () => {
  it('authenticates once, uploads binary, saves exact fields and skips thanks for the first button', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = []
    globalThis.fetch = async (input, init = {}) => {
      const url = String(input)
      calls.push({ url, init })
      if (url.endsWith('/login') && init.method !== 'POST') return new Response('<form action="/login"><input name="username"><input name="password"></form>')
      if (url.endsWith('/login')) return new Response('', { status: 302 })
      return Response.json({ success: true })
    }

    await expect(new FourEscapeClient('https://mock.4escape.test').recordBookingSession(actionInput)).resolves.toEqual({
      sessionRecorded: true,
      thanksSent: false
    })

    const mutationCalls = calls.filter(call => call.init.method === 'POST').slice(1)
    expect(mutationCalls.map(call => new URL(call.url).pathname)).toEqual([
      '/admin/bookings/6a8e25c541c8a552afe09a5d/icon/0',
      '/admin/bookings/6a8e25c541c8a552afe09a5d/session-informations-edit-json'
    ])
    expect(mutationCalls[0]?.init.body).toBeInstanceOf(FormData)
    expect(new Headers(mutationCalls[0]?.init.headers).has('content-type')).toBe(false)
    expect(Object.fromEntries((mutationCalls[1]?.init.body as URLSearchParams).entries())).toEqual({
      'session.score': '',
      'session.time_minutes': '0',
      'session.time_seconds': '0',
      'session.rating_game_master': '1',
      'session.video_url': ''
    })
  })

  it('sends the mission-success checkbox only when it is enabled', async () => {
    const sessionBodies: URLSearchParams[] = []
    globalThis.fetch = async (input, init = {}) => {
      const path = new URL(String(input)).pathname
      if (path === '/login' && init.method !== 'POST') return new Response('<form action="/login"><input name="username"><input name="password"></form>')
      if (path === '/login') return new Response('', { status: 302 })
      if (path.endsWith('/session-informations-edit-json')) sessionBodies.push(init.body as URLSearchParams)
      return Response.json({ success: true })
    }

    await new FourEscapeClient('https://mock.4escape.test').recordBookingSession({ ...actionInput, photo: null, missionSucceeded: false })
    await new FourEscapeClient('https://mock.4escape.test').recordBookingSession({ ...actionInput, photo: null, missionSucceeded: true })

    expect(sessionBodies).toHaveLength(2)
    expect(sessionBodies[0]?.has('session.success')).toBe(false)
    expect(sessionBodies[1]?.get('session.success')).toBe('1')
  })

  it('skips the photo endpoint when no optional photo is provided', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = []
    globalThis.fetch = async (input, init = {}) => {
      const url = String(input)
      calls.push({ url, init })
      if (url.endsWith('/login') && init.method !== 'POST') return new Response('<form action="/login"><input name="username"><input name="password"></form>')
      if (url.endsWith('/login')) return new Response('', { status: 302 })
      return Response.json({ success: true })
    }

    await expect(new FourEscapeClient('https://mock.4escape.test').recordBookingSession({
      ...actionInput,
      photo: null
    })).resolves.toEqual({ sessionRecorded: true, thanksSent: false })

    const mutationCalls = calls.filter(call => call.init.method === 'POST').slice(1)
    expect(mutationCalls.map(call => new URL(call.url).pathname)).toEqual([
      '/admin/bookings/6a8e25c541c8a552afe09a5d/session-informations-edit-json'
    ])
  })

  it('adds thanks only for the second button and reports a partial success without retrying it', async () => {
    const paths: string[] = []
    globalThis.fetch = async (input, init = {}) => {
      const path = new URL(String(input)).pathname
      paths.push(`${init.method || 'GET'} ${path}`)
      if (path === '/login' && init.method !== 'POST') return new Response('<form action="/login"><input name="username"><input name="password"></form>')
      if (path === '/login') return new Response('', { status: 302 })
      if (path.endsWith('/trigger-thanks-json')) return new Response('upstream failed', { status: 500 })
      return Response.json({ success: true })
    }

    let caught: unknown
    try {
      await new FourEscapeClient('https://mock.4escape.test').recordBookingSession({ ...actionInput, sendThanks: true })
    } catch (error) {
      caught = error
    }

    expect(caught).toBeInstanceOf(FourEscapeActionError)
    expect(caught).toMatchObject({ step: 'thanks', upstreamStatus: 500, sessionRecorded: true })
    expect(paths.filter(path => path.includes('trigger-thanks-json'))).toHaveLength(1)
    expect(paths.slice(-3)).toEqual([
      'POST /admin/bookings/6a8e25c541c8a552afe09a5d/icon/0',
      'POST /admin/bookings/6a8e25c541c8a552afe09a5d/session-informations-edit-json',
      'POST /admin/bookings/6a8e25c541c8a552afe09a5d/trigger-thanks-json'
    ])
  })

  it('stops immediately when the photo or session step fails', async () => {
    for (const failedPath of ['icon/0', 'session-informations-edit-json']) {
      const mutationPaths: string[] = []
      globalThis.fetch = async (input, init = {}) => {
        const path = new URL(String(input)).pathname
        if (path === '/login' && init.method !== 'POST') return new Response('<form action="/login"><input name="username"><input name="password"></form>')
        if (path === '/login') return new Response('', { status: 302 })
        mutationPaths.push(path)
        if (path.endsWith(failedPath)) return new Response('failure', { status: 500 })
        return Response.json({ success: true })
      }

      await expect(new FourEscapeClient('https://mock.4escape.test').recordBookingSession({ ...actionInput, sendThanks: true }))
        .rejects.toBeInstanceOf(FourEscapeActionError)
      expect(mutationPaths.some(path => path.endsWith('/trigger-thanks-json'))).toBe(false)
      if (failedPath === 'icon/0') expect(mutationPaths).toHaveLength(1)
    }
  })
})
