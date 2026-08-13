import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { APP_VERSION } from '../src/backend/version.js'

interface PackageJson {
  version: string
}

// Keep the backend-reported application version derived from package metadata.
describe('application version', () => {
  it('reads the current version from package.json', () => {
    const packageJson = JSON.parse(readFileSync('package.json', 'utf8')) as PackageJson

    expect(APP_VERSION).toBe(packageJson.version)
  })
})
