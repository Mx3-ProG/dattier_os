CREATE TABLE home_profile_preferences (
 restaurant_id text NOT NULL REFERENCES restaurants(id),profile_id text NOT NULL REFERENCES profiles(id),locale text NOT NULL DEFAULT 'fr' CHECK(locale IN ('fr','en','es','de','sv')),
 email_enabled boolean NOT NULL DEFAULT true,reminders_enabled boolean NOT NULL DEFAULT true,PRIMARY KEY(restaurant_id,profile_id)
);
CREATE TABLE home_notifications (
 id text PRIMARY KEY DEFAULT gen_random_uuid()::text,restaurant_id text NOT NULL REFERENCES restaurants(id),profile_id text NOT NULL REFERENCES profiles(id),visit_id text NOT NULL,
 message text NOT NULL,read_at timestamptz,created_at timestamptz NOT NULL DEFAULT now(),FOREIGN KEY(visit_id,restaurant_id) REFERENCES home_visits(id,restaurant_id)
);
CREATE INDEX home_notifications_tenant ON home_notifications(restaurant_id,profile_id,created_at DESC);
CREATE TABLE home_plans (
 id text PRIMARY KEY DEFAULT gen_random_uuid()::text,restaurant_id text NOT NULL REFERENCES restaurants(id),name text NOT NULL CHECK(length(name) BETWEEN 2 AND 200),
 price_cents integer NOT NULL CHECK(price_cents BETWEEN 0 AND 100000000),minutes_per_week integer NOT NULL CHECK(minutes_per_week BETWEEN 0 AND 10080),
 status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','active','archived')),UNIQUE(id,restaurant_id)
);
CREATE INDEX home_plans_tenant ON home_plans(restaurant_id,status);
CREATE TABLE home_subscriptions (
 id text PRIMARY KEY DEFAULT gen_random_uuid()::text,restaurant_id text NOT NULL REFERENCES restaurants(id),customer_id text NOT NULL,
 plan_id text NOT NULL,starts_on date NOT NULL,ends_on date NOT NULL CHECK(ends_on>=starts_on),status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','cancelled')),
 FOREIGN KEY(customer_id,restaurant_id) REFERENCES customers(id,restaurant_id),FOREIGN KEY(plan_id,restaurant_id) REFERENCES home_plans(id,restaurant_id)
);
CREATE INDEX home_subscriptions_tenant ON home_subscriptions(restaurant_id,customer_id);
ALTER TABLE home_subscriptions ADD CONSTRAINT home_subscription_tenant UNIQUE(id,restaurant_id);
ALTER TABLE home_visits ADD COLUMN included_minutes integer NOT NULL DEFAULT 0 CHECK(included_minutes>=0);
CREATE TABLE home_hour_ledger (
 id text PRIMARY KEY DEFAULT gen_random_uuid()::text,restaurant_id text NOT NULL REFERENCES restaurants(id),subscription_id text NOT NULL REFERENCES home_subscriptions(id),
 visit_id text NOT NULL UNIQUE,minutes integer NOT NULL CHECK(minutes>0),created_at timestamptz NOT NULL DEFAULT now(),FOREIGN KEY(visit_id,restaurant_id) REFERENCES home_visits(id,restaurant_id),FOREIGN KEY(subscription_id,restaurant_id) REFERENCES home_subscriptions(id,restaurant_id)
);
CREATE INDEX home_hours_tenant ON home_hour_ledger(restaurant_id,subscription_id);
DO $$ DECLARE tab text; BEGIN
 FOREACH tab IN ARRAY ARRAY['home_profile_preferences','home_notifications','home_plans','home_subscriptions','home_hour_ledger'] LOOP
 EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',tab);
 EXECUTE format('GRANT SELECT ON %I TO atacuisine_app',tab);
 END LOOP;
END $$;
CREATE POLICY own_preferences ON home_profile_preferences TO atacuisine_app USING(profile_id=app.user_id() AND current_setting('app.restaurant_id',true)=restaurant_id AND current_setting('app.public',true) IS DISTINCT FROM 'true');
CREATE POLICY own_notification ON home_notifications TO atacuisine_app USING(profile_id=app.user_id() AND current_setting('app.restaurant_id',true)=restaurant_id AND (app.home_visit_customer(visit_id,restaurant_id) OR EXISTS(SELECT 1 FROM home_visits v WHERE v.id=visit_id AND v.restaurant_id=home_notifications.restaurant_id AND app.home_own_worker(v.worker_id,v.restaurant_id))));
CREATE POLICY staff_plans ON home_plans FOR SELECT TO atacuisine_app USING(app.home_staff(restaurant_id,ARRAY['OWNER','MANAGER','ACCOUNTANT']));
CREATE POLICY staff_subscriptions ON home_subscriptions FOR SELECT TO atacuisine_app USING(app.home_staff(restaurant_id,ARRAY['OWNER','MANAGER','ACCOUNTANT']) OR EXISTS(SELECT 1 FROM customers c JOIN organization_customers oc ON oc.id=c.account_id WHERE c.id=customer_id AND c.restaurant_id=home_subscriptions.restaurant_id AND oc.subject=app.user_id() AND current_setting('app.restaurant_id',true)=home_subscriptions.restaurant_id AND current_setting('app.public',true) IS DISTINCT FROM 'true'));
CREATE POLICY hours_read ON home_hour_ledger TO atacuisine_app USING(EXISTS(SELECT 1 FROM home_subscriptions s WHERE s.id=subscription_id AND s.restaurant_id=home_hour_ledger.restaurant_id));
GRANT INSERT,UPDATE ON home_plans,home_subscriptions TO atacuisine_app;
CREATE POLICY staff_plan_write ON home_plans FOR INSERT TO atacuisine_app WITH CHECK(app.home_staff(restaurant_id));
CREATE POLICY staff_plan_update ON home_plans FOR UPDATE TO atacuisine_app USING(app.home_staff(restaurant_id)) WITH CHECK(app.home_staff(restaurant_id));
CREATE POLICY staff_subscription_write ON home_subscriptions FOR INSERT TO atacuisine_app WITH CHECK(app.home_staff(restaurant_id));
CREATE POLICY staff_subscription_update ON home_subscriptions FOR UPDATE TO atacuisine_app USING(app.home_staff(restaurant_id)) WITH CHECK(app.home_staff(restaurant_id));
CREATE FUNCTION app.home_inbox_action(rid text,p jsonb) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF current_setting('app.public',true)='true' OR app.home_catalog(rid) IS NULL OR NOT EXISTS(SELECT 1 FROM profiles WHERE id=app.user_id() AND status='active') THEN RAISE EXCEPTION 'Connexion requise.'; END IF;
 IF p->>'action'='notificationPreferences' THEN
 INSERT INTO home_profile_preferences(restaurant_id,profile_id,locale,email_enabled,reminders_enabled) VALUES(rid,app.user_id(),p->>'locale',(p->>'emailEnabled')::boolean,(p->>'remindersEnabled')::boolean)
 ON CONFLICT(restaurant_id,profile_id) DO UPDATE SET locale=excluded.locale,email_enabled=excluded.email_enabled,reminders_enabled=excluded.reminders_enabled;
 ELSIF p->>'action'='readNotifications' THEN UPDATE home_notifications SET read_at=now() WHERE restaurant_id=rid AND profile_id=app.user_id() AND read_at IS NULL;
 ELSE RAISE EXCEPTION 'Action inconnue.'; END IF;
END $$;
REVOKE ALL ON FUNCTION app.home_inbox_action(text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.home_inbox_action(text,jsonb) TO atacuisine_app;
CREATE FUNCTION app.home_visit_inbox() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$ BEGIN
 IF TG_OP='INSERT' OR NEW.status IS DISTINCT FROM OLD.status THEN
 INSERT INTO home_notifications(restaurant_id,profile_id,visit_id,message)
 SELECT NEW.restaurant_id,p.id,NEW.id,'Intervention : '||NEW.status FROM profiles p WHERE p.status='active' AND (
 EXISTS(SELECT 1 FROM home_beneficiaries b JOIN customers c ON c.id=b.customer_id AND c.restaurant_id=b.restaurant_id JOIN organization_customers oc ON oc.id=c.account_id WHERE b.id=NEW.beneficiary_id AND b.restaurant_id=NEW.restaurant_id AND oc.subject=p.id)
 OR EXISTS(SELECT 1 FROM home_relative_grants g WHERE g.beneficiary_id=NEW.beneficiary_id AND g.restaurant_id=NEW.restaurant_id AND g.revoked_at IS NULL AND g.profile_id=p.id AND app.home_capability(NEW.restaurant_id,'relatives'))
 OR EXISTS(SELECT 1 FROM home_workers w WHERE w.id=NEW.worker_id AND w.restaurant_id=NEW.restaurant_id AND w.profile_id=p.id AND w.active));
 END IF; RETURN NEW;
END $$;
CREATE TRIGGER home_visit_inbox AFTER INSERT OR UPDATE ON home_visits FOR EACH ROW EXECUTE FUNCTION app.home_visit_inbox();
CREATE FUNCTION app.home_consume_hours() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE sub home_subscriptions%ROWTYPE; zone text; visit_day date; week timestamp; used integer; quota integer; covered integer; travel integer;
BEGIN
 IF NEW.validated_minutes IS NOT NULL AND OLD.validated_minutes IS NULL AND NEW.status='completed' AND NEW.validated_minutes>0 THEN
 SELECT coalesce(timezone,'Europe/Madrid') INTO zone FROM home_settings WHERE restaurant_id=NEW.restaurant_id;zone:=coalesce(zone,'Europe/Madrid');
 visit_day:=(NEW.starts_at AT TIME ZONE zone)::date;week:=date_trunc('week',NEW.starts_at AT TIME ZONE zone);
 SELECT s.* INTO sub FROM home_subscriptions s JOIN home_beneficiaries b ON b.customer_id=s.customer_id AND b.restaurant_id=s.restaurant_id WHERE b.id=NEW.beneficiary_id AND s.restaurant_id=NEW.restaurant_id AND s.status='active' AND visit_day BETWEEN s.starts_on AND s.ends_on ORDER BY s.starts_on LIMIT 1 FOR UPDATE OF s;
 IF FOUND THEN
 SELECT minutes_per_week INTO quota FROM home_plans WHERE id=sub.plan_id;
 SELECT coalesce(sum(h.minutes),0)::int INTO used FROM home_hour_ledger h JOIN home_visits v ON v.id=h.visit_id WHERE h.subscription_id=sub.id AND (v.starts_at AT TIME ZONE zone)>=week AND (v.starts_at AT TIME ZONE zone)<week+interval '7 days';
 IF quota-used>0 THEN
 covered:=least(NEW.validated_minutes,quota-used);
 travel:=round(coalesce(NEW.travel_cents,0)*CASE WHEN coalesce((NEW.pricing_snapshot->'input'->>'pricesIncludeTax')::boolean,true) THEN 1 ELSE 1+coalesce((NEW.pricing_snapshot->'input'->>'taxRateBps')::numeric,0)/10000 END);
 NEW.included_minutes:=covered;
 NEW.billable_cents:=greatest(0,coalesce(NEW.billable_cents,0)-round(greatest(0,coalesce(NEW.billable_cents,0)-travel)*covered::numeric/NEW.validated_minutes)::integer);
 INSERT INTO home_hour_ledger(restaurant_id,subscription_id,visit_id,minutes) VALUES(NEW.restaurant_id,sub.id,NEW.id,covered);
 END IF;
 END IF;
 END IF; RETURN NEW;
END $$;
CREATE TRIGGER home_consume_hours BEFORE UPDATE ON home_visits FOR EACH ROW EXECUTE FUNCTION app.home_consume_hours();
INSERT INTO schema_versions(version) VALUES(196) ON CONFLICT DO NOTHING;

CREATE POLICY customer_plan_read ON home_plans FOR SELECT TO atacuisine_app USING(EXISTS(SELECT 1 FROM home_subscriptions s WHERE s.plan_id=home_plans.id AND s.restaurant_id=home_plans.restaurant_id));
CREATE FUNCTION app.home_subscription_context(rid text,bid text,start_at timestamptz) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT current_setting('app.public',true) IS DISTINCT FROM 'true' AND app.home_can_view_beneficiary(bid,rid) AND EXISTS(
 SELECT 1 FROM home_subscriptions s JOIN home_beneficiaries b ON b.customer_id=s.customer_id AND b.restaurant_id=s.restaurant_id
 WHERE b.id=bid AND b.restaurant_id=rid AND s.status='active' AND (start_at AT TIME ZONE coalesce((SELECT timezone FROM home_settings WHERE restaurant_id=rid),'Europe/Madrid'))::date BETWEEN s.starts_on AND s.ends_on)
$$;
REVOKE ALL ON FUNCTION app.home_subscription_context(text,text,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.home_subscription_context(text,text,timestamptz) TO atacuisine_app;
CREATE FUNCTION app.home_email_enabled(rid text,recipient text,is_reminder boolean) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT NOT EXISTS(SELECT 1 FROM home_profile_preferences pref JOIN profiles p ON p.id=pref.profile_id WHERE pref.restaurant_id=rid AND lower(p.email)=lower(recipient) AND (NOT pref.email_enabled OR (is_reminder AND NOT pref.reminders_enabled))) AND current_setting('app.restaurant_id',true)=rid
$$;
REVOKE ALL ON FUNCTION app.home_email_enabled(text,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.home_email_enabled(text,text,boolean) TO atacuisine_worker;
