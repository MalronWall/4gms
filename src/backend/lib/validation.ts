const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

// Normalize and validate an email address for local authentication.
export const normalizeEmail = (value: unknown) => {
  if (typeof value !== 'string') {
    throw new Error('Adresse email invalide')
  }

  const email = value.trim().toLowerCase()

  if (!EMAIL_PATTERN.test(email) || email.length > 254) {
    throw new Error('Adresse email invalide')
  }

  return email
}

// Validate a local account password.
export const validatePassword = (value: unknown) => {
  if (typeof value !== 'string' || value.length < 10 || value.length > 200) {
    throw new Error('Le mot de passe doit contenir au moins 10 caractères')
  }

  return value
}

// Normalize and validate the shared registration code configured by the administrator.
export const validateRegistrationCode = (value: unknown) => {
  if (typeof value !== 'string') {
    throw new Error('Le code d’inscription doit respecter le format XXXX-XXXX')
  }

  const normalizedInput = value.trim().toUpperCase()

  if (!/^(?:[A-Z0-9]{8}|[A-Z0-9]{4}-[A-Z0-9]{4})$/.test(normalizedInput)) {
    throw new Error('Le code d’inscription doit respecter le format XXXX-XXXX')
  }

  const normalized = normalizedInput.replace('-', '')

  return `${normalized.slice(0, 4)}-${normalized.slice(4)}`
}

// Normalize a 4escape platform while keeping xxx.4escape.io as the convenient default.
export const normalizeFourEscapeUrl = (value: unknown) => {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error('Plateforme 4escape invalide')
  }

  const rawValue = value.trim()
  const defaultHost = /^[a-zA-Z0-9-]+$/.test(rawValue)
    ? `${rawValue}.4escape.io`
    : rawValue
  const withProtocol = /^https?:\/\//i.test(defaultHost) ? defaultHost : `https://${defaultHost}`
  const url = new URL(withProtocol)
  const hostname = url.hostname.toLowerCase()

  if (url.protocol !== 'https:') {
    throw new Error('La plateforme 4escape doit utiliser HTTPS')
  }

  if (url.username || url.password || url.port || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('La plateforme 4escape doit contenir uniquement un nom de domaine HTTPS')
  }

  if (hostname === 'localhost' || !hostname.includes('.') || /^[\d.:]+$/.test(hostname)) {
    throw new Error('Le domaine 4escape personnalisé est invalide')
  }

  return `https://${hostname}`
}

// Validate a required short text field.
export const validateShortText = (value: unknown, fieldName: string, maxLength = 120) => {
  if (typeof value !== 'string') {
    throw new Error(`${fieldName} invalide`)
  }

  const normalized = value.trim()

  if (!normalized || normalized.length > maxLength) {
    throw new Error(`${fieldName} invalide`)
  }

  return normalized
}
