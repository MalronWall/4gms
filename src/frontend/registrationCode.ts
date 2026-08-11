const REGISTRATION_CODE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'

// Keep only the supported registration-code characters and limit them to eight symbols.
export const normalizeRegistrationCodeCharacters = (value: string) => value
  .toUpperCase()
  .replace(/[^A-Z0-9]/g, '')
  .slice(0, 8)

// Format a registration code as XXXX-XXXX while supporting partial user input.
export const formatRegistrationCode = (value: string) => {
  const normalized = normalizeRegistrationCodeCharacters(value)

  if (normalized.length <= 4) {
    return normalized
  }

  return `${normalized.slice(0, 4)}-${normalized.slice(4)}`
}

// Generate a random eight-character registration code using browser cryptography.
export const generateRegistrationCode = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(8))
  const characters = [...bytes]
    .map(value => REGISTRATION_CODE_ALPHABET[value % REGISTRATION_CODE_ALPHABET.length])
    .join('')

  return `${characters.slice(0, 4)}-${characters.slice(4)}`
}
