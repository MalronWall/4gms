# 4GMs

4GMs est une PWA mobile-first destinée aux Game Masters utilisant 4escape.

La version applicative est lue automatiquement depuis `package.json`.

## État de la version courante

La version courante fiabilise les journées Planning et Stats autour de minuit, puis renforce les commentaires, notifications et retours administrateur :

- dans Stats, une partie civile affichée après minuit mais provenant de la page 4escape de la veille porte une petite chip `Le jj/mm sur 4escape` au-dessus de son heure, avec la couleur principale du compte
- tous les commentaires d'une réservation sont conservés, dédoublonnés et affichés du plus ancien au plus récent sous la forme `- HH:mm contenu`
- `Réservations de mes créneaux` propose quatre sous-catégories persistées (`Réservée`, `Annulation`, `Anonymous`, `Non finalisée`), cochées par défaut mais inactives tant que l'interrupteur principal reste désactivé
- une réservation est `Anonymous` lorsque le client est `ANONYMOUS`, que le nombre de joueurs vaut zéro ou que le montant payé vaut zéro ; les désattributions et disparitions du planning sont également détectées comme des annulations
- chaque modèle de notification administrateur peut être envoyé directement au compte administrateur pour vérifier son rendu réel, et l'action `Fermer` ne peut plus ouvrir l'application après avoir fermé la notification
- les retours disposent désormais de `Backlog`, `En cours` et `Traité` ; Backlog désature la ligne et devient l'état initial des mémos créés par un administrateur
- les Stats sont toujours reconstruites et comptées par journées civiles `00:00` → `00:00`, même lorsque 4escape renvoie les parties après minuit depuis la page source de la veille
- l'actualisation Stats automatique reprend aujourd'hui et les `7` journées civiles précédentes par défaut, y compris lorsqu'elles traversent un changement de mois ; cette durée est modifiable de `0` à `92` jours
- les réservations Stats sont désormais canonisées par leur identifiant 4escape et dédoublonnées avant les filtres de mois, de futur ou de Game Master, ce qui évite les doubles comptes lors d'un déplacement de partie ou d'un changement de représentation
- une réponse 4escape invalide ne peut plus être prise pour un planning vide : toutes les réponses d'une portée multi-mois sont validées avant une écriture transactionnelle, afin de conserver l'historique antérieur en cas d'échec
- les timestamps 4escape portant explicitement `Z` ou un décalage sont convertis dans `APP_TIMEZONE` même lorsqu'ils utilisent un espace à la place de `T`, et les classes CSS de statut ne sont jamais prises pour des identifiants de réservation
- toute suppression de parties déjà présentes provoquée par une réponse pourtant valide est acquise une seconde fois ; deux réponses différentes conservent l'historique au lieu de risquer un sous-comptage
- la migration de réparation reconstruit l'historique Stats ambigu, tandis que les réponses lentes d'un ancien mois/établissement ne peuvent plus écraser la sélection courante dans l'interface
- chaque ligne de synchronisation Admin propose `Forcer actualisation` ; Planning de la journée, cache Planning et Stats exposent aussi leur portée modifiable, respectivement `0` jour passé, `3` semaines calendaires au total et `7` jours passés par défaut
- les backfills Stats identiques déclenchés par plusieurs rafraîchissements de vue sont fusionnés, tandis qu'une actualisation forcée reste mise en file et respecte exactement la durée saisie

- lors d'un rechargement ou d'une tentative de connexion impossible à cause d'un problème de communication, l'écran de connexion affiche au premier plan `4GMs n’arrive pas à communiquer correctement avec le service distant`, puis `Veuillez utiliser 4escape en attendant !`, avec le code HTTP de diagnostic
- le même message de repli est affiché au premier plan dans Planning lorsqu'une erreur `502` remonte depuis le service distant
- les confirmations et erreurs de la modale `Disponibilités` sont affichées avec un fond opaque directement entre son en-tête et le champ `Jour`
- la journée opérationnelle en cours (`06:00` → `06:00` le lendemain) est rafraîchie indépendamment, toutes les `10 minutes` par défaut
- le cache planning multi-semaines de tous les GMs reste rafraîchi toutes les `30 minutes` par défaut
- `Admin > Personnalisation > Synchronisation automatique` expose séparément ces deux fréquences, puis Stats, Game Masters et Tâches/types de disponibilité
- `Admin > Logs` est paginé à `20` lignes par défaut ; la taille de page peut être changée et est mémorisée dans le navigateur
- les logs peuvent être recherchés par titre/catégorie ou message, avec un menu de suggestions alimenté automatiquement par les catégories réellement présentes
- les requêtes API mutantes et les réponses API en erreur sont journalisées automatiquement sans enregistrer les corps, mots de passe ou cookies
- les synchronisations automatiques des Game Masters disposent maintenant de logs de début, succès et erreur, comme les autres tâches importantes
- de nouveaux tests couvrent le remplacement partiel du cache planning, la frontière `06:00`, les deux fréquences de planning et la pagination/recherche des logs
- un échec d'une synchronisation planning automatique ou au démarrage reste journalisé et conserve le cache précédent sans pouvoir arrêter le backend à cause d'un rejet de Promise non géré
- `Admin > Historique` affiche jusqu’aux 10 dernières actions Push `Envoyées` et aux 10 dernières notifications `Reçues` correspondant aux filtres ; les notifications reçues indiquent leur origine (`Serveur` ou email utilisateur), tandis que les actions utilisateur regroupent leurs destinataires dans une modale
- les onglets et titres de sections de `Paramètres` et `Admin` utilisent désormais des émojis, et les sections distinctes sont séparées par un trait de 2 px reprenant la couleur principale choisie dans les préférences

## État de la v1.0.6

La v1.0.6 enrichit les commandes du planning et fiabilise les messages d'erreur :

- le filtre `Parties réservées` est maintenant mémorisé pour chaque compte, comme le choix de vue
- l'en-tête du planning est réorganisé selon la largeur disponible : établissements en premier, identité GM et créneaux attribués, puis type de vue, dernière mise à jour et filtres ; les tablettes basculent vers la disposition mobile dès que la ligne devient trop dense
- une nouvelle ligne `Actions` propose `Disponibilités` ; cette action utilise exclusivement les identifiants personnels 4escape enregistrés par l'utilisateur et reste grisée avec une aide explicite tant qu'ils ne sont pas disponibles
- la modale `Disponibilités` s'ouvre par défaut sur le lundi suivant le prochain lundi, mémorise les derniers horaires/tâche/type choisis et permet de créer, modifier ou supprimer le créneau du GM actuellement sélectionné dans 4GMs
- les erreurs provenant des appels à 4GMs sont normalisées en français et affichent systématiquement leur code HTTP ; les erreurs réseau comme `Failed to fetch` deviennent notamment un message de connexion compréhensible
- `Admin > Personnalisation > Synchronisation automatique` affiche Plannings, Stats, Game Masters et Tâches/types de disponibilité à la suite, avec le même éditeur flexible de fréquence pour chaque actualisation
- `Admin > Personnalisation > Notifications > Changement de statut d'une réservation` accepte la variable `{nb_joueurs}`
- `Voir en tant que` recharge immédiatement le planning, l'identité 4escape, les paramètres et les Stats du compte simulé ; `Revenir Admin` recharge de la même façon le contexte administrateur précédent
- les tests utilisent un rendu terminal compact et le numéro de version est centralisé au minimum de fichiers

## État de la v1.0.5

La v1.0.5 enrichit les informations affichables dans le planning et ajoute le filtre de réservations :

- `Paramètres > Vue du planning` propose désormais les champs optionnels `Icônes associées` et `Commentaire`
- les icônes d'une réservation réutilisent la même extraction 4escape/Cloudinary que celle déjà utilisée dans les Stats et sont placées en avant-dernière position lorsqu'elles existent
- le commentaire provient de `booking.observations` dans la réponse `/admin/planning/json` et est toujours affiché en dernier sur une ligne dédiée, en vue Cartes, Tableau comme Timeline
- une ligne `Filtres` apparaît sous `Cartes / Tableau / Timeline` avec le bouton `Parties réservées` ; lorsqu'il est actif, il passe en vert et masque les créneaux non réservés dans les trois vues
- une journée sans aucune réservation disparaît entièrement tant que le filtre est actif, tandis que le résumé d'une journée conservée garde son compteur d'origine
- l'alignement des icônes associées est corrigé dans la vue Timeline sur ordinateur et mobile ; le commentaire de la vue Tableau reste visuellement rattaché à sa réservation
- le cache SQLite du planning conserve maintenant les icônes et commentaires ; une base existante est migrée automatiquement et un prochain passage de synchronisation recharge ces nouvelles données
- les tests couvrent le parsing, la persistance des préférences, le cache et le rendu des trois vues

## État de la v1.0.4

La v1.0.4 rend les mises à jour plus lisibles pour les utilisateurs et plus difficiles à publier sans documentation :

- un clic sur le logo 4GMs du header affiche la version installée, la date de dernière mise à jour et la signature du développeur

## État de la v1.0.3

La v1.0.3 améliore l’accompagnement autour des notifications et les retours administrateur :

- le texte d’aide aux notifications rappelle simplement que 4GMs peut recevoir une notification application fermée et qu’il faut autoriser son activité en arrière-plan sur mobile
- un administrateur peut prévisualiser dans la modale d’aide les instructions prévues pour iPhone/iPad, Android, Samsung Galaxy, Google Pixel, Xiaomi/Redmi/POCO, Windows, macOS et les autres appareils ; l’appareil détecté reste sélectionné par défaut
- `Admin > Retours` propose désormais `Ajouter` pour créer un mémo associé au compte administrateur, automatiquement placé en statut `À traiter`

## État de la v1.0.2

La v1.0.2 finalise les règles de navigation et de notification autour des réservations :

- un clic vers 4escape sur une session démarrant entre `00:00` et `05:59` ouvre systématiquement le planning 4escape de la veille, y compris depuis les Stats et lorsque 4GMs affiche le planning en journée civile
- toutes les catégories de notifications sont désactivées par défaut pour un utilisateur qui n'a encore enregistré aucune préférence
- les changements de statut observés entre deux snapshots déclenchent désormais une notification à chaque transition (`Non réservé`, `Paiement incomplet`, `Réservé`, `En cours`), avec `{date}` et `{statut_precedent}` disponibles dans la personnalisation
- une réservation dont le client est `ANONYMOUS` est affichée comme `En cours`
- l'action `Ouvrir réservation` d'une notification ouvre Plannings, replie les autres journées, centre la réservation concernée et la fait clignoter trois fois avec la couleur principale de l'utilisateur
- Web Push utilise une durée de vie plus longue et une priorité haute ; Paramètres > Notifications propose aussi une aide adaptée au téléphone détecté pour vérifier les autorisations système et les restrictions de batterie lorsque la PWA est installée
- les nouveaux retours utilisateurs déclenchent une notification Push administrateur personnalisable ; le nombre de retours non traités apparaît également directement sur le bouton `Admin`

## État de la v1.0.1

La v1.0.1 simplifie le texte d’information concernant la sauvegarde des identifiants 4escape, sans modifier leur stockage ni leur chiffrement.

## État de la v1.0.0

La v1.0.0 stabilise la première version de production de 4GMs sans modifier les règles métier sensibles de dates et d'heures. Elle ajoute notamment :

- nouveau texte d'aide pour les alertes entre Game Masters dans `Paramètres > Notifications`
- champs optionnels `Téléphone de la réservation` et `Adresse mail de la réservation` dans `Paramètres > Vue du planning` ; le backend lit directement `booking.customer.user.phone_mobile` et `booking.customer.user.email` dans `/admin/planning/json`, puis les affiche sous forme de liens `tel:` et `mailto:`
- extraction et affichage dans `Stats` des photos signalées par `bookingIcons` dans `/admin/planning/json` : les marqueurs entièrement en majuscules (`ICON_PHOTO`, `AVATAR`, `VOUCHER_USED`...) sont ignorés et les autres valeurs deviennent des URLs Cloudinary 4escape
- onglet `Admin > Personnalisation` regroupant les fréquences de synchronisation et l'édition mobile-first des notifications Push : provenance, titre, contenu avec retours à la ligne conservés, action au clic sur la notification et jusqu'à deux boutons d'action (`Ouvrir 4GMs`, `Fermer la notification`, et `Envoyer « J'arrive » à ceux sur place` pour les alertes GM)
- ordre personnel des établissements modifiable depuis `Paramètres > Établissements`, partagé avec la vue Plannings ; date, heure de début et salle restent toujours affichées tandis que les champs optionnels sont configurables
- nouvel onglet utilisateur `Retours` pour envoyer bugs, demandes de fonctionnalités ou conseils, avec triage administrateur `À traiter` / `Traité` / suppression et compteur des retours non traités
- les photos de réservation affichées dans Stats utilisent un fond rond blanc/gris discret pour rester lisibles quel que soit le thème
- codes d'inscription déplacés directement dans la carte du bon établissement ; les onglets Admin séparés `Inscriptions` et `Synchronisation` sont supprimés
- `Admin > Comptes` enrichi d'une ligne `Voir en tant que` : choix direct d'un compte enregistré ou aperçu `Nouveau` avec les mêmes données/préférences que l'administrateur mais sans ses droits d'administration
- workflow GitHub Actions unique pour les contrôles qualité et la publication Docker, sans double build applicatif
- publication automatique d'une image Docker versionnée sur GitHub Container Registry à chaque push sur `master` ou `main`
- tags Docker publiés pour la version exacte, la version mineure, la version majeure et `latest`
- proposition explicite d’installation de la PWA directement sur la page de connexion, avec bouton natif lorsque le navigateur le permet et instructions de repli sur iPhone/iPad ou autres navigateurs ; l’installation est recommandée pour bénéficier au mieux de toutes les fonctionnalités
- sortie Vitest rendue plus lisible avec le reporter compact `dot` et des diffs volumineux tronqués au lieu d’afficher des fichiers source entiers lors d’un échec
- version applicative, Service Worker, documentation et tests alignés sur `1.0.0`

Les fonctionnalités précédentes restent incluses : affiliations par code d'escape, vérification d'identité 4escape, cache planning global, synchronisations Plannings/Stats, Stats M/M-1/M-2, rémunération par salle, SSE, Web Push, logs, préférences d'affichage et thèmes personnalisables.

## Architecture

```text
4gms/
├── public/
│   ├── icons/
│   ├── favicon.svg
│   ├── logo.svg
│   ├── logo-light.svg
│   ├── manifest.webmanifest
│   └── sw.js
├── src/
│   ├── backend/
│   │   ├── jobs/
│   │   ├── lib/
│   │   ├── routes/
│   │   ├── services/
│   │   ├── app.ts
│   │   ├── config.ts
│   │   ├── server.ts
│   │   └── types.ts
│   └── frontend/
│       ├── components/
│       ├── views/
│       ├── App.vue
│       ├── api.ts
│       ├── main.ts
│       ├── planningPreferences.ts
│       ├── planningStorage.ts
│       ├── push.ts
│       ├── styles.css
│       └── types.ts
├── tests/
├── .github/workflows/ci.yml
├── Dockerfile
├── docker-compose.yml
├── package.json
└── README.md
```

Le frontend et le backend vivent dans le même repository et le même projet Node.js.

En développement :

- Vite sert le frontend sur `http://localhost:5173`
- `/api/*` est proxifié vers Fastify sur `http://localhost:3000`

En production :

- Vite compile dans `dist/frontend`
- TypeScript compile le backend dans `dist/backend`
- Fastify sert le frontend compilé et l'API
- un seul port HTTP est nécessaire

## Règle API

Toutes les routes backend commencent obligatoirement par `/api`.

Routes principales :

```text
GET    /api/health

GET    /api/setup/status
POST   /api/setup

POST   /api/auth/register
POST   /api/auth/login
POST   /api/auth/logout
POST   /api/auth/revert-admin
GET    /api/auth/me

GET    /api/planning/locations
POST   /api/planning/locations/:id/verify
PUT    /api/planning/locations/:id/profile
GET    /api/planning/locations/:id/schedule
GET    /api/planning/locations/:id/items/:cacheKey
GET    /api/planning/locations/:id/bookings/:bookingId
GET    /api/planning/locations/:id/availability?date=YYYY-MM-DD
PUT    /api/planning/locations/:id/availability
DELETE /api/planning/locations/:id/availability

GET    /api/stats/locations/:id

GET    /api/settings
PUT    /api/settings/planning
POST   /api/settings/affiliations
PUT    /api/settings/locations/:id/notifications

GET    /api/alerts/context
POST   /api/alerts
POST   /api/alerts/arriving

GET    /api/push/public-key
POST   /api/push/subscriptions
DELETE /api/push/subscriptions
POST   /api/push/test

GET    /api/admin/locations
POST   /api/admin/locations
POST   /api/admin/locations/test
PUT    /api/admin/locations/:id
DELETE /api/admin/locations/:id
POST   /api/admin/locations/:id/test
POST   /api/admin/locations/:id/sync-members
POST   /api/admin/locations/:id/sync-planning

POST   /api/admin/impersonate
GET    /api/admin/users
PUT    /api/admin/users/:id
DELETE /api/admin/users/:id
GET    /api/admin/notifications/history

PUT    /api/admin/locations/:id/registration-code
PUT    /api/admin/settings/planning-sync
PUT    /api/admin/settings/stats-sync
PUT    /api/admin/settings/other-syncs/:key
PUT    /api/admin/settings/notifications
POST   /api/feedback
GET    /api/admin/feedback
GET    /api/admin/feedback/count
PUT    /api/admin/feedback/:id
DELETE /api/admin/feedback/:id

GET    /api/admin/logs
GET    /api/admin/logs/settings
PUT    /api/admin/logs/settings
GET    /api/admin/logs/export
```

## Installation locale

Prérequis :

- Node.js 22.12 minimum
- npm

Installation :

```bash
npm install
```

Le premier `npm install` génère `package-lock.json`. Il doit ensuite être commité afin de figer les versions réellement installées.

Vérification complète :

```bash
npm run check
```

Développement :

```bash
npm run dev
```

`npm run dev` lance automatiquement avant les serveurs :

1. typecheck
2. tests
3. build frontend
4. build backend

Si une vérification échoue, le serveur de développement ne démarre pas.

Interface :

```text
http://localhost:5173
```

## Configuration

Un fichier `.env` à la racine est chargé automatiquement s'il existe.

Variables disponibles :

```text
HOST=0.0.0.0
PORT=3000
DATA_DIR=./data
COOKIE_SECURE=false
SESSION_TTL_DAYS=30
APP_TIMEZONE=Europe/Paris
APP_ENCRYPTION_KEY=
VAPID_SUBJECT=mailto:noreply@4gms.local
```

`APP_ENCRYPTION_KEY` est optionnel. S'il n'est pas défini, une clé est générée dans le volume persistant.

`VAPID_SUBJECT` est le contact déclaré aux services Web Push. En production, utiliser de préférence une adresse ou une URL valide appartenant à l'exploitant de l'instance.

## Premier lancement

Quand aucun utilisateur n'existe, l'application affiche directement la création du premier compte.

Il faut renseigner :

- email
- mot de passe
- confirmation du mot de passe

Aucun code d'inscription n'est demandé pour ce premier compte.

Le premier compte devient administrateur.

Les comptes suivants utilisent un code d'inscription propre à un escape, configuré directement dans la carte correspondante de `Admin > Établissement`. Un seul code est actif par établissement : le bouton `Régénérer` remplace et enregistre immédiatement la valeur précédente. Le code actif est conservé chiffré afin que l’administrateur puisse le réafficher et le copier ; son hash reste utilisé pour la validation. Ce code crée l’affiliation locale à cet escape ; la vérification avec les identifiants personnels 4escape reste nécessaire ensuite.

Le code possède exactement 8 caractères alphanumériques, affichés sous la forme :

```text
AB12-CD34
```

Le tiret n'a pas besoin d'être saisi.

## Navigation

Après chaque connexion, l'onglet ouvert par défaut est toujours `Plannings`, administrateur ou non.

Sur desktop, les onglets sont affichés en haut.

Sur mobile, une navigation adaptée reste disponible en bas.

Tous les utilisateurs disposent de :

- `Plannings`
- `Stats`
- `Paramètres`

Les administrateurs disposent en plus de :

- `Admin`

## Configuration 4escape

Un administrateur peut enregistrer plusieurs plateformes.

Le formulaire standard accepte le sous-domaine et complète automatiquement :

```text
https://<sous-domaine>.4escape.io
```

Un domaine personnalisé reste disponible exceptionnellement.

Pour une plateforme donnée, 4GMs détecte tous les locaux disponibles sur la page de connexion et les conserve ensemble. Aucun choix manuel d'un unique local n'est nécessaire.

Les credentials 4escape administrateur utilisés pour la synchronisation globale :

- transitent uniquement vers le backend 4GMs via HTTPS en production
- ne sont jamais renvoyés en clair au frontend après sauvegarde
- sont chiffrés en AES-256-GCM dans SQLite

Chaque utilisateur doit également vérifier une première fois son affiliation avec son propre compte 4escape avant de consulter le planning d’une plateforme. Ces identifiants personnels ne sont **pas conservés par défaut**. Si l’utilisateur coche explicitement `Sauvegarder mes identifiants`, ils sont chiffrés en AES-256-GCM et restent récupérables par le backend uniquement pour les actions lancées par cet utilisateur, par exemple reconnecter son navigateur à 4escape et ouvrir le planning à la date d’une réservation. Comme ils doivent pouvoir être déchiffrés pour reconnecter 4escape, ils ne peuvent pas être hashés.

Lorsqu'un utilisateur ouvre un lien de salle vers le planning 4escape, 4GMs utilise les identifiants personnels enregistrés pour reconnecter son navigateur à 4escape. Le `returnTo` envoyé à 4escape contient uniquement `/admin/planning?date=YYYY-MM-DD`. Comme 4escape range les sessions de `00:00` à `05:59` dans le planning de la veille, cette date est automatiquement reculée d’un jour pour ces sessions, aussi bien depuis Plannings que depuis Stats. Aucun helper navigateur et aucun clic automatique sur un événement 4escape ne sont utilisés.

La clé de chiffrement est soit fournie via `APP_ENCRYPTION_KEY`, soit générée dans :

```text
/data/secrets/app-encryption-key
```

Cette clé doit être sauvegardée avec la base SQLite.

## Intégration 4escape

L'intégration actuelle reproduit les requêtes HTTP observées dans l'interface Web 4escape, sans Playwright.

Flux utilisé :

1. `GET /login`
2. découverte de tous les `premise`
3. `POST /login`
4. conservation du cookie de session uniquement côté backend
5. `GET /admin/rooms/members`
6. `GET /admin/planning?date=YYYY-MM-DD`
7. extraction des salles et de `window.App.BookingData.members`
8. `POST /admin/planning/json` en `application/x-www-form-urlencoded`
9. une requête `timelineDay` par journée avec tous les `premises[]` du site dans la même requête

Le parseur utilise notamment les formes réellement observées :

- `slot.game_master`
- `booking.game_master`
- classes `gamemaster-*`
- `nbPlayers`
- `nbTeams`
- `booking.customer.user.name.full`
- `booking.customer.user.phone_mobile` pour le téléphone de réservation, avec les autres formes de téléphone et liens HTML `tel:` conservés en fallback
- `booking.customer.user.email` pour l'adresse mail de réservation
- `bookingIcons` pour les photos de réservation : les tokens entièrement en majuscules sont des marqueurs 4escape et sont ignorés ; les autres IDs sont transformés en `https://res.cloudinary.com/forescape/image/upload/dpr_auto,f_auto/<ID>`
- fragments HTML et autres métadonnées structurées d'image (`photo`, `image`, `picture`, `attachment`, etc.) conservés en fallback, avec exclusion des avatars et des visuels de salle
- `booking.order.aggregate_amount_due`
- `booking.order.reference`
- `booking.order.source`

Les événements annulés ou archivés sont ignorés.

L'intégration est isolée dans :

```text
src/backend/services/fourEscapeClient.ts
```

## Cache et synchronisation du planning

Le planning n'est plus récupéré depuis 4escape à chaque ouverture par un utilisateur.

Le fonctionnement est maintenant :

```text
4escape
  ↓
synchronisation par établissement
  ↓
planning_cache SQLite
  ↓
filtrage local selon le GM connecté
  ↓
frontend
```

Conséquences :

- ouvrir `Plannings` ne contacte pas 4escape
- changer d'établissement lit uniquement SQLite
- plusieurs utilisateurs d'un même établissement partagent le même snapshot
- le dernier snapshot reste affiché pendant une nouvelle synchronisation
- une erreur 4escape ne détruit jamais le dernier cache valide

### Fenêtre synchronisée

La période commence aujourd'hui et se termine après la dernière journée opérationnelle du dimanche des semaines conservées, soit le lundi à `06:00`. Les parties du lundi entre `00:00` et `05:59` restent ainsi rattachées au dimanche sans être tronquées. En préférence civile `00:00`, ce lundi terminal incomplet n'est pas affiché comme une journée séparée : seuls les jours intégralement couverts par le cache sont visibles.

Exemple au lundi 10 août 2026 :

```text
10 août → 30 août inclus
```

### Synchronisation automatique

Dans `Admin > Personnalisation > Synchronisation automatique`, **toutes** les actualisations sont présentées à la suite avec le même éditeur :

- `Planning de la journée` : par défaut toutes les `10 minutes`, pour la journée opérationnelle `06:00` → `06:00`, avec `0` journée opérationnelle précédente en plus
- `Plannings en cache` : par défaut toutes les `30 minutes`, pour `3` semaines calendaires au total, semaine courante comprise, pour tous les GMs
- `Stats` : par défaut toutes les `30 minutes`, pour la journée civile en cours et les `7` journées civiles précédentes
- `Game Masters` : par défaut tous les jours à `06:00`
- `Tâches et types de disponibilité` : par défaut chaque lundi à `06:00`

Pour chaque ligne, l'administrateur peut choisir :

- tous les `N mois`, avec jour du mois et heure
- toutes les `N semaines`, avec jour de la semaine et heure
- tous les `N jours`, avec heure
- toutes les `N heures`
- toutes les `N minutes`
- une expression `CRON` à 5 champs utilisant des valeurs, listes, plages ou pas simples comme `*/N`, avec un lien d'aide vers crontab.guru ; les extensions que le moteur interne ne sait pas exécuter sont refusées à l'enregistrement

Les cinq tâches sont vérifiées chaque minute afin qu'un horaire calendrier ou CRON puisse démarrer à la minute exacte. Un créneau quotidien, hebdomadaire ou mensuel raté pendant un arrêt est rattrapé au redémarrage au lieu d'attendre la période suivante. La journée à récupérer est résolue lorsque le travail démarre réellement dans sa file, donc une attente traversant minuit ou `06:00` ne valide jamais l'ancienne journée. Les anciennes valeurs de Planning, Stats, Game Masters ou catalogue enregistrées uniquement comme intervalle en minutes restent compatibles et sont converties automatiquement au chargement.

Le dernier essai automatique est mémorisé séparément du dernier succès. Une erreur 4escape conserve donc le cache et le checkpoint de rattrapage, puis la tâche attend sa prochaine échéance configurée au lieu de recommencer toutes les minutes.

Un rafraîchissement Game Masters qui ne trouve soudainement aucun membre est considéré comme invalide et conserve la liste précédente. Les backfills Stats demandés par le polling appliquent eux aussi un court délai après un échec, afin qu'une panne 4escape ne déclenche pas un nouveau remplissage complet toutes les 20 secondes.

Chaque ligne possède aussi un bouton `Forcer actualisation`. Les portées de `Planning de la journée` (`0` à `30` jours précédents), `Plannings en cache` (`1` à `4` semaines calendaires) et `Stats` (`0` à `92` jours précédents) sont modifiables sur place. Le bouton utilise immédiatement la valeur affichée sans l'enregistrer ; `Enregistrer` conserve ensemble la planification et la portée pour les prochains passages automatiques.

La date de dernière synchronisation réussie et la dernière erreur éventuelle restent conservées en base.

## Vues du planning

Trois vues existent, dans cet ordre :

- `Timeline` : lecture chronologique compacte par journée
- `Cartes` : lecture détaillée mobile-first
- `Tableau` : comparaison dense réservée aux écrans d'au moins 980 px

Le choix est persisté pour le compte. Si `Tableau` était la dernière vue choisie et que l'utilisateur ouvre 4GMs sur un écran inférieur à 980 px, ou réduit ensuite la fenêtre sous ce seuil, 4GMs sélectionne et mémorise automatiquement `Timeline`. Le bouton `Parties réservées` est lui aussi persisté.

La date, l'heure de début et la salle sont toujours affichées. Les cases configurables sont proposées dans cet ordre :

- état de la réservation — activé par défaut
- nom de la réservation — activé par défaut
- paiement — activé par défaut
- nombre de joueurs — activé par défaut
- téléphone de la réservation — activé par défaut, avec appel direct via `tel:` lorsqu'il est disponible
- icônes associées — activé par défaut
- commentaire — activé par défaut
- adresse mail de la réservation — désactivé par défaut, avec ouverture directe via `mailto:` lorsqu'elle est disponible
- heure de fin — désactivée par défaut

Lorsqu'une réservation contient plusieurs commentaires, 4GMs accepte les variantes structurées ou historiques renvoyées par 4escape, supprime les doublons puis les affiche du plus ancien au plus récent. Chaque entrée est précédée de son heure sous la forme `- HH:mm contenu` ; `--:--` est utilisé uniquement lorsque la source ne fournit aucune heure exploitable.

L'ouverture du planning 4escape n'est plus une option d'affichage : le lien est toujours disponible implicitement sur la salle lorsque l'utilisateur dispose de ses identifiants personnels.

### Actions du planning

Sous les vues et les filtres, la ligne `Actions` regroupe les opérations avancées exécutées avec le **compte 4escape personnel de l'utilisateur connecté**. Un bouton nécessitant ces accès reste grisé tant que les identifiants n'ont pas été enregistrés dans `Paramètres > Établissements > Accès personnel 4escape` ; sur ordinateur une aide apparaît au survol et sur mobile au toucher.

L'action `Disponibilités` :

- ouvre un sélecteur de date mobile-first, initialisé sur le lundi qui suit le prochain lundi
- recharge immédiatement la journée à chaque changement de date
- recherche le GM actuellement sélectionné dans 4GMs en priorité grâce à son identifiant 4escape, avec le nom normalisé comme repli
- permet de modifier l'heure de début et de fin par pas de 5 minutes, la tâche, le type de disponibilité et les commentaires
- affiche la date sous la forme `lun. jj/mm/aaaa` et ouvre le picker natif lorsque l'utilisateur clique n'importe où dans le champ, comme pour les deux champs d'heure
- mémorise localement, par établissement et par GM, les derniers horaires, la dernière tâche et le dernier type de disponibilité choisis afin de les reproposer lors d'une future création ; une disponibilité existante reste toujours prioritaire
- affiche `Créer` lorsqu'aucun créneau n'existe et `Modifier` lorsqu'une disponibilité est déjà présente
- affiche une confirmation verte après une création/modification réussie et une alerte rouge avec explication en cas d'échec
- crée un créneau si aucun n'existe, met à jour le `slotId` existant sinon, et propose sa suppression uniquement lorsqu'un créneau existe déjà
- signale explicitement un refus de suppression lié aux droits administrateur du compte 4escape utilisé

Le backend reproduit les appels de l'interface 4escape vers `/admin/planning-organization/json`, `/admin/planning-organization/slot-update-json`, `/admin/planning-organization/slot-remove-json` et `/admin/slots/organization-add`. Les cookies fournis dans des captures réseau ne sont jamais stockés : 4GMs ouvre sa propre session avec les identifiants chiffrés de l'utilisateur.

Les listes `Tâche` et `Type de disponibilité` sont extraites de `window.App.BookingData.tasks` et `window.App.BookingData.slotAccountStatus`, puis mises en cache par établissement. Le rafraîchissement automatique par défaut est hebdomadaire, le lundi à `06:00`.

Chaque journée est repliable. Toutes sont fermées au chargement sauf la journée Game Master courante ou la prochaine qui contient des créneaux. La journée métier va par défaut de 06:00 à 05:59 le lendemain, de sorte qu’une partie à 01:00 reste rattachée à la veille. L’utilisateur peut repasser à une journée civile démarrant à minuit depuis Paramètres. Le premier panneau affiché est toujours cette journée courante : les groupes devenus antérieurs sont retirés, mais toutes les sessions réellement rattachées au jour conservé restent présentes, quelle que soit leur heure civile.

Une page `timelineDay` datée J dans 4escape couvre en réalité J 06:00 → J+1 06:00. Le client 4escape convertit donc chaque fenêtre métier demandée en pages source, fusionne leurs résultats puis recoupe les sessions sur leur véritable heure locale de début. Une synchronisation complète lancée après 06:00 redemande ainsi la page précédente nécessaire aux sessions civiles de 00:00 à 05:59. Les clés de journée renvoyées au frontend sont calculées dans `APP_TIMEZONE`, sans dépendre du fuseau du navigateur.

La vue Cartes utilise 2 colonnes sur mobile, 3 sur tablette et 4 sur desktop. Lorsqu'une journée ne contient qu'une seule session visible, cette carte occupe toute la largeur disponible, quel que soit le breakpoint.

## Paramètres utilisateur

L'onglet `Paramètres` permet à chaque utilisateur de :

- choisir son identité GM pour chaque établissement
- activer ou désactiver les notifications pour chaque établissement
- choisir séparément les notifications `Réservée`, `Annulation`, `Anonymous` et `Non finalisée` sous `Réservations de mes créneaux` ; elles sont toutes précochées mais restent désactivées tant que l'interrupteur principal est coupé
- choisir si les alertes d’autres GMs sont reçues pendant sa journée de travail opérationnelle
- activer un rôle responsable/soutien sur des jours choisis ; aucune catégorie ni aucun jour n’est coché par défaut
- tester les notifications Push avec réparation automatique de la subscription courante si elle est devenue invalide
- choisir sa vue de planning
- choisir les champs affichés
- choisir une journée Game Master `06:00 → 05:59` ou une journée civile

Les préférences d’affichage sont enregistrées dès le clic et diffusées immédiatement à la vue Plannings déjà montée, sans rechargement de page.

Les établissements sont repliés par défaut lorsqu’il y en a plusieurs. Leur résumé affiche uniquement le nom de l’établissement. Avant vérification de l’affiliation, un avertissement explique qu’une connexion 4escape est nécessaire pour charger l’identité GM. Le même panneau permet ensuite de vérifier l’accès personnel et, uniquement sur opt-in, de conserver des identifiants chiffrés pour les actions avancées.

La section `Préférences` permet aussi de choisir la couleur principale sombre : rouge par défaut, violet, orange, vert ou bleu.

## Notifications Web Push

Les notifications de réservation sont déclenchées à chaque changement effectivement observé entre deux snapshots. Une réservation est considérée `Anonymous` et affichée `En cours` lorsque son client est `ANONYMOUS`, son nombre de joueurs vaut `0` ou son montant payé vaut `0 €`. Le rapprochement par identifiant stable permet de distinguer un déplacement d'une disparition ; une désattribution du GM ou une partie supprimée du planning est traitée comme une annulation.

Sous l'interrupteur principal `Réservations de mes créneaux`, quatre sous-catégories peuvent être activées indépendamment :

- `Réservée` : Non réservé → Paiement incomplet/Réservé, ou En cours → Réservé
- `Annulation` : retour à Non réservé, désattribution du GM ou disparition du planning
- `Anonymous` : Non réservé → En cours
- `Non finalisée` : Anonymous → Non réservé

Les quatre sous-catégories valent `ON` par défaut mais sont grisées et sans effet tant que l'interrupteur principal, lui-même `OFF` par défaut, n'est pas activé.

Pour recevoir une notification :

1. l'utilisateur doit avoir sélectionné son identité GM pour l'établissement
2. il doit activer les notifications pour cet établissement
3. le navigateur doit autoriser les notifications
4. une subscription Push doit être enregistrée pour l'appareil

Les clés VAPID sont générées une seule fois et stockées dans :

```text
/data/secrets/vapid.json
```

Elles doivent être sauvegardées avec le reste du volume `/data`.

Les subscriptions invalides renvoyant HTTP 404 ou 410 sont supprimées automatiquement. Les envois utilisent une TTL de 24 heures et une urgence `high` afin de laisser au service Push davantage de temps pour réveiller un appareil en veille. La livraison finale reste soumise aux règles du système mobile et du navigateur ; une aide mobile-first dans `Paramètres > Notifications` détecte la plateforme/modèle lorsque le navigateur l’expose et indique où vérifier notifications, batterie et activité en arrière-plan. Les administrateurs peuvent aussi prévisualiser les instructions de chaque famille d’appareil prise en charge depuis cette même modale.

### HTTPS

Web Push et Service Workers nécessitent un contexte sécurisé. `localhost` est accepté pour le développement, mais un déploiement distant doit être servi en HTTPS.

### iPhone / iPad

Sur les versions d'iOS/iPadOS prenant en charge Web Push pour les Web Apps, la PWA doit généralement être ajoutée à l'écran d'accueil avant de pouvoir recevoir des notifications Push.

## Game Masters

Les GMs sont récupérés lors de l'ajout/modification d'une plateforme et mis en cache.

Une synchronisation complète de la liste est également prévue chaque jour à 06:00 dans `APP_TIMEZONE`.

Les identifiants présents dans `window.App.BookingData.members` sont fusionnés afin de retrouver les alias utilisés dans les tableaux `game_master` du planning.


## Statistiques utilisateur

L’onglet `Stats`, placé juste après `Plannings`, réutilise le dernier établissement sélectionné dans l’un ou l’autre onglet. Son affichage lit le cache SQLite immédiatement ; si un mois n’a jamais été synchronisé, le backend lance son remplissage en arrière-plan sans bloquer l’interface.

Mois disponibles :

- mois courant
- M-1
- M-2

Le mois courant est sélectionné par défaut. Le titre `mois/année` est accompagné du nombre total de parties trouvées pour l’utilisateur.

Deux vues sont disponibles :

- `Par salle` : nombre de parties salle par salle avec les sessions les plus récentes en premier
- `Jour par jour` : les journées civiles sont triées de la plus récente à la plus ancienne, les sessions d'une journée suivent le même ordre, et seule la journée la plus récente est ouverte par défaut

Chaque ligne de réservation affiche aussi les photos associées renvoyées par 4escape. La source prioritaire est `bookingIcons` du JSON Planning : les marqueurs entièrement en majuscules sont ignorés et chaque autre valeur est utilisée comme identifiant public Cloudinary. Les avatars et visuels non liés à la réservation restent volontairement exclus.

Les Stats n’utilisent jamais la limite `06:00` pour leur regroupement : une journée Stats va toujours de `00:00` à `23:59` et une partie est rattachée à la date de son heure de début. En revanche, le clic qui ouvre 4escape tient compte de sa propre règle : une partie démarrant avant `06:00` ouvre le planning 4escape de la veille.

Pour éviter toute confusion, une partie dont la date civile diffère de la page source 4escape affiche uniquement dans Stats une petite chip outlined, placée au-dessus de l'heure et colorée avec la préférence principale : `Le jj/mm sur 4escape`.

La récupération applique le même contrat source que le Planning : pour reconstruire une journée civile, elle demande notamment la page 4escape précédente qui porte les sessions de 00:00 à 05:59, fusionne les pages adjacentes et filtre ensuite exclusivement sur le vrai début local dans `[00:00, 00:00 le lendemain[`. La date de la page 4escape n’est jamais utilisée pour classer ou compter une partie.

### Synchronisation Stats

Valeur par défaut : `30 minutes`, réglable indépendamment du planning dans `Admin > Personnalisation` avec le même champ éditable et les mêmes suggestions. Chaque passage automatique reprend la journée civile courante et les `7` journées précédentes par défaut ; cette portée est réglable de `0` à `92` jours.

Lorsqu’un mois n’a jamais été synchronisé :

- mois courant : récupération du `1er` jusqu’à aujourd’hui inclus
- M-1 et M-2 : récupération du premier au dernier jour du mois

Après ce remplissage, le backend réactualise à chaque cycle la portée glissante configurée. Elle peut traverser un changement de mois : les derniers jours du mois terminé continuent donc à refléter une annulation, un déplacement ou une modification tardive du planning. Après une interruption, la portée est temporairement élargie jusqu'à la dernière journée synchronisée afin de combler les jours manqués, dans la limite des trois mois visibles.

Une actualisation forcée depuis la ligne Admin respecte au contraire exactement la durée affichée : `N` signifie `[aujourd'hui-N à 00:00, demain à 00:00[`. Elle ne déplace pas le checkpoint du dernier succès automatique, afin que le prochain passage planifié conserve son éventuel rattrapage. Toutes les pages source nécessaires sont validées avant que les segments mensuels soient écrits ensemble ; si 4escape renvoie une erreur ou un JSON sans collection de planning explicite, aucune journée ni aucun état de synchronisation n'est effacé. Lorsqu'une réponse valide ferait disparaître une réservation déjà stockée, la plage est relue une seconde fois et n'est appliquée que si les deux acquisitions concordent.

L’historique SQLite utilisé par cet onglet est écrit uniquement par la synchronisation Stats, avec ses fenêtres civiles. Les synchronisations Planning 06:00 → 06:00 n’y écrivent pas. Lorsqu’une évolution du parsing ou des fenêtres peut réparer des mois déjà considérés comme synchronisés, une migration invalide leur état de remplissage une seule fois afin qu’ils soient reconstruits à la prochaine synchronisation ou consultation. La migration de correction des timestamps et identités supprime également les anciennes lignes ambiguës afin qu'elles ne soient jamais affichées pendant ce nouveau remplissage.

Un administrateur dispose également du bouton `Actualiser` dans la vue Stats pour reconstruire entièrement le mois sélectionné. Le bouton `Forcer actualisation` de la ligne Admin sert, lui, à corriger précisément les derniers jours choisis. La dernière synchronisation réussie est mémorisée séparément pour chaque établissement et chaque mois.

## Administration des comptes

`Admin > Comptes` affiche un tableau compact à quatre colonnes : `Compte`, `Rôle`, `Affiliations` et `Action`. Le bouton `Gérer` ouvre une modale qui permet de :

- voir les informations détaillées du compte, ses notifications, appareils et dates d’activité
- modifier son rôle
- modifier ses affiliations aux établissements
- modifier ses identités GM par établissement
- supprimer le compte

La recherche continue de prendre en compte l’email, le rôle, les affiliations, les identités GM, les appareils et les préférences de notifications même lorsque ces informations ne sont pas toutes affichées directement dans le tableau.

La ligne `Voir en tant que` propose `-- Choisir --`, puis `Nouveau`, puis toutes les adresses email enregistrées. Le changement de compte est immédiat. `Nouveau` conserve les données, préférences, affiliations et identité du compte administrateur afin de reproduire sa vue avec les droits d'un utilisateur classique ; `Revenir Admin` restaure ensuite la session administrateur d'origine.

`Admin > Historique` conserve une vue administrateur des notifications Push. Pour les filtres actifs, l'écran affiche au maximum les 10 dernières actions `Envoyées` et les 10 dernières notifications `Reçues`, soit jusqu'à 20 entrées avec `Type de notification : Toutes`. Le champ `Utilisateur` accepte une recherche libre et propose les comptes enregistrés ; `Type de notification` permet de choisir `Toutes`, `Envoyées` ou `Reçues`, et `Statut` permet de choisir `Toutes`, `OK` ou `Error`. La chip `Envoyée` est bleue et la chip `Reçue` verte.

Une notification automatique n'est jamais ajoutée comme `Envoyée` : sa ligne `Reçue` affiche `Serveur -> email_utilisateur`. Lorsqu'une alerte, un retour ou une autre action est déclenchée par un utilisateur, chaque destinataire reçoit sa propre ligne `Reçue` au format `email_expediteur -> email_destinataire`. Côté `Envoyée`, l'action est regroupée pour l'expéditeur au format `email_expediteur -> Plusieurs utilisateurs` ; le bouton ouvre une modale listant tous les destinataires concernés et leur résultat de livraison. `OK` signifie qu'au moins un appareil Push du destinataire a accepté l'envoi ; `Error` signale qu'aucun appareil n'a accepté la notification, notamment lorsqu'aucun appareil Push actif n'est enregistré.

Un administrateur ne peut pas retirer son propre rôle depuis cette page ni supprimer le dernier administrateur.

## Personnalisation administrateur

`Admin > Personnalisation` regroupe toutes les actualisations automatiques dans une liste unique et éditable :

- Planning de la journée : `10 minutes` par défaut, avec la journée opérationnelle courante et `0` journée précédente en plus
- Plannings en cache : `30 minutes` par défaut, pour `3` semaines calendaires au total et tous les GMs de chaque établissement
- Stats : `30 minutes` par défaut, avec aujourd'hui et les `7` journées civiles précédentes
- Game Masters : `1 jour` par défaut à `06:00`
- Tâches et types de disponibilité : `1 semaine` par défaut le lundi à `06:00`

Chaque actualisation utilise le même éditeur flexible : tous les X mois/semaines/jours/heures/minutes, ou une expression CRON. Les trois portées chiffrées sont éditables dans leur ligne et toutes les lignes proposent un forçage immédiat. Les planifications sont évaluées chaque minute côté backend. Les anciennes fréquences exprimées uniquement en minutes restent migrées automatiquement lorsque nécessaire.

Le même onglet permet de personnaliser séparément les notifications de changement de statut d’une réservation, les alertes GM, la réponse `J'arrive` et les nouveaux retours utilisateurs. Pour chaque type, l'administrateur peut modifier :

- une provenance optionnelle ajoutée au début du titre
- le titre et le contenu avec variables dynamiques ; les retours à la ligne saisis dans le contenu sont conservés dans la notification envoyée
- le maintien visible de la notification lorsque le navigateur le permet
- zéro, un ou deux boutons d'action
- l'action `4GMs`, qui ouvre l'application
- l'action `Fermer`, qui ferme la notification sans ouvrir l'application
- uniquement sur un changement de statut de réservation, l'action `Ouvrir réservation`, qui ouvre Plannings sur la bonne réservation, replie les autres journées, centre l'élément et le fait clignoter trois fois
- uniquement sur une alerte GM, l'action `J'arrive`, qui appelle le backend en arrière-plan sans ouvrir 4GMs puis envoie la notification `J'arrive` à la même audience filtrée que les alertes GM, à l'exception du GM qui vient de répondre
- le bouton `Tester sur moi`, qui envoie le brouillon actuellement affiché aux appareils Push du compte administrateur sans l'enregistrer

Pour les changements de statut, les variables disponibles incluent notamment `{date}`, `{statut}`, `{statut_precedent}` et `{nb_joueurs}`. Les notifications de nouveaux retours disposent de `{email}`, `{date}` et `{message}` et acceptent les actions génériques `4GMs` / `Fermer`.

Les modèles sont stockés dans SQLite et appliqués côté serveur au moment de l'envoi. Le Service Worker interprète les boutons et exécute soit une navigation, soit une fermeture, soit la réponse `J'arrive`. `Fermer` termine toujours l'action immédiatement, sans ouvrir ni focaliser l'application, même lorsqu'un ancien bouton n'est plus reconnu. La réponse `J'arrive` réutilise les règles d'éligibilité déjà appliquées aux alertes : présence sur le planning dans la fenêtre couverte ou journée de support configurée.

## Retours utilisateurs

Les utilisateurs non administrateurs disposent d’un onglet `Retours` avec un textarea unique pour transmettre un bug, une demande de fonctionnalité ou un conseil. Chaque message est stocké avec l’utilisateur, sa date et son heure.

`Admin > Retours` affiche l’email, la date/heure et une action de consultation sur une seule ligne. Le compteur de l’onglet correspond aux retours non marqués `Traité` et est aussi repris sur le bouton principal `Admin`. Chaque nouveau retour utilisateur peut déclencher une notification Push personnalisable destinée aux administrateurs. Le bouton `Ajouter` permet aussi à un administrateur de créer un mémo avec son propre compte ; ce mémo est directement classé `Backlog` et ne déclenche pas de notification de nouveau retour. Un retour peut être placé en `Backlog` (ligne désaturée), `En cours` (ligne jaune/orange), `Traité` (ligne verte) ou supprimé définitivement.

## Logs

Les logs sont écrits dans :

```text
/data/logs/YYYY-MM-DD.txt
```

Chaque ligne est un objet JSON compact.

Filtres disponibles :

- Info
- OK
- Warning
- Error
- recherche texte sur le titre/catégorie et le message, avec suggestions automatiques des catégories existantes

L'affichage est paginé à `20` lignes par défaut. L'administrateur peut choisir `10`, `20`, `50` ou `100` lignes par page ; ce choix est mémorisé localement dans le navigateur.

Les actions API `POST` / `PUT` / `DELETE` ainsi que les réponses API en erreur sont journalisées automatiquement sous la catégorie `api-request`, sans enregistrer les payloads. Les synchronisations automatiques utilisent également des catégories explicites comme `planning-today-sync`, `planning-sync`, `stats-sync`, `gm-sync` ou `availability-catalog`.

Conservation par défaut :

```text
1 heure
```

Le réglage utilise maintenant :

- un input numérique
- une unité `minutes`, `heures` ou `jours`

La durée totale ne peut pas dépasser 7 jours. Un nettoyage est exécuté au démarrage puis chaque minute afin que la durée choisie soit réellement appliquée même sans ouvrir l’onglet Logs.

L'export ZIP contient les fichiers `.txt` journaliers encore conservés.

Aucun mot de passe 4escape, cookie de session ou token sensible ne doit être écrit dans les logs.

## Stockage persistant

Structure principale :

```text
/data
├── database/
│   └── 4gms.sqlite
├── logs/
│   └── YYYY-MM-DD.txt
└── secrets/
    ├── app-encryption-key
    └── vapid.json
```

Le fichier SQLite utilise WAL.

## Sauvegarde / restauration

Pour une restauration complète, sauvegarder ensemble :

```text
/data/database
/data/secrets
```

Les logs sont facultatifs.

Ne pas restaurer uniquement la base sans les secrets : les credentials 4escape et les subscriptions Push dépendraient de clés qui ne correspondent plus.

## Docker

Build :

```bash
docker build -t 4gms .
```

Docker Compose :

```bash
docker compose up -d --build
```

Le projet utilise un bind mount :

```yaml
- ./data:/data
```

Le conteneur :

- tourne avec un utilisateur non-root
- expose un seul port Web
- possède un `HEALTHCHECK`
- utilise `/api/health`
- conserve SQLite, logs et secrets dans `/data`
- est compatible avec un reverse proxy

### Image GitHub Container Registry / Unraid

À chaque push sur `master` ou `main`, `.github/workflows/ci.yml` exécute les contrôles qualité puis, uniquement s'ils réussissent, construit le `Dockerfile` et publie automatiquement sur GHCR :

```text
ghcr.io/<propriétaire-github>/<repository>:<version>
ghcr.io/<propriétaire-github>/<repository>:1.0
ghcr.io/<propriétaire-github>/<repository>:1
ghcr.io/<propriétaire-github>/<repository>:latest
```

Pour Unraid, utiliser de préférence le tag permanent `latest` :

```text
ghcr.io/<propriétaire-github>/<repository>:latest
```

Ainsi, le champ `Repository` du conteneur Unraid ne change jamais. Une mise à jour de l'image suffit pour récupérer la dernière version publiée.

La version Docker est entièrement dérivée de `package.json`. Il n'est donc pas nécessaire de créer ou pousser un tag Git pour déclencher la publication. Pour une future version, il suffit de mettre à jour la version du projet puis de pousser `master`/`main` : GitHub Actions publiera automatiquement les tags `<version>`, `<major.minor>`, `<major>` et `latest`.

Le workflow vérifie aussi que `package.json` et `package-lock.json` portent la même version avant de publier.


### Version et mise à jour PWA

Le numéro de version n'est plus recopié manuellement dans le backend, le frontend, le Service Worker ou le README. `package.json` est l'unique source maintenue manuellement ; `package-lock.json` est synchronisé par npm. Le backend lit directement `package.json`, Vite expose la même version au frontend et le build l'injecte dans le Service Worker. Vite injecte aussi un identifiant propre à chaque build dans le Service Worker : son contenu change donc à chaque déploiement, y compris lors d'un correctif qui conserve le même numéro de version, afin que le navigateur détecte la mise à jour et affiche la modale `Mise à jour disponible`.

Le clic sur le logo affiche la version issue de `package.json` ainsi que la date du build injectée par Vite. Il n'existe plus de fichier, de validation ni de modale de patch notes.

La modale de mise à jour PWA conserve le bouton `Actualiser`. Fermer cette modale, cliquer hors de la modale ou utiliser Échap applique également la mise à jour immédiatement.

Sur Chromium, l'événement `beforeinstallprompt` n'est intercepté que lorsque l'écran de connexion est affiché et peut réellement proposer l'installation personnalisée. Sur les autres écrans, 4GMs ne bloque plus inutilement le comportement natif du navigateur, ce qui évite l'avertissement console indiquant qu'un banner a été supprimé sans appel à `prompt()`.

Le package GHCR doit être public pour un pull anonyme depuis Unraid. S'il reste privé, Unraid doit être configuré avec des identifiants GitHub disposant du droit de lecture des packages.

## Healthcheck

```text
GET /api/health
```

Réponse attendue :

```json
{
  "app": "4GMs",
  "status": "ok",
  "version": "<version>"
}
```

## Messages d'erreur HTTP

Les erreurs issues d'un appel API affichées dans l'interface sont centralisées par `src/frontend/api.ts`. Le texte technique ou anglophone d'un navigateur (`Failed to fetch`, erreur réseau, timeout, etc.) est remplacé par une formulation française compréhensible. Le message présenté conserve toujours un code HTTP, y compris pour une panne de transport (`503`) ou un délai dépassé (`504`), afin de faciliter le diagnostic.

Toutes les alertes utilisateur sont désormais rendues dans une pile globale fixée en haut de l'écran, au-dessus des modales et de la navigation, avec des fonds opaques et des couleurs harmonisées pour les succès, avertissements et erreurs. Une perte de communication frontend/backend ou une erreur de passerelle vers 4escape affiche globalement `4GMs n’arrive pas à communiquer correctement avec le service distant` puis `Veuillez utiliser 4escape en attendant !`, avec le code HTTP réel. Une réponse API réussie retire l'alerte globale de communication. Cette alerte de communication peut aussi être fermée manuellement via une croix en haut à droite, dimensionnée pour être facilement utilisable au toucher sur mobile. Une fois fermée, les retries encore en échec ne la rouvrent pas en boucle ; elle redevient affichable après un rétablissement puis une nouvelle panne. Les autres alertes persistantes utilisent la même fermeture tactile, tandis que les retours temporaires déjà auto-masqués peuvent rester sans croix.

## Prompt de reprise IA

Le fichier `AI_PROJECT_PROMPT.txt` à la racine sert de contexte de reprise lorsqu'une nouvelle discussion IA doit continuer le développement de 4GMs. Il centralise les règles de livraison, conventions de code, subtilités 4escape, comportements Planning/Stats/Notifications/PWA, règles de version et points de vigilance qui doivent survivre à une nouvelle conversation.

Ce fichier est auto-maintenu : lors d'une modification qui introduit, change ou supprime une règle durable du projet, l'IA doit mettre à jour `AI_PROJECT_PROMPT.txt` même si la demande courante ne le mentionne pas. Il ne doit pas contenir le numéro de version courant afin de ne pas recréer une source de version supplémentaire.

## Tests

Commande de référence :

```bash
npm run check
```

Elle exécute :

```text
typecheck
→ tests
→ build
```

Les tests couvrent notamment :

- authentification
- création du premier administrateur
- code d'inscription
- gestion des comptes
- chiffrement / mots de passe
- multi-locaux
- parsing 4escape réel de `booking.customer.user.phone_mobile`, `booking.customer.user.email`, `booking.observations` et `bookingIcons`, avec conversion Cloudinary et exclusion des marqueurs/avatars
- alias de Game Masters
- fenêtre de planning
- cache SQLite du planning
- conservation du dernier cache après erreur
- détection des transitions de réservation
- fréquences et planifications de synchronisation, dont la séparation `Planning de la journée` / `Plannings en cache`
- préférences de vue, filtre `Parties réservées`, champs optionnels (dont icônes/commentaires), limite de journée et notifications
- parsing du planning prestataires, tâches/types de disponibilité, lundi par défaut et paramètres des synchronisations secondaires
- normalisation française des erreurs API avec conservation du code HTTP
- vérification d’affiliation 4escape et stockage opt-in des credentials personnels
- historique mensuel, mois M-1/M-2, fenêtres civiles et statistiques par salle/jour
- mise à jour live des plannings, Stats, établissements, affiliations et préférences sans rechargement
- thèmes sombres et couleur principale utilisateur
- logs, rétention minutes/heures/jours, pagination, recherche et catégories dynamiques
- Web Push répétable, personnalisation des retours à la ligne, actions `4GMs` / `Fermer` / `J'arrive`, PWA / Service Worker / branding
- version applicative
- obligation du `check` avant `npm run dev`

## GitHub Actions

Un seul workflow `.github/workflows/ci.yml` gère les contrôles et la publication afin d'éviter deux exécutions GitHub Actions pour le même push.

### Push sur `master` / `main`

1. `npm ci`
2. `npm run typecheck`
3. `npm run test`
4. si les contrôles réussissent, lecture et validation de la version `package.json` / `package-lock.json`
5. build multi-stage du `Dockerfile`, qui exécute uniquement `npm run build` pour produire les fichiers de production
6. publication automatique sur GHCR avec les tags `<version>`, `<major.minor>`, `<major>` et `latest`

Le build applicatif n'est donc plus refait une première fois dans la CI avant d'être reconstruit dans Docker : sur un push, les tests/typechecks passent une fois puis le build de production est réalisé une fois par le build Docker.

### Pull Requests

Les Pull Requests exécutent `npm ci`, le typecheck, les tests et un build de production, mais ne publient aucune image Docker.

Aucun tag Git n'est nécessaire pour publier une version. Aucun secret manuel n'est requis pour publier dans le GitHub Container Registry du repository : le job de publication utilise la permission `packages: write`.
