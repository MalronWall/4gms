import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (path: string) => readFileSync(path, 'utf8')

describe('AI project handoff prompt', () => {
  it('keeps delivery, maintenance and version-source rules in a reusable root prompt', () => {
    const prompt = read('AI_PROJECT_PROMPT.txt')

    expect(prompt).toContain('AUTO-MAINTENANCE DE CE FICHIER')
    expect(prompt).toContain('UNIQUEMENT les fichiers ajoutés ou modifiés')
    expect(prompt).toContain('chemin complet depuis le dossier racine `4gms/`')
    expect(prompt).toContain('la liste des fichiers à supprimer')
    expect(prompt).toContain('les commandes Git à exécuter')
    expect(prompt).toContain('Ne m\'explique rien sur les modifications réalisées')
    expect(prompt).toContain('Ne mets pas le numéro de version courant en dur dans ce fichier')
    expect(prompt).toContain('À chaque modification significative')
    expect(prompt).toContain('unique source de version maintenue manuellement')
    expect(prompt).toContain('Ne crée pas de fichier de patch notes')
    expect(prompt).toContain('README')
    expect(prompt).toContain('adapte ou ajoute les tests concernés')
    expect(prompt).toContain('le jour ne doit pas être saisissable au clavier')
    expect(prompt).toContain('les heures doivent rester directement saisissables au clavier sur desktop')
    expect(prompt).toContain('ne doit jamais ouvrir un picker fermé')
    expect(prompt).toContain("viewport d'au moins 980 px")
    expect(prompt).toContain('ne pas stocker de préférence `bookingLink`')
    expect(prompt).toContain('deux boutons par ligne, jamais une disposition 3 + 1')
    expect(prompt).not.toContain('nombre de messages restant dans la discussion')
    expect(prompt).toContain('Release vx.x.x: description concise')
    expect(prompt).toContain('le ZIP de livraison reprend le nom du projet puis le nom du commit')
    expect(prompt).toContain('conserve cette même version même si quelques ajustements supplémentaires')
    expect(prompt).toContain('le descriptif du nouveau commit doit reprendre le descriptif du commit précédent')
    expect(prompt).toContain("toutes les alertes de l'interface doivent apparaître depuis le haut de l'écran")
    expect(prompt).toContain('une croix de fermeture en haut à droite')
    expect(prompt).toContain('44 x 44 px')
    expect(prompt).toContain("toute autre alerte persistante de l'interface")
    expect(prompt).toContain('ne doivent pas la rouvrir immédiatement')
  })
})
