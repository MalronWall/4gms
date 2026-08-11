import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

export interface EncryptedValue {
  ciphertext: string
  iv: string
  tag: string
}

// Decode and validate a base64 AES-256 encryption key.
const decodeEncryptionKey = (encodedKey: string) => {
  const key = Buffer.from(encodedKey.trim(), 'base64')

  if (key.length !== 32) {
    throw new Error('APP_ENCRYPTION_KEY must decode to exactly 32 bytes')
  }

  return key
}

// Load the encryption key from the environment or create a persistent key file.
export const loadOrCreateEncryptionKey = (dataDir: string, configuredKey?: string) => {
  if (configuredKey) {
    return decodeEncryptionKey(configuredKey)
  }

  const secretsDir = path.join(dataDir, 'secrets')
  const keyPath = path.join(secretsDir, 'app-encryption-key')
  mkdirSync(secretsDir, { recursive: true, mode: 0o700 })

  if (existsSync(keyPath)) {
    return decodeEncryptionKey(readFileSync(keyPath, 'utf8'))
  }

  const key = randomBytes(32)
  writeFileSync(keyPath, key.toString('base64'), { mode: 0o600 })
  chmodSync(keyPath, 0o600)

  return key
}

// Encrypt a sensitive string with AES-256-GCM.
export const encryptValue = (value: string, key: Buffer): EncryptedValue => {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])

  return {
    ciphertext: ciphertext.toString('base64'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64')
  }
}

// Decrypt a sensitive AES-256-GCM value.
export const decryptValue = (value: EncryptedValue, key: Buffer) => {
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(value.iv, 'base64'))
  decipher.setAuthTag(Buffer.from(value.tag, 'base64'))
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(value.ciphertext, 'base64')),
    decipher.final()
  ])

  return plaintext.toString('utf8')
}
