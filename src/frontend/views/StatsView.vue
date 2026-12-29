<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { CheckCircle2, Euro, ExternalLink, RefreshCw, X } from 'lucide-vue-next'
import { apiRequest, getApiErrorMessage } from '../api'
import AppAlert from '../components/AppAlert.vue'
import CompactSearchSelector from '../components/CompactSearchSelector.vue'
import { APP_ROUTE_CHANGED_EVENT, closeRouteModal, getCurrentAppRoute, navigateTo, openRouteModal, type AppRoute } from '../navigation'
import { readLastPlanningLocationId, saveLastPlanningLocationId } from '../planningStorage'
import { formatStatsSourceDay } from '../statsSourceDay'
import type { PlanningLocation } from '../types'

const props = defineProps<{ isAdmin: boolean }>()

type StatsMode = 'rooms' | 'days'

interface StatsItem {
  id: string
  cacheKey: string
  start: string
  sourceDate: string
  roomId: string | null
  roomName: string
  bookingId: string | null
  iconUrls: string[]
}

interface StatsResponse {
  month: string
  allowedMonths: string[]
  historyReady: boolean
  syncPending: boolean
  items: StatsItem[]
  lastSyncAt: string | null
}

interface CompensationRoom {
  roomId: string
  roomName: string
  rate: number
}

interface CompensationResponse {
  netPercent: number
  rooms: CompensationRoom[]
}

const locations = ref<PlanningLocation[]>([])
const selectedLocationId = ref<number | null>(null)
const items = ref<StatsItem[]>([])
const initialStatsRoute = getCurrentAppRoute()
const routedInitialMonth = initialStatsRoute.url.searchParams.get('month') || ''
const selectedMonth = ref(/^\d{4}-\d{2}$/.test(routedInitialMonth) ? routedInitialMonth : '')
const allowedMonths = ref<string[]>([])
const historyReady = ref(true)
const syncPending = ref(false)
const lastSyncAt = ref<string | null>(null)
const mode = ref<StatsMode>(initialStatsRoute.url.searchParams.get('view') === 'rooms' ? 'rooms' : 'days')
const loading = ref(true)
const loadingStats = ref(false)
const syncing = ref(false)
const error = ref('')
const bookingAccessMessage = ref('')
const compensation = ref<CompensationResponse | null>(null)
const compensationDraft = ref<CompensationResponse | null>(null)
const compensationModalOpen = ref(false)
const savingCompensation = ref(false)
const bulkRoomRate = ref(20)
const openStatsDayKeys = ref<Set<string>>(new Set())
let latestStatsRequestId = 0
let latestCompensationRequestId = 0

const selectedLocation = computed(() => locations.value.find(location => location.id === selectedLocationId.value) ?? null)

// Return the exact equal-column layout requested from the number of configured escapes.
const locationGridClass = computed(() => {
  const count = locations.value.length

  if (count === 1) return 'location-grid-one'
  if (count === 2 || count === 4) return 'location-grid-two'
  return 'location-grid-three'
})

// Stats always use civil calendar days from 00:00 through 23:59 regardless of planning preferences.
const getCivilDayKey = (value: string) => value.slice(0, 10)

// Format one civil date without timezone conversion.
const formatDay = (value: string) => {
  const [year, monthValue, day] = value.split('-').map(Number)
  return new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit' })
    .format(new Date(year || 1970, (monthValue || 1) - 1, day || 1))
}

// Format one session time directly from the 4escape local string.
const formatTime = (value: string) => value.match(/\b(\d{2}:\d{2})/)?.[1] || '—'

const formatFourEscapeSourceDay = (item: StatsItem) => formatStatsSourceDay(item.sourceDate, item.start)

// Format one monetary estimate in euros.
const formatMoney = (value: number) => new Intl.NumberFormat('fr-FR', {
  style: 'currency',
  currency: 'EUR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
}).format(value)

const roomStats = computed(() => {
  const groups = new Map<string, StatsItem[]>()

  for (const item of items.value) {
    const existing = groups.get(item.roomName) ?? []
    existing.push(item)
    groups.set(item.roomName, existing)
  }

  return [...groups.entries()]
    .map(([roomName, sessions]) => ({
      roomName,
      sessions: [...sessions].sort((a, b) => b.start.localeCompare(a.start)),
      count: sessions.length
    }))
    .sort((a, b) => b.count - a.count || a.roomName.localeCompare(b.roomName, 'fr'))
})

const dayStats = computed(() => {
  const groups = new Map<string, StatsItem[]>()

  for (const item of items.value) {
    const dayKey = getCivilDayKey(item.start)
    const sessions = groups.get(dayKey) ?? []
    sessions.push(item)
    groups.set(dayKey, sessions)
  }

  return [...groups.entries()]
    .sort(([left], [right]) => right.localeCompare(left))
    .map(([date, sessions]) => ({
      date,
      sessions: [...sessions].sort((a, b) => b.start.localeCompare(a.start))
    }))
})

const rateByRoomId = computed(() => new Map((compensation.value?.rooms ?? []).map(room => [room.roomId, room.rate])))

// Estimate gross compensation from the user's per-room rates, falling back to 20 euros.
const estimatedGross = computed(() => items.value.reduce((sum, item) => {
  const rate = item.roomId ? rateByRoomId.value.get(item.roomId) : undefined
  return sum + (rate ?? 20)
}, 0))

const estimatedNet = computed(() => estimatedGross.value * ((compensation.value?.netPercent ?? 78.6) / 100))

// Load the user's room rates and net percentage for the selected escape.
const loadCompensation = async () => {
  const locationId = selectedLocationId.value

  if (!locationId) return

  const requestId = ++latestCompensationRequestId

  try {
    const response = await apiRequest<CompensationResponse>(`/api/stats/locations/${locationId}/compensation`)

    if (requestId !== latestCompensationRequestId || selectedLocationId.value !== locationId) return
    compensation.value = response
  } catch {
    if (requestId !== latestCompensationRequestId || selectedLocationId.value !== locationId) return
    compensation.value = { netPercent: 78.6, rooms: [] }
  }
}

// Open only the most recent Stats day by default while letting the user change details state afterwards.
const resetOpenStatsDay = () => {
  const latestDay = dayStats.value[0]
  openStatsDayKeys.value = new Set(latestDay ? [latestDay.date] : [])
}

// Keep the native details state in Vue so background cache refreshes do not reopen every day.
const handleStatsDayToggle = (date: string, event: Event) => {
  const details = event.currentTarget as HTMLDetailsElement
  const next = new Set(openStatsDayKeys.value)

  if (details.open) {
    next.add(date)
  } else {
    next.delete(date)
  }

  openStatsDayKeys.value = next
}

// Load Stats from SQLite immediately; a missing month backfill is started asynchronously by the backend.
const loadStats = async (showLoader = true, resetOpenDay = false) => {
  const locationId = selectedLocationId.value
  const requestedMonth = selectedMonth.value

  if (!locationId || !selectedLocation.value?.verifiedAt) {
    return
  }

  const requestId = ++latestStatsRequestId
  if (showLoader) loadingStats.value = true
  error.value = ''

  try {
    const query = requestedMonth ? `?month=${encodeURIComponent(requestedMonth)}` : ''
    const response = await apiRequest<StatsResponse>(`/api/stats/locations/${locationId}${query}`)

    if (
      requestId !== latestStatsRequestId
      || selectedLocationId.value !== locationId
      || selectedMonth.value !== requestedMonth
    ) return

    items.value = response.items.map(item => ({ ...item, iconUrls: item.iconUrls ?? [] }))
    selectedMonth.value = response.month
    allowedMonths.value = response.allowedMonths
    historyReady.value = response.historyReady
    syncPending.value = response.syncPending
    lastSyncAt.value = response.lastSyncAt

    const visibleDays = new Set(dayStats.value.map(day => day.date))
    const hasOpenVisibleDay = [...openStatsDayKeys.value].some(day => visibleDays.has(day))
    if (resetOpenDay || !hasOpenVisibleDay) resetOpenStatsDay()
  } catch (caughtError) {
    if (
      requestId !== latestStatsRequestId
      || selectedLocationId.value !== locationId
      || selectedMonth.value !== requestedMonth
    ) return

    error.value = getApiErrorMessage(caughtError, 'Impossible de charger les statistiques')
  } finally {
    if (showLoader && requestId === latestStatsRequestId && selectedLocationId.value === locationId) {
      loadingStats.value = false
    }
  }
}

// Reuse the same locally remembered escape across Plannings and Stats.
const selectLocation = async (location: PlanningLocation, broadcast = true) => {
  selectedLocationId.value = location.id
  latestStatsRequestId += 1
  latestCompensationRequestId += 1
  loadingStats.value = false
  bookingAccessMessage.value = ''

  try {
    saveLastPlanningLocationId(window.localStorage, location.id)
  } catch {
    // Local storage remains optional.
  }

  if (broadcast) {
    if (getCurrentAppRoute().appTab === 'stats') {
      const routeUrl = new URL(window.location.href)
      routeUrl.pathname = '/stats'
      routeUrl.searchParams.set('locationId', String(location.id))
      routeUrl.searchParams.set('view', mode.value)
      if (selectedMonth.value) routeUrl.searchParams.set('month', selectedMonth.value)
      navigateTo(routeUrl, { replace: true })
    }
    window.dispatchEvent(new CustomEvent('4gms-location-selected', { detail: { locationId: location.id } }))
  }

  await loadCompensation()

  if (!location.verifiedAt) {
    items.value = []
    historyReady.value = true
    syncPending.value = false
    lastSyncAt.value = null
    error.value = ''
    return
  }

  await loadStats(true, true)
}

// Select one of the current/M-1/M-2 months and immediately display whatever is already cached.
const changeMonth = async (monthKey: string) => {
  selectedMonth.value = monthKey
  const routeUrl = new URL(window.location.href)
  routeUrl.pathname = '/stats'
  routeUrl.searchParams.set('month', monthKey)
  navigateTo(routeUrl, { replace: true })
  await loadStats(true, true)
}

const selectStatsMode = (nextMode: StatsMode) => {
  mode.value = nextMode
  const routeUrl = new URL(window.location.href)
  routeUrl.pathname = '/stats'
  routeUrl.searchParams.set('view', nextMode)
  navigateTo(routeUrl, { replace: true })
}

// Force a Stats refresh for the selected month when the signed-in user is an administrator.
const refreshStats = async () => {
  if (!props.isAdmin || !selectedLocationId.value || !selectedMonth.value || syncing.value) {
    return
  }

  syncing.value = true
  error.value = ''

  try {
    await apiRequest(`/api/admin/stats/locations/${selectedLocationId.value}/sync?month=${encodeURIComponent(selectedMonth.value)}`, {
      method: 'POST'
    })
    await Promise.all([loadStats(false), loadCompensation()])
  } catch (caughtError) {
    error.value = getApiErrorMessage(caughtError, 'Impossible d’actualiser les statistiques')
  } finally {
    syncing.value = false
  }
}

// Open the compensation editor with a detached draft.
const openCompensation = async (updateRoute = true) => {
  if (!compensation.value) {
    await loadCompensation()
  }

  compensationDraft.value = compensation.value
    ? { netPercent: compensation.value.netPercent, rooms: compensation.value.rooms.map(room => ({ ...room })) }
    : { netPercent: 78.6, rooms: [] }
  compensationModalOpen.value = true
  if (updateRoute) openRouteModal('stats-compensation')
}

const closeCompensation = () => {
  compensationModalOpen.value = false
  closeRouteModal()
}

// Apply one editable rate to every actual room currently listed in the compensation editor.
const applyBulkRoomRate = () => {
  if (!compensationDraft.value) return

  const rate = Number(bulkRoomRate.value)

  if (!Number.isFinite(rate) || rate < 0 || rate > 1000) {
    return
  }

  compensationDraft.value.rooms = compensationDraft.value.rooms.map(room => ({ ...room, rate }))
}

// Persist the user's net percentage and room rates, then recalculate estimates immediately.
const saveCompensation = async () => {
  if (!selectedLocationId.value || !compensationDraft.value || savingCompensation.value) return

  savingCompensation.value = true
  error.value = ''

  try {
    await apiRequest(`/api/stats/locations/${selectedLocationId.value}/compensation`, {
      method: 'PUT',
      body: JSON.stringify({
        netPercent: Number(compensationDraft.value.netPercent),
        rates: compensationDraft.value.rooms.map(room => ({ roomId: room.roomId, rate: Number(room.rate) }))
      })
    })
    compensation.value = {
      netPercent: Number(compensationDraft.value.netPercent),
      rooms: compensationDraft.value.rooms.map(room => ({ ...room, rate: Number(room.rate) }))
    }
    closeCompensation()
  } catch (caughtError) {
    error.value = getApiErrorMessage(caughtError, 'Impossible d’enregistrer l’estimation')
  } finally {
    savingCompensation.value = false
  }
}

// Return the personal 4escape launcher URL for the calendar date of one historical reservation.
const getBookingUrl = (item: StatsItem) => selectedLocationId.value && item.bookingId
  ? `/api/planning/locations/${selectedLocationId.value}/bookings/${encodeURIComponent(item.bookingId)}?returnTab=stats`
  : '#'

// Prevent 4escape planning opening until personal credentials have explicitly been saved.
const handleBookingClick = (item: StatsItem, event: MouseEvent) => {
  if (!item.bookingId || selectedLocation.value?.hasStoredCredentials) {
    bookingAccessMessage.value = ''
    return
  }

  event.preventDefault()
  bookingAccessMessage.value = 'Impossible d’ouvrir le planning 4escape tant que tes identifiants personnels ne sont pas enregistrés. Va dans Paramètres → Établissements → Accès personnel 4escape.'
}

// Provide the same guidance as a hover tooltip on desktop.
const getBookingTitle = () => selectedLocation.value?.hasStoredCredentials
  ? 'Ouvrir le planning 4escape à la date de cette réservation avec ton compte personnel'
  : 'Indisponible : enregistre tes identifiants dans Paramètres → Établissements → Accès personnel 4escape.'

// Load available escapes without contacting 4escape and restore the shared last selection.
const loadLocations = async (preserveSelected = false) => {
  const response = await apiRequest<{ locations: PlanningLocation[] }>('/api/planning/locations')
  const previousId = preserveSelected ? selectedLocationId.value : null
  locations.value = response.locations

  let rememberedId = previousId

  if (!rememberedId) {
    const routedLocationId = Number.parseInt(getCurrentAppRoute().url.searchParams.get('locationId') || '', 10)
    if (Number.isInteger(routedLocationId) && routedLocationId > 0) rememberedId = routedLocationId
  }

  if (!rememberedId) {
    try {
      rememberedId = readLastPlanningLocationId(window.localStorage)
    } catch {
      rememberedId = null
    }
  }

  const initial = locations.value.find(location => location.id === rememberedId)
    || locations.value.find(location => location.verifiedAt)
    || locations.value[0]

  if (initial) {
    await selectLocation(initial, !preserveSelected)
  } else {
    latestStatsRequestId += 1
    latestCompensationRequestId += 1
    selectedLocationId.value = null
    items.value = []
    compensation.value = null
  }
}

// Load the initial catalog and cache snapshot.
const loadInitialData = async () => {
  loading.value = true
  error.value = ''

  try {
    await loadLocations(false)
  } catch (caughtError) {
    error.value = getApiErrorMessage(caughtError, 'Impossible de charger les statistiques')
  } finally {
    loading.value = false
    handleStatsRouteChanged()
  }
}

// Format a Stats month title.
const formatMonth = (monthKey = selectedMonth.value) => {
  if (!monthKey) return ''

  const [year, monthValue] = monthKey.split('-').map(Number)
  return new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' })
    .format(new Date(year || 1970, (monthValue || 1) - 1, 1))
}

// Format the latest successful month synchronization timestamp.
const formatLastSync = () => lastSyncAt.value
  ? new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(lastSyncAt.value))
  : 'Jamais'

// Follow location changes made from Plannings while Stats remains mounted.
const handleSharedLocationSelected = (event: Event) => {
  const locationId = (event as CustomEvent<{ locationId?: number }>).detail?.locationId

  if (!locationId || locationId === selectedLocationId.value) return
  const location = locations.value.find(candidate => candidate.id === locationId)
  if (location) void selectLocation(location, false)
}

// Apply an affiliation verified in Plannings or Settings immediately without requiring a page refresh.
const handleAffiliationChanged = (event: Event) => {
  const detail = (event as CustomEvent<{
    locationId?: number
    verifiedAt?: string | null
    selectedGmId?: string | null
    gmName?: string | null
    hasStoredCredentials?: boolean
  }>).detail
  const location = locations.value.find(candidate => candidate.id === detail?.locationId)

  if (!location || !detail) return
  if ('verifiedAt' in detail) location.verifiedAt = detail.verifiedAt ?? null
  if ('selectedGmId' in detail) location.selectedGmId = detail.selectedGmId ?? null
  if ('hasStoredCredentials' in detail) location.hasStoredCredentials = Boolean(detail.hasStoredCredentials)

  if (selectedLocationId.value === location.id && location.verifiedAt) {
    void Promise.all([loadStats(false), loadCompensation()])
  }
}

// Refresh the establishment cards after administrator catalog changes without remounting Stats.
const handleLocationsChanged = () => {
  void loadLocations(true)
}

// Reset all user-scoped Stats data when administrator impersonation changes the effective account.
const handleUserContextChanged = () => {
  latestStatsRequestId += 1
  latestCompensationRequestId += 1
  locations.value = []
  selectedLocationId.value = null
  items.value = []
  compensation.value = null
  lastSyncAt.value = null
  bookingAccessMessage.value = ''
  openStatsDayKeys.value = new Set()
  void loadInitialData()
}

// Poll only the local Stats cache so background server synchronization becomes visible automatically.
const refreshVisibleStatsCache = () => {
  if (document.visibilityState === 'visible' && selectedLocation.value?.verifiedAt && !syncing.value) {
    void loadStats(false)
  }
}

// Apply planning/statistics cache updates pushed by the backend through SSE without a full page reload.
const handleRealtimeUpdate = (event: Event) => {
  const detail = (event as CustomEvent<{ type?: string; locationId?: number }>).detail

  if (!detail) return

  if ((detail.type === 'stats-updated' || detail.type === 'planning-updated') && detail.locationId === selectedLocationId.value) {
    void Promise.all([loadStats(false), loadCompensation()])
  }
}

// Restore the compensation editor from its route and close it on back navigation.
const handleStatsRouteChanged = async (event?: Event) => {
  const route = (event as CustomEvent<AppRoute> | undefined)?.detail || getCurrentAppRoute()
  if (route.appTab !== 'stats') {
    compensationModalOpen.value = false
    return
  }

  mode.value = route.url.searchParams.get('view') === 'rooms' ? 'rooms' : 'days'
  const routedLocationId = Number.parseInt(route.url.searchParams.get('locationId') || '', 10)
  const routedLocation = locations.value.find(location => location.id === routedLocationId)
  if (routedLocation && selectedLocationId.value !== routedLocation.id) {
    await selectLocation(routedLocation, false)
  }

  const routedMonth = route.url.searchParams.get('month') || ''
  if (/^\d{4}-\d{2}$/.test(routedMonth) && routedMonth !== selectedMonth.value && selectedLocation.value?.verifiedAt) {
    selectedMonth.value = routedMonth
    await loadStats(true, true)
  }

  if (route.appTab === 'stats' && route.modal === 'stats-compensation') {
    if (!compensationModalOpen.value && !loading.value) void openCompensation(false)
  } else {
    compensationModalOpen.value = false
  }
}

let cacheRefreshTimer: number | null = null

onMounted(() => {
  window.addEventListener('4gms-location-selected', handleSharedLocationSelected)
  window.addEventListener('4gms-affiliation-changed', handleAffiliationChanged)
  window.addEventListener('4gms-locations-changed', handleLocationsChanged)
  window.addEventListener('4gms-user-context-changed', handleUserContextChanged)
  window.addEventListener('4gms-realtime', handleRealtimeUpdate)
  window.addEventListener(APP_ROUTE_CHANGED_EVENT, handleStatsRouteChanged)
  document.addEventListener('visibilitychange', refreshVisibleStatsCache)
  cacheRefreshTimer = window.setInterval(refreshVisibleStatsCache, 20_000)
  void loadInitialData()
})

onUnmounted(() => {
  window.removeEventListener('4gms-location-selected', handleSharedLocationSelected)
  window.removeEventListener('4gms-affiliation-changed', handleAffiliationChanged)
  window.removeEventListener('4gms-locations-changed', handleLocationsChanged)
  window.removeEventListener('4gms-user-context-changed', handleUserContextChanged)
  window.removeEventListener('4gms-realtime', handleRealtimeUpdate)
  window.removeEventListener(APP_ROUTE_CHANGED_EVENT, handleStatsRouteChanged)
  document.removeEventListener('visibilitychange', refreshVisibleStatsCache)
  if (cacheRefreshTimer !== null) window.clearInterval(cacheRefreshTimer)
})
</script>

<template>
  <section class="page-section">
    <header class="page-heading">
      <div>
        <p class="eyebrow">Mon activité</p>
        <h1>Stats</h1>
      </div>
    </header>

    <AppAlert v-if="error" type="error" :message="error" />
    <AppAlert v-if="bookingAccessMessage" type="warning" :message="bookingAccessMessage" />

    <div v-if="loading" class="panel muted">Chargement…</div>

    <template v-else>
      <div v-if="locations.length" class="location-selector stats-location-selector" :class="locationGridClass">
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
            <CheckCircle2 v-if="location.verifiedAt" class="verified-icon" :size="18" title="Affiliation 4escape vérifiée" />
          </span>
        </button>
      </div>

      <article v-if="selectedLocation" class="panel stats-panel">
        <button v-if="selectedLocation.verifiedAt" class="stats-money-button stats-money-button-corner" type="button" title="Estimer ma rémunération" @click="openCompensation()">
          <Euro :size="16" /> Estimations
        </button>
        <div class="stats-toolbar">
          <div class="stats-title-block">
            <p class="eyebrow">{{ selectedLocation.label }}</p>
            <div class="stats-month-title">
              <h2>{{ formatMonth() }}</h2>
              <strong v-if="selectedLocation.verifiedAt" class="stats-total">{{ items.length }} game{{ items.length > 1 ? 's' : '' }}</strong>
            </div>
            <div v-if="selectedLocation.verifiedAt" class="stats-earnings-summary">
              <span>Brut estimé <strong>{{ formatMoney(estimatedGross) }}</strong></span>
              <span>Net estimé ({{ (compensation?.netPercent ?? 78.6).toFixed(2) }}%) <strong>{{ formatMoney(estimatedNet) }}</strong></span>
            </div>
            <p class="muted compact">Dernière synchro : {{ formatLastSync() }}</p>
          </div>

          <div class="stats-toolbar-actions">
            <label v-if="allowedMonths.length" class="field compact-month-field">
              <span>Mois</span>
              <CompactSearchSelector
                :model-value="selectedMonth"
                :options="allowedMonths.map(monthKey => ({ value: monthKey, label: formatMonth(monthKey) }))"
                badge="Mois"
                placeholder="Choisir un mois"
                @update:model-value="changeMonth(Array.isArray($event) ? $event[0] || '' : $event)"
              />
            </label>

            <div class="view-switcher" aria-label="Vue des statistiques">
              <button type="button" :class="{ active: mode === 'days' }" @click="selectStatsMode('days')">Jour par jour</button>
              <button type="button" :class="{ active: mode === 'rooms' }" @click="selectStatsMode('rooms')">Par salle</button>
            </div>

            <button
              v-if="isAdmin && selectedLocation.verifiedAt"
              class="button button-secondary button-small"
              type="button"
              :disabled="syncing"
              @click="refreshStats"
            >
              <RefreshCw :size="16" :class="{ spinning: syncing }" />
              {{ syncing ? 'Actualisation…' : 'Actualiser' }}
            </button>
          </div>
        </div>

        <AppAlert v-if="!selectedLocation.verifiedAt" type="warning">Vérifie d’abord ton affiliation à cet escape depuis l’onglet Plannings.</AppAlert>
        <AppAlert v-else-if="!historyReady" type="warning">Première synchronisation de {{ formatMonth() }} en cours en arrière-plan. Les données déjà en cache restent affichées.</AppAlert>

        <div v-if="loadingStats && items.length === 0" class="schedule-skeleton" aria-hidden="true"><div class="skeleton-card"></div></div>
        <div v-else-if="selectedLocation.verifiedAt && items.length === 0" class="empty-state compact-empty">
          {{ syncPending ? 'Synchronisation du mois en cours…' : 'Aucune partie trouvée pour ce mois.' }}
        </div>

        <div v-else-if="mode === 'rooms'" class="stats-room-grid">
          <section v-for="room in roomStats" :key="room.roomName" class="stats-card">
            <div class="stats-card-heading">
              <strong>{{ room.roomName }}</strong>
              <span>{{ room.count }} partie{{ room.count > 1 ? 's' : '' }}</span>
            </div>
            <ul class="stats-session-list">
              <li v-for="session in room.sessions" :key="session.cacheKey">
                <a
                  v-if="session.bookingId"
                  class="stats-booking-row"
                  :href="getBookingUrl(session)"
                  :title="getBookingTitle()"
                  @click="handleBookingClick(session, $event)"
                >
                  <span class="stats-session-label">
                    {{ formatDay(getCivilDayKey(session.start)) }}
                    <img v-for="icon in session.iconUrls" :key="icon" class="stats-inline-icon" :src="icon" alt="" width="16" height="16">
                  </span>
                  <span class="stats-session-time">
                    <small v-if="formatFourEscapeSourceDay(session)" class="stats-source-day-chip">{{ formatFourEscapeSourceDay(session) }}</small>
                    <strong>{{ formatTime(session.start) }}</strong>
                  </span>
                  <ExternalLink :size="14" />
                </a>
                <div v-else class="stats-booking-row stats-booking-row-disabled">
                  <span class="stats-session-label">
                    {{ formatDay(getCivilDayKey(session.start)) }}
                    <img v-for="icon in session.iconUrls" :key="icon" class="stats-inline-icon" :src="icon" alt="" width="16" height="16">
                  </span>
                  <span class="stats-session-time">
                    <small v-if="formatFourEscapeSourceDay(session)" class="stats-source-day-chip">{{ formatFourEscapeSourceDay(session) }}</small>
                    <strong>{{ formatTime(session.start) }}</strong>
                  </span>
                </div>
              </li>
            </ul>
          </section>
        </div>

        <div v-else-if="items.length" class="stats-day-list">
          <details
            v-for="day in dayStats"
            :key="day.date"
            class="planning-day-details"
            :open="openStatsDayKeys.has(day.date)"
            @toggle="handleStatsDayToggle(day.date, $event)"
          >
            <summary class="planning-day-summary">
              <strong>{{ formatDay(day.date) }}</strong>
              <span>{{ day.sessions.length }} partie{{ day.sessions.length > 1 ? 's' : '' }}</span>
            </summary>
            <div class="stats-day-rooms">
              <a
                v-for="session in day.sessions"
                :key="session.cacheKey"
                class="stats-day-room stats-booking-row"
                :class="{ 'stats-booking-row-disabled': !session.bookingId }"
                :href="session.bookingId ? getBookingUrl(session) : undefined"
                :title="session.bookingId ? getBookingTitle() : undefined"
                @click="session.bookingId && handleBookingClick(session, $event)"
              >
                <span class="stats-session-label">
                  {{ session.roomName }}
                  <img v-for="icon in session.iconUrls" :key="icon" class="stats-inline-icon" :src="icon" alt="" width="16" height="16">
                </span>
                <span class="stats-session-time">
                  <small v-if="formatFourEscapeSourceDay(session)" class="stats-source-day-chip">{{ formatFourEscapeSourceDay(session) }}</small>
                  <strong>{{ formatTime(session.start) }}</strong>
                </span>
                <ExternalLink v-if="session.bookingId" :size="14" />
              </a>
            </div>
          </details>
        </div>
      </article>
    </template>

    <div v-if="compensationModalOpen && compensationDraft" class="modal-backdrop" @click.self="closeCompensation">
      <section class="modal-card stats-compensation-modal" role="dialog" aria-modal="true" aria-labelledby="stats-compensation-title">
        <div class="modal-heading">
          <div>
            <p class="eyebrow">Estimation</p>
            <h2 id="stats-compensation-title">Tarifs de prestation</h2>
          </div>
          <button class="icon-button" type="button" aria-label="Fermer" @click="closeCompensation"><X :size="20" /></button>
        </div>

        <div class="estimate-scroll">
        <label class="field stats-bulk-rate-field">
          <span>Tarif à appliquer à toutes les salles</span>
          <div class="stats-bulk-rate-controls">
            <div class="input-suffix">
              <input v-model.number="bulkRoomRate" type="number" min="0" max="1000" step="0.01" inputmode="decimal">
              <span>€</span>
            </div>
            <button class="button button-secondary" type="button" @click="applyBulkRoomRate">Appliquer à toutes</button>
          </div>
          <small>Cette valeur remplit tous les tarifs de salles ci-dessous en une fois. Tu peux ensuite ajuster certaines salles avant d’enregistrer.</small>
        </label>

        <label class="field stats-net-field">
          <span>Pourcentage net estimé après URSSAF</span>
          <div class="input-suffix">
            <input v-model.number="compensationDraft.netPercent" type="number" min="0" max="100" step="0.01" inputmode="decimal">
            <span>%</span>
          </div>
        </label>

        <div class="stats-rate-list">
          <label v-for="room in compensationDraft.rooms" :key="room.roomId" class="stats-rate-row">
            <span>{{ room.roomName }}</span>
            <div class="input-suffix compact-rate-input">
              <input v-model.number="room.rate" type="number" min="0" max="1000" step="0.01" inputmode="decimal">
              <span>€</span>
            </div>
          </label>
        </div>

        <AppAlert v-if="compensationDraft.rooms.length === 0" type="warning">Aucune salle n’est encore connue. Lance une synchronisation Stats ou Planning afin de charger le catalogue complet des salles.</AppAlert>

        </div>
        <div class="modal-actions">
          <button class="button button-secondary" type="button" @click="closeCompensation">Annuler</button>
          <button class="button button-primary" type="button" :disabled="savingCompensation" @click="saveCompensation">
            {{ savingCompensation ? 'Enregistrement…' : 'Enregistrer' }}
          </button>
        </div>
      </section>
    </div>
  </section>
</template>
