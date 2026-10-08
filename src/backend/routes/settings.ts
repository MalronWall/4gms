import type { FastifyInstance } from 'fastify'
import { hashSessionToken, requireAdmin, requireUser, SESSION_COOKIE_NAME } from '../lib/auth.js'
import {
  addUserLocationAffiliation,
  findLocationById,
  findUserById,
  getUserGmProfile,
  getUserLocationVerifiedAt,
  getUserNotificationPreference,
  getUserPlanningPreferences,
  getUserPrimaryColor,
  getUserThemeBackground,
  hasUserEscapeCredentials,
  listGmMembers,
  hasUserLocationAffiliation,
  listLocations,
  listUserLocationAffiliationIds,
  listUserNotificationPreferences,
  setUserNotificationOptions,
  setUserPlanningPreferences,
  setUserLocationOrder,
  sortLocationsForUser,
  setUserPrimaryColor,
  setUserThemeBackground,
  updateUserPassword,
  type AppDatabase
} from '../lib/database.js'
import type { PlanningField, PlanningViewMode, SessionReminderPreference, ThemeBackground, ThemePrimaryColor } from '../types.js'
import { validatePassword, validateRegistrationCode } from '../lib/validation.js'
import { hashSecret, verifySecret } from '../lib/password.js'
import { LogService } from '../services/logService.js'
import {
  getPlanningSyncInterval,
  PLANNING_SYNC_INTERVAL_SUGGESTIONS,
  setPlanningSyncInterval
} from '../services/planningSettings.js'
import { getStatsSyncInterval, setStatsSyncInterval } from '../services/statsSettings.js'
import {
  getOtherSyncScopeValue,
  getOtherSyncSettings,
  normalizeOtherSyncSchedule,
  normalizeOtherSyncScopeValue,
  setOtherSyncInterval,
  setOtherSyncSchedule,
  setOtherSyncScopeValue,
  type OtherSyncKey
} from '../services/maintenanceSettings.js'
import { realtimeService } from '../services/realtimeService.js'
import { findLocationIdByRegistrationCode } from '../services/registrationCodeService.js'
import { getNotificationTemplates, setNotificationTemplates } from '../services/notificationSettings.js'
import { parseSessionReminderPreferences } from '../services/sessionReminderPreferences.js'

const ALLOWED_VIEWS = new Set<PlanningViewMode>(['cards', 'table', 'timeline'])
const ALLOWED_FIELDS = new Set<PlanningField>([
  'date',
  'start',
  'end',
  'room',
  'status',
  'players',
  'customer',
  'phone',
  'email',
  'icons',
  'comments',
  'onCall',
  'launchCountdown',
  'remainingCountdown',
  'payment',
  'reservedCount',
  'dayTimeRange'
])

interface LocationIdParams {
  id: string
}

// Validate a persisted planning display preference payload.
const parsePlanningPreferences = (value: unknown) => {
  if (!value || typeof value !== 'object') {
    throw new Error('Préférences de planning invalides')
  }

  const record = value as Record<string, unknown>
  const view = typeof record.view === 'string' && ALLOWED_VIEWS.has(record.view as PlanningViewMode)
    ? record.view as PlanningViewMode
    : null
  const optionalFields = Array.isArray(record.fields)
    ? [...new Set(record.fields.filter((field): field is PlanningField => typeof field === 'string' && ALLOWED_FIELDS.has(field as PlanningField)))]
    : null
  const fields = optionalFields ? [...new Set<PlanningField>(['date', 'start', 'room', ...optionalFields])] : null

  const dayStartHour: 0 | 6 | null = record.dayStartHour === 0 ? 0 : record.dayStartHour === 6 ? 6 : null
  const reservedOnly = record.reservedOnly === true
  const hidePast = record.hidePast === true

  if (!view || !fields || fields.length === 0 || dayStartHour === null) {
    throw new Error('Choisis une vue, au moins un champ et un début de journée valide')
  }

  return { view, fields, dayStartHour, reservedOnly, hidePast }
}

// Parse a positive configured location identifier.
const parseLocationId = (value: string) => {
  const locationId = Number.parseInt(value, 10)

  if (!Number.isInteger(locationId) || locationId <= 0) {
    throw new Error('Établissement invalide')
  }

  return locationId
}

// Register user-facing settings and administrator synchronization settings.
export const registerSettingsRoutes = (
  app: FastifyInstance,
  database: AppDatabase,
  logService: LogService
) => {
  app.get('/api/settings', async (request, reply) => {
    const user = requireUser(database, request, reply)

    if (!user) {
      return
    }

    const notificationPreferences = new Map(
      listUserNotificationPreferences(database, user.id)
        .map(preference => [preference.locationId, preference])
    )
    const affiliationIds = new Set(listUserLocationAffiliationIds(database, user.id))
    const visibleLocations = sortLocationsForUser(database, user.id, listLocations(database)
      .filter(location => user.isAdmin || user.isFreshPreview || affiliationIds.has(location.id)))

    return {
      planning: getUserPlanningPreferences(database, user.id),
      theme: {
        primaryColor: getUserPrimaryColor(database, user.id),
        background: getUserThemeBackground(database, user.id)
      },
      locations: visibleLocations.map(location => ({
        id: location.id,
        label: location.label,
        gms: listGmMembers(database, location.id),
        selectedGmId: getUserGmProfile(database, user.id, location.id),
        verifiedAt: getUserLocationVerifiedAt(database, user.id, location.id),
        notificationsEnabled: notificationPreferences.get(location.id)?.enabled ?? false,
        reservationBookedEnabled: notificationPreferences.get(location.id)?.reservationBookedEnabled ?? true,
        reservationCancellationEnabled: notificationPreferences.get(location.id)?.reservationCancellationEnabled ?? true,
        reservationAnonymousEnabled: notificationPreferences.get(location.id)?.reservationAnonymousEnabled ?? true,
        reservationUnfinalizedEnabled: notificationPreferences.get(location.id)?.reservationUnfinalizedEnabled ?? true,
        reservationClosureEnabled: notificationPreferences.get(location.id)?.reservationClosureEnabled ?? true,
        sessionReminderEnabled: notificationPreferences.get(location.id)?.sessionReminderEnabled ?? false,
        sessionReminderLeadMinutes: notificationPreferences.get(location.id)?.sessionReminderLeadMinutes ?? 120,
        sessionReminders: notificationPreferences.get(location.id)?.sessionReminders ?? [],
        alertsOnShiftEnabled: notificationPreferences.get(location.id)?.alertsOnShiftEnabled ?? false,
        supportAlertEnabled: notificationPreferences.get(location.id)?.supportAlertEnabled ?? false,
        supportDays: notificationPreferences.get(location.id)?.supportDays ?? [],
        hasStoredCredentials: hasUserEscapeCredentials(database, user.id, location.id)
      })),
      admin: user.isAdmin
        ? {
            planningSyncIntervalMinutes: getPlanningSyncInterval(database),
            statsSyncIntervalMinutes: getStatsSyncInterval(database),
            syncIntervalSuggestions: PLANNING_SYNC_INTERVAL_SUGGESTIONS,
            otherSyncs: getOtherSyncSettings(database),
            notificationTemplates: getNotificationTemplates(database)
          }
        : null
    }
  })

  app.put('/api/settings/password', {
    config: { rateLimit: { max: 8, timeWindow: '15 minutes' } }
  }, async (request, reply) => {
    const user = requireUser(database, request, reply)
    if (!user) return

    if (user.isImpersonating || user.isFreshPreview) {
      return reply.code(403).send({ message: 'Quitte le mode aperçu pour modifier ton mot de passe' })
    }

    try {
      const body = request.body && typeof request.body === 'object'
        ? request.body as { currentPassword?: unknown; newPassword?: unknown }
        : {}
      const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : ''
      const newPassword = validatePassword(body.newPassword)
      const account = findUserById(database, user.id)

      if (!account || !await verifySecret(currentPassword, account.password_hash)) {
        return reply.code(400).send({ message: 'Le mot de passe actuel est incorrect' })
      }
      if (await verifySecret(newPassword, account.password_hash)) {
        return reply.code(400).send({ message: 'Choisis un nouveau mot de passe différent de l’actuel' })
      }

      const sessionToken = request.cookies[SESSION_COOKIE_NAME]
      if (!sessionToken) return reply.code(401).send({ message: 'Authentification requise' })
      const passwordHash = await hashSecret(newPassword)
      updateUserPassword(database, user.id, passwordHash, hashSessionToken(sessionToken))
      logService.write('ok', 'settings', 'Mot de passe du compte modifié', { userId: user.id })
      return { success: true }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Modification du mot de passe impossible'
      return reply.code(400).send({ message })
    }
  })

  app.post('/api/settings/affiliations', async (request, reply) => {
    const user = requireUser(database, request, reply)

    if (!user) {
      return
    }

    if (user.isFreshPreview) {
      return reply.code(403).send({ message: 'Le mode « Nouveau » est un aperçu et ne modifie pas ton compte administrateur' })
    }

    try {
      const body = request.body as { registrationCode?: unknown }
      const registrationCode = validateRegistrationCode(body.registrationCode)
      const locationId = await findLocationIdByRegistrationCode(database, registrationCode)

      if (!locationId) {
        return reply.code(403).send({ message: 'Code d’établissement invalide' })
      }

      const location = findLocationById(database, locationId)

      if (!location) {
        return reply.code(404).send({ message: 'Établissement introuvable' })
      }

      if (user.isAdmin) {
        return {
          success: true,
          locationId,
          locationLabel: location.label,
          alreadyAffiliated: true
        }
      }

      if (hasUserLocationAffiliation(database, user.id, locationId)) {
        return reply.code(409).send({
          message: `${location.label} est déjà dans ta liste.`,
          locationId,
          locationLabel: location.label
        })
      }

      addUserLocationAffiliation(database, user.id, locationId)
      logService.write('ok', 'settings', 'Affiliation locale ajoutée par code', { userId: user.id, locationId })
      realtimeService.publish({ type: 'locations-updated', userId: user.id, locationId })
      return { success: true, locationId, locationLabel: location.label }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Code d’établissement invalide'
      return reply.code(400).send({ message })
    }
  })

  app.put('/api/settings/theme', async (request, reply) => {
    const user = requireUser(database, request, reply)

    if (!user) {
      return
    }

    try {
      const body = request.body as { primaryColor?: unknown; background?: unknown }
      const allowedColors = new Set<ThemePrimaryColor>(['red', 'purple', 'orange', 'green', 'blue'])
      const allowedBackgrounds = new Set<ThemeBackground>(['dark', 'gray', 'light'])

      if (body.primaryColor !== undefined) {
        if (typeof body.primaryColor !== 'string' || !allowedColors.has(body.primaryColor as ThemePrimaryColor)) {
          throw new Error('Couleur principale invalide')
        }

        setUserPrimaryColor(database, user.id, body.primaryColor as ThemePrimaryColor)
      }

      if (body.background !== undefined) {
        if (typeof body.background !== 'string' || !allowedBackgrounds.has(body.background as ThemeBackground)) {
          throw new Error('Fond invalide')
        }

        setUserThemeBackground(database, user.id, body.background as ThemeBackground)
      }

      if (body.primaryColor === undefined && body.background === undefined) {
        throw new Error('Préférence de thème manquante')
      }

      realtimeService.publish({ type: 'settings-updated', userId: user.id })
      return {
        success: true,
        primaryColor: getUserPrimaryColor(database, user.id),
        background: getUserThemeBackground(database, user.id)
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Couleur invalide'
      return reply.code(400).send({ message })
    }
  })

  app.put('/api/settings/planning', async (request, reply) => {
    const user = requireUser(database, request, reply)

    if (!user) {
      return
    }

    try {
      const preferences = parsePlanningPreferences(request.body)
      setUserPlanningPreferences(database, user.id, preferences)
      realtimeService.publish({ type: 'settings-updated', userId: user.id })
      return { success: true, planning: preferences }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Préférences invalides'
      return reply.code(400).send({ message })
    }
  })

  app.put<{ Params: LocationIdParams }>('/api/settings/locations/:id/notifications', async (request, reply) => {
    const user = requireUser(database, request, reply)

    if (!user) {
      return
    }

    try {
      const locationId = parseLocationId(request.params.id)

      if (!findLocationById(database, locationId)) {
        return reply.code(404).send({ message: 'Établissement introuvable' })
      }

      if (!user.isAdmin && !hasUserLocationAffiliation(database, user.id, locationId)) {
        return reply.code(403).send({ message: 'Cet établissement ne fait pas partie de tes affiliations' })
      }

      const body = request.body as {
        enabled?: unknown
        reservationBookedEnabled?: unknown
        reservationCancellationEnabled?: unknown
        reservationAnonymousEnabled?: unknown
        reservationUnfinalizedEnabled?: unknown
        reservationClosureEnabled?: unknown
        sessionReminderEnabled?: unknown
        sessionReminderLeadMinutes?: unknown
        sessionReminders?: unknown
        alertsOnShiftEnabled?: unknown
        supportAlertEnabled?: unknown
        supportDays?: unknown
      }

      if (typeof body.enabled !== 'boolean') {
        throw new Error('Valeur de notification invalide')
      }

      const allowedDays = new Set(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'])
      const supportDays = Array.isArray(body.supportDays)
        ? [...new Set(body.supportDays.filter((day): day is string => typeof day === 'string' && allowedDays.has(day)))]
        : []
      const alertsOnShiftEnabled = typeof body.alertsOnShiftEnabled === 'boolean' ? body.alertsOnShiftEnabled : false
      const supportAlertEnabled = typeof body.supportAlertEnabled === 'boolean' ? body.supportAlertEnabled : false
      const current = getUserNotificationPreference(database, user.id, locationId)
      const reservationBookedEnabled = typeof body.reservationBookedEnabled === 'boolean'
        ? body.reservationBookedEnabled
        : current.reservationBookedEnabled
      const reservationCancellationEnabled = typeof body.reservationCancellationEnabled === 'boolean'
        ? body.reservationCancellationEnabled
        : current.reservationCancellationEnabled
      const reservationAnonymousEnabled = typeof body.reservationAnonymousEnabled === 'boolean'
        ? body.reservationAnonymousEnabled
        : current.reservationAnonymousEnabled
      const reservationUnfinalizedEnabled = typeof body.reservationUnfinalizedEnabled === 'boolean'
        ? body.reservationUnfinalizedEnabled
        : current.reservationUnfinalizedEnabled
      const reservationClosureEnabled = typeof body.reservationClosureEnabled === 'boolean'
        ? body.reservationClosureEnabled
        : current.reservationClosureEnabled
      const hasLegacySessionReminderPayload = body.sessionReminderEnabled !== undefined
        || body.sessionReminderLeadMinutes !== undefined
      const canApplyLegacySessionReminder = current.sessionReminders.length === 0
        || current.sessionReminders.length === 1 && current.sessionReminders[0]?.target === 'on_call'
      const legacySessionReminderEnabled = typeof body.sessionReminderEnabled === 'boolean'
        ? body.sessionReminderEnabled
        : current.sessionReminders.length > 0
      const legacySessionReminderLeadMinutes = body.sessionReminderLeadMinutes === undefined
        ? current.sessionReminders[0]?.leadMinutes ?? current.sessionReminderLeadMinutes
        : body.sessionReminderLeadMinutes
      const sessionReminders: SessionReminderPreference[] = body.sessionReminders !== undefined
        ? parseSessionReminderPreferences(body.sessionReminders)
        : hasLegacySessionReminderPayload && canApplyLegacySessionReminder
          ? legacySessionReminderEnabled
            ? parseSessionReminderPreferences([{ target: 'on_call', leadMinutes: legacySessionReminderLeadMinutes }])
            : []
          // Old installed PWAs send single-reminder fields on every save. Once a user owns
          // multiple rules (or a booked rule), that stale payload must never replace them.
          : current.sessionReminders

      const anyNotificationEnabled = body.enabled || sessionReminders.length > 0 || alertsOnShiftEnabled || supportAlertEnabled

      if (anyNotificationEnabled && (!getUserGmProfile(database, user.id, locationId) || !getUserLocationVerifiedAt(database, user.id, locationId))) {
        return reply.code(409).send({ message: 'Vérifie ton affiliation 4escape et ton identité GM avant d’activer les notifications' })
      }

      setUserNotificationOptions(database, user.id, locationId, {
        enabled: body.enabled,
        reservationBookedEnabled,
        reservationCancellationEnabled,
        reservationAnonymousEnabled,
        reservationUnfinalizedEnabled,
        reservationClosureEnabled,
        sessionReminders,
        alertsOnShiftEnabled,
        supportAlertEnabled,
        supportDays
      })
      logService.write('ok', 'settings', 'Préférence de notification modifiée', {
        userId: user.id,
        locationId,
        enabled: body.enabled
      })
      realtimeService.publish({ type: 'settings-updated', userId: user.id, locationId })
      return {
        success: true,
        enabled: body.enabled,
        reservationBookedEnabled,
        reservationCancellationEnabled,
        reservationAnonymousEnabled,
        reservationUnfinalizedEnabled,
        reservationClosureEnabled,
        sessionReminderEnabled: sessionReminders.length > 0,
        sessionReminderLeadMinutes: sessionReminders[0]?.leadMinutes ?? 120,
        sessionReminders,
        alertsOnShiftEnabled,
        supportAlertEnabled,
        supportDays
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Paramètre invalide'
      return reply.code(400).send({ message })
    }
  })

  app.put('/api/settings/location-order', async (request, reply) => {
    const user = requireUser(database, request, reply)
    if (!user) return

    const body = request.body as { locationOrder?: unknown }
    if (!Array.isArray(body.locationOrder)) return reply.code(400).send({ message: 'Ordre des établissements invalide' })
    const allowed = new Set(listLocations(database).filter(location => user.isAdmin || user.isFreshPreview || hasUserLocationAffiliation(database, user.id, location.id)).map(location => location.id))
    const locationOrder = [...new Set(body.locationOrder.filter((id): id is number => Number.isInteger(id) && allowed.has(id as number)))]
    setUserLocationOrder(database, user.id, locationOrder)
    realtimeService.publish({ type: 'settings-updated', userId: user.id })
    return { success: true, locationOrder }
  })

  app.put('/api/admin/settings/planning-sync', async (request, reply) => {
    if (!requireAdmin(database, request, reply)) {
      return
    }

    try {
      const body = request.body as { intervalMinutes?: unknown }
      const intervalMinutes = setPlanningSyncInterval(database, body.intervalMinutes)
      setOtherSyncInterval(database, 'planning', intervalMinutes)
      logService.write('ok', 'settings', 'Intervalle de synchronisation du planning modifié', { intervalMinutes })
      realtimeService.publish({ type: 'settings-updated' })
      return { success: true, intervalMinutes }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Intervalle invalide'
      return reply.code(400).send({ message })
    }
  })


  app.put('/api/admin/settings/stats-sync', async (request, reply) => {
    if (!requireAdmin(database, request, reply)) {
      return
    }

    try {
      const body = request.body as { intervalMinutes?: unknown }
      const intervalMinutes = setStatsSyncInterval(database, body.intervalMinutes)
      setOtherSyncInterval(database, 'stats', intervalMinutes)
      logService.write('ok', 'settings', 'Intervalle de synchronisation des statistiques modifié', { intervalMinutes })
      realtimeService.publish({ type: 'settings-updated' })
      return { success: true, intervalMinutes }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Intervalle invalide'
      return reply.code(400).send({ message })
    }
  })

  app.put<{ Params: { key: string } }>('/api/admin/settings/other-syncs/:key', async (request, reply) => {
    if (!requireAdmin(database, request, reply)) {
      return
    }

    try {
      const allowedKeys = new Set<OtherSyncKey>(['planningToday', 'planning', 'stats', 'gmMembers', 'availabilityCatalog'])
      const key = request.params.key as OtherSyncKey

      if (!allowedKeys.has(key)) {
        return reply.code(404).send({ message: 'Actualisation automatique introuvable' })
      }

      const body = request.body as { schedule?: unknown; scopeValue?: unknown }
      const validatedSchedule = normalizeOtherSyncSchedule(body.schedule)
      const validatedScopeValue = body.scopeValue === undefined
        ? getOtherSyncScopeValue(database, key)
        : normalizeOtherSyncScopeValue(key, body.scopeValue)
      const saveSettings = database.transaction(() => ({
        schedule: setOtherSyncSchedule(database, key, validatedSchedule),
        scopeValue: setOtherSyncScopeValue(database, key, validatedScopeValue)
      }))
      const { schedule, scopeValue } = saveSettings()
      logService.write('ok', 'settings', 'Planification d’une actualisation automatique modifiée', {
        key,
        unit: schedule.unit,
        scopeValue
      })
      realtimeService.publish({ type: 'settings-updated' })
      return { success: true, schedule, scopeValue, otherSyncs: getOtherSyncSettings(database) }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Intervalle invalide'
      return reply.code(400).send({ message })
    }
  })

  app.put('/api/admin/settings/notifications', async (request, reply) => {
    if (!requireAdmin(database, request, reply)) {
      return
    }

    try {
      const templates = setNotificationTemplates(database, request.body)
      logService.write('ok', 'settings', 'Personnalisation des notifications modifiée')
      realtimeService.publish({ type: 'settings-updated' })
      return { success: true, notificationTemplates: templates }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Personnalisation des notifications invalide'
      return reply.code(400).send({ message })
    }
  })
}
