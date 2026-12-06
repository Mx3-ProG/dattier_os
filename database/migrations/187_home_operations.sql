-- Extension additive du domaine. Les comptes, paiements et factures centraux sont réutilisés.
CREATE FUNCTION app.home_staff(rid text, roles text[] DEFAULT ARRAY['OWNER','MANAGER']) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT current_setting('app.public',true) IS DISTINCT FROM 'true' AND app.not_public() AND app.in_restaurant(rid) AND EXISTS(SELECT 1 FROM restaurants r WHERE r.id=rid AND r.industry='home_assistance') AND EXISTS(
 SELECT 1 FROM profiles p WHERE p.id=app.user_id() AND p.status='active' AND
 (app.is_platform_admin(p.id) OR EXISTS(SELECT 1 FROM memberships m WHERE m.profile_id=p.id AND m.restaurant_id=rid AND m.role=ANY(roles))))
$$;
REVOKE ALL ON FUNCTION app.home_staff(text,text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.home_staff(text,text[]) TO atacuisine_app;
CREATE TABLE home_settings (
 restaurant_id text PRIMARY KEY REFERENCES restaurants(id),
 timezone text NOT NULL DEFAULT 'Europe/Madrid', notice_hours integer NOT NULL DEFAULT 24 CHECK(notice_hours BETWEEN 0 AND 720),
 cancellation_hours integer NOT NULL DEFAULT 48 CHECK(cancellation_hours BETWEEN 0 AND 720),
 travel_minutes integer NOT NULL DEFAULT 30 CHECK(travel_minutes BETWEEN 0 AND 240),
 deposit_bps integer NOT NULL DEFAULT 0 CHECK(deposit_bps BETWEEN 0 AND 10000),
 capabilities jsonb NOT NULL DEFAULT '{"booking":true,"relatives":true,"reports":true,"billing":true}'::jsonb
);
ALTER TABLE home_beneficiaries ADD COLUMN service_area text NOT NULL DEFAULT '', ADD COLUMN preferences text NOT NULL DEFAULT '', ADD COLUMN language text NOT NULL DEFAULT 'fr',
 ADD COLUMN preferred_worker_id text, ADD COLUMN latitude double precision CHECK(latitude BETWEEN -90 AND 90), ADD COLUMN longitude double precision CHECK(longitude BETWEEN -180 AND 180),
 ADD CONSTRAINT home_beneficiary_preferred_worker FOREIGN KEY(preferred_worker_id,restaurant_id) REFERENCES home_workers(id,restaurant_id);
ALTER TABLE home_workers ADD COLUMN languages text[] NOT NULL DEFAULT ARRAY['fr'],
 ADD COLUMN max_weekly_minutes integer NOT NULL DEFAULT 2100 CHECK(max_weekly_minutes BETWEEN 60 AND 10080),
 ADD COLUMN cost_hourly_cents integer NOT NULL DEFAULT 0 CHECK(cost_hourly_cents BETWEEN 0 AND 1000000),
 ADD COLUMN latitude double precision CHECK(latitude BETWEEN -90 AND 90), ADD COLUMN longitude double precision CHECK(longitude BETWEEN -180 AND 180);
ALTER TABLE home_services ADD COLUMN category text NOT NULL DEFAULT 'Accompagnement', ADD COLUMN description text NOT NULL DEFAULT '',
 ADD COLUMN rounding_minutes integer NOT NULL DEFAULT 15 CHECK(rounding_minutes BETWEEN 1 AND 60),
 ADD COLUMN tax_bps integer NOT NULL DEFAULT 0 CHECK(tax_bps BETWEEN 0 AND 10000), ADD COLUMN prices_include_tax boolean NOT NULL DEFAULT true;
ALTER TABLE home_visits ADD COLUMN pricing_snapshot jsonb, ADD COLUMN progress text NOT NULL DEFAULT 'scheduled' CHECK(progress IN ('scheduled','en_route','arrived','started','finished')),
 ADD COLUMN actual_started_at timestamptz, ADD COLUMN actual_ended_at timestamptz;
-- Plusieurs visites peuvent être regroupées dans la même facture.
DROP INDEX home_visits_invoice_unique;
CREATE INDEX home_visits_invoice ON home_visits(invoice_id) WHERE invoice_id IS NOT NULL;
CREATE TABLE home_weekly_availability (
 id text PRIMARY KEY DEFAULT gen_random_uuid()::text, restaurant_id text NOT NULL REFERENCES restaurants(id), worker_id text NOT NULL,
 weekday integer NOT NULL CHECK(weekday BETWEEN 0 AND 6), starts_local time NOT NULL, ends_local time NOT NULL,
 CHECK(ends_local>starts_local), FOREIGN KEY(worker_id,restaurant_id) REFERENCES home_workers(id,restaurant_id)
);
CREATE TABLE home_absences (
 id text PRIMARY KEY DEFAULT gen_random_uuid()::text,restaurant_id text NOT NULL REFERENCES restaurants(id),worker_id text NOT NULL,
 starts_at timestamptz NOT NULL,ends_at timestamptz NOT NULL,kind text NOT NULL CHECK(kind IN ('leave','training','other')),
 note text NOT NULL DEFAULT '' CHECK(length(note)<=500),status text NOT NULL DEFAULT 'requested' CHECK(status IN ('requested','approved','rejected')),
 decided_by text REFERENCES profiles(id),created_at timestamptz NOT NULL DEFAULT now(),CHECK(ends_at>starts_at),
 FOREIGN KEY(worker_id,restaurant_id) REFERENCES home_workers(id,restaurant_id)
);
CREATE TABLE home_pricing_rules (
 id text PRIMARY KEY DEFAULT gen_random_uuid()::text,restaurant_id text NOT NULL REFERENCES restaurants(id),name text NOT NULL,
 kind text NOT NULL CHECK(kind IN ('surcharge','discount','promo_code')),priority integer NOT NULL DEFAULT 0,params jsonb NOT NULL,code text,active boolean NOT NULL DEFAULT true
);
CREATE TABLE home_service_prices (
 id text PRIMARY KEY DEFAULT gen_random_uuid()::text,restaurant_id text NOT NULL REFERENCES restaurants(id),service_id text NOT NULL,
 snapshot jsonb NOT NULL,actor text,created_at timestamptz NOT NULL DEFAULT now(),FOREIGN KEY(service_id,restaurant_id) REFERENCES home_services(id,restaurant_id)
);
ALTER TABLE home_visits ADD CONSTRAINT home_visit_tenant_unique UNIQUE(id,restaurant_id);
CREATE TABLE home_visit_history (
 id text PRIMARY KEY DEFAULT gen_random_uuid()::text,restaurant_id text NOT NULL REFERENCES restaurants(id),visit_id text NOT NULL REFERENCES home_visits(id),
 status text NOT NULL,progress text NOT NULL,actor text,created_at timestamptz NOT NULL DEFAULT now(), FOREIGN KEY(visit_id,restaurant_id) REFERENCES home_visits(id,restaurant_id)
);
CREATE TABLE home_reports (
 id text PRIMARY KEY DEFAULT gen_random_uuid()::text,restaurant_id text NOT NULL REFERENCES restaurants(id),visit_id text NOT NULL REFERENCES home_visits(id),
 worker_id text NOT NULL,kind text NOT NULL CHECK(kind IN ('report','incident','concern')),body text NOT NULL CHECK(length(trim(body)) BETWEEN 2 AND 5000),
 visible_to_customer boolean NOT NULL DEFAULT false,created_at timestamptz NOT NULL DEFAULT now(),FOREIGN KEY(worker_id,restaurant_id) REFERENCES home_workers(id,restaurant_id), FOREIGN KEY(visit_id,restaurant_id) REFERENCES home_visits(id,restaurant_id)
);
CREATE TABLE home_reviews (
 id text PRIMARY KEY DEFAULT gen_random_uuid()::text,restaurant_id text NOT NULL REFERENCES restaurants(id),visit_id text NOT NULL UNIQUE REFERENCES home_visits(id),
 actor text NOT NULL REFERENCES profiles(id),stars integer NOT NULL CHECK(stars BETWEEN 1 AND 5),body text NOT NULL CHECK(length(body)<=2000),created_at timestamptz NOT NULL DEFAULT now(), FOREIGN KEY(visit_id,restaurant_id) REFERENCES home_visits(id,restaurant_id)
);
CREATE INDEX home_absences_period ON home_absences(restaurant_id,worker_id,starts_at,ends_at);
CREATE INDEX home_history_visit ON home_visit_history(restaurant_id,visit_id,created_at);
CREATE FUNCTION app.home_capability(rid text,cap text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT coalesce((SELECT (capabilities->>cap)::boolean FROM home_settings WHERE restaurant_id=rid),true)
$$;
REVOKE ALL ON FUNCTION app.home_capability(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.home_capability(text,text) TO atacuisine_app;

CREATE FUNCTION app.home_visit_customer(vid text,rid text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT app.not_public() AND current_setting('app.restaurant_id',true)=rid AND EXISTS(SELECT 1 FROM profiles p WHERE p.id=app.user_id() AND p.status='active') AND EXISTS(
 SELECT 1 FROM home_visits v JOIN home_beneficiaries b ON b.id=v.beneficiary_id AND b.restaurant_id=v.restaurant_id
 WHERE v.id=vid AND v.restaurant_id=rid AND b.archived_at IS NULL AND (
 EXISTS(SELECT 1 FROM customers c JOIN organization_customers oc ON oc.id=c.account_id WHERE c.id=b.customer_id AND oc.subject=app.user_id())
 OR EXISTS(SELECT 1 FROM home_relative_grants g WHERE g.beneficiary_id=b.id AND g.restaurant_id=rid AND g.profile_id=app.user_id() AND app.home_capability(rid,'relatives') AND g.revoked_at IS NULL)))
$$;
CREATE FUNCTION app.home_own_worker(wid text,rid text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT current_setting('app.public',true) IS DISTINCT FROM 'true' AND app.not_public() AND app.in_restaurant(rid) AND EXISTS(SELECT 1 FROM home_workers w JOIN profiles p ON p.id=w.profile_id
 JOIN memberships m ON m.profile_id=p.id AND m.restaurant_id=w.restaurant_id WHERE w.id=wid AND w.restaurant_id=rid AND p.id=app.user_id() AND p.status='active' AND w.active)
$$;
REVOKE ALL ON FUNCTION app.home_visit_customer(text,text),app.home_own_worker(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.home_visit_customer(text,text),app.home_own_worker(text,text) TO atacuisine_app;
DO $$ DECLARE tab text; BEGIN
 FOREACH tab IN ARRAY ARRAY['home_settings','home_weekly_availability','home_absences','home_pricing_rules','home_service_prices','home_visit_history','home_reports','home_reviews'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',tab);
 EXECUTE format('CREATE POLICY staff ON %I TO atacuisine_app USING(app.home_staff(restaurant_id,ARRAY[''OWNER'',''MANAGER'',''ACCOUNTANT''])) WITH CHECK(app.home_staff(restaurant_id))',tab);
 EXECUTE format('GRANT SELECT,INSERT,UPDATE,DELETE ON %I TO atacuisine_app',tab);
 END LOOP;
END $$;
CREATE POLICY own_weekly ON home_weekly_availability FOR SELECT TO atacuisine_app USING(app.home_own_worker(worker_id,restaurant_id));
CREATE POLICY own_absences ON home_absences FOR SELECT TO atacuisine_app USING(app.home_own_worker(worker_id,restaurant_id));
CREATE POLICY own_reports ON home_reports FOR SELECT TO atacuisine_app USING(app.home_own_worker(worker_id,restaurant_id) OR (visible_to_customer AND kind='report' AND app.home_visit_customer(visit_id,restaurant_id)));
CREATE POLICY customer_history ON home_visit_history FOR SELECT TO atacuisine_app USING(app.home_visit_customer(visit_id,restaurant_id));
CREATE POLICY customer_reviews ON home_reviews FOR SELECT TO atacuisine_app USING(app.home_visit_customer(visit_id,restaurant_id));
CREATE FUNCTION app.home_trace_visit() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF TG_OP='INSERT' OR NEW.status IS DISTINCT FROM OLD.status OR NEW.progress IS DISTINCT FROM OLD.progress OR NEW.starts_at IS DISTINCT FROM OLD.starts_at OR NEW.worker_id IS DISTINCT FROM OLD.worker_id THEN
 INSERT INTO home_visit_history(restaurant_id,visit_id,status,progress,actor) VALUES(NEW.restaurant_id,NEW.id,NEW.status,NEW.progress,app.user_id());
 INSERT INTO outbox_jobs(id,restaurant_id,kind,dedupe_key,payload) VALUES(gen_random_uuid()::text,NEW.restaurant_id,'home_notify',gen_random_uuid()::text,jsonb_build_object('visitId',NEW.id,'status',NEW.status));
 IF NEW.status='confirmed' AND (TG_OP='INSERT' OR OLD.status<>'confirmed' OR NEW.starts_at IS DISTINCT FROM OLD.starts_at) THEN
 INSERT INTO outbox_jobs(id,restaurant_id,kind,dedupe_key,payload,available_at)
 VALUES(gen_random_uuid()::text,NEW.restaurant_id,'home_notify','reminder:'||NEW.id||':'||NEW.starts_at::text,jsonb_build_object('visitId',NEW.id,'reminderAt',NEW.starts_at),greatest(now(),NEW.starts_at-interval '1 day')) ON CONFLICT DO NOTHING;
 END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER home_trace_visit AFTER INSERT OR UPDATE ON home_visits FOR EACH ROW EXECUTE FUNCTION app.home_trace_visit();
CREATE FUNCTION app.home_trace_price() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 INSERT INTO home_service_prices(restaurant_id,service_id,snapshot,actor) VALUES(NEW.restaurant_id,NEW.id,to_jsonb(NEW),app.user_id()); RETURN NEW;
END $$;
CREATE TRIGGER home_trace_price AFTER INSERT OR UPDATE ON home_services FOR EACH ROW EXECUTE FUNCTION app.home_trace_price();
INSERT INTO schema_versions(version) VALUES(187) ON CONFLICT DO NOTHING;

