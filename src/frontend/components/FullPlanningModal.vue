<script setup lang="ts">
import { formatPlanningComments, getDistinctPlanningObservations } from '../../backend/lib/planningComments'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ChevronLeft, ChevronRight, ExternalLink, X } from 'lucide-vue-next'
import {
  FULL_PLANNING_GRID_STEP_MINUTES,
  FULL_PLANNING_PORTRAIT_GRID_STEP_MINUTES,
  advanceFullPlanningLocalTimestamp,
  buildFullPlanningGrid,
  buildFullPlanningList,
  buildFullPlanningRoomLayout,
  getFullPlanningCurrentTimePosition,
  getFullPlanningGridPosition,
  getFullPlanningSlotState,
  getFullPlanningTemporalState,
  getPlanningGmBadgeStyle,
  getPlanningGmBadges,
  getPlanningGmNames,
  getUniquePlanningObservation,
  isPlanningPaymentIncomplete,
  shiftFullPlanningDayKey,
  shouldShowFullPlanningDetailOnCall,
  shouldShowFullPlanningNowDivider,
  type FullPlanningListMode
} from '../fullPlanning'
import type { FullPlanningScheduleResponse, PlanningDisplayOptions, PlanningItem } from '../types'

const props = defineProps<{
  options: PlanningDisplayOptions
  locationLabel: string
  loading: boolean
  loadingFromFourEscape: boolean
  error: string
  dayKey: string
  schedule: FullPlanningScheduleResponse | null
  selectedItem: PlanningItem | null
  selectedGmId: string | null
  detailUrl: string
  detailTitle: string
}>()

const emit = defineEmits<{
  options: [options: PlanningDisplayOptions]
  close: []
  select: [item: PlanningItem]
  closeDetail: []
  changeDate: [dayKey: string]
  openExternal: [item: PlanningItem, event: MouseEvent]
}>()

const primaryView = ref<'table' | 'list'>('table')
const listMode = ref<FullPlanningListMode>('gm')
const dateInput = ref<HTMLInputElement | null>(null)
const roomTooltip = ref<{ id: string; label: string; top: number; left: number } | null>(null)
const roomTooltipElement = ref<HTMLElement | null>(null)
let roomTooltipTimer: ReturnType<typeof setTimeout> | null = null
let roomTooltipOutsideListenerScheduled = false
const FULL_PLANNING_LANE_HEIGHT_PX = 52
const FULL_PLANNING_GM_BADGE_ROW_HEIGHT_PX = 18

type ScrollLockSnapshot = {
  scrollX: number
  scrollY: number
  htmlOverflow: string
  htmlOverscrollBehavior: string
  bodyPosition: string
  bodyTop: string
  bodyLeft: string
  bodyRight: string
  bodyWidth: string
  bodyOverflow: string
  bodyOverscrollBehavior: string
}

let scrollLockSnapshot: ScrollLockSnapshot | null = null

// Freeze the document behind the fullscreen modal while preserving its exact scroll position.
const lockBackgroundScroll = () => {
  if (typeof window === 'undefined' || typeof document === 'undefined' || scrollLockSnapshot) return

  const html = document.documentElement
  const body = document.body
  scrollLockSnapshot = {
    scrollX: window.scrollX,
    scrollY: window.scrollY,
    htmlOverflow: html.style.overflow,
    htmlOverscrollBehavior: html.style.overscrollBehavior,
    bodyPosition: body.style.position,
    bodyTop: body.style.top,
    bodyLeft: body.style.left,
    bodyRight: body.style.right,
    bodyWidth: body.style.width,
    bodyOverflow: body.style.overflow,
    bodyOverscrollBehavior: body.style.overscrollBehavior
  }

  html.style.overflow = 'hidden'
  html.style.overscrollBehavior = 'none'
  body.style.position = 'fixed'
  body.style.top = `-${scrollLockSnapshot.scrollY}px`
  body.style.left = `-${scrollLockSnapshot.scrollX}px`
  body.style.right = '0'
  body.style.width = '100%'
  body.style.overflow = 'hidden'
  body.style.overscrollBehavior = 'none'
}

// Restore the page exactly as it was before the fullscreen modal captured scrolling.
const unlockBackgroundScroll = () => {
  if (typeof window === 'undefined' || typeof document === 'undefined' || !scrollLockSnapshot) return

  const snapshot = scrollLockSnapshot
  const html = document.documentElement
  const body = document.body
  html.style.overflow = snapshot.htmlOverflow
  html.style.overscrollBehavior = snapshot.htmlOverscrollBehavior
  body.style.position = snapshot.bodyPosition
  body.style.top = snapshot.bodyTop
  body.style.left = snapshot.bodyLeft
  body.style.right = snapshot.bodyRight
  body.style.width = snapshot.bodyWidth
  body.style.overflow = snapshot.bodyOverflow
  body.style.overscrollBehavior = snapshot.bodyOverscrollBehavior
  scrollLockSnapshot = null
  window.scrollTo(snapshot.scrollX, snapshot.scrollY)
}

const sourceItems = computed(() => props.schedule?.items ?? [])
const place = (item: PlanningItem) => {
  const name = item.premiseName || item.roomName.match(/\(([^()]+)\)(?:\s+Privatisé)?$/i)?.[1] || 'Autres salles'
  return /^bordeaux(?:[- ]lac)?$/i.test(name) ? 'Bordeaux-Lac' : name
}
const alpha = (a: string, b: string) => a.localeCompare(b, 'fr', { numeric: true, sensitivity: 'base' })
const places = computed(() => [...new Set([...sourceItems.value].sort((a,b) => (a.roomOrder ?? Infinity) - (b.roomOrder ?? Infinity)).map(place))])
const updateOptions = (patch: Partial<PlanningDisplayOptions>) => emit('options', { ...props.options, ...patch })
const togglePlace = (name: string) => {
  const selected = new Set(props.options.places.length ? props.options.places : places.value)
  if (selected.has(name)) selected.delete(name)
  else selected.add(name)
  updateOptions({ places: places.value.every(p => selected.has(p)) ? [] : [...selected] })
}
const items = computed(() => sourceItems.value
  .filter(item => !props.options.places.length || props.options.places.includes(place(item)))
  .map(item => item.isQuote && !props.options.quotes ? { ...item, isQuote: false } : item))
const compareRooms = (a: PlanningItem, b: PlanningItem) => props.options.alphabetical
  ? alpha(place(a), place(b)) || alpha(a.roomName, b.roomName)
  : places.value.indexOf(place(a)) - places.value.indexOf(place(b)) || (a.roomOrder ?? Infinity) - (b.roomOrder ?? Infinity)
const roomInfo = computed(() => new Map(items.value.map(item => [item.roomId || item.roomName, item])))
const roomPlace = (id: string) => place(roomInfo.value.get(id)!)
const members = computed(() => props.schedule?.gms ?? [])
const normalizeGmName = (name: string) => name
  .normalize('NFD')
  .replace(/\p{Diacritic}/gu, '')
  .toLocaleLowerCase('fr')
  .match(/[a-z0-9]+/g)
  ?.sort()
  .join(' ') || ''
const selectedGmExternalIds = computed(() => {
  if (!props.selectedGmId) return new Set<string>()
  const selectedMember = members.value.find(member => member.externalId === props.selectedGmId)
  if (!selectedMember) return new Set([props.selectedGmId])
  const selectedName = normalizeGmName(selectedMember.name)
  return new Set(members.value
    .filter(member => normalizeGmName(member.name) === selectedName)
    .map(member => member.externalId))
})
const isSelectedGmSlot = (item: PlanningItem) => item.gmExternalIds.some(id => selectedGmExternalIds.value.has(id))
const isPortraitViewport = ref(false)
const isCompactPortraitViewport = ref(false)
let portraitMediaQuery: MediaQueryList | null = null
let compactPortraitMediaQuery: MediaQueryList | null = null
const compactPortraitEnabled = computed(() => isCompactPortraitViewport.value)
const gridStepMinutes = computed(() => isPortraitViewport.value
  ? FULL_PLANNING_PORTRAIT_GRID_STEP_MINUTES
  : FULL_PLANNING_GRID_STEP_MINUTES)
const grid = computed(() => {
  const result = buildFullPlanningGrid(items.value, gridStepMinutes.value)
  result.rooms.sort((a,b) => compareRooms(roomInfo.value.get(a.id)!, roomInfo.value.get(b.id)!))
  return result
})
const roomLayouts = computed(() => new Map(grid.value.rooms.map(room => {
  const roomItems = items.value.filter(item => (item.roomId || item.roomName) === room.id)
  return [room.id, buildFullPlanningRoomLayout(roomItems)]
})))
const listGroups = computed(() => {
  const groups = buildFullPlanningList(items.value, members.value, listMode.value)
  return listMode.value === 'room' ? groups.sort((a,b) => compareRooms(a.items[0]!.item,b.items[0]!.item)) : groups
})
const liveCurrentLocalTimestamp = ref('')
let planningClockSource = ''
let planningClockBrowserAnchor = 0
let planningClockTimer: ReturnType<typeof setInterval> | null = null

const refreshPlanningClock = () => {
  liveCurrentLocalTimestamp.value = planningClockSource
    ? advanceFullPlanningLocalTimestamp(planningClockSource, Date.now() - planningClockBrowserAnchor)
    : ''
}

watch(() => props.schedule, schedule => {
  planningClockSource = schedule?.currentLocalTimestamp || ''
  planningClockBrowserAnchor = schedule?.receivedAt ?? Date.now()
  refreshPlanningClock()
}, { immediate: true })

const currentLocalTimestamp = computed(() => liveCurrentLocalTimestamp.value)
const currentTimeLineStyle = computed(() => {
  const position = getFullPlanningCurrentTimePosition(currentLocalTimestamp.value, grid.value)
  return position ? { left: `${position.leftPercent}%` } : null
})
const gridStyle = computed(() => ({
  '--full-planning-time-count': String(Math.max(1, grid.value.times.length)),
  '--full-planning-room-count': String(Math.max(1, grid.value.rooms.length))
}))

const formatTime = (value: string | null | undefined) => value?.slice(11, 16) || '—'

const formatHorizontalStartTime = (value: string | null | undefined) => {
  const time = formatTime(value)
  return time === '—' ? time : time.replace(':', 'h')
}

const formatCompactStartTime = (value: string | null | undefined) => {
  const time = formatTime(value)
  if (time === '—') return { hours: '—', minutes: '' }
  const [hours = '00', minutes = '00'] = time.split(':')
  return { hours: `${hours}h`, minutes: `${minutes}m` }
}

const formatDate = (dayKey: string) => {
  const date = new Date(`${dayKey}T12:00:00`)
  if (Number.isNaN(date.getTime())) return dayKey
  return new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(date)
}

const formatHeaderDate = (dayKey: string) => {
  const date = new Date(`${dayKey}T12:00:00`)
  if (Number.isNaN(date.getTime())) return dayKey
  return new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' }).format(date)
}

const formatMoney = (value: number | null | undefined) => typeof value === 'number'
  ? new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(value)
  : '—'

const formatPayment = (item: PlanningItem) => {
  if (!item.isBooked) return 'Non applicable'
  if (item.paymentStatus === 'paid') return 'Payé'
  if (item.paymentStatus === 'unpaid') return 'Paiement incomplet'
  return 'Inconnu'
}

const formatRecordedState = (item: PlanningItem) => {
  if (item.isQuote && props.options.quotes) return 'Devis'
  if (!item.isBooked) return 'Aucune réservation'
  if (item.isSessionRecorded === true) return 'Enregistrée'
  return 'Pas encore enregistrée'
}

const getGridRoomLayout = (roomId: string) => roomLayouts.value.get(roomId) ?? { laneCount: 1, items: [] }
const getGridBaseLaneHeight = () => compactPortraitEnabled.value ? 76 : FULL_PLANNING_LANE_HEIGHT_PX

// Give every assigned GM enough vertical room when a short slot cannot grow horizontally.
const getGridLaneHeight = (roomId: string) => {
  const baseHeight = getGridBaseLaneHeight()
  const maximumBadgeCount = getGridRoomLayout(roomId).items.reduce((maximum, entry) => (
    Math.max(maximum, getPlanningGmBadges(entry.item, members.value).length)
  ), 1)
  const extraRowHeight = compactPortraitEnabled.value ? 16 : FULL_PLANNING_GM_BADGE_ROW_HEIGHT_PX
  return baseHeight + Math.max(0, maximumBadgeCount - 1) * extraRowHeight
}

const getGridTimelineStyle = (roomId: string) => ({
  '--full-planning-time-count': String(Math.max(1, grid.value.times.length)),
  minHeight: `${getGridRoomLayout(roomId).laneCount * getGridLaneHeight(roomId)}px`
})

const getGridItemStyle = (item: PlanningItem, lane: number) => {
  const position = getFullPlanningGridPosition(item, grid.value)
  if (!position) return { display: 'none' }

  const laneHeight = getGridLaneHeight(item.roomId || item.roomName)
  return {
    left: `${position.leftPercent}%`,
    width: `${position.widthPercent}%`,
    top: `${lane * laneHeight + 3}px`,
    minHeight: `${getGridBaseLaneHeight() - 6}px`
  }
}

const detailIdentityRows = computed(() => {
  const item = props.selectedItem
  if (!item) return []

  return [
    ['Game Master', props.schedule?.gms ? getPlanningGmNames(item, props.schedule.gms).join(', ') || 'Sans GM' : '—'],
    ['Salle', item.roomName || '—'],
    ...(shouldShowFullPlanningDetailOnCall(item, currentLocalTimestamp.value)
      ? [['En appel', item.availableOnCall === true ? 'Oui' : 'Non']]
      : [])
  ]
})

const detailCustomerRows = computed(() => {
  const item = props.selectedItem
  if (!item || item.isClosing) return []

  return [
    ['Client', item.customerName || '—'],
    ['Téléphone', item.phoneNumber || '—'],
    ['Email', item.customerEmail || '—'],
    ['Joueurs', item.playerCount ?? '—'],
    ...(item.teamCount === 1 ? [] : [['Équipes', item.teamCount ?? '—']])
  ]
})

const detailPaymentRows = computed(() => {
  const item = props.selectedItem
  if (!item || item.isClosing) return []

  return [
    ['Payé / total', `${formatMoney(item.amountPaid)} / ${formatMoney(item.amountTotal)}`],
    ['Reste dû', formatMoney(item.remainingDue)],
    ['Paiement', formatPayment(item)]
  ]
})

const detailStatusRows = computed(() => {
  const item = props.selectedItem
  if (!item) return []

  if (item.isClosing) return [['Réservation', 'FERMÉ']]

  return [
    ['Réservation', item.isBooked ? 'Oui' : 'Non'],
    ['Session', formatRecordedState(item)],
    ['Source', item.bookingSource || '—']
  ]
})

const detailObservations = computed(() => getDistinctPlanningObservations(
  props.selectedItem?.bookingObservation,
  props.selectedItem?.clientObservation,
  props.selectedItem?.orderComments
))
const uniquePlanningObservation = computed(() => props.selectedItem ? getUniquePlanningObservation(props.selectedItem) : null)
const detailIconUrls = computed(() => props.selectedItem?.iconUrls ?? [])

// Remove the floating room tooltip and every pending automatic-close listener/timer.
const closeRoomTooltip = () => {
  roomTooltip.value = null

  if (roomTooltipTimer) {
    clearTimeout(roomTooltipTimer)
    roomTooltipTimer = null
  }

  document.removeEventListener('pointerdown', closeRoomTooltip)
  roomTooltipOutsideListenerScheduled = false
}

// Render room names outside the sticky table so following rows can never clip the tooltip.
const toggleRoomTooltip = async (event: MouseEvent, room: { id: string; name: string }) => {
  event.stopPropagation()

  if (roomTooltip.value?.id === room.id) {
    closeRoomTooltip()
    return
  }

  closeRoomTooltip()
  const target = event.currentTarget as HTMLElement
  const bounds = target.getBoundingClientRect()
  roomTooltip.value = { id: room.id, label: room.name, top: bounds.bottom + 6, left: Math.max(10, bounds.left) }
  await nextTick()

  if (roomTooltip.value?.id === room.id && roomTooltipElement.value) {
    const tooltipBounds = roomTooltipElement.value.getBoundingClientRect()
    const left = Math.max(10, Math.min(bounds.left, window.innerWidth - tooltipBounds.width - 10))
    const belowTop = bounds.bottom + 6
    const top = belowTop + tooltipBounds.height <= window.innerHeight - 10
      ? belowTop
      : Math.max(10, bounds.top - tooltipBounds.height - 6)
    roomTooltip.value = { ...roomTooltip.value, top, left }
  }

  roomTooltipTimer = setTimeout(closeRoomTooltip, 3000)
  roomTooltipOutsideListenerScheduled = true
  setTimeout(() => {
    if (roomTooltipOutsideListenerScheduled && roomTooltip.value) {
      document.addEventListener('pointerdown', closeRoomTooltip, { once: true })
    }
  }, 0)
}

// Ask the browser for its native date picker while keeping a compact custom header button.
const openDatePicker = () => {
  const input = dateInput.value
  if (!input) return

  if (typeof input.showPicker === 'function') input.showPicker()
  else {
    input.focus()
    input.click()
  }
}

// Load the exact calendar day selected by the native date input.
const handleDateInput = (event: Event) => {
  const dayKey = (event.target as HTMLInputElement).value
  if (dayKey) emit('changeDate', dayKey)
}

// Move the full planning by exactly one displayed planning day.
const shiftDate = (days: number) => emit('changeDate', shiftFullPlanningDayKey(props.dayKey, days))

const isCurrentEntry = (item: PlanningItem) => item.isBooked && currentLocalTimestamp.value
  ? getFullPlanningTemporalState(item, currentLocalTimestamp.value) === 'current'
  : false

// Keep grid markers and the forced compact mobile layout synchronized with the viewport.
const updateViewportModes = () => {
  isPortraitViewport.value = portraitMediaQuery?.matches ?? false
  isCompactPortraitViewport.value = compactPortraitMediaQuery?.matches ?? false
}

onMounted(() => {
  lockBackgroundScroll()
  portraitMediaQuery = window.matchMedia('(orientation: portrait)')
  compactPortraitMediaQuery = window.matchMedia('(orientation: portrait) and (max-width: 700px) and (hover: none) and (pointer: coarse)')
  updateViewportModes()
  portraitMediaQuery.addEventListener('change', updateViewportModes)
  compactPortraitMediaQuery.addEventListener('change', updateViewportModes)
  document.addEventListener('visibilitychange', refreshPlanningClock)
  planningClockTimer = setInterval(refreshPlanningClock, 30_000)
})

onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', refreshPlanningClock)
  closeRoomTooltip()
  portraitMediaQuery?.removeEventListener('change', updateViewportModes)
  compactPortraitMediaQuery?.removeEventListener('change', updateViewportModes)
  portraitMediaQuery = null
  compactPortraitMediaQuery = null
  if (planningClockTimer) clearInterval(planningClockTimer)
  planningClockTimer = null
  unlockBackgroundScroll()
})
</script>

<template>
  <div class="modal-overlay full-planning-overlay" role="dialog" aria-modal="true" aria-labelledby="full-planning-title">
    <section class="full-planning-modal">
      <header class="full-planning-header">
        <div class="full-planning-heading-block">
          <p class="eyebrow full-planning-location-label">{{ locationLabel }}</p>
          <h2 id="full-planning-title">Planning entier</h2>
        </div>

        <div class="full-planning-date-block">
          <div class="full-planning-date-navigation" aria-label="Navigation par date">
            <button class="icon-button" type="button" aria-label="Jour précédent" @click="shiftDate(-1)"><ChevronLeft :size="20" /></button>
            <button class="full-planning-date-button" type="button" :title="formatDate(dayKey)" @click="openDatePicker">
              {{ formatHeaderDate(dayKey) }}
            </button>
            <input ref="dateInput" class="full-planning-native-date-input" type="date" :value="dayKey" tabindex="-1" aria-hidden="true" @change="handleDateInput">
            <button class="icon-button" type="button" aria-label="Jour suivant" @click="shiftDate(1)"><ChevronRight :size="20" /></button>
          </div>
          <p v-if="schedule" class="muted compact full-planning-day-range">
            Journée de {{ schedule.dayStartHour === 6 ? '06:00 → 06:00' : '00:00 → 00:00' }}
          </p>
        </div>

        <button class="icon-button full-planning-close-button" type="button" aria-label="Fermer" @click="emit('close')"><X :size="22" /></button>
      </header>

      <div class="full-planning-view-tabs" role="tablist" aria-label="Vue du planning entier">
        <button type="button" :class="{ active: primaryView === 'table' }" @click="primaryView = 'table'">Tableau</button>
        <button type="button" :class="{ active: primaryView === 'list' }" @click="primaryView = 'list'">Liste</button>
      </div>

      <div class="full-controls">
        <details v-if="places.length">
          <summary>Lieux · {{ options.places.length ? options.places.join(', ') : 'Tous' }}</summary>
          <button type="button" class="button button-small" @click="updateOptions({ places: [] })">Tous les lieux</button>
          <label v-for="name in places" :key="name"><input type="checkbox" :checked="!options.places.length || options.places.includes(name)" @change="togglePlace(name)"> {{ name }}</label>
        </details>
        <label><input type="checkbox" role="switch" :checked="options.alphabetical" @change="updateOptions({ alphabetical: !options.alphabetical })"> Ordre alphabétique</label>
        <label><input type="checkbox" role="switch" :checked="options.quotes" @change="updateOptions({ quotes: !options.quotes })"> Devis</label>
        <strong v-if="loading && schedule" role="status">Actualisation…</strong>
      </div>
      <div v-if="loading && !schedule" class="full-planning-state">
        <strong>{{ loadingFromFourEscape ? 'Recherche des informations sur 4escape…' : 'Chargement du planning…' }}</strong>
        <small v-if="loadingFromFourEscape">Cette consultation est temporaire et ne sera pas enregistrée dans 4GMs.</small>
      </div>
      <div v-else-if="error && !schedule" class="full-planning-state full-planning-state-error">{{ error }}</div>
      <div v-else-if="!schedule || schedule.items.length === 0" class="full-planning-state">
        <strong>Aucun créneau sur cette journée.</strong>
        <small v-if="schedule?.source === 'stats'">Journée lue depuis l’historique Stats.</small>
        <small v-else-if="schedule?.source === '4escape'">Données consultées directement sur 4escape sans être enregistrées.</small>
      </div>

      <div v-else-if="!items.length" class="full-planning-state">Aucun créneau pour ces lieux. Sélectionne « Tous les lieux » pour afficher la journée.</div>
      <template v-else>
        <p v-if="error" class="full-planning-state-error" role="alert">{{ error }}</p>
        <p v-if="schedule.source === 'stats'" class="full-planning-source-note">Historique chargé depuis les données Stats disponibles dans 4GMs.</p>
        <p v-else-if="schedule.source === '4escape'" class="full-planning-source-note">Planning chargé directement depuis 4escape · aucune donnée de cette consultation n’a été enregistrée dans 4GMs.</p>

        <section v-if="primaryView === 'table'" class="full-planning-table-view" :class="{ 'is-compact-portrait': compactPortraitEnabled }">
          <div class="full-planning-rotate-hint">Tourner votre écran pour mieux voir</div>

          <div class="full-planning-legend" aria-label="Légende du planning entier">
            <span v-if="options.quotes"><i class="full-planning-legend-color state-quote"></i>Devis</span>
          <span><i class="full-planning-legend-color state-empty"></i>Aucune réservation pour le moment</span>
            <span><i class="full-planning-legend-color state-recorded"></i>Réservation enregistrée</span>
            <span><i class="full-planning-legend-color state-unrecorded"></i>Réservation à enregistrer</span>
            <span><i class="full-planning-legend-color state-unrecorded-comment"></i>Réservation à enregistrer avec commentaire</span>
            <span class="full-planning-legend-symbols">
              <span><strong>📞</strong>En appel</span>
              <span><strong>💲</strong>Paiement incomplet</span>
              <span><strong>❌</strong>Créneau fermé</span>
            </span>
          </div>

          <div class="full-planning-grid-scroll" :class="{ 'is-compact-portrait': compactPortraitEnabled }" @scroll.passive="closeRoomTooltip">
            <table class="full-planning-grid" :class="{ 'is-compact-portrait': compactPortraitEnabled }" :style="gridStyle">
              <colgroup>
                <col class="full-planning-room-column">
                <col v-for="time in grid.times" :key="`col-${time.key}`" class="full-planning-time-column">
              </colgroup>
              <thead>
                <tr>
                  <th class="full-planning-room-heading">Salle</th>
                  <th v-for="time in grid.times" :key="time.key" class="full-planning-time-heading">{{ time.label }}</th>
                </tr>
              </thead>
              <tbody>
                <template v-for="(room, index) in grid.rooms" :key="room.id">
                <tr v-if="!index || roomPlace(grid.rooms[index - 1]!.id) !== roomPlace(room.id)"><th class="place-heading" :colspan="1 + Math.max(1, grid.times.length)">{{ roomPlace(room.id) }}</th></tr>
                <tr>
                  <th class="full-planning-room-name" scope="row">
                    <button type="button" :aria-expanded="roomTooltip?.id === room.id" @click="toggleRoomTooltip($event, room)">
                      <span>{{ room.name }}</span>
                    </button>
                  </th>
                  <td class="full-planning-room-timeline-cell" :colspan="Math.max(1, grid.times.length)">
                    <div class="full-planning-room-timeline" :style="getGridTimelineStyle(room.id)">
                      <span v-if="currentTimeLineStyle" class="full-planning-current-time-line" :style="currentTimeLineStyle" aria-hidden="true"></span>
                      <span v-for="time in grid.times" :key="`${room.id}-background-${time.key}`" class="full-planning-grid-empty-cell" aria-hidden="true"></span>
                      <button
                        v-for="laneItem in getGridRoomLayout(room.id).items"
                        :key="laneItem.item.cacheKey"
                        type="button"
                        class="full-planning-slot"
                        :class="[`state-${getFullPlanningSlotState(laneItem.item)}`, { 'is-selected-gm': isSelectedGmSlot(laneItem.item) }]"
                        :style="getGridItemStyle(laneItem.item, laneItem.lane)"
                        :title="`${laneItem.item.roomName} · ${formatTime(laneItem.item.start)} → ${formatTime(laneItem.item.end)}`"
                        @click="emit('select', laneItem.item)"
                      >
                        <template v-if="compactPortraitEnabled">
                          <span class="full-planning-slot-time full-planning-slot-hour">{{ formatCompactStartTime(laneItem.item.start).hours }}</span>
                          <span class="full-planning-slot-time full-planning-slot-minute">{{ formatCompactStartTime(laneItem.item.start).minutes }}</span>
                          <span v-if="laneItem.item.isClosing" class="full-planning-slot-gm full-planning-closed-marker" aria-label="Créneau fermé">❌</span>
                          <span v-else class="full-planning-slot-gm" :aria-label="getPlanningGmNames(laneItem.item, members).join(', ') || 'Sans GM'">
                            <span
                              v-for="badge in getPlanningGmBadges(laneItem.item, members)"
                              :key="badge.externalId"
                              class="full-planning-gm-badge"
                              :style="getPlanningGmBadgeStyle(badge.color)"
                              :title="badge.name"
                            >{{ badge.initials }}</span>
                            <span v-if="getPlanningGmBadges(laneItem.item, members).length === 0">—</span>
                          </span>
                          <span v-if="isPlanningPaymentIncomplete(laneItem.item) || laneItem.item.availableOnCall === true" class="full-planning-slot-alerts">
                            <span v-if="laneItem.item.availableOnCall === true" class="full-planning-on-call-alert" aria-label="En appel">📞</span>
                            <span v-if="isPlanningPaymentIncomplete(laneItem.item)" class="full-planning-payment-alert" aria-label="Paiement incomplet">💲</span>
                          </span>
                        </template>
                        <template v-else>
                          <span class="full-planning-slot-time">{{ formatHorizontalStartTime(laneItem.item.start) }}</span>
                          <span v-if="laneItem.item.isClosing" class="full-planning-slot-gm full-planning-closed-marker" aria-label="Créneau fermé">❌</span>
                          <span v-else class="full-planning-slot-gm" :aria-label="getPlanningGmNames(laneItem.item, members).join(', ') || 'Sans GM'">
                            <span
                              v-for="badge in getPlanningGmBadges(laneItem.item, members)"
                              :key="badge.externalId"
                              class="full-planning-gm-badge"
                              :style="getPlanningGmBadgeStyle(badge.color)"
                              :title="badge.name"
                            >{{ badge.initials }}</span>
                            <span v-if="getPlanningGmBadges(laneItem.item, members).length === 0">—</span>
                          </span>
                          <span v-if="isPlanningPaymentIncomplete(laneItem.item) || laneItem.item.availableOnCall === true" class="full-planning-slot-alerts">
                            <span v-if="laneItem.item.availableOnCall === true" class="full-planning-on-call-alert" aria-label="En appel">📞</span>
                            <span v-if="isPlanningPaymentIncomplete(laneItem.item)" class="full-planning-payment-alert" aria-label="Paiement incomplet">💲</span>
                          </span>
                        </template>
                      </button>
                    </div>
                  </td>
                </tr>
                </template>
              </tbody>
            </table>
          </div>
        </section>

        <section v-else class="full-planning-list-view">
          <div class="full-planning-list-tabs" role="tablist" aria-label="Regroupement de la liste">
            <button type="button" :class="{ active: listMode === 'gm' }" @click="listMode = 'gm'">Par GM</button>
            <button type="button" :class="{ active: listMode === 'room' }" @click="listMode = 'room'">Par salle</button>
          </div>

          <div class="full-planning-list-groups">
            <details v-for="group in listGroups" :key="group.key" class="full-planning-list-group">
              <summary><span v-if="listMode === 'room'">{{ place(group.items[0]!.item) }} · </span>{{ group.label }}</summary>
              <ul>
                <template v-for="(entry, index) in group.items" :key="`${entry.item.cacheKey}-${entry.counterpart}`">
                  <li v-if="currentLocalTimestamp && shouldShowFullPlanningNowDivider(group.items, index, currentLocalTimestamp)" class="full-planning-now-divider" aria-hidden="true">
                    <hr>
                  </li>
                  <li :class="{ 'is-current': isCurrentEntry(entry.item) }">
                    <button type="button" @click="emit('select', entry.item)">
                      <strong>{{ formatTime(entry.item.start) }}</strong>
                      <span>: {{ entry.counterpart }}</span>
                      <span v-if="entry.item.isQuote" class="status-pill status-quote">Devis</span>
                      <span v-if="entry.item.isClosing" class="full-planning-list-closed-marker" aria-label="Créneau fermé"> ❌</span>
                      <span v-if="entry.item.availableOnCall === true" aria-label="En appel"> 📞</span>
                      <span v-if="isPlanningPaymentIncomplete(entry.item)" aria-label="Paiement incomplet"> 💲</span>
                    </button>
                  </li>
                </template>
              </ul>
            </details>
          </div>
        </section>
      </template>
    </section>

    <Teleport to="body">
      <div
        v-if="roomTooltip"
        ref="roomTooltipElement"
        class="full-planning-room-tooltip"
        role="tooltip"
        :style="{ top: `${roomTooltip.top}px`, left: `${roomTooltip.left}px` }"
        @pointerdown.stop
      >
        {{ roomTooltip.label }}
      </div>
    </Teleport>

    <div v-if="selectedItem" class="modal-overlay full-planning-detail-overlay" role="dialog" aria-modal="true" aria-labelledby="full-planning-detail-title" @click.self="emit('closeDetail')">
      <article class="modal-card full-planning-detail-modal">
        <div class="modal-heading full-planning-detail-heading">
          <div class="full-planning-detail-heading-copy">
            <p class="eyebrow">{{ selectedItem.roomName }} · {{ formatTime(selectedItem.start) }}</p>
            <div class="full-planning-detail-title-row">
              <h2 id="full-planning-detail-title">Détails du créneau</h2>
              <a
                class="button button-outline button-small full-planning-detail-external-button"
                :href="detailUrl"
                :title="detailTitle"
                target="_blank"
                rel="noopener noreferrer"
                @click="emit('openExternal', selectedItem, $event)"
              >
                Voir sur 4escape
                <ExternalLink :size="15" aria-hidden="true" />
              </a>
            </div>
          </div>
          <button class="icon-button" type="button" aria-label="Fermer les détails" @click="emit('closeDetail')"><X :size="20" /></button>
        </div>

        <div class="full-planning-detail-groups">
          <section class="full-planning-detail-group full-planning-detail-identity" aria-label="Créneau">
            <span class="full-planning-detail-zone-emoji" aria-hidden="true">🗓️</span>
            <div v-if="!selectedItem.isClosing" class="full-planning-detail-reference-row">
              <div class="full-planning-detail-reference">
                <span>Référence</span>
                <strong>{{ selectedItem.bookingReference || '—' }}</strong>
              </div>
              <div v-if="detailIconUrls.length" class="planning-inline-icons full-planning-detail-top-icons" aria-label="Icônes associées">
                <img v-for="icon in detailIconUrls" :key="icon" class="planning-inline-icon" :src="icon" alt="" loading="lazy">
              </div>
            </div>
            <dl>
              <div v-for="([label, value], index) in detailIdentityRows" :key="`${label}-${index}`">
                <dt>{{ label }}</dt>
                <dd :class="{ 'full-planning-detail-primary': label === 'Game Master' }">{{ value }}</dd>
              </div>
            </dl>
          </section>

          <section v-if="detailCustomerRows.length" class="full-planning-detail-group" aria-label="Client et joueurs">
            <span class="full-planning-detail-zone-emoji" aria-hidden="true">🙋‍♂️</span>
            <dl>
              <div v-for="([label, value], index) in detailCustomerRows" :key="`${label}-${index}`">
                <dt>{{ label }}</dt>
                <dd>{{ value }}</dd>
              </div>
            </dl>
          </section>

          <section v-if="detailPaymentRows.length" class="full-planning-detail-group" aria-label="Paiement">
            <span class="full-planning-detail-zone-emoji" aria-hidden="true">💵</span>
            <dl>
              <div v-for="([label, value], index) in detailPaymentRows" :key="`${label}-${index}`">
                <dt>{{ label }}</dt>
                <dd>{{ value }}</dd>
              </div>
            </dl>
          </section>

          <section class="full-planning-detail-group" aria-label="Réservation et session">
            <span class="full-planning-detail-zone-emoji" aria-hidden="true">🗒️</span>
            <dl>
              <div v-for="([label, value], index) in detailStatusRows" :key="`${label}-${index}`">
                <dt>{{ label }}</dt>
                <dd>{{ value }}</dd>
              </div>
            </dl>
          </section>
        </div>

        <section v-if="detailObservations.bookingObservation || detailObservations.clientObservation || uniquePlanningObservation" class="full-planning-detail-section">
          <h3>Commentaires et observations</h3>
          <p v-if="detailObservations.bookingObservation"><strong>Réservation :</strong> {{ detailObservations.bookingObservation }}</p>
          <p v-if="detailObservations.clientObservation"><strong>Client :</strong> {{ detailObservations.clientObservation }}</p>
          <p v-if="uniquePlanningObservation"><strong>Planning :</strong> {{ uniquePlanningObservation }}</p>
        </section>

        <section v-if="selectedItem.orderComments?.length" class="full-planning-detail-section">
          <h3>Commentaire(s) : 💬 {{ selectedItem.orderComments.length }}</h3>
          <p class="full-planning-order-comment">{{ formatPlanningComments(null, null, [...selectedItem.orderComments].sort((a,b) => (b.createdAt || '').localeCompare(a.createdAt || '')))?.split('\n').slice(1).join('\n') }}</p>
        </section>

        <section v-if="selectedItem.groupPhotoUrl" class="full-planning-detail-section full-planning-group-photo-section">
          <h3>Photo du groupe</h3>
          <img class="full-planning-group-photo" :src="selectedItem.groupPhotoUrl" :alt="`Photo du groupe de ${selectedItem.roomName}`" loading="lazy">
        </section>
      </article>
    </div>
  </div>
</template>
