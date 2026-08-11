import { describe, expect, it } from 'vitest'
import viteConfig from '../vite.config'

describe('Vite development proxy', () => {
  it('proxies backend API routes without intercepting frontend api.ts', () => {
    const proxy = viteConfig.server?.proxy

    expect(proxy).toHaveProperty('^/api/')
    expect(proxy).not.toHaveProperty('/api')
  })
})
