<script setup lang="ts">
import { ref, watch } from 'vue'
import { Check, Copy } from 'lucide-vue-next'
import { formatRegistrationCode, normalizeRegistrationCodeCharacters } from '../registrationCode'

const props = withDefaults(defineProps<{
  id: string
  modelValue: string
  label: string
  hint?: string
  required?: boolean
  copyable?: boolean
  readonly?: boolean
}>(), {
  hint: '',
  required: false,
  copyable: false,
  readonly: false
})

const emit = defineEmits<{
  'update:modelValue': [value: string]
}>()

const input = ref<HTMLInputElement | null>(null)
const displayValue = ref('')
const copied = ref(false)

// Normalize any typed value and keep the canonical XXXX-XXXX representation in the model.
const handleInput = () => {
  if (props.readonly) return

  const formatted = formatRegistrationCode(displayValue.value)
  displayValue.value = formatted
  emit('update:modelValue', formatted)
}

// Accept pasted registration codes with or without the separator and restore the formatted representation.
const handlePaste = (event: ClipboardEvent) => {
  if (props.readonly) {
    event.preventDefault()
    return
  }

  const pastedValue = event.clipboardData?.getData('text') ?? ''
  const normalized = normalizeRegistrationCodeCharacters(pastedValue)

  if (!normalized) {
    return
  }

  event.preventDefault()
  displayValue.value = formatRegistrationCode(normalized)
  emit('update:modelValue', displayValue.value)
}

// Select all content when focusing the single code field so manual Ctrl+C includes the separator.
const handleFocus = (event: FocusEvent) => {
  (event.target as HTMLInputElement).select()
}

// Select the whole formatted code so Ctrl+C also copies the visible separator on insecure origins.
const selectAll = () => {
  input.value?.focus()
  input.value?.select()
}

// Copy the complete formatted code, with a legacy selection fallback when Clipboard API is unavailable.
const copyCode = async () => {
  const formatted = formatRegistrationCode(displayValue.value)

  if (!formatted) {
    return
  }

  try {
    if (navigator.clipboard?.writeText && window.isSecureContext) {
      await navigator.clipboard.writeText(formatted)
    } else {
      selectAll()
      document.execCommand('copy')
    }

    copied.value = true
    window.setTimeout(() => {
      copied.value = false
    }, 1400)
  } catch {
    selectAll()
  }
}

watch(
  () => props.modelValue,
  value => {
    displayValue.value = formatRegistrationCode(value)
  },
  { immediate: true }
)
</script>

<template>
  <label class="field registration-code-field" :for="id">
    <span>{{ label }}</span>

    <div class="registration-code-control registration-code-single-control">
      <input
        :id="id"
        ref="input"
        v-model="displayValue"
        class="registration-code-single-input"
        type="text"
        inputmode="text"
        autocomplete="one-time-code"
        autocapitalize="characters"
        spellcheck="false"
        maxlength="9"
        placeholder="XXXX-XXXX"
        :required="required"
        :readonly="readonly"
        @input="handleInput"
        @paste="handlePaste"
        @focus="handleFocus"
      >
      <button
        v-if="copyable"
        class="registration-code-copy-button"
        type="button"
        :title="copied ? 'Copié' : 'Copier le code complet'"
        @click="copyCode"
      >
        <Check v-if="copied" :size="16" />
        <Copy v-else :size="16" />
        <span>{{ copied ? 'Copié' : 'Copier' }}</span>
      </button>
    </div>

    <small v-if="hint">{{ hint }}</small>
  </label>
</template>
