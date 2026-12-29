<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { BarChart3, CalendarDays, LoaderCircle, LogOut, Settings as SettingsIcon, ShieldCheck, TriangleAlert, Vote, X } from 'lucide-vue-next'
import { ApiError, apiRequest, getApiErrorMessage, setApiAdminDebugMode } from './api'
import { dismissServiceCommunicationAlert, globalServiceCommunicationAlert } from './alerts'
import { backgroundTaskLabels, backgroundTaskNotices, loadBackgroundTasks, pendingBackgroundTasks, resetBackgroundTasks } from './backgroundTasks'
import AppAlert from './components/AppAlert.vue'
import CompactSearchSelector from './components/CompactSearchSelector.vue'
import type { AppSettingsResponse, PlanningLocation, ThemeBackground, ThemePrimaryColor, User } from './types'
import {
  APP_ROUTE_CHANGED_EVENT,
  canonicalizeLegacyRoute,
  closeRouteModal,
  getAdminTabPath,
  getAppTabPath,
  getCurrentAppRoute,
  getDefaultAppTab,
  getSettingsTabPath,
  navigateTo,
  openRouteModal,
  setSystemRouteDialog,
  startBrowserNavigation,
  type AppRoute,
  type AppTab
} from './navigation'
import {
  clearPendingInvitation,
  normalizeInvitationCode,
  persistPendingInvitation,
  readPendingInvitation
} from './invitation'
import { readLastPlanningLocationId } from './planningStorage'
import { enablePushOnCurrentDevice, renewPushOnOpen } from './push'
import { applyPwaUpdate, checkForPwaUpdate, isPwaUpdateAvailable, restorePwaUpdateRoute, setPwaInstallPromptCaptureEnabled } from './pwa'
import { startRealtimeUpdates, stopRealtimeUpdates } from './realtime'
import { applyThemeBackground, applyThemePrimary } from './theme'
import SetupView from './views/SetupView.vue'
import LoginView from './views/LoginView.vue'
import RegisterView from './views/RegisterView.vue'
import PlanningView from './views/PlanningView.vue'
import StatsView from './views/StatsView.vue'
import SettingsView from './views/SettingsView.vue'
import AdminView from './views/AdminView.vue'
import FeedbackView from './views/FeedbackView.vue'

declare const __APP_VERSION__: string
declare const __APP_BUILD_TIMESTAMP__: string

type AuthScreen = 'login' | 'register'
restorePwaUpdateRoute()
startBrowserNavigation()
const initialRoute = getCurrentAppRoute()
const routeInvitationCode = initialRoute.invitationCode
  ? persistPendingInvitation(initialRoute.invitationCode)
  : null
const pendingInvitationCode = ref(routeInvitationCode || readPendingInvitation())
if (pendingInvitationCode.value) setPwaInstallPromptCaptureEnabled(true)
const booting = ref(true)
const needsSetup = ref(false)
const user = ref<User | null>(null)
const authScreen = ref<AuthScreen>(initialRoute.authScreen || (pendingInvitationCode.value ? 'register' : 'login'))
const bootstrapError = ref('')
const activeTab = ref<AppTab>(getDefaultAppTab())
const applyingInvitation = ref(false)
const invitationError = ref('')
const updateAvailable = ref(false)
const brandTooltipOpen = ref(false)
const appVersion = __APP_VERSION__
const buildDateShort = new Intl.DateTimeFormat('fr-FR', {
  day: '2-digit',
  month: '2-digit',
  year: '2-digit'
}).format(new Date(__APP_BUILD_TIMESTAMP__))
const adminFeedbackCount = ref(0)
const notificationDeviceWarning = ref<{ id: number; createdAt: string } | null>(null)
const notificationDeviceRefreshNotice = ref<{ type: 'success' | 'error'; message: string } | null>(null)
let checkingNotificationDeviceWarning = false
let nextForegroundSessionCheck = 0
let renewingDevice = false
let backgroundTaskTimer: number | null = null
const dailySessionCheckMs = 86_400_000
const NOTIFICATION_DEVICE_WARNING_SNOOZE_MS = 60 * 60 * 1000
const alertModalOpen = ref(false)
const alertLocations = ref<PlanningLocation[]>([])
const alertLocationId = ref<number | null>(null)
const alertRooms = ref<Array<{ externalId: string; name: string }>>([])
const alertRoomId = ref('')
const loadingAlertContext = ref(false)
const sendingAlertType = ref<string | null>(null)
const alertMessage = ref('')
const alertError = ref('')
const alertOptions = [
  {
    type: 'difficult_players',
    label: 'Joueurs compliqués',
    description: 'Prévenir les autres GMs que vous avez des joueurs compliqués et que ça peut tourner au vinaigre'
  },
  {
    type: 'partial_abandonment',
    label: 'Abandon partiel',
    description: 'Préviens les autres GMs qu’au moins 1 joueur a abandonné et qu’il faudrait venir le chercher dans la salle'
  }
] as const

// Resolve a route without ever exposing administrator or user-only views to the wrong role.
const getRequestedAppTab = (authenticatedUser: User, route = getCurrentAppRoute()): AppTab => {
  if (route.appTab === 'admin') return authenticatedUser.isAdmin ? 'admin' : 'planning'
  if (route.appTab === 'feedback') return authenticatedUser.isAdmin ? 'planning' : 'feedback'
  return route.appTab
}

// Keep the visible shell synchronized with paths, browser history and legacy notification links.
const applyAuthenticatedRoute = (authenticatedUser: User) => {
  const route = getCurrentAppRoute()
  const requestedTab = getRequestedAppTab(authenticatedUser, route)
  activeTab.value = requestedTab

  if (route.isLegacy) {
    canonicalizeLegacyRoute(route)
    return true
  }

  const invalidRoleRoute = requestedTab !== route.appTab
  const authOnlyRoute = route.authScreen !== null || route.setupScreen || route.url.pathname === '/'
  const canonicalPath = requestedTab === 'settings'
    ? getSettingsTabPath(route.settingsTab)
    : requestedTab === 'admin'
      ? getAdminTabPath(route.adminTab)
      : getAppTabPath(requestedTab)
  const nonCanonicalPath = route.url.pathname !== canonicalPath

  if (invalidRoleRoute || authOnlyRoute || nonCanonicalPath) {
    const target = new URL(canonicalPath, window.location.origin)
    if (!invalidRoleRoute && !authOnlyRoute) target.search = route.url.search
    navigateTo(target, { replace: true })
    return true
  }

  return false
}

// Give unauthenticated screens stable routes and restore an invitation kept across PWA installation.
const applyUnauthenticatedRoute = () => {
  const route = getCurrentAppRoute()
  const codeFromRoute = route.invitationCode ? persistPendingInvitation(route.invitationCode) : null
  if (codeFromRoute) pendingInvitationCode.value = codeFromRoute
  const pendingCode = pendingInvitationCode.value || readPendingInvitation()

  if (route.invitationCode || pendingCode) {
    authScreen.value = 'register'
    if (!route.invitationCode && pendingCode) {
      navigateTo(`/invite/${encodeURIComponent(pendingCode)}`, { replace: true })
    }
    return
  }

  authScreen.value = route.authScreen || 'login'
  if (!route.authScreen) navigateTo('/login', { replace: true })
}

// Choose the first application tab according to the authenticated role.
const syncThemeFromServer = async () => {
  try {
    const response = await apiRequest<AppSettingsResponse>('/api/settings')
    applyThemePrimary(response.theme.primaryColor)
    applyThemeBackground(response.theme.background)
  } catch {
    // Keep the locally restored theme if settings are temporarily unavailable.
  }
}

// Refresh the administrator badge without loading the complete feedback list.
const refreshAdminFeedbackCount = async () => {
  if (!user.value?.isAdmin) {
    adminFeedbackCount.value = 0
    return
  }

  try {
    const response = await apiRequest<{ pendingCount: number }>('/api/admin/feedback/count')
    adminFeedbackCount.value = response.pendingCount
  } catch {
    // Keep navigation usable if the badge endpoint is temporarily unavailable.
  }
}

const getNotificationDeviceWarningStorageKey = (suffix: 'handled' | 'snooze' | 'renewed-at') => (
  `4gms:notification-device-warning:${user.value?.id || 'anonymous'}:${suffix}`
)

const readNotificationDeviceWarningNumber = (suffix: 'handled' | 'snooze' | 'renewed-at') => {
  try {
    const value = Number(window.localStorage.getItem(getNotificationDeviceWarningStorageKey(suffix)))
    return Number.isFinite(value) ? value : 0
  } catch {
    return 0
  }
}

const writeNotificationDeviceWarningNumber = (suffix: 'handled' | 'snooze' | 'renewed-at', value: number) => {
  try {
    window.localStorage.setItem(getNotificationDeviceWarningStorageKey(suffix), String(value))
  } catch {
    // The warning remains usable for the current page when browser storage is unavailable.
  }
}

// Detect the latest missing-device delivery failure without loading the administrator history.
const checkNotificationDeviceWarning = async () => {
  if (!user.value || user.value.isImpersonating || renewingDevice || checkingNotificationDeviceWarning || notificationDeviceWarning.value) return
  if (readNotificationDeviceWarningNumber('snooze') > Date.now()) return

  const checkedUserId = user.value.id
  checkingNotificationDeviceWarning = true
  try {
    const response = await apiRequest<{ warning: { id: number; createdAt: string } | null }>('/api/push/device-warning')
    if (user.value?.id !== checkedUserId) return
    const handledId = readNotificationDeviceWarningNumber('handled')
    const repairedAt = readNotificationDeviceWarningNumber('renewed-at')
    notificationDeviceWarning.value = response.warning && response.warning.id > handledId && Date.parse(response.warning.createdAt) > repairedAt
      ? response.warning
      : null
  } catch {
    // A warning check must never interrupt normal navigation.
  } finally {
    checkingNotificationDeviceWarning = false
  }
}

const closeNotificationDeviceWarning = () => {
  writeNotificationDeviceWarningNumber('snooze', Date.now() + NOTIFICATION_DEVICE_WARNING_SNOOZE_MS)
  notificationDeviceWarning.value = null
}

const showNotificationDeviceRefreshNotice = async (type: 'success' | 'error', message: string) => {
  notificationDeviceRefreshNotice.value = null
  await nextTick()
  notificationDeviceRefreshNotice.value = { type, message }
}

const refreshPushAtOpen = async (account: User, afterLogin = false) => {
  if (account.isImpersonating || renewingDevice) return
  renewingDevice = true
  try {
    if (await renewPushOnOpen(account.id, afterLogin) && user.value?.id === account.id && !user.value.isImpersonating) {
      writeNotificationDeviceWarningNumber('renewed-at', Date.now())
      notificationDeviceWarning.value = null
    }
  } finally {
    renewingDevice = false
    void checkNotificationDeviceWarning()
  }
}

const handleVisibleApp = async () => {
  if (document.visibilityState === 'hidden' || !navigator.onLine) return
  void loadBackgroundTasks()
  const account = user.value
  if (!account) return
  if (nextForegroundSessionCheck > Date.now()) {
    void refreshPushAtOpen(account)
    return
  }

  // Reopening a suspended PWA runs the same session renewal as a fresh page load.
  nextForegroundSessionCheck = Date.now() + 60_000
  try {
    await apiRequest('/api/auth/me', { cache: 'no-store' })
    if (user.value !== account) return
    nextForegroundSessionCheck = Date.now() + dailySessionCheckMs
    void refreshPushAtOpen(account)
  } catch (caughtError) {
    if (user.value === account && caughtError instanceof ApiError && caughtError.status === 401) {
      clearAuthenticatedUser()
    }
  }
}

// Close immediately, then rebuild and persist the browser subscription without blocking the active view.
const refreshNotificationDevice = (showGuide: boolean) => {
  const warning = notificationDeviceWarning.value
  closeNotificationDeviceWarning()

  if (showGuide) navigateTo('/settings/notifications?modal=notification-guide')

  void (async () => {
    try {
      await enablePushOnCurrentDevice(true)
      if (warning) writeNotificationDeviceWarningNumber('handled', warning.id)
      writeNotificationDeviceWarningNumber('snooze', 0)
      await showNotificationDeviceRefreshNotice('success', 'Cet appareil est à nouveau synchronisé pour les notifications.')
    } catch (caughtError) {
      writeNotificationDeviceWarningNumber('snooze', Date.now() + NOTIFICATION_DEVICE_WARNING_SNOOZE_MS)
      await showNotificationDeviceRefreshNotice(
        'error',
        getApiErrorMessage(caughtError, 'Impossible d’actualiser cet appareil pour les notifications')
      )
    }
  })()
}

// Apply a remembered invitation after login/registration and open the personal 4escape verification route.
const applyPendingInvitation = async () => {
  const routeCode = normalizeInvitationCode(getCurrentAppRoute().invitationCode || '')
  const code = routeCode || pendingInvitationCode.value || readPendingInvitation()
  if (!code || applyingInvitation.value) return

  applyingInvitation.value = true
  invitationError.value = ''

  try {
    let locationId: number | null = null

    try {
      const response = await apiRequest<{ locationId: number; locationLabel: string }>('/api/settings/affiliations', {
        method: 'POST',
        body: JSON.stringify({ registrationCode: code })
      })
      locationId = response.locationId
    } catch (caughtError) {
      if (
        caughtError instanceof ApiError
        && caughtError.status === 409
        && Number.isInteger(Number(caughtError.data.locationId))
      ) {
        locationId = Number(caughtError.data.locationId)
      } else {
        throw caughtError
      }
    }

    if (!locationId) throw new Error('Invitation valide mais établissement introuvable')
    clearPendingInvitation()
    pendingInvitationCode.value = null
    const target = new URL('/planning', window.location.origin)
    target.searchParams.set('locationId', String(locationId))
    target.searchParams.set('modal', 'verify-affiliation')
    navigateTo(target, { replace: true })
    activeTab.value = 'planning'
    window.dispatchEvent(new CustomEvent('4gms-locations-changed', { detail: { locationId } }))
  } catch (caughtError) {
    invitationError.value = getApiErrorMessage(caughtError, 'Impossible d’appliquer ce lien d’invitation')
    navigateTo('/planning?modal=add-affiliation', { replace: true })
    activeTab.value = 'planning'
  } finally {
    applyingInvitation.value = false
  }
}


// Choose the first application tab according to the authenticated role and restore server-side theme preferences.
const setAuthenticatedUser = (authenticatedUser: User, afterLogin = true) => {
  bootstrapError.value = ''
  setApiAdminDebugMode(authenticatedUser.isAdmin || authenticatedUser.isImpersonating === true)
  user.value = authenticatedUser
  needsSetup.value = false
  applyAuthenticatedRoute(authenticatedUser)
  void syncThemeFromServer()
  void refreshAdminFeedbackCount()
  nextForegroundSessionCheck = Date.now() + dailySessionCheckMs
  resetBackgroundTasks(true)
  void refreshPushAtOpen(authenticatedUser, afterLogin)
  void applyPendingInvitation()
  startRealtimeUpdates()
  window.queueMicrotask(() => navigateTo(window.location.href, { replace: true }))
}

// Determine whether initial setup is required and restore an existing session.
const bootstrap = async () => {
  booting.value = true
  bootstrapError.value = ''

  try {
    const setup = await apiRequest<{ needsSetup: boolean }>('/api/setup/status')
    needsSetup.value = setup.needsSetup

    if (setup.needsSetup) {
      navigateTo('/setup', { replace: true })
    } else {
      try {
        const response = await apiRequest<{ user: User }>('/api/auth/me')
        setAuthenticatedUser(response.user, false)
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 401) {
          throw error
        }
      }
    }
  } catch (error) {
    bootstrapError.value = getApiErrorMessage(error, 'Impossible de charger 4GMs')
    console.error('Application bootstrap failed', error)
  } finally {
    booting.value = false
    if (!needsSetup.value && !user.value) applyUnauthenticatedRoute()
  }
}

// Reload the effective authenticated identity after an administrator impersonation change.
const refreshAuthenticatedUser = async () => {
  const response = await apiRequest<{ user: User }>('/api/auth/me')
  setApiAdminDebugMode(response.user.isAdmin || response.user.isImpersonating === true)
  user.value = response.user
  notificationDeviceWarning.value = null
  applyAuthenticatedRoute(response.user)
  alertModalOpen.value = false
  alertLocations.value = []
  alertRooms.value = []
  stopRealtimeUpdates()
  startRealtimeUpdates()
  window.dispatchEvent(new CustomEvent('4gms-user-context-changed', {
    detail: {
      userId: response.user.id,
      isAdmin: response.user.isAdmin,
      isImpersonating: response.user.isImpersonating
    }
  }))
  void syncThemeFromServer()
  void refreshAdminFeedbackCount()
  nextForegroundSessionCheck = Date.now() + dailySessionCheckMs
  resetBackgroundTasks(true)
  void refreshPushAtOpen(response.user)
}

const clearAuthenticatedUser = () => {
  stopRealtimeUpdates()
  resetBackgroundTasks(false)
  setApiAdminDebugMode(false)
  user.value = null
  notificationDeviceWarning.value = null
  brandTooltipOpen.value = false
  adminFeedbackCount.value = 0
  authScreen.value = 'login'
  activeTab.value = getDefaultAppTab()
  navigateTo('/login', { replace: true })
}

// Close the backend session, or return to the original administrator when impersonating another account.
const logout = async () => {
  if (user.value?.isImpersonating) {
    await apiRequest('/api/auth/revert-admin', { method: 'POST' })
    await refreshAuthenticatedUser()
    return
  }

  try {
    await apiRequest('/api/auth/logout', { method: 'POST' })
  } finally {
    clearAuthenticatedUser()
  }
}

// Switch authentication screens without leaving stale application paths in browser history.
const selectAuthScreen = (screen: AuthScreen) => {
  authScreen.value = screen
  navigateTo(screen === 'register' && pendingInvitationCode.value
    ? `/invite/${encodeURIComponent(pendingInvitationCode.value)}`
    : `/${screen}`)
}

// Change primary views through canonical paths so reload, sharing and browser navigation are deterministic.
const selectAppTab = (tab: AppTab) => {
  activeTab.value = tab
  navigateTo(getAppTabPath(tab))
}

// Load the rooms of one escape and preselect the sender's currently active room when the planning confirms it.
const loadAlertContext = async (locationId: number | null) => {
  alertRooms.value = []
  alertRoomId.value = ''

  if (!locationId) {
    return
  }

  loadingAlertContext.value = true

  try {
    const response = await apiRequest<{
      rooms: Array<{ externalId: string; name: string }>
      suggestedRoomId: string | null
    }>(`/api/alerts/context?locationId=${encodeURIComponent(String(locationId))}`)
    alertRooms.value = response.rooms
    alertRoomId.value = response.suggestedRoomId || ''
  } catch (caughtError) {
    alertError.value = getApiErrorMessage(caughtError, 'Impossible de charger les salles')
  } finally {
    loadingAlertContext.value = false
  }
}

// Open the GM alert dialog using only escapes visible to the authenticated account.
const openAlerts = async (updateRoute = true) => {
  alertError.value = ''
  alertMessage.value = ''

  try {
    const response = await apiRequest<{ locations: PlanningLocation[] }>('/api/planning/locations')
    alertLocations.value = response.locations
    const rememberedId = (() => {
      try {
        return readLastPlanningLocationId(window.localStorage)
      } catch {
        return null
      }
    })()
    const remembered = rememberedId ? response.locations.find(location => location.id === rememberedId) : null
    alertLocationId.value = remembered?.id ?? response.locations[0]?.id ?? null
    await loadAlertContext(alertLocationId.value)
    alertModalOpen.value = true
    if (updateRoute) openRouteModal('alerts')
  } catch (caughtError) {
    alertError.value = getApiErrorMessage(caughtError, 'Impossible de charger les escapes disponibles')
    alertModalOpen.value = true
    if (updateRoute) openRouteModal('alerts')
  }
}

// Close the operational alert dialog and its address together.
const closeAlerts = () => {
  alertModalOpen.value = false
  closeRouteModal()
}

// Send one operational GM alert; the backend resolves and deduplicates eligible recipients.
const sendAlert = async (type: string) => {
  if (!alertLocationId.value || !alertRoomId.value || sendingAlertType.value) return

  sendingAlertType.value = type
  alertError.value = ''
  alertMessage.value = ''

  try {
    const response = await apiRequest<{ recipients: number; sent: number }>('/api/alerts', {
      method: 'POST',
      body: JSON.stringify({ locationId: alertLocationId.value, roomId: alertRoomId.value, type })
    })
    alertMessage.value = response.recipients > 0
      ? `Alerte envoyée à ${response.sent} GM${response.sent > 1 ? 's' : ''}.`
      : 'Aucun GM n’est actuellement éligible pour cette alerte.'
  } catch (caughtError) {
    alertError.value = getApiErrorMessage(caughtError, 'Impossible d’envoyer cette alerte')
  } finally {
    sendingAlertType.value = null
  }
}

// Surface an explicit update prompt when a new service worker is ready.
const showUpdatePrompt = () => {
  updateAvailable.value = true
  setSystemRouteDialog('pwa-update')
}

// Apply the ready update whenever the update dialog is dismissed, including outside-click and close-button paths.
const requestPwaUpdate = () => {
  updateAvailable.value = false
  setSystemRouteDialog(null)
  applyPwaUpdate()
}

// Treat Escape as another dismissal path so leaving the update dialog always refreshes the application.
const handleUpdateDialogKeydown = (event: KeyboardEvent) => {
  if (updateAvailable.value && event.key === 'Escape') {
    event.preventDefault()
    requestPwaUpdate()
  }
}

// Apply live theme changes emitted from Settings without reloading the application shell.
const handleThemeChanged = (event: Event) => {
  const detail = (event as CustomEvent<{ primaryColor?: ThemePrimaryColor; background?: ThemeBackground }>).detail

  if (detail?.primaryColor) {
    applyThemePrimary(detail.primaryColor)
  }

  if (detail?.background) {
    applyThemeBackground(detail.background)
  }
}

// Refresh the shell immediately after Admin switches into or out of « Voir en tant que » mode.
const handleAuthenticatedUserChanged = () => {
  void refreshAuthenticatedUser()
}

// Keep the Admin navigation badge synchronized with feedback submissions and triage changes.
const handleRealtimeFeedback = (event: Event) => {
  const detail = (event as CustomEvent<{ type?: string }>).detail

  if (detail?.type === 'feedback-updated') {
    void refreshAdminFeedbackCount()
  } else if (detail?.type === 'background-tasks-updated') {
    void loadBackgroundTasks()
  } else if (detail?.type === 'notification-history-updated') {
    void checkNotificationDeviceWarning()
  }
}

// Restore views and routed dialogs on direct links as well as browser back/forward actions.
const handleBrowserRouteChanged = (event?: Event) => {
  const route = (event as CustomEvent<AppRoute> | undefined)?.detail || getCurrentAppRoute()
  const invitationCode = route.invitationCode ? persistPendingInvitation(route.invitationCode) : null
  if (invitationCode) pendingInvitationCode.value = invitationCode

  void checkForPwaUpdate()

  if (user.value) {
    void checkNotificationDeviceWarning()
    const redirected = applyAuthenticatedRoute(user.value)
    if (invitationCode) void applyPendingInvitation()
    if (redirected) return
  } else if (!booting.value && !needsSetup.value) {
    applyUnauthenticatedRoute()
  }

  if (user.value && route.modal === 'alerts') {
    if (!alertModalOpen.value && !loadingAlertContext.value) void openAlerts(false)
  } else if (alertModalOpen.value) {
    alertModalOpen.value = false
  }

  if (updateAvailable.value && route.systemDialog !== 'pwa-update') {
    requestPwaUpdate()
  } else if (!updateAvailable.value && route.systemDialog === 'pwa-update') {
    setSystemRouteDialog(null)
  }
}

watch(alertLocationId, (locationId, previousLocationId) => {
  if (alertModalOpen.value && locationId !== previousLocationId) {
    void loadAlertContext(locationId)
  }
})

// A tab change is a SPA navigation, so explicitly check for a deployed build without reloading first.
watch(activeTab, () => {
  void checkForPwaUpdate()
})

onMounted(() => {
  window.addEventListener('4gms-pwa-update-available', showUpdatePrompt)
  if (isPwaUpdateAvailable()) showUpdatePrompt()
  window.addEventListener('keydown', handleUpdateDialogKeydown)
  window.addEventListener('4gms-theme-changed', handleThemeChanged)
  window.addEventListener('4gms-auth-user-changed', handleAuthenticatedUserChanged)
  window.addEventListener('4gms-realtime', handleRealtimeFeedback)
  window.addEventListener('4gms-realtime-connected', loadBackgroundTasks)
  window.addEventListener('pageshow', handleVisibleApp)
  window.addEventListener('online', handleVisibleApp)
  document.addEventListener('visibilitychange', handleVisibleApp)
  backgroundTaskTimer = window.setInterval(() => {
    if (pendingBackgroundTasks.value.length) void loadBackgroundTasks()
  }, 15_000)
  window.addEventListener(APP_ROUTE_CHANGED_EVENT, handleBrowserRouteChanged)
  void bootstrap()
})

onUnmounted(() => {
  stopRealtimeUpdates()
  window.removeEventListener('4gms-pwa-update-available', showUpdatePrompt)
  window.removeEventListener('keydown', handleUpdateDialogKeydown)
  window.removeEventListener('4gms-theme-changed', handleThemeChanged)
  window.removeEventListener('4gms-auth-user-changed', handleAuthenticatedUserChanged)
  window.removeEventListener('4gms-realtime', handleRealtimeFeedback)
  window.removeEventListener('4gms-realtime-connected', loadBackgroundTasks)
  window.removeEventListener('pageshow', handleVisibleApp)
  window.removeEventListener('online', handleVisibleApp)
  document.removeEventListener('visibilitychange', handleVisibleApp)
  if (backgroundTaskTimer !== null) window.clearInterval(backgroundTaskTimer)
  window.removeEventListener(APP_ROUTE_CHANGED_EVENT, handleBrowserRouteChanged)
})
</script>

<template>
  <div id="global-alert-layer" class="global-alert-layer" aria-live="polite" aria-atomic="false">
    <div v-if="globalServiceCommunicationAlert" class="alert alert-error service-communication-alert" role="alert">
      <span class="service-communication-alert-message">{{ globalServiceCommunicationAlert }}</span>
      <button
        class="alert-close"
        type="button"
        aria-label="Fermer l’alerte de communication"
        @click="dismissServiceCommunicationAlert"
      >
        <X :size="22" aria-hidden="true" />
      </button>
    </div>
    <div v-if="invitationError" class="alert alert-error service-communication-alert" role="alert">
      <span class="service-communication-alert-message">{{ invitationError }}</span>
      <button class="alert-close" type="button" aria-label="Fermer l’alerte d’invitation" @click="invitationError = ''">
        <X :size="22" aria-hidden="true" />
      </button>
    </div>
  </div>
  <AppAlert v-for="task in pendingBackgroundTasks" :key="task.id" :type="task.kind === 'booking-session' ? 'success' : 'warning'" :persistent="false" :auto-dismiss="false">
    <span class="recording-progress-content">
      <LoaderCircle class="spinning" :size="19" aria-hidden="true" />
      <span>{{ backgroundTaskLabels[task.kind] }}. Le serveur a reçu la demande. Tu peux fermer l’application.</span>
    </span>
  </AppAlert>
  <AppAlert v-for="notice in backgroundTaskNotices" :key="notice.id" :type="notice.type" :message="notice.message" />
  <AppAlert
    v-if="notificationDeviceRefreshNotice"
    :type="notificationDeviceRefreshNotice.type"
    :message="notificationDeviceRefreshNotice.message"
    :persistent="false"
  />

  <div v-if="booting" class="boot-screen">
    <img class="brand-logo brand-logo-auth brand-logo-dark" src="/logo.svg" alt="4GMs">
    <img class="brand-logo brand-logo-auth brand-logo-light" src="/logo-light.svg" alt="4GMs">
    <p>Chargement…</p>
  </div>

  <SetupView v-else-if="needsSetup" @completed="setAuthenticatedUser" />

  <template v-else-if="!user">
    <LoginView
      v-if="authScreen === 'login'"
      :initial-error="bootstrapError"
      @logged-in="setAuthenticatedUser"
      @register="selectAuthScreen('register')"
    />
    <RegisterView
      v-else
      :initial-registration-code="pendingInvitationCode || ''"
      :invitation="Boolean(pendingInvitationCode)"
      @registered="setAuthenticatedUser"
      @login="selectAuthScreen('login')"
    />
  </template>

  <div v-else class="app-shell">
    <header class="topbar">
      <div class="topbar-inner">
        <button
          class="brand-inline brand-info-trigger"
          type="button"
          :aria-expanded="brandTooltipOpen"
          aria-describedby="brand-version-tooltip"
          @click="brandTooltipOpen = !brandTooltipOpen"
          @blur="brandTooltipOpen = false"
        >
          <img class="brand-logo brand-logo-header brand-logo-dark" src="/logo.svg" alt="4GMs">
          <img class="brand-logo brand-logo-header brand-logo-light" src="/logo-light.svg" alt="4GMs">
          <span v-show="brandTooltipOpen" id="brand-version-tooltip" class="brand-version-tooltip" role="tooltip">
            <strong>4GMs : v{{ appVersion }}</strong>
            <span>Dernière mise à jour le {{ buildDateShort }}</span>
            <span>~ Thibaut Tourte</span>
          </span>
        </button>

        <nav class="desktop-nav" aria-label="Navigation principale">
          <button
            class="nav-item"
            :class="{ 'nav-item-active': activeTab === 'planning' }"
            type="button"
            @click="selectAppTab('planning')"
          >
            <CalendarDays class="nav-icon-svg" :size="18" />
            <span>Plannings</span>
          </button>
          <button
            class="nav-item"
            :class="{ 'nav-item-active': activeTab === 'stats' }"
            type="button"
            @click="selectAppTab('stats')"
          >
            <BarChart3 class="nav-icon-svg" :size="18" />
            <span>Stats</span>
          </button>
          <button
            class="nav-item"
            :class="{ 'nav-item-active': activeTab === 'settings' }"
            type="button"
            @click="selectAppTab('settings')"
          >
            <SettingsIcon class="nav-icon-svg" :size="18" />
            <span>Paramètres</span>
          </button>
          <button
            v-if="!user.isAdmin"
            class="nav-item"
            :class="{ 'nav-item-active': activeTab === 'feedback' }"
            type="button"
            @click="selectAppTab('feedback')"
          >
            <Vote class="nav-icon-svg" :size="18" />
            <span>Retours</span>
          </button>
          <button
            v-if="user.isAdmin"
            class="nav-item nav-admin-item"
            :class="{ 'nav-item-active': activeTab === 'admin' }"
            type="button"
            @click="selectAppTab('admin')"
          >
            <ShieldCheck class="nav-icon-svg" :size="18" />
            <span>Admin</span>
            <span v-if="adminFeedbackCount" class="admin-tab-count nav-feedback-count">{{ adminFeedbackCount }}</span>
          </button>
        </nav>

        <div class="topbar-actions">
          <div class="topbar-account">
            <span v-if="user.isAdmin" class="status-pill status-admin topbar-admin-pill" aria-label="Administrateur" title="Administrateur">
              <ShieldCheck :size="15" />
            </span>
            <span class="account-email">{{ user.email }}</span>
            <button class="button button-ghost button-small logout-button" type="button" @click="logout">
              <LogOut :size="16" />
              {{ user.isImpersonating ? 'Revenir Admin' : 'Déconnexion' }}
            </button>
          </div>
          <button class="topbar-alert-button" type="button" @click="openAlerts()">
            <TriangleAlert :size="17" />
            <span>Alertes</span>
          </button>
        </div>
      </div>
    </header>

    <main class="app-content">
      <PlanningView v-show="activeTab === 'planning'" :is-admin="user.isAdmin" />
      <StatsView v-show="activeTab === 'stats'" :is-admin="user.isAdmin" />
      <SettingsView v-show="activeTab === 'settings'" :is-admin="user.isAdmin" />
      <FeedbackView v-if="!user.isAdmin" v-show="activeTab === 'feedback'" />
      <AdminView v-if="user.isAdmin" v-show="activeTab === 'admin'" />
    </main>

    <nav class="bottom-nav" aria-label="Navigation principale">
      <button
        class="nav-item"
        :class="{ 'nav-item-active': activeTab === 'planning' }"
        type="button"
        @click="selectAppTab('planning')"
      >
        <CalendarDays class="nav-icon-svg" :size="20" />
        <span>Plannings</span>
      </button>
      <button
        class="nav-item"
        :class="{ 'nav-item-active': activeTab === 'stats' }"
        type="button"
        @click="selectAppTab('stats')"
      >
        <BarChart3 class="nav-icon-svg" :size="20" />
        <span>Stats</span>
      </button>
      <button
        class="nav-item"
        :class="{ 'nav-item-active': activeTab === 'settings' }"
        type="button"
        @click="selectAppTab('settings')"
      >
        <SettingsIcon class="nav-icon-svg" :size="20" />
        <span>Paramètres</span>
      </button>
      <button
        v-if="!user.isAdmin"
        class="nav-item"
        :class="{ 'nav-item-active': activeTab === 'feedback' }"
        type="button"
        @click="selectAppTab('feedback')"
      >
        <Vote class="nav-icon-svg" :size="20" />
        <span>Retours</span>
      </button>
      <button
        v-if="user.isAdmin"
        class="nav-item nav-admin-item"
        :class="{ 'nav-item-active': activeTab === 'admin' }"
        type="button"
        @click="selectAppTab('admin')"
      >
        <ShieldCheck class="nav-icon-svg" :size="20" />
        <span>Admin</span>
        <span v-if="adminFeedbackCount" class="admin-tab-count nav-feedback-count">{{ adminFeedbackCount }}</span>
      </button>
    </nav>

  </div>

  <div v-if="alertModalOpen" class="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="gm-alert-title" @click.self="closeAlerts">
    <article class="modal-card gm-alert-modal">
      <div class="modal-heading">
        <div>
          <p class="eyebrow">Alerte équipe</p>
          <h2 id="gm-alert-title">Prévenir les autres GMs</h2>
        </div>
        <button class="icon-button" type="button" aria-label="Fermer" @click="closeAlerts"><X :size="20" /></button>
      </div>

      <label v-if="alertLocations.length > 1" class="field">
        <span>Escape</span>
        <CompactSearchSelector
          :model-value="alertLocationId ? String(alertLocationId) : ''"
          :options="alertLocations.map(location => ({ value: String(location.id), label: location.label }))"
          badge="Escape"
          placeholder="Choisir un escape"
          @update:model-value="alertLocationId = Number(Array.isArray($event) ? $event[0] : $event) || null"
        />
      </label>
      <p v-else-if="alertLocations.length === 1" class="alert-selected-location"><strong>{{ alertLocations[0]?.label }}</strong></p>
      <AppAlert v-else type="warning">Aucun escape disponible.</AppAlert>

      <label v-if="alertLocationId" class="field">
        <span>Salle</span>
        <CompactSearchSelector
          :model-value="alertRoomId"
          :options="alertRooms.map(room => ({ value: room.externalId, label: room.name }))"
          badge="Salle"
          placeholder="Choisir une salle"
          :disabled="loadingAlertContext"
          @update:model-value="alertRoomId = Array.isArray($event) ? $event[0] || '' : $event"
        />
        <small v-if="loadingAlertContext">Chargement des salles…</small>
        <small v-else>La salle est sélectionnée automatiquement si tu es dans une game assignée, de 10 min avant son début à 10 min après sa fin.</small>
      </label>

      <AppAlert v-if="alertError" type="error" :message="alertError" />
      <AppAlert v-if="alertMessage" type="success" :message="alertMessage" />

      <div class="gm-alert-option-list">
        <button
          v-for="option in alertOptions"
          :key="option.type"
          class="gm-alert-option"
          type="button"
          :disabled="!alertLocationId || !alertRoomId || loadingAlertContext || Boolean(sendingAlertType)"
          @click="sendAlert(option.type)"
        >
          <strong>{{ option.label }}</strong>
          <small>{{ option.description }}</small>
          <span>{{ sendingAlertType === option.type ? 'Envoi…' : 'Envoyer l’alerte' }}</span>
        </button>
      </div>
    </article>
  </div>

  <div
    v-if="notificationDeviceWarning"
    class="modal-overlay notification-device-warning-overlay"
    role="dialog"
    aria-modal="true"
    aria-labelledby="notification-device-warning-title"
  >
    <article class="modal-card notification-device-warning-modal">
      <div class="modal-heading">
        <h2 id="notification-device-warning-title">Avertissement notifications</h2>
        <button class="icon-button" type="button" aria-label="Fermer" @click="closeNotificationDeviceWarning"><X :size="20" /></button>
      </div>
      <p>Il semblerait qu'aucun appareil n'ait correctement reçu les dernières notifications envoyées, cliquer ici pour actualiser l'appareil</p>
      <div class="notification-device-warning-actions">
        <div class="notification-device-warning-primary-actions">
          <button class="button button-secondary" type="button" @click="refreshNotificationDevice(false)">Actualiser</button>
          <button class="button button-primary" type="button" @click="refreshNotificationDevice(true)">Actualiser et voir conseils</button>
        </div>
        <button class="button button-secondary notification-device-warning-later" type="button" @click="closeNotificationDeviceWarning">Me le rappeler plus tard</button>
      </div>
    </article>
  </div>

  <div
    v-if="updateAvailable"
    class="pwa-update-overlay"
    role="dialog"
    aria-modal="true"
    aria-labelledby="pwa-update-title"
    @click.self="requestPwaUpdate"
  >
    <article class="pwa-update-card">
      <div class="modal-heading">
        <h2 id="pwa-update-title">Mise à jour disponible</h2>
        <button class="icon-button" type="button" aria-label="Fermer et actualiser" @click="requestPwaUpdate"><X :size="20" /></button>
      </div>
      <p class="muted">Une nouvelle version de 4GMs est prête. La mise à jour va recharger l’application.</p>
      <button class="button button-primary" type="button" @click="requestPwaUpdate">Actualiser</button>
    </article>
  </div>

</template>
