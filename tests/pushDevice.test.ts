import { describe, expect, it } from 'vitest'
import { detectPushDeviceLabel } from '../src/backend/routes/push.js'

describe('push device labels', () => {
  it('prefers the browser-provided smartphone model when available', () => {
    expect(detectPushDeviceLabel('Mozilla/5.0 (Linux; Android 16)', 'SM-S928B')).toBe('SM-S928B')
  })

  it('extracts a concise Android model from the user agent', () => {
    expect(detectPushDeviceLabel('Mozilla/5.0 (Linux; Android 15; Pixel 9 Pro Build/AP4A) Chrome/150.0')).toBe('Pixel 9 Pro')
  })

  it('returns only the browser name for desktop subscriptions', () => {
    expect(detectPushDeviceLabel('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/150.0 Safari/537.36')).toBe('Chrome')
    expect(detectPushDeviceLabel('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/150.0 Safari/537.36 Edg/150.0')).toBe('Edge')
  })
})
