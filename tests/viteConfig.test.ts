import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import viteConfig from '../vite.config'
import vitestConfig from '../vitest.config'

describe('Vite development proxy', () => {
  it('proxies backend API routes without intercepting frontend api.ts', () => {
    const proxy = viteConfig.server?.proxy

    expect(proxy).toHaveProperty('^/api/')
    expect(proxy).not.toHaveProperty('/api')
  })

  it('keeps failed test output compact while preserving useful diagnostics', () => {
    const packageJson = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { scripts: Record<string, string> }

    expect(packageJson.scripts.test).toBe('vitest run --config vitest.config.ts')
    expect(vitestConfig.test?.reporters).toEqual(['dot'])
    expect(vitestConfig.test?.silent).toBe('passed-only')
    expect(vitestConfig.test?.diff).toMatchObject({
      expand: false,
      truncateThreshold: 5
    })
    expect(vitestConfig.test?.onStackTrace).toBeTypeOf('function')
  })

  it('injects the package version and a unique build identifier into the built service worker', () => {
    const plugin = viteConfig.plugins?.find(candidate => candidate && typeof candidate === 'object' && 'name' in candidate && candidate.name === '4gms-service-worker-version')

    expect(plugin).toBeTruthy()
    expect(plugin && typeof plugin === 'object' && 'writeBundle' in plugin).toBe(true)
    expect(readFileSync(new URL('../vite.config.ts', import.meta.url), 'utf8')).toContain(".replaceAll('__4GMS_BUILD_ID__', serviceWorkerBuildId)")
    expect(readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8')).toContain('__4GMS_BUILD_ID__')
  })
})
