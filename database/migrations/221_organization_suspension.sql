-- Migration 221 : le super admin suspend ou réactive une organisation, payée ou non.
-- * Une organisation suspendue perd tout accès : app.org_member, app.has_restaurant et le site public
--   exigent déjà organizations.status='active'. Les données sont conservées, rien n'est supprimé.
-- * Une organisation dont un super admin est propriétaire ne peut pas être suspendue.
-- * Le propriétaire d'une organisation suspendue ne peut pas en créer une nouvelle pour contourner la suspension.
-- Chaque geste est journalisé (admin_grant_journal). Idempotente.

CREATE OR REPLACE FUNCTION app.admin_set_organization_status(oid text, next_status text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE actor text := app.require_platform_admin();
BEGIN
  IF next_status NOT IN ('active','suspended') THEN RAISE EXCEPTION 'Statut inconnu.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM organizations WHERE id=oid) THEN RAISE EXCEPTION 'Organisation introuvable.'; END IF;
  IF next_status='suspended' AND EXISTS (
    SELECT 1 FROM organization_memberships m JOIN platform_admins a ON a.profile_id=m.profile_id
    WHERE m.organization_id=oid AND m.role='OWNER'
  ) THEN
    RAISE EXCEPTION 'Impossible de suspendre une organisation appartenant à un Super Admin.';
  END IF;
  UPDATE organizations SET status=next_status WHERE id=oid AND status IS DISTINCT FROM next_status;
  IF FOUND THEN
    INSERT INTO admin_grant_journal(actor,organization_id,action,target)
    VALUES(actor,oid,'organization_'||next_status,oid);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION app.bootstrap_organization(oid text,oname text,rid text,rname text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM profiles WHERE id=app.user_id() AND status='active') THEN RAISE EXCEPTION 'Connexion requise'; END IF;
  IF EXISTS(
    SELECT 1 FROM organization_memberships m JOIN organizations o ON o.id=m.organization_id
    WHERE m.profile_id=app.user_id() AND m.role='OWNER' AND o.status='suspended'
  ) THEN RAISE EXCEPTION 'Compte suspendu ou non autorisé.'; END IF;
  IF (SELECT count(*) FROM organization_memberships WHERE profile_id=app.user_id() AND role='OWNER')>=5 THEN RAISE EXCEPTION 'Limite organisations'; END IF;
  INSERT INTO organizations(id,name) VALUES(oid,oname);
  INSERT INTO organization_placements(organization_id) VALUES(oid);
  INSERT INTO organization_memberships VALUES(oid,app.user_id(),'OWNER');
  INSERT INTO restaurants(id,name,organization_id) VALUES(rid,rname,oid);
  INSERT INTO memberships VALUES(app.user_id(),rid,'OWNER');
END $$;

REVOKE ALL ON FUNCTION app.admin_set_organization_status(text,text), app.bootstrap_organization(text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.admin_set_organization_status(text,text), app.bootstrap_organization(text,text,text,text) TO atacuisine_app;

INSERT INTO schema_versions(version) VALUES(221) ON CONFLICT DO NOTHING;
