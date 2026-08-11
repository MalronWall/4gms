import type { FastifyInstance } from 'fastify'
import { requireAdmin, requireUser } from '../lib/auth.js'
import {
  createUserFeedback,
  deleteFeedback,
  listFeedback,
  setFeedbackStatus,
  type AppDatabase,
  type FeedbackStatus
} from '../lib/database.js'
import { LogService } from '../services/logService.js'

interface FeedbackParams { id: string }

// Register user feedback submission and administrator triage routes.
export const registerFeedbackRoutes = (app: FastifyInstance, database: AppDatabase, logService: LogService) => {
  app.post('/api/feedback', async (request, reply) => {
    const user = requireUser(database, request, reply)
    if (!user) return
    if (user.isAdmin && !user.isImpersonating) return reply.code(403).send({ message: 'Utilise ce formulaire depuis un compte utilisateur' })

    const body = request.body as { message?: unknown }
    const message = typeof body.message === 'string' ? body.message.trim() : ''
    if (!message || message.length > 5000) return reply.code(400).send({ message: 'Le retour doit contenir entre 1 et 5000 caractères' })

    const id = createUserFeedback(database, user.id, message)
    logService.write('info', 'feedback', 'Nouveau retour utilisateur', { userId: user.id, feedbackId: id })
    return reply.code(201).send({ success: true, id })
  })

  app.get('/api/admin/feedback', async (request, reply) => {
    if (!requireAdmin(database, request, reply)) return
    return { feedback: listFeedback(database) }
  })

  app.put<{ Params: FeedbackParams }>('/api/admin/feedback/:id', async (request, reply) => {
    if (!requireAdmin(database, request, reply)) return
    const id = Number.parseInt(request.params.id, 10)
    const status = (request.body as { status?: unknown }).status
    if (!Number.isInteger(id) || !['pending', 'todo', 'done'].includes(String(status))) return reply.code(400).send({ message: 'Retour invalide' })
    const feedback = setFeedbackStatus(database, id, status as FeedbackStatus)
    if (!feedback) return reply.code(404).send({ message: 'Retour introuvable' })
    return { success: true, feedback }
  })

  app.delete<{ Params: FeedbackParams }>('/api/admin/feedback/:id', async (request, reply) => {
    if (!requireAdmin(database, request, reply)) return
    const id = Number.parseInt(request.params.id, 10)
    if (!Number.isInteger(id) || !deleteFeedback(database, id)) return reply.code(404).send({ message: 'Retour introuvable' })
    return { success: true }
  })
}
