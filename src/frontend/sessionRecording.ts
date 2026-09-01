export interface SessionRecordingSubmission {
  photo: File | null
  missionSucceeded: boolean
  score: string
  timeMinutes: number
  timeSeconds: number
  ratingGameMaster: boolean
  videoUrl: string
  sendThanks: boolean
}

// Build the browser multipart payload while leaving its boundary to fetch.
export const buildSessionRecordingFormData = (submission: SessionRecordingSubmission) => {
  const formData = new FormData()

  if (submission.photo) {
    formData.set('photo', submission.photo, submission.photo.name)
  }

  formData.set('missionSucceeded', String(submission.missionSucceeded))
  formData.set('score', submission.score)
  formData.set('timeMinutes', String(submission.timeMinutes))
  formData.set('timeSeconds', String(submission.timeSeconds))
  formData.set('ratingGameMaster', String(submission.ratingGameMaster))
  formData.set('videoUrl', submission.videoUrl)
  formData.set('sendThanks', String(submission.sendThanks))
  return formData
}

// Validate only optional values that the user actually filled in.
export const validateSessionRecordingValues = (input: {
  photo: File | null
  score: string
  timeMinutes: string | number
  timeSeconds: string | number
  videoUrl: string
}) => {
  if (input.photo && (input.photo.size <= 0 || input.photo.size > 12 * 1024 * 1024)) return 'La photo doit faire moins de 12 Mo.'
  if (input.photo && !input.photo.type.startsWith('image/')) return 'Choisis un fichier image valide.'
  if (input.score.trim().length > 100) return 'Le nombre de points est trop long.'

  const rawMinutes = String(input.timeMinutes).trim()
  const rawSeconds = String(input.timeSeconds).trim()
  const minutes = rawMinutes ? Number(rawMinutes) : 0
  const seconds = rawSeconds ? Number(rawSeconds) : 0

  if (!Number.isInteger(minutes) || minutes < 0 || minutes > 999) return 'Les minutes doivent être comprises entre 0 et 999.'
  if (!Number.isInteger(seconds) || seconds < 0 || seconds > 59) return 'Les secondes doivent être comprises entre 0 et 59.'

  const videoUrl = input.videoUrl.trim()

  if (videoUrl) {
    try {
      const parsed = new URL(videoUrl)
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('protocol')
    } catch {
      return 'L’URL vidéo doit commencer par http:// ou https://.'
    }
  }

  return null
}
