import { getBackgroundTaskScope, prefersBackgroundTask, type BackgroundTasks } from '../services/backgroundTasks.js'
import type { FastifyInstance } from 'fastify'
import { requireUser } from '../lib/auth.js'
import {
  findLocationById,
  getUserGmProfile,
  getUserLocationVerifiedAt,
  hasUserEscapeCredentials,
  hasUserLocationAffiliation,
  type AppDatabase
} from '../lib/database.js'
import {
  MAX_SESSION_PHOTO_BYTES,
  listUserUnrecordedSessions,
  recordUserBookingSession,
  type BookingSessionMutation
} from '../services/bookingSessionService.js'
import { FourEscapeActionError } from '../services/fourEscapeClient.js'
import { LogService } from '../services/logService.js'
import { parseZonedLocalDateTime } from '../services/zonedDateTime.js'

interface LocationIdParams {
  id: string
}

interface BookingParams extends LocationIdParams {
  bookingId: string
}

const allowedMultipartFields = new Set([
  'photo',
  'missionSucceeded',
  'score',
  'timeMinutes',
  'timeSeconds',
  'ratingGameMaster',
  'videoUrl',
  'sendThanks'
])

// Parse a positive location identifier shared by both recording routes.
const parseLocationId = (value: string) => {
  const locationId = Number.parseInt(value, 10)

  if (!Number.isInteger(locationId) || locationId <= 0) {
    throw new FourEscapeActionError('Établissement invalide', 400)
  }

  return locationId
}

// Keep normal accounts inside their verified 4escape affiliations.
const requireSessionAccess = (
  database: AppDatabase,
  user: { id: number; isAdmin: boolean; isFreshPreview?: boolean },
  locationId: number,
  requireCredentials: boolean
) => {
  const location = findLocationById(database, locationId)

  if (!location) {
    throw new FourEscapeActionError('Établissement introuvable', 404)
  }

  if (!user.isAdmin && !user.isFreshPreview && !hasUserLocationAffiliation(database, user.id, locationId)) {
    throw new FourEscapeActionError('Cet établissement ne fait pas partie de tes affiliations', 403)
  }

  if (!getUserLocationVerifiedAt(database, user.id, locationId) || !getUserGmProfile(database, user.id, locationId)) {
    throw new FourEscapeActionError('Vérifie ton affiliation 4escape et ton identité GM avant d’utiliser cette action', 409)
  }

  if (requireCredentials && !hasUserEscapeCredentials(database, user.id, locationId)) {
    throw new FourEscapeActionError('Enregistre d’abord tes identifiants dans Paramètres → Établissements → Accès personnel 4escape', 409)
  }

  return location
}

const getOptionalString = (formData: FormData, field: string, fallback = '') => {
  const values = formData.getAll(field)

  if (values.length === 0) {
    return fallback
  }

  const value = values[0]

  if (values.length > 1 || typeof value !== 'string') {
    throw new FourEscapeActionError(`Champ ${field} invalide`, 400)
  }

  return value
}

const parseBooleanField = (formData: FormData, field: string, fallback: boolean) => {
  const value = getOptionalString(formData, field).trim() || String(fallback)

  if (value !== 'true' && value !== 'false') {
    throw new FourEscapeActionError(`Champ ${field} invalide`, 400)
  }

  return value === 'true'
}

const parseIntegerField = (formData: FormData, field: string, maximum: number) => {
  const value = getOptionalString(formData, field).trim()

  if (!value) {
    return 0
  }

  if (!/^\d+$/.test(value)) {
    throw new FourEscapeActionError(`Champ ${field} invalide`, 400)
  }

  const parsed = Number(value)

  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > maximum) {
    throw new FourEscapeActionError(`Champ ${field} invalide`, 400)
  }

  return parsed
}

// Detect the actual image container so a forged multipart MIME cannot reach 4escape.
export const detectSessionPhotoType = (bytes: Uint8Array) => {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes.length >= 8 && bytes.slice(0, 8).every((value, index) => value === [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a][index])) return 'image/png'
  if (bytes.length >= 12
    && String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF'
    && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP') return 'image/webp'

  return null
}

// Decode the bounded multipart buffer with Node's standards-based FormData implementation.
export const parseBookingSessionMultipart = async (body: Buffer, contentType: string) => {
  if (!/^multipart\/form-data\s*;/i.test(contentType) || !/boundary=/i.test(contentType)) {
    throw new FourEscapeActionError('Le formulaire de session est invalide', 400)
  }

  let formData: FormData

  try {
    formData = await new Response(new Uint8Array(body), {
      headers: { 'content-type': contentType }
    }).formData()
  } catch {
    throw new FourEscapeActionError('Le formulaire de session est invalide', 400)
  }

  for (const field of formData.keys()) {
    if (!allowedMultipartFields.has(field)) {
      throw new FourEscapeActionError('Le formulaire contient un champ inattendu', 400)
    }
  }

  for (const field of allowedMultipartFields) {
    if (formData.getAll(field).length > 1) {
      throw new FourEscapeActionError(`Champ ${field} invalide`, 400)
    }
  }

  const photos = formData.getAll('photo')
  const photo = photos[0] ?? null
  let parsedPhoto: BookingSessionMutation['photo'] = null

  if (photo) {
    if (typeof photo === 'string' || typeof photo.arrayBuffer !== 'function') {
      throw new FourEscapeActionError('La photo est invalide', 400)
    }

    if (photo.size <= 0 || photo.size > MAX_SESSION_PHOTO_BYTES) {
      throw new FourEscapeActionError('La photo doit faire moins de 12 Mo', 400)
    }

    const bytes = new Uint8Array(await photo.arrayBuffer())
    const detectedType = detectSessionPhotoType(bytes)
    const declaredType = photo.type === 'image/jpg' ? 'image/jpeg' : photo.type.toLowerCase()

    if (!detectedType || detectedType !== declaredType) {
      throw new FourEscapeActionError('Choisis une photo JPEG, PNG ou WebP valide', 400)
    }

    const rawFilename = typeof photo.name === 'string' ? photo.name : 'photo'
    const filename = rawFilename
      .replace(/[\\/\u0000-\u001f\u007f]+/g, '-')
      .replace(/[^a-zA-Z0-9._ -]/g, '-')
      .slice(0, 120) || `photo.${detectedType.split('/')[1]}`
    parsedPhoto = { bytes, filename, contentType: detectedType }
  }

  const score = getOptionalString(formData, 'score').trim()

  if (score.length > 100) {
    throw new FourEscapeActionError('Le nombre de points est trop long', 400)
  }

  const videoUrl = getOptionalString(formData, 'videoUrl').trim()

  if (videoUrl.length > 2048) {
    throw new FourEscapeActionError('L’URL vidéo est trop longue', 400)
  }

  if (videoUrl) {
    let parsedUrl: URL

    try {
      parsedUrl = new URL(videoUrl)
    } catch {
      throw new FourEscapeActionError('L’URL vidéo est invalide', 400)
    }

    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      throw new FourEscapeActionError('L’URL vidéo doit commencer par http:// ou https://', 400)
    }
  }

  return {
    photo: parsedPhoto,
    missionSucceeded: parseBooleanField(formData, 'missionSucceeded', false),
    score,
    timeMinutes: parseIntegerField(formData, 'timeMinutes', 999),
    timeSeconds: parseIntegerField(formData, 'timeSeconds', 59),
    ratingGameMaster: parseBooleanField(formData, 'ratingGameMaster', true),
    videoUrl,
    sendThanks: parseBooleanField(formData, 'sendThanks', false)
  }
}

const getErrorStatus = (error: unknown) => {
  if (!(error instanceof FourEscapeActionError)) return 500
  return error.statusCode === 502 ? 424 : error.statusCode
}

// Register the cache-only queue and the user-owned 4escape recording action.
export const registerPlanningSessionRoutes = (
  app: FastifyInstance,
  database: AppDatabase,
  encryptionKey: Buffer,
  timezone: string,
  logService: LogService,
  tasks: BackgroundTasks
) => {
  interface RecordingInput {
    locationId: number
    bookingId: string
    mutation: BookingSessionMutation
    developerDetails: boolean
  }

  const execute = async (userId: number, { locationId, bookingId, mutation }: RecordingInput) => {
    const result = await recordUserBookingSession(database, encryptionKey, userId, locationId, bookingId, mutation, timezone)
    logService.write('ok', 'booking-session', 'Session 4escape enregistrée', {
      userId, locationId, bookingId, thanksRequested: mutation.sendThanks, thanksSent: result.thanksSent
    })
    return result
  }

  const getRecordingError = (error: unknown, userId: number, locationId: number | null, bookingId: string) => {
    const status = getErrorStatus(error)
    const actionError = error instanceof FourEscapeActionError ? error : null
    const message = actionError?.message || 'Impossible d’enregistrer cette session'
    const developerMessage = actionError?.developerMessage || (error instanceof Error ? error.message : 'Erreur inconnue')
    const sessionRecorded = actionError?.sessionRecorded === true
    logService.write(status >= 500 || status === 424 ? 'error' : 'warning', 'booking-session', 'Enregistrement de session 4escape impossible', {
      userId,
      ...(locationId ? { locationId } : {}),
      bookingId: bookingId.slice(0, 100),
      status,
      step: actionError?.step ?? null,
      upstreamStatus: actionError?.upstreamStatus ?? null,
      sessionRecorded,
      developerMessage
    })
    return { status, message, sessionRecorded, step: actionError?.step, developerMessage }
  }

  tasks.register<RecordingInput>('booking-session', async (input, { userId }) => {
    try {
      const result = await execute(userId, input)
      return {
        type: 'success',
        message: result.thanksSent
          ? 'Session enregistrée et emails de remerciement envoyés.'
          : 'Session enregistrée avec succès.'
      }
    } catch (error) {
      const details = getRecordingError(error, userId, input.locationId, input.bookingId)
      return {
        type: details.sessionRecorded ? 'warning' : 'error',
        status: details.status,
        message: details.message,
        ...(input.developerDetails ? { developerMessage: details.developerMessage } : {})
      }
    }
  })

  app.post<{ Params: LocationIdParams; Body: { bookingId?: string } }>('/api/planning/locations/:id/unrecorded-sessions/ignore', async (request, reply) => {
    const user = requireUser(database, request, reply)
    if (!user) return
    const locationId = parseLocationId(request.params.id)
    requireSessionAccess(database, user, locationId, false)
    const bookingId = request.body?.bookingId
    if (!bookingId || !listUserUnrecordedSessions(database, user.id, locationId, timezone).items.some(item => item.bookingId === bookingId)) {
      return reply.code(404).send({ message: 'Session introuvable' })
    }
    database.prepare('INSERT OR IGNORE INTO ignored_recordings (user_id, location_id, booking_id) VALUES (?, ?, ?)').run(user.id, locationId, bookingId)
    return { success: true }
  })

  app.get<{ Params: LocationIdParams }>('/api/planning/locations/:id/unrecorded-sessions', async (request, reply) => {
    const user = requireUser(database, request, reply)
    if (!user) return
    let locationId: number | null = null

    try {
      locationId = parseLocationId(request.params.id)
      requireSessionAccess(database, user, locationId, false)
      const result = listUserUnrecordedSessions(database, user.id, locationId, timezone)
      return {
        ...result,
        items: result.items.map(item => ({
          ...item,
          startInstant: parseZonedLocalDateTime(item.start, timezone)?.toISOString() ?? null,
          endInstant: item.end ? parseZonedLocalDateTime(item.end, timezone)?.toISOString() ?? null : null
        }))
      }
    } catch (error) {
      const status = getErrorStatus(error)
      const message = error instanceof Error ? error.message : 'Impossible de charger les parties à enregistrer'
      const developerMessage = error instanceof FourEscapeActionError ? error.developerMessage : message
      logService.write('warning', 'booking-session', 'Chargement des sessions à enregistrer impossible', {
        userId: user.id,
        ...(locationId ? { locationId } : {}),
        status,
        developerMessage
      })
      return reply.code(status).send({ message, ...(user.isAdmin || user.isImpersonating ? { developerMessage } : {}) })
    }
  })

  app.post<{ Params: BookingParams; Body: Buffer }>('/api/planning/locations/:id/bookings/:bookingId/session', {
    bodyLimit: 13 * 1024 * 1024,
    config: { rateLimit: { max: 8, timeWindow: '5 minutes' } }
  }, async (request, reply) => {
    const user = requireUser(database, request, reply)
    if (!user) return
    let locationId: number | null = null
    const bookingId = request.params.bookingId.trim()

    try {
      locationId = parseLocationId(request.params.id)
      requireSessionAccess(database, user, locationId, true)

      if (!/^[a-zA-Z0-9_-]{6,100}$/.test(bookingId)) {
        throw new FourEscapeActionError('Réservation invalide', 400)
      }

      if (!Buffer.isBuffer(request.body)) {
        throw new FourEscapeActionError('Le formulaire de session est invalide', 400)
      }

      const mutation = await parseBookingSessionMultipart(request.body, request.headers['content-type'] || '')
      const input = { locationId, bookingId, mutation, developerDetails: user.isAdmin || user.isImpersonating === true }
      if (prefersBackgroundTask(request)) {
        const task = tasks.enqueue(getBackgroundTaskScope(database, request, user), 'booking-session', locationId + ':' + bookingId, input, locationId)
        return reply.header('Preference-Applied', 'respond-async').code(202).send({ task })
      }
      return { success: true, ...await execute(user.id, input) }
    } catch (error) {
      const { status, developerMessage, ...body } = getRecordingError(error, user.id, locationId, bookingId)
      return reply.code(status).send({ ...body, ...(user.isAdmin || user.isImpersonating ? { developerMessage } : {}) })
    }
  })
}
