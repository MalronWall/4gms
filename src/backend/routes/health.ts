import type { FastifyInstance } from 'fastify'
import { APP_VERSION } from '../version.js'

// Register the application health endpoint used by Docker and external monitors.
export const registerHealthRoutes = (app: FastifyInstance) => {
  app.get('/api/health', async () => ({
    app: '4GMs',
    status: 'ok',
    version: APP_VERSION
  }))
}
