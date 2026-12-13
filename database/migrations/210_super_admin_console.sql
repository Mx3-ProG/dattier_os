-- Migration 210 : console Super Admin.
-- * Le statut de super admin ne dépend plus de profiles.role (modifiable par son titulaire via RLS) :
--   seule la table platform_admins, alimentée par app.ensure_profile pour les e-mails désignés, fait foi.
-- * Le super admin voit toutes les organisations et tous les établissements (app.admin_directory).
-- * Il accorde sans paiement le plan Studio (organization_plans.admin_plan) et n'importe quel module,
--   pour lui-même ou un client (app.admin_grant_addon). Chaque geste est journalisé (admin_grant_journal).
-- Idempotent : peut être rejouée sur une base qui l'a déjà reçue.

-- 1. Super admin : platform_admins uniquement (plus de confiance dans profiles.role).
CREATE OR REPLACE FUNCTION app.is_platform_admin(pid text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
SELECT EXISTS(
  SELECT 1 FROM profiles p JOIN platform_admins a ON a.profile_id=p.id
  WHERE p.id=pid AND p.status='active'
) $$;

CREATE OR REPLACE FUNCTION app.ensure_profile(pid text,pname text,pemail text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE
  is_super boolean;
  clean_email text;
BEGIN
  IF pid IS DISTINCT FROM app.user_id() THEN RAISE EXCEPTION 'Identity mismatch'; END IF;
  clean_email := lower(trim(coalesce(pemail, '')));
  is_super := clean_email IN ('mat75.deff@gmail.com', 'mat75.def@gmail.com');
  INSERT INTO profiles(id,name,role,email)
  VALUES(pid,pname,CASE WHEN is_super THEN 'SUPER_ADMIN' ELSE 'WAITER' END,clean_email)
  ON CONFLICT(id) DO UPDATE SET
    name=excluded.name,
    email=clean_email,
    role=CASE WHEN is_super THEN 'SUPER_ADMIN' ELSE profiles.role END,
    status=CASE WHEN is_super THEN 'active' ELSE profiles.status END;
  IF is_super THEN
    INSERT INTO platform_admins(profile_id) VALUES(pid) ON CONFLICT DO NOTHING;
  END IF;
END $$;

-- Profil fictif créé par la migration 175 : jamais utilisé pour se connecter, il ne doit pas rester admin.
DELETE FROM platform_admins WHERE profile_id='mat75_superadmin';
DO $$ BEGIN
  DELETE FROM profiles WHERE id='mat75_superadmin';
EXCEPTION WHEN foreign_key_violation THEN
  UPDATE profiles SET status='suspended' WHERE id='mat75_superadmin';
END $$;
INSERT INTO platform_admins(profile_id)
SELECT id FROM profiles
WHERE lower(trim(email)) IN ('mat75.deff@gmail.com','mat75.def@gmail.com') AND id LIKE 'oidc:%'
ON CONFLICT DO NOTHING;

-- 2. Plan offert par le super admin, indépendant de Stripe, de l'essai et du parrainage.
ALTER TABLE app.organization_plans ADD COLUMN IF NOT EXISTS admin_plan integer NOT NULL DEFAULT 0;
ALTER TABLE app.organization_plans DROP CONSTRAINT IF EXISTS organization_plans_admin_plan_check;
ALTER TABLE app.organization_plans ADD CONSTRAINT organization_plans_admin_plan_check CHECK (admin_plan IN (0,39));

CREATE OR REPLACE FUNCTION app.current_organization_plan(oid text) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT GREATEST(p.admin_plan, CASE WHEN p.plan=0 AND p.cancelled_at IS NULL
    AND p.trial_started_at IS NOT NULL AND p.trial_ends_at>now()
    THEN 39 ELSE app.effective_plan(p.plan,p.bonus_plan) END)
  FROM app.organization_plans p WHERE p.organization_id=oid
$$;
REVOKE ALL ON FUNCTION app.current_organization_plan(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.current_organization_plan(text) TO atacuisine_app;

-- 3. Sources « admin » pour les licences et les droits aux abonnements mensuels.
ALTER TABLE public.addon_licenses DROP CONSTRAINT IF EXISTS addon_licenses_source_check;
ALTER TABLE public.addon_licenses ADD CONSTRAINT addon_licenses_source_check
  CHECK (source IN ('free','purchase','demo','admin'));
ALTER TABLE public.addon_legacy_grants ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'legacy';
ALTER TABLE public.addon_legacy_grants ADD COLUMN IF NOT EXISTS granted_by text REFERENCES public.profiles(id);
ALTER TABLE public.addon_legacy_grants DROP CONSTRAINT IF EXISTS addon_legacy_grants_source_check;
ALTER TABLE public.addon_legacy_grants ADD CONSTRAINT addon_legacy_grants_source_check
  CHECK (source IN ('legacy','admin'));

-- 4. Journal des gestes du super admin (lecture : super admin uniquement, écriture : fonctions).
CREATE TABLE IF NOT EXISTS public.admin_grant_journal (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor text NOT NULL REFERENCES public.profiles(id),
  organization_id text,
  restaurant_id text,
  action text NOT NULL,
  target text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS admin_grant_journal_restaurant ON public.admin_grant_journal(restaurant_id, created_at DESC);
ALTER TABLE public.admin_grant_journal ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS admin_read ON public.admin_grant_journal;
CREATE POLICY admin_read ON public.admin_grant_journal FOR SELECT USING (app.is_platform_admin(app.user_id()));

CREATE OR REPLACE FUNCTION app.require_platform_admin() RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
  IF current_setting('app.public',true)='true' OR NOT app.is_platform_admin(app.user_id()) THEN
    RAISE EXCEPTION 'Accès refusé : privilèges Super Admin requis.';
  END IF;
  RETURN app.user_id();
END $$;

-- 5. Plan offert à une organisation (39 = Studio, 0 = retrait du cadeau).
CREATE OR REPLACE FUNCTION app.admin_set_plan(oid text, offered integer) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE actor text := app.require_platform_admin();
BEGIN
  IF offered NOT IN (0,39) THEN RAISE EXCEPTION 'Plan inconnu.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM organizations WHERE id=oid) THEN RAISE EXCEPTION 'Organisation introuvable.'; END IF;
  INSERT INTO app.organization_plans(organization_id,admin_plan) VALUES(oid,offered)
  ON CONFLICT (organization_id) DO UPDATE SET admin_plan=excluded.admin_plan;
  INSERT INTO admin_grant_journal(actor,organization_id,action,target)
  VALUES(actor,oid,CASE WHEN offered>0 THEN 'plan_offered' ELSE 'plan_withdrawn' END,offered::text);
END $$;

-- 6. Module accordé ou retiré sans paiement.
CREATE OR REPLACE FUNCTION app.admin_grant_addon(rid text, addon text, granted boolean) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE
  actor text := app.require_platform_admin();
  oid text;
  kind text;
BEGIN
  SELECT organization_id INTO oid FROM restaurants WHERE id=rid AND archived_at IS NULL;
  IF oid IS NULL THEN RAISE EXCEPTION 'Établissement introuvable.'; END IF;
  IF granted IS NULL OR addon IS NULL OR addon !~ '^[a-z0-9][a-z0-9-]{0,63}$' THEN
    RAISE EXCEPTION 'Module inconnu.';
  END IF;
  -- Les modules payants s'appuient sur le plan Studio : l'accorder sans paiement l'offre aussi.
  IF granted AND coalesce(app.current_organization_plan(oid),0) < 39 THEN
    INSERT INTO app.organization_plans(organization_id,admin_plan) VALUES(oid,39)
    ON CONFLICT (organization_id) DO UPDATE SET admin_plan=39;
    INSERT INTO admin_grant_journal(actor,organization_id,restaurant_id,action,target)
    VALUES(actor,oid,rid,'plan_offered','39');
  END IF;

  IF addon IN ('invoices','attendance','client-invoices','payroll','offline-conflicts','connections',
               'qr','loyalty','domain','prospect-scanner','pipeline-crm','customer-health') THEN
    kind := 'monthly';
    IF granted THEN
      INSERT INTO addon_legacy_grants(restaurant_id,addon_id,source,granted_by) VALUES(rid,addon,'admin',actor)
      ON CONFLICT (restaurant_id,addon_id) DO NOTHING;
    ELSE
      DELETE FROM addon_legacy_grants WHERE restaurant_id=rid AND addon_id=addon AND source='admin';
    END IF;
  ELSIF addon IN ('floor','booking','website','online-orders') THEN
    kind := 'plan';
  ELSIF EXISTS (SELECT 1 FROM addon_products WHERE id=addon) THEN
    kind := 'license';
    IF granted THEN
      INSERT INTO addon_licenses(restaurant_id,product_id,source,status) VALUES(rid,addon,'admin','active')
      ON CONFLICT (restaurant_id,product_id) DO UPDATE
        SET status='active', valid_until=NULL, updated_at=now(),
            source=CASE WHEN addon_licenses.status='revoked' THEN 'admin' ELSE addon_licenses.source END;
    ELSE
      UPDATE addon_licenses SET status='revoked', updated_at=now()
      WHERE restaurant_id=rid AND product_id=addon AND source='admin';
    END IF;
  ELSE
    RAISE EXCEPTION 'Module inconnu.';
  END IF;

  INSERT INTO addon_installations(restaurant_id,addon_id,installed,updated_by) VALUES(rid,addon,granted,actor)
  ON CONFLICT (restaurant_id,addon_id) DO UPDATE SET installed=excluded.installed, updated_by=excluded.updated_by, updated_at=now();
  INSERT INTO admin_grant_journal(actor,organization_id,restaurant_id,action,target)
  VALUES(actor,oid,rid,CASE WHEN granted THEN 'addon_granted' ELSE 'addon_withdrawn' END,addon);
  RETURN kind;
END $$;

-- 7. Suspension / réactivation d'un compte (jamais un super admin).
CREATE OR REPLACE FUNCTION app.admin_set_profile_status(pid text, next_status text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE actor text := app.require_platform_admin();
BEGIN
  IF next_status NOT IN ('active','suspended') THEN RAISE EXCEPTION 'Statut inconnu.'; END IF;
  IF pid=actor OR EXISTS (SELECT 1 FROM platform_admins WHERE profile_id=pid) THEN
    RAISE EXCEPTION 'Impossible de modifier le statut d''un compte Super Admin protégé.';
  END IF;
  UPDATE profiles SET status=next_status WHERE id=pid;
  IF NOT FOUND THEN RAISE EXCEPTION 'Compte introuvable.'; END IF;
  INSERT INTO admin_grant_journal(actor,action,target) VALUES(actor,'profile_'||next_status,pid);
END $$;

-- 8. Annuaire complet : comptes, organisations, établissements, plan et modules accordés.
CREATE OR REPLACE FUNCTION app.admin_directory() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
  PERFORM app.require_platform_admin();
  RETURN jsonb_build_object(
    'accounts', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id',p.id,'name',p.name,'email',p.email,'status',p.status,
        'platformAdmin',EXISTS(SELECT 1 FROM platform_admins a WHERE a.profile_id=p.id),
        'organizations',coalesce((SELECT jsonb_agg(jsonb_build_object('id',m.organization_id,'role',m.role))
          FROM organization_memberships m WHERE m.profile_id=p.id),'[]'::jsonb),
        'restaurants',coalesce((SELECT jsonb_agg(jsonb_build_object('id',m.restaurant_id,'role',m.role))
          FROM memberships m WHERE m.profile_id=p.id),'[]'::jsonb)
      ) ORDER BY p.name) FROM profiles p),'[]'::jsonb),
    'organizations', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id',o.id,'name',o.name,'status',o.status,'createdAt',o.created_at,'createdBy',o.created_by,
        'plan',coalesce(app.current_organization_plan(o.id),0),
        'paidPlan',coalesce(op.plan,0),'offeredPlan',coalesce(op.admin_plan,0),
        'trialEndsAt',op.trial_ends_at,
        'restaurants',coalesce((SELECT jsonb_agg(jsonb_build_object(
            'id',r.id,'name',r.name,'industry',r.industry,'trade',r.trade,
            'members',(SELECT count(*) FROM memberships m WHERE m.restaurant_id=r.id),
            'installed',coalesce((SELECT jsonb_agg(i.addon_id) FROM addon_installations i
              WHERE i.restaurant_id=r.id AND i.installed),'[]'::jsonb),
            'grants',coalesce((SELECT jsonb_agg(jsonb_build_object('id',g.addon_id,'source',g.source))
              FROM addon_legacy_grants g WHERE g.restaurant_id=r.id),'[]'::jsonb),
            'licenses',coalesce((SELECT jsonb_agg(jsonb_build_object('id',l.product_id,'source',l.source,'status',l.status))
              FROM addon_licenses l WHERE l.restaurant_id=r.id),'[]'::jsonb),
            'subscriptions',coalesce((SELECT jsonb_agg(s.addon) FROM addon_subscriptions s
              WHERE s.restaurant_id=r.id AND s.status='active' AND s.valid_until>now()),'[]'::jsonb)
          ) ORDER BY r.name) FROM restaurants r WHERE r.organization_id=o.id AND r.archived_at IS NULL),'[]'::jsonb)
      ) ORDER BY o.created_at) FROM organizations o LEFT JOIN app.organization_plans op ON op.organization_id=o.id),'[]'::jsonb),
    'products', coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'name',name,'kind',kind) ORDER BY position,name)
      FROM addon_products),'[]'::jsonb),
    'journal', coalesce((SELECT jsonb_agg(j ORDER BY j.created_at DESC) FROM (
      SELECT j.created_at,j.action,j.target,j.organization_id,j.restaurant_id,p.name AS actor_name
      FROM admin_grant_journal j LEFT JOIN profiles p ON p.id=j.actor
      ORDER BY j.created_at DESC LIMIT 50) j),'[]'::jsonb)
  );
END $$;

-- 9. Inventaire des migrations appliquées, lisible par le super admin.
CREATE OR REPLACE FUNCTION app.admin_schema_versions() RETURNS integer[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
  PERFORM app.require_platform_admin();
  RETURN (SELECT coalesce(array_agg(version ORDER BY version),'{}') FROM schema_versions);
END $$;

REVOKE ALL ON FUNCTION app.require_platform_admin(), app.admin_set_plan(text,integer),
  app.admin_grant_addon(text,text,boolean), app.admin_set_profile_status(text,text),
  app.admin_directory(), app.admin_schema_versions(), app.ensure_profile(text,text,text),
  app.is_platform_admin(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.require_platform_admin(), app.admin_set_plan(text,integer),
  app.admin_grant_addon(text,text,boolean), app.admin_set_profile_status(text,text),
  app.admin_directory(), app.admin_schema_versions(), app.ensure_profile(text,text,text),
  app.is_platform_admin(text) TO atacuisine_app;
GRANT SELECT ON public.admin_grant_journal TO atacuisine_app;

INSERT INTO schema_versions(version) VALUES(210) ON CONFLICT DO NOTHING;
