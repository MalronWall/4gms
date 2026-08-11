<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { RefreshCw, RotateCcw } from 'lucide-vue-next'
import { apiRequest } from '../api'
import PasswordField from '../components/PasswordField.vue'
import RegistrationCodeField from '../components/RegistrationCodeField.vue'
import { generateRegistrationCode as createRegistrationCode } from '../registrationCode'
import type { AdminLocation, AdminUser, AdminUserLocation, AppLogEntry, AppLogLevel, AppSettingsResponse, LogRetentionUnit, Premise } from '../types'

interface ConnectionTestResponse {
  premises: Premise[]
  premiseCount: number
  gmCount: number
}

interface UserDraft {
  isAdmin: boolean
  profiles: Record<string, string>
}

type AdminTab = 'locations' | 'accounts' | 'registration' | 'sync' | 'logs'

const FOUR_ESCAPE_SUFFIX = '.4escape.io'

const activeAdminTab = ref<AdminTab>('locations')
const locations = ref<AdminLocation[]>([])
const loading = ref(true)
const saving = ref(false)
const testing = ref(false)
const message = ref('')
const error = ref('')
const registrationCodes = reactive<Record<string, string>>({})
const updatingRegistrationLocationId = ref<number | null>(null)
const editingId = ref<number | null>(null)
const customDomain = ref(false)
const detectedPremises = ref<Premise[]>([])
const users = ref<AdminUser[]>([])
const userLocations = ref<AdminUserLocation[]>([])
const loadingUsers = ref(false)
const savingUserId = ref<number | null>(null)
const deletingUserId = ref<number | null>(null)
const impersonating = ref(false)
const impersonationTarget = ref('new')
const accountSearch = ref('')
const accountRoleFilter = ref<'all' | 'admin' | 'user'>('all')
const accountNotificationFilter = ref<'all' | 'enabled' | 'disabled'>('all')
const accountPage = ref(1)
const accountPageSize = ref(10)
const userDrafts = reactive<Record<string, UserDraft>>({})
const logEntries = ref<AppLogEntry[]>([])
const loadingLogs = ref(false)
const savingLogSettings = ref(false)
const logRetentionValue = ref(1)
const logRetentionUnit = ref<LogRetentionUnit>('hours')
const loadingSyncSettings = ref(false)
const savingPlanningSync = ref(false)
const savingStatsSync = ref(false)
const planningSyncIntervalMinutes = ref(30)
const statsSyncIntervalMinutes = ref(30)
const syncIntervalSuggestions = ref([5, 10, 15, 30, 45, 60, 75, 90])
const logLevels: AppLogLevel[] = ['info', 'ok', 'warning', 'error']
const logFilters = reactive<Record<AppLogLevel, boolean>>({
  info: true,
  ok: true,
  warning: true,
  error: true
})

const form = reactive({
  label: '',
  platformSubdomain: '',
  customBaseUrl: '',
  username: '',
  password: ''
})

// Build the backend platform value from the standard suffix field or the custom-domain field.
const getPlatformValue = () => customDomain.value
  ? form.customBaseUrl.trim()
  : form.platformSubdomain.trim()

// Normalize pasted standard 4escape values back to the editable subdomain only.
const normalizePlatformSubdomain = () => {
  let value = form.platformSubdomain.trim().toLowerCase()
  value = value.replace(/^https?:\/\//, '').split('/')[0] || ''

  if (value.endsWith(FOUR_ESCAPE_SUFFIX)) {
    value = value.slice(0, -FOUR_ESCAPE_SUFFIX.length)
  }

  form.platformSubdomain = value
}

// Configure the platform editor from a stored normalized URL.
const setPlatformFromBaseUrl = (baseUrl: string) => {
  const hostname = new URL(baseUrl).hostname.toLowerCase()
  const standardPrefix = hostname.endsWith(FOUR_ESCAPE_SUFFIX)
    ? hostname.slice(0, -FOUR_ESCAPE_SUFFIX.length)
    : ''

  if (standardPrefix && !standardPrefix.includes('.')) {
    customDomain.value = false
    form.platformSubdomain = standardPrefix
    form.customBaseUrl = ''
    return
  }

  customDomain.value = true
  form.platformSubdomain = ''
  form.customBaseUrl = baseUrl
}

// Switch between the normal 4escape.io input and an exceptional custom HTTPS domain.
const toggleCustomDomain = () => {
  if (customDomain.value) {
    customDomain.value = false
    form.customBaseUrl = ''
    return
  }

  customDomain.value = true
  form.customBaseUrl = form.platformSubdomain
    ? `https://${form.platformSubdomain}${FOUR_ESCAPE_SUFFIX}`
    : ''
}

// Return a registration code as a definite string for strict template type checking.
const getRegistrationCode = (locationId: number) => registrationCodes[String(locationId)] ?? ''

// Update a registration code without exposing an undefined indexed value to v-model.
const setRegistrationCode = (locationId: number, value: string) => {
  registrationCodes[String(locationId)] = value
}

// Generate a readable eight-character registration code using browser cryptography.
const generateRegistrationCode = (locationId: number) => {
  setRegistrationCode(locationId, createRegistrationCode())
}

// Reset the 4escape platform editor to creation mode.
const resetForm = () => {
  editingId.value = null
  form.label = ''
  form.platformSubdomain = ''
  form.customBaseUrl = ''
  form.username = ''
  form.password = ''
  customDomain.value = false
  detectedPremises.value = []
  error.value = ''
  message.value = ''
}

// Reload safe platform metadata from the administrator API.
const loadLocations = async () => {
  loading.value = true

  try {
    const response = await apiRequest<{ locations: AdminLocation[] }>('/api/admin/locations')
    locations.value = response.locations

    for (const location of response.locations) {
      if (!registrationCodes[String(location.id)]) {
        generateRegistrationCode(location.id)
      }
    }
  } catch (caughtError) {
    error.value = caughtError instanceof Error ? caughtError.message : 'Impossible de charger les établissements'
  } finally {
    loading.value = false
  }
}

// Keep the detected premises visible after a successful connection test.
const applyConnectionResult = (response: ConnectionTestResponse) => {
  detectedPremises.value = response.premises
  const gmLabel = response.gmCount > 1 ? 'GMs détectés' : 'GM détecté'

  if (response.premiseCount === 0) {
    message.value = `Connexion réussie — plateforme sans local sélectionnable, ${response.gmCount} ${gmLabel}.`
    return
  }

  const premiseLabel = response.premiseCount > 1 ? 'locaux détectés' : 'local détecté'
  message.value = `Connexion réussie — ${response.premiseCount} ${premiseLabel}, ${response.gmCount} ${gmLabel}. Tous les locaux seront associés à ce site.`
}

// Test either a new draft or an edited 4escape connection through the backend only.
const testConnection = async () => {
  error.value = ''
  message.value = ''
  testing.value = true
  normalizePlatformSubdomain()

  try {
    const payload = {
      label: form.label,
      baseUrl: getPlatformValue(),
      username: form.username,
      password: form.password
    }
    const endpoint = editingId.value
      ? `/api/admin/locations/${editingId.value}/test`
      : '/api/admin/locations/test'
    const response = await apiRequest<ConnectionTestResponse>(endpoint, {
      method: 'POST',
      body: JSON.stringify(payload)
    })

    applyConnectionResult(response)
  } catch (caughtError) {
    detectedPremises.value = []
    error.value = caughtError instanceof Error ? caughtError.message : 'Test impossible'
  } finally {
    testing.value = false
  }
}

// Create or update a 4escape platform after backend validation.
const saveLocation = async () => {
  error.value = ''
  message.value = ''
  saving.value = true
  normalizePlatformSubdomain()

  try {
    const payload = {
      label: form.label,
      baseUrl: getPlatformValue(),
      username: form.username,
      password: form.password
    }
    const endpoint = editingId.value
      ? `/api/admin/locations/${editingId.value}`
      : '/api/admin/locations'
    const method = editingId.value ? 'PUT' : 'POST'

    const response = await apiRequest<ConnectionTestResponse & { locationId: number }>(endpoint, {
      method,
      body: JSON.stringify(payload)
    })

    await loadLocations()
    window.dispatchEvent(new CustomEvent('4gms-locations-changed'))
    resetForm()
    const premiseSummary = response.premiseCount === 0
      ? 'sans local sélectionnable'
      : `avec ${response.premiseCount} ${response.premiseCount > 1 ? 'locaux' : 'local'}`
    message.value = `Établissement enregistré ${premiseSummary} et ${response.gmCount} GM${response.gmCount > 1 ? 's' : ''}.`
  } catch (caughtError) {
    error.value = caughtError instanceof Error ? caughtError.message : 'Enregistrement impossible'
  } finally {
    saving.value = false
  }
}

// Fill the editor with non-sensitive metadata for an existing location.
const edit = (location: AdminLocation) => {
  editingId.value = location.id
  form.label = location.label
  setPlatformFromBaseUrl(location.baseUrl)
  form.username = ''
  form.password = ''
  detectedPremises.value = location.premises
  message.value = `Modification de ${location.label}. Laisse les identifiants vides pour conserver ceux déjà enregistrés.`
  error.value = ''
  window.scrollTo({ top: 0, behavior: 'smooth' })
}

// Run a direct stored-credential connection test for one location.
const testSavedLocation = async (location: AdminLocation) => {
  error.value = ''
  message.value = ''

  try {
    const response = await apiRequest<ConnectionTestResponse>(`/api/admin/locations/${location.id}/test`, {
      method: 'POST',
      body: JSON.stringify({})
    })
    const premiseSummary = response.premiseCount === 0
      ? 'plateforme sans local sélectionnable'
      : `${response.premiseCount} ${response.premiseCount > 1 ? 'locaux' : 'local'}`
    message.value = `${location.label} : connexion valide, ${premiseSummary}, ${response.gmCount} GM${response.gmCount > 1 ? 's' : ''}.`
    await loadLocations()
  } catch (caughtError) {
    error.value = caughtError instanceof Error ? caughtError.message : 'Test impossible'
  }
}

// Refresh cached Game Masters immediately for one location.
const syncMembers = async (location: AdminLocation) => {
  error.value = ''
  message.value = ''

  try {
    const response = await apiRequest<{ gmCount: number }>(`/api/admin/locations/${location.id}/sync-members`, {
      method: 'POST'
    })
    message.value = `${location.label} : ${response.gmCount} GM mis à jour.`
    await loadLocations()
    window.dispatchEvent(new CustomEvent('4gms-locations-changed'))
  } catch (caughtError) {
    error.value = caughtError instanceof Error ? caughtError.message : 'Synchronisation impossible'
  }
}

// Delete a location after an explicit browser confirmation.
const removeLocation = async (location: AdminLocation) => {
  if (!window.confirm(`Supprimer ${location.label} et toutes ses données locales ?`)) {
    return
  }

  try {
    await apiRequest(`/api/admin/locations/${location.id}`, { method: 'DELETE' })
    await loadLocations()
    window.dispatchEvent(new CustomEvent('4gms-locations-changed'))
    message.value = `${location.label} supprimé.`
  } catch (caughtError) {
    error.value = caughtError instanceof Error ? caughtError.message : 'Suppression impossible'
  }
}

// Return the configured escape label for an administrator-facing location id.
const getAdminLocationLabel = (locationId: number) =>
  userLocations.value.find(location => location.id === locationId)?.label || `Escape #${locationId}`

// Build a compact notification summary including reservation, shift-alert and support-alert choices.
const getUserNotificationSummary = (user: AdminUser) => {
  if (user.notificationPreferences.length === 0) {
    return 'Aucune'
  }

  return user.notificationPreferences
    .filter(preference => preference.reservationEnabled || preference.alertsOnShiftEnabled || preference.supportAlertEnabled)
    .map(preference => {
      const categories = [
        preference.reservationEnabled ? 'réservations' : '',
        preference.alertsOnShiftEnabled ? 'alertes planning' : '',
        preference.supportAlertEnabled ? `soutien (${preference.supportDays.join(', ') || 'aucun jour'})` : ''
      ].filter(Boolean)
      return `${getAdminLocationLabel(preference.locationId)} : ${categories.join(' + ')}`
    })
    .join(' · ') || 'Aucune'
}

// Search and filter accounts locally so the administrator can inspect the complete dataset without extra requests.
const filteredUsers = computed(() => {
  const search = accountSearch.value.trim().toLocaleLowerCase('fr')
  return users.value.filter(user => {
    if (accountRoleFilter.value === 'admin' && !user.isAdmin) return false
    if (accountRoleFilter.value === 'user' && user.isAdmin) return false

    const hasNotifications = user.notificationPreferences.some(preference =>
      preference.reservationEnabled || preference.alertsOnShiftEnabled || preference.supportAlertEnabled
    )
    if (accountNotificationFilter.value === 'enabled' && !hasNotifications) return false
    if (accountNotificationFilter.value === 'disabled' && hasNotifications) return false

    if (!search) return true

    const searchable = [
      user.email,
      user.isAdmin ? 'administrateur admin' : 'utilisateur',
      ...user.affiliationLocationIds.map(getAdminLocationLabel),
      ...user.profiles.map(profile => profile.gmName || profile.gmExternalId),
      ...user.pushDevices.map(device => device.label),
      getUserNotificationSummary(user)
    ].join(' ').toLocaleLowerCase('fr')

    return searchable.includes(search)
  })
})

const accountPageCount = computed(() => Math.max(1, Math.ceil(filteredUsers.value.length / accountPageSize.value)))
const paginatedUsers = computed(() => {
  const page = Math.min(accountPage.value, accountPageCount.value)
  const start = (page - 1) * accountPageSize.value
  return filteredUsers.value.slice(start, start + accountPageSize.value)
})

// Enter administrator impersonation mode for a selected account or for the special fresh-user preview.
const startImpersonation = async () => {
  if (impersonating.value) return

  impersonating.value = true
  error.value = ''
  message.value = ''

  try {
    const isNew = impersonationTarget.value === 'new'
    await apiRequest('/api/admin/impersonate', {
      method: 'POST',
      body: JSON.stringify(isNew
        ? { mode: 'new' }
        : { mode: 'user', userId: Number(impersonationTarget.value) })
    })
    window.dispatchEvent(new CustomEvent('4gms-auth-user-changed'))
  } catch (caughtError) {
    error.value = caughtError instanceof Error ? caughtError.message : 'Impossible d’activer « Voir en tant que »'
  } finally {
    impersonating.value = false
  }
}

// Build editable account drafts from the safe administrator user payload.
const rebuildUserDrafts = () => {
  for (const key of Object.keys(userDrafts)) {
    delete userDrafts[key]
  }

  for (const user of users.value) {
    const profiles: Record<string, string> = {}

    for (const location of userLocations.value) {
      profiles[String(location.id)] = user.profiles.find(profile => profile.locationId === location.id)?.gmExternalId || ''
    }

    userDrafts[String(user.id)] = {
      isAdmin: user.isAdmin,
      profiles
    }
  }
}

// Return the already-initialized editable draft for a user card.
const getUserDraft = (userId: number) => userDrafts[String(userId)] as UserDraft

// Update an administrator-role draft from a native checkbox event.
const updateUserAdminDraft = (userId: number, event: Event) => {
  const input = event.target as HTMLInputElement
  getUserDraft(userId).isAdmin = input.checked
}

// Update one Game Master profile draft from a native select event.
const updateUserProfileDraft = (userId: number, locationId: number, event: Event) => {
  const select = event.target as HTMLSelectElement
  getUserDraft(userId).profiles[String(locationId)] = select.value
}

// Load all registered accounts and the Game Master choices available for their profiles.
const loadUsers = async () => {
  loadingUsers.value = true
  error.value = ''

  try {
    const response = await apiRequest<{
      users: AdminUser[]
      locations: AdminUserLocation[]
    }>('/api/admin/users')
    users.value = response.users
    userLocations.value = response.locations
    accountPage.value = 1
    rebuildUserDrafts()
  } catch (caughtError) {
    error.value = caughtError instanceof Error ? caughtError.message : 'Impossible de charger les comptes'
  } finally {
    loadingUsers.value = false
  }
}

// Save role and 4escape identity settings for one account.
const saveUser = async (user: AdminUser) => {
  const draft = getUserDraft(user.id)

  if (!draft) {
    return
  }

  savingUserId.value = user.id
  error.value = ''
  message.value = ''

  try {
    await apiRequest(`/api/admin/users/${user.id}`, {
      method: 'PUT',
      body: JSON.stringify({
        isAdmin: draft.isAdmin,
        profiles: userLocations.value.map(location => ({
          locationId: location.id,
          gmExternalId: draft.profiles[String(location.id)] || ''
        }))
      })
    })
    await loadUsers()
    message.value = `Paramètres de ${user.email} enregistrés.`
  } catch (caughtError) {
    error.value = caughtError instanceof Error ? caughtError.message : 'Modification du compte impossible'
  } finally {
    savingUserId.value = null
  }
}

// Delete another local account after explicit confirmation.
const removeUser = async (user: AdminUser) => {
  if (user.isCurrent || !window.confirm(`Supprimer définitivement le compte ${user.email} ?`)) {
    return
  }

  deletingUserId.value = user.id
  error.value = ''
  message.value = ''

  try {
    await apiRequest(`/api/admin/users/${user.id}`, { method: 'DELETE' })
    await loadUsers()
    message.value = `${user.email} supprimé.`
  } catch (caughtError) {
    error.value = caughtError instanceof Error ? caughtError.message : 'Suppression du compte impossible'
  } finally {
    deletingUserId.value = null
  }
}

// Return the currently enabled log levels in API query format.
const getSelectedLogLevels = () => (Object.entries(logFilters) as Array<[AppLogLevel, boolean]>)
  .filter(([, enabled]) => enabled)
  .map(([level]) => level)

// Load retained application logs using the active level filters.
const loadLogs = async () => {
  loadingLogs.value = true
  error.value = ''

  try {
    const levels = getSelectedLogLevels()
    if (levels.length === 0) {
      logEntries.value = []
      return
    }

    const query = `?levels=${encodeURIComponent(levels.join(','))}&limit=1000`
    const response = await apiRequest<{
      entries: AppLogEntry[]
      retention: { value: number; unit: LogRetentionUnit }
    }>(`/api/admin/logs${query}`)
    logEntries.value = response.entries
    logRetentionValue.value = response.retention.value
    logRetentionUnit.value = response.retention.unit
  } catch (caughtError) {
    error.value = caughtError instanceof Error ? caughtError.message : 'Impossible de charger les logs'
  } finally {
    loadingLogs.value = false
  }
}

// Toggle one log level filter and immediately refresh the visible entries.
const toggleLogFilter = async (level: AppLogLevel) => {
  logFilters[level] = !logFilters[level]
  await loadLogs()
}

// Persist the retention duration in the user-selected unit, bounded by the backend to seven days.
const saveLogRetention = async () => {
  savingLogSettings.value = true
  error.value = ''
  message.value = ''

  try {
    const response = await apiRequest<{
      retention: { value: number; unit: LogRetentionUnit }
    }>('/api/admin/logs/settings', {
      method: 'PUT',
      body: JSON.stringify({ value: logRetentionValue.value, unit: logRetentionUnit.value })
    })
    logRetentionValue.value = response.retention.value
    logRetentionUnit.value = response.retention.unit
    message.value = 'Durée de conservation des logs enregistrée.'
    await loadLogs()
  } catch (caughtError) {
    error.value = caughtError instanceof Error ? caughtError.message : 'Impossible de modifier la conservation des logs'
  } finally {
    savingLogSettings.value = false
  }
}

// Download the retained daily text files as one authenticated ZIP export.
const exportLogs = () => {
  window.location.assign('/api/admin/logs/export')
}

// Translate log levels for compact administrator badges.
const formatLogLevel = (level: AppLogLevel) => ({
  info: 'Info',
  ok: 'OK',
  warning: 'Warning',
  error: 'Error'
}[level])

// Render bounded structured log metadata without exposing raw nested values.
const formatLogDetails = (details: AppLogEntry['details']) => details
  ? Object.entries(details).map(([key, value]) => `${key}: ${String(value)}`).join(' · ')
  : ''

// Load the two independent automatic synchronization intervals from the administrator settings payload.
const loadSyncSettings = async () => {
  loadingSyncSettings.value = true
  error.value = ''

  try {
    const response = await apiRequest<AppSettingsResponse>('/api/settings')

    if (response.admin) {
      planningSyncIntervalMinutes.value = response.admin.planningSyncIntervalMinutes
      statsSyncIntervalMinutes.value = response.admin.statsSyncIntervalMinutes
      syncIntervalSuggestions.value = [...response.admin.syncIntervalSuggestions]
    }
  } catch (caughtError) {
    error.value = caughtError instanceof Error ? caughtError.message : 'Impossible de charger les paramètres de synchronisation'
  } finally {
    loadingSyncSettings.value = false
  }
}

// Persist the automatic planning synchronization interval.
const savePlanningSyncInterval = async () => {
  savingPlanningSync.value = true
  error.value = ''
  message.value = ''

  try {
    const response = await apiRequest<{ intervalMinutes: number }>('/api/admin/settings/planning-sync', {
      method: 'PUT',
      body: JSON.stringify({ intervalMinutes: planningSyncIntervalMinutes.value })
    })
    planningSyncIntervalMinutes.value = response.intervalMinutes
    message.value = 'Intervalle de synchronisation des plannings enregistré.'
  } catch (caughtError) {
    error.value = caughtError instanceof Error ? caughtError.message : 'Intervalle de planning invalide'
  } finally {
    savingPlanningSync.value = false
  }
}

// Persist the independent automatic Stats synchronization interval.
const saveStatsSyncInterval = async () => {
  savingStatsSync.value = true
  error.value = ''
  message.value = ''

  try {
    const response = await apiRequest<{ intervalMinutes: number }>('/api/admin/settings/stats-sync', {
      method: 'PUT',
      body: JSON.stringify({ intervalMinutes: statsSyncIntervalMinutes.value })
    })
    statsSyncIntervalMinutes.value = response.intervalMinutes
    message.value = 'Intervalle de synchronisation des Stats enregistré.'
  } catch (caughtError) {
    error.value = caughtError instanceof Error ? caughtError.message : 'Intervalle de Stats invalide'
  } finally {
    savingStatsSync.value = false
  }
}

// Switch administrator sections and lazily load account data when required.
const selectAdminTab = async (tab: AdminTab) => {
  activeAdminTab.value = tab
  error.value = ''
  message.value = ''

  if (tab === 'accounts') {
    await loadUsers()
  } else if (tab === 'sync') {
    await loadSyncSettings()
  } else if (tab === 'logs') {
    await loadLogs()
  }
}

// Replace one escape-specific registration code without ever reading its current value back.
const updateRegistrationCode = async (location: AdminLocation) => {
  error.value = ''
  message.value = ''
  updatingRegistrationLocationId.value = location.id

  try {
    await apiRequest(`/api/admin/locations/${location.id}/registration-code`, {
      method: 'PUT',
      body: JSON.stringify({ registrationCode: registrationCodes[String(location.id)] })
    })
    location.hasRegistrationCode = true
    message.value = `Code d’inscription de ${location.label} enregistré.`
  } catch (caughtError) {
    error.value = caughtError instanceof Error ? caughtError.message : 'Modification impossible'
  } finally {
    updatingRegistrationLocationId.value = null
  }
}

// Format stored ISO dates for concise administrator status information.
const formatDateTime = (value: string | null) => value
  ? new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value))
  : 'Jamais'

// Format all premises attached to a platform without hiding any detected location.
const formatPremises = (premises: Premise[]) => premises.length
  ? premises.map(premise => premise.name).join(', ')
  : '—'

// Resolve an administrator-facing location label from its numeric identifier.
const getUserNotificationLocationLabel = (locationId: number) => userLocations.value
  .find(location => location.id === locationId)?.label || `Établissement #${locationId}`

onMounted(() => {
  void loadLocations()
})
</script>

<template>
  <section class="page-section">
    <header class="page-heading">
      <div>
        <p class="eyebrow">Administration</p>
        <h1>Administration</h1>
      </div>
      <span class="status-pill status-admin">Admin</span>
    </header>

    <nav class="admin-tabs" aria-label="Sections d’administration">
      <button
        class="admin-tab"
        :class="{ 'admin-tab-active': activeAdminTab === 'locations' }"
        type="button"
        @click="selectAdminTab('locations')"
      >
        Établissements
      </button>
      <button
        class="admin-tab"
        :class="{ 'admin-tab-active': activeAdminTab === 'accounts' }"
        type="button"
        @click="selectAdminTab('accounts')"
      >
        Comptes
      </button>
      <button
        class="admin-tab"
        :class="{ 'admin-tab-active': activeAdminTab === 'registration' }"
        type="button"
        @click="selectAdminTab('registration')"
      >
        Inscriptions
      </button>
      <button
        class="admin-tab"
        :class="{ 'admin-tab-active': activeAdminTab === 'sync' }"
        type="button"
        @click="selectAdminTab('sync')"
      >
        Synchronisation
      </button>
      <button
        class="admin-tab"
        :class="{ 'admin-tab-active': activeAdminTab === 'logs' }"
        type="button"
        @click="selectAdminTab('logs')"
      >
        Logs
      </button>
    </nav>

    <p v-if="message" class="alert alert-success">{{ message }}</p>
    <p v-if="error" class="alert alert-error">{{ error }}</p>

    <template v-if="activeAdminTab === 'locations'">
      <article class="panel">
        <div class="panel-heading">
          <div>
            <h2>{{ editingId ? 'Modifier un établissement' : 'Ajouter un établissement' }}</h2>
            <p class="muted">Les identifiants sont chiffrés côté serveur et ne sont jamais renvoyés au navigateur.</p>
          </div>
          <button v-if="editingId" class="button button-ghost button-small" type="button" @click="resetForm">Annuler</button>
        </div>

        <form class="stack" @submit.prevent="saveLocation">
          <label class="field">
            <span>Nom affiché</span>
            <input v-model.trim="form.label" type="text" placeholder="The Hostel Bordeaux Lac" required>
          </label>

          <div class="field">
            <label :for="customDomain ? 'custom-platform-url' : 'platform-subdomain'">Plateforme</label>

            <div v-if="!customDomain" class="domain-control">
              <span class="domain-part">https://</span>
              <input
                id="platform-subdomain"
                v-model="form.platformSubdomain"
                type="text"
                inputmode="url"
                autocomplete="off"
                pattern="[A-Za-z0-9-]+"
                placeholder="thehostel"
                required
                @blur="normalizePlatformSubdomain"
              >
              <span class="domain-part domain-suffix">.4escape.io</span>
            </div>

            <input
              v-else
              id="custom-platform-url"
              v-model.trim="form.customBaseUrl"
              type="url"
              inputmode="url"
              autocomplete="off"
              placeholder="https://exemple.domaine.tld"
              required
            >

            <button class="text-action" type="button" @click="toggleCustomDomain">
              {{ customDomain ? 'Revenir au domaine .4escape.io' : 'Utiliser exceptionnellement un autre domaine' }}
            </button>
          </div>

          <div class="two-columns">
            <label class="field">
              <span>Identifiant 4escape</span>
              <input v-model="form.username" type="text" autocomplete="off" :required="!editingId" :placeholder="editingId ? 'Laisser vide pour conserver' : ''">
            </label>

            <PasswordField
              id="four-escape-password"
              v-model="form.password"
              label="Mot de passe 4escape"
              autocomplete="new-password"
              :required="!editingId"
              :placeholder="editingId ? 'Laisser vide pour conserver' : ''"
            />
          </div>

          <div v-if="detectedPremises.length" class="detected-premises">
            <span class="eyebrow compact">Locaux détectés et automatiquement associés</span>
            <div class="premise-chip-list">
              <span v-for="premise in detectedPremises" :key="premise.id" class="premise-chip">{{ premise.name }}</span>
            </div>
          </div>

          <div class="button-row">
            <button class="button button-secondary" type="button" :disabled="testing" @click="testConnection">
              {{ testing ? 'Test…' : 'Tester la connexion' }}
            </button>
            <button class="button button-primary" :disabled="saving">
              {{ saving ? 'Enregistrement…' : editingId ? 'Enregistrer les modifications' : 'Ajouter' }}
            </button>
          </div>
        </form>
      </article>

      <article class="panel">
        <h2>Établissements connectés</h2>
        <p v-if="loading" class="muted">Chargement…</p>
        <p v-else-if="locations.length === 0" class="empty-state">Aucun établissement configuré.</p>

        <div v-else class="admin-location-list">
          <div v-for="location in locations" :key="location.id" class="admin-location-card">
            <div class="card-title-row">
              <div>
                <h3>{{ location.label }}</h3>
                <p class="muted compact">{{ location.baseUrl.replace('https://', '') }}</p>
              </div>
              <span class="status-pill" :class="location.lastConnectionOk === false ? 'status-danger' : 'status-ok'">
                {{ location.lastConnectionOk === false ? 'Erreur' : 'Connecté' }}
              </span>
            </div>

            <dl class="definition-grid">
              <div><dt>Locaux ({{ location.premiseCount }})</dt><dd>{{ formatPremises(location.premises) }}</dd></div>
              <div><dt>Compte</dt><dd>{{ location.usernameHint }}</dd></div>
              <div><dt>GMs</dt><dd>{{ location.gmCount }}</dd></div>
              <div><dt>Dernière MAJ GM</dt><dd>{{ formatDateTime(location.lastMembersSyncAt) }}</dd></div>
            </dl>

            <p v-if="location.lastMembersSyncError" class="alert alert-error compact-alert">
              {{ location.lastMembersSyncError }}
            </p>

            <div class="button-grid">
              <button class="button button-secondary button-small" type="button" @click="edit(location)">Modifier</button>
              <button class="button button-secondary button-small" type="button" @click="testSavedLocation(location)">Tester</button>
              <button class="button button-secondary button-small" type="button" @click="syncMembers(location)">Actualiser les GMs</button>
              <button class="button button-danger button-small" type="button" @click="removeLocation(location)">Supprimer</button>
            </div>
          </div>
        </div>
      </article>
    </template>

    <template v-else-if="activeAdminTab === 'accounts'">
      <article class="panel">
        <div class="panel-heading">
          <div>
            <h2>Comptes enregistrés</h2>
            <p class="muted">Recherche, filtre et gère les utilisateurs, leurs affiliations, identités 4escape, notifications et appareils.</p>
          </div>
          <button class="button button-secondary button-small" type="button" :disabled="loadingUsers" @click="loadUsers">
            Actualiser
          </button>
        </div>

        <div class="admin-impersonation-toolbar">
          <label class="field">
            <span>Compte à prévisualiser</span>
            <select v-model="impersonationTarget">
              <option value="new">Nouveau — aperçu utilisateur avec mes informations</option>
              <option v-for="candidate in users.filter(candidate => !candidate.isCurrent)" :key="candidate.id" :value="String(candidate.id)">
                {{ candidate.email }}
              </option>
            </select>
          </label>
          <button class="button button-primary" type="button" :disabled="impersonating" @click="startImpersonation">
            {{ impersonating ? 'Ouverture…' : 'Voir en tant que' }}
          </button>
        </div>

        <div class="admin-account-filters">
          <label class="field admin-account-search">
            <span>Recherche</span>
            <input v-model="accountSearch" type="search" placeholder="Email, GM, escape, appareil…" @input="accountPage = 1">
          </label>
          <label class="field">
            <span>Rôle</span>
            <select v-model="accountRoleFilter" @change="accountPage = 1">
              <option value="all">Tous</option>
              <option value="admin">Administrateurs</option>
              <option value="user">Utilisateurs</option>
            </select>
          </label>
          <label class="field">
            <span>Notifications</span>
            <select v-model="accountNotificationFilter" @change="accountPage = 1">
              <option value="all">Toutes</option>
              <option value="enabled">Au moins une activée</option>
              <option value="disabled">Aucune activée</option>
            </select>
          </label>
          <label class="field">
            <span>Par page</span>
            <select v-model.number="accountPageSize" @change="accountPage = 1">
              <option :value="10">10</option>
              <option :value="25">25</option>
              <option :value="50">50</option>
            </select>
          </label>
        </div>

        <p v-if="loadingUsers" class="muted">Chargement des comptes…</p>
        <p v-else-if="users.length === 0" class="empty-state">Aucun compte enregistré.</p>
        <p v-else-if="filteredUsers.length === 0" class="empty-state">Aucun compte ne correspond aux filtres.</p>

        <div v-else class="admin-accounts-table-wrapper">
          <table class="admin-accounts-table">
            <thead>
              <tr>
                <th>Compte</th>
                <th>Rôle</th>
                <th>Affiliations</th>
                <th>Identités 4escape</th>
                <th>Notifications</th>
                <th>Appareils</th>
                <th>Inscription</th>
                <th>Dernière connexion</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="account in paginatedUsers" :key="account.id">
                <td>
                  <strong>{{ account.email }}</strong>
                  <span v-if="account.isCurrent" class="status-pill status-admin">Toi</span>
                </td>
                <td>
                  <label class="compact-checkbox">
                    <input
                      :checked="getUserDraft(account.id).isAdmin"
                      type="checkbox"
                      :disabled="account.isCurrent"
                      @change="updateUserAdminDraft(account.id, $event)"
                    >
                    <span>{{ getUserDraft(account.id).isAdmin ? 'Admin' : 'Utilisateur' }}</span>
                  </label>
                </td>
                <td>
                  <div v-if="account.affiliationLocationIds.length" class="compact-chip-list">
                    <span v-for="locationId in account.affiliationLocationIds" :key="locationId" class="compact-chip">
                      {{ getAdminLocationLabel(locationId) }}
                    </span>
                  </div>
                  <span v-else class="muted compact">Aucune</span>
                </td>
                <td>
                  <div v-if="userLocations.length" class="admin-account-profile-stack">
                    <label v-for="location in userLocations" :key="location.id" class="field compact-field">
                      <span>{{ location.label }}</span>
                      <select
                        :value="getUserDraft(account.id).profiles[String(location.id)]"
                        @change="updateUserProfileDraft(account.id, location.id, $event)"
                      >
                        <option value="">Aucune</option>
                        <option v-for="gm in location.gms" :key="gm.externalId" :value="gm.externalId">{{ gm.name }}</option>
                      </select>
                    </label>
                  </div>
                </td>
                <td class="admin-account-notifications">{{ getUserNotificationSummary(account) }}</td>
                <td>
                  <div v-if="account.pushDevices.length" class="compact-chip-list">
                    <span v-for="device in account.pushDevices" :key="`${device.label}-${device.updatedAt}`" class="compact-chip" :title="formatDateTime(device.updatedAt)">
                      {{ device.label }}
                    </span>
                  </div>
                  <span v-else class="muted compact">Aucun</span>
                </td>
                <td>{{ formatDateTime(account.createdAt) }}</td>
                <td>{{ formatDateTime(account.lastLoginAt) }}</td>
                <td>
                  <div class="admin-account-row-actions">
                    <button
                      class="button button-primary button-small"
                      type="button"
                      :disabled="savingUserId === account.id"
                      @click="saveUser(account)"
                    >
                      {{ savingUserId === account.id ? 'Enregistrement…' : 'Enregistrer' }}
                    </button>
                    <button
                      class="button button-danger button-small"
                      type="button"
                      :disabled="account.isCurrent || deletingUserId === account.id"
                      @click="removeUser(account)"
                    >
                      {{ deletingUserId === account.id ? 'Suppression…' : 'Supprimer' }}
                    </button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div v-if="filteredUsers.length" class="admin-account-pagination">
          <span>{{ filteredUsers.length }} compte{{ filteredUsers.length > 1 ? 's' : '' }} · page {{ Math.min(accountPage, accountPageCount) }}/{{ accountPageCount }}</span>
          <div class="button-row compact-button-row">
            <button class="button button-secondary button-small" type="button" :disabled="accountPage <= 1" @click="accountPage -= 1">Précédent</button>
            <button class="button button-secondary button-small" type="button" :disabled="accountPage >= accountPageCount" @click="accountPage += 1">Suivant</button>
          </div>
        </div>
      </article>
    </template>

    <template v-else-if="activeAdminTab === 'sync'">
      <article class="panel">
        <div class="panel-heading">
          <div>
            <h2>Synchronisation automatique</h2>
            <p class="muted">Les vérifications sont déclenchées sur des minutes se terminant par 0 ou 5. Le cache existant reste visible pendant chaque mise à jour.</p>
          </div>
          <button class="button button-secondary button-small" type="button" :disabled="loadingSyncSettings" @click="loadSyncSettings">
            <RefreshCw :size="16" :class="{ spinning: loadingSyncSettings }" />
            Actualiser
          </button>
        </div>

        <div class="admin-sync-grid">
          <section class="admin-sync-card">
            <h3>Plannings</h3>
            <p class="muted compact">Actualise les 2/3 semaines de planning mises en cache pour tous les GMs de chaque établissement.</p>
            <label class="field">
              <span>Intervalle en minutes</span>
              <input v-model.number="planningSyncIntervalMinutes" type="number" min="5" max="1440" list="admin-sync-suggestions">
            </label>
            <button class="button button-primary" type="button" :disabled="savingPlanningSync" @click="savePlanningSyncInterval">
              {{ savingPlanningSync ? 'Enregistrement…' : 'Enregistrer' }}
            </button>
          </section>

          <section class="admin-sync-card">
            <h3>Stats</h3>
            <p class="muted compact">Par défaut 30 min. Après le premier remplissage mensuel, seuls la journée civile en cours et les éventuels jours non finalisés sont resynchronisés.</p>
            <label class="field">
              <span>Intervalle en minutes</span>
              <input v-model.number="statsSyncIntervalMinutes" type="number" min="5" max="1440" list="admin-sync-suggestions">
            </label>
            <button class="button button-primary" type="button" :disabled="savingStatsSync" @click="saveStatsSyncInterval">
              {{ savingStatsSync ? 'Enregistrement…' : 'Enregistrer' }}
            </button>
          </section>
        </div>

        <datalist id="admin-sync-suggestions">
          <option v-for="value in syncIntervalSuggestions" :key="value" :value="value"></option>
        </datalist>
        <p class="muted compact">Suggestions : {{ syncIntervalSuggestions.join(' / ') }} minutes. Les champs restent éditables pour utiliser une autre valeur.</p>
      </article>
    </template>

    <template v-else-if="activeAdminTab === 'logs'">
      <article class="panel">
        <div class="panel-heading log-panel-heading">
          <div>
            <h2>Logs</h2>
            <p class="muted">Les logs sont conservés 1 heure par défaut et au maximum 7 jours. Aucun mot de passe ni cookie n’est enregistré.</p>
          </div>
          <div class="button-row compact-button-row">
            <button class="button button-secondary button-small" type="button" :disabled="loadingLogs" @click="loadLogs">
              {{ loadingLogs ? 'Actualisation…' : 'Actualiser' }}
            </button>
            <button class="button button-primary button-small" type="button" @click="exportLogs">Exporter ZIP</button>
          </div>
        </div>

        <div class="log-toolbar">
          <div class="log-filters" aria-label="Filtres des logs">
            <button
              v-for="level in logLevels"
              :key="level"
              class="log-filter"
              :class="[`log-filter-${level}`, { 'log-filter-active': logFilters[level] }]"
              type="button"
              @click="toggleLogFilter(level)"
            >
              {{ formatLogLevel(level) }}
            </button>
          </div>

          <form class="log-retention-form" @submit.prevent="saveLogRetention">
            <label class="field log-retention-number">
              <span>Conservation</span>
              <input v-model.number="logRetentionValue" type="number" min="0.01" step="0.01" required>
            </label>
            <label class="field log-retention-unit">
              <span>Unité</span>
              <select v-model="logRetentionUnit">
                <option value="minutes">Minutes</option>
                <option value="hours">Heures</option>
                <option value="days">Jours</option>
              </select>
            </label>
            <button class="button button-secondary button-small" :disabled="savingLogSettings">
              {{ savingLogSettings ? 'Enregistrement…' : 'Enregistrer' }}
            </button>
          </form>
        </div>

        <p v-if="loadingLogs" class="muted">Chargement des logs…</p>
        <p v-else-if="logEntries.length === 0" class="empty-state">Aucun log ne correspond aux filtres actuels.</p>

        <div v-else class="log-list">
          <article v-for="entry in logEntries" :key="`${entry.timestamp}-${entry.level}-${entry.message}`" class="log-entry">
            <div class="log-entry-head">
              <span class="log-level" :class="`log-level-${entry.level}`">{{ formatLogLevel(entry.level) }}</span>
              <strong>{{ entry.category }}</strong>
              <time :datetime="entry.timestamp">{{ formatDateTime(entry.timestamp) }}</time>
            </div>
            <p>{{ entry.message }}</p>
            <p v-if="entry.details" class="muted compact log-details">{{ formatLogDetails(entry.details) }}</p>
          </article>
        </div>
      </article>
    </template>

    <template v-else>
      <article class="panel">
        <h2>Codes d’inscription par escape</h2>
        <p class="muted">Chaque code donne accès uniquement à l’escape correspondant. Le compte devra ensuite vérifier son affiliation avec ses propres identifiants 4escape.</p>
        <div v-if="locations.length" class="registration-location-list">
          <form
            v-for="location in locations"
            :key="location.id"
            class="registration-location-card"
            @submit.prevent="updateRegistrationCode(location)"
          >
            <div class="card-title-row">
              <strong>{{ location.label }}</strong>
              <span class="status-pill" :class="location.hasRegistrationCode ? 'status-ok' : 'status-warning'">
                {{ location.hasRegistrationCode ? 'Code configuré' : 'À configurer' }}
              </span>
            </div>
            <RegistrationCodeField
              :id="`registration-code-${location.id}`"
              :model-value="getRegistrationCode(location.id)"
              label="Nouveau code"
              copyable
              @update:model-value="setRegistrationCode(location.id, $event)"
              hint="8 caractères, lettres majuscules et chiffres."
              required
            />
            <div class="button-row">
              <button class="button button-secondary" type="button" @click="generateRegistrationCode(location.id)"><RotateCcw :size="16" /> Régénérer</button>
              <button class="button button-primary" :disabled="updatingRegistrationLocationId === location.id">
                {{ updatingRegistrationLocationId === location.id ? 'Enregistrement…' : 'Enregistrer ce code' }}
              </button>
            </div>
          </form>
        </div>
        <p v-else class="empty-state">Ajoute d’abord un établissement.</p>
      </article>
    </template>
  </section>
</template>
