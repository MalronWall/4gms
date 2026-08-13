import { loadConfig } from './config.js'
import { createApp } from './app.js'
import { createDatabase } from './lib/database.js'
import { loadOrCreateEncryptionKey } from './lib/encryption.js'
import { scheduleDailyGmSync } from './jobs/gmSync.js'
import { scheduleAvailabilityCatalogSync } from './jobs/availabilityCatalogSync.js'
import { schedulePlanningSync, syncDuePlanningLocations } from './jobs/planningSync.js'
import { scheduleStatsSync, syncDueStatsLocations } from './jobs/statsSync.js'
import { LogService } from './services/logService.js'
import { NotificationService } from './services/notificationService.js'

const config = loadConfig()
const database = createDatabase(config.dataDir)
const encryptionKey = loadOrCreateEncryptionKey(config.dataDir, config.encryptionKey)
const logService = new LogService(config.dataDir, database, config.timezone)
const notificationService = new NotificationService(config.dataDir, database, logService, config.vapidSubject || 'mailto:noreply@4gms.local')
const app = await createApp(config, {
  database,
  encryptionKey,
  logService,
  notificationService
})
const gmSyncTask = scheduleDailyGmSync(
  database,
  encryptionKey,
  config.timezone,
  message => {
    app.log.error(message)
    logService.write('error', 'sync', 'Synchronisation quotidienne des Game Masters échouée', { message })
  }
)
const availabilityCatalogSyncTask = scheduleAvailabilityCatalogSync(database, encryptionKey, config.timezone, logService)
const planningSyncTask = schedulePlanningSync(
  database,
  encryptionKey,
  config.timezone,
  logService,
  notificationService
)
const statsSyncTask = scheduleStatsSync(database, encryptionKey, config.timezone, logService)
const startupSyncTimer = setTimeout(() => {
  void syncDuePlanningLocations(
    database,
    encryptionKey,
    config.timezone,
    logService,
    notificationService,
    'startup'
  )
  void syncDueStatsLocations(database, encryptionKey, config.timezone, logService, 'startup')
}, 500)
startupSyncTimer.unref()

app.addHook('onClose', async () => {
  clearTimeout(startupSyncTimer)
  gmSyncTask.stop()
  availabilityCatalogSyncTask.stop()
  planningSyncTask.stop()
  statsSyncTask.stop()
})

let shutdownStarted = false

// Close Fastify, scheduled jobs and SQLite cleanly when the development supervisor or OS stops the backend.
const shutdown = async () => {
  if (shutdownStarted) return

  shutdownStarted = true

  try {
    await app.close()
  } catch (error) {
    app.log.error(error)
    process.exitCode = 1
  }
}

// Keep repeated Ctrl+C presses from interrupting an in-progress graceful shutdown.
process.on('SIGINT', () => {
  void shutdown()
})

process.on('SIGTERM', () => {
  void shutdown()
})

try {
  await app.listen({
    host: config.host,
    port: config.port
  })
  logService.write('ok', 'server', 'Serveur 4GMs démarré', { port: config.port })
} catch (error) {
  app.log.error(error)
  process.exit(1)
}
