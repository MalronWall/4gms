import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (file: string) => readFileSync(file, 'utf8')
const versionScanExtensions = new Set(['.css', '.js', '.json', '.md', '.mjs', '.ts', '.vue', '.yaml', '.yml'])

// List source text files while excluding generated dependencies and build outputs from version duplication checks.
const listVersionScannableFiles = (directory = '.'): string[] => readdirSync(directory)
  .flatMap(name => {
    if (['.git', 'dist', 'node_modules'].includes(name)) return []
    const path = directory === '.' ? name : `${directory}/${name}`
    const stats = statSync(path)

    if (stats.isDirectory()) return listVersionScannableFiles(path)
    const extension = name.includes('.') ? `.${name.split('.').pop()}` : ''
    return versionScanExtensions.has(extension) ? [path] : []
  })

describe('release automation', () => {
  it('runs quality checks and publishes package-derived GHCR tags from one workflow', () => {
    const workflow = read('.github/workflows/ci.yml')
    const dockerfile = read('Dockerfile')

    expect(workflow).toContain('name: CI & Publish Docker image')
    expect(workflow).toContain('branches:')
    expect(workflow).toContain('- master')
    expect(workflow).toContain('- main')
    expect(workflow).toContain('pull_request:')
    expect(workflow).toContain('quality:')
    expect(workflow).toContain('fetch-depth: 2')
    expect(workflow).toContain('run: npm run patch-notes:check')
    expect(workflow).toContain('run: npm run typecheck')
    expect(workflow).toContain('run: npm run test')
    expect(workflow).toContain("if: github.event_name == 'pull_request'")
    expect(workflow).toContain('run: npm run build')
    expect(workflow).toContain('publish:')
    expect(workflow).toContain("if: github.event_name == 'push'")
    expect(workflow).toContain('needs: quality')
    expect(workflow).toContain('registry: ghcr.io')
    expect(workflow).toContain('docker/build-push-action@v6')
    expect(workflow).toContain("require('./package.json').version")
    expect(workflow).toContain("require('./package-lock.json').version")
    expect(workflow).toContain('${{ steps.package.outputs.image }}:${{ steps.package.outputs.version }}')
    expect(workflow).toContain('${{ steps.package.outputs.image }}:latest')
    expect(workflow).toContain('push: true')
    expect(existsSync('.github/workflows/publish-image.yml')).toBe(false)
    expect(dockerfile).toContain('RUN npm run build')
    expect(dockerfile).not.toContain('RUN npm run check')

    const dockerIgnore = read('.dockerignore')
    expect(dockerIgnore.split(/\r?\n/).map(line => line.trim())).not.toContain('.github')
  })

  it('keeps the release number manually maintained in no more than three project files', () => {
    const packageJson = JSON.parse(read('package.json')) as { version: string }
    const packageLock = JSON.parse(read('package-lock.json')) as { version: string }
    const backendVersion = read('src/backend/version.ts')
    const serviceWorker = read('public/sw.js')
    const viteConfig = read('vite.config.ts')
    const readme = read('README.md')
    const patchNotes = read('PATCH_NOTES.md')

    expect(packageLock.version).toBe(packageJson.version)
    expect(patchNotes).toContain(`# 4GMs v${packageJson.version}`)
    expect(backendVersion).toContain("readFileSync(new URL('../../package.json', import.meta.url)")
    expect(backendVersion).not.toContain(`'${packageJson.version}'`)
    expect(serviceWorker).toContain('4gms-shell-v__4GMS_VERSION__')
    expect(serviceWorker).not.toContain(packageJson.version)
    expect(viteConfig).toContain("source.replaceAll('__4GMS_VERSION__', packageMetadata.version)")
    expect(viteConfig).not.toContain(packageJson.version)
    expect(readme).not.toContain(packageJson.version)

    const versionFiles = listVersionScannableFiles()
      .filter(file => read(file).includes(packageJson.version))
      .sort()
    expect(versionFiles).toEqual(['PATCH_NOTES.md', 'package-lock.json', 'package.json'])
  })
})
