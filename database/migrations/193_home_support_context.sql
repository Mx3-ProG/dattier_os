ALTER TABLE customer_support_cases ADD COLUMN home_beneficiary_id text,
 ADD CONSTRAINT support_home_beneficiary FOREIGN KEY(home_beneficiary_id,restaurant_id) REFERENCES home_beneficiaries(id,restaurant_id),
 ADD CONSTRAINT support_case_tenant UNIQUE(id,restaurant_id);
CREATE TABLE home_support_messages (
 id text PRIMARY KEY DEFAULT gen_random_uuid()::text,restaurant_id text NOT NULL REFERENCES restaurants(id),case_id text NOT NULL,author_id text NOT NULL REFERENCES profiles(id),
 body text NOT NULL CHECK(length(trim(body)) BETWEEN 1 AND 2000),created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(case_id,restaurant_id) REFERENCES customer_support_cases(id,restaurant_id)
);
CREATE INDEX home_support_messages_tenant ON home_support_messages(restaurant_id,case_id,created_at);
ALTER TABLE home_support_messages ENABLE ROW LEVEL SECURITY;
CREATE FUNCTION app.home_can_view_support(cid text,rid text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT current_setting('app.restaurant_id',true)=rid AND current_setting('app.public',true) IS DISTINCT FROM 'true' AND EXISTS(SELECT 1 FROM profiles p WHERE p.id=app.user_id() AND p.status='active') AND EXISTS(
 SELECT 1 FROM customer_support_cases c WHERE c.id=cid AND c.restaurant_id=rid AND (
 app.home_staff(rid) OR (c.home_beneficiary_id IS NULL AND c.created_by=app.user_id()) OR (c.home_beneficiary_id IS NOT NULL AND app.home_can_view_beneficiary(c.home_beneficiary_id,rid))
 OR EXISTS(SELECT 1 FROM customers customer JOIN organization_customers oc ON oc.id=customer.account_id WHERE customer.id=c.customer_id AND customer.restaurant_id=rid AND oc.subject=app.user_id())))
$$;
REVOKE ALL ON FUNCTION app.home_can_view_support(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.home_can_view_support(text,text) TO atacuisine_app;
CREATE POLICY support_read ON home_support_messages FOR SELECT TO atacuisine_app USING(app.home_can_view_support(case_id,restaurant_id));
GRANT SELECT ON home_support_messages TO atacuisine_app;
CREATE FUNCTION app.home_customer_support_state(rid text) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',c.id,'subject',c.subject,'description',c.description,'status',c.status,'resolution',c.resolution,'created_at',c.created_at)),'[]'::jsonb) FROM customer_support_cases c WHERE c.restaurant_id=rid AND app.home_can_view_support(c.id,rid)
$$;
CREATE FUNCTION app.home_support_reply(rid text,cid text,text_body text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE message_id text;
BEGIN
 IF app.home_can_view_support(cid,rid) IS NOT TRUE THEN RAISE EXCEPTION 'Dossier de support inaccessible.'; END IF;
 PERFORM 1 FROM customer_support_cases WHERE id=cid AND restaurant_id=rid AND status<>'closed' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Dossier déjà clôturé.'; END IF;
 INSERT INTO home_support_messages(restaurant_id,case_id,author_id,body) VALUES(rid,cid,app.user_id(),text_body) RETURNING id INTO message_id;
 INSERT INTO customer_support_events(id,restaurant_id,case_id,kind,detail,actor_id) VALUES(gen_random_uuid()::text,rid,cid,'note',text_body,app.user_id());
 UPDATE customer_support_cases SET updated_at=now() WHERE id=cid;
 INSERT INTO notifications(id,restaurant_id,message) VALUES(gen_random_uuid()::text,rid,'Nouvelle réponse dans le support Home Assistance.');
 RETURN message_id;
END $$;
REVOKE ALL ON FUNCTION app.home_customer_support_state(text),app.home_support_reply(text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.home_customer_support_state(text),app.home_support_reply(text,text,text) TO atacuisine_app;
-- Rattache explicitement les nouvelles demandes au bénéficiaire, pas seulement au payeur.
CREATE FUNCTION app.home_support_beneficiary() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$ BEGIN
 IF NEW.home_beneficiary_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM home_beneficiaries b WHERE b.id=NEW.home_beneficiary_id AND b.restaurant_id=NEW.restaurant_id AND b.customer_id=NEW.customer_id) THEN RAISE EXCEPTION 'Bénéficiaire du support incohérent.'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER home_support_beneficiary BEFORE INSERT OR UPDATE ON customer_support_cases FOR EACH ROW EXECUTE FUNCTION app.home_support_beneficiary();
INSERT INTO schema_versions(version) VALUES(197) ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION app.home_customer_context_action(rid text,p jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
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
 INSERT INTO customer_support_cases(id,restaurant_id,customer_id,category,subject,description,created_by,home_visit_id,home_beneficiary_id)
 VALUES(gen_random_uuid()::text,rid,cid,'question',CASE WHEN a='deletionRequest' THEN 'Demande de suppression des données' ELSE left(p->>'subject',180) END,CASE WHEN a='deletionRequest' THEN 'Demande de suppression du dossier bénéficiaire. Vérifier les éléments à conserver avant traitement.' ELSE p->>'body' END,app.user_id(),NULL,bid) RETURNING id INTO created;
 INSERT INTO notifications(id,restaurant_id,message) VALUES(gen_random_uuid()::text,rid,CASE WHEN a='deletionRequest' THEN 'Nouvelle demande de suppression de données à traiter.' ELSE 'Nouvelle demande de support Home Assistance.' END);
 ELSE RAISE EXCEPTION 'Action inconnue.'; END IF;
 INSERT INTO audit_logs(id,restaurant_id,actor,action,object_id) VALUES(gen_random_uuid()::text,rid,app.user_id(),'home.'||a,created);
 RETURN jsonb_build_object('id',created);
END $$;
CREATE FUNCTION app.home_support_resolve(rid text,cid text,next_status text,body text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF app.home_staff(rid) IS NOT TRUE OR next_status NOT IN ('open','in_progress','resolved','closed') OR (next_status IN ('resolved','closed') AND length(trim(coalesce(body,'')))=0) THEN RAISE EXCEPTION 'Mise à jour du support refusée.'; END IF;
 UPDATE customer_support_cases c SET status=next_status,resolution=body,updated_at=now() WHERE c.id=cid AND c.restaurant_id=rid AND (c.home_beneficiary_id IS NOT NULL OR EXISTS(SELECT 1 FROM home_beneficiaries b WHERE b.restaurant_id=rid AND b.customer_id=c.customer_id));
 IF NOT FOUND THEN RAISE EXCEPTION 'Dossier de support inaccessible.'; END IF;
 INSERT INTO customer_support_events(id,restaurant_id,case_id,kind,detail,actor_id) VALUES(gen_random_uuid()::text,rid,cid,'status',next_status||' : '||left(body,4000),app.user_id());
 RETURN cid;
END $$;
REVOKE ALL ON FUNCTION app.home_support_resolve(text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.home_support_resolve(text,text,text,text) TO atacuisine_app;
