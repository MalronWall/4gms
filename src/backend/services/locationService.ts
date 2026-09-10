import type { AppDatabase } from '../lib/database.js'
import {
  findLocationById,
  getEncryptedCredentials,
  getEncryptedLocationRegistrationCode,
  hasLocationRegistrationCode,
  insertLocation,
  listGmMembers,
  replaceGmMembers,
  replaceLocationPremises,
  setGmSyncError,
  updateLocation,
  updateLocationConnectionStatus,
  upsertEncryptedCredentials
} from '../lib/database.js'
import { decryptValue, encryptValue } from '../lib/encryption.js'
import { normalizeFourEscapeUrl, validateShortText } from '../lib/validation.js'
import type { EscapeCredentials, EscapePremise, GmMember } from '../types.js'
import { FourEscapeClient } from './fourEscapeClient.js'

export interface LocationConnectionInput {
  label?: unknown
  baseUrl: unknown
  username: unknown
  password: unknown
}

interface ResolvedConnection {
  baseUrl: string
  username: string
  password: string
  premises: EscapePremise[]
  members: GmMember[]
}

// Return a masked username hint without returning stored credentials in clear text.
const maskUsername = (username: string) => {
  if (username.length <= 2) {
    return `${username[0] ?? ''}***`
  }

  return `${username.slice(0, 2)}***`
}

// Merge Game Masters returned by several premises without duplicating a person.
const mergeMembers = (memberGroups: GmMember[][]) => {
  const members = new Map<string, GmMember>()

  const mergeProfileField = (member: GmMember, existing: GmMember | undefined, key: 'color' | 'mobilePhone') => {
    const currentValue = member[key]
    const existingValue = existing?.[key]
    if (currentValue) return currentValue
    if (existingValue) return existingValue
    if (Object.prototype.hasOwnProperty.call(member, key) || existing && Object.prototype.hasOwnProperty.call(existing, key)) return null
    return undefined
  }

  for (const group of memberGroups) {
    for (const member of group) {
      const existing = members.get(member.externalId)
      const color = mergeProfileField(member, existing, 'color')
      const mobilePhone = mergeProfileField(member, existing, 'mobilePhone')
      const mergedMember: GmMember = {
        ...member,
        name: member.name || existing?.name || ''
      }
      if (color !== undefined) mergedMember.color = color
      if (mobilePhone !== undefined) mergedMember.mobilePhone = mobilePhone
      members.set(member.externalId, mergedMember)
    }
  }

  return [...members.values()].sort((a, b) => a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' }))
}

// Fetch members from every premise detected for one platform.
const fetchMembersForPremises = async (
  baseUrl: string,
  credentials: EscapeCredentials,
  premises: EscapePremise[]
) => {
  const memberGroups: GmMember[][] = []

  if (premises.length === 0) {
    const client = new FourEscapeClient(baseUrl)
    memberGroups.push(await client.fetchMembers(credentials))
    return mergeMembers(memberGroups)
  }

  for (const premise of premises) {
    const client = new FourEscapeClient(baseUrl)
    const members = await client.fetchMembers({
      ...credentials,
      premiseId: premise.id
    })
    memberGroups.push(members)
  }

  return mergeMembers(memberGroups)
}

// Encrypt and persist both 4escape credential fields.
const saveCredentials = (
  database: AppDatabase,
  encryptionKey: Buffer,
  locationId: number,
  credentials: EscapeCredentials
) => {
  const username = encryptValue(credentials.username, encryptionKey)
  const password = encryptValue(credentials.password, encryptionKey)

  upsertEncryptedCredentials(database, locationId, {
    usernameCiphertext: username.ciphertext,
    usernameIv: username.iv,
    usernameTag: username.tag,
    passwordCiphertext: password.ciphertext,
    passwordIv: password.iv,
    passwordTag: password.tag
  })
}

// Decrypt credentials exclusively inside the backend process.
export const readLocationCredentials = (
  database: AppDatabase,
  encryptionKey: Buffer,
  locationId: number
): EscapeCredentials => {
  const row = getEncryptedCredentials(database, locationId)

  if (!row) {
    throw new Error('Identifiants 4escape introuvables')
  }

  return {
    username: decryptValue({
      ciphertext: row.username_ciphertext,
      iv: row.username_iv,
      tag: row.username_tag
    }, encryptionKey),
    password: decryptValue({
      ciphertext: row.password_ciphertext,
      iv: row.password_iv,
      tag: row.password_tag
    }, encryptionKey)
  }
}

// Validate credentials and automatically use every premise exposed by the 4escape platform.
export const resolveConnection = async (input: LocationConnectionInput): Promise<ResolvedConnection> => {
  const baseUrl = normalizeFourEscapeUrl(input.baseUrl)
  const username = validateShortText(input.username, 'Identifiant 4escape', 200)
  const password = validateShortText(input.password, 'Mot de passe 4escape', 500)
  const premises = await new FourEscapeClient(baseUrl).discoverPremises()

  const members = await fetchMembersForPremises(baseUrl, { username, password }, premises)

  if (members.length === 0) {
    throw new Error('Connexion réussie, mais aucun Game Master n’a pu être extrait de /admin/rooms/members')
  }

  return {
    baseUrl,
    username,
    password,
    premises,
    members
  }
}

// Test a connection and return every detected premise and Game Master count.
export const testLocationConnection = async (input: LocationConnectionInput) => {
  const resolved = await resolveConnection(input)

  return {
    success: true as const,
    premises: resolved.premises,
    premiseCount: resolved.premises.length,
    gmCount: resolved.members.length
  }
}

// Create a platform only after a successful 4escape authentication and member fetch.
export const createLocation = async (
  database: AppDatabase,
  encryptionKey: Buffer,
  input: LocationConnectionInput
) => {
  const label = validateShortText(input.label, 'Nom de l’établissement')
  const resolved = await resolveConnection(input)
  const locationId = insertLocation(database, {
    label,
    baseUrl: resolved.baseUrl
  })

  replaceLocationPremises(database, locationId, resolved.premises)
  saveCredentials(database, encryptionKey, locationId, {
    username: resolved.username,
    password: resolved.password
  })
  replaceGmMembers(database, locationId, resolved.members)

  return {
    success: true as const,
    locationId,
    premises: resolved.premises,
    premiseCount: resolved.premises.length,
    gmCount: resolved.members.length
  }
}

// Update a platform, optionally retaining its previously stored credentials.
export const editLocation = async (
  database: AppDatabase,
  encryptionKey: Buffer,
  locationId: number,
  input: LocationConnectionInput
) => {
  const existing = findLocationById(database, locationId)

  if (!existing) {
    throw new Error('Établissement introuvable')
  }

  const storedCredentials = readLocationCredentials(database, encryptionKey, locationId)
  const username = typeof input.username === 'string' && input.username.trim()
    ? input.username
    : storedCredentials.username
  const password = typeof input.password === 'string' && input.password
    ? input.password
    : storedCredentials.password
  const label = validateShortText(input.label, 'Nom de l’établissement')
  const resolved = await resolveConnection({
    ...input,
    username,
    password
  })

  updateLocation(database, locationId, {
    label,
    baseUrl: resolved.baseUrl
  })
  replaceLocationPremises(database, locationId, resolved.premises)
  saveCredentials(database, encryptionKey, locationId, {
    username: resolved.username,
    password: resolved.password
  })
  replaceGmMembers(database, locationId, resolved.members)

  return {
    success: true as const,
    locationId,
    premises: resolved.premises,
    premiseCount: resolved.premises.length,
    gmCount: resolved.members.length
  }
}

// Refresh cached Game Masters across every premise using only encrypted backend credentials.
export const syncLocationMembers = async (
  database: AppDatabase,
  encryptionKey: Buffer,
  locationId: number
) => {
  const location = findLocationById(database, locationId)

  if (!location) {
    throw new Error('Établissement 4escape introuvable')
  }

  try {
    const credentials = readLocationCredentials(database, encryptionKey, locationId)
    const members = await fetchMembersForPremises(location.baseUrl, credentials, location.premises)

    if (members.length === 0) {
      throw new Error('4escape nâ€™a renvoyÃ© aucun Game Master ; la liste prÃ©cÃ©dente a Ã©tÃ© conservÃ©e')
    }

    replaceGmMembers(database, locationId, members)
    updateLocationConnectionStatus(database, locationId, true)

    return members
  } catch (error) {
    updateLocationConnectionStatus(database, locationId, false)
    const message = error instanceof Error ? error.message : 'Erreur inconnue'
    setGmSyncError(database, locationId, message)
    throw error
  }
}

// Build safe admin-facing metadata for a location without clear-text credentials.
export const getAdminLocationView = (
  database: AppDatabase,
  encryptionKey: Buffer,
  locationId: number
) => {
  const location = findLocationById(database, locationId)

  if (!location) {
    return null
  }

  const credentials = readLocationCredentials(database, encryptionKey, locationId)
  const encryptedRegistrationCode = getEncryptedLocationRegistrationCode(database, locationId)
  const registrationCode = encryptedRegistrationCode?.ciphertext && encryptedRegistrationCode.iv && encryptedRegistrationCode.tag
    ? decryptValue({
      ciphertext: encryptedRegistrationCode.ciphertext,
      iv: encryptedRegistrationCode.iv,
      tag: encryptedRegistrationCode.tag
    }, encryptionKey)
    : null

  return {
    ...location,
    usernameHint: maskUsername(credentials.username),
    premiseCount: location.premises.length,
    gmCount: listGmMembers(database, locationId).length,
    hasRegistrationCode: hasLocationRegistrationCode(database, locationId),
    registrationCode
  }
}

// Test an edited platform draft while retaining any stored credential field left blank.
export const testEditedLocationConnection = async (
  database: AppDatabase,
  encryptionKey: Buffer,
  locationId: number,
  input: Partial<LocationConnectionInput>
) => {
  const location = findLocationById(database, locationId)

  if (!location) {
    throw new Error('Établissement introuvable')
  }

  const storedCredentials = readLocationCredentials(database, encryptionKey, locationId)
  const username = typeof input.username === 'string' && input.username.trim()
    ? input.username
    : storedCredentials.username
  const password = typeof input.password === 'string' && input.password
    ? input.password
    : storedCredentials.password
  const baseUrl = typeof input.baseUrl === 'string' && input.baseUrl.trim()
    ? input.baseUrl
    : location.baseUrl

  return testLocationConnection({
    baseUrl,
    username,
    password
  })
}
