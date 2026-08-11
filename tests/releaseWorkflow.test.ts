import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (file: string) => readFileSync(file, 'utf8')

describe('release automation', () => {
  it('publishes package.json-derived GHCR tags on pushes to master or main', () => {
    const workflow = read('.github/workflows/publish-image.yml')

    expect(workflow).toContain('branches:')
    expect(workflow).toContain('- master')
    expect(workflow).toContain('- main')
    expect(workflow).toContain('registry: ghcr.io')
    expect(workflow).toContain('docker/build-push-action@v6')
    expect(workflow).toContain("require('./package.json').version")
    expect(workflow).toContain("require('./package-lock.json').version")
    expect(workflow).toContain('${{ steps.package.outputs.image }}:${{ steps.package.outputs.version }}')
    expect(workflow).toContain('${{ steps.package.outputs.image }}:latest')
    expect(workflow).toContain('push: true')

    const dockerIgnore = read('.dockerignore')
    expect(dockerIgnore.split(/\r?\n/).map(line => line.trim())).not.toContain('.github')
  })

  it('keeps package, lockfile, backend, service-worker and README versions aligned', () => {
    const packageJson = JSON.parse(read('package.json')) as { version: string }
    const packageLock = JSON.parse(read('package-lock.json')) as { version: string }
    const backendVersion = read('src/backend/version.ts')
    const serviceWorker = read('public/sw.js')
    const readme = read('README.md')

    expect(packageLock.version).toBe(packageJson.version)
    expect(backendVersion).toContain(`APP_VERSION = '${packageJson.version}'`)
    expect(serviceWorker).toContain(`4gms-shell-v${packageJson.version}`)
    expect(readme).toContain(`Version actuelle : **${packageJson.version}**`)
  })
})
