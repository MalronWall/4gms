import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  ApiError,
  SERVICE_COMMUNICATION_FALLBACK,
  SERVICE_COMMUNICATION_MESSAGE,
  getApiErrorMessage,
  getServiceCommunicationErrorMessage,
  getServiceCommunicationErrorStatus
} from '../src/frontend/api.js'

const read = (path: string) => readFileSync(path, 'utf8')

describe('service communication alerts', () => {
  it('builds the same 4escape fallback message for service communication failures', () => {
    expect(getServiceCommunicationErrorStatus(new ApiError(502, 'Bad gateway'))).toBe(502)
    expect(getServiceCommunicationErrorStatus(new Error('Failed to fetch'))).toBe(503)
    expect(getServiceCommunicationErrorStatus(new Error('Gateway timeout HTTP 504'))).toBe(504)
    expect(getServiceCommunicationErrorStatus(new ApiError(401, 'Unauthorized'))).toBeNull()

    expect(getServiceCommunicationErrorMessage(new ApiError(503, 'Offline'))).toBe(
      `${SERVICE_COMMUNICATION_MESSAGE}\n${SERVICE_COMMUNICATION_FALLBACK} (code HTTP 503)`
    )
    expect(getApiErrorMessage(new Error('Bad Gateway HTTP 502'), 'Erreur')).toBe(
      `${SERVICE_COMMUNICATION_MESSAGE}\n${SERVICE_COMMUNICATION_FALLBACK} (code HTTP 502)`
    )
    expect(getApiErrorMessage(new Error('Failed to fetch'), 'Erreur')).toBe(
      `${SERVICE_COMMUNICATION_MESSAGE}\n${SERVICE_COMMUNICATION_FALLBACK} (code HTTP 503)`
    )
  })

  it('uses one global opaque alert stack above every screen', () => {
    const app = read('src/frontend/App.vue')
    const component = read('src/frontend/components/AppAlert.vue')
    const styles = read('src/frontend/styles.css')

    expect(app).toContain('id="global-alert-layer"')
    expect(app).toContain('globalServiceCommunicationAlert')
    expect(app).toContain('@click="dismissServiceCommunicationAlert"')
    expect(app).toContain('aria-label="Fermer l’alerte de communication"')
    expect(component).toContain('to="#global-alert-layer"')
    expect(component).toContain('isServiceCommunicationMessage(props.message)')
    expect(component).toContain('persistent?: boolean')
    expect(component).toContain('class="alert-close"')
    expect(component).toContain('@click="dismiss"')
    expect(component).toContain('}, 5_000)')
    expect(component).toContain('if (!props.autoDismiss) return')
    expect(styles).toContain('.global-alert-layer {')
    expect(styles).toContain('z-index: 3200;')
    expect(styles).toContain('animation: global-alert-drop-in')
    expect(styles).toContain('background: #35191d;')
    expect(styles).toContain('background: #173326;')
    expect(styles).toContain('background: #392d16;')
    expect(styles).toContain('.alert-close {')
    expect(styles).toContain('width: 44px;')
    expect(styles).toContain('height: 44px;')
  })

  it('routes view alerts and availability feedback through the shared alert component', () => {
    const viewFiles = [
      'src/frontend/views/AdminView.vue',
      'src/frontend/views/FeedbackView.vue',
      'src/frontend/views/LoginView.vue',
      'src/frontend/views/PlanningView.vue',
      'src/frontend/views/RegisterView.vue',
      'src/frontend/views/SettingsView.vue',
      'src/frontend/views/SetupView.vue',
      'src/frontend/views/StatsView.vue'
    ]

    for (const file of viewFiles) {
      const source = read(file)
      expect(source).toContain("import AppAlert from '../components/AppAlert.vue'")
      expect(source).not.toMatch(/class="[^"]*\balert\b/)
    }

    const planning = read('src/frontend/views/PlanningView.vue')
    expect(planning).toContain(':type="availabilityNotice.type"')
    expect(planning).toContain(':message="availabilityNotice.message"')
    expect(planning).toContain(':persistent="false"')
    expect(planning).not.toContain('availability-result-toast')
  })

  it('surfaces transport and gateway failures globally from the API client', () => {
    const api = read('src/frontend/api.ts')
    const alerts = read('src/frontend/alerts.ts')

    expect(api).toContain("showServiceCommunicationAlert(status, 'backend', path, failureSequence,")
    expect(api).toContain('showServiceCommunicationAlert(response.status, scope, path, failureSequence,')
    expect(api).toContain('clearServiceCommunicationAlertAfterSuccess(path, requestStartedSequence)')
    expect(api).toContain('response.status >= 500 && payload === null')
    expect(alerts).toContain('globalServiceCommunicationAlert')
    expect(alerts).toContain('dismissServiceCommunicationAlert')
    expect(alerts).toContain("serviceCommunicationState.scope === 'remote'")
    expect(alerts).toContain('requestStartedSequence <= serviceCommunicationState.failureSequence')
    expect(alerts).toContain('serviceCommunicationDismissed = true')
    expect(alerts).toContain('if (!serviceCommunicationDismissed)')
    expect(alerts).toContain('serviceCommunicationDismissed = false')
    expect(alerts).toContain('setTimeout(dismissServiceCommunicationAlert, 5_000)')
    expect(alerts).toContain('Détail développeur :')
    expect(alerts).toContain('Veuillez utiliser 4escape en attendant !')
  })
})
