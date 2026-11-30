import { nextTick, ref } from 'vue'
import { apiRequest, getStatusErrorMessage } from './api'

type TaskKind = 'planning-today' | 'planning-all' | 'maintenance' | 'booking-session' | 'email-test' | 'password-reset-email'

interface BackgroundTask {
  id: number
  kind: TaskKind
  locationId: number | null
  status: 'queued' | 'running' | 'finished'
  result: { type: 'success' | 'warning' | 'error'; message: string; status?: number; developerMessage?: string } | null
}

export const pendingBackgroundTasks = ref<BackgroundTask[]>([])
export const backgroundTaskNotices = ref<Array<{ id: number; type: 'success' | 'warning' | 'error'; message: string }>>([])
export const backgroundTaskLabels: Record<TaskKind, string> = {
  'planning-today': 'Actualisation du planning de la journée',
  'planning-all': 'Actualisation du planning complet',
  maintenance: 'Actualisation en cours',
  'booking-session': 'Enregistrement en cours',
  'email-test': 'Envoi de l’email de test',
  'password-reset-email': 'Envoi de l’email de réinitialisation'
}

let generation = 0
let active = false
let loading = false
let reloadRequested = false
const notifiedIds = new Set<number>()

export const resetBackgroundTasks = (signedIn: boolean) => {
  generation += 1
  active = signedIn
  loading = false
  reloadRequested = false
  notifiedIds.clear()
  pendingBackgroundTasks.value = []
  backgroundTaskNotices.value = []
  if (signedIn) void loadBackgroundTasks()
}

export const submitBackgroundTask = async (path: string, options: RequestInit = {}) => {
  const requestedGeneration = generation
  const headers = new Headers(options.headers)
  headers.set('Prefer', 'respond-async')
  const { task } = await apiRequest<{ task: BackgroundTask }>(path, { ...options, method: 'POST', headers })
  if (generation !== requestedGeneration || notifiedIds.has(task.id)) return

  if (!pendingBackgroundTasks.value.some(candidate => candidate.id === task.id)) {
    pendingBackgroundTasks.value = [...pendingBackgroundTasks.value, task]
  }
  void loadBackgroundTasks()
}

export const loadBackgroundTasks = async () => {
  if (!active || document.visibilityState === 'hidden') return
  if (loading) {
    reloadRequested = true
    return
  }
  const requestedGeneration = generation
  const pendingAtStart = new Set(pendingBackgroundTasks.value.map(task => task.id))
  loading = true
  try {
    const { tasks } = await apiRequest<{ tasks: BackgroundTask[] }>('/api/background-tasks')
    if (generation !== requestedGeneration) return

    const returnedIds = new Set(tasks.map(task => task.id))
    const addedWhileLoading = pendingBackgroundTasks.value.filter(task => !pendingAtStart.has(task.id) && !returnedIds.has(task.id))
    pendingBackgroundTasks.value = [...tasks.filter(task => task.status !== 'finished'), ...addedWhileLoading]

    const finishedIds: number[] = []
    for (const task of tasks) {
      if (!task.result) continue
      finishedIds.push(task.id)
      if (notifiedIds.has(task.id)) continue

      notifiedIds.add(task.id)
      const { type, message, status, developerMessage } = task.result
      const notice = { id: task.id, type, message: status ? getStatusErrorMessage(status, message, developerMessage) : message }
      backgroundTaskNotices.value = [...backgroundTaskNotices.value.slice(-7), notice]
      window.dispatchEvent(new CustomEvent('4gms-background-task-finished', { detail: task }))
    }
    if (finishedIds.length) {
      await nextTick()
      if (generation !== requestedGeneration || document.visibilityState !== 'visible') return
      await apiRequest('/api/background-tasks/seen', { method: 'POST', body: JSON.stringify({ ids: finishedIds }) })
    }
  } catch {
    // Reconnect and visible polling will recover the job and its result.
  } finally {
    if (generation === requestedGeneration) {
      loading = false
      if (reloadRequested) {
        reloadRequested = false
        void loadBackgroundTasks()
      }
    }
  }
}
