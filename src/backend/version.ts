import { readFileSync } from 'node:fs'

interface PackageMetadata {
  version: string
}

// Read the application version from package.json so releases have one executable source of truth.
const packageMetadata = JSON.parse(
  readFileSync(new URL('../../package.json', import.meta.url), 'utf8')
) as PackageMetadata

export const APP_VERSION = packageMetadata.version
