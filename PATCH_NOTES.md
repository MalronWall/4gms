# 4GMs v1.0.6

Date : 13/08/2026

## Fonctionnalités / Expérience utilisateur

- Le filtre « Parties réservées » garde maintenant ton dernier choix lorsque tu quittes puis rouvres 4GMs.
- L'en-tête du planning a été réorganisé pour rester clair sur ordinateur, tablette et mobile : établissement, identité GM, créneaux attribués, vue, dernière mise à jour, filtres puis actions.
- Une nouvelle action « Disponibilités » permet de consulter et modifier directement ta disponibilité 4escape pour une journée, avec tes propres identifiants enregistrés dans 4GMs.
- La fenêtre des disponibilités s'ouvre par défaut sur le lundi qui suit le prochain lundi et permet de choisir les heures, la tâche, le type de disponibilité et un commentaire, puis d'enregistrer ou de supprimer le créneau existant.
- Les messages d'erreur provenant des échanges avec le serveur sont maintenant affichés en français avec leur code HTTP pour faciliter le diagnostic.
- La fenêtre des disponibilités distingue maintenant clairement la création et la modification, affiche la date avec le jour de la semaine, ouvre les sélecteurs de date/heure au clic sur tout le champ et confirme en vert lorsque l'enregistrement réussit.
- Les derniers horaires, la tâche et le type de disponibilité choisis sont mémorisés pour faciliter la prochaine création de disponibilité.
- Dans la vue Cartes, une journée qui ne contient qu'une seule session visible utilise maintenant toute la largeur disponible.
- L'installation d'une mise à jour utilise maintenant le bouton « Actualiser » et le résumé des nouveautés n'apparaît qu'après le rechargement effectif de l'application, avec son bouton toujours accessible.

## Fonctionnalités / Expérience Admin

- La carte « Synchronisation automatique » affiche maintenant Plannings, Stats, Game Masters et Tâches/types de disponibilité à la suite, avec le même réglage flexible de fréquence pour chaque actualisation.
- Les notifications « Changement de statut d'une réservation » acceptent maintenant la variable `{nb_joueurs}`.
- Le mode « Voir en tant que » recharge maintenant immédiatement le planning, l'identité 4escape, les paramètres et les Stats du compte consulté ; « Revenir Admin » restaure les données de l'administrateur.
- Toutes les actualisations automatiques peuvent maintenant être planifiées en mois, semaines, jours, heures, minutes ou avec une expression CRON.

## Détails techniques

- Fiabilisation de l'arrêt du mode développement : le frontend et le backend sont maintenant supervisés ensemble, le backend ferme proprement Fastify, ses tâches planifiées et SQLite, et un second `Ctrl+C` force le nettoyage des processus restants.

- Ajout de la préférence persistée `planning_reserved_only` et propagation dans les réglages Planning.
- Ajout des routes personnelles `GET/PUT/DELETE /api/planning/locations/:id/availability`, exécutées avec les identifiants 4escape chiffrés de l'utilisateur connecté.
- Ajout du parsing des événements `organization` de `/admin/planning-organization/json` avec rapprochement prioritaire par `account._id`, récupération du `slotId`, des heures, de la tâche, du statut et des observations.
- Ajout du parsing et du cache SQLite de `window.App.BookingData.tasks` et `window.App.BookingData.slotAccountStatus`, avec actualisation hebdomadaire par défaut le lundi à 06:00.
- Ajout des appels 4escape de création, mise à jour et suppression via `/admin/slots/organization-add`, `/admin/planning-organization/slot-update-json` et `/admin/planning-organization/slot-remove-json`.
- Ajout d'une normalisation centrale des erreurs API et réseau, notamment `Failed to fetch` vers HTTP 503 et les délais dépassés vers HTTP 504.
- Ajout de `{nb_joueurs}` aux variables autorisées et au rendu serveur des notifications de changement de statut.
- Correction de l'enregistrement SQLite des préférences de notifications qui fournissait huit valeurs pour sept colonnes.
- Les tests Vitest utilisent maintenant un reporter compact, des diffs tronqués et des traces internes `node_modules` filtrées.
- La version du backend est lue depuis `package.json` et le Service Worker reçoit cette même version au build, afin de supprimer les copies manuelles inutiles du numéro de release.
- Les tâches Plannings, Stats, Game Masters et catalogue de disponibilités évaluent maintenant chaque minute une planification structurée persistée, avec migration automatique des anciens intervalles.
- Correction CSS de la largeur du sélecteur Cartes/Tableau/Timeline afin que le texte de dernière mise à jour n'étire plus le fond du sélecteur sur ordinateur.
- La transition de mise à jour PWA utilise désormais un marqueur de session afin d'afficher le patch note uniquement après la prise de contrôle du nouveau Service Worker et le rechargement.
- Ajout d'un conteneur scrollable et d'un footer fixe dans la modale de patch note pour garantir son utilisation sur les petits écrans.
- Ajout de `AI_PROJECT_PROMPT.txt`, auto-maintenu, pour conserver les règles durables de reprise du projet sans dupliquer le numéro de version.
- Ajout d'une mémoire locale des valeurs réutilisables du formulaire de disponibilité, isolée par établissement et par Game Master, sans réutiliser les commentaires d'un autre jour.
- Les jobs Planning et Stats utilisent désormais le même moteur de planification calendrier/CRON que les autres tâches de maintenance.
