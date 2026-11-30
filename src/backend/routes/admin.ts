import { getBackgroundTaskScope, prefersBackgroundTask, type BackgroundTasks } from '../services/backgroundTasks.js'
import { listPlanningSyncRuns } from '../services/planningSyncHistory.js'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { hashSessionToken, requireAdmin, SESSION_COOKIE_NAME } from '../lib/auth.js'
import {
  countAdmins,
  countUnreadNotificationHistoryErrors,
  deleteLocation,
  deleteUser,
  deleteUserGmProfile,
  findLocationById,
  gmMemberExists,
  getNotificationHistoryRetryTarget,
  listAdminUsers,
  listGmMembers,
  listLocations,
  listNotificationHistory,
  listNotificationHistoryUsers,
  markNotificationHistoryErrorsRead,
  replaceUserLocationAffiliations,
  setLocationRegistrationCode,
  setUserAdmin,
  startSessionImpersonation,
  updateUserPassword,
  updateLocationConnectionStatus,
  upsertUserGmProfile,
  userExists,
  type AppDatabase
} from '../lib/database.js'
import { encryptValue } from '../lib/encryption.js'
import { hashSecret } from '../lib/password.js'
import { validatePassword, validateRegistrationCode } from '../lib/validation.js'
import { findLocationIdByRegistrationCode } from '../services/registrationCodeService.js'
import { LogService } from '../services/logService.js'
import { NotificationService } from '../services/notificationService.js'
import { realtimeService } from '../services/realtimeService.js'
import type { PasswordResetActions } from '../services/passwordResetService.js'
import {
  createLocation,
  editLocation,
  getAdminLocationView,
  syncLocationMembers,
  testEditedLocationConnection,
  testLocationConnection,
  type LocationConnectionInput
} from '../services/locationService.js'

interface NumericIdParams {
  id: string
}

interface AdminProfileInput {
  locationId?: unknown
  gmExternalId?: unknown
}

interface AdminUserUpdateInput {
  isAdmin?: unknown
  affiliationLocationIds?: unknown
  profiles?: unknown
  password?: unknown
}

interface AdminImpersonationInput {
  userId?: unknown
  mode?: unknown
}

interface AdminCustomNotificationInput {
  userId?: unknown
  userIds?: unknown
  title?: unknown
  body?: unknown
}

// Parse and validate a numeric route identifier.
const parseNumericId = (value: string, label: string) => {
  const id = Number.parseInt(value, 10)

  if (!Number.isInteger(id) || id <= 0) {
    throw new Error(`${label} invalide`)
  }

  return id
}

// Return a concise backend error without leaking credentials or raw upstream responses.
const sendOperationError = (reply: FastifyReply, error: unknown) => {
  const message = error instanceof Error ? error.message : 'Erreur inconnue'
  return reply.code(400).send({ message })
}

// Normalize and validate the complete set of user profile changes before writing anything.
const validateUserProfiles = (database: AppDatabase, value: unknown) => {
  if (!Array.isArray(value)) {
    throw new Error('Paramètres utilisateur invalides')
  }

  return value.map(rawProfile => {
    if (!rawProfile || typeof rawProfile !== 'object') {
      throw new Error('Paramètre utilisateur invalide')
    }

    const profile = rawProfile as AdminProfileInput
    const locationId = typeof profile.locationId === 'number'
      ? profile.locationId
      : Number.parseInt(String(profile.locationId ?? ''), 10)
    const gmExternalId = typeof profile.gmExternalId === 'string' ? profile.gmExternalId.trim() : ''

    if (!Number.isInteger(locationId) || locationId <= 0 || !findLocationById(database, locationId)) {
      throw new Error('Établissement invalide dans les paramètres utilisateur')
    }

    if (gmExternalId && !gmMemberExists(database, locationId, gmExternalId)) {
      throw new Error('Game Master invalide dans les paramètres utilisateur')
    }

    return { locationId, gmExternalId }
  })
}

// Normalize and validate the complete set of account affiliations before writing anything.
const validateUserAffiliations = (database: AppDatabase, value: unknown) => {
  if (!Array.isArray(value)) {
    throw new Error('Affiliations utilisateur invalides')
  }

  const locationIds = value.map(rawLocationId => {
    const locationId = typeof rawLocationId === 'number'
      ? rawLocationId
      : Number.parseInt(String(rawLocationId ?? ''), 10)

    if (!Number.isInteger(locationId) || locationId <= 0 || !findLocationById(database, locationId)) {
      throw new Error('Établissement invalide dans les affiliations utilisateur')
    }

    return locationId
  })

  return [...new Set(locationIds)]
}

// Register administrator-only location, account and security settings routes.
export const registerAdminRoutes = (
  app: FastifyInstance,
  database: AppDatabase,
  encryptionKey: Buffer,
  logService: LogService,
  notificationService: NotificationService,
  passwordResetService: PasswordResetActions,
  tasks: BackgroundTasks
) => {
  const sendPasswordResetEmail = async (userId: number, adminUserId: number) => {
    await passwordResetService.sendForUser(userId)
    logService.write('ok', 'admin', 'Email de réinitialisation demandé par un administrateur', { adminUserId, userId })
  }

  tasks.register<number>('password-reset-email', async (targetUserId, { userId }) => {
    try {
      await sendPasswordResetEmail(targetUserId, userId)
      return { type: 'success', message: 'Email de réinitialisation envoyé.' }
    } catch (error) {
      return {
        type: 'error',
        status: 400,
        message: error instanceof Error ? error.message : 'Impossible d’envoyer l’email de réinitialisation'
      }
    }
  })

  app.get<{ Querystring: { page?: string; pageSize?: string; status?: string; search?: string } }>('/api/admin/planning-sync/history', async (request, reply) => {
    if (!requireAdmin(database, request, reply)) return
    const { page, pageSize, status, search } = request.query
    return listPlanningSyncRuns(
      database,
      Math.max(1, Number.parseInt(page || '', 10) || 1),
      Math.min(100, Math.max(1, Number.parseInt(pageSize || '', 10) || 20)),
      status === 'ok' || status === 'error' || status === 'running' ? status : '',
      String(search || '').trim().slice(0, 200)
    )
  })

  app.get('/api/admin/locations', async (request, reply) => {
    if (!requireAdmin(database, request, reply)) {
      return
    }

    return {
      locations: listLocations(database)
        .map(location => getAdminLocationView(database, encryptionKey, location.id))
        .filter(Boolean)
    }
  })

  app.post('/api/admin/locations/test', {
    config: { rateLimit: { max: 20, timeWindow: '5 minutes' } }
  }, async (request, reply) => {
    if (!requireAdmin(database, request, reply)) {
      return
    }

    try {
      const result = await testLocationConnection(request.body as LocationConnectionInput)
      logService.write('ok', 'admin', 'Test de connexion 4escape réussi', { premiseCount: result.premiseCount, gmCount: result.gmCount })
      return result
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Erreur inconnue'
      logService.write('error', 'admin', 'Test de connexion 4escape échoué', { message })
      return sendOperationError(reply, error)
    }
  })

  app.post('/api/admin/locations', async (request, reply) => {
    if (!requireAdmin(database, request, reply)) {
      return
    }

    try {
      const result = await createLocation(database, encryptionKey, request.body as LocationConnectionInput)
      logService.write('ok', 'admin', 'Établissement 4escape ajouté', { locationId: result.locationId, premiseCount: result.premiseCount, gmCount: result.gmCount })
      realtimeService.publish({ type: 'locations-updated', locationId: result.locationId })
      return reply.code(201).send(result)
    } catch (error) {
      return sendOperationError(reply, error)
    }
  })

  app.put<{ Params: NumericIdParams }>('/api/admin/locations/:id', async (request, reply) => {
    if (!requireAdmin(database, request, reply)) {
      return
    }

    try {
      const locationId = parseNumericId(request.params.id, 'Identifiant d’établissement')
      const result = await editLocation(database, encryptionKey, locationId, request.body as LocationConnectionInput)
      logService.write('ok', 'admin', 'Établissement 4escape modifié', { locationId, premiseCount: result.premiseCount, gmCount: result.gmCount })
      realtimeService.publish({ type: 'locations-updated', locationId })
      return result
    } catch (error) {
      return sendOperationError(reply, error)
    }
  })

  app.delete<{ Params: NumericIdParams }>('/api/admin/locations/:id', async (request, reply) => {
    if (!requireAdmin(database, request, reply)) {
      return
    }

    try {
      const locationId = parseNumericId(request.params.id, 'Identifiant d’établissement')
      const escapeName = findLocationById(database, locationId)?.label || `Établissement #${locationId}`
      deleteLocation(database, locationId)
      logService.write('warning', 'admin', 'Établissement 4escape supprimé', { locationId, escapeName })
      realtimeService.publish({ type: 'locations-updated', locationId })
      return { success: true }
    } catch (error) {
      return sendOperationError(reply, error)
    }
  })

  app.post<{ Params: NumericIdParams }>('/api/admin/locations/:id/test', async (request, reply) => {
    if (!requireAdmin(database, request, reply)) {
      return
    }

    let locationId: number | null = null

    try {
      locationId = parseNumericId(request.params.id, 'Identifiant d’établissement')
      const result = await testEditedLocationConnection(
        database,
        encryptionKey,
        locationId,
        request.body as Partial<LocationConnectionInput>
      )
      updateLocationConnectionStatus(database, locationId, true)
      logService.write('ok', 'admin', 'Test d’un établissement enregistré réussi', { locationId, premiseCount: result.premiseCount, gmCount: result.gmCount })
      return result
    } catch (error) {
      if (locationId !== null) {
        updateLocationConnectionStatus(database, locationId, false)
      }
      const message = error instanceof Error ? error.message : 'Erreur inconnue'
      logService.write('error', 'admin', 'Test d’un établissement enregistré échoué', { locationId, message })
      return sendOperationError(reply, error)
    }
  })

  app.post<{ Params: NumericIdParams }>('/api/admin/locations/:id/sync-members', async (request, reply) => {
    if (!requireAdmin(database, request, reply)) {
      return
    }

    try {
      const locationId = parseNumericId(request.params.id, 'Identifiant d’établissement')
      const members = await syncLocationMembers(database, encryptionKey, locationId)
      logService.write('ok', 'admin', 'Synchronisation des Game Masters terminée', { locationId, gmCount: members.length })
      return { success: true, gmCount: members.length }
    } catch (error) {
      return sendOperationError(reply, error)
    }
  })

  app.post('/api/admin/impersonate', async (request, reply) => {
    const admin = requireAdmin(database, request, reply)

    if (!admin) {
      return
    }

    try {
      const body = request.body as AdminImpersonationInput
      const mode = body.mode === 'new' ? 'new' : 'user'
      const targetUserId = mode === 'new'
        ? admin.id
        : parseNumericId(String(body.userId ?? ''), 'Identifiant utilisateur')

      if (!userExists(database, targetUserId)) {
        return reply.code(404).send({ message: 'Compte introuvable' })
      }

      const token = request.cookies[SESSION_COOKIE_NAME]

      if (!token) {
        return reply.code(401).send({ message: 'Session administrateur introuvable' })
      }

      startSessionImpersonation(database, hashSessionToken(token), admin.id, targetUserId, mode)
      logService.write('info', 'admin', 'Mode « Voir en tant que » activé', {
        adminUserId: admin.id,
        targetUserId,
        previewNewUser: mode === 'new'
      })

      return { success: true }
    } catch (error) {
      return sendOperationError(reply, error)
    }
  })

  app.get('/api/admin/users', async (request, reply) => {
    const admin = requireAdmin(database, request, reply)

    if (!admin) {
      return
    }

    return {
      users: listAdminUsers(database).map(user => ({
        ...user,
        isCurrent: user.id === admin.id
      })),
      locations: listLocations(database).map(location => ({
        id: location.id,
        label: location.label,
        gms: listGmMembers(database, location.id)
      }))
    }
  })

  app.get('/api/admin/notifications/history', async (request, reply) => {
    if (!requireAdmin(database, request, reply)) {
      return
    }

    const query = request.query as {
      user?: unknown
      search?: unknown
      direction?: unknown
      status?: unknown
      perUserLimit?: unknown
      page?: unknown
      pageSize?: unknown
    }
    const userSearch = typeof query.user === 'string' ? query.user.trim().slice(0, 160) : ''
    const search = typeof query.search === 'string' ? query.search.trim().slice(0, 200) : ''
    const direction = query.direction === 'sent' || query.direction === 'received' ? query.direction : 'all'
    const status = query.status === 'ok' || query.status === 'error' ? query.status : 'all'
    const parsedPerUserLimit = typeof query.perUserLimit === 'string' ? Number.parseInt(query.perUserLimit, 10) : 10
    const perUserLimit = Number.isInteger(parsedPerUserLimit) ? Math.min(Math.max(parsedPerUserLimit, 1), 100) : 10
    const parsedPage = typeof query.page === 'string' ? Number.parseInt(query.page, 10) : 1
    const requestedPage = Number.isInteger(parsedPage) ? Math.max(parsedPage, 1) : 1
    const parsedPageSize = typeof query.pageSize === 'string' ? Number.parseInt(query.pageSize, 10) : 20
    const pageSize = [10, 20, 50, 100].includes(parsedPageSize) ? parsedPageSize : 20
    const allEntries = listNotificationHistory(database, {
      userSearch,
      search,
      direction,
      status,
      perUserLimit
    })
    const total = allEntries.length
    const totalPages = Math.max(1, Math.ceil(total / pageSize))
    const page = Math.min(requestedPage, totalPages)

    return {
      entries: allEntries.slice((page - 1) * pageSize, page * pageSize),
      users: listNotificationHistoryUsers(database),
      perUserLimit,
      page,
      pageSize,
      total,
      totalPages
    }
  })

  app.get('/api/admin/notifications/history/unread-errors', async (request, reply) => {
    const admin = requireAdmin(database, request, reply)
    if (!admin) return
    return { count: countUnreadNotificationHistoryErrors(database, admin.id) }
  })

  app.post('/api/admin/notifications/history/read-errors', async (request, reply) => {
    const admin = requireAdmin(database, request, reply)
    if (!admin) return
    markNotificationHistoryErrorsRead(database, admin.id)
    return { success: true, count: 0 }
  })

  app.post<{ Params: { direction: string; id: string } }>('/api/admin/notifications/history/:direction/:id/retry', async (request, reply) => {
    const admin = requireAdmin(database, request, reply)
    if (!admin) return

    const direction = request.params.direction
    const id = Number.parseInt(request.params.id, 10)
    if ((direction !== 'sent' && direction !== 'received') || !Number.isInteger(id) || id <= 0) {
      return reply.code(400).send({ message: 'Notification invalide' })
    }

    const target = getNotificationHistoryRetryTarget(database, direction, id)
    if (!target) return reply.code(404).send({ message: 'Notification introuvable' })
    if (target.recipientUserIds.length === 0) {
      return reply.code(409).send({ message: 'Cette notification ne possède aucun destinataire relançable' })
    }

    const historyBatchId = `retry-${Date.now()}-${admin.id}-${direction}-${id}`
    const reports = []
    for (const recipientUserId of target.recipientUserIds) {
      if (!userExists(database, recipientUserId)) continue
      reports.push(await notificationService.sendToUserDetailed(recipientUserId, {
        title: target.title,
        body: target.body,
        url: target.url || '/planning',
        tag: historyBatchId,
        clickHandler: { behavior: 'navigate', url: target.url || '/planning' }
      }, {
        senderUserId: admin.id,
        historyBatchId,
        isRetry: true
      }))
    }

    const acceptedDevices = reports.reduce((sum, report) => sum + report.acceptedDevices, 0)
    logService.write(acceptedDevices > 0 ? 'ok' : 'warning', 'push', 'Notification relancée depuis l’historique', {
      adminUserId: admin.id,
      sourceHistoryId: id,
      direction,
      recipients: reports.length,
      acceptedDevices
    })
    return { success: true, recipients: reports.length, acceptedDevices }
  })

  app.post('/api/admin/notifications/custom', async (request, reply) => {
    const admin = requireAdmin(database, request, reply)
    if (!admin) return

    const body = request.body as AdminCustomNotificationInput
    const rawUserIds = Array.isArray(body.userIds) ? body.userIds : body.userId !== undefined ? [body.userId] : []
    const userIds = [...new Set(rawUserIds
      .map(value => typeof value === 'number' ? value : Number.parseInt(String(value ?? ''), 10))
      .filter(userId => Number.isInteger(userId) && userId > 0))]
    const title = typeof body.title === 'string' ? body.title.trim() : ''
    const content = typeof body.body === 'string' ? body.body.trim() : ''

    if (userIds.length === 0) {
      return reply.code(400).send({ message: 'Choisis au moins un utilisateur' })
    }
    if (title.length === 0 || title.length > 120) {
      return reply.code(400).send({ message: 'Le titre doit contenir entre 1 et 120 caractères' })
    }
    if (content.length === 0 || content.length > 1000) {
      return reply.code(400).send({ message: 'Le contenu doit contenir entre 1 et 1000 caractères' })
    }

    const usersById = new Map(listAdminUsers(database).map(candidate => [candidate.id, candidate]))
    const recipients = userIds.map(userId => usersById.get(userId)).filter((candidate): candidate is NonNullable<typeof candidate> => Boolean(candidate))
    if (recipients.length !== userIds.length) return reply.code(404).send({ message: 'Un ou plusieurs comptes sont introuvables' })

    const historyBatchId = `admin-custom-${admin.id}-${Date.now()}`
    const deliveries = []
    for (const recipient of recipients) {
      const delivery = await notificationService.sendToUserDetailed(recipient.id, {
        title,
        body: content,
        url: '/planning',
        tag: `${historyBatchId}-${recipient.id}`,
        clickHandler: { behavior: 'navigate', url: '/planning' }
      }, {
        senderUserId: admin.id,
        historyBatchId
      })
      const outcome = delivery.acceptedDevices === 0
        ? 'failed'
        : delivery.failedDevices > 0
          ? 'partial'
          : 'accepted'
      deliveries.push({ recipient, delivery, outcome })
    }

    const delivery = deliveries.reduce((totals, current) => ({
      registeredDevices: totals.registeredDevices + current.delivery.registeredDevices,
      acceptedDevices: totals.acceptedDevices + current.delivery.acceptedDevices,
      failedDevices: totals.failedDevices + current.delivery.failedDevices
    }), { registeredDevices: 0, acceptedDevices: 0, failedDevices: 0 })
    const outcome = delivery.acceptedDevices === 0
      ? 'failed'
      : delivery.failedDevices > 0
        ? 'partial'
        : 'accepted'

    logService.write(outcome === 'accepted' ? 'ok' : 'warning', 'push', 'Notification personnalisée administrateur envoyée', {
      adminUserId: admin.id,
      recipientUserIds: recipients.map(recipient => recipient.id).join(','),
      recipientCount: recipients.length,
      registeredDevices: delivery.registeredDevices,
      acceptedDevices: delivery.acceptedDevices,
      failedDevices: delivery.failedDevices
    })

    return {
      success: delivery.acceptedDevices > 0,
      outcome,
      recipients: deliveries.map(current => ({
        id: current.recipient.id,
        email: current.recipient.email,
        outcome: current.outcome
      })),
      delivery
    }
  })

  app.post<{ Params: NumericIdParams }>('/api/admin/users/:id/password-reset-email', {
    config: { rateLimit: { max: 10, timeWindow: '15 minutes' } }
  }, async (request, reply) => {
    const admin = requireAdmin(database, request, reply)

    if (!admin) return

    try {
      const userId = parseNumericId(request.params.id, 'Identifiant utilisateur')
      if (!userExists(database, userId)) return reply.code(404).send({ message: 'Compte introuvable' })
      if (!passwordResetService.isEmailConfigured()) {
        return reply.code(409).send({ message: 'Le serveur SMTP requis pour la récupération du mot de passe n’est pas encore configuré' })
      }

      if (prefersBackgroundTask(request)) {
        const task = tasks.enqueue(getBackgroundTaskScope(database, request, admin), 'password-reset-email', String(userId), userId)
        return reply.header('Preference-Applied', 'respond-async').code(202).send({ task })
      }
      await sendPasswordResetEmail(userId, admin.id)
      return { success: true }
    } catch (error) {
      return sendOperationError(reply, error)
    }
  })

  app.put<{ Params: NumericIdParams }>('/api/admin/users/:id', async (request, reply) => {
    const admin = requireAdmin(database, request, reply)

    if (!admin) {
      return
    }

    try {
      const userId = parseNumericId(request.params.id, 'Identifiant utilisateur')

      if (!userExists(database, userId)) {
        return reply.code(404).send({ message: 'Compte introuvable' })
      }

      const body = request.body as AdminUserUpdateInput
      const roleChange = typeof body.isAdmin === 'boolean' ? body.isAdmin : null
      const affiliations = body.affiliationLocationIds === undefined
        ? null
        : validateUserAffiliations(database, body.affiliationLocationIds)
      const profiles = body.profiles === undefined ? null : validateUserProfiles(database, body.profiles)
      const password = body.password === undefined || body.password === '' ? null : validatePassword(body.password)
      const passwordHash = password ? await hashSecret(password) : null

      if (roleChange === false && userId === admin.id) {
        return reply.code(400).send({ message: 'Tu ne peux pas retirer ton propre accès administrateur' })
      }

      const target = listAdminUsers(database).find(user => user.id === userId)

      if (target?.isAdmin && roleChange === false && countAdmins(database) <= 1) {
        return reply.code(400).send({ message: 'Il doit rester au moins un administrateur' })
      }

      const transaction = database.transaction(() => {
        if (roleChange !== null) {
          setUserAdmin(database, userId, roleChange)
        }

        if (affiliations) {
          replaceUserLocationAffiliations(database, userId, affiliations)
        }

        if (profiles) {
          for (const profile of profiles) {
            if (profile.gmExternalId) {
              upsertUserGmProfile(database, userId, profile.locationId, profile.gmExternalId)
            } else {
              deleteUserGmProfile(database, userId, profile.locationId)
            }
          }
        }

        if (passwordHash) {
          const activeSessionToken = userId === admin.id ? request.cookies[SESSION_COOKIE_NAME] : undefined
          updateUserPassword(
            database,
            userId,
            passwordHash,
            activeSessionToken ? hashSessionToken(activeSessionToken) : undefined
          )
        }
      })

      transaction()
      return { success: true }
    } catch (error) {
      return sendOperationError(reply, error)
    }
  })

  app.delete<{ Params: NumericIdParams }>('/api/admin/users/:id', async (request, reply) => {
    const admin = requireAdmin(database, request, reply)

    if (!admin) {
      return
    }

    try {
      const userId = parseNumericId(request.params.id, 'Identifiant utilisateur')

      if (userId === admin.id) {
        return reply.code(400).send({ message: 'Tu ne peux pas supprimer ton propre compte depuis cette page' })
      }

      const target = listAdminUsers(database).find(user => user.id === userId)

      if (!target) {
        return reply.code(404).send({ message: 'Compte introuvable' })
      }

      if (target.isAdmin && countAdmins(database) <= 1) {
        return reply.code(400).send({ message: 'Il doit rester au moins un administrateur' })
      }

      deleteUser(database, userId)
      return { success: true }
    } catch (error) {
      return sendOperationError(reply, error)
    }
  })

  app.put<{ Params: NumericIdParams }>('/api/admin/locations/:id/registration-code', async (request, reply) => {
    if (!requireAdmin(database, request, reply)) {
      return
    }

    try {
      const locationId = parseNumericId(request.params.id, 'Identifiant d’établissement')
      const location = findLocationById(database, locationId)

      if (!location) {
        return reply.code(404).send({ message: 'Établissement introuvable' })
      }

      const body = request.body as { registrationCode?: unknown }
      const registrationCode = validateRegistrationCode(body.registrationCode)
      const existingLocationId = await findLocationIdByRegistrationCode(database, registrationCode, locationId)

      if (existingLocationId) {
        const existingLocation = findLocationById(database, existingLocationId)
        return reply.code(409).send({
          message: `Ce code est déjà utilisé par ${existingLocation?.label || 'un autre établissement'}`
        })
      }

      setLocationRegistrationCode(
        database,
        locationId,
        await hashSecret(registrationCode),
        encryptValue(registrationCode, encryptionKey)
      )
      logService.write('ok', 'admin', 'Code d’inscription d’un établissement remplacé', { locationId })
      realtimeService.publish({ type: 'locations-updated', locationId })
      return { success: true }
    } catch (error) {
      return sendOperationError(reply, error)
    }
  })
}
