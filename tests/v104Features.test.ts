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

  it('applies every update-dialog dismissal and displays patch notes only after the update reload', () => {
    const app = read('src/frontend/App.vue')
    const styles = read('src/frontend/styles.css')
    const patchNotes = read('src/frontend/patchNotes.ts')

    expect(app).toContain('Une nouvelle version de 4GMs est prête. La mise à jour va recharger l’application.')
    expect(app).toContain('@click.self="requestPwaUpdate"')
    expect(app).toContain('aria-label="Fermer et actualiser" @click="requestPwaUpdate"')
    expect(app).toContain('@click="requestPwaUpdate">Actualiser</button>')
    expect(app).toContain("window.sessionStorage.setItem(patchNotesAfterUpdateKey, '1')")
    expect(app).toContain("window.sessionStorage.getItem(patchNotesAfterUpdateKey) !== '1'")
    expect(app).toContain("window.addEventListener('keydown', handleUpdateDialogKeydown)")
    expect(app).toContain('Mise à jour effectuée')
    expect(app).toContain('class="patch-notes-scroll"')
    expect(app).toContain('class="patch-notes-footer"')
    expect(app).toContain('Fonctionnalités / Expérience utilisateur')
    expect(app).toContain('user.isAdmin && currentPatchNotes.admin.length')
    expect(app).toContain('Détails techniques')
    expect(styles).toContain('width: min(620px, calc(100vw - 24px));')
    expect(styles).toContain('.patch-notes-footer {')
    expect(styles).toContain('position: sticky;')
    expect(patchNotes).toContain('4gms-patch-notes-version:${userId}')
    expect(patchNotes).toContain('shouldShowCurrentPatchNotes')
    expect(patchNotes).toContain('markCurrentPatchNotesSeen')
  })
})
