import nodemailer from 'nodemailer'
import juice from 'juice'
import { load } from 'cheerio'
import type { AppConfig } from '../config.js'
import { findUserById, getSetting, setSetting, type AppDatabase } from '../lib/database.js'
import { decryptValue, encryptValue, type EncryptedValue } from '../lib/encryption.js'
import { normalizeEmail, validateShortText } from '../lib/validation.js'
import type { PasswordResetEmail, PasswordResetMailer } from './passwordResetService.js'

export type EmailDeliveryMethod = 'smtp'
export type EmailTemplateKey = 'passwordReset'

export interface EmailTemplate {
  subject: string
  html: string
}

export interface EmailTemplateVariable {
  key: string
  label: string
  example: string
}

export interface PublicEmailDeliverySettings {
  method: EmailDeliveryMethod
  fromName: string
  fromAddress: string
  smtpHost: string
  smtpPort: number
  smtpSecure: boolean
  smtpUser: string
  hasSmtpPassword: boolean
}

export interface AdminEmailConfiguration {
  delivery: PublicEmailDeliverySettings
  templates: Record<EmailTemplateKey, EmailTemplate>
  defaultTemplates: Record<EmailTemplateKey, EmailTemplate>
  variables: EmailTemplateVariable[]
  sampleVariables: Record<string, string>
  preview: EmailTemplate
}

export interface AdminEmailConfigurationInput {
  delivery?: unknown
  templates?: unknown
}

export interface EmailServiceActions extends PasswordResetMailer {
  getAdminConfiguration: (sampleUserId?: number) => AdminEmailConfiguration
  saveAdminConfiguration: (input: AdminEmailConfigurationInput, sampleUserId?: number) => AdminEmailConfiguration
  testSmtpConnection: (delivery: unknown) => Promise<{ host: string; port: number; secure: boolean }>
  sendTest: (userId: number, input: AdminEmailConfigurationInput) => Promise<{ recipient: string; method: EmailDeliveryMethod }>
}

interface StoredEmailDeliverySettings {
  method: EmailDeliveryMethod
  fromName: string
  fromAddress: string
  smtpHost: string
  smtpPort: number
  smtpSecure: boolean
  smtpUser: string
  smtpPassword: EncryptedValue | null
}

interface RenderContext {
  userId: number
  email: string
  isAdmin: boolean
  resetUrl: string
  expiresInMinutes: number
  requestedAt: Date
}

class EmailDeliveryError extends Error {
  constructor(
    message: string,
    readonly developerMessage: string
  ) {
    super(message)
    this.name = 'EmailDeliveryError'
  }
}

const DELIVERY_SETTING_KEY = 'email_delivery_settings_v1'
const TEMPLATE_SETTING_KEY = 'email_templates_v1'
const TEMPLATE_PLACEHOLDER_PATTERN = /\{([a-z][a-z0-9_]*)\}/g
const FORBIDDEN_EMAIL_HTML_PATTERN = /<(?:script|iframe|object|embed|form|base)\b|\bon[a-z]+\s*=|javascript\s*:/i

export const DEFAULT_PASSWORD_RESET_TEMPLATE: EmailTemplate = {
  subject: 'Réinitialise ton mot de passe {app_name}',
  html: `<!doctype html>
<html lang="fr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <style>
    body { margin: 0; padding: 24px 12px; background: #121214; color: #f7f7f8; font-family: Arial, sans-serif; }
    .card { max-width: 560px; margin: 0 auto; padding: 32px; border: 1px solid #39393f; border-radius: 18px; background: #202024; }
    .brand { color: #f72b2b; font-size: 18px; font-weight: 800; }
    h1 { margin: 18px 0 12px; font-size: 26px; line-height: 1.2; }
    p { margin: 12px 0; color: #d5d5da; line-height: 1.55; }
    .button { display: inline-block; margin: 14px 0; padding: 13px 20px; border-radius: 10px; background: #f72b2b; color: #ffffff !important; font-weight: 800; text-decoration: none; }
    .details { padding-top: 16px; border-top: 1px solid #39393f; color: #a7a7af; font-size: 13px; }
    .fallback { overflow-wrap: anywhere; color: #a7a7af; font-size: 12px; }
  </style>
</head>
<body>
  <main class="card">
    <div class="brand">{app_name}</div>
    <h1>Réinitialisation du mot de passe</h1>
    <p>Bonjour {user_name},</p>
    <p>Une demande de nouveau mot de passe a été faite pour le compte <strong>{user_email}</strong>.</p>
    <p><a class="button" href="{reset_url}">Choisir un nouveau mot de passe</a></p>
    <p>Ce lien est personnel, utilisable une seule fois et valable {expires_in_minutes} minutes, jusqu’au {expires_at}.</p>
    <p class="fallback">Si le bouton ne fonctionne pas, copie ce lien dans ton navigateur :<br>{reset_url}</p>
    <p class="details">Demande effectuée le {requested_at}. Si tu n’en es pas à l’origine, ignore simplement cet email.</p>
  </main>
</body>
</html>`
}

export const EMAIL_TEMPLATE_VARIABLES: EmailTemplateVariable[] = [
  { key: 'app_name', label: 'Nom de l’application', example: '4GMs' },
  { key: 'app_url', label: 'Adresse publique de 4GMs', example: 'https://4gms.mwserver.fr' },
  { key: 'login_url', label: 'Adresse de connexion', example: 'https://4gms.mwserver.fr/login' },
  { key: 'instance_host', label: 'Domaine de l’instance', example: '4gms.mwserver.fr' },
  { key: 'user_id', label: 'Identifiant interne du compte', example: '42' },
  { key: 'user_email', label: 'Adresse email du compte', example: 'camille@example.com' },
  { key: 'recipient_email', label: 'Adresse du destinataire', example: 'camille@example.com' },
  { key: 'user_name', label: 'Nom déduit de l’adresse email', example: 'Camille' },
  { key: 'email_domain', label: 'Domaine de l’adresse email', example: 'example.com' },
  { key: 'is_admin', label: 'Compte administrateur', example: 'Non' },
  { key: 'reset_url', label: 'Lien personnel de réinitialisation', example: 'https://4gms.mwserver.fr/login?passwordResetToken=exemple' },
  { key: 'expires_in_minutes', label: 'Durée de validité en minutes', example: '60' },
  { key: 'expiration_minutes', label: 'Alias de la durée de validité', example: '60' },
  { key: 'expires_at', label: 'Date et heure d’expiration', example: '8 octobre 2026 à 15h30' },
  { key: 'requested_at', label: 'Date et heure de la demande', example: '8 octobre 2026 à 14h30' },
  { key: 'requested_date', label: 'Date de la demande', example: '8 octobre 2026' },
  { key: 'requested_time', label: 'Heure de la demande', example: '14h30' },
  { key: 'current_year', label: 'Année en cours', example: '2026' },
  { key: 'support_email', label: 'Adresse email d’expédition', example: 'noreply@4gms.mwserver.fr' }
]

const escapeHtml = (value: string) => value
  .replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;')
  .replaceAll("'", '&#039;')

const parseJson = <T>(value: string | null): T | null => {
  if (!value) return null

  try {
    return JSON.parse(value) as T
  } catch {
    return null
  }
}

const getConfiguredFromAddress = (configuredFrom?: string, smtpUser?: string) => {
  const bracketed = configuredFrom?.match(/<([^<>]+)>/)?.[1]
  const candidates = [bracketed, configuredFrom, smtpUser, 'noreply@4gms.mwserver.fr']

  for (const candidate of candidates) {
    try {
      return normalizeEmail(candidate)
    } catch {
      // Try the next configured sender candidate.
    }
  }

  return 'noreply@4gms.mwserver.fr'
}

const getSmtpDeveloperMessage = (error: unknown) => {
  if (!(error instanceof Error)) return 'Erreur SMTP inconnue'

  const smtpError = error as Error & {
    code?: unknown
    response?: unknown
    responseCode?: unknown
    command?: unknown
  }
  const details = [
    error.message,
    typeof smtpError.code === 'string' ? `code=${smtpError.code}` : '',
    typeof smtpError.responseCode === 'number' ? `responseCode=${smtpError.responseCode}` : '',
    typeof smtpError.command === 'string' ? `command=${smtpError.command}` : '',
    typeof smtpError.response === 'string' && smtpError.response !== error.message ? smtpError.response : ''
  ].filter(Boolean)

  return details.join(' — ').slice(0, 1_000)
}

const createSmtpDeliveryError = (
  error: unknown,
  delivery: StoredEmailDeliverySettings,
  phase: 'connection' | 'send'
) => {
  if (error instanceof EmailDeliveryError) return error

  const developerMessage = getSmtpDeveloperMessage(error)
  const normalized = developerMessage.toLocaleLowerCase('en')
  const smtpUserIsEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(delivery.smtpUser)

  if (/sender mismatch|sender address rejected|not authorized to send|not allowed to send from|mail from.*(?:denied|rejected)|from address.*(?:denied|rejected|not allowed)/i.test(normalized)) {
    const correction = smtpUserIsEmail
      ? `Utilise « ${delivery.smtpUser} » ou une adresse/alias explicitement autorisé par ton fournisseur SMTP.`
      : 'Utilise une adresse ou un alias explicitement autorisé par ton fournisseur SMTP.'
    return new EmailDeliveryError(
      `Le serveur SMTP refuse l’adresse d’expédition « ${delivery.fromAddress} ». ${correction}`,
      developerMessage
    )
  }

  if (/\beauth\b|authentication (?:failed|unsuccessful)|invalid login|535(?:\s|$)|username and password not accepted/i.test(normalized)) {
    return new EmailDeliveryError(
      'L’authentification SMTP a été refusée. Vérifie l’identifiant, le mot de passe et la méthode de connexion demandée par ton fournisseur.',
      developerMessage
    )
  }

  if (/certificate|self[- ]signed|tls|ssl/i.test(normalized)) {
    return new EmailDeliveryError(
      'La connexion sécurisée au serveur SMTP a échoué. Vérifie le port, l’option TLS directe et le certificat du serveur.',
      developerMessage
    )
  }

  if (/\betimedout\b|timeout|timed out/i.test(normalized)) {
    return new EmailDeliveryError(
      'Le serveur SMTP n’a pas répondu à temps. Vérifie son adresse, son port et son accessibilité réseau.',
      developerMessage
    )
  }

  if (/\beconnrefused\b|connection refused|\benotfound\b|getaddrinfo|\behostunreach\b/i.test(normalized)) {
    return new EmailDeliveryError(
      'Impossible de joindre le serveur SMTP. Vérifie son adresse, son port et son accessibilité réseau.',
      developerMessage
    )
  }

  if (phase === 'send' && /recipient.*(?:rejected|denied)|mailbox unavailable|5\.1\.1/i.test(normalized)) {
    return new EmailDeliveryError(
      'Le serveur SMTP refuse l’adresse du destinataire. Vérifie le compte choisi et les règles d’envoi du fournisseur.',
      developerMessage
    )
  }

  return new EmailDeliveryError(
    phase === 'connection'
      ? 'La connexion SMTP a échoué. Vérifie le serveur, le port, TLS et les identifiants renseignés.'
      : 'Le serveur SMTP a refusé l’envoi. Vérifie l’adresse d’expédition, le destinataire et les règles de ton fournisseur.',
    developerMessage
  )
}

export const getEmailDeliveryErrorDetails = (error: unknown, fallback: string) => {
  if (error instanceof EmailDeliveryError) {
    return { message: error.message, developerMessage: error.developerMessage }
  }

  const message = error instanceof Error ? error.message : fallback
  return {
    message,
    developerMessage: error instanceof Error ? `${error.name}: ${error.message}` : fallback
  }
}

const getUserName = (email: string) => {
  const localPart = email.split('@')[0] || 'Game Master'
  return localPart
    .split(/[._-]+/)
    .filter(Boolean)
    .map(part => `${part.charAt(0).toLocaleUpperCase('fr')}${part.slice(1)}`)
    .join(' ') || 'Game Master'
}

const formatDateTime = (date: Date, timezone: string, dateOnly = false) => new Intl.DateTimeFormat('fr-FR', {
  timeZone: timezone,
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  ...(dateOnly ? {} : { hour: '2-digit', minute: '2-digit' })
}).format(date).replace(':', 'h')

const formatTime = (date: Date, timezone: string) => new Intl.DateTimeFormat('fr-FR', {
  timeZone: timezone,
  hour: '2-digit',
  minute: '2-digit'
}).format(date).replace(':', 'h')

export const validateEmailTemplate = (value: unknown): EmailTemplate => {
  if (!value || typeof value !== 'object') throw new Error('Template email invalide')
  const template = value as Record<string, unknown>
  const subject = validateShortText(template.subject, 'Objet de l’email', 300)
  const html = typeof template.html === 'string' ? template.html.trim() : ''

  if (/\r|\n/.test(subject)) throw new Error('L’objet de l’email doit tenir sur une seule ligne')
  if (!html || html.length > 100_000) throw new Error('Le code HTML du template est invalide')
  if (FORBIDDEN_EMAIL_HTML_PATTERN.test(html)) {
    throw new Error('Le template contient un élément actif interdit dans un email')
  }

  const allowedVariables = new Set(EMAIL_TEMPLATE_VARIABLES.map(variable => variable.key))
  const unknownVariables = [...`${subject}\n${html}`.matchAll(TEMPLATE_PLACEHOLDER_PATTERN)]
    .map(match => match[1] || '')
    .filter(variable => !allowedVariables.has(variable))

  if (unknownVariables.length > 0) {
    throw new Error(`Variable email inconnue : {${unknownVariables[0]}}`)
  }

  return { subject, html }
}

export const renderEmailTemplate = (template: EmailTemplate, variables: Record<string, string>) => {
  const render = (source: string, escapeValues: boolean) => source.replace(TEMPLATE_PLACEHOLDER_PATTERN, (_match, variable: string) => {
    if (!(variable in variables)) throw new Error(`Variable email inconnue : {${variable}}`)
    const value = variables[variable] || ''
    return escapeValues ? escapeHtml(value) : value
  })

  return {
    subject: render(template.subject, false),
    html: render(template.html, true)
  }
}

const EMAIL_JUICE_OPTIONS = {
  applyAttributesTableElements: true,
  applyHeightAttributes: true,
  applyWidthAttributes: true,
  preserveFontFaces: true,
  preserveImportant: true,
  preserveKeyFrames: true,
  preserveMediaQueries: true,
  removeStyleTags: true
} as const

// Inline editable CSS and keep document-level styles on an inner root that email clients do not strip.
export const prepareEmailHtmlForDelivery = (html: string) => {
  const $ = load(juice(html, EMAIL_JUICE_OPTIONS))

  $('main').each((_index, element) => {
    const source = $(element)
    const replacement = $('<div></div>')
    const attributes = source.attr() || {}

    for (const [name, value] of Object.entries(attributes)) {
      replacement.attr(name, value)
    }
    if (!replacement.attr('role')) replacement.attr('role', 'main')
    replacement.append(source.contents())
    source.replaceWith(replacement)
  })

  const body = $('body').first()
  if (body.length > 0 && body.children('[data-4gms-email-root]').length === 0) {
    const bodyStyle = body.attr('style')?.trim() || ''
    const root = $('<div data-4gms-email-root=""></div>')
    root.attr('style', `width: 100%; box-sizing: border-box;${bodyStyle ? ` ${bodyStyle}` : ''}`)
    root.append(body.contents())
    body.empty().append(root)
    body.attr('style', 'margin: 0; padding: 0;')
  }

  return $.html()
}

export const renderEmailTemplateForDelivery = (template: EmailTemplate, variables: Record<string, string>) => {
  const rendered = renderEmailTemplate(template, variables)
  return { ...rendered, html: prepareEmailHtmlForDelivery(rendered.html) }
}

const htmlToText = (html: string) => html
  .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
  .replace(/<br\s*\/?>/gi, '\n')
  .replace(/<\/p>|<\/h\d>|<\/div>|<\/main>/gi, '\n')
  .replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/g, ' ')
  .replace(/&amp;/g, '&')
  .replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"')
  .replace(/&#039;/g, "'")
  .replace(/\n{3,}/g, '\n\n')
  .trim()

const parseDeliveryInput = (
  input: unknown,
  current: StoredEmailDeliverySettings,
  encryptionKey: Buffer,
  environmentSmtpUser?: string,
  environmentSmtpPassword?: string
): StoredEmailDeliverySettings => {
  if (!input || typeof input !== 'object') throw new Error('Configuration d’envoi invalide')
  const record = input as Record<string, unknown>

  const fromName = validateShortText(record.fromName, 'Nom d’expéditeur', 100)
  const fromAddress = normalizeEmail(record.fromAddress)
  const smtpHost = typeof record.smtpHost === 'string' ? record.smtpHost.trim().toLocaleLowerCase('en') : ''
  const smtpPort = typeof record.smtpPort === 'number' ? record.smtpPort : Number.parseInt(String(record.smtpPort ?? ''), 10)
  const smtpSecure = record.smtpSecure === true
  const smtpUser = typeof record.smtpUser === 'string' ? record.smtpUser.trim() : ''

  if (/\r|\n/.test(fromName)) throw new Error('Nom d’expéditeur invalide')

  if (!smtpHost || smtpHost.length > 253 || !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(smtpHost)) {
    throw new Error('Serveur SMTP invalide')
  }
  if (!Number.isInteger(smtpPort) || smtpPort < 1 || smtpPort > 65_535) throw new Error('Port SMTP invalide')
  if (smtpUser.length > 254) throw new Error('Identifiant SMTP invalide')

  const rawPassword = typeof record.smtpPassword === 'string' ? record.smtpPassword : ''
  if (rawPassword.length > 1_000) throw new Error('Mot de passe SMTP invalide')
  const userChanged = smtpUser !== current.smtpUser
  const smtpPassword = rawPassword
    ? encryptValue(rawPassword, encryptionKey)
    : userChanged ? null : current.smtpPassword
  const hasEnvironmentPassword = Boolean(environmentSmtpPassword) && smtpUser === (environmentSmtpUser || '')

  if (smtpUser && !smtpPassword && !hasEnvironmentPassword) {
    throw new Error('Renseigne le mot de passe SMTP associé à cet identifiant')
  }

  return {
    method: 'smtp',
    fromName,
    fromAddress,
    smtpHost,
    smtpPort: Number.isInteger(smtpPort) ? smtpPort : 587,
    smtpSecure,
    smtpUser,
    smtpPassword
  }
}

// Persist editable email templates and deliver reset messages through the required SMTP server.
export class EmailService implements EmailServiceActions {
  private readonly publicUrl: string
  private readonly timezone: string
  private readonly ttlMinutes: number

  constructor(
    private readonly database: AppDatabase,
    private readonly encryptionKey: Buffer,
    private readonly config: AppConfig
  ) {
    this.publicUrl = (config.appPublicUrl || (config.isProduction ? 'https://4gms.mwserver.fr' : `http://localhost:${config.port}`)).replace(/\/+$/, '')
    this.timezone = config.timezone || 'Europe/Paris'
    this.ttlMinutes = config.passwordResetTtlMinutes || 60
  }

  isConfigured = () => {
    const delivery = this.getDelivery()
    return Boolean(
      delivery.smtpHost
      && delivery.fromAddress
      && (!delivery.smtpUser || this.hasSmtpPassword(delivery))
    )
  }

  private getDefaultDelivery = (): StoredEmailDeliverySettings => ({
    method: 'smtp',
    fromName: '4GMs',
    fromAddress: getConfiguredFromAddress(this.config.smtpFrom, this.config.smtpUser),
    smtpHost: this.config.smtpHost || '',
    smtpPort: this.config.smtpPort || 587,
    smtpSecure: this.config.smtpSecure === true,
    smtpUser: this.config.smtpUser || '',
    smtpPassword: null
  })

  private getDelivery = () => {
    const stored = parseJson<StoredEmailDeliverySettings>(getSetting(this.database, DELIVERY_SETTING_KEY))
    const fallback = this.getDefaultDelivery()
    if (!stored) return fallback

    if (stored.method !== 'smtp') {
      return {
        ...fallback,
        fromName: typeof stored.fromName === 'string' && stored.fromName.trim() ? stored.fromName : fallback.fromName,
        fromAddress: typeof stored.fromAddress === 'string' && stored.fromAddress.trim() ? stored.fromAddress : fallback.fromAddress
      }
    }

    return {
      ...fallback,
      ...stored,
      method: 'smtp' as const,
      smtpPassword: stored.smtpPassword || null
    }
  }

  private hasSmtpPassword = (delivery: StoredEmailDeliverySettings) => Boolean(
    delivery.smtpPassword
    || (this.config.smtpPassword && delivery.smtpUser === (this.config.smtpUser || ''))
  )

  private getSmtpPassword = (delivery: StoredEmailDeliverySettings) => {
    if (delivery.smtpPassword) return decryptValue(delivery.smtpPassword, this.encryptionKey)
    if (delivery.smtpUser === (this.config.smtpUser || '')) return this.config.smtpPassword || ''
    return ''
  }

  private getTemplates = (): Record<EmailTemplateKey, EmailTemplate> => {
    const stored = parseJson<Partial<Record<EmailTemplateKey, EmailTemplate>>>(getSetting(this.database, TEMPLATE_SETTING_KEY))
    try {
      return { passwordReset: validateEmailTemplate(stored?.passwordReset || DEFAULT_PASSWORD_RESET_TEMPLATE) }
    } catch {
      return { passwordReset: DEFAULT_PASSWORD_RESET_TEMPLATE }
    }
  }

  private toPublicDelivery = (delivery: StoredEmailDeliverySettings): PublicEmailDeliverySettings => ({
    method: delivery.method,
    fromName: delivery.fromName,
    fromAddress: delivery.fromAddress,
    smtpHost: delivery.smtpHost,
    smtpPort: delivery.smtpPort,
    smtpSecure: delivery.smtpSecure,
    smtpUser: delivery.smtpUser,
    hasSmtpPassword: this.hasSmtpPassword(delivery)
  })

  private buildVariables = (context: RenderContext, fromAddress: string) => {
    const expiresAt = new Date(context.requestedAt.getTime() + context.expiresInMinutes * 60 * 1000)
    let instanceHost = '4GMs'
    try {
      instanceHost = new URL(this.publicUrl).host
    } catch {
      // Keep a readable fallback for malformed legacy runtime configuration.
    }

    return {
      app_name: '4GMs',
      app_url: this.publicUrl,
      login_url: `${this.publicUrl}/login`,
      instance_host: instanceHost,
      user_id: String(context.userId),
      user_email: context.email,
      recipient_email: context.email,
      user_name: getUserName(context.email),
      email_domain: context.email.split('@')[1] || '',
      is_admin: context.isAdmin ? 'Oui' : 'Non',
      reset_url: context.resetUrl,
      expires_in_minutes: String(context.expiresInMinutes),
      expiration_minutes: String(context.expiresInMinutes),
      expires_at: formatDateTime(expiresAt, this.timezone),
      requested_at: formatDateTime(context.requestedAt, this.timezone),
      requested_date: formatDateTime(context.requestedAt, this.timezone, true),
      requested_time: formatTime(context.requestedAt, this.timezone),
      current_year: String(context.requestedAt.getFullYear()),
      support_email: fromAddress
    }
  }

  private createSampleContext = (userId?: number): RenderContext => {
    const user = userId ? findUserById(this.database, userId) : undefined
    const requestedAt = new Date()
    return {
      userId: user?.id || 42,
      email: user?.email || 'camille@example.com',
      isAdmin: user?.is_admin === 1,
      resetUrl: `${this.publicUrl}/login?passwordResetToken=exemple-personnel`,
      expiresInMinutes: this.ttlMinutes,
      requestedAt
    }
  }

  getAdminConfiguration = (sampleUserId?: number) => {
    const delivery = this.getDelivery()
    const templates = this.getTemplates()
    const sampleVariables = this.buildVariables(this.createSampleContext(sampleUserId), delivery.fromAddress)

    return {
      delivery: this.toPublicDelivery(delivery),
      templates,
      defaultTemplates: { passwordReset: DEFAULT_PASSWORD_RESET_TEMPLATE },
      variables: EMAIL_TEMPLATE_VARIABLES,
      sampleVariables,
      preview: renderEmailTemplateForDelivery(templates.passwordReset, sampleVariables)
    }
  }

  private validateConfiguration = (input: AdminEmailConfigurationInput) => {
    const currentDelivery = this.getDelivery()
    const delivery = parseDeliveryInput(
      input.delivery,
      currentDelivery,
      this.encryptionKey,
      this.config.smtpUser,
      this.config.smtpPassword
    )
    if (!input.templates || typeof input.templates !== 'object') throw new Error('Templates email invalides')
    const templatesInput = input.templates as Record<string, unknown>
    const templates = { passwordReset: validateEmailTemplate(templatesInput.passwordReset) }
    return { delivery, templates }
  }

  saveAdminConfiguration = (input: AdminEmailConfigurationInput, sampleUserId?: number) => {
    const validated = this.validateConfiguration(input)
    const transaction = this.database.transaction(() => {
      setSetting(this.database, DELIVERY_SETTING_KEY, JSON.stringify(validated.delivery))
      setSetting(this.database, TEMPLATE_SETTING_KEY, JSON.stringify(validated.templates))
    })
    transaction()
    return this.getAdminConfiguration(sampleUserId)
  }

  private createSmtpTransport = (delivery: StoredEmailDeliverySettings) => {
    const password = this.getSmtpPassword(delivery)
    return nodemailer.createTransport({
      host: delivery.smtpHost,
      port: delivery.smtpPort,
      secure: delivery.smtpSecure,
      ...(delivery.smtpUser ? { auth: { user: delivery.smtpUser, pass: password } } : {}),
      connectionTimeout: 15_000,
      greetingTimeout: 15_000,
      socketTimeout: 30_000
    })
  }

  private sendMessage = async (
    delivery: StoredEmailDeliverySettings,
    message: { to: string; subject: string; html: string; text: string }
  ) => {
    const from = { name: delivery.fromName, address: delivery.fromAddress }
    const transporter = this.createSmtpTransport(delivery)
    try {
      await transporter.sendMail({ ...message, from })
    } catch (error) {
      throw createSmtpDeliveryError(error, delivery, 'send')
    } finally {
      transporter.close()
    }
  }

  testSmtpConnection = async (input: unknown) => {
    const delivery = parseDeliveryInput(
      input,
      this.getDelivery(),
      this.encryptionKey,
      this.config.smtpUser,
      this.config.smtpPassword
    )
    const transporter = this.createSmtpTransport(delivery)
    try {
      await transporter.verify()
      return { host: delivery.smtpHost, port: delivery.smtpPort, secure: delivery.smtpSecure }
    } catch (error) {
      throw createSmtpDeliveryError(error, delivery, 'connection')
    } finally {
      transporter.close()
    }
  }

  send = async (email: PasswordResetEmail) => {
    const delivery = this.getDelivery()
    const template = this.getTemplates().passwordReset
    const requestedAt = email.requestedAt ? new Date(email.requestedAt) : new Date()
    const variables = this.buildVariables({
      userId: email.userId,
      email: email.to,
      isAdmin: email.isAdmin,
      resetUrl: email.resetUrl,
      expiresInMinutes: email.expiresInMinutes,
      requestedAt
    }, delivery.fromAddress)
    const rendered = renderEmailTemplateForDelivery(template, variables)
    await this.sendMessage(delivery, {
      to: email.to,
      subject: rendered.subject,
      html: rendered.html,
      text: htmlToText(rendered.html)
    })
  }

  sendTest = async (userId: number, input: AdminEmailConfigurationInput) => {
    const user = findUserById(this.database, userId)
    if (!user) throw new Error('Compte destinataire introuvable')
    const { delivery, templates } = this.validateConfiguration(input)
    const variables = this.buildVariables({
      userId: user.id,
      email: user.email,
      isAdmin: user.is_admin === 1,
      resetUrl: `${this.publicUrl}/login?passwordResetToken=test-sans-validite`,
      expiresInMinutes: this.ttlMinutes,
      requestedAt: new Date()
    }, delivery.fromAddress)
    const rendered = renderEmailTemplateForDelivery(templates.passwordReset, variables)
    await this.sendMessage(delivery, {
      to: user.email,
      subject: `[TEST] ${rendered.subject}`,
      html: rendered.html,
      text: htmlToText(rendered.html)
    })
    return { recipient: user.email, method: delivery.method }
  }
}
