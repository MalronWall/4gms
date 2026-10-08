<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue'
import { ArrowDown, ArrowUp, BellRing, BookOpen, CheckCircle2, ChevronDown, Info, KeyRound, Palette, Plus, Save, Search, Trash2, X } from 'lucide-vue-next'
import { apiRequest, getApiErrorMessage, getValidationErrorMessage } from '../api'
import AppAlert from '../components/AppAlert.vue'
import CompactSearchSelector from '../components/CompactSearchSelector.vue'
import PasswordField from '../components/PasswordField.vue'
import { filterFeatureCatalog, getFeatureHighlightSegments } from '../featureCatalog'
import {
  APP_ROUTE_CHANGED_EVENT,
  closeRouteModal,
  getCurrentAppRoute,
  getSettingsTabPath,
  navigateTo,
  openRouteModal,
  type AppRoute,
  type SettingsTab
} from '../navigation'
import { PLANNING_FIELD_OPTIONS, PLANNING_SUMMARY_FIELD_OPTIONS, PLANNING_VIEW_OPTIONS, getResponsivePlanningView, isPlanningTableViewAvailable } from '../planningPreferences'
import { NOTIFICATION_GUIDE_DEVICE_OPTIONS, enablePushOnCurrentDevice, getNotificationDeliveryGuide, sendTestPushWithRepair, type NotificationDeliveryGuide, type NotificationGuideDevice } from '../push'
import { isPwaInstalled } from '../pwa'
import { THEME_BACKGROUND_OPTIONS, THEME_PRIMARY_OPTIONS } from '../theme'
import type {
  AppSettingsResponse,
  PlanningField,
  PlanningViewMode,
  SessionReminderPreference,
  SessionReminderTarget,
  SettingsLocation,
  ThemeBackground,
  ThemePrimaryColor
} from '../types'

const props = defineProps<{ isAdmin: boolean }>()

interface CredentialDraft {
  username: string
  password: string
  saveCredentials: boolean
}

const activeTab = ref<SettingsTab>(getCurrentAppRoute().settingsTab)
const loading = ref(true)
const savingPlanning = ref(false)
const planningSaveSequence = ref(0)
const testingPush = ref(false)
const savingAccountPassword = ref(false)
const busyLocationId = ref<number | null>(null)
const settings = ref<AppSettingsResponse | null>(null)
const selectedView = ref<PlanningViewMode>('cards')
const selectedFields = ref<PlanningField[]>([])
const dayStartHour = ref<0 | 6>(6)
const reservedOnly = ref(false)
const hidePast = ref(false)
const tableViewAvailable = ref(isPlanningTableViewAvailable(window.innerWidth))
const primaryColor = ref<ThemePrimaryColor>('red')
const backgroundTheme = ref<ThemeBackground>('dark')
const openLocationIds = ref<Set<number>>(new Set())
const openNotificationLocationId = ref<number | null>(null)
const credentialDrafts = reactive<Record<string, CredentialDraft>>({})
const message = ref('')
const error = ref('')
const notificationGuideOpen = ref(false)
const notificationGuideLoading = ref(false)
const notificationGuide = ref<NotificationDeliveryGuide | null>(null)
const notificationGuideDevice = ref<NotificationGuideDevice>('other')
const pwaInstalled = ref(isPwaInstalled())
const featureSearch = ref('')
const accountPasswordDraft = reactive({
  currentPassword: '',
  newPassword: '',
  confirmation: ''
})
const pushSecureContext = typeof window === 'undefined'
  || window.isSecureContext
  || ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)

const selectedFieldSet = computed(() => new Set(selectedFields.value))
const availablePlanningViews = computed(() => PLANNING_VIEW_OPTIONS.filter(view => view.value !== 'table' || tableViewAvailable.value))
const anyNotificationEnabled = computed(() => settings.value?.locations.some(location =>
  location.notificationsEnabled || location.sessionReminders.length > 0 || location.alertsOnShiftEnabled || location.supportAlertEnabled
) ?? false)
const featureSearchActive = computed(() => featureSearch.value.trim().length > 0)
const featureSearchResult = computed(() => filterFeatureCatalog(featureSearch.value))
const supportWeekdays = [
  { value: 'mon', label: 'Lundi' },
  { value: 'tue', label: 'Mardi' },
  { value: 'wed', label: 'Mercredi' },
  { value: 'thu', label: 'Jeudi' },
  { value: 'fri', label: 'Vendredi' },
  { value: 'sat', label: 'Samedi' },
  { value: 'sun', label: 'Dimanche' }
]
const sessionReminderSections: Array<{ target: SessionReminderTarget; title: string; description: string }> = [
  {
    target: 'on_call',
    title: 'Astreintes',
    description: 'Une seule prochaine astreinte par journée opérationnelle, qu’elle soit réservée ou non.'
  },
  {
    target: 'booked',
    title: 'Parties tombées',
    description: 'Première partie réservée de la journée, puis chaque nouvelle série séparée par au moins une astreinte.'
  }
]

// Change the local 4GMs password while the backend preserves only this active session.
const changeAccountPassword = async () => {
  if (savingAccountPassword.value) return
  if (accountPasswordDraft.newPassword.length < 10) {
    error.value = getValidationErrorMessage('Le nouveau mot de passe doit contenir au moins 10 caractères')
    return
  }
  if (accountPasswordDraft.newPassword !== accountPasswordDraft.confirmation) {
    error.value = getValidationErrorMessage('Les deux nouveaux mots de passe ne correspondent pas')
    return
  }

  savingAccountPassword.value = true
  error.value = ''
  message.value = ''
  try {
    await apiRequest('/api/settings/password', {
      method: 'PUT',
      body: JSON.stringify({
        currentPassword: accountPasswordDraft.currentPassword,
        newPassword: accountPasswordDraft.newPassword
      })
    })
    accountPasswordDraft.currentPassword = ''
    accountPasswordDraft.newPassword = ''
    accountPasswordDraft.confirmation = ''
    message.value = 'Mot de passe 4GMs modifié. Tes autres sessions ont été déconnectées.'
  } catch (caughtError) {
    error.value = getApiErrorMessage(caughtError, 'Impossible de modifier le mot de passe')
  } finally {
    savingAccountPassword.value = false
  }
}

// Create one local credential draft without ever receiving a saved password from the backend.
const ensureCredentialDraft = (location: SettingsLocation) => {
  const key = String(location.id)
  let draft = credentialDrafts[key]

  if (!draft) {
    draft = {
      username: '',
      password: '',
      saveCredentials: location.hasStoredCredentials
    }
    credentialDrafts[key] = draft
  }

  return draft
}

// Reload settings after another mounted view changes establishments or affiliation state.
const loadSettings = async (preserveOpenState = true) => {
  loading.value = true
  error.value = ''

  try {
    const response = await apiRequest<AppSettingsResponse>('/api/settings')
    settings.value = response
    const savedView = response.planning.view
    selectedView.value = getResponsivePlanningView(savedView, window.innerWidth)
    selectedFields.value = [...response.planning.fields]
    dayStartHour.value = response.planning.dayStartHour
    reservedOnly.value = response.planning.reservedOnly
    hidePast.value = response.planning.hidePast
    primaryColor.value = response.theme.primaryColor
    backgroundTheme.value = response.theme.background

    for (const location of response.locations) {
      ensureCredentialDraft(location).saveCredentials = location.hasStoredCredentials
    }

    if (!preserveOpenState || openLocationIds.value.size === 0) {
      openLocationIds.value = new Set(response.locations.length === 1 ? response.locations.map(location => location.id) : [])
    } else {
      const validIds = new Set(response.locations.map(location => location.id))
      openLocationIds.value = new Set([...openLocationIds.value].filter(id => validIds.has(id)))
    }

    const notificationLocationStillExists = response.locations.some(location => location.id === openNotificationLocationId.value)
    if (response.locations.length === 1) openNotificationLocationId.value = response.locations[0]?.id ?? null
    else if (!preserveOpenState || !notificationLocationStillExists) openNotificationLocationId.value = null

    if (selectedView.value !== savedView) {
      void savePlanningPreferences(false)
    }
  } catch (caughtError) {
    error.value = getApiErrorMessage(caughtError, 'Impossible de charger les paramètres')
  } finally {
    loading.value = false
  }
}

// Toggle one establishment details panel while keeping every card compact by default when there are several.
const toggleLocation = (locationId: number) => {
  openLocationIds.value = openLocationIds.value.has(locationId)
    ? new Set()
    : new Set([locationId])
}

// Keep notification preferences readable by opening only one establishment at a time.
const toggleNotificationLocation = (locationId: number, event: Event) => {
  const details = event.currentTarget as HTMLDetailsElement

  if ((settings.value?.locations.length ?? 0) <= 1) {
    if (!details.open) details.open = true
    return
  }

  if (details.open) openNotificationLocationId.value = locationId
  else if (openNotificationLocationId.value === locationId) openNotificationLocationId.value = null
}

// Keep the only establishment expanded because an accordion adds no value in that case.
const keepSingleNotificationLocationOpen = (event: MouseEvent) => {
  if ((settings.value?.locations.length ?? 0) <= 1) event.preventDefault()
}

// Move one establishment in the user-defined order shared by Settings and Planning.
const moveLocation = async (locationId: number, direction: -1 | 1) => {
  if (!settings.value) return
  const current = [...settings.value.locations]
  const index = current.findIndex(location => location.id === locationId)
  const target = index + direction
  if (index < 0 || target < 0 || target >= current.length) return
  const selected = current[index]!
  current[index] = current[target]!
  current[target] = selected
  settings.value.locations = current

  try {
    await apiRequest('/api/settings/location-order', {
      method: 'PUT',
      body: JSON.stringify({ locationOrder: current.map(location => location.id) })
    })
    window.dispatchEvent(new CustomEvent('4gms-locations-changed'))
  } catch (caughtError) {
    error.value = getApiErrorMessage(caughtError, 'Impossible de modifier l’ordre des établissements')
    await loadSettings()
  }
}

// Broadcast planning preferences immediately so the mounted planning page updates without a reload.
const broadcastPlanningPreferences = () => {
  window.dispatchEvent(new CustomEvent('4gms-planning-preferences-changed', {
    detail: {
      view: selectedView.value,
      fields: [...selectedFields.value],
      dayStartHour: dayStartHour.value,
      reservedOnly: reservedOnly.value,
      hidePast: hidePast.value
    }
  }))
}

// Persist planning preferences after every interaction while keeping the interface instant.
const savePlanningPreferences = async (showSuccessMessage = true) => {
  if (selectedFields.value.length === 0) {
    error.value = getValidationErrorMessage('Choisis au moins un champ à afficher')
    return
  }

  const sequence = planningSaveSequence.value + 1
  planningSaveSequence.value = sequence
  savingPlanning.value = true
  error.value = ''
  broadcastPlanningPreferences()

  try {
    await apiRequest('/api/settings/planning', {
      method: 'PUT',
      body: JSON.stringify({
        view: selectedView.value,
        fields: selectedFields.value,
        dayStartHour: dayStartHour.value,
        reservedOnly: reservedOnly.value,
        hidePast: hidePast.value
      })
    })

    if (sequence === planningSaveSequence.value && showSuccessMessage) {
      message.value = 'Préférences enregistrées.'
    }
  } catch (caughtError) {
    if (sequence === planningSaveSequence.value) {
      error.value = getApiErrorMessage(caughtError, 'Impossible d’enregistrer les préférences')
    }
  } finally {
    if (sequence === planningSaveSequence.value) {
      savingPlanning.value = false
    }
  }
}

// Select a planning view and persist it immediately.
const selectPlanningView = (view: PlanningViewMode) => {
  selectedView.value = getResponsivePlanningView(view, window.innerWidth)
  void savePlanningPreferences()
}

// Change the operational day boundary and re-group the planning immediately.
const changeDayStartHour = (value: string) => {
  dayStartHour.value = value === '0' ? 0 : 6
  void savePlanningPreferences()
}

// Persist the selected primary dark-theme accent and apply it across every mounted view immediately.
const changePrimaryColor = async (value: ThemePrimaryColor) => {
  primaryColor.value = value
  error.value = ''
  window.dispatchEvent(new CustomEvent('4gms-theme-changed', { detail: { primaryColor: value } }))

  try {
    await apiRequest('/api/settings/theme', {
      method: 'PUT',
      body: JSON.stringify({ primaryColor: value })
    })
    message.value = 'Couleur principale enregistrée.'
  } catch (caughtError) {
    error.value = getApiErrorMessage(caughtError, 'Impossible d’enregistrer la couleur')
  }
}


// Persist the selected background palette and update every mounted view immediately.
const changeBackgroundTheme = async (value: ThemeBackground) => {
  backgroundTheme.value = value
  error.value = ''
  window.dispatchEvent(new CustomEvent('4gms-theme-changed', { detail: { background: value } }))

  try {
    await apiRequest('/api/settings/theme', {
      method: 'PUT',
      body: JSON.stringify({ background: value })
    })
    message.value = 'Fond enregistré.'
  } catch (caughtError) {
    error.value = getApiErrorMessage(caughtError, 'Impossible d’enregistrer le fond')
  }
}

// Persist a Game Master identity directly from the settings page once the affiliation is known.
const updateIdentity = async (location: SettingsLocation, gmExternalId: string) => {
  busyLocationId.value = location.id
  error.value = ''

  try {
    await apiRequest(`/api/planning/locations/${location.id}/profile`, {
      method: 'PUT',
      body: JSON.stringify({ gmExternalId })
    })
    location.selectedGmId = gmExternalId
    message.value = 'Identité Game Master mise à jour.'
    window.dispatchEvent(new CustomEvent('4gms-affiliation-changed', {
      detail: {
        locationId: location.id,
        verifiedAt: location.verifiedAt,
        selectedGmId: gmExternalId,
        hasStoredCredentials: location.hasStoredCredentials
      }
    }))
  } catch (caughtError) {
    error.value = getApiErrorMessage(caughtError, 'Impossible de modifier l’identité')
  } finally {
    busyLocationId.value = null
  }
}

// Verify affiliation from Settings and optionally persist the user's personal 4escape credentials.
const verifyAndSavePersonalAccess = async (location: SettingsLocation) => {
  const draft = ensureCredentialDraft(location)

  if (!draft.username.trim() || !draft.password) {
    error.value = getValidationErrorMessage('Renseigne tes identifiants 4escape.')
    return
  }

  busyLocationId.value = location.id
  error.value = ''
  message.value = ''

  try {
    const response = await apiRequest<{
      gmExternalId: string
      gmName: string
      verifiedAt: string
      hasStoredCredentials: boolean
    }>(`/api/planning/locations/${location.id}/verify`, {
      method: 'POST',
      body: JSON.stringify({
        username: draft.username.trim(),
        password: draft.password,
        saveCredentials: draft.saveCredentials
      })
    })

    location.verifiedAt = response.verifiedAt
    location.selectedGmId = response.gmExternalId
    location.hasStoredCredentials = response.hasStoredCredentials

    if (!location.gms.some(gm => gm.externalId === response.gmExternalId)) {
      location.gms.push({ externalId: response.gmExternalId, name: response.gmName })
    }

    draft.password = ''
    draft.saveCredentials = response.hasStoredCredentials
    message.value = response.hasStoredCredentials
      ? 'Affiliation vérifiée et identifiants personnels enregistrés.'
      : 'Affiliation vérifiée. Les identifiants personnels n’ont pas été enregistrés.'

    window.dispatchEvent(new CustomEvent('4gms-affiliation-changed', {
      detail: {
        locationId: location.id,
        verifiedAt: response.verifiedAt,
        selectedGmId: response.gmExternalId,
        gmName: response.gmName,
        hasStoredCredentials: response.hasStoredCredentials
      }
    }))
  } catch (caughtError) {
    error.value = getApiErrorMessage(caughtError, 'Impossible de vérifier ton accès 4escape')
  } finally {
    busyLocationId.value = null
  }
}

// Open device-aware instructions and select the detected device family by default.
const openNotificationGuide = async (updateRoute = true) => {
  notificationGuideOpen.value = true
  notificationGuideLoading.value = true
  if (updateRoute) openRouteModal('notification-guide')

  try {
    const guide = await getNotificationDeliveryGuide()
    notificationGuide.value = guide
    notificationGuideDevice.value = guide.deviceType
  } finally {
    notificationGuideLoading.value = false
  }
}

const closeNotificationGuide = () => {
  notificationGuideOpen.value = false
  closeRouteModal()
}

// Navigate settings tabs through canonical paths instead of local-only state.
const selectSettingsTab = (tab: SettingsTab) => {
  activeTab.value = tab
  navigateTo(getSettingsTabPath(tab))
}

// Keep every matching parent expanded while a search is active so no result is hidden in the cascade.
const keepFeatureSearchDetailsOpen = (event: Event) => {
  const details = event.currentTarget as HTMLDetailsElement
  if (featureSearchActive.value && !details.open) details.open = true
}

// Let administrators preview the instructions displayed for another supported device family.
const changeNotificationGuideDevice = async (deviceType: NotificationGuideDevice) => {
  if (!props.isAdmin) return
  notificationGuideDevice.value = deviceType
  notificationGuideLoading.value = true

  try {
    notificationGuide.value = await getNotificationDeliveryGuide(deviceType)
  } finally {
    notificationGuideLoading.value = false
  }
}

// Normalize the admin device-preview list value before loading its instructions.
const onNotificationGuideDeviceChange = (value: string | string[]) => {
  const deviceType = (Array.isArray(value) ? value[0] || 'other' : value) as NotificationGuideDevice
  void changeNotificationGuideDevice(deviceType)
}

// Persist all notification options for one escape while keeping a single master Web Push switch.
const saveNotificationOptions = async (location: SettingsLocation, enablePush = false) => {
  busyLocationId.value = location.id
  error.value = ''
  message.value = ''

  try {
    if (enablePush && (location.notificationsEnabled || location.sessionReminders.length > 0 || location.alertsOnShiftEnabled || location.supportAlertEnabled)) {
      await enablePushOnCurrentDevice()
    }

    const saved = await apiRequest<{ sessionReminders: SessionReminderPreference[] }>(`/api/settings/locations/${location.id}/notifications`, {
      method: 'PUT',
      body: JSON.stringify({
        enabled: location.notificationsEnabled,
        reservationBookedEnabled: location.reservationBookedEnabled,
        reservationCancellationEnabled: location.reservationCancellationEnabled,
        reservationAnonymousEnabled: location.reservationAnonymousEnabled,
        reservationUnfinalizedEnabled: location.reservationUnfinalizedEnabled,
        reservationClosureEnabled: location.reservationClosureEnabled,
        sessionReminders: location.sessionReminders,
        alertsOnShiftEnabled: location.alertsOnShiftEnabled,
        supportAlertEnabled: location.supportAlertEnabled,
        supportDays: location.supportDays
      })
    })
    location.sessionReminders = saved.sessionReminders.map(reminder => ({ ...reminder }))
    message.value = `Préférences de notifications enregistrées pour ${location.label}.`
    window.dispatchEvent(new CustomEvent('4gms-notification-preferences-changed', {
      detail: { locationId: location.id, enabled: location.notificationsEnabled }
    }))
    return true
  } catch (caughtError) {
    error.value = getApiErrorMessage(caughtError, 'Impossible de modifier les notifications')
    return false
  } finally {
    busyLocationId.value = null
  }
}

// Enable or disable every notification category for one configured platform.
const updateNotifications = (location: SettingsLocation, enabled: boolean) => {
  location.notificationsEnabled = enabled
  void saveNotificationOptions(location, true)
}

type ReservationNotificationPreferenceKey =
  | 'reservationBookedEnabled'
  | 'reservationCancellationEnabled'
  | 'reservationAnonymousEnabled'
  | 'reservationUnfinalizedEnabled'
  | 'reservationClosureEnabled'

// Persist one reservation event category without changing the master notification switch.
const updateReservationNotification = (
  location: SettingsLocation,
  key: ReservationNotificationPreferenceKey,
  enabled: boolean
) => {
  location[key] = enabled
  void saveNotificationOptions(location)
}

// Render the persisted minute delay as the HH:mm duration expected by the native time input.
const formatSessionReminderLeadTime = (minutes: number) => {
  const safeMinutes = Number.isInteger(minutes) && minutes >= 1 && minutes <= 1439 ? minutes : 120
  const hours = Math.floor(safeMinutes / 60).toString().padStart(2, '0')
  const remainingMinutes = (safeMinutes % 60).toString().padStart(2, '0')
  return `${hours}:${remainingMinutes}`
}

const getSessionReminders = (location: SettingsLocation, target: SessionReminderTarget) => location.sessionReminders
  .map((reminder, index) => ({ reminder, index }))
  .filter(entry => entry.reminder.target === target)

const cloneSessionReminders = (location: SettingsLocation) => location.sessionReminders
  .map(reminder => ({ ...reminder }))

const restoreSessionRemindersAfterFailure = async (
  location: SettingsLocation,
  previous: SessionReminderPreference[],
  enablePush = false
) => {
  const saved = await saveNotificationOptions(location, enablePush)
  if (!saved) {
    location.sessionReminders = previous
  }
  return saved
}

// Add one default reminder while enforcing the three-rule limit in each section before persistence.
const addSessionReminder = (location: SettingsLocation, target: SessionReminderTarget) => {
  const reminders = getSessionReminders(location, target)
  if (reminders.length >= 3) return
  const previous = cloneSessionReminders(location)
  const usedLeadTimes = new Set(reminders.map(entry => entry.reminder.leadMinutes))
  const leadMinutes = [120, 60, 30].find(value => !usedLeadTimes.has(value)) ?? 15
  location.sessionReminders.push({ target, leadMinutes })
  void restoreSessionRemindersAfterFailure(location, previous, true)
}

// Remove only the selected rule and keep reminders from the other section untouched.
const removeSessionReminder = (location: SettingsLocation, reminderIndex: number) => {
  const previous = cloneSessionReminders(location)
  location.sessionReminders.splice(reminderIndex, 1)
  void restoreSessionRemindersAfterFailure(location, previous)
}

// Convert one HH:mm duration into minutes and persist only values supported by the reminder scheduler.
const updateSessionReminderLead = (
  location: SettingsLocation,
  reminder: SessionReminderPreference,
  event: Event
) => {
  const input = event.target as HTMLInputElement
  const match = /^(\d{2}):(\d{2})$/.exec(input.value)
  const minutes = match ? Number.parseInt(match[1]!, 10) * 60 + Number.parseInt(match[2]!, 10) : 0

  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1439) {
    input.value = formatSessionReminderLeadTime(reminder.leadMinutes)
    error.value = getValidationErrorMessage('Choisis un délai compris entre 00:01 et 23:59.')
    return
  }

  const duplicate = location.sessionReminders.some(candidate => (
    candidate !== reminder && candidate.target === reminder.target && candidate.leadMinutes === minutes
  ))

  if (duplicate) {
    input.value = formatSessionReminderLeadTime(reminder.leadMinutes)
    error.value = getValidationErrorMessage('Ce délai est déjà configuré dans cette section.')
    return
  }

  const previous = cloneSessionReminders(location)
  const previousLeadMinutes = reminder.leadMinutes
  reminder.leadMinutes = minutes
  void restoreSessionRemindersAfterFailure(location, previous).then(saved => {
    input.value = formatSessionReminderLeadTime(saved ? minutes : previousLeadMinutes)
  })
}

// Enable or disable alerts received while the GM is scheduled during the same 06:00 operational day.
const updateShiftAlerts = (location: SettingsLocation, enabled: boolean) => {
  location.alertsOnShiftEnabled = enabled
  void saveNotificationOptions(location, enabled)
}

// Enable or disable responsible/support alerts for selected 06:00 operational weekdays.
const updateSupportAlerts = (location: SettingsLocation, enabled: boolean) => {
  location.supportAlertEnabled = enabled
  void saveNotificationOptions(location, enabled)
}

// Toggle one support weekday inside the dropdown-like multi-select and persist the change.
const toggleSupportDay = (location: SettingsLocation, day: string, checked: boolean) => {
  location.supportDays = checked
    ? [...new Set([...location.supportDays, day])]
    : location.supportDays.filter(value => value !== day)
  void saveNotificationOptions(location)
}

// Format selected responsible/support weekdays compactly in the closed dropdown.
const formatSupportDays = (location: SettingsLocation) => supportWeekdays
  .filter(day => location.supportDays.includes(day.value))
  .map(day => day.label.slice(0, 3))
  .join(', ') || 'Aucun jour'

// Send one Web Push notification to verify the current account devices.
const testPush = async () => {
  testingPush.value = true
  error.value = ''
  message.value = ''

  try {
    await sendTestPushWithRepair()
    message.value = 'Notification de test envoyée.'
  } catch (caughtError) {
    error.value = getApiErrorMessage(caughtError, 'Impossible d’envoyer la notification de test')
  } finally {
    testingPush.value = false
  }
}

// Toggle one field, preserve at least one visible value and persist immediately.
const toggleField = (field: PlanningField, checked: boolean) => {
  if (checked && !selectedFields.value.includes(field)) {
    selectedFields.value.push(field)
  } else if (!checked) {
    if (selectedFields.value.length === 1) {
      error.value = getValidationErrorMessage('Garde au moins un champ visible dans le planning')
      return
    }

    selectedFields.value = selectedFields.value.filter(value => value !== field)
  }

  void savePlanningPreferences()
}

// Hide the dense table choice on tablet/mobile and persist Timeline when the viewport becomes too small.
const handlePlanningViewportResize = () => {
  const available = isPlanningTableViewAvailable(window.innerWidth)

  if (available === tableViewAvailable.value) return
  tableViewAvailable.value = available

  if (!available && selectedView.value === 'table') {
    selectedView.value = 'timeline'
    void savePlanningPreferences(false)
  }
}

// Refresh the mounted Settings view when an administrator changes the shared establishment catalog.
const handleLocationsChanged = () => {
  void loadSettings(true)
}

// Apply affiliation changes coming from Plannings immediately if Settings is already mounted.
const handleAffiliationChanged = (event: Event) => {
  const detail = (event as CustomEvent<{
    locationId?: number
    verifiedAt?: string | null
    selectedGmId?: string | null
    gmName?: string | null
    hasStoredCredentials?: boolean
  }>).detail
  const location = settings.value?.locations.find(candidate => candidate.id === detail?.locationId)

  if (!location || !detail) {
    return
  }

  if ('verifiedAt' in detail) location.verifiedAt = detail.verifiedAt ?? null
  if ('selectedGmId' in detail) location.selectedGmId = detail.selectedGmId ?? null
  if ('hasStoredCredentials' in detail) location.hasStoredCredentials = Boolean(detail.hasStoredCredentials)
  if (detail.selectedGmId && detail.gmName && !location.gms.some(gm => gm.externalId === detail.selectedGmId)) {
    location.gms.push({ externalId: detail.selectedGmId, name: detail.gmName })
  }
  ensureCredentialDraft(location).saveCredentials = location.hasStoredCredentials
}

// Keep hidden Settings state aligned with quick filters changed from the always-mounted Planning view.
const handlePlanningPreferencesChanged = (event: Event) => {
  const detail = (event as CustomEvent<{
    view?: PlanningViewMode
    fields?: PlanningField[]
    dayStartHour?: 0 | 6
    reservedOnly?: boolean
    hidePast?: boolean
  }>).detail

  if (!detail) return
  if (detail.view) selectedView.value = detail.view
  if (Array.isArray(detail.fields)) selectedFields.value = [...detail.fields]
  if (detail.dayStartHour === 0 || detail.dayStartHour === 6) dayStartHour.value = detail.dayStartHour
  if (typeof detail.reservedOnly === 'boolean') reservedOnly.value = detail.reservedOnly
  if (typeof detail.hidePast === 'boolean') hidePast.value = detail.hidePast
}

// Reload every user-scoped setting after administrator impersonation enters or leaves another account.
const handleUserContextChanged = () => {
  settings.value = null
  openLocationIds.value = new Set()

  for (const key of Object.keys(credentialDrafts)) {
    delete credentialDrafts[key]
  }

  void loadSettings(false)
}

// Restore the selected settings tab and its modal on direct links or browser history changes.
const handleSettingsRouteChanged = (event?: Event) => {
  const route = (event as CustomEvent<AppRoute> | undefined)?.detail || getCurrentAppRoute()
  if (route.appTab !== 'settings') {
    notificationGuideOpen.value = false
    return
  }

  activeTab.value = route.settingsTab
  if (route.modal === 'notification-guide') {
    if (!notificationGuideOpen.value && !notificationGuideLoading.value) void openNotificationGuide(false)
  } else {
    notificationGuideOpen.value = false
  }
}

onMounted(() => {
  window.addEventListener('resize', handlePlanningViewportResize)
  window.addEventListener('4gms-locations-changed', handleLocationsChanged)
  window.addEventListener('4gms-affiliation-changed', handleAffiliationChanged)
  window.addEventListener('4gms-planning-preferences-changed', handlePlanningPreferencesChanged)
  window.addEventListener('4gms-user-context-changed', handleUserContextChanged)
  window.addEventListener(APP_ROUTE_CHANGED_EVENT, handleSettingsRouteChanged)
  handleSettingsRouteChanged()
  void loadSettings(false)
})

onUnmounted(() => {
  window.removeEventListener('resize', handlePlanningViewportResize)
  window.removeEventListener('4gms-locations-changed', handleLocationsChanged)
  window.removeEventListener('4gms-affiliation-changed', handleAffiliationChanged)
  window.removeEventListener('4gms-planning-preferences-changed', handlePlanningPreferencesChanged)
  window.removeEventListener('4gms-user-context-changed', handleUserContextChanged)
  window.removeEventListener(APP_ROUTE_CHANGED_EVENT, handleSettingsRouteChanged)
})
</script>

<template>
  <section class="page-section">
    <header class="page-heading">
      <div>
        <p class="eyebrow">Mon espace</p>
        <h1>Paramètres</h1>
      </div>
    </header>

    <AppAlert v-if="error" type="error" :message="error" />
    <AppAlert v-if="message" type="success" :message="message" />

    <div class="settings-tabs" role="tablist" aria-label="Sections des paramètres">
      <button type="button" :class="{ active: activeTab === 'planning' }" @click="selectSettingsTab('planning')">📅 Vue du planning</button>
      <button type="button" :class="{ active: activeTab === 'notifications' }" @click="selectSettingsTab('notifications')">🔔 Notifications</button>
      <button type="button" :class="{ active: activeTab === 'preferences' }" @click="selectSettingsTab('preferences')">🎨 Préférences</button>
      <button type="button" :class="{ active: activeTab === 'locations' }" @click="selectSettingsTab('locations')">🏢 Établissements</button>
      <button type="button" :class="{ active: activeTab === 'features' }" @click="selectSettingsTab('features')">📖 Fonctionnalités</button>
    </div>

    <div v-if="activeTab === 'notifications'" class="notification-help-row">
      <div class="notification-help-copy">
        <BellRing :size="18" />
        <span v-if="pwaInstalled && anyNotificationEnabled">Pour recevoir les notifications même quand 4GMs est fermé, vérifie aussi les autorisations système et les restrictions de batterie.</span>
        <span v-else>Besoin d’aide pour recevoir correctement les notifications sur cet appareil ?</span>
      </div>
      <div class="notification-help-actions">
        <button class="button button-secondary button-small" type="button" @click="openNotificationGuide()">
          <Info :size="16" />
          Bien recevoir les notifications
        </button>
        <button class="button button-secondary button-small" type="button" :disabled="testingPush" @click="testPush">
          {{ testingPush ? 'Envoi…' : 'Tester les notifications' }}
        </button>
      </div>
    </div>

    <div v-if="loading" class="panel muted">Chargement…</div>

    <template v-else-if="settings">
      <article v-show="activeTab === 'locations'" class="panel settings-panel">
        <section class="settings-account-password" aria-labelledby="settings-account-password-title">
          <div>
            <p class="eyebrow">Sécurité du compte</p>
            <h2 id="settings-account-password-title">🔐 Mot de passe 4GMs</h2>
            <p class="muted compact">La modification conserve cette session et déconnecte les autres appareils.</p>
          </div>

          <div class="settings-account-password-fields">
            <PasswordField
              id="settings-current-password"
              v-model="accountPasswordDraft.currentPassword"
              label="Mot de passe actuel"
              autocomplete="current-password"
            />
            <PasswordField
              id="settings-new-password"
              v-model="accountPasswordDraft.newPassword"
              label="Nouveau mot de passe"
              autocomplete="new-password"
            />
            <PasswordField
              id="settings-new-password-confirmation"
              v-model="accountPasswordDraft.confirmation"
              label="Confirmer le nouveau mot de passe"
              autocomplete="new-password"
            />
          </div>

          <div class="button-row settings-account-password-action">
            <button
              class="button button-primary"
              type="button"
              :disabled="savingAccountPassword || !accountPasswordDraft.currentPassword || !accountPasswordDraft.newPassword || !accountPasswordDraft.confirmation"
              @click="changeAccountPassword"
            >
              <KeyRound :size="16" />
              {{ savingAccountPassword ? 'Modification…' : 'Modifier mon mot de passe' }}
            </button>
          </div>
        </section>

        <hr class="themed-section-divider">

        <div>
          <p class="eyebrow">Mes établissements</p>
          <h2>🪪 Identité et accès personnel</h2>
        </div>

        <div v-if="settings.locations.length === 0" class="empty-state compact-empty">Aucun établissement configuré.</div>

        <div v-else class="settings-location-list compact-location-list">
          <section v-for="location in settings.locations" :key="location.id" class="settings-location-card collapsible-location-card" :class="{ 'settings-location-card-open': openLocationIds.has(location.id) }">
            <div class="settings-location-summary">
              <button class="settings-location-summary-main" type="button" @click="toggleLocation(location.id)">
                <span class="settings-location-summary-title"><strong>{{ location.label }}</strong></span>
                <ChevronDown class="location-chevron" :class="{ open: openLocationIds.has(location.id) }" :size="18" />
              </button>
              <span v-if="settings.locations.length >= 2" class="settings-location-order-actions" aria-label="Ordre de l’établissement">
                <button class="icon-button" type="button" aria-label="Monter" :disabled="settings.locations[0]?.id === location.id" @click="moveLocation(location.id, -1)"><ArrowUp :size="16" /></button>
                <button class="icon-button" type="button" aria-label="Descendre" :disabled="settings.locations[settings.locations.length - 1]?.id === location.id" @click="moveLocation(location.id, 1)"><ArrowDown :size="16" /></button>
              </span>
            </div>

            <div v-if="openLocationIds.has(location.id)" class="settings-location-body">
              <p v-if="!location.verifiedAt" class="settings-prerequisite-warning">
                Connecte-toi d’abord au planning de cet établissement pour charger ton identité GM. Tu peux aussi vérifier ton accès ici avec tes identifiants personnels.
              </p>

              <label class="field">
                <span>Mon identité 4escape</span>
                <CompactSearchSelector
                  :model-value="location.selectedGmId || ''"
                  :options="location.gms.map(gm => ({ value: gm.externalId, label: gm.name }))"
                  badge="GM"
                  placeholder="Sélectionner ton nom"
                  :disabled="busyLocationId === location.id || !location.verifiedAt || location.gms.length === 0"
                  @update:model-value="updateIdentity(location, Array.isArray($event) ? $event[0] || '' : $event)"
                />
              </label>

              <hr class="themed-section-divider compact-section-divider">

              <div class="personal-credential-settings">
                <div class="credential-settings-form">
                  <label class="field">
                    <span>Identifiant 4escape</span>
                    <input v-model="ensureCredentialDraft(location).username" type="text" autocomplete="username">
                  </label>
                  <PasswordField
                    :id="`settings-4escape-password-${location.id}`"
                    v-model="ensureCredentialDraft(location).password"
                    label="Mot de passe 4escape"
                    autocomplete="current-password"
                  />
                </div>

                <label class="save-credentials-choice compact-save-choice">
                  <input v-model="ensureCredentialDraft(location).saveCredentials" type="checkbox">
                  <span>
                    <strong>Sauvegarder mes identifiants</strong>
                    <small>{{ location.hasStoredCredentials ? 'Des identifiants sont actuellement enregistrés pour cet établissement.' : 'Aucun identifiant personnel n’est actuellement conservé.' }}</small>
                  </span>
                </label>

                <div class="section-title-with-icon">
                  <KeyRound :size="18" />
                  <strong>🔐 Accès personnel 4escape</strong>
                </div>

                <div class="credential-disclosure">
                  <p>La sauvegarde des identifiants sert uniquement aux actions plus poussées que <strong>toi seul</strong> décides de lancer depuis 4GMs, par exemple ouvrir le détail d’une réservation avec ton propre accès 4escape.</p>
                  <p>Si tu préfères, va sur 4escape et crée un mot de passe dédié que tu n’emploies nulle part ailleurs avant de le renseigner ici.</p>
                </div>

                <button
                  class="button button-secondary"
                  type="button"
                  :disabled="busyLocationId === location.id"
                  @click="verifyAndSavePersonalAccess(location)"
                >
                  <Save :size="16" />
                  {{ busyLocationId === location.id ? 'Vérification…' : 'Vérifier et enregistrer ce choix' }}
                </button>
              </div>
            </div>
          </section>
        </div>
      </article>

      <article v-show="activeTab === 'notifications'" class="panel settings-panel">
        <div class="panel-heading">
          <div>
            <p class="eyebrow">Notifications</p>
            <h2>🔔 Notifications et alertes</h2>
            <p class="muted compact">Chaque escape possède ses préférences de réservation et d’alertes.</p>
          </div>
        </div>
        <p v-if="!pushSecureContext" class="push-secure-context-warning">Les notifications Web Push sont bloquées par le navigateur sur une adresse réseau en HTTP. Ouvre 4GMs en HTTPS pour pouvoir autoriser et tester les notifications sur mobile.</p>

        <div class="notification-location-list notification-settings-list">
          <details
            v-for="location in settings.locations"
            :key="location.id"
            class="notification-settings-card"
            :class="{ 'notification-settings-card-single': settings.locations.length === 1 }"
            :open="settings.locations.length === 1 || openNotificationLocationId === location.id"
            @toggle="toggleNotificationLocation(location.id, $event)"
          >
            <summary class="notification-settings-location-title" @click="keepSingleNotificationLocationOpen">
              <span>
                <strong>{{ location.label }}</strong>
                <small v-if="!location.verifiedAt">Vérifie d’abord ton affiliation 4escape.</small>
                <small v-else-if="!location.selectedGmId">Sélectionne d’abord ton identité GM.</small>
              </span>
              <ChevronDown v-if="settings.locations.length > 1" :size="19" aria-hidden="true" />
            </summary>

            <div class="notification-detail-options">
              <label class="toggle-row notification-detail-row">
                <span>
                  <strong>Réservations de mes créneaux</strong>
                  <small>Reçois une notification à chaque changement de statut d’une réservation sur un créneau qui te concerne.</small>
                </span>
                <input
                  type="checkbox"
                  :checked="location.notificationsEnabled"
                  :disabled="busyLocationId === location.id || !location.selectedGmId || !location.verifiedAt"
                  @change="updateNotifications(location, ($event.target as HTMLInputElement).checked)"
                >
              </label>

              <div class="reservation-notification-options" :class="{ disabled: !location.notificationsEnabled }">
                <label class="reservation-notification-option">
                  <span><strong>Réservée</strong><small>Non réservé → Paiement incomplet/Réservé, ou En cours → Réservé.</small></span>
                  <input
                    type="checkbox"
                    :checked="location.reservationBookedEnabled"
                    :disabled="!location.notificationsEnabled || busyLocationId === location.id || !location.selectedGmId || !location.verifiedAt"
                    @change="updateReservationNotification(location, 'reservationBookedEnabled', ($event.target as HTMLInputElement).checked)"
                  >
                </label>
                <label class="reservation-notification-option">
                  <span><strong>Annulation</strong><small>Retour à Non réservé, désattribution ou disparition du planning.</small></span>
                  <input
                    type="checkbox"
                    :checked="location.reservationCancellationEnabled"
                    :disabled="!location.notificationsEnabled || busyLocationId === location.id || !location.selectedGmId || !location.verifiedAt"
                    @change="updateReservationNotification(location, 'reservationCancellationEnabled', ($event.target as HTMLInputElement).checked)"
                  >
                </label>
                <label class="reservation-notification-option">
                  <span><strong>Anonymous</strong><small>Non réservé → En cours, avec client ANONYMOUS, zéro joueur ou zéro euro payé.</small></span>
                  <input
                    type="checkbox"
                    :checked="location.reservationAnonymousEnabled"
                    :disabled="!location.notificationsEnabled || busyLocationId === location.id || !location.selectedGmId || !location.verifiedAt"
                    @change="updateReservationNotification(location, 'reservationAnonymousEnabled', ($event.target as HTMLInputElement).checked)"
                  >
                </label>
                <label class="reservation-notification-option">
                  <span><strong>Non finalisée</strong><small>Une réservation Anonymous repasse à Non réservé.</small></span>
                  <input
                    type="checkbox"
                    :checked="location.reservationUnfinalizedEnabled"
                    :disabled="!location.notificationsEnabled || busyLocationId === location.id || !location.selectedGmId || !location.verifiedAt"
                    @change="updateReservationNotification(location, 'reservationUnfinalizedEnabled', ($event.target as HTMLInputElement).checked)"
                  >
                </label>
                <label class="reservation-notification-option">
                  <span><strong>Créneau fermé/ouvert</strong><small>Un créneau qui t’est attribué est fermé ou rouvert.</small></span>
                  <input
                    type="checkbox"
                    :checked="location.reservationClosureEnabled"
                    :disabled="!location.notificationsEnabled || busyLocationId === location.id || !location.selectedGmId || !location.verifiedAt"
                    @change="updateReservationNotification(location, 'reservationClosureEnabled', ($event.target as HTMLInputElement).checked)"
                  >
                </label>
              </div>

              <section class="session-reminders-settings" :aria-labelledby="`session-reminders-title-${location.id}`">
                <div>
                  <strong :id="`session-reminders-title-${location.id}`">Rappels de session</strong>
                  <small>Ajoute jusqu’à trois délais par catégorie. Chaque délai respecte les règles anti-spam de la catégorie.</small>
                </div>

                <div v-for="section in sessionReminderSections" :key="section.target" class="session-reminder-section">
                  <div class="session-reminder-section-heading">
                    <span>
                      <strong>{{ section.title }}</strong>
                      <small>{{ section.description }}</small>
                    </span>
                    <button
                      class="session-reminder-add-button"
                      type="button"
                      :disabled="getSessionReminders(location, section.target).length >= 3 || busyLocationId === location.id || !location.selectedGmId || !location.verifiedAt"
                      :aria-label="`Ajouter un rappel ${section.title.toLocaleLowerCase('fr')}`"
                      :title="getSessionReminders(location, section.target).length >= 3 ? 'Maximum de 3 rappels atteint' : 'Ajouter un rappel'"
                      @click="addSessionReminder(location, section.target)"
                    >
                      <Plus :size="18" />
                    </button>
                  </div>

                  <p v-if="getSessionReminders(location, section.target).length === 0" class="muted compact session-reminder-empty">Aucun rappel configuré.</p>
                  <div v-else class="session-reminder-list">
                    <div v-for="entry in getSessionReminders(location, section.target)" :key="`${entry.reminder.target}-${entry.index}`" class="session-reminder-row">
                      <label :for="`session-reminder-${location.id}-${section.target}-${entry.index}`">Me prévenir avant (HH:mm)</label>
                      <input
                        :id="`session-reminder-${location.id}-${section.target}-${entry.index}`"
                        type="time"
                        min="00:01"
                        max="23:59"
                        step="60"
                        :value="formatSessionReminderLeadTime(entry.reminder.leadMinutes)"
                        :disabled="busyLocationId === location.id || !location.selectedGmId || !location.verifiedAt"
                        :aria-label="`Délai du rappel ${section.title.toLocaleLowerCase('fr')} au format heures et minutes`"
                        @change="updateSessionReminderLead(location, entry.reminder, $event)"
                      >
                      <button
                        class="session-reminder-remove-button"
                        type="button"
                        :disabled="busyLocationId === location.id"
                        :aria-label="`Supprimer ce rappel ${section.title.toLocaleLowerCase('fr')}`"
                        title="Supprimer ce rappel"
                        @click.prevent="removeSessionReminder(location, entry.index)"
                      >
                        <Trash2 :size="17" />
                      </button>
                    </div>
                  </div>
                </div>
              </section>

              <label class="toggle-row notification-detail-row">
                <span>
                  <strong>Notification des alertes de la part d’autres GMs</strong>
                  <small>(Non obligatoire mais fortement conseillé pour aider) Tu reçois les alertes des autres GMs si tu es sur le planning de cette journée (partie réservée ou non), de 1 h avant ta première game à 1 h après ta dernière. Les trous entre deux games d'une même journée sont aussi concernés.</small>
                </span>
                <input
                  type="checkbox"
                  :checked="location.alertsOnShiftEnabled"
                  :disabled="busyLocationId === location.id || !location.selectedGmId || !location.verifiedAt"
                  @change="updateShiftAlerts(location, ($event.target as HTMLInputElement).checked)"
                >
              </label>

              <label class="toggle-row notification-detail-row">
                <span>
                  <strong>Notification car je suis responsable ou de soutien</strong>
                  <small>Reçois aussi les alertes les jours choisis, même sans être sur le planning.</small>
                </span>
                <input
                  type="checkbox"
                  :checked="location.supportAlertEnabled"
                  :disabled="busyLocationId === location.id || !location.selectedGmId || !location.verifiedAt"
                  @change="updateSupportAlerts(location, ($event.target as HTMLInputElement).checked)"
                >
              </label>

              <details class="support-days-dropdown" :class="{ disabled: !location.supportAlertEnabled }">
                <summary>Jours de soutien : {{ formatSupportDays(location) }}</summary>
                <div class="support-days-options">
                  <label v-for="day in supportWeekdays" :key="day.value">
                    <input
                      type="checkbox"
                      :checked="location.supportDays.includes(day.value)"
                      :disabled="!location.supportAlertEnabled || busyLocationId === location.id"
                      @change="toggleSupportDay(location, day.value, ($event.target as HTMLInputElement).checked)"
                    >
                    <span>{{ day.label }}</span>
                  </label>
                </div>
              </details>
            </div>
          </details>
        </div>
      </article>

      <article v-show="activeTab === 'planning'" class="panel settings-panel">
        <div>
          <p class="eyebrow">Affichage</p>
          <h2>🗓️ Vue du planning</h2>
          <p class="muted">Le changement est enregistré et appliqué immédiatement à l’onglet Plannings.</p>
        </div>

        <div class="view-choice-grid" :class="{ 'view-choice-grid-two': !tableViewAvailable }">
          <button
            v-for="view in availablePlanningViews"
            :key="view.value"
            class="view-choice"
            :class="{ 'view-choice-active': selectedView === view.value }"
            type="button"
            @click="selectPlanningView(view.value)"
          >
            <div class="view-preview" :class="`view-preview-${view.value}`" aria-hidden="true">
              <template v-if="view.value === 'cards'"><span></span><span></span></template>
              <template v-else-if="view.value === 'table'"><i></i><i></i><i></i><i></i><i></i><i></i></template>
              <template v-else><b></b><span></span><b></b><span></span><b></b></template>
            </div>
            <strong>{{ view.label }}</strong>
            <small>{{ view.description }}</small>
          </button>
        </div>
      </article>

      <hr v-show="activeTab === 'planning'" class="themed-section-divider">

      <article v-show="activeTab === 'planning'" class="panel settings-panel planning-fields-panel">
        <div>
          <p class="eyebrow">Affichage</p>
          <h2>🧾 Champs affichés</h2>
          <p class="muted">La date, l’heure de début et la salle sont toujours affichées. Les options ci-dessous ajoutent les informations complémentaires.</p>
        </div>

        <section class="planning-summary-fields" aria-labelledby="planning-summary-fields-title">
          <strong id="planning-summary-fields-title">Résumé de la journée</strong>
          <div class="field-checkbox-grid planning-summary-field-grid">
            <label v-for="field in PLANNING_SUMMARY_FIELD_OPTIONS" :key="field.value" class="check-card">
              <input
                type="checkbox"
                :checked="selectedFieldSet.has(field.value)"
                @change="toggleField(field.value, ($event.target as HTMLInputElement).checked)"
              >
              <span>{{ field.label }}</span>
            </label>
          </div>
        </section>

        <div class="field-checkbox-grid planning-session-field-grid">
          <label v-for="field in PLANNING_FIELD_OPTIONS" :key="field.value" class="check-card">
            <input
              type="checkbox"
              :checked="selectedFieldSet.has(field.value)"
              @change="toggleField(field.value, ($event.target as HTMLInputElement).checked)"
            >
            <span>{{ field.label }}</span>
          </label>
        </div>

      </article>

      <article v-show="activeTab === 'preferences'" class="panel settings-panel">
        <div>
          <p class="eyebrow">Préférences</p>
          <h2>🎨 Thème et journée de Game Master</h2>
        </div>

        <div class="preference-section">
          <div class="section-title-with-icon">
            <Palette :size="18" />
            <strong>🎨 Couleur principale</strong>
          </div>
          <div class="theme-color-grid">
            <button
              v-for="option in THEME_PRIMARY_OPTIONS"
              :key="option.value"
              class="theme-color-choice"
              :class="[`theme-color-${option.value}`, { active: primaryColor === option.value }]"
              type="button"
              @click="changePrimaryColor(option.value)"
            >
              <span class="theme-color-swatch"></span>
              {{ option.label }}
              <CheckCircle2 v-if="primaryColor === option.value" :size="16" />
            </button>
          </div>
        </div>

        <hr class="themed-section-divider">

        <div class="preference-section">
          <div class="section-title-with-icon">
            <Palette :size="18" />
            <strong>🌓 Fond de l’application</strong>
          </div>
          <p class="muted compact">Choisis entre un fond noir, un gris plus clair ou un thème blanc.</p>
          <div class="theme-background-grid">
            <button
              v-for="option in THEME_BACKGROUND_OPTIONS"
              :key="option.value"
              class="theme-background-choice"
              :class="[`theme-background-${option.value}`, { active: backgroundTheme === option.value }]"
              type="button"
              @click="changeBackgroundTheme(option.value)"
            >
              <span class="theme-background-swatch"></span>
              {{ option.label }}
              <CheckCircle2 v-if="backgroundTheme === option.value" :size="16" />
            </button>
          </div>
        </div>

        <hr class="themed-section-divider">

        <div class="planning-day-boundary-setting">
          <label class="field">
            <span>🕕 Début d’une journée de Game Master</span>
            <CompactSearchSelector
              :model-value="String(dayStartHour)"
              :options="[
                { value: '6', label: '06:00 — les parties de 00:00 à 05:59 restent sur la veille' },
                { value: '0', label: '00:00 — journée civile classique' }
              ]"
              badge="Jour"
              placeholder="Choisir le début de journée"
              @update:model-value="changeDayStartHour(Array.isArray($event) ? $event[0] || '6' : $event)"
            />
            <small>Ce réglage concerne uniquement l’affichage des plannings. Les Stats utilisent toujours des journées civiles de 00:00 à 23:59.</small>
          </label>
        </div>

        <p v-if="savingPlanning" class="planning-autosave-status muted">Enregistrement…</p>
      </article>

      <article v-show="activeTab === 'features'" class="panel settings-panel feature-reference-panel">
        <div class="feature-reference-heading">
          <div>
            <p class="eyebrow">Guide intégré</p>
            <h2><BookOpen :size="22" /> Fonctionnalités de 4GMs</h2>
            <p class="muted compact">Retrouve rapidement ce que fait l’application et où agir.</p>
          </div>
          <label class="feature-search-field">
            <span class="sr-only">Rechercher une fonctionnalité</span>
            <Search :size="18" aria-hidden="true" />
            <input v-model="featureSearch" type="search" placeholder="Rechercher une fonctionnalité…" autocomplete="off">
          </label>
        </div>

        <p v-if="featureSearchActive" class="feature-search-count" role="status">
          {{ featureSearchResult.count }} résultat{{ featureSearchResult.count > 1 ? 's' : '' }}
        </p>

        <p v-if="featureSearchActive && featureSearchResult.count === 0" class="empty-state feature-search-empty">
          Aucune fonctionnalité ne correspond à cette recherche.
        </p>

        <div v-else class="feature-category-list">
          <details
            v-for="category in featureSearchResult.categories"
            :key="category.id"
            class="feature-category"
            :open="featureSearchActive"
            @toggle="keepFeatureSearchDetailsOpen"
          >
            <summary>
              <span>
                <strong>
                  <template v-for="(segment, index) in getFeatureHighlightSegments(category.title, featureSearch)" :key="index">
                    <strong v-if="segment.match" class="feature-search-match">{{ segment.text }}</strong><template v-else>{{ segment.text }}</template>
                  </template>
                </strong>
                <small>
                  <template v-for="(segment, index) in getFeatureHighlightSegments(category.description, featureSearch)" :key="index">
                    <strong v-if="segment.match" class="feature-search-match">{{ segment.text }}</strong><template v-else>{{ segment.text }}</template>
                  </template>
                </small>
              </span>
              <ChevronDown :size="19" aria-hidden="true" />
            </summary>

            <div class="feature-section-list">
              <details
                v-for="featureSection in category.sections"
                :key="featureSection.id"
                class="feature-section"
                :open="featureSearchActive"
                @toggle="keepFeatureSearchDetailsOpen"
              >
                <summary>
                  <span>
                    <strong>
                      <template v-for="(segment, index) in getFeatureHighlightSegments(featureSection.title, featureSearch)" :key="index">
                        <strong v-if="segment.match" class="feature-search-match">{{ segment.text }}</strong><template v-else>{{ segment.text }}</template>
                      </template>
                    </strong>
                    <small>
                      <template v-for="(segment, index) in getFeatureHighlightSegments(featureSection.description, featureSearch)" :key="index">
                        <strong v-if="segment.match" class="feature-search-match">{{ segment.text }}</strong><template v-else>{{ segment.text }}</template>
                      </template>
                    </small>
                  </span>
                  <ChevronDown :size="17" aria-hidden="true" />
                </summary>

                <ul class="feature-item-list">
                  <li v-for="item in featureSection.items" :key="item.title">
                    <strong>
                      <template v-for="(segment, index) in getFeatureHighlightSegments(item.title, featureSearch)" :key="index">
                        <strong v-if="segment.match" class="feature-search-match">{{ segment.text }}</strong><template v-else>{{ segment.text }}</template>
                      </template>
                    </strong>
                    <span>
                      <template v-for="(segment, index) in getFeatureHighlightSegments(item.description, featureSearch)" :key="index">
                        <strong v-if="segment.match" class="feature-search-match">{{ segment.text }}</strong><template v-else>{{ segment.text }}</template>
                      </template>
                    </span>
                  </li>
                </ul>
              </details>
            </div>
          </details>
        </div>
      </article>
    </template>

    <div v-if="notificationGuideOpen" class="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="notification-guide-title" @click.self="closeNotificationGuide">
      <article class="modal-card notification-guide-modal">
        <div class="modal-heading">
          <div>
            <p class="eyebrow">Notifications en arrière-plan</p>
            <h2 id="notification-guide-title">Bien recevoir les notifications</h2>
          </div>
          <button class="icon-button" type="button" aria-label="Fermer" @click="closeNotificationGuide"><X :size="20" /></button>
        </div>

        <p class="muted">4GMs utilise un service qui peut recevoir une notification même lorsque l’application est fermée. Attention à bien autoriser l'application à tourner en arrière plan sur mobile !</p>
        <AppAlert v-if="!pwaInstalled" type="warning">Pour la meilleure fiabilité sur mobile, installe d’abord 4GMs comme application depuis la page de connexion.</AppAlert>
        <label v-if="isAdmin" class="field notification-guide-device-selector">
          <span>Aperçu administrateur pour</span>
          <CompactSearchSelector
            :model-value="notificationGuideDevice"
            :options="NOTIFICATION_GUIDE_DEVICE_OPTIONS.map(device => ({ value: device.value, label: device.label }))"
            badge="Appareil"
            placeholder="Choisir un appareil"
            @update:model-value="onNotificationGuideDeviceChange"
          />
        </label>

        <p v-if="notificationGuideLoading" class="muted">Chargement des instructions…</p>

        <template v-else-if="notificationGuide">
          <p class="notification-guide-device"><strong>{{ isAdmin ? 'Appareil affiché :' : 'Appareil détecté :' }}</strong> {{ notificationGuide.deviceLabel }}</p>
          <ol class="notification-guide-steps">
            <li v-for="step in notificationGuide.steps" :key="step">{{ step }}</li>
          </ol>
        </template>

        <p class="notification-guide-disable-note">Si tu ne veux plus recevoir de notifications, décoche simplement les catégories concernées dans 4GMs.</p>
        <div class="button-row">
          <button class="button button-secondary" type="button" :disabled="testingPush" @click="testPush">{{ testingPush ? 'Envoi…' : 'Tester les notifications' }}</button>
          <button class="button button-primary" type="button" @click="closeNotificationGuide">Compris</button>
        </div>
      </article>
    </div>
  </section>
</template>
