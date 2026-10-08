import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../src/backend/app.js'
import type { AppConfig } from '../src/backend/config.js'
import { hashSessionToken, SESSION_COOKIE_NAME } from '../src/backend/lib/auth.js'
import { createDatabase, createSession, createUser } from '../src/backend/lib/database.js'
import { hashSecret, verifySecret } from '../src/backend/lib/password.js'
import type { LogService } from '../src/backend/services/logService.js'
import {
  PasswordResetService,
  type PasswordResetActions,
  type PasswordResetEmail,
  type PasswordResetMailer
} from '../src/backend/services/passwordResetService.js'

const directories: string[] = []

afterEach(() => {
  vi.restoreAllMocks()
  while (directories.length) {
    const directory = directories.pop()
    if (directory) rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})

const createFixture = () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), '4gms-password-reset-'))
  directories.push(dataDir)
  const config: AppConfig = {
    host: '127.0.0.1',
    port: 3000,
    dataDir,
    cookieSecure: false,
    sessionTtlDays: 30,
    timezone: 'Europe/Paris',
    appPublicUrl: 'https://4gms.example.test',
    passwordResetTtlMinutes: 60,
    isProduction: false
  }
  const database = createDatabase(dataDir)
  const logService = { write: vi.fn(), cleanup: vi.fn() } as unknown as LogService
  return { config, database, logService }
}

describe('password recovery', () => {
  it('exposes restorable recovery forms on login and both administrator actions', () => {
    const login = readFileSync('src/frontend/views/LoginView.vue', 'utf8')
    const admin = readFileSync('src/frontend/views/AdminView.vue', 'utf8')

    expect(login).toContain('Mot de passe oublié ?')
    expect(login).toContain("navigateTo('/login?forgotPassword=1')")
    expect(login).toContain("searchParams.get('passwordResetToken')")
    expect(login).toContain("window.addEventListener(APP_ROUTE_CHANGED_EVENT, syncLoginModeFromRoute)")
    expect(admin).toContain('Envoyer un email de réinitialisation')
    expect(admin).toContain('Nouveau mot de passe')
    expect(admin).toContain('passwordConfirmation')
  })

  it('emails a single-use token without exposing account existence and revokes old sessions', async () => {
    const { config, database, logService } = createFixture()
    const oldPassword = 'old-password-123'
    const userId = createUser(database, 'gm@example.com', await hashSecret(oldPassword), false)
    const oldSession = 'old-user-session-token'
    createSession(database, hashSessionToken(oldSession), userId, '2099-01-01T00:00:00.000Z')
    const deliveries: PasswordResetEmail[] = []
    const mailer: PasswordResetMailer = {
      isConfigured: () => true,
      send: async email => { deliveries.push(email) }
    }
    const passwordResetService = new PasswordResetService(database, mailer, logService, config)
    const app = await createApp(config, {
      database,
      encryptionKey: Buffer.alloc(32, 5),
      logger: false,
      logService,
      passwordResetService
    })

    try {
      const unknown = await app.inject({
        method: 'POST',
        url: '/api/auth/password-reset/request',
        payload: { email: 'unknown@example.com' }
      })
      expect(unknown.statusCode).toBe(200)
      expect(deliveries).toEqual([])

      const requested = await app.inject({
        method: 'POST',
        url: '/api/auth/password-reset/request',
        payload: { email: 'GM@example.com' }
      })
      expect(requested.statusCode).toBe(200)
      expect(requested.json().message).toContain('Si un compte correspond')
      expect(deliveries).toHaveLength(1)
      expect(deliveries[0]).toMatchObject({ to: 'gm@example.com', expiresInMinutes: 60 })
      const resetUrl = new URL(deliveries[0]?.resetUrl || '')
      expect(resetUrl.origin).toBe('https://4gms.example.test')
      expect(resetUrl.pathname).toBe('/login')
      const token = resetUrl.searchParams.get('passwordResetToken')
      expect(token).toMatch(/^[A-Za-z0-9_-]{40,100}$/)

      const confirmed = await app.inject({
        method: 'POST',
        url: '/api/auth/password-reset/confirm',
        payload: { token, password: 'new-password-456' }
      })
      expect(confirmed.statusCode).toBe(200)

      const revokedSession = await app.inject({
        method: 'GET',
        url: '/api/auth/me',
        headers: { cookie: `${SESSION_COOKIE_NAME}=${oldSession}` }
      })
      expect(revokedSession.statusCode).toBe(401)

      const oldLogin = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: 'gm@example.com', password: oldPassword }
      })
      expect(oldLogin.statusCode).toBe(401)
      const newLogin = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { email: 'gm@example.com', password: 'new-password-456' }
      })
      expect(newLogin.statusCode).toBe(200)

      const reused = await app.inject({
        method: 'POST',
        url: '/api/auth/password-reset/confirm',
        payload: { token, password: 'third-password-789' }
      })
      expect(reused.statusCode).toBe(400)
      expect(reused.json().message).toContain('invalide ou a expiré')
    } finally {
      await app.close()
    }
  })

  it('lets an administrator send the recovery email or set a password directly', async () => {
    const { config, database, logService } = createFixture()
    const adminId = createUser(database, 'admin@example.com', await hashSecret('admin-password-123'), true)
    const userId = createUser(database, 'player@example.com', await hashSecret('player-password-123'), false)
    const adminToken = 'admin-session-token'
    const userToken = 'player-session-token'
    createSession(database, hashSessionToken(adminToken), adminId, '2099-01-01T00:00:00.000Z')
    createSession(database, hashSessionToken(userToken), userId, '2099-01-01T00:00:00.000Z')
    const passwordResetService: PasswordResetActions = {
      isEmailConfigured: () => true,
      sendForEmail: vi.fn(async () => true),
      sendForUser: vi.fn(async () => undefined),
      resetPassword: vi.fn(async () => undefined)
    }
    const app = await createApp(config, {
      database,
      encryptionKey: Buffer.alloc(32, 6),
      logger: false,
      logService,
      passwordResetService
    })
    const adminCookie = `${SESSION_COOKIE_NAME}=${adminToken}`

    try {
      const sent = await app.inject({
        method: 'POST',
        url: `/api/admin/users/${userId}/password-reset-email`,
        headers: { cookie: adminCookie }
      })
      expect(sent.statusCode).toBe(200)
      expect(passwordResetService.sendForUser).toHaveBeenCalledWith(userId)

      const updated = await app.inject({
        method: 'PUT',
        url: `/api/admin/users/${userId}`,
        headers: { cookie: adminCookie },
        payload: { password: 'admin-chosen-password-456' }
      })
      expect(updated.statusCode).toBe(200)
      const row = database.prepare('SELECT password_hash AS passwordHash FROM users WHERE id = ?').get(userId) as { passwordHash: string }
      expect(await verifySecret('admin-chosen-password-456', row.passwordHash)).toBe(true)
      expect(database.prepare('SELECT COUNT(*) AS count FROM sessions WHERE user_id = ?').get(userId)).toEqual({ count: 0 })
    } finally {
      await app.close()
    }
  })
})
