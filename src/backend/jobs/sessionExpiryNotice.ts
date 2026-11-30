import cron from 'node-cron'
import { listPushSubscriptionsForUser, type AppDatabase } from '../lib/database.js'
import type { LogService } from '../services/logService.js'
import type { NotificationService } from '../services/notificationService.js'

const NOTICE_WINDOW_MS = 12 * 60 * 60 * 1000
const NOTICE_RETRY_MS = 30 * 60 * 1000

export const sendDueSessionExpiryNotices = async (database: AppDatabase, notificationService: NotificationService, now = new Date()) => {
  const nowIso = now.toISOString()
  const cutoff = new Date(now.getTime() + NOTICE_WINDOW_MS).toISOString()
  const retryCutoff = new Date(now.getTime() - NOTICE_RETRY_MS).toISOString()
  const candidates = database.prepare(`
    SELECT token_hash AS sessionHash, COALESCE(impersonator_user_id, user_id) AS userId, expires_at AS expiresAt
    FROM sessions
    WHERE expires_at > ? AND expires_at <= ?
      AND expiration_notice_sent_for IS NOT expires_at
      AND (expiration_notice_attempt_at IS NULL OR expiration_notice_attempt_at < ?)
      AND EXISTS (SELECT 1 FROM push_subscriptions WHERE session_hash = sessions.token_hash AND invalidated_at IS NULL)
  `).all(nowIso, cutoff, retryCutoff) as Array<{ sessionHash: string; userId: number; expiresAt: string }>
  const claim = database.prepare(`
    UPDATE sessions SET expiration_notice_attempt_at = ?
    WHERE token_hash = ? AND expires_at = ? AND expiration_notice_sent_for IS NOT expires_at
      AND (expiration_notice_attempt_at IS NULL OR expiration_notice_attempt_at < ?)
  `)
  const complete = database.prepare(`
    UPDATE sessions SET expiration_notice_sent_for = ? WHERE token_hash = ? AND expires_at = ?
  `)

  for (const { sessionHash, userId, expiresAt } of candidates) {
    if (!listPushSubscriptionsForUser(database, userId, sessionHash, now).length) continue
    if (!claim.run(nowIso, sessionHash, expiresAt, retryCutoff).changes) continue

    const delivered = await notificationService.sendToUser(userId, {
      title: 'Ta connexion 4GMs expire bientôt',
      body: 'Les notifications s’arrêteront à l’expiration de ta connexion. Rouvre 4GMs pour la renouveler.',
      url: '/',
      tag: '4gms-session-expiry'
    }, { sessionHash })
    if (delivered > 0) complete.run(expiresAt, sessionHash, expiresAt)
  }
}

export const scheduleSessionExpiryNotices = (
  database: AppDatabase,
  timezone: string,
  notificationService: NotificationService,
  logService: LogService
) => cron.schedule('* * * * *', async () => {
  try {
    await sendDueSessionExpiryNotices(database, notificationService)
  } catch {
    logService.write('error', 'push', 'Impossible de vérifier les connexions proches de leur expiration')
  }
}, { timezone, noOverlap: true })
