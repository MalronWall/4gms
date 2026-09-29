<script setup lang="ts">
import { onUnmounted, ref } from 'vue'
import { Camera, FolderOpen, Trash2, X } from 'lucide-vue-next'
import { validateSessionRecordingValues, type SessionRecordingSubmission } from '../sessionRecording'
import type { PlanningItem } from '../types'

const props = defineProps<{
  item: PlanningItem
  locationLabel: string
  submitting: boolean
}>()

const emit = defineEmits<{
  close: []
  submit: [submission: SessionRecordingSubmission]
}>()

const cameraInput = ref<HTMLInputElement | null>(null)
const galleryInput = ref<HTMLInputElement | null>(null)
const photo = ref<File | null>(null)
const previewUrl = ref('')
const photoActionsOpen = ref(false)
const missionSucceeded = ref(false)
const score = ref('')
const timeMinutes = ref('')
const timeSeconds = ref('')
const ratingGameMaster = ref(true)
const videoUrl = ref('')
const validationError = ref('')
let pendingPreviewUrl = ''
let previewRequestId = 0

const revokePreview = () => {
  previewRequestId += 1
  if (pendingPreviewUrl) URL.revokeObjectURL(pendingPreviewUrl)
  if (previewUrl.value) URL.revokeObjectURL(previewUrl.value)
  pendingPreviewUrl = ''
  previewUrl.value = ''
}

const openCamera = () => {
  photoActionsOpen.value = false
  if (cameraInput.value) cameraInput.value.value = ''
  cameraInput.value?.click()
}

const openGallery = () => {
  photoActionsOpen.value = false
  if (galleryInput.value) galleryInput.value.value = ''
  galleryInput.value?.click()
}

const choosePhoto = (event: Event) => {
  const input = event.currentTarget as HTMLInputElement
  const selected = input.files?.[0] ?? null
  if (!selected) return

  photo.value = selected
  photoActionsOpen.value = false
  validationError.value = ''
  if (pendingPreviewUrl) URL.revokeObjectURL(pendingPreviewUrl)
  const nextPreviewUrl = URL.createObjectURL(selected)
  pendingPreviewUrl = nextPreviewUrl
  const requestId = ++previewRequestId
  const image = new Image()
  const applyPreview = () => {
    if (requestId !== previewRequestId) return
    const previousPreviewUrl = previewUrl.value
    pendingPreviewUrl = ''
    previewUrl.value = nextPreviewUrl
    if (previousPreviewUrl) URL.revokeObjectURL(previousPreviewUrl)
  }
  image.addEventListener('load', applyPreview, { once: true })
  image.addEventListener('error', applyPreview, { once: true })
  image.src = nextPreviewUrl
}

const removePhoto = () => {
  revokePreview()
  photo.value = null
  photoActionsOpen.value = false
  if (cameraInput.value) cameraInput.value.value = ''
  if (galleryInput.value) galleryInput.value.value = ''
}

const close = () => {
  if (!props.submitting) emit('close')
}

const submit = (sendThanks: boolean) => {
  if (props.submitting) return
  const message = validateSessionRecordingValues({
    photo: photo.value,
    score: score.value,
    timeMinutes: timeMinutes.value,
    timeSeconds: timeSeconds.value,
    videoUrl: videoUrl.value
  })

  if (message) {
    validationError.value = message || 'Le formulaire est invalide.'
    return
  }

  validationError.value = ''
  emit('submit', {
    photo: photo.value,
    missionSucceeded: missionSucceeded.value,
    score: score.value.trim(),
    timeMinutes: timeMinutes.value.trim() ? Number(timeMinutes.value) : 0,
    timeSeconds: timeSeconds.value.trim() ? Number(timeSeconds.value) : 0,
    ratingGameMaster: ratingGameMaster.value,
    videoUrl: videoUrl.value.trim(),
    sendThanks
  })
}

onUnmounted(revokePreview)
</script>

<template>
  <div class="modal-overlay session-recording-overlay" role="dialog" aria-modal="true" aria-labelledby="session-recording-title" @click.self="close">
    <article class="modal-card session-recording-modal">
      <div class="modal-heading">
        <div>
          <p class="eyebrow">{{ locationLabel }} · {{ item.roomName }}</p>
          <h2 id="session-recording-title">Enregistrer la session</h2>
          <p class="muted compact">Tous les champs sont facultatifs.</p>
        </div>
        <button class="icon-button" type="button" aria-label="Fermer" :disabled="submitting" @click="close"><X :size="20" /></button>
      </div>

      <form class="session-recording-form" @submit.prevent="submit(false)">
        <fieldset class="session-photo-field" :disabled="submitting">
          <legend>Photo</legend>
          <input ref="cameraInput" class="session-photo-input" type="file" accept="image/*" capture="environment" @change="choosePhoto">
          <input ref="galleryInput" class="session-photo-input" type="file" accept="image/*" @change="choosePhoto">

          <div v-if="!previewUrl" class="session-photo-choices">
            <button class="session-photo-choice" type="button" aria-label="Prendre une photo" title="Prendre une photo" @click="openCamera">
              <Camera :size="24" aria-hidden="true" />
            </button>
            <button class="session-photo-choice" type="button" aria-label="Choisir une photo dans la galerie" title="Choisir dans la galerie" @click="openGallery">
              <FolderOpen :size="24" aria-hidden="true" />
            </button>
          </div>

          <div v-else class="session-photo-preview-wrap">
            <button class="session-photo-preview" type="button" :aria-expanded="photoActionsOpen" aria-label="Modifier la photo" @click="photoActionsOpen = !photoActionsOpen">
              <img :src="previewUrl" :alt="`Photo de la session ${item.roomName}`">
            </button>
            <div v-if="photoActionsOpen" class="session-photo-actions">
              <button type="button" @click="openCamera"><Camera :size="18" /> Reprendre</button>
              <button type="button" @click="openGallery"><FolderOpen :size="18" /> Galerie</button>
              <button type="button" class="danger-text" @click="removePhoto"><Trash2 :size="18" /> Supprimer</button>
            </div>
          </div>
        </fieldset>

        <label class="session-switch-row">
          <span>Mission réussie</span>
          <input v-model="missionSucceeded" class="session-switch-input" type="checkbox" :disabled="submitting">
          <span class="session-switch-track" aria-hidden="true"><span></span></span>
        </label>

        <div class="session-score-time-grid">
          <label class="field">
            <span>Points</span>
            <input v-model="score" type="text" inputmode="numeric" maxlength="100" :disabled="submitting">
          </label>
          <fieldset class="session-time-field" :disabled="submitting">
            <legend>Temps (mm:ss)</legend>
            <div>
              <input v-model="timeMinutes" type="number" min="0" max="999" step="1" aria-label="Minutes">
              <span aria-hidden="true">:</span>
              <input v-model="timeSeconds" type="number" min="0" max="59" step="1" aria-label="Secondes">
            </div>
          </fieldset>
        </div>

        <label class="session-switch-row session-rating-row">
          <span>Satisfaction selon GM</span>
          <input v-model="ratingGameMaster" class="session-switch-input" type="checkbox" :disabled="submitting">
          <span class="session-switch-track" aria-hidden="true"><span></span></span>
          <strong>100% satisfait</strong>
        </label>

        <label class="field">
          <span>URL vidéo</span>
          <input v-model="videoUrl" type="url" inputmode="url" maxlength="2048" placeholder="https://" :disabled="submitting">
        </label>

        <p v-if="validationError" class="session-validation-error" role="alert">{{ validationError }}</p>

        <div class="session-recording-actions">
          <button class="button button-primary" type="submit" :disabled="submitting">
            {{ submitting ? 'Enregistrement…' : 'Enregistrer la session' }}
          </button>
          <button class="button button-outline" type="button" :disabled="submitting" @click="submit(true)">
            Enregistrer la session ET envoyer les emails de remerciement
          </button>
        </div>
      </form>
    </article>
  </div>
</template>
