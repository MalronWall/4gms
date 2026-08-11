import type { ThemeBackground, ThemePrimaryColor } from './types'

export const THEME_BACKGROUND_OPTIONS: Array<{ value: ThemeBackground; label: string }> = [
  { value: 'dark', label: 'Noir' },
  { value: 'gray', label: 'Gris' },
  { value: 'light', label: 'Blanc' }
]

export const THEME_PRIMARY_OPTIONS: Array<{ value: ThemePrimaryColor; label: string }> = [
  { value: 'red', label: 'Rouge' },
  { value: 'purple', label: 'Violet' },
  { value: 'orange', label: 'Orange' },
  { value: 'green', label: 'Vert' },
  { value: 'blue', label: 'Bleu' }
]

const PRIMARY_STORAGE_KEY = '4gms-primary-color'
const BACKGROUND_STORAGE_KEY = '4gms-background-theme'

// Apply one primary accent to the entire document and persist it locally for instant boot rendering.
export const applyThemePrimary = (primaryColor: ThemePrimaryColor) => {
  document.documentElement.dataset.primaryColor = primaryColor

  try {
    window.localStorage.setItem(PRIMARY_STORAGE_KEY, primaryColor)
  } catch {
    // Theme persistence is optional when local storage is unavailable.
  }
}

// Restore the locally remembered accent before the authenticated settings request completes.
export const restoreThemePrimary = () => {
  try {
    const value = window.localStorage.getItem(PRIMARY_STORAGE_KEY) as ThemePrimaryColor | null

    if (value && THEME_PRIMARY_OPTIONS.some(option => option.value === value)) {
      applyThemePrimary(value)
      return value
    }
  } catch {
    // Keep the default red accent when local storage is unavailable.
  }

  return 'red' as const
}


// Apply the selected background palette and persist it locally so the shell never flashes the wrong theme.
export const applyThemeBackground = (background: ThemeBackground) => {
  document.documentElement.dataset.themeBackground = background

  try {
    window.localStorage.setItem(BACKGROUND_STORAGE_KEY, background)
  } catch {
    // Theme persistence is optional when local storage is unavailable.
  }
}

// Restore the background palette before authenticated settings are available.
export const restoreThemeBackground = () => {
  try {
    const value = window.localStorage.getItem(BACKGROUND_STORAGE_KEY) as ThemeBackground | null

    if (value && THEME_BACKGROUND_OPTIONS.some(option => option.value === value)) {
      applyThemeBackground(value)
      return value
    }
  } catch {
    // Keep the default dark background when local storage is unavailable.
  }

  return 'dark' as const
}
