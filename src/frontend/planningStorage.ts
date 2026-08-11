export const LAST_PLANNING_LOCATION_STORAGE_KEY = '4gms:last-planning-location-id'

interface PlanningStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

// Persist only the selected local platform identifier in browser storage.
export const saveLastPlanningLocationId = (storage: PlanningStorage, locationId: number) => {
  storage.setItem(LAST_PLANNING_LOCATION_STORAGE_KEY, String(locationId))
}

// Restore a valid positive platform identifier from browser storage.
export const readLastPlanningLocationId = (storage: PlanningStorage) => {
  const value = Number.parseInt(storage.getItem(LAST_PLANNING_LOCATION_STORAGE_KEY) || '', 10)
  return Number.isInteger(value) && value > 0 ? value : null
}

// Remove an obsolete remembered platform identifier.
export const clearLastPlanningLocationId = (storage: PlanningStorage) => {
  storage.removeItem(LAST_PLANNING_LOCATION_STORAGE_KEY)
}
