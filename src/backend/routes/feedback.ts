import type { FastifyInstance } from 'fastify'
import { requireAdmin, requireUser } from '../lib/auth.js'
import {
  countOpenFeedback,
  createUserFeedback,
  deleteFeedback,
  listAdminUsers,
  listFeedback,
  listFeedbackPage,
  listFeedbackUsers,
  setFeedbackStatus,
  type AppDatabase,
  type FeedbackStatus
} from '../lib/database.js'
import { LogService } from '../services/logService.js'
import { NotificationService } from '../services/notificationService.js'
import { realtimeService } from '../services/realtimeService.js'

interface FeedbackParams { id: string }

// Format feedback creation time for administrator notification templates.
const formatFeedbackDate = (value: Date, timezone: string) => new Intl.DateTimeFormat('fr-FR', {
  timeZone: timezone,
  day: '2-digit',
  month: '2-digit',
  year: '2-digit',
  hour: '2-digit',
  minute: '2-digit'
}).format(value)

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
      message: message.length > 180 ? `${message.slice(0, 177)}…` : message
    }, {
      tag: `feedback-${id}`,
      appUrl: '/admin/feedback'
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
      sort?: unknown
      page?: unknown
      pageSize?: unknown
    }
    const parsedUserId = typeof query.userId === 'string' ? Number.parseInt(query.userId, 10) : 0
    const parsedPage = typeof query.page === 'string' ? Number.parseInt(query.page, 10) : 1
    const parsedPageSize = typeof query.pageSize === 'string' ? Number.parseInt(query.pageSize, 10) : 10
    const allowedStatuses = new Set<FeedbackStatus>(['pending', 'backlog', 'in_progress', 'resolved'])
    const status = typeof query.statuses === 'string'
      ? [...new Set(query.statuses.split(',').filter((value): value is FeedbackStatus => allowedStatuses.has(value as FeedbackStatus)))]
      : allowedStatuses.has(query.status as FeedbackStatus)
        ? query.status as FeedbackStatus
        : 'all'
    const page = listFeedbackPage(database, {
      userId: Number.isInteger(parsedUserId) && parsedUserId > 0 ? parsedUserId : null,
      status,
      sort: query.sort === 'asc' ? 'asc' : 'desc',
      page: Number.isInteger(parsedPage) ? parsedPage : 1,
      pageSize: [10, 25, 50, 100].includes(parsedPageSize) ? parsedPageSize : 10
    })
    return {
      feedback: page.entries,
      users: listFeedbackUsers(database),
      pendingCount: countOpenFeedback(database),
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
    const status = (request.body as { status?: unknown }).status
    if (!Number.isInteger(id) || !['backlog', 'in_progress', 'resolved'].includes(String(status))) return reply.code(400).send({ message: 'Retour invalide' })
    const feedback = setFeedbackStatus(database, id, status as FeedbackStatus)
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
