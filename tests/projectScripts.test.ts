import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

interface PackageJson {
  scripts?: Record<string, string>
}

describe('development scripts', () => {
  it('runs the full project check before starting development servers', () => {
    const packageJson = JSON.parse(readFileSync('package.json', 'utf8')) as PackageJson

    expect(packageJson.scripts?.dev).toBe('npm run check && node scripts/dev.mjs')
    expect(packageJson.scripts?.check).toBe('npm run patch-notes:check && npm run typecheck && npm run test && npm run build')
  })

  it('stops frontend and backend process trees cleanly on repeated Ctrl+C', () => {
    const supervisor = readFileSync('scripts/dev.mjs', 'utf8')
    const backend = readFileSync('src/backend/server.ts', 'utf8')

    expect(supervisor).toContain("const windowsCommandShell = process.env.ComSpec || 'cmd.exe'")
    expect(supervisor).toContain("const args = isWindows ? ['/d', '/s', '/c', `npm run ${script}`] : ['run', script]")
    expect(supervisor).not.toContain("'npm.cmd'")
    expect(supervisor).toContain("process.on('SIGINT'")
    expect(supervisor).toContain("process.on('SIGTERM'")
    expect(supervisor).toContain("process.on('SIGHUP'")
    expect(supervisor).toContain("process.on('exit', () => forceStopRemainingChildren())")
    expect(supervisor).toContain("spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F']")
    expect(supervisor).toContain("signalUnixProcessTree(child, 'SIGKILL')")
    expect(backend).toContain("process.on('SIGINT'")
    expect(backend).toContain("process.on('SIGTERM'")
    expect(backend).toContain('await app.close()')
  })
})
