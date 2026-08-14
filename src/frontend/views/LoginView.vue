<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { apiRequest, getApiErrorMessage } from '../api'
import AppAlert from '../components/AppAlert.vue'
import PasswordField from '../components/PasswordField.vue'
import { getPwaInstallState, promptPwaInstall, setPwaInstallPromptCaptureEnabled, type PwaInstallState } from '../pwa'
import type { User } from '../types'

const props = withDefaults(defineProps<{
  initialError?: string
}>(), {
  initialError: ''
})

const emit = defineEmits<{
  loggedIn: [user: User]
  register: []
}>()

const email = ref('')
const password = ref('')
const loading = ref(false)
const error = ref(props.initialError)
const pwaInstallState = ref<PwaInstallState>(getPwaInstallState())
const installingPwa = ref(false)
const installMessage = ref('')

// Refresh the login installation proposal after browser installability changes.
const refreshPwaInstallState = () => {
  pwaInstallState.value = getPwaInstallState()

  if (pwaInstallState.value === 'installed') {
    installMessage.value = ''
  }
}

// Ask the browser to install the PWA when a native install prompt is available.
const installPwa = async () => {
  installingPwa.value = true
  installMessage.value = ''

  try {
    const installed = await promptPwaInstall()
    refreshPwaInstallState()

    if (!installed && pwaInstallState.value !== 'installed') {
      installMessage.value = 'Installation annulée. Le navigateur pourra reproposer l’installation plus tard.'
    }
  } catch {
    installMessage.value = 'Le navigateur n’a pas pu ouvrir l’installation. Utilise son menu pour installer 4GMs.'
    refreshPwaInstallState()
  } finally {
    installingPwa.value = false
  }
}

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
    error.value = getApiErrorMessage(caughtError, 'Connexion impossible')
  } finally {
    loading.value = false
  }
}

onMounted(() => {
  setPwaInstallPromptCaptureEnabled(true)
  window.addEventListener('4gms-pwa-install-state-changed', refreshPwaInstallState)
  refreshPwaInstallState()
})

onUnmounted(() => {
  setPwaInstallPromptCaptureEnabled(false)
  window.removeEventListener('4gms-pwa-install-state-changed', refreshPwaInstallState)
})
</script>

<template>
  <main class="auth-page">
    <section class="auth-card">
      <img class="brand-logo brand-logo-auth brand-logo-dark" src="/logo.svg" alt="4GMs">
      <img class="brand-logo brand-logo-auth brand-logo-light" src="/logo-light.svg" alt="4GMs">
      <p class="eyebrow">Planning Game Master</p>
      <h1>Connexion</h1>
      <p class="muted">Retrouve tes créneaux 4escape dans une vue pensée pour mobile.</p>

      <aside v-if="pwaInstallState !== 'installed'" class="pwa-install-proposal" aria-labelledby="pwa-install-title">
        <div>
          <strong id="pwa-install-title">Installer l’application 4GMs</strong>
          <p>Pour bénéficier au mieux de toutes les fonctionnalités, utilise 4GMs comme une application installée sur ton appareil.</p>
        </div>

        <button
          v-if="pwaInstallState === 'prompt'"
          class="button button-primary pwa-install-button"
          type="button"
          :disabled="installingPwa"
          @click="installPwa"
        >
          {{ installingPwa ? 'Installation…' : 'Installer 4GMs' }}
        </button>

        <p v-else-if="pwaInstallState === 'ios'" class="pwa-install-help">
          Sur iPhone ou iPad : ouvre le menu Partager puis choisis « Sur l’écran d’accueil ».
        </p>
        <p v-else class="pwa-install-help">
          Utilise l’option « Installer l’application » ou « Ajouter à l’écran d’accueil » dans le menu de ton navigateur.
        </p>

        <AppAlert v-if="installMessage" type="warning" :message="installMessage" />
      </aside>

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

        <AppAlert v-if="error" type="error" :message="error" />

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
