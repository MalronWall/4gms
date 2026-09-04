import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseAppRoute } from '../src/frontend/navigation.js'

const root = path.resolve(process.cwd())
const read = (file: string) => readFileSync(path.join(root, file), 'utf8')

describe('administrator external API workbench', () => {
  it('keeps the API tab addressable and exposes key, route, parameters, copy, execute and JSON controls', () => {
    const admin = read('src/frontend/views/AdminView.vue')
    const styles = read('src/frontend/styles.css')

    expect(parseAppRoute('https://4gms.test/admin/api').adminTab).toBe('api')
    expect(admin).toContain("selectAdminTab('api')")
    expect(admin).toContain('🔌 API')
    expect(admin).toContain('🔑 Clé API')
    expect(admin).toContain('EyeOff')
    expect(admin).toContain('copyExternalApiKey')
    expect(admin).toContain('rerollExternalApiKey')
    expect(admin).toContain("window.confirm('Régénérer la clé API ?")
    expect(admin).toContain('v-for="route in externalApi?.routes ?? []"')
    expect(admin).toContain('<details')
    expect(admin).toContain('<CompactSearchSelector')
    expect(admin).toContain('multiple')
    expect(admin).toContain("new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric'")
    expect(admin).toContain('Exemple de retour JSON avec 3 parties')
    expect(admin).toContain('readLastPlanningLocationId(window.localStorage)')
    expect(admin).toContain('location.selectedGmId')
    expect(admin).toContain('by_date')
    expect(admin).toContain('by_room')
    expect(admin).toContain('uniqueRate')
    expect(admin).toContain('durationMinutes')
    expect(admin).toContain('ID envoyé : {{ apiStatsLocationId }}')
    expect(admin).toContain('ID envoyé : {{ selectedApiGm.externalId }}')
    expect(admin).toContain('copyExternalApiRequest')
    expect(admin).toContain('executeExternalStatsApi')
    expect(admin).toContain('Retour JSON')
    expect(styles).toContain('.admin-api-route-card')
    expect(styles).toContain('.admin-api-response pre')
    expect(styles).toContain('.compact-search-selector')
    expect(styles).toContain('.admin-api-example')
  })
})
