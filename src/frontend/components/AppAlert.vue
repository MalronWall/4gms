<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { X } from 'lucide-vue-next'
import { isServiceCommunicationMessage } from '../alerts'

const props = withDefaults(defineProps<{
  type?: 'error' | 'success' | 'warning'
  message?: string
  compact?: boolean
  persistent?: boolean
  autoDismiss?: boolean
}>(), {
  type: 'warning',
  message: '',
  compact: false,
  persistent: true,
  autoDismiss: true
})

const dismissed = ref(false)
let dismissTimer: number | null = null

// Automatically remove ordinary alerts after five seconds while allowing explicit progress alerts to remain visible.
const scheduleDismiss = () => {
  if (dismissTimer !== null) window.clearTimeout(dismissTimer)
  dismissTimer = null
  if (!props.autoDismiss) return
  dismissTimer = window.setTimeout(() => {
    dismissed.value = true
    dismissTimer = null
  }, 5_000)
}

// Show a new message even if the previous alert was dismissed manually.
watch([() => props.message, () => props.autoDismiss], () => {
  dismissed.value = false
  scheduleDismiss()
})

onMounted(scheduleDismiss)
onUnmounted(() => {
  if (dismissTimer !== null) window.clearTimeout(dismissTimer)
})

// Keep service communication failures unique because the application shell already displays them globally.
const shouldRender = computed(() => (
  !dismissed.value && (!props.message || !isServiceCommunicationMessage(props.message))
))

// Hide a persistent alert locally without mutating the parent state that produced it.
const dismiss = () => {
  if (dismissTimer !== null) window.clearTimeout(dismissTimer)
  dismissTimer = null
  dismissed.value = true
}
</script>

<template>
  <Teleport v-if="shouldRender" to="#global-alert-layer">
    <div
      class="alert"
      :class="[`alert-${type}`, { 'compact-alert': compact, 'alert-dismissible': persistent }]"
      role="alert"
    >
      <span v-if="message">{{ message }}</span>
      <slot v-else />
      <button
        v-if="persistent"
        class="alert-close"
        type="button"
        aria-label="Fermer l’alerte"
        @click="dismiss"
      >
        <X :size="20" aria-hidden="true" />
      </button>
    </div>
  </Teleport>
</template>
