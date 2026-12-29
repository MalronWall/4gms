<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { BellRing, ChevronDown, CircleCheck, ClipboardCheck, Copy, Eye, EyeOff, Info, RefreshCw, RotateCcw, Save, Send, Share2, Smartphone, X } from 'lucide-vue-next'
import { apiRequest, getApiErrorMessage, getValidationErrorMessage } from '../api'
import { pendingBackgroundTasks, submitBackgroundTask } from '../backgroundTasks'
import ContainerRestartModal from '../components/ContainerRestartModal.vue'
import PlanningSyncHistory from '../components/PlanningSyncHistory.vue'
import AppAlert from '../components/AppAlert.vue'
import CompactSearchSelector from '../components/CompactSearchSelector.vue'
import PasswordField from '../components/PasswordField.vue'
import RegistrationCodeField from '../components/RegistrationCodeField.vue'
import { prepareEmailPreviewHtml, resolveEmailPreviewFrameHeight } from '../emailPreview'
import { buildInvitationUrl } from '../invitation'
import { NOTIFICATION_TEMPLATE_VARIABLES } from '../../backend/lib/notificationTemplate'
import { renderNotificationTemplateText } from '../notificationTemplate'
import { APP_ROUTE_CHANGED_EVENT, closeRouteModal, getAdminTabPath, getCurrentAppRoute, navigateTo, openRouteModal, type AdminTab, type AppRoute } from '../navigation'
import { generateRegistrationCode as createRegistrationCode } from '../registrationCode'
import { readLastPlanningLocationId } from '../planningStorage'
import type {
  AdminExternalApiResponse,
  AdminEmailConfiguration,
  AdminEmailConfigurationResponse,
  AdminEmailDeliverySettings,
  AdminEmailTemplate,
  AdminLocation,
  AdminOtherSyncSetting,
  AdminOtherSyncUnit,
  AdminOtherSyncWeekday,
  AdminNotificationHistoryDevice,
  AdminNotificationHistoryEntry,
  AdminUser,
  AdminUserLocation,
  AppLogEntry,
  AppLogLevel,
  AppSettingsResponse,
  LogRetentionUnit,
  NotificationHistoryDirection,
  NotificationHistoryStatus,
  NotificationTemplate,
  NotificationTemplates,
  Premise,
  FeedbackEntry,
  FeedbackStatus
} from '../types'

interface ConnectionTestResponse {
  premises: Premise[]
  premiseCount: number
  gmCount: number
}


interface NotificationTestResult {
  success: boolean
  outcome: 'accepted' | 'partial' | 'failed'
  recipient: { id: number; email: string }
  delivery: {
    registeredDevices: number
    acceptedDevices: number
    failedDevices: number
    devices: Array<{
      label: string
      status: 'accepted' | 'expired' | 'failed'
      statusCode: number | null
      message: string | null
    }>
  }
  failureReasons: string[]
  possibleDisplayCauses: string[]
  confirmationLimit: string
}

interface UserDraft {
  isAdmin: boolean
  affiliations: Record<string, boolean>
  profiles: Record<string, string>
  newPassword: string
  passwordConfirmation: string
}

interface AdminEmailDeliveryDraft extends AdminEmailDeliverySettings {
  smtpPassword: string
}

interface ExternalStatsApiResult {
  location: { id: number; label: string }
  gm: { externalId: string; name: string; aliasExternalIds: string[] }
  months: string[]
  totalGames: number
  rooms: Array<{ roomId: string | null; roomName: string; games: number; uniqueRate: number }>
  by_date: Record<string, {
    month: string
    historyReady: boolean
    lastSyncAt: string | null
    totalGames: number
    rooms: Array<{ roomId: string | null; roomName: string; games: number; uniqueRate: number }>
    timestamps: string[]
  }>
  by_room: Record<string, {
    roomId: string | null
    roomName: string
    totalGames: number
    uniqueRate: number
    timestamps: string[]
    sessions: Array<{ start: string; end: string | null; durationMinutes: number | null }>
  }>
  items: Array<{
    id: string
    cacheKey: string
    start: string
    end: string | null
    durationMinutes: number | null
    sourceDate: string
    roomId: string | null
    roomName: string
    uniqueRate: number
    bookingId: string | null
    iconUrls: string[]
  }>
}

const FOUR_ESCAPE_SUFFIX = '.4escape.io'
const NOTIFICATION_TEST_RESULT_STORAGE_KEY = '4gms-admin-notification-test-result'
const NOTIFICATION_RECIPIENTS_STORAGE_KEY = '4gms-admin-notification-recipients'

const activeAdminTab = ref<AdminTab>(getCurrentAppRoute().adminTab)
const locations = ref<AdminLocation[]>([])
const loading = ref(true)
const saving = ref(false)
const testing = ref(false)
const message = ref('')
const error = ref('')
const registrationCodes = reactive<Record<string, string>>({})
const updatingRegistrationLocationId = ref<number | null>(null)
const copiedInvitationLocationId = ref<number | null>(null)
const editingId = ref<number | null>(null)
const customDomain = ref(false)
const detectedPremises = ref<Premise[]>([])
const users = ref<AdminUser[]>([])
const userLocations = ref<AdminUserLocation[]>([])
const loadingUsers = ref(false)
const savingUserId = ref<number | null>(null)
const deletingUserId = ref<number | null>(null)
const submittingPasswordResetEmail = ref(false)
const passwordResetPending = computed(() => submittingPasswordResetEmail.value
  || pendingBackgroundTasks.value.some(task => task.kind === 'password-reset-email'))
const accountPasswordNotice = ref<{ type: 'success' | 'error'; message: string } | null>(null)
const editingUserId = ref<number | null>(null)
const impersonating = ref(false)
const impersonationTarget = ref('')
const accountSearch = ref('')
const accountRoleFilter = ref<'all' | 'admin' | 'user'>('all')
const accountNotificationFilter = ref<'all' | 'enabled' | 'disabled'>('all')
const accountPage = ref(1)
const accountPageSize = ref(10)
const userDrafts = reactive<Record<string, UserDraft>>({})
const externalApi = ref<AdminExternalApiResponse | null>(null)
const loadingExternalApi = ref(false)
const apiKeyVisible = ref(false)
const rerollingApiKey = ref(false)
const apiStatsLocationId = ref<number | null>(null)
const apiStatsGmId = ref('')
const apiStatsMonths = ref<string[]>([])
const executingExternalApi = ref(false)
const externalApiResult = ref<ExternalStatsApiResult | null>(null)
const externalApiError = ref('')
const copiedExternalApiRequest = ref(false)
const logEntries = ref<AppLogEntry[]>([])
const loadingLogs = ref(false)
const savingLogSettings = ref(false)
const logRetentionValue = ref(1)
const logRetentionUnit = ref<LogRetentionUnit>('hours')
const loadingSyncSettings = ref(false)
const otherSyncs = ref<AdminOtherSyncSetting[]>([])
const savingOtherSyncKey = ref<AdminOtherSyncSetting['key'] | null>(null)
const forcingOtherSyncKey = ref<AdminOtherSyncSetting['key'] | null>(null)
const emailConfiguration = ref<AdminEmailConfiguration | null>(null)
const emailDeliveryDraft = ref<AdminEmailDeliveryDraft | null>(null)
const emailTemplateDraft = ref<AdminEmailTemplate | null>(null)
const emailRecipients = ref<Array<{ id: number; email: string; isCurrent: boolean }>>([])
const emailTestRecipientId = ref<number | null>(null)
const loadingEmailConfiguration = ref(false)
const savingEmailConfiguration = ref(false)
const submittingEmailTest = ref(false)
const testingEmailConfiguration = computed(() => submittingEmailTest.value
  || pendingBackgroundTasks.value.some(task => task.kind === 'email-test'))
const testingSmtpConnection = ref(false)
const emailConfigurationNotice = ref<{ type: 'success' | 'error'; message: string } | null>(null)
const smtpConnectionNotice = ref<{ type: 'success' | 'error'; message: string } | null>(null)
const emailPreviewHtml = ref('')
const emailPreviewRendering = ref(false)
const emailPreviewRenderError = ref('')
const emailPreviewFrame = ref<HTMLIFrameElement | null>(null)
const emailPreviewFrameHeight = ref(1)
const otherSyncUnitOptions: Array<{ value: AdminOtherSyncUnit; label: string }> = [
  { value: 'months', label: 'mois' },
  { value: 'weeks', label: 'semaine(s)' },
  { value: 'days', label: 'jour(s)' },
  { value: 'hours', label: 'heure(s)' },
  { value: 'minutes', label: 'minute(s)' },
  { value: 'cron', label: 'CRON' }
]
const otherSyncWeekdayOptions: Array<{ value: AdminOtherSyncWeekday; label: string }> = [
  { value: 'mon', label: 'lundi' },
  { value: 'tue', label: 'mardi' },
  { value: 'wed', label: 'mercredi' },
  { value: 'thu', label: 'jeudi' },
  { value: 'fri', label: 'vendredi' },
  { value: 'sat', label: 'samedi' },
  { value: 'sun', label: 'dimanche' }
]
const savingNotificationTemplates = ref(false)
const testingNotificationTemplateKey = ref<keyof NotificationTemplates | null>(null)
const notificationTestRecipientId = ref<number | null>(null)
const notificationTestResult = ref<NotificationTestResult | null>(null)
const customNotificationUserIds = ref<string[]>([])
const customNotificationTitle = ref('')
const customNotificationBody = ref('')
const sendingCustomNotification = ref(false)
const customNotificationNotice = ref<{ type: 'success' | 'warning' | 'error'; message: string } | null>(null)
const feedbackEntries = ref<FeedbackEntry[]>([])
const routedFeedbackEntry = ref<FeedbackEntry | null>(null)
const feedbackUsers = ref<Array<{ id: number; email: string }>>([])
const loadingFeedback = ref(false)
const feedbackModalId = ref<number | null>(null)
const feedbackEditTitle = ref('')
const feedbackEditMessage = ref('')
const feedbackCreateOpen = ref(false)
const feedbackTitleDraft = ref('')
const feedbackDraft = ref('')
const creatingFeedback = ref(false)
const updatingFeedbackId = ref<number | null>(null)
const feedbackUserId = ref(0)
const feedbackSearch = ref('')
const feedbackStatusFilters = ref<FeedbackStatus[]>(['pending', 'backlog', 'in_progress', 'to_check'])
const feedbackStatusOptions: Array<{ value: FeedbackStatus; label: string; className: string }> = [
  { value: 'pending', label: 'Nouveau', className: 'log-filter-info' },
  { value: 'backlog', label: 'Backlog', className: 'feedback-filter-backlog' },
  { value: 'in_progress', label: 'En cours', className: 'log-filter-warning' },
  { value: 'to_check', label: 'À vérifier', className: 'feedback-filter-to-check' },
  { value: 'resolved', label: 'Traité', className: 'log-filter-ok' }
]
const feedbackSort = ref<'asc' | 'desc'>('desc')
const feedbackPage = ref(1)
const feedbackPageSize = ref(10)
const feedbackTotal = ref(0)
const feedbackTotalPages = ref(1)
const pendingFeedbackCount = ref(0)
const feedbackStatusCounts = ref<Record<FeedbackStatus, number>>({ pending: 0, backlog: 0, to_check: 0, in_progress: 0, resolved: 0 })
let feedbackSearchTimer: number | null = null
const notificationHistoryEntries = ref<AdminNotificationHistoryEntry[]>([])
const notificationHistoryUsers = ref<Array<{ id: number; email: string }>>([])
const loadingNotificationHistory = ref(false)
const notificationHistoryUser = ref('')
const notificationHistorySearch = ref('')
const notificationHistoryDirection = ref<'all' | NotificationHistoryDirection>('all')
const notificationHistoryStatus = ref<'all' | NotificationHistoryStatus>('all')
const notificationHistoryPerUserLimit = ref(10)
const notificationHistoryPage = ref(1)
const notificationHistoryPageSize = ref(20)
const notificationHistoryTotal = ref(0)
const notificationHistoryTotalPages = ref(1)
const notificationHistoryRecipientsEntry = ref<AdminNotificationHistoryEntry | null>(null)
const notificationHistoryUnreadErrors = ref(0)
const retryingNotificationHistoryKey = ref('')
let notificationHistorySearchTimer: number | null = null
const openAdminLocationPanel = ref<string | null>(null)
const openAccountsPanel = ref<string | null>(null)
const openConfigurationPanel = ref<'email' | 'synchronization' | 'notifications' | null>(null)
const openOtherSyncKey = ref<AdminOtherSyncSetting['key'] | null>(null)
const openNotificationTemplateKey = ref<keyof NotificationTemplates | null>(null)
const notificationTemplates = ref<NotificationTemplates | null>(null)
const notificationTemplateMeta = [
  {
    key: 'planningReservation' as const,
    title: 'Changement de statut d’une réservation',
    description: 'Notification envoyée à chaque changement de statut d’un créneau attribué au GM.',
    pathVariables: ['{location_id}', '{cache_key}', '{booking_id}', '{start}', '{end}', '{room_id}', '{salle}'],
    defaultClickPath: '/planning?locationId={location_id}&focus={cache_key}&focusBookingId={booking_id}&focusStart={start}&focusEnd={end}&focusRoomId={room_id}&focusRoomName={salle}'
  },
  {
    key: 'planningClosure' as const,
    title: 'Créneau fermé/ouvert',
    description: 'Notification envoyée lorsqu’un créneau attribué est fermé ou rouvert dans 4escape.',
    pathVariables: ['{location_id}', '{cache_key}', '{booking_id}', '{start}', '{end}', '{room_id}', '{salle}'],
    defaultClickPath: '/planning?locationId={location_id}&focus={cache_key}&focusBookingId={booking_id}&focusStart={start}&focusEnd={end}&focusRoomId={room_id}&focusRoomName={salle}'
  },
  {
    key: 'planningAssignment' as const,
    title: 'Attribution d’une réservation',
    description: 'Notification envoyée lorsqu’une réservation déjà existante est attribuée au GM ou ne lui appartient plus.',
    pathVariables: ['{location_id}', '{cache_key}', '{booking_id}', '{start}', '{end}', '{room_id}', '{salle}'],
    defaultClickPath: '/planning?locationId={location_id}&focus={cache_key}&focusBookingId={booking_id}&focusStart={start}&focusEnd={end}&focusRoomId={room_id}&focusRoomName={salle}'
  },
  {
    key: 'sessionReminder' as const,
    title: 'Rappel de session',
    description: 'Notification envoyée selon chaque délai configuré pour la première astreinte ou le début d’une série de parties réservées.',
    pathVariables: ['{location_id}', '{cache_key}', '{booking_id}', '{start}', '{end}', '{room_id}', '{salle}'],
    defaultClickPath: '/planning?locationId={location_id}&focus={cache_key}&focusBookingId={booking_id}&focusStart={start}&focusEnd={end}&focusRoomId={room_id}&focusRoomName={salle}'
  },
  {
    key: 'gmAlert' as const,
    title: 'Alerte GM',
    description: 'Notification envoyée aux autres GMs éligibles depuis le bouton Alertes.',
    pathVariables: ['{location_id}', '{room_id}'],
    defaultClickPath: '/planning?locationId={location_id}'
  },
  {
    key: 'feedback' as const,
    title: 'Nouveau retour utilisateur',
    description: 'Notification envoyée aux administrateurs lorsqu’un utilisateur envoie un nouveau retour.',
    pathVariables: ['{feedback_id}'],
    defaultClickPath: '/admin/feedback?modal=feedback&feedbackId={feedback_id}'
  }
]
const notificationTestRecipients = computed(() => users.value.filter(candidate => candidate.isCurrent || candidate.profiles.length > 0))
const customNotificationRecipientOptions = computed(() => users.value.map(candidate => ({
  value: String(candidate.id),
  label: `${candidate.email} · ${candidate.pushDevices.length} appareil${candidate.pushDevices.length > 1 ? 's' : ''}`
})))
const selectedApiLocation = computed(() => externalApi.value?.locations.find(location => location.id === apiStatsLocationId.value) ?? null)
const selectedApiGm = computed(() => selectedApiLocation.value?.gms.find(gm => gm.externalId === apiStatsGmId.value) ?? null)
const formatExternalApiMonth = (month: string) => {
  const match = month.match(/^(\d{4})-(\d{2})$/)
  if (!match) return month
  return new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(`${match[1]}-${match[2]}-01T00:00:00.000Z`))
}
const apiLocationOptions = computed(() => (externalApi.value?.locations ?? []).map(location => ({
  value: String(location.id),
  label: location.label
})))
const apiGmOptions = computed(() => (selectedApiLocation.value?.gms ?? []).map(gm => ({
  value: gm.externalId,
  label: gm.name
})))
const apiMonthOptions = computed(() => (selectedApiLocation.value?.months ?? []).map(month => ({
  value: month,
  label: formatExternalApiMonth(month)
})))
const externalStatsExample = {
  location: { id: 1, label: 'The Hostel' },
  gm: { externalId: '666c47cd43dddd4276756c61', name: 'Thibaut Tourte', aliasExternalIds: ['666c47cd43dddd4276756c61'] },
  months: ['2026-08', '2026-09'],
  totalGames: 3,
  rooms: [
    { roomId: 'room-hostel', roomName: 'The Hostel', games: 2, uniqueRate: 25 },
    { roomId: 'room-labo', roomName: 'Le Laboratoire', games: 1, uniqueRate: 30 }
  ],
  by_date: {
    '08-2026': {
      month: '2026-08', historyReady: true, lastSyncAt: '2026-09-01T06:00:00.000Z', totalGames: 1,
      rooms: [{ roomId: 'room-hostel', roomName: 'The Hostel', games: 1, uniqueRate: 25 }],
      timestamps: ['2026-08-31 18:00:00']
    },
    '09-2026': {
      month: '2026-09', historyReady: true, lastSyncAt: '2026-09-04T18:30:00.000Z', totalGames: 2,
      rooms: [
        { roomId: 'room-hostel', roomName: 'The Hostel', games: 1, uniqueRate: 25 },
        { roomId: 'room-labo', roomName: 'Le Laboratoire', games: 1, uniqueRate: 30 }
      ],
      timestamps: ['2026-09-02 14:00:00', '2026-09-03 16:30:00']
    }
  },
  by_room: {
    'room-hostel': {
      roomId: 'room-hostel', roomName: 'The Hostel', totalGames: 2, uniqueRate: 25,
      timestamps: ['2026-08-31 18:00:00', '2026-09-02 14:00:00'],
      sessions: [
        { start: '2026-08-31 18:00:00', end: '2026-08-31 19:10:00', durationMinutes: 70 },
        { start: '2026-09-02 14:00:00', end: '2026-09-02 15:10:00', durationMinutes: 70 }
      ]
    },
    'room-labo': {
      roomId: 'room-labo', roomName: 'Le Laboratoire', totalGames: 1, uniqueRate: 30,
      timestamps: ['2026-09-03 16:30:00'],
      sessions: [{ start: '2026-09-03 16:30:00', end: '2026-09-03 17:30:00', durationMinutes: 60 }]
    }
  },
  items: [
    { id: 'game-1', cacheKey: 'booking:game-1', start: '2026-08-31 18:00:00', end: '2026-08-31 19:10:00', durationMinutes: 70, sourceDate: '2026-08-31', roomId: 'room-hostel', roomName: 'The Hostel', uniqueRate: 25, bookingId: 'booking-1', iconUrls: [] },
    { id: 'game-2', cacheKey: 'booking:game-2', start: '2026-09-02 14:00:00', end: '2026-09-02 15:10:00', durationMinutes: 70, sourceDate: '2026-09-02', roomId: 'room-hostel', roomName: 'The Hostel', uniqueRate: 25, bookingId: 'booking-2', iconUrls: [] },
    { id: 'game-3', cacheKey: 'booking:game-3', start: '2026-09-03 16:30:00', end: '2026-09-03 17:30:00', durationMinutes: 60, sourceDate: '2026-09-03', roomId: 'room-labo', roomName: 'Le Laboratoire', uniqueRate: 30, bookingId: 'booking-3', iconUrls: [] }
  ]
}
const apiStatsRequestPath = computed(() => {
  if (!apiStatsLocationId.value || !apiStatsGmId.value || apiStatsMonths.value.length === 0) return ''

  const query = new URLSearchParams({
    locationId: String(apiStatsLocationId.value),
    gmId: apiStatsGmId.value,
    months: apiStatsMonths.value.join(',')
  })
  return `/api/external/v1/stats?${query.toString()}`
})
const apiStatsRequestPreview = computed(() => apiStatsRequestPath.value
  ? `GET ${apiStatsRequestPath.value}\nAuthorization: Bearer ${apiKeyVisible.value ? externalApi.value?.apiKey || '' : '••••••••••••••••'}`
  : 'Sélectionne un établissement, un Game Master et au moins un mois.')
const apiStatsCurl = computed(() => {
  if (!apiStatsRequestPath.value || !externalApi.value?.apiKey) return ''
  const origin = typeof window === 'undefined' ? 'https://4gms.local' : window.location.origin
  return `curl --request GET --header "Authorization: Bearer ${externalApi.value.apiKey}" "${origin}${apiStatsRequestPath.value}"`
})
const logLevels: AppLogLevel[] = ['info', 'ok', 'warning', 'error']
const logFilters = reactive<Record<AppLogLevel, boolean>>({
  info: true,
  ok: true,
  warning: true,
  error: true
})

const LOG_PAGE_SIZE_STORAGE_KEY = '4gms-admin-log-page-size'

// Restore the administrator log page size without making localStorage availability mandatory.
const readStoredLogPageSize = () => {
  try {
    const parsed = Number.parseInt(window.localStorage.getItem(LOG_PAGE_SIZE_STORAGE_KEY) || '', 10)
    return [10, 20, 50, 100].includes(parsed) ? parsed : 20
  } catch {
    return 20
  }
}

const logSearch = ref('')
const logSearchOpen = ref(false)
const logCategories = ref<string[]>([])
const logPage = ref(1)
const logPageSize = ref(readStoredLogPageSize())
const logTotal = ref(0)
const logTotalPages = ref(1)
let logSearchTimer: number | null = null
const visibleLogCategories = computed(() => {
  const query = logSearch.value.trim().toLocaleLowerCase('fr')
  return logCategories.value
    .filter(category => !query || category.toLocaleLowerCase('fr').includes(query))
    .slice(0, 20)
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

// Reset the 4escape platform editor to creation mode.
const resetForm = () => {
  editingId.value = null
  openAdminLocationPanel.value = null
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
      setRegistrationCode(location.id, location.registrationCode || '')
    }
  } catch (caughtError) {
    error.value = getApiErrorMessage(caughtError, 'Impossible de charger les établissements')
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
    error.value = getApiErrorMessage(caughtError, 'Test impossible')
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
    error.value = getApiErrorMessage(caughtError, 'Enregistrement impossible')
  } finally {
    saving.value = false
  }
}

// Fill the editor with non-sensitive metadata for an existing location.
const edit = (location: AdminLocation) => {
  editingId.value = location.id
  openAdminLocationPanel.value = 'editor'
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
    error.value = getApiErrorMessage(caughtError, 'Test impossible')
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
    error.value = getApiErrorMessage(caughtError, 'Synchronisation impossible')
  }
}

// Delete a location after an explicit browser confirmation.
const removeLocation = async (location: AdminLocation) => {
  if (!window.confirm(`Supprimer ${location.label} et toutes ses données locales ?`)) {
    return
  }

  try {
    await apiRequest(`/api/admin/locations/${location.id}`, { method: 'DELETE' })
    if (openAdminLocationPanel.value === `location-${location.id}`) openAdminLocationPanel.value = null
    await loadLocations()
    window.dispatchEvent(new CustomEvent('4gms-locations-changed'))
    message.value = `${location.label} supprimé.`
  } catch (caughtError) {
    error.value = getApiErrorMessage(caughtError, 'Suppression impossible')
  }
}

// Return the configured escape label for an administrator-facing location id.
const getAdminLocationLabel = (locationId: number) =>
  userLocations.value.find(location => location.id === locationId)?.label || `Escape #${locationId}`


const formatReminderCount = (count: number, singular: string, plural: string) => count === 1 ? `1 ${singular}` : `${count} ${plural}`

// Summarize the two independent reminder categories without hiding multiple configured delays.
const formatSessionReminderSummary = (preference: AdminUser['notificationPreferences'][number]) => {
  const onCallCount = preference.sessionReminders.filter(reminder => reminder.target === 'on_call').length
  const bookedCount = preference.sessionReminders.filter(reminder => reminder.target === 'booked').length
  return [
    onCallCount ? formatReminderCount(onCallCount, 'rappel astreinte', 'rappels astreinte') : '',
    bookedCount ? formatReminderCount(bookedCount, 'rappel partie', 'rappels partie') : ''
  ].filter(Boolean).join(' + ')
}

// Build a compact notification summary including reservation, session-reminder, shift-alert and support-alert choices.
const getUserNotificationSummary = (user: AdminUser) => {
  if (user.notificationPreferences.length === 0) {
    return 'Aucune'
  }

  return user.notificationPreferences
    .filter(preference => preference.reservationEnabled || preference.sessionReminders.length > 0 || preference.alertsOnShiftEnabled || preference.supportAlertEnabled)
    .map(preference => {
      const categories = [
        preference.reservationEnabled ? 'réservations' : '',
        formatSessionReminderSummary(preference),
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
      preference.reservationEnabled || preference.sessionReminders.length > 0 || preference.alertsOnShiftEnabled || preference.supportAlertEnabled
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

// Enter administrator impersonation mode immediately after selecting an account or the fresh-user preview.
const startImpersonation = async () => {
  if (impersonating.value || !impersonationTarget.value) return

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
    impersonationTarget.value = ''
    error.value = getApiErrorMessage(caughtError, 'Impossible d’activer « Voir en tant que »')
  } finally {
    impersonating.value = false
  }
}

// Build one editable account draft from the safe administrator payload.
const buildUserDraft = (user: AdminUser): UserDraft => {
  const affiliations: Record<string, boolean> = {}
  const profiles: Record<string, string> = {}

  for (const location of userLocations.value) {
    affiliations[String(location.id)] = user.affiliationLocationIds.includes(location.id)
    profiles[String(location.id)] = user.profiles.find(profile => profile.locationId === location.id)?.gmExternalId || ''
  }

  return {
    isAdmin: user.isAdmin,
    affiliations,
    profiles,
    newPassword: '',
    passwordConfirmation: ''
  }
}

// Build editable account drafts from the safe administrator user payload.
const rebuildUserDrafts = () => {
  for (const key of Object.keys(userDrafts)) {
    delete userDrafts[key]
  }

  for (const user of users.value) {
    userDrafts[String(user.id)] = buildUserDraft(user)
  }
}

// Return the already-initialized editable draft for one account.
const getUserDraft = (userId: number) => userDrafts[String(userId)] as UserDraft

// Open the compact account editor and reset any previously cancelled draft first.
const openUserEditor = (user: AdminUser) => {
  userDrafts[String(user.id)] = buildUserDraft(user)
  accountPasswordNotice.value = null
  editingUserId.value = user.id
  openRouteModal('account', { userId: user.id })
}

// Close the account editor and discard unsaved changes.
const closeUserEditor = () => {
  const user = users.value.find(candidate => candidate.id === editingUserId.value)

  if (user) {
    userDrafts[String(user.id)] = buildUserDraft(user)
  }

  editingUserId.value = null
  accountPasswordNotice.value = null
  closeRouteModal()
}

const editingUser = computed(() => users.value.find(user => user.id === editingUserId.value) || null)

// Update an administrator-role draft from a native checkbox event.
const updateUserAdminDraft = (userId: number, event: Event) => {
  const input = event.target as HTMLInputElement
  getUserDraft(userId).isAdmin = input.checked
}

// Update one affiliation draft from a native checkbox event.
const updateUserAffiliationDraft = (userId: number, locationId: number, event: Event) => {
  const input = event.target as HTMLInputElement
  getUserDraft(userId).affiliations[String(locationId)] = input.checked
}

// Update one Game Master profile draft from the shared compact list selector.
const updateUserProfileDraft = (userId: number, locationId: number, value: string | string[]) => {
  getUserDraft(userId).profiles[String(locationId)] = Array.isArray(value) ? value[0] || '' : value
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
    const availableRecipients = response.users.filter(candidate => candidate.isCurrent || candidate.profiles.length > 0)

    if (!availableRecipients.some(candidate => candidate.id === notificationTestRecipientId.value)) {
      notificationTestRecipientId.value = availableRecipients.find(candidate => candidate.isCurrent)?.id
        ?? availableRecipients[0]?.id
        ?? null
    }

    const validUserIds = new Set(response.users.map(candidate => String(candidate.id)))
    customNotificationUserIds.value = customNotificationUserIds.value.filter(userId => validUserIds.has(userId))

    accountPage.value = 1
    rebuildUserDrafts()
  } catch (caughtError) {
    error.value = getApiErrorMessage(caughtError, 'Impossible de charger les comptes')
  } finally {
    loadingUsers.value = false
  }
}

// Send one administrator-written Push notification to every selected account in one backend request.
const sendCustomNotification = async () => {
  if (customNotificationUserIds.value.length === 0 || sendingCustomNotification.value) return

  sendingCustomNotification.value = true
  customNotificationNotice.value = null

  try {
    const response = await apiRequest<{
      success: boolean
      outcome: 'accepted' | 'partial' | 'failed'
      recipients: Array<{ id: number; email: string; outcome: 'accepted' | 'partial' | 'failed' }>
      delivery: { registeredDevices: number; acceptedDevices: number; failedDevices: number }
    }>('/api/admin/notifications/custom', {
      method: 'POST',
      body: JSON.stringify({
        userIds: customNotificationUserIds.value.map(userId => Number.parseInt(userId, 10)),
        title: customNotificationTitle.value,
        body: customNotificationBody.value
      })
    })

    const recipientCount = response.recipients.length
    if (response.outcome === 'accepted') {
      customNotificationNotice.value = {
        type: 'success',
        message: `Notification envoyée à ${recipientCount} utilisateur${recipientCount > 1 ? 's' : ''} sur ${response.delivery.acceptedDevices} appareil${response.delivery.acceptedDevices > 1 ? 's' : ''}.`
      }
      customNotificationTitle.value = ''
      customNotificationBody.value = ''
    } else if (response.outcome === 'partial') {
      customNotificationNotice.value = {
        type: 'warning',
        message: `Envoi partiel : ${response.delivery.acceptedDevices}/${response.delivery.registeredDevices} appareils ont accepté la notification pour ${recipientCount} utilisateur${recipientCount > 1 ? 's' : ''}.`
      }
    } else {
      customNotificationNotice.value = {
        type: 'error',
        message: `La notification n’a pu être remise à aucun appareil des ${recipientCount} utilisateur${recipientCount > 1 ? 's' : ''} sélectionné${recipientCount > 1 ? 's' : ''}.`
      }
    }
  } catch (caughtError) {
    customNotificationNotice.value = {
      type: 'error',
      message: getApiErrorMessage(caughtError, 'Impossible d’envoyer cette notification')
    }
  } finally {
    sendingCustomNotification.value = false
  }
}

// Save role and 4escape identity settings for one account.
const saveUser = async (user: AdminUser) => {
  const draft = getUserDraft(user.id)

  if (!draft) {
    return
  }

  if (draft.newPassword !== draft.passwordConfirmation) {
    accountPasswordNotice.value = { type: 'error', message: 'Les deux mots de passe ne correspondent pas.' }
    return
  }
  if (draft.newPassword && draft.newPassword.length < 10) {
    accountPasswordNotice.value = { type: 'error', message: 'Le mot de passe doit contenir au moins 10 caractères.' }
    return
  }

  savingUserId.value = user.id
  accountPasswordNotice.value = null
  error.value = ''
  message.value = ''

  try {
    await apiRequest(`/api/admin/users/${user.id}`, {
      method: 'PUT',
      body: JSON.stringify({
        isAdmin: draft.isAdmin,
        affiliationLocationIds: userLocations.value
          .filter(location => draft.affiliations[String(location.id)])
          .map(location => location.id),
        profiles: userLocations.value.map(location => ({
          locationId: location.id,
          gmExternalId: draft.profiles[String(location.id)] || ''
        })),
        ...(draft.newPassword ? { password: draft.newPassword } : {})
      })
    })
    editingUserId.value = null
    closeRouteModal()
    await loadUsers()
    message.value = `Paramètres de ${user.email} enregistrés.`
  } catch (caughtError) {
    error.value = getApiErrorMessage(caughtError, 'Modification du compte impossible')
  } finally {
    savingUserId.value = null
  }
}

// Let an administrator trigger the same secure, expiring recovery email as the login screen.
const sendPasswordResetEmail = async (user: AdminUser) => {
  if (passwordResetPending.value) return
  submittingPasswordResetEmail.value = true
  accountPasswordNotice.value = null

  try {
    await submitBackgroundTask(`/api/admin/users/${user.id}/password-reset-email`)
  } catch (caughtError) {
    accountPasswordNotice.value = {
      type: 'error',
      message: getApiErrorMessage(caughtError, 'Impossible de demander l’email de réinitialisation')
    }
  } finally {
    submittingPasswordResetEmail.value = false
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
    if (editingUserId.value === user.id) {
      editingUserId.value = null
      closeRouteModal()
    }
    await loadUsers()
    message.value = `${user.email} supprimé.`
  } catch (caughtError) {
    error.value = getApiErrorMessage(caughtError, 'Suppression du compte impossible')
  } finally {
    deletingUserId.value = null
  }
}

// Return the currently enabled log levels in API query format.
const getSelectedLogLevels = () => (Object.entries(logFilters) as Array<[AppLogLevel, boolean]>)
  .filter(([, enabled]) => enabled)
  .map(([level]) => level)

// Load retained application logs using the active level filters.
const selectedFeedback = computed(() => feedbackEntries.value.find(entry => entry.id === feedbackModalId.value) ?? routedFeedbackEntry.value)
const feedbackDetailsDirty = computed(() => Boolean(selectedFeedback.value) && (
  feedbackEditTitle.value.trim() !== (selectedFeedback.value?.title || '')
  || feedbackEditMessage.value.trim() !== (selectedFeedback.value?.message || '')
))

// Load one filtered feedback page for administrator triage.
const loadFeedback = async () => {
  loadingFeedback.value = true
  try {
    const query = new URLSearchParams({
      userId: feedbackUserId.value > 0 ? String(feedbackUserId.value) : '',
      search: feedbackSearch.value.trim(),
      statuses: feedbackStatusFilters.value.join(','),
      sort: feedbackSort.value,
      page: String(feedbackPage.value),
      pageSize: String(feedbackPageSize.value)
    })
    const response = await apiRequest<{
      feedback: FeedbackEntry[]
      users: Array<{ id: number; email: string }>
      pendingCount: number
      statusCounts: Record<FeedbackStatus, number>
      page: number
      pageSize: number
      total: number
      totalPages: number
    }>(`/api/admin/feedback?${query.toString()}`)
    feedbackEntries.value = response.feedback
    feedbackUsers.value = response.users
    pendingFeedbackCount.value = response.pendingCount
    feedbackStatusCounts.value = response.statusCounts
    feedbackPage.value = response.page
    feedbackPageSize.value = response.pageSize
    feedbackTotal.value = response.total
    feedbackTotalPages.value = response.totalPages
  } catch (caughtError) {
    error.value = getApiErrorMessage(caughtError, 'Impossible de charger les retours')
  } finally {
    loadingFeedback.value = false
  }
}

// Restart feedback pagination whenever an administrator changes a filter.
const applyFeedbackFilters = () => {
  feedbackPage.value = 1
  void loadFeedback()
}

// Debounce free-text feedback search while keeping the other filters immediate.
const scheduleFeedbackSearch = () => {
  if (feedbackSearchTimer !== null) window.clearTimeout(feedbackSearchTimer)
  feedbackSearchTimer = window.setTimeout(() => {
    feedbackSearchTimer = null
    applyFeedbackFilters()
  }, 250)
}

// Toggle feedback workflow states with the same explicit active-state pattern as log levels.
const toggleFeedbackStatusFilter = (status: FeedbackStatus) => {
  const selected = new Set(feedbackStatusFilters.value)
  if (selected.has(status)) selected.delete(status)
  else selected.add(status)
  feedbackStatusFilters.value = feedbackStatusOptions
    .map(option => option.value)
    .filter(value => selected.has(value))
  applyFeedbackFilters()
}

const openFeedbackCreate = () => {
  feedbackCreateOpen.value = true
  openRouteModal('feedback-create')
}

const closeFeedbackCreate = () => {
  feedbackCreateOpen.value = false
  closeRouteModal()
}

const openFeedbackDetails = (entry: FeedbackEntry) => {
  routedFeedbackEntry.value = entry
  feedbackModalId.value = entry.id
  feedbackEditTitle.value = entry.title || ''
  feedbackEditMessage.value = entry.message
  openRouteModal('feedback', { feedbackId: entry.id })
}

const closeFeedbackDetails = () => {
  feedbackModalId.value = null
  routedFeedbackEntry.value = null
  feedbackEditTitle.value = ''
  feedbackEditMessage.value = ''
  closeRouteModal()
}

// Move to another feedback page without changing its active filters.
const changeFeedbackPage = (page: number) => {
  feedbackPage.value = Math.min(Math.max(page, 1), feedbackTotalPages.value)
  void loadFeedback()
}

// Create an administrator note directly in the feedback backlog.
const createAdminFeedback = async () => {
  const draft = feedbackDraft.value.trim()
  if (!draft) {
    error.value = getValidationErrorMessage('Le retour ne peut pas être vide')
    return
  }

  creatingFeedback.value = true
  error.value = ''
  message.value = ''

  try {
    const response = await apiRequest<{ feedback: FeedbackEntry }>('/api/admin/feedback', {
      method: 'POST',
      body: JSON.stringify({ title: feedbackTitleDraft.value.trim(), message: draft })
    })
    void response.feedback
    feedbackTitleDraft.value = ''
    feedbackDraft.value = ''
    feedbackCreateOpen.value = false
    closeRouteModal()
    feedbackPage.value = 1
    await loadFeedback()
    message.value = 'Retour administrateur ajouté au Backlog.'
  } catch (caughtError) {
    error.value = getApiErrorMessage(caughtError, 'Impossible d’ajouter ce retour')
  } finally {
    creatingFeedback.value = false
  }
}

// Update one feedback status or remove it permanently.
const updateFeedback = async (entry: FeedbackEntry, action: FeedbackStatus | 'delete', fromList = false) => {
  updatingFeedbackId.value = entry.id
  try {
    if (action === 'delete') {
      await apiRequest(`/api/admin/feedback/${entry.id}`, { method: 'DELETE' })
    } else {
      await apiRequest<{ feedback: FeedbackEntry }>(`/api/admin/feedback/${entry.id}`, {
        method: 'PUT',
        body: JSON.stringify({ status: action })
      })
    }
    if (!fromList) {
      feedbackModalId.value = null
      routedFeedbackEntry.value = null
      closeRouteModal()
    }
    await loadFeedback()
  } catch (caughtError) {
    error.value = getApiErrorMessage(caughtError, 'Impossible de modifier ce retour')
  } finally {
    updatingFeedbackId.value = null
  }
}

// Keep clipboard access inside the user gesture and advance only after a successful copy.
const startFeedback = { next: 'in_progress', icon: Copy, label: 'Copier le titre et le message et passer en cours' } as const
const feedbackActions = {
  pending: startFeedback,
  backlog: startFeedback,
  in_progress: { next: 'to_check', icon: ClipboardCheck, label: 'Passer au statut « À vérifier »' },
  to_check: { next: 'resolved', icon: CircleCheck, label: 'Marquer comme traité' },
  resolved: null
} as const

const advanceFeedback = async (entry: FeedbackEntry) => {
  const action = feedbackActions[entry.status]
  if (!action || updatingFeedbackId.value !== null) return

  updatingFeedbackId.value = entry.id
  error.value = ''
  message.value = ''
  try {
    if (action.next === 'in_progress') {
      await copyText([entry.title, entry.message].filter(Boolean).join('\n\n'))
      message.value = 'Retour copié.'
    }
    await updateFeedback(entry, action.next, true)
  } catch {
    error.value = 'Copie impossible. Le statut du retour reste inchangé.'
  } finally {
    updatingFeedbackId.value = null
  }
}

// Save administrator edits without dismissing the detail dialog or changing its workflow status.
const saveFeedbackDetails = async (entry: FeedbackEntry) => {
  const editedMessage = feedbackEditMessage.value.trim()
  if (!editedMessage) {
    error.value = getValidationErrorMessage('Le retour ne peut pas être vide')
    return
  }

  updatingFeedbackId.value = entry.id
  error.value = ''
  try {
    const response = await apiRequest<{ feedback: FeedbackEntry }>(`/api/admin/feedback/${entry.id}`, {
      method: 'PUT',
      body: JSON.stringify({
        title: feedbackEditTitle.value.trim(),
        message: editedMessage
      })
    })
    routedFeedbackEntry.value = response.feedback
    feedbackEditTitle.value = response.feedback.title || ''
    feedbackEditMessage.value = response.feedback.message
    await loadFeedback()
    message.value = 'Retour modifié.'
  } catch (caughtError) {
    error.value = getApiErrorMessage(caughtError, 'Impossible de modifier ce retour')
  } finally {
    updatingFeedbackId.value = null
  }
}

// Load the ten newest Push history rows matching the administrator filters.
const loadNotificationHistory = async () => {
  loadingNotificationHistory.value = true
  error.value = ''

  try {
    const query = new URLSearchParams({
      user: notificationHistoryUser.value.trim(),
      search: notificationHistorySearch.value.trim(),
      direction: notificationHistoryDirection.value,
      status: notificationHistoryStatus.value,
      perUserLimit: String(notificationHistoryPerUserLimit.value),
      page: String(notificationHistoryPage.value),
      pageSize: String(notificationHistoryPageSize.value)
    })
    const response = await apiRequest<{
      entries: AdminNotificationHistoryEntry[]
      users: Array<{ id: number; email: string }>
      perUserLimit: number
      page: number
      pageSize: number
      total: number
      totalPages: number
    }>(`/api/admin/notifications/history?${query.toString()}`)
    notificationHistoryEntries.value = response.entries
    notificationHistoryUsers.value = response.users
    notificationHistoryPerUserLimit.value = response.perUserLimit
    notificationHistoryPage.value = response.page
    notificationHistoryPageSize.value = response.pageSize
    notificationHistoryTotal.value = response.total
    notificationHistoryTotalPages.value = response.totalPages
  } catch (caughtError) {
    error.value = getApiErrorMessage(caughtError, 'Impossible de charger l’historique des notifications')
  } finally {
    loadingNotificationHistory.value = false
  }
}

const loadNotificationHistoryUnreadErrors = async () => {
  try {
    const response = await apiRequest<{ count: number }>('/api/admin/notifications/history/unread-errors')
    notificationHistoryUnreadErrors.value = response.count
  } catch {
    // The badge is auxiliary; the history itself remains usable if its counter cannot be loaded.
  }
}

// Opening a badge prefilters unseen errors once; a normal opening restores the complete history.
const prepareNotificationHistoryForOpen = async () => {
  const hasUnreadErrors = notificationHistoryUnreadErrors.value > 0
  notificationHistoryStatus.value = hasUnreadErrors ? 'error' : 'all'
  notificationHistoryPage.value = 1

  if (hasUnreadErrors) {
    try {
      await apiRequest('/api/admin/notifications/history/read-errors', { method: 'POST' })
      notificationHistoryUnreadErrors.value = 0
    } catch {
      // Loading the requested error list remains more useful than blocking on the read cursor.
    }
  }

  await loadNotificationHistory()
}

const retryNotificationHistoryEntry = async (entry: AdminNotificationHistoryEntry) => {
  const key = `${entry.direction}-${entry.id}`
  if (retryingNotificationHistoryKey.value) return
  retryingNotificationHistoryKey.value = key
  error.value = ''
  message.value = ''

  try {
    const response = await apiRequest<{ recipients: number; acceptedDevices: number }>(
      `/api/admin/notifications/history/${entry.direction}/${entry.id}/retry`,
      { method: 'POST' }
    )
    await loadNotificationHistory()
    message.value = response.acceptedDevices > 0
      ? `Notification relancée sur ${response.acceptedDevices} appareil${response.acceptedDevices > 1 ? 's' : ''}.`
      : 'Relance enregistrée, mais aucun appareil Push ne l’a acceptée.'
  } catch (caughtError) {
    error.value = getApiErrorMessage(caughtError, 'Impossible de relancer cette notification')
  } finally {
    retryingNotificationHistoryKey.value = ''
  }
}

// Debounce the searchable user filter while keeping datalist selection immediate.
const scheduleNotificationHistorySearch = () => {
  if (notificationHistorySearchTimer !== null) window.clearTimeout(notificationHistorySearchTimer)
  notificationHistorySearchTimer = window.setTimeout(() => {
    notificationHistorySearchTimer = null
    notificationHistoryPage.value = 1
    void loadNotificationHistory()
  }, 250)
}

// Restart notification-history pagination after a select or numeric filter changes.
const applyNotificationHistoryFilters = () => {
  notificationHistoryPage.value = 1
  void loadNotificationHistory()
}

// Move through notification-history pages while preserving every filter.
const changeNotificationHistoryPage = (page: number) => {
  notificationHistoryPage.value = Math.min(Math.max(page, 1), notificationHistoryTotalPages.value)
  void loadNotificationHistory()
}

// Keep native details panels mutually exclusive in administrator screens.
const toggleAdminLocationPanel = (panel: string, event: Event) => {
  const details = event.currentTarget as HTMLDetailsElement
  if (details.open) openAdminLocationPanel.value = panel
  else if (openAdminLocationPanel.value === panel) openAdminLocationPanel.value = null
}

// Keep every Accounts section mutually exclusive; future account panels should reuse this helper.
const toggleAccountsPanel = (panel: string, event: Event) => {
  const details = event.currentTarget as HTMLDetailsElement
  if (details.open) openAccountsPanel.value = panel
  else if (openAccountsPanel.value === panel) openAccountsPanel.value = null
}

// Keep the configuration sections mutually exclusive.
const toggleConfigurationPanel = (panel: 'email' | 'synchronization' | 'notifications', event: Event) => {
  const details = event.currentTarget as HTMLDetailsElement
  if (details.open) openConfigurationPanel.value = panel
  else if (openConfigurationPanel.value === panel) openConfigurationPanel.value = null
}

const EMAIL_PLACEHOLDER_PATTERN = /\{([a-z][a-z0-9_]*)\}/g
const EMAIL_FORBIDDEN_HTML_PATTERN = /<(?:script|iframe|object|embed|form|base)\b|\bon[a-z]+\s*=|javascript\s*:/i

const cloneEmailTemplate = (template: AdminEmailTemplate): AdminEmailTemplate => ({
  subject: template.subject,
  html: template.html
})

const formatEmailVariable = (key: string) => `{${key}}`

const applyEmailConfiguration = (configuration: AdminEmailConfiguration) => {
  emailConfiguration.value = configuration
  emailDeliveryDraft.value = {
    ...configuration.delivery,
    smtpPassword: ''
  }
  emailTemplateDraft.value = cloneEmailTemplate(configuration.templates.passwordReset)
}

// Load secrets-free delivery settings, editable templates and test recipients.
const loadEmailConfiguration = async () => {
  loadingEmailConfiguration.value = true
  emailConfigurationNotice.value = null

  try {
    const response = await apiRequest<AdminEmailConfigurationResponse>('/api/admin/email')
    applyEmailConfiguration(response)
    emailRecipients.value = response.recipients
    const selectionStillExists = response.recipients.some(recipient => recipient.id === emailTestRecipientId.value)
    if (!selectionStillExists) {
      emailTestRecipientId.value = response.recipients.find(recipient => recipient.isCurrent)?.id
        ?? response.recipients[0]?.id
        ?? null
    }
  } catch (caughtError) {
    emailConfigurationNotice.value = {
      type: 'error',
      message: getApiErrorMessage(caughtError, 'Impossible de charger la configuration des emails')
    }
  } finally {
    loadingEmailConfiguration.value = false
  }
}

const emailTemplatePreviewError = computed(() => {
  const template = emailTemplateDraft.value
  const configuration = emailConfiguration.value
  if (!template || !configuration) return ''
  if (!template.subject.trim()) return 'L’objet de l’email est obligatoire.'
  if (/\r|\n/.test(template.subject)) return 'L’objet de l’email doit tenir sur une seule ligne.'
  if (!template.html.trim()) return 'Le code HTML est obligatoire.'
  if (EMAIL_FORBIDDEN_HTML_PATTERN.test(template.html)) return 'Le HTML contient un élément actif interdit dans un email.'

  const allowed = new Set(configuration.variables.map(variable => variable.key))
  const unknown = [...`${template.subject}\n${template.html}`.matchAll(EMAIL_PLACEHOLDER_PATTERN)]
    .map(match => match[1] || '')
    .find(variable => !allowed.has(variable))
  return unknown ? `Variable inconnue : {${unknown}}` : ''
})

const escapeEmailPreviewValue = (value: string) => value
  .replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;')
  .replaceAll("'", '&#039;')

const renderEmailPreviewSource = (source: string, escapeValues: boolean) => {
  const variables = emailConfiguration.value?.sampleVariables ?? {}
  return source.replace(EMAIL_PLACEHOLDER_PATTERN, (_match, key: string) => {
    const value = variables[key] || ''
    return escapeValues ? escapeEmailPreviewValue(value) : value
  })
}

const emailPreviewSubject = computed(() => emailTemplatePreviewError.value || !emailTemplateDraft.value
  ? ''
  : renderEmailPreviewSource(emailTemplateDraft.value.subject, false))

const emailPreviewSource = computed(() => emailTemplatePreviewError.value || !emailTemplateDraft.value
  ? ''
  : renderEmailPreviewSource(emailTemplateDraft.value.html, true))

const emailPreviewError = computed(() => emailTemplatePreviewError.value || emailPreviewRenderError.value)

let emailPreviewTimer: number | null = null
let emailPreviewRequestId = 0
let emailPreviewResizeObserver: ResizeObserver | null = null
let emailPreviewMeasureFrame: number | null = null

const stopEmailPreviewMeasurement = () => {
  emailPreviewResizeObserver?.disconnect()
  emailPreviewResizeObserver = null
  if (emailPreviewMeasureFrame !== null) window.cancelAnimationFrame(emailPreviewMeasureFrame)
  emailPreviewMeasureFrame = null
}

const measureEmailPreviewFrame = () => {
  emailPreviewMeasureFrame = null
  const frame = emailPreviewFrame.value
  const previewDocument = frame?.contentDocument
  const previewRoot = previewDocument?.querySelector<HTMLElement>('[data-4gms-email-root]')
  if (!frame || !previewDocument || !previewRoot) return

  const rootBounds = previewRoot.getBoundingClientRect()
  const contentHeight = Math.max(rootBounds.height, previewRoot.scrollHeight)
  emailPreviewFrameHeight.value = resolveEmailPreviewFrameHeight(contentHeight, window.innerHeight)
}

const queueEmailPreviewMeasurement = () => {
  if (emailPreviewMeasureFrame !== null) window.cancelAnimationFrame(emailPreviewMeasureFrame)
  emailPreviewMeasureFrame = window.requestAnimationFrame(measureEmailPreviewFrame)
}

const handleEmailPreviewFrameLoad = () => {
  stopEmailPreviewMeasurement()
  emailPreviewFrameHeight.value = 1
  const previewDocument = emailPreviewFrame.value?.contentDocument
  const previewRoot = previewDocument?.querySelector<HTMLElement>('[data-4gms-email-root]')
  if (!previewDocument || !previewRoot) return

  previewDocument.addEventListener('click', event => event.preventDefault())
  if ('ResizeObserver' in window) {
    emailPreviewResizeObserver = new ResizeObserver(queueEmailPreviewMeasurement)
    emailPreviewResizeObserver.observe(previewRoot)
  }
  for (const image of previewDocument.images) {
    if (!image.complete) image.addEventListener('load', queueEmailPreviewMeasurement, { once: true })
  }
  void previewDocument.fonts?.ready.then(queueEmailPreviewMeasurement)
  queueEmailPreviewMeasurement()
}

const scheduleEmailPreview = (source: string) => {
  emailPreviewRequestId += 1
  const requestId = emailPreviewRequestId
  if (emailPreviewTimer !== null) window.clearTimeout(emailPreviewTimer)
  stopEmailPreviewMeasurement()
  emailPreviewTimer = null
  emailPreviewHtml.value = ''
  emailPreviewFrameHeight.value = 1
  emailPreviewRenderError.value = ''

  if (!source) {
    emailPreviewRendering.value = false
    return
  }

  emailPreviewRendering.value = true
  emailPreviewTimer = window.setTimeout(async () => {
    emailPreviewTimer = null
    try {
      const rendered = await prepareEmailPreviewHtml(source)
      if (requestId === emailPreviewRequestId) emailPreviewHtml.value = rendered
    } catch (caughtError) {
      if (requestId !== emailPreviewRequestId) return
      const detail = caughtError instanceof Error ? ` : ${caughtError.message}` : ''
      emailPreviewRenderError.value = `Impossible de préparer le rendu compatible email${detail}`
    } finally {
      if (requestId === emailPreviewRequestId) emailPreviewRendering.value = false
    }
  }, 180)
}

watch(emailPreviewSource, scheduleEmailPreview, { immediate: true })

const smtpUserSenderSuggestion = computed(() => {
  const smtpUser = emailDeliveryDraft.value?.smtpUser.trim() || ''
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(smtpUser) ? smtpUser : ''
})

const smtpSenderNeedsAlignment = computed(() => Boolean(
  smtpUserSenderSuggestion.value
  && emailDeliveryDraft.value?.fromAddress.trim().toLocaleLowerCase('en') !== smtpUserSenderSuggestion.value.toLocaleLowerCase('en')
))

const useSmtpUserAsSender = () => {
  if (!emailDeliveryDraft.value || !smtpUserSenderSuggestion.value) return
  emailDeliveryDraft.value.fromAddress = smtpUserSenderSuggestion.value
}

const buildEmailConfigurationPayload = () => ({
  delivery: emailDeliveryDraft.value,
  templates: { passwordReset: emailTemplateDraft.value }
})

watch(emailDeliveryDraft, () => {
  smtpConnectionNotice.value = null
}, { deep: true })

const testSmtpConnection = async () => {
  if (!emailDeliveryDraft.value || testingSmtpConnection.value) return
  testingSmtpConnection.value = true
  smtpConnectionNotice.value = null
  try {
    const response = await apiRequest<{ host: string; port: number }>('/api/admin/email/smtp-test', {
      method: 'POST',
      body: JSON.stringify({ delivery: emailDeliveryDraft.value })
    })
    smtpConnectionNotice.value = {
      type: 'success',
      message: `Connexion SMTP établie avec ${response.host}:${response.port}. Aucun email n’a été envoyé.`
    }
  } catch (caughtError) {
    smtpConnectionNotice.value = {
      type: 'error',
      message: getApiErrorMessage(caughtError, 'Impossible d’établir la connexion SMTP')
    }
  } finally {
    testingSmtpConnection.value = false
  }
}

const saveEmailConfiguration = async () => {
  if (!emailDeliveryDraft.value || !emailTemplateDraft.value || savingEmailConfiguration.value) return
  if (emailPreviewError.value) {
    emailConfigurationNotice.value = { type: 'error', message: emailPreviewError.value }
    return
  }

  savingEmailConfiguration.value = true
  emailConfigurationNotice.value = null
  try {
    const response = await apiRequest<AdminEmailConfiguration & { success: boolean }>('/api/admin/email', {
      method: 'PUT',
      body: JSON.stringify(buildEmailConfigurationPayload())
    })
    applyEmailConfiguration(response)
    emailConfigurationNotice.value = { type: 'success', message: 'Configuration des emails enregistrée.' }
  } catch (caughtError) {
    emailConfigurationNotice.value = {
      type: 'error',
      message: getApiErrorMessage(caughtError, 'Impossible d’enregistrer la configuration des emails')
    }
  } finally {
    savingEmailConfiguration.value = false
  }
}

const testEmailConfiguration = async () => {
  if (!emailTestRecipientId.value || !emailDeliveryDraft.value || !emailTemplateDraft.value || testingEmailConfiguration.value) return
  if (emailPreviewError.value) {
    emailConfigurationNotice.value = { type: 'error', message: emailPreviewError.value }
    return
  }

  submittingEmailTest.value = true
  emailConfigurationNotice.value = null
  try {
    await submitBackgroundTask('/api/admin/email/test', {
      body: JSON.stringify({
        userId: emailTestRecipientId.value,
        ...buildEmailConfigurationPayload()
      })
    })
  } catch (caughtError) {
    emailConfigurationNotice.value = {
      type: 'error',
      message: getApiErrorMessage(caughtError, 'Impossible d’envoyer cet email de test')
    }
  } finally {
    submittingEmailTest.value = false
  }
}

const resetEmailTemplate = () => {
  const template = emailConfiguration.value?.defaultTemplates.passwordReset
  if (!template) return
  emailTemplateDraft.value = cloneEmailTemplate(template)
  emailConfigurationNotice.value = { type: 'success', message: 'Le template de base est chargé. Enregistre pour le conserver.' }
}

// Keep synchronization setting cards mutually exclusive inside their section.
const toggleOtherSyncSetting = (key: AdminOtherSyncSetting['key'], event: Event) => {
  const details = event.currentTarget as HTMLDetailsElement
  if (details.open) openOtherSyncKey.value = key
  else if (openOtherSyncKey.value === key) openOtherSyncKey.value = null
}

// Keep notification-template cards mutually exclusive inside their section.
const toggleNotificationTemplate = (key: keyof NotificationTemplates, event: Event) => {
  const details = event.currentTarget as HTMLDetailsElement
  if (details.open) openNotificationTemplateKey.value = key
  else if (openNotificationTemplateKey.value === key) openNotificationTemplateKey.value = null
}

// Format one history direction from the selected user's point of view.
const formatNotificationHistoryDirection = (direction: NotificationHistoryDirection) => direction === 'sent' ? 'Envoyée' : 'Reçue'

type DisplayedNotificationHistoryDevice = AdminNotificationHistoryDevice & { recipientEmail?: string }

// Expose every targeted device on the card, retaining its recipient for grouped user-triggered sends.
const getNotificationHistoryDevices = (entry: AdminNotificationHistoryEntry): DisplayedNotificationHistoryDevice[] => {
  if (entry.direction === 'received') return entry.devices ?? []

  const recipientDevices = entry.recipients.flatMap(recipient => (recipient.devices ?? []).map(device => ({
    ...device,
    recipientEmail: recipient.email
  })))
  return recipientDevices.length > 0 ? recipientDevices : entry.devices ?? []
}

// An empty persisted array means the send was recorded but no active Push device existed; null denotes legacy history.
const hasNotificationHistoryDeviceData = (entry: AdminNotificationHistoryEntry) => Array.isArray(entry.devices)
  || entry.recipients.some(recipient => Array.isArray(recipient.devices))

const formatNotificationHistoryDeviceStatus = (status: AdminNotificationHistoryDevice['status']) => {
  if (status === 'accepted') return 'Accepté'
  if (status === 'expired') return 'Expiré'
  return 'Échec'
}

const getNotificationHistoryDeviceStatusClass = (status: AdminNotificationHistoryDevice['status']) => {
  if (status === 'accepted') return 'status-ok'
  if (status === 'expired') return 'status-warning'
  return 'status-danger'
}

// Open the recipient list for one user-triggered notification action.
const openNotificationHistoryRecipients = (entry: AdminNotificationHistoryEntry) => {
  notificationHistoryRecipientsEntry.value = entry
  try {
    window.sessionStorage.setItem(NOTIFICATION_RECIPIENTS_STORAGE_KEY, JSON.stringify(entry))
  } catch {
    // The route still works in memory when browser storage is unavailable.
  }
  openRouteModal('notification-recipients', { historyId: `${entry.direction}-${entry.id}` })
}

const closeNotificationHistoryRecipients = () => {
  notificationHistoryRecipientsEntry.value = null
  try {
    window.sessionStorage.removeItem(NOTIFICATION_RECIPIENTS_STORAGE_KEY)
  } catch {
    // Storage cleanup is optional and must never prevent the modal from closing.
  }
  closeRouteModal()
}

const loadLogs = async () => {
  loadingLogs.value = true
  error.value = ''

  try {
    const levels = getSelectedLogLevels()
    if (levels.length === 0) {
      logEntries.value = []
      logTotal.value = 0
      logTotalPages.value = 1
      logPage.value = 1
      return
    }

    const query = new URLSearchParams({
      levels: levels.join(','),
      search: logSearch.value.trim(),
      page: String(logPage.value),
      pageSize: String(logPageSize.value)
    })
    const response = await apiRequest<{
      entries: AppLogEntry[]
      categories: string[]
      page: number
      pageSize: number
      total: number
      totalPages: number
      retention: { value: number; unit: LogRetentionUnit }
    }>(`/api/admin/logs?${query.toString()}`)
    logEntries.value = response.entries
    logCategories.value = response.categories
    logPage.value = response.page
    logPageSize.value = response.pageSize
    logTotal.value = response.total
    logTotalPages.value = response.totalPages
    logRetentionValue.value = response.retention.value
    logRetentionUnit.value = response.retention.unit
  } catch (caughtError) {
    error.value = getApiErrorMessage(caughtError, 'Impossible de charger les logs')
  } finally {
    loadingLogs.value = false
  }
}

// Toggle one log level filter and return to the first page before reloading.
const toggleLogFilter = async (level: AppLogLevel) => {
  logFilters[level] = !logFilters[level]
  logPage.value = 1
  await loadLogs()
}

// Debounce free-text log filtering so typing does not flood the API.
const scheduleLogSearch = () => {
  logPage.value = 1
  logSearchOpen.value = true
  if (logSearchTimer !== null) window.clearTimeout(logSearchTimer)
  logSearchTimer = window.setTimeout(() => {
    logSearchTimer = null
    void loadLogs()
  }, 250)
}

// Apply one category suggestion as the active log search.
const selectLogCategory = async (category: string) => {
  logSearch.value = category
  logSearchOpen.value = false
  logPage.value = 1
  await loadLogs()
}

// Delay closing the suggestion menu so pointer selection can complete first.
const closeLogSearchDropdown = () => {
  window.setTimeout(() => {
    logSearchOpen.value = false
  }, 120)
}

// Persist the preferred number of logs per page in this browser.
const changeLogPageSize = async () => {
  logPage.value = 1
  try {
    window.localStorage.setItem(LOG_PAGE_SIZE_STORAGE_KEY, String(logPageSize.value))
  } catch {
    // Local storage is optional; pagination still works for the current session.
  }
  await loadLogs()
}

// Navigate between bounded log result pages.
const changeLogPage = async (page: number) => {
  const nextPage = Math.min(Math.max(page, 1), logTotalPages.value)
  if (nextPage === logPage.value) return
  logPage.value = nextPage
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
    error.value = getApiErrorMessage(caughtError, 'Impossible de modifier la conservation des logs')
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

// Normalize a stored background synchronization failure before it is shown to an administrator.
const formatStoredSyncError = (value: string) => getApiErrorMessage(
  new Error(value),
  'Synchronisation automatique impossible',
  502
)

// Format one maintenance schedule for the small default-summary line.
const formatOtherSyncSchedule = (schedule: AdminOtherSyncSetting['schedule']) => {
  if (schedule.unit === 'cron') return `CRON ${schedule.cron}`
  if (schedule.unit === 'months') return `Tou(te)s les ${schedule.every} mois le ${schedule.dayOfMonth} à ${schedule.time}`
  if (schedule.unit === 'weeks') {
    const weekday = otherSyncWeekdayOptions.find(option => option.value === schedule.weekday)?.label || schedule.weekday
    return `Tou(te)s les ${schedule.every} semaine(s) le ${weekday} à ${schedule.time}`
  }
  if (schedule.unit === 'days') return `Tou(te)s les ${schedule.every} jour(s) à ${schedule.time}`
  if (schedule.unit === 'hours') return `Tou(te)s les ${schedule.every} heure(s)`
  return `Tou(te)s les ${schedule.every} minute(s)`
}

// Clone synchronization settings so form edits never mutate an API response shared elsewhere.
const cloneOtherSyncSettings = (settings: AdminOtherSyncSetting[]) => settings.map(setting => ({
  ...setting,
  schedule: { ...setting.schedule },
  defaultSchedule: { ...setting.defaultSchedule },
  scope: setting.scope ? { ...setting.scope } : null
}))

// Keep scope-sensitive explanations accurate while the administrator edits their value.
const formatOtherSyncDescription = (setting: AdminOtherSyncSetting) => {
  const scopeValue = setting.scope?.value

  if (setting.key === 'planningToday' && scopeValue !== undefined) {
    if (scopeValue === 0) {
      return 'Actualise la journée opérationnelle en cours. Sa frontière reste fixée de 06:00 à 06:00 le lendemain.'
    }

    const previousDays = scopeValue === 1 ? 'la journée précédente' : `les ${scopeValue} journées précédentes`
    return `Actualise la journée opérationnelle en cours et ${previousDays}. Chaque journée reste fixée de 06:00 à 06:00 le lendemain.`
  }

  if (setting.key === 'planning' && scopeValue !== undefined) {
    const weeks = scopeValue === 1 ? '1 semaine calendaire au total' : `${scopeValue} semaines calendaires au total`
    return `Actualise ${weeks}, semaine en cours comprise, pour tous les GMs de chaque établissement.`
  }

  if (setting.key === 'stats' && scopeValue !== undefined) {
    if (scopeValue === 0) {
      return 'Réactualise la journée civile en cours, de 00:00 à 00:00, sans dépendre des journées 4escape.'
    }

    const previousDays = scopeValue === 1 ? 'la journée précédente' : `les ${scopeValue} journées précédentes`
    return `Réactualise la journée civile en cours et ${previousDays}, de 00:00 à 00:00, même après un changement de mois.`
  }

  return setting.description
}

// Render the persisted default scope next to the default automatic schedule.
const formatOtherSyncDefaultScope = (setting: AdminOtherSyncSetting) => {
  if (!setting.scope) return ''

  const unit = setting.scope.unit === 'days' ? 'jour(s)' : 'semaine(s) calendaire(s)'
  return ` · portée ${setting.scope.defaultValue} ${unit}`
}

// Clone notification templates before editing so a cancelled API request never mutates a shared response object.
const cloneNotificationTemplates = (templates: NotificationTemplates) => JSON.parse(JSON.stringify(templates)) as NotificationTemplates

const notificationPreviewValues: Record<string, string> = {
  etablissement: 'The Hostel',
  date: 'Dim. 11 Oct.',
  relative_date: 'Demain',
  jour: 'dim.',
  statut: 'Réservé',
  statut_precedent: 'Paiement incomplet',
  heure: '18h30',
  salle: 'La Chambre',
  client: 'Jean DUPONT',
  reference: 'TH-12345',
  nb_joueurs: '5',
  delai: '02h00',
  type_attribution: 'Attribution',
  type_rappel: 'Astreinte',
  type: 'Joueurs compliqués',
  gm: 'Alice GM',
  message: 'Prévenir les autres GMs que la situation peut nécessiter de l’aide',
  email: 'gm@example.com'
}

interface NotificationVariableDocumentation {
  values?: string[]
  example?: string
}

const notificationVariableDocumentation: Record<string, NotificationVariableDocumentation> = {
  etablissement: { example: 'The Hostel' },
  date: { example: 'Dim. 11 Oct.' },
  relative_date: { values: ['Aujourd’hui', 'Demain'], example: 'Dim. 11 Oct.' },
  statut: { values: ['Non réservé', 'En cours', 'Paiement incomplet', 'Réservé'] },
  statut_precedent: { values: ['Non réservé', 'En cours', 'Paiement incomplet', 'Réservé'] },
  heure: { example: '18h30' },
  salle: { example: 'La Chambre' },
  client: { example: 'Jean DUPONT' },
  nb_joueurs: { example: '5' },
  reference: { example: 'TH-12345' },
  jour: { values: ['lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.', 'dim.'] },
  delai: { example: '02h00' },
  type_attribution: { values: ['Attribution', 'Désattribution'] },
  type_rappel: { values: ['Astreinte', 'Partie réservée'] },
  type: { values: ['Joueurs compliqués', 'Abandon partiel'] },
  gm: { example: 'Alice GM' },
  message: { example: 'La situation peut nécessiter de l’aide' },
  email: { example: 'gm@example.com' },
  location_id: { example: '7' },
  cache_key: { example: 'slot:2026-08-11:18h30' },
  booking_id: { example: 'booking-12345' },
  start: { example: '2026-08-11 18:30:00' },
  end: { example: '2026-08-11 19:30:00' },
  room_id: { example: 'room-7' },
  feedback_id: { example: '42' }
}

const getNotificationVariableDocumentation = (
  kind: keyof NotificationTemplates,
  wrappedVariable: string
): NotificationVariableDocumentation => {
  const variable = wrappedVariable.slice(1, -1)
  if ((variable === 'statut' || variable === 'statut_precedent') && kind === 'planningClosure') {
    return { values: ['FERMÉ', 'OUVERT'] }
  }
  return notificationVariableDocumentation[variable] ?? { example: notificationPreviewValues[variable] || 'valeur' }
}

const formatNotificationVariableDocumentation = (kind: keyof NotificationTemplates, wrappedVariable: string) => {
  const documentation = getNotificationVariableDocumentation(kind, wrappedVariable)
  const details: string[] = []
  if (documentation.values?.length) details.push(`Valeurs : ${documentation.values.join(' · ')}`)
  if (documentation.example) details.push(`Exemple : ${documentation.example}`)
  return details.join(' — ')
}

const getNotificationContentVariables = (kind: keyof NotificationTemplates) => [...NOTIFICATION_TEMPLATE_VARIABLES[kind]]

// Render a compact browser-like preview from the editable placeholders and conditional blocks.
const renderNotificationPreview = (
  kind: keyof NotificationTemplates,
  template: NotificationTemplate,
  field: 'source' | 'title' | 'body'
) => {
  const values = kind === 'planningClosure'
    ? { ...notificationPreviewValues, statut: 'FERMÉ', statut_precedent: 'OUVERT' }
    : notificationPreviewValues
  return renderNotificationTemplateText(template[field], values, getNotificationContentVariables(kind))
}

// Surface malformed conditions directly inside the preview before Save or Test can be used.
const getNotificationPreviewError = (kind: keyof NotificationTemplates, template: NotificationTemplate) => {
  const labels = { source: 'Provenance', title: 'Titre', body: 'Contenu' } as const

  for (const field of ['source', 'title', 'body'] as const) {
    try {
      renderNotificationPreview(kind, template, field)
    } catch (caughtError) {
      const message = caughtError instanceof Error ? caughtError.message : 'Syntaxe invalide'
      return `${labels[field]} : ${message}`
    }
  }

  return ''
}

const hasNotificationTemplateErrors = () => Boolean(notificationTemplates.value && notificationTemplateMeta.some(meta => (
  getNotificationPreviewError(meta.key, notificationTemplates.value?.[meta.key] as NotificationTemplate)
)))

// Insert a complete editable block in the body so an if/elsif/else condition is practical on a phone keyboard.
const insertNotificationCondition = (kind: keyof NotificationTemplates) => {
  const template = notificationTemplates.value?.[kind]
  if (!template) return
  const variables = getNotificationContentVariables(kind)
  const variable = ['statut', 'type_attribution', 'type_rappel', 'type', 'relative_date']
    .find(candidate => variables.includes(candidate)) || variables[0] || 'statut'
  const expected = notificationPreviewValues[variable] || 'valeur'
  const documentation = getNotificationVariableDocumentation(kind, `{${variable}}`)
  const alternative = documentation.values?.find(value => value !== expected) || 'autre valeur'
  const block = `{{if ${variable} == ${JSON.stringify(expected)}}}Texte si oui{{elsif ${variable} == ${JSON.stringify(alternative)}}}Texte sinon si{{else}}Texte sinon{{endif}}`
  template.body = `${template.body.trimEnd()}${template.body.trim() ? '\n' : ''}${block}`
}

// Load synchronization and notification customization from the administrator settings payload.
const loadConfigurationSettings = async () => {
  loadingSyncSettings.value = true
  error.value = ''

  try {
    const response = await apiRequest<AppSettingsResponse>('/api/settings')

    if (response.admin) {
      otherSyncs.value = cloneOtherSyncSettings(response.admin.otherSyncs)
      notificationTemplates.value = cloneNotificationTemplates(response.admin.notificationTemplates)
    }
  } catch (caughtError) {
    error.value = getApiErrorMessage(caughtError, 'Impossible de charger les paramètres de personnalisation')
  } finally {
    loadingSyncSettings.value = false
  }
}

// Persist all editable notification templates in one atomic administrator request.
const saveNotificationTemplates = async () => {
  if (!notificationTemplates.value) return
  if (hasNotificationTemplateErrors()) {
    error.value = getValidationErrorMessage('Corrige la syntaxe signalée dans l’aperçu avant d’enregistrer.')
    return
  }

  savingNotificationTemplates.value = true
  error.value = ''
  message.value = ''

  try {
    const response = await apiRequest<{ notificationTemplates: NotificationTemplates }>('/api/admin/settings/notifications', {
      method: 'PUT',
      body: JSON.stringify(notificationTemplates.value)
    })
    notificationTemplates.value = cloneNotificationTemplates(response.notificationTemplates)
    message.value = 'Configuration des notifications enregistrée.'
  } catch (caughtError) {
    error.value = getApiErrorMessage(caughtError, 'Configuration des notifications invalide')
  } finally {
    savingNotificationTemplates.value = false
  }
}

// Send the currently edited template to the selected registered account without persisting the draft.
const testNotificationTemplate = async (key: keyof NotificationTemplates) => {
  if (!notificationTemplates.value || testingNotificationTemplateKey.value || !notificationTestRecipientId.value) return

  testingNotificationTemplateKey.value = key
  notificationTestResult.value = null
  error.value = ''
  message.value = ''

  try {
    const response = await apiRequest<NotificationTestResult>(`/api/admin/settings/notifications/${key}/test`, {
      method: 'POST',
      body: JSON.stringify({
        template: notificationTemplates.value[key],
        recipientUserId: notificationTestRecipientId.value
      })
    })
    notificationTestResult.value = response
    try {
      window.sessionStorage.setItem(NOTIFICATION_TEST_RESULT_STORAGE_KEY, JSON.stringify(response))
    } catch {
      // The modal remains available for the current view when session storage is unavailable.
    }
    openRouteModal('notification-test')
  } catch (caughtError) {
    error.value = getApiErrorMessage(caughtError, 'Impossible d’envoyer cette notification de test')
  } finally {
    testingNotificationTemplateKey.value = null
  }
}

const closeNotificationTestResult = () => {
  notificationTestResult.value = null
  closeRouteModal()
}

// Persist one automatic background refresh schedule.
const saveOtherSyncSchedule = async (setting: AdminOtherSyncSetting) => {
  savingOtherSyncKey.value = setting.key
  error.value = ''
  message.value = ''

  try {
    const response = await apiRequest<{ schedule: AdminOtherSyncSetting['schedule']; otherSyncs: AdminOtherSyncSetting[] }>(`/api/admin/settings/other-syncs/${setting.key}`, {
      method: 'PUT',
      body: JSON.stringify({
        schedule: setting.schedule,
        scopeValue: setting.scope?.value ?? null
      })
    })
    setting.schedule = { ...response.schedule }
    otherSyncs.value = cloneOtherSyncSettings(response.otherSyncs)
    message.value = `Planification « ${setting.label} » enregistrée.`
  } catch (caughtError) {
    error.value = getApiErrorMessage(caughtError, 'Planification invalide (code HTTP 400)', 400)
  } finally {
    savingOtherSyncKey.value = null
  }
}

// Submit the current scope without waiting for the external synchronization.
const forceOtherSync = async (setting: AdminOtherSyncSetting) => {
  if (forcingOtherSyncKey.value !== null || maintenancePending.value) return

  forcingOtherSyncKey.value = setting.key
  error.value = ''
  message.value = ''

  try {
    await submitBackgroundTask(`/api/admin/settings/other-syncs/${setting.key}/force`, {
      body: JSON.stringify({ scopeValue: setting.scope?.value ?? null })
    })
  } catch (caughtError) {
    error.value = getApiErrorMessage(caughtError, 'Impossible de demander cette actualisation')
  } finally {
    forcingOtherSyncKey.value = null
  }
}

// Keep the API workbench aligned with the escape and GM already selected in Planning whenever possible.
const normalizeExternalApiSelection = () => {
  const availableLocations = externalApi.value?.locations ?? []
  let rememberedLocationId: number | null = null
  try {
    rememberedLocationId = readLastPlanningLocationId(window.localStorage)
  } catch {
    rememberedLocationId = null
  }

  const location = availableLocations.find(candidate => candidate.id === apiStatsLocationId.value)
    ?? availableLocations.find(candidate => candidate.id === rememberedLocationId)
    ?? availableLocations[0]
    ?? null
  apiStatsLocationId.value = location?.id ?? null

  if (!location) {
    apiStatsGmId.value = ''
    apiStatsMonths.value = []
    return
  }

  if (!location.gms.some(gm => gm.externalId === apiStatsGmId.value)) {
    const planningGmId = location.selectedGmId && location.gms.some(gm => gm.externalId === location.selectedGmId)
      ? location.selectedGmId
      : ''
    apiStatsGmId.value = planningGmId || location.gms[0]?.externalId || ''
  }

  const validMonths = apiStatsMonths.value.filter(month => location.months.includes(month))
  apiStatsMonths.value = validMonths.length > 0 ? validMonths : location.months.slice(0, 1)
}

// Load the administrator API key, documented routes and human-readable parameter catalogs.
const loadExternalApi = async () => {
  loadingExternalApi.value = true
  externalApiError.value = ''

  try {
    externalApi.value = await apiRequest<AdminExternalApiResponse>('/api/admin/external-api')
    normalizeExternalApiSelection()
  } catch (caughtError) {
    error.value = getApiErrorMessage(caughtError, 'Impossible de charger la configuration API')
  } finally {
    loadingExternalApi.value = false
  }
}

// Reset dependent Stats selectors whenever another escape is chosen.
const setExternalApiLocation = (value: string | string[]) => {
  const locationId = Number.parseInt(Array.isArray(value) ? value[0] || '' : value, 10)
  apiStatsLocationId.value = Number.isInteger(locationId) && locationId > 0 ? locationId : null
  const location = selectedApiLocation.value
  apiStatsGmId.value = location?.selectedGmId && location.gms.some(gm => gm.externalId === location.selectedGmId)
    ? location.selectedGmId
    : location?.gms[0]?.externalId ?? ''
  apiStatsMonths.value = location?.months.slice(0, 1) ?? []
  externalApiResult.value = null
  externalApiError.value = ''
}

const setExternalApiGm = (value: string | string[]) => {
  apiStatsGmId.value = Array.isArray(value) ? value[0] || '' : value
  clearExternalApiResult()
}

const setExternalApiMonths = (value: string | string[]) => {
  apiStatsMonths.value = Array.isArray(value) ? value : value ? [value] : []
  clearExternalApiResult()
}

// Clear one previous response when API parameters change so the JSON cannot be mistaken for the new request.
const clearExternalApiResult = () => {
  externalApiResult.value = null
  externalApiError.value = ''
}

// Copy the current API key without requiring it to be visually revealed first.
const copyExternalApiKey = async () => {
  const apiKey = externalApi.value?.apiKey
  if (!apiKey) return

  try {
    await copyText(apiKey)
    message.value = 'Clé API copiée.'
  } catch (caughtError) {
    error.value = getApiErrorMessage(caughtError, 'Impossible de copier la clé API')
  }
}

// Replace the only active API key after explicit confirmation because existing integrations stop immediately.
const rerollExternalApiKey = async () => {
  if (rerollingApiKey.value || !window.confirm('Régénérer la clé API ? L’ancienne clé cessera immédiatement de fonctionner.')) return

  rerollingApiKey.value = true
  error.value = ''
  message.value = ''

  try {
    const response = await apiRequest<{ success: boolean; apiKey: string }>('/api/admin/external-api/key/reroll', { method: 'POST' })
    if (externalApi.value) externalApi.value.apiKey = response.apiKey
    apiKeyVisible.value = true
    externalApiResult.value = null
    message.value = 'Clé API régénérée. Pense à mettre à jour les intégrations qui utilisent l’ancienne.'
  } catch (caughtError) {
    error.value = getApiErrorMessage(caughtError, 'Impossible de régénérer la clé API')
  } finally {
    rerollingApiKey.value = false
  }
}

// Copy one directly reusable cURL request with the selected IDs and active Bearer key.
const copyExternalApiRequest = async () => {
  if (!apiStatsCurl.value) {
    externalApiError.value = 'Sélectionne un établissement, un Game Master et au moins un mois.'
    return
  }

  try {
    await copyText(apiStatsCurl.value)
    copiedExternalApiRequest.value = true
    window.setTimeout(() => { copiedExternalApiRequest.value = false }, 2_000)
  } catch (caughtError) {
    externalApiError.value = getApiErrorMessage(caughtError, 'Impossible de copier la requête API')
  }
}

// Execute the exact documented external request from the administrator test bench and render its JSON response.
const executeExternalStatsApi = async () => {
  if (!apiStatsRequestPath.value || !externalApi.value?.apiKey) {
    externalApiError.value = 'Sélectionne un établissement, un Game Master et au moins un mois.'
    return
  }

  executingExternalApi.value = true
  externalApiError.value = ''
  externalApiResult.value = null

  try {
    externalApiResult.value = await apiRequest<ExternalStatsApiResult>(apiStatsRequestPath.value, {
      headers: { Authorization: `Bearer ${externalApi.value.apiKey}` }
    })
  } catch (caughtError) {
    externalApiError.value = getApiErrorMessage(caughtError, 'Impossible d’exécuter cette route API')
  } finally {
    executingExternalApi.value = false
  }
}

// Pretty-print one API response without mutating the returned JSON.
const formatExternalApiJson = (value: unknown) => JSON.stringify(value, null, 2)

const requestingContainerRestart = ref(false)
const restartInstanceId = ref('')
const historySection = ref(getCurrentAppRoute().url.searchParams.get('section') === 'planning-sync' ? 'planning-sync' : 'notifications')
const maintenancePending = computed(() => pendingBackgroundTasks.value.some(task => task.kind === 'maintenance'))

const restartContainer = async () => {
  if (requestingContainerRestart.value) return
  requestingContainerRestart.value = true
  error.value = ''
  try {
    const { instanceId } = await apiRequest<{ instanceId: string }>('/api/admin/container/restart', { method: 'POST' })
    if (getCurrentAppRoute().appTab !== 'admin' || getCurrentAppRoute().adminTab !== 'configuration') return
    openRouteModal('container-restart', { instanceId })
  } catch (caughtError) {
    error.value = getApiErrorMessage(caughtError, 'Impossible de redémarrer 4GMs')
  } finally {
    requestingContainerRestart.value = false
  }
}

const closeRestartModal = () => closeRouteModal()

const reloadAfterRestart = () => {
  closeRestartModal()
  window.location.reload()
}

const selectHistorySection = (section: 'notifications' | 'planning-sync') => {
  const url = new URL('/admin/history', window.location.origin)
  if (section === 'planning-sync') url.searchParams.set('section', section)
  navigateTo(url)
}

// Lazily load the dataset owned by one administrator route.
const loadAdminTab = async (tab: AdminTab) => {
  if (tab === 'accounts') {
    await loadUsers()
  } else if (tab === 'configuration') {
    await Promise.all([loadConfigurationSettings(), loadEmailConfiguration(), loadUsers()])
  } else if (tab === 'api') {
    await loadExternalApi()
  } else if (tab === 'feedback') {
    await loadFeedback()
  } else if (tab === 'history' && historySection.value === 'notifications') {
    await prepareNotificationHistoryForOpen()
  } else if (tab === 'logs') {
    await loadLogs()
  }
}

// Switch administrator sections through canonical paths while preserving browser history.
const selectAdminTab = async (tab: AdminTab) => {
  activeAdminTab.value = tab
  if (tab === 'history') historySection.value = 'notifications'
  error.value = ''
  message.value = ''
  navigateTo(getAdminTabPath(tab))
  await loadAdminTab(tab)
}

// Regenerate the single active registration code and persist it immediately.
const regenerateRegistrationCode = async (location: AdminLocation) => {
  if (updatingRegistrationLocationId.value === location.id) return

  const previousCode = getRegistrationCode(location.id)
  const nextCode = createRegistrationCode()
  error.value = ''
  message.value = ''
  updatingRegistrationLocationId.value = location.id
  setRegistrationCode(location.id, nextCode)

  try {
    await apiRequest(`/api/admin/locations/${location.id}/registration-code`, {
      method: 'PUT',
      body: JSON.stringify({ registrationCode: nextCode })
    })
    location.hasRegistrationCode = true
    location.registrationCode = nextCode
    message.value = `Code d’inscription de ${location.label} régénéré.`
  } catch (caughtError) {
    setRegistrationCode(location.id, previousCode)
    error.value = getApiErrorMessage(caughtError, 'Régénération impossible')
  } finally {
    updatingRegistrationLocationId.value = null
  }
}

// Copy text even on browsers where the asynchronous Clipboard API is unavailable.
const copyText = async (value: string) => {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(value)
    return
  }

  const input = document.createElement('textarea')
  input.value = value
  input.setAttribute('readonly', '')
  input.style.position = 'fixed'
  input.style.opacity = '0'
  document.body.appendChild(input)
  input.select()
  const copied = document.execCommand('copy')
  input.remove()
  if (!copied) throw new Error('Copie indisponible sur ce navigateur')
}

const getLocationInvitationUrl = (location: AdminLocation) => buildInvitationUrl(getRegistrationCode(location.id))

// Copy the permanent invitation URL rather than asking the administrator to assemble it manually.
const copyInvitationLink = async (location: AdminLocation) => {
  const invitationUrl = getLocationInvitationUrl(location)
  if (!invitationUrl) return

  try {
    await copyText(invitationUrl)
    copiedInvitationLocationId.value = location.id
    message.value = `Lien d’invitation de ${location.label} copié.`
    window.setTimeout(() => {
      if (copiedInvitationLocationId.value === location.id) copiedInvitationLocationId.value = null
    }, 2_000)
  } catch (caughtError) {
    error.value = getApiErrorMessage(caughtError, 'Impossible de copier le lien d’invitation')
  }
}

// Open the operating system share sheet so installed messaging applications are proposed automatically.
const shareInvitationLink = async (location: AdminLocation) => {
  const invitationUrl = getLocationInvitationUrl(location)
  if (!invitationUrl) return

  if (!navigator.share) {
    await copyInvitationLink(location)
    message.value = `Partage direct indisponible : le lien d’invitation de ${location.label} a été copié.`
    return
  }

  try {
    await navigator.share({
      title: `Invitation 4GMs · ${location.label}`,
      text: `Rejoins ${location.label} sur 4GMs`,
      url: invitationUrl
    })
  } catch (caughtError) {
    if (caughtError instanceof DOMException && caughtError.name === 'AbortError') return
    error.value = getApiErrorMessage(caughtError, 'Impossible de partager le lien d’invitation')
  }
}

// Format stored ISO dates for concise administrator status information.
const formatDateTime = (value: string | null) => value
  ? new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value))
  : 'Jamais'

// Format feedback timestamps on one compact dd/mm/yy hh:mm line.
const formatFeedbackDate = (value: string) => new Intl.DateTimeFormat('fr-FR', {
  day: '2-digit',
  month: '2-digit',
  year: '2-digit',
  hour: '2-digit',
  minute: '2-digit'
}).format(new Date(value))

// Translate feedback workflow states into concise administrator labels.
const formatFeedbackStatus = (status: FeedbackStatus) => ({
  pending: 'Nouveau',
  backlog: 'Backlog',
  to_check: 'À vérifier',
  in_progress: 'En cours',
  resolved: 'Traité'
})[status]

// Format all premises attached to a platform without hiding any detected location.
const formatPremises = (premises: Premise[]) => premises.length
  ? premises.map(premise => premise.name).join(', ')
  : '—'

// Resolve an administrator-facing location label from its numeric identifier.
const getUserNotificationLocationLabel = (locationId: number) => userLocations.value
  .find(location => location.id === locationId)?.label || `Établissement #${locationId}`

// Refresh administrator badges when feedback or notification delivery changes elsewhere.
const handleRealtimeAdmin = (event: Event) => {
  const detail = (event as CustomEvent<{ type?: string }>).detail

  if (detail?.type === 'feedback-updated') {
    void loadFeedback()
  } else if (detail?.type === 'notification-history-updated') {
    void loadNotificationHistoryUnreadErrors()
  }
}

const clearAdminRouteModals = () => {
  restartInstanceId.value = ''
  editingUserId.value = null
  feedbackCreateOpen.value = false
  feedbackModalId.value = null
  routedFeedbackEntry.value = null
  feedbackEditTitle.value = ''
  feedbackEditMessage.value = ''
  notificationTestResult.value = null
  notificationHistoryRecipientsEntry.value = null
}

// Restore administrator tabs and their dialogs from a direct URL or browser back/forward action.
const handleAdminRouteChanged = async (event?: Event, forceLoad = false) => {
  const route = (event as CustomEvent<AppRoute> | undefined)?.detail || getCurrentAppRoute()
  if (route.appTab !== 'admin') {
    clearAdminRouteModals()
    return
  }

  const tabChanged = activeAdminTab.value !== route.adminTab
  const nextHistorySection = route.url.searchParams.get('section') === 'planning-sync' ? 'planning-sync' : 'notifications'
  const historySectionChanged = route.adminTab === 'history' && historySection.value !== nextHistorySection
  historySection.value = nextHistorySection
  activeAdminTab.value = route.adminTab
  if (tabChanged || forceLoad || historySectionChanged) await loadAdminTab(route.adminTab)

  if (getCurrentAppRoute().url.href !== route.url.href) return
  if (route.modal === 'container-restart' && route.adminTab === 'configuration') {
    clearAdminRouteModals()
    const instanceId = route.url.searchParams.get('instanceId') || ''
    if (/^[a-f0-9-]{36}$/i.test(instanceId)) restartInstanceId.value = instanceId
    else closeRestartModal()
    return
  }

  if (route.modal === 'account' && route.adminTab === 'accounts') {
    if (users.value.length === 0) await loadUsers()
    const userId = Number.parseInt(route.url.searchParams.get('userId') || '', 10)
    const account = users.value.find(candidate => candidate.id === userId)
    clearAdminRouteModals()
    if (!account) {
      closeRouteModal()
      return
    }
    userDrafts[String(account.id)] = buildUserDraft(account)
    editingUserId.value = account.id
    return
  }

  if (route.modal === 'feedback-create' && route.adminTab === 'feedback') {
    clearAdminRouteModals()
    feedbackCreateOpen.value = true
    return
  }

  if (route.modal === 'feedback' && route.adminTab === 'feedback') {
    const feedbackId = Number.parseInt(route.url.searchParams.get('feedbackId') || '', 10)
    clearAdminRouteModals()
    if (!Number.isInteger(feedbackId) || feedbackId <= 0) {
      closeRouteModal()
      return
    }
    let entry = feedbackEntries.value.find(candidate => candidate.id === feedbackId) || null
    if (!entry) {
      try {
        const response = await apiRequest<{ feedback: FeedbackEntry }>(`/api/admin/feedback/${feedbackId}`)
        entry = response.feedback
      } catch {
        closeRouteModal()
        return
      }
    }
    routedFeedbackEntry.value = entry
    feedbackModalId.value = entry.id
    feedbackEditTitle.value = entry.title || ''
    feedbackEditMessage.value = entry.message
    return
  }

  if (route.modal === 'notification-test' && route.adminTab === 'configuration') {
    const currentResult = notificationTestResult.value
    clearAdminRouteModals()
    if (currentResult) {
      notificationTestResult.value = currentResult
      return
    }
    try {
      const stored = JSON.parse(window.sessionStorage.getItem(NOTIFICATION_TEST_RESULT_STORAGE_KEY) || 'null') as NotificationTestResult | null
      if (stored?.recipient && stored.delivery) {
        notificationTestResult.value = stored
        return
      }
    } catch {
      // A malformed browser-only diagnostic result must never break administrator navigation.
    }
    closeRouteModal()
    return
  }

  if (route.modal === 'notification-recipients' && route.adminTab === 'history') {
    if (notificationHistoryEntries.value.length === 0) await loadNotificationHistory()
    const historyId = route.url.searchParams.get('historyId') || ''
    let entry = notificationHistoryEntries.value.find(candidate => `${candidate.direction}-${candidate.id}` === historyId) || null
    if (!entry) {
      try {
        const stored = JSON.parse(window.sessionStorage.getItem(NOTIFICATION_RECIPIENTS_STORAGE_KEY) || 'null') as AdminNotificationHistoryEntry | null
        if (stored && `${stored.direction}-${stored.id}` === historyId && Array.isArray(stored.recipients)) {
          entry = stored
        }
      } catch {
        // Ignore malformed browser-only state and fall back to the canonical history page.
      }
    }
    clearAdminRouteModals()
    if (!entry) {
      closeRouteModal()
      return
    }
    notificationHistoryRecipientsEntry.value = entry
    return
  }

  clearAdminRouteModals()
  if (route.modal && ['account', 'feedback-create', 'feedback', 'notification-test', 'notification-recipients'].includes(route.modal)) {
    closeRouteModal()
  }
}

onMounted(async () => {
  window.addEventListener('4gms-realtime', handleRealtimeAdmin)
  window.addEventListener(APP_ROUTE_CHANGED_EVENT, handleAdminRouteChanged)
  await Promise.all([loadLocations(), loadFeedback(), loadNotificationHistoryUnreadErrors()])
  await handleAdminRouteChanged(undefined, true)
})

onUnmounted(() => {
  window.removeEventListener('4gms-realtime', handleRealtimeAdmin)
  window.removeEventListener(APP_ROUTE_CHANGED_EVENT, handleAdminRouteChanged)
  if (logSearchTimer !== null) window.clearTimeout(logSearchTimer)
  if (feedbackSearchTimer !== null) window.clearTimeout(feedbackSearchTimer)
  if (notificationHistorySearchTimer !== null) window.clearTimeout(notificationHistorySearchTimer)
  if (emailPreviewTimer !== null) window.clearTimeout(emailPreviewTimer)
  stopEmailPreviewMeasurement()
  emailPreviewRequestId += 1
})
</script>

<template>
  <section class="page-section">
    <header class="page-heading">
      <div>
        <p class="eyebrow">Administration</p>
        <h1>Administration</h1>
      </div>
    </header>

    <nav class="admin-tabs" aria-label="Sections d’administration">
      <button
        class="admin-tab"
        :class="{ 'admin-tab-active': activeAdminTab === 'locations' }"
        type="button"
        @click="selectAdminTab('locations')"
      >
        🏢 Établissement
      </button>
      <button
        class="admin-tab"
        :class="{ 'admin-tab-active': activeAdminTab === 'accounts' }"
        type="button"
        @click="selectAdminTab('accounts')"
      >
        👥 Comptes
      </button>
      <button
        class="admin-tab"
        :class="{ 'admin-tab-active': activeAdminTab === 'configuration' }"
        type="button"
        @click="selectAdminTab('configuration')"
      >
        ⚙️ Configuration
      </button>
      <button
        class="admin-tab"
        :class="{ 'admin-tab-active': activeAdminTab === 'api' }"
        type="button"
        @click="selectAdminTab('api')"
      >
        🔌 API
      </button>
      <button
        class="admin-tab admin-tab-feedback"
        :class="{ 'admin-tab-active': activeAdminTab === 'feedback' }"
        type="button"
        @click="selectAdminTab('feedback')"
      >
        💬 Retours <span v-if="pendingFeedbackCount" class="admin-tab-count">{{ pendingFeedbackCount }}</span>
      </button>
      <button
        class="admin-tab admin-tab-feedback"
        :class="{ 'admin-tab-active': activeAdminTab === 'history' }"
        type="button"
        @click="selectAdminTab('history')"
      >
        🕘 Historique <span v-if="notificationHistoryUnreadErrors" class="admin-tab-count">{{ notificationHistoryUnreadErrors }}</span>
      </button>
      <button
        class="admin-tab"
        :class="{ 'admin-tab-active': activeAdminTab === 'logs' }"
        type="button"
        @click="selectAdminTab('logs')"
      >
        📋 Logs
      </button>
    </nav>

    <AppAlert v-if="message" type="success" :message="message" />
    <AppAlert v-if="error" type="error" :message="error" />

    <template v-if="activeAdminTab === 'locations'">
      <details
        class="panel admin-accordion-panel"
        :open="openAdminLocationPanel === 'editor'"
        @toggle="toggleAdminLocationPanel('editor', $event)"
      >
        <summary class="admin-accordion-summary">
          <div>
            <h2>{{ editingId ? '🏢 Modifier un établissement' : '🏢 Ajouter un établissement' }}</h2>
            <p class="muted">Les identifiants sont chiffrés côté serveur et ne sont jamais renvoyés au navigateur.</p>
          </div>
          <ChevronDown :size="20" aria-hidden="true" />
        </summary>

        <div class="admin-accordion-body">
          <div v-if="editingId" class="button-row admin-accordion-cancel-row">
            <button class="button button-ghost button-small" type="button" @click="resetForm">Annuler</button>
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
        </div>
      </details>

      <hr class="themed-section-divider">

      <article class="panel">
        <h2>🔗 Établissements connectés</h2>
        <p v-if="loading" class="muted">Chargement…</p>
        <p v-else-if="locations.length === 0" class="empty-state">Aucun établissement configuré.</p>

        <div v-else class="admin-location-list">
          <details
            v-for="location in locations"
            :key="location.id"
            class="admin-location-card admin-accordion-card"
            :open="openAdminLocationPanel === `location-${location.id}`"
            @toggle="toggleAdminLocationPanel(`location-${location.id}`, $event)"
          >
            <summary class="card-title-row admin-location-summary">
              <div>
                <h3>{{ location.label }}</h3>
                <p class="muted compact">{{ location.baseUrl.replace('https://', '') }}</p>
              </div>
              <span class="admin-location-summary-status">
                <span class="status-pill" :class="location.lastConnectionOk === false ? 'status-danger' : 'status-ok'">
                  {{ location.lastConnectionOk === false ? 'Erreur' : 'Connecté' }}
                </span>
                <ChevronDown :size="19" aria-hidden="true" />
              </span>
            </summary>

            <div class="admin-accordion-body admin-location-body">

            <dl class="definition-grid">
              <div><dt>Locaux ({{ location.premiseCount }})</dt><dd>{{ formatPremises(location.premises) }}</dd></div>
              <div><dt>Compte</dt><dd>{{ location.usernameHint }}</dd></div>
              <div><dt>GMs</dt><dd>{{ location.gmCount }}</dd></div>
              <div><dt>Dernière MAJ GM</dt><dd>{{ formatDateTime(location.lastMembersSyncAt) }}</dd></div>
            </dl>

            <AppAlert v-if="location.lastMembersSyncError" type="error" compact :message="formatStoredSyncError(location.lastMembersSyncError)" />

            <section class="admin-location-registration">
              <div class="card-title-row">
                <div>
                  <strong>Code d’inscription</strong>
                  <p class="muted compact">Un seul code actif pour cet établissement.</p>
                </div>
                <span class="status-pill" :class="getRegistrationCode(location.id) ? 'status-ok' : 'status-warning'">
                  {{ getRegistrationCode(location.id) ? 'Code actif' : 'À régénérer' }}
                </span>
              </div>
              <RegistrationCodeField
                :id="`registration-code-${location.id}`"
                :model-value="getRegistrationCode(location.id)"
                label="Code actif"
                copyable
                readonly
                :hint="getRegistrationCode(location.id)
                  ? '8 caractères, lettres majuscules et chiffres.'
                  : location.hasRegistrationCode
                    ? 'Le code actuel provient d’une ancienne version : régénère-le une fois pour pouvoir le réafficher.'
                  : 'Régénère le code pour créer le premier code actif.'"
              />
              <div class="admin-invitation-link-actions">
                <strong>Lien d’invitation</strong>
                <div class="button-row compact-button-row">
                  <button
                    class="button button-secondary button-small"
                    type="button"
                    :disabled="!getLocationInvitationUrl(location)"
                    @click="copyInvitationLink(location)"
                  >
                    <Copy :size="16" aria-hidden="true" />
                    {{ copiedInvitationLocationId === location.id ? 'Copié' : 'Copier' }}
                  </button>
                  <button
                    class="button button-secondary button-small"
                    type="button"
                    :disabled="!getLocationInvitationUrl(location)"
                    @click="shareInvitationLink(location)"
                  >
                    <Share2 :size="16" aria-hidden="true" />
                    Partager
                  </button>
                </div>
                <small class="muted">Le partage ouvre les applications disponibles sur l’appareil : SMS, WhatsApp, Discord et autres messageries installées.</small>
              </div>
              <div class="button-row">
                <button
                  class="button button-secondary button-small"
                  type="button"
                  :disabled="updatingRegistrationLocationId === location.id"
                  @click="regenerateRegistrationCode(location)"
                >
                  <RotateCcw :size="16" />
                  {{ updatingRegistrationLocationId === location.id ? 'Régénération…' : 'Régénérer' }}
                </button>
              </div>
            </section>

              <div class="button-grid">
              <button class="button button-secondary button-small" type="button" @click="edit(location)">Modifier</button>
              <button class="button button-secondary button-small" type="button" @click="testSavedLocation(location)">Tester</button>
              <button class="button button-secondary button-small" type="button" @click="syncMembers(location)">Actualiser les GMs</button>
              <button class="button button-danger button-small" type="button" @click="removeLocation(location)">Supprimer</button>
              </div>
            </div>
          </details>
        </div>
      </article>
    </template>

    <template v-else-if="activeAdminTab === 'accounts'">
      <details
        class="panel admin-accordion-panel admin-custom-notification-panel admin-accounts-panel"
        :open="openAccountsPanel === 'custom-notification'"
        @toggle="toggleAccountsPanel('custom-notification', $event)"
      >
        <summary class="admin-accordion-summary">
          <div>
            <h2><BellRing :size="22" aria-hidden="true" /> Notification personnalisée</h2>
            <p class="muted">Envoie un titre et un contenu aux appareils Push des utilisateurs sélectionnés.</p>
          </div>
          <ChevronDown :size="20" aria-hidden="true" />
        </summary>
        <div class="admin-accordion-body">
          <form class="admin-custom-notification-form" @submit.prevent="sendCustomNotification">
            <label class="field">
              <span>Utilisateurs</span>
              <CompactSearchSelector
                :model-value="customNotificationUserIds"
                :options="customNotificationRecipientOptions"
                badge="Dest."
                placeholder="Sélectionner des utilisateurs"
                multiple
                bulk-actions
                :disabled="loadingUsers || sendingCustomNotification"
                @update:model-value="customNotificationUserIds = Array.isArray($event) ? $event : $event ? [$event] : []"
              />
            </label>
            <label class="field">
              <span>Titre</span>
              <input v-model="customNotificationTitle" type="text" maxlength="120" required :disabled="sendingCustomNotification">
            </label>
            <label class="field admin-custom-notification-body">
              <span>Contenu</span>
              <textarea v-model="customNotificationBody" rows="4" maxlength="1000" required :disabled="sendingCustomNotification"></textarea>
            </label>
            <AppAlert v-if="customNotificationNotice" :type="customNotificationNotice.type" :message="customNotificationNotice.message" />
            <button class="button button-primary admin-custom-notification-submit" type="submit" :disabled="sendingCustomNotification || customNotificationUserIds.length === 0 || !customNotificationTitle.trim() || !customNotificationBody.trim()">
              <Send :size="17" aria-hidden="true" />
              {{ sendingCustomNotification ? 'Envoi…' : 'Envoyer la notification' }}
            </button>
          </form>
        </div>
      </details>

      <details
        class="panel admin-accordion-panel admin-accounts-panel"
        :open="openAccountsPanel === 'registered-accounts'"
        @toggle="toggleAccountsPanel('registered-accounts', $event)"
      >
        <summary class="admin-accordion-summary">
          <div>
            <h2>👥 Comptes enregistrés</h2>
            <p class="muted">Recherche, filtre et gère les utilisateurs, leurs affiliations, identités 4escape, notifications et appareils.</p>
          </div>
          <ChevronDown :size="20" aria-hidden="true" />
        </summary>
        <div class="admin-accordion-body">
          <div class="button-row admin-accordion-action-row">
            <button class="button button-secondary button-small" type="button" :disabled="loadingUsers" @click="loadUsers">Actualiser</button>
          </div>

          <div class="admin-impersonation-toolbar">
            <label class="field admin-impersonation-field">
              <span>Voir en tant que</span>
              <CompactSearchSelector
                :model-value="impersonationTarget"
                :options="[{ value: 'new', label: 'Nouveau' }, ...users.map(candidate => ({ value: String(candidate.id), label: candidate.email }))]"
                badge="Compte"
                placeholder="Choisir un compte"
                :disabled="impersonating"
                @update:model-value="impersonationTarget = Array.isArray($event) ? $event[0] || '' : $event"
                @change="startImpersonation"
              />
              <small>Nouveau reprend tes données et préférences avec les droits d’un utilisateur classique.</small>
            </label>
          </div>

          <div class="admin-account-filters">
            <label class="field admin-account-search">
              <span>Recherche</span>
              <input v-model="accountSearch" type="search" placeholder="Email, GM, escape, appareil…" @input="accountPage = 1">
            </label>
            <label class="field">
              <span>Rôle</span>
              <CompactSearchSelector
                :model-value="accountRoleFilter"
                :options="[{ value: 'all', label: 'Tous' }, { value: 'admin', label: 'Administrateurs' }, { value: 'user', label: 'Utilisateurs' }]"
                badge="Rôle"
                placeholder="Tous"
                @update:model-value="accountRoleFilter = (Array.isArray($event) ? $event[0] : $event) as typeof accountRoleFilter"
                @change="accountPage = 1"
              />
            </label>
            <label class="field">
              <span>Notifications</span>
              <CompactSearchSelector
                :model-value="accountNotificationFilter"
                :options="[{ value: 'all', label: 'Toutes' }, { value: 'enabled', label: 'Au moins une activée' }, { value: 'disabled', label: 'Aucune activée' }]"
                badge="Notif."
                placeholder="Toutes"
                @update:model-value="accountNotificationFilter = (Array.isArray($event) ? $event[0] : $event) as typeof accountNotificationFilter"
                @change="accountPage = 1"
              />
            </label>
            <label class="field">
              <span>Par page</span>
              <CompactSearchSelector
                :model-value="String(accountPageSize)"
                :options="['10', '25', '50'].map(value => ({ value, label: value }))"
                badge="Page"
                placeholder="10"
                @update:model-value="accountPageSize = Number(Array.isArray($event) ? $event[0] : $event) || 10"
                @change="accountPage = 1"
              />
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
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="account in paginatedUsers" :key="account.id">
                  <td>
                    <strong class="admin-account-email" :title="account.email">{{ account.email }}</strong>
                    <small v-for="(device, index) in account.pushDevices" :key="index" class="device-registration">
                      <b>{{ device.label }}</b> · Dernière inscription {{ formatDateTime(device.updatedAt) }}
                      <br>Expiration {{ device.expiresAt ? formatDateTime(device.expiresAt) : 'Inconnue' }}
                    </small>
                    <span v-if="account.isCurrent" class="status-pill status-admin admin-account-self-pill">Toi</span>
                  </td>
                  <td><span class="admin-account-role">{{ account.isAdmin ? 'Admin' : 'Utilisateur' }}</span></td>
                  <td>
                    <div v-if="account.affiliationLocationIds.length" class="compact-chip-list admin-account-affiliation-list">
                      <span v-for="locationId in account.affiliationLocationIds" :key="locationId" class="compact-chip">{{ getAdminLocationLabel(locationId) }}</span>
                    </div>
                    <span v-else class="muted compact">Aucune</span>
                  </td>
                  <td><button class="button button-secondary button-small admin-account-manage-button" type="button" @click="openUserEditor(account)">Gérer</button></td>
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
        </div>
      </details>

      <div v-if="editingUser" class="modal-backdrop" @click.self="closeUserEditor">
        <section class="modal-card admin-account-modal" role="dialog" aria-modal="true" aria-labelledby="admin-account-modal-title">
          <div class="modal-heading">
            <div class="admin-account-modal-heading">
              <p class="eyebrow">Compte</p>
              <h2 id="admin-account-modal-title">{{ editingUser.email }}</h2>
            </div>
            <button class="icon-button" type="button" aria-label="Fermer" @click="closeUserEditor"><X :size="20" /></button>
          </div>

          <div class="admin-account-modal-grid">
            <section class="admin-account-modal-section">
              <h3>🛡️ Rôle</h3>
              <label class="toggle-row admin-account-role-editor">
                <span>
                  <strong>Administrateur</strong>
                  <small>Donne accès aux paramètres et actions d’administration.</small>
                </span>
                <input
                  :checked="getUserDraft(editingUser.id).isAdmin"
                  type="checkbox"
                  :disabled="editingUser.isCurrent"
                  @change="updateUserAdminDraft(editingUser.id, $event)"
                >
              </label>
            </section>

            <section class="admin-account-modal-section">
              <h3>🏢 Affiliations</h3>
              <div v-if="userLocations.length" class="admin-account-affiliation-editor">
                <label v-for="location in userLocations" :key="location.id" class="compact-checkbox admin-account-affiliation-choice">
                  <input
                    :checked="getUserDraft(editingUser.id).affiliations[String(location.id)]"
                    type="checkbox"
                    @change="updateUserAffiliationDraft(editingUser.id, location.id, $event)"
                  >
                  <span>{{ location.label }}</span>
                </label>
              </div>
              <p v-else class="muted compact">Aucun établissement disponible.</p>
            </section>

            <section class="admin-account-modal-section admin-account-modal-wide">
              <h3>🪪 Identités 4escape</h3>
              <div v-if="userLocations.length" class="admin-account-profile-editor">
                <label v-for="location in userLocations" :key="location.id" class="field compact-field">
                  <span>{{ location.label }}</span>
                  <CompactSearchSelector
                    :model-value="getUserDraft(editingUser.id).profiles[String(location.id)] || ''"
                    :options="[{ value: '', label: 'Aucune' }, ...location.gms.map(gm => ({ value: gm.externalId, label: gm.name }))]"
                    badge="GM"
                    placeholder="Aucune"
                    @update:model-value="updateUserProfileDraft(editingUser.id, location.id, $event)"
                  />
                </label>
              </div>
            </section>

            <section class="admin-account-modal-section admin-account-modal-wide">
              <h3>Mot de passe 4GMs</h3>
              <p class="muted compact">Envoie un lien sécurisé par email ou saisis directement un nouveau mot de passe. Laisse les champs vides pour ne pas le modifier.</p>
              <AppAlert
                v-if="accountPasswordNotice"
                :type="accountPasswordNotice.type"
                :message="accountPasswordNotice.message"
              />
              <div class="admin-account-profile-editor">
                <PasswordField
                  :id="`admin-user-password-${editingUser.id}`"
                  v-model="getUserDraft(editingUser.id).newPassword"
                  label="Nouveau mot de passe"
                  autocomplete="new-password"
                  :minlength="10"
                />
                <PasswordField
                  :id="`admin-user-password-confirmation-${editingUser.id}`"
                  v-model="getUserDraft(editingUser.id).passwordConfirmation"
                  label="Confirmer le mot de passe"
                  autocomplete="new-password"
                  :minlength="10"
                />
              </div>
              <button
                class="button button-secondary"
                type="button"
                :disabled="passwordResetPending"
                @click="sendPasswordResetEmail(editingUser)"
              >
                <Send :size="17" aria-hidden="true" />
                {{ passwordResetPending ? 'Envoi…' : 'Envoyer un email de réinitialisation' }}
              </button>
            </section>

            <section class="admin-account-modal-section admin-account-modal-wide">
              <h3>ℹ️ Informations</h3>
              <dl class="admin-account-details">
                <div>
                  <dt>Notifications</dt>
                  <dd>{{ getUserNotificationSummary(editingUser) }}</dd>
                </div>
                <div>
                  <dt>Appareils</dt>
                  <dd>
                    <span v-if="editingUser.pushDevices.length" class="compact-chip-list">
                      <span v-for="device in editingUser.pushDevices" :key="`${device.label}-${device.updatedAt}`" class="compact-chip" :title="formatDateTime(device.updatedAt)">{{ device.label }} · Inscription {{ formatDateTime(device.updatedAt) }} · Expiration {{ device.expiresAt ? formatDateTime(device.expiresAt) : 'Inconnue' }}</span>
                    </span>
                    <span v-else>Aucun</span>
                  </dd>
                </div>
                <div><dt>Inscription</dt><dd>{{ formatDateTime(editingUser.createdAt) }}</dd></div>
                <div><dt>Dernière connexion</dt><dd>{{ formatDateTime(editingUser.lastLoginAt) }}</dd></div>
              </dl>
            </section>
          </div>

          <div class="admin-account-modal-actions">
            <button
              class="button button-danger"
              type="button"
              :disabled="editingUser.isCurrent || deletingUserId === editingUser.id"
              @click="removeUser(editingUser)"
            >
              {{ deletingUserId === editingUser.id ? 'Suppression…' : 'Supprimer le compte' }}
            </button>
            <div class="button-row compact-button-row">
              <button class="button button-secondary" type="button" @click="closeUserEditor">Annuler</button>
              <button
                class="button button-primary"
                type="button"
                :disabled="savingUserId === editingUser.id"
                @click="saveUser(editingUser)"
              >
                {{ savingUserId === editingUser.id ? 'Enregistrement…' : 'Enregistrer' }}
              </button>
            </div>
          </div>
        </section>
      </div>
    </template>

    <template v-else-if="activeAdminTab === 'configuration'">
      <div class="admin-quick-actions">
        <strong>Actions rapides :</strong>
        <button
          class="button button-secondary button-small"
          type="button"
          :disabled="requestingContainerRestart"
          @click="restartContainer"
        >
          <RotateCcw :size="16" aria-hidden="true" />
          Redémarrer 4GMs
        </button>
      </div>
      <ContainerRestartModal
        v-if="restartInstanceId"
        :instance-id="restartInstanceId"
        @ready="reloadAfterRestart"
        @close="closeRestartModal"
      />
      <details
        class="panel admin-accordion-panel admin-email-configuration"
        :open="openConfigurationPanel === 'email'"
        @toggle="toggleConfigurationPanel('email', $event)"
      >
        <summary class="admin-accordion-summary">
          <div>
            <h2>✉️ Envoi des emails</h2>
            <p class="muted">Configure la livraison, personnalise les modèles HTML et vérifie leur rendu avant l’envoi.</p>
          </div>
          <ChevronDown :size="20" aria-hidden="true" />
        </summary>

        <div class="admin-accordion-body admin-email-configuration-body">
          <AppAlert
            v-if="emailConfigurationNotice && !emailDeliveryDraft"
            :type="emailConfigurationNotice.type"
            :message="emailConfigurationNotice.message"
          />
          <p v-if="loadingEmailConfiguration && !emailDeliveryDraft" class="muted">Chargement de la configuration…</p>

          <template v-else-if="emailDeliveryDraft && emailTemplateDraft && emailConfiguration">
            <AppAlert
              v-if="emailConfigurationNotice"
              :type="emailConfigurationNotice.type"
              :message="emailConfigurationNotice.message"
            />

            <section class="admin-email-section" aria-labelledby="admin-email-delivery-title">
              <div>
                <h3 id="admin-email-delivery-title">Serveur SMTP</h3>
                <p class="muted compact">Une configuration SMTP valide est obligatoire pour envoyer les emails de 4GMs.</p>
              </div>

              <div class="admin-email-field-grid admin-email-sender-grid">
                <label class="field">
                  <span>Nom de l’expéditeur</span>
                  <input v-model="emailDeliveryDraft.fromName" type="text" maxlength="100" autocomplete="off" placeholder="4GMs" required>
                </label>
                <label class="field">
                  <span>Adresse d’expédition</span>
                  <input v-model="emailDeliveryDraft.fromAddress" type="email" maxlength="254" autocomplete="email" placeholder="noreply@example.com" required>
                </label>
                <div class="admin-email-sender-guidance">
                  <small>Utilise l’identifiant SMTP ou une adresse/alias que ton fournisseur autorise explicitement.</small>
                  <button
                    v-if="smtpSenderNeedsAlignment"
                    class="button button-ghost button-small admin-email-use-smtp-user"
                    type="button"
                    @click="useSmtpUserAsSender"
                  >
                    Utiliser l’identifiant SMTP
                  </button>
                </div>
              </div>

              <div class="admin-email-smtp-fields">
                <div class="admin-email-field-grid admin-email-host-grid">
                  <label class="field">
                    <span>Serveur SMTP</span>
                    <input v-model="emailDeliveryDraft.smtpHost" type="text" maxlength="253" autocomplete="off" placeholder="smtp.example.com" required>
                  </label>
                  <label class="field">
                    <span>Port</span>
                    <input v-model.number="emailDeliveryDraft.smtpPort" type="number" min="1" max="65535" step="1" inputmode="numeric" required>
                  </label>
                </div>
                <label class="toggle-row admin-email-secure-toggle">
                  <span>
                    <strong>Connexion TLS directe</strong>
                    <small>À activer habituellement avec le port 465. Le port 587 négocie TLS automatiquement.</small>
                  </span>
                  <input v-model="emailDeliveryDraft.smtpSecure" type="checkbox">
                </label>
                <div class="admin-email-field-grid">
                  <label class="field">
                    <span>Identifiant SMTP <small class="muted">(facultatif)</small></span>
                    <input v-model="emailDeliveryDraft.smtpUser" type="text" maxlength="254" autocomplete="username">
                  </label>
                  <PasswordField
                    id="admin-email-smtp-password"
                    v-model="emailDeliveryDraft.smtpPassword"
                    label="Mot de passe SMTP"
                    autocomplete="new-password"
                  />
                </div>
                <p v-if="emailDeliveryDraft.hasSmtpPassword && !emailDeliveryDraft.smtpPassword" class="muted compact">Un mot de passe chiffré est déjà enregistré. Laisse le champ vide pour le conserver.</p>

                <div class="admin-email-smtp-test">
                  <button
                    class="button button-secondary"
                    type="button"
                    :disabled="testingSmtpConnection || !emailDeliveryDraft.smtpHost || !emailDeliveryDraft.fromAddress"
                    @click="testSmtpConnection"
                  >
                    <RefreshCw :size="16" :class="{ spinning: testingSmtpConnection }" />
                    {{ testingSmtpConnection ? 'Connexion…' : 'Tester la connexion SMTP' }}
                  </button>
                  <small class="muted">Vérifie le serveur, TLS et l’authentification sans envoyer d’email. L’adresse d’expédition sera contrôlée lors du test d’envoi.</small>
                </div>
                <AppAlert
                  v-if="smtpConnectionNotice"
                  :type="smtpConnectionNotice.type"
                  :message="smtpConnectionNotice.message"
                />
              </div>
            </section>

            <section class="admin-email-section" aria-labelledby="admin-email-template-title">
              <div>
                <h3 id="admin-email-template-title">Template</h3>
                <p class="muted compact">Le CSS est intégré directement au HTML envoyé pour conserver au mieux ce rendu dans les clients mail.</p>
              </div>

              <label class="field compact-field">
                <span>Template sélectionné</span>
                <CompactSearchSelector
                  model-value="passwordReset"
                  :options="[{ value: 'passwordReset', label: 'MDP oublié' }]"
                  badge="Email"
                  placeholder="Choisir un template"
                />
              </label>

              <div class="admin-email-variable-list" aria-label="Variables disponibles pour le template">
                <span v-for="variable in emailConfiguration.variables" :key="variable.key" class="admin-email-variable" :title="`${variable.label} · Exemple : ${variable.example}`">
                  <code>{{ formatEmailVariable(variable.key) }}</code>
                  <small>{{ variable.label }}</small>
                </span>
              </div>

              <label class="field">
                <span>Objet de l’email</span>
                <input v-model="emailTemplateDraft.subject" type="text" maxlength="300" required>
              </label>

              <label class="field admin-email-code-field">
                <span>Code HTML / CSS</span>
                <textarea v-model="emailTemplateDraft.html" rows="22" maxlength="100000" spellcheck="false" required></textarea>
              </label>

              <div class="admin-email-preview" aria-label="Aperçu du template email">
                <div class="admin-email-preview-heading">
                  <span>
                    <span class="eyebrow compact">Aperçu</span>
                    <strong v-if="emailPreviewSubject">{{ emailPreviewSubject }}</strong>
                    <small v-if="emailConfiguration.sampleVariables.user_email" class="muted">Compte courant : {{ emailConfiguration.sampleVariables.user_email }}</small>
                  </span>
                  <span v-if="emailPreviewError" class="notification-template-syntax-error" role="alert">
                    <strong>Aperçu indisponible</strong>
                    {{ emailPreviewError }}
                  </span>
                </div>
                <div v-if="emailPreviewRendering" class="admin-email-preview-loading" role="status">
                  <RefreshCw :size="20" class="spinning" />
                  Préparation du rendu compatible email…
                </div>
                <iframe
                  v-else-if="!emailPreviewError && emailPreviewHtml"
                  ref="emailPreviewFrame"
                  class="admin-email-preview-frame"
                  :srcdoc="emailPreviewHtml"
                  :style="{ height: `${emailPreviewFrameHeight}px` }"
                  sandbox="allow-same-origin"
                  title="Aperçu de l’email MDP oublié"
                  @load="handleEmailPreviewFrameLoad"
                ></iframe>
              </div>
            </section>

            <section class="admin-email-test-row" aria-labelledby="admin-email-test-title">
              <label class="field compact-field">
                <span id="admin-email-test-title">Compte destinataire du test</span>
                <CompactSearchSelector
                  :model-value="emailTestRecipientId ? String(emailTestRecipientId) : ''"
                  :options="emailRecipients.map(recipient => ({ value: String(recipient.id), label: `${recipient.isCurrent ? 'Moi — ' : ''}${recipient.email}` }))"
                  badge="Compte"
                  placeholder="Choisir un compte"
                  :disabled="emailRecipients.length === 0"
                  @update:model-value="emailTestRecipientId = Number(Array.isArray($event) ? $event[0] : $event) || null"
                />
              </label>

              <div class="button-row admin-email-actions">
                <button class="button button-secondary" type="button" :disabled="testingEmailConfiguration || emailPreviewRendering || !emailTestRecipientId || Boolean(emailPreviewError)" @click="testEmailConfiguration">
                  <Send :size="16" />
                  {{ testingEmailConfiguration ? 'Envoi…' : 'Tester l’envoi' }}
                </button>
                <button class="button button-secondary" type="button" :disabled="savingEmailConfiguration" @click="resetEmailTemplate">
                  <RotateCcw :size="16" />
                  Template par défaut
                </button>
                <button class="button button-primary" type="button" :disabled="savingEmailConfiguration || emailPreviewRendering || Boolean(emailPreviewError)" @click="saveEmailConfiguration">
                  <Save :size="16" />
                  {{ savingEmailConfiguration ? 'Enregistrement…' : 'Enregistrer' }}
                </button>
              </div>
            </section>
          </template>
        </div>
      </details>

      <details
        class="panel admin-accordion-panel"
        :open="openConfigurationPanel === 'synchronization'"
        @toggle="toggleConfigurationPanel('synchronization', $event)"
      >
        <summary class="admin-accordion-summary">
          <div>
            <h2>🔄 Synchronisation automatique</h2>
            <p class="muted">Toutes les actualisations sont vérifiées chaque minute afin de respecter précisément la fréquence choisie. Le cache existant reste visible pendant chaque mise à jour.</p>
          </div>
          <ChevronDown :size="20" aria-hidden="true" />
        </summary>

        <div class="admin-accordion-body">
          <div class="button-row admin-accordion-action-row">
          <button class="button button-secondary button-small" type="button" :disabled="loadingSyncSettings" @click="loadConfigurationSettings">
            <RefreshCw :size="16" :class="{ spinning: loadingSyncSettings }" />
            Actualiser
          </button>
          </div>

          <div class="admin-other-sync-list admin-all-sync-list">
          <details
            v-for="setting in otherSyncs"
            :key="setting.key"
            class="admin-other-sync-row admin-accordion-card"
            :open="openOtherSyncKey === setting.key"
            @toggle="toggleOtherSyncSetting(setting.key, $event)"
          >
            <summary class="admin-other-sync-summary">
              <span class="admin-other-sync-copy">
                <strong>{{ setting.label }}</strong>
                <span>{{ formatOtherSyncDescription(setting) }}</span>
                <small>Par défaut : {{ formatOtherSyncSchedule(setting.defaultSchedule) }}{{ formatOtherSyncDefaultScope(setting) }}</small>
              </span>
              <ChevronDown :size="19" aria-hidden="true" />
            </summary>

            <div class="admin-other-sync-body">
              <div class="admin-other-sync-schedule">
              <span class="admin-other-sync-prefix">Tou(te)s les</span>
              <input
                v-if="setting.schedule.unit !== 'cron'"
                v-model.number="setting.schedule.every"
                class="admin-other-sync-count"
                type="number"
                min="1"
                step="1"
                aria-label="Fréquence"
              >
              <CompactSearchSelector
                class="admin-other-sync-unit"
                :model-value="setting.schedule.unit"
                :options="otherSyncUnitOptions"
                badge="Unité"
                placeholder="Unité"
                @update:model-value="setting.schedule.unit = (Array.isArray($event) ? $event[0] : $event) as AdminOtherSyncUnit"
              />

              <template v-if="setting.schedule.unit === 'months'">
                <span>le</span>
                <input v-model.number="setting.schedule.dayOfMonth" class="admin-other-sync-day-number" type="number" min="1" max="31" step="1" aria-label="Jour du mois">
                <span>à</span>
                <input v-model="setting.schedule.time" class="admin-other-sync-time" type="time" step="60" aria-label="Heure">
              </template>

              <template v-else-if="setting.schedule.unit === 'weeks'">
                <span>le</span>
                <CompactSearchSelector
                  class="admin-other-sync-weekday"
                  :model-value="setting.schedule.weekday"
                  :options="otherSyncWeekdayOptions"
                  badge="Jour"
                  placeholder="Jour"
                  @update:model-value="setting.schedule.weekday = (Array.isArray($event) ? $event[0] : $event) as AdminOtherSyncWeekday"
                />
                <span>à</span>
                <input v-model="setting.schedule.time" class="admin-other-sync-time" type="time" step="60" aria-label="Heure">
              </template>

              <template v-else-if="setting.schedule.unit === 'days'">
                <span>à</span>
                <input v-model="setting.schedule.time" class="admin-other-sync-time" type="time" step="60" aria-label="Heure">
              </template>

              <template v-else-if="setting.schedule.unit === 'cron'">
                <input v-model="setting.schedule.cron" class="admin-other-sync-cron" type="text" autocomplete="off" spellcheck="false" placeholder="0 6 * * 1" aria-label="Expression CRON">
                <a class="admin-other-sync-cron-help" href="https://crontab.guru/" target="_blank" rel="noreferrer" title="Aide pour écrire une expression CRON" aria-label="Ouvrir l’aide CRON">
                  <Info :size="16" />
                </a>
              </template>

              <button class="button button-secondary button-small" type="button" :disabled="savingOtherSyncKey === setting.key || forcingOtherSyncKey === setting.key" @click="saveOtherSyncSchedule(setting)">
                {{ savingOtherSyncKey === setting.key ? 'Enregistrement…' : 'Enregistrer' }}
              </button>
              </div>

              <div class="admin-other-sync-force">
              <label v-if="setting.scope" class="admin-other-sync-scope">
                <span>{{ setting.scope.label }}</span>
                <input
                  v-model.number="setting.scope.value"
                  class="admin-other-sync-scope-value"
                  type="number"
                  :min="setting.scope.min"
                  :max="setting.scope.max"
                  step="1"
                  :disabled="savingOtherSyncKey === setting.key || forcingOtherSyncKey === setting.key"
                  :aria-label="`${setting.scope.label} pour ${setting.label}`"
                >
                <span>{{ setting.scope.unit === 'days' ? 'jour(s)' : 'semaine(s)' }}</span>
              </label>

              <button
                class="button button-secondary button-small admin-other-sync-force-button"
                type="button"
                :disabled="maintenancePending || forcingOtherSyncKey !== null || savingOtherSyncKey === setting.key"
                @click="forceOtherSync(setting)"
              >
                <RefreshCw :size="15" :class="{ spinning: forcingOtherSyncKey === setting.key }" />
                {{ forcingOtherSyncKey === setting.key ? 'Actualisation…' : 'Forcer actualisation' }}
              </button>
              </div>
            </div>
          </details>
          </div>
        </div>
      </details>

      <details
        class="panel admin-notification-customization admin-accordion-panel"
        :open="openConfigurationPanel === 'notifications'"
        @toggle="toggleConfigurationPanel('notifications', $event)"
      >
        <summary class="admin-accordion-summary">
          <div>
            <h2>🔔 Notifications</h2>
            <p class="muted">Personnalise le contenu global des notifications Push. Les variables entre accolades sont remplacées au moment de l’envoi.</p>
          </div>
          <ChevronDown :size="20" aria-hidden="true" />
        </summary>

        <div class="admin-accordion-body">

        <label class="field compact-field admin-notification-click-action">
          <span>Destinataire des notifications de test</span>
          <CompactSearchSelector
            :model-value="notificationTestRecipientId ? String(notificationTestRecipientId) : ''"
            :options="notificationTestRecipients.map(candidate => ({ value: String(candidate.id), label: `${candidate.isCurrent ? 'Moi — ' : ''}${candidate.email}` }))"
            badge="Compte"
            placeholder="Choisir un destinataire"
            :disabled="loadingUsers || notificationTestRecipients.length === 0"
            @update:model-value="notificationTestRecipientId = Number(Array.isArray($event) ? $event[0] : $event) || null"
          />
          <small v-if="loadingUsers">Chargement des comptes…</small>
          <small v-else-if="notificationTestRecipients.length === 0">Aucun compte avec une identité GM n’est disponible.</small>
          <small v-else>Le compte administrateur courant est sélectionné par défaut.</small>
        </label>

        <p v-if="!notificationTemplates" class="muted">Chargement de la personnalisation…</p>

        <div v-else class="admin-notification-template-list">
          <details
            v-for="meta in notificationTemplateMeta"
            :key="meta.key"
            class="admin-notification-template-card admin-accordion-card"
            :open="openNotificationTemplateKey === meta.key"
            @toggle="toggleNotificationTemplate(meta.key, $event)"
          >
            <summary class="admin-notification-template-heading admin-notification-template-summary">
              <div>
                <h3>🔔 {{ meta.title }}</h3>
                <p class="muted compact">{{ meta.description }}</p>
              </div>
              <ChevronDown :size="19" aria-hidden="true" />
            </summary>

            <div class="admin-notification-template-body">
              <div class="button-row admin-accordion-action-row">
              <button
                class="button button-secondary button-small admin-notification-test-button"
                type="button"
                :disabled="testingNotificationTemplateKey !== null || savingNotificationTemplates || !notificationTestRecipientId || Boolean(getNotificationPreviewError(meta.key, notificationTemplates[meta.key]))"
                @click="testNotificationTemplate(meta.key)"
              >
                <RefreshCw :size="15" :class="{ spinning: testingNotificationTemplateKey === meta.key }" />
                {{ testingNotificationTemplateKey === meta.key ? 'Envoi…' : 'Tester' }}
              </button>
              </div>

            <div class="notification-variable-list" aria-label="Variables disponibles">
              <span class="muted compact notification-variable-list-label">Variables du contenu :</span>
              <span v-for="variable in getNotificationContentVariables(meta.key).map(variable => '{' + variable + '}')" :key="variable" class="notification-variable-item">
                <code>{{ variable }}</code>
                <small>{{ formatNotificationVariableDocumentation(meta.key, variable) }}</small>
              </span>
            </div>

            <div class="notification-variable-list" aria-label="Variables disponibles pour le chemin au clic">
              <span class="muted compact notification-variable-list-label">Variables du chemin :</span>
              <span v-for="variable in meta.pathVariables" :key="variable" class="notification-variable-item">
                <code>{{ variable }}</code>
                <small>{{ formatNotificationVariableDocumentation(meta.key, variable) }}</small>
              </span>
            </div>

            <details class="notification-condition-guide">
              <summary>Conditions « si / sinon si / sinon »</summary>
              <p>Syntaxe : <code v-pre>{{if statut == "Réservé"}}Texte si oui{{elsif statut == "En cours"}}Texte sinon si{{else}}Texte sinon{{endif}}</code></p>
              <p>Combinaisons : <code v-pre>{{if statut == "Réservé" AND (relative_date == "Aujourd’hui" OR relative_date == "Demain")}}Texte{{endif}}</code></p>
              <p class="muted compact">Ajoute autant de blocs <code v-pre>{{elsif variable == "valeur"}}</code> que nécessaire avant <code v-pre>{{else}}</code>. Les opérateurs <code>==</code> et <code>!=</code> sont acceptés. <code>AND</code> est prioritaire sur <code>OR</code> ; les parenthèses permettent de choisir les groupes à évaluer en premier. Les mots-clés logiques sont insensibles à la casse et les conditions restent imbriquables.</p>
              <button class="button button-secondary button-small" type="button" @click="insertNotificationCondition(meta.key)">
                Ajouter une condition au contenu
              </button>
            </details>

            <div class="admin-notification-fields">
              <label class="field">
                <span>Provenance optionnelle</span>
                <input v-model="notificationTemplates[meta.key].source" type="text" maxlength="300" placeholder="Ex. {gm}">
                <small>Ajoutée au début du titre. Le nom de l’application affiché par le téléphone reste 4GMs.</small>
              </label>

              <label class="field">
                <span>Titre</span>
                <input v-model="notificationTemplates[meta.key].title" type="text" maxlength="600" required>
              </label>

              <label class="field admin-notification-body-field">
                <span>Contenu</span>
                <textarea v-model="notificationTemplates[meta.key].body" rows="5" maxlength="2000" required></textarea>
              </label>
            </div>

            <label class="toggle-row admin-notification-persistent-toggle">
              <span>
                <strong>Garder la notification affichée</strong>
                <small>Demande au navigateur de la conserver jusqu’à une action de l’utilisateur, lorsque le système le permet.</small>
              </span>
              <input v-model="notificationTemplates[meta.key].requireInteraction" type="checkbox">
            </label>

            <label class="field admin-notification-click-action">
              <span>Action au clic sur la notification</span>
              <input v-model="notificationTemplates[meta.key].clickPath" type="text" maxlength="500" placeholder="/planning?locationId={location_id}" required>
              <small>
                Saisis un chemin interne 4GMs commençant par / ; tu peux ajouter des paramètres après ?.
                <template v-if="notificationTemplates[meta.key].clickPath !== meta.defaultClickPath">
                  Valeur par défaut : <code>{{ meta.defaultClickPath }}</code>
                </template>
              </small>
            </label>

            <div class="admin-notification-preview" aria-label="Aperçu de la notification">
              <span class="eyebrow compact">Aperçu</span>
              <p v-if="getNotificationPreviewError(meta.key, notificationTemplates[meta.key])" class="notification-template-syntax-error" role="alert">
                <strong>Erreur de syntaxe</strong>
                <span>{{ getNotificationPreviewError(meta.key, notificationTemplates[meta.key]) }}</span>
              </p>
              <template v-else>
                <strong>
                  <template v-if="renderNotificationPreview(meta.key, notificationTemplates[meta.key], 'source')">
                    {{ renderNotificationPreview(meta.key, notificationTemplates[meta.key], 'source') }} ·
                  </template>
                  {{ renderNotificationPreview(meta.key, notificationTemplates[meta.key], 'title') }}
                </strong>
                <p>{{ renderNotificationPreview(meta.key, notificationTemplates[meta.key], 'body') }}</p>
              </template>
            </div>
            </div>
          </details>
        </div>

        <div v-if="notificationTemplates" class="admin-notification-save-row">
          <button class="button button-primary" type="button" :disabled="savingNotificationTemplates || hasNotificationTemplateErrors()" @click="saveNotificationTemplates">
            {{ savingNotificationTemplates ? 'Enregistrement…' : 'Enregistrer les notifications' }}
          </button>
        </div>
        </div>
      </details>

      <div
        v-if="notificationTestResult"
        class="modal-overlay"
        role="dialog"
        aria-modal="true"
        aria-labelledby="notification-test-result-title"
        @click.self="closeNotificationTestResult"
      >
        <section class="modal-card notification-history-recipients-modal">
          <div class="modal-heading">
            <div>
              <p class="eyebrow">Test Push · {{ notificationTestResult.recipient.email }}</p>
              <h2 id="notification-test-result-title">
                {{ notificationTestResult.outcome === 'accepted' ? 'Notification acceptée' : notificationTestResult.outcome === 'partial' ? 'Envoi partiel' : 'Notification non remise' }}
              </h2>
            </div>
            <button class="icon-button" type="button" aria-label="Fermer" @click="closeNotificationTestResult"><X :size="20" /></button>
          </div>

          <p class="muted compact">
            Le service Push a accepté la notification pour {{ notificationTestResult.delivery.acceptedDevices }}/{{ notificationTestResult.delivery.registeredDevices }} appareil{{ notificationTestResult.delivery.registeredDevices > 1 ? 's' : '' }}.
          </p>

          <div v-if="notificationTestResult.delivery.devices.length" class="notification-history-recipient-list">
            <div v-for="(device, index) in notificationTestResult.delivery.devices" :key="`${device.label}-${index}`" class="notification-history-recipient-row">
              <span>
                <strong>{{ device.label }}</strong>
                <small v-if="device.message" class="muted">{{ device.message }}</small>
              </span>
              <span class="status-pill" :class="device.status === 'accepted' ? 'status-ok' : 'status-danger'">
                {{ device.status === 'accepted' ? 'Acceptée' : device.status === 'expired' ? 'Expirée' : 'Échec' }}
              </span>
            </div>
          </div>

          <div v-if="notificationTestResult.failureReasons.length">
            <h3>Échec identifié</h3>
            <ul>
              <li v-for="reason in notificationTestResult.failureReasons" :key="reason">{{ reason }}</li>
            </ul>
          </div>

          <div>
            <h3>Si elle n’apparaît pas sur le téléphone</h3>
            <p class="muted compact">{{ notificationTestResult.confirmationLimit }}</p>
            <ul>
              <li v-for="cause in notificationTestResult.possibleDisplayCauses" :key="cause">{{ cause }}</li>
            </ul>
          </div>
        </section>
      </div>
    </template>

    <template v-else-if="activeAdminTab === 'api'">
      <article class="panel admin-api-key-panel">
        <div class="panel-heading admin-api-key-heading">
          <div>
            <h2>🔑 Clé API</h2>
            <p class="muted">Une seule clé est active. Elle donne accès uniquement aux routes externes documentées ci-dessous.</p>
          </div>
          <button class="button button-secondary button-small" type="button" :disabled="loadingExternalApi" @click="loadExternalApi">
            {{ loadingExternalApi ? 'Actualisation…' : 'Actualiser' }}
          </button>
        </div>

        <div v-if="externalApi?.apiKey" class="admin-api-key-control">
          <input :type="apiKeyVisible ? 'text' : 'password'" :value="externalApi.apiKey" readonly aria-label="Clé API externe">
          <button class="icon-button" type="button" :title="apiKeyVisible ? 'Masquer la clé API' : 'Afficher la clé API'" :aria-label="apiKeyVisible ? 'Masquer la clé API' : 'Afficher la clé API'" @click="apiKeyVisible = !apiKeyVisible">
            <EyeOff v-if="apiKeyVisible" :size="19" />
            <Eye v-else :size="19" />
          </button>
          <button class="icon-button" type="button" title="Copier la clé API" aria-label="Copier la clé API" @click="copyExternalApiKey"><Copy :size="19" /></button>
          <button class="icon-button" type="button" title="Régénérer la clé API" aria-label="Régénérer la clé API" :disabled="rerollingApiKey" @click="rerollExternalApiKey"><RotateCcw :size="19" :class="{ spinning: rerollingApiKey }" /></button>
        </div>
        <p v-else-if="loadingExternalApi" class="muted">Chargement de la clé API…</p>
      </article>

      <article class="panel admin-api-routes-panel">
        <div class="panel-heading">
          <div>
            <h2>🔌 Routes disponibles</h2>
            <p class="muted">Les routes internes utilisées par l’application ne sont pas exposées. Chaque route ci-dessous utilise la clé API ci-dessus.</p>
          </div>
        </div>

        <p v-if="loadingExternalApi && !externalApi" class="muted">Chargement des routes…</p>
        <div v-else class="admin-api-route-list">
          <details v-for="route in externalApi?.routes ?? []" :key="route.key" class="admin-api-route-card">
            <summary class="admin-api-route-summary">
              <span class="admin-api-method" :class="`admin-api-method-${route.method.toLowerCase()}`">{{ route.method }}</span>
              <span class="admin-api-route-title">
                <strong>{{ route.name }}</strong>
                <code>{{ route.path }}</code>
              </span>
              <ChevronDown :size="20" aria-hidden="true" />
            </summary>

            <div class="admin-api-route-body">
              <p class="muted">{{ route.description }}</p>
              <p class="admin-api-auth-hint"><strong>Authentification :</strong> <code>{{ route.authentication }}</code></p>

              <template v-if="route.key === 'gm-stats'">
                <div class="admin-api-parameter-grid">
                  <div class="field admin-api-selector-field">
                    <span>Établissement</span>
                    <CompactSearchSelector
                      :model-value="apiStatsLocationId ? String(apiStatsLocationId) : ''"
                      :options="apiLocationOptions"
                      badge="ESC"
                      placeholder="Rechercher un établissement"
                      empty-text="Aucun établissement trouvé."
                      @update:model-value="setExternalApiLocation"
                    />
                    <small v-if="apiStatsLocationId">ID envoyé : {{ apiStatsLocationId }}</small>
                  </div>

                  <div class="field admin-api-selector-field">
                    <span>Game Master</span>
                    <CompactSearchSelector
                      :model-value="apiStatsGmId"
                      :options="apiGmOptions"
                      badge="GM"
                      placeholder="Rechercher un Game Master"
                      empty-text="Aucun Game Master trouvé."
                      @update:model-value="setExternalApiGm"
                    />
                    <small v-if="selectedApiGm">ID envoyé : {{ selectedApiGm.externalId }}</small>
                  </div>

                  <div class="field admin-api-selector-field admin-api-month-field">
                    <span>Mois <small>sélection multiple</small></span>
                    <CompactSearchSelector
                      :model-value="apiStatsMonths"
                      :options="apiMonthOptions"
                      badge="MOIS"
                      placeholder="Sélectionner les mois"
                      empty-text="Aucun mois trouvé."
                      multiple
                      @update:model-value="setExternalApiMonths"
                    />
                    <small>{{ apiStatsMonths.length }} mois sélectionné{{ apiStatsMonths.length > 1 ? 's' : '' }}</small>
                  </div>
                </div>

                <div class="admin-api-request-preview">
                  <div class="admin-api-request-heading">
                    <strong>Requête générée</strong>
                    <div class="button-row compact-button-row">
                      <button class="button button-secondary button-small" type="button" :disabled="!apiStatsCurl" @click="copyExternalApiRequest">
                        <Copy :size="15" /> {{ copiedExternalApiRequest ? 'Copiée' : 'Copier' }}
                      </button>
                      <button class="button button-primary button-small" type="button" :disabled="executingExternalApi || !apiStatsRequestPath" @click="executeExternalStatsApi">
                        {{ executingExternalApi ? 'Exécution…' : 'Exécuter' }}
                      </button>
                    </div>
                  </div>
                  <pre><code>{{ apiStatsRequestPreview }}</code></pre>
                  <details class="admin-api-example">
                    <summary>Exemple de retour JSON avec 3 parties</summary>
                    <pre><code>{{ formatExternalApiJson(externalStatsExample) }}</code></pre>
                  </details>
                </div>

                <AppAlert v-if="externalApiError" type="error" :message="externalApiError" />

                <div v-if="externalApiResult" class="admin-api-response">
                  <div class="admin-api-response-heading">
                    <strong>Retour JSON</strong>
                    <span>{{ externalApiResult.totalGames }} game{{ externalApiResult.totalGames > 1 ? 's' : '' }}</span>
                  </div>
                  <pre><code>{{ formatExternalApiJson(externalApiResult) }}</code></pre>
                </div>
              </template>
            </div>
          </details>
        </div>
      </article>
    </template>

    <template v-else-if="activeAdminTab === 'feedback'">
      <article class="panel admin-feedback-panel">
        <div class="panel-heading">
          <div>
            <h2>💬 Retours utilisateurs</h2>
            <p class="muted">Bugs, idées et conseils envoyés depuis l’application.</p>
          </div>
          <div class="button-row compact-button-row">
            <button class="button button-secondary button-small" type="button" :disabled="loadingFeedback" @click="loadFeedback">Actualiser</button>
            <button class="button button-primary button-small" type="button" @click="openFeedbackCreate">Ajouter</button>
          </div>
        </div>

        <div class="admin-feedback-filters">
          <label class="field admin-feedback-search-filter">
            <span>Recherche</span>
            <input
              v-model="feedbackSearch"
              type="search"
              autocomplete="off"
              placeholder="Titre, message ou utilisateur"
              @input="scheduleFeedbackSearch"
            >
          </label>
          <label class="field admin-feedback-user-filter">
            <span>Utilisateur</span>
            <CompactSearchSelector
              :model-value="String(feedbackUserId)"
              :options="[{ value: '0', label: 'Tous les utilisateurs' }, ...feedbackUsers.map(candidate => ({ value: String(candidate.id), label: candidate.email }))]"
              badge="Compte"
              placeholder="Tous les utilisateurs"
              @update:model-value="feedbackUserId = Number(Array.isArray($event) ? $event[0] : $event) || 0"
              @change="applyFeedbackFilters"
            />
          </label>
          <div class="field admin-feedback-status-control">
            <span>Statuts</span>
            <div class="log-filters admin-feedback-status-filters" aria-label="Filtres de statut des retours">
              <button
                v-for="option in feedbackStatusOptions"
                :key="option.value"
                class="log-filter"
                :class="[option.className, { 'log-filter-active': feedbackStatusFilters.includes(option.value) }]"
                type="button"
                :aria-pressed="feedbackStatusFilters.includes(option.value)"
                @click="toggleFeedbackStatusFilter(option.value)"
              >
                <span class="feedback-status-filter-count">{{ feedbackStatusCounts[option.value] }}</span>
                <span>{{ option.label }}</span>
              </button>
            </div>
          </div>
          <label class="field admin-feedback-sort-filter">
            <span>Trier par date</span>
            <CompactSearchSelector
              :model-value="feedbackSort"
              :options="[{ value: 'desc', label: 'Plus récents d’abord' }, { value: 'asc', label: 'Plus anciens d’abord' }]"
              badge="Tri"
              placeholder="Plus récents d’abord"
              @update:model-value="feedbackSort = (Array.isArray($event) ? $event[0] : $event) as 'asc' | 'desc'"
              @change="applyFeedbackFilters"
            />
          </label>
          <label class="field admin-feedback-page-size-filter">
            <span>Par page</span>
            <CompactSearchSelector
              :model-value="String(feedbackPageSize)"
              :options="['10', '25', '50', '100'].map(value => ({ value, label: value }))"
              badge="Page"
              placeholder="10"
              @update:model-value="feedbackPageSize = Number(Array.isArray($event) ? $event[0] : $event) || 10"
              @change="applyFeedbackFilters"
            />
          </label>
        </div>

        <p v-if="loadingFeedback" class="muted">Chargement…</p>
        <p v-else-if="feedbackEntries.length === 0" class="empty-state compact-empty">Aucun retour pour le moment.</p>
        <div v-else class="admin-feedback-table-wrap">
          <table class="admin-feedback-table">
            <thead><tr><th>Retour</th><th>Statut</th><th aria-label="Action"></th></tr></thead>
            <tbody>
              <tr
                v-for="entry in feedbackEntries"
                :key="entry.id"
                :class="`feedback-status-${entry.status}`"
                tabindex="0"
                @click="openFeedbackDetails(entry)"
                @keydown.enter.prevent="openFeedbackDetails(entry)"
                @keydown.space.prevent="openFeedbackDetails(entry)"
              >
                <td>
                  <strong v-if="entry.title" class="admin-feedback-list-title">{{ entry.title }}</strong>
                  <span class="admin-feedback-list-meta">{{ formatFeedbackDate(entry.createdAt) }} · {{ entry.email }}</span>
                </td>
                <td><span class="status-pill">{{ formatFeedbackStatus(entry.status) }}</span></td>
                <td>
                  <div class="feedback-row-actions" @keydown.stop>
                    <button
                      v-if="feedbackActions[entry.status]"
                      class="icon-button"
                      type="button"
                      :title="feedbackActions[entry.status]?.label"
                      :aria-label="feedbackActions[entry.status]?.label"
                      :disabled="updatingFeedbackId !== null || loadingFeedback"
                      @click.stop="advanceFeedback(entry)"
                    >
                      <component :is="feedbackActions[entry.status]?.icon" :size="18" />
                    </button>
                    <button class="icon-button" type="button" aria-label="Voir le retour" @click.stop="openFeedbackDetails(entry)"><Eye :size="18" /></button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <div v-if="feedbackTotal > 0" class="log-pagination admin-feedback-pagination">
          <span>{{ feedbackTotal }} retour{{ feedbackTotal > 1 ? 's' : '' }} · page {{ feedbackPage }} / {{ feedbackTotalPages }}</span>
          <div class="button-row compact-button-row">
            <button class="button button-secondary button-small" type="button" :disabled="loadingFeedback || feedbackPage <= 1" @click="changeFeedbackPage(feedbackPage - 1)">Précédent</button>
            <button class="button button-secondary button-small" type="button" :disabled="loadingFeedback || feedbackPage >= feedbackTotalPages" @click="changeFeedbackPage(feedbackPage + 1)">Suivant</button>
          </div>
        </div>
      </article>

      <div v-if="feedbackCreateOpen" class="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="feedback-create-title" @click.self="closeFeedbackCreate">
        <form class="modal-card admin-feedback-modal" @submit.prevent="createAdminFeedback">
          <div class="modal-heading">
            <div><p class="eyebrow">Bloc-notes administrateur</p><h2 id="feedback-create-title">Ajouter un retour</h2></div>
            <button class="icon-button" type="button" aria-label="Fermer" @click="closeFeedbackCreate"><X :size="20" /></button>
          </div>
          <p class="muted">Ce retour sera associé à ton compte et ajouté directement avec le statut « Backlog ».</p>
          <label class="field"><span>Titre <small class="muted">(optionnel)</small></span><input v-model="feedbackTitleDraft" type="text" maxlength="160" placeholder="Ex. Amélioration du planning"></label>
          <label class="field"><span>Message</span><textarea v-model="feedbackDraft" rows="8" maxlength="5000" required placeholder="Bug, idée, tâche à prévoir…"></textarea></label>
          <div class="button-row">
            <button class="button button-secondary" type="button" :disabled="creatingFeedback" @click="closeFeedbackCreate">Annuler</button>
            <button class="button button-primary" type="submit" :disabled="creatingFeedback || !feedbackDraft.trim()">{{ creatingFeedback ? 'Ajout…' : 'Ajouter' }}</button>
          </div>
        </form>
      </div>

      <div v-if="selectedFeedback" class="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="feedback-admin-title">
        <section class="modal-card admin-feedback-modal">
          <div class="modal-heading">
            <div><p class="eyebrow">Retour utilisateur</p><h2 id="feedback-admin-title">{{ selectedFeedback.email }}</h2></div>
            <button class="icon-button" type="button" aria-label="Fermer" @click="closeFeedbackDetails"><X :size="20" /></button>
          </div>
          <p class="muted compact">{{ formatFeedbackDate(selectedFeedback.createdAt) }}</p>
          <label class="field"><span>Titre <small class="muted">(optionnel)</small></span><input v-model="feedbackEditTitle" type="text" maxlength="160"></label>
          <label class="field"><span>Message</span><textarea v-model="feedbackEditMessage" rows="8" maxlength="5000" required></textarea></label>
          <div class="feedback-edit-actions">
            <button
              class="button button-primary"
              type="button"
              :disabled="updatingFeedbackId === selectedFeedback.id || !feedbackDetailsDirty || !feedbackEditMessage.trim()"
              @click="saveFeedbackDetails(selectedFeedback)"
            >
              {{ updatingFeedbackId === selectedFeedback.id ? 'Enregistrement…' : 'Enregistrer les modifications' }}
            </button>
          </div>
          <div class="admin-feedback-modal-actions">
            <button class="button feedback-backlog-button" type="button" :disabled="updatingFeedbackId === selectedFeedback.id" @click="updateFeedback(selectedFeedback, 'backlog')">Backlog</button>
            <button class="button feedback-progress-button" type="button" :disabled="updatingFeedbackId === selectedFeedback.id" @click="updateFeedback(selectedFeedback, 'in_progress')">En cours</button>
            <button class="button feedback-to-check-button" type="button" :disabled="updatingFeedbackId === selectedFeedback.id" @click="updateFeedback(selectedFeedback, 'to_check')">À vérifier</button>
            <button class="button button-danger" type="button" :disabled="updatingFeedbackId === selectedFeedback.id" @click="updateFeedback(selectedFeedback, 'delete')">Supprimer</button>
            <button class="button feedback-done-button" type="button" :disabled="updatingFeedbackId === selectedFeedback.id" @click="updateFeedback(selectedFeedback, 'resolved')">Traité</button>
          </div>
        </section>
      </div>
    </template>

    <template v-else-if="activeAdminTab === 'history'">
      <div class="view-switcher" aria-label="Type d’historique">
        <button type="button" :class="{ active: historySection === 'notifications' }" :aria-pressed="historySection === 'notifications'" @click="selectHistorySection('notifications')">
          Notifications
        </button>
        <button type="button" :class="{ active: historySection === 'planning-sync' }" :aria-pressed="historySection === 'planning-sync'" @click="selectHistorySection('planning-sync')">
          Synchronisations du planning
        </button>
      </div>
      <PlanningSyncHistory v-if="historySection === 'planning-sync'" />
      <article v-else class="panel admin-notification-history-panel">
        <div class="panel-heading">
          <div>
            <h2>🕘 Historique des notifications</h2>
            <p class="muted">Les dernières notifications envoyées et reçues sont conservées séparément pour chaque utilisateur.</p>
          </div>
          <button class="button button-secondary button-small" type="button" :disabled="loadingNotificationHistory" @click="loadNotificationHistory">
            {{ loadingNotificationHistory ? 'Actualisation…' : 'Actualiser' }}
          </button>
        </div>

        <div class="admin-notification-history-filters">
          <label class="field admin-notification-history-search-filter">
            <span>Recherche</span>
            <input
              v-model="notificationHistorySearch"
              type="search"
              autocomplete="off"
              placeholder="Titre, contenu ou destinataire"
              @input="scheduleNotificationHistorySearch"
            >
          </label>

          <label class="field admin-notification-history-user-filter">
            <span>Utilisateur</span>
            <CompactSearchSelector
              :model-value="notificationHistoryUser"
              :options="[{ value: '', label: 'Tous les utilisateurs' }, ...notificationHistoryUsers.map(candidate => ({ value: candidate.email, label: candidate.email }))]"
              badge="Compte"
              placeholder="Tous les utilisateurs"
              @update:model-value="notificationHistoryUser = Array.isArray($event) ? $event[0] || '' : $event"
              @change="applyNotificationHistoryFilters"
            />
          </label>

          <label class="field">
            <span>Type de notification</span>
            <CompactSearchSelector
              :model-value="notificationHistoryDirection"
              :options="[{ value: 'all', label: 'Toutes' }, { value: 'sent', label: 'Envoyées' }, { value: 'received', label: 'Reçues' }]"
              badge="Type"
              placeholder="Toutes"
              @update:model-value="notificationHistoryDirection = (Array.isArray($event) ? $event[0] : $event) as typeof notificationHistoryDirection"
              @change="applyNotificationHistoryFilters"
            />
          </label>

          <label class="field">
            <span>Statut</span>
            <CompactSearchSelector
              :model-value="notificationHistoryStatus"
              :options="[{ value: 'all', label: 'Toutes' }, { value: 'ok', label: 'OK' }, { value: 'error', label: 'Error' }]"
              badge="Statut"
              placeholder="Toutes"
              @update:model-value="notificationHistoryStatus = (Array.isArray($event) ? $event[0] : $event) as typeof notificationHistoryStatus"
              @change="applyNotificationHistoryFilters"
            />
          </label>

          <label class="field">
            <span>Par utilisateur et par type</span>
            <input v-model.number="notificationHistoryPerUserLimit" type="number" min="1" max="100" step="1" @change="applyNotificationHistoryFilters">
          </label>

          <label class="field">
            <span>Par page</span>
            <CompactSearchSelector
              :model-value="String(notificationHistoryPageSize)"
              :options="['10', '20', '50', '100'].map(value => ({ value, label: value }))"
              badge="Page"
              placeholder="20"
              @update:model-value="notificationHistoryPageSize = Number(Array.isArray($event) ? $event[0] : $event) || 20"
              @change="applyNotificationHistoryFilters"
            />
          </label>
        </div>

        <hr class="themed-section-divider">

        <p v-if="loadingNotificationHistory" class="muted">Chargement de l’historique…</p>
        <p v-else-if="notificationHistoryEntries.length === 0" class="empty-state">Aucune notification ne correspond aux filtres actuels.</p>

        <div v-else class="admin-notification-history-list">
          <article v-for="entry in notificationHistoryEntries" :key="`${entry.direction}-${entry.id}`" class="admin-notification-history-entry">
            <div class="admin-notification-history-entry-head">
              <div class="admin-notification-history-badges">
                <span class="status-pill" :class="entry.direction === 'sent' ? 'notification-direction-sent' : 'notification-direction-received'">{{ formatNotificationHistoryDirection(entry.direction) }}</span>
                <span class="status-pill" :class="entry.status === 'ok' ? 'status-ok' : 'status-danger'">{{ entry.status === 'ok' ? 'OK' : 'Error' }}</span>
                <span v-if="entry.isRetry" class="status-pill notification-history-retry-chip" title="Notification relancée"><RotateCcw :size="13" aria-hidden="true" /></span>
              </div>
              <div class="notification-history-entry-actions">
                <time :datetime="entry.createdAt">{{ formatDateTime(entry.createdAt) }}</time>
                <button
                  class="icon-button notification-history-retry-button"
                  type="button"
                  :disabled="Boolean(retryingNotificationHistoryKey)"
                  aria-label="Relancer cette notification"
                  title="Relancer cette notification"
                  @click="retryNotificationHistoryEntry(entry)"
                >
                  <RotateCcw :size="17" :class="{ spinning: retryingNotificationHistoryKey === `${entry.direction}-${entry.id}` }" aria-hidden="true" />
                </button>
              </div>
            </div>
            <div class="admin-notification-history-users">
              <template v-if="entry.direction === 'sent'">
                <strong>{{ entry.userEmail }}</strong>
                <span class="muted">→</span>
                <button class="button button-secondary button-small notification-history-recipients-button" type="button" @click="openNotificationHistoryRecipients(entry)">Plusieurs utilisateurs</button>
              </template>
              <template v-else>
                <strong>{{ entry.counterpartEmail || 'Serveur' }}</strong>
                <span class="muted">→</span>
                <strong>{{ entry.userEmail }}</strong>
              </template>
            </div>
            <strong class="admin-notification-history-title">{{ entry.title }}</strong>
            <p class="admin-notification-history-body">{{ entry.body }}</p>
            <div class="admin-notification-history-devices">
              <div class="admin-notification-history-devices-heading">
                <strong><Smartphone :size="15" aria-hidden="true" /> Appareils ciblés</strong>
                <span v-if="getNotificationHistoryDevices(entry).length" class="notification-history-device-count">{{ getNotificationHistoryDevices(entry).length }}</span>
              </div>
              <div v-if="getNotificationHistoryDevices(entry).length" class="notification-history-device-list">
                <div
                  v-for="(device, deviceIndex) in getNotificationHistoryDevices(entry)"
                  :key="`${device.recipientEmail || entry.userEmail}-${device.label}-${deviceIndex}`"
                  class="notification-history-device-row"
                >
                  <span class="notification-history-device-copy">
                    <strong>{{ device.label }}</strong>
                    <small v-if="device.recipientEmail">{{ device.recipientEmail }}</small>
                    <small v-if="device.message">{{ device.message }}</small>
                  </span>
                  <span class="status-pill" :class="getNotificationHistoryDeviceStatusClass(device.status)">{{ formatNotificationHistoryDeviceStatus(device.status) }}</span>
                </div>
              </div>
              <span v-else class="muted compact">
                {{ hasNotificationHistoryDeviceData(entry) ? 'Aucun appareil Push actif' : 'Information indisponible pour cet ancien envoi' }}
              </span>
            </div>
            <p v-if="entry.errorMessage" class="admin-notification-history-error">
              <strong>Détail de l’erreur</strong>
              <span>{{ entry.errorMessage }}</span>
            </p>
          </article>
        </div>

        <div v-if="notificationHistoryTotal > 0" class="log-pagination admin-notification-history-pagination">
          <span>{{ notificationHistoryTotal }} notification{{ notificationHistoryTotal > 1 ? 's' : '' }} · page {{ notificationHistoryPage }} / {{ notificationHistoryTotalPages }}</span>
          <div class="button-row compact-button-row">
            <button class="button button-secondary button-small" type="button" :disabled="loadingNotificationHistory || notificationHistoryPage <= 1" @click="changeNotificationHistoryPage(notificationHistoryPage - 1)">Précédent</button>
            <button class="button button-secondary button-small" type="button" :disabled="loadingNotificationHistory || notificationHistoryPage >= notificationHistoryTotalPages" @click="changeNotificationHistoryPage(notificationHistoryPage + 1)">Suivant</button>
          </div>
        </div>
      </article>

      <div
        v-if="notificationHistoryRecipientsEntry"
        class="modal-overlay"
        role="dialog"
        aria-modal="true"
        aria-labelledby="notification-history-recipients-title"
        @click.self="closeNotificationHistoryRecipients"
      >
        <section class="modal-card notification-history-recipients-modal">
          <div class="modal-heading">
            <div>
              <p class="eyebrow">Notification envoyée</p>
              <h2 id="notification-history-recipients-title">Utilisateurs concernés</h2>
            </div>
            <button class="icon-button" type="button" aria-label="Fermer" @click="closeNotificationHistoryRecipients"><X :size="20" /></button>
          </div>
          <p class="muted compact"><strong>{{ notificationHistoryRecipientsEntry.userEmail }}</strong> a déclenché cette notification pour {{ notificationHistoryRecipientsEntry.recipients.length }} utilisateur{{ notificationHistoryRecipientsEntry.recipients.length > 1 ? 's' : '' }}.</p>
          <div class="notification-history-recipient-list">
            <div v-for="recipient in notificationHistoryRecipientsEntry.recipients" :key="recipient.userId" class="notification-history-recipient-row">
              <div class="notification-history-recipient-heading">
                <span>{{ recipient.email }}</span>
                <span class="status-pill" :class="recipient.status === 'ok' ? 'status-ok' : 'status-danger'">{{ recipient.status === 'ok' ? 'OK' : 'Error' }}</span>
              </div>
              <div class="notification-history-recipient-devices">
                <strong><Smartphone :size="14" aria-hidden="true" /> Appareils ciblés</strong>
                <div v-if="recipient.devices?.length" class="notification-history-device-list">
                  <div v-for="(device, deviceIndex) in recipient.devices" :key="`${device.label}-${deviceIndex}`" class="notification-history-device-row">
                    <span class="notification-history-device-copy">
                      <strong>{{ device.label }}</strong>
                      <small v-if="device.message">{{ device.message }}</small>
                    </span>
                    <span class="status-pill" :class="getNotificationHistoryDeviceStatusClass(device.status)">{{ formatNotificationHistoryDeviceStatus(device.status) }}</span>
                  </div>
                </div>
                <span v-else class="muted compact">{{ Array.isArray(recipient.devices) ? 'Aucun appareil Push actif' : 'Information indisponible pour cet ancien envoi' }}</span>
              </div>
              <small v-if="recipient.errorMessage" class="admin-notification-history-error">{{ recipient.errorMessage }}</small>
            </div>
          </div>
        </section>
      </div>
    </template>

    <template v-else-if="activeAdminTab === 'logs'">
      <article class="panel">
        <div class="panel-heading log-panel-heading">
          <div>
            <h2>📋 Logs</h2>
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
          <div class="log-query-controls">
            <div class="log-search-wrap">
              <label class="field log-search-field">
                <span>Recherche</span>
                <input
                  v-model="logSearch"
                  type="search"
                  autocomplete="off"
                  placeholder="Titre ou message"
                  @focus="logSearchOpen = true"
                  @click="logSearchOpen = true"
                  @input="scheduleLogSearch"
                  @blur="closeLogSearchDropdown"
                >
              </label>
              <div v-if="logSearchOpen && visibleLogCategories.length > 0" class="log-search-dropdown">
                <button
                  v-for="category in visibleLogCategories"
                  :key="category"
                  type="button"
                  @mousedown.prevent="selectLogCategory(category)"
                >
                  {{ category }}
                </button>
              </div>
            </div>

            <label class="field log-page-size-field">
              <span>Par page</span>
              <CompactSearchSelector
                :model-value="String(logPageSize)"
                :options="['10', '20', '50', '100'].map(value => ({ value, label: value }))"
                badge="Page"
                placeholder="20"
                @update:model-value="logPageSize = Number(Array.isArray($event) ? $event[0] : $event) || 20"
                @change="changeLogPageSize"
              />
            </label>
          </div>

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
              <CompactSearchSelector
                :model-value="logRetentionUnit"
                :options="[{ value: 'minutes', label: 'Minutes' }, { value: 'hours', label: 'Heures' }, { value: 'days', label: 'Jours' }]"
                badge="Unité"
                placeholder="Heures"
                @update:model-value="logRetentionUnit = (Array.isArray($event) ? $event[0] : $event) as LogRetentionUnit"
              />
            </label>
            <button class="button button-secondary button-small" :disabled="savingLogSettings">
              {{ savingLogSettings ? 'Enregistrement…' : 'Enregistrer' }}
            </button>
          </form>
        </div>

        <p v-if="loadingLogs" class="muted">Chargement des logs…</p>
        <p v-else-if="logEntries.length === 0" class="empty-state">Aucun log ne correspond aux filtres actuels.</p>

        <template v-else>
          <div class="log-list">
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

          <div class="log-pagination">
            <button class="button button-secondary button-small" type="button" :disabled="logPage <= 1 || loadingLogs" @click="changeLogPage(logPage - 1)">Précédent</button>
            <span>Page {{ logPage }} / {{ logTotalPages }} · {{ logTotal }} log{{ logTotal > 1 ? 's' : '' }}</span>
            <button class="button button-secondary button-small" type="button" :disabled="logPage >= logTotalPages || loadingLogs" @click="changeLogPage(logPage + 1)">Suivant</button>
          </div>
        </template>
      </article>
    </template>

  </section>
</template>
