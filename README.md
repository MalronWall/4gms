# 4GMs

4GMs est une PWA mobile-first destinée aux Game Masters utilisant 4escape.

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
POST   /api/auth/password-reset/request
POST   /api/auth/password-reset/confirm
POST   /api/auth/logout
POST   /api/auth/revert-admin
GET    /api/auth/me

GET    /api/planning/locations
POST   /api/planning/locations/:id/verify
PUT    /api/planning/locations/:id/profile
GET    /api/planning/locations/:id/schedule
GET    /api/planning/locations/:id/items/:cacheKey
GET    /api/planning/locations/:id/bookings/:bookingId
GET    /api/planning/locations/:id/unrecorded-sessions
POST   /api/planning/locations/:id/bookings/:bookingId/session
GET    /api/planning/locations/:id/availability?date=YYYY-MM-DD
PUT    /api/planning/locations/:id/availability
DELETE /api/planning/locations/:id/availability

GET    /api/stats/locations/:id

GET    /api/settings
PUT    /api/settings/password
PUT    /api/settings/planning
PUT    /api/settings/theme
POST   /api/settings/affiliations
PUT    /api/settings/locations/:id/notifications
PUT    /api/settings/location-order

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
POST   /api/admin/locations/:id/sync-planning-today
POST   /api/admin/locations/:id/sync-planning

POST   /api/admin/impersonate
GET    /api/admin/users
PUT    /api/admin/users/:id
POST   /api/admin/users/:id/password-reset-email
DELETE /api/admin/users/:id
GET    /api/admin/email
PUT    /api/admin/email
POST   /api/admin/email/test
POST   /api/admin/email/smtp-test
GET    /api/admin/notifications/history
GET    /api/admin/notifications/history/unread-errors
POST   /api/admin/notifications/history/read-errors
POST   /api/admin/notifications/history/:direction/:id/retry
POST   /api/admin/notifications/custom

PUT    /api/admin/locations/:id/registration-code
PUT    /api/admin/settings/planning-sync
PUT    /api/admin/settings/stats-sync
PUT    /api/admin/settings/other-syncs/:key
PUT    /api/admin/settings/notifications
POST   /api/feedback
GET    /api/admin/feedback
GET    /api/admin/feedback/count
GET    /api/admin/feedback/:id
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
APP_PUBLIC_URL=http://localhost:3000
SMTP_HOST=
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=
SMTP_PASSWORD=
SMTP_FROM=4GMs <noreply@example.com>
PASSWORD_RESET_TTL_MINUTES=60
```

`APP_ENCRYPTION_KEY` est optionnel. S'il n'est pas défini, une clé est générée dans le volume persistant.

`VAPID_SUBJECT` est le contact déclaré aux services Web Push. En production, utiliser de préférence une adresse ou une URL valide appartenant à l'exploitant de l'instance.

`APP_PUBLIC_URL` est l’origine publique utilisée dans les liens de réinitialisation. Un serveur SMTP valide est obligatoire pour activer l’envoi des emails : il peut être fourni par les variables `SMTP_*`, qui préremplissent la configuration effective, ou enregistré depuis l’administration. Sans `SMTP_FROM`, une valeur de `SMTP_USER` au format email devient l’adresse d’expédition par défaut. Aucun envoi direct vers les serveurs MX du destinataire n’est tenté. Les liens expirent après `PASSWORD_RESET_TTL_MINUTES` minutes, 60 par défaut.

Dans `Admin > Configuration > Envoi des emails`, l’administrateur renseigne l’hôte, le port, TLS, l’identifiant et le mot de passe SMTP ; le mot de passe est chiffré en AES-256-GCM et n’est jamais renvoyé au navigateur. L’adresse d’expédition doit être l’identifiant SMTP ou une adresse/alias explicitement autorisé par le fournisseur ; un raccourci permet de l’aligner sur l’identifiant lorsque celui-ci est une adresse email. Un bouton teste la connexion et l’authentification du brouillon avec `SMTP verify`, sans sauvegarde et sans envoyer d’email. Ce test ne valide pas l’autorisation de l’expéditeur, qui n’est contrôlée par certains serveurs qu’au véritable envoi ; leurs refus courants, dont `Sender mismatch`, sont traduits en consignes françaises tout en conservant le détail SMTP dans les informations développeur. La même section édite l’objet et le HTML/CSS du template `MDP oublié`, expose les variables disponibles, restaure le template de base et permet d’envoyer le brouillon à n’importe quel compte sans l’enregistrer. L’aperçu sandboxé remplace les variables avec les données du compte administrateur connecté, y compris juste après un enregistrement. Le navigateur et le backend utilisent la même préparation compatible email : le CSS du bloc `<style>` est intégré aux attributs `style`, les styles du `<body>` sont déplacés sur un conteneur interne conservé par les clients mail et `<main>` est normalisé avant l’aperçu comme avant l’envoi. Sa hauteur suit le contenu court sans laisser de zone blanche et reste bornée pour laisser défiler un template exceptionnellement long.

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

Le tiret n'a pas besoin d'être saisi. Sous le code, l’administrateur dispose aussi des boutons `Copier` et `Partager` pour le lien public `https://4gms.mwserver.fr/invite/AB12-CD34`. Le partage utilise la feuille native du téléphone afin de proposer les applications réellement installées (SMS, WhatsApp, Discord, etc.).

Sur mobile ou tablette, ce lien propose en priorité d’installer la PWA. Le code est conservé dans le stockage local avant l’installation : une ouverture ultérieure depuis l’icône installée restaure l’invitation sans nouvelle saisie. Après inscription, ou immédiatement si un compte est déjà connecté, l’escape est ajouté puis la modale de vérification demande les identifiants personnels 4escape.

## Navigation

Après chaque connexion, l'onglet ouvert par défaut est toujours `Plannings`, administrateur ou non.

Chaque page, sous-onglet et modale possède une URL canonique pilotée par l’API History du navigateur. Les principales routes sont `/planning`, `/stats`, `/settings/:tab`, `/feedback` et `/admin/:tab`; l’onglet Admin `Configuration` utilise `/admin/configuration`, tandis que l’ancien `/admin/personalization` est uniquement lu puis remplacé pour compatibilité. L’initialisation et l’authentification utilisent `/setup`, `/login`, `/register` et `/invite/:code`. Les modales conservent leur contexte dans `?modal=...` afin que rechargement, lien direct et boutons précédent/suivant restaurent le même écran. Les vues principales restent montées pour préserver leurs données, mais une vue masquée ne modifie jamais l’URL de la page active. Les anciens liens `/?tab=...` restent lus puis sont remplacés par leur route canonique.

Tous les champs dont la valeur provient d’une liste utilisent le composant partagé `CompactSearchSelector` : bouton compact, recherche instantanée insensible aux accents, sélection tactile/clavier et mode multi-sélection lorsqu’il est nécessaire. Les vues Vue ne doivent plus introduire de `<select>` ou de `<datalist>` natif ; un test de régression protège cette règle pour les champs actuels et futurs.

Toute nouvelle page, vue, tab ou modale ajoutée au projet doit être routée dans le même changement : aucun nouvel écran ne doit dépendre uniquement d’un `ref` Vue impossible à restaurer depuis l’URL.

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

Chaque utilisateur doit également vérifier une première fois son affiliation avec son propre compte 4escape avant de consulter le planning d’une plateforme. Cette étape enregistre par défaut les identifiants personnels, sans afficher de section ni de message supplémentaire pendant l’inscription. Ils sont chiffrés en AES-256-GCM et restent récupérables par le backend uniquement pour les actions lancées par cet utilisateur, par exemple reconnecter son navigateur à 4escape et ouvrir le planning à la date d’une réservation. L’utilisateur peut ensuite décocher `Sauvegarder mes identifiants` dans `Paramètres > Établissements`. Comme ces accès doivent pouvoir être déchiffrés pour reconnecter 4escape, ils ne peuvent pas être hashés.

La section toujours ouverte `Paramètres > Établissements > Mot de passe 4GMs`, placée avant les établissements, permet de saisir le mot de passe actuel puis le nouveau. Une modification conserve la session utilisée et révoque toutes les autres sessions ainsi que les anciens liens de récupération du compte.

Lorsqu'un utilisateur ouvre un lien de salle vers le planning 4escape, 4GMs utilise les identifiants personnels enregistrés pour reconnecter son navigateur à 4escape. Le `returnTo` envoyé à 4escape contient uniquement `/admin/planning?date=YYYY-MM-DD`. Comme 4escape range les sessions de `00:00` à `05:59` dans le planning de la veille, cette date est automatiquement reculée d’un jour pour ces sessions, aussi bien depuis Plannings que depuis Stats. L'ouverture se fait dans le même contexte de navigation, y compris dans la PWA iPhone : la navigation interne à 4escape conserve son historique et les retours successifs reviennent finalement sur l'onglet 4GMs d'origine au lieu de fermer l'application. Le launcher intermédiaire détecte le retour navigateur afin de ne jamais soumettre une seconde fois le formulaire de connexion.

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
6. `GET` de chaque lien `/members/:id/show` trouvé, afin de lire la couleur d’avatar et le seul téléphone mobile éventuel
7. `GET /admin/planning?date=YYYY-MM-DD`
8. extraction des salles et de `window.App.BookingData.members`
9. `POST /admin/planning/json` en `application/x-www-form-urlencoded`
10. une requête `timelineDay` par journée avec tous les `premises[]` du site dans la même requête
11. pour le Planning uniquement, un `POST /admin/comments/listing/order/:orderId/template` par commande distincte, avec concurrence bornée et réutilisation de la même session authentifiée

Le parseur utilise notamment les formes réellement observées :

- `slot.game_master`
- `booking.game_master`
- classes `gamemaster-*`
- `nbPlayers`
- `nbTeams`
- `booking.customer.user.name.full`
- `booking.customer.user.phone_mobile` pour le téléphone de réservation, avec les autres formes de téléphone et liens HTML `tel:` conservés en fallback
- `booking.customer.user.email` pour l'adresse mail de réservation
- `booking.observation` / `booking.observations` pour l'observation écrite par un GM
- `booking.order.public_observations` pour le commentaire public du client
- `booking.order._id` pour charger les éventuels commentaires de commande depuis leur fragment HTML dédié
- `bookingIcons` pour les icônes associées à la réservation : les tokens entièrement en majuscules sont des marqueurs 4escape et sont ignorés ; les autres IDs sont transformés en `https://res.cloudinary.com/forescape/image/upload/dpr_auto,f_auto/<ID>`
- `booking.attachments[0].path` pour la photo de groupe, transformée en `https://res.cloudinary.com/forescape/image/upload/c_scale,w_400,q_80/<PATH>` sans la confondre avec les icônes
- `booking.is_closing` et `booking.is_closing_holiday` pour identifier un créneau fermé ; `closing-event` reste un repli et une fermeture n’est pas comptée comme réservation
- fragments HTML et autres métadonnées structurées d'image (`photo`, `image`, `picture`, etc.) conservés en fallback, avec exclusion des avatars, des pièces jointes de groupe et des visuels de salle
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

Dans `Admin > Configuration > Synchronisation automatique`, **toutes** les actualisations sont présentées à la suite avec le même éditeur :

- `Planning de la journée` : par défaut toutes les `10 minutes`, pour la journée opérationnelle `06:00` → `06:00`, avec `0` journée opérationnelle précédente en plus
- `Plannings en cache` : par défaut toutes les `30 minutes`, pour `3` semaines calendaires au total, semaine courante comprise, pour tous les GMs
- `Stats` : par défaut toutes les `30 minutes`, pour la journée civile en cours et les `14` journées civiles précédentes au minimum
- `Game Masters` : par défaut tous les jours à `06:00`
- `Tâches et types de disponibilité` : par défaut chaque lundi à `06:00`

Pour chaque ligne, l'administrateur peut choisir :

- tous les `N mois`, avec jour du mois et heure
- toutes les `N semaines`, avec jour de la semaine et heure
- tous les `N jours`, avec heure
- toutes les `N heures`
- toutes les `N minutes`
- une expression `CRON` à 5 champs utilisant des valeurs, listes, plages ou pas simples comme `*/N`, avec un lien d'aide vers crontab.guru ; les extensions que le moteur interne ne sait pas exécuter sont refusées à l'enregistrement

Dans la barre du Planning, les formes CRON courantes et non ambiguës sont traduites en une cadence courte (`MAJ toutes les 15 min`, `MAJ chaque jour à 06:00`, etc.). Une expression trop complexe pour être expliquée fidèlement n'affiche aucun libellé supplémentaire.

Un administrateur dispose aussi de deux boutons dans cette barre : `Jour J` ne relit que la journée opérationnelle courante `06:00 → 06:00` depuis une seule page 4escape, mais récupère bien toutes les sessions de tous les GMs et met à jour le cache de la journée. Tout actualiser reconstruit le cache complet. Une fois la demande reçue par le serveur, l’application peut être fermée. Elle affiche le résultat à la réouverture.

Pendant chaque synchronisation du planning, une icône tourne à côté de la date de mise à jour. Après un échec, cette date reste celle du dernier succès. Le planning entier et le détail ouvert se mettent à jour en temps réel après une synchronisation réussie. Le polling et la reconnexion rétablissent le contenu après une coupure.

Les cinq tâches sont vérifiées chaque minute afin qu'un horaire calendrier ou CRON puisse démarrer à la minute exacte. Un créneau quotidien, hebdomadaire ou mensuel raté pendant un arrêt est rattrapé au redémarrage au lieu d'attendre la période suivante. La journée à récupérer est résolue lorsque le travail démarre réellement dans sa file, donc une attente traversant minuit ou `06:00` ne valide jamais l'ancienne journée. Les anciennes valeurs de Planning, Stats, Game Masters ou catalogue enregistrées uniquement comme intervalle en minutes restent compatibles et sont converties automatiquement au chargement.

Le dernier essai automatique est mémorisé séparément du dernier succès. Une erreur 4escape conserve donc le cache et le checkpoint de rattrapage, puis la tâche attend sa prochaine échéance configurée au lieu de recommencer toutes les minutes.

Un rafraîchissement Game Masters qui ne trouve soudainement aucun membre est considéré comme invalide et conserve la liste précédente. Pour chaque membre, sa page de profil fournit `img.avatar[data-color]` et, lorsqu’il existe, son numéro mobile français en 06/07 ; le parseur sélectionne l’avatar portant le nom du membre consulté hors de la navigation afin de ne pas recopier la couleur du compte administrateur sur tous les GMs. Les fixes sont ignorés, une fiche chargée sans avatar ou mobile efface l’ancienne métadonnée erronée, tandis qu’un échec de chargement individuel conserve les valeurs précédentes. Les backfills Stats demandés par le polling appliquent eux aussi un court délai après un échec, afin qu'une panne 4escape ne déclenche pas un nouveau remplissage complet toutes les 20 secondes.

Chaque ligne possède aussi un bouton `Forcer actualisation`. Les portées de `Planning de la journée` (`0` à `30` jours précédents), `Plannings en cache` (`1` à `4` semaines calendaires) et `Stats` (`14` à `92` jours précédents) sont modifiables sur place. Les deux semaines Stats minimales garantissent la file des sessions restant à enregistrer. Le bouton utilise immédiatement la valeur affichée sans l'enregistrer ; `Enregistrer` conserve ensemble la planification et la portée pour les prochains passages automatiques.

La date de dernière synchronisation réussie et la dernière erreur éventuelle restent conservées en base.

## Vues du planning

Trois vues existent, dans cet ordre :

- `Timeline` : lecture chronologique compacte par journée
- `Cartes` : lecture détaillée mobile-first
- `Tableau` : comparaison dense réservée aux écrans d'au moins 980 px

Le choix est persisté pour le compte. Si `Tableau` était la dernière vue choisie et que l'utilisateur ouvre 4GMs sur un écran inférieur à 980 px, ou réduit ensuite la fenêtre sous ce seuil, 4GMs sélectionne et mémorise automatiquement `Timeline`. Les boutons `Parties réservées` et `Cacher passées` sont eux aussi persistés. Le second masque une session dès que l'horloge `APP_TIMEZONE` a dépassé son heure de fin ; une fin absente ou invalide ne masque jamais la session. Dans les trois vues, la session en cours reste entourée par la couleur principale du compte de son heure de début à son heure de fin incluses, sans confondre une cible transitoire provenant d'une notification avec une vraie game. Les liens de salle utilisent eux aussi cette couleur et leur fin est simplement tronquée par des points de suspension lorsque la largeur manque. Leur teinte est éclaircie lorsqu'elle est trop foncée sur les fonds noir/gris et assombrie sur le fond blanc seulement lorsqu'elle est trop claire, afin de conserver un contraste lisible. Toutes les pastilles de statut possèdent un fond opaque. Dans Cartes, le header place l'heure et le statut sur la première ligne, puis le nom de salle sur toute la seconde ; dans Timeline, la pastille reste flottante sur le bord supérieur droit. Ces bornes sont converties en instants absolus par le backend et comparées chaque seconde à une horloge frontend ancrée sur l'heure serveur ; la bordure reste donc réactive entre les actualisations, hors ligne et pendant les changements d'heure.

Dans l'en-tête du Planning, le compact d'identité GM est directement interactif : un clic sur `.identity-compact` le remplace au même emplacement par un champ de recherche déroulant. La liste peut être parcourue au scroll ou filtrée au clavier sans tenir compte des accents ; un drag ou un scroll commencé hors du champ la laisse ouverte, tandis qu’un vrai clic/tap extérieur la ferme. Choisir un GM enregistre immédiatement l'identité et ferme ce sélecteur simple, sans bouton de validation ni panneau `.identity-panel`. Les dropdowns multi-sélection partagent la même détection extérieure mais restent ouverts pendant les choix successifs.

Le bouton outlined `Voir planning entier`, placé entre les créneaux attribués et l'identité sur écran large et à droite des créneaux sur mobile, ouvre une modale plein écran. Son header permet de passer au jour précédent/suivant ou de choisir directement une date ; la route conserve cette date. La journée respecte toujours la préférence utilisateur (`00:00 → 00:00` ou `06:00 → 06:00`). 4GMs utilise d'abord le cache Planning lorsqu'il couvre la journée, puis l'historique Stats pour les journées passées encore comprises dans les trois mois Stats autorisés et réellement backfillées ; une date hors de ces couvertures est lue directement sur 4escape avec un message explicite, sans enregistrer ce snapshot temporaire dans `planning_cache` ni `planning_history`.

La vue `Tableau`, ouverte par défaut, affiche les salles en lignes et une timeline en colonnes avec des repères fixes toutes les 30 minutes en paysage et toutes les 1 heure en portrait. Une ligne verticale rouge indique l’heure locale réelle et avance côté navigateur ; son horloge n’existe que pendant l’ouverture de la modale. Les libellés utilisent la notation compacte `18h` pour une heure pleine et `18h30` pour une demi-heure. Chaque vrai créneau conserve ses minutes réelles : sa barre démarre et se termine proportionnellement entre ces repères et occupe exactement sa durée (par exemple 18:05 → 18:35 commence légèrement après 18h et finit légèrement après 18h30). Si plusieurs créneaux d'une même salle se chevauchent, ils sont automatiquement répartis sur autant de lignes verticales que nécessaire ; deux créneaux qui se suivent exactement restent sur la même ligne. Le fond de la timeline reste transparent ; seuls les créneaux réellement présents sont colorés : gris lorsqu'ils ne sont pas réservés, vert pour une réservation enregistrée, rose pour une réservation non enregistrée, orange lorsqu'une réservation non enregistrée contient un commentaire ou une observation, `💲` lorsqu'un paiement est incomplet et `📞` lorsqu'un créneau est en appel. Un créneau attribué au GM choisi dans le sélecteur d’identité est en plus entouré d’une bordure rouge `4px solid #F72B2B` sur ordinateur et `3px solid #F72B2B` sur mobile ou tablette. Chaque GM apparaît dans son propre badge avec `0 px` de padding vertical, `2 px` horizontalement et la couleur `data-color` de son avatar 4escape ; le texte devient noir sur une couleur claire et blanc sur une couleur sombre selon le meilleur contraste. Tous les badges sont conservés : ils reviennent sur plusieurs lignes et seules ces lignes supplémentaires augmentent la hauteur du créneau, dont le padding vertical reste identique à celui d'un créneau avec un seul GM. Sur un créneau `FERMÉ`, une croix rouge `❌` remplace entièrement ces initiales dans le tableau et apparaît aussi dans la liste. Sur un mobile étroit tactile en portrait, l'indication reste `Tourner votre écran pour mieux voir` et le tableau passe automatiquement en affichage compact sur toute la largeur disponible, sans switch ni scroll horizontal : colonnes minimales et créneaux présentant verticalement leur début (`xxh`, puis `yym`), les badges GM ou la croix de fermeture, puis une ligne centrée d'indicateurs dans l'ordre `📞` puis `💲`. En paysage, l'heure de début utilise `18h05`, les badges GM ou la croix de fermeture sont affichés dessous puis les éventuels indicateurs `📞` et `💲` sur une troisième ligne, toujours dans cet ordre. Un geste vertical commencé directement sur le tableau fait toujours défiler la modale plein écran et la page située derrière reste verrouillée. Les salles tronquées révèlent leur nom complet dans un tooltip flottant non rogné, fermé après trois secondes ou au prochain clic extérieur.

La vue `Liste` propose `Par GM` puis `Par salle`. Chaque groupe est un `details/summary` fermé par défaut, les groupes restent alphabétiques et leurs créneaux chronologiques. Une barre de la couleur principale sépare les parties déjà terminées des parties courantes/à venir ; une partie actuellement en cours est entourée de cette même couleur. Un clic sur un créneau ouvre un détail sans Date, Début ni Fin. Son header propose `Voir sur 4escape` avec une icône de lien externe et ouvre directement le bon jour avec les identifiants personnels du compte connecté, même lorsque la session appartient à un autre GM ; le début affiché est transmis au lanceur lorsqu’une lecture directe n’existe pas dans le cache. La zone `🗓️` place Référence en premier, les icônes de réservation en haut à droite sur la même ligne, puis le GM juste dessous dans la couleur principale ; les zones `🙋‍♂️`, `💵` et `🗒️` regroupent respectivement client/contact/joueurs, paiement et réservation/session/source. `Équipes` disparaît lorsque sa valeur vaut 1, `Statut session` n’est pas affiché et `En appel` reste visible uniquement pour un créneau futur non réservé. Les commentaires identiques entre `Réservation` et `Planning` ne sont affichés qu’une fois et la photo de groupe provenant de la première pièce jointe de la réservation apparaît tout en bas. Ces deux niveaux de modale possèdent des routes canoniques restaurables.

La date, l'heure de début et la salle sont toujours affichées. Une mini-section `Résumé de la journée` permet d’afficher ou masquer `Nombre de sessions réservées`, qui pilote le compteur compact `x/n réservé(s)`, puis `Heures du premier et du dernier créneau`. Ces deux choix sont activés par défaut et s’appliquent aux résumés des trois vues. La date y utilise le format abrégé `Sam. 10 oct.`, le compteur reste toujours centré et la plage horaire reste alignée à droite. Les cases propres à chaque session sont ensuite proposées dans cet ordre :

- état de la réservation — activé par défaut
- nom de la réservation — activé par défaut
- paiement — activé par défaut
- nombre de joueurs — activé par défaut
- téléphone de la réservation — activé par défaut, avec appel direct via `tel:` lorsqu'il est disponible
- icônes associées — activé par défaut
- commentaire — activé par défaut
- en appel — activé par défaut ; affiche uniquement `availableOnCall === true` avec un téléphone sous l’horaire en Timeline, à droite du statut en Cartes et après son libellé en Tableau, sauf lorsque la game est déjà `Paiement incomplet` ou `Réservé`
- lancement dans — activé par défaut ; sous les commentaires, affiche côté client le temps avant le début de chaque créneau futur chargé, réservé ou non, dont le lancement est dans les douze prochaines heures, borne incluse, même lorsque cette fenêtre glissante traverse la limite `00:00` ou `06:00` entre deux journées Planning
- temps restant — activé par défaut ; affiche le décompte jusqu’à la fin de chaque créneau actuellement en cours, quel que soit son statut, pendant que les créneaux futurs conservent leur propre `Lancement dans`
- adresse mail de la réservation — désactivé par défaut, avec ouverture directe via `mailto:` lorsqu'elle est disponible
- heure de fin — désactivée par défaut

La case `Commentaire` regroupe trois catégories distinctes et omet automatiquement celles qui sont vides : `Observation : …` pour l'observation du GM, `Client : …` pour le commentaire public de la commande, puis les commentaires de commande. Ces derniers sont extraits de `templateLoaded`, dédupliqués et triés du plus ancien au plus récent. Un commentaire seul est introduit par `💬 contenu`; plusieurs le sont par `💬 x commentaires`, puis chaque détail suit la forme `- jj/mm/aa HH:mm -> Prénom I. : contenu`. Un échec isolé de ce chargement conserve la dernière liste connue sans annuler la synchronisation du planning ; une réponse valide vide efface bien les anciens commentaires. Les synchronisations Stats n'appellent jamais cet endpoint supplémentaire.

Les chronomètres sont calculés chaque seconde dans le navigateur à partir des instants absolus et de l’horloge serveur déjà ancrée par le Planning. Un créneau en cours affiche `Temps restant` ; tout créneau futur chargé, réservé ou non, affiche `Lancement dans` lorsque son début est à douze heures ou moins, borne incluse. Cette fenêtre glissante peut traverser la limite de la journée Planning choisie (`00:00 → 00:00` ou `06:00 → 06:00`) ; un créneau passé ou plus éloigné n’affiche rien. Ils utilisent le format `xhYYmZZs`, restent corrects hors ligne et ne déclenchent aucun appel supplémentaire à 4escape. Dans Cartes, le libellé et la valeur restent sur une seule ligne et réduisent automatiquement leur taille lorsque l'espace disponible diminue.

L'ouverture du planning 4escape n'est plus une option d'affichage : le lien est toujours disponible implicitement sur la salle lorsque l'utilisateur dispose de ses identifiants personnels. Le focus provenant d'une notification résout d'abord la clé de cache, puis l'identifiant stable de réservation, puis le créneau physique par horaire et salle. Il ouvre uniquement la bonne journée, rend temporairement la cible visible malgré les filtres et anime exactement la carte, la ligne du tableau ou le contenu Timeline concerné. Si une annulation, une disparition ou une désattribution a supprimé la ligne, une cible transitoire `Créneau retiré` assure tout de même le scroll et les trois fondus sans réintroduire durablement la session dans le planning.

### Actions du planning

Sous les vues et les filtres, la ligne `Actions` regroupe les opérations avancées exécutées avec le **compte 4escape personnel de l'utilisateur connecté**. Un bouton nécessitant ces accès reste grisé tant que les identifiants n'ont pas été enregistrés dans `Paramètres > Établissements > Accès personnel 4escape` ; sur ordinateur une aide apparaît au survol et sur mobile au toucher.

L'action `A enregistrer` affiche une chip avec le nombre de sessions concernées puis ouvre une grande modale dans la vue Planning active (`Timeline`, `Cartes` ou `Tableau`). La file fusionne l'historique Stats local des deux dernières semaines avec les parties déjà terminées de la journée civile courante présentes dans le cache Planning, plus fréquemment actualisé : un même `bookingId` n'apparaît jamais deux fois et les données Planning sont préférées pour l'affichage du doublon. Le cache Planning conserve désormais aussi l'état d'enregistrement et le statut de session. Le champ `booking.session.is_record` de `/admin/planning/json` pouvant rester à `false` après sauvegarde, la détection s'appuie sur les signaux propres à la session : `is_record === true`, `session.status === "finished"`, une valeur de session réellement non neutre ou le registre local d’un succès 4GMs. `booking.customer.room_links` est un historique client que 4escape peut créer automatiquement, y compris pour une session jamais enregistrée ; il n'est donc jamais une preuve, pas plus que `booking.order.session`, `booking.is_played`, les classes CSS, les joueurs ou les pièces jointes. Les migrations de réparation retirent les anciennes classifications et entrées durables issues de ce faux signal, reconstruisent immédiatement les lignes Stats déjà connues depuis `session_status` afin de ne pas dépendre du prochain rafraîchissement plus lent, puis relancent la fenêtre Stats de quatorze jours. Toute sauvegarde réussie depuis 4GMs est conservée dans un registre SQLite séparé des caches remplaçables afin qu'une synchronisation ne puisse pas la faire réapparaître. Les sessions sont filtrées selon le GM connecté et ses alias, puis retirées immédiatement de la file après un enregistrement réussi.

La coche verte d'une session, légèrement animée dans son cercle pour signaler qu'elle est cliquable tout en respectant la préférence système de réduction des animations, ouvre un formulaire permettant de prendre une photo ou d'en choisir une dans la galerie, d'indiquer la réussite de la mission, les points, le temps, la satisfaction GM et une URL vidéo. Tous ces champs sont facultatifs. Le nouvel aperçu photo est préchargé avant de remplacer l’ancien afin d’éviter le clignotement. Un clic sur l’un des deux boutons d’enregistrement ferme immédiatement la modale et affiche une alerte persistante `Enregistrement en cours` avec un loader pendant la transmission et le traitement. Dès la confirmation de réception par le serveur, l’application peut être fermée. Le résultat indique le succès, le succès partiel ou l’échec et s’affiche aussi à la réouverture. Le backend se connecte exclusivement avec les identifiants personnels du compte effectif, envoie la photo en binaire uniquement lorsqu'elle existe, enregistre les informations de session avec des valeurs neutres pour les champs laissés vides puis, uniquement avec le second bouton, déclenche les emails de remerciement. Pour `Mission réussie`, 4escape traite la présence du champ checkbox comme vraie : 4GMs envoie donc `session.success=1` uniquement lorsque la case est cochée et omet complètement le champ lorsqu'elle est décochée. Ces étapes sont ordonnées et ne sont jamais rejouées automatiquement après une mutation réussie. Si seul l'envoi des emails échoue, la session reste considérée comme enregistrée et disparaît de la file, tandis qu'une alerte précise l'échec partiel. Lorsqu'un fichier est fourni, il est limité à 12 Mo et validé comme JPEG, PNG ou WebP avant tout appel distant.

L'action `Disponibilités` :

- ouvre un sélecteur de date mobile-first, initialisé sur le lundi qui suit le prochain lundi
- recharge immédiatement la journée à chaque changement de date
- recherche le GM actuellement sélectionné dans 4GMs en priorité grâce à son identifiant 4escape, avec le nom normalisé comme repli
- permet de modifier l'heure de début et de fin par pas de 5 minutes, la tâche facultative, le type de disponibilité obligatoire et les commentaires ; une petite croix intégrée permet d'effacer la tâche
- affiche la date sous la forme `lun. jj/mm/aaaa` et ouvre le picker natif lorsque l'utilisateur clique n'importe où dans le champ, comme pour les deux champs d'heure
- mémorise localement, par établissement et par GM, les derniers horaires, la dernière tâche et le dernier type de disponibilité choisis afin de les reproposer lors d'une future création ; une disponibilité existante reste toujours prioritaire
- affiche `Créer` lorsqu'aucun créneau n'existe et `Modifier` lorsqu'une disponibilité est déjà présente
- affiche une confirmation verte après une création/modification réussie et une alerte rouge avec explication en cas d'échec ; après une sauvegarde, charge automatiquement le jour suivant et le précise dans la confirmation
- crée un créneau si aucun n'existe, met à jour le `slotId` existant sinon, et propose sa suppression uniquement lorsqu'un créneau existe déjà
- signale explicitement un refus de suppression lié aux droits administrateur du compte 4escape utilisé

Le backend reproduit les appels de l'interface 4escape vers `/admin/planning-organization/json`, `/admin/planning-organization/slot-update-json`, `/admin/planning-organization/slot-remove-json` et `/admin/slots/organization-add`. Une tâche absente est envoyée sous la forme `task=` tandis que le type de disponibilité reste obligatoire et validé dans le catalogue. Les cookies fournis dans des captures réseau ne sont jamais stockés : 4GMs ouvre sa propre session avec les identifiants chiffrés de l'utilisateur.

Les listes `Tâche` et `Type de disponibilité` sont extraites de `window.App.BookingData.tasks` et `window.App.BookingData.slotAccountStatus`, puis mises en cache par établissement. Le rafraîchissement automatique par défaut est hebdomadaire, le lundi à `06:00`.

Chaque journée est repliable. Toutes sont fermées au chargement sauf la journée Game Master courante ou la prochaine qui contient des créneaux. La journée métier va par défaut de 06:00 à 05:59 le lendemain, de sorte qu’une partie à 01:00 reste rattachée à la veille. L’utilisateur peut repasser à une journée civile démarrant à minuit depuis Paramètres. Le premier panneau affiché est toujours cette journée courante : les groupes devenus antérieurs sont retirés, mais toutes les sessions réellement rattachées au jour conservé restent présentes, quelle que soit leur heure civile.

Une page `timelineDay` datée J dans 4escape couvre en réalité J 06:00 → J+1 06:00. Le client 4escape convertit donc chaque fenêtre métier demandée en pages source, fusionne leurs résultats puis recoupe les sessions sur leur véritable heure locale de début. Une synchronisation complète lancée après 06:00 redemande ainsi la page précédente nécessaire aux sessions civiles de 00:00 à 05:59. Les clés de journée renvoyées au frontend sont calculées dans `APP_TIMEZONE`, sans dépendre du fuseau du navigateur.

La vue Cartes utilise 2 colonnes sur mobile, 3 sur tablette et 4 sur desktop. Lorsqu'une journée ne contient qu'une seule session visible, cette carte occupe toute la largeur disponible, quel que soit le breakpoint.

## Paramètres utilisateur

L'onglet `Paramètres` permet à chaque utilisateur de :

- choisir son identité GM pour chaque établissement
- activer ou désactiver les notifications pour chaque établissement
- choisir séparément les notifications `Réservée`, `Annulation`, `Anonymous`, `Non finalisée` et `Créneau fermé/ouvert` sous `Réservations de mes créneaux` ; elles sont toutes précochées mais restent désactivées tant que l'interrupteur principal est coupé
- ajouter ou retirer jusqu’à trois rappels `Astreintes` et trois rappels `Parties tombées`, chacun avec son avance au format `HH:mm`
- choisir si les alertes d’autres GMs sont reçues pendant sa journée de travail opérationnelle
- activer un rôle responsable/soutien sur des jours choisis ; aucune catégorie ni aucun jour n’est coché par défaut
- tester les notifications Push avec réparation automatique de la subscription courante si elle est devenue invalide
- choisir sa vue de planning
- choisir les informations du résumé quotidien et les champs affichés
- choisir une journée Game Master `06:00 → 05:59` ou une journée civile

Les tabs sont ordonnés `Vue du planning`, `Notifications`, `Préférences`, `Établissements`, `Fonctionnalités`. Les préférences d’affichage sont enregistrées dès le clic et diffusées immédiatement à la vue Plannings déjà montée, sans rechargement de page.

Les établissements sont repliés par défaut lorsqu’il y en a plusieurs. Leur résumé affiche uniquement le nom de l’établissement. Avant vérification de l’affiliation, un avertissement explique qu’une connexion 4escape est nécessaire pour charger l’identité GM. La vérification initiale conserve les identifiants chiffrés par défaut sans ajouter de choix ni de long message à l’inscription ; la case de `Paramètres > Établissements` permet ensuite d’arrêter cette conservation.

Dans `Paramètres > Notifications`, les préférences sont également regroupées par établissement dans des volets `details/summary` lorsqu’il y a plusieurs escapes. L’ouverture d’un établissement referme automatiquement le précédent.

`Paramètres > Fonctionnalités` fournit un guide intégré concis de l’application. Sa recherche est insensible aux accents, affiche le nombre de fonctionnalités correspondantes, masque les branches sans résultat, ouvre automatiquement les cascades utiles et met les correspondances en rouge et en gras. Ce catalogue est mis à jour dans le même changement que toute évolution visible de 4GMs.

La section `Préférences` permet aussi de choisir la couleur principale sombre : rouge par défaut, violet, orange, vert ou bleu.

## Notifications Web Push

Les notifications de réservation sont déclenchées à chaque changement effectivement observé entre deux snapshots. Une réservation est considérée `Anonymous` et affichée `En cours` lorsque son client est `ANONYMOUS`, son nombre de joueurs vaut `0`, son montant payé vaut `0 €` ou son paiement est `unknown`. Le rapprochement par identifiant stable permet de distinguer un déplacement d'une disparition ; lorsqu’une réservation existante change de GM sans changer de statut, le modèle `Attribution d’une réservation` annonce explicitement `Attribution` au nouveau GM ou `Désattribution` à l’ancien. Une partie supprimée du planning reste traitée comme une annulation. Un objet 4escape fermé conserve uniquement sa salle, ses GMs, son éventuel état `En appel` et ses chronomètres : son statut devient `FERMÉ` et ses données de réservation, joueurs, client, paiement, commande et session sont vidées.

Sous l'interrupteur principal `Réservations de mes créneaux`, cinq sous-catégories peuvent être activées indépendamment :

- `Réservée` : Non réservé → Paiement incomplet/Réservé, ou En cours → Réservé
- `Annulation` : retour à Non réservé, désattribution du GM ou disparition du planning
- `Anonymous` : Non réservé → En cours
- `Non finalisée` : Anonymous → Non réservé
- `Créneau fermé/ouvert` : entrée dans une fermeture ou réouverture du créneau

Les cinq sous-catégories valent `ON` par défaut mais sont grisées et sans effet tant que l'interrupteur principal, lui-même `OFF` par défaut, n'est pas activé.

Les rappels de session sont désactivés par défaut et indépendants des changements de réservation. Pour chaque établissement, le bouton `+` permet de créer jusqu’à trois délais distincts dans `Astreintes` et trois dans `Parties tombées`, chacun compris entre `00:01` et `23:59` (`02:00` est proposé en premier). Les règles `Astreintes` ciblent exclusivement le tout premier créneau attribué de chaque journée opérationnelle, qu’il soit libre, réservé ou non marqué `availableOnCall` ; une fermeture est exclue et un créneau ultérieur du même jour ne remplace jamais cette première cible. Les règles `Parties tombées` ciblent la première vraie réservation de la journée, puis la première réservation de chaque nouvelle série séparée par au moins une astreinte ; deux parties réservées consécutives ne génèrent donc qu’un rappel. Elles acceptent uniquement `Paiement incomplet` ou `Réservé` (`paymentStatus` `unpaid` ou `paid`) et excluent les sessions Anonymous/`En cours` ainsi que les événements `unknown`/`not_applicable`. L'évaluation a lieu chaque minute à partir de vrais instants `APP_TIMEZONE`, y compris lors des changements d'heure. Un premier envoi ne reste éligible que pendant les deux minutes qui suivent son heure théorique : une partie réservée après cette limite ne provoque pas de rappel de rattrapage en même temps que sa confirmation. Une vraie tentative Push échouée peut encore être reprise toutes les dix minutes avant le début de la session. Au démarrage, l’évaluation attend le rafraîchissement Planning ; ses états SQLite distinguent catégorie, délai, journée et session, sérialisent les envois concurrents et sont purgés après 90 jours. Une réservation reprise à temps peut devenir la première de sa série et remplacer la cible du rappel. L’évaluation attend la fin d’une acquisition Planning en cours sur l’établissement. Le contenu par défaut indique l’avance configurée via `{delai}`, sous la forme `02h00` ou `mm min` lorsqu’elle est inférieure à une heure, et le message ouvre la réservation ciblée dans Planning.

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

Un service Push peut expirer ou révoquer un abonnement. Après un HTTP 404 ou 410, 4GMs retire cet endpoint de la livraison et tente de le remplacer à la prochaine vérification. Sur un appareil déjà autorisé, l’abonnement est vérifié au plus une fois par période de 24 heures à l’ouverture. Une nouvelle connexion vérifie aussi l’association de l’appareil. Lorsque le navigateur signale lui-même un nouvel abonnement, le Service Worker le transmet au serveur.

La session d’un appareil peut être prolongée en rouvrant 4GMs tant qu’elle est valide. Le serveur envoie un avertissement douze heures avant l’expiration aux appareils liés à cette session. Une session expirée ou révoquée interrompt les livraisons vers les appareils associés. Les appareils existants sont associés lors de leur prochaine vérification.

Les envois utilisent une urgence haute et une TTL d’au plus 24 heures, limitée par la durée restante de la session associée. Le badge mobile utilise un 4 et un chronomètre monochromes sur fond transparent. Un tag stable remplace les doublons d’un même événement et les autres événements gardent leur propre notification. La livraison finale reste soumise aux règles du système mobile et du navigateur ; le bouton `Bien recevoir les notifications` de `Paramètres > Notifications` ouvre à la demande une aide mobile-first qui détecte la plateforme/modèle lorsque le navigateur l’expose et indique où vérifier notifications, batterie et activité en arrière-plan. Cette modale ne s’ouvre jamais automatiquement lors de l’activation ou de l’enregistrement des notifications. Lorsqu’une dernière livraison a échoué avec `Aucun appareil Push actif pour ce compte`, une modale globale `Avertissement notifications` propose toutefois de renouveler en arrière-plan l’abonnement de l’appareil courant, avec ou sans ouverture explicite du guide. Ces deux actions restent côte à côte ; le bouton `Me le rappeler plus tard` placé dessous ferme la modale comme sa croix. Elle affiche ensuite le résultat dans une alerte et, après un échec, la croix ou ce report, attend au moins une heure avant de réapparaître automatiquement. Les administrateurs peuvent aussi prévisualiser les instructions de chaque famille d’appareil prise en charge depuis cette même modale.

### HTTPS

Web Push et Service Workers nécessitent un contexte sécurisé. `localhost` est accepté pour le développement, mais un déploiement distant doit être servi en HTTPS.

### iPhone / iPad

Sur les versions d'iOS/iPadOS prenant en charge Web Push pour les Web Apps, la PWA doit généralement être ajoutée à l'écran d'accueil avant de pouvoir recevoir des notifications Push. Le viewport couvre toute la surface disponible, y compris les safe areas de l’application installée, et reste verrouillé à l’échelle 100 % ; les champs tactiles conservent une taille empêchant aussi le zoom automatique d’iOS lors du focus.

## Game Masters

Les GMs sont récupérés lors de l'ajout/modification d'une plateforme et mis en cache avec leur couleur d’avatar et leur éventuel numéro mobile (les fixes ne sont pas enregistrés).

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

Valeur par défaut : `30 minutes`, réglable indépendamment du planning dans `Admin > Configuration` avec le même champ éditable et les mêmes suggestions. Chaque passage automatique reprend la journée civile courante et les `14` journées précédentes par défaut ; cette portée est réglable de `14` à `92` jours afin d’alimenter en permanence la file des sessions à enregistrer.

Lorsqu’un mois n’a jamais été synchronisé :

- mois courant : récupération du `1er` jusqu’à aujourd’hui inclus
- M-1 et M-2 : récupération du premier au dernier jour du mois

Après ce remplissage, le backend réactualise à chaque cycle la portée glissante configurée. Elle peut traverser un changement de mois : les derniers jours du mois terminé continuent donc à refléter une annulation, un déplacement ou une modification tardive du planning. Après une interruption, la portée est temporairement élargie jusqu'à la dernière journée synchronisée afin de combler les jours manqués, dans la limite des trois mois visibles.

Une actualisation forcée depuis la ligne Admin respecte au contraire exactement la durée affichée : `N` signifie `[aujourd'hui-N à 00:00, demain à 00:00[`. Elle ne déplace pas le checkpoint du dernier succès automatique, afin que le prochain passage planifié conserve son éventuel rattrapage. Toutes les pages source nécessaires sont validées avant que les segments mensuels soient écrits ensemble ; si 4escape renvoie une erreur ou un JSON sans collection de planning explicite, aucune journée ni aucun état de synchronisation n'est effacé. Lorsqu'une réponse valide ferait disparaître une réservation déjà stockée, la plage est relue une seconde fois et n'est appliquée que si les deux acquisitions concordent.

L’historique SQLite utilisé par cet onglet est écrit uniquement par la synchronisation Stats, avec ses fenêtres civiles. Les synchronisations Planning 06:00 → 06:00 n’y écrivent pas. Lorsqu’une évolution du parsing ou des fenêtres peut réparer des mois déjà considérés comme synchronisés, une migration invalide leur état de remplissage une seule fois afin qu’ils soient reconstruits à la prochaine synchronisation ou consultation. La migration de correction des timestamps et identités supprime également les anciennes lignes ambiguës afin qu'elles ne soient jamais affichées pendant ce nouveau remplissage.

Un administrateur dispose également du bouton `Actualiser` dans la vue Stats pour reconstruire entièrement le mois sélectionné. Le bouton `Forcer actualisation` de la ligne Admin sert, lui, à corriger précisément les derniers jours choisis. La dernière synchronisation réussie est mémorisée séparément pour chaque établissement et chaque mois.

## Administration des comptes

Dans `Admin > Établissements`, le formulaire d’ajout/modification et chaque établissement connecté sont présentés dans des volets `details/summary` exclusifs : ouvrir un volet referme le précédent.

`Admin > Comptes` présente `Notification personnalisée` et `Comptes enregistrés` dans des volets `details/summary` exclusifs : ouvrir l’un referme automatiquement l’autre, et toute future section de cet onglet doit réutiliser le même comportement. Le tableau des comptes reste compact à quatre colonnes : `Compte`, `Rôle`, `Affiliations` et `Action`. Le bouton `Gérer` ouvre une modale qui permet de :

- voir les informations détaillées du compte, ses notifications, appareils et dates d’activité
- modifier son rôle
- modifier ses affiliations aux établissements
- modifier ses identités GM par établissement
- envoyer un email de réinitialisation du mot de passe ou en saisir directement un nouveau avec confirmation
- supprimer le compte

L’écran de connexion propose `Mot de passe oublié`. La réponse reste identique pour une adresse connue ou inconnue. Pour un compte existant, 4GMs envoie via SMTP un lien temporaire à usage unique ; seul son hash est conservé en SQLite. Une réinitialisation réussie invalide le lien, les autres liens du compte et toutes ses anciennes sessions.

Le volet `Notification personnalisée` permet de choisir plusieurs utilisateurs dans un dropdown multi-sélection, avec `Tout sélectionner` et `Tout désélectionner`, puis d’envoyer un seul titre et un seul contenu à tous leurs appareils Push enregistrés. Le backend traite la liste dans une seule requête, agrège les résultats complet/partiel/impossible et alimente l’historique `Envoyée`/`Reçue` avec l’administrateur comme expéditeur.

La recherche continue de prendre en compte l’email, le rôle, les affiliations, les identités GM, les appareils et les préférences de notifications même lorsque ces informations ne sont pas toutes affichées directement dans le tableau.

La ligne `Voir en tant que` utilise le sélecteur compact/recherchable commun, avec `Nouveau` puis toutes les adresses email enregistrées. Le changement de compte est immédiat. `Nouveau` conserve les données, préférences, affiliations et identité du compte administrateur afin de reproduire sa vue avec les droits d'un utilisateur classique ; `Revenir Admin` restaure ensuite la session administrateur d'origine.

Dans Admin > Historique > Synchronisations du planning, les mises à jour de la journée et du cache complet affichent l’établissement, la provenance, le résultat et le détail des échecs. La liste est paginée et conserve 30 jours de synchronisations.

Admin > Historique > Notifications conserve la vue des envois et réceptions Push. Son onglet affiche le nombre de nouvelles lignes `Error` depuis la dernière ouverture par l’administrateur courant. Un clic avec cette bulle remet le compteur à zéro et ouvre la liste préfiltrée sur `Statut = Error` ; sans bulle, l’historique s’ouvre sur `Toutes`. Pour les filtres actifs, l'écran retient par défaut, pour chaque utilisateur, ses 10 dernières actions `Envoyées` et ses 10 dernières notifications `Reçues`. Le champ `Par utilisateur et par type` règle cette limite de 1 à 100. Le résultat est paginé à 20 lignes par défaut, avec tailles de page 10, 20, 50 ou 100 et une recherche sur le titre, le contenu, les utilisateurs et les destinataires. Le champ `Utilisateur` utilise le sélecteur compact/recherchable commun sur les comptes enregistrés ; `Type de notification` permet de choisir `Toutes`, `Envoyées` ou `Reçues`, et `Statut` permet de choisir `Toutes`, `OK` ou `Error`. La chip `Envoyée` est bleue et la chip `Reçue` verte. Les entrées restent classées chronologiquement avec les plus récentes en haut ; lorsqu’une action envoyée et ses réceptions affichent la même minute, les réceptions apparaissent au-dessus et l’action envoyée juste en dessous. Chaque erreur expose un bloc de détail et, lorsque le fournisseur Push renvoie plusieurs échecs, la cause est précisée appareil par appareil.

Une notification automatique n'est jamais ajoutée comme `Envoyée` : sa ligne `Reçue` affiche `Serveur -> email_utilisateur`. Lorsqu'une alerte, un retour ou une autre action est déclenchée par un utilisateur, chaque destinataire reçoit sa propre ligne `Reçue` au format `email_expediteur -> email_destinataire`. Côté `Envoyée`, l'action est regroupée pour l'expéditeur au format `email_expediteur -> Plusieurs utilisateurs` ; le bouton ouvre une modale listant tous les destinataires concernés et leur résultat de livraison. `OK` signifie qu'au moins un appareil Push du destinataire a accepté l'envoi ; `Error` signale qu'aucun appareil n'a accepté la notification, notamment lorsqu'aucun appareil Push actif n'est enregistré. Chaque nouvel envoi conserve aussi le libellé de tous les appareils ciblés et le résultat propre à chacun (`Accepté`, `Expiré` ou `Échec`) : ils apparaissent directement sur la carte et, pour un envoi groupé, sous chaque destinataire dans la modale. Une entrée antérieure à cette conservation l'indique explicitement au lieu de laisser croire qu'aucun appareil n'existait.

Chaque carte de l’historique possède un bouton de relance illustré par l’icône `RotateCcw`. Il renvoie le même titre, le même contenu et le même chemin au même destinataire ou groupe, que l’envoi initial ait réussi ou échoué. Cette nouvelle tentative crée ses propres lignes d’historique et porte, juste après son statut, une chip bleue avec la même icône.

Un administrateur ne peut pas retirer son propre rôle depuis cette page ni supprimer le dernier administrateur.

## API externe

`Admin > API` centralise les intégrations externes officiellement exposées par 4GMs. Les routes internes utilisées par le frontend ne font pas partie de ce contrat public.

Tout en haut de l’onglet, une clé unique est générée automatiquement au premier accès. Elle est chiffrée au repos avec la clé de chiffrement de l’application ; l’interface permet de l’afficher avec un œil, de la copier, ou de la régénérer. Le reroll demande une confirmation explicite et invalide immédiatement l’ancienne clé.

Les appels externes utilisent l’en-tête standard :

```text
Authorization: Bearer <API_KEY>
```

La première route documentée est :

```text
GET /api/external/v1/stats
```

Paramètres :

- `locationId` : identifiant numérique d’un établissement 4GMs
- `gmId` : identifiant externe 4escape d’un Game Master de cet établissement
- `months` : un ou plusieurs mois `YYYY-MM` séparés par des virgules, avec un maximum de 24 mois par requête

Exemple :

```text
GET /api/external/v1/stats?locationId=1&gmId=666c47cd43dddd4276756c61&months=2026-07,2026-08
```

La réponse reprend exclusivement l’historique Stats déjà disponible dans SQLite pour ce GM : total des games, répartition par salle, index `by_date` avec des clés `MM-YYYY`, index `by_room` avec des clés correspondant aux `roomId`, et liste complète des sessions. Les regroupements conservent les timestamps de début ; `by_room` ajoute aussi les sessions avec `start`, `end` et `durationMinutes`. Chaque salle expose `uniqueRate`, issu du tarif de salle configuré dans Stats pour le compte 4GMs associé au GM, avec le même fallback de 20 € qu’en Stats. Les items exposent eux aussi `end`, `durationMinutes` et `uniqueRate`, afin qu’un consommateur externe puisse calculer directement le temps total et les montants par salle. `by_date` conserve aussi les informations de synchronisation et la répartition par salle du mois. Les informations client inutiles ne sont pas exposées. Pour le mois courant, les parties futures restent exclues comme dans l’onglet Stats.

L’onglet Admin sert également de banc de test : l’établissement est prérempli avec celui actuellement choisi dans la Vue Planning et le GM avec l’identité sélectionnée pour cet établissement ; l’administrateur peut ensuite les changer via les mêmes sélecteurs compacts et recherchables que le changement d’identité de la Vue Planning. Les mois utilisent le même principe dans un dropdown multi-sélection, avec des libellés français `mmmm yyyy` tout en envoyant toujours `YYYY-MM` à l’API. 4GMs injecte automatiquement les IDs dans la requête. Les boutons `Copier` et `Exécuter` permettent respectivement de récupérer un cURL complet ou d’afficher directement le retour JSON. Sous la requête générée, un `details/summary` fournit aussi un exemple explicite de réponse avec trois parties.

## Configuration administrateur

`Admin > Configuration` présente ses grandes sections sous forme de volets `details/summary` exclusifs et fermés par défaut pour conserver un écran compact. La ligne Actions rapides permet de redémarrer 4GMs et attend automatiquement la nouvelle instance avant de recharger la page. Le premier panneau configure l’envoi d’email et ses templates. La section de synchronisation regroupe toutes les actualisations automatiques dans une liste unique et éditable :

- Planning de la journée : `10 minutes` par défaut, avec la journée opérationnelle courante et `0` journée précédente en plus
- Plannings en cache : `30 minutes` par défaut, pour `3` semaines calendaires au total et tous les GMs de chaque établissement
- Stats : `30 minutes` par défaut, avec aujourd'hui et les `14` journées civiles précédentes au minimum
- Game Masters : `1 jour` par défaut à `06:00`
- Tâches et types de disponibilité : `1 semaine` par défaut le lundi à `06:00`

Chaque actualisation utilise le même éditeur flexible : tous les X mois/semaines/jours/heures/minutes, ou une expression CRON. Les trois portées chiffrées sont éditables dans leur ligne et toutes les lignes proposent un forçage immédiat. Les planifications sont évaluées chaque minute côté backend. Les anciennes fréquences exprimées uniquement en minutes restent migrées automatiquement lorsque nécessaire.

Le même onglet permet de personnaliser séparément les notifications de changement de statut d’une réservation, de créneau fermé/ouvert, d’attribution ou désattribution d’une réservation existante, les rappels de session, les alertes GM et les nouveaux retours utilisateurs. Les valeurs par défaut des deux cas spécialisés sont `Créneau {statut} · {salle}` avec `Le {date} à {heure}` (`{statut}` vaut `FERMÉ` ou `OUVERT`), et `{type_attribution} · {salle}` avec les trois lignes `Le {date} à {heure} ·`, `{client} · {nb_joueurs} joueurs`, `{statut}` ; `{type_attribution}` vaut `Attribution` ou `Désattribution`. Le rappel par défaut commence par `Dans {delai}`. Pour chaque type, l'administrateur peut modifier :

- une provenance optionnelle ajoutée au début du titre
- le titre et le contenu avec variables dynamiques ; les retours à la ligne saisis dans le contenu sont conservés dans la notification envoyée
- des blocs conditionnels `{{if variable == "valeur"}}…{{elsif variable == "autre valeur"}}…{{else}}…{{endif}}`, avec normalisation des anciennes fermetures et un parseur partagé par l’aperçu et le serveur. Les variables peuvent aussi être entourées d’accolades dans une comparaison. Les blocs acceptent autant de branches `elsif` que nécessaire, également avec `!=` et imbriquables ; les comparaisons se combinent avec `AND` et `OR`, `AND` est prioritaire et les parenthèses définissent les groupes à évaluer d’abord ; un guide repliable et un bouton insèrent un bloc complet sur mobile, tandis que l’aperçu signale immédiatement toute syntaxe ou variable invalide et bloque Test/Enregistrer jusqu’à correction
- le maintien visible de la notification lorsque le navigateur le permet
- le chemin interne unique ouvert au clic, avec paramètres d’URL et variables propres au modèle ; sa valeur par défaut est préremplie puis rappelée sous le champ lorsqu’elle est modifiée
- le bouton `Tester`, qui envoie sans l'enregistrer le brouillon affiché au compte GM choisi dans le sélecteur ; le compte administrateur courant est choisi par défaut

Le résultat du test s'affiche dans une modale avec le statut de chaque appareil, les abonnements expirés ou refusés et les causes locales possibles. Une acceptation signifie que le fournisseur Push a pris le message en charge ; elle ne peut pas garantir à elle seule que le système iOS/Android l'a réellement affiché. Pour les changements de statut, les variables disponibles incluent notamment `{date}`, `{relative_date}`, `{statut}`, `{statut_precedent}` et `{nb_joueurs}`. Les rappels disposent notamment de `{type_rappel}`, `{statut}`, `{jour}`, `{date}`, `{relative_date}`, `{heure}`, `{salle}` et `{delai}`. Les notifications de nouveaux retours disposent de `{email}`, `{date}`, `{relative_date}` et `{message}`. L’interface indique sous chaque variable ses valeurs possibles ou un exemple concret. `{date}` rend par exemple `Dim. 11 Oct.` ; `{relative_date}` rend `Aujourd’hui`, `Demain`, puis cette même date compacte au-delà. Pour les notifications de planning, le calcul respecte la limite de journée 00:00 ou 06:00 du destinataire. Les variables d’heure injectées dans le contenu utilisent la notation `18h30`. Chaque modèle n’accepte dans son chemin que les variables effectivement fournies au moment de son envoi ; les destinations externes et les routes `/api`, y compris encodées, sont refusées.

Les modèles sont stockés dans SQLite et appliqués côté serveur au moment de l'envoi. Les nouveaux Push ne contiennent plus aucun bouton d’action et la carte obsolète `J'arrive` n’est plus affichée dans la personnalisation. Les anciens boutons enregistrés sont supprimés lors de la normalisation sans perdre les autres réglages ; le backend et le Service Worker conservent uniquement leurs branches de compatibilité pour les notifications déjà livrées avant cette migration.

## Retours utilisateurs

Les utilisateurs non administrateurs disposent d’un onglet `Retours` pour transmettre un bug, une demande de fonctionnalité ou un conseil. Un titre de 160 caractères maximum peut être renseigné mais reste facultatif. Chaque message est stocké avec l’utilisateur, sa date et son heure.

Dans Admin > Retours, le bouton d’action rapide copie le titre facultatif et le message séparés par une ligne vide avant de passer de Nouveau ou Backlog à En cours. Si la copie échoue, le statut reste inchangé. Les actions suivantes passent de En cours à À vérifier puis à Traité sans modifier le presse-papiers. Seul le bouton de détail reste disponible pour un retour traité.

`Admin > Retours` affiche le titre facultatif au-dessus de la date/heure et de l’expéditeur. La liste est paginée côté serveur, recherchable dans le titre, le message ou l’utilisateur, filtrable par utilisateur et par plusieurs statuts simultanés, et triable par date croissante ou décroissante. Chaque bouton de statut affiche au-dessus de lui le nombre de retours correspondant sous les filtres utilisateur et recherche courants, sans dépendre des statuts cochés. Les statuts utilisent les mêmes boutons-pastilles actifs/inactifs que les filtres des logs ; `Nouveau`, `Backlog`, `En cours` et `À vérifier` sont actifs par défaut, dans cet ordre, et le groupe occupe une ligne dédiée sur mobile. Toute la ligne ouvre le détail au clic ou au clavier. Le titre et le message peuvent y être modifiés ; cette modale reste ouverte lors d’un clic à côté et se ferme avec sa croix ou une action explicite. Le compteur de l’onglet correspond à tous les retours non marqués `Traité`, indépendamment de la page et des filtres, et est aussi repris sur le bouton principal `Admin`. Chaque nouveau retour utilisateur peut déclencher une notification Push personnalisable destinée aux administrateurs. Le bouton `Ajouter` permet aussi à un administrateur de créer un mémo avec son propre compte ; ce mémo est directement classé `Backlog` et ne déclenche pas de notification de nouveau retour. Un retour peut être placé en `Backlog` (ligne désaturée), `En cours` (ligne jaune/orange), `À vérifier` (ligne et bouton outlined bleus), `Traité` (ligne verte) ou supprimé définitivement.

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

Les actions API `POST` / `PUT` / `DELETE` ainsi que les réponses API en erreur sont journalisées automatiquement sous la catégorie `api-request`, sans enregistrer les payloads. Lorsqu’une requête ou une opération concerne un escape précis, son nom est ajouté aux métadonnées du log. Les synchronisations automatiques utilisent également des catégories explicites comme `planning-today-sync`, `planning-sync`, `stats-sync`, `gm-sync` ou `availability-catalog`.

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

### Redémarrage depuis 4GMs

L’action **Redémarrer 4GMs** relance le serveur au sein du conteneur. Le lanceur fourni dans l’image prend en charge ce redémarrage, sans configuration supplémentaire pour Docker Compose ou Unraid. La modale ferme l’attente et recharge la page dès que la nouvelle instance répond. Les arrêts demandés par Docker sont transmis au serveur et les sorties inattendues restent gérées par l’hôte.

Les synchronisations manuelles, enregistrements avec photo et envois d’emails acceptés sont traités par la file SQLite. Le payload est chiffré puis effacé à la fin du traitement. L’application présente les résultats des opérations réalisées depuis un compte connecté jusqu’à sept jours après leur exécution. Sur l’écran Mot de passe oublié, la réponse générique préserve la confidentialité du compte. Les tâches en attente reprennent au démarrage. Si le serveur s’arrête pendant une mutation, son résultat est signalé comme incertain pour éviter une exécution en double.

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

Les trois nombres suivent désormais `APPLICATION.FEATURES.UI`. Le premier augmente pour une évolution structurelle majeure de l’application, le deuxième pour une fonctionnalité ou un changement de comportement et le troisième uniquement pour une livraison visuelle sans changement fonctionnel, de données ou d’API. Une hausse remet à zéro tous les compteurs situés à sa droite et une livraison mixte utilise la catégorie la plus forte. Pour raccorder l’ancien compteur sans réécrire l’historique Git, les releases fonctionnelles `1.0.25`, `1.0.29` et `1.0.30` sont considérées rétrospectivement comme les paliers `1.1.0`, `1.2.0` et `1.3.0` ; la release fonctionnelle suivante augmente donc le compteur `FEATURES` depuis ce dernier palier.

Le clic sur le logo affiche la version issue de `package.json` ainsi que la date du build injectée par Vite. Il n'existe plus de fichier, de validation ni de modale de patch notes.

La disponibilité d’un nouveau Service Worker est vérifiée au chargement, chaque minute lorsque l’application est visible et en ligne, au retour au premier plan/réseau, ainsi qu’à chaque navigation SPA (page, tab ou modale). L’état reste mémorisé si le worker finit son installation avant que l’interface soit prête, et `/sw.js` est toujours servi sans cache intermédiaire afin que la modale apparaisse sans nécessiter un rechargement préalable.

La modale de mise à jour PWA conserve le bouton `Actualiser`. Fermer cette modale, cliquer hors de la modale ou utiliser Échap applique également la mise à jour immédiatement. La route complète courante est mémorisée juste avant le rechargement puis restaurée avant l’initialisation Vue, afin de revenir sur la page et la modale en cours plutôt que sur `/planning`.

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

Toutes les alertes utilisateur sont rendues dans une pile globale fixée en haut de l'écran, au-dessus des modales et de la navigation, avec des fonds opaques et des couleurs harmonisées pour les succès, avertissements et erreurs. Elles disparaissent automatiquement après cinq secondes et les alertes munies d’une croix peuvent aussi être fermées immédiatement. Une perte de communication frontend/backend ou une erreur de passerelle vers 4escape affiche globalement `4GMs n’arrive pas à communiquer correctement avec le service distant` puis `Veuillez utiliser 4escape en attendant !`, avec le code HTTP réel. Pour un compte administrateur, une seconde ligne `Détail développeur` complète le message compréhensible avec la méthode, la route et le détail serveur nettoyé. Une réponse API réussie retire l'alerte globale de communication ; une alerte fermée pendant une panne ne se rouvre qu’après un rétablissement puis une nouvelle panne.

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
- Web Push répétable, personnalisation des retours à la ligne et du chemin interne au clic, compatibilité des anciennes actions, PWA / Service Worker / branding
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


### Planning global et sessions

Le planning personnel transporte aussi le tableau de la journée courante si elle est entièrement en cache. À la reprise, l’horloge avance immédiatement et la consultation automatique reste locale à 4GMs. Les lieux et le tri sont mémorisés par compte. Le filtre Devis est désactivé par défaut et partagé entre les vues. Un devis seul reste non réservé. Une réservation au même horaire dans la même salle est prioritaire. Les dates relatives respectent le début de journée du compte et le fuseau configuré.

Ignorer une session après confirmation la retire définitivement des rappels de ce compte pour cet établissement, sans modifier 4escape, le planning ou les statistiques. Les commentaires de commande sont présentés du plus récent au plus ancien. Les appareils affichent la date de réinscription et l’expiration fournie par le navigateur. Les notifications utilisent le logo aux couleurs du compte lorsque le navigateur le permet.
