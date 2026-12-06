-- Actions restreintes aux visites affectées au compte connecté.
CREATE FUNCTION app.home_worker_status(rid text, vid text, next_status text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE changed text;
BEGIN
  IF app.not_public() IS NOT TRUE OR app.in_restaurant(rid) IS NOT TRUE OR next_status IS NULL OR next_status NOT IN ('in_progress','completed') THEN
    RAISE EXCEPTION 'Action intervenant invalide.';
  END IF;
  UPDATE home_visits v SET status=next_status
  WHERE v.id=vid AND v.restaurant_id=rid
    AND ((v.status='confirmed' AND next_status='in_progress')
      OR (v.status='in_progress' AND next_status='completed' AND v.declared_minutes IS NOT NULL AND length(trim(v.report))>=2))
    AND EXISTS(SELECT 1 FROM home_workers w JOIN profiles p ON p.id=w.profile_id
      JOIN memberships m ON m.profile_id=w.profile_id AND m.restaurant_id=w.restaurant_id
      WHERE w.id=v.worker_id AND w.restaurant_id=rid AND w.profile_id=app.user_id() AND w.active AND p.status='active')
  RETURNING v.id INTO changed;
  IF changed IS NULL THEN RAISE EXCEPTION 'Intervention inaccessible ou transition impossible.'; END IF;
  INSERT INTO audit_logs(id,restaurant_id,actor,action,object_id)
    VALUES(gen_random_uuid()::text,rid,app.user_id(),'home.worker-' || next_status,changed);
  INSERT INTO notifications(id,restaurant_id,message)
    VALUES(gen_random_uuid()::text,rid,CASE WHEN next_status='completed' THEN 'Intervention terminée : durée à valider.' ELSE 'Intervention commencée.' END);
  RETURN changed;
END $$;
REVOKE ALL ON FUNCTION app.home_worker_status(text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.home_worker_status(text,text,text) TO atacuisine_app;

-- Les coordonnées opérationnelles sont visibles uniquement pour une visite active affectée.
-- Fonction dédiée pour éviter une récursion entre les politiques bénéficiaires et visites.
CREATE FUNCTION app.home_worker_can_view_beneficiary(bid text,rid text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT app.not_public() AND app.in_restaurant(rid) AND EXISTS(
    SELECT 1 FROM home_visits v JOIN home_workers w ON w.id=v.worker_id AND w.restaurant_id=v.restaurant_id
      JOIN profiles p ON p.id=w.profile_id
      JOIN memberships m ON m.profile_id=w.profile_id AND m.restaurant_id=w.restaurant_id
    WHERE v.restaurant_id=rid AND v.beneficiary_id=bid AND v.status IN ('confirmed','in_progress')
      AND w.profile_id=app.user_id() AND w.active AND p.status='active')
$$;
REVOKE ALL ON FUNCTION app.home_worker_can_view_beneficiary(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.home_worker_can_view_beneficiary(text,text) TO atacuisine_app;
CREATE POLICY home_beneficiaries_assigned_worker ON home_beneficiaries FOR SELECT TO atacuisine_app
  USING(app.home_worker_can_view_beneficiary(id,restaurant_id));
INSERT INTO schema_versions(version) VALUES(190) ON CONFLICT DO NOTHING;
