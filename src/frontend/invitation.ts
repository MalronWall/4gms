import { formatRegistrationCode, normalizeRegistrationCodeCharacters } from './registrationCode'

export const PENDING_INVITATION_STORAGE_KEY = '4gms-pending-invitation-code'
export const PUBLIC_APP_ORIGIN = 'https://4gms.mwserver.fr'

// Accept a complete invitation code from either an URL or a formatted input.
export const normalizeInvitationCode = (value: string) => {
  const normalized = normalizeRegistrationCodeCharacters(value)
  return normalized.length === 8 ? formatRegistrationCode(normalized) : null
}

export const buildInvitationUrl = (code: string, origin = PUBLIC_APP_ORIGIN) => {
  const normalized = normalizeInvitationCode(code)
  if (!normalized) return null
  return new URL(`/invite/${encodeURIComponent(normalized)}`, origin).href
}

export const persistPendingInvitation = (code: string, storage: Pick<Storage, 'setItem'> = window.localStorage) => {
  const normalized = normalizeInvitationCode(code)
  if (!normalized) return null
  try {
    storage.setItem(PENDING_INVITATION_STORAGE_KEY, normalized)
  } catch {
    // The current route still carries the code when private storage is unavailable.
  }
  return normalized
}

export const readPendingInvitation = (storage: Pick<Storage, 'getItem'> = window.localStorage) => {
  try {
    return normalizeInvitationCode(storage.getItem(PENDING_INVITATION_STORAGE_KEY) || '')
  } catch {
    return null
  }
}

export const clearPendingInvitation = (storage: Pick<Storage, 'removeItem'> = window.localStorage) => {
  try {
    storage.removeItem(PENDING_INVITATION_STORAGE_KEY)
  } catch {
    // Browser storage is optional once the invitation has been applied.
  }
}

// Limit the installation-first invitation experience to phones and tablets.
export const isMobileOrTablet = (userAgent: string, maxTouchPoints = 0) => (
  /Android|iPad|iPhone|iPod|Mobile|Tablet/i.test(userAgent)
  || /Macintosh/i.test(userAgent) && maxTouchPoints > 1
)
