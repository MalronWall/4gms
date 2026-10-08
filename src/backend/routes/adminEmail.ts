import type { FastifyInstance } from 'fastify'
import { requireAdmin } from '../lib/auth.js'
import { listAdminUsers, type AppDatabase } from '../lib/database.js'
import { getEmailDeliveryErrorDetails, type AdminEmailConfigurationInput, type EmailServiceActions } from '../services/emailService.js'
import { LogService } from '../services/logService.js'

// Expose administrator email delivery, template preview and test controls without returning SMTP secrets.
export const registerAdminEmailRoutes = (
  app: FastifyInstance,
  database: AppDatabase,
  emailService: EmailServiceActions,
  logService: LogService
) => {
  app.get('/api/admin/email', async (request, reply) => {
    const admin = requireAdmin(database, request, reply)
    if (!admin) return

    return {
      ...emailService.getAdminConfiguration(admin.id),
      recipients: listAdminUsers(database).map(user => ({
        id: user.id,
        email: user.email,
        isCurrent: user.id === admin.id
      }))
    }
  })

  app.put('/api/admin/email', async (request, reply) => {
    const admin = requireAdmin(database, request, reply)
    if (!admin) return

    try {
      const configuration = emailService.saveAdminConfiguration(request.body as AdminEmailConfigurationInput, admin.id)
      logService.write('ok', 'admin-email', 'Configuration des emails enregistrée', {
        adminUserId: admin.id,
        deliveryMethod: configuration.delivery.method
      })
      return { success: true, ...configuration }
    } catch (error) {
      const details = getEmailDeliveryErrorDetails(error, 'Configuration email invalide')
      logService.write('warning', 'admin-email', 'Configuration des emails refusée', { adminUserId: admin.id, ...details })
      return reply.code(400).send(details)
    }
  })

  app.post('/api/admin/email/test', {
    config: { rateLimit: { max: 10, timeWindow: '15 minutes' } }
  }, async (request, reply) => {
    const admin = requireAdmin(database, request, reply)
    if (!admin) return

    try {
      const body = request.body && typeof request.body === 'object'
        ? request.body as AdminEmailConfigurationInput & { userId?: unknown }
        : {}
      const userId = typeof body.userId === 'number' ? body.userId : Number.parseInt(String(body.userId ?? ''), 10)
      if (!Number.isInteger(userId) || userId <= 0) throw new Error('Choisis un compte destinataire')

      const result = await emailService.sendTest(userId, body)
      logService.write('ok', 'admin-email', 'Email de test envoyé', {
        adminUserId: admin.id,
        recipientUserId: userId,
        deliveryMethod: result.method
      })
      return { success: true, ...result }
    } catch (error) {
      const details = getEmailDeliveryErrorDetails(error, 'Envoi de test impossible')
      logService.write('error', 'admin-email', 'Envoi de test échoué', { adminUserId: admin.id, ...details })
      return reply.code(400).send(details)
    }
  })

  app.post('/api/admin/email/smtp-test', {
    config: { rateLimit: { max: 20, timeWindow: '15 minutes' } }
  }, async (request, reply) => {
    const admin = requireAdmin(database, request, reply)
    if (!admin) return

    try {
      const body = request.body && typeof request.body === 'object'
        ? request.body as { delivery?: unknown }
        : {}
      const result = await emailService.testSmtpConnection(body.delivery)
      logService.write('ok', 'admin-email', 'Connexion SMTP testée avec succès', {
        adminUserId: admin.id,
        smtpHost: result.host,
        smtpPort: result.port,
        smtpSecure: result.secure
      })
      return { success: true, ...result }
    } catch (error) {
      const details = getEmailDeliveryErrorDetails(error, 'Connexion SMTP impossible')
      logService.write('warning', 'admin-email', 'Test de connexion SMTP échoué', { adminUserId: admin.id, ...details })
      return reply.code(400).send(details)
    }
  })
}
