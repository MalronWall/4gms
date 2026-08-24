import { listLocations, type AppDatabase } from '../lib/database.js'
import { syncAvailabilityCatalogForLocation } from './availabilityService.js'
import { syncLocationMembers } from './locationService.js'
import { LogService } from './logService.js'
import {
  getOtherSyncScopeValue,
  normalizeOtherSyncScopeValue,
  type OtherSyncKey
} from './maintenanceSettings.js'
import { NotificationService } from './notificationService.js'
import { syncLocationPlanning, syncLocationPlanningToday } from './planningSyncService.js'
import { getCurrentStatsDayRange, syncLocationStatsRolling } from './statsSyncService.js'
import { realtimeService } from './realtimeService.js'

export interface ForcedOtherSyncResult {
  success: boolean
  locationCount: number
  successCount: number
  failureCount: number
  itemCount: number
  failures: Array<{
    locationId: number
    label: string
    message: string
  }>
}

type MaintenanceSyncNow = Date | (() => Date)

const resolveMaintenanceSyncNow = (value: MaintenanceSyncNow) => value instanceof Date ? value : value()

// Resolve an optional unsaved administrator scope while preserving defaults for snapshot-only refreshes.
const resolveForcedScope = (database: AppDatabase, key: OtherSyncKey, rawScopeValue: unknown) => {
  if (rawScopeValue === undefined) {
    return getOtherSyncScopeValue(database, key)
  }

  return normalizeOtherSyncScopeValue(key, rawScopeValue)
}

// Run one selected maintenance operation immediately for every configured location and report partial failures.
export const forceOtherSync = async (
  database: AppDatabase,
  encryptionKey: Buffer,
  timezone: string,
  logService: LogService,
  notificationService: NotificationService,
  key: OtherSyncKey,
  rawScopeValue?: unknown,
  now: MaintenanceSyncNow = () => new Date()
): Promise<ForcedOtherSyncResult> => {
  const scopeValue = resolveForcedScope(database, key, rawScopeValue)
  const locations = listLocations(database)
  const failures: ForcedOtherSyncResult['failures'] = []
  let successCount = 0
  let itemCount = 0

  logService.write('info', 'maintenance-force', 'Actualisation forcée démarrée', {
    key,
    locationCount: locations.length,
    scopeValue
  })

  for (const location of locations) {
    try {
      if (key === 'planningToday') {
        const result = await syncLocationPlanningToday(
          database,
          encryptionKey,
          timezone,
          logService,
          notificationService,
          location.id,
          'manual',
          scopeValue ?? 0,
          now
        )
        itemCount += result.itemCount
      } else if (key === 'planning') {
        const result = await syncLocationPlanning(
          database,
          encryptionKey,
          timezone,
          logService,
          notificationService,
          location.id,
          'manual',
          scopeValue ?? 3,
          getOtherSyncScopeValue(database, 'planningToday') ?? 0,
          now
        )
        itemCount += result.itemCount
      } else if (key === 'stats') {
        const result = await syncLocationStatsRolling(
          database,
          encryptionKey,
          timezone,
          logService,
          location.id,
          scopeValue ?? 7,
          'manual',
          now
        )
        itemCount += result.itemCount
      } else if (key === 'gmMembers') {
        const members = await syncLocationMembers(database, encryptionKey, location.id)
        itemCount += members.length
        logService.write('ok', 'gm-sync', 'Synchronisation forcée des Game Masters terminée', {
          locationId: location.id,
          gmCount: members.length
        })
      } else {
        const localDate = getCurrentStatsDayRange(resolveMaintenanceSyncNow(now), timezone).start.slice(0, 10)
        const catalog = await syncAvailabilityCatalogForLocation(database, encryptionKey, location.id, localDate)
        itemCount += catalog.tasks.length + catalog.statuses.length
        logService.write('ok', 'availability-catalog', 'Actualisation forcée des tâches et disponibilités terminée', {
          locationId: location.id,
          taskCount: catalog.tasks.length,
          statusCount: catalog.statuses.length
        })
      }

      successCount += 1
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Erreur de synchronisation inconnue'
      failures.push({ locationId: location.id, label: location.label, message })
      logService.write('error', 'maintenance-force', 'Actualisation forcée échouée pour un établissement', {
        key,
        locationId: location.id,
        message
      })
    }
  }

  if (key === 'gmMembers' && successCount > 0) {
    realtimeService.publish({ type: 'locations-updated' })
  }

  const result = {
    success: failures.length === 0,
    locationCount: locations.length,
    successCount,
    failureCount: failures.length,
    itemCount,
    failures
  }

  logService.write(failures.length === 0 ? 'ok' : 'warning', 'maintenance-force', 'Actualisation forcée terminée', {
    key,
    locationCount: result.locationCount,
    successCount: result.successCount,
    failureCount: result.failureCount,
    itemCount: result.itemCount
  })

  return result
}
