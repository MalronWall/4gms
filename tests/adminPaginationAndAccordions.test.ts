import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const root = path.resolve(process.cwd())
const read = (file: string) => readFileSync(path.join(root, file), 'utf8')

describe('administrator pagination and compact accordions', () => {
  it('supports optional feedback titles with user, status, date-order and page filters', () => {
    const feedbackView = read('src/frontend/views/FeedbackView.vue')
    const admin = read('src/frontend/views/AdminView.vue')
    const route = read('src/backend/routes/feedback.ts')
    const database = read('src/backend/lib/database.ts')

    expect(feedbackView).toContain('<span>Titre <small class="muted">(optionnel)</small></span>')
    expect(feedbackView).toContain('JSON.stringify({ title: title.value.trim(), message: content })')
    expect(database).toContain('export const listFeedbackPage')
    expect(database).toContain('ORDER BY feedback.created_at ${sort}, feedback.id ${sort}')
    expect(route).toContain('listFeedbackUsers(database)')
    expect(route).toContain("sort: query.sort === 'asc' ? 'asc' : 'desc'")
    expect(admin).toContain(':model-value="String(feedbackUserId)"')
    expect(admin).toContain("{ value: '0', label: 'Tous les utilisateurs' }")
    expect(admin).toContain('@update:model-value="feedbackUserId = Number(Array.isArray($event) ? $event[0] : $event) || 0"')
    expect(admin).toContain("const feedbackStatusFilters = ref<FeedbackStatus[]>(['pending', 'backlog', 'in_progress', 'to_check'])")
    expect(admin).toContain('class="log-filters admin-feedback-status-filters"')
    expect(admin).toContain('feedbackStatusCounts[option.value]')
    expect(admin).toContain('v-model="feedbackSearch"')
    expect(admin).toContain('@click="openFeedbackDetails(entry)"')
    expect(admin).toContain('v-model="feedbackEditMessage"')
    expect(admin).toContain('@click="saveFeedbackDetails(selectedFeedback)"')
    expect(admin).not.toMatch(/v-if="selectedFeedback"[^>]*@click\.self="closeFeedbackDetails"/)
    expect(admin).toContain("'log-filter-active': feedbackStatusFilters.includes(option.value)")
    expect(admin).toContain('@click="toggleFeedbackStatusFilter(option.value)"')
    expect(admin).toContain("@click=\"updateFeedback(selectedFeedback, 'to_check')\">À vérifier</button>")
    expect(admin.indexOf("updateFeedback(selectedFeedback, 'in_progress')\">En cours")).toBeLessThan(
      admin.indexOf("updateFeedback(selectedFeedback, 'to_check')\">À vérifier")
    )
    expect(admin).toContain(':model-value="feedbackSort"')
    expect(admin).toContain("{ value: 'desc', label: 'Plus récents d’abord' }")
    expect(admin).toContain("{ value: 'asc', label: 'Plus anciens d’abord' }")
    expect(admin).toContain('feedbackTotalPages')
    expect(admin).toMatch(/admin-feedback-list-title[\s\S]*?formatFeedbackDate\(entry\.createdAt\)[\s\S]*?entry\.email/)
  })

  it('keeps notification, establishment and configuration details mutually exclusive', () => {
    const settings = read('src/frontend/views/SettingsView.vue')
    const admin = read('src/frontend/views/AdminView.vue')

    expect(settings).toContain('openNotificationLocationId')
    expect(settings).toContain('@toggle="toggleNotificationLocation(location.id, $event)"')
    expect(settings).toContain('class="notification-settings-card"')
    expect(admin).toContain("openAdminLocationPanel === 'editor'")
    expect(admin).toContain('@toggle="toggleAdminLocationPanel(`location-${location.id}`, $event)"')
    expect(admin).toContain("openConfigurationPanel === 'email'")
    expect(admin).toContain("openConfigurationPanel === 'synchronization'")
    expect(admin).toContain("openConfigurationPanel === 'notifications'")
    expect(admin).toContain('@toggle="toggleOtherSyncSetting(setting.key, $event)"')
    expect(admin).toContain('@toggle="toggleNotificationTemplate(meta.key, $event)"')

    const configurationStart = admin.indexOf('<template v-else-if="activeAdminTab === \'configuration\'">')
    const configurationEnd = admin.indexOf('<template v-else-if="activeAdminTab === \'api\'">')
    expect(configurationStart).toBeGreaterThan(-1)
    expect(configurationEnd).toBeGreaterThan(configurationStart)
    expect(admin.slice(configurationStart, configurationEnd)).not.toContain('<hr')
  })

  it('animates only the record-session check and respects reduced-motion preferences', () => {
    const styles = read('src/frontend/styles.css')

    expect(styles).toContain('.planning-record-session-button svg')
    expect(styles).toContain('@keyframes planning-record-check-nudge')
    expect(styles).toMatch(/@media \(prefers-reduced-motion: reduce\)[\s\S]*?\.planning-record-session-button svg[\s\S]*?animation: none/)
  })

  it('keeps feedback status pills inline when possible and gives them a dedicated mobile row', () => {
    const styles = read('src/frontend/styles.css')

    expect(styles).toMatch(/\.admin-feedback-filters\s*\{[\s\S]*?display:\s*flex;[\s\S]*?flex-wrap:\s*wrap;/)
    expect(styles).toMatch(/@media \(max-width: 640px\)[\s\S]*?\.admin-feedback-status-control\s*\{[\s\S]*?grid-column:\s*1 \/ -1;/)
    expect(styles).toMatch(/\.admin-feedback-status-filters\s*\{[\s\S]*?min-height:\s*54px;/)
  })
})
