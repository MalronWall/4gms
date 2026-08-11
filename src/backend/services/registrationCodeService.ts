import { listLocationRegistrationCodeHashes, type AppDatabase } from '../lib/database.js'
import { verifySecret } from '../lib/password.js'

// Resolve one normalized registration code to exactly one configured escape.
export const findLocationIdByRegistrationCode = async (
  database: AppDatabase,
  registrationCode: string,
  excludedLocationId?: number
) => {
  for (const entry of listLocationRegistrationCodeHashes(database)) {
    if (entry.locationId === excludedLocationId) {
      continue
    }

    if (await verifySecret(registrationCode, entry.codeHash)) {
      return entry.locationId
    }
  }

  return null
}
