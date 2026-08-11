import { describe, expect, it } from 'vitest'
import { formatRegistrationCode, generateRegistrationCode } from '../src/frontend/registrationCode.js'

// Verify the registration-code mask used by the frontend.
describe('registration code frontend formatting', () => {
  it('formats eight contiguous characters as XXXX-XXXX in uppercase', () => {
    expect(formatRegistrationCode('ab12cd34')).toBe('AB12-CD34')
  })

  it('keeps partial input usable without duplicating separators', () => {
    expect(formatRegistrationCode('ab12-cd')).toBe('AB12-CD')
  })

  it('generates codes with exactly eight uppercase alphanumeric characters', () => {
    expect(generateRegistrationCode()).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/)
  })
})
