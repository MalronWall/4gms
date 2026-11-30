import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (file: string) => readFileSync(file, 'utf8')

describe('v1.0 UX regressions', () => {
  it('reserves separate grid areas for Alerts and the account controls on mobile', () => {
    const app = read('src/frontend/App.vue')
    const styles = read('src/frontend/styles.css')
    const logoutIndex = app.indexOf('logout-button')
    const alertsIndex = app.indexOf('topbar-alert-button')

    expect(logoutIndex).toBeGreaterThan(-1)
    expect(alertsIndex).toBeGreaterThan(logoutIndex)
    expect(app).toContain('<span>Alertes</span>')
    expect(styles).toContain('grid-template-areas: "brand alerts account"')
    expect(styles).toContain('grid-template-columns: minmax(0, 1fr) max-content minmax(max-content, 1fr)')
    expect(styles).toMatch(/\.topbar-alert-button \{\s*grid-area: alerts;/)
    expect(styles).toMatch(/\.topbar-account \{\s*grid-area: account;/)
    expect(styles).not.toMatch(/\.topbar-alert-button \{[^}]*position: absolute;/)
  })

  it('keeps reservation notifications first without the removed establishment status chip or operational-day wording', () => {
    const settings = read('src/frontend/views/SettingsView.vue')
    const reservationIndex = settings.indexOf('Réservations de mes créneaux')
    const shiftAlertsIndex = settings.indexOf('Notification des alertes de la part d’autres GMs')

    expect(reservationIndex).toBeGreaterThan(-1)
    expect(reservationIndex).toBeLessThan(shiftAlertsIndex)
    expect(settings).toContain('location.notificationsEnabled')
    expect(settings).toContain('pushSecureContext')
    expect(settings).toContain('Les notifications Web Push sont bloquées par le navigateur sur une adresse réseau en HTTP')
    expect(settings).not.toContain("Notifications {{ location.notificationsEnabled ? 'ON' : 'OFF' }}")
    expect(settings).not.toContain('Une journée GM va de 06:00 à 06:00')
    expect(settings).not.toContain('Chaque jour sélectionné suit la même période 06:00 → 06:00')
    expect(settings).toContain("(Non obligatoire mais fortement conseillé pour aider) Tu reçois les alertes des autres GMs si tu es sur le planning de cette journée (partie réservée ou non), de 1 h avant ta première game à 1 h après ta dernière. Les trous entre deux games d'une même journée sont aussi concernés.")
  })

  it('opens only the matching 4escape planning day and removes the browser helper UI', () => {
    const planning = read('src/frontend/views/PlanningView.vue')
    const stats = read('src/frontend/views/StatsView.vue')
    const settings = read('src/frontend/views/SettingsView.vue')
    const planningRoute = read('src/backend/routes/planning.ts')

    expect(planning).toContain("new URLSearchParams({ returnTab: 'planning', start: item.start })")
    expect(planning).toContain('items/${encodeURIComponent(item.cacheKey)}?${query}`')
    expect(stats).toContain("`/api/planning/locations/${selectedLocationId.value}/bookings/${encodeURIComponent(item.bookingId)}?returnTab=stats`")
    expect(planningRoute).toContain('const returnTo = `/admin/planning?date=${encodeURIComponent(input.date)}`')
    expect(planningRoute).not.toContain("searchParams.set('bookingId'")
    expect(planningRoute).not.toContain("searchParams.set('slotId'")
    expect(settings).not.toContain('Ouverture automatique du panneau 4escape')
    expect(settings).not.toContain('/4gms-4escape-helper.user.js')
  })

  it('stacks card room names below time and status while keeping timeline status chips floating', () => {
    const planning = read('src/frontend/views/PlanningView.vue')
    const styles = read('src/frontend/styles.css')
    const cardsStart = planning.indexOf('class="day-cards-grid planning-day-content"')
    const timeIndex = planning.indexOf('class="schedule-time"', cardsStart)
    const statusIndex = planning.indexOf('class="schedule-status-group"', cardsStart)
    const roomIndex = planning.indexOf('class="schedule-room"', cardsStart)

    expect(cardsStart).toBeGreaterThan(-1)
    expect(timeIndex).toBeLessThan(statusIndex)
    expect(statusIndex).toBeLessThan(roomIndex)
    expect(styles).toMatch(/\.schedule-room \.booking-link \{[\s\S]*?overflow: hidden;[\s\S]*?text-overflow: ellipsis;[\s\S]*?white-space: nowrap;/)
    expect(styles).toMatch(/\.timeline-main > \.booking-link \{[\s\S]*?flex: 1 1 auto;[\s\S]*?text-overflow: ellipsis;/)
    expect(styles).toMatch(/\.schedule-card:not\(\.unrecorded-schedule-card\) \.schedule-card-top \{[^}]*grid-template-areas:\s*"time status"\s*"room room";[^}]*grid-template-columns:\s*minmax\(0, 1fr\) auto;/s)
    expect(styles).toMatch(/\.schedule-card:not\(\.unrecorded-schedule-card\) \.schedule-card-top > \.schedule-room \{[^}]*grid-area:\s*room;[^}]*width:\s*100%;/s)
    expect(styles).toMatch(/\.timeline-main \.status-pill \{[\s\S]*?position: absolute;[\s\S]*?top: -13px;[\s\S]*?right: -1px;/)
    expect(styles).toMatch(/@media \(max-width: 460px\)[\s\S]*?\.planning-table \.booking-link \{[\s\S]*?max-width: 38vw;[\s\S]*?text-overflow: ellipsis;/)
  })

  it('uses opaque backgrounds for every status pill variant', () => {
    const styles = read('src/frontend/styles.css')
    const statusBlocks = [...styles.matchAll(/\.(status-(?:admin|booked|ok|danger|open|warning))\s*\{([^}]*)\}/g)]
    const backgroundBlocks = statusBlocks.filter(([, , declarations]) => declarations.includes('background:'))

    expect(styles).toMatch(/\.status-pill\s*\{[^}]*background:\s*var\(--surface-muted\);/s)
    expect(new Set(backgroundBlocks.map(([, className]) => className))).toEqual(new Set([
      'status-admin',
      'status-booked',
      'status-ok',
      'status-danger',
      'status-open',
      'status-warning'
    ]))
    for (const [, , declarations] of backgroundBlocks) {
      expect(declarations).toMatch(/background:\s*color-mix\([^;]*var\(--surface-raised\)[^;]*\)/)
      expect(declarations).not.toMatch(/background:\s*(?:rgba|var\(--(?:blue|success|danger|warning)-bg\))/)
    }
  })

  it('styles estimation inputs as unified focusable controls', () => {
    const styles = read('src/frontend/styles.css')

    expect(styles).toMatch(/\.stats-compensation-modal \.input-suffix \{[\s\S]*?border: 1px solid var\(--border-strong\);[\s\S]*?border-radius: 11px;/)
    expect(styles).toMatch(/\.stats-compensation-modal \.input-suffix:focus-within \{[\s\S]*?border-color: var\(--primary\);/)
    expect(styles).toMatch(/\.stats-compensation-modal \.input-suffix > span \{[\s\S]*?border-left: 1px solid var\(--border\);/)
  })

  it('uses readable subtle active tabs on the white theme', () => {
    const styles = read('src/frontend/styles.css')
    const app = read('src/frontend/App.vue')

    expect(styles).toContain(":root[data-theme-background='light'] .settings-tabs button.active")
    expect(styles).toContain(":root[data-theme-background='light'] .admin-tab-active")
    expect(styles).toContain(":root[data-theme-background='light'] .view-switcher button.active")
    expect(styles).toContain('background: color-mix(in srgb, var(--primary) 12%, var(--surface));')
    expect(styles).toContain('color: var(--primary);')
    expect(app).toContain('src="/logo-light.svg"')
  })

  it('keeps one read-only active invitation code that regeneration replaces immediately', () => {
    const field = read('src/frontend/components/RegistrationCodeField.vue')
    const admin = read('src/frontend/views/AdminView.vue')
    const adminRoute = read('src/backend/routes/admin.ts')
    const database = read('src/backend/lib/database.ts')

    expect(field).toContain('placeholder="XXXX-XXXX"')
    expect(field).toContain(':readonly="readonly"')
    expect(field).toContain("document.execCommand('copy')")
    expect(admin).toContain('label="Code actif"')
    expect(admin).toContain('readonly')
    expect(admin).toContain("await apiRequest(`/api/admin/locations/${location.id}/registration-code`")
    expect(admin).not.toContain('Enregistrer ce code')
    expect(adminRoute).toContain('setLocationRegistrationCode(')
    expect(database).toContain('code_ciphertext TEXT')
  })

  it('keeps account filters complete while exposing only four responsive table columns and the editor modal', () => {
    const admin = read('src/frontend/views/AdminView.vue')
    const styles = read('src/frontend/styles.css')

    expect(admin).toContain('<th>Compte</th>')
    expect(admin).toContain('<th>Rôle</th>')
    expect(admin).toContain('<th>Affiliations</th>')
    expect(admin).toContain('<th>Action</th>')
    expect(admin).toContain('admin-account-modal')
    expect(admin).toContain('updateUserAffiliationDraft')
    expect(admin).toContain('...user.profiles.map(profile => profile.gmName || profile.gmExternalId)')
    expect(admin).toContain('...user.pushDevices.map(device => device.label)')
    expect(admin).toContain('getUserNotificationSummary(user)')
    expect(styles).toMatch(/\.admin-accounts-table \{[\s\S]*?min-width: 0;[\s\S]*?table-layout: fixed;/)
    expect(styles).toMatch(/@media \(max-width: 600px\)[\s\S]*?\.admin-accounts-table th:nth-child\(4\) \{ width: 19%; \}/)
    expect(styles).toMatch(/@media \(max-width: 760px\)[\s\S]*?\.admin-account-pagination > \.button-row \{[\s\S]*?grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/)
    expect(styles).toMatch(/@media \(max-width: 760px\)[\s\S]*?\.admin-account-modal-actions > \.button-row \{[\s\S]*?grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/)
  })

  it('keeps every automatic synchronization editable with the unified schedule controls', () => {
    const admin = read('src/frontend/views/AdminView.vue')

    expect(admin).toContain('v-for="setting in otherSyncs"')
    expect(admin).toContain('class="admin-other-sync-prefix">Tou(te)s les</span>')
    expect(admin).toContain('v-model.number="setting.schedule.every"')
    expect(admin).toContain(':model-value="setting.schedule.unit"')
    expect(admin).toContain(':options="otherSyncUnitOptions"')
    expect(admin).toContain('@update:model-value="setting.schedule.unit = (Array.isArray($event) ? $event[0] : $event) as AdminOtherSyncUnit"')
    expect(admin).toContain("setting.schedule.unit === 'months'")
    expect(admin).toContain("setting.schedule.unit === 'weeks'")
    expect(admin).toContain("setting.schedule.unit === 'days'")
    expect(admin).toContain("setting.schedule.unit === 'cron'")
    expect(admin).toContain('href="https://crontab.guru/"')
    expect(admin).toContain('@click="saveOtherSyncSchedule(setting)"')
    expect(admin).not.toContain('list="admin-sync-suggestions"')
    expect(admin).not.toContain('<datalist id="admin-sync-suggestions">')
    expect(admin).not.toContain('Suggestions :')
    expect(admin).not.toContain('Par défaut 30 min.')
  })

  it('shows the autosave status only while preferences are being saved', () => {
    const settings = read('src/frontend/views/SettingsView.vue')

    expect(settings).toContain('<p v-if="savingPlanning" class="planning-autosave-status muted">Enregistrement…</p>')
    expect(settings).not.toContain('Les modifications sont enregistrées.')
  })

  it('shows a loader on the API-triggering button including pointer-only mobile activation', () => {
    const api = read('src/frontend/api.ts')
    const styles = read('src/frontend/styles.css')

    expect(api).toContain("document.addEventListener('click'")
    expect(api).toContain("active.classList.add('api-button-loading')")
    expect(api).toContain('active.disabled = true')
    expect(styles).toContain('.api-button-loading::before')
  })

  it('preserves searchable paginated account administration and safe admin impersonation', () => {
    const admin = read('src/frontend/views/AdminView.vue')
    const adminRoute = read('src/backend/routes/admin.ts')
    const authRoute = read('src/backend/routes/auth.ts')

    expect(admin).toContain('Voir en tant que')
    expect(admin).toContain(':model-value="impersonationTarget"')
    expect(admin).toContain(":options=\"[{ value: 'new', label: 'Nouveau' }, ...users.map(candidate => ({ value: String(candidate.id), label: candidate.email }))]\"")
    expect(admin).toContain('placeholder="Choisir un compte"')
    expect(admin).toContain('@change="startImpersonation"')
    expect(admin).not.toContain('Nouveau — aperçu utilisateur avec mes informations')
    expect(admin).toContain('admin-accounts-table')
    expect(admin).toContain('accountSearch')
    expect(admin).toContain('accountRoleFilter')
    expect(admin).toContain('accountNotificationFilter')
    expect(admin).toContain('paginatedUsers')
    expect(adminRoute).toContain("app.post('/api/admin/impersonate'")
    expect(authRoute).toContain("app.post('/api/auth/revert-admin'")
  })

  it('merges invitation codes into establishments and exposes configuration instead of separate registration and sync tabs', () => {
    const admin = read('src/frontend/views/AdminView.vue')

    expect(admin).toContain('Établissement')
    expect(admin).toContain('Configuration')
    expect(admin).toContain('admin-location-registration')
    expect(admin).toContain('Synchronisation automatique')
    expect(admin).toContain('Enregistrer les notifications')
    expect(admin).not.toContain("activeAdminTab === 'registration'")
    expect(admin).not.toContain("activeAdminTab === 'sync'")
    expect(admin).not.toContain('Codes d’inscription par escape')
  })

  it('moves the compact administrator chip into the account header and keeps only the shield icon visible', () => {
    const app = read('src/frontend/App.vue')
    const admin = read('src/frontend/views/AdminView.vue')
    const accountIndex = app.indexOf('<div class="topbar-account">')
    const pillIndex = app.indexOf('topbar-admin-pill', accountIndex)
    const emailIndex = app.indexOf('account-email', accountIndex)

    expect(accountIndex).toBeGreaterThan(-1)
    expect(pillIndex).toBeGreaterThan(accountIndex)
    expect(pillIndex).toBeLessThan(emailIndex)
    expect(app).toContain('<ShieldCheck :size="15" />')
    expect(admin).not.toContain('<span class="status-pill status-admin">Admin</span>')
  })

  it('keeps the empty planning cache wording with the explicit synchronized timestamp prefix', () => {
    const planning = read('src/frontend/views/PlanningView.vue')

    expect(planning).toContain('<strong>Aucun créneau pour toi.</strong>')
    expect(planning).toContain('Dernière synchronisation : le {{ formatLastSyncDetails() }}.')
    expect(planning).toContain('const formatLastSync = () => lastSyncAt.value ? `Mis à jour le ${formatLastSyncDetails()}`')
  })

  it('supports editable notification content, recipient diagnostics and safe internal click paths', () => {
    const admin = read('src/frontend/views/AdminView.vue')
    const serviceWorker = read('public/sw.js')
    const notificationService = read('src/backend/services/notificationService.ts')

    expect(admin).toContain('Provenance optionnelle')
    expect(admin).not.toContain('Boutons d’action')
    expect(admin).not.toContain('setNotificationActionCount')
    expect(admin).toContain('Garder la notification affichée')
    expect(serviceWorker).toContain('const actions = Array.isArray(payload.actions)')
    expect(serviceWorker).toContain('event.notification.data?.actionHandlers?.[explicitAction]')
    expect(serviceWorker).toContain('event.notification.data?.clickHandler')
    expect(admin).toContain('Action au clic sur la notification')
    expect(admin).toContain('Valeur par défaut :')
    expect(admin).toContain('notificationTemplates[meta.key].clickPath')
    expect(serviceWorker).toContain("actionHandler?.behavior === 'arrive'")
    expect(serviceWorker).toContain("credentials: 'include'")
    expect(notificationService).toContain("buildTemplatePayload('planningReservation'")
    expect(admin).not.toContain("label: 'Fermer la notification'")
    expect(admin).toContain("key: 'sessionReminder' as const")
    expect(admin).toContain(":model-value=\"notificationTestRecipientId ? String(notificationTestRecipientId) : ''\"")
    expect(admin).toContain(":options=\"notificationTestRecipients.map(candidate => ({ value: String(candidate.id), label: `${candidate.isCurrent ? 'Moi — ' : ''}${candidate.email}` }))\"")
    expect(admin).toContain('@update:model-value="notificationTestRecipientId = Number(Array.isArray($event) ? $event[0] : $event) || null"')
    expect(admin).toContain('notificationTestResult.confirmationLimit')
    expect(admin).not.toContain("key: 'gmArrival' as const")
    expect(notificationService).not.toContain("buildTemplatePayload('gmArrival'")
  })

  it('keeps mandatory planning identity fields hidden from toggles and supports shared escape ordering', () => {
    const settings = read('src/frontend/views/SettingsView.vue')
    const preferences = read('src/frontend/planningPreferences.ts')
    const database = read('src/backend/lib/database.ts')

    expect(preferences).not.toContain("{ value: 'date', label: 'Date' }")
    expect(preferences).not.toContain("{ value: 'start', label: 'Heure de début' }")
    expect(preferences).not.toContain("{ value: 'room', label: 'Salle' }")
    expect(preferences).not.toContain("value: 'source'")
    expect(settings).toContain('La date, l’heure de début et la salle sont toujours affichées.')
    expect(settings).toContain('moveLocation(location.id, -1)')
    expect(settings).toContain('moveLocation(location.id, 1)')
    expect(database).toContain('location_order_json')
    expect(database).toContain('sortLocationsForUser')
  })

  it('adds user-only feedback navigation and administrator triage with status colors', () => {
    const app = read('src/frontend/App.vue')
    const feedback = read('src/frontend/views/FeedbackView.vue')
    const admin = read('src/frontend/views/AdminView.vue')
    const styles = read('src/frontend/styles.css')

    expect(app).toContain('v-if="!user.isAdmin"')
    expect(app).toContain('<Vote class="nav-icon-svg"')
    expect(feedback).toContain("await apiRequest('/api/feedback'")
    expect(admin).toContain("activeAdminTab === 'feedback'")
    expect(admin).toContain('pendingFeedbackCount')
    expect(admin).toContain("updateFeedback(selectedFeedback, 'backlog')")
    expect(admin).toContain("updateFeedback(selectedFeedback, 'to_check')")
    expect(admin).toContain("updateFeedback(selectedFeedback, 'in_progress')")
    expect(admin).toContain("updateFeedback(selectedFeedback, 'resolved')")
    expect(styles).toContain('.feedback-status-backlog')
    expect(styles).toContain('.feedback-status-to_check')
    expect(styles).toContain('.feedback-status-in_progress')
    expect(styles).toContain('.feedback-status-resolved')
  })

  it('warns users about missing Push devices and refreshes the current device in the background', () => {
    const app = read('src/frontend/App.vue')
    const pushRoutes = read('src/backend/routes/push.ts')
    const styles = read('src/frontend/styles.css')

    expect(pushRoutes).toContain("app.get('/api/push/device-warning'")
    expect(app).toContain('Avertissement notifications')
    expect(app).toContain("Il semblerait qu'aucun appareil n'ait correctement reçu les dernières notifications envoyées")
    expect(app).toContain('enablePushOnCurrentDevice(true)')
    expect(app).toContain('NOTIFICATION_DEVICE_WARNING_SNOOZE_MS = 60 * 60 * 1000')
    expect(app).toContain("navigateTo('/settings/notifications?modal=notification-guide')")
    expect(app).toContain('@click="closeNotificationDeviceWarning">Me le rappeler plus tard</button>')
    expect(styles).toMatch(/\.notification-device-warning-primary-actions\s*\{[^}]*grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\)/s)
    expect(app).not.toMatch(/notification-device-warning-overlay[^>]*@click\.self/)
  })

  it('keeps room links in a contrast-adjusted primary color and truncates their end normally', () => {
    const planning = read('src/frontend/views/PlanningView.vue')
    const roomTitle = read('src/frontend/components/RoomTitle.vue')
    const styles = read('src/frontend/styles.css')

    expect(planning).toContain('<RoomTitle :name="item.roomName" />')
    expect(roomTitle).toContain('<span class="planning-room-title">{{ name }}</span>')
    expect(roomTitle).not.toContain('roomNameParts')
    expect(styles).toMatch(/\.booking-link\s*\{[^}]*color:\s*var\(--planning-room-link\)/s)
    expect(styles).toMatch(/:root\[data-theme-background='dark'\]\s*\{[^}]*--planning-room-link:\s*color-mix\(in srgb, var\(--primary\) 65%, white\)/s)
    expect(styles).toMatch(/:root\[data-theme-background='gray'\]\s*\{[^}]*--planning-room-link:\s*color-mix\(in srgb, var\(--primary\) 52%, white\)/s)
    expect(styles).toMatch(/:root\[data-theme-background='light'\]\s*\{[^}]*--planning-room-link:\s*var\(--primary\)/s)
    expect(styles).toMatch(/:root\[data-theme-background='light'\]\[data-primary-color='orange'\]\s*\{[^}]*--planning-room-link:\s*color-mix\(in srgb, var\(--primary\) 90%, black\)/s)
    expect(styles).toMatch(/\.planning-room-title\s*\{[^}]*overflow:\s*hidden;[^}]*text-overflow:\s*ellipsis;[^}]*white-space:\s*nowrap;/s)
  })

})
