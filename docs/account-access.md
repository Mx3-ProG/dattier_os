# Comptes, essai et accès Studio OS

## Parcours

Connexion et inscription partagent `/connexion` : adresse e-mail, réception d’un code, saisie du code, vérification Supabase puis création de la session serveur. Le navigateur n’enregistre pas le jeton dans le stockage local. Les comptes disposant déjà d’une protection supplémentaire conservent leurs vérifications de sécurité.

La création de l’organisation démarre 7 jours gratuits sans carte. Un profil ne peut pas recommencer l’essai en créant une seconde organisation. La migration 195 fixe la durée des nouveaux essais à 7 jours ; les échéances déjà attribuées sont conservées et les essais expirés ou annulés ne sont pas réouverts. Les abonnements existants sont conservés.

À l’expiration, l’accès privé aux établissements est refusé par `app.has_restaurant` et les contrôles applicatifs. L’utilisateur conserve son identité et son espace plateforme pour souscrire. Le canal public du site marchand reste accessible selon ses propres règles commerciales ; les fonctions payantes gardent leurs conditions.

Le prix de base reste 39 € TTC/mois ; les options et établissements supplémentaires suivent le catalogue existant. Stripe conserve la date de fin d’essai existante. Dans les dernières 48 heures, la souscription anticipée est bloquée avec une explication pour éviter que Stripe facture avant cette date ; elle redevient disponible au terme. Le lien de contact permet une activation accompagnée.

## Mise en service

1. Appliquer les migrations avec `npm run db:migrate`, dans l’environnement cible et avec `MIGRATION_DATABASE_URL` configurée. La migration 195 est enregistrée dans `schema_versions`. Ne pas rejouer les anciennes migrations à la main.
2. Supabase → Authentication : autoriser les inscriptions et le fournisseur Email. Dans Email Templates, adapter **Magic Link** et **Confirm signup** pour afficher `{{ .Token }}` : « Votre code Studio OS : {{ .Token }} ». Conserver cette variable telle quelle ; ne pas la remplacer par un lien. Configurer le SMTP de production et une expiration courte des codes (par exemple 10 minutes), avec limites d’envoi. Le champ accepte de 6 à 10 chiffres selon la configuration Supabase.
3. Vérifier `SUPABASE_URL` et la clé publique, `APP_URL`, et les variables Stripe de facturation. La clé service_role ne doit jamais être exposée au navigateur.
4. Tester une adresse neuve et une adresse existante : réception du code, refus d’un mauvais code, code expiré, création d’organisation, accès aux outils. Vérifier également la livraison réelle des e-mails ; les tests locaux ne prouvent pas le fonctionnement SMTP.

## Schéma et contrôles

| Objet | Rôle |
| --- | --- |
| Supabase `auth.users` | Identité et preuve de possession de l’e-mail |
| `profiles` | Profil métier ; identifiant dérivé du fournisseur et du sujet d’identité |
| `profiles.status` | `active` / `suspended` : autoriser ou couper le compte |
| `organizations`, `restaurants` | Organisation et établissements |
| `organization_memberships`, `memberships` | Rôles par organisation et établissement |
| `app.organization_plans` | Forfait, capacité, début/fin d’essai, annulation |
| `app.plan_subscriptions` | État Stripe réconcilié par les webhooks |
| `platform_admins`, `support_grants` | Administration globale et accès temporaire du support |
| `module_settings`, `module_setting_events` | Demandes et application des états des modules compatibles, historique |
| `addon_subscriptions`, `addon_installations`, `addon_legacy_grants` | Droits commerciaux et installation des options |
| `audit_logs`, `ops_security_events`, `ops_auth_presence` | Actions enregistrées, sécurité, dernière présence par établissement |

L’administration globale existante permet de consulter utilisateurs, sites, activité et incidents, et de suspendre/réactiver un utilisateur. La migration 185 empêche aussi un membre de `platform_admins` suspendu de conserver ses privilèges SQL.

Les modules sont accordés **par établissement**, puis filtrés par les rôles des utilisateurs. Les réglages de suspension applicables concernent notamment salle et réservations ; il n’existe pas de bouton universel pour désactiver individuellement chaque module de chaque utilisateur. Pour les équipes, attribuer des rôles adaptés dans la gestion des membres. Ne pas confondre cacher un menu avec retirer une permission côté serveur.

## Activation après contact

Après vérification du paiement convenu, l’opérateur peut utiliser le script existant avec le rôle de migration :

```sh
npm run billing:configure -- IDENTIFIANT_ORGANISATION 39 1
```

Ce script active un droit manuel ; il ne prélève rien et n’intègre pas d’échéance mensuelle automatique. Il faut suivre les règlements manuels et retirer le droit en cas d’arrêt. Ne pas l’utiliser pour modifier un abonnement Stripe actif : utiliser sa résiliation et ses webhooks.

Pour suspendre immédiatement une personne depuis le SQL Editor (rôle administrateur) :

```sql
UPDATE public.profiles SET status='suspended' WHERE id='IDENTIFIANT_PROFIL';
-- Réactivation : même requête avec status='active'.
```

Pour couper une organisation entière, utiliser son statut `suspended` ; cela empêche aussi l’accès public à ses établissements. Pour le seul accès privé, retirer le forfait manuel et annuler l’essai, sans supprimer les données. Vérifier les abonnements Stripe avant toute intervention.

## Diagnostic en SQL Editor

Le schéma `app` est privé : son absence dans l’éditeur visuel des tables Supabase ne signifie pas qu’il manque. L’application se connecte en PostgreSQL sous `atacuisine_app` avec un contexte transactionnel ; ses règles utilisent `app.user_id()`, pas directement `auth.uid()`. Ne pas remplacer ces règles par des politiques génériques Supabase.

```sql
SELECT o.id,o.name,o.status,p.plan,p.seats,p.trial_started_at,p.trial_ends_at,
       p.cancelled_at,app.current_organization_plan(o.id) AS effective_plan
FROM public.organizations o
LEFT JOIN app.organization_plans p ON p.organization_id=o.id
ORDER BY o.name;

SELECT p.id,p.name,p.email,p.status,m.organization_id,m.role
FROM public.profiles p
LEFT JOIN public.organization_memberships m ON m.profile_id=p.id
ORDER BY p.email;

SELECT * FROM public.ops_auth_presence ORDER BY last_seen DESC LIMIT 100;
SELECT * FROM public.audit_logs ORDER BY created_at DESC LIMIT 100;
SELECT version FROM public.schema_versions ORDER BY version DESC LIMIT 15;
```

Le SQL Editor et les clés administrateur contournent normalement les RLS : tester l’isolation avec le rôle applicatif et un contexte utilisateur, pas seulement en tant que propriétaire de la base. Les logs couvrent les actions instrumentées, pas un enregistrement de tous les clics.


## Accorder exceptionnellement plus de temps

Dans le SQL Editor Supabase, avec le rôle propriétaire de la base, fixer la date voulue pour l’organisation concernée :

```sql
UPDATE app.organization_plans
SET trial_ends_at = timestamptz '2027-01-15 23:59:59+01',
    cancelled_at = NULL
WHERE organization_id = 'IDENTIFIANT_ORGANISATION'
  AND plan = 0 AND trial_started_at IS NOT NULL;
```

Remplacer la date et l’identifiant. Cette action peut réouvrir un essai expiré ou annulé : elle est réservée à l’opérateur. Elle ne modifie ni ne reporte un prélèvement Stripe déjà programmé ; gérer séparément les abonnements Stripe existants. Un utilisateur ordinaire ne reçoit aucun droit de modifier ces dates. La durée personnalisée peut dépasser sept ou trente jours.
