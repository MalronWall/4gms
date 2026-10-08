import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import nodemailer from 'nodemailer'
import { load } from 'cheerio'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from '../src/backend/app.js'
import type { AppConfig } from '../src/backend/config.js'
import { hashSessionToken, SESSION_COOKIE_NAME } from '../src/backend/lib/auth.js'
import { createDatabase, createSession, createUser, getSetting } from '../src/backend/lib/database.js'
import { hashSecret, verifySecret } from '../src/backend/lib/password.js'
import { resolveEmailPreviewFrameHeight } from '../src/frontend/emailPreview.js'
import {
  DEFAULT_PASSWORD_RESET_TEMPLATE,
  EmailService,
  prepareEmailHtmlForDelivery,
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
  it('shows only the required SMTP configuration and its connection test before email tests', () => {
    const admin = readFileSync('src/frontend/views/AdminView.vue', 'utf8')
    const smtpButtonIndex = admin.indexOf('Tester la connexion SMTP')
    const emailButtonIndex = admin.indexOf('Tester l’envoi')

    expect(admin).toContain('Une configuration SMTP valide est obligatoire')
    expect(admin).not.toContain('Automatique 4GMs')
    expect(admin).toContain('Utilise l’identifiant SMTP ou une adresse/alias que ton fournisseur autorise explicitement.')
    expect(admin).toContain('Utiliser l’identifiant SMTP')
    expect(admin).toContain('prepareEmailPreviewHtml')
    expect(admin).toContain('Compte courant :')
    expect(admin).toContain('sandbox="allow-same-origin"')
    expect(admin).toContain('@load="handleEmailPreviewFrameLoad"')
    expect(smtpButtonIndex).toBeGreaterThan(-1)
    expect(emailButtonIndex).toBeGreaterThan(smtpButtonIndex)
    expect(admin).toContain("'/api/admin/email/smtp-test'")
  })

  it('renders documented variables and encrypts a saved SMTP password', async () => {
    const { config, database } = createFixture()
    const encryptionKey = Buffer.alloc(32, 9)
    const service = new EmailService(database, encryptionKey, config)
    const adminId = createUser(database, 'current.admin@example.com', await hashSecret('admin-password-123'), true)
    const initial = service.getAdminConfiguration(adminId)

    expect(initial.delivery.method).toBe('smtp')
    expect(service.isConfigured()).toBe(false)
    expect(initial.templates.passwordReset.html).toContain('{reset_url}')
    expect(initial.preview.html).toContain('exemple-personnel')
    expect(initial.sampleVariables.user_email).toBe('current.admin@example.com')
    expect(() => service.saveAdminConfiguration({
      delivery: initial.delivery,
      templates: initial.templates
    })).toThrow('Serveur SMTP invalide')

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
    }, adminId)

    expect(saved.delivery).toMatchObject({ method: 'smtp', smtpHost: 'smtp.example.com', hasSmtpPassword: true })
    expect(service.isConfigured()).toBe(true)
    expect(saved.templates.passwordReset.subject).toBe('Lien pour {user_email}')
    expect(saved.sampleVariables.user_email).toBe('current.admin@example.com')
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

  it('inlines template CSS and preserves body styling inside an email-safe root', () => {
    const compatibleHtml = prepareEmailHtmlForDelivery(DEFAULT_PASSWORD_RESET_TEMPLATE.html)
    const $ = load(compatibleHtml)
    const rootStyle = $('[data-4gms-email-root]').attr('style') || ''
    const cardStyle = $('.card').attr('style') || ''
    const buttonStyle = $('.button').attr('style') || ''

    expect($('style').length).toBe(0)
    expect(rootStyle).toContain('background: #121214')
    expect(rootStyle).toContain('padding: 24px 12px')
    expect(cardStyle).toContain('max-width: 560px')
    expect(cardStyle).toContain('background: #202024')
    expect(buttonStyle).toContain('background: #f72b2b')
    expect($('[role="main"]')).toHaveLength(1)
    expect($('main')).toHaveLength(0)
  })

  it('fits short email previews to their content and bounds unusually long templates', () => {
    expect(resolveEmailPreviewFrameHeight(96.2, 900)).toBe(97)
    expect(resolveEmailPreviewFrameHeight(640, 900)).toBe(640)
    expect(resolveEmailPreviewFrameHeight(2_000, 900)).toBe(702)
    expect(resolveEmailPreviewFrameHeight(0, 900)).toBe(1)
  })

  it('verifies an SMTP draft without sending or saving an email', async () => {
    const { config, database } = createFixture()
    const verify = vi.fn(async () => true)
    const sendMail = vi.fn(async () => undefined)
    const close = vi.fn()
    vi.spyOn(nodemailer, 'createTransport').mockReturnValue({
      verify,
      sendMail,
      close
    } as unknown as ReturnType<typeof nodemailer.createTransport>)
    const service = new EmailService(database, Buffer.alloc(32, 8), config)
    const result = await service.testSmtpConnection({
      ...service.getAdminConfiguration().delivery,
      smtpHost: 'smtp.example.com',
      smtpPort: 587,
      smtpSecure: false,
      smtpUser: '',
      smtpPassword: ''
    })

    expect(result).toEqual({ host: 'smtp.example.com', port: 587, secure: false })
    expect(verify).toHaveBeenCalledOnce()
    expect(sendMail).not.toHaveBeenCalled()
    expect(close).toHaveBeenCalledOnce()
    expect(getSetting(database, 'email_delivery_settings_v1')).toBeNull()
    database.close()
  })

  it('uses an email-shaped SMTP identifier as the default sender', () => {
    const { config, database } = createFixture()
    config.smtpHost = 'smtp.example.com'
    config.smtpUser = 'mailer@example.com'
    config.smtpPassword = 'smtp-secret-value'
    const service = new EmailService(database, Buffer.alloc(32, 6), config)

    expect(service.getAdminConfiguration().delivery.fromAddress).toBe('mailer@example.com')
    expect(service.isConfigured()).toBe(true)
    database.close()
  })

  it('turns an SMTP sender mismatch into an actionable French error', async () => {
    const { config, database } = createFixture()
    const sendMail = vi.fn(async () => {
      throw Object.assign(new Error('Message failed: 550 5.7.1 Sender mismatch'), {
        code: 'EENVELOPE',
        responseCode: 550,
        command: 'MAIL FROM'
      })
    })
    const close = vi.fn()
    vi.spyOn(nodemailer, 'createTransport').mockReturnValue({
      sendMail,
      close
    } as unknown as ReturnType<typeof nodemailer.createTransport>)
    const service = new EmailService(database, Buffer.alloc(32, 5), config)
    const initial = service.getAdminConfiguration()
    service.saveAdminConfiguration({
      delivery: {
        ...initial.delivery,
        fromAddress: 'alias@example.com',
        smtpHost: 'smtp.example.com',
        smtpUser: 'mailer@example.com',
        smtpPassword: 'smtp-secret-value'
      },
      templates: initial.templates
    })

    await expect(service.send({
      userId: 42,
      to: 'gm@example.com',
      isAdmin: false,
      resetUrl: 'https://4gms.example.test/login?passwordResetToken=test',
      expiresInMinutes: 60,
      requestedAt: '2026-10-08T12:00:00.000Z'
    })).rejects.toMatchObject({
      message: 'Le serveur SMTP refuse l’adresse d’expédition « alias@example.com ». Utilise « mailer@example.com » ou une adresse/alias explicitement autorisé par ton fournisseur SMTP.',
      developerMessage: expect.stringContaining('550 5.7.1 Sender mismatch')
    })
    expect(sendMail).toHaveBeenCalledOnce()
    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({
      html: expect.stringContaining('data-4gms-email-root')
    }))
    expect(close).toHaveBeenCalledOnce()
    database.close()
  })

  it('keeps password recovery unavailable until an SMTP server is configured', async () => {
    const { config, database, logService } = createFixture()
    createUser(database, 'gm@example.com', await hashSecret('player-password-123'), false)
    const app = await createApp(config, {
      database,
      encryptionKey: Buffer.alloc(32, 7),
      logger: false,
      logService
    })

    try {
      const response = await app.inject({
        method: 'POST',
        url: '/api/auth/password-reset/request',
        payload: { email: 'gm@example.com' }
      })
      expect(response.statusCode).toBe(409)
      expect(response.json().message).toContain('serveur SMTP requis')
    } finally {
      await app.close()
    }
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
        method: 'smtp',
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
      testSmtpConnection: vi.fn(async () => ({ host: 'smtp.example.com', port: 587, secure: false })),
      sendTest: vi.fn(async () => ({ recipient: 'gm@example.com', method: 'smtp' }))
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

      const saved = await app.inject({
        method: 'PUT',
        url: '/api/admin/email',
        headers: { cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
        payload: { delivery: configuration.delivery, templates: configuration.templates }
      })
      expect(saved.statusCode).toBe(200)
      expect(emailService.saveAdminConfiguration).toHaveBeenCalledWith(
        expect.objectContaining({ delivery: configuration.delivery, templates: configuration.templates }),
        adminId
      )

      const smtpTest = await app.inject({
        method: 'POST',
        url: '/api/admin/email/smtp-test',
        headers: { cookie: `${SESSION_COOKIE_NAME}=${adminToken}` },
        payload: { delivery: configuration.delivery }
      })
      expect(smtpTest.statusCode).toBe(200)
      expect(emailService.testSmtpConnection).toHaveBeenCalledWith(configuration.delivery)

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
