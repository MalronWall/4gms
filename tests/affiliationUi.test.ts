import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (file: string) => readFileSync(file, 'utf8')

describe('escape affiliations and alerts UI', () => {
  it('shows an add-escape card to normal users and uses room names for reservation links', () => {
    const planning = read('src/frontend/views/PlanningView.vue')

    expect(planning).toContain('location-add-tile')
    expect(planning).toContain('Ajouter un escape')
    expect(planning).toContain("'/api/settings/affiliations'")
    expect(planning).toContain("v-else-if=\"field === 'room'\"")
    expect(planning).not.toContain('bookingLink')
  })

  it('exposes the header alerts button, room selector and both alert actions', () => {
    const app = read('src/frontend/App.vue')

    expect(app).toContain('topbar-alert-button')
    expect(app).toContain('alertRoomId')
    expect(app).toContain(':model-value="alertRoomId"')
    expect(app).toContain(':options="alertRooms.map(room => ({ value: room.externalId, label: room.name }))"')
    expect(app).toContain('placeholder="Choisir une salle"')
    expect(app).toContain('/api/alerts/context')
    expect(app).toContain('Joueurs compliqués')
    expect(app).toContain('Abandon partiel')
    expect(app).toContain("'/api/alerts'")
  })

  it('keeps alert notification preferences per escape with every category disabled by default', () => {
    const settings = read('src/frontend/views/SettingsView.vue')
    const database = read('src/backend/lib/database.ts')

    expect(settings).toContain('Notification des alertes de la part d’autres GMs')
    expect(settings).toContain('Notification car je suis responsable ou de soutien')
    expect(settings).toContain('supportDays')
    expect(database).toContain('let supportDays: string[] = []')
    expect(database).toContain('alertsOnShiftEnabled: row?.alertsOnShiftEnabled === 1')
  })

  it('defaults Stats to day-by-day and keeps the month label inline', () => {
    const stats = read('src/frontend/views/StatsView.vue')
    const styles = read('src/frontend/styles.css')

    expect(stats).toContain("const mode = ref<StatsMode>(initialStatsRoute.url.searchParams.get('view') === 'rooms' ? 'rooms' : 'days')")
    expect(stats.indexOf('Jour par jour')).toBeLessThan(stats.indexOf('Par salle'))
    expect(stats).toContain('stats-money-button-corner')
    expect(styles).toMatch(/\.compact-month-field \{\r?\n  display: flex;/)
  })
  it('keeps per-escape active registration codes string-safe and read-only before regeneration', () => {
    const admin = read('src/frontend/views/AdminView.vue')

    expect(admin).toContain("const getRegistrationCode = (locationId: number) => registrationCodes[String(locationId)] ?? ''")
    expect(admin).toContain(':model-value="getRegistrationCode(location.id)"')
    expect(admin).toContain('readonly')
    expect(admin).toContain('@click="regenerateRegistrationCode(location)"')
    expect(admin).not.toContain('v-model="registrationCodes[String(location.id)]"')
  })

})
