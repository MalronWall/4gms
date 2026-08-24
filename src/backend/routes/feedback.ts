import type { FastifyInstance } from 'fastify'
import { requireAdmin, requireUser } from '../lib/auth.js'
import {
  countOpenFeedback,
  createUserFeedback,
  deleteFeedback,
  listAdminUsers,
  listFeedback,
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

    const body = request.body as { message?: unknown }
    const message = typeof body.message === 'string' ? body.message.trim() : ''
    if (!message || message.length > 5000) return reply.code(400).send({ message: 'Le retour doit contenir entre 1 et 5000 caractères' })

    const createdAt = new Date()
    const id = createUserFeedback(database, user.id, message)
    const adminIds = listAdminUsers(database).filter(candidate => candidate.isAdmin).map(candidate => candidate.id)
    const notificationPayload = notificationService.buildTemplatePayload('feedback', {
      email: user.email,
      date: formatFeedbackDate(createdAt, timezone),
      message: message.length > 180 ? `${message.slice(0, 177)}…` : message
    }, {
      tag: `feedback-${id}`,
      appUrl: '/?tab=admin&adminTab=feedback'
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
    return { feedback: listFeedback(database) }
  })

  app.post('/api/admin/feedback', async (request, reply) => {
    const admin = requireAdmin(database, request, reply)
    if (!admin) return

    const body = request.body as { message?: unknown }
    const message = typeof body.message === 'string' ? body.message.trim() : ''
    if (!message || message.length > 5000) return reply.code(400).send({ message: 'Le retour doit contenir entre 1 et 5000 caractères' })

    const id = createUserFeedback(database, admin.id, message, 'backlog')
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
