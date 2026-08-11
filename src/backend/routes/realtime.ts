import type { FastifyInstance } from 'fastify'
import { requireUser } from '../lib/auth.js'
import type { AppDatabase } from '../lib/database.js'
import { realtimeService, type RealtimeEvent } from '../services/realtimeService.js'

// Register one authenticated SSE stream used to invalidate visible caches without full page reloads.
export const registerRealtimeRoutes = (app: FastifyInstance, database: AppDatabase) => {
  app.get('/api/events', async (request, reply) => {
    const user = requireUser(database, request, reply)

    if (!user) {
      return
    }

    reply.hijack()
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no'
    })
    reply.raw.write('retry: 5000\n\n')

    const send = (event: RealtimeEvent) => {
      if (event.userId && event.userId !== user.id) {
        return
      }

      reply.raw.write(`data: ${JSON.stringify(event)}\n\n`)
    }
    const unsubscribe = realtimeService.subscribe(send)
    const heartbeat = setInterval(() => {
      if (!reply.raw.destroyed) {
        reply.raw.write(': keepalive\n\n')
      }
    }, 25_000)
    heartbeat.unref()

    request.raw.on('close', () => {
      clearInterval(heartbeat)
      unsubscribe()
    })
  })
}
