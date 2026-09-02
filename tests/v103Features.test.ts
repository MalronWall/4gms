import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { NOTIFICATION_GUIDE_DEVICE_OPTIONS, getNotificationDeliveryGuide } from '../src/frontend/push.js'

const read = (file: string) => readFileSync(file, 'utf8')

describe('v1.0.3 notification guidance and admin notes', () => {
  it('previews every supported device family without requiring browser metadata', async () => {
    expect(NOTIFICATION_GUIDE_DEVICE_OPTIONS.map(option => option.value)).toEqual([
      'ios',
      'android',
      'samsung',
      'pixel',
      'xiaomi',
      'windows',
      'macos',
      'other'
    ])

    const samsung = await getNotificationDeliveryGuide('samsung')
    const pixel = await getNotificationDeliveryGuide('pixel')
    const ios = await getNotificationDeliveryGuide('ios')

    expect(samsung.deviceType).toBe('samsung')
    expect(samsung.steps.join(' ')).toContain('veille profonde')
    expect(pixel.steps.join(' ')).toContain('Utilisation de la batterie')
    expect(ios.steps.join(' ')).toContain('Réglages → Notifications → 4GMs')
  })

  it('shows the admin-only device selector and the simplified background-delivery explanation', () => {
    const settings = read('src/frontend/views/SettingsView.vue')

    expect(settings).toContain('v-if="isAdmin" class="field notification-guide-device-selector"')
    expect(settings).toContain('NOTIFICATION_GUIDE_DEVICE_OPTIONS')
    expect(settings).toContain("Attention à bien autoriser l'application à tourner en arrière plan sur mobile !")
    expect(settings).not.toContain('4GMs utilise Web Push : le service worker')
  })

  it('lets an administrator add a feedback note directly to the backlog', () => {
    const admin = read('src/frontend/views/AdminView.vue')
    const route = read('src/backend/routes/feedback.ts')
    const database = read('src/backend/lib/database.ts')

    expect(admin).toContain('const openFeedbackCreate = () =>')
    expect(admin).toContain('feedbackCreateOpen.value = true')
    expect(admin).toContain("await apiRequest<{ feedback: FeedbackEntry }>('/api/admin/feedback'")
    expect(admin).toContain('Bloc-notes administrateur')
    expect(route).toContain("app.post('/api/admin/feedback'")
    expect(route).toContain("createUserFeedback(database, admin.id, message, 'backlog', title || null)")
    expect(database).toContain("status: FeedbackStatus = 'pending'")
  })
})
