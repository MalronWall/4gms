import type { FastifyInstance, FastifyReply } from 'fastify'
import type { AppConfig } from '../config.js'
import {
  addUserLocationAffiliation,
  countUsers,
  createUser,
  findUserByEmail,
  revertSessionImpersonation,
  type AppDatabase
} from '../lib/database.js'
import { clearLoginSession, createLoginSession, getCurrentUser, hashSessionToken, renewLoginSession, requireUser, SESSION_COOKIE_NAME } from '../lib/auth.js'
import { hashSecret, verifySecret } from '../lib/password.js'
import { findLocationIdByRegistrationCode } from '../services/registrationCodeService.js'
import { normalizeEmail, validatePassword, validateRegistrationCode } from '../lib/validation.js'
import { LogService } from '../services/logService.js'
import { prefersBackgroundTask, type BackgroundTasks } from '../services/backgroundTasks.js'
import type { PasswordResetActions } from '../services/passwordResetService.js'


interface AuthBody {
  email?: unknown
  password?: unknown
  registrationCode?: unknown
  token?: unknown
}

// Convert unknown validation failures into concise client-facing errors.
const sendValidationError = (reply: FastifyReply, error: unknown) => {
  const message = error instanceof Error ? error.message : 'Requête invalide'
  return reply.code(400).send({ message })
}

// Register local account setup, registration and session routes.
export const registerAuthRoutes = (
  app: FastifyInstance,
  database: AppDatabase,
  config: AppConfig,
  logService: LogService,
  passwordResetService: PasswordResetActions,
  tasks: BackgroundTasks
) => {
  tasks.register<number>('password-recovery', async userId => {
    try {
      await passwordResetService.sendForUser(userId)
      return { type: 'success', message: 'Email de réinitialisation envoyé.' }
    } catch {
      logService.write('error', 'auth', 'Échec de l’envoi de l’email de réinitialisation', { userId })
      return { type: 'error', message: 'Impossible d’envoyer l’email de réinitialisation.' }
    }
  })

  app.get('/api/setup/status', async () => ({
    needsSetup: countUsers(database) === 0
  }))

  app.post('/api/setup', {
    config: { rateLimit: { max: 10, timeWindow: '1 minute' } }
  }, async (request, reply) => {
    try {
      if (countUsers(database) > 0) {
        return reply.code(409).send({ message: 'La configuration initiale est déjà terminée' })
      }

      const body = request.body as AuthBody
      const email = normalizeEmail(body.email)
      const password = validatePassword(body.password)
      const passwordHash = await hashSecret(password)

      const transaction = database.transaction(() => {
        if (countUsers(database) > 0) {
          throw new Error('setup_already_completed')
        }

        return createUser(database, email, passwordHash, true)
      })

      let userId: number

      try {
        userId = transaction()
      } catch (error) {
        if (error instanceof Error && error.message === 'setup_already_completed') {
          return reply.code(409).send({ message: 'La configuration initiale est déjà terminée' })
        }
        throw error
      }

      createLoginSession(database, config, reply, userId)
      logService.write('ok', 'auth', 'Compte administrateur initial créé', { userId })

      return {
        user: {
          id: userId,
          email,
          isAdmin: true
        }
      }
    } catch (error) {
      return sendValidationError(reply, error)
    }
  })

  app.post('/api/auth/register', {
    config: { rateLimit: { max: 8, timeWindow: '10 minutes' } }
  }, async (request, reply) => {
    try {
      if (countUsers(database) === 0) {
        return reply.code(409).send({ message: 'Le premier compte administrateur doit être créé avant toute inscription' })
      }

      const body = request.body as AuthBody
      const email = normalizeEmail(body.email)
      const password = validatePassword(body.password)
      const registrationCode = validateRegistrationCode(body.registrationCode)
      const locationId = await findLocationIdByRegistrationCode(database, registrationCode)

      if (!locationId) {
        return reply.code(403).send({ message: 'Code d’inscription invalide ou aucun établissement ne l’utilise actuellement' })
      }

      if (findUserByEmail(database, email)) {
        return reply.code(409).send({ message: 'Un compte existe déjà avec cette adresse email' })
      }

      const passwordHash = await hashSecret(password)
      const transaction = database.transaction(() => {
        const userId = createUser(database, email, passwordHash, false)
        addUserLocationAffiliation(database, userId, locationId)
        return userId
      })
      const userId = transaction()
      createLoginSession(database, config, reply, userId)
      logService.write('ok', 'auth', 'Nouveau compte utilisateur créé', { userId })

      return {
        user: {
          id: userId,
          email,
          isAdmin: false
        }
      }
    } catch (error) {
      return sendValidationError(reply, error)
    }
  })

  app.post('/api/auth/login', {
    config: { rateLimit: { max: 10, timeWindow: '10 minutes' } }
  }, async (request, reply) => {
    const body = request.body as AuthBody
    let email: string
    let password: string

    try {
      email = normalizeEmail(body.email)
      password = validatePassword(body.password)
    } catch {
      return reply.code(401).send({ message: 'Email ou mot de passe incorrect' })
    }

    const row = findUserByEmail(database, email)

    if (!row || !await verifySecret(password, row.password_hash)) {
      logService.write('warning', 'auth', 'Tentative de connexion refusée')
      return reply.code(401).send({ message: 'Email ou mot de passe incorrect' })
    }

    createLoginSession(database, config, reply, row.id)
    logService.write('ok', 'auth', 'Connexion utilisateur réussie', { userId: row.id })

    return {
      user: {
        id: row.id,
        email: row.email,
        isAdmin: row.is_admin === 1
      }
    }
  })

  app.post('/api/auth/password-reset/request', {
    config: { rateLimit: { max: 3, timeWindow: '15 minutes' } }
  }, async (request, reply) => {
    try {
      const email = normalizeEmail((request.body as AuthBody).email)

      if (!passwordResetService.isEmailConfigured()) {
        return reply.code(409).send({ message: 'Le serveur SMTP requis pour la récupération du mot de passe n’est pas encore configuré' })
      }

      const message = 'Si un compte correspond à cette adresse, un email de réinitialisation sera envoyé.'
      if (prefersBackgroundTask(request)) {
        const account = findUserByEmail(database, email)
        if (account) {
          tasks.enqueue({ userId: account.id, actorUserId: account.id }, 'password-recovery', '', account.id)
        }
        return reply.header('Preference-Applied', 'respond-async').code(202).send({ success: true, message })
      }

      await passwordResetService.sendForEmail(email)
      return {
        success: true,
        message: 'Si un compte correspond à cette adresse, un email de réinitialisation vient d’être envoyé.'
      }
    } catch (error) {
      logService.write('error', 'auth', 'Échec de demande de réinitialisation du mot de passe', {
        message: error instanceof Error ? error.message : 'Erreur inconnue'
      })
      return sendValidationError(reply, error)
    }
  })

  app.post('/api/auth/password-reset/confirm', {
    config: { rateLimit: { max: 5, timeWindow: '15 minutes' } }
  }, async (request, reply) => {
    try {
      const body = request.body as AuthBody
      await passwordResetService.resetPassword(body.token, body.password)
      return { success: true, message: 'Ton mot de passe a été modifié. Tu peux maintenant te connecter.' }
    } catch (error) {
      return sendValidationError(reply, error)
    }
  })

  app.post('/api/auth/revert-admin', async (request, reply) => {
    const token = request.cookies[SESSION_COOKIE_NAME]

    if (!token) {
      return reply.code(401).send({ message: 'Session introuvable' })
    }

    const reverted = revertSessionImpersonation(database, hashSessionToken(token))

    if (!reverted) {
      return reply.code(409).send({ message: 'Aucun mode « Voir en tant que » actif' })
    }

    const admin = getCurrentUser(database, request)
    logService.write('info', 'admin', 'Retour au compte administrateur', { userId: admin?.id ?? null })
    return { success: true, user: admin }
  })

  app.post('/api/auth/logout', async (request, reply) => {
    const currentUser = getCurrentUser(database, request)
    clearLoginSession(database, config, request, reply)

    if (currentUser) {
      logService.write('info', 'auth', 'Déconnexion utilisateur', { userId: currentUser.id })
    }

    return { success: true }
  })

  app.get('/api/auth/me', async (request, reply) => {
    const user = requireUser(database, request, reply)

    if (!user) {
      return
    }

    reply.header('Cache-Control', 'no-store')
    renewLoginSession(database, config, request, reply)
    return { user }
  })
}
