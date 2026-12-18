-- Only a digest of a signed identity cookie is stored.
CREATE FUNCTION app.identity_session(op text, digest text, deadline timestamptz) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE pid text := app.user_id();
BEGIN
 IF pid IS NULL OR digest IS NULL OR digest !~ '^[0-9a-f]{64}$' THEN RETURN false; END IF;
 IF op='close' THEN
   DELETE FROM sessions WHERE profile_id=pid AND token=digest;
   RETURN true;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM profiles WHERE id=pid AND status='active') THEN RETURN false; END IF;
 IF op='open' THEN
   DELETE FROM sessions WHERE profile_id=pid AND expires_at<=now();
   INSERT INTO sessions(token,profile_id,expires_at) VALUES(digest,pid,least(deadline,now()+interval '24 hours'));
 END IF;
 RETURN EXISTS(SELECT 1 FROM sessions WHERE profile_id=pid AND token=digest AND expires_at>now());
END $$;

CREATE FUNCTION app.admin_session_dates() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 PERFORM app.require_platform_admin();
 RETURN coalesce((SELECT jsonb_object_agg(profile_id,dates) FROM (
   SELECT profile_id,jsonb_agg(expires_at ORDER BY expires_at DESC) dates
   FROM sessions WHERE expires_at>now() GROUP BY profile_id
 ) s),'{}'::jsonb);
END $$;

CREATE FUNCTION app.admin_account_change(pid text, oid text, operation text, label text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE actor_id text := app.require_platform_admin();
BEGIN
 PERFORM 1 FROM profiles WHERE id=pid AND status='active' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Compte inactif ou inconnu.'; END IF;
 IF oid IS NOT NULL THEN
   PERFORM 1 FROM organization_memberships m JOIN organizations o ON o.id=m.organization_id
   WHERE m.organization_id=oid AND m.profile_id=pid AND m.role IN ('OWNER','ADMIN') AND o.status='active' FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'Organisation non administrée par ce compte.'; END IF;
 END IF;
 IF operation='rename' AND oid IS NOT NULL AND length(trim(label)) BETWEEN 2 AND 150 THEN
   UPDATE organizations SET name=trim(label) WHERE id=oid;
 ELSIF operation IS DISTINCT FROM 'provision' THEN RAISE EXCEPTION 'Action invalide.';
 END IF;
 INSERT INTO admin_grant_journal(actor,organization_id,action,target) VALUES(actor_id,oid,operation,pid || ' · ' || label);
END $$;
REVOKE ALL ON FUNCTION app.identity_session(text,text,timestamptz),app.admin_session_dates(),app.admin_account_change(text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.identity_session(text,text,timestamptz),app.admin_session_dates(),app.admin_account_change(text,text,text,text) TO atacuisine_app;
INSERT INTO schema_versions(version) VALUES(224) ON CONFLICT DO NOTHING;
