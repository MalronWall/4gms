import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (file: string) => readFileSync(file, 'utf8')

describe('v1.0.2 planning and notification refinements', () => {
  it('opens pre-06:00 reservations on the previous 4escape day from both planning launcher routes', () => {
    const route = read('src/backend/routes/planning.ts')

    expect(route.match(/getFourEscapePlanningDate\(launcherStart\)/g)).toHaveLength(2)
    expect(route).toContain('const launcherStart = planningItem?.start || parseLauncherStart(request.query.start)')
    expect(route).toContain('const launcherStart = bookingItem?.start || parseLauncherStart(request.query.start)')
  })

  it('shows ANONYMOUS bookings as in progress and can focus a reservation opened from Push', () => {
    const planning = read('src/frontend/views/PlanningView.vue')
    const presentation = read('src/frontend/planningPresentation.ts')
    const styles = read('src/frontend/styles.css')

    expect(presentation).toContain("item.customerName?.trim().toUpperCase() === 'ANONYMOUS'")
    expect(planning).toContain("return 'En cours'")
    expect(planning).toContain("new Set([getPlanningDayKey(item.start)])")
    expect(planning).toContain("document.querySelectorAll<HTMLElement>('[data-planning-cache-key]')")
    expect(planning).toContain("scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' })")
    expect(planning).toContain(':data-planning-cache-key="item.cacheKey"')
    expect(styles).toContain('.planning-focus-highlight')
    expect(styles).toContain('outline: 2px solid var(--primary)')
    expect(styles).toContain('animation: planning-focus-pulse 800ms ease-in-out 3')
  })

  it('offers background delivery help and raises Push delivery priority without relying on the app being open', () => {
    const settings = read('src/frontend/views/SettingsView.vue')
    const push = read('src/frontend/push.ts')
    const service = read('src/backend/services/notificationService.ts')

    expect(settings).toContain('Bien recevoir les notifications')
    expect(settings).toContain('notification-help-row')
    expect(settings).toContain('@click="openNotificationGuide()"')
    expect(settings).not.toContain('notificationGuideShownThisSession')
    const notificationSaveBlock = settings.slice(
      settings.indexOf('const saveNotificationOptions'),
      settings.indexOf('// Enable or disable every notification category')
    )
    expect(notificationSaveBlock).not.toContain('openNotificationGuide(')
    expect(settings).toContain('isPwaInstalled()')
    expect(settings).toContain('Si tu ne veux plus recevoir de notifications, décoche simplement')
    expect(push).toContain('getNotificationDeliveryGuide')
    expect(push).toContain("getHighEntropyValues?.(['model'])")
    expect(push).toContain('getAndroidModelFromUserAgent')
    expect(service).toContain('TTL: Math.min(86_400, sessionTtl)')
    expect(service).toContain("urgency: 'high'")
  })

  it('surfaces pending feedback on Admin navigation and customizes administrator feedback Push notifications', () => {
    const app = read('src/frontend/App.vue')
    const admin = read('src/frontend/views/AdminView.vue')
    const feedbackRoute = read('src/backend/routes/feedback.ts')

    expect(app).toContain('adminFeedbackCount')
    expect(app).toContain('nav-feedback-count')
    expect(app).toContain("'/api/admin/feedback/count'")
    expect(admin).toContain("key: 'feedback' as const")
    expect(admin).toContain('Nouveau retour utilisateur')
    expect(feedbackRoute).toContain("buildTemplatePayload('feedback'")
    expect(feedbackRoute).toContain("'/api/admin/feedback/count'")
    expect(feedbackRoute).toContain("realtimeService.publish({ type: 'feedback-updated'")
  })

  it('exposes date and previous status placeholders plus the booking-focused notification path', () => {
    const admin = read('src/frontend/views/AdminView.vue')
    const notificationSettings = read('src/backend/services/notificationSettings.ts')
    const notificationService = read('src/backend/services/notificationService.ts')
    const serviceWorker = read('public/sw.js')

    expect(admin).toContain('NOTIFICATION_TEMPLATE_VARIABLES')
    const variables = read('src/backend/lib/notificationTemplate.ts')
    expect(variables).toContain("'date'")
    expect(variables).toContain("'statut_precedent'")
    expect(admin).toContain("'{cache_key}'")

    expect(notificationSettings).toContain('DEFAULT_NOTIFICATION_CLICK_PATHS')
    expect(notificationService).toContain('renderNotificationPath')
    expect(serviceWorker).toContain('const navigated = await existing.navigate(targetUrl)')
    expect(serviceWorker).toContain('const opened = await self.clients.openWindow(targetUrl)')
  })
})
