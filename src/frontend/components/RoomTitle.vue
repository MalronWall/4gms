<script setup lang="ts">
defineProps<{ name: string }>()
</script>

<template>
  <span class="planning-room-title">{{ name }}</span>
</template>
