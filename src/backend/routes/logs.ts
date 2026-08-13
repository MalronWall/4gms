import type { FastifyInstance } from 'fastify'
import { requireAdmin } from '../lib/auth.js'
import type { AppDatabase } from '../lib/database.js'
import { LogService, type AppLogLevel } from '../services/logService.js'

interface LogsQuery {
  levels?: string
  search?: string
  page?: string
  pageSize?: string
}

// Parse comma-separated administrator log filters while ignoring unsupported values.
const parseLevels = (value: string | undefined) => {
  const allowed = new Set<AppLogLevel>(['info', 'ok', 'warning', 'error'])

  return (value || '')
    .split(',')
    .map(level => level.trim() as AppLogLevel)
    .filter(level => allowed.has(level))
}

// Register administrator-only log browsing, retention and export routes.
export const registerLogRoutes = (
  app: FastifyInstance,
  database: AppDatabase,
  logService: LogService
) => {
  app.get<{ Querystring: LogsQuery }>('/api/admin/logs', async (request, reply) => {
    if (!requireAdmin(database, request, reply)) {
      return
    }

    const result = logService.query({
      levels: parseLevels(request.query.levels),
      search: request.query.search,
      page: Number(request.query.page || 1),
      pageSize: Number(request.query.pageSize || 20)
    })

    return {
      ...result,
      retention: logService.getRetentionSetting()
    }
  })

  app.get('/api/admin/logs/settings', async (request, reply) => {
    if (!requireAdmin(database, request, reply)) {
      return
    }

    return { retention: logService.getRetentionSetting() }
  })

  app.put('/api/admin/logs/settings', async (request, reply) => {
    if (!requireAdmin(database, request, reply)) {
      return
    }

    try {
      const body = request.body as { value?: unknown; unit?: unknown }
      const retention = logService.setRetention(body.value, body.unit)
      logService.write('ok', 'logs', 'Durée de conservation des logs modifiée', {
        retentionValue: retention.value,
        retentionUnit: retention.unit
      })
      return { success: true, retention }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Durée invalide'
      return reply.code(400).send({ message })
    }
  })

  app.get('/api/admin/logs/export', async (request, reply) => {
    if (!requireAdmin(database, request, reply)) {
      return
    }

    const archive = await logService.exportZip()
    const date = new Date().toISOString().slice(0, 10)
    logService.write('info', 'logs', 'Export ZIP des logs généré')

    return reply
      .type('application/zip')
      .header('content-disposition', `attachment; filename="4gms-logs-${date}.zip"`)
      .send(archive)
  })
}
