import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (path: string) => readFileSync(path, 'utf8')

describe('v1.0.4 update experience', () => {
  it('shows release metadata when the top-left logo is clicked without a patch-note dependency', () => {
    const app = read('src/frontend/App.vue')
    const viteConfig = read('vite.config.ts')

    expect(app).toContain('brand-info-trigger')
    expect(app).toContain('@click="brandTooltipOpen = !brandTooltipOpen"')
    expect(app).toContain('4GMs : v{{ appVersion }}')
    expect(app).toContain('Dernière mise à jour le {{ buildDateShort }}')
    expect(app).toContain('~ Thibaut Tourte')
    expect(viteConfig).toContain('__APP_VERSION__: JSON.stringify(packageMetadata.version)')
    expect(viteConfig).toContain('__APP_BUILD_TIMESTAMP__: JSON.stringify(buildTimestamp)')
  })

  it('applies every update-dialog dismissal directly without a post-update patch-note modal', () => {
    const app = read('src/frontend/App.vue')

    expect(app).toContain('Une nouvelle version de 4GMs est prête. La mise à jour va recharger l’application.')
    expect(app).toContain('@click.self="requestPwaUpdate"')
    expect(app).toContain('aria-label="Fermer et actualiser" @click="requestPwaUpdate"')
    expect(app).toContain('@click="requestPwaUpdate">Actualiser</button>')
    expect(app).toContain("window.addEventListener('keydown', handleUpdateDialogKeydown)")
    expect(app).toContain('applyPwaUpdate()')
    expect(app).not.toContain('patchNotes')
    expect(app).not.toContain('Mise à jour effectuée')
  })
})
