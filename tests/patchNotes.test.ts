import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parsePatchNotes } from '../src/frontend/patchNotes'

const read = (path: string) => readFileSync(path, 'utf8')

describe('release patch notes', () => {
  it('keeps the editable patch note aligned with the package version and release date', () => {
    const packageJson = JSON.parse(read('package.json')) as { version: string }
    const patchNotesSource = read('PATCH_NOTES.md')
    const parsed = parsePatchNotes(patchNotesSource)

    expect(parsed.version).toBe(packageJson.version)
    expect(parsed.date).toMatch(/^\d{2}\/\d{2}\/\d{4}$/)
    expect(patchNotesSource).toContain('## Fonctionnalités / Expérience utilisateur')
    expect(patchNotesSource).toContain('## Fonctionnalités / Expérience Admin')
    expect(patchNotesSource).toContain('## Détails techniques')
  })

  it('supports the optional administrator section without mixing it into user notes', () => {
    const parsed = parsePatchNotes(`# 4GMs v9.9.9\n\nDate : 11/08/2026\n\n## Fonctionnalités / Expérience utilisateur\n- Public\n\n## Fonctionnalités / Expérience Admin\n- Admin\n\n## Détails techniques\n- Tech\n`)

    expect(parsed.user).toEqual(['Public'])
    expect(parsed.admin).toEqual(['Admin'])
    expect(parsed.technical).toEqual(['Tech'])
  })

  it('keeps empty sections empty instead of inventing patch-note entries', () => {
    const parsed = parsePatchNotes(`# 4GMs v9.9.9

Date : 11/08/2026

## Fonctionnalités / Expérience utilisateur

## Fonctionnalités / Expérience Admin

## Détails techniques
`)

    expect(parsed.user).toEqual([])
    expect(parsed.admin).toEqual([])
    expect(parsed.technical).toEqual([])
  })

  it('checks patch notes from npm check and provides a repository pre-commit hook', () => {
    const packageJson = JSON.parse(read('package.json')) as { scripts: Record<string, string> }
    const checker = read('scripts/check-patch-notes.mjs')
    const hook = read('.githooks/pre-commit')

    expect(packageJson.scripts.check).toContain('npm run patch-notes:check')
    expect(packageJson.scripts['patch-notes:check']).toBe('node scripts/check-patch-notes.mjs')
    expect(checker).toContain("comparisonRevision")
    expect(checker).toContain("readGitFile('HEAD'")
    expect(checker).toContain("'HEAD^'")
    expect(hook).toContain('npm run patch-notes:check')
  })
})
