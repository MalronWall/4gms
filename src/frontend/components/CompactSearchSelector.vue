<script setup lang="ts">
import { X } from 'lucide-vue-next'
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'

export interface CompactSearchOption {
  value: string
  label: string
}

const props = withDefaults(defineProps<{
  options: CompactSearchOption[]
  modelValue: string | string[]
  badge?: string
  placeholder: string
  multiple?: boolean
  emptyText?: string
  disabled?: boolean
  bulkActions?: boolean
  clearable?: boolean
  clearLabel?: string
  changeLabel?: string
  searchPlaceholder?: string
}>(), {
  badge: '⌄',
  multiple: false,
  emptyText: 'Aucun résultat.',
  disabled: false,
  bulkActions: false,
  clearable: false,
  clearLabel: 'Effacer la sélection',
  changeLabel: 'Changer',
  searchPlaceholder: ''
})

const emit = defineEmits<{
  'update:modelValue': [value: string | string[]]
  change: []
}>()

const root = ref<HTMLElement | null>(null)
const input = ref<HTMLInputElement | null>(null)
const open = ref(false)
const query = ref('')

// Normalize every list selector so search remains accent-insensitive throughout the application.
const normalizeSearchText = (value: string) => value
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLocaleLowerCase('fr')
  .trim()

const selectedValues = computed(() => new Set(Array.isArray(props.modelValue) ? props.modelValue : [props.modelValue].filter(Boolean)))
const filteredOptions = computed(() => {
  const normalizedQuery = normalizeSearchText(query.value)
  if (!normalizedQuery) return props.options
  return props.options.filter(option => normalizeSearchText(option.label).includes(normalizedQuery))
})
const selectedLabels = computed(() => props.options
  .filter(option => selectedValues.value.has(option.value))
  .map(option => option.label))
const selectedSummary = computed(() => {
  if (selectedLabels.value.length === 0) return props.placeholder
  if (!props.multiple || selectedLabels.value.length === 1) return selectedLabels.value[0] || props.placeholder
  return `${selectedLabels.value[0]} +${selectedLabels.value.length - 1}`
})
const allSelected = computed(() => props.options.length > 0 && props.options.every(option => selectedValues.value.has(option.value)))
const showClearButton = computed(() => props.clearable && !props.disabled && !open.value && selectedValues.value.size > 0)

// Focus the search immediately after opening so every list is keyboard- and touch-friendly.
const openSelector = async () => {
  if (props.disabled) return
  query.value = ''
  open.value = true
  await nextTick()
  input.value?.focus()
}

const closeSelector = () => {
  open.value = false
  query.value = ''
}

// Select one option or toggle it in multi-select mode while preserving option order.
const selectOption = (option: CompactSearchOption) => {
  if (props.disabled) return

  if (!props.multiple) {
    emit('update:modelValue', option.value)
    emit('change')
    closeSelector()
    return
  }

  const nextValues = new Set(selectedValues.value)
  if (nextValues.has(option.value)) nextValues.delete(option.value)
  else nextValues.add(option.value)
  emit('update:modelValue', props.options.filter(candidate => nextValues.has(candidate.value)).map(candidate => candidate.value))
  emit('change')
}

// Select every currently available option in one action for multi-recipient and similar bulk fields.
const selectAll = () => {
  if (props.disabled || !props.multiple) return
  emit('update:modelValue', props.options.map(option => option.value))
  emit('change')
}

// Clear a multi-selection without closing the dropdown so another subset can be chosen immediately.
const clearAll = () => {
  if (props.disabled || !props.multiple) return
  emit('update:modelValue', [])
  emit('change')
}

// Reset one optional selector from its compact field without opening the option list.
const clearSelection = () => {
  if (props.disabled || !props.clearable) return
  emit('update:modelValue', props.multiple ? [] : '')
  emit('change')
  query.value = ''
}

const handleKeydown = (event: KeyboardEvent) => {
  if (event.key === 'Escape') closeSelector()
  if (!props.multiple && event.key === 'Enter' && filteredOptions.value.length === 1) {
    event.preventDefault()
    selectOption(filteredOptions.value[0]!)
  }
}

const handleDocumentPointerDown = (event: PointerEvent) => {
  if (!open.value || root.value?.contains(event.target as Node)) return
  closeSelector()
}

onMounted(() => document.addEventListener('pointerdown', handleDocumentPointerDown, true))
onUnmounted(() => document.removeEventListener('pointerdown', handleDocumentPointerDown, true))
</script>

<template>
  <div ref="root" class="identity-compact-selector compact-search-selector" :class="{ open, disabled, 'has-clear': showClearButton }">
    <button
      v-if="!open"
      class="identity-compact compact-search-trigger"
      type="button"
      :disabled="disabled"
      @click="openSelector"
    >
      <span>{{ badge }}</span>
      <strong>{{ selectedSummary }}</strong>
      <small v-if="!showClearButton">{{ changeLabel }}</small>
    </button>

    <button
      v-if="showClearButton"
      class="compact-search-clear"
      type="button"
      :aria-label="clearLabel"
      :title="clearLabel"
      @click.stop="clearSelection"
    ><X :size="14" aria-hidden="true" /></button>

    <div v-if="open" class="identity-compact-editor compact-search-editor">
      <input
        ref="input"
        v-model="query"
        type="search"
        role="combobox"
        aria-autocomplete="list"
        autocomplete="off"
        spellcheck="false"
        :placeholder="searchPlaceholder || placeholder"
        :disabled="disabled"
        aria-expanded="true"
        @keydown="handleKeydown"
      >
      <div class="identity-compact-options compact-search-options" role="listbox" :aria-multiselectable="multiple || undefined">
        <div v-if="multiple && bulkActions" class="compact-search-bulk-actions">
          <button type="button" class="button button-secondary button-small" :disabled="allSelected" @click="selectAll">Tout sélectionner</button>
          <button type="button" class="button button-secondary button-small" :disabled="selectedLabels.length === 0" @click="clearAll">Tout désélectionner</button>
        </div>
        <button
          v-for="option in filteredOptions"
          :key="option.value"
          type="button"
          role="option"
          :aria-selected="selectedValues.has(option.value)"
          :disabled="disabled"
          @click="selectOption(option)"
        >
          <span>{{ option.label }}</span>
          <small v-if="selectedValues.has(option.value)">{{ multiple ? '✓' : 'Actuel' }}</small>
        </button>
        <p v-if="filteredOptions.length === 0" class="identity-compact-empty">{{ emptyText }}</p>
        <div v-if="multiple" class="compact-search-footer">
          <small>{{ selectedLabels.length }} sélectionné{{ selectedLabels.length > 1 ? 's' : '' }}</small>
          <button type="button" class="button button-secondary button-small" @click="closeSelector">Fermer</button>
        </div>
      </div>
    </div>
  </div>
</template>
