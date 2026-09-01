<script setup lang="ts">
import { ref } from 'vue'
import { Send } from 'lucide-vue-next'
import { apiRequest, getApiErrorMessage, getValidationErrorMessage } from '../api'
import AppAlert from '../components/AppAlert.vue'

const title = ref('')
const message = ref('')
const sending = ref(false)
const success = ref('')
const error = ref('')

// Submit one bug report, feature request or development suggestion.
const submitFeedback = async () => {
  const content = message.value.trim()
  if (!content) {
    error.value = getValidationErrorMessage('Écris ton retour avant de l’envoyer.')
    return
  }

  sending.value = true
  success.value = ''
  error.value = ''

  try {
    await apiRequest('/api/feedback', {
      method: 'POST',
      body: JSON.stringify({ title: title.value.trim(), message: content })
    })
    title.value = ''
    message.value = ''
    success.value = 'Retour envoyé. Merci !'
  } catch (caughtError) {
    error.value = getApiErrorMessage(caughtError, 'Impossible d’envoyer le retour')
  } finally {
    sending.value = false
  }
}
</script>

<template>
  <section class="page-section feedback-page">
    <header class="page-heading">
      <div>
        <p class="eyebrow">Aider 4GMs</p>
        <h1>Retours</h1>
      </div>
    </header>

    <article class="panel feedback-submit-panel">
      <div>
        <h2>Un bug, une idée ou un conseil ?</h2>
        <p class="muted">Décris simplement ce que tu as constaté ou ce que tu aimerais voir évoluer.</p>
      </div>

      <AppAlert v-if="error" type="error" :message="error" />
      <AppAlert v-if="success" type="success" :message="success" />

      <form class="stack" @submit.prevent="submitFeedback">
        <label class="field">
          <span>Titre <small class="muted">(optionnel)</small></span>
          <input v-model="title" type="text" maxlength="160" placeholder="Ex. Amélioration du planning">
        </label>
        <label class="field">
          <span>Ton retour</span>
          <textarea v-model="message" rows="10" maxlength="5000" placeholder="Explique ton problème, ton idée ou ta suggestion…" required></textarea>
        </label>
        <div class="feedback-submit-actions">
          <button class="button button-primary" type="submit" :disabled="sending || !message.trim()">
            <Send :size="17" />
            {{ sending ? 'Envoi…' : 'Envoyer' }}
          </button>
        </div>
      </form>
    </article>
  </section>
</template>
