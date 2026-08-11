import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (file: string) => readFileSync(file, 'utf8')

describe('v0.11 UX regressions', () => {
  it('keeps Alerts after logout in the header and keeps its mobile label visible', () => {
    const app = read('src/frontend/App.vue')
    const styles = read('src/frontend/styles.css')
    const logoutIndex = app.indexOf('logout-button')
    const alertsIndex = app.indexOf('topbar-alert-button')

    expect(logoutIndex).toBeGreaterThan(-1)
    expect(alertsIndex).toBeGreaterThan(logoutIndex)
    expect(app).toContain('<span>Alertes</span>')
    expect(styles).toMatch(/@media \(max-width: 979px\)[\s\S]*\.topbar-alert-button span \{\s*display: inline;/)
  })

  it('keeps reservation notifications first and explains insecure mobile push contexts', () => {
    const settings = read('src/frontend/views/SettingsView.vue')
    const reservationIndex = settings.indexOf('Réservations de mes créneaux')
    const shiftAlertsIndex = settings.indexOf('Notification des alertes de la part d’autres GMs')

    expect(reservationIndex).toBeGreaterThan(-1)
    expect(reservationIndex).toBeLessThan(shiftAlertsIndex)
    expect(settings).toContain('location.notificationsEnabled')
    expect(settings).toContain('pushSecureContext')
    expect(settings).toContain('Les notifications Web Push sont bloquées par le navigateur sur une adresse réseau en HTTP')
  })

  it('links every planning room and exposes the 4escape helper for booked modals', () => {
    const planning = read('src/frontend/views/PlanningView.vue')
    const settings = read('src/frontend/views/SettingsView.vue')
    const helper = read('public/4gms-4escape-helper.user.js')

    expect(planning).toContain("return `/api/planning/locations/${location.id}/items/${encodeURIComponent(item.cacheKey)}`")
    expect(planning).not.toContain("visibleFieldSet.has('bookingLink') && item.bookingId")
    expect(settings).toContain('/4gms-4escape-helper.user.js')
    expect(helper).toContain('MutationObserver')
    expect(helper).toContain("targetType === 'bookingId' ? `.booking-${targetId}` : `.slot-${targetId}`")
    expect(helper).toContain("new MouseEvent('click'")
    expect(helper).toContain('triggerTargetClick(targetElement)')
    expect(helper).toContain("cleanUrl.searchParams.delete('slotId')")
    expect(read('src/backend/routes/planning.ts')).toContain('slotId: planningItem.bookingId ? null : planningItem.id')
  })

  it('uses one selectable invitation-code field and supports full formatted copy and paste', () => {
    const field = read('src/frontend/components/RegistrationCodeField.vue')
    const admin = read('src/frontend/views/AdminView.vue')

    expect(field).toContain('placeholder="XXXX-XXXX"')
    expect(field).toContain('@paste="handlePaste"')
    expect(field).toContain('@focus="handleFocus"')
    expect(field).toContain("document.execCommand('copy')")
    expect(admin).toContain('copyable')
  })

  it('shows a loader on the API-triggering button including pointer-only mobile activation', () => {
    const api = read('src/frontend/api.ts')
    const styles = read('src/frontend/styles.css')

    expect(api).toContain("document.addEventListener('click'")
    expect(api).toContain("active.classList.add('api-button-loading')")
    expect(api).toContain('active.disabled = true')
    expect(styles).toContain('.api-button-loading::before')
  })

  it('provides searchable paginated account administration and safe admin impersonation', () => {
    const admin = read('src/frontend/views/AdminView.vue')
    const adminRoute = read('src/backend/routes/admin.ts')
    const authRoute = read('src/backend/routes/auth.ts')

    expect(admin).toContain('Voir en tant que')
    expect(admin).toContain('Nouveau — aperçu utilisateur avec mes informations')
    expect(admin).toContain('admin-accounts-table')
    expect(admin).toContain('accountSearch')
    expect(admin).toContain('accountRoleFilter')
    expect(admin).toContain('accountNotificationFilter')
    expect(admin).toContain('paginatedUsers')
    expect(adminRoute).toContain("app.post('/api/admin/impersonate'")
    expect(authRoute).toContain("app.post('/api/auth/revert-admin'")
  })

  it('keeps the light theme on semantic surfaces and provides a dedicated light logo', () => {
    const styles = read('src/frontend/styles.css')
    const app = read('src/frontend/App.vue')

    expect(styles).toContain(":root[data-theme-background='light'] .planning-day-details")
    expect(styles).toContain("--text: #16181c")
    expect(styles).toContain("background: var(--surface);")
    expect(app).toContain('src="/logo-light.svg"')
  })
})
