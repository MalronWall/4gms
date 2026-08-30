<script setup lang="ts">
import { ref } from 'vue'
import { apiRequest, getApiErrorMessage, getValidationErrorMessage } from '../api'
import AppAlert from '../components/AppAlert.vue'
import PasswordField from '../components/PasswordField.vue'
import RegistrationCodeField from '../components/RegistrationCodeField.vue'
import type { User } from '../types'

const emit = defineEmits<{
  registered: [user: User]
  login: []
}>()

const email = ref('')
const password = ref('')
const passwordConfirmation = ref('')
const registrationCode = ref('')
const loading = ref(false)
const error = ref('')

// Register a normal user with the administrator-provided invitation code.
const submit = async () => {
  error.value = ''

  if (password.value !== passwordConfirmation.value) {
    error.value = getValidationErrorMessage('Les deux mots de passe ne correspondent pas')
    return
  }

  loading.value = true

  try {
    const response = await apiRequest<{ user: User }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        email: email.value,
        password: password.value,
        registrationCode: registrationCode.value
      })
    })
    emit('registered', response.user)
  } catch (caughtError) {
    error.value = getApiErrorMessage(caughtError, 'Inscription impossible')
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
      <p class="eyebrow">Nouveau compte</p>
      <h1>Créer un compte</h1>

      <form class="stack" @submit.prevent="submit">
        <label class="field">
          <span>Email</span>
          <input v-model.trim="email" type="email" autocomplete="email" required>
        </label>

        <PasswordField
          id="register-password"
          v-model="password"
          label="Mot de passe"
          autocomplete="new-password"
          :minlength="10"
          hint="10 caractères minimum."
          required
        />

        <PasswordField
          id="register-password-confirmation"
          v-model="passwordConfirmation"
          label="Confirmer le mot de passe"
          autocomplete="new-password"
          :minlength="10"
          required
        />

        <RegistrationCodeField
          id="registration-code"
          v-model="registrationCode"
          label="Code d’inscription"
          hint="Ce code correspond à un escape précis et l’ajoute directement à ton compte."
          required
        />

        <AppAlert v-if="error" type="error" :message="error" />

        <button class="button button-primary button-block" :disabled="loading">
          {{ loading ? 'Création…' : 'Créer mon compte' }}
        </button>
      </form>

      <button class="button button-ghost button-block" type="button" @click="emit('login')">
        Retour à la connexion
      </button>
    </section>
  </main>
</template>
