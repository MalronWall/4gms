export type AppTab = 'planning' | 'stats' | 'settings' | 'feedback' | 'admin'
export type SettingsTab = 'locations' | 'notifications' | 'planning' | 'preferences' | 'features'
export type AdminTab = 'locations' | 'accounts' | 'configuration' | 'api' | 'feedback' | 'history' | 'logs'
export type RouteModal =
  | 'alerts'
  | 'availability'
  | 'unrecorded-sessions'
  | 'record-session'
  | 'ignore-session'
  | 'full-planning'
  | 'full-planning-booking'
  | 'add-affiliation'
  | 'verify-affiliation'
  | 'stats-compensation'
  | 'notification-guide'
  | 'account'
  | 'notification-test'
  | 'feedback-create'
  | 'feedback'
  | 'notification-recipients'
  | 'container-restart'

export interface AppRoute {
  url: URL
  appTab: AppTab
  settingsTab: SettingsTab
  adminTab: AdminTab
  authScreen: 'login' | 'register' | null
  setupScreen: boolean
  invitationCode: string | null
  modal: RouteModal | null
  systemDialog: 'pwa-update' | null
  isLegacy: boolean
}

export const APP_ROUTE_CHANGED_EVENT = '4gms-route-changed'
export const SETTINGS_TABS = new Set<SettingsTab>(['locations', 'notifications', 'planning', 'preferences', 'features'])
export const ADMIN_TABS = new Set<AdminTab>(['locations', 'accounts', 'configuration', 'api', 'feedback', 'history', 'logs'])
export const ROUTE_MODALS = new Set<RouteModal>([
  'alerts',
  'availability',
  'unrecorded-sessions',
  'record-session',
  'ignore-session',
  'full-planning',
  'full-planning-booking',
  'add-affiliation',
  'verify-affiliation',
  'stats-compensation',
  'notification-guide',
  'account',
  'notification-test',
  'feedback-create',
  'feedback',
  'notification-recipients',
  'container-restart'
])

const MODAL_CONTEXT_KEYS = ['bookingId', 'cacheKey', 'userId', 'feedbackId', 'historyId', 'day', 'instanceId']
let browserNavigationStarted = false

// Keep malformed user-provided paths from breaking the application shell.
const decodePathSegment = (segment: string) => {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

// Keep planning as the universal authenticated landing tab.
export const getDefaultAppTab = (): AppTab => 'planning'

// Return the canonical path for every primary application view.
export const getAppTabPath = (tab: AppTab) => ({
  planning: '/planning',
  stats: '/stats',
  settings: '/settings/planning',
  feedback: '/feedback',
  admin: '/admin/locations'
})[tab]

export const getSettingsTabPath = (tab: SettingsTab) => `/settings/${tab}`
export const getAdminTabPath = (tab: AdminTab) => `/admin/${tab}`

// Keep historical administrator links readable while exposing only the current Configuration wording.
const normalizeAdminTab = (value: string | null | undefined): AdminTab | null => {
  if (value === 'personalization') return 'configuration'
  return ADMIN_TABS.has(value as AdminTab) ? value as AdminTab : null
}

// Parse canonical paths while retaining compatibility with historical notification query links.
export const parseAppRoute = (input: string | URL, fallbackOrigin = 'https://4gms.local'): AppRoute => {
  const url = input instanceof URL ? new URL(input.href) : new URL(input, fallbackOrigin)
  const segments = url.pathname.split('/').filter(Boolean).map(decodePathSegment)
  const root = segments[0] || ''
  const legacyTab = url.searchParams.get('tab')
  const legacyAdminTab = url.searchParams.get('adminTab')
  const usesLegacyAdminPath = root === 'admin' && segments[1] === 'personalization'
  const isLegacy = (url.pathname === '/' && Boolean(legacyTab || legacyAdminTab)) || usesLegacyAdminPath
  let appTab: AppTab = 'planning'
  let settingsTab: SettingsTab = 'planning'
  let adminTab: AdminTab = 'locations'
  let authScreen: AppRoute['authScreen'] = null
  let setupScreen = false
  let invitationCode: string | null = null

  if (root === 'setup') {
    setupScreen = true
  } else if (root === 'login') {
    authScreen = 'login'
  } else if (root === 'register') {
    authScreen = 'register'
  } else if (root === 'invite') {
    authScreen = 'register'
    invitationCode = segments[1]?.trim() || null
  } else if (root === 'stats') {
    appTab = 'stats'
  } else if (root === 'settings') {
    appTab = 'settings'
    settingsTab = SETTINGS_TABS.has(segments[1] as SettingsTab) ? segments[1] as SettingsTab : 'planning'
  } else if (root === 'feedback') {
    appTab = 'feedback'
  } else if (root === 'admin') {
    appTab = 'admin'
    adminTab = normalizeAdminTab(segments[1]) || 'locations'
  }

  if (url.pathname === '/') {
    if (legacyTab === 'stats' || legacyTab === 'settings' || legacyTab === 'feedback' || legacyTab === 'admin') {
      appTab = legacyTab
    }
    if (legacyTab === 'admin') {
      adminTab = normalizeAdminTab(legacyAdminTab) || 'locations'
    }
  }

  const requestedModal = url.searchParams.get('modal')
  const modal = ROUTE_MODALS.has(requestedModal as RouteModal) ? requestedModal as RouteModal : null
  const systemDialog = url.searchParams.get('dialog') === 'pwa-update' ? 'pwa-update' : null

  return { url, appTab, settingsTab, adminTab, authScreen, setupScreen, invitationCode, modal, systemDialog, isLegacy }
}

export const getCurrentAppRoute = () => parseAppRoute(
  typeof window === 'undefined' ? '/' : window.location.href
)

// Emit one common event for pushState, replaceState and browser back/forward navigation.
const emitRouteChanged = () => {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent<AppRoute>(APP_ROUTE_CHANGED_EVENT, { detail: getCurrentAppRoute() }))
}

export const navigateTo = (target: string | URL, options: { replace?: boolean } = {}) => {
  if (typeof window === 'undefined') return
  const url = target instanceof URL ? target : new URL(target, window.location.origin)
  const next = `${url.pathname}${url.search}${url.hash}`
  const current = `${window.location.pathname}${window.location.search}${window.location.hash}`

  if (next === current) {
    emitRouteChanged()
    return
  }

  window.history[options.replace ? 'replaceState' : 'pushState']({}, '', next)
  emitRouteChanged()
}

// Convert old ?tab links to paths without losing focus or location query parameters.
export const canonicalizeLegacyRoute = (route = getCurrentAppRoute()) => {
  if (!route.isLegacy) return
  const url = new URL(route.url.href)
  url.pathname = route.appTab === 'settings'
    ? getSettingsTabPath(route.settingsTab)
    : route.appTab === 'admin'
      ? getAdminTabPath(route.adminTab)
      : getAppTabPath(route.appTab)
  url.searchParams.delete('tab')
  url.searchParams.delete('adminTab')
  navigateTo(url, { replace: true })
}

// Give every user-opened modal an address while preserving the active view and its context.
export const openRouteModal = (modal: RouteModal, context: Record<string, string | number | null | undefined> = {}) => {
  if (typeof window === 'undefined') return
  const url = new URL(window.location.href)
  url.searchParams.set('modal', modal)
  for (const key of MODAL_CONTEXT_KEYS) url.searchParams.delete(key)
  for (const [key, value] of Object.entries(context)) {
    if (value !== null && value !== undefined && String(value).trim()) {
      url.searchParams.set(key, String(value))
    }
  }
  navigateTo(url)
}

export const closeRouteModal = (options: { replace?: boolean } = { replace: true }) => {
  if (typeof window === 'undefined') return
  const url = new URL(window.location.href)
  url.searchParams.delete('modal')
  for (const key of MODAL_CONTEXT_KEYS) url.searchParams.delete(key)
  navigateTo(url, options)
}

// System dialogs use an independent parameter so they never destroy a workflow modal route.
export const setSystemRouteDialog = (dialog: 'pwa-update' | null) => {
  if (typeof window === 'undefined') return
  const url = new URL(window.location.href)
  if (dialog) url.searchParams.set('dialog', dialog)
  else url.searchParams.delete('dialog')
  navigateTo(url, { replace: true })
}

// Start one global history listener shared by the shell and every mounted view.
export const startBrowserNavigation = () => {
  if (typeof window === 'undefined' || browserNavigationStarted) return
  browserNavigationStarted = true
  window.addEventListener('popstate', emitRouteChanged)
}
