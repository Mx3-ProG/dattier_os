CREATE TABLE home_addresses (
 id text PRIMARY KEY DEFAULT gen_random_uuid()::text,restaurant_id text NOT NULL REFERENCES restaurants(id),beneficiary_id text NOT NULL,
 label text NOT NULL CHECK(length(label) BETWEEN 1 AND 100),address text NOT NULL CHECK(length(address) BETWEEN 5 AND 500),created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(beneficiary_id,restaurant_id) REFERENCES home_beneficiaries(id,restaurant_id)
);
ALTER TABLE home_addresses ENABLE ROW LEVEL SECURITY;
CREATE POLICY own ON home_addresses FOR SELECT TO atacuisine_app USING(app.home_can_view_beneficiary(beneficiary_id,restaurant_id));
GRANT SELECT ON home_addresses TO atacuisine_app;
ALTER TABLE home_payments ADD COLUMN invoice_payment_id text REFERENCES fin_invoice_payments(id);
ALTER TABLE customer_support_cases ADD COLUMN home_visit_id text, ADD CONSTRAINT support_home_visit FOREIGN KEY(home_visit_id,restaurant_id) REFERENCES home_visits(id,restaurant_id);
CREATE FUNCTION app.home_customer_context_action(rid text,p jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE bid text:=p->>'beneficiaryId'; cid text; created text; a text:=p->>'action'; addr text;
BEGIN
 IF current_setting('app.public',true)='true' OR app.home_catalog(rid) IS NULL OR NOT EXISTS(SELECT 1 FROM profiles WHERE id=app.user_id() AND status='active') OR app.home_can_view_beneficiary(bid,rid) IS NOT TRUE THEN RAISE EXCEPTION 'Dossier inaccessible.'; END IF;
 SELECT customer_id INTO cid FROM home_beneficiaries WHERE id=bid AND restaurant_id=rid AND archived_at IS NULL;
 IF cid IS NULL THEN RAISE EXCEPTION 'Dossier archivé.'; END IF;
 IF a='address' THEN
 INSERT INTO home_addresses(restaurant_id,beneficiary_id,label,address) VALUES(rid,bid,p->>'label',p->>'address') RETURNING id INTO created;
 ELSIF a='useAddress' THEN
 SELECT address INTO addr FROM home_addresses WHERE id=p->>'addressId' AND beneficiary_id=bid AND restaurant_id=rid;
 IF addr IS NULL THEN RAISE EXCEPTION 'Adresse inaccessible.'; END IF;
 UPDATE home_beneficiaries SET address=addr WHERE id=bid;created:=bid;
 ELSIF a='preferences' THEN
 IF length(coalesce(p->>'preferences',''))>2000 THEN RAISE EXCEPTION 'Préférences trop longues.'; END IF;
 UPDATE home_beneficiaries SET preferences=coalesce(p->>'preferences',''),language=coalesce(p->>'language','fr') WHERE id=bid;created:=bid;
 ELSIF a IN ('support','deletionRequest') THEN
 INSERT INTO customer_support_cases(id,restaurant_id,customer_id,category,subject,description,created_by,home_visit_id)
 VALUES(gen_random_uuid()::text,rid,cid,'question',CASE WHEN a='deletionRequest' THEN 'Demande de suppression des données' ELSE left(p->>'subject',180) END,CASE WHEN a='deletionRequest' THEN 'Demande de suppression du dossier bénéficiaire. Vérifier les éléments à conserver avant traitement.' ELSE p->>'body' END,app.user_id(),NULL) RETURNING id INTO created;
 INSERT INTO notifications(id,restaurant_id,message) VALUES(gen_random_uuid()::text,rid,CASE WHEN a='deletionRequest' THEN 'Nouvelle demande de suppression de données à traiter.' ELSE 'Nouvelle demande de support Home Assistance.' END);
 ELSE RAISE EXCEPTION 'Action inconnue.'; END IF;
 INSERT INTO audit_logs(id,restaurant_id,actor,action,object_id) VALUES(gen_random_uuid()::text,rid,app.user_id(),'home.'||a,created);
 RETURN jsonb_build_object('id',created);
END $$;
REVOKE ALL ON FUNCTION app.home_customer_context_action(text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.home_customer_context_action(text,jsonb) TO atacuisine_app;
CREATE FUNCTION app.home_support_state(rid text) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT coalesce(jsonb_agg(to_jsonb(c)),'[]'::jsonb) FROM customer_support_cases c WHERE c.restaurant_id=rid AND app.home_staff(rid) AND c.customer_id IN(SELECT customer_id FROM home_beneficiaries WHERE restaurant_id=rid)
$$;
REVOKE ALL ON FUNCTION app.home_support_state(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.home_support_state(text) TO atacuisine_app;
-- Les deux registres métiers sont append-only pour le rôle applicatif.
REVOKE INSERT,UPDATE,DELETE ON home_visit_history,home_service_prices FROM atacuisine_app;
INSERT INTO schema_versions(version) VALUES(194) ON CONFLICT DO NOTHING;
ALTER TABLE home_payments ADD COLUMN loyalty_points integer NOT NULL DEFAULT 0;
CREATE FUNCTION app.home_payment_loyalty() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE cid text; earned_points integer; ref_key text;
BEGIN
 IF NEW.status='paid' AND OLD.status='pending' AND app.addon_installed(NEW.restaurant_id,'loyalty') THEN
 SELECT c.id,CASE WHEN c.consent THEN floor(NEW.amount*coalesce(s.points_per_euro,1)/100)::int ELSE 0 END INTO cid,earned_points
 FROM home_visits v JOIN home_beneficiaries b ON b.id=v.beneficiary_id AND b.restaurant_id=v.restaurant_id JOIN customers c ON c.id=b.customer_id AND c.restaurant_id=b.restaurant_id LEFT JOIN loyalty_settings s ON s.restaurant_id=c.restaurant_id WHERE v.id=NEW.visit_id;
 ref_key:='home-payment:'||NEW.id;
 IF earned_points>0 AND NOT EXISTS(SELECT 1 FROM loyalty_transactions WHERE customer_id=cid AND loyalty_transactions.reference=ref_key) THEN
 UPDATE customers SET points=customers.points+earned_points WHERE id=cid;
 INSERT INTO loyalty_transactions(id,customer_id,points,reason,reference) VALUES(gen_random_uuid()::text,cid,earned_points,'Acompte prestation à domicile',ref_key);
 NEW.loyalty_points:=earned_points;
 END IF;
 ELSIF NEW.status='refunded' AND OLD.status<>'refunded' AND OLD.loyalty_points>0 THEN
 SELECT c.id,least(c.points,OLD.loyalty_points) INTO cid,earned_points FROM home_visits v JOIN home_beneficiaries b ON b.id=v.beneficiary_id AND b.restaurant_id=v.restaurant_id JOIN customers c ON c.id=b.customer_id AND c.restaurant_id=b.restaurant_id WHERE v.id=NEW.visit_id;
 UPDATE customers SET points=customers.points-earned_points WHERE id=cid;
 INSERT INTO loyalty_transactions(id,customer_id,points,reason,reference) VALUES(gen_random_uuid()::text,cid,-earned_points,'Remboursement acompte prestation', 'home-refund:'||NEW.id);
 END IF; RETURN NEW;
END $$;
CREATE TRIGGER home_payment_loyalty BEFORE UPDATE ON home_payments FOR EACH ROW EXECUTE FUNCTION app.home_payment_loyalty();

-- Le tampon de trajet devient configurable sans supprimer le verrou anti-concurrence.
CREATE OR REPLACE FUNCTION app.home_visit_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' AND (NEW.restaurant_id<>OLD.restaurant_id OR NEW.beneficiary_id<>OLD.beneficiary_id
    OR NEW.price_cents<>OLD.price_cents) THEN
    RAISE EXCEPTION 'Visite non transférable ; prix figé.';
  END IF;
  IF (SELECT industry FROM public.restaurants WHERE id=NEW.restaurant_id) <> 'home_assistance' THEN
    RAISE EXCEPTION 'Secteur aide à la personne requis.';
  END IF;
  IF NEW.worker_id IS NOT NULL AND NEW.status NOT IN ('cancelled','completed') THEN
    PERFORM pg_advisory_xact_lock(hashtext(NEW.restaurant_id || ':' || NEW.worker_id));
    IF NOT EXISTS (SELECT 1 FROM public.home_workers w WHERE w.id=NEW.worker_id AND w.restaurant_id=NEW.restaurant_id AND w.active) THEN
      RAISE EXCEPTION 'Intervenant indisponible.';
    END IF;
    IF EXISTS (SELECT 1 FROM public.home_visits v WHERE v.restaurant_id=NEW.restaurant_id AND v.worker_id=NEW.worker_id
      AND v.id<>NEW.id AND v.status NOT IN ('cancelled','completed')
      AND v.starts_at<NEW.ends_at + make_interval(mins=>coalesce((SELECT travel_minutes FROM home_settings WHERE restaurant_id=NEW.restaurant_id),30)) AND NEW.starts_at<v.ends_at + make_interval(mins=>coalesce((SELECT travel_minutes FROM home_settings WHERE restaurant_id=NEW.restaurant_id),30))) THEN
      RAISE EXCEPTION 'Intervenant déjà affecté à ce créneau.';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION app.home_capability_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$ BEGIN
 IF TG_TABLE_NAME='home_relative_grants' AND NOT app.home_capability(NEW.restaurant_id,'relatives') THEN RAISE EXCEPTION 'Accès des proches désactivé.'; END IF;
 IF TG_TABLE_NAME='home_reports' AND NOT app.home_capability(NEW.restaurant_id,'reports') THEN RAISE EXCEPTION 'Comptes rendus désactivés.'; END IF;
 IF TG_TABLE_NAME='home_visits' THEN
   IF NEW.report IS DISTINCT FROM OLD.report AND NOT app.home_capability(NEW.restaurant_id,'reports') THEN RAISE EXCEPTION 'Comptes rendus désactivés.'; END IF;
   IF NEW.invoice_id IS DISTINCT FROM OLD.invoice_id AND NOT app.home_capability(NEW.restaurant_id,'billing') THEN RAISE EXCEPTION 'Facturation Home Assistance désactivée.'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER home_grants_capability BEFORE INSERT ON home_relative_grants FOR EACH ROW EXECUTE FUNCTION app.home_capability_guard();
CREATE TRIGGER home_reports_capability BEFORE INSERT ON home_reports FOR EACH ROW EXECUTE FUNCTION app.home_capability_guard();
CREATE TRIGGER home_visits_capability BEFORE UPDATE ON home_visits FOR EACH ROW EXECUTE FUNCTION app.home_capability_guard();

CREATE OR REPLACE FUNCTION app.home_can_view_beneficiary(bid text, rid text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT current_setting('app.restaurant_id',true)=rid AND EXISTS(SELECT 1 FROM profiles p WHERE p.id=app.user_id() AND p.status='active') AND ((app.in_restaurant(rid) AND (app.org_admin((SELECT organization_id FROM restaurants WHERE id=rid))
    OR EXISTS (SELECT 1 FROM memberships m WHERE m.restaurant_id=rid AND m.profile_id=app.user_id()
      AND m.role IN ('OWNER','MANAGER','ACCOUNTANT')))) OR EXISTS (
    SELECT 1 FROM home_beneficiaries b JOIN customers c ON c.id=b.customer_id AND c.restaurant_id=b.restaurant_id
    JOIN organization_customers oc ON oc.id=c.account_id
    WHERE b.id=bid AND b.restaurant_id=rid AND b.archived_at IS NULL AND oc.subject=app.user_id()
      AND current_setting('app.public',true) IS DISTINCT FROM 'true') OR EXISTS (
    SELECT 1 FROM home_relative_grants g JOIN home_beneficiaries b ON b.id=g.beneficiary_id AND b.restaurant_id=g.restaurant_id
    WHERE g.beneficiary_id=bid AND g.restaurant_id=rid AND g.profile_id=app.user_id()
      AND app.home_capability(rid,'relatives') AND g.revoked_at IS NULL AND b.archived_at IS NULL
      AND current_setting('app.public',true) IS DISTINCT FROM 'true'))
$$;

CREATE OR REPLACE FUNCTION app.home_worker_status(rid text, vid text, next_status text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE changed text;
BEGIN
  IF app.not_public() IS NOT TRUE OR app.in_restaurant(rid) IS NOT TRUE OR next_status IS NULL OR next_status NOT IN ('in_progress','completed') THEN
    RAISE EXCEPTION 'Action intervenant invalide.';
  END IF;
  UPDATE home_visits v SET status=next_status
  WHERE v.id=vid AND v.restaurant_id=rid
    AND ((v.status='confirmed' AND next_status='in_progress')
      OR (v.status='in_progress' AND next_status='completed' AND v.declared_minutes IS NOT NULL AND (NOT app.home_capability(rid,'reports') OR length(trim(v.report))>=2)))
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
CREATE INDEX home_addresses_tenant ON home_addresses(restaurant_id,beneficiary_id);
CREATE INDEX home_deliveries_tenant ON home_deliveries(restaurant_id,created_at DESC);
CREATE INDEX home_payment_events_tenant ON home_payment_events(restaurant_id,created_at DESC);
CREATE INDEX home_payments_tenant ON home_payments(restaurant_id,created_at DESC);
CREATE INDEX home_pricing_rules_tenant ON home_pricing_rules(restaurant_id,priority);
CREATE INDEX home_reports_tenant ON home_reports(restaurant_id,visit_id);
CREATE INDEX home_reviews_tenant ON home_reviews(restaurant_id,visit_id);
CREATE INDEX home_service_prices_tenant ON home_service_prices(restaurant_id,service_id,created_at DESC);
CREATE INDEX home_weekly_tenant ON home_weekly_availability(restaurant_id,worker_id,weekday);

ALTER TABLE home_payments ADD COLUMN method text NOT NULL DEFAULT 'card' CHECK(method IN ('card','cash','bank'));
CREATE FUNCTION app.home_offline_deposit(rid text,vid text,payment_method text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE amount integer; result text;
BEGIN
 IF app.home_staff(rid,ARRAY['OWNER','MANAGER','ACCOUNTANT']) IS NOT TRUE OR payment_method NOT IN ('cash','bank') THEN RAISE EXCEPTION 'Encaissement non autorisé.'; END IF;
 SELECT (pricing_snapshot->'price'->>'depositCents')::integer INTO amount FROM home_visits WHERE id=vid AND restaurant_id=rid AND status IN ('requested','confirmed') FOR UPDATE;
 IF amount IS NULL OR amount<1 THEN RAISE EXCEPTION 'Aucun acompte attendu.'; END IF;
 INSERT INTO home_payments(restaurant_id,visit_id,amount,method) VALUES(rid,vid,amount,payment_method) ON CONFLICT(visit_id) DO NOTHING;
 UPDATE home_payments SET status='paid',paid_at=now(),method=payment_method WHERE restaurant_id=rid AND visit_id=vid AND status='pending' AND stripe_session IS NULL RETURNING id INTO result;
 IF result IS NULL THEN RAISE EXCEPTION 'Acompte déjà traité ou paiement Stripe déjà ouvert.'; END IF;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION app.home_offline_deposit(text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.home_offline_deposit(text,text,text) TO atacuisine_app;
CREATE FUNCTION app.home_attach_invoice_payment(rid text,pid text,fpid text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF app.home_staff(rid,ARRAY['OWNER','MANAGER','ACCOUNTANT']) IS NOT TRUE THEN RAISE EXCEPTION 'Accès finance refusé.'; END IF;
 UPDATE home_payments p SET invoice_payment_id=fpid
 WHERE p.id=pid AND p.restaurant_id=rid AND p.status='paid' AND p.invoice_payment_id IS NULL
 AND EXISTS(SELECT 1 FROM home_visits v JOIN fin_invoice_payments f ON f.invoice_id=v.invoice_id AND f.restaurant_id=v.restaurant_id WHERE v.id=p.visit_id AND v.restaurant_id=rid AND f.id=fpid AND f.amount=p.amount AND f.voided_at IS NULL);
 IF NOT FOUND THEN RAISE EXCEPTION 'Rapprochement incohérent ou déjà effectué.'; END IF;
END $$;
CREATE FUNCTION app.home_refund_requested(rid text,pid text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF app.home_staff(rid,ARRAY['OWNER','MANAGER','ACCOUNTANT']) IS NOT TRUE THEN RAISE EXCEPTION 'Accès finance refusé.'; END IF;
 UPDATE home_payments SET status='refund_pending' WHERE id=pid AND restaurant_id=rid AND status='paid';
END $$;
REVOKE ALL ON FUNCTION app.home_attach_invoice_payment(text,text,text),app.home_refund_requested(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.home_attach_invoice_payment(text,text,text),app.home_refund_requested(text,text) TO atacuisine_app;
CREATE FUNCTION app.home_deposit_allocation_context(rid text,pid text)
RETURNS TABLE(id text,amount integer,invoice_id text,paid_at timestamptz,invoice_payment_id text,method text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF app.home_staff(rid,ARRAY['OWNER','MANAGER','ACCOUNTANT']) IS NOT TRUE THEN RAISE EXCEPTION 'Accès finance refusé.'; END IF;
 RETURN QUERY SELECT p.id,p.amount,v.invoice_id,p.paid_at,p.invoice_payment_id,p.method FROM home_payments p JOIN home_visits v ON v.id=p.visit_id AND v.restaurant_id=p.restaurant_id WHERE p.id=pid AND p.restaurant_id=rid AND p.status='paid' FOR UPDATE OF p;
END $$;
REVOKE ALL ON FUNCTION app.home_deposit_allocation_context(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.home_deposit_allocation_context(text,text) TO atacuisine_app;
