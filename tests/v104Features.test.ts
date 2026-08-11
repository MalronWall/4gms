import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (path: string) => readFileSync(path, 'utf8')

describe('v1.0.4 update experience', () => {
  it('shows release metadata when the top-left logo is clicked', () => {
    const app = read('src/frontend/App.vue')

    expect(app).toContain('brand-info-trigger')
    expect(app).toContain('@click="brandTooltipOpen = !brandTooltipOpen"')
    expect(app).toContain('4GMs : v{{ currentPatchNotes.version }}')
    expect(app).toContain('Dernière mise à jour le {{ patchNotesShortDate }}')
    expect(app).toContain('~ Thibaut Tourte')
  })

  it('uses the shorter update wording and displays patch notes after a version change', () => {
    const app = read('src/frontend/App.vue')
    const patchNotes = read('src/frontend/patchNotes.ts')

    expect(app).toContain('Une nouvelle version de 4GMs est prête. La mise à jour va recharger l’application.')
    expect(app).toContain('>Mettre à jour</button>')
    expect(app).toContain('Mise à jour effectuée')
    expect(app).toContain('Fonctionnalités / Expérience utilisateur')
    expect(app).toContain('user.isAdmin && currentPatchNotes.admin.length')
    expect(app).toContain('Détails techniques')
    expect(patchNotes).toContain('4gms-patch-notes-version:${userId}')
    expect(patchNotes).toContain('shouldShowCurrentPatchNotes')
    expect(patchNotes).toContain('markCurrentPatchNotesSeen')
  })
})
