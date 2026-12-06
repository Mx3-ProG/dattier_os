CREATE FUNCTION app.home_catalog(rid text) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT jsonb_build_object('name',r.name,'settings',coalesce((SELECT to_jsonb(s) FROM home_settings s WHERE s.restaurant_id=rid),jsonb_build_object('timezone','Europe/Madrid','notice_hours',24,'cancellation_hours',48,'travel_minutes',30,'deposit_bps',0,'capabilities',jsonb_build_object('booking',true,'relatives',true,'reports',true,'billing',true))),
 'services',coalesce((SELECT jsonb_agg(to_jsonb(s)-'compliance_evidence') FROM home_services s WHERE s.restaurant_id=rid AND s.active AND (NOT s.compliance_required OR s.compliance_verified_at IS NOT NULL)),'[]'::jsonb))
 FROM restaurants r JOIN organizations o ON o.id=r.organization_id WHERE r.id=rid AND r.industry='home_assistance' AND r.archived_at IS NULL AND o.status='active' AND app.current_organization_plan(o.id)>=39
$$;
REVOKE ALL ON FUNCTION app.home_catalog(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.home_catalog(text) TO atacuisine_app;

CREATE FUNCTION app.home_enroll(rid text,display_name text,domicile text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE p profiles%ROWTYPE; cid text; aid text; oid text; bid text;
BEGIN
 IF current_setting('app.public',true)='true' OR app.home_catalog(rid) IS NULL OR length(trim(display_name)) NOT BETWEEN 2 AND 200 OR length(trim(domicile)) NOT BETWEEN 5 AND 500 THEN RAISE EXCEPTION 'Inscription invalide.'; END IF;
 SELECT * INTO p FROM profiles WHERE id=app.user_id() AND status='active' AND email IS NOT NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'Connexion vérifiée requise.'; END IF;
 SELECT organization_id INTO oid FROM restaurants WHERE id=rid;
 INSERT INTO organization_customers(id,organization_id,subject,email,name) VALUES(gen_random_uuid()::text,oid,p.id,p.email,p.name)
 ON CONFLICT(organization_id,subject) DO UPDATE SET name=excluded.name RETURNING id INTO aid;
 INSERT INTO customers(id,restaurant_id,account_id,name,contact,consent,points) VALUES(gen_random_uuid()::text,rid,aid,p.name,p.email,false,0)
 ON CONFLICT(restaurant_id,account_id) WHERE account_id IS NOT NULL DO UPDATE SET account_id=excluded.account_id RETURNING id INTO cid;
 INSERT INTO home_beneficiaries(restaurant_id,customer_id,name,address) VALUES(rid,cid,display_name,domicile) RETURNING id INTO bid;
 INSERT INTO audit_logs(id,restaurant_id,actor,action,object_id) VALUES(gen_random_uuid()::text,rid,p.id,'home.enroll',bid);
 RETURN bid;
END $$;
REVOKE ALL ON FUNCTION app.home_enroll(text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.home_enroll(text,text,text) TO atacuisine_app;

-- Les règles sont évaluées en heure locale et recontrôlées sous verrou lors de l’écriture.
CREATE FUNCTION app.home_worker_eligible(rid text,wid text,sid text,start_at timestamptz,end_at timestamptz,ignore_visit text DEFAULT '') RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE zone text; travel integer; ls timestamp; le timestamp; cap integer; used numeric;
BEGIN
 SELECT coalesce(s.timezone,'Europe/Madrid'),coalesce(s.travel_minutes,30) INTO zone,travel FROM restaurants r LEFT JOIN home_settings s ON s.restaurant_id=r.id WHERE r.id=rid;
 ls:=start_at AT TIME ZONE zone; le:=end_at AT TIME ZONE zone;
 SELECT w.max_weekly_minutes INTO cap FROM home_workers w JOIN profiles p ON p.id=w.profile_id
 WHERE w.id=wid AND w.restaurant_id=rid AND w.active AND p.status='active'
 AND EXISTS(SELECT 1 FROM memberships m WHERE m.profile_id=p.id AND m.restaurant_id=rid)
 AND EXISTS(SELECT 1 FROM home_services s WHERE s.id=sid AND s.restaurant_id=rid AND s.active AND w.skills @> s.required_skills AND (NOT s.compliance_required OR s.compliance_verified_at IS NOT NULL));
 IF NOT FOUND OR start_at IS NULL OR end_at IS NULL OR end_at<=start_at OR le::date<>ls::date THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM home_worker_availability a WHERE a.restaurant_id=rid AND a.worker_id=wid AND a.available AND a.starts_at<=start_at AND a.ends_at>=end_at)
 AND NOT EXISTS(SELECT 1 FROM home_weekly_availability a WHERE a.restaurant_id=rid AND a.worker_id=wid AND a.weekday=extract(isodow FROM ls)::int-1 AND a.starts_local<=ls::time AND a.ends_local>=le::time) THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM home_worker_availability a WHERE a.restaurant_id=rid AND a.worker_id=wid AND NOT a.available AND a.starts_at<end_at AND start_at<a.ends_at)
 OR EXISTS(SELECT 1 FROM home_absences a WHERE a.restaurant_id=rid AND a.worker_id=wid AND a.status='approved' AND a.starts_at<end_at AND start_at<a.ends_at)
 OR EXISTS(SELECT 1 FROM home_visits v WHERE v.restaurant_id=rid AND v.worker_id=wid AND v.id<>ignore_visit AND v.status NOT IN ('cancelled','completed') AND v.starts_at<end_at+make_interval(mins=>travel) AND start_at<v.ends_at+make_interval(mins=>travel)) THEN RETURN false; END IF;
 SELECT coalesce(sum(extract(epoch FROM(v.ends_at-v.starts_at))/60),0) INTO used FROM home_visits v WHERE v.restaurant_id=rid AND v.worker_id=wid AND v.id<>ignore_visit AND v.status<>'cancelled' AND (v.starts_at AT TIME ZONE zone)>=date_trunc('week',ls) AND (v.starts_at AT TIME ZONE zone)<date_trunc('week',ls)+interval '7 days';
 RETURN used+extract(epoch FROM(end_at-start_at))/60<=cap;
END $$;
REVOKE ALL ON FUNCTION app.home_worker_eligible(text,text,text,timestamptz,timestamptz,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.home_worker_eligible(text,text,text,timestamptz,timestamptz,text) TO atacuisine_app;
CREATE FUNCTION app.home_assignment_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF NEW.worker_id IS NOT NULL AND NEW.service_id IS NOT NULL AND NEW.status IN ('requested','confirmed') AND (TG_OP='INSERT' OR NEW.worker_id IS DISTINCT FROM OLD.worker_id OR NEW.starts_at IS DISTINCT FROM OLD.starts_at OR NEW.ends_at IS DISTINCT FROM OLD.ends_at OR (OLD.status='requested' AND NEW.status='confirmed')) THEN
 PERFORM pg_advisory_xact_lock(hashtext(NEW.restaurant_id||':'||NEW.worker_id));
 IF NOT app.home_worker_eligible(NEW.restaurant_id,NEW.worker_id,NEW.service_id,NEW.starts_at,NEW.ends_at,NEW.id) THEN RAISE EXCEPTION 'Intervenant indisponible, non qualifié ou capacité dépassée.'; END IF;
 END IF; RETURN NEW;
END $$;
CREATE TRIGGER home_assignment_guard BEFORE INSERT OR UPDATE ON home_visits FOR EACH ROW EXECUTE FUNCTION app.home_assignment_guard();
CREATE FUNCTION app.home_candidates(rid text,bid text,sid text,start_at timestamptz,end_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE result jsonb; pref text; lang text; area text; blat double precision; blng double precision; zone text;
BEGIN
 IF current_setting('app.public',true)='true' OR NOT EXISTS(SELECT 1 FROM profiles WHERE id=app.user_id() AND status='active') OR app.home_catalog(rid) IS NULL OR NOT app.home_can_view_beneficiary(bid,rid) THEN RAISE EXCEPTION 'Bénéficiaire inaccessible.'; END IF;
 SELECT preferred_worker_id,language,service_area,latitude,longitude INTO pref,lang,area,blat,blng FROM home_beneficiaries WHERE id=bid AND restaurant_id=rid AND archived_at IS NULL;
 SELECT coalesce(jsonb_agg(x ORDER BY score DESC,id),'[]'::jsonb) INTO result FROM (
 SELECT w.id, CASE WHEN app.home_staff(rid) THEN p.name ELSE 'Intervenant disponible' END AS name,
 (CASE WHEN w.id=pref THEN 50 ELSE 0 END + CASE WHEN lang=ANY(w.languages) THEN 20 ELSE 0 END + CASE WHEN EXISTS(SELECT 1 FROM home_visits v WHERE v.restaurant_id=rid AND v.worker_id=w.id AND v.beneficiary_id=bid AND v.status='completed') THEN 30 ELSE 0 END
 + round(20*(1-least(1,coalesce((SELECT sum(extract(epoch FROM(v.ends_at-v.starts_at))/60) FROM home_visits v WHERE v.restaurant_id=rid AND v.worker_id=w.id AND v.status<>'cancelled' AND v.starts_at>=date_trunc('week',start_at) AND v.starts_at<date_trunc('week',start_at)+interval '7 days'),0)/greatest(1,w.max_weekly_minutes))))::int
 - CASE WHEN blat IS NOT NULL AND blng IS NOT NULL AND w.latitude IS NOT NULL AND w.longitude IS NOT NULL THEN least(20,round(6371*acos(least(1.0,greatest(-1.0,sin(radians(blat))*sin(radians(w.latitude))+cos(radians(blat))*cos(radians(w.latitude))*cos(radians(w.longitude-blng))))))::int) ELSE 0 END) AS score,
 jsonb_build_object('preference',w.id=pref,'language',lang=ANY(w.languages),'continuity',EXISTS(SELECT 1 FROM home_visits v WHERE v.restaurant_id=rid AND v.worker_id=w.id AND v.beneficiary_id=bid AND v.status='completed')) AS reasons
 FROM home_workers w JOIN profiles p ON p.id=w.profile_id WHERE w.restaurant_id=rid AND (coalesce(area,'')='' OR w.service_area='' OR lower(trim(w.service_area))=lower(trim(area))) AND app.home_worker_eligible(rid,w.id,sid,start_at,end_at)) x;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION app.home_candidates(text,text,text,timestamptz,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.home_candidates(text,text,text,timestamptz,timestamptz) TO atacuisine_app;

CREATE FUNCTION app.home_portal_action(rid text,payload jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE action text:=payload->>'action'; vid text:=payload->>'visitId'; wid text; changed text; v home_visits%ROWTYPE; cfg home_settings%ROWTYPE; t timestamptz;
BEGIN
 IF current_setting('app.public',true)='true' OR app.home_catalog(rid) IS NULL OR NOT EXISTS(SELECT 1 FROM profiles WHERE id=app.user_id() AND status='active') THEN RAISE EXCEPTION 'Connexion requise.'; END IF;
 IF action='absence' THEN
 SELECT id INTO wid FROM home_workers WHERE restaurant_id=rid AND app.home_own_worker(id,rid);
 IF wid IS NULL OR (payload->>'endsAt')::timestamptz<=(payload->>'startsAt')::timestamptz THEN RAISE EXCEPTION 'Absence invalide.'; END IF;
 INSERT INTO home_absences(restaurant_id,worker_id,starts_at,ends_at,kind,note) VALUES(rid,wid,(payload->>'startsAt')::timestamptz,(payload->>'endsAt')::timestamptz,payload->>'kind',coalesce(payload->>'note','')) RETURNING id INTO changed;
 ELSE
 SELECT * INTO v FROM home_visits WHERE id=vid AND restaurant_id=rid FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Intervention inaccessible.'; END IF;
 IF action IN ('cancel','reschedule','review') THEN
 IF NOT app.home_visit_customer(v.id,rid) THEN RAISE EXCEPTION 'Accès client refusé.'; END IF;
 SELECT * INTO cfg FROM home_settings WHERE restaurant_id=rid;
 IF action='review' THEN
 IF v.status<>'completed' THEN RAISE EXCEPTION 'Visite non terminée.'; END IF;
 INSERT INTO home_reviews(restaurant_id,visit_id,actor,stars,body) VALUES(rid,v.id,app.user_id(),(payload->>'stars')::int,coalesce(payload->>'body','')) RETURNING id INTO changed;
 ELSE
 IF v.status NOT IN ('requested','confirmed') OR v.starts_at<now()+make_interval(hours=>coalesce(cfg.cancellation_hours,48)) THEN RAISE EXCEPTION 'Délai de modification dépassé : contactez l’agence.'; END IF;
 IF action='cancel' THEN UPDATE home_visits SET status='cancelled' WHERE id=v.id;
 ELSE
 t:=(payload->>'startsAt')::timestamptz;
 IF t<now()+make_interval(hours=>coalesce(cfg.notice_hours,24)) THEN RAISE EXCEPTION 'Préavis insuffisant.'; END IF;
 -- Une nouvelle affectation est nécessaire ; le prix et la durée restent figés.
 UPDATE home_visits SET starts_at=t,ends_at=t+(v.ends_at-v.starts_at),worker_id=NULL,status='requested',progress='scheduled' WHERE id=v.id;
 END IF; changed:=v.id;
 END IF;
 ELSIF action IN ('progress','incident','duration') THEN
 IF NOT app.home_own_worker(v.worker_id,rid) OR v.status NOT IN ('confirmed','in_progress') THEN RAISE EXCEPTION 'Accès intervenant refusé.'; END IF;
 IF action='duration' THEN
 IF v.status<>'in_progress' OR app.home_capability(rid,'reports') THEN RAISE EXCEPTION 'Durée seule indisponible.'; END IF;
 UPDATE home_visits SET declared_minutes=(payload->>'minutes')::integer WHERE id=v.id;changed:=v.id;
 ELSIF action='progress' THEN
 IF (payload->>'progress'='en_route' AND v.progress='scheduled') OR (payload->>'progress'='arrived' AND v.progress='en_route') THEN
 UPDATE home_visits SET progress=payload->>'progress' WHERE id=v.id; changed:=v.id;
 ELSE RAISE EXCEPTION 'Étape impossible.'; END IF;
 ELSE
 INSERT INTO home_reports(restaurant_id,visit_id,worker_id,kind,body,visible_to_customer) VALUES(rid,v.id,v.worker_id,payload->>'kind',payload->>'body',CASE WHEN payload->>'kind'='report' THEN coalesce((payload->>'visible')::boolean,false) ELSE false END) RETURNING id INTO changed;
 INSERT INTO notifications(id,restaurant_id,message) VALUES(gen_random_uuid()::text,rid,'Nouveau compte rendu ou incident à examiner.');
 END IF;
 ELSE RAISE EXCEPTION 'Action inconnue.'; END IF;
 END IF;
 INSERT INTO audit_logs(id,restaurant_id,actor,action,object_id) VALUES(gen_random_uuid()::text,rid,app.user_id(),'home.'||action,changed);
 RETURN jsonb_build_object('id',changed);
END $$;
REVOKE ALL ON FUNCTION app.home_portal_action(text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.home_portal_action(text,jsonb) TO atacuisine_app;
INSERT INTO schema_versions(version) VALUES(192) ON CONFLICT DO NOTHING;
CREATE FUNCTION app.home_quote_context(rid text,sid text) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE cat jsonb; s jsonb;
BEGIN
 cat:=app.home_catalog(rid);
 IF cat IS NULL OR current_setting('app.public',true)='true' OR NOT EXISTS(SELECT 1 FROM profiles WHERE id=app.user_id() AND status='active') THEN RAISE EXCEPTION 'Accès refusé.'; END IF;
 SELECT value INTO s FROM jsonb_array_elements(cat->'services') WHERE value->>'id'=sid;
 IF s IS NULL THEN RAISE EXCEPTION 'Prestation indisponible.'; END IF;
 RETURN jsonb_build_object('settings',cat->'settings','service',s,'rules',coalesce((SELECT jsonb_agg(to_jsonb(r)) FROM home_pricing_rules r WHERE r.restaurant_id=rid AND active),'[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION app.home_quote_context(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.home_quote_context(text,text) TO atacuisine_app;
ALTER TABLE home_visits ADD COLUMN request_key text, ADD COLUMN requested_by text REFERENCES profiles(id);
CREATE UNIQUE INDEX home_request_key ON home_visits(restaurant_id,requested_by,request_key) WHERE request_key IS NOT NULL;
CREATE FUNCTION app.home_book(rid text,p jsonb) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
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
 RETURN vid;
END $$;
REVOKE ALL ON FUNCTION app.home_book(text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.home_book(text,jsonb) TO atacuisine_app;
