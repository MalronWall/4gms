import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer, type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'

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

describe('server restarts', () => {
  it('restarts the server through the normal launcher without a Docker restart policy', async () => {
    const listener = createServer().listen(0, '127.0.0.1')
    await once(listener, 'listening')
    const { port } = listener.address() as AddressInfo
    const released = once(listener, 'close')
    listener.close()
    await released

    const directory = mkdtempSync(path.join(tmpdir(), '4gms-restart-'))
    const launcher = spawn(process.execPath, ['--import', import.meta.resolve('tsx'), path.resolve('src/backend/server.ts')], {
      cwd: directory,
      env: { ...process.env, HOST: '127.0.0.1', PORT: String(port), DATA_DIR: directory, COOKIE_SECURE: 'false', NODE_ENV: 'production' },
      stdio: 'ignore'
    })
    const baseUrl = `http://127.0.0.1:${port}`
    const stopped = once(launcher, 'exit')

    try {
      await vi.waitFor(async () => {
        expect((await fetch(`${baseUrl}/api/health`)).ok).toBe(true)
      }, { timeout: 6_000 })
      const setup = await fetch(`${baseUrl}/api/setup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'restart@example.test', password: 'FixtureRestart2026!' })
      })
      expect(setup.ok).toBe(true)
      const headers = { cookie: setup.headers.getSetCookie()[0]!.split(';')[0]! }

      const accepted = await fetch(`${baseUrl}/api/admin/container/restart`, { method: 'POST', headers })
      expect(accepted.status).toBe(202)
      const { instanceId } = await accepted.json()
      await vi.waitFor(async () => {
        const response = await fetch(`${baseUrl}/api/admin/container`, { headers })
        expect(response.ok).toBe(true)
        const server = await response.json()
        expect(server.instanceId).toEqual(expect.any(String))
        expect(server.instanceId).not.toBe(instanceId)
      }, { timeout: 6_000 })
      expect(launcher.exitCode).toBeNull()
    } finally {
      launcher.kill()
      await stopped
      rmSync(directory, { recursive: true, force: true, maxRetries: 10 })
    }
  }, 15_000)
})
