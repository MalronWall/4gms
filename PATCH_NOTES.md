# 4GMs v1.0.5

Date : 13/08/2026

## Fonctionnalités / Expérience utilisateur

- Ajout de deux nouvelles options dans Paramètres → Vue du planning :
    - Icônes associées
    - Commentaire
- Les icônes associées à une réservation peuvent maintenant être affichées directement dans le planning.
- Les commentaires d’une réservation peuvent maintenant être affichés directement dans le planning, toujours en dernière position pour rester lisibles.
- Ajout d’un filtre « Parties réservées » sous les boutons Cartes / Tableau / Timeline.
- Quand ce filtre est activé, seules les parties réservées restent affichées.
- Si une journée ne contient aucune partie réservée, son contenu est entièrement masqué tout en conservant le comportement habituel des autres journées.
- Amélioration de l’affichage des icônes associées dans la vue Timeline, notamment sur mobile.
- Amélioration de l’affichage des commentaires dans la vue Tableau afin qu’ils restent visuellement rattachés à la réservation concernée.

## Fonctionnalités / Expérience Admin

## Détails techniques

- Récupération de `booking.observations` depuis la réponse de `/admin/planning/json`.
- Réutilisation de la logique existante de récupération des icônes de réservation pour les afficher également dans le planning.
- Ajout du filtrage local des créneaux réservés pour les vues Cartes, Tableau et Timeline.
- Masquage complet de `.planning-day-details` lorsqu’aucune réservation n’est présente dans une journée filtrée.
- Conservation du `.planning-day-summary` lorsqu’au moins une réservation reste visible.
- Ajustement du comportement de focus provenant des notifications afin qu’une réservation ciblée puisse toujours être retrouvée même si le filtre « Parties réservées » est actif.
