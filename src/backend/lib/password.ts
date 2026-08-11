import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const scrypt = promisify(scryptCallback)
const KEY_LENGTH = 64
const HASH_PREFIX = 'scrypt-v1'

// Hash a password or registration code using scrypt and a random salt.
export const hashSecret = async (value: string) => {
  const salt = randomBytes(16)
  const derivedKey = await scrypt(value, salt, KEY_LENGTH) as Buffer

  return `${HASH_PREFIX}$${salt.toString('base64')}$${derivedKey.toString('base64')}`
}

// Verify a password or registration code against a stored scrypt hash.
export const verifySecret = async (value: string, storedHash: string) => {
  const [prefix, saltBase64, hashBase64] = storedHash.split('$')

  if (prefix !== HASH_PREFIX || !saltBase64 || !hashBase64) {
    return false
  }

  const salt = Buffer.from(saltBase64, 'base64')
  const expectedHash = Buffer.from(hashBase64, 'base64')
  const actualHash = await scrypt(value, salt, expectedHash.length) as Buffer

  return expectedHash.length === actualHash.length && timingSafeEqual(expectedHash, actualHash)
}
