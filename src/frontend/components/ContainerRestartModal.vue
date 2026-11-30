<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { LoaderCircle } from 'lucide-vue-next'
import { getStatusErrorMessage } from '../api'

const props = defineProps<{ instanceId: string }>()
const emit = defineEmits<{ (event: 'ready'): void; (event: 'close'): void }>()
const error = ref('')
let timer: number | undefined
let request: AbortController | undefined
let disposed = false

const waitForRestart = () => {
  error.value = ''
  const deadline = Date.now() + 120_000
  const poll = async () => {
    request = new AbortController()
    const timeout = window.setTimeout(() => request?.abort(), 4_000)
    try {
      const response = await fetch('/api/admin/container', { cache: 'no-store', signal: request.signal })
      if (disposed) return
      if (response.ok) {
        const server = await response.json() as { instanceId: string }
        if (!disposed && server.instanceId && server.instanceId !== props.instanceId) {
          emit('ready')
          return
        }
      } else if (response.status === 401) {
        emit('ready')
        return
      }
    } catch {
      // Network and proxy errors are expected while the container is restarting.
    } finally {
      window.clearTimeout(timeout)
    }
    if (disposed) return
    if (Date.now() >= deadline) {
      error.value = getStatusErrorMessage(504, '4GMs n’est pas encore revenu. Vérifie l’état du conteneur dans Docker.')
      return
    }
    timer = window.setTimeout(poll, 1_500)
  }
  void poll()
}
onMounted(waitForRestart)
onUnmounted(() => {
  disposed = true
  window.clearTimeout(timer)
  request?.abort()
})
</script>

<template>
  <div class="modal-backdrop">
    <section class="modal-card container-restart-modal" role="dialog" aria-modal="true" aria-labelledby="container-restart-title">
      <h2 id="container-restart-title">Redémarrage de 4GMs</h2>
      <p v-if="!error" class="recording-progress-content" role="status">
        <LoaderCircle class="spinning" :size="22" aria-hidden="true" />
        Patiente, la page s’actualisera quand le conteneur sera relancé.
      </p>
      <template v-else>
        <p role="alert">{{ error }}</p>
        <div class="admin-account-modal-actions">
          <button class="button button-secondary" type="button" @click="emit('close')">Fermer</button>
          <button class="button button-primary" type="button" @click="waitForRestart">Vérifier à nouveau</button>
        </div>
      </template>
    </section>
  </div>
</template>
