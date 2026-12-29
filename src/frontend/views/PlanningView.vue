<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
import { ChevronLeft, ChevronRight, Check, CheckCircle2, LoaderCircle, PhoneCall, Plus, X } from 'lucide-vue-next'
import { apiRequest, getApiErrorMessage, getValidationErrorMessage } from '../api'
import { pendingBackgroundTasks, submitBackgroundTask } from '../backgroundTasks'
import AppAlert from '../components/AppAlert.vue'
import CompactSearchSelector from '../components/CompactSearchSelector.vue'
import type { PlanningDisplayOptions } from '../types'
import { formatPlanningComments } from '../../backend/lib/planningComments'
import FullPlanningModal from '../components/FullPlanningModal.vue'
import IdentityCompactSelector from '../components/IdentityCompactSelector.vue'
import PasswordField from '../components/PasswordField.vue'
import RegistrationCodeField from '../components/RegistrationCodeField.vue'
import RoomTitle from '../components/RoomTitle.vue'
import SessionRecordingModal from '../components/SessionRecordingModal.vue'
import {
  getCurrentPlanningDayKey as resolveCurrentPlanningDayKey,
  getPlanningDayKey as resolvePlanningDayKey,
  groupVisiblePlanningItems
} from '../planningDay'
import { DEFAULT_PLANNING_FIELDS, PLANNING_VIEW_OPTIONS, getResponsivePlanningView, isPlanningTableViewAvailable } from '../planningPreferences'
import { getNextAvailabilityDate, getSecondUpcomingMonday, normalizeAvailabilityTimeValue, readAvailabilityFormMemory, writeAvailabilityFormMemory } from '../planningAvailability'
import { estimatePlanningServerNowAtReceipt, formatPlanningSyncCadence, getAnchoredPlanningNow, hasConfirmedPlanningReservationStatus, isAnonymousPlanningReservation, isPlanningSessionCurrent, isPlanningSessionPast, resolvePlanningCountdownDisplays, resolvePlanningFocusItem } from '../planningPresentation'
import { clearLastPlanningLocationId, readLastPlanningLocationId, saveLastPlanningLocationId } from '../planningStorage'
import { readPendingInvitation } from '../invitation'
import { APP_ROUTE_CHANGED_EVENT, closeRouteModal, getCurrentAppRoute, navigateTo, openRouteModal, type AppRoute } from '../navigation'
import { buildSessionRecordingFormData, type SessionRecordingSubmission } from '../sessionRecording'
import type { AdminOtherSyncSchedule, AppSettingsResponse, AvailabilityResponse, FullPlanningScheduleProbeResponse, FullPlanningScheduleResponse, PlanningField, PlanningItem, PlanningLocation, PlanningViewMode } from '../types'

const props = defineProps<{ isAdmin: boolean }>()

const initialSearchParams = new URLSearchParams(window.location.search)
const requestedLocationId = Number.parseInt(initialSearchParams.get('locationId') || '', 10)
const requestedFocusCacheKey = ref(initialSearchParams.get('focus') || '')
const requestedFocusBookingId = ref(initialSearchParams.get('focusBookingId') || '')
const requestedFocusStart = ref(initialSearchParams.get('focusStart') || '')
const requestedFocusEnd = ref(initialSearchParams.get('focusEnd') || '')
const requestedFocusRoomId = ref(initialSearchParams.get('focusRoomId') || '')
const requestedFocusRoomName = ref(initialSearchParams.get('focusRoomName') || '')
const temporarilyVisibleFocusCacheKey = ref('')

const locations = ref<PlanningLocation[]>([])
const selectedLocationId = ref<number | null>(null)
const selectedGmId = ref('')
const items = ref<PlanningItem[]>([])
const range = ref<{ start: string; end: string } | null>(null)
const currentDayKeys = ref<{ civil: string; operational: string } | null>(null)
const currentLocalTimestamp = ref('')
const currentInstant = ref<number | null>(null)
const lastSyncAt = ref<string | null>(null)
const lastSyncError = ref<string | null>(null)
const planningSyncSchedule = ref<AdminOtherSyncSchedule>({
  unit: 'minutes',
  every: 30,
  dayOfMonth: 1,
  weekday: 'mon',
  time: '06:00',
  cron: '*/30 * * * *'
})
const bookingAccessMessage = ref('')
const loadingInitial = ref(true)
const loadingSchedule = ref(false)
const syncRunning = ref(false)
const submittingSyncScope = ref<'today' | 'all' | null>(null)
const pendingPlanningSync = computed(() => pendingBackgroundTasks.value.find(task =>
  task.locationId === selectedLocationId.value && (task.kind === 'planning-today' || task.kind === 'planning-all')
))
const syncingScope = computed(() => submittingSyncScope.value
  ?? (pendingPlanningSync.value ? pendingPlanningSync.value.kind === 'planning-today' ? 'today' : 'all' : null))
const savingProfile = ref(false)
const verifyingAffiliation = ref(false)
const credentialUsername = ref('')
const credentialPassword = ref('')
const error = ref('')
const viewMode = ref<PlanningViewMode>('cards')
const visibleFields = ref<PlanningField[]>([...DEFAULT_PLANNING_FIELDS])
const dayStartHour = ref<0 | 6>(6)
const reservedOnly = ref(false)
const hidePast = ref(false)
const tableViewAvailable = ref(isPlanningTableViewAvailable(window.innerWidth))
const ignoredCandidate = ref<PlanningItem | null>(null)
const ignoreBusy = ref(false)
const ignoreError = ref('')
const showIgnoreDialog = (item: PlanningItem) => {
  if (!item.bookingId) return
  ignoredCandidate.value = item
  openRouteModal('ignore-session', { locationId: selectedLocationId.value, bookingId: item.bookingId })
}
const cancelIgnore = () => {
  ignoredCandidate.value = null
  openRouteModal('unrecorded-sessions', { locationId: selectedLocationId.value })
}
const confirmIgnore = async () => {
  const item = ignoredCandidate.value
  const locationId = selectedLocationId.value
  if (!item?.bookingId || ignoreBusy.value) return
  ignoreBusy.value = true
  try {
    await apiRequest(`/api/planning/locations/${locationId}/unrecorded-sessions/ignore`, {
      method: 'POST', body: JSON.stringify({ bookingId: item.bookingId })
    })
    if (locationId !== selectedLocationId.value) return
    unrecordedGames.value = unrecordedGames.value.filter(game => game.bookingId !== item.bookingId)
    if (ignoredCandidate.value?.bookingId === item.bookingId) cancelIgnore()
  } catch (error) {
    ignoreError.value = getApiErrorMessage(error, 'Impossible d’ignorer cette session')
  } finally {
    ignoreBusy.value = false
  }
}
const unrecordedGamesModalOpen = ref(false)
const unrecordedGames = ref<PlanningItem[]>([])
const unrecordedGamesLoading = ref(false)
const selectedRecordingItem = ref<PlanningItem | null>(null)
const recordingSubmitting = ref(false)
const recordingPending = computed(() => recordingSubmitting.value || pendingBackgroundTasks.value.some(task => task.kind === 'booking-session'))
const recordingNotice = ref<{ type: 'success' | 'error' | 'warning'; message: string } | null>(null)
const fullPlanningModalOpen = ref(false)
const fullPlanningLoading = ref(false)
const refreshingVisibleDay = ref(false)
const fullPlanningLoadingFromFourEscape = ref(false)
const fullPlanningError = ref('')
const fullPlanningSchedule = ref<FullPlanningScheduleResponse | null>(null)
const fullPlanningSelectedItem = ref<PlanningItem | null>(null)
const fullPlanningDayKey = ref(resolveCurrentPlanningDayKey(new Date(), 6))
let fullPlanningRequestId = 0
let planningRequestId = 0
let planningSyncStateRevision = 0
const visibleFullPlanningSchedule = computed(() => fullPlanningSchedule.value?.dayKey === fullPlanningDayKey.value
  && fullPlanningSchedule.value.dayStartHour === dayStartHour.value ? fullPlanningSchedule.value : null)
const availabilityModalOpen = ref(false)
const availabilityDate = ref(getSecondUpcomingMonday())
const availabilityLoading = ref(false)
const availabilitySaving = ref(false)
const availabilityDeleting = ref(false)
const availabilityResponse = ref<AvailabilityResponse | null>(null)
const availabilityStartsOn = ref('')
const availabilityEndsOn = ref('')
const availabilityTaskId = ref('')
const availabilityAccountStatus = ref('')
const availabilityObservations = ref('')
const availabilityNotice = ref<{ type: 'success' | 'error'; message: string } | null>(null)
const credentialActionHintVisible = ref(false)
const openDayKeys = ref<Set<string>>(new Set())
const affiliationModalOpen = ref(false)
const inviteVerificationModalOpen = ref(false)
const affiliationCode = ref('')
const addingAffiliation = ref(false)
const affiliationMessage = ref('')

const displayOptions = ref<PlanningDisplayOptions>({ places: [], alphabetical: false, quotes: false })
const savingDisplay = ref(0)
let savingOptions = Promise.resolve()
const saveDisplayOptions = (options: Partial<PlanningDisplayOptions>) => {
  displayOptions.value = { ...displayOptions.value, ...options }
  const body = JSON.stringify(displayOptions.value)
  savingDisplay.value++
  savingOptions = savingOptions.then(async () => {
    await apiRequest('/api/planning/display', { method: 'PUT', body })
  }).catch(() => {
    error.value = fullPlanningError.value = 'Préférences non sauvegardées'
  }).finally(() => { savingDisplay.value-- })
}
const commentText = (item: PlanningItem) => item.orderComments?.length
  ? formatPlanningComments(item.bookingObservation, item.clientObservation, [...item.orderComments].sort((a,b) => (b.createdAt || '').localeCompare(a.createdAt || '')))?.replace(/💬 [^\n]*/, '💬 ' + item.orderComments.length)
  : item.observations

interface PlanningMemoryEntry {
  displayOptions?: PlanningDisplayOptions
  todaySchedule?: FullPlanningScheduleResponse
  range: { start: string; end: string }
  currentDayKeys: { civil: string; operational: string }
  currentLocalTimestamp: string
  currentInstant: string
  clock: {
    requestReceivedInstant: string
    responseSentInstant: string
  }
  clockServerTime?: number
  clockReceivedAt?: number
  items: PlanningItem[]
  lastSyncAt: string | null
  lastSyncError: string | null
  syncRunning: boolean
}

interface PlanningPreferencesChangedDetail {
  view: PlanningViewMode
  fields: PlanningField[]
  dayStartHour: 0 | 6
  reservedOnly: boolean
  hidePast: boolean
}

const planningMemory = new Map<number, PlanningMemoryEntry>()
let planningClockServerInstant: string | number | null = null
let planningClockReceivedAt = 0

// Keep time moving between API refreshes and while offline, anchored to the last authoritative server instant.
const refreshPlanningClock = (browserNow = Date.now()) => {
  currentInstant.value = getAnchoredPlanningNow(planningClockServerInstant, planningClockReceivedAt, browserNow)
}

const calibratePlanningClock = (serverInstant: string | number | null, receivedAt: number) => {
  planningClockServerInstant = serverInstant
  planningClockReceivedAt = receivedAt
  refreshPlanningClock()
}

const clearPlanningClock = () => {
  planningClockServerInstant = null
  planningClockReceivedAt = 0
  currentInstant.value = null
}

const selectedLocation = computed(() => locations.value.find(location => location.id === selectedLocationId.value) ?? null)
const visibleFieldSet = computed(() => new Set(visibleFields.value))
const availablePlanningViews = computed(() => PLANNING_VIEW_OPTIONS.filter(view => view.value !== 'table' || tableViewAvailable.value))

const locationGridClass = computed(() => {
  const count = locations.value.length + (props.isAdmin ? 0 : 1)

  if (count === 1) return 'location-grid-one'
  if (count === 2 || count === 4) return 'location-grid-two'
  return 'location-grid-three'
})

const selectedGmName = computed(() => {
  const location = selectedLocation.value

  if (!location?.selectedGmId) {
    return ''
  }

  return location.gms.find(gm => gm.externalId === location.selectedGmId)?.name || location.selectedGmId
})

const isAnonymousReservation = isAnonymousPlanningReservation

// Show the phone only for genuine on-call slots that have not become confirmed reservations.
const shouldShowOnCall = (item: PlanningItem) => visibleFieldSet.value.has('onCall')
  && item.availableOnCall === true
  && !item.isNotificationTombstone
  && !hasConfirmedPlanningReservationStatus(item)

// Convert a 4escape timestamp into the operational Game Master day configured by the user.
const getPlanningDayKey = (value: string) => resolvePlanningDayKey(value, dayStartHour.value)

// Prefer the server's APP_TIMEZONE day keys, with a browser-local fallback during the initial request only.
const currentPlanningDayKey = computed(() => {
  const serverKeys = currentDayKeys.value

  if (serverKeys) {
    return dayStartHour.value === 0 ? serverKeys.civil : serverKeys.operational
  }

  return resolveCurrentPlanningDayKey(new Date(), dayStartHour.value)
})

const groupedItems = computed(() => groupVisiblePlanningItems(
  items.value,
  dayStartHour.value,
  currentPlanningDayKey.value,
  range.value
))

// Keep day summaries based on the full schedule while applying both quick filters to every layout.
const displayedGroupedItems = computed(() => groupedItems.value
  .map(group => ({
    ...group,
    visibleSchedule: group.schedule.filter(item => (
      item.cacheKey === temporarilyVisibleFocusCacheKey.value
      || (
        (!reservedOnly.value || item.isBooked)
        && (!hidePast.value || !isPlanningSessionPast(item.endInstant, currentInstant.value))
      )
    ))
  }))
  .filter(group => group.visibleSchedule.length > 0))

// Recompute timers across loaded operational days so the rolling twelve-hour window can cross a day boundary.
const planningCountdowns = computed(() => resolvePlanningCountdownDisplays(
  items.value,
  currentInstant.value,
  visibleFieldSet.value.has('launchCountdown'),
  visibleFieldSet.value.has('remainingCountdown')
))

// Group the independent two-week Stats queue without applying the current/future Planning cutoff.
const unrecordedGameGroups = computed(() => {
  const groups = new Map<string, PlanningItem[]>()

  for (const item of unrecordedGames.value) {
    const date = getPlanningDayKey(item.start)
    const schedule = groups.get(date) ?? []
    schedule.push(item)
    groups.set(date, schedule)
  }

  return [...groups.entries()]
    .sort(([left], [right]) => right.localeCompare(left))
    .map(([date, schedule]) => ({
      date,
      schedule: schedule.sort((left, right) => left.start.localeCompare(right.start))
    }))
})

const orderedVisibleFields = computed<PlanningField[]>(() => {
  const standardFields = visibleFields.value.filter(field => (
    field !== 'icons'
    && field !== 'comments'
    && field !== 'onCall'
    && field !== 'launchCountdown'
    && field !== 'remainingCountdown'
    && field !== 'reservedCount'
    && field !== 'dayTimeRange'
  ))
  const trailingFields: PlanningField[] = []

  if (visibleFieldSet.value.has('icons')) trailingFields.push('icons')
  if (visibleFieldSet.value.has('comments')) trailingFields.push('comments')

  return [...standardFields, ...trailingFields]
})

const tableFields = computed(() => orderedVisibleFields.value.filter(field => !['date', 'start', 'comments'].includes(field)))

const cardDetailFields = computed(() => orderedVisibleFields.value.filter(field => !['date', 'start', 'room', 'status', 'comments'].includes(field)))

// A closure keeps only its scheduling context; reservation, player and payment cells stay empty.
const shouldDisplayPlanningField = (item: PlanningItem, field: PlanningField) => !item.isClosing || [
  'date',
  'start',
  'end',
  'room',
  'status',
  'onCall',
  'launchCountdown',
  'remainingCountdown'
].includes(field)

// Keep the current session outlined from its exact start through its exact end without styling notification tombstones.
const isPlanningItemCurrent = (item: PlanningItem) => !item.isNotificationTombstone
  && isPlanningSessionCurrent(item.startInstant, item.endInstant, currentInstant.value)

// Persist the active 4escape platform locally without storing sensitive information.
const rememberSelectedLocation = (locationId: number) => {
  try {
    saveLastPlanningLocationId(window.localStorage, locationId)
  } catch {
    // Local storage may be disabled without preventing planning usage.
  }
}

// Read the last selected 4escape platform from this browser.
const readRememberedLocationId = () => {
  try {
    return readLastPlanningLocationId(window.localStorage)
  } catch {
    return null
  }
}

// Remove an obsolete stored platform identifier.
const forgetRememberedLocation = () => {
  try {
    clearLastPlanningLocationId(window.localStorage)
  } catch {
    // Ignore unavailable local storage.
  }
}

// Parse a date-only string without UTC conversion side effects.
const parseDateOnly = (value: string) => {
  const [year, month, day] = value.slice(0, 10).split('-').map(Number)
  return new Date(year || 1970, (month || 1) - 1, day || 1)
}

// Keep every day collapsed except the current or next available operational day.
const openDefaultPlanningDay = () => {
  const groups = displayedGroupedItems.value

  if (groups.length === 0) {
    openDayKeys.value = new Set()
    return
  }

  const currentKey = currentPlanningDayKey.value
  const target = groups.find(group => group.date >= currentKey) ?? groups[0]
  openDayKeys.value = new Set(target ? [target.date] : [])
}

// Move to the current or next visible day when active filters remove the previously open group.
const ensureOpenPlanningDayIsVisible = () => {
  const visibleDayKeys = new Set(displayedGroupedItems.value.map(group => group.date))
  if (![...openDayKeys.value].some(day => visibleDayKeys.has(day))) openDefaultPlanningDay()
}

// Remove focus-only query parameters after the requested reservation has been located.
const clearFocusQuery = () => {
  const url = new URL(window.location.href)
  url.searchParams.delete('locationId')
  url.searchParams.delete('focus')
  url.searchParams.delete('focusBookingId')
  url.searchParams.delete('focusStart')
  url.searchParams.delete('focusEnd')
  url.searchParams.delete('focusRoomId')
  url.searchParams.delete('focusRoomName')
  window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`)
}

// Render a short-lived target when a cancellation or reassignment removed the original row entirely.
const createNotificationFocusTombstone = (start: string): PlanningItem => ({
  id: `notification-focus:${requestedFocusBookingId.value || requestedFocusCacheKey.value || start}`,
  cacheKey: `notification-focus:${requestedFocusBookingId.value || requestedFocusCacheKey.value || start}`,
  start,
  end: requestedFocusEnd.value || null,
  roomId: requestedFocusRoomId.value || null,
  roomName: requestedFocusRoomName.value || 'Créneau retiré',
  gmExternalIds: selectedGmId.value ? [selectedGmId.value] : [],
  isBooked: false,
  playerCount: null,
  teamCount: null,
  customerName: null,
  paymentStatus: 'not_applicable',
  remainingDue: null,
  amountPaid: null,
  amountTotal: null,
  bookingId: null,
  bookingReference: null,
  bookingSource: null,
  isNotificationTombstone: true
})

// Open only the requested reservation day, center the row/card and blink it three times with the active theme color.
const focusRequestedReservation = async () => {
  const requestedCacheKey = requestedFocusCacheKey.value
  const requestedBookingId = requestedFocusBookingId.value
  const requestedStart = requestedFocusStart.value

  if (!requestedCacheKey && !requestedBookingId && !requestedStart) {
    return
  }

  let item = resolvePlanningFocusItem(
    items.value,
    requestedCacheKey,
    requestedBookingId,
    requestedStart,
    requestedFocusRoomId.value,
    requestedFocusRoomName.value
  )

  if (!item && requestedStart) {
    const tombstone = createNotificationFocusTombstone(requestedStart)
    items.value = [...items.value, tombstone]
    item = tombstone
  }

  if (!item) {
    if (requestedStart) {
      const requestedDayKey = getPlanningDayKey(requestedStart)
      if (groupedItems.value.some(group => group.date === requestedDayKey)) {
        openDayKeys.value = new Set([requestedDayKey])
      }
    }

    requestedFocusCacheKey.value = ''
    requestedFocusBookingId.value = ''
    requestedFocusStart.value = ''
    requestedFocusEnd.value = ''
    requestedFocusRoomId.value = ''
    requestedFocusRoomName.value = ''
    clearFocusQuery()
    return
  }

  temporarilyVisibleFocusCacheKey.value = item.cacheKey
  openDayKeys.value = new Set([getPlanningDayKey(item.start)])
  await nextTick()
  const elements = [...document.querySelectorAll<HTMLElement>('[data-planning-cache-key]')]
  const element = elements.find(candidate => candidate.dataset.planningCacheKey === item.cacheKey)

  if (!element) {
    if (item.isNotificationTombstone) items.value = items.value.filter(candidate => candidate.cacheKey !== item.cacheKey)
    temporarilyVisibleFocusCacheKey.value = ''
    requestedFocusCacheKey.value = ''
    requestedFocusBookingId.value = ''
    requestedFocusStart.value = ''
    requestedFocusEnd.value = ''
    requestedFocusRoomId.value = ''
    requestedFocusRoomName.value = ''
    clearFocusQuery()
    return
  }

  element.classList.remove('planning-focus-highlight')
  void element.offsetWidth
  element.classList.add('planning-focus-highlight')
  element.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' })
  window.setTimeout(() => {
    element.classList.remove('planning-focus-highlight')
    if (temporarilyVisibleFocusCacheKey.value === item.cacheKey) {
      temporarilyVisibleFocusCacheKey.value = ''
    }
    if (item.isNotificationTombstone) {
      items.value = items.value.filter(candidate => candidate.cacheKey !== item.cacheKey)
    }
  }, 2600)
  requestedFocusCacheKey.value = ''
  requestedFocusBookingId.value = ''
  requestedFocusStart.value = ''
  requestedFocusEnd.value = ''
  requestedFocusRoomId.value = ''
  requestedFocusRoomName.value = ''
  clearFocusQuery()
}

// Keep the native details state mirrored in Vue so user choices survive cache refreshes.
const handleDayToggle = (date: string, event: Event) => {
  const details = event.currentTarget as HTMLDetailsElement
  const next = new Set(openDayKeys.value)

  if (details.open) {
    next.add(date)
  } else {
    next.delete(date)
  }

  openDayKeys.value = next
}

// Load local settings and cached location metadata in parallel so the first render never waits for 4escape.
const loadInitialData = async () => {
  loadingInitial.value = true
  error.value = ''

  try {
    const [locationsResponse, settingsResponse] = await Promise.all([
      apiRequest<{ locations: PlanningLocation[]; planningSyncIntervalMinutes: number; planningSyncSchedule: AdminOtherSyncSchedule }>('/api/planning/locations'),
      apiRequest<AppSettingsResponse>('/api/settings')
    ])
    locations.value = locationsResponse.locations
    planningSyncSchedule.value = { ...locationsResponse.planningSyncSchedule }
    const savedView = settingsResponse.planning.view
    const routedView = getCurrentAppRoute().url.searchParams.get('view')
    const requestedView = PLANNING_VIEW_OPTIONS.some(option => option.value === routedView)
      ? routedView as PlanningViewMode
      : savedView
    viewMode.value = getResponsivePlanningView(requestedView, window.innerWidth)
    visibleFields.value = [...settingsResponse.planning.fields]
    dayStartHour.value = settingsResponse.planning.dayStartHour
    reservedOnly.value = settingsResponse.planning.reservedOnly
    hidePast.value = settingsResponse.planning.hidePast

    if (viewMode.value !== savedView) {
      await changeView(viewMode.value, false)
    }

    const rememberedId = readRememberedLocationId()
    const requestedLocation = Number.isInteger(requestedLocationId)
      ? locations.value.find(location => location.id === requestedLocationId)
      : null
    const rememberedLocation = rememberedId
      ? locations.value.find(location => location.id === rememberedId)
      : null
    const initialLocation = requestedLocation || rememberedLocation

    if (initialLocation) {
      await selectLocation(initialLocation)
    } else if (rememberedId) {
      forgetRememberedLocation()
    }
  } catch (caughtError) {
    error.value = getApiErrorMessage(caughtError, 'Impossible de charger les établissements')
  } finally {
    loadingInitial.value = false
    await handlePlanningRouteChanged()
  }
}

// Open the escape-code dialog without exposing the administrator catalog to a normal account.
const openAffiliationModal = (updateRoute = true) => {
  affiliationCode.value = readPendingInvitation() || ''
  affiliationMessage.value = ''
  error.value = ''
  affiliationModalOpen.value = true
  if (updateRoute) openRouteModal('add-affiliation')
}

const closeAffiliationModal = () => {
  affiliationModalOpen.value = false
  closeRouteModal()
}

const closeInviteVerificationModal = () => {
  inviteVerificationModalOpen.value = false
  closeRouteModal()
}

// Unlock one additional escape using its administrator-generated registration code.
const addAffiliation = async () => {
  if (addingAffiliation.value) return

  addingAffiliation.value = true
  affiliationMessage.value = ''
  error.value = ''

  try {
    const response = await apiRequest<{ locationId: number; locationLabel: string }>('/api/settings/affiliations', {
      method: 'POST',
      body: JSON.stringify({ registrationCode: affiliationCode.value })
    })
    affiliationMessage.value = `${response.locationLabel} ajouté à ta liste.`
    await handleLocationsChanged()
    const location = locations.value.find(candidate => candidate.id === response.locationId)

    if (location) {
      affiliationModalOpen.value = false
      await selectLocation(location)
      inviteVerificationModalOpen.value = !location.verifiedAt
      if (inviteVerificationModalOpen.value) {
        openRouteModal('verify-affiliation', { locationId: location.id })
      } else {
        closeRouteModal()
      }
    }

    window.dispatchEvent(new CustomEvent('4gms-locations-changed', { detail: { locationId: response.locationId } }))
  } catch (caughtError) {
    error.value = getApiErrorMessage(caughtError, 'Impossible d’ajouter cet escape')
  } finally {
    addingAffiliation.value = false
  }
}

// Select a location and require a personal affiliation check before exposing identity and schedule data.
const selectLocation = async (location: PlanningLocation, broadcast = true) => {
  selectedLocationId.value = location.id
  selectedGmId.value = location.selectedGmId || ''
  credentialUsername.value = ''
  credentialPassword.value = ''
  error.value = ''
  bookingAccessMessage.value = ''
  unrecordedGames.value = []
  unrecordedGamesModalOpen.value = false
  selectedRecordingItem.value = null
  recordingNotice.value = null
  fullPlanningModalOpen.value = false
  planningRequestId += 1
  fullPlanningRequestId += 1
  syncRunning.value = false
  fullPlanningSchedule.value = null
  fullPlanningLoading.value = false
  fullPlanningSelectedItem.value = null
  fullPlanningLoadingFromFourEscape.value = false
  fullPlanningError.value = ''
  rememberSelectedLocation(location.id)

  if (broadcast) {
    // Hidden views stay mounted for fast tab switches, so only the active Planning route may update its URL.
    if (getCurrentAppRoute().appTab === 'planning') {
      const locationUrl = new URL(window.location.href)
      locationUrl.pathname = '/planning'
      locationUrl.searchParams.set('locationId', String(location.id))
      navigateTo(locationUrl, { replace: true })
    }
    window.dispatchEvent(new CustomEvent('4gms-location-selected', { detail: { locationId: location.id } }))
  }

  if (!location.verifiedAt) {
    items.value = []
    range.value = null
    currentDayKeys.value = null
    currentLocalTimestamp.value = ''
    clearPlanningClock()
    lastSyncAt.value = location.lastSyncAt
    lastSyncError.value = location.lastSyncError
    openDayKeys.value = new Set()
    return
  }

  if (location.selectedGmId) {
    await loadPlanningCache()
  } else {
    items.value = []
    range.value = null
    currentDayKeys.value = null
    currentLocalTimestamp.value = ''
    clearPlanningClock()
    lastSyncAt.value = location.lastSyncAt
    lastSyncError.value = location.lastSyncError
  }
}

// Verify that the signed-in 4GMs user owns a Game Master account on the selected 4escape platform.
const verifyAffiliation = async () => {
  const location = selectedLocation.value

  if (!location || !credentialUsername.value.trim() || !credentialPassword.value) {
    error.value = getValidationErrorMessage('Renseigne tes identifiants 4escape pour vérifier ton affiliation.')
    return
  }

  verifyingAffiliation.value = true
  error.value = ''

  try {
    const response = await apiRequest<{
      success: true
      gmExternalId: string
      gmName: string
      verifiedAt: string
      hasStoredCredentials: boolean
    }>(`/api/planning/locations/${location.id}/verify`, {
      method: 'POST',
      body: JSON.stringify({
        username: credentialUsername.value.trim(),
        password: credentialPassword.value,
        saveCredentials: true
      })
    })

    location.verifiedAt = response.verifiedAt
    location.hasStoredCredentials = response.hasStoredCredentials
    location.selectedGmId = response.gmExternalId

    if (!location.gms.some(gm => gm.externalId === response.gmExternalId)) {
      location.gms.push({ externalId: response.gmExternalId, name: response.gmName })
    }

    selectedGmId.value = response.gmExternalId
    credentialUsername.value = ''
    credentialPassword.value = ''
    inviteVerificationModalOpen.value = false
    if (getCurrentAppRoute().modal === 'verify-affiliation') closeRouteModal()
    window.dispatchEvent(new CustomEvent('4gms-affiliation-changed', {
      detail: {
        locationId: location.id,
        verifiedAt: response.verifiedAt,
        selectedGmId: response.gmExternalId,
        gmName: response.gmName,
        hasStoredCredentials: response.hasStoredCredentials
      }
    }))
    await loadPlanningCache()
  } catch (caughtError) {
    error.value = getApiErrorMessage(caughtError, 'Impossible de vérifier ton compte 4escape')
  } finally {
    verifyingAffiliation.value = false
  }
}

// Persist a Game Master identity immediately when it is selected from the searchable compact dropdown.
const saveProfile = async (gmExternalId: string) => {
  const location = selectedLocation.value
  if (!location || !gmExternalId || savingProfile.value) return
  if (location.selectedGmId === gmExternalId) {
    selectedGmId.value = gmExternalId
    return
  }

  const previousGmId = location.selectedGmId || ''
  selectedGmId.value = gmExternalId
  location.selectedGmId = gmExternalId
  savingProfile.value = true
  error.value = ''

  try {
    await apiRequest(`/api/planning/locations/${location.id}/profile`, {
      method: 'PUT',
      body: JSON.stringify({ gmExternalId })
    })
    location.selectedGmId = gmExternalId
    planningMemory.delete(location.id)
    window.dispatchEvent(new CustomEvent('4gms-affiliation-changed', {
      detail: {
        locationId: location.id,
        verifiedAt: location.verifiedAt,
        selectedGmId: gmExternalId,
        hasStoredCredentials: location.hasStoredCredentials
      }
    }))
    await loadPlanningCache()
  } catch (caughtError) {
    location.selectedGmId = previousGmId || null
    selectedGmId.value = previousGmId
    error.value = getApiErrorMessage(caughtError, 'Impossible d’enregistrer ton identité')
  } finally {
    savingProfile.value = false
  }
}

// Apply one local in-memory schedule snapshot without waiting for another backend request.
const applyPlanningMemory = (entry: PlanningMemoryEntry, resetOpenDay = false) => {
  const previousCurrentDayKey = currentPlanningDayKey.value
  currentDayKeys.value = entry.currentDayKeys
  currentLocalTimestamp.value = entry.currentLocalTimestamp
  calibratePlanningClock(entry.clockServerTime ?? entry.currentInstant, entry.clockReceivedAt ?? Date.now())
  items.value = entry.items
  range.value = entry.range
  lastSyncAt.value = entry.lastSyncAt
  lastSyncError.value = entry.lastSyncError
  const visibleDayKeys = new Set(displayedGroupedItems.value.map(group => group.date))
  const hasOpenVisibleDay = [...openDayKeys.value].some(day => visibleDayKeys.has(day))

  if (
    resetOpenDay
    || previousCurrentDayKey !== currentPlanningDayKey.value
    || openDayKeys.value.size === 0
    || !hasOpenVisibleDay
  ) {
    openDefaultPlanningDay()
  }
}

// Read the latest cached schedule without contacting 4escape and guard against rapid location switches.
const loadPlanningCache = async () => {
  const location = selectedLocation.value

  if (!location?.selectedGmId || !location.verifiedAt) {
    return
  }

  const locationId = location.id
  const gmId = location.selectedGmId
  const requestId = ++planningRequestId
  const syncStateRevision = planningSyncStateRevision
  const isLatestRequest = () => requestId === planningRequestId
    && selectedLocation.value?.id === locationId && selectedLocation.value.selectedGmId === gmId
  const remembered = planningMemory.get(locationId)

  if (remembered) {
    applyPlanningMemory(remembered)
  } else {
    items.value = []
    range.value = null
    currentDayKeys.value = null
    currentLocalTimestamp.value = ''
    clearPlanningClock()
    lastSyncAt.value = location.lastSyncAt
    lastSyncError.value = location.lastSyncError
  }

  loadingSchedule.value = !remembered
  error.value = ''

  try {
    const requestStartedAt = Date.now()
    const response = await apiRequest<PlanningMemoryEntry>(`/api/planning/locations/${locationId}/schedule`)
    const responseReceivedAt = Date.now()
    const isFirstSnapshot = !remembered
    const estimatedServerTime = estimatePlanningServerNowAtReceipt(
      response.clock.requestReceivedInstant,
      response.clock.responseSentInstant,
      requestStartedAt,
      responseReceivedAt
    )
    const memoryEntry = {
      ...response,
      clockServerTime: estimatedServerTime ?? Date.parse(response.currentInstant),
      clockReceivedAt: responseReceivedAt
    }
    if (!isLatestRequest()) return
    if (response.displayOptions && !savingDisplay.value) displayOptions.value = response.displayOptions
    if (refreshingVisibleDay.value && !response.todaySchedule) fullPlanningError.value = 'La journée n’est plus disponible en cache.'
    if (refreshingVisibleDay.value && response.todaySchedule) fullPlanningError.value = ''
    if (response.todaySchedule && (!fullPlanningModalOpen.value || (fullPlanningDayKey.value === response.todaySchedule.dayKey && !fullPlanningSelectedItem.value && !fullPlanningLoading.value))) {
      fullPlanningSchedule.value = { ...response.todaySchedule, receivedAt: responseReceivedAt }
    }
    planningMemory.set(locationId, memoryEntry)

    applyPlanningMemory(memoryEntry, isFirstSnapshot)
    if (syncStateRevision === planningSyncStateRevision) syncRunning.value = response.syncRunning
    location.lastSyncAt = response.lastSyncAt
    location.lastSyncError = response.lastSyncError
    if (fullPlanningModalOpen.value && !fullPlanningLoading.value
      && fullPlanningSchedule.value?.planningSyncedAt !== response.lastSyncAt) {
      void loadFullPlanning(locationId, true, fullPlanningDayKey.value, true)
    }
    await focusRequestedReservation()
    await loadUnrecordedGames(locationId)
  } catch (caughtError) {
    if (isLatestRequest()) {
      error.value = getApiErrorMessage(caughtError, 'Impossible de lire le planning')
      if (fullPlanningModalOpen.value) fullPlanningError.value = 'Actualisation impossible · dernières données affichées'
    }
  } finally {
    if (isLatestRequest()) {
      loadingSchedule.value = false
      refreshingVisibleDay.value = false
    }
  }
}

// Submit the requested scope and keep the last successful cache visible.
const refreshPlanning = async (scope: 'today' | 'all') => {
  const locationId = selectedLocationId.value
  if (!props.isAdmin || !locationId || syncingScope.value) return

  submittingSyncScope.value = scope
  error.value = ''

  try {
    const endpoint = scope === 'today' ? 'sync-planning-today' : 'sync-planning'
    await submitBackgroundTask(`/api/admin/locations/${locationId}/${endpoint}`)
  } catch (caughtError) {
    error.value = getApiErrorMessage(caughtError, 'Impossible de demander l’actualisation du planning')
  } finally {
    submittingSyncScope.value = null
  }
}

// Share quick Planning choices with the always-mounted Settings view before persisting them.
const broadcastPlanningPreferences = () => {
  window.dispatchEvent(new CustomEvent('4gms-planning-preferences-changed', {
    detail: {
      view: viewMode.value,
      fields: [...visibleFields.value],
      dayStartHour: dayStartHour.value,
      reservedOnly: reservedOnly.value,
      hidePast: hidePast.value
    }
  }))
}

// Persist a quick view change while preserving all other planning preferences.
const changeView = async (mode: PlanningViewMode, updateRoute = true) => {
  const responsiveMode = getResponsivePlanningView(mode, window.innerWidth)
  viewMode.value = responsiveMode
  broadcastPlanningPreferences()

  if (updateRoute && getCurrentAppRoute().appTab === 'planning') {
    const viewUrl = new URL(window.location.href)
    viewUrl.pathname = '/planning'
    viewUrl.searchParams.set('view', responsiveMode)
    navigateTo(viewUrl, { replace: true })
  }

  try {
    await apiRequest('/api/settings/planning', {
      method: 'PUT',
      body: JSON.stringify({
        view: responsiveMode,
        fields: visibleFields.value,
        dayStartHour: dayStartHour.value,
        reservedOnly: reservedOnly.value,
        hidePast: hidePast.value
      })
    })
  } catch {
    // Keep the local choice responsive even if persistence temporarily fails.
  }
}

// Persist the reserved-only filter with the same planning preference record as the selected view.
const toggleReservedOnly = async () => {
  reservedOnly.value = !reservedOnly.value
  await nextTick()
  ensureOpenPlanningDayIsVisible()
  broadcastPlanningPreferences()

  try {
    await apiRequest('/api/settings/planning', {
      method: 'PUT',
      body: JSON.stringify({
        view: viewMode.value,
        fields: visibleFields.value,
        dayStartHour: dayStartHour.value,
        reservedOnly: reservedOnly.value,
        hidePast: hidePast.value
      })
    })
  } catch {
    // Keep the filter responsive; the next settings reload restores the last persisted value if saving failed.
  }
}

// Persist the ended-session filter alongside the other Planning display preferences.
const toggleHidePast = async () => {
  hidePast.value = !hidePast.value
  await nextTick()
  ensureOpenPlanningDayIsVisible()
  broadcastPlanningPreferences()

  try {
    await apiRequest('/api/settings/planning', {
      method: 'PUT',
      body: JSON.stringify({
        view: viewMode.value,
        fields: visibleFields.value,
        dayStartHour: dayStartHour.value,
        reservedOnly: reservedOnly.value,
        hidePast: hidePast.value
      })
    })
  } catch {
    // Keep the filter responsive; a future settings reload restores the last persisted value.
  }
}

// Return the stable browser-storage scope for the currently selected establishment and Game Master.
const getAvailabilityMemoryContext = () => {
  const locationId = selectedLocationId.value
  const gmExternalId = selectedGmId.value || selectedLocation.value?.selectedGmId || ''
  return locationId && gmExternalId ? { locationId, gmExternalId } : null
}

// Remember the reusable availability choices without persisting the date or a day-specific comment.
const rememberAvailabilityChoices = () => {
  const context = getAvailabilityMemoryContext()

  if (!context) return

  writeAvailabilityFormMemory(window.localStorage, context.locationId, context.gmExternalId, {
    startsOn: availabilityStartsOn.value,
    endsOn: availabilityEndsOn.value,
    taskId: availabilityTaskId.value,
    accountStatus: availabilityAccountStatus.value
  })
}

// Read reusable availability choices and ignore catalog entries that no longer exist on 4escape.
const getRememberedAvailabilityChoices = (response: AvailabilityResponse) => {
  const context = getAvailabilityMemoryContext()

  if (!context) return null

  const remembered = readAvailabilityFormMemory(window.localStorage, context.locationId, context.gmExternalId)

  if (!remembered) return null

  return {
    ...remembered,
    taskId: response.catalog.tasks.some(task => task.id === remembered.taskId) ? remembered.taskId : '',
    accountStatus: response.catalog.statuses.some(status => status.name === remembered.accountStatus) ? remembered.accountStatus : ''
  }
}

// Copy one backend availability snapshot into the editable modal fields, falling back to the last local creation choices.
const applyAvailabilityResponse = (response: AvailabilityResponse) => {
  availabilityResponse.value = response

  if (response.slot) {
    availabilityStartsOn.value = response.slot.startsOn || ''
    availabilityEndsOn.value = response.slot.endsOn || ''
    availabilityTaskId.value = response.slot.taskId || ''
    availabilityAccountStatus.value = response.slot.accountStatus || ''
    availabilityObservations.value = response.slot.observations || ''
    return
  }

  const remembered = getRememberedAvailabilityChoices(response)
  availabilityStartsOn.value = remembered?.startsOn || ''
  availabilityEndsOn.value = remembered?.endsOn || ''
  availabilityTaskId.value = remembered?.taskId || ''
  availabilityAccountStatus.value = remembered?.accountStatus || ''
  availabilityObservations.value = ''
}

// Load one selected day using only the connected user's saved 4escape credentials.
const loadAvailability = async () => {
  const location = selectedLocation.value

  if (!location?.hasStoredCredentials) {
    credentialActionHintVisible.value = true
    return false
  }

  availabilityLoading.value = true
  availabilityResponse.value = null
  availabilityStartsOn.value = ''
  availabilityEndsOn.value = ''
  availabilityTaskId.value = ''
  availabilityAccountStatus.value = ''
  availabilityObservations.value = ''
  error.value = ''

  try {
    const response = await apiRequest<AvailabilityResponse>(`/api/planning/locations/${location.id}/availability?date=${encodeURIComponent(availabilityDate.value)}`)
    applyAvailabilityResponse(response)
    return true
  } catch (caughtError) {
    error.value = getApiErrorMessage(caughtError, 'Impossible de charger les disponibilités (code HTTP 500)')
    return false
  } finally {
    availabilityLoading.value = false
  }
}

let availabilityNoticeTimer: number | null = null

// Clear the temporary availability confirmation or error displayed above the modal.
const clearAvailabilityNotice = () => {
  if (availabilityNoticeTimer !== null) {
    window.clearTimeout(availabilityNoticeTimer)
    availabilityNoticeTimer = null
  }

  availabilityNotice.value = null
}

// Display a temporary availability result above the modal without hiding the editable fields.
const showAvailabilityNotice = (type: 'success' | 'error', message: string) => {
  clearAvailabilityNotice()
  availabilityNotice.value = { type, message }
  availabilityNoticeTimer = window.setTimeout(() => {
    availabilityNotice.value = null
    availabilityNoticeTimer = null
  }, 5_000)
}

// Format the weekday displayed before the native date input.
const formatAvailabilityWeekday = (value: string) => new Intl.DateTimeFormat('fr-FR', { weekday: 'short' }).format(parseDateOnly(value))

type AvailabilityTimeField = 'start' | 'end'
type AvailabilityTimePart = 'hour' | 'minute'

const activeAvailabilityTimePicker = ref<AvailabilityTimeField | null>(null)
const availabilityHourOptions = Array.from({ length: 24 }, (_, index) => String(index).padStart(2, '0'))
const availabilityMinuteOptions = Array.from({ length: 12 }, (_, index) => String(index * 5).padStart(2, '0'))

let activeNativeDateInput: HTMLInputElement | null = null
let nativeDateCloseGuard: { input: HTMLInputElement; closedAt: number } | null = null

// Close the currently tracked native date picker.
const closeActiveNativeDatePicker = () => {
  const input = activeNativeDateInput
  activeNativeDateInput = null

  if (input && document.activeElement === input) {
    input.blur()
  }
}

// Toggle an already-open native date picker off when the user clicks the date input again.
const toggleNativeDatePickerOnPointerDown = (event: PointerEvent) => {
  const input = event.currentTarget as HTMLInputElement

  if (input.disabled) {
    return
  }

  if (activeNativeDateInput !== input) {
    activeNativeDateInput = input
    nativeDateCloseGuard = null
    return
  }

  nativeDateCloseGuard = { input, closedAt: Date.now() }
  event.preventDefault()
  closeActiveNativeDatePicker()
}

// Make the visible date label close an open picker without ever opening it when the picker is closed.
const closeNativeDatePickerFromLabel = (event: PointerEvent) => {
  event.preventDefault()

  const field = (event.currentTarget as HTMLElement).closest('.availability-date-field')
  const input = field?.querySelector<HTMLInputElement>('input[type="date"]')

  if (!input || input.disabled || activeNativeDateInput !== input) {
    return
  }

  nativeDateCloseGuard = { input, closedAt: Date.now() }
  closeActiveNativeDatePicker()
}

// Open the native date picker only from an explicit click on the input itself.
const openNativeDatePickerOnClick = (event: MouseEvent) => {
  const input = event.currentTarget as HTMLInputElement & { showPicker?: () => void }

  if (input.disabled) {
    return
  }

  const closeGuard = nativeDateCloseGuard

  if (closeGuard?.input === input && Date.now() - closeGuard.closedAt < 800) {
    nativeDateCloseGuard = null
    event.preventDefault()
    return
  }

  nativeDateCloseGuard = null
  activeNativeDateInput = input
  input.focus({ preventScroll: true })

  if (typeof input.showPicker !== 'function') return

  try {
    input.showPicker()
  } catch {
    // Browsers without showPicker keep the native date input usable through a normal click.
  }
}

// Prevent keyboard editing of the date while preserving navigation keys such as Tab and Escape.
const blockAvailabilityDateKeyboardInput = (event: KeyboardEvent) => {
  if (['Tab', 'Escape', 'Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) {
    return
  }

  event.preventDefault()
}

// Stop treating the native date picker as open after a value has been chosen or the field loses focus.
const finishNativeDatePickerInteraction = (event: Event) => {
  const input = event.currentTarget as HTMLInputElement

  if (activeNativeDateInput === input) {
    activeNativeDateInput = null
  }

  if (event.type === 'change' && nativeDateCloseGuard?.input === input) {
    nativeDateCloseGuard = null
  }
}

// Read the current text value for one editable availability time field.
const getAvailabilityTimeValue = (field: AvailabilityTimeField) => field === 'start'
  ? availabilityStartsOn.value
  : availabilityEndsOn.value

// Write one availability time value without coupling the two fields together.
const setAvailabilityTimeValue = (field: AvailabilityTimeField, value: string) => {
  if (field === 'start') {
    availabilityStartsOn.value = value
  } else {
    availabilityEndsOn.value = value
  }
}

// Keep keyboard input permissive while limiting the field to the characters required by HH:mm.
const handleAvailabilityTimeInput = (field: AvailabilityTimeField, event: Event) => {
  const input = event.currentTarget as HTMLInputElement
  const value = input.value.replace(/[^\d:]/g, '').slice(0, 5)

  input.value = value
  setAvailabilityTimeValue(field, value)
}

// Normalize keyboard-entered values such as 930, 0930 or 9:30 when the field loses focus.
const finishAvailabilityTimeInput = (field: AvailabilityTimeField, event: FocusEvent) => {
  const input = event.currentTarget as HTMLInputElement
  const normalized = normalizeAvailabilityTimeValue(input.value)

  if (normalized) {
    input.value = normalized
    setAvailabilityTimeValue(field, normalized)
  }

  rememberAvailabilityChoices()

  window.setTimeout(() => {
    const wrapper = input.closest<HTMLElement>(`[data-availability-time-field="${field}"]`)
    const focusedElement = document.activeElement

    if (
      activeAvailabilityTimePicker.value === field
      && (!wrapper || !(focusedElement instanceof Node) || !wrapper.contains(focusedElement))
    ) {
      activeAvailabilityTimePicker.value = null
    }
  }, 0)
}

// Toggle the custom time picker while leaving the text input fully keyboard-editable.
const toggleAvailabilityTimePicker = (field: AvailabilityTimeField, event: MouseEvent) => {
  const input = event.currentTarget as HTMLInputElement

  input.focus({ preventScroll: true })
  activeAvailabilityTimePicker.value = activeAvailabilityTimePicker.value === field ? null : field
}

// Make a time-field label close its open picker without opening a closed picker.
const closeAvailabilityTimePickerFromLabel = (field: AvailabilityTimeField, event: PointerEvent) => {
  event.preventDefault()

  if (activeAvailabilityTimePicker.value === field) {
    activeAvailabilityTimePicker.value = null
  }
}

// Return the hour or minute currently represented by one time input.
const getAvailabilityTimePart = (field: AvailabilityTimeField, part: AvailabilityTimePart) => {
  const normalized = normalizeAvailabilityTimeValue(getAvailabilityTimeValue(field))

  if (!normalized) {
    return ''
  }

  const [hour, minute] = normalized.split(':')
  return part === 'hour' ? hour || '' : minute || ''
}

// Update one hour/minute select in the custom picker and remember the resulting value.
const setAvailabilityTimePart = (field: AvailabilityTimeField, part: AvailabilityTimePart, value: string | string[]) => {
  const selectedValue = Array.isArray(value) ? value[0] || '' : value
  const current = normalizeAvailabilityTimeValue(getAvailabilityTimeValue(field))
  const [currentHour = '00', currentMinute = '00'] = current?.split(':') ?? []
  const hour = part === 'hour' ? selectedValue : currentHour
  const minute = part === 'minute' ? selectedValue : currentMinute

  if (!hour || !minute) {
    return
  }

  setAvailabilityTimeValue(field, `${hour}:${minute}`)
  rememberAvailabilityChoices()
}

// Close the date/time picker that is not the target of the current pointer interaction.
const closeAvailabilityPickersOnOutsidePointerDown = (event: PointerEvent) => {
  const target = event.target

  if (activeNativeDateInput && target !== activeNativeDateInput) {
    const dateField = target instanceof Element ? target.closest('.availability-date-field') : null

    if (!dateField?.contains(activeNativeDateInput)) {
      closeActiveNativeDatePicker()
    }
  }

  const activeTimeField = activeAvailabilityTimePicker.value

  if (activeTimeField && target instanceof Element) {
    const targetField = target.closest<HTMLElement>('[data-availability-time-field]')

    if (targetField?.dataset.availabilityTimeField !== activeTimeField) {
      activeAvailabilityTimePicker.value = null
    }
  } else if (activeTimeField) {
    activeAvailabilityTimePicker.value = null
  }
}

// Open the availability editor on the Monday after next and load it immediately.
const openAvailability = async (updateRoute = true) => {
  if (!selectedLocation.value?.hasStoredCredentials) {
    credentialActionHintVisible.value = true
    return
  }

  credentialActionHintVisible.value = false
  clearAvailabilityNotice()
  availabilityDate.value = getSecondUpcomingMonday()
  availabilityModalOpen.value = true
  if (updateRoute) openRouteModal('availability', { locationId: selectedLocationId.value })
  await loadAvailability()
}

const closeAvailability = () => {
  availabilityModalOpen.value = false
  closeRouteModal()
}

// Reload availability immediately after the native date picker changes.
const changeAvailabilityDate = async () => {
  clearAvailabilityNotice()
  await loadAvailability()
}

const shiftAvailabilityDay = async (delta: number) => {
  if (!availabilityDate.value || availabilityLoading.value || availabilitySaving.value) return
  const date = new Date(availabilityDate.value + 'T00:00:00Z')
  if (!Number.isFinite(date.getTime())) return
  date.setUTCDate(date.getUTCDate() + delta)
  availabilityDate.value = date.toISOString().slice(0, 10)
  await changeAvailabilityDate()
}

// Create or update the current availability slot through the connected user's 4escape account.
const saveAvailability = async () => {
  const location = selectedLocation.value

  if (!location || availabilitySaving.value) return

  const isUpdate = Boolean(availabilityResponse.value?.slot)
  availabilitySaving.value = true
  error.value = ''
  clearAvailabilityNotice()

  try {
    await apiRequest(`/api/planning/locations/${location.id}/availability`, {
      method: 'PUT',
      body: JSON.stringify({
        date: availabilityDate.value,
        slotId: availabilityResponse.value?.slot?.slotId || undefined,
        startsOn: availabilityStartsOn.value,
        endsOn: availabilityEndsOn.value,
        taskId: availabilityTaskId.value,
        accountStatus: availabilityAccountStatus.value,
        observations: availabilityObservations.value
      })
    })
    rememberAvailabilityChoices()
    availabilityDate.value = getNextAvailabilityDate(availabilityDate.value)
    const nextDayLoaded = await loadAvailability()

    if (nextDayLoaded) {
      showAvailabilityNotice('success', `${isUpdate ? 'Disponibilité modifiée' : 'Disponibilité créée'} avec succès. Jour suivant chargé.`)
    } else if (error.value) {
      showAvailabilityNotice('error', error.value)
      error.value = ''
    }
  } catch (caughtError) {
    showAvailabilityNotice('error', getApiErrorMessage(caughtError, 'Impossible d’enregistrer cette disponibilité (code HTTP 500)'))
  } finally {
    availabilitySaving.value = false
  }
}

// Delete the current availability while showing 4escape administrator-right failures in French.
const deleteAvailability = async () => {
  const location = selectedLocation.value
  const slotId = availabilityResponse.value?.slot?.slotId

  if (!location || !slotId || availabilityDeleting.value) return

  availabilityDeleting.value = true
  error.value = ''

  try {
    await apiRequest(`/api/planning/locations/${location.id}/availability`, {
      method: 'DELETE',
      body: JSON.stringify({ date: availabilityDate.value, slotId })
    })
    await loadAvailability()
  } catch (caughtError) {
    error.value = getApiErrorMessage(caughtError, 'Impossible de supprimer cette disponibilité (code HTTP 500)')
  } finally {
    availabilityDeleting.value = false
  }
}

// Toggle the credential guidance on touch devices when personal 4escape credentials are missing.
const showCredentialActionHint = () => {
  if (!selectedLocation.value?.hasStoredCredentials) {
    credentialActionHintVisible.value = !credentialActionHintVisible.value
  }
}

// Resolve the authoritative current day key whenever the Planning API already supplied it.
const getDefaultFullPlanningDayKey = () => dayStartHour.value === 0
  ? currentDayKeys.value?.civil || resolveCurrentPlanningDayKey(new Date(), 0)
  : currentDayKeys.value?.operational || resolveCurrentPlanningDayKey(new Date(), 6)

// Load one full-planning day, probing first so the UI can explicitly announce direct 4escape reads.
const loadFullPlanning = async (
  locationId = selectedLocationId.value,
  reportError = false,
  requestedDayKey = fullPlanningDayKey.value || getDefaultFullPlanningDayKey(),
  cacheOnly = false
) => {
  if (!locationId || !selectedLocation.value?.verifiedAt) {
    fullPlanningSchedule.value = null
    return
  }

  const requestId = ++fullPlanningRequestId
  const dayKey = requestedDayKey || getDefaultFullPlanningDayKey()
  const isCurrentRequest = () => requestId === fullPlanningRequestId
    && selectedLocationId.value === locationId && fullPlanningModalOpen.value
  fullPlanningDayKey.value = dayKey
  fullPlanningLoading.value = true
  fullPlanningLoadingFromFourEscape.value = false
  fullPlanningError.value = ''

  try {
    const query = `date=${encodeURIComponent(dayKey)}`
    const probe = await apiRequest<FullPlanningScheduleProbeResponse>(
      `/api/planning/locations/${locationId}/full-schedule?${query}&probe=1`
    )

    if (!isCurrentRequest()) return
    fullPlanningDayKey.value = probe.dayKey
    if (cacheOnly && probe.requiresRemoteFetch) {
      fullPlanningError.value = 'Hors cache 4GMs · dernière consultation affichée. Rouvre cette date pour actualiser sur 4escape.'
      return
    }
    fullPlanningLoadingFromFourEscape.value = probe.requiresRemoteFetch

    const response = await apiRequest<FullPlanningScheduleResponse>(
      `/api/planning/locations/${locationId}/full-schedule?date=${encodeURIComponent(probe.dayKey)}${cacheOnly ? '&cacheOnly=1' : ''}`
    )

    if (!isCurrentRequest()) return

    const route = getCurrentAppRoute()
    fullPlanningSchedule.value = { ...response, receivedAt: Date.now() }
    fullPlanningDayKey.value = response.dayKey

    if (route.modal === 'full-planning-booking') {
      const bookingId = route.url.searchParams.get('bookingId')
      const cacheKey = route.url.searchParams.get('cacheKey')
      fullPlanningSelectedItem.value = response.items.find(item =>
        (bookingId && item.bookingId === bookingId) || (cacheKey && item.cacheKey === cacheKey)
      ) ?? null
      if (!fullPlanningSelectedItem.value) {
        openRouteModal('full-planning', { locationId, day: response.dayKey })
      }
    }
  } catch (caughtError) {
    if (isCurrentRequest() && reportError) {
      fullPlanningError.value = getApiErrorMessage(caughtError, 'Impossible de charger le planning entier')
    }
  } finally {
    if (requestId === fullPlanningRequestId) {
      fullPlanningLoading.value = false
      fullPlanningLoadingFromFourEscape.value = false
    }
  }
}

const openFullPlanning = async (updateRoute = true) => {
  fullPlanningModalOpen.value = true
  fullPlanningSelectedItem.value = null
  fullPlanningDayKey.value = getDefaultFullPlanningDayKey()

  if (updateRoute) {
    const cached = visibleFullPlanningSchedule.value
    openRouteModal('full-planning', { locationId: selectedLocationId.value, day: fullPlanningDayKey.value })
    if (cached && Date.now() - (cached.receivedAt || 0) > 30_000 && !fullPlanningLoading.value) {
      void loadFullPlanning(selectedLocationId.value, true, fullPlanningDayKey.value, true)
    }
    return
  }

  await loadFullPlanning(selectedLocationId.value, true, fullPlanningDayKey.value)
}

const closeFullPlanning = () => {
  fullPlanningModalOpen.value = false
  fullPlanningLoading.value = false
  fullPlanningSelectedItem.value = null
  fullPlanningRequestId += 1
  closeRouteModal()
}

const changeFullPlanningDate = (dayKey: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) return
  fullPlanningSelectedItem.value = null
  fullPlanningDayKey.value = dayKey
  openRouteModal('full-planning', { locationId: selectedLocationId.value, day: dayKey })
}

const openFullPlanningDetail = (item: PlanningItem) => {
  fullPlanningModalOpen.value = true
  fullPlanningSelectedItem.value = item
  openRouteModal('full-planning-booking', {
    locationId: selectedLocationId.value,
    day: fullPlanningDayKey.value,
    bookingId: item.bookingId || undefined,
    cacheKey: item.cacheKey
  })
}

const closeFullPlanningDetail = () => {
  fullPlanningSelectedItem.value = null
  openRouteModal('full-planning', { locationId: selectedLocationId.value, day: fullPlanningDayKey.value })
}

// Read the independent two-week Stats queue without contacting 4escape.
const loadUnrecordedGames = async (locationId = selectedLocationId.value, reportError = false) => {
  if (!locationId || !selectedLocation.value?.verifiedAt || !selectedLocation.value.selectedGmId) {
    unrecordedGames.value = []
    return
  }

  unrecordedGamesLoading.value = true

  try {
    const response = await apiRequest<{ range: { start: string; end: string }; items: PlanningItem[] }>(
      `/api/planning/locations/${locationId}/unrecorded-sessions`
    )

    if (selectedLocationId.value === locationId) {
      unrecordedGames.value = response.items
    }
  } catch (caughtError) {
    if (selectedLocationId.value === locationId && reportError) {
      error.value = getApiErrorMessage(caughtError, 'Impossible de charger les parties à enregistrer')
    }
  } finally {
    if (selectedLocationId.value === locationId) unrecordedGamesLoading.value = false
  }
}

// Recreate an alert component even when two consecutive messages are identical.
const showRecordingNotice = async (type: 'success' | 'error' | 'warning', message: string) => {
  recordingNotice.value = null
  await nextTick()
  recordingNotice.value = { type, message }
}

// Open the recording queue and refresh its local Stats rows first.
const openUnrecordedGames = async (updateRoute = true) => {
  bookingAccessMessage.value = ''
  unrecordedGamesModalOpen.value = true
  if (updateRoute) openRouteModal('unrecorded-sessions', { locationId: selectedLocationId.value })
  await loadUnrecordedGames(selectedLocationId.value, true)
}

const closeUnrecordedGames = () => {
  unrecordedGamesModalOpen.value = false
  selectedRecordingItem.value = null
  closeRouteModal()
}

// Open the session form only when the effective user stored personal 4escape credentials.
const openSessionRecording = (item: PlanningItem) => {
  if (recordingPending.value) {
    void showRecordingNotice('warning', 'Un enregistrement de session est déjà en cours.')
    return
  }

  if (!selectedLocation.value?.hasStoredCredentials) {
    void showRecordingNotice('warning', 'Enregistre d’abord tes identifiants personnels 4escape dans Paramètres pour enregistrer cette session.')
    return
  }

  unrecordedGamesModalOpen.value = true
  selectedRecordingItem.value = item
  openRouteModal('record-session', { locationId: selectedLocationId.value, bookingId: item.bookingId || item.cacheKey })
}

const closeSessionRecording = () => {
  selectedRecordingItem.value = null
  if (unrecordedGamesModalOpen.value) {
    openRouteModal('unrecorded-sessions', { locationId: selectedLocationId.value })
  } else {
    closeRouteModal()
  }
}

// Keep the app open only until the server accepts the session form and its optional photo.
const submitSessionRecording = async (submission: SessionRecordingSubmission) => {
  const location = selectedLocation.value
  const item = selectedRecordingItem.value
  if (!location || !item?.bookingId || recordingPending.value) return

  const formData = buildSessionRecordingFormData(submission)
  recordingNotice.value = null
  recordingSubmitting.value = true
  selectedRecordingItem.value = null
  unrecordedGamesModalOpen.value = false
  closeRouteModal()

  try {
    await submitBackgroundTask(
      `/api/planning/locations/${location.id}/bookings/${encodeURIComponent(item.bookingId)}/session`,
      { body: formData }
    )
  } catch (caughtError) {
    await showRecordingNotice('error', getApiErrorMessage(caughtError, 'Impossible de transmettre cette session'))
  } finally {
    recordingSubmitting.value = false
  }
}

const handleBackgroundTaskFinished = (event: Event) => {
  const task = (event as CustomEvent<{ kind: string; locationId: number | null }>).detail
  if (task.kind === 'booking-session' && task.locationId === selectedLocationId.value) {
    void loadUnrecordedGames(task.locationId)
  }
}

// Format a planning day compactly so its summary leaves room for the centered booking count.
const formatDay = (value: string) => {
  const formattedDay = new Intl.DateTimeFormat('fr-FR', {
    weekday: 'short',
    day: 'numeric',
    month: 'short'
  }).format(parseDateOnly(value))

  return `${formattedDay.charAt(0).toLocaleUpperCase('fr-FR')}${formattedDay.slice(1)}`
}

// Extract HH:mm from both ISO and SQL-like 4escape date strings.
const formatTime = (value: string | null) => value?.match(/\b(\d{2}:\d{2})/)?.[1] || '—'

// Format the inclusive planning date range returned by the backend.
const formatRange = () => {
  if (!range.value) {
    return ''
  }

  const start = parseDateOnly(range.value.start)
  const end = parseDateOnly(range.value.end)
  end.setDate(end.getDate() - 1)
  const formatter = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' })

  return `${formatter.format(start)} → ${formatter.format(end)}`
}

// Format the latest successful synchronization in local browser time.
const formatLastSyncDetails = () => {
  if (!lastSyncAt.value) {
    return 'Jamais synchronisé'
  }

  const date = new Intl.DateTimeFormat('fr-FR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  }).format(new Date(lastSyncAt.value))
  const cadence = formatPlanningSyncCadence(planningSyncSchedule.value)
  return `${date}${cadence ? ` (${cadence})` : ''}`
}

// Format the latest successful synchronization for the planning toolbar.
const formatLastSync = () => lastSyncAt.value ? `Mis à jour le ${formatLastSyncDetails()}` : formatLastSyncDetails()

// Return the user-facing reservation status requested for planning and push notifications.
const formatReservationStatus = (item: PlanningItem) => {
  if (item.isNotificationTombstone) {
    return 'Créneau retiré'
  }

  if (item.isClosing) {
    return 'FERMÉ'
  }

  if (!item.isBooked) {
    return item.isQuote && displayOptions.value.quotes ? 'Devis' : 'Non réservé'
  }

  if (isAnonymousReservation(item)) {
    return 'En cours'
  }

  if (item.paymentStatus === 'unpaid') {
    return 'Paiement incomplet'
  }

  return 'Réservé'
}

// Map a reservation state to a compact CSS class.
const reservationStatusClass = (item: PlanningItem) => {
  if (item.isClosing) {
    return 'status-danger'
  }

  if (!item.isBooked) {
    return item.isQuote && displayOptions.value.quotes ? 'status-quote' : 'status-open'
  }

  if (isAnonymousReservation(item)) {
    return 'status-booked'
  }

  return item.paymentStatus === 'unpaid' ? 'status-warning' : 'status-ok'
}

// Format euro amounts as compact values such as 45€/90€.
const formatEuroCompact = (value: number) => `${new Intl.NumberFormat('fr-FR', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2
}).format(value)}€`

// Translate backend payment amounts into the compact paid/total format.
const formatPayment = (item: PlanningItem) => {
  if (!item.isBooked || item.paymentStatus === 'not_applicable') {
    return '—'
  }

  if (item.amountPaid !== null && item.amountTotal !== null) {
    return `${formatEuroCompact(item.amountPaid)}/${formatEuroCompact(item.amountTotal)}`
  }

  if (item.paymentStatus === 'paid') {
    return 'Payé'
  }

  if (item.paymentStatus === 'unpaid') {
    return 'Paiement incomplet'
  }

  return 'Inconnu'
}

// Return the payment color class requested for paid, partial and zero-payment bookings.
const paymentClass = (item: PlanningItem) => {
  if (!item.isBooked) {
    return ''
  }

  if (item.amountPaid !== null && item.amountTotal !== null && item.amountTotal > 0) {
    if (item.amountPaid >= item.amountTotal) {
      return 'payment-paid'
    }

    return item.amountPaid > 0 ? 'payment-partial' : 'payment-unpaid'
  }

  if (item.paymentStatus === 'paid') {
    return 'payment-paid'
  }

  return item.paymentStatus === 'unpaid' ? 'payment-unpaid' : ''
}

// Build the authenticated 4GMs route that opens the relevant 4escape planning day.
const getBookingUrl = (item: PlanningItem) => {
  const location = selectedLocation.value

  if (!location) {
    return ''
  }

  const query = new URLSearchParams({ returnTab: 'planning', start: item.start })
  if (item.bookingId) {
    return `/api/planning/locations/${location.id}/bookings/${encodeURIComponent(item.bookingId)}?${query}`
  }

  return `/api/planning/locations/${location.id}/items/${encodeURIComponent(item.cacheKey)}?${query}`
}

// Explain or launch one personal 4escape planning action without ever exposing admin credentials.
const handleBookingClick = (item: PlanningItem, event: MouseEvent) => {
  const location = selectedLocation.value

  if (!location?.hasStoredCredentials) {
    event.preventDefault()
    bookingAccessMessage.value = 'Enregistre d’abord tes propres identifiants 4escape dans Paramètres → Établissements → Accès personnel 4escape pour ouvrir le planning avec ton compte.'
    return
  }

  bookingAccessMessage.value = ''
}

// Provide the same guidance as a hover tooltip on desktop when personal credentials are not stored.
const getBookingTitle = () => selectedLocation.value?.hasStoredCredentials
  ? 'Ouvrir le planning 4escape à la date de ce créneau avec ton compte personnel'
  : 'Indisponible : enregistre tes identifiants dans Paramètres → Établissements → Accès personnel 4escape.'

// Summarize booked slots against every assigned slot for one planning day.
const formatReservedCount = (schedule: PlanningItem[]) => {
  const persistedSchedule = schedule.filter(item => !item.isNotificationTombstone)
  const booked = persistedSchedule.filter(item => item.isBooked).length
  return `${booked}/${persistedSchedule.length} réservé${booked > 1 ? 's' : ''}`
}

// Summarize the first and last assigned start time without letting a transient notification row alter the day.
const formatDayTimeRange = (schedule: PlanningItem[]) => {
  const starts = schedule
    .filter(item => !item.isNotificationTombstone)
    .map(item => item.start)
    .filter(Boolean)
    .sort((left, right) => left.localeCompare(right))

  if (starts.length === 0) return ''
  const first = formatTime(starts[0] || '')
  const last = formatTime(starts[starts.length - 1] || '')
  return first === last ? first : `${first} → ${last}`
}

// Return a readable value for any configurable planning field.
const getFieldValue = (item: PlanningItem, field: PlanningField) => {
  switch (field) {
    case 'date': return formatDay(getPlanningDayKey(item.start))
    case 'start': return formatTime(item.start)
    case 'end': return formatTime(item.end)
    case 'room': return item.roomName
    case 'status': return formatReservationStatus(item)
    case 'players': return item.isBooked ? String(item.playerCount ?? '—') : '—'
    case 'customer': return item.isBooked ? item.customerName || 'Nom indisponible' : '—'
    case 'phone': return item.isBooked ? item.phoneNumber || '—' : '—'
    case 'email': return item.isBooked ? item.customerEmail || '—' : '—'
    case 'icons': return ''
    case 'comments': return item.isBooked ? item.observations || '' : ''
    case 'onCall': return shouldShowOnCall(item) ? 'En appel' : ''
    case 'launchCountdown': return ''
    case 'remainingCountdown': return ''
    case 'payment': return formatPayment(item)
    case 'reservedCount': return ''
    case 'dayTimeRange': return ''
  }
}

// Return a compact field label for cards and table headings.
const getFieldLabel = (field: PlanningField) => ({
  date: 'Date',
  start: 'Début',
  end: 'Fin',
  room: 'Salle',
  status: 'État',
  players: 'Joueurs',
  customer: 'Réservation',
  phone: 'Téléphone',
  email: 'Email',
  icons: 'Icônes associées',
  comments: 'Commentaire',
  onCall: 'En appel',
  launchCountdown: 'Lancement dans :',
  remainingCountdown: 'Temps restant :',
  payment: 'Paiement',
  reservedCount: 'Nombre de sessions réservées',
  dayTimeRange: 'Premier et dernier créneau',
  reference: 'Référence',
  source: 'Origine'
}[field])

// Build a dialable tel URI while keeping the original phone formatting visible to the user.
const getPhoneHref = (phoneNumber: string) => {
  const dialable = phoneNumber.trim().replace(/[^\d+*#]/g, '')
  return `tel:${dialable || phoneNumber.trim()}`
}

// Build a direct mailto URI for reservation customer emails.
const getEmailHref = (email: string) => `mailto:${email.trim()}`

// Refresh only the local SQLite-backed schedule while the page stays open so automatic syncs appear without a reload.
const refreshVisibleCache = (event?: Event) => {
  refreshPlanningClock()

  if (document.visibilityState === 'visible' && selectedLocation.value?.selectedGmId && selectedLocation.value.verifiedAt) {
    if (event?.type === 'visibilitychange' && fullPlanningModalOpen.value && !fullPlanningLoading.value) {
      if (fullPlanningDayKey.value === getDefaultFullPlanningDayKey() && fullPlanningSchedule.value?.source === 'planning-cache' && !fullPlanningSelectedItem.value) {
        refreshingVisibleDay.value = true
      } else {
        void loadFullPlanning(selectedLocationId.value, true, fullPlanningDayKey.value, true)
      }
    }
    void loadPlanningCache()
  }
}

// Follow a location selected from Stats so both tabs share the same active escape.
const handleSharedLocationSelected = (event: Event) => {
  const locationId = (event as CustomEvent<{ locationId?: number }>).detail?.locationId

  if (!locationId || locationId === selectedLocationId.value) {
    return
  }

  const location = locations.value.find(candidate => candidate.id === locationId)

  if (location) {
    void selectLocation(location, false)
  }
}

// Apply preference changes emitted by Settings immediately without remounting or reloading the planning page.
const handlePlanningPreferencesChanged = (event: Event) => {
  const detail = (event as CustomEvent<PlanningPreferencesChangedDetail>).detail

  if (!detail) {
    return
  }

  const dayBoundaryChanged = dayStartHour.value !== detail.dayStartHour
  const responsiveView = getResponsivePlanningView(detail.view, window.innerWidth)
  viewMode.value = responsiveView
  visibleFields.value = [...detail.fields]
  dayStartHour.value = detail.dayStartHour
  reservedOnly.value = detail.reservedOnly
  hidePast.value = detail.hidePast
  void nextTick().then(ensureOpenPlanningDayIsVisible)

  if (responsiveView !== detail.view) {
    void changeView(responsiveView)
  }

  if (dayBoundaryChanged) {
    openDefaultPlanningDay()
    if (fullPlanningModalOpen.value) void loadFullPlanning(selectedLocationId.value, true)
  }
}

// Reload the shared establishment catalog after administrator changes without reloading the page.
const handleLocationsChanged = async () => {
  const selectedId = selectedLocationId.value

  try {
    const response = await apiRequest<{ locations: PlanningLocation[]; planningSyncIntervalMinutes: number; planningSyncSchedule: AdminOtherSyncSchedule }>('/api/planning/locations')
    locations.value = response.locations
    planningSyncSchedule.value = { ...response.planningSyncSchedule }

    if (!selectedId) {
      return
    }

    const refreshed = response.locations.find(location => location.id === selectedId)

    if (!refreshed) {
      selectedLocationId.value = null
      items.value = []
      range.value = null
      currentDayKeys.value = null
      forgetRememberedLocation()
      return
    }

    selectedGmId.value = refreshed.selectedGmId || ''
    if (refreshed.verifiedAt && refreshed.selectedGmId) {
      await loadPlanningCache()
    }
  } catch {
    // Keep the existing local catalog visible if the refresh request fails.
  }
}

// Apply affiliation changes made from Settings to the already mounted Planning view.
const handleAffiliationChanged = (event: Event) => {
  const detail = (event as CustomEvent<{
    locationId?: number
    verifiedAt?: string | null
    selectedGmId?: string | null
    gmName?: string | null
    hasStoredCredentials?: boolean
  }>).detail
  const location = locations.value.find(candidate => candidate.id === detail?.locationId)

  if (!location || !detail) {
    return
  }

  if ('verifiedAt' in detail) location.verifiedAt = detail.verifiedAt ?? null
  if ('selectedGmId' in detail) location.selectedGmId = detail.selectedGmId ?? null
  if ('hasStoredCredentials' in detail) location.hasStoredCredentials = Boolean(detail.hasStoredCredentials)
  if (detail.selectedGmId && detail.gmName && !location.gms.some(gm => gm.externalId === detail.selectedGmId)) {
    location.gms.push({ externalId: detail.selectedGmId, name: detail.gmName })
  }

  if (selectedLocationId.value === location.id) {
    selectedGmId.value = location.selectedGmId || ''
    if (location.verifiedAt && location.selectedGmId) {
      void loadPlanningCache()
    }
  }
}

// Keep the dense table view unavailable on tablet/mobile and immediately fall back to Timeline when needed.
const handlePlanningViewportResize = () => {
  const available = isPlanningTableViewAvailable(window.innerWidth)

  if (available === tableViewAvailable.value) return
  tableViewAvailable.value = available

  if (!available && viewMode.value === 'table') {
    void changeView('timeline')
  }
}

// Drop every cached planning and identity value when Admin switches the effective authenticated user.
const handleUserContextChanged = async () => {
  planningMemory.clear()
  displayOptions.value = { places: [], alphabetical: false, quotes: false }
  refreshingVisibleDay.value = false
  locations.value = []
  selectedLocationId.value = null
  selectedGmId.value = ''
  credentialUsername.value = ''
  credentialPassword.value = ''
  items.value = []
  range.value = null
  currentDayKeys.value = null
  currentLocalTimestamp.value = ''
  clearPlanningClock()
  lastSyncAt.value = null
  lastSyncError.value = null
  bookingAccessMessage.value = ''
  unrecordedGames.value = []
  recordingNotice.value = null
  openDayKeys.value = new Set()
  affiliationModalOpen.value = false
  inviteVerificationModalOpen.value = false
  unrecordedGamesModalOpen.value = false
  selectedRecordingItem.value = null
  fullPlanningModalOpen.value = false
  planningRequestId += 1
  fullPlanningRequestId += 1
  syncRunning.value = false
  fullPlanningSchedule.value = null
  fullPlanningLoading.value = false
  fullPlanningSelectedItem.value = null
  fullPlanningLoadingFromFourEscape.value = false
  fullPlanningError.value = ''
  availabilityModalOpen.value = false
  clearAvailabilityNotice()
  await loadInitialData()
}


// React to server-side sync completion immediately through SSE while keeping the existing timer only as a resilience fallback.
const handleRealtimeUpdate = (event: Event) => {
  const detail = (event as CustomEvent<{ type?: string; locationId?: number; syncRunning?: boolean }>).detail

  if (!detail) {
    return
  }

  if (detail.type === 'planning-sync-state' && detail.locationId === selectedLocationId.value) {
    planningSyncStateRevision += 1
    syncRunning.value = detail.syncRunning === true
    if (!syncRunning.value) void loadPlanningCache()
  } else if (detail.type === 'planning-updated' && detail.locationId === selectedLocationId.value) {
    planningSyncStateRevision += 1
    syncRunning.value = false
    void loadPlanningCache()
    if (fullPlanningModalOpen.value && (fullPlanningDayKey.value !== getDefaultFullPlanningDayKey() || fullPlanningSelectedItem.value)) {
      void loadFullPlanning(detail.locationId, true, fullPlanningDayKey.value, true)
    }
  } else if (detail.type === 'stats-updated' && detail.locationId === selectedLocationId.value) {
    void loadUnrecordedGames(detail.locationId)
  } else if (detail.type === 'settings-updated') {
    void handleLocationsChanged()
  }
}

// Restore every Planning workflow from its canonical modal route, including direct invitation links.
const handlePlanningRouteChanged = async (event?: Event) => {
  const route = (event as CustomEvent<AppRoute> | undefined)?.detail || getCurrentAppRoute()
  if (route.modal !== 'ignore-session') ignoredCandidate.value = null
  ignoreError.value = ''

  if (route.appTab !== 'planning' || loadingInitial.value) {
    if (route.appTab !== 'planning') {
      affiliationModalOpen.value = false
      inviteVerificationModalOpen.value = false
      availabilityModalOpen.value = false
      unrecordedGamesModalOpen.value = false
      selectedRecordingItem.value = null
      fullPlanningModalOpen.value = false
      fullPlanningRequestId += 1
      fullPlanningLoading.value = false
      fullPlanningSelectedItem.value = null
    }
    return
  }

  const routedView = route.url.searchParams.get('view')
  if (PLANNING_VIEW_OPTIONS.some(option => option.value === routedView)) {
    const responsiveView = getResponsivePlanningView(routedView as PlanningViewMode, window.innerWidth)
    if (viewMode.value !== responsiveView) await changeView(responsiveView, false)
  }

  if (route.modal === 'add-affiliation') {
    inviteVerificationModalOpen.value = false
    availabilityModalOpen.value = false
    unrecordedGamesModalOpen.value = false
    selectedRecordingItem.value = null
    fullPlanningModalOpen.value = false
    fullPlanningRequestId += 1
    fullPlanningLoading.value = false
    fullPlanningSelectedItem.value = null
    if (!affiliationModalOpen.value) openAffiliationModal(false)
    return
  }

  affiliationModalOpen.value = false
  const routeLocationId = Number.parseInt(route.url.searchParams.get('locationId') || '', 10)
  if (Number.isInteger(routeLocationId) && selectedLocationId.value !== routeLocationId) {
    let target = locations.value.find(location => location.id === routeLocationId)
    if (!target) {
      await handleLocationsChanged()
      target = locations.value.find(location => location.id === routeLocationId)
    }
    if (target) await selectLocation(target, false)
  }

  if (route.modal === 'verify-affiliation') {
    availabilityModalOpen.value = false
    unrecordedGamesModalOpen.value = false
    selectedRecordingItem.value = null
    fullPlanningModalOpen.value = false
    fullPlanningRequestId += 1
    fullPlanningLoading.value = false
    fullPlanningSelectedItem.value = null
    inviteVerificationModalOpen.value = Boolean(selectedLocation.value && !selectedLocation.value.verifiedAt)
    if (!inviteVerificationModalOpen.value) closeRouteModal()
    return
  }

  inviteVerificationModalOpen.value = false

  if (route.modal === 'full-planning' || route.modal === 'full-planning-booking') {
    availabilityModalOpen.value = false
    unrecordedGamesModalOpen.value = false
    selectedRecordingItem.value = null

    if (!selectedLocation.value?.verifiedAt) {
      fullPlanningModalOpen.value = false
      fullPlanningRequestId += 1
      fullPlanningLoading.value = false
      fullPlanningSelectedItem.value = null
      closeRouteModal()
      return
    }

    fullPlanningModalOpen.value = true
    const routeDayKey = route.url.searchParams.get('day') || getDefaultFullPlanningDayKey()
    fullPlanningDayKey.value = routeDayKey
    if (
      !fullPlanningSchedule.value
      || fullPlanningSchedule.value.dayStartHour !== dayStartHour.value
      || fullPlanningSchedule.value.dayKey !== routeDayKey
    ) {
      await loadFullPlanning(selectedLocationId.value, true, routeDayKey)
    }

    if (getCurrentAppRoute().url.href !== route.url.href) return
    if (route.modal === 'full-planning-booking') {
      const bookingId = route.url.searchParams.get('bookingId') || ''
      const cacheKey = route.url.searchParams.get('cacheKey') || ''
      fullPlanningSelectedItem.value = fullPlanningSchedule.value?.items.find(item =>
        (bookingId && item.bookingId === bookingId) || (cacheKey && item.cacheKey === cacheKey)
      ) ?? null
      if (!fullPlanningSelectedItem.value && !fullPlanningLoading.value && visibleFullPlanningSchedule.value) {
        openRouteModal('full-planning', { locationId: selectedLocationId.value, day: fullPlanningDayKey.value })
      }
    } else {
      fullPlanningSelectedItem.value = null
    }
    return
  }

  fullPlanningModalOpen.value = false
  fullPlanningLoading.value = false
  fullPlanningSelectedItem.value = null

  if (route.modal === 'availability') {
    unrecordedGamesModalOpen.value = false
    selectedRecordingItem.value = null
    if (!selectedLocation.value?.hasStoredCredentials) {
      showCredentialActionHint()
      closeRouteModal()
      return
    }
    if (!availabilityModalOpen.value && !availabilityLoading.value) await openAvailability(false)
    return
  }

  availabilityModalOpen.value = false

  if (route.modal === 'unrecorded-sessions' || route.modal === 'record-session' || route.modal === 'ignore-session') {
    if (!selectedLocation.value?.verifiedAt || !selectedLocation.value.selectedGmId) {
      closeRouteModal()
      return
    }

    unrecordedGamesModalOpen.value = true
    if (!unrecordedGamesLoading.value) await loadUnrecordedGames(selectedLocationId.value, true)

    if (route.modal === 'ignore-session') {
      selectedRecordingItem.value = null
      ignoredCandidate.value = unrecordedGames.value.find(game => game.bookingId === route.url.searchParams.get('bookingId')) ?? null
      if (!ignoredCandidate.value) cancelIgnore()
      return
    }
    if (route.modal === 'record-session') {
      const bookingId = route.url.searchParams.get('bookingId') || ''
      const item = unrecordedGames.value.find(candidate => candidate.bookingId === bookingId || candidate.cacheKey === bookingId)
      if (!item || !selectedLocation.value.hasStoredCredentials) {
        if (!selectedLocation.value.hasStoredCredentials) {
          await showRecordingNotice('warning', 'Enregistre d’abord tes identifiants personnels 4escape pour enregistrer cette session.')
        }
        selectedRecordingItem.value = null
        openRouteModal('unrecorded-sessions', { locationId: selectedLocationId.value })
        return
      }
      selectedRecordingItem.value = item
    } else {
      selectedRecordingItem.value = null
    }
    return
  }

  unrecordedGamesModalOpen.value = false
  selectedRecordingItem.value = null
}

let cacheRefreshTimer: number | null = null
let planningClockTimer: number | null = null

onMounted(() => {
  planningClockTimer = window.setInterval(refreshPlanningClock, 1_000)
  cacheRefreshTimer = window.setInterval(refreshVisibleCache, 30_000)
  document.addEventListener('visibilitychange', refreshVisibleCache)
  document.addEventListener('pointerdown', closeAvailabilityPickersOnOutsidePointerDown, true)
  window.addEventListener('resize', handlePlanningViewportResize)
  window.addEventListener('4gms-planning-preferences-changed', handlePlanningPreferencesChanged)
  window.addEventListener('4gms-location-selected', handleSharedLocationSelected)
  window.addEventListener('4gms-locations-changed', handleLocationsChanged)
  window.addEventListener('4gms-affiliation-changed', handleAffiliationChanged)
  window.addEventListener('4gms-user-context-changed', handleUserContextChanged)
  window.addEventListener('4gms-realtime', handleRealtimeUpdate)
  window.addEventListener('4gms-realtime-connected', refreshVisibleCache)
  window.addEventListener('4gms-background-task-finished', handleBackgroundTaskFinished)
  window.addEventListener(APP_ROUTE_CHANGED_EVENT, handlePlanningRouteChanged)
  void loadInitialData()
})

onUnmounted(() => {
  if (cacheRefreshTimer !== null) {
    window.clearInterval(cacheRefreshTimer)
  }
  if (planningClockTimer !== null) {
    window.clearInterval(planningClockTimer)
  }

  clearAvailabilityNotice()
  closeActiveNativeDatePicker()

  document.removeEventListener('visibilitychange', refreshVisibleCache)
  document.removeEventListener('pointerdown', closeAvailabilityPickersOnOutsidePointerDown, true)
  window.removeEventListener('resize', handlePlanningViewportResize)
  window.removeEventListener('4gms-planning-preferences-changed', handlePlanningPreferencesChanged)
  window.removeEventListener('4gms-location-selected', handleSharedLocationSelected)
  window.removeEventListener('4gms-locations-changed', handleLocationsChanged)
  window.removeEventListener('4gms-affiliation-changed', handleAffiliationChanged)
  window.removeEventListener('4gms-user-context-changed', handleUserContextChanged)
  window.removeEventListener('4gms-realtime', handleRealtimeUpdate)
  window.removeEventListener('4gms-realtime-connected', refreshVisibleCache)
  window.removeEventListener('4gms-background-task-finished', handleBackgroundTaskFinished)
  window.removeEventListener(APP_ROUTE_CHANGED_EVENT, handlePlanningRouteChanged)
})
</script>

<template>
  <section class="page-section">
    <header class="page-heading">
      <div>
        <p class="eyebrow">Mon espace</p>
        <h1>Plannings</h1>
      </div>
    </header>

    <AppAlert v-if="error" type="error" :message="error" />
    <AppAlert v-if="bookingAccessMessage" type="warning" :message="bookingAccessMessage" />
    <AppAlert v-if="recordingNotice" :type="recordingNotice.type" :message="recordingNotice.message" :persistent="false" />
    <AppAlert v-if="recordingSubmitting" type="warning" :persistent="false" :auto-dismiss="false">
      <span class="recording-progress-content">
        <LoaderCircle class="spinning" :size="19" aria-hidden="true" />
        <span>Transmission au serveur en cours…<br>Veuillez patienter...</span>
      </span>
    </AppAlert>

    <div v-if="loadingInitial" class="location-selector location-selector-skeleton" aria-hidden="true">
      <div class="location-tile skeleton-tile"></div>
      <div class="location-tile skeleton-tile"></div>
    </div>
    <div v-else-if="locations.length === 0 && isAdmin" class="panel empty-state">
      Aucun établissement n’est encore configuré.
    </div>

    <template v-else>
      <div class="location-selector" :class="locationGridClass" aria-label="Établissements disponibles">
        <button
          v-if="!isAdmin"
          class="location-tile location-add-tile"
          type="button"
          title="Ajouter un escape avec un code"
          @click="openAffiliationModal()"
        >
          <Plus :size="30" />
          <strong>Ajouter un escape</strong>
        </button>
        <button
          v-for="location in locations"
          :key="location.id"
          class="location-tile"
          :class="{ 'location-tile-active': selectedLocationId === location.id }"
          type="button"
          @click="selectLocation(location)"
        >
          <span class="location-title-row">
            <strong>{{ location.label }}</strong>
            <CheckCircle2 v-if="location.verifiedAt" class="verified-icon" :size="18" title="Affiliation 4escape vérifiée" aria-label="Affiliation 4escape vérifiée" />
          </span>
        </button>
      </div>

      <article v-if="selectedLocation && !selectedLocation.verifiedAt" class="panel affiliation-panel">
        <div class="panel-heading">
          <div>
            <p class="eyebrow">Première connexion · {{ selectedLocation.label }}</p>
            <h2>Vérifie ton compte 4escape</h2>
            <p class="muted compact">Cette connexion confirme que tu es bien affilié à cet escape avant de te montrer ton planning.</p>
          </div>
        </div>

        <form class="affiliation-form" @submit.prevent="verifyAffiliation">
          <label class="field">
            <span>Identifiant 4escape</span>
            <input v-model="credentialUsername" type="text" autocomplete="username" required>
          </label>
          <PasswordField
            id="personal-4escape-password"
            v-model="credentialPassword"
            label="Mot de passe 4escape"
            autocomplete="current-password"
            required
          />

          <button class="button button-primary" type="submit" :disabled="verifyingAffiliation">
            {{ verifyingAffiliation ? 'Vérification…' : 'Vérifier mon affiliation' }}
          </button>
        </form>
      </article>

      <section v-else-if="selectedLocation && selectedLocation.verifiedAt && !selectedLocation.selectedGmId" class="identity-onboarding">
        <div>
          <p class="eyebrow">{{ selectedLocation.label }}</p>
          <h2>Qui es-tu dans 4escape ?</h2>
        </div>
        <IdentityCompactSelector
          v-if="selectedLocation.gms.length"
          :members="selectedLocation.gms"
          :selected-id="selectedGmId"
          selected-name=""
          :saving="savingProfile"
          force-open
          @select="saveProfile"
        />
        <AppAlert v-else type="error">Aucun GM n’a été récupéré pour cet établissement.</AppAlert>
      </section>

      <section v-if="selectedLocation && selectedLocation.verifiedAt && selectedLocation.selectedGmId" class="schedule-section">
        <div class="planning-context-layout">
          <div class="planning-primary-row">
            <div class="schedule-range-block">
              <p class="eyebrow">Créneaux attribués</p>
              <h2>{{ formatRange() }}</h2>
            </div>

            <button
              class="button button-outline button-small full-planning-open-button"
              type="button"
              @click="openFullPlanning()"
            >
              Voir planning entier
            </button>

            <div class="planning-identity-actions">
              <IdentityCompactSelector
                :members="selectedLocation.gms"
                :selected-id="selectedLocation.selectedGmId || ''"
                :selected-name="selectedGmName"
                :saving="savingProfile"
                @select="saveProfile"
              />

              <div v-if="isAdmin" class="planning-refresh-actions">
                <button
                  class="button button-secondary button-small refresh-button"
                  type="button"
                  :disabled="syncingScope !== null"
                  @click="refreshPlanning('today')"
                >
                  {{ syncingScope === 'today' ? 'Actualisation…' : 'Jour J' }}
                </button>
                <button
                  class="button button-secondary button-small refresh-button"
                  type="button"
                  :disabled="syncingScope !== null"
                  @click="refreshPlanning('all')"
                >
                  {{ syncingScope === 'all' ? 'Actualisation…' : 'Tout actualiser' }}
                </button>
              </div>
            </div>
          </div>

          <div class="planning-control-row">
            <div class="planning-view-sync">
              <div class="view-switcher" aria-label="Vue du planning">
                <button
                  v-for="view in availablePlanningViews"
                  :key="view.value"
                  type="button"
                  :class="{ active: viewMode === view.value }"
                  :title="view.description"
                  @click="changeView(view.value)"
                >
                  {{ view.label }}
                </button>
              </div>

              <div class="sync-meta" :class="{ 'sync-meta-error': lastSyncError }">
                <span class="sync-meta-label">
                  {{ formatLastSync() }}
                  <LoaderCircle v-if="syncRunning" class="spinning" :size="15" role="status" aria-label="Synchronisation en cours" />
                </span>
                <small v-if="!syncRunning && lastSyncError">Dernière tentative en erreur</small>
              </div>
            </div>

            <div class="planning-filter-row" aria-label="Filtres du planning">
              <span class="planning-filter-label">Filtres :</span>
              <button
                type="button"
                class="planning-filter-toggle"
                :class="{ active: reservedOnly }"
                :aria-pressed="reservedOnly"
                @click="toggleReservedOnly"
              >
                <span class="planning-filter-indicator" aria-hidden="true"></span>
                Parties réservées
              </button>
              <button type="button" class="planning-filter-toggle" :class="{ active: displayOptions.quotes }" :aria-pressed="displayOptions.quotes" @click="saveDisplayOptions({ quotes: !displayOptions.quotes })">
                <span class="planning-filter-indicator" aria-hidden="true"></span> Devis
              </button>
              <button
                type="button"
                class="planning-filter-toggle"
                :class="{ active: hidePast }"
                :aria-pressed="hidePast"
                @click="toggleHidePast"
              >
                <span class="planning-filter-indicator" aria-hidden="true"></span>
                Cacher passées
              </button>
            </div>
          </div>

          <div class="planning-action-row" aria-label="Actions du planning">
            <span class="planning-filter-label">Actions :</span>
            <span
              class="planning-action-tooltip-anchor"
              :class="{ 'tooltip-open': credentialActionHintVisible && !selectedLocation.hasStoredCredentials }"
              tabindex="0"
              @click="showCredentialActionHint"
            >
              <button
                type="button"
                class="planning-action-button"
                :class="{ disabled: !selectedLocation.hasStoredCredentials }"
                :aria-disabled="!selectedLocation.hasStoredCredentials"
                @click="selectedLocation.hasStoredCredentials ? openAvailability() : showCredentialActionHint()"
              >
                Disponibilités
              </button>
              <span v-if="!selectedLocation.hasStoredCredentials" class="planning-action-tooltip" role="tooltip">
                Enregistre d’abord tes identifiants dans Paramètres → Établissements → Accès personnel 4escape pour utiliser cette action avec ton propre compte.
              </span>
            </span>
            <button
              type="button"
              class="planning-action-button unrecorded-games-action"
              @click="openUnrecordedGames()"
            >
              A enregistrer
              <span v-if="unrecordedGames.length" class="admin-tab-count planning-record-count" :aria-label="`${unrecordedGames.length} parties à enregistrer`">{{ unrecordedGames.length }}</span>
            </button>
          </div>
        </div>

        <div v-if="loadingSchedule && items.length === 0" class="schedule-skeleton" aria-hidden="true">
          <div class="skeleton-line"></div>
          <div class="skeleton-card"></div>
          <div class="skeleton-card"></div>
        </div>
        <div v-else-if="displayedGroupedItems.length === 0" class="panel empty-state">
          <strong>Aucun créneau pour toi.</strong>
          <span v-if="!lastSyncAt"> Le planning n’a pas encore été synchronisé.</span>
          <span v-else> Dernière synchronisation : le {{ formatLastSyncDetails() }}.</span>
        </div>

        <div v-else-if="viewMode === 'cards'" class="day-list">
          <details
            v-for="group in displayedGroupedItems"
            :key="group.date"
            class="planning-day-details"
            :open="openDayKeys.has(group.date)"
            @toggle="handleDayToggle(group.date, $event)"
          >
            <summary class="planning-day-summary">
              <span class="planning-day-summary-date">{{ formatDay(group.date) }}</span>
              <small v-if="visibleFieldSet.has('reservedCount')" class="planning-day-summary-count" :class="{ 'reserved-count-active': group.schedule.some(item => item.isBooked) }">{{ formatReservedCount(group.schedule) }}</small>
              <small v-if="visibleFieldSet.has('dayTimeRange')" class="planning-day-summary-time">{{ formatDayTimeRange(group.schedule) }}</small>
            </summary>

            <div class="day-cards-grid planning-day-content" :class="{ 'single-session': group.visibleSchedule.length === 1 }">
              <article
                v-for="item in group.visibleSchedule"
                :key="item.cacheKey"
                class="schedule-card"
                :class="{ 'planning-current-session': isPlanningItemCurrent(item) }"
                :data-planning-cache-key="item.cacheKey"
              >
                <div class="schedule-card-top">
                  <div v-if="visibleFieldSet.has('start')" class="schedule-time">{{ formatTime(item.start) }}</div>
                  <span v-if="visibleFieldSet.has('status') || shouldShowOnCall(item)" class="schedule-status-group">
                    <span v-if="visibleFieldSet.has('status')" class="status-pill" :class="reservationStatusClass(item)">
                      {{ formatReservationStatus(item) }}
                    </span>
                    <span v-if="shouldShowOnCall(item)" class="planning-on-call-icon" role="img" aria-label="En appel" title="En appel">
                      <PhoneCall :size="15" aria-hidden="true" />
                    </span>
                  </span>
                  <div v-if="visibleFieldSet.has('room')" class="schedule-room">
                    <span v-if="item.isNotificationTombstone">{{ item.roomName }}</span>
                    <a
                      v-else
                      class="booking-link"
                      :href="getBookingUrl(item)"
                      :title="getBookingTitle()"
                      @click="handleBookingClick(item, $event)"
                    ><RoomTitle :name="item.roomName" /></a>
                  </div>
                </div>

                <dl class="schedule-details dynamic-details">
                  <template v-for="field in cardDetailFields" :key="field">
                    <div v-if="shouldDisplayPlanningField(item, field) && (field !== 'icons' || item.iconUrls?.length)">
                      <dt>{{ getFieldLabel(field) }}</dt>
                      <dd :class="field === 'payment' ? paymentClass(item) : ''">
                        <a v-if="field === 'phone' && item.phoneNumber" class="phone-link" :href="getPhoneHref(item.phoneNumber)">
                          {{ item.phoneNumber }}
                        </a>
                        <a v-else-if="field === 'email' && item.customerEmail" class="email-link" :href="getEmailHref(item.customerEmail)">
                          {{ item.customerEmail }}
                        </a>
                        <span v-else-if="field === 'icons'" class="planning-inline-icons">
                          <img v-for="icon in item.iconUrls" :key="icon" class="planning-inline-icon" :src="icon" alt="" width="20" height="20">
                        </span>
                        <template v-else>{{ getFieldValue(item, field) }}</template>
                      </dd>
                    </div>
                  </template>
                  <div v-if="visibleFieldSet.has('comments') && item.observations" class="planning-comment-field">
                    <dt>Commentaire(s) :</dt>
                    <dd>{{ commentText(item) }}</dd>
                  </div>
                  <div v-if="planningCountdowns.get(item.cacheKey)" class="planning-countdown-field">
                    <dt>{{ planningCountdowns.get(item.cacheKey)?.label }}</dt>
                    <dd>{{ planningCountdowns.get(item.cacheKey)?.value }}</dd>
                  </div>
                </dl>
              </article>
            </div>
          </details>
        </div>

        <div v-else-if="viewMode === 'table'" class="day-list">
          <details
            v-for="group in displayedGroupedItems"
            :key="group.date"
            class="planning-day-details"
            :open="openDayKeys.has(group.date)"
            @toggle="handleDayToggle(group.date, $event)"
          >
            <summary class="planning-day-summary">
              <span class="planning-day-summary-date">{{ formatDay(group.date) }}</span>
              <small v-if="visibleFieldSet.has('reservedCount')" class="planning-day-summary-count" :class="{ 'reserved-count-active': group.schedule.some(item => item.isBooked) }">{{ formatReservedCount(group.schedule) }}</small>
              <small v-if="visibleFieldSet.has('dayTimeRange')" class="planning-day-summary-time">{{ formatDayTimeRange(group.schedule) }}</small>
            </summary>

            <div class="planning-table-wrapper planning-day-content">
              <table class="planning-table">
                <thead>
                  <tr>
                    <th v-if="visibleFieldSet.has('start')">Début</th>
                    <th v-for="field in tableFields" :key="field">{{ getFieldLabel(field) }}</th>
                  </tr>
                </thead>
                <tbody>
                  <template v-for="item in group.visibleSchedule" :key="item.cacheKey">
                    <tr
                      :class="{
                        'planning-row-has-comment': visibleFieldSet.has('comments') && item.observations || planningCountdowns.has(item.cacheKey),
                        'planning-current-session': isPlanningItemCurrent(item)
                      }"
                      :data-planning-cache-key="item.cacheKey"
                    >
                      <td v-if="visibleFieldSet.has('start')"><strong>{{ formatTime(item.start) }}</strong></td>
                      <td v-for="field in tableFields" :key="field">
                        <template v-if="!shouldDisplayPlanningField(item, field)"></template>
                        <span v-else-if="field === 'status'" class="planning-status-with-on-call">
                          <span class="status-pill" :class="reservationStatusClass(item)">{{ getFieldValue(item, field) }}</span>
                          <span v-if="shouldShowOnCall(item)" class="planning-on-call-icon" role="img" aria-label="En appel" title="En appel">
                            <PhoneCall :size="15" aria-hidden="true" />
                          </span>
                        </span>
                        <span v-else-if="field === 'room' && item.isNotificationTombstone">{{ getFieldValue(item, field) }}</span>
                        <a
                          v-else-if="field === 'room'"
                          class="booking-link"
                          :href="getBookingUrl(item)"
                          :title="getBookingTitle()"
                          @click="handleBookingClick(item, $event)"
                        ><RoomTitle :name="item.roomName" /></a>
                        <a v-else-if="field === 'phone' && item.phoneNumber" class="phone-link" :href="getPhoneHref(item.phoneNumber)">{{ item.phoneNumber }}</a>
                        <a v-else-if="field === 'email' && item.customerEmail" class="email-link" :href="getEmailHref(item.customerEmail)">{{ item.customerEmail }}</a>
                        <span v-else-if="field === 'icons' && item.iconUrls?.length" class="planning-inline-icons">
                          <img v-for="icon in item.iconUrls" :key="icon" class="planning-inline-icon" :src="icon" alt="" width="20" height="20">
                        </span>
                        <span v-else :class="field === 'payment' ? paymentClass(item) : ''">{{ getFieldValue(item, field) }}</span>
                      </td>
                    </tr>
                    <tr
                      v-if="visibleFieldSet.has('comments') && item.observations || planningCountdowns.has(item.cacheKey)"
                      class="planning-comment-row planning-current-session-comment"
                      :class="{ 'planning-current-session': isPlanningItemCurrent(item) }"
                    >
                      <td :colspan="tableFields.length + (visibleFieldSet.has('start') ? 1 : 0)">
                        <div v-if="visibleFieldSet.has('comments') && item.observations" class="planning-comment-line">
                          <strong>Commentaire(s) :</strong>
                          <span>{{ commentText(item) }}</span>
                        </div>
                        <div v-if="planningCountdowns.get(item.cacheKey)" class="planning-countdown-line">
                          <strong>{{ planningCountdowns.get(item.cacheKey)?.label }}</strong>
                          <span>{{ planningCountdowns.get(item.cacheKey)?.value }}</span>
                        </div>
                      </td>
                    </tr>
                  </template>
                </tbody>
              </table>
            </div>
          </details>
        </div>

        <div v-else class="timeline-list">
          <details
            v-for="group in displayedGroupedItems"
            :key="group.date"
            class="planning-day-details"
            :open="openDayKeys.has(group.date)"
            @toggle="handleDayToggle(group.date, $event)"
          >
            <summary class="planning-day-summary">
              <span class="planning-day-summary-date">{{ formatDay(group.date) }}</span>
              <small v-if="visibleFieldSet.has('reservedCount')" class="planning-day-summary-count" :class="{ 'reserved-count-active': group.schedule.some(item => item.isBooked) }">{{ formatReservedCount(group.schedule) }}</small>
              <small v-if="visibleFieldSet.has('dayTimeRange')" class="planning-day-summary-time">{{ formatDayTimeRange(group.schedule) }}</small>
            </summary>

            <div class="timeline-track planning-day-content">
              <article v-for="item in group.visibleSchedule" :key="item.cacheKey" class="timeline-item">
                <div class="timeline-marker"></div>
                <div class="timeline-time-column">
                  <div class="timeline-time">{{ formatTime(item.start) }}</div>
                  <span v-if="shouldShowOnCall(item)" class="planning-on-call-icon timeline-on-call-icon" role="img" aria-label="En appel" title="En appel">
                    <PhoneCall :size="15" aria-hidden="true" />
                  </span>
                </div>
                <div
                  class="timeline-content"
                  :class="{ 'planning-current-session': isPlanningItemCurrent(item) }"
                  :data-planning-cache-key="item.cacheKey"
                >
                  <div class="timeline-main">
                    <strong v-if="visibleFieldSet.has('room') && item.isNotificationTombstone">{{ item.roomName }}</strong>
                    <a
                      v-else-if="visibleFieldSet.has('room')"
                      class="booking-link"
                      :href="getBookingUrl(item)"
                      :title="getBookingTitle()"
                      @click="handleBookingClick(item, $event)"
                    ><strong><RoomTitle :name="item.roomName" /></strong></a>
                    <strong v-else>{{ visibleFieldSet.has('room') ? item.roomName : formatReservationStatus(item) }}</strong>
                    <span v-if="visibleFieldSet.has('status')" class="status-pill" :class="reservationStatusClass(item)">{{ formatReservationStatus(item) }}</span>
                  </div>
                  <div class="timeline-secondary">
                    <template v-for="field in cardDetailFields" :key="field">
                      <span
                        v-if="shouldDisplayPlanningField(item, field) && (field !== 'icons' || item.iconUrls?.length)"
                        :class="{ 'timeline-icon-field': field === 'icons' }"
                      >
                        <b>{{ getFieldLabel(field) }} :</b>
                        <a v-if="field === 'phone' && item.phoneNumber" class="phone-link" :href="getPhoneHref(item.phoneNumber)">{{ item.phoneNumber }}</a>
                        <a v-else-if="field === 'email' && item.customerEmail" class="email-link" :href="getEmailHref(item.customerEmail)">{{ item.customerEmail }}</a>
                        <span v-else-if="field === 'icons'" class="planning-inline-icons">
                          <img v-for="icon in item.iconUrls" :key="icon" class="planning-inline-icon" :src="icon" alt="" width="20" height="20">
                        </span>
                        <span v-else :class="field === 'payment' ? paymentClass(item) : ''">{{ getFieldValue(item, field) }}</span>
                      </span>
                    </template>
                  </div>
                  <div v-if="visibleFieldSet.has('comments') && item.observations" class="planning-comment-line timeline-comment-line">
                    <strong>Commentaire(s) :</strong>
                    <span>{{ commentText(item) }}</span>
                  </div>
                  <div v-if="planningCountdowns.get(item.cacheKey)" class="planning-countdown-line timeline-countdown-line">
                    <strong>{{ planningCountdowns.get(item.cacheKey)?.label }}</strong>
                    <span>{{ planningCountdowns.get(item.cacheKey)?.value }}</span>
                  </div>
                </div>
              </article>
            </div>
          </details>
        </div>
      </section>
    </template>

    <div v-if="unrecordedGamesModalOpen" class="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="unrecorded-games-modal-title" @click.self="closeUnrecordedGames">
      <article class="modal-card unrecorded-games-modal">
        <div class="modal-heading">
          <div>
            <p class="eyebrow">{{ selectedLocation?.label }}</p>
            <h2 id="unrecorded-games-modal-title">Parties à enregistrer</h2>
          </div>
          <button class="icon-button" type="button" aria-label="Fermer" @click="closeUnrecordedGames"><X :size="20" /></button>
        </div>

        <p class="muted">Parties des deux dernières semaines que 4escape indique comme non enregistrées.</p>

        <div v-if="unrecordedGamesLoading" class="unrecorded-games-loading" aria-live="polite">
          Chargement des parties à enregistrer…
        </div>

        <div v-else-if="unrecordedGameGroups.length && viewMode === 'cards'" class="unrecorded-planning-content day-list">
          <section v-for="group in unrecordedGameGroups" :key="group.date" class="unrecorded-day-group">
            <h3 class="planning-day-summary unrecorded-day-heading">
              <span>{{ formatDay(group.date) }}</span>
              <small>{{ group.schedule.length }} partie{{ group.schedule.length > 1 ? 's' : '' }}</small>
            </h3>
            <div class="day-cards-grid planning-day-content" :class="{ 'single-session': group.schedule.length === 1 }">
              <article v-for="item in group.schedule" :key="item.cacheKey" class="schedule-card unrecorded-schedule-card">
                <div class="schedule-card-top">
                  <div v-if="visibleFieldSet.has('start')" class="schedule-time">{{ formatTime(item.start) }}</div>
                  <div v-if="visibleFieldSet.has('room')" class="schedule-room">
                    <a class="booking-link" :href="getBookingUrl(item)" :title="getBookingTitle()" @click="handleBookingClick(item, $event)"><RoomTitle :name="item.roomName" /></a>
                  </div>
                  <span class="schedule-status-group">
                    <span v-if="visibleFieldSet.has('status')" class="status-pill" :class="reservationStatusClass(item)">{{ formatReservationStatus(item) }}</span>
                    <button
                      class="planning-record-session-button"
                      type="button"
                      :aria-label="`Enregistrer la session ${item.roomName} du ${formatDay(group.date)} à ${formatTime(item.start)}`"
                      title="Enregistrer cette session"
                      @click="openSessionRecording(item)"
                    ><Check :size="18" aria-hidden="true" /></button>
                    <button v-if="item.bookingId" type="button" class="planning-record-session-button ignore-session" title="Ignorer cette session" :aria-label="'Ignorer la session ' + item.roomName" @click="showIgnoreDialog(item)"><X :size="18" /></button>
                  </span>
                </div>
                <dl class="schedule-details dynamic-details">
                  <template v-for="field in cardDetailFields" :key="field">
                    <div v-if="field !== 'icons' || item.iconUrls?.length">
                      <dt>{{ getFieldLabel(field) }}</dt>
                      <dd :class="field === 'payment' ? paymentClass(item) : ''">
                        <a v-if="field === 'phone' && item.phoneNumber" class="phone-link" :href="getPhoneHref(item.phoneNumber)">{{ item.phoneNumber }}</a>
                        <a v-else-if="field === 'email' && item.customerEmail" class="email-link" :href="getEmailHref(item.customerEmail)">{{ item.customerEmail }}</a>
                        <span v-else-if="field === 'icons'" class="planning-inline-icons">
                          <img v-for="icon in item.iconUrls" :key="icon" class="planning-inline-icon" :src="icon" alt="" width="20" height="20">
                        </span>
                        <template v-else>{{ getFieldValue(item, field) }}</template>
                      </dd>
                    </div>
                  </template>
                  <div v-if="visibleFieldSet.has('comments') && item.observations" class="planning-comment-field">
                    <dt>Commentaire(s) :</dt>
                    <dd>{{ commentText(item) }}</dd>
                  </div>
                </dl>
              </article>
            </div>
          </section>
        </div>

        <div v-else-if="unrecordedGameGroups.length && viewMode === 'table'" class="unrecorded-planning-content day-list">
          <section v-for="group in unrecordedGameGroups" :key="group.date" class="unrecorded-day-group">
            <h3 class="planning-day-summary unrecorded-day-heading">
              <span>{{ formatDay(group.date) }}</span>
              <small>{{ group.schedule.length }} partie{{ group.schedule.length > 1 ? 's' : '' }}</small>
            </h3>
            <div class="planning-table-wrapper planning-day-content">
              <table class="planning-table unrecorded-planning-table">
                <thead>
                  <tr>
                    <th class="unrecorded-record-column"><span class="sr-only">Enregistrer</span></th>
                    <th v-if="visibleFieldSet.has('start')">Début</th>
                    <th v-for="field in tableFields" :key="field">{{ getFieldLabel(field) }}</th>
                  </tr>
                </thead>
                <tbody>
                  <template v-for="item in group.schedule" :key="item.cacheKey">
                    <tr :class="{ 'planning-row-has-comment': visibleFieldSet.has('comments') && item.observations }">
                      <td class="unrecorded-record-column">
                        <button class="planning-record-session-button" type="button" :aria-label="`Enregistrer la session ${item.roomName} à ${formatTime(item.start)}`" title="Enregistrer cette session" @click="openSessionRecording(item)">
                          <Check :size="18" aria-hidden="true" />
                        </button>
                    <button v-if="item.bookingId" type="button" class="planning-record-session-button ignore-session" title="Ignorer cette session" :aria-label="'Ignorer la session ' + item.roomName" @click="showIgnoreDialog(item)"><X :size="18" /></button>
                      </td>
                      <td v-if="visibleFieldSet.has('start')"><strong>{{ formatTime(item.start) }}</strong></td>
                      <td v-for="field in tableFields" :key="field">
                        <span v-if="field === 'status'" class="status-pill" :class="reservationStatusClass(item)">{{ getFieldValue(item, field) }}</span>
                        <a v-else-if="field === 'room'" class="booking-link" :href="getBookingUrl(item)" :title="getBookingTitle()" @click="handleBookingClick(item, $event)"><RoomTitle :name="item.roomName" /></a>
                        <a v-else-if="field === 'phone' && item.phoneNumber" class="phone-link" :href="getPhoneHref(item.phoneNumber)">{{ item.phoneNumber }}</a>
                        <a v-else-if="field === 'email' && item.customerEmail" class="email-link" :href="getEmailHref(item.customerEmail)">{{ item.customerEmail }}</a>
                        <span v-else-if="field === 'icons' && item.iconUrls?.length" class="planning-inline-icons">
                          <img v-for="icon in item.iconUrls" :key="icon" class="planning-inline-icon" :src="icon" alt="" width="20" height="20">
                        </span>
                        <span v-else :class="field === 'payment' ? paymentClass(item) : ''">{{ getFieldValue(item, field) }}</span>
                      </td>
                    </tr>
                    <tr v-if="visibleFieldSet.has('comments') && item.observations" class="planning-comment-row">
                      <td :colspan="tableFields.length + (visibleFieldSet.has('start') ? 1 : 0) + 1">
                        <div class="planning-comment-line"><strong>Commentaire(s) :</strong><span>{{ commentText(item) }}</span></div>
                      </td>
                    </tr>
                  </template>
                </tbody>
              </table>
            </div>
          </section>
        </div>

        <div v-else-if="unrecordedGameGroups.length" class="unrecorded-planning-content timeline-list">
          <section v-for="group in unrecordedGameGroups" :key="group.date" class="unrecorded-day-group">
            <h3 class="planning-day-summary unrecorded-day-heading">
              <span>{{ formatDay(group.date) }}</span>
              <small>{{ group.schedule.length }} partie{{ group.schedule.length > 1 ? 's' : '' }}</small>
            </h3>
            <div class="timeline-track planning-day-content">
              <article v-for="item in group.schedule" :key="item.cacheKey" class="timeline-item">
                <div class="timeline-marker"></div>
                <div class="timeline-time-column">
                  <div class="timeline-time">{{ formatTime(item.start) }}</div>
                  <button class="planning-record-session-button timeline-record-session-button" type="button" :aria-label="`Enregistrer la session ${item.roomName} à ${formatTime(item.start)}`" title="Enregistrer cette session" @click="openSessionRecording(item)">
                    <Check :size="18" aria-hidden="true" />
                  </button>
                    <button v-if="item.bookingId" type="button" class="planning-record-session-button ignore-session" title="Ignorer cette session" :aria-label="'Ignorer la session ' + item.roomName" @click="showIgnoreDialog(item)"><X :size="18" /></button>
                </div>
                <div class="timeline-content">
                  <div class="timeline-main">
                    <a v-if="visibleFieldSet.has('room')" class="booking-link" :href="getBookingUrl(item)" :title="getBookingTitle()" @click="handleBookingClick(item, $event)"><strong><RoomTitle :name="item.roomName" /></strong></a>
                    <strong v-else>{{ formatReservationStatus(item) }}</strong>
                    <span v-if="visibleFieldSet.has('status')" class="status-pill" :class="reservationStatusClass(item)">{{ formatReservationStatus(item) }}</span>
                  </div>
                  <div class="timeline-secondary">
                    <template v-for="field in cardDetailFields" :key="field">
                      <span v-if="field !== 'icons' || item.iconUrls?.length" :class="{ 'timeline-icon-field': field === 'icons' }">
                        <b>{{ getFieldLabel(field) }} :</b>
                        <a v-if="field === 'phone' && item.phoneNumber" class="phone-link" :href="getPhoneHref(item.phoneNumber)">{{ item.phoneNumber }}</a>
                        <a v-else-if="field === 'email' && item.customerEmail" class="email-link" :href="getEmailHref(item.customerEmail)">{{ item.customerEmail }}</a>
                        <span v-else-if="field === 'icons'" class="planning-inline-icons">
                          <img v-for="icon in item.iconUrls" :key="icon" class="planning-inline-icon" :src="icon" alt="" width="20" height="20">
                        </span>
                        <span v-else :class="field === 'payment' ? paymentClass(item) : ''">{{ getFieldValue(item, field) }}</span>
                      </span>
                    </template>
                  </div>
                  <div v-if="visibleFieldSet.has('comments') && item.observations" class="planning-comment-line timeline-comment-line"><strong>Commentaire(s) :</strong><span>{{ commentText(item) }}</span></div>
                </div>
              </article>
            </div>
          </section>
        </div>

        <div v-else class="unrecorded-games-empty">
          <CheckCircle2 :size="28" aria-hidden="true" />
          <strong>Toutes tes parties des deux dernières semaines sont enregistrées.</strong>
        </div>

      </article>
    </div>

    <div v-if="ignoredCandidate" class="modal-overlay ignore-overlay" role="alertdialog" aria-modal="true" aria-labelledby="ignore-title" @keydown.esc="cancelIgnore">
      <article class="modal-card">
        <h2 id="ignore-title">Ignorer cette session ?</h2>
        <strong>{{ ignoredCandidate.roomName }} · {{ formatDay(ignoredCandidate.start.slice(0, 10)) }} à {{ formatTime(ignoredCandidate.start) }}</strong>
        <p>Cette partie disparaîtra définitivement de tes rappels. Elle restera dans le planning et les statistiques. Les autres GM ne seront pas affectés.</p>
        <p v-if="ignoreError" role="alert">{{ ignoreError }}</p>
        <div class="modal-actions">
          <button class="button button-secondary" :disabled="ignoreBusy" @click="cancelIgnore">Annuler</button>
          <button class="button ignore-session" :disabled="ignoreBusy" @click="confirmIgnore">Ignorer définitivement</button>
        </div>
      </article>
    </div>

    <FullPlanningModal
      v-if="fullPlanningModalOpen"
      :location-label="selectedLocation?.label || ''"
      :loading="fullPlanningLoading || refreshingVisibleDay"
      :loading-from-four-escape="fullPlanningLoadingFromFourEscape"
      :error="fullPlanningError"
      :day-key="fullPlanningDayKey"
      :schedule="visibleFullPlanningSchedule"
      :options="displayOptions"
      @options="saveDisplayOptions"
      :selected-item="fullPlanningSelectedItem"
      :selected-gm-id="selectedLocation?.selectedGmId || null"
      :detail-url="fullPlanningSelectedItem ? getBookingUrl(fullPlanningSelectedItem) : ''"
      :detail-title="getBookingTitle()"
      @close="closeFullPlanning"
      @select="openFullPlanningDetail"
      @close-detail="closeFullPlanningDetail"
      @change-date="changeFullPlanningDate"
      @open-external="handleBookingClick"
    />

    <SessionRecordingModal
      v-if="selectedRecordingItem"
      :key="selectedRecordingItem.bookingId || selectedRecordingItem.cacheKey"
      :item="selectedRecordingItem"
      :location-label="selectedLocation?.label || ''"
      :submitting="recordingSubmitting"
      @close="closeSessionRecording"
      @submit="submitSessionRecording"
    />

    <div v-if="availabilityModalOpen" class="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="availability-modal-title" @click.self="closeAvailability">
      <article class="modal-card availability-modal-card">
        <div class="modal-heading">
          <div>
            <p class="eyebrow">{{ selectedLocation?.label }}</p>
            <h2 id="availability-modal-title">Disponibilités · {{ availabilityResponse?.gmName || selectedGmName }}</h2>
          </div>
          <button class="icon-button" type="button" aria-label="Fermer" @click="closeAvailability"><X :size="20" /></button>
        </div>

        <AppAlert
          v-if="availabilityNotice"
          :type="availabilityNotice.type"
          :message="availabilityNotice.message"
          :persistent="false"
        />

        <div class="field availability-date-field" :class="{ 'is-disabled': availabilityLoading }">
          <span class="availability-picker-label" @pointerdown="closeNativeDatePickerFromLabel">Jour</span>
          <div class="availability-day-controls">
            <button type="button" class="icon-button" aria-label="Jour précédent" :disabled="availabilityLoading || availabilitySaving" @click="shiftAvailabilityDay(-1)"><ChevronLeft :size="18" /></button>
            <span class="availability-date-picker">
            <span class="availability-date-weekday" aria-hidden="true">{{ formatAvailabilityWeekday(availabilityDate) }}</span>
            <input v-model="availabilityDate" type="date" aria-label="Jour de disponibilité" :disabled="availabilityLoading" @pointerdown="toggleNativeDatePickerOnPointerDown" @click="openNativeDatePickerOnClick" @keydown="blockAvailabilityDateKeyboardInput" @paste.prevent @blur="finishNativeDatePickerInteraction" @change="finishNativeDatePickerInteraction($event); changeAvailabilityDate()">
          </span>
            <button type="button" class="icon-button" aria-label="Jour suivant" :disabled="availabilityLoading || availabilitySaving" @click="shiftAvailabilityDay(1)"><ChevronRight :size="18" /></button>
          </div>
        </div>

        <p v-if="availabilityLoading" class="muted">Chargement des disponibilités avec ton compte 4escape…</p>

        <form v-else class="availability-form" @submit.prevent="saveAvailability">
          <div class="availability-time-grid">
            <div class="field availability-time-field" data-availability-time-field="start">
              <span class="availability-picker-label" @pointerdown="closeAvailabilityTimePickerFromLabel('start', $event)">Heure début</span>
              <div class="availability-time-input-wrap">
                <input
                  :value="availabilityStartsOn"
                  type="text"
                  inputmode="numeric"
                  autocomplete="off"
                  maxlength="5"
                  pattern="(?:[01]\d|2[0-3]):[0-5]\d"
                  placeholder="HH:mm"
                  aria-label="Heure début"
                  required
                  @input="handleAvailabilityTimeInput('start', $event)"
                  @click="toggleAvailabilityTimePicker('start', $event)"
                  @blur="finishAvailabilityTimeInput('start', $event)"
                  @keydown.escape="activeAvailabilityTimePicker = null"
                >
                <div v-if="activeAvailabilityTimePicker === 'start'" class="availability-time-picker-popover" @pointerdown.stop>
                  <CompactSearchSelector
                    :model-value="getAvailabilityTimePart('start', 'hour')"
                    :options="availabilityHourOptions.map(hour => ({ value: hour, label: hour }))"
                    badge="HH"
                    placeholder="HH"
                    @update:model-value="setAvailabilityTimePart('start', 'hour', $event)"
                  />
                  <span aria-hidden="true">:</span>
                  <CompactSearchSelector
                    :model-value="getAvailabilityTimePart('start', 'minute')"
                    :options="availabilityMinuteOptions.map(minute => ({ value: minute, label: minute }))"
                    badge="mm"
                    placeholder="mm"
                    @update:model-value="setAvailabilityTimePart('start', 'minute', $event)"
                  />
                </div>
              </div>
            </div>
            <div class="field availability-time-field" data-availability-time-field="end">
              <span class="availability-picker-label" @pointerdown="closeAvailabilityTimePickerFromLabel('end', $event)">Heure fin</span>
              <div class="availability-time-input-wrap">
                <input
                  :value="availabilityEndsOn"
                  type="text"
                  inputmode="numeric"
                  autocomplete="off"
                  maxlength="5"
                  pattern="(?:[01]\d|2[0-3]):[0-5]\d"
                  placeholder="HH:mm"
                  aria-label="Heure fin"
                  required
                  @input="handleAvailabilityTimeInput('end', $event)"
                  @click="toggleAvailabilityTimePicker('end', $event)"
                  @blur="finishAvailabilityTimeInput('end', $event)"
                  @keydown.escape="activeAvailabilityTimePicker = null"
                >
                <div v-if="activeAvailabilityTimePicker === 'end'" class="availability-time-picker-popover" @pointerdown.stop>
                  <CompactSearchSelector
                    :model-value="getAvailabilityTimePart('end', 'hour')"
                    :options="availabilityHourOptions.map(hour => ({ value: hour, label: hour }))"
                    badge="HH"
                    placeholder="HH"
                    @update:model-value="setAvailabilityTimePart('end', 'hour', $event)"
                  />
                  <span aria-hidden="true">:</span>
                  <CompactSearchSelector
                    :model-value="getAvailabilityTimePart('end', 'minute')"
                    :options="availabilityMinuteOptions.map(minute => ({ value: minute, label: minute }))"
                    badge="mm"
                    placeholder="mm"
                    @update:model-value="setAvailabilityTimePart('end', 'minute', $event)"
                  />
                </div>
              </div>
            </div>
          </div>

          <label class="field">
            <span>Tâche (facultatif)</span>
            <CompactSearchSelector
              :model-value="availabilityTaskId"
              :options="(availabilityResponse?.catalog.tasks || []).map(task => ({ value: task.id, label: task.name }))"
              badge="Tâche"
              placeholder="Aucune tâche"
              clearable
              clear-label="Effacer la tâche"
              @update:model-value="availabilityTaskId = Array.isArray($event) ? $event[0] || '' : $event"
              @change="rememberAvailabilityChoices"
            />
          </label>

          <label class="field">
            <span>Type de disponibilité (obligatoire)</span>
            <CompactSearchSelector
              :model-value="availabilityAccountStatus"
              :options="(availabilityResponse?.catalog.statuses || []).map(status => ({ value: status.name, label: status.name }))"
              badge="Type"
              placeholder="Sélectionner un type"
              @update:model-value="availabilityAccountStatus = Array.isArray($event) ? $event[0] || '' : $event"
              @change="rememberAvailabilityChoices"
            />
          </label>

          <label class="field">
            <span>Commentaires</span>
            <textarea v-model="availabilityObservations" rows="4" maxlength="2000"></textarea>
          </label>

          <AppAlert v-if="error" type="error" :message="error" />

          <div class="availability-save-row">
            <button class="button button-primary" type="submit" :disabled="availabilitySaving || availabilityDeleting || !availabilityAccountStatus">
              {{ availabilitySaving
                ? (availabilityResponse?.slot ? 'Modification…' : 'Création…')
                : (availabilityResponse?.slot ? 'Modifier' : 'Créer') }}
            </button>
          </div>

          <button
            v-if="availabilityResponse?.slot"
            class="availability-delete-button"
            type="button"
            :disabled="availabilityDeleting || availabilitySaving"
            @click="deleteAvailability"
          >
            {{ availabilityDeleting ? 'Suppression…' : 'Supprimer' }}
          </button>
        </form>
      </article>
    </div>

    <div v-if="inviteVerificationModalOpen && selectedLocation && !selectedLocation.verifiedAt" class="modal-overlay invite-verification-overlay" role="dialog" aria-modal="true" aria-labelledby="invite-verification-modal-title" @click.self="closeInviteVerificationModal">
      <article class="modal-card affiliation-verification-modal">
        <div class="modal-heading">
          <div>
            <p class="eyebrow">Invitation acceptée · {{ selectedLocation.label }}</p>
            <h2 id="invite-verification-modal-title">Vérifie ton compte 4escape</h2>
          </div>
          <button class="icon-button" type="button" aria-label="Fermer" @click="closeInviteVerificationModal"><X :size="20" /></button>
        </div>
        <p class="muted">L’escape est ajouté. Renseigne maintenant tes identifiants personnels 4escape pour confirmer ton affiliation.</p>
        <form class="affiliation-form" @submit.prevent="verifyAffiliation">
          <label class="field">
            <span>Identifiant 4escape</span>
            <input v-model="credentialUsername" type="text" autocomplete="username" required>
          </label>
          <PasswordField
            id="invitation-4escape-password"
            v-model="credentialPassword"
            label="Mot de passe 4escape"
            autocomplete="current-password"
            required
          />
          <AppAlert v-if="error" type="error" :message="error" />
          <button class="button button-primary" type="submit" :disabled="verifyingAffiliation">
            {{ verifyingAffiliation ? 'Vérification…' : 'Vérifier mon affiliation' }}
          </button>
        </form>
      </article>
    </div>

    <div v-if="affiliationModalOpen" class="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="affiliation-modal-title" @click.self="closeAffiliationModal">
      <article class="modal-card affiliation-code-modal">
        <div class="modal-heading">
          <div>
            <p class="eyebrow">Nouvel escape</p>
            <h2 id="affiliation-modal-title">Ajouter avec un code</h2>
          </div>
          <button class="icon-button" type="button" aria-label="Fermer" @click="closeAffiliationModal"><X :size="20" /></button>
        </div>
        <p class="muted">Entre le code fourni pour cet escape. Il apparaîtra ensuite dans ta liste et tu devras vérifier ton affiliation avec tes identifiants 4escape.</p>
        <form class="stack" @submit.prevent="addAffiliation">
          <RegistrationCodeField
            id="affiliation-registration-code"
            v-model="affiliationCode"
            label="Code de l’escape"
            hint="Tu peux saisir les 8 caractères à la suite."
            required
          />
          <AppAlert v-if="affiliationMessage" type="success" :message="affiliationMessage" />
          <button class="button button-primary" :disabled="addingAffiliation">
            {{ addingAffiliation ? 'Ajout…' : 'Ajouter cet escape' }}
          </button>
        </form>
      </article>
    </div>
  </section>
</template>
