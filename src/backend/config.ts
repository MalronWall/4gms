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

  return {
    host: process.env.HOST || '0.0.0.0',
    port: parsePositiveInteger(process.env.PORT, 3000),
    dataDir: path.resolve(process.env.DATA_DIR || './data'),
    cookieSecure: process.env.COOKIE_SECURE === 'true',
    sessionTtlDays: parsePositiveInteger(process.env.SESSION_TTL_DAYS, 30),
    timezone: process.env.APP_TIMEZONE || 'Europe/Paris',
    encryptionKey: process.env.APP_ENCRYPTION_KEY || undefined,
    vapidSubject: process.env.VAPID_SUBJECT || 'mailto:noreply@4gms.local',
    isProduction
  }
}
