CREATE TABLE home_payments (
 id text PRIMARY KEY DEFAULT gen_random_uuid()::text,restaurant_id text NOT NULL REFERENCES restaurants(id),visit_id text NOT NULL,
 amount integer NOT NULL CHECK(amount>0),currency text NOT NULL DEFAULT 'eur' CHECK(currency='eur'),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','paid','refund_pending','refunded','failed')),
 stripe_session text UNIQUE,payment_intent text UNIQUE,checkout_url text,created_at timestamptz NOT NULL DEFAULT now(),paid_at timestamptz,
 UNIQUE(visit_id),FOREIGN KEY(visit_id,restaurant_id) REFERENCES home_visits(id,restaurant_id)
);
CREATE TABLE home_payment_events(id text PRIMARY KEY,restaurant_id text NOT NULL REFERENCES restaurants(id),payment_id text NOT NULL REFERENCES home_payments(id),created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE home_deliveries(id text PRIMARY KEY,restaurant_id text NOT NULL REFERENCES restaurants(id),visit_id text NOT NULL,
 recipient text NOT NULL,status text NOT NULL CHECK(status IN ('sent','skipped','error')),error text,created_at timestamptz NOT NULL DEFAULT now(),FOREIGN KEY(visit_id,restaurant_id) REFERENCES home_visits(id,restaurant_id));
ALTER TABLE home_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE home_payment_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE home_deliveries ENABLE ROW LEVEL SECURITY;
CREATE POLICY staff ON home_payments FOR SELECT TO atacuisine_app USING(app.home_staff(restaurant_id,ARRAY['OWNER','MANAGER','ACCOUNTANT']));
CREATE POLICY customer ON home_payments FOR SELECT TO atacuisine_app USING(app.home_visit_customer(visit_id,restaurant_id));
CREATE POLICY staff ON home_deliveries FOR SELECT TO atacuisine_app USING(app.home_staff(restaurant_id));
GRANT SELECT ON home_payments,home_deliveries TO atacuisine_app;
DO $$ DECLARE tab text; BEGIN
 FOREACH tab IN ARRAY ARRAY['home_payments','home_payment_events','home_deliveries'] LOOP
 EXECUTE format('CREATE POLICY worker ON %I TO atacuisine_worker USING(current_setting(''app.restaurant_id'',true)=restaurant_id) WITH CHECK(current_setting(''app.restaurant_id'',true)=restaurant_id)',tab);
 EXECUTE format('GRANT SELECT,INSERT,UPDATE ON %I TO atacuisine_worker',tab);
 END LOOP;
END $$;
CREATE FUNCTION app.home_prepare_payment(rid text,vid text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE v home_visits%ROWTYPE; p home_payments%ROWTYPE; dest text; amount integer;
BEGIN
 IF current_setting('app.public',true)='true' OR app.home_visit_customer(vid,rid) IS NOT TRUE THEN RAISE EXCEPTION 'Accès client refusé.'; END IF;
 SELECT * INTO v FROM home_visits WHERE id=vid AND restaurant_id=rid AND status IN ('requested','confirmed') FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Intervention non payable.'; END IF;
 amount:=(v.pricing_snapshot->'price'->>'depositCents')::integer;
 IF amount IS NULL OR amount<50 THEN RAISE EXCEPTION 'Aucun acompte payable en ligne.'; END IF;
 SELECT stripe_account_id INTO dest FROM connect_accounts WHERE restaurant_id=rid AND status='active';
 IF dest IS NULL THEN RAISE EXCEPTION 'Paiement en ligne non configuré pour cette agence.'; END IF;
 INSERT INTO home_payments(restaurant_id,visit_id,amount) VALUES(rid,vid,amount) ON CONFLICT(visit_id) DO NOTHING;
 SELECT * INTO p FROM home_payments WHERE visit_id=vid;
 RETURN to_jsonb(p)||jsonb_build_object('destination',dest,'label',v.service_name);
END $$;
CREATE FUNCTION app.home_save_checkout(rid text,pid text,sid text,url text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF current_setting('app.public',true)='true' OR NOT EXISTS(SELECT 1 FROM home_payments p WHERE p.id=pid AND p.restaurant_id=rid AND app.home_visit_customer(p.visit_id,rid)) THEN RAISE EXCEPTION 'Accès refusé.'; END IF;
 UPDATE home_payments SET stripe_session=sid,checkout_url=url WHERE id=pid AND restaurant_id=rid AND status='pending';
END $$;
REVOKE ALL ON FUNCTION app.home_prepare_payment(text,text),app.home_save_checkout(text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.home_prepare_payment(text,text),app.home_save_checkout(text,text,text,text) TO atacuisine_app;
CREATE FUNCTION app.home_payment_restaurant(pi text) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$ SELECT restaurant_id FROM home_payments WHERE payment_intent=pi $$;
REVOKE ALL ON FUNCTION app.home_payment_restaurant(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.home_payment_restaurant(text) TO atacuisine_app;
CREATE FUNCTION app.home_deposit_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF NEW.status='confirmed' AND (TG_OP='INSERT' OR OLD.status<>'confirmed') AND coalesce((NEW.pricing_snapshot->'price'->>'depositCents')::integer,0)>=50 AND NOT EXISTS(SELECT 1 FROM home_payments WHERE visit_id=NEW.id AND restaurant_id=NEW.restaurant_id AND status='paid') THEN RAISE EXCEPTION 'Acompte non encaissé.'; END IF;
 IF NEW.status='cancelled' AND OLD.status<>'cancelled' THEN
 UPDATE home_payments SET status='refund_pending' WHERE visit_id=NEW.id AND status='paid';
 END IF; RETURN NEW;
END $$;
CREATE TRIGGER home_deposit_guard BEFORE UPDATE ON home_visits FOR EACH ROW EXECUTE FUNCTION app.home_deposit_guard();
CREATE FUNCTION app.home_notification_targets(rid text,vid text) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT jsonb_build_object('service',v.service_name,'startsAt',v.starts_at,'status',v.status,'timezone',coalesce(s.timezone,'Europe/Madrid'),'emails',(
 SELECT coalesce(jsonb_agg(DISTINCT email),'[]'::jsonb) FROM (
 SELECT oc.email FROM home_beneficiaries b JOIN customers c ON c.id=b.customer_id AND c.restaurant_id=b.restaurant_id JOIN organization_customers oc ON oc.id=c.account_id WHERE b.id=v.beneficiary_id AND b.restaurant_id=rid
 UNION SELECT p.email FROM home_relative_grants g JOIN profiles p ON p.id=g.profile_id WHERE g.beneficiary_id=v.beneficiary_id AND g.restaurant_id=rid AND g.revoked_at IS NULL AND app.home_capability(rid,'relatives') AND p.status='active'
 UNION SELECT p.email FROM home_workers w JOIN profiles p ON p.id=w.profile_id WHERE w.id=v.worker_id AND w.restaurant_id=rid AND w.active AND p.status='active') x WHERE email IS NOT NULL))
 FROM home_visits v LEFT JOIN home_settings s ON s.restaurant_id=v.restaurant_id WHERE v.id=vid AND v.restaurant_id=rid AND current_setting('app.restaurant_id',true)=rid
$$;
REVOKE ALL ON FUNCTION app.home_notification_targets(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.home_notification_targets(text,text) TO atacuisine_worker;
INSERT INTO schema_versions(version) VALUES(189) ON CONFLICT DO NOTHING;

GRANT SELECT ON home_visits TO atacuisine_worker;
CREATE POLICY home_worker_read ON home_visits FOR SELECT TO atacuisine_worker USING(current_setting('app.restaurant_id',true)=restaurant_id);
CREATE FUNCTION app.home_invoice_document(rid text,vid text) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT jsonb_build_object('kind',i.kind,'number',i.number,'customer_name',i.customer_name,'customer_address',i.customer_address,'customer_siren',i.customer_siren,'customer_vat',i.customer_vat,'is_business',i.is_business,'service_date',i.service_date::text,'issue_date',i.issue_date::text,'due_date',i.due_date::text,'net',i.net,'vat',i.vat,'gross',i.gross,'vat_regime',i.vat_regime,'note',i.note,'company',i.company,'paid',i.status='paid','credited_number',NULL,
 'lines',(SELECT jsonb_agg(to_jsonb(l)) FROM fin_invoice_lines l WHERE l.invoice_id=i.id),
 'taxes',(SELECT jsonb_agg(t) FROM (SELECT rate_bp,sum(round(line_gross::numeric*10000/(10000+rate_bp)))::int AS net,sum(line_gross-round(line_gross::numeric*10000/(10000+rate_bp)))::int AS vat FROM fin_invoice_lines WHERE invoice_id=i.id GROUP BY rate_bp) t))
 FROM home_visits v JOIN fin_invoices i ON i.id=v.invoice_id AND i.restaurant_id=v.restaurant_id
 WHERE v.id=vid AND v.restaurant_id=rid AND i.status IN ('issued','paid') AND app.home_visit_customer(vid,rid)
$$;
REVOKE ALL ON FUNCTION app.home_invoice_document(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.home_invoice_document(text,text) TO atacuisine_app;
-- L'étape intervenant est persistée indépendamment du statut de facturation.
CREATE FUNCTION app.home_progress_times() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW.status='in_progress' AND OLD.status<>'in_progress' THEN NEW.progress:='started';NEW.actual_started_at:=now(); END IF;
 IF NEW.status='completed' AND OLD.status<>'completed' THEN NEW.progress:='finished';NEW.actual_ended_at:=now(); END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER home_progress_times BEFORE UPDATE ON home_visits FOR EACH ROW EXECUTE FUNCTION app.home_progress_times();
CREATE POLICY worker_history ON home_visit_history FOR SELECT TO atacuisine_app USING(EXISTS(SELECT 1 FROM home_visits v WHERE v.id=visit_id AND v.restaurant_id=home_visit_history.restaurant_id AND app.home_own_worker(v.worker_id,v.restaurant_id)));
