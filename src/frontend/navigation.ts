export type AppTab = 'planning' | 'stats' | 'settings' | 'admin'

// Keep planning as the universal landing tab regardless of the authenticated role.
export const getDefaultAppTab = (): AppTab => 'planning'
