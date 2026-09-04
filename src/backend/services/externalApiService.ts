import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import type { FastifyRequest } from 'fastify'
import { getSetting, setSetting, type AppDatabase } from '../lib/database.js'
import { decryptValue, encryptValue, type EncryptedValue } from '../lib/encryption.js'

const EXTERNAL_API_KEY_SETTING = 'external_api_key_v1'
const EXTERNAL_API_KEY_PREFIX = '4gms_'

interface StoredExternalApiKey extends EncryptedValue {
  hash: string
}

// Hash API keys before comparison so authentication never depends on plaintext database values.
const hashExternalApiKey = (value: string) => createHash('sha256').update(value).digest('hex')

// Parse one encrypted API-key setting without trusting manually edited SQLite content.
const parseStoredExternalApiKey = (value: string | null): StoredExternalApiKey | null => {
  if (!value) return null

  try {
    const parsed = JSON.parse(value) as Partial<StoredExternalApiKey>
    if (
      typeof parsed.ciphertext !== 'string'
      || typeof parsed.iv !== 'string'
      || typeof parsed.tag !== 'string'
      || typeof parsed.hash !== 'string'
      || !/^[a-f0-9]{64}$/i.test(parsed.hash)
    ) {
      return null
    }

    return {
      ciphertext: parsed.ciphertext,
      iv: parsed.iv,
      tag: parsed.tag,
      hash: parsed.hash.toLowerCase()
    }
  } catch {
    return null
  }
}

// Generate one opaque API key with an identifiable prefix for support and secret scanners.
export const generateExternalApiKey = () => `${EXTERNAL_API_KEY_PREFIX}${randomBytes(32).toString('base64url')}`

// Persist a freshly generated API key encrypted at rest while retaining only a SHA-256 verifier beside it.
export const rotateExternalApiKey = (database: AppDatabase, encryptionKey: Buffer) => {
  const apiKey = generateExternalApiKey()
  const encrypted = encryptValue(apiKey, encryptionKey)
  const stored: StoredExternalApiKey = {
    ...encrypted,
    hash: hashExternalApiKey(apiKey)
  }
  setSetting(database, EXTERNAL_API_KEY_SETTING, JSON.stringify(stored))
  return apiKey
}

// Return the current displayable key, creating one automatically on first use or after a malformed legacy value.
export const getOrCreateExternalApiKey = (database: AppDatabase, encryptionKey: Buffer) => {
  const stored = parseStoredExternalApiKey(getSetting(database, EXTERNAL_API_KEY_SETTING))

  if (!stored) {
    return rotateExternalApiKey(database, encryptionKey)
  }

  try {
    return decryptValue(stored, encryptionKey)
  } catch {
    return rotateExternalApiKey(database, encryptionKey)
  }
}

// Extract the documented Bearer token while retaining X-API-Key compatibility for simple clients.
export const readExternalApiKey = (request: FastifyRequest) => {
  const authorization = request.headers.authorization?.trim() || ''
  const bearerMatch = authorization.match(/^Bearer\s+(.+)$/i)

  if (bearerMatch?.[1]?.trim()) {
    return bearerMatch[1].trim()
  }

  const headerValue = request.headers['x-api-key']
  return typeof headerValue === 'string' ? headerValue.trim() : ''
}

// Verify one supplied key in constant time against the encrypted-at-rest application key.
export const verifyExternalApiKey = (database: AppDatabase, encryptionKey: Buffer, candidate: string) => {
  if (!candidate) return false

  const stored = parseStoredExternalApiKey(getSetting(database, EXTERNAL_API_KEY_SETTING))
  if (!stored) return false

  const expected = Buffer.from(stored.hash, 'hex')
  const actual = Buffer.from(hashExternalApiKey(candidate), 'hex')
  return expected.length === actual.length && timingSafeEqual(expected, actual)
}
