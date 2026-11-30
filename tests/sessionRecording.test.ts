import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { buildSessionRecordingFormData, validateSessionRecordingValues } from '../src/frontend/sessionRecording.js'

describe('session recording form', () => {
  it('maps every requested field into one browser multipart payload', () => {
    const photo = new File([new Uint8Array([0xff, 0xd8, 0xff])], 'session.jpg', { type: 'image/jpeg' })
    const formData = buildSessionRecordingFormData({
      photo,
      missionSucceeded: true,
      score: '4200',
      timeMinutes: 54,
      timeSeconds: 7,
      ratingGameMaster: true,
      videoUrl: 'https://video.example/session',
      sendThanks: false
    })

    expect(formData.get('photo')).toBeInstanceOf(File)
    expect(Object.fromEntries([...formData.entries()].filter(([, value]) => typeof value === 'string'))).toEqual({
      missionSucceeded: 'true',
      score: '4200',
      timeMinutes: '54',
      timeSeconds: '7',
      ratingGameMaster: 'true',
      videoUrl: 'https://video.example/session',
      sendThanks: 'false'
    })
  })

  it('omits an absent optional photo and keeps neutral scalar values', () => {
    const formData = buildSessionRecordingFormData({
      photo: null,
      missionSucceeded: false,
      score: '',
      timeMinutes: 0,
      timeSeconds: 0,
      ratingGameMaster: true,
      videoUrl: '',
      sendThanks: false
    })

    expect(formData.has('photo')).toBe(false)
    expect(validateSessionRecordingValues({ photo: null, score: '', timeMinutes: '', timeSeconds: '', videoUrl: '' })).toBeNull()
  })

  it('validates only provided photos, time boundaries and HTTP video URLs', () => {
    const photo = new File([new Uint8Array([0xff, 0xd8, 0xff])], 'session.jpg', { type: 'image/jpeg' })
    expect(validateSessionRecordingValues({ photo, score: '', timeMinutes: 0, timeSeconds: 60, videoUrl: '' })).toContain('secondes')
    expect(validateSessionRecordingValues({ photo, score: '', timeMinutes: 1000, timeSeconds: 0, videoUrl: '' })).toContain('minutes')
    expect(validateSessionRecordingValues({ photo, score: '', timeMinutes: 0, timeSeconds: 0, videoUrl: 'javascript:alert(1)' })).toContain('http')
    expect(validateSessionRecordingValues({ photo, score: '', timeMinutes: 0, timeSeconds: 0, videoUrl: '' })).toBeNull()
  })

  it('offers separate camera and gallery controls, preview actions and safe object URL cleanup', () => {
    const component = readFileSync('src/frontend/components/SessionRecordingModal.vue', 'utf8')

    expect(component).toContain('accept="image/*" capture="environment"')
    expect(component.match(/capture="environment"/g)).toHaveLength(1)
    expect(component).toContain('aria-label="Choisir une photo dans la galerie"')
    expect(component).toContain('Modifier la photo')
    expect(component).toContain('Reprendre')
    expect(component).toContain('Galerie')
    expect(component).toContain('Supprimer')
    expect(component).toContain('URL.revokeObjectURL(previewUrl.value)')
    expect(component).toContain('const image = new Image()')
    expect(component).toContain("image.addEventListener('load', applyPreview")
    expect(component).toContain('onUnmounted(revokePreview)')
    expect(component).toContain('const ratingGameMaster = ref(true)')
    expect(component).toContain('const score = ref(\'\')')
    expect(component).toContain('const timeMinutes = ref(\'\')')
    expect(component).toContain('const timeSeconds = ref(\'\')')
    expect(component).toContain('Tous les champs sont facultatifs.')
  })

  it('closes the form before the background request and keeps a visible progress alert until completion', () => {
    const planning = readFileSync('src/frontend/views/PlanningView.vue', 'utf8')
    const closeIndex = planning.indexOf('selectedRecordingItem.value = null', planning.indexOf('const submitSessionRecording'))
    const requestIndex = planning.indexOf('/bookings/${encodeURIComponent(item.bookingId)}/session', planning.indexOf('const submitSessionRecording'))

    expect(closeIndex).toBeGreaterThanOrEqual(0)
    expect(closeIndex).toBeLessThan(requestIndex)
    expect(planning).toContain('Transmission au serveur en cours…')
    expect(planning).toContain('await submitBackgroundTask(')
    expect(readFileSync('src/frontend/App.vue', 'utf8')).toContain('Tu peux fermer l’application.')
    expect(planning).toContain('<AppAlert v-if="recordingSubmitting" type="warning" :persistent="false" :auto-dismiss="false">')
    expect(planning).toContain('class="recording-progress-content"')
    expect(planning).toContain('LoaderCircle class="spinning"')
  })
})
