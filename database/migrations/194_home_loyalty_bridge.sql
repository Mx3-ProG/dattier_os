-- Même droit commercial que le module fidélité, lu sans donner une appartenance d’équipe au client.
CREATE FUNCTION app.home_loyalty_enabled(rid text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT app.home_catalog(rid) IS NOT NULL AND coalesce((SELECT installed FROM addon_installations WHERE restaurant_id=rid AND addon_id='loyalty'),true) AND (
 EXISTS(SELECT 1 FROM addon_legacy_grants WHERE restaurant_id=rid AND addon_id='loyalty') OR EXISTS(SELECT 1 FROM addon_subscriptions WHERE restaurant_id=rid AND addon='loyalty' AND status='active' AND valid_until>now()))
$$;
REVOKE ALL ON FUNCTION app.home_loyalty_enabled(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.home_loyalty_enabled(text) TO atacuisine_app;
CREATE TABLE home_visit_promos (
 restaurant_id text NOT NULL REFERENCES restaurants(id),visit_id text PRIMARY KEY REFERENCES home_visits(id),promo_id text NOT NULL REFERENCES promo_codes(id),released_at timestamptz
);
CREATE INDEX home_visit_promos_tenant ON home_visit_promos(restaurant_id,visit_id);
CREATE UNIQUE INDEX home_visit_promo_live ON home_visit_promos(promo_id) WHERE released_at IS NULL;
CREATE TRIGGER home_visit_promo_scope BEFORE INSERT OR UPDATE ON home_visit_promos FOR EACH ROW EXECUTE FUNCTION app.guard_same_tenant('promo_id','promo_codes','id');
CREATE TRIGGER home_visit_promo_visit_scope BEFORE INSERT OR UPDATE ON home_visit_promos FOR EACH ROW EXECUTE FUNCTION app.guard_same_tenant('visit_id','home_visits','id');
ALTER TABLE home_visit_promos ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_home_promo ON home_visit_promos FOR SELECT TO atacuisine_app USING(app.home_visit_customer(visit_id,restaurant_id) OR app.home_staff(restaurant_id));
GRANT SELECT ON home_visit_promos TO atacuisine_app;
CREATE FUNCTION app.home_loyalty_state(rid text) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE c customers%ROWTYPE; balance integer;
BEGIN
 IF current_setting('app.restaurant_id',true) IS DISTINCT FROM rid OR current_setting('app.public',true)='true' OR app.home_catalog(rid) IS NULL OR NOT app.home_loyalty_enabled(rid) OR NOT EXISTS(SELECT 1 FROM profiles WHERE id=app.user_id() AND status='active') THEN RETURN NULL; END IF;
 SELECT customer.* INTO c FROM customers customer JOIN organization_customers oc ON oc.id=customer.account_id WHERE customer.restaurant_id=rid AND oc.subject=app.user_id();
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT CASE WHEN o.loyalty_scope='organization' THEN coalesce(w.points,0) ELSE c.points END INTO balance FROM restaurants r JOIN organizations o ON o.id=r.organization_id LEFT JOIN loyalty_wallets w ON w.account_id=c.account_id WHERE r.id=rid;
 RETURN jsonb_build_object('points',balance,'consent',c.consent,
 'rewards',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'name',name,'points',points_cost,'value',value)) FROM loyalty_rewards WHERE restaurant_id=rid AND active AND kind='fixed' AND value>0),'[]'::jsonb),
 'codes',coalesce((SELECT jsonb_agg(jsonb_build_object('code',code,'value',value,'expiresOn',expires_on)) FROM promo_codes WHERE restaurant_id=rid AND customer_id=c.id AND status='active' AND kind='fixed' AND effect='discount' AND required_menu_id IS NULL AND expires_on>=CURRENT_DATE AND usage_count<usage_limit),'[]'::jsonb),
 'history',coalesce((SELECT jsonb_agg(x) FROM (SELECT points,reason,created_at FROM loyalty_transactions WHERE customer_id=c.id ORDER BY created_at DESC LIMIT 50) x),'[]'::jsonb));
END $$;
CREATE FUNCTION app.home_reward_quote(rid text,bid text,code_text text) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT jsonb_build_object('code',p.code,'amount',p.value) FROM promo_codes p JOIN customers c ON c.id=p.customer_id AND c.restaurant_id=p.restaurant_id JOIN organization_customers oc ON oc.id=c.account_id
 JOIN home_beneficiaries b ON b.customer_id=c.id AND b.restaurant_id=c.restaurant_id
 WHERE p.restaurant_id=rid AND b.id=bid AND b.archived_at IS NULL AND oc.subject=app.user_id() AND upper(trim(code_text))=p.code AND p.kind='fixed' AND p.effect='discount' AND p.required_menu_id IS NULL AND p.usage_limit=1 AND p.usage_count=0 AND p.status='active' AND p.expires_on>=CURRENT_DATE
 AND current_setting('app.restaurant_id',true)=rid AND current_setting('app.public',true) IS DISTINCT FROM 'true' AND app.home_catalog(rid) IS NOT NULL AND app.home_loyalty_enabled(rid)
 AND EXISTS(SELECT 1 FROM profiles WHERE id=app.user_id() AND status='active')
$$;
CREATE FUNCTION app.home_redeem_reward(rid text,vid text,code_text text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE p promo_codes%ROWTYPE; bid text;
BEGIN
 SELECT beneficiary_id INTO bid FROM home_visits WHERE id=vid AND restaurant_id=rid AND requested_by=app.user_id() AND status='requested' AND pricing_snapshot->>'rewardCode'=upper(trim(code_text)) AND coalesce((pricing_snapshot->'input'->>'rewardDiscountCents')::integer,0)>0;
 SELECT * INTO p FROM promo_codes WHERE restaurant_id=rid AND code=upper(trim(code_text)) FOR UPDATE;
 IF NOT FOUND OR app.home_reward_quote(rid,bid,code_text) IS NULL THEN RAISE EXCEPTION 'Récompense expirée, déjà utilisée ou inaccessible.'; END IF;
 UPDATE promo_codes SET usage_count=1,status='redeemed',redeemed_at=now() WHERE id=p.id;
 INSERT INTO home_visit_promos(restaurant_id,visit_id,promo_id) VALUES(rid,vid,p.id);
END $$;
CREATE FUNCTION app.home_release_reward() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE pid text;
BEGIN
 IF NEW.status='cancelled' AND OLD.status<>'cancelled' THEN
 SELECT promo_id INTO pid FROM home_visit_promos WHERE visit_id=NEW.id AND restaurant_id=NEW.restaurant_id AND released_at IS NULL FOR UPDATE;
 IF FOUND THEN
 UPDATE promo_codes SET usage_count=greatest(0,usage_count-1),status=CASE WHEN status='redeemed' THEN 'active' ELSE status END,redeemed_at=NULL WHERE id=pid AND restaurant_id=NEW.restaurant_id;
 UPDATE home_visit_promos SET released_at=now() WHERE visit_id=NEW.id;
 END IF; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER home_release_reward AFTER UPDATE ON home_visits FOR EACH ROW EXECUTE FUNCTION app.home_release_reward();
REVOKE ALL ON FUNCTION app.home_loyalty_state(text),app.home_reward_quote(text,text,text),app.home_redeem_reward(text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.home_loyalty_state(text),app.home_reward_quote(text,text,text),app.home_redeem_reward(text,text,text) TO atacuisine_app;
INSERT INTO schema_versions(version) VALUES(198) ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION app.home_book(rid text,p jsonb) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE bid text:=p->>'beneficiaryId'; sid text:=p->>'serviceId'; wid text:=p->>'workerId'; start_at timestamptz:=(p->>'startsAt')::timestamptz; end_at timestamptz:=(p->>'endsAt')::timestamptz; vid text; cfg jsonb; s home_services%ROWTYPE;
BEGIN
 cfg:=app.home_catalog(rid)->'settings';
 IF cfg IS NULL OR current_setting('app.public',true)='true' OR NOT EXISTS(SELECT 1 FROM profiles WHERE id=app.user_id() AND status='active') OR app.home_can_view_beneficiary(bid,rid) IS NOT TRUE OR coalesce((cfg->'capabilities'->>'booking')::boolean,true)=false THEN RAISE EXCEPTION 'Réservation non autorisée.'; END IF;
 IF start_at<now()+make_interval(hours=>coalesce((cfg->>'notice_hours')::integer,24)) OR end_at<=start_at OR end_at>start_at+interval '24 hours' THEN RAISE EXCEPTION 'Créneau invalide ou préavis insuffisant.'; END IF;
 SELECT * INTO s FROM home_services WHERE id=sid AND restaurant_id=rid AND active AND (NOT compliance_required OR compliance_verified_at IS NOT NULL);
 IF NOT FOUND OR extract(epoch FROM(end_at-start_at))/60<s.minimum_minutes THEN RAISE EXCEPTION 'Durée insuffisante.'; END IF;
 PERFORM pg_advisory_xact_lock(hashtext(rid||':'||app.user_id()||':'||(p->>'requestKey')));
 SELECT id INTO vid FROM home_visits WHERE restaurant_id=rid AND requested_by=app.user_id() AND request_key=p->>'requestKey';
 IF FOUND THEN RETURN vid; END IF;
 PERFORM pg_advisory_xact_lock(hashtext(rid||':'||wid));
 IF app.home_worker_eligible(rid,wid,sid,start_at,end_at) IS NOT TRUE THEN RAISE EXCEPTION 'Créneau déjà pris ou intervenant indisponible.'; END IF;
 INSERT INTO home_visits(restaurant_id,beneficiary_id,worker_id,service_id,service_name,starts_at,ends_at,price_cents,hourly_cents,travel_cents,pricing_snapshot,request_key,requested_by)
 VALUES(rid,bid,wid,sid,s.name,start_at,end_at,(p->'snapshot'->'price'->>'totalCents')::integer,s.hourly_cents,s.travel_cents,p->'snapshot',p->>'requestKey',app.user_id()) RETURNING id INTO vid;
 IF coalesce(p->'snapshot'->>'rewardCode','')<>'' THEN PERFORM app.home_redeem_reward(rid,vid,p->'snapshot'->>'rewardCode'); END IF;
 INSERT INTO audit_logs(id,restaurant_id,actor,action,object_id) VALUES(gen_random_uuid()::text,rid,app.user_id(),'home.book',vid);
 RETURN vid;
END $$;
