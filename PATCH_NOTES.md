# 4GMs v1.0.4

Date : 11/08/2026

## Fonctionnalités / Expérience utilisateur

- Première version de l'application ! 🥳
- Après une mise à jour de l’application, un résumé des changements s’affiche automatiquement afin de voir rapidement ce qui a été ajouté ou amélioré.

## Fonctionnalités / Expérience Admin

## Détails techniques

- Ajout d’un fichier `PATCH_NOTES.md` à la racine comme source unique du résumé de version affiché dans l’application.
- Ajout d’une vérification automatique entre `package.json`, le patch note courant et le patch note de la version précédente lorsqu’une version change.
- Ajout d’un contrôle local pré-commit optionnel via `.githooks/pre-commit`, également vérifié par la CI.
- Le suivi de la version du patch note est mémorisé par utilisateur afin de ne présenter chaque note de version qu’une seule fois sur un appareil.
