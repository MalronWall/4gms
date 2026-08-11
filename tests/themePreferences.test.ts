import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// Read source files directly to lock the three background palettes and instant theme propagation.
describe('theme background preferences', () => {
  it('offers dark, gray and light backgrounds and applies them without a reload', () => {
    const theme = readFileSync('src/frontend/theme.ts', 'utf8')
    const frontendTypes = readFileSync('src/frontend/types.ts', 'utf8')
    const backendTypes = readFileSync('src/backend/types.ts', 'utf8')
    const settings = readFileSync('src/frontend/views/SettingsView.vue', 'utf8')
    const app = readFileSync('src/frontend/App.vue', 'utf8')
    const styles = readFileSync('src/frontend/styles.css', 'utf8')

    expect(frontendTypes).toContain("export type ThemeBackground = 'dark' | 'gray' | 'light'")
    expect(frontendTypes).toMatch(/theme:\s*\{[\s\S]*primaryColor:\s*ThemePrimaryColor[\s\S]*background:\s*ThemeBackground/)
    expect(backendTypes).toContain("export type ThemeBackground = 'dark' | 'gray' | 'light'")
    expect(backendTypes).toMatch(/UserThemePreferences[\s\S]*primaryColor:\s*ThemePrimaryColor[\s\S]*background:\s*ThemeBackground/)
    expect(theme).toContain("{ value: 'dark', label: 'Noir' }")
    expect(theme).toContain("{ value: 'gray', label: 'Gris' }")
    expect(theme).toContain("{ value: 'light', label: 'Blanc' }")
    expect(theme).toContain('applyThemeBackground')
    expect(theme).toContain("return 'dark' as const")
    expect(settings).toContain('changeBackgroundTheme')
    expect(settings).toContain("detail: { background: value }")
    expect(app).toContain('applyThemeBackground(response.theme.background)')
    expect(styles).toContain(":root[data-theme-background='light']")
    expect(styles).toContain('--text: #16181c')
    expect(styles).toContain('--button-text: #111113')

    const lightThemeVariables = styles.match(/:root\[data-theme-background='light'\]\s*\{([\s\S]*?)\}/)?.[1] ?? ''
    expect(lightThemeVariables).not.toMatch(/(?:^|\s)color:\s*(white|#fff(?:fff)?);/i)
  })
})
