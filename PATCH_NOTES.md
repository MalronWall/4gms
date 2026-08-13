# 4GMs v1.0.6

Date : 13/08/2026

## Fonctionnalités / Expérience utilisateur

- Le filtre « Parties réservées » garde maintenant ton dernier choix lorsque tu quittes puis rouvres 4GMs.
- L'en-tête du planning a été réorganisé pour rester clair sur ordinateur, tablette et mobile : établissement, identité GM, créneaux attribués, vue, dernière mise à jour, filtres puis actions.
- Une nouvelle action « Disponibilités » permet de consulter et modifier directement ta disponibilité 4escape pour une journée, avec tes propres identifiants enregistrés dans 4GMs.
- La fenêtre des disponibilités s'ouvre par défaut sur le lundi qui suit le prochain lundi et permet de choisir les heures, la tâche, le type de disponibilité et un commentaire, puis d'enregistrer ou de supprimer le créneau existant.
- Les messages d'erreur provenant des échanges avec le serveur sont maintenant affichés en français avec leur code HTTP pour faciliter le diagnostic.

## Fonctionnalités / Expérience Admin

- La carte « Synchronisation automatique » liste maintenant les autres mises à jour automatiques de 4GMs, dont la liste des Game Masters et les tâches/types de disponibilité, avec leur fréquence modifiable.
- Les notifications « Changement de statut d'une réservation » acceptent maintenant la variable `{nb_joueurs}`.
- Le mode « Voir en tant que » recharge maintenant immédiatement le planning, l'identité 4escape, les paramètres et les Stats du compte consulté ; « Revenir Admin » restaure les données de l'administrateur.

## Détails techniques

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
