import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// Read one frontend source file for lightweight structural UI regression checks.
const readFrontendFile = (path: string) => readFileSync(path, 'utf8')

describe('planning UI structure', () => {
  it('keeps quick view controls, sync metadata and the admin-only refresh action together', () => {
    const source = readFrontendFile('src/frontend/views/PlanningView.vue')

    expect(source).toContain('class="view-switcher"')
    expect(source).toContain('class="sync-meta"')
    expect(source).toContain('v-if="isAdmin"')
    expect(source).toContain("refreshPlanning('today')")
    expect(source).toContain("refreshPlanning('all')")
    expect(source).toContain('Jour J')
    expect(source).toContain('Tout actualiser')
    expect(source).not.toContain('Accès 4escape')
  })

  it('uses the browser interval handle type for the visible cache refresher', () => {
    const source = readFrontendFile('src/frontend/views/PlanningView.vue')

    expect(source).toContain('let cacheRefreshTimer: number | null = null')
    expect(source).toContain('window.setInterval(refreshVisibleCache, 30_000)')
    expect(source).toContain('window.clearInterval(cacheRefreshTimer)')
  })

  it('organizes user settings into tabs and keeps personal credential disclosure always visible', () => {
    const source = readFrontendFile('src/frontend/views/SettingsView.vue')

    expect(source).toContain('Établissements')
    expect(source).toContain('Notifications')
    expect(source).toContain('Vue du planning')
    expect(source).toContain('Champs affichés')
    expect(source).toContain('Préférences')
    expect(source).toContain('class="credential-disclosure"')
    expect(source).not.toContain('v-if="ensureCredentialDraft(location).saveCredentials"')
    expect(source).toContain('THEME_PRIMARY_OPTIONS')
    const tabPositions = ['📅 Vue du planning', '🔔 Notifications', '🎨 Préférences', '🏢 Établissements', '📖 Fonctionnalités']
      .map(label => source.indexOf(label))
    expect(tabPositions.every(position => position >= 0)).toBe(true)
    expect(tabPositions).toEqual([...tabPositions].sort((left, right) => left - right))
    expect(source).toContain('Résumé de la journée')
    expect(source).toContain('PLANNING_SUMMARY_FIELD_OPTIONS')
  })

  it('keeps the requested responsive planning card grid and compact payment display', () => {
    const source = readFrontendFile('src/frontend/views/PlanningView.vue')
    const styles = readFrontendFile('src/frontend/styles.css')

    expect(source).toContain('day-cards-grid')
    expect(source).toContain('formatPayment')
    expect(source).toContain('amountPaid')
    expect(source).toContain('amountTotal')
    expect(styles).toContain('grid-template-columns: repeat(2, minmax(0, 1fr))')
    expect(styles).toContain('grid-template-columns: repeat(3, minmax(0, 1fr))')
    expect(styles).toContain('grid-template-columns: repeat(4, minmax(0, 1fr))')
  })

  it('keeps establishment cards in exact equal columns at every viewport width', () => {
    const planningSource = readFrontendFile('src/frontend/views/PlanningView.vue')
    const statsSource = readFrontendFile('src/frontend/views/StatsView.vue')
    const styles = readFrontendFile('src/frontend/styles.css')

    expect(planningSource).toContain("return 'location-grid-two'")
    expect(planningSource).toContain("return 'location-grid-three'")
    expect(statsSource).toContain("return 'location-grid-two'")
    expect(statsSource).toContain("return 'location-grid-three'")
    expect(styles).toMatch(/\.location-selector\.location-grid-two \{\r?\n  grid-template-columns: repeat\(2, minmax\(0, 1fr\)\) !important;/)
    expect(styles).toMatch(/\.location-selector\.location-grid-three \{\r?\n  grid-template-columns: repeat\(3, minmax\(0, 1fr\)\) !important;/)
  })

  it('does not expose obsolete teams or remaining due display options', () => {
    const preferences = readFrontendFile('src/frontend/planningPreferences.ts')

    expect(preferences).not.toContain("value: 'teams'")
    expect(preferences).not.toContain("value: 'remainingDue'")
    expect(preferences).not.toContain("value: 'bookingLink'")
    expect(preferences).toContain("value: 'payment', label: 'Paiement'")
  })

  it('requires a personal 4escape affiliation check and saves credentials without burdening onboarding', () => {
    const source = readFrontendFile('src/frontend/views/PlanningView.vue')

    expect(source).toContain('Vérifie ton compte 4escape')
    expect(source).not.toContain('Sauvegarder mes identifiants')
    expect(source).not.toContain('class="credential-disclosure"')
    expect(source).toContain('saveCredentials: true')
    expect(source).toContain('class="planning-day-details"')
    expect(source).toContain('getPlanningDayKey')
    expect(source).toContain('groupVisiblePlanningItems')
    expect(source).toContain('serverKeys.operational')
  })

  it('applies planning settings live and persists every display interaction automatically', () => {
    const planningSource = readFrontendFile('src/frontend/views/PlanningView.vue')
    const settingsSource = readFrontendFile('src/frontend/views/SettingsView.vue')

    expect(planningSource).toContain('4gms-planning-preferences-changed')
    expect(settingsSource).toContain('broadcastPlanningPreferences')
    expect(settingsSource).toContain('void savePlanningPreferences()')
    expect(settingsSource).toContain('06:00 — les parties de 00:00 à 05:59 restent sur la veille')
  })

  it('shares location and affiliation changes with Stats without a page reload', () => {
    const planningSource = readFrontendFile('src/frontend/views/PlanningView.vue')
    const statsSource = readFrontendFile('src/frontend/views/StatsView.vue')
    const settingsSource = readFrontendFile('src/frontend/views/SettingsView.vue')

    expect(planningSource).toContain('4gms-location-selected')
    expect(planningSource).toContain('4gms-affiliation-changed')
    expect(statsSource).toContain('4gms-location-selected')
    expect(statsSource).toContain('4gms-affiliation-changed')
    expect(settingsSource).toContain('4gms-affiliation-changed')
  })

  it('reloads planning identity, settings and stats when administrator impersonation changes user', () => {
    const appSource = readFrontendFile('src/frontend/App.vue')
    const planningSource = readFrontendFile('src/frontend/views/PlanningView.vue')
    const statsSource = readFrontendFile('src/frontend/views/StatsView.vue')
    const settingsSource = readFrontendFile('src/frontend/views/SettingsView.vue')

    expect(appSource).toContain("new CustomEvent('4gms-user-context-changed'")
    expect(appSource).toContain('stopRealtimeUpdates()')
    expect(appSource).toContain('startRealtimeUpdates()')
    expect(planningSource).toContain("addEventListener('4gms-user-context-changed', handleUserContextChanged)")
    expect(planningSource).toContain('planningMemory.clear()')
    expect(planningSource).toContain("selectedGmId.value = ''")
    expect(statsSource).toContain("addEventListener('4gms-user-context-changed', handleUserContextChanged)")
    expect(settingsSource).toContain("addEventListener('4gms-user-context-changed', handleUserContextChanged)")
  })

  it('keeps synchronization controls in the Admin Configuration tab', () => {
    const adminSource = readFrontendFile('src/frontend/views/AdminView.vue')
    const settingsSource = readFrontendFile('src/frontend/views/SettingsView.vue')
    const styles = readFrontendFile('src/frontend/styles.css')

    expect(adminSource).toContain("activeAdminTab === 'configuration'")
    expect(adminSource).toContain('Synchronisation automatique')
    expect(adminSource).toContain('/api/admin/settings/other-syncs/${setting.key}')
    expect(adminSource).toContain('class="admin-other-sync-list admin-all-sync-list"')
    expect(settingsSource).not.toContain('planning-sync-suggestions')
    expect(styles).toMatch(/\.admin-tabs \{\r?\n  flex-wrap: wrap;\r?\n  justify-content: center;/)
  })

  it('uses the shared Lucide icon library for navigation, verified states and password visibility', () => {
    const packageJson = readFrontendFile('package.json')
    const appSource = readFrontendFile('src/frontend/App.vue')
    const passwordSource = readFrontendFile('src/frontend/components/PasswordField.vue')

    expect(packageJson).toContain('lucide-vue-next')
    expect(appSource).toContain("from 'lucide-vue-next'")
    expect(passwordSource).toContain('EyeOff')
    expect(passwordSource).toContain('Eye')
  })

  it('keeps planning links implicit instead of exposing a display checkbox', () => {
    const planning = readFrontendFile('src/frontend/views/PlanningView.vue')
    const preferences = readFrontendFile('src/frontend/planningPreferences.ts')

    expect(preferences).not.toContain('bookingLink')
    expect(planning).not.toContain('bookingLink')
    expect(planning).toContain("v-else-if=\"field === 'room'\"")
  })
})

describe('planning realtime and reservation UX', () => {
  it('shows booked/assigned counters and explains missing personal credentials', () => {
    const planningView = readFrontendFile('src/frontend/views/PlanningView.vue')

    expect(planningView).toContain('formatReservedCount')
    expect(planningView).toContain("`${booked}/${persistedSchedule.length} réservé${booked > 1 ? 's' : ''}`")
    expect(planningView).toContain('Paramètres → Établissements → Accès personnel 4escape')
    expect(planningView).toContain('formatPlanningSyncCadence(planningSyncSchedule.value)')
  })
})

describe('settings layout refinements', () => {
  it('keeps view fields in one tab and expands one establishment below the others', () => {
    const settingsSource = readFrontendFile('src/frontend/views/SettingsView.vue')
    const styles = readFrontendFile('src/frontend/styles.css')

    expect(settingsSource).not.toContain("activeTab === 'fields'")
    expect(settingsSource).not.toContain('Les établissements restent repliés')
    expect(settingsSource).toContain('Si tu préfères, va sur 4escape et crée un mot de passe dédié que tu n’emploies nulle part ailleurs avant de le renseigner ici.')
    expect(settingsSource).not.toContain('Une personne ayant accès au serveur et à sa clé de chiffrement')
    expect(settingsSource).not.toContain('identifiants des gueux')
    expect(styles).toContain('.settings-location-card-open')
    expect(styles).toContain('grid-column: 1 / -1')
    expect(styles).toContain('order: 100')
  })

  it('uses the configured primary color for view selection, planning dates and compact identity', () => {
    const styles = readFrontendFile('src/frontend/styles.css')

    expect(styles).toContain('.view-choice-active')
    expect(styles).toContain('.planning-day-summary')
    expect(styles).toContain('.identity-compact')
    expect(styles).toContain('var(--primary)')
  })
})

describe('v0.9 Stats and settings UX', () => {
  it('keeps the compact reserved count centered independently from the day time range', () => {
    const planningView = readFrontendFile('src/frontend/views/PlanningView.vue')
    const styles = readFrontendFile('src/frontend/styles.css')

    expect(planningView).toContain("return `${booked}/${persistedSchedule.length} réservé${booked > 1 ? 's' : ''}`")
    expect(planningView).toContain("weekday: 'short'")
    expect(planningView).toContain("month: 'short'")
    expect(planningView).toContain("toLocaleUpperCase('fr-FR')")
    expect(planningView.match(/class="planning-day-summary-count"/g)).toHaveLength(3)
    expect(planningView.match(/class="planning-day-summary-time"/g)).toHaveLength(3)
    expect(planningView).toContain("'reserved-count-active': group.schedule.some(item => item.isBooked)")
    expect(styles).toMatch(/\.planning-day-details > \.planning-day-summary\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\) auto minmax\(0, 1fr\)/s)
    expect(styles).toMatch(/\.planning-day-summary-count\s*\{[^}]*grid-column:\s*2[^}]*justify-self:\s*center/s)
    expect(styles).toMatch(/\.planning-day-summary-date,[\s\S]*?\.planning-day-summary-time\s*\{[^}]*text-transform:\s*none/s)
    expect(styles).toContain('.planning-day-summary small.reserved-count-active')
  })

  it('keeps only one establishment expanded in settings and uses the requested credential wording', () => {
    const settingsView = readFrontendFile('src/frontend/views/SettingsView.vue')

    expect(settingsView).toContain(': new Set([locationId])')
    expect(settingsView).toContain('La sauvegarde des identifiants sert uniquement')
    expect(settingsView).toContain('Si tu préfères, va sur 4escape et crée un mot de passe dédié que tu n’emploies nulle part ailleurs avant de le renseigner ici.')
    expect(settingsView).not.toContain('Une personne ayant accès au serveur et à sa clé de chiffrement')
    const planningView = readFrontendFile('src/frontend/views/PlanningView.vue')
    expect(planningView).not.toContain('Si tu préfères, va sur 4escape et crée un mot de passe dédié que tu n’emploies nulle part ailleurs avant de le renseigner ici.')
    expect(planningView).not.toContain('Une personne ayant accès au serveur et à sa clé de chiffrement')
  })

  it('adds clickable Stats reservations, room icons and compensation estimation', () => {
    const statsView = readFrontendFile('src/frontend/views/StatsView.vue')

    expect(statsView).toContain('Estimation')
    expect(statsView).toContain('netPercent')
    expect(statsView).toContain('stats-booking-row')
    expect(statsView).toContain('Paramètres → Établissements → Accès personnel 4escape')
    expect(statsView).toContain('stats-inline-icon')
    expect(statsView).toContain('applyBulkRoomRate')
    expect(statsView).toContain('Appliquer à toutes')
    expect(statsView).not.toContain('20 € par partie sont utilisés par défaut')
  })
  it('ignores stale Stats and compensation responses after a month or location switch', () => {
    const statsView = readFrontendFile('src/frontend/views/StatsView.vue')

    expect(statsView).toContain('requestId !== latestStatsRequestId')
    expect(statsView).toContain('selectedMonth.value !== requestedMonth')
    expect(statsView).toContain('requestId !== latestCompensationRequestId')
    expect(statsView).toContain('selectedLocationId.value !== locationId')
  })

  it('offers reservation phone and email fields with direct contact links in every planning layout', () => {
    const planningSource = readFrontendFile('src/frontend/views/PlanningView.vue')
    const preferencesSource = readFrontendFile('src/frontend/planningPreferences.ts')
    const styles = readFrontendFile('src/frontend/styles.css')

    expect(preferencesSource).toContain("{ value: 'phone', label: 'Téléphone de la réservation' }")
    expect(preferencesSource).toContain("{ value: 'email', label: 'Adresse mail de la réservation' }")
    expect(planningSource).toContain("return `tel:${dialable || phoneNumber.trim()}`")
    expect(planningSource).toContain("const getEmailHref = (email: string) => `mailto:${email.trim()}`")
    expect(planningSource.match(/class="phone-link"/g)?.length).toBeGreaterThanOrEqual(3)
    expect(planningSource.match(/class="email-link"/g)?.length).toBeGreaterThanOrEqual(3)
    expect(styles).toContain('.email-link {')
  })

  it('reloads personal and global planning data after an administrator day refresh', () => {
    const planningSource = readFrontendFile('src/frontend/views/PlanningView.vue')
    const refreshSource = planningSource.slice(
      planningSource.indexOf("const refreshPlanning = async"),
      planningSource.indexOf('// Share quick Planning choices')
    )

    expect(refreshSource).toContain('await submitBackgroundTask(')
    const realtime = planningSource.slice(planningSource.indexOf('const handleRealtimeUpdate'), planningSource.indexOf('const handlePlanningRouteChanged'))
    expect(realtime).toContain("detail.type === 'planning-updated'")
    expect(realtime).toContain('void loadPlanningCache()')
    expect(realtime).toContain('fullPlanningDayKey.value !== getDefaultFullPlanningDayKey()')
    expect(realtime).toContain('void loadFullPlanning(detail.locationId, true, fullPlanningDayKey.value, true)')
    expect(planningSource).toContain('planningSyncedAt !== response.lastSyncAt')
    expect(planningSource).toContain('<LoaderCircle v-if="syncRunning"')
  })

})
