import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const root = path.resolve(process.cwd())
const read = (file: string) => readFileSync(path.join(root, file), 'utf8')

const listVueFiles = (directory: string): string[] => readdirSync(directory).flatMap(entry => {
  const fullPath = path.join(directory, entry)
  if (statSync(fullPath).isDirectory()) return listVueFiles(fullPath)
  return fullPath.endsWith('.vue') ? [fullPath] : []
})

describe('shared searchable list selector', () => {
  it('prevents native select and datalist fields from being reintroduced in current or future Vue screens', () => {
    const vueFiles = listVueFiles(path.join(root, 'src/frontend'))

    expect(vueFiles.length).toBeGreaterThan(0)
    for (const file of vueFiles) {
      const source = readFileSync(file, 'utf8')
      expect(source, `${path.relative(root, file)} contains a native <select>`).not.toMatch(/<select\b/i)
      expect(source, `${path.relative(root, file)} contains a native <datalist>`).not.toMatch(/<datalist\b/i)
    }
  })

  it('keeps one reusable searchable component with multi-selection, bulk actions and optional clearing', () => {
    const selector = read('src/frontend/components/CompactSearchSelector.vue')
    const identitySelector = read('src/frontend/components/IdentityCompactSelector.vue')

    expect(selector).toContain('multiple?: boolean')
    expect(selector).toContain('bulkActions?: boolean')
    expect(selector).toContain('clearable?: boolean')
    expect(selector).toContain('compact-search-clear')
    expect(selector).toContain('Tout sélectionner')
    expect(selector).toContain('Tout désélectionner')
    expect(selector).toContain("normalize('NFD')")
    expect(selector).toContain('useOutsideTapClose({')
    expect(identitySelector).toContain('useOutsideTapClose({')
    expect(selector).toMatch(/if \(!props\.multiple\)[\s\S]*?closeSelector\(\)/)
  })

  it('keeps Accounts panels exclusive and exposes the multi-recipient custom notification selector', () => {
    const admin = read('src/frontend/views/AdminView.vue')

    expect(admin).toContain("openAccountsPanel === 'custom-notification'")
    expect(admin).toContain("openAccountsPanel === 'registered-accounts'")
    expect(admin).toContain("toggleAccountsPanel('custom-notification', $event)")
    expect(admin).toContain("toggleAccountsPanel('registered-accounts', $event)")
    expect(admin).toContain(':model-value="customNotificationUserIds"')
    expect(admin).toContain('bulk-actions')
    expect(admin).toContain('customNotificationRecipientOptions')
  })
})
