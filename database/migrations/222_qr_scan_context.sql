-- Scan QR public (/q/<token>) : la route n'a pas de contexte d'établissement
-- (l'établissement est inconnu avant la résolution du jeton). Sans contexte,
-- app.restaurant_plan() renvoie NULL pour le rôle applicatif non propriétaire
-- (atacuisine_app) et le contrôle de droit échoue toujours : en production,
-- tout scan retombait sur l'accueil « ?qr=inconnu » (les tests et la démo,
-- exécutés par le propriétaire des fonctions, masquaient le défaut).
-- Le jeton fait foi : on pose le contexte public de l'établissement du code,
-- local à la transaction du scan, avant le contrôle de droit.
CREATE OR REPLACE FUNCTION app.scan_qr(t text, uid text)
RETURNS TABLE (restaurant_id text, kind text, ref text, target text, archived boolean, staff boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE q qr_codes; member boolean := false;
BEGIN
  SELECT * INTO q FROM qr_codes c WHERE c.token=t;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM set_config('app.public','true',true);
  PERFORM set_config('app.restaurant_id',q.restaurant_id,true);
  IF NOT (app.addon_installed(q.restaurant_id,'qr')
    OR (q.kind='clock' AND app.addon_installed(q.restaurant_id,'attendance'))) THEN RETURN; END IF;
  IF uid IS NOT NULL THEN
    member := EXISTS (
      SELECT 1 FROM memberships m JOIN profiles p ON p.id=m.profile_id
       WHERE m.profile_id = uid AND m.restaurant_id = q.restaurant_id AND p.status = 'active'
    ) OR EXISTS (
      SELECT 1 FROM restaurants r JOIN organization_memberships om ON om.organization_id = r.organization_id
        JOIN profiles p ON p.id = om.profile_id
       WHERE r.id = q.restaurant_id AND om.profile_id = uid AND om.role IN ('OWNER','ADMIN') AND p.status = 'active'
    );
  END IF;
  INSERT INTO qr_scans(id,qr_id,restaurant_id,audience)
  VALUES(gen_random_uuid()::text,q.id,q.restaurant_id,CASE WHEN member THEN 'staff' ELSE 'public' END);
  RETURN QUERY SELECT q.restaurant_id,q.kind,q.ref,q.target,q.archived_at IS NOT NULL,member;
END $$;
INSERT INTO schema_versions(version) VALUES(222) ON CONFLICT DO NOTHING;
