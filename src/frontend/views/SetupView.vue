<script setup lang="ts">
import { ref } from 'vue'
import { apiRequest, getApiErrorMessage, getValidationErrorMessage } from '../api'
import AppAlert from '../components/AppAlert.vue'
import PasswordField from '../components/PasswordField.vue'
import type { User } from '../types'

const emit = defineEmits<{
  completed: [user: User]
}>()

const email = ref('')
const password = ref('')
const passwordConfirmation = ref('')
const loading = ref(false)
const error = ref('')

// Create the very first local account as administrator.
const submit = async () => {
  error.value = ''

  if (password.value !== passwordConfirmation.value) {
    error.value = getValidationErrorMessage('Les deux mots de passe ne correspondent pas')
    return
  }

  loading.value = true

  try {
    const response = await apiRequest<{ user: User }>('/api/setup', {
      method: 'POST',
      body: JSON.stringify({
        email: email.value,
        password: password.value
      })
    })

    emit('completed', response.user)
  } catch (caughtError) {
    error.value = getApiErrorMessage(caughtError, 'Impossible de créer le compte administrateur')
  } finally {
    loading.value = false
  }
}
</script>

<template>
  <main class="auth-page">
    <section class="auth-card">
      <img class="brand-logo brand-logo-auth brand-logo-dark" src="/logo.svg" alt="4GMs">
      <img class="brand-logo brand-logo-auth brand-logo-light" src="/logo-light.svg" alt="4GMs">
      <p class="eyebrow">Configuration initiale</p>
      <h1>Crée ton compte administrateur</h1>
      <p class="muted">Aucun code n’est nécessaire pour le tout premier compte : il devient automatiquement administrateur.</p>

      <form class="stack" @submit.prevent="submit">
        <label class="field">
          <span>Email</span>
          <input v-model.trim="email" type="email" autocomplete="email" required>
        </label>

        <PasswordField
          id="setup-password"
          v-model="password"
          label="Mot de passe"
          autocomplete="new-password"
          :minlength="10"
          hint="10 caractères minimum."
          required
        />

        <PasswordField
          id="setup-password-confirmation"
          v-model="passwordConfirmation"
          label="Confirmer le mot de passe"
          autocomplete="new-password"
          :minlength="10"
          required
        />

        <AppAlert v-if="error" type="error" :message="error" />

        <button class="button button-primary button-block" :disabled="loading">
          {{ loading ? 'Création…' : 'Créer 4GMs' }}
        </button>
      </form>
    </section>
  </main>
</template>
