<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { apiRequest, getApiErrorMessage } from '../api'
import AppAlert from '../components/AppAlert.vue'
import PasswordField from '../components/PasswordField.vue'
import { getPwaInstallState, promptPwaInstall, setPwaInstallPromptCaptureEnabled, type PwaInstallState } from '../pwa'
import type { User } from '../types'
import { APP_ROUTE_CHANGED_EVENT, navigateTo } from '../navigation'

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
const passwordConfirmation = ref('')
const initialLoginUrl = new URL(window.location.href)
const resetToken = ref(initialLoginUrl.searchParams.get('passwordResetToken') || '')
const mode = ref<'login' | 'forgot' | 'reset'>(resetToken.value
  ? 'reset'
  : initialLoginUrl.searchParams.get('forgotPassword') === '1'
    ? 'forgot'
    : 'login')
const loading = ref(false)
const error = ref(props.initialError)
const success = ref('')
const pwaInstallState = ref<PwaInstallState>(getPwaInstallState())
const installingPwa = ref(false)
const installMessage = ref('')
const title = computed(() => mode.value === 'forgot'
  ? 'Mot de passe oublié'
  : mode.value === 'reset'
    ? 'Nouveau mot de passe'
    : 'Connexion')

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

// Send a non-enumerating recovery request for the entered local account email.
const requestPasswordReset = async () => {
  error.value = ''
  success.value = ''
  loading.value = true

  try {
    const response = await apiRequest<{ message: string }>('/api/auth/password-reset/request', {
      method: 'POST',
      headers: { Prefer: 'respond-async' },
      body: JSON.stringify({ email: email.value })
    })
    success.value = response.message
  } catch (caughtError) {
    error.value = getApiErrorMessage(caughtError, 'Impossible d’envoyer l’email de réinitialisation')
  } finally {
    loading.value = false
  }
}

// Consume the single-use email token and return to login after choosing a valid password.
const confirmPasswordReset = async () => {
  error.value = ''
  success.value = ''

  if (password.value !== passwordConfirmation.value) {
    error.value = 'Les deux mots de passe ne correspondent pas.'
    return
  }

  loading.value = true
  try {
    const response = await apiRequest<{ message: string }>('/api/auth/password-reset/confirm', {
      method: 'POST',
      body: JSON.stringify({ token: resetToken.value, password: password.value })
    })
    password.value = ''
    passwordConfirmation.value = ''
    mode.value = 'login'
    navigateTo('/login', { replace: true })
    success.value = response.message
  } catch (caughtError) {
    error.value = getApiErrorMessage(caughtError, 'Impossible de modifier le mot de passe')
  } finally {
    loading.value = false
  }
}

const showForgotPassword = () => {
  mode.value = 'forgot'
  error.value = ''
  success.value = ''
  navigateTo('/login?forgotPassword=1')
}

const showLogin = () => {
  mode.value = 'login'
  error.value = ''
  success.value = ''
  password.value = ''
  passwordConfirmation.value = ''
  navigateTo('/login', { replace: true })
}

// Restore login, recovery request and token forms through browser back/forward navigation.
const syncLoginModeFromRoute = () => {
  const url = new URL(window.location.href)
  resetToken.value = url.searchParams.get('passwordResetToken') || ''
  mode.value = resetToken.value
    ? 'reset'
    : url.searchParams.get('forgotPassword') === '1'
      ? 'forgot'
      : 'login'
  error.value = ''
  success.value = ''
}

onMounted(() => {
  setPwaInstallPromptCaptureEnabled(true)
  window.addEventListener('4gms-pwa-install-state-changed', refreshPwaInstallState)
  window.addEventListener(APP_ROUTE_CHANGED_EVENT, syncLoginModeFromRoute)
  refreshPwaInstallState()
})

onUnmounted(() => {
  setPwaInstallPromptCaptureEnabled(false)
  window.removeEventListener('4gms-pwa-install-state-changed', refreshPwaInstallState)
  window.removeEventListener(APP_ROUTE_CHANGED_EVENT, syncLoginModeFromRoute)
})
</script>

<template>
  <main class="auth-page">
    <section class="auth-card">
      <img class="brand-logo brand-logo-auth brand-logo-dark" src="/logo.svg" alt="4GMs">
      <img class="brand-logo brand-logo-auth brand-logo-light" src="/logo-light.svg" alt="4GMs">
      <p class="eyebrow">Planning Game Master</p>
      <h1>{{ title }}</h1>
      <p v-if="mode === 'login'" class="muted">Retrouve tes créneaux 4escape dans une vue pensée pour mobile.</p>
      <p v-else-if="mode === 'forgot'" class="muted">Saisis l’adresse email de ton compte pour recevoir un lien à usage unique.</p>
      <p v-else class="muted">Choisis un nouveau mot de passe d’au moins 10 caractères.</p>

      <aside v-if="mode === 'login' && pwaInstallState !== 'installed'" class="pwa-install-proposal" aria-labelledby="pwa-install-title">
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

      <form v-if="mode === 'login'" class="stack" @submit.prevent="submit">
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
        <AppAlert v-if="success" type="success" :message="success" />

        <button class="button button-primary button-block" :disabled="loading">
          {{ loading ? 'Connexion…' : 'Se connecter' }}
        </button>
      </form>

      <form v-else-if="mode === 'forgot'" class="stack" @submit.prevent="requestPasswordReset">
        <label class="field">
          <span>Email</span>
          <input v-model.trim="email" type="email" autocomplete="email" required>
        </label>
        <AppAlert v-if="error" type="error" :message="error" />
        <AppAlert v-if="success" type="success" :message="success" />
        <button class="button button-primary button-block" :disabled="loading">
          {{ loading ? 'Envoi…' : 'Envoyer le lien' }}
        </button>
      </form>

      <form v-else class="stack" @submit.prevent="confirmPasswordReset">
        <PasswordField
          id="reset-password"
          v-model="password"
          label="Nouveau mot de passe"
          autocomplete="new-password"
          :minlength="10"
          required
        />
        <PasswordField
          id="reset-password-confirmation"
          v-model="passwordConfirmation"
          label="Confirmer le mot de passe"
          autocomplete="new-password"
          :minlength="10"
          required
        />
        <AppAlert v-if="error" type="error" :message="error" />
        <button class="button button-primary button-block" :disabled="loading">
          {{ loading ? 'Modification…' : 'Modifier le mot de passe' }}
        </button>
      </form>

      <button v-if="mode === 'login'" class="button button-ghost button-block" type="button" @click="showForgotPassword">
        Mot de passe oublié ?
      </button>
      <button v-if="mode === 'login'" class="button button-ghost button-block" type="button" @click="emit('register')">
        Créer un compte
      </button>
      <button v-else class="button button-ghost button-block" type="button" @click="showLogin">
        Retour à la connexion
      </button>
    </section>
  </main>
</template>
