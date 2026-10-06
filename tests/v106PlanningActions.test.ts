import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { getNextAvailabilityDate, getSecondUpcomingMonday, normalizeAvailabilityTimeValue, readAvailabilityFormMemory, writeAvailabilityFormMemory } from '../src/frontend/planningAvailability.js'
import {
  parsePlanningOrganizationAvailability,
  parsePlanningOrganizationCatalogFromHtml
} from '../src/backend/services/fourEscapeClient.js'
import { normalizeAvailabilitySelections } from '../src/backend/services/availabilityService.js'

const read = (path: string) => readFileSync(path, 'utf8')

describe('planning actions and availability', () => {
  it('remembers the reserved-only filter together with the planning view preferences', () => {
    const planning = read('src/frontend/views/PlanningView.vue')
    const settings = read('src/backend/routes/settings.ts')
    const database = read('src/backend/lib/database.ts')

    expect(planning).toContain('reservedOnly.value = settingsResponse.planning.reservedOnly')
    expect(planning).toContain('reservedOnly: reservedOnly.value')
    expect(planning).toContain('@click="toggleReservedOnly"')
    expect(settings).toContain('reservedOnly = record.reservedOnly === true')
    expect(database).toContain('planning_reserved_only INTEGER NOT NULL DEFAULT 0')
  })

  it('uses the Monday after next as the default availability date', () => {
    expect(getSecondUpcomingMonday(new Date(2026, 7, 13, 12))).toBe('2026-08-24')
    expect(getSecondUpcomingMonday(new Date(2026, 7, 17, 12))).toBe('2026-08-31')
    expect(getNextAvailabilityDate('2026-08-31')).toBe('2026-09-01')
  })

  it('extracts enabled tasks and availability types from BookingData', () => {
    const html = `
      <script>
        window.App.BookingData.tasks = [{"_id":"task-1","reference":"gm","name":"GM Bordeaux","enabled":true,"color":"#123456"},{"_id":"task-off","name":"Masquée","enabled":false}]
        window.App.BookingData.slotAccountStatus = [{"_id":"status-1","reference":"Disponibilité AE","name":"Disponibilité AE","enabled":true,"color":"#abcdef"}]
      </script>
    `

    expect(parsePlanningOrganizationCatalogFromHtml(html)).toEqual({
      tasks: [{ id: 'task-1', reference: 'gm', name: 'GM Bordeaux', color: '#123456' }],
      statuses: [{ id: 'status-1', reference: 'Disponibilité AE', name: 'Disponibilité AE', color: '#abcdef' }]
    })
  })

  it('matches organization availability by stable account id and keeps editable fields', () => {
    const payload = {
      success: true,
      eventsData: [
        {
          type: 'organization',
          start: '2026-08-24 12:00:00',
          end: '2026-08-24 19:00:00',
          slotId: 'slot-123456',
          account: { _id: 'gm-123', user: { name: { full: 'Sarah TEST' } } },
          taskId: 'task-1',
          account_status: 'Disponibilité AE',
          slot: {
            _id: 'slot-123456',
            type: 'organization',
            account: { _id: 'gm-123', user: { name: { full: 'Sarah TEST' } } },
            starts_on: 720,
            ends_on: 1140,
            observations: 'Commentaire',
            task: { _id: 'task-1' },
            account_status: 'Disponibilité AE'
          }
        }
      ]
    }

    expect(parsePlanningOrganizationAvailability(payload, new Set(['gm-123']), 'Autre nom')).toEqual({
      slotId: 'slot-123456',
      startsOn: '12:00',
      endsOn: '19:00',
      taskId: 'task-1',
      accountStatus: 'Disponibilité AE',
      observations: 'Commentaire'
    })
  })

  it('renders responsive planning controls and disables personal actions when credentials are missing', () => {
    const planning = read('src/frontend/views/PlanningView.vue')
    const styles = read('src/frontend/styles.css')

    expect(planning).toContain('class="planning-primary-row"')
    expect(planning).toContain('IdentityCompactSelector')
    expect(planning).toContain('Voir planning entier')
    expect(planning).toContain('<FullPlanningModal')
    expect(planning).not.toContain('class="panel identity-panel"')
    expect(planning).toContain('class="planning-control-row"')
    expect(planning).toContain('class="planning-action-row"')
    expect(planning).toContain('Actions :')
    expect(planning).toContain('Disponibilités')
    expect(planning).toContain(':aria-disabled="!selectedLocation.hasStoredCredentials"')
    expect(planning).toContain('Paramètres → Établissements → Accès personnel 4escape')
    expect(planning).toContain("'single-session': group.visibleSchedule.length === 1")
    expect(styles).toContain('.day-cards-grid.single-session {')
    expect(styles).toContain('.full-planning-open-button {')
    expect(styles).toContain('.full-planning-overlay {')
    expect(styles).toContain('.identity-compact-options {')
    expect(styles).toMatch(/\.state-empty\s*\{[^}]*#9ca3af/s)
    expect(styles).toMatch(/\.state-recorded\s*\{[^}]*#65d48b/s)
    expect(styles).toMatch(/\.state-unrecorded\s*\{[^}]*#f19ab5/s)
    expect(styles).toMatch(/\.state-unrecorded-comment\s*\{[^}]*#f3a55d/s)
    expect(styles).toContain('@media (max-width: 979px)')
  })

  it('renders the complete establishment planning with the requested mobile-friendly table and list details', () => {
    const modal = read('src/frontend/components/FullPlanningModal.vue')
    const identity = read('src/frontend/components/IdentityCompactSelector.vue')
    const planning = read('src/frontend/views/PlanningView.vue')
    const route = read('src/backend/routes/planning.ts')
    const styles = read('src/frontend/styles.css')

    expect(identity).toContain('type="search"')
    expect(identity).toContain('@click="selectMember(gm)"')
    expect(identity).not.toContain('Valider')
    expect(planning).toContain('@select="saveProfile"')
    expect(route).toContain("'/api/planning/locations/:id/full-schedule'")
    expect(route).toContain('listPlanningCache(database, locationId)')
    expect(modal).toContain('Tourner votre écran pour mieux voir')
    expect(modal).toContain('Aucune réservation pour le moment')
    expect(modal).toContain('Réservation enregistrée')
    expect(modal).toContain('Réservation à enregistrer')
    expect(modal).toContain('full-planning-heading-block')
    expect(modal).toContain('full-planning-date-block')
    expect(modal).toContain('Réservation à enregistrer avec commentaire')
    expect(modal).toContain('Paiement incomplet')
    expect(modal).toContain('📞')
    expect(modal).toContain('En appel')
    expect(modal).toContain('full-planning-legend-symbols')
    expect(modal).not.toContain('Voir tout')
    expect(modal).not.toContain('showAllPortrait')
    expect(modal).toContain('Tourner votre écran pour mieux voir')
    expect(modal).toContain("formatHorizontalStartTime(laneItem.item.start)")
    expect(modal).toContain('Par GM')
    expect(modal).toContain('Par salle')
    expect(modal).toContain('<details v-for="group in listGroups"')
    expect(modal).not.toContain('class="full-planning-list-group" open')
    expect(modal).toContain('full-planning-now-divider')
    expect(modal).toContain('full-planning-date-navigation')
    expect(modal).toContain('full-planning-location-label')
    expect(modal).toContain('full-planning-day-range')
    expect(modal).toContain('Journée de {{ schedule.dayStartHour === 6')
    expect(modal).toContain("emit('changeDate', shiftFullPlanningDayKey(props.dayKey, days))")
    expect(modal).toContain('setTimeout(closeRoomTooltip, 3000)')
    expect(modal).toContain('lockBackgroundScroll()')
    expect(modal).toContain("window.matchMedia('(orientation: portrait)')")
    expect(modal).toContain("window.matchMedia('(orientation: portrait) and (max-width: 700px) and (hover: none) and (pointer: coarse)')")
    expect(modal).toContain('buildFullPlanningRoomLayout')
    expect(modal).toContain('laneCount * getGridLaneHeight(roomId)')
    expect(modal).toContain('full-planning-current-time-line')
    expect(modal).toContain('setInterval(refreshPlanningClock, 30_000)')
    expect(modal).toContain('clearInterval(planningClockTimer)')
    expect(planning).toContain(':selected-gm-id="selectedLocation?.selectedGmId || null"')
    expect(modal).toContain("'is-selected-gm': isSelectedGmSlot(laneItem.item)")
    expect(styles).toMatch(/\.full-planning-slot\.is-selected-gm\s*\{[^}]*border:\s*4px solid #f72b2b/s)
    expect(styles.match(/\.full-planning-slot\.is-selected-gm\s*\{[^}]*\}/s)?.[0]).not.toContain('padding')
    expect(styles).toMatch(/\.full-planning-slot\s*\{[^}]*padding:\s*3px/s)
    expect(styles).toMatch(/@media \(max-width: 979px\)[\s\S]*?\.full-planning-slot\.is-selected-gm\s*\{[^}]*border-width:\s*3px/s)
    expect(modal).toContain('Math.max(maximum, getPlanningGmBadges(entry.item, members.value).length)')
    expect(modal).toContain('minHeight: `${getGridBaseLaneHeight() - 6}px`')
    expect(modal).not.toContain('height: `${laneHeight - 6}px`')
    expect(styles).toMatch(/\.full-planning-slot-gm\s*\{[^}]*flex-wrap:\s*wrap[^}]*overflow:\s*visible/s)
    expect(modal).toContain('Voir sur 4escape')
    expect(modal).toContain(':href="detailUrl"')
    expect(modal).toContain("emit('openExternal', selectedItem, $event)")
    expect(modal).toContain('formatCompactStartTime')
    const onCallIndicatorPositions = [...modal.matchAll(/aria-label="En appel"[^>]*>\s*📞<\/span>/g)].map(match => match.index ?? -1)
    const paymentIndicatorPositions = [...modal.matchAll(/aria-label="Paiement incomplet"[^>]*>\s*💲<\/span>/g)].map(match => match.index ?? -1)
    expect(onCallIndicatorPositions).toHaveLength(paymentIndicatorPositions.length)
    expect(onCallIndicatorPositions.length).toBeGreaterThanOrEqual(3)
    expect(onCallIndicatorPositions.every((position, index) => position < (paymentIndicatorPositions[index] ?? -1))).toBe(true)
    const horizontalTimePosition = modal.indexOf('formatHorizontalStartTime(laneItem.item.start)')
    const horizontalGmPosition = modal.indexOf('getPlanningGmBadges(laneItem.item, members)', horizontalTimePosition)
    const horizontalIndicatorsPosition = modal.indexOf('class="full-planning-slot-alerts"', horizontalGmPosition)
    expect(horizontalTimePosition).toBeGreaterThanOrEqual(0)
    expect(horizontalGmPosition).toBeGreaterThan(horizontalTimePosition)
    expect(horizontalIndicatorsPosition).toBeGreaterThan(horizontalGmPosition)
    expect(styles).toContain('.full-planning-grid.is-compact-portrait')
    expect(styles).not.toContain('.full-planning-view-all-switch')
    expect(modal).toContain("body.style.position = 'fixed'")
    expect(modal).toContain('window.scrollTo(snapshot.scrollX, snapshot.scrollY)')
    expect(styles).toMatch(/\.full-planning-overlay\s*\{[^}]*overscroll-behavior:\s*none/s)
    expect(styles).toMatch(/\.full-planning-modal\s*\{[^}]*overflow-x:\s*hidden[^}]*overflow-y:\s*auto[^}]*scroll-padding-bottom:\s*calc\(max\(18px, env\(safe-area-inset-bottom\)\) \+ 12px\)[^}]*-webkit-overflow-scrolling:\s*touch/s)
    expect(styles).toMatch(/\.full-planning-modal::after\s*\{[^}]*safe-area-inset-bottom[^}]*pointer-events:\s*none/s)
    expect(styles).toMatch(/\.full-planning-header\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\) auto auto/s)
    expect(styles).toMatch(/\.full-planning-table-view,\s*\.full-planning-list-view\s*\{[^}]*flex:\s*0 0 auto[^}]*overflow:\s*visible/s)
    expect(styles).toMatch(/\.full-planning-grid-scroll\s*\{[^}]*flex:\s*0 0 auto[^}]*overflow-x:\s*auto[^}]*overflow-y:\s*hidden[^}]*touch-action:\s*pan-x pan-y/s)
    expect(styles).toMatch(/@media \(orientation: landscape\)[\s\S]*?\.full-planning-grid-scroll\s*\{[^}]*flex:\s*0 0 auto[^}]*overflow:\s*visible[^}]*touch-action:\s*auto/s)
    expect(styles).toMatch(/@media \(orientation: landscape\)[\s\S]*?\.full-planning-grid tbody tr\s*\{[^}]*height:\s*clamp\(40px, 10vh, 52px\)/s)
    expect(styles).not.toMatch(/\.full-planning-grid-scroll\s*\{[^}]*overflow-y:\s*auto/s)
    expect(modal).toContain('.filter(item => (item.roomId || item.roomName) === room.id)')
    expect(modal).not.toContain('.filter(item => item.isBooked && (item.roomId || item.roomName) === roomId)')
    expect(styles).toMatch(/\.full-planning-grid-empty-cell\s*\{[^}]*background:\s*transparent[^}]*pointer-events:\s*none/s)
    expect(styles).toMatch(/\.full-planning-grid-scroll\s*\{[^}]*background:\s*transparent/s)
    expect(modal).toContain('<Teleport to="body">')
    expect(modal).toContain("['Téléphone', item.phoneNumber || '—']")
    expect(modal).toContain("['Email', item.customerEmail || '—']")
    expect(modal).toContain('selectedItem.orderComments?.length')
    expect(modal).toContain('detailIconUrls.length')
    expect(modal).toContain('selectedItem.groupPhotoUrl')
    expect(modal).toContain('🗓️')
    expect(modal).toContain('🙋‍♂️')
    expect(modal).toContain('💵')
    expect(modal).toContain('🗒️')
    expect(modal).toContain('full-planning-detail-reference-row')
    expect(modal).toContain('shouldShowFullPlanningDetailOnCall')
    expect(modal.match(/v-if="laneItem\.item\.isClosing" class="full-planning-slot-gm full-planning-closed-marker"/g)).toHaveLength(2)
    expect(modal).toContain('v-if="entry.item.isClosing" class="full-planning-list-closed-marker"')
    expect(modal).toContain('<strong>❌</strong>Créneau fermé')
    expect(modal).not.toContain('Statut session')
    expect(styles).toMatch(/\.full-planning-gm-badge\s*\{[^}]*padding:\s*0 2px/s)
    expect(styles).toMatch(/\.full-planning-closed-marker,\s*\.full-planning-list-closed-marker\s*\{[^}]*color:\s*#dc2626/s)
    expect(modal).not.toContain('visibleFieldSet')
    expect(styles).toContain('@media (orientation: landscape)')
    expect(styles).toContain('@media (orientation: portrait) and (max-width: 700px) and (hover: none) and (pointer: coarse)')
    expect(styles).toMatch(/@media \(hover: none\) and \(pointer: coarse\)[\s\S]*?\.full-planning-modal\s*\{[^}]*scroll-padding-bottom:\s*max\(72px, calc\(env\(safe-area-inset-bottom\) \+ 24px\)\)/s)
    expect(styles).toMatch(/@media \(hover: none\) and \(pointer: coarse\)[\s\S]*?\.full-planning-modal::after\s*\{[^}]*flex-basis:\s*max\(72px, calc\(env\(safe-area-inset-bottom\) \+ 24px\)\)/s)
    expect(styles).toMatch(/@media \(orientation: portrait\) and \(max-width: 700px\) and \(hover: none\) and \(pointer: coarse\)[\s\S]*?\.full-planning-grid\s*\{[^}]*width:\s*max-content[^}]*min-width:\s*max-content[^}]*table-layout:\s*auto/s)
    expect(styles).toMatch(/@media \(orientation: portrait\) and \(max-width: 700px\) and \(hover: none\) and \(pointer: coarse\)[\s\S]*?\.full-planning-time-column\s*\{[^}]*width:\s*1%/s)
    expect(styles).toMatch(/@media \(orientation: portrait\) and \(max-width: 700px\) and \(hover: none\) and \(pointer: coarse\)[\s\S]*?\.full-planning-time-heading\s*\{[^}]*min-width:\s*max-content[^}]*padding:\s*2px[^}]*font-variant-numeric:\s*tabular-nums[^}]*white-space:\s*nowrap/s)
    expect(styles).toContain('.full-planning-room-tooltip {')
    expect(route).toContain("source === 'stats'")
    expect(route).toContain("source === '4escape'")
    expect(route).toContain('readLocationCredentials(database, encryptionKey, locationId)')
    expect(route).toContain("request.query.probe === '1'")
  })

  it('lists two weeks of Stats sessions in the active Planning layout and opens the recording form', () => {
    const planning = read('src/frontend/views/PlanningView.vue')
    const styles = read('src/frontend/styles.css')
    const backendTypes = read('src/backend/types.ts')
    const database = read('src/backend/lib/database.ts')
    const routes = read('src/backend/routes/planningSessions.ts')
    const modal = read('src/frontend/components/SessionRecordingModal.vue')

    expect(planning).toContain('A enregistrer')
    expect(planning).toContain('class="modal-card unrecorded-games-modal"')
    expect(planning).toContain('unrecorded-sessions')
    expect(planning).toContain("viewMode === 'cards'")
    expect(planning).toContain("viewMode === 'table'")
    expect(planning).toContain('timeline-record-session-button')
    expect(planning).toContain('admin-tab-count planning-record-count')
    expect(planning).toContain('<th class="unrecorded-record-column"><span class="sr-only">Enregistrer</span></th>')
    expect(planning).toContain('@click="openSessionRecording(item)"')
    expect(styles).toContain('width: min(1120px, calc(100vw - 24px));')
    expect(styles).toContain('.planning-record-session-button {')
    expect(backendTypes).toContain('isSessionRecorded?: boolean | null')
    expect(database).toContain('session_is_recorded INTEGER')
    expect(routes).toContain("'/api/planning/locations/:id/unrecorded-sessions'")
    expect(modal).toContain('capture="environment"')
    expect(modal).toContain('Enregistrer la session ET envoyer les emails de remerciement')
  })

  it('keeps the date picker click-only while time fields stay keyboard-editable with a toggleable picker', () => {
    const planning = read('src/frontend/views/PlanningView.vue')
    const styles = read('src/frontend/styles.css')

    expect(planning).toContain('formatAvailabilityWeekday')
    expect(planning).toContain('availability-date-weekday')
    expect(planning).toContain('type="date" aria-label="Jour de disponibilité"')
    expect(planning).toContain('@pointerdown="toggleNativeDatePickerOnPointerDown"')
    expect(planning).toContain('@click="openNativeDatePickerOnClick"')
    expect(planning).toContain('@keydown="blockAvailabilityDateKeyboardInput"')
    expect(planning).toContain('@paste.prevent')
    expect(planning).toContain('@pointerdown="closeNativeDatePickerFromLabel"')
    expect(planning).toContain(':disabled="availabilityLoading"')
    expect(planning).toContain('input.showPicker()')
    expect(planning).toContain('type="text"')
    expect(planning).toContain('inputmode="numeric"')
    expect(planning).toContain('pattern="(?:[01]\\d|2[0-3]):[0-5]\\d"')
    expect(planning).toContain(`@input="handleAvailabilityTimeInput('start', $event)"`)
    expect(planning).toContain(`@input="handleAvailabilityTimeInput('end', $event)"`)
    expect(planning).toContain(`@click="toggleAvailabilityTimePicker('start', $event)"`)
    expect(planning).toContain(`@click="toggleAvailabilityTimePicker('end', $event)"`)
    expect(planning).toContain(`@pointerdown="closeAvailabilityTimePickerFromLabel('start', $event)"`)
    expect(planning).toContain(`@pointerdown="closeAvailabilityTimePickerFromLabel('end', $event)"`)
    expect(planning).toContain("activeAvailabilityTimePicker.value = activeAvailabilityTimePicker.value === field ? null : field")
    expect(planning).toContain("document.addEventListener('pointerdown', closeAvailabilityPickersOnOutsidePointerDown, true)")
    expect(planning).toContain("document.removeEventListener('pointerdown', closeAvailabilityPickersOnOutsidePointerDown, true)")
    expect(planning).not.toContain('@keydown.capture="prepareNativePickerKeyboardInput"')
    expect(planning).not.toContain('type="time" step="300"')
    expect(planning).toContain("availabilityResponse?.slot ? 'Modifier' : 'Créer'")
    expect(planning).toContain("availabilityResponse?.slot ? 'Modification…' : 'Création…'")
    expect(planning).toContain('Jour suivant chargé.')
    expect(planning).toContain('availabilityDate.value = getNextAvailabilityDate(availabilityDate.value)')
    expect(planning).toContain("showAvailabilityNotice('error', getApiErrorMessage")
    expect(styles).toContain('.global-alert-layer {')
    expect(styles).toContain('.alert-success {')
    expect(styles).toContain('.alert-error {')
    expect(styles).toContain('.availability-date-field.is-disabled {')
    expect(styles).toContain('pointer-events: none;')
    expect(styles).toContain('.availability-time-picker-popover {')
  })

  it('normalizes keyboard-entered availability times before sending them to 4escape', () => {
    expect(normalizeAvailabilityTimeValue('930')).toBe('09:30')
    expect(normalizeAvailabilityTimeValue('0930')).toBe('09:30')
    expect(normalizeAvailabilityTimeValue('9:30')).toBe('09:30')
    expect(normalizeAvailabilityTimeValue('14:05')).toBe('14:05')
    expect(normalizeAvailabilityTimeValue('2400')).toBe('')
    expect(normalizeAvailabilityTimeValue('12:72')).toBe('')
  })

  it('allows an empty availability task while keeping the status mandatory', () => {
    const catalog = {
      tasks: [{ id: 'task-1', reference: 'gm', name: 'Game Master', color: null }],
      statuses: [{ id: 'status-1', reference: 'available', name: 'Disponible', color: null }]
    }
    const planning = read('src/frontend/views/PlanningView.vue')
    const selector = read('src/frontend/components/CompactSearchSelector.vue')
    const client = read('src/backend/services/fourEscapeClient.ts')

    expect(normalizeAvailabilitySelections('', 'Disponible', catalog)).toEqual({
      taskId: '',
      accountStatus: 'Disponible'
    })
    expect(normalizeAvailabilitySelections('task-1', 'available', catalog)).toEqual({
      taskId: 'task-1',
      accountStatus: 'available'
    })
    expect(() => normalizeAvailabilitySelections('missing-task', 'Disponible', catalog)).toThrow('Choisis une tâche valide')
    expect(() => normalizeAvailabilitySelections('', '', catalog)).toThrow('Choisis un type de disponibilité valide')
    expect(planning).toContain('Tâche (facultatif)')
    expect(planning).toContain('Type de disponibilité (obligatoire)')
    expect(planning).toContain('clear-label="Effacer la tâche"')
    expect(planning).not.toContain('clear-label="Effacer le type de disponibilité"')
    expect(planning).toContain('availabilitySaving || availabilityDeleting || !availabilityAccountStatus')
    expect(selector).toContain('class="compact-search-clear"')
    expect(selector).toContain("emit('update:modelValue', props.multiple ? [] : '')")
    expect(client).toContain('task: input.taskId')
    expect(client).toContain('account_status: input.accountStatus')
  })

  it('keeps availability actions on the connected user personal 4escape credentials', () => {
    const service = read('src/backend/services/availabilityService.ts')
    const routes = read('src/backend/routes/planningAvailability.ts')

    expect(service).toContain('readUserEscapeCredentials(database, encryptionKey, userId, locationId)')
    expect(service).toContain('client.fetchPlanningOrganizationAvailability')
    expect(service).toContain('client.updatePlanningOrganizationSlot')
    expect(service).toContain('client.addPlanningOrganizationSlot')
    expect(service).toContain('client.removePlanningOrganizationSlot')
    expect(routes).toContain('hasUserEscapeCredentials(database, user.id, locationId)')
    expect(routes).toContain('ton compte 4escape n’a pas les droits administrateur nécessaires')
  })
  it('keeps the desktop view switcher compact while letting the sync text use its full width', () => {
    const styles = read('src/frontend/styles.css')

    expect(styles).toContain('.planning-view-sync {')
    expect(styles).toContain('width: fit-content;')
    expect(styles).toContain('.planning-view-sync .view-switcher {')
    expect(styles).toContain('width: max-content;')
  })

  it('renders every automatic refresh in the same flexible schedule list including CRON help', () => {
    const admin = read('src/frontend/views/AdminView.vue')
    const maintenance = read('src/backend/services/maintenanceSettings.ts')
    const planningJob = read('src/backend/jobs/planningSync.ts')
    const statsJob = read('src/backend/jobs/statsSync.ts')

    expect(admin).toContain('class="admin-other-sync-list admin-all-sync-list"')
    expect(admin).not.toContain('class="admin-sync-grid"')
    expect(admin).toContain('Tou(te)s les')
    expect(admin).toContain("setting.schedule.unit === 'months'")
    expect(admin).toContain("setting.schedule.unit === 'weeks'")
    expect(admin).toContain("setting.schedule.unit === 'days'")
    expect(admin).toContain("setting.schedule.unit === 'cron'")
    expect(admin).toContain('https://crontab.guru/')
    expect(maintenance).toContain("key: 'planning'")
    expect(maintenance).toContain("key: 'stats'")
    expect(maintenance).toContain("key: 'gmMembers'")
    expect(maintenance).toContain("key: 'availabilityCatalog'")
    expect(maintenance).toContain('isOtherSyncScheduleDue')
    expect(planningJob).toContain("getOtherSyncSchedule(database, 'planning')")
    expect(statsJob).toContain("getOtherSyncSchedule(database, 'stats')")
    expect(planningJob).toContain("cron.schedule('* * * * *'")
    expect(statsJob).toContain("cron.schedule('* * * * *'")
  })

  it('remembers reusable availability choices per establishment and selected Game Master', () => {
    const values = new Map<string, string>()
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value)
    }

    writeAvailabilityFormMemory(storage, 7, 'gm-123', {
      startsOn: '14:00',
      endsOn: '22:00',
      taskId: 'task-1',
      accountStatus: 'Disponibilité AE'
    })

    expect(readAvailabilityFormMemory(storage, 7, 'gm-123')).toEqual({
      startsOn: '14:00',
      endsOn: '22:00',
      taskId: 'task-1',
      accountStatus: 'Disponibilité AE'
    })
    expect(readAvailabilityFormMemory(storage, 7, 'gm-other')).toBeNull()
  })

})
