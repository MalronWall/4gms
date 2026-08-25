import cron from 'node-cron'
import type { AppDatabase } from '../lib/database.js'
import { LogService } from '../services/logService.js'
import { NotificationService } from '../services/notificationService.js'
import { sendDueSessionReminders } from '../services/sessionReminderService.js'

// Keep startup planning refresh and reminder catch-up strictly ordered.
export const runSessionReminderStartupSequence = async (
  syncPlanning: () => Promise<unknown>,
  sendReminders: () => Promise<unknown>
) => {
  await syncPlanning()
  await sendReminders()
}

// A cron tick that starts during boot waits for the complete startup sequence.
export const runSessionRemindersWhenReady = async (
  readiness: Promise<unknown>,
  sendReminders: () => Promise<unknown>,
  isClosing: () => boolean = () => false
) => {
  await readiness

  if (isClosing()) return

  return sendReminders()
}

// Evaluate reminders every minute independently from the remote planning synchronization cadence.
export const scheduleSessionReminders = (
  database: AppDatabase,
  timezone: string,
  notificationService: NotificationService,
  logService: LogService,
  readiness: Promise<unknown> = Promise.resolve(),
  isClosing: () => boolean = () => false
) => cron.schedule('* * * * *', async () => {
  try {
    await runSessionRemindersWhenReady(
      readiness,
      () => sendDueSessionReminders(database, timezone, notificationService, logService),
      isClosing
    )
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Erreur de rappel inconnue'
    logService.write('error', 'session-reminder', 'Échec de l’évaluation des rappels de session', { message })
  }
}, {
  timezone,
  noOverlap: true
})
