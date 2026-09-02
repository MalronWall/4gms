<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { apiRequest, getApiErrorMessage, getValidationErrorMessage } from '../api'
import AppAlert from '../components/AppAlert.vue'
import PasswordField from '../components/PasswordField.vue'
import RegistrationCodeField from '../components/RegistrationCodeField.vue'
import { isMobileOrTablet } from '../invitation'
import { getPwaInstallState, promptPwaInstall, setPwaInstallPromptCaptureEnabled, type PwaInstallState } from '../pwa'
import type { User } from '../types'

const props = withDefaults(defineProps<{
  initialRegistrationCode?: string
  invitation?: boolean
}>(), {
  initialRegistrationCode: '',
  invitation: false
})

const emit = defineEmits<{
  registered: [user: User]
  login: []
}>()

const email = ref('')
const password = ref('')
const passwordConfirmation = ref('')
const registrationCode = ref(props.initialRegistrationCode)
const loading = ref(false)
const error = ref('')
const pwaInstallState = ref<PwaInstallState>(getPwaInstallState())
const installingPwa = ref(false)
const installMessage = ref('')
const showInvitationInstall = computed(() => props.invitation && isMobileOrTablet(navigator.userAgent, navigator.maxTouchPoints))

// Keep the code restored from the invitation route even when App resolves it after mount.
watch(() => props.initialRegistrationCode, value => {
  if (value) registrationCode.value = value
})

const refreshPwaInstallState = () => {
  pwaInstallState.value = getPwaInstallState()
  if (pwaInstallState.value === 'installed') installMessage.value = ''
}

// Ask for installation before registration while the invitation remains persisted locally.
const installPwa = async () => {
  installingPwa.value = true
  installMessage.value = ''

  try {
    const installed = await promptPwaInstall()
    refreshPwaInstallState()
    if (!installed && pwaInstallState.value !== 'installed') {
      installMessage.value = 'Installation annulée. Le lien d’invitation reste mémorisé sur cet appareil.'
    }
  } catch {
    installMessage.value = 'Utilise le menu du navigateur pour installer 4GMs. Le code restera mémorisé.'
    refreshPwaInstallState()
  } finally {
    installingPwa.value = false
  }
}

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

onMounted(() => {
  if (!showInvitationInstall.value) return
  setPwaInstallPromptCaptureEnabled(true)
  window.addEventListener('4gms-pwa-install-state-changed', refreshPwaInstallState)
  refreshPwaInstallState()
})

onUnmounted(() => {
  if (!showInvitationInstall.value) return
  setPwaInstallPromptCaptureEnabled(false)
  window.removeEventListener('4gms-pwa-install-state-changed', refreshPwaInstallState)
})
</script>

<template>
  <main class="auth-page">
    <section class="auth-card">
      <img class="brand-logo brand-logo-auth brand-logo-dark" src="/logo.svg" alt="4GMs">
      <img class="brand-logo brand-logo-auth brand-logo-light" src="/logo-light.svg" alt="4GMs">
      <p class="eyebrow">Nouveau compte</p>
      <h1>{{ invitation ? 'Invitation 4GMs' : 'Créer un compte' }}</h1>

      <aside v-if="showInvitationInstall && pwaInstallState !== 'installed'" class="pwa-install-proposal" aria-labelledby="invite-install-title">
        <div>
          <strong id="invite-install-title">Installer 4GMs en priorité</strong>
          <p>Le code de cette invitation est mémorisé. Après installation, ouvre 4GMs depuis ton écran d’accueil pour poursuivre sans le ressaisir.</p>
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
          Sur iPhone ou iPad : ouvre Partager puis choisis « Sur l’écran d’accueil ». Le code restera disponible dans l’application installée.
        </p>
        <p v-else class="pwa-install-help">
          Utilise « Installer l’application » ou « Ajouter à l’écran d’accueil » dans le menu du navigateur.
        </p>
        <AppAlert v-if="installMessage" type="warning" :message="installMessage" />
      </aside>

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
