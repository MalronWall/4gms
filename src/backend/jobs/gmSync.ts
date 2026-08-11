import cron from 'node-cron'
import type { AppDatabase } from '../lib/database.js'
import { listLocations } from '../lib/database.js'
import { syncLocationMembers } from '../services/locationService.js'

// Schedule the daily 06:00 Game Master refresh for every configured location.
export const scheduleDailyGmSync = (
  database: AppDatabase,
  encryptionKey: Buffer,
  timezone: string,
  logError: (message: string) => void
) => cron.schedule('0 6 * * *', async () => {
  for (const location of listLocations(database)) {
    try {
      await syncLocationMembers(database, encryptionKey, location.id)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Erreur inconnue'
      logError(`GM sync failed for location ${location.id}: ${message}`)
    }
  }
}, {
  timezone,
  noOverlap: true
})
