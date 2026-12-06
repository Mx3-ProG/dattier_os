CREATE TABLE home_relative_invitations (
 id text PRIMARY KEY DEFAULT gen_random_uuid()::text,restaurant_id text NOT NULL REFERENCES restaurants(id),beneficiary_id text NOT NULL,email text NOT NULL,
 token_hash text NOT NULL UNIQUE,created_by text NOT NULL REFERENCES profiles(id),created_at timestamptz NOT NULL DEFAULT now(),expires_at timestamptz NOT NULL DEFAULT now()+interval '7 days',accepted_at timestamptz,
 FOREIGN KEY(beneficiary_id,restaurant_id) REFERENCES home_beneficiaries(id,restaurant_id)
);
CREATE INDEX home_relative_invitations_tenant ON home_relative_invitations(restaurant_id,beneficiary_id);
ALTER TABLE home_relative_invitations ENABLE ROW LEVEL SECURITY;
CREATE POLICY manager ON home_relative_invitations TO atacuisine_app USING(app.home_staff(restaurant_id)) WITH CHECK(app.home_staff(restaurant_id) AND app.home_capability(restaurant_id,'relatives'));
GRANT SELECT,INSERT ON home_relative_invitations TO atacuisine_app;
CREATE FUNCTION app.home_accept_invitation(rid text,hash text) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE invite home_relative_invitations%ROWTYPE; pid text; granted text;
BEGIN
 IF current_setting('app.public',true)='true' OR app.home_catalog(rid) IS NULL OR NOT app.home_capability(rid,'relatives') THEN RAISE EXCEPTION 'Invitation indisponible.'; END IF;
 SELECT * INTO invite FROM home_relative_invitations WHERE restaurant_id=rid AND token_hash=hash AND expires_at>now() FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Invitation invalide ou expirée.'; END IF;
 SELECT id INTO pid FROM profiles WHERE id=app.user_id() AND status='active' AND lower(email)=lower(invite.email);
 IF pid IS NULL THEN RAISE EXCEPTION 'Connectez-vous avec l’adresse invitée.'; END IF;
 IF invite.accepted_at IS NOT NULL THEN RAISE EXCEPTION 'Invitation déjà utilisée.'; END IF;
 INSERT INTO home_relative_grants(restaurant_id,beneficiary_id,profile_id,granted_by) VALUES(rid,invite.beneficiary_id,pid,invite.created_by)
 ON CONFLICT(beneficiary_id,profile_id) WHERE revoked_at IS NULL DO UPDATE SET profile_id=excluded.profile_id RETURNING id INTO granted;
 UPDATE home_relative_invitations SET accepted_at=now() WHERE id=invite.id;
 INSERT INTO audit_logs(id,restaurant_id,actor,action,object_id) VALUES(gen_random_uuid()::text,rid,pid,'home.invitation-accepted',granted);
 RETURN granted;
END $$;
REVOKE ALL ON FUNCTION app.home_accept_invitation(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.home_accept_invitation(text,text) TO atacuisine_app;
INSERT INTO schema_versions(version) VALUES(195) ON CONFLICT DO NOTHING;
