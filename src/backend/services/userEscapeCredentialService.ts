import type { AppDatabase } from '../lib/database.js'
import {
  deleteUserEscapeCredentials,
  getEncryptedUserEscapeCredentials,
  upsertEncryptedUserEscapeCredentials
} from '../lib/database.js'
import { decryptValue, encryptValue } from '../lib/encryption.js'
import type { EscapeCredentials } from '../types.js'

// Persist reversible per-user 4escape credentials only after explicit opt-in.
export const saveUserEscapeCredentials = (
  database: AppDatabase,
  encryptionKey: Buffer,
  userId: number,
  locationId: number,
  credentials: EscapeCredentials
) => {
  const username = encryptValue(credentials.username, encryptionKey)
  const password = encryptValue(credentials.password, encryptionKey)

  upsertEncryptedUserEscapeCredentials(database, userId, locationId, {
    usernameCiphertext: username.ciphertext,
    usernameIv: username.iv,
    usernameTag: username.tag,
    passwordCiphertext: password.ciphertext,
    passwordIv: password.iv,
    passwordTag: password.tag
  })
}

// Decrypt a user's own 4escape credentials exclusively inside the backend process.
export const readUserEscapeCredentials = (
  database: AppDatabase,
  encryptionKey: Buffer,
  userId: number,
  locationId: number
): EscapeCredentials => {
  const row = getEncryptedUserEscapeCredentials(database, userId, locationId)

  if (!row) {
    throw new Error('Aucun identifiant 4escape personnel enregistré pour cet établissement')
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

// Remove stored credentials when the user disables persistence.
export const clearUserEscapeCredentials = (
  database: AppDatabase,
  userId: number,
  locationId: number
) => deleteUserEscapeCredentials(database, userId, locationId)
