<script setup lang="ts">
import { ref } from 'vue'
import { Eye, EyeOff } from 'lucide-vue-next'

defineProps<{
  id: string
  label: string
  autocomplete?: string
  required?: boolean
  minlength?: number
  placeholder?: string
  hint?: string
}>()

const model = defineModel<string>({ required: true })
const visible = ref(false)

// Toggle password visibility without changing the bound value.
const toggleVisibility = () => {
  visible.value = !visible.value
}
</script>

<template>
  <label class="field" :for="id">
    <span>{{ label }}</span>
    <div class="password-control">
      <input
        :id="id"
        v-model="model"
        :type="visible ? 'text' : 'password'"
        :autocomplete="autocomplete"
        :required="required"
        :minlength="minlength"
        :placeholder="placeholder"
      >
      <button
        class="password-toggle"
        type="button"
        :aria-label="visible ? 'Masquer le mot de passe' : 'Afficher le mot de passe'"
        :aria-pressed="visible"
        @click="toggleVisibility"
      >
        <EyeOff v-if="visible" :size="20" aria-hidden="true" />
        <Eye v-else :size="20" aria-hidden="true" />
      </button>
    </div>
    <small v-if="hint">{{ hint }}</small>
  </label>
</template>
