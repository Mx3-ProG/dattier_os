# Bascule de la production vers un nouveau projet Supabase

Ancien projet : Studio-OS-Monolithe (`kaedxrnfrccwsekmbbbv`). On copie **la base
et les comptes Supabase Auth avec leurs identifiants d'origine** : l'application
relie chaque personne à son identifiant Supabase (`subject`), donc des comptes
recréés perdraient l'accès à leurs établissements. Les fichiers (S3) et Stripe
ne bougent pas.

Scripts : `scripts/bascule/bascule.sh`, `scripts/bascule/comparer-bases.ts`,
`scripts/bascule/vercel.sh`. Les secrets sont tapés sans écho. Les copies vont
dans `~/studio-os-bascule/` (hors du dépôt, accès réservé au propriétaire) :
elles contiennent des données personnelles.

Chaîne « rôle postgres » demandée par `bascule.sh` : celle du pooler en mode
session (Dashboard → Connect → Session pooler), port 5432 :
`postgresql://postgres.REF:MOT_DE_PASSE@aws-0-REGION.pooler.supabase.com:5432/postgres`.

## Prérequis

- Le mode maintenance (migration 220) doit être **en production avant** la
  bascule : `npm run db:migrate` sur la prod puis déploiement. Sans lui, `fermer`
  échoue et il ne reste que `geler` (les visiteurs voient alors des erreurs).

- `supabase login` sur le compte qui possède la prod ; `supabase projects list`
  doit montrer `kaedxrnfrccwsekmbbbv`.
- `brew install postgresql@17` (psql 17, nécessaire pour une base Postgres 17).
- Docker Desktop démarré (la CLI Supabase s'en sert pour `pg_dump`).
- Deux projets neufs, même organisation et même région que l'ancien :
  **un projet de répétition** (supprimé après) et **le projet définitif** (Pro).
  `restaurer` n'accepte qu'un projet vierge : le projet définitif ne sert qu'une fois.

## 1. Répétition (sans coupure)

1. `scripts/bascule/bascule.sh sauvegarder` : copie de la prod (sert aussi de sauvegarde).
2. `scripts/bascule/bascule.sh restaurer ~/studio-os-bascule/<dossier>` sur le projet de répétition.
3. `scripts/bascule/bascule.sh mots-de-passe` (répétition).
4. `scripts/bascule/bascule.sh controler` : quelques écarts sont normaux si la prod a bougé entre-temps.
5. Réglages Auth du projet de répétition (site_url, redirections, SMTP, modèles,
   règles de mot de passe) avec `supabase config push`, en ne déclarant que ces clés.
6. Déploiement Preview Vercel branché sur la répétition : connexion avec un
   vrai compte existant, accès à son établissement, inscription.
7. Chronométrer les étapes 1 à 4 : c'est la durée de la coupure.

## 2. Bascule (heure creuse, ~15–30 min)

La veille : annonce dans la console Super Admin (Mode maintenance → « Annonce à
l'avance » + date) ; le bandeau apparaît dans l'espace pro. Voir `MAINTENANCE.md`.

1. Réglages Auth du **projet définitif** (comme 1.5), avant la coupure.
2. Ancien projet : couper les inscriptions (`enable_signup = false` via
   `supabase config push`), sinon un compte créé pendant la coupure serait perdu.
3. `bascule.sh fermer` (ou « Fermé » dans la console) : page de maintenance pour
   tous. Ouvrir la console Super Admin juste avant donne un laissez-passer de 12 h.
4. `bascule.sh geler` : filet de sécurité pour ce qui écrit sans passer par le site
   (worker). Stripe rejoue ses webhooks refusés après la réouverture.
5. `bascule.sh sauvegarder`, puis `restaurer` sur le projet définitif, puis `mots-de-passe`.
   L'état « fermé » est copié avec le reste : la nouvelle base démarre fermée.
6. `bascule.sh controler` : doit afficher « Bases identiques ».
7. `scripts/bascule/vercel.sh` : nouvelles variables, puis déploiement en production.
8. Avec le laissez-passer : connexion, établissement, e-mail de confirmation.
9. `bascule.sh ouvrir` sur la **nouvelle** base (ou « Ouvert » dans la console).
   Vérifier qu'un webhook Stripe arrive. Rouvrir les inscriptions sur le projet définitif.

## 3. Retour arrière

`vercel rollback` (le déploiement précédent garde ses anciennes variables), puis
`bascule.sh degeler` et `bascule.sh ouvrir` sur l'ancienne base, et réouverture
des inscriptions. Les écritures faites sur la nouvelle base entre-temps ne
reviennent pas toutes seules.

Garder l'ancien projet intact (en pause, pas supprimé) au moins deux semaines.
Ensuite : mettre à jour la référence du projet dans la doc et les notes.
