import { existsSync } from 'node:fs'
import path from 'node:path'


// Load a local .env file when present without overriding already-defined environment variables.
const loadLocalEnvironment = () => {
  const envPath = path.resolve('.env')

  if (existsSync(envPath)) {
    process.loadEnvFile(envPath)
  }
}

loadLocalEnvironment()

export interface AppConfig {
  host: string
  port: number
  dataDir: string
  cookieSecure: boolean
  sessionTtlDays: number
  timezone: string
  encryptionKey?: string
  vapidSubject?: string
  appPublicUrl?: string
  smtpHost?: string
  smtpPort?: number
  smtpSecure?: boolean
  smtpUser?: string
  smtpPassword?: string
  smtpFrom?: string
  passwordResetTtlMinutes?: number
  isProduction: boolean
}

// Parse a positive integer environment variable with a fallback.
const parsePositiveInteger = (value: string | undefined, fallback: number) => {
  const parsed = Number.parseInt(value ?? '', 10)

  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

// Load runtime configuration from environment variables.
export const loadConfig = (): AppConfig => {
  const isProduction = process.env.NODE_ENV === 'production'
  const port = parsePositiveInteger(process.env.PORT, 3000)

  return {
    host: process.env.HOST || '0.0.0.0',
    port,
    dataDir: path.resolve(process.env.DATA_DIR || './data'),
    cookieSecure: process.env.COOKIE_SECURE === 'true',
    sessionTtlDays: parsePositiveInteger(process.env.SESSION_TTL_DAYS, 30),
    timezone: process.env.APP_TIMEZONE || 'Europe/Paris',
    encryptionKey: process.env.APP_ENCRYPTION_KEY || undefined,
    vapidSubject: process.env.VAPID_SUBJECT || 'mailto:noreply@4gms.local',
    appPublicUrl: (process.env.APP_PUBLIC_URL || (isProduction ? 'https://4gms.mwserver.fr' : `http://localhost:${port}`)).replace(/\/+$/, ''),
    smtpHost: process.env.SMTP_HOST || undefined,
    smtpPort: parsePositiveInteger(process.env.SMTP_PORT, 587),
    smtpSecure: process.env.SMTP_SECURE === 'true',
    smtpUser: process.env.SMTP_USER || undefined,
    smtpPassword: process.env.SMTP_PASSWORD || undefined,
    smtpFrom: process.env.SMTP_FROM || undefined,
    passwordResetTtlMinutes: parsePositiveInteger(process.env.PASSWORD_RESET_TTL_MINUTES, 60),
    isProduction
  }
}
