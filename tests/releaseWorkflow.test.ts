import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (file: string) => readFileSync(file, 'utf8')

describe('v1.0 release automation', () => {
  it('publishes a versioned GHCR image on pushes to master or main', () => {
    const workflow = read('.github/workflows/publish-image.yml')

    expect(workflow).toContain('branches:')
    expect(workflow).toContain('- master')
    expect(workflow).toContain('- main')
    expect(workflow).toContain('registry: ghcr.io')
    expect(workflow).toContain('docker/build-push-action@v6')
    expect(workflow).toContain('${{ steps.package.outputs.image }}:${{ steps.package.outputs.version }}')
    expect(workflow).toContain('${{ steps.package.outputs.image }}:latest')
    expect(workflow).toContain('push: true')

    const dockerIgnore = read('.dockerignore')
    expect(dockerIgnore.split(/\r?\n/).map(line => line.trim())).not.toContain('.github')
  })

  it('keeps package, backend and service-worker release versions aligned', () => {
    const packageJson = JSON.parse(read('package.json')) as { version: string }
    const backendVersion = read('src/backend/version.ts')
    const serviceWorker = read('public/sw.js')
    const readme = read('README.md')

    expect(packageJson.version).toBe('1.0.0')
    expect(backendVersion).toContain("APP_VERSION = '1.0.0'")
    expect(serviceWorker).toContain('4gms-shell-v1.0.0')
    expect(readme).toContain('Version actuelle : **1.0.0**')
  })
})
