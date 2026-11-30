import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  FEATURE_CATALOG,
  filterFeatureCatalog,
  getFeatureHighlightSegments,
  type FeatureCatalogCategory
} from '../src/frontend/featureCatalog.js'
import { getAppTabPath, getSettingsTabPath, parseAppRoute } from '../src/frontend/navigation.js'

const read = (relativePath: string) => readFileSync(path.resolve(process.cwd(), relativePath), 'utf8')

const catalog: FeatureCatalogCategory[] = [{
  id: 'notifications',
  title: 'Notifications',
  description: 'Préférences Push',
  sections: [
    {
      id: 'reminders',
      title: 'Rappels de session',
      description: 'Choisir un délai',
      items: [
        { title: 'Astreintes', description: 'Rappel réservé ou non' },
        { title: 'Parties tombées', description: 'Réservé ou paiement incomplet' }
      ]
    },
    {
      id: 'devices',
      title: 'Appareils',
      description: 'Tester la réception',
      items: [{ title: 'Test Push', description: 'Vérifier le téléphone' }]
    }
  ]
}]

describe('settings feature reference', () => {
  it('gives the new settings tab a canonical route that survives direct loading', () => {
    expect(getAppTabPath('settings')).toBe('/settings/planning')
    expect(parseAppRoute('/settings')).toMatchObject({ appTab: 'settings', settingsTab: 'planning' })
    expect(parseAppRoute('/settings/locations')).toMatchObject({ appTab: 'settings', settingsTab: 'locations' })
    expect(parseAppRoute('/admin/configuration?modal=container-restart')).toMatchObject({ adminTab: 'configuration', modal: 'container-restart' })
    expect(getSettingsTabPath('features')).toBe('/settings/features')
    expect(parseAppRoute('/settings/features')).toMatchObject({ appTab: 'settings', settingsTab: 'features' })
  })

  it('filters only matching category cascades and counts concrete results', () => {
    expect(filterFeatureCatalog('paiement', catalog)).toEqual({
      count: 1,
      categories: [{
        ...catalog[0],
        sections: [{
          ...catalog[0]!.sections[0],
          items: [catalog[0]!.sections[0]!.items[1]]
        }]
      }]
    })
    expect(filterFeatureCatalog('telephone', catalog)).toMatchObject({ count: 1 })
    expect(filterFeatureCatalog('introuvable', catalog)).toEqual({ count: 0, categories: [] })
  })

  it('searches without accents and marks the matching original text without HTML injection', () => {
    expect(filterFeatureCatalog('reserve', catalog)).toMatchObject({ count: 2 })
    expect(getFeatureHighlightSegments('Partie réservée', 'reserve')).toEqual([
      { text: 'Partie ', match: false },
      { text: 'réservé', match: true },
      { text: 'e', match: false }
    ])
    expect(getFeatureHighlightSegments('<script>alerte</script>', '<script>')).toEqual([
      { text: '<script>', match: true },
      { text: 'alerte</script>', match: false }
    ])
  })

  it('renders nested details, opens matching cascades and exposes the result count', () => {
    const settings = read('src/frontend/views/SettingsView.vue')
    const prompt = read('AI_PROJECT_PROMPT.txt')
    const styles = read('src/frontend/styles.css')

    expect(settings).toContain("selectSettingsTab('features')")
    expect(settings).toContain('featureSearchResult.count')
    expect(settings).toContain('class="feature-category"')
    expect(settings).toContain('class="feature-section"')
    expect(settings).toContain(':open="featureSearchActive"')
    expect(settings).toContain('class="feature-search-match"')
    expect(settings).not.toContain('v-html')
    expect(styles).toMatch(/\.feature-search-match\s*\{[^}]*color:\s*#ef4444;[^}]*font-weight:\s*900;/s)
    expect(prompt).toContain('catalogue des fonctionnalités')
  })

  it('documents every feature introduced in this release', () => {
    const searchableCatalog = FEATURE_CATALOG.flatMap(category => [
      category.title,
      category.description,
      ...category.sections.flatMap(section => [
        section.title,
        section.description,
        ...section.items.flatMap(item => [item.title, item.description])
      ])
    ]).join(' ')

    expect(searchableCatalog).toContain('chaque créneau chargé réservé ou non')
    expect(searchableCatalog).toContain('chaque créneau en cours')
    expect(searchableCatalog).toContain('douze prochaines heures')
    expect(searchableCatalog).toContain('traverse le changement de journée Planning')
    expect(searchableCatalog).toContain('trois délais pour le tout premier créneau attribué de chaque journée opérationnelle')
    expect(searchableCatalog).toContain('chaque nouvelle série séparée par au moins une astreinte')
    expect(searchableCatalog).toContain('ligne rouge qui suit l’heure réelle')
    expect(searchableCatalog).toContain('une croix rouge à leur place sur les créneaux fermés')
    expect(searchableCatalog).toContain('créneaux fermés ou rouverts')
    expect(searchableCatalog).toContain('relancer chaque envoi')
    expect(searchableCatalog).toContain('nombre de retours au-dessus de chaque statut')
    expect(searchableCatalog).toContain('À vérifier')
    expect(searchableCatalog).toContain('resynchroniser en arrière-plan l’appareil')
    expect(searchableCatalog).toContain('revoir cet avertissement plus tard')
    expect(searchableCatalog).toContain('désattribution explicite')
    expect(searchableCatalog).toContain('l’avance rappelée dans le message')
    expect(searchableCatalog).toContain('bordure rouge de 4 px')
    expect(searchableCatalog).toContain('badges passent sur plusieurs lignes')
    expect(searchableCatalog).toContain('sans augmenter son padding vertical')
    expect(searchableCatalog).toContain('Voir sur 4escape')
    expect(searchableCatalog).toContain('centre toujours le compteur x/n réservé(s)')
    expect(searchableCatalog).toContain('4 px sur ordinateur et 3 px sur mobile ou tablette')
    expect(searchableCatalog).toContain('sans rattrapage tardif')
    expect(searchableCatalog).toContain('un 4 et un chronomètre')
    expect(searchableCatalog).toContain('une fois par jour à l’ouverture')
    expect(searchableCatalog).toContain('douze heures avant l’expiration')
    expect(searchableCatalog).toContain('dernier succès')
    expect(searchableCatalog).toContain('Historique des synchronisations du planning')
    expect(searchableCatalog).toContain('Redémarrage du conteneur')
    expect(searchableCatalog).toContain('même si l’application est fermée')
    expect(searchableCatalog).toContain('vrai clic extérieur')
    expect(searchableCatalog).toContain('zoom verrouillé à 100 %')
    expect(searchableCatalog).toContain('enregistrer automatiquement ses accès chiffrés')
    expect(searchableCatalog).toContain('conditions if/elsif/else/endif avec AND, OR et parenthèses')
    expect(searchableCatalog).toContain('aperçu photo stable')
    expect(searchableCatalog).toContain('appareils ciblés')
    expect(searchableCatalog).toContain('chemin interne ouvert au clic')
    expect(searchableCatalog).toContain('Parties à enregistrer')
    expect(searchableCatalog).toContain('Planning entier')
    expect(searchableCatalog).toContain('lecture directe 4escape')
    expect(searchableCatalog).toContain('créneaux libres gris sur fond transparent')
    expect(searchableCatalog).toContain('couleur propre à leur profil avec contraste automatique')
    expect(searchableCatalog).toContain('photo de groupe issue de la première pièce jointe')
    expect(searchableCatalog).toContain('Sélection rapide du GM')
    expect(searchableCatalog).toContain('Routes partageables')
    expect(searchableCatalog).toContain('API externe')
    expect(searchableCatalog).toContain('multi-mois')
    expect(searchableCatalog).toContain('by_date / by_room')
    expect(searchableCatalog).toContain('tarifs uniques par salle')
    expect(searchableCatalog).toContain('Tout sélectionner / Tout désélectionner')
    expect(searchableCatalog).toContain('préremplir escape et GM depuis la Vue Planning')
    expect(searchableCatalog).toContain('même attribuée à un autre GM')
    expect(searchableCatalog).toContain('même sans marqueur En appel')
    expect(searchableCatalog).toContain('lien temporaire à usage unique')
    expect(searchableCatalog).toContain('modifier directement son mot de passe depuis Paramètres > Établissements')
    expect(searchableCatalog).toContain('définir directement un nouveau mot de passe')
    expect(searchableCatalog).toContain('serveur SMTP obligatoire')
    expect(searchableCatalog).toContain('refuse l’expéditeur')
    expect(searchableCatalog).toContain('tester sa connexion sans envoyer d’email')
    expect(searchableCatalog).toContain('modifier le HTML/CSS du modèle MDP oublié')
    expect(searchableCatalog).toContain('aperçu fidèle basé sur le compte courant')
    expect(searchableCatalog).toContain('hauteur suit le contenu')
    expect(searchableCatalog).toContain('CSS préparé pour les clients mail')
    expect(searchableCatalog).toContain('tous les GMs du seul jour J')
    expect(searchableCatalog.toLocaleLowerCase('fr')).not.toContain('refusé')
  })
})
