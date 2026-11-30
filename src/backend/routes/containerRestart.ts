import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import { requireAdmin } from '../lib/auth.js'
import type { AppDatabase } from '../lib/database.js'
import type { LogService } from '../services/logService.js'

export const registerContainerRestartRoutes = (
  app: FastifyInstance,
  database: AppDatabase,
  logService: LogService,
  restart?: () => void
) => {
  const instanceId = randomUUID()
  let restartPending = false

  app.get('/api/admin/container', async (request, reply) => {
    if (!requireAdmin(database, request, reply)) return
    reply.header('Cache-Control', 'no-store')
    return { enabled: Boolean(restart), instanceId }
  })

  app.post('/api/admin/container/restart', {
    config: { rateLimit: { max: 3, timeWindow: '1 minute' } }
  }, async (request, reply) => {
    const admin = requireAdmin(database, request, reply)
    if (!admin) return
    if (!restart) return reply.code(409).send({ message: 'Le redémarrage depuis 4GMs est désactivé sur ce serveur.' })

    if (!restartPending) {
      restartPending = true
      logService.write('warning', 'server', 'Redémarrage de 4GMs demandé', { userId: admin.id })
      // Let the acknowledgement leave the socket before the launcher restarts the application process.
      const timer = setTimeout(restart, 750)
      timer.unref()
    }

    return reply.code(202).send({ instanceId })
  })
}
