import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { APP_VERSION } from '../src/backend/version.js'

interface PackageJson {
  version: string
}

// Keep the backend-reported application version aligned with package metadata.
describe('application version', () => {
  it('matches package.json and the current README version', () => {
    const packageJson = JSON.parse(readFileSync('package.json', 'utf8')) as PackageJson
    const readme = readFileSync('README.md', 'utf8')

    expect(APP_VERSION).toBe(packageJson.version)
    expect(readme).toContain(`Version actuelle : **${packageJson.version}**`)
  })
})
