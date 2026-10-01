import type { AppDatabase } from '../lib/database.js'
import {
  findLocationById,
  getAvailabilityCatalog,
  getUserGmProfile,
  listGmMembers,
  setAvailabilityCatalog,
  setAvailabilityCatalogError
} from '../lib/database.js'
import type { AvailabilityCatalog } from '../types.js'
import { FourEscapeActionError, FourEscapeClient, parsePlanningOrganizationAvailability } from './fourEscapeClient.js'
import { resolveGmExternalIds } from './gmAliases.js'
import { readLocationCredentials } from './locationService.js'
import { readUserEscapeCredentials } from './userEscapeCredentialService.js'

// Return the 4GMs API status that best represents one external 4escape failure.
export const getAvailabilityErrorStatus = (error: unknown) => error instanceof FourEscapeActionError
  ? error.statusCode
  : 502

// Validate a date-only value before it is sent to 4escape.
export const normalizeAvailabilityDate = (value: unknown) => {
  const date = typeof value === 'string' ? value.trim() : ''

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new FourEscapeActionError('Date de disponibilité invalide', 400)
  }

  const parsed = new Date(`${date}T12:00:00Z`)

  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw new FourEscapeActionError('Date de disponibilité invalide', 400)
  }

  return date
}

// Validate a five-minute HH:mm value used by the availability editor.
export const normalizeAvailabilityTime = (value: unknown, label: string) => {
  const time = typeof value === 'string' ? value.trim() : ''
  const match = time.match(/^(\d{2}):(\d{2})$/)

  if (!match) {
    throw new FourEscapeActionError(`${label} invalide`, 400)
  }

  const hour = Number(match[1])
  const minute = Number(match[2])

  if (hour > 23 || minute > 59 || minute % 5 !== 0) {
    throw new FourEscapeActionError(`${label} invalide : utilise un pas de 5 minutes`, 400)
  }

  return time
}

// Retry one user-owned 4escape action across the premises attached to the platform.
const runWithUserCredentials = async <T>(
  database: AppDatabase,
  encryptionKey: Buffer,
  userId: number,
  locationId: number,
  action: (client: FourEscapeClient, premiseId: string | undefined, premiseIds: string[]) => Promise<T>
) => {
  const location = findLocationById(database, locationId)

  if (!location) {
    throw new FourEscapeActionError('Établissement introuvable', 404)
  }

  const credentials = readUserEscapeCredentials(database, encryptionKey, userId, locationId)
  const premiseIds = location.premises.map(premise => premise.id)
  const loginPremiseIds = premiseIds.length > 0 ? premiseIds : [undefined]
  let lastError: unknown = null

  for (const premiseId of loginPremiseIds) {
    try {
      const client = new FourEscapeClient(location.baseUrl)
      return await action(client, premiseId, premiseIds)
    } catch (error) {
      lastError = error

      if (error instanceof FourEscapeActionError && error.statusCode === 403) {
        throw error
      }
    }
  }

  if (lastError instanceof FourEscapeActionError) {
    throw lastError
  }

  throw new FourEscapeActionError('Impossible de se connecter à 4escape avec tes identifiants enregistrés', 502)
}

// Refresh the shared availability catalog with the administrator credentials stored for the establishment.
export const syncAvailabilityCatalogForLocation = async (
  database: AppDatabase,
  encryptionKey: Buffer,
  locationId: number,
  date = new Date().toISOString().slice(0, 10)
) => {
  const location = findLocationById(database, locationId)

  if (!location) {
    throw new Error('Établissement introuvable')
  }

  try {
    const credentials = readLocationCredentials(database, encryptionKey, locationId)
    const premiseIds = location.premises.map(premise => premise.id)
    const loginPremises = premiseIds.length > 0 ? premiseIds : [undefined]
    let lastError: unknown = null

    for (const premiseId of loginPremises) {
      try {
        const client = new FourEscapeClient(location.baseUrl)
        const catalog = await client.fetchPlanningOrganizationCatalog({ ...credentials, premiseId, date })
        setAvailabilityCatalog(database, locationId, catalog)
        return catalog
      } catch (error) {
        lastError = error
      }
    }

    throw lastError || new Error('Impossible de récupérer les listes de disponibilités')
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Erreur inconnue'
    setAvailabilityCatalogError(database, locationId, message)
    throw error
  }
}

// Ensure the shared catalog exists, using the connected user's own credentials only for this on-demand fallback.
const ensureAvailabilityCatalogForUser = async (
  database: AppDatabase,
  encryptionKey: Buffer,
  userId: number,
  locationId: number,
  date: string
): Promise<AvailabilityCatalog> => {
  const cached = getAvailabilityCatalog(database, locationId)

  if (cached.tasks.length > 0 && cached.statuses.length > 0) {
    return cached
  }

  const catalog = await runWithUserCredentials(database, encryptionKey, userId, locationId, async (client, premiseId) => {
    const credentials = readUserEscapeCredentials(database, encryptionKey, userId, locationId)
    return client.fetchPlanningOrganizationCatalog({ ...credentials, premiseId, date })
  })
  setAvailabilityCatalog(database, locationId, catalog)
  return getAvailabilityCatalog(database, locationId)
}

// Load the selected GM's availability for one day plus the cached form choices.
export const getUserAvailability = async (
  database: AppDatabase,
  encryptionKey: Buffer,
  userId: number,
  locationId: number,
  rawDate: unknown
) => {
  const date = normalizeAvailabilityDate(rawDate)
  const selectedGmId = getUserGmProfile(database, userId, locationId)

  if (!selectedGmId) {
    throw new FourEscapeActionError('Sélectionne d’abord ton identité Game Master', 409)
  }

  const members = listGmMembers(database, locationId)
  const gmName = members.find(member => member.externalId === selectedGmId)?.name || selectedGmId
  const gmExternalIds = new Set(resolveGmExternalIds(members, selectedGmId))
  const catalog = await ensureAvailabilityCatalogForUser(database, encryptionKey, userId, locationId, date)
  const payload = await runWithUserCredentials(database, encryptionKey, userId, locationId, async (client, premiseId, premiseIds) => {
    const credentials = readUserEscapeCredentials(database, encryptionKey, userId, locationId)
    return client.fetchPlanningOrganizationAvailability({ ...credentials, premiseId, premiseIds, date })
  })

  return {
    date,
    gmName,
    slot: parsePlanningOrganizationAvailability(payload, gmExternalIds, gmName),
    catalog: {
      tasks: catalog.tasks,
      statuses: catalog.statuses,
      updatedAt: catalog.updatedAt
    }
  }
}

interface AvailabilityMutationInput {
  date?: unknown
  slotId?: unknown
  startsOn?: unknown
  endsOn?: unknown
  taskId?: unknown
  accountStatus?: unknown
  observations?: unknown
}

// Accept an empty task while keeping the availability status mandatory and catalog-backed.
export const normalizeAvailabilitySelections = (
  rawTaskId: unknown,
  rawAccountStatus: unknown,
  catalog: Pick<AvailabilityCatalog, 'tasks' | 'statuses'>
) => {
  const taskId = typeof rawTaskId === 'string' ? rawTaskId.trim() : ''
  const accountStatus = typeof rawAccountStatus === 'string' ? rawAccountStatus.trim() : ''

  if (taskId && !catalog.tasks.some(task => task.id === taskId)) {
    throw new FourEscapeActionError('Choisis une tâche valide', 400)
  }

  if (!catalog.statuses.some(status => status.name === accountStatus || status.reference === accountStatus)) {
    throw new FourEscapeActionError('Choisis un type de disponibilité valide', 400)
  }

  return { taskId, accountStatus }
}

// Validate editable availability values against the current shared 4escape catalog.
const parseAvailabilityMutation = async (
  database: AppDatabase,
  encryptionKey: Buffer,
  userId: number,
  locationId: number,
  input: AvailabilityMutationInput
) => {
  const date = normalizeAvailabilityDate(input.date)
  const startsOn = normalizeAvailabilityTime(input.startsOn, 'Heure de début')
  const endsOn = normalizeAvailabilityTime(input.endsOn, 'Heure de fin')
  const observations = typeof input.observations === 'string' ? input.observations.trim().slice(0, 2000) : ''
  const catalog = await ensureAvailabilityCatalogForUser(database, encryptionKey, userId, locationId, date)
  const { taskId, accountStatus } = normalizeAvailabilitySelections(input.taskId, input.accountStatus, catalog)

  return { date, startsOn, endsOn, taskId, accountStatus, observations }
}

// Create or update one selected GM availability through the connected user's own 4escape account.
export const saveUserAvailability = async (
  database: AppDatabase,
  encryptionKey: Buffer,
  userId: number,
  locationId: number,
  input: AvailabilityMutationInput
) => {
  const values = await parseAvailabilityMutation(database, encryptionKey, userId, locationId, input)
  const selectedGmId = getUserGmProfile(database, userId, locationId)

  if (!selectedGmId) {
    throw new FourEscapeActionError('Sélectionne d’abord ton identité Game Master', 409)
  }

  const slotId = typeof input.slotId === 'string' ? input.slotId.trim() : ''

  await runWithUserCredentials(database, encryptionKey, userId, locationId, async (client, premiseId) => {
    const credentials = readUserEscapeCredentials(database, encryptionKey, userId, locationId)

    if (slotId) {
      return client.updatePlanningOrganizationSlot({ ...credentials, premiseId, slotId, ...values })
    }

    return client.addPlanningOrganizationSlot({ ...credentials, premiseId, accountId: selectedGmId, ...values })
  })

  return { success: true }
}

// Delete one selected GM availability through the connected user's own 4escape account.
export const removeUserAvailability = async (
  database: AppDatabase,
  encryptionKey: Buffer,
  userId: number,
  locationId: number,
  rawDate: unknown,
  rawSlotId: unknown
) => {
  const date = normalizeAvailabilityDate(rawDate)
  const slotId = typeof rawSlotId === 'string' ? rawSlotId.trim() : ''

  if (!/^[a-zA-Z0-9_-]{6,}$/.test(slotId)) {
    throw new FourEscapeActionError('Créneau de disponibilité invalide', 400)
  }

  await runWithUserCredentials(database, encryptionKey, userId, locationId, async (client, premiseId) => {
    const credentials = readUserEscapeCredentials(database, encryptionKey, userId, locationId)
    return client.removePlanningOrganizationSlot({ ...credentials, premiseId, date, slotId })
  })

  return { success: true }
}
