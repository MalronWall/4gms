import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

interface PackageJson {
  scripts?: Record<string, string>
}

describe('development scripts', () => {
  it('runs the full project check before starting development servers', () => {
    const packageJson = JSON.parse(readFileSync('package.json', 'utf8')) as PackageJson

    expect(packageJson.scripts?.dev).toBe('npm run check && concurrently -k -n backend,frontend \"npm:dev:backend\" \"npm:dev:frontend\"')
    expect(packageJson.scripts?.check).toBe('npm run typecheck && npm run test && npm run build')
  })
})
