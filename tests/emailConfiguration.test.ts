import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../src/backend/app.js'
import type { AppConfig } from '../src/backend/config.js'
import { hashSessionToken, SESSION_COOKIE_NAME } from '../src/backend/lib/auth.js'
import { createDatabase, createSession, createUser, getSetting } from '../src/backend/lib/database.js'
import { hashSecret, verifySecret } from '../src/backend/lib/password.js'
import {
  DEFAULT_PASSWORD_RESET_TEMPLATE,
  EmailService,
  renderEmailTemplate,
  validateEmailTemplate,
  type AdminEmailConfiguration,
  type EmailServiceActions
} from '../src/backend/services/emailService.js'
import type { LogService } from '../src/backend/services/logService.js'

const directories: string[] = []

afterEach(() => {
  vi.restoreAllMocks()
  while (directories.length) {
    const directory = directories.pop()
    if (directory) rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
})

const createFixture = () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), '4gms-email-configuration-'))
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

describe('email configuration', () => {
  it('renders documented variables and encrypts a saved SMTP password', async () => {
    const { config, database } = createFixture()
    const encryptionKey = Buffer.alloc(32, 9)
    const service = new EmailService(database, encryptionKey, config)
    const initial = service.getAdminConfiguration()

    expect(initial.delivery.method).toBe('default')
    expect(initial.templates.passwordReset.html).toContain('{reset_url}')
    expect(initial.preview.html).toContain('exemple-personnel')

    const saved = service.saveAdminConfiguration({
      delivery: {
        ...initial.delivery,
        method: 'smtp',
        smtpHost: 'smtp.example.com',
        smtpPort: 465,
        smtpSecure: true,
        smtpUser: 'mailer@example.com',
        smtpPassword: 'smtp-secret-value'
      },
      templates: {
        passwordReset: {
          subject: 'Lien pour {user_email}',
          html: '<p>Bonjour {user_name}</p><a href="{reset_url}">Modifier</a>'
        }
      }
    })

    expect(saved.delivery).toMatchObject({ method: 'smtp', smtpHost: 'smtp.example.com', hasSmtpPassword: true })
    expect(saved.templates.passwordReset.subject).toBe('Lien pour {user_email}')
    const rawSetting = getSetting(database, 'email_delivery_settings_v1') || ''
    expect(rawSetting).not.toContain('smtp-secret-value')
    expect(rawSetting).toContain('ciphertext')
    database.close()
  })

  it('rejects unknown variables and active HTML while preserving CSS braces', () => {
    const rendered = renderEmailTemplate(DEFAULT_PASSWORD_RESET_TEMPLATE, Object.fromEntries([
      ['app_name', '4GMs'],
      ['app_url', 'https://4gms.example.test'],
      ['login_url', 'https://4gms.example.test/login'],
      ['instance_host', '4gms.example.test'],
      ['user_id', '1'],
      ['user_email', 'gm@example.com'],
      ['recipient_email', 'gm@example.com'],
      ['user_name', 'GM'],
      ['email_domain', 'example.com'],
      ['is_admin', 'Non'],
      ['reset_url', 'https://4gms.example.test/login?passwordResetToken=a&from=email'],
      ['expires_in_minutes', '60'],
      ['expiration_minutes', '60'],
      ['expires_at', '8 octobre 2026 à 15h30'],
      ['requested_at', '8 octobre 2026 à 14h30'],
      ['requested_date', '8 octobre 2026'],
      ['requested_time', '14h30'],
      ['current_year', '2026'],
      ['support_email', 'noreply@example.com']
    ]))

    expect(rendered.subject).toBe('Réinitialise ton mot de passe 4GMs')
    expect(rendered.html).toContain('passwordResetToken=a&amp;from=email')
    expect(rendered.html).toContain('body { margin: 0;')
    expect(() => validateEmailTemplate({ subject: 'Test', html: '<p>{variable_inconnue}</p>' })).toThrow('Variable email inconnue')
    expect(() => validateEmailTemplate({ subject: 'Test', html: '<script>alert(1)</script>' })).toThrow('élément actif interdit')
  })

  it('protects administrator email routes and sends a draft test to a selected account', async () => {
    const { config, database, logService } = createFixture()
    const adminId = createUser(database, 'admin@example.com', await hashSecret('admin-password-123'), true)
    const userId = createUser(database, 'gm@example.com', await hashSecret('player-password-123'), false)
    const adminToken = 'email-admin-session'
    const userToken = 'email-user-session'
    createSession(database, hashSessionToken(adminToken), adminId, '2099-01-01T00:00:00.000Z')
    createSession(database, hashSessionToken(userToken), userId, '2099-01-01T00:00:00.000Z')

    const configuration: AdminEmailConfiguration = {
      delivery: {
        method: 'default',
        fromName: '4GMs',
        fromAddress: 'noreply@example.com',
        smtpHost: '',
        smtpPort: 587,
        smtpSecure: false,
        smtpUser: '',
        hasSmtpPassword: false
      },
      templates: { passwordReset: DEFAULT_PASSWORD_RESET_TEMPLATE },
      defaultTemplates: { passwordReset: DEFAULT_PASSWORD_RESET_TEMPLATE },
      variables: [],
      sampleVariables: {},
      preview: { subject: 'Aperçu', html: '<p>Aperçu</p>' }
    }
    const emailService: EmailServiceActions = {
      isConfigured: () => true,
      send: vi.fn(async () => undefined),
      getAdminConfiguration: vi.fn(() => configuration),
      saveAdminConfiguration: vi.fn(() => configuration),
      sendTest: vi.fn(async () => ({ recipient: 'gm@example.com', method: 'default' }))
    }
    const app = await createApp(config, {
      database,
      encryptionKey: Buffer.alloc(32, 4),
      logger: false,
      logService,
      emailService
    })

    try {
      const forbidden = await app.inject({
        method: 'GET',
        url: '/api/admin/email',
        headers: { cookie: `${SESSION_COOKIE_NAME}=${userToken}` }
      })
      expect(forbidden.statusCode).toBe(403)

      const loaded = await app.inject({
        method: 'GET',
        url: '/api/admin/email',
        headers: { cookie: `${SESSION_COOKIE_NAME}=${adminToken}` }
      })
      expect(loaded.statusCode).toBe(200)
      expect(loaded.json().recipients).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: adminId, isCurrent: true }),
        expect.objectContaining({ id: userId, email: 'gm@example.com' })
      ]))

      const sent = await app.inject({
        method: 'POST',
        url: '/api/admin/email/test',
        headers: { cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
        payload: { userId, delivery: configuration.delivery, templates: configuration.templates }
      })
      expect(sent.statusCode).toBe(200)
      expect(emailService.sendTest).toHaveBeenCalledWith(userId, expect.objectContaining({ userId }))
    } finally {
      await app.close()
    }
  })

  it('lets a user replace their local password while preserving only the active session', async () => {
    const { config, database, logService } = createFixture()
    const oldPassword = 'old-password-123'
    const userId = createUser(database, 'gm@example.com', await hashSecret(oldPassword), false)
    const activeToken = 'active-settings-session'
    const otherToken = 'other-settings-session'
    createSession(database, hashSessionToken(activeToken), userId, '2099-01-01T00:00:00.000Z')
    createSession(database, hashSessionToken(otherToken), userId, '2099-01-01T00:00:00.000Z')
    const app = await createApp(config, {
      database,
      encryptionKey: Buffer.alloc(32, 2),
      logger: false,
      logService
    })

    try {
      const changed = await app.inject({
        method: 'PUT',
        url: '/api/settings/password',
        headers: { cookie: `${SESSION_COOKIE_NAME}=${activeToken}` },
        payload: { currentPassword: oldPassword, newPassword: 'new-password-456' }
      })
      expect(changed.statusCode).toBe(200)

      const account = database.prepare('SELECT password_hash AS passwordHash FROM users WHERE id = ?').get(userId) as { passwordHash: string }
      expect(await verifySecret('new-password-456', account.passwordHash)).toBe(true)
      expect(database.prepare('SELECT COUNT(*) AS count FROM sessions WHERE user_id = ?').get(userId)).toEqual({ count: 1 })

      const activeSession = await app.inject({
        method: 'GET',
        url: '/api/auth/me',
        headers: { cookie: `${SESSION_COOKIE_NAME}=${activeToken}` }
      })
      const revokedSession = await app.inject({
        method: 'GET',
        url: '/api/auth/me',
        headers: { cookie: `${SESSION_COOKIE_NAME}=${otherToken}` }
      })
      expect(activeSession.statusCode).toBe(200)
      expect(revokedSession.statusCode).toBe(401)
    } finally {
      await app.close()
    }
  })
})
