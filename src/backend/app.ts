import { registerBackgroundTaskRoutes } from './routes/backgroundTasks.js'
import { registerContainerRestartRoutes } from './routes/containerRestart.js'
import { BackgroundTasks } from './services/backgroundTasks.js'
import { interruptPlanningSyncRuns } from './services/planningSyncHistory.js'
import { existsSync } from 'node:fs'
import path from 'node:path'
import Fastify, { type FastifyInstance } from 'fastify'
import cookie from '@fastify/cookie'
import rateLimit from '@fastify/rate-limit'
import fastifyStatic from '@fastify/static'
import type { AppConfig } from './config.js'
import { createDatabase, deleteExpiredPasswordResetTokens, deleteExpiredSessions, type AppDatabase } from './lib/database.js'
import { loadOrCreateEncryptionKey } from './lib/encryption.js'
import { registerAdminRoutes } from './routes/admin.js'
import { registerAdminEmailRoutes } from './routes/adminEmail.js'
import { registerAdminMaintenanceSyncRoutes } from './routes/adminMaintenanceSync.js'
import { registerAdminPlanningSyncRoutes } from './routes/adminPlanningSync.js'
import { registerAlertRoutes } from './routes/alerts.js'
import { registerAuthRoutes } from './routes/auth.js'
import { registerHealthRoutes } from './routes/health.js'
import { registerFeedbackRoutes } from './routes/feedback.js'
import { registerExternalApiRoutes } from './routes/externalApi.js'
import { registerLogRoutes } from './routes/logs.js'
import { registerPlanningRoutes } from './routes/planning.js'
import { registerPlanningAvailabilityRoutes } from './routes/planningAvailability.js'
import { registerPlanningSessionRoutes } from './routes/planningSessions.js'
import { registerPushRoutes } from './routes/push.js'
import { registerRealtimeRoutes } from './routes/realtime.js'
import { registerSettingsRoutes } from './routes/settings.js'
import { registerStatsRoutes } from './routes/stats.js'
import { LogService } from './services/logService.js'
import { NotificationService } from './services/notificationService.js'
import { EmailService, type EmailServiceActions } from './services/emailService.js'
import { PasswordResetService, type PasswordResetActions } from './services/passwordResetService.js'

interface StaticAssetReply {
  header: (name: string, value: string) => unknown
}

// Prevent browser and proxy caches from hiding a newly deployed service worker build.
export const setStaticAssetHeaders = (response: StaticAssetReply, filePath: string) => {
  if (path.basename(filePath) !== 'sw.js') return
  response.header('Cache-Control', 'no-store, no-cache, must-revalidate')
  response.header('Service-Worker-Allowed', '/')
}

export interface AppDependencies {
  restartContainer?: () => void
  database?: AppDatabase
  encryptionKey?: Buffer
  logger?: boolean
  logService?: LogService
  notificationService?: NotificationService
  emailService?: EmailServiceActions
  passwordResetService?: PasswordResetActions
}

// Resolve the escape identifier carried by location-scoped routes without logging request payloads.
const getRequestLocationId = (request: { routeOptions: { url?: string }; params: unknown; query: unknown; body: unknown }) => {
  const route = request.routeOptions.url || ''
  const params = request.params && typeof request.params === 'object' ? request.params as Record<string, unknown> : {}
  const query = request.query && typeof request.query === 'object' ? request.query as Record<string, unknown> : {}
  const body = request.body && typeof request.body === 'object' ? request.body as Record<string, unknown> : {}
  const rawValue = route.includes('/locations/:id')
    ? params.id
    : route.startsWith('/api/alerts')
      ? body.locationId ?? query.locationId
      : route.startsWith('/api/external/')
        ? query.locationId
        : null
  const locationId = Number(rawValue)

  return Number.isInteger(locationId) && locationId > 0 ? locationId : null
}

// Build the Fastify application with all API routes and the compiled PWA when available.
export const createApp = async (
  config: AppConfig,
  dependencies: AppDependencies = {}
): Promise<FastifyInstance> => {
  const app = Fastify({
    trustProxy: true,
    bodyLimit: 128 * 1024,
    logger: (dependencies.logger ?? config.isProduction)
      ? {
          redact: {
            paths: ['req.headers.cookie', 'req.headers.authorization'],
            censor: '[REDACTED]'
          }
        }
      : false
  })
  const database = dependencies.database ?? createDatabase(config.dataDir)
  const encryptionKey = dependencies.encryptionKey ?? loadOrCreateEncryptionKey(config.dataDir, config.encryptionKey)
  const logService = dependencies.logService ?? new LogService(config.dataDir, database, config.timezone)
  const notificationService = dependencies.notificationService
    ?? new NotificationService(config.dataDir, database, logService, config.vapidSubject || 'mailto:noreply@4gms.local', config.timezone)
  const emailService = dependencies.emailService ?? new EmailService(database, encryptionKey, config)
  const passwordResetService = dependencies.passwordResetService
    ?? new PasswordResetService(database, emailService, logService, config)

  // Log every mutating API action and every failed API response without recording request bodies or credentials.
  app.addHook('onResponse', async (request, reply) => {
    if (!request.url.startsWith('/api/')) return

    const method = request.method.toUpperCase()
    const statusCode = reply.statusCode
    const isMutation = !['GET', 'HEAD', 'OPTIONS'].includes(method)

    if (!isMutation && statusCode < 400) return

    const route = request.routeOptions.url || request.url.split('?')[0] || '/api'
    const level = statusCode >= 500 ? 'error' : statusCode >= 400 ? 'warning' : 'ok'
    const locationId = getRequestLocationId(request)
    logService.write(level, 'api-request', `${method} ${route}`, {
      statusCode,
      ...(locationId ? { locationId } : {})
    })
  })

  await app.register(cookie)
  await app.register(rateLimit, {
    global: false
  })

  // Keep one bounded binary multipart parser for direct session-photo uploads.
  app.addContentTypeParser(/^multipart\/form-data(?:;.*)?$/i, {
    parseAs: 'buffer',
    bodyLimit: 13 * 1024 * 1024
  }, (_request, body, done) => done(null, body))

  const tasks = new BackgroundTasks(database, encryptionKey)
  app.addHook('onReady', async () => {
    interruptPlanningSyncRuns(database)
    tasks.start()
  })
  app.addHook('preClose', async () => tasks.close())

  registerHealthRoutes(app)
  registerBackgroundTaskRoutes(app, database, tasks)
  registerContainerRestartRoutes(app, database, logService, dependencies.restartContainer)
  registerFeedbackRoutes(app, database, logService, notificationService, config.timezone)
  registerAuthRoutes(app, database, config, logService, passwordResetService, tasks)
  registerAdminRoutes(app, database, encryptionKey, logService, notificationService, passwordResetService, tasks)
  registerAdminEmailRoutes(app, database, emailService, logService, tasks)
  registerAdminMaintenanceSyncRoutes(app, database, encryptionKey, config.timezone, logService, notificationService, tasks)
  registerAdminPlanningSyncRoutes(app, database, encryptionKey, config.timezone, logService, notificationService, tasks)
  registerPlanningRoutes(app, database, encryptionKey, config.timezone, logService)
  registerPlanningAvailabilityRoutes(app, database, encryptionKey, logService)
  registerPlanningSessionRoutes(app, database, encryptionKey, config.timezone, logService, tasks)
  registerSettingsRoutes(app, database, logService)
  registerStatsRoutes(app, database, encryptionKey, config.timezone, logService)
  registerExternalApiRoutes(app, database, encryptionKey, config.timezone, logService)
  registerPushRoutes(app, database, notificationService, logService)
  registerAlertRoutes(app, database, config.timezone, notificationService, logService)
  registerRealtimeRoutes(app, database)
  registerLogRoutes(app, database, logService)

  const frontendDir = path.resolve(process.cwd(), 'dist/frontend')

  if (existsSync(frontendDir)) {
    await app.register(fastifyStatic, {
      root: frontendDir,
      prefix: '/',
      setHeaders: setStaticAssetHeaders
    })
  }

  app.setNotFoundHandler(async (request, reply) => {
    if (request.url.startsWith('/api/')) {
      return reply.code(404).send({ message: 'Route API introuvable' })
    }

    if (existsSync(path.join(frontendDir, 'index.html'))) {
      return reply.type('text/html').sendFile('index.html')
    }

    return reply.code(404).send({ message: 'Frontend non compilé' })
  })

  deleteExpiredSessions(database)
  deleteExpiredPasswordResetTokens(database)
  logService.cleanup()
  const logCleanupTimer = setInterval(() => logService.cleanup(), 60 * 1000)
  logCleanupTimer.unref()

  app.addHook('onClose', async () => {
    clearInterval(logCleanupTimer)
    database.close()
  })

  return app
}
