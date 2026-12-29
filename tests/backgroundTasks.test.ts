import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { FastifyInstance } from 'fastify'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../src/backend/app.js'
import { hashSessionToken, SESSION_COOKIE_NAME } from '../src/backend/lib/auth.js'
import {
  addUserLocationAffiliation, createDatabase, createSession, createUser, findLocationById, insertLocation,
  listPlanningCache, listRecordedBookingSessionIds, markUserLocationVerified, replaceGmMembers,
  replacePlanningCache, upsertEncryptedCredentials, upsertPlanningHistory
} from '../src/backend/lib/database.js'
import { encryptValue } from '../src/backend/lib/encryption.js'
import type { AppDependencies } from '../src/backend/app.js'
import type { AppConfig } from '../src/backend/config.js'
import type { PlanningItem } from '../src/backend/types.js'
import { EmailService } from '../src/backend/services/emailService.js'
import { FourEscapeActionError, FourEscapeClient } from '../src/backend/services/fourEscapeClient.js'
import type { PasswordResetActions } from '../src/backend/services/passwordResetService.js'
import { getCurrentOperationalPlanningWindow } from '../src/backend/services/planningWindow.js'
import { saveUserEscapeCredentials } from '../src/backend/services/userEscapeCredentialService.js'

const teardown: Array<() => Promise<void>> = []
afterEach(async () => {
  while (teardown.length) await teardown.pop()!()
  vi.restoreAllMocks()
})

const setup = () => {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), '4gms-background-'))
  const timezone = 'Europe/Paris'
  const config: AppConfig = { host: '127.0.0.1', port: 3000, dataDir, cookieSecure: false, sessionTtlDays: 30, timezone, isProduction: false }
  const database = createDatabase(dataDir)
  const encryptionKey = Buffer.alloc(32, 31)
  const adminId = createUser(database, 'admin@example.test', 'hash', true)
  const gmId = createUser(database, 'gm@example.test', 'hash', false)
  const auth = (id: number) => {
    const token = 'background-test-' + id
    createSession(database, hashSessionToken(token), id, '2099-01-01T00:00:00.000Z')
    return { cookie: SESSION_COOKIE_NAME + '=' + token, prefer: 'respond-async' }
  }
  const admin = auth(adminId)
  const gm = auth(gmId)
  const locationId = insertLocation(database, { label: 'Escape test', baseUrl: 'https://planning.example.test' })
  addUserLocationAffiliation(database, gmId, locationId)
  replaceGmMembers(database, locationId, [{ externalId: 'gm-a', name: 'Alice' }])
  markUserLocationVerified(database, gmId, locationId, 'gm-a')
  const username = encryptValue('escape@example.test', encryptionKey)
  const password = encryptValue('test-credential', encryptionKey)
  upsertEncryptedCredentials(database, locationId, {
    usernameCiphertext: username.ciphertext, usernameIv: username.iv, usernameTag: username.tag,
    passwordCiphertext: password.ciphertext, passwordIv: password.iv, passwordTag: password.tag
  })
  const completedTask = (app: FastifyInstance, headers: typeof gm, id: number) => vi.waitFor(async () => {
    const response = await app.inject({ method: 'GET', url: '/api/background-tasks', headers })
    const task = response.json().tasks.find((item: { id: number }) => item.id === id)
    expect(task?.status).toBe('finished')
    return task
  })

  const start = async (deps: AppDependencies = {}) => {
    const app = await createApp(config, { database, encryptionKey, ...deps })
    teardown.push(async () => {
      await app.close()
      rmSync(dataDir, { recursive: true, force: true })
    })
    return app
  }
  return { config, database, encryptionKey, timezone, locationId, admin, gm, gmId, start, completedTask }
}

const createSessionItem = (start: string, bookingId = 'booking-test'): PlanningItem => ({
  id: bookingId,
  cacheKey: bookingId,
  start,
  end: null,
  roomId: 'room-a',
  roomName: 'Salle test',
  gmExternalIds: ['gm-a'],
  isBooked: true,
  isSessionRecorded: false,
  playerCount: 4,
  teamCount: 1,
  customerName: 'Client test',
  paymentStatus: 'paid',
  remainingDue: 0,
  amountPaid: 100,
  amountTotal: 100,
  bookingId,
  bookingReference: 'TEST',
  bookingSource: null
})

describe('durable manual operations', () => {
  it('acknowledges a planning update before acquisition and retains the last success on failure', async () => {
    const fixture = setup()
    const { database, timezone, locationId, admin, gm, completedTask } = fixture
    const app = await fixture.start()
    const range = getCurrentOperationalPlanningWindow(new Date(), timezone)
    const item = createSessionItem(range.start.slice(0, 10) + ' 20:00:00')
    const originalSync = '2026-08-18T18:00:00.000Z'
    replacePlanningCache(database, locationId, [{ ...item, roomName: 'Salle avant' }], range, originalSync)
    const snapshot = {
      items: [item],
      planningMembers: [],
      rooms: [],
      diagnostics: { daysRequested: 1, rawEventCount: 1, populatedDayCount: 1, roomCount: 0, planningMemberCount: 0 }
    }
    const acquired = Promise.withResolvers<typeof snapshot>()
    const acquisition = vi.spyOn(FourEscapeClient.prototype, 'fetchPlanningSnapshot').mockImplementationOnce(() => acquired.promise)
    const scheduleUrl = '/api/planning/locations/' + locationId + '/schedule'
    const runUrl = '/api/admin/locations/' + locationId + '/sync-planning-today'
    try {
      const first = await app.inject({ method: 'POST', url: runUrl, headers: admin })
      expect(first.statusCode).toBe(202)
      expect(first.headers['preference-applied']).toBe('respond-async')
      const firstId = first.json().task.id
      await vi.waitFor(() => expect(acquisition).toHaveBeenCalledOnce())
      const pending = await app.inject({ method: 'GET', url: scheduleUrl, headers: gm })
      expect(pending.json()).toMatchObject({ syncRunning: true, lastSyncAt: originalSync })
      const duplicate = await app.inject({ method: 'POST', url: runUrl, headers: admin })
      expect(duplicate.json().task.id).toBe(firstId)
      acquired.resolve(snapshot)
      await expect(completedTask(app, admin, firstId)).resolves.toMatchObject({ result: { type: 'success' } })

      const successful = await app.inject({ method: 'GET', url: scheduleUrl, headers: gm })
      const lastSuccess = successful.json().lastSyncAt
      expect(successful.json()).toMatchObject({ syncRunning: false, lastSyncError: null })
      expect(lastSuccess).not.toBe(originalSync)
      expect(listPlanningCache(database, locationId)[0]?.roomName).toBe('Salle test')
      acquisition.mockRejectedValueOnce(new Error('Planning 4escape indisponible (HTTP 502)'))
      const failure = await app.inject({ method: 'POST', url: runUrl, headers: admin })
      expect(failure.statusCode).toBe(202)
      await expect(completedTask(app, admin, failure.json().task.id)).resolves.toMatchObject({ result: { type: 'error', status: 502 } })
      const schedule = await app.inject({ method: 'GET', url: scheduleUrl, headers: gm })
      expect(schedule.json()).toMatchObject({ syncRunning: false, lastSyncAt: lastSuccess, lastSyncError: expect.stringContaining('HTTP 502') })
      expect(findLocationById(database, locationId)?.lastPlanningSyncAt).toBe(originalSync)

      const history = await app.inject({ url: '/api/admin/planning-sync/history', headers: admin })
      expect(history.json().entries).toMatchObject([
        { scope: 'today', trigger: 'manual', status: 'error', errorMessage: expect.stringContaining('HTTP 502') },
        { scope: 'today', trigger: 'manual', status: 'ok', itemCount: 1 }
      ])
      expect((await app.inject({ url: '/api/admin/planning-sync/history', headers: gm })).statusCode).toBe(403)
    } finally {
      acquired.resolve(snapshot)
    }
  })

  it('ignores a booking only for the requesting account and keeps the other session', async () => {
    const fixture = setup()
    const { database, locationId, gm } = fixture
    const app = await fixture.start()
    const other = createUser(database, 'second@example.test', 'hash', false)
    addUserLocationAffiliation(database, other, locationId)
    markUserLocationVerified(database, other, locationId, 'gm-a')
    createSession(database, hashSessionToken('second-session'), other, '2099-01-01T00:00:00.000Z')
    const headers = { cookie: SESSION_COOKIE_NAME + '=second-session' }
    const games = [4, 6].map(hours => createSessionItem(new Date(Date.now() - hours * 3600000).toISOString().slice(0, 19).replace('T', ' '), 'game-' + hours))
    upsertPlanningHistory(database, locationId, games, new Date().toISOString())
    const url = '/api/planning/locations/' + locationId + '/unrecorded-sessions'
    const ignore = (bookingId: string) => app.inject({ method: 'POST', url: url + '/ignore', headers: gm, payload: { bookingId } })
    expect((await ignore('missing')).statusCode).toBe(404)
    expect((await ignore('game-4')).statusCode).toBe(200)
    expect((await app.inject({ url, headers: gm })).json().items).toMatchObject([{ bookingId: 'game-6' }])
    expect((await app.inject({ url, headers })).json().items).toHaveLength(2)
    expect(listRecordedBookingSessionIds(database, locationId)).not.toContain('game-4')
  })

  it('accepts the photo before 4escape responds and exposes a partial result only to the submitting account', async () => {
    const fixture = setup()
    const { database, encryptionKey, locationId, admin, gm, gmId, completedTask } = fixture
    const app = await fixture.start()
    saveUserEscapeCredentials(database, encryptionKey, gmId, locationId, { username: 'gm@example.test', password: 'local-fixture-password' })
    const item = createSessionItem(new Date(Date.now() - 4 * 3_600_000).toISOString().slice(0, 19).replace('T', ' '))
    upsertPlanningHistory(database, locationId, [item], new Date().toISOString())
    const remote = Promise.withResolvers<Awaited<ReturnType<FourEscapeClient['recordBookingSession']>>>()
    const record = vi.spyOn(FourEscapeClient.prototype, 'recordBookingSession').mockImplementation(() => remote.promise)
    const form = new FormData()
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0])
    form.set('photo', new File([bytes], 'test.jpg', { type: 'image/jpeg' }))
    form.set('sendThanks', 'true')
    const multipart = new Request('http://localhost/session', { method: 'POST', body: form })
    try {
      const accepted = await app.inject({
        method: 'POST',
        url: '/api/planning/locations/' + locationId + '/bookings/' + item.bookingId + '/session',
        headers: { ...gm, 'content-type': multipart.headers.get('content-type')! },
        payload: Buffer.from(await multipart.arrayBuffer())
      })
      expect(accepted.statusCode).toBe(202)
      await vi.waitFor(() => expect(record).toHaveBeenCalledWith(expect.objectContaining({ photo: expect.objectContaining({ bytes }), sendThanks: true })))
      remote.reject(new FourEscapeActionError('La session est enregistrée, mais l’email a échoué.', 502, { step: 'thanks', sessionRecorded: true }))
      const taskId = accepted.json().task.id
      await expect(completedTask(app, gm, taskId)).resolves.toMatchObject({ result: { type: 'warning', status: 424 } })
      expect(listRecordedBookingSessionIds(database, locationId)).toContain(item.bookingId)
      const others = await app.inject({ url: '/api/background-tasks', headers: admin })
      expect(others.json().tasks).toEqual([])
      const ack = await app.inject({ method: 'POST', url: '/api/background-tasks/seen', headers: gm, payload: { ids: [taskId] } })
      expect(ack.statusCode).toBe(200)
      expect((await app.inject({ url: '/api/background-tasks', headers: gm })).json().tasks).toEqual([])
    } finally {
      remote.resolve({ sessionRecorded: true, thanksSent: true })
    }
  })

  it('queues a draft email, seals its payload and clears it after delivery', async () => {
    const fixture = setup()
    const { config, database, encryptionKey, admin, gmId, completedTask } = fixture
    const emailService = new EmailService(database, encryptionKey, config)
    const smtp = Promise.withResolvers<{ recipient: string; method: 'smtp' }>()
    const send = vi.spyOn(emailService, 'sendTest').mockImplementation(() => smtp.promise)
    const app = await fixture.start({ emailService })
    try {
      const response = await app.inject({
        method: 'POST', url: '/api/admin/email/test', headers: admin,
        payload: { userId: gmId, delivery: { smtpPassword: 'smtp-fixture-value' } }
      })
      expect(response.statusCode).toBe(202)
      const taskId = response.json().task.id
      await vi.waitFor(() => expect(send).toHaveBeenCalledOnce())
      const payload = database.prepare('SELECT payload FROM background_tasks WHERE id = ?').pluck().get(taskId)
      expect(payload).toBeInstanceOf(Buffer)
      expect((payload as Buffer).includes('smtp-fixture-value')).toBe(false)
      smtp.resolve({ recipient: 'gm@example.test', method: 'smtp' })
      await expect(completedTask(app, admin, taskId)).resolves.toMatchObject({ result: { type: 'success', message: expect.stringContaining('gm@example.test') } })
      expect(database.prepare('SELECT payload FROM background_tasks WHERE id = ?').pluck().get(taskId)).toBeNull()
    } finally {
      smtp.resolve({ recipient: 'gm@example.test', method: 'smtp' })
    }
  })

  it('accepts public password recovery without waiting for SMTP or exposing whether the account exists', async () => {
    const fixture = setup()
    const smtp = Promise.withResolvers<void>()
    const reset: PasswordResetActions = {
      isEmailConfigured: () => true,
      sendForEmail: vi.fn(),
      sendForUser: vi.fn(() => smtp.promise),
      resetPassword: vi.fn()
    }
    const app = await fixture.start({ passwordResetService: reset })
    const request = (email: string) => app.inject({
      method: 'POST', url: '/api/auth/password-reset/request', headers: { prefer: 'respond-async' }, payload: { email }
    })
    try {
      const exists = await request('gm@example.test')
      const missing = await request('missing@example.test')
      expect(exists.statusCode).toBe(202)
      expect(missing.statusCode).toBe(202)
      expect(exists.json()).toEqual(missing.json())
      await vi.waitFor(() => expect(reset.sendForUser).toHaveBeenCalledExactlyOnceWith(fixture.gmId))
      const tasks = await app.inject({ url: '/api/background-tasks', headers: fixture.gm })
      expect(tasks.json().tasks).toEqual([])
    } finally {
      smtp.resolve()
    }
  })

  it('allows only administrators to request a container restart and acknowledges the old instance', async () => {
    const fixture = setup()
    const restartContainer = vi.fn()
    const app = await fixture.start({ restartContainer })
    const url = '/api/admin/container/restart'
    expect((await app.inject({ method: 'POST', url, headers: fixture.gm })).statusCode).toBe(403)
    const status = await app.inject({ url: '/api/admin/container', headers: fixture.admin })
    const response = await app.inject({ method: 'POST', url, headers: fixture.admin })
    expect(response.statusCode).toBe(202)
    expect(response.json()).toEqual({ instanceId: status.json().instanceId })
    expect(restartContainer).not.toHaveBeenCalled()
    await vi.waitFor(() => expect(restartContainer).toHaveBeenCalledOnce(), { timeout: 2_000 })
  })
})
