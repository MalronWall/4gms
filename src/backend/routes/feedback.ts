import type { FastifyInstance } from 'fastify'
import { requireAdmin, requireUser } from '../lib/auth.js'
import {
  countOpenFeedback,
  countFeedbackByStatus,
  createUserFeedback,
  deleteFeedback,
  listAdminUsers,
  listFeedback,
  listFeedbackPage,
  listFeedbackUsers,
  updateFeedback,
  type AppDatabase,
  type FeedbackStatus
} from '../lib/database.js'
import { LogService } from '../services/logService.js'
import { NotificationService } from '../services/notificationService.js'
import { formatNotificationDate } from '../services/notificationSettings.js'
import { realtimeService } from '../services/realtimeService.js'

interface FeedbackParams { id: string }

// Convert the instant to its local civil day before applying the shared notification date style.
const formatFeedbackDate = (value: Date, timezone: string) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(value).map(part => [part.type, part.value]))
  return formatNotificationDate(`${parts.year}-${parts.month}-${parts.day}`)
}

// Register user feedback submission and administrator triage routes.
export const registerFeedbackRoutes = (
  app: FastifyInstance,
  database: AppDatabase,
  logService: LogService,
  notificationService: NotificationService,
  timezone: string
) => {
  app.post('/api/feedback', async (request, reply) => {
    const user = requireUser(database, request, reply)
    if (!user) return
    if (user.isAdmin && !user.isImpersonating) return reply.code(403).send({ message: 'Utilise ce formulaire depuis un compte utilisateur' })

    const body = request.body as { title?: unknown; message?: unknown }
    const title = typeof body.title === 'string' ? body.title.trim() : ''
    const message = typeof body.message === 'string' ? body.message.trim() : ''
    if (title.length > 160) return reply.code(400).send({ message: 'Le titre ne doit pas dépasser 160 caractères' })
    if (!message || message.length > 5000) return reply.code(400).send({ message: 'Le retour doit contenir entre 1 et 5000 caractères' })

    const createdAt = new Date()
    const id = createUserFeedback(database, user.id, message, 'pending', title || null)
    const adminIds = listAdminUsers(database).filter(candidate => candidate.isAdmin).map(candidate => candidate.id)
    const notificationPayload = notificationService.buildTemplatePayload('feedback', {
      email: user.email,
      date: formatFeedbackDate(createdAt, timezone),
      relative_date: 'Aujourd’hui',
      message: message.length > 180 ? `${message.slice(0, 177)}…` : message,
      feedback_id: String(id)
    }, {
      tag: `feedback-${id}`
    })
    let notificationsSent = 0
    const historyBatchId = `feedback-${id}`

    for (const adminId of adminIds) {
      notificationsSent += await notificationService.sendToUser(adminId, notificationPayload, { senderUserId: user.id, historyBatchId })
    }

    logService.write('info', 'feedback', 'Nouveau retour utilisateur', {
      userId: user.id,
      feedbackId: id,
      notificationsSent
    })
    realtimeService.publish({ type: 'feedback-updated', feedbackId: id })
    return reply.code(201).send({ success: true, id })
  })

  app.get('/api/admin/feedback', async (request, reply) => {
    if (!requireAdmin(database, request, reply)) return
    const query = request.query as {
      userId?: unknown
      status?: unknown
      statuses?: unknown
      search?: unknown
      sort?: unknown
      page?: unknown
      pageSize?: unknown
    }
    const parsedUserId = typeof query.userId === 'string' ? Number.parseInt(query.userId, 10) : 0
    const parsedPage = typeof query.page === 'string' ? Number.parseInt(query.page, 10) : 1
    const parsedPageSize = typeof query.pageSize === 'string' ? Number.parseInt(query.pageSize, 10) : 10
    const allowedStatuses = new Set<FeedbackStatus>(['pending', 'backlog', 'to_check', 'in_progress', 'resolved'])
    const status = typeof query.statuses === 'string'
      ? [...new Set(query.statuses.split(',').filter((value): value is FeedbackStatus => allowedStatuses.has(value as FeedbackStatus)))]
      : allowedStatuses.has(query.status as FeedbackStatus)
        ? query.status as FeedbackStatus
        : 'all'
    const page = listFeedbackPage(database, {
      userId: Number.isInteger(parsedUserId) && parsedUserId > 0 ? parsedUserId : null,
      status,
      search: typeof query.search === 'string' ? query.search : '',
      sort: query.sort === 'asc' ? 'asc' : 'desc',
      page: Number.isInteger(parsedPage) ? parsedPage : 1,
      pageSize: [10, 25, 50, 100].includes(parsedPageSize) ? parsedPageSize : 10
    })
    return {
      feedback: page.entries,
      users: listFeedbackUsers(database),
      pendingCount: countOpenFeedback(database),
      statusCounts: countFeedbackByStatus(database, {
        userId: Number.isInteger(parsedUserId) && parsedUserId > 0 ? parsedUserId : null,
        search: typeof query.search === 'string' ? query.search : ''
      }),
      page: page.page,
      pageSize: page.pageSize,
      total: page.total,
      totalPages: page.totalPages
    }
  })

  app.post('/api/admin/feedback', async (request, reply) => {
    const admin = requireAdmin(database, request, reply)
    if (!admin) return

    const body = request.body as { title?: unknown; message?: unknown }
    const title = typeof body.title === 'string' ? body.title.trim() : ''
    const message = typeof body.message === 'string' ? body.message.trim() : ''
    if (title.length > 160) return reply.code(400).send({ message: 'Le titre ne doit pas dépasser 160 caractères' })
    if (!message || message.length > 5000) return reply.code(400).send({ message: 'Le retour doit contenir entre 1 et 5000 caractères' })

    const id = createUserFeedback(database, admin.id, message, 'backlog', title || null)
    const feedback = listFeedback(database).find(entry => entry.id === id)
    if (!feedback) return reply.code(500).send({ message: 'Retour créé mais introuvable' })

    logService.write('info', 'feedback', 'Retour administrateur ajouté', {
      userId: admin.id,
      feedbackId: id
    })
    realtimeService.publish({ type: 'feedback-updated', feedbackId: id })
    return reply.code(201).send({ success: true, feedback })
  })

  app.get('/api/admin/feedback/count', async (request, reply) => {
    if (!requireAdmin(database, request, reply)) return
    return { pendingCount: countOpenFeedback(database) }
  })

  app.get<{ Params: FeedbackParams }>('/api/admin/feedback/:id', async (request, reply) => {
    if (!requireAdmin(database, request, reply)) return
    const id = Number.parseInt(request.params.id, 10)
    if (!Number.isInteger(id) || id <= 0) return reply.code(400).send({ message: 'Retour invalide' })
    const feedback = listFeedback(database).find(entry => entry.id === id)
    if (!feedback) return reply.code(404).send({ message: 'Retour introuvable' })
    return { feedback }
  })

  app.put<{ Params: FeedbackParams }>('/api/admin/feedback/:id', async (request, reply) => {
    if (!requireAdmin(database, request, reply)) return
    const id = Number.parseInt(request.params.id, 10)
    if (!Number.isInteger(id) || id <= 0) return reply.code(400).send({ message: 'Retour invalide' })
    const body = request.body as { status?: unknown; title?: unknown; message?: unknown }
    const values: { status?: FeedbackStatus; title?: string | null; message?: string } = {}

    if (body.status !== undefined) {
      if (!['pending', 'backlog', 'to_check', 'in_progress', 'resolved'].includes(String(body.status))) {
        return reply.code(400).send({ message: 'Statut de retour invalide' })
      }
      values.status = body.status as FeedbackStatus
    }

    if (body.title !== undefined) {
      if (typeof body.title !== 'string') return reply.code(400).send({ message: 'Titre de retour invalide' })
      const title = body.title.trim()
      if (title.length > 160) return reply.code(400).send({ message: 'Le titre ne doit pas dépasser 160 caractères' })
      values.title = title || null
    }

    if (body.message !== undefined) {
      if (typeof body.message !== 'string') return reply.code(400).send({ message: 'Message de retour invalide' })
      const message = body.message.trim()
      if (!message || message.length > 5000) return reply.code(400).send({ message: 'Le retour doit contenir entre 1 et 5000 caractères' })
      values.message = message
    }

    if (Object.keys(values).length === 0) return reply.code(400).send({ message: 'Aucune modification de retour fournie' })
    const feedback = updateFeedback(database, id, values)
    if (!feedback) return reply.code(404).send({ message: 'Retour introuvable' })
    realtimeService.publish({ type: 'feedback-updated', feedbackId: id })
    return { success: true, feedback }
  })

  app.delete<{ Params: FeedbackParams }>('/api/admin/feedback/:id', async (request, reply) => {
    if (!requireAdmin(database, request, reply)) return
    const id = Number.parseInt(request.params.id, 10)
    if (!Number.isInteger(id) || !deleteFeedback(database, id)) return reply.code(404).send({ message: 'Retour introuvable' })
    realtimeService.publish({ type: 'feedback-updated', feedbackId: id })
    return { success: true }
  })
}
