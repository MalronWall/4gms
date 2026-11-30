import type { FastifyInstance } from 'fastify'
import { requireUser } from '../lib/auth.js'
import type { AppDatabase } from '../lib/database.js'
import { getBackgroundTaskScope, type BackgroundTasks } from '../services/backgroundTasks.js'

export const registerBackgroundTaskRoutes = (app: FastifyInstance, database: AppDatabase, tasks: BackgroundTasks) => {
  app.get('/api/background-tasks', async (request, reply) => {
    const user = requireUser(database, request, reply)
    if (!user) return
    reply.header('Cache-Control', 'no-store')
    return { tasks: tasks.list(getBackgroundTaskScope(database, request, user)) }
  })

  app.post<{ Body: { ids?: unknown } }>('/api/background-tasks/seen', async (request, reply) => {
    const user = requireUser(database, request, reply)
    if (!user) return
    const ids = request.body?.ids
    if (!Array.isArray(ids) || ids.length > 100 || !ids.every(id => Number.isSafeInteger(id) && id > 0)) {
      return reply.code(400).send({ message: 'Résultats d’actions invalides' })
    }
    tasks.markSeen(getBackgroundTaskScope(database, request, user), ids as number[])
    return { success: true }
  })
}
