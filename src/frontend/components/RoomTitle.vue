<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{ name: string }>()

const roomNameParts = computed(() => {
  const characters = Array.from(props.name)
  if (characters.length <= 3) return { start: props.name, end: '' }
  return {
    start: characters.slice(0, -3).join(''),
    end: characters.slice(-3).join('')
  }
})
</script>

<template>
  <span class="planning-room-title">
    <span class="planning-room-title-start">{{ roomNameParts.start }}</span>
    <span v-if="roomNameParts.end" class="planning-room-title-end">{{ roomNameParts.end }}</span>
  </span>
</template>
