import { createHash, randomBytes } from 'node:crypto'
import type { FastifyReply, FastifyRequest } from 'fastify'
import type { AppConfig } from '../config.js'
import {
  createSession,
  deleteSession,
  findUserBySessionHash,
  touchUserLastLogin,
  type AppDatabase
} from './database.js'
import type { AuthenticatedUser } from '../types.js'

export const SESSION_COOKIE_NAME = '4gms_session'

// Hash a raw session token before database storage or lookup.
export const hashSessionToken = (token: string) => createHash('sha256').update(token).digest('hex')

// Create a persistent login session and set its HttpOnly cookie.
export const createLoginSession = (
  database: AppDatabase,
  config: AppConfig,
  reply: FastifyReply,
  userId: number
) => {
  const token = randomBytes(32).toString('base64url')
  const expiresAt = new Date(Date.now() + config.sessionTtlDays * 24 * 60 * 60 * 1000)
  createSession(database, hashSessionToken(token), userId, expiresAt.toISOString())
  touchUserLastLogin(database, userId)

  reply.setCookie(SESSION_COOKIE_NAME, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: config.cookieSecure,
    maxAge: config.sessionTtlDays * 24 * 60 * 60
  })
}

// Resolve the current authenticated user from the session cookie.
export const getCurrentUser = (
  database: AppDatabase,
  request: FastifyRequest
): AuthenticatedUser | null => {
  const token = request.cookies[SESSION_COOKIE_NAME]

  if (!token) {
    return null
  }

  return findUserBySessionHash(database, hashSessionToken(token))
}

// Require any authenticated user or return a 401 response.
export const requireUser = (
  database: AppDatabase,
  request: FastifyRequest,
  reply: FastifyReply
) => {
  const user = getCurrentUser(database, request)

  if (!user) {
    reply.code(401).send({ message: 'Authentification requise' })
    return null
  }

  touchUserLastLogin(database, user.id)
  return user
}

// Require an administrator or return a 403 response.
export const requireAdmin = (
  database: AppDatabase,
  request: FastifyRequest,
  reply: FastifyReply
) => {
  const user = requireUser(database, request, reply)

  if (!user) {
    return null
  }

  if (!user.isAdmin) {
    reply.code(403).send({ message: 'Accès administrateur requis' })
    return null
  }

  return user
}

// Delete the active login session and clear its browser cookie.
export const clearLoginSession = (
  database: AppDatabase,
  config: AppConfig,
  request: FastifyRequest,
  reply: FastifyReply
) => {
  const token = request.cookies[SESSION_COOKIE_NAME]

  if (token) {
    deleteSession(database, hashSessionToken(token))
  }

  reply.clearCookie(SESSION_COOKIE_NAME, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: config.cookieSecure
  })
}
