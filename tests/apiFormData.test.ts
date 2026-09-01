import { afterEach, describe, expect, it } from 'vitest'
import { ApiError, apiRequest, getApiErrorMessage, setApiAdminDebugMode } from '../src/frontend/api.js'

const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
  setApiAdminDebugMode(false)
})

describe('frontend multipart API requests', () => {
  it('lets the browser generate the multipart boundary for FormData bodies', async () => {
    let receivedHeaders: Headers | null = null
    let receivedBody: BodyInit | null | undefined
    globalThis.fetch = async (_input, init = {}) => {
      receivedHeaders = new Headers(init.headers)
      receivedBody = init.body
      return new Response(JSON.stringify({ success: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })
    }
    const body = new FormData()
    body.set('score', '42')

    await apiRequest('/api/planning/session', { method: 'POST', body })

    expect(receivedBody).toBe(body)
    expect(receivedHeaders?.has('content-type')).toBe(false)
  })

  it('uses a sanitized server developer message only in administrator mode', async () => {
    globalThis.fetch = async () => new Response(JSON.stringify({
      message: 'La session n’a pas pu être enregistrée',
      developerMessage: 'Étape session: 4escape HTTP 422'
    }), {
      status: 422,
      headers: { 'content-type': 'application/json' }
    })

    let caught: unknown

    try {
      await apiRequest('/api/planning/session', { method: 'POST' })
    } catch (error) {
      caught = error
    }

    expect(caught).toBeInstanceOf(ApiError)
    expect(getApiErrorMessage(caught, 'Erreur')).not.toContain('Étape session')
    setApiAdminDebugMode(true)
    expect(getApiErrorMessage(caught, 'Erreur')).toContain('Détail développeur : Étape session: 4escape HTTP 422')
  })

  it('keeps server diagnostics for administrators during remote communication failures', async () => {
    globalThis.fetch = async () => new Response(JSON.stringify({
      message: 'La photo n’a pas pu être envoyée à 4escape',
      developerMessage: 'Étape photo: upstream HTTP 503'
    }), {
      status: 503,
      headers: { 'content-type': 'application/json' }
    })
    let caught: unknown

    try {
      await apiRequest('/api/planning/session', { method: 'POST' })
    } catch (error) {
      caught = error
    }

    setApiAdminDebugMode(true)
    expect(getApiErrorMessage(caught, 'Erreur')).toContain('Détail développeur : Étape photo: upstream HTTP 503')
  })
})
