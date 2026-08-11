<script setup lang="ts">
import { ref } from 'vue'
import { apiRequest } from '../api'
import PasswordField from '../components/PasswordField.vue'
import type { User } from '../types'

const emit = defineEmits<{
  loggedIn: [user: User]
  register: []
}>()

const email = ref('')
const password = ref('')
const loading = ref(false)
const error = ref('')

// Authenticate a local 4GMs account.
const submit = async () => {
  error.value = ''
  loading.value = true

  try {
    const response = await apiRequest<{ user: User }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: email.value, password: password.value })
    })
    emit('loggedIn', response.user)
  } catch (caughtError) {
    error.value = caughtError instanceof Error ? caughtError.message : 'Connexion impossible'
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
      <p class="eyebrow">Planning Game Master</p>
      <h1>Connexion</h1>
      <p class="muted">Retrouve tes créneaux 4escape dans une vue pensée pour mobile.</p>

      <form class="stack" @submit.prevent="submit">
        <label class="field">
          <span>Email</span>
          <input v-model.trim="email" type="email" autocomplete="email" required>
        </label>

        <PasswordField
          id="login-password"
          v-model="password"
          label="Mot de passe"
          autocomplete="current-password"
          required
        />

        <p v-if="error" class="alert alert-error">{{ error }}</p>

        <button class="button button-primary button-block" :disabled="loading">
          {{ loading ? 'Connexion…' : 'Se connecter' }}
        </button>
      </form>

      <button class="button button-ghost button-block" type="button" @click="emit('register')">
        Créer un compte
      </button>
    </section>
  </main>
</template>
