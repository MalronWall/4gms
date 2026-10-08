import { createHash, randomBytes } from 'node:crypto'
import type { AppConfig } from '../config.js'
import {
  deletePasswordResetToken,
  findPasswordResetToken,
  findUserByEmail,
  findUserById,
  replacePasswordResetToken,
  updateUserPassword,
  type AppDatabase
} from '../lib/database.js'
import { hashSecret } from '../lib/password.js'
import { validatePassword } from '../lib/validation.js'
import { LogService } from './logService.js'

export interface PasswordResetEmail {
  userId: number
  to: string
  isAdmin: boolean
  resetUrl: string
  expiresInMinutes: number
  requestedAt: string
}

export interface PasswordResetMailer {
  isConfigured: () => boolean
  send: (email: PasswordResetEmail) => Promise<void>
}

export interface PasswordResetActions {
  isEmailConfigured: () => boolean
  sendForEmail: (email: string) => Promise<boolean>
  sendForUser: (userId: number) => Promise<void>
  resetPassword: (token: unknown, password: unknown) => Promise<void>
}

const hashResetToken = (token: string) => createHash('sha256').update(token).digest('hex')

// Create single-use recovery links and atomically revoke old sessions after a successful reset.
export class PasswordResetService implements PasswordResetActions {
  private readonly ttlMinutes: number
  private readonly publicUrl: string

  constructor(
    private readonly database: AppDatabase,
    private readonly mailer: PasswordResetMailer,
    private readonly logService: LogService,
    config: Pick<AppConfig, 'appPublicUrl' | 'passwordResetTtlMinutes' | 'port' | 'isProduction'>
  ) {
    this.ttlMinutes = config.passwordResetTtlMinutes || 60
    this.publicUrl = (config.appPublicUrl || (config.isProduction ? 'https://4gms.mwserver.fr' : `http://localhost:${config.port}`)).replace(/\/+$/, '')
  }

  isEmailConfigured = () => this.mailer.isConfigured()

  private ensureConfigured = () => {
    if (!this.mailer.isConfigured()) {
      throw new Error('Le serveur SMTP requis pour les emails de réinitialisation n’est pas encore configuré')
    }
  }

  private sendForAccount = async (user: { id: number; email: string; is_admin: number }) => {
    this.ensureConfigured()
    const token = randomBytes(32).toString('base64url')
    const tokenHash = hashResetToken(token)
    const expiresAt = new Date(Date.now() + this.ttlMinutes * 60 * 1000).toISOString()
    const resetUrl = new URL('/login', this.publicUrl)
    resetUrl.searchParams.set('passwordResetToken', token)
    replacePasswordResetToken(this.database, user.id, tokenHash, expiresAt)

    try {
      await this.mailer.send({
        userId: user.id,
        to: user.email,
        isAdmin: user.is_admin === 1,
        resetUrl: resetUrl.toString(),
        expiresInMinutes: this.ttlMinutes,
        requestedAt: new Date().toISOString()
      })
      this.logService.write('ok', 'auth', 'Email de réinitialisation du mot de passe envoyé', { userId: user.id })
    } catch (error) {
      deletePasswordResetToken(this.database, tokenHash)
      throw error
    }
  }

  sendForEmail = async (email: string) => {
    this.ensureConfigured()
    const user = findUserByEmail(this.database, email)

    if (!user) {
      return false
    }

    await this.sendForAccount(user)
    return true
  }

  sendForUser = async (userId: number) => {
    const user = findUserById(this.database, userId)

    if (!user) {
      throw new Error('Compte introuvable')
    }

    await this.sendForAccount(user)
  }

  resetPassword = async (rawToken: unknown, rawPassword: unknown) => {
    if (typeof rawToken !== 'string' || !/^[A-Za-z0-9_-]{40,100}$/.test(rawToken)) {
      throw new Error('Ce lien de réinitialisation est invalide ou a expiré')
    }

    const password = validatePassword(rawPassword)
    const tokenHash = hashResetToken(rawToken)
    const token = findPasswordResetToken(this.database, tokenHash)

    if (!token) {
      throw new Error('Ce lien de réinitialisation est invalide ou a expiré')
    }

    const passwordHash = await hashSecret(password)
    const transaction = this.database.transaction(() => {
      const currentToken = findPasswordResetToken(this.database, tokenHash)
      if (!currentToken) throw new Error('Ce lien de réinitialisation est invalide ou a expiré')
      updateUserPassword(this.database, currentToken.userId, passwordHash)
    })
    transaction()
    this.logService.write('ok', 'auth', 'Mot de passe réinitialisé et sessions révoquées', { userId: token.userId })
  }
}
