import { RESTART_EXIT_CODE } from './lib/serverRestart.js'
import { loadConfig } from './config.js'
import { createApp } from './app.js'
import { createDatabase } from './lib/database.js'
import { loadOrCreateEncryptionKey } from './lib/encryption.js'
import { scheduleDailyGmSync } from './jobs/gmSync.js'
import { scheduleAvailabilityCatalogSync } from './jobs/availabilityCatalogSync.js'
import { schedulePlanningSync, syncDuePlanningLocations } from './jobs/planningSync.js'
import { runSessionReminderStartupSequence, scheduleSessionReminders } from './jobs/sessionReminder.js'
import { scheduleSessionExpiryNotices } from './jobs/sessionExpiryNotice.js'
import { scheduleStatsSync, syncDueStatsLocations } from './jobs/statsSync.js'
import { LogService } from './services/logService.js'
import { NotificationService } from './services/notificationService.js'
import { realtimeService } from './services/realtimeService.js'
import { sendDueSessionReminders } from './services/sessionReminderService.js'

// Stop serving if the launcher disappears without forwarding a signal.
process.once('disconnect', () => process.exit())

const config = loadConfig()
const database = createDatabase(config.dataDir)
const encryptionKey = loadOrCreateEncryptionKey(config.dataDir, config.encryptionKey)
const logService = new LogService(config.dataDir, database, config.timezone)
const notificationService = new NotificationService(config.dataDir, database, logService, config.vapidSubject || 'mailto:noreply@4gms.local', config.timezone)
const app = await createApp(config, {
  database,
  encryptionKey,
  logService,
  notificationService,
  restartContainer: () => process.exit(RESTART_EXIT_CODE)
})
const gmSyncTask = scheduleDailyGmSync(
  database,
  encryptionKey,
  config.timezone,
  logService
)
const availabilityCatalogSyncTask = scheduleAvailabilityCatalogSync(database, encryptionKey, config.timezone, logService)
const planningSyncTask = schedulePlanningSync(
  database,
  encryptionKey,
  config.timezone,
  logService,
  notificationService
)
let resolveSessionReminderReadiness = () => {}
let isClosing = false
const sessionReminderReadiness = new Promise<void>(resolve => {
  resolveSessionReminderReadiness = resolve
})
const sessionReminderTask = scheduleSessionReminders(
  database,
  config.timezone,
  notificationService,
  logService,
  sessionReminderReadiness,
  () => isClosing
)
const sessionExpiryNoticeTask = scheduleSessionExpiryNotices(database, config.timezone, notificationService, logService)
const unsubscribePlanningReminders = realtimeService.subscribe(event => {
  if (event.type !== 'planning-updated' || !event.locationId) return
  const locationId = event.locationId
  void sessionReminderReadiness.then(() => {
    if (!isClosing) return sendDueSessionReminders(database, config.timezone, notificationService, logService, new Date(), locationId)
  }).catch(() => logService.write('error', 'session-reminder', 'Échec de l’évaluation après actualisation du planning', { locationId }))
})
const statsSyncTask = scheduleStatsSync(database, encryptionKey, config.timezone, logService)
const startupSyncTimer = setTimeout(() => {
  void runSessionReminderStartupSequence(
    () => syncDuePlanningLocations(
      database,
      encryptionKey,
      config.timezone,
      logService,
      notificationService,
      'startup'
    ),
    () => isClosing
      ? Promise.resolve()
      : sendDueSessionReminders(database, config.timezone, notificationService, logService)
  ).catch(error => {
    const message = error instanceof Error ? error.message : 'Erreur de rappel inconnue'
    logService.write('error', 'session-reminder', 'Échec du rattrapage des rappels au démarrage', { message })
  }).finally(() => {
    resolveSessionReminderReadiness()
  })
  void syncDueStatsLocations(database, encryptionKey, config.timezone, logService, 'startup')
}, 500)
startupSyncTimer.unref()

app.addHook('onClose', async () => {
  isClosing = true
  clearTimeout(startupSyncTimer)
  resolveSessionReminderReadiness()
  gmSyncTask.stop()
  availabilityCatalogSyncTask.stop()
  planningSyncTask.stop()
  sessionReminderTask.stop()
  unsubscribePlanningReminders()
  sessionExpiryNoticeTask.stop()
  statsSyncTask.stop()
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
