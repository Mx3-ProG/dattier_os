-- Thirty days without a card. Extend running trials only; never reopen expired trials.
-- Idempotent: the shared demo database may replay it.
ALTER TABLE app.organization_plans DROP CONSTRAINT IF EXISTS organization_trial_dates;

UPDATE app.organization_plans
  SET trial_ends_at=trial_started_at+interval '30 days'
  WHERE plan=0 AND cancelled_at IS NULL AND trial_started_at IS NOT NULL
    AND trial_ends_at>now() AND trial_ends_at<trial_started_at+interval '30 days';

ALTER TABLE app.organization_plans
  ADD CONSTRAINT organization_trial_dates CHECK (
    (trial_started_at IS NULL AND trial_ends_at IS NULL)
    OR (trial_started_at IS NOT NULL AND trial_ends_at IN (
      trial_started_at + interval '3 days', trial_started_at + interval '7 days', trial_started_at + interval '30 days'))
  );

CREATE OR REPLACE FUNCTION app.start_organization_trial(oid text) RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE owner_id text := app.user_id(); trial_end timestamptz;
BEGIN
  IF owner_id IS NULL OR NOT app.org_admin(oid) THEN
    RAISE EXCEPTION 'Essai non autorisé.';
  END IF;
  -- A second organization cannot restart the same person's trial.
  PERFORM 1 FROM profiles WHERE id=owner_id FOR UPDATE;
  IF EXISTS (
    SELECT 1 FROM organization_memberships m
    JOIN app.organization_plans p ON p.organization_id=m.organization_id
    WHERE m.profile_id=owner_id AND p.trial_started_at IS NOT NULL
  ) THEN RAISE EXCEPTION 'Essai déjà utilisé.'; END IF;
  UPDATE app.organization_plans
    SET trial_started_at=now(),trial_ends_at=now()+interval '30 days'
    WHERE organization_id=oid AND plan=0 AND trial_started_at IS NULL
    RETURNING trial_ends_at INTO trial_end;
  IF trial_end IS NULL THEN RAISE EXCEPTION 'Essai indisponible.'; END IF;
  RETURN trial_end;
END $$;
REVOKE ALL ON FUNCTION app.start_organization_trial(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.start_organization_trial(text) TO atacuisine_app;

CREATE OR REPLACE FUNCTION app.cancel_organization_subscription(oid text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM organization_memberships
    WHERE organization_id=oid AND profile_id=app.user_id() AND role='OWNER'
  ) THEN RAISE EXCEPTION 'Résiliation non autorisée.'; END IF;
  -- Preserve the original deadline; cancellation closes access now.
  UPDATE app.organization_plans
    SET plan=0,cancelled_at=now()
    WHERE organization_id=oid AND (plan>0 OR (trial_ends_at>now() AND cancelled_at IS NULL));
END $$;
REVOKE ALL ON FUNCTION app.cancel_organization_subscription(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.cancel_organization_subscription(text) TO atacuisine_app;

INSERT INTO schema_versions(version) VALUES(185) ON CONFLICT DO NOTHING;

-- The free trial never requires a payment method.
CREATE OR REPLACE FUNCTION app.restaurant_card_required(rid text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$ SELECT false $$;

-- Platform membership must never bypass profile suspension.
CREATE OR REPLACE FUNCTION app.is_platform_admin(pid text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
SELECT EXISTS(SELECT 1 FROM profiles p WHERE p.id=pid AND p.status='active' AND (
  EXISTS(SELECT 1 FROM platform_admins a WHERE a.profile_id=p.id)
  OR p.role='SUPER_ADMIN' OR lower(trim(p.email)) IN ('mat75.deff@gmail.com','mat75.def@gmail.com')
)) $$;

-- Private tenant rows require an active plan or trial; public storefronts remain accessible.
CREATE OR REPLACE FUNCTION app.has_restaurant(rid text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
SELECT EXISTS(
  SELECT 1 FROM restaurants r JOIN organizations o ON o.id=r.organization_id
  WHERE r.id=rid AND r.archived_at IS NULL AND o.status='active'
  AND (
    (current_setting('app.public',true)='true' AND current_setting('app.restaurant_id',true)=rid)
    OR (coalesce(app.current_organization_plan(r.organization_id),0)>=39 AND (
    EXISTS(SELECT 1 FROM memberships m JOIN profiles p ON p.id=m.profile_id WHERE m.restaurant_id=rid AND m.profile_id=app.user_id() AND p.status='active')
    OR app.org_admin(r.organization_id)
    OR EXISTS(SELECT 1 FROM support_grants g JOIN platform_admins a ON a.profile_id=g.profile_id JOIN profiles p ON p.id=a.profile_id WHERE g.profile_id=app.user_id() AND p.status='active' AND g.restaurant_id=rid AND g.expires_at>now() AND g.revoked_at IS NULL)
    ))
    OR app.is_platform_admin(app.user_id())
  )
) $$;

