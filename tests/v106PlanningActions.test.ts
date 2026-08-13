import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { getSecondUpcomingMonday } from '../src/frontend/planningAvailability.js'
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
    expect(styles).toContain('@media (max-width: 979px)')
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
})
