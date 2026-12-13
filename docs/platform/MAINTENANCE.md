# Mode maintenance

Interrupteur de toute la plateforme, sites des établissements compris.

| Mode | Ce que voient les visiteurs | Écritures (formulaires, API, webhooks) |
| --- | --- | --- |
| Ouvert | Normal | Acceptées |
| Lecture seule | Tout reste visible, bandeau orange dans l'espace pro | Refusées (503, `Retry-After: 300`) |
| Fermé | Page de maintenance (503), rechargée toutes les minutes | Refusées (503) |

Toujours accessibles : `/api/health`, rapports CSP, `/connexion`, `/auth/*`,
console Super Admin (`/platform/admin`, `/api/platform/admin/*`). Stripe rejoue
d'elle-même les webhooks refusés.

## Commandes

- Console Super Admin → **Mode maintenance** : état, message affiché, annonce à
  l'avance avec date (bandeau bleu dans l'espace pro jusqu'à une heure après la date).
- Terminal (connexion propriétaire) :
  `MIGRATION_DATABASE_URL=… npm run maintenance -- etat | fermer [message] | lecture-seule [message] | ouvrir`
- Secours, base injoignable : variable Vercel `MAINTENANCE_MODE=closed`
  (ou `read_only`, `open`) et `MAINTENANCE_MESSAGE`, puis redéployer. Elle
  l'emporte sur la base ; la console le signale.

Chaque instance relit l'état toutes les 5 secondes. Base injoignable : dernier
état connu, sinon ouvert.

## Laissez-passer du Super Admin

Ouvrir la console Super Admin dépose un cookie signé avec `SESSION_SECRET`
(12 h) qui permet de naviguer sur le site fermé pour vérifier avant de rouvrir.
Il est vérifié par le proxy sans base de données, donc il reste valable pendant
un déménagement de base tant que `SESSION_SECRET` ne change pas.

## Technique

- État : `app.platform_maintenance` (une ligne), journal
  `app.platform_maintenance_journal`, migration `220_platform_maintenance.sql`.
  Le rôle applicatif ne les lit et ne les écrit qu'au travers de
  `app.maintenance_state()` et `app.set_maintenance()` (Super Admin seulement).
- Décision : `src/infrastructure/maintenance/policy.ts` (sans Next ni base, testée
  dans `tests/maintenance.test.ts`), appliquée en tête de `src/proxy.ts`.
- Le mode lecture seule bloque les requêtes, pas la base : pour figer aussi le
  worker pendant une bascule, voir `bascule.sh geler` (`BASCULE-SUPABASE.md`).
