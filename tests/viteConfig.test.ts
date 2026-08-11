import { describe, expect, it } from 'vitest'
import viteConfig from '../vite.config'

describe('Vite development proxy', () => {
  it('proxies backend API routes without intercepting frontend api.ts', () => {
    const proxy = viteConfig.server?.proxy

    expect(proxy).toHaveProperty('^/api/')
    expect(proxy).not.toHaveProperty('/api')
  })

  it('keeps local test output compact and truncates large assertion diffs', () => {
    expect(viteConfig.test?.reporters).toEqual(['dot'])
    expect(viteConfig.test?.diff).toMatchObject({
      expand: false,
      truncateThreshold: 8
    })
  })
})
