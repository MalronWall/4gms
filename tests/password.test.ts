import { describe, expect, it } from 'vitest'
import { hashSecret, verifySecret } from '../src/backend/lib/password.js'

describe('password hashing', () => {
  it('verifies the correct secret and rejects another value', async () => {
    const hash = await hashSecret('a-very-good-password')

    expect(await verifySecret('a-very-good-password', hash)).toBe(true)
    expect(await verifySecret('wrong-password', hash)).toBe(false)
  })
})
