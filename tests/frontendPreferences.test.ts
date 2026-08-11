import { describe, expect, it } from 'vitest'
import { getDefaultAppTab } from '../src/frontend/navigation.js'
import {
  LAST_PLANNING_LOCATION_STORAGE_KEY,
  clearLastPlanningLocationId,
  readLastPlanningLocationId,
  saveLastPlanningLocationId
} from '../src/frontend/planningStorage.js'

// Provide the minimal storage contract needed by the planning preference helpers.
const createStorage = () => {
  const values = new Map<string, string>()

  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key)
  }
}

describe('frontend defaults', () => {
  it('always lands on planning after authentication', () => {
    expect(getDefaultAppTab()).toBe('planning')
  })

  it('persists and restores the last selected planning location', () => {
    const storage = createStorage()

    saveLastPlanningLocationId(storage, 42)
    expect(storage.getItem(LAST_PLANNING_LOCATION_STORAGE_KEY)).toBe('42')
    expect(readLastPlanningLocationId(storage)).toBe(42)

    clearLastPlanningLocationId(storage)
    expect(readLastPlanningLocationId(storage)).toBeNull()
  })

  it('ignores invalid stored location identifiers', () => {
    const storage = createStorage()
    storage.setItem(LAST_PLANNING_LOCATION_STORAGE_KEY, 'invalid')

    expect(readLastPlanningLocationId(storage)).toBeNull()
  })
})
