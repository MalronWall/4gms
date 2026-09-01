import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { getNextAvailabilityDate, getSecondUpcomingMonday, normalizeAvailabilityTimeValue, readAvailabilityFormMemory, writeAvailabilityFormMemory } from '../src/frontend/planningAvailability.js'
import {
  parsePlanningOrganizationAvailability,
  parsePlanningOrganizationCatalogFromHtml
} from '../src/backend/services/fourEscapeClient.js'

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
    expect(planning).toContain('class="planning-control-row"')
    expect(planning).toContain('class="planning-action-row"')
    expect(planning).toContain('Actions :')
    expect(planning).toContain('Disponibilités')
    expect(planning).toContain(':aria-disabled="!selectedLocation.hasStoredCredentials"')
    expect(planning).toContain('Paramètres → Établissements → Accès personnel 4escape')
    expect(planning).toContain("'single-session': group.visibleSchedule.length === 1")
    expect(styles).toContain('.day-cards-grid.single-session {')
    expect(styles).toContain('@media (max-width: 979px)')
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
