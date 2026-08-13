<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue'
import { BarChart3, CalendarDays, LogOut, Settings as SettingsIcon, ShieldCheck, TriangleAlert, Vote, X } from 'lucide-vue-next'
import { ApiError, apiRequest, getApiErrorMessage } from './api'
import type { AppSettingsResponse, PlanningLocation, ThemeBackground, ThemePrimaryColor, User } from './types'
import { getDefaultAppTab, type AppTab } from './navigation'
import { readLastPlanningLocationId } from './planningStorage'
import { applyPwaUpdate } from './pwa'
import { currentPatchNotes, markCurrentPatchNotesSeen, shouldShowCurrentPatchNotes } from './patchNotes'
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

type AuthScreen = 'login' | 'register'
const booting = ref(true)
const needsSetup = ref(false)
const user = ref<User | null>(null)
const authScreen = ref<AuthScreen>('login')
const activeTab = ref<AppTab>(getDefaultAppTab())
const updateAvailable = ref(false)
const patchNotesOpen = ref(false)
const brandTooltipOpen = ref(false)
const patchNotesAfterUpdateKey = '4gms-patch-notes-after-update'
const patchNotesShortDate = currentPatchNotes.date.replace(/^(\d{2}\/\d{2}\/)\d{2}(\d{2})$/, '$1$2')
const adminFeedbackCount = ref(0)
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

// Resolve a notification deep-link tab without ever exposing the administrator view to a regular account.
const getRequestedAppTab = (authenticatedUser: User): AppTab => {
  const requested = new URLSearchParams(window.location.search).get('tab')

  if (requested === 'stats' || requested === 'settings' || requested === 'feedback' && !authenticatedUser.isAdmin) {
    return requested
  }

  if (requested === 'admin' && authenticatedUser.isAdmin) {
    return 'admin'
  }

  return 'planning'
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

// Open the current release note only after the PWA has actually reloaded into a new version.
const maybeShowPatchNotesAfterUpdate = (authenticatedUser: User) => {
  try {
    if (window.sessionStorage.getItem(patchNotesAfterUpdateKey) !== '1') {
      patchNotesOpen.value = false
      return
    }

    window.sessionStorage.removeItem(patchNotesAfterUpdateKey)
    patchNotesOpen.value = shouldShowCurrentPatchNotes(authenticatedUser.id)
  } catch {
    patchNotesOpen.value = false
  }
}

// Close the release note and remember that this user has acknowledged the current version.
const closePatchNotes = () => {
  if (user.value) {
    try {
      markCurrentPatchNotesSeen(user.value.id)
    } catch {
      // Keep the dialog dismissible even when storage is unavailable.
    }
  }

  patchNotesOpen.value = false
}

// Choose the first application tab according to the authenticated role and restore server-side theme preferences.
const setAuthenticatedUser = (authenticatedUser: User) => {
  user.value = authenticatedUser
  needsSetup.value = false
  activeTab.value = getRequestedAppTab(authenticatedUser)
  maybeShowPatchNotesAfterUpdate(authenticatedUser)
  void syncThemeFromServer()
  void refreshAdminFeedbackCount()
  startRealtimeUpdates()
}

// Determine whether initial setup is required and restore an existing session.
const bootstrap = async () => {
  booting.value = true

  try {
    const setup = await apiRequest<{ needsSetup: boolean }>('/api/setup/status')
    needsSetup.value = setup.needsSetup

    if (!setup.needsSetup) {
      try {
        const response = await apiRequest<{ user: User }>('/api/auth/me')
        setAuthenticatedUser(response.user)
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 401) {
          throw error
        }
      }
    }
  } catch (error) {
    console.error('Application bootstrap failed', error)
  } finally {
    booting.value = false
  }
}

// Reload the effective authenticated identity after an administrator impersonation change.
const refreshAuthenticatedUser = async () => {
  const response = await apiRequest<{ user: User }>('/api/auth/me')
  user.value = response.user
  activeTab.value = getRequestedAppTab(response.user)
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
    stopRealtimeUpdates()
    user.value = null
    patchNotesOpen.value = false
    brandTooltipOpen.value = false
    adminFeedbackCount.value = 0
    authScreen.value = 'login'
    activeTab.value = getDefaultAppTab()
  }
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
const openAlerts = async () => {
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
  } catch (caughtError) {
    alertError.value = getApiErrorMessage(caughtError, 'Impossible de charger les escapes disponibles')
    alertModalOpen.value = true
  }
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
}

// Apply the ready update whenever the update dialog is dismissed, including outside-click and close-button paths.
const requestPwaUpdate = () => {
  try {
    window.sessionStorage.setItem(patchNotesAfterUpdateKey, '1')
  } catch {
    // The update still proceeds when session storage is unavailable.
  }

  updateAvailable.value = false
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
  }
}

watch(alertLocationId, (locationId, previousLocationId) => {
  if (alertModalOpen.value && locationId !== previousLocationId) {
    void loadAlertContext(locationId)
  }
})

onMounted(() => {
  window.addEventListener('4gms-pwa-update-available', showUpdatePrompt)
  window.addEventListener('keydown', handleUpdateDialogKeydown)
  window.addEventListener('4gms-theme-changed', handleThemeChanged)
  window.addEventListener('4gms-auth-user-changed', handleAuthenticatedUserChanged)
  window.addEventListener('4gms-realtime', handleRealtimeFeedback)
  void bootstrap()
})

onUnmounted(() => {
  stopRealtimeUpdates()
  window.removeEventListener('4gms-pwa-update-available', showUpdatePrompt)
  window.removeEventListener('keydown', handleUpdateDialogKeydown)
  window.removeEventListener('4gms-theme-changed', handleThemeChanged)
  window.removeEventListener('4gms-auth-user-changed', handleAuthenticatedUserChanged)
  window.removeEventListener('4gms-realtime', handleRealtimeFeedback)
})
</script>

<template>
  <div v-if="booting" class="boot-screen">
    <img class="brand-logo brand-logo-auth brand-logo-dark" src="/logo.svg" alt="4GMs">
    <img class="brand-logo brand-logo-auth brand-logo-light" src="/logo-light.svg" alt="4GMs">
    <p>Chargement…</p>
  </div>

  <SetupView v-else-if="needsSetup" @completed="setAuthenticatedUser" />

  <template v-else-if="!user">
    <LoginView
      v-if="authScreen === 'login'"
      @logged-in="setAuthenticatedUser"
      @register="authScreen = 'register'"
    />
    <RegisterView
      v-else
      @registered="setAuthenticatedUser"
      @login="authScreen = 'login'"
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
            <strong>4GMs : v{{ currentPatchNotes.version }}</strong>
            <span>Dernière mise à jour le {{ patchNotesShortDate }}</span>
            <span>~ Thibaut Tourte</span>
          </span>
        </button>

        <nav class="desktop-nav" aria-label="Navigation principale">
          <button
            class="nav-item"
            :class="{ 'nav-item-active': activeTab === 'planning' }"
            type="button"
            @click="activeTab = 'planning'"
          >
            <CalendarDays class="nav-icon-svg" :size="18" />
            <span>Plannings</span>
          </button>
          <button
            class="nav-item"
            :class="{ 'nav-item-active': activeTab === 'stats' }"
            type="button"
            @click="activeTab = 'stats'"
          >
            <BarChart3 class="nav-icon-svg" :size="18" />
            <span>Stats</span>
          </button>
          <button
            class="nav-item"
            :class="{ 'nav-item-active': activeTab === 'settings' }"
            type="button"
            @click="activeTab = 'settings'"
          >
            <SettingsIcon class="nav-icon-svg" :size="18" />
            <span>Paramètres</span>
          </button>
          <button
            v-if="!user.isAdmin"
            class="nav-item"
            :class="{ 'nav-item-active': activeTab === 'feedback' }"
            type="button"
            @click="activeTab = 'feedback'"
          >
            <Vote class="nav-icon-svg" :size="18" />
            <span>Retours</span>
          </button>
          <button
            v-if="user.isAdmin"
            class="nav-item nav-admin-item"
            :class="{ 'nav-item-active': activeTab === 'admin' }"
            type="button"
            @click="activeTab = 'admin'"
          >
            <ShieldCheck class="nav-icon-svg" :size="18" />
            <span>Admin</span>
            <span v-if="adminFeedbackCount" class="admin-tab-count nav-feedback-count">{{ adminFeedbackCount }}</span>
          </button>
        </nav>

        <div class="topbar-account">
          <span v-if="user.isAdmin" class="status-pill status-admin topbar-admin-pill" aria-label="Administrateur" title="Administrateur">
            <ShieldCheck :size="15" />
          </span>
          <span class="account-email">{{ user.email }}</span>
          <button class="button button-ghost button-small logout-button" type="button" @click="logout">
            <LogOut :size="16" />
            {{ user.isImpersonating ? 'Revenir Admin' : 'Déconnexion' }}
          </button>
          <button class="topbar-alert-button" type="button" @click="openAlerts">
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
        @click="activeTab = 'planning'"
      >
        <CalendarDays class="nav-icon-svg" :size="20" />
        <span>Plannings</span>
      </button>
      <button
        class="nav-item"
        :class="{ 'nav-item-active': activeTab === 'stats' }"
        type="button"
        @click="activeTab = 'stats'"
      >
        <BarChart3 class="nav-icon-svg" :size="20" />
        <span>Stats</span>
      </button>
      <button
        class="nav-item"
        :class="{ 'nav-item-active': activeTab === 'settings' }"
        type="button"
        @click="activeTab = 'settings'"
      >
        <SettingsIcon class="nav-icon-svg" :size="20" />
        <span>Paramètres</span>
      </button>
      <button
        v-if="!user.isAdmin"
        class="nav-item"
        :class="{ 'nav-item-active': activeTab === 'feedback' }"
        type="button"
        @click="activeTab = 'feedback'"
      >
        <Vote class="nav-icon-svg" :size="20" />
        <span>Retours</span>
      </button>
      <button
        v-if="user.isAdmin"
        class="nav-item nav-admin-item"
        :class="{ 'nav-item-active': activeTab === 'admin' }"
        type="button"
        @click="activeTab = 'admin'"
      >
        <ShieldCheck class="nav-icon-svg" :size="20" />
        <span>Admin</span>
        <span v-if="adminFeedbackCount" class="admin-tab-count nav-feedback-count">{{ adminFeedbackCount }}</span>
      </button>
    </nav>

  </div>

  <div v-if="alertModalOpen" class="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="gm-alert-title" @click.self="alertModalOpen = false">
    <article class="modal-card gm-alert-modal">
      <div class="modal-heading">
        <div>
          <p class="eyebrow">Alerte équipe</p>
          <h2 id="gm-alert-title">Prévenir les autres GMs</h2>
        </div>
        <button class="icon-button" type="button" aria-label="Fermer" @click="alertModalOpen = false"><X :size="20" /></button>
      </div>

      <label v-if="alertLocations.length > 1" class="field">
        <span>Escape</span>
        <select v-model.number="alertLocationId">
          <option v-for="location in alertLocations" :key="location.id" :value="location.id">{{ location.label }}</option>
        </select>
      </label>
      <p v-else-if="alertLocations.length === 1" class="alert-selected-location"><strong>{{ alertLocations[0]?.label }}</strong></p>
      <p v-else class="alert alert-warning">Aucun escape disponible.</p>

      <label v-if="alertLocationId" class="field">
        <span>Salle</span>
        <select v-model="alertRoomId" :disabled="loadingAlertContext">
          <option value="">-- Choisir --</option>
          <option v-for="room in alertRooms" :key="room.externalId" :value="room.externalId">{{ room.name }}</option>
        </select>
        <small v-if="loadingAlertContext">Chargement des salles…</small>
        <small v-else>La salle est sélectionnée automatiquement si tu es dans une game assignée, de 10 min avant son début à 10 min après sa fin.</small>
      </label>

      <p v-if="alertError" class="alert alert-error">{{ alertError }}</p>
      <p v-if="alertMessage" class="alert alert-success">{{ alertMessage }}</p>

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

  <div v-if="patchNotesOpen && user" class="modal-overlay patch-notes-overlay" role="dialog" aria-modal="true" aria-labelledby="patch-notes-title">
    <article class="modal-card patch-notes-card">
      <div class="modal-heading">
        <div>
          <p class="eyebrow">4GMs v{{ currentPatchNotes.version }}</p>
          <h2 id="patch-notes-title">Mise à jour effectuée</h2>
        </div>
        <button class="icon-button" type="button" aria-label="Fermer" @click="closePatchNotes"><X :size="20" /></button>
      </div>

      <div class="patch-notes-scroll">
        <p class="muted compact">Voici ce qui a changé dans cette version.</p>

        <section v-if="currentPatchNotes.user.length" class="patch-notes-section">
          <h3>Fonctionnalités / Expérience utilisateur</h3>
          <ul>
            <li v-for="item in currentPatchNotes.user" :key="`user-${item}`">{{ item }}</li>
          </ul>
        </section>

        <section v-if="user.isAdmin && currentPatchNotes.admin.length" class="patch-notes-section patch-notes-admin">
          <h3>Fonctionnalités / Expérience Admin</h3>
          <ul>
            <li v-for="item in currentPatchNotes.admin" :key="`admin-${item}`">{{ item }}</li>
          </ul>
        </section>

        <section v-if="currentPatchNotes.technical.length" class="patch-notes-section">
          <h3>Détails techniques</h3>
          <ul>
            <li v-for="item in currentPatchNotes.technical" :key="`technical-${item}`">{{ item }}</li>
          </ul>
        </section>
      </div>

      <footer class="patch-notes-footer">
        <button class="button button-primary button-block" type="button" @click="closePatchNotes">Continuer</button>
      </footer>
    </article>
  </div>
</template>
