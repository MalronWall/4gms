import { describe, expect, it } from 'vitest'
import { resolveGmExternalIds } from '../src/backend/services/gmAliases.js'

describe('planning Game Master aliases', () => {
  it('uses every member id sharing the selected GM name across premises', () => {
    const aliases = resolveGmExternalIds([
      { externalId: 'member-a', name: 'Alice Martin' },
      { externalId: 'member-b', name: 'Alice Martin' },
      { externalId: 'member-c', name: 'Bob Martin' }
    ], 'member-a')

    expect(aliases).toEqual(['member-a', 'member-b'])
  })

  it('falls back to the selected id when no cached member matches', () => {
    expect(resolveGmExternalIds([], 'member-missing')).toEqual(['member-missing'])
  })
})
