import { describe, expect, it } from 'vitest'
import { normalizeFourEscapeUrl, validateRegistrationCode } from '../src/backend/lib/validation.js'

describe('4escape URL validation', () => {
  it('adds the default 4escape.io suffix to a simple platform name', () => {
    expect(normalizeFourEscapeUrl('thehostel')).toBe('https://thehostel.4escape.io')
  })

  it('keeps a regular 4escape.io host unchanged', () => {
    expect(normalizeFourEscapeUrl('thehostel.4escape.io')).toBe('https://thehostel.4escape.io')
  })

  it('accepts a custom HTTPS domain when explicitly provided', () => {
    expect(normalizeFourEscapeUrl('https://escape.example.com')).toBe('https://escape.example.com')
  })

  it('rejects insecure or local custom hosts', () => {
    expect(() => normalizeFourEscapeUrl('http://thehostel.4escape.io')).toThrow('HTTPS')
    expect(() => normalizeFourEscapeUrl('https://localhost')).toThrow('invalide')
  })
})


describe('registration code validation', () => {
  it('normalizes contiguous characters to the canonical XXXX-XXXX format', () => {
    expect(validateRegistrationCode('ab12cd34')).toBe('AB12-CD34')
  })

  it('accepts an already formatted code', () => {
    expect(validateRegistrationCode('AB12-CD34')).toBe('AB12-CD34')
  })

  it('rejects codes that do not contain exactly eight alphanumeric characters', () => {
    expect(() => validateRegistrationCode('ABC-123')).toThrow('XXXX-XXXX')
    expect(() => validateRegistrationCode('ABCD-12$4')).toThrow('XXXX-XXXX')
    expect(() => validateRegistrationCode('ABCDEFGHI')).toThrow('XXXX-XXXX')
    expect(() => validateRegistrationCode('AB--12CD34')).toThrow('XXXX-XXXX')
  })
})
