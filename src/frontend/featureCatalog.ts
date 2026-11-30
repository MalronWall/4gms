export interface FeatureCatalogItem {
  title: string
  description: string
}

export interface FeatureCatalogSection {
  id: string
  title: string
  description: string
  items: FeatureCatalogItem[]
}

export interface FeatureCatalogCategory {
  id: string
  title: string
  description: string
  sections: FeatureCatalogSection[]
}

export interface FeatureSearchResult {
  categories: FeatureCatalogCategory[]
  count: number
}

export const FEATURE_CATALOG: FeatureCatalogCategory[] = [
  {
    id: 'planning',
    title: 'Planning',
    description: 'Consulter ses créneaux, suivre les réservations et agir sur ses sessions.',
    sections: [
      {
        id: 'planning-display',
        title: 'Affichage et navigation',
        description: 'Trois vues principales adaptées à l’écran, un planning entier plein écran et des informations configurables.',
        items: [
          { title: 'Vues cartes, timeline et tableau', description: 'La vue tableau bascule automatiquement vers la timeline sur petit écran ; les salles utilisent une variante contrastée de la couleur principale et leur fin est tronquée par des points de suspension. Les pastilles ont un fond opaque ; Cartes place heure et statut au-dessus du nom de salle, tandis que Timeline garde le statut flottant.' },
          { title: 'Planning entier', description: 'Parcourir n’importe quelle date dans une modale plein écran qui se rafraîchit automatiquement, avec une ligne rouge qui suit l’heure réelle, des repères compacts, des créneaux proportionnels et empilés, de vrais créneaux libres gris sur fond transparent, une bordure rouge de 4 px sur ordinateur et 3 px sur mobile ou tablette autour de ses propres parties, et un badge coloré pour chaque GM dans la couleur propre à leur profil avec contraste automatique. Si plusieurs GMs partagent une session courte, les badges passent sur plusieurs lignes et le créneau grandit sans augmenter son padding vertical ; on affiche une croix rouge à leur place sur les créneaux fermés. Le détail propose aussi Voir sur 4escape, organise les informations en quatre zones, garde le commentaire quand une observation répète son contenu et place en bas la photo de groupe issue de la première pièce jointe ; la liste reste repliée par GM/salle, avec historique Stats et lecture directe 4escape hors cache.' },
          { title: 'Filtres du planning', description: 'Afficher seulement les parties réservées, masquer les créneaux passés et choisir le début de journée à 00:00 ou 06:00 depuis le premier onglet des Paramètres, Vue du planning.' },
          { title: 'Champs personnalisables', description: 'Choisir les statuts, contacts, paiements, commentaires, icônes et autres informations affichées. Chaque résumé utilise une date compacte, centre toujours le compteur x/n réservé(s) et conserve les heures du premier et du dernier créneau à droite.' },
          { title: 'Compte à rebours', description: 'Voir le temps restant sur chaque créneau en cours et, sur chaque créneau chargé réservé ou non, le temps avant son lancement lorsqu’il débute dans les douze prochaines heures, même si cette fenêtre traverse le changement de journée Planning ; dans Cartes, libellé et valeur restent sur une seule ligne à taille adaptative.' }
        ]
      },
      {
        id: 'planning-actions',
        title: 'Actions de Game Master',
        description: 'Les actions sensibles utilisent uniquement les identifiants 4escape personnels du compte.',
        items: [
          { title: 'Disponibilités', description: 'Créer, modifier ou retirer sa disponibilité 4escape depuis le planning, avec une tâche facultative réinitialisable et un statut obligatoire.' },
          { title: 'Alertes entre GMs', description: 'Prévenir les collègues éligibles d’un retard, de joueurs compliqués ou d’un besoin d’aide.' },
          { title: 'Détail d’une réservation', description: 'Ouvrir une partie ciblée avec ses informations actualisées et son contexte.' },
          { title: 'Ouvrir dans 4escape', description: 'Accéder directement à la date concernée avec son compte personnel depuis toute session du planning global, même attribuée à un autre GM.' },
          { title: 'Parties à enregistrer', description: 'Retrouver sans attendre la synchro Stats les parties terminées du jour et ses sessions récentes non enregistrées, sans doublon, puis les transmettre avec un aperçu photo stable. Après réception de la photo, le serveur enregistre la session et envoie les remerciements même si l’application est fermée.' }
        ]
      }
    ]
  },
  {
    id: 'notifications',
    title: 'Notifications',
    description: 'Choisir précisément les événements Push utiles pour chaque établissement.',
    sections: [
      {
        id: 'notification-reservations',
        title: 'Réservations et rappels',
        description: 'Des préférences indépendantes par établissement et par type d’événement.',
        items: [
          { title: 'Changements de réservation', description: 'Recevoir séparément les réservations, annulations, passages Anonymous, réservations non finalisées, créneaux fermés ou rouverts, et l’attribution ou désattribution explicite lors d’un changement de GM. Un paiement inconnu apparaît En cours et une fermeture conserve seulement la salle, le statut FERMÉ, l’appel et les chronomètres.' },
          { title: 'Rappels d’astreinte', description: 'Configurer jusqu’à trois délais pour le tout premier créneau attribué de chaque journée opérationnelle, réservé ou non et même sans marqueur En appel, avec l’avance rappelée dans le message et sans rattrapage tardif.' },
          { title: 'Rappels de partie tombée', description: 'Configurer jusqu’à trois délais pour la première partie réservée de la journée, puis pour chaque nouvelle série séparée par au moins une astreinte ; une partie reprise à temps devient la cible si elle ouvre la série de réservations. La date relative respecte le début de journée choisi.' }
        ]
      },
      {
        id: 'notification-alerts',
        title: 'Alertes et appareils',
        description: 'Contrôler les destinataires et diagnostiquer la réception Push.',
        items: [
          { title: 'Alertes pendant son service', description: 'Recevoir les alertes autour de sa plage de planning et entre deux parties.' },
          { title: 'Expiration de la connexion', description: 'Recevoir un rappel douze heures avant l’expiration et rouvrir 4GMs pour prolonger la connexion de cet appareil.' },
          { title: 'Jours de soutien', description: 'Recevoir des alertes certains jours même sans partie prévue.' },
          { title: 'Guide, récupération et test Push', description: 'Ouvrir le guide des autorisations, envoyer une notification de test, resynchroniser en arrière-plan l’appareil lorsqu’aucun appareil actif n’a reçu le dernier envoi ou demander à revoir cet avertissement plus tard. Le badge monochrome associe un 4 et un chronomètre. L’appareil autorisé vérifie son abonnement au plus une fois par jour à l’ouverture.' }
        ]
      }
    ]
  },
  {
    id: 'stats',
    title: 'Statistiques',
    description: 'Analyser son activité de Game Master sur les données synchronisées.',
    sections: [
      {
        id: 'stats-analysis',
        title: 'Analyse de l’activité',
        description: 'Des indicateurs regroupés par période, salle et Game Master.',
        items: [
          { title: 'Périodes et historique', description: 'Naviguer entre les mois synchronisés et consulter les parties jouées.' },
          { title: 'Indicateurs de sessions', description: 'Suivre volumes de parties, joueurs, durées et résultats disponibles.' },
          { title: 'Compensations', description: 'Appliquer les règles configurées pour estimer les compensations lorsque la fonctionnalité est disponible.' }
        ]
      }
    ]
  },
  {
    id: 'account',
    title: 'Compte et préférences',
    description: 'Relier ses établissements et adapter l’application à son usage.',
    sections: [
      {
        id: 'account-affiliations',
        title: 'Établissements et identité',
        description: 'Chaque établissement possède une affiliation et une identité GM vérifiées.',
        items: [
          { title: 'Lien ou code d’invitation', description: 'Rejoindre un établissement depuis un code ou un lien partageable, y compris après installation mobile.' },
          { title: 'Identifiants personnels 4escape', description: 'Vérifier son GM et enregistrer automatiquement ses accès chiffrés sans alourdir l’inscription, puis désactiver leur conservation depuis Paramètres si souhaité.' },
          { title: 'Mot de passe 4GMs', description: 'Recevoir par email un lien temporaire à usage unique en cas d’oubli, ou modifier directement son mot de passe depuis Paramètres > Établissements en conservant seulement la session active.' },
          { title: 'Sélection rapide du GM', description: 'Changer d’identité directement dans le Planning avec un champ de recherche filtré et une sélection enregistrée immédiatement ; le menu reste ouvert pendant un drag ou un scroll et se ferme après un vrai clic extérieur.' },
          { title: 'Ordre des établissements', description: 'Réorganiser l’ordre partagé entre Paramètres et Planning.' }
        ]
      },
      {
        id: 'account-appearance',
        title: 'Apparence',
        description: 'Adapter la lecture sans modifier les données partagées.',
        items: [
          { title: 'Couleur principale', description: 'Choisir la couleur d’accent de l’interface.' },
          { title: 'Fond de l’application', description: 'Utiliser un thème sombre, gris ou clair.' }
        ]
      }
    ]
  },
  {
    id: 'feedback',
    title: 'Retours utilisateurs',
    description: 'Faire remonter une idée ou un problème à l’équipe administratrice.',
    sections: [
      {
        id: 'feedback-workflow',
        title: 'Envoi et triage',
        description: 'Un retour peut comporter un titre facultatif et un message.',
        items: [
          { title: 'Créer un retour', description: 'Envoyer un message avec un titre facultatif depuis sa vue dédiée.' },
          { title: 'Triage administrateur', description: 'Voir le nombre de retours au-dessus de chaque statut, rechercher, ouvrir toute une ligne, modifier et filtrer les demandes Nouveau, Backlog, En cours, À vérifier et Traité, puis les trier par date ou utilisateur.' }
        ]
      }
    ]
  },
  {
    id: 'admin',
    title: 'Administration',
    description: 'Configurer l’instance, les comptes et la maintenance de 4GMs.',
    sections: [
      {
        id: 'admin-management',
        title: 'Établissements et comptes',
        description: 'Administrer les accès sans exposer les secrets aux autres utilisateurs.',
        items: [
          { title: 'Établissements 4escape', description: 'Ajouter, tester, modifier et synchroniser plusieurs plateformes et leurs locaux.' },
          { title: 'Comptes et rôles', description: 'Gérer affiliations, identités GM, droits administrateur et appareils Push, puis envoyer un email de réinitialisation ou définir directement un nouveau mot de passe.' },
          { title: 'Notification personnalisée', description: 'Envoyer un titre et un contenu à plusieurs comptes, avec sélection multiple et actions Tout sélectionner / Tout désélectionner.' },
          { title: 'Aperçu utilisateur', description: 'Contrôler l’expérience d’un compte existant ou d’un nouveau compte sans perdre la session administrateur.' }
        ]
      },
      {
        id: 'admin-observability',
        title: 'Configuration et suivi',
        description: 'Piloter les tâches automatiques et diagnostiquer les échanges.',
        items: [
          { title: 'Synchronisations', description: 'Régler les fréquences et portées du planning, des stats, des GMs et des disponibilités ; dans Planning, actualiser manuellement toutes les sessions de tous les GMs du seul jour J ou tout le cache en arrière-plan. La date reste celle du dernier succès et un indicateur tourne pendant la mise à jour.' },
          { title: 'Modèles de notifications', description: 'Personnaliser provenance, titre, contenu, persistance et chemin interne ouvert au clic, avec variables documentées, dates compactes, heures comme 18h30 et conditions if/elsif/else/endif avec AND, OR et parenthèses, validées directement dans l’aperçu.' },
          { title: 'Emails et templates', description: 'Configurer le serveur SMTP obligatoire avec mot de passe chiffré, aligner ou autoriser l’adresse d’expédition, tester sa connexion sans envoyer d’email et obtenir une erreur claire si le fournisseur refuse l’expéditeur ; modifier le HTML/CSS du modèle MDP oublié avec ses variables, un aperçu fidèle basé sur le compte courant dont la hauteur suit le contenu et un CSS préparé pour les clients mail, restaurer le modèle de base puis tester le brouillon sur le compte choisi. Le serveur poursuit les envois acceptés et affiche le résultat au retour dans l’application.' },
          { title: 'Historique des notifications', description: 'Voir le compteur des nouvelles erreurs, les appareils ciblés et le résultat propre à chacun, l’ordre reçu/envoyé stable à minute égale, les ouvrir préfiltrées, filtrer et paginer, puis relancer chaque envoi avec une relance marquée en bleu.' },
          { title: 'Historique des synchronisations du planning', description: 'Retrouver dans Admin > Historique les actualisations de la journée et du cache complet avec leur résultat et la cause des échecs.' },
          { title: 'Redémarrage de 4GMs', description: 'Relancer 4GMs depuis les actions rapides de Configuration, sans réglage Docker supplémentaire. La page s’actualise au retour du serveur.' },
          { title: 'API externe', description: 'Gérer une clé API chiffrée, préremplir escape et GM depuis la Vue Planning, tester les Stats multi-mois et exploiter by_date / by_room avec durées et tarifs uniques par salle.' },
          { title: 'Retours et logs', description: 'Rechercher, filtrer, trier, ouvrir par ligne, modifier et paginer les retours, puis consulter ou exporter les journaux techniques.' }
        ]
      }
    ]
  },
  {
    id: 'pwa',
    title: 'Application installable',
    description: 'Utiliser 4GMs comme une application et recevoir ses mises à jour.',
    sections: [
      {
        id: 'pwa-lifecycle',
        title: 'Installation et mises à jour',
        description: 'La PWA conserve les parcours utiles entre navigateur et application installée.',
        items: [
          { title: 'Installation mobile', description: 'Installer 4GMs sur l’écran d’accueil avec conservation d’un code d’invitation en attente, viewport plein écran adapté aux safe areas iPhone et zoom verrouillé à 100 %.' },
          { title: 'Nouvelle version disponible', description: 'Être prévenu pendant la navigation et retrouver exactement la page courante après le rechargement d’une mise à jour.' },
          { title: 'Routes partageables', description: 'Chaque page, onglet et modale possède une adresse restaurable avec précédent, suivant et rechargement.' }
        ]
      }
    ]
  }
]

const normalizeFeatureText = (value: string) => value
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLocaleLowerCase('fr')

const getSearchTokens = (query: string) => [...new Set(normalizeFeatureText(query).split(/\s+/).filter(Boolean))]

const matchesTokens = (value: string, tokens: string[]) => {
  const normalized = normalizeFeatureText(value)
  return tokens.every(token => normalized.includes(token))
}

// Filter complete category/section cascades while counting the concrete feature rows displayed.
export const filterFeatureCatalog = (
  query: string,
  catalog: FeatureCatalogCategory[] = FEATURE_CATALOG
): FeatureSearchResult => {
  const tokens = getSearchTokens(query)
  if (tokens.length === 0) {
    return {
      categories: catalog,
      count: catalog.reduce((total, category) => total + category.sections.reduce((sectionTotal, section) => sectionTotal + section.items.length, 0), 0)
    }
  }

  let count = 0
  const categories = catalog.flatMap(category => {
    const categoryMatches = matchesTokens(`${category.title} ${category.description}`, tokens)
    const sections = category.sections.flatMap(section => {
      const sectionMatches = categoryMatches || matchesTokens(`${section.title} ${section.description}`, tokens)
      const items = section.items.filter(item => sectionMatches || matchesTokens(`${item.title} ${item.description}`, tokens))
      count += items.length
      return items.length > 0 ? [{ ...section, items }] : []
    })
    return sections.length > 0 ? [{ ...category, sections }] : []
  })

  return { categories, count }
}

export interface FeatureHighlightSegment {
  text: string
  match: boolean
}

// Mark diacritic-insensitive search hits without injecting user-authored HTML into the page.
export const getFeatureHighlightSegments = (text: string, query: string): FeatureHighlightSegment[] => {
  const tokens = getSearchTokens(query)
  if (tokens.length === 0) return [{ text, match: false }]

  const normalizedCharacters: string[] = []
  const originalIndexes: number[] = []
  let originalOffset = 0

  for (const character of text) {
    const normalized = normalizeFeatureText(character)
    for (const normalizedCharacter of normalized) {
      normalizedCharacters.push(normalizedCharacter)
      originalIndexes.push(originalOffset)
    }
    originalOffset += character.length
  }

  const normalizedText = normalizedCharacters.join('')
  const marked = Array.from({ length: text.length }, () => false)

  for (const token of tokens) {
    let fromIndex = 0
    while (fromIndex <= normalizedText.length - token.length) {
      const foundIndex = normalizedText.indexOf(token, fromIndex)
      if (foundIndex < 0) break
      const start = originalIndexes[foundIndex] ?? 0
      const lastNormalizedIndex = foundIndex + token.length - 1
      const endStart = originalIndexes[lastNormalizedIndex] ?? start
      const endCharacter = text.codePointAt(endStart)
      const end = endStart + (endCharacter !== undefined && endCharacter > 0xffff ? 2 : 1)
      for (let index = start; index < end; index += 1) marked[index] = true
      fromIndex = foundIndex + Math.max(1, token.length)
    }
  }

  const segments: FeatureHighlightSegment[] = []
  let segmentStart = 0
  for (let index = 1; index <= text.length; index += 1) {
    if (index === text.length || marked[index] !== marked[segmentStart]) {
      segments.push({ text: text.slice(segmentStart, index), match: marked[segmentStart] ?? false })
      segmentStart = index
    }
  }

  return segments.filter(segment => segment.text)
}
