import { getBackgroundTaskScope, prefersBackgroundTask, type BackgroundTasks } from '../services/backgroundTasks.js'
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
  logService: LogService,
  tasks: BackgroundTasks
) => {
  type EmailTestInput = AdminEmailConfigurationInput & { userId: number }
  const sendTest = async (adminUserId: number, body: EmailTestInput) => {
    const result = await emailService.sendTest(body.userId, body)
    logService.write('ok', 'admin-email', 'Email de test envoyé', {
      adminUserId, recipientUserId: body.userId, deliveryMethod: result.method
    })
    return result
  }

  tasks.register<EmailTestInput>('email-test', async (body, { userId }) => {
    try {
      const result = await sendTest(userId, body)
      return { type: 'success', message: 'Email de test envoyé à ' + result.recipient + '.' }
    } catch (error) {
      const details = getEmailDeliveryErrorDetails(error, 'Envoi de test impossible')
      logService.write('error', 'admin-email', 'Envoi de test échoué', { adminUserId: userId, ...details })
      return { type: 'error', status: 400, ...details }
    }
  })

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

      const input = { ...body, userId }
      if (prefersBackgroundTask(request)) {
        const task = tasks.enqueue(getBackgroundTaskScope(database, request, admin), 'email-test', String(userId), input)
        return reply.header('Preference-Applied', 'respond-async').code(202).send({ task })
      }
      return { success: true, ...await sendTest(admin.id, input) }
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
