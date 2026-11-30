<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { apiRequest, getApiErrorMessage } from '../api'
import AppAlert from './AppAlert.vue'

interface PlanningSyncRun {
  id: number
  locationLabel: string
  scope: 'today' | 'all'
  trigger: 'manual' | 'automatic' | 'startup'
  status: 'running' | 'ok' | 'error'
  startedAt: string
  finishedAt: string | null
  itemCount: number | null
  errorMessage: string | null
}

const entries = ref<PlanningSyncRun[]>([])
const status = ref('')
const page = ref(1)
const totalPages = ref(1)
const loading = ref(false)
const error = ref('')
let sequence = 0
let timer: number | undefined

const statuses = [{ value: '', label: 'Toutes' }, { value: 'ok', label: 'OK' }, { value: 'error', label: 'Error' }]
const triggers = { manual: 'Manuelle', automatic: 'Automatique', startup: 'Démarrage' }
const labels = { running: 'En cours', ok: 'OK', error: 'Error' }
const dateFormat = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'medium' })

const load = async () => {
  const requestId = ++sequence
  loading.value = true
  try {
    const query = new URLSearchParams({ page: String(page.value), status: status.value })
    const result = await apiRequest<{ entries: PlanningSyncRun[]; page: number; totalPages: number }>('/api/admin/planning-sync/history?' + query)
    if (requestId !== sequence) return
    entries.value = result.entries
    page.value = result.page
    totalPages.value = result.totalPages
    error.value = ''
  } catch (caughtError) {
    if (requestId === sequence) error.value = getApiErrorMessage(caughtError, 'Impossible de charger les synchronisations')
  } finally {
    if (requestId === sequence) loading.value = false
  }
}
const filterStatus = (value: string) => {
  status.value = value
  page.value = 1
  void load()
}
const changePage = (step: number) => {
  page.value += step
  void load()
}
const handleRealtime = (event: Event) => {
  const type = (event as CustomEvent<{ type?: string }>).detail?.type
  if (type === 'planning-sync-state' || type === 'planning-updated') void load()
}
onMounted(() => {
  window.addEventListener('4gms-realtime', handleRealtime)
  timer = window.setInterval(() => {
    if (!loading.value && document.visibilityState === 'visible') void load()
  }, 30_000)
  void load()
})
onUnmounted(() => {
  sequence += 1
  window.removeEventListener('4gms-realtime', handleRealtime)
  window.clearInterval(timer)
})
</script>

<template>
  <article class="panel admin-notification-history-panel">
    <div class="panel-heading">
      <h2>Synchronisations du planning</h2>
      <button class="button button-secondary button-small" type="button" :disabled="loading" @click="load">Actualiser</button>
    </div>
    <AppAlert v-if="error" type="error" :message="error" />
    <div class="log-filters" aria-label="Statut de la synchronisation">
      <button
        v-for="filter in statuses"
        :key="filter.value"
        class="button button-small"
        :class="status === filter.value ? 'button-primary' : 'button-secondary'"
        type="button"
        :aria-pressed="status === filter.value"
        @click="filterStatus(filter.value)"
      >{{ filter.label }}</button>
    </div>
    <p v-if="!entries.length" class="muted">{{ loading ? 'Chargement…' : 'Aucune synchronisation trouvée.' }}</p>
    <div v-else class="admin-notification-history-list" :aria-busy="loading">
      <article v-for="entry in entries" :key="entry.id" class="admin-notification-history-entry">
        <div class="admin-notification-history-entry-head">
          <strong>{{ entry.locationLabel }} · {{ entry.scope === 'today' ? 'Journée' : 'Cache complet' }}</strong>
          <span class="status-pill" :class="entry.status === 'error' ? 'danger' : entry.status === 'ok' ? 'success' : 'warning'">
            {{ labels[entry.status] }}
          </span>
        </div>
        <p class="muted compact">{{ dateFormat.format(new Date(entry.startedAt)) }} · {{ triggers[entry.trigger] }}</p>
        <p v-if="entry.itemCount !== null">{{ entry.itemCount }} créneau(s) actualisé(s)</p>
        <p v-if="entry.errorMessage" class="admin-notification-history-error">
          <strong>Détail de l’erreur</strong>
          <span>{{ entry.errorMessage }}</span>
        </p>
      </article>
    </div>
    <div v-if="totalPages > 1" class="log-pagination">
      <button type="button" class="button button-secondary button-small" :disabled="page === 1 || loading" @click="changePage(-1)">Précédent</button>
      <span>Page {{ page }} / {{ totalPages }}</span>
      <button type="button" class="button button-secondary button-small" :disabled="page >= totalPages || loading" @click="changePage(1)">Suivant</button>
    </div>
  </article>
</template>
