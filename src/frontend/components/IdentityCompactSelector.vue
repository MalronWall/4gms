<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { filterGmMembers } from '../fullPlanning'
import type { GmMember } from '../types'

const props = withDefaults(defineProps<{
  members: GmMember[]
  selectedId: string
  selectedName: string
  saving: boolean
  forceOpen?: boolean
}>(), {
  forceOpen: false
})

const emit = defineEmits<{
  select: [externalId: string]
}>()

const root = ref<HTMLElement | null>(null)
const input = ref<HTMLInputElement | null>(null)
const open = ref(props.forceOpen)
const query = ref('')
const filteredMembers = computed(() => filterGmMembers(props.members, query.value))

// Focus the searchable dropdown immediately after the compact identity button is clicked.
const focusSearch = async () => {
  await nextTick()
  input.value?.focus()
}

const openSelector = () => {
  query.value = ''
  open.value = true
  void focusSearch()
}

const closeSelector = () => {
  if (props.forceOpen || !props.selectedId || props.saving) return
  open.value = false
  query.value = ''
}

// Persist immediately when a Game Master is chosen; there is deliberately no validation button.
const selectMember = (member: GmMember) => {
  if (props.saving) return
  query.value = member.name
  emit('select', member.externalId)
  if (!props.forceOpen) open.value = false
}

const handleKeydown = (event: KeyboardEvent) => {
  if (event.key === 'Escape') {
    closeSelector()
    return
  }

  if (event.key === 'Enter' && filteredMembers.value.length === 1) {
    event.preventDefault()
    selectMember(filteredMembers.value[0]!)
  }
}

const handleDocumentPointerDown = (event: PointerEvent) => {
  if (!open.value || props.forceOpen || !props.selectedId) return
  if (root.value?.contains(event.target as Node)) return
  closeSelector()
}

watch(() => props.forceOpen, forceOpen => {
  if (forceOpen) {
    open.value = true
    void focusSearch()
  }
})

onMounted(() => document.addEventListener('pointerdown', handleDocumentPointerDown, true))
onUnmounted(() => document.removeEventListener('pointerdown', handleDocumentPointerDown, true))
</script>

<template>
  <div ref="root" class="identity-compact-selector" :class="{ open }">
    <button v-if="!open" class="identity-compact" type="button" title="Changer de Game Master" @click="openSelector">
      <span>GM</span>
      <strong>{{ selectedName }}</strong>
      <small>Changer</small>
    </button>

    <div v-else class="identity-compact-editor">
      <input
        ref="input"
        v-model="query"
        type="search"
        role="combobox"
        aria-autocomplete="list"
        autocomplete="off"
        spellcheck="false"
        :placeholder="selectedName || 'Rechercher un Game Master'"
        :disabled="saving"
        aria-label="Rechercher un Game Master"
        aria-expanded="true"
        aria-controls="identity-gm-options"
        @keydown="handleKeydown"
      >
      <div id="identity-gm-options" class="identity-compact-options" role="listbox">
        <button
          v-for="gm in filteredMembers"
          :key="gm.externalId"
          type="button"
          role="option"
          :aria-selected="gm.externalId === selectedId"
          :disabled="saving"
          @click="selectMember(gm)"
        >
          <span>{{ gm.name }}</span>
          <small v-if="gm.externalId === selectedId">Actuel</small>
        </button>
        <p v-if="filteredMembers.length === 0" class="identity-compact-empty">Aucun Game Master trouvé.</p>
      </div>
      <small v-if="saving" class="identity-compact-saving">Enregistrement…</small>
    </div>
  </div>
</template>
