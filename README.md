# 4GMs

4GMs est une PWA mobile-first destinée aux Game Masters utilisant 4escape.

Version actuelle : **0.11.0**

## État de la v0.11.0

La v0.11.0 consolide les alertes, l’administration des comptes, l’accès au planning 4escape et les variantes de thème. Elle fournit notamment :

- bouton `Alertes` placé après `Déconnexion` dans le header desktop, avec le libellé également conservé sur mobile
- modale d’alerte avec sélection obligatoire de la salle et présélection automatique de la salle d’une game réservée assignée au GM entre 10 minutes avant son début et 10 minutes après sa fin
- restauration en première position de la préférence `Réservations de mes créneaux`, indépendante des préférences d’alertes planning et responsable/soutien
- message explicite lorsque Web Push est testé depuis une adresse réseau HTTP non sécurisée ; HTTPS reste requis par le navigateur sur mobile hors localhost
- `Lien vers le planning` appliqué au nom de salle de tous les créneaux visibles ; une réservation connue transmet aussi son `bookingId`
- helper navigateur optionnel `public/4gms-4escape-helper.user.js` qui attend l’apparition de `.booking-[bookingId]` ou `.slot-[slotId]` sur 4escape puis déclenche le clic après le rendu de leur calendrier
- code d’invitation saisi dans un champ unique `XXXX-XXXX`, collable avec ou sans tiret, sélectionnable intégralement et copiable avec un bouton dédié dans l’administration
- loader et désactivation temporaire du bouton à l’origine d’un appel API, y compris sur les navigateurs mobiles qui ne donnent pas systématiquement le focus au bouton touché
- `Admin > Comptes` transformé en tableau complet avec recherche, filtres rôle/notifications, pagination, affiliations, identités GM, préférences de notifications, appareils et dates d’activité
- mode administrateur `Voir en tant que` pour ouvrir l’application comme un utilisateur existant ou comme `Nouveau`, avec `Revenir Admin` à la place de `Déconnexion`
- thème Blanc repris avec des surfaces claires cohérentes, textes sombres, logo dédié, cartes, tableaux, timeline, modales, champs et bordures adaptés
- tests de régression ajoutés pour les alertes, la salle courante, l’impersonation administrateur, le helper 4escape, les codes d’invitation, les loaders API, les notifications et le thème clair
- toutes les routes backend restent sous `/api`
- `npm run dev` exécute toujours `typecheck + tests + build` avant le démarrage des serveurs

Les fonctionnalités précédentes restent incluses : affiliations par code d’escape, vérification d’identité 4escape, cache planning global, synchronisations Plannings/Stats, Stats M/M-1/M-2, rémunération par salle, SSE, Web Push, logs, préférences d’affichage et thèmes personnalisables.

## Architecture

```text
4gms/
├── public/
│   ├── icons/
│   ├── favicon.svg
│   ├── logo.svg
│   ├── logo-light.svg
│   ├── 4gms-4escape-helper.user.js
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

GET    /api/stats/locations/:id

GET    /api/settings
PUT    /api/settings/planning
POST   /api/settings/affiliations
PUT    /api/settings/locations/:id/notifications

GET    /api/alerts/context
POST   /api/alerts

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

PUT    /api/admin/locations/:id/registration-code
PUT    /api/admin/settings/planning-sync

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

Les comptes suivants utilisent un code d'inscription propre à un escape, configuré dans `Admin > Inscriptions`. Ce code crée l’affiliation locale à cet escape ; la vérification avec les identifiants personnels 4escape reste nécessaire ensuite.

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

Le DOM 4escape contient des événements FullCalendar identifiables par `.booking-[bookingId]` pour les réservations et `.slot-[slotId]` pour les créneaux. La PWA ne peut pas cliquer directement dans ce DOM après la navigation cross-origin. Le helper optionnel `public/4gms-4escape-helper.user.js` s’exécute donc directement sur `*.4escape.io`, attend le rendu de l’événement demandé, puis déclenche le clic afin d’ouvrir le panneau 4escape correspondant. Le lien d’installation du helper est affiché dans les paramètres lorsque `Lien vers le planning` est activé.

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

La période commence aujourd'hui et se termine à la fin des deux semaines calendaires suivant la semaine actuelle.

Exemple au lundi 10 août 2026 :

```text
10 août → 30 août inclus
```

### Synchronisation automatique

Valeur par défaut :

```text
30 minutes
```

L'administrateur peut la modifier dans `Admin > Synchronisation`.

Suggestions proposées :

```text
5 / 10 / 15 / 30 / 45 / 60 / 75 / 90 minutes
```

Le champ reste éditable pour une valeur personnalisée entre 5 et 1440 minutes.

Le scheduler vérifie les établissements toutes les 5 minutes. Une synchronisation automatique réelle ne démarre donc que sur des horaires propres comme :

```text
10:00
10:05
10:10
10:15
...
```

Une actualisation manuelle peut partir à n'importe quelle minute, mais uniquement depuis un compte administrateur.

La date de dernière synchronisation réussie et la dernière erreur éventuelle sont conservées en base.

## Vues du planning

Trois vues sont disponibles :

- `Cartes` : lecture détaillée mobile-first
- `Tableau` : comparaison dense, avec défilement horizontal si nécessaire
- `Timeline` : lecture chronologique compacte par journée

Les trois boutons sont également disponibles directement dans l'en-tête du planning.

Le choix est persisté pour le compte.

Les champs configurables sont :

- date
- heure de début
- heure de fin
- salle
- état de réservation
- joueurs
- nom de réservation
- paiement (`payé/total`)
- lien vers la réservation
- référence
- origine de réservation

Par défaut :

- date
- heure de début
- salle
- état
- joueurs
- réservation
- paiement
- lien vers la réservation

Chaque journée est repliable. Toutes sont fermées au chargement sauf la journée Game Master courante ou la prochaine qui contient des créneaux. La journée métier va par défaut de 06:00 à 05:59 le lendemain, de sorte qu’une partie à 01:00 reste rattachée à la veille. L’utilisateur peut repasser à une journée civile démarrant à minuit depuis Paramètres.

La vue Cartes utilise 2 colonnes sur mobile, 3 sur tablette et 4 sur desktop.

## Paramètres utilisateur

L'onglet `Paramètres` permet à chaque utilisateur de :

- choisir son identité GM pour chaque établissement
- activer ou désactiver les notifications pour chaque établissement
- choisir si les alertes d’autres GMs sont reçues pendant sa journée de travail `06:00 → 06:00`
- activer un rôle responsable/soutien sur des jours choisis, vendredi et samedi par défaut
- tester les notifications Push avec réparation automatique de la subscription courante si elle est devenue invalide
- choisir sa vue de planning
- choisir les champs affichés
- choisir une journée Game Master `06:00 → 05:59` ou une journée civile

Les préférences d’affichage sont enregistrées dès le clic et diffusées immédiatement à la vue Plannings déjà montée, sans rechargement de page.

Les établissements sont repliés par défaut lorsqu’il y en a plusieurs. Leur résumé affiche le nom et l’état `Notifications ON/OFF`. Avant vérification de l’affiliation, un avertissement explique qu’une connexion 4escape est nécessaire pour charger l’identité GM. Le même panneau permet ensuite de vérifier l’accès personnel et, uniquement sur opt-in, de conserver des identifiants chiffrés pour les actions avancées.

La section `Préférences` permet aussi de choisir la couleur principale sombre : rouge par défaut, violet, orange, vert ou bleu.

## Notifications Web Push

Les notifications sont déclenchées uniquement lorsque 4GMs observe une vraie transition entre deux snapshots :

```text
Non réservé
→ Paiement incomplet
```

ou :

```text
Non réservé
→ Réservé
```

Un créneau déjà réservé qui passe simplement de paiement incomplet à payé ne génère pas cette notification spécifique.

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

Les subscriptions invalides renvoyant HTTP 404 ou 410 sont supprimées automatiquement.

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

- `Par salle` : nombre de parties salle par salle avec la liste des dates et heures
- `Jour par jour` : chaque journée civile liste les salles et leur nombre de passages

Les Stats n’utilisent jamais la limite `06:00` du planning : une journée Stats va toujours de `00:00` à `23:59` et une partie est rattachée à la date de son heure de début.

### Synchronisation Stats

Valeur par défaut : `30 minutes`, réglable indépendamment du planning dans `Admin > Synchronisation` avec le même champ éditable et les mêmes suggestions.

Lorsqu’un mois n’a jamais été synchronisé :

- mois courant : récupération du `1er` jusqu’à aujourd’hui inclus
- M-1 et M-2 : récupération du premier au dernier jour du mois

Après ce remplissage, les jours historiques terminés ne sont plus interrogés à chaque cycle. Le backend resynchronise la journée civile en cours ; lors d’un changement de date ou après une interruption du serveur, il repart de la dernière journée qui était encore mutable afin de finaliser celle-ci et de combler les éventuels jours manqués. Une fois ces jours figés, les cycles suivants ne concernent plus que la journée actuelle.

Un administrateur dispose également d’un bouton `Actualiser` pour forcer la synchronisation du mois sélectionné. La dernière synchronisation réussie est mémorisée séparément pour chaque établissement et chaque mois.

## Administration des comptes

`Admin > Comptes` permet de :

- voir les comptes enregistrés
- voir leur date d'inscription
- voir leur dernière connexion
- modifier leur rôle
- modifier leurs identités GM par établissement
- supprimer un compte

Un administrateur ne peut pas retirer son propre rôle depuis cette page ni supprimer le dernier administrateur.

## Administration des synchronisations

`Admin > Synchronisation` regroupe les fréquences automatiques auparavant mélangées aux paramètres utilisateur :

- Plannings : `30 minutes` par défaut
- Stats : `30 minutes` par défaut

Les suggestions sont `5 / 10 / 15 / 30 / 45 / 60 / 75 / 90` minutes, mais les champs restent éditables entre 5 et 1440 minutes. Les onglets Admin sont centrés et peuvent revenir automatiquement sur plusieurs lignes lorsque la largeur disponible est insuffisante.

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

## Healthcheck

```text
GET /api/health
```

Réponse attendue :

```json
{
  "app": "4GMs",
  "status": "ok",
  "version": "0.10.1"
}
```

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
- parsing 4escape réel
- alias de Game Masters
- fenêtre de planning
- cache SQLite du planning
- conservation du dernier cache après erreur
- détection des transitions de réservation
- fréquence de synchronisation
- préférences de vue, limite de journée et notifications
- vérification d’affiliation 4escape et stockage opt-in des credentials personnels
- historique mensuel, mois M-1/M-2, fenêtres civiles et statistiques par salle/jour
- mise à jour live des plannings, Stats, établissements, affiliations et préférences sans rechargement
- thèmes sombres et couleur principale utilisateur
- logs et rétention minutes/heures/jours
- Web Push répétable, PWA / Service Worker / branding
- version applicative
- obligation du `check` avant `npm run dev`

## GitHub Actions

Pour le moment, la CI reste volontairement simple.

Sur les branches et Pull Requests :

```text
npm install / npm ci
npm run check
```

Aucune image Docker n'est publiée automatiquement sur GHCR dans ces premières versions.
