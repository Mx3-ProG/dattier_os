-- Default trial: seven days without a card. Preserve existing assigned deadlines.
-- Administrators using the database owner role may grant a custom deadline.
-- No additional table privileges are granted to the application role.
ALTER TABLE app.organization_plans DROP CONSTRAINT IF EXISTS organization_trial_dates;
ALTER TABLE app.organization_plans ADD CONSTRAINT organization_trial_dates CHECK (
  (trial_started_at IS NULL AND trial_ends_at IS NULL)
  OR (trial_started_at IS NOT NULL AND trial_ends_at IS NOT NULL AND trial_ends_at > trial_started_at)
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
    SET trial_started_at=now(),trial_ends_at=now()+interval '7 days'
    WHERE organization_id=oid AND plan=0 AND trial_started_at IS NULL
    RETURNING trial_ends_at INTO trial_end;
  IF trial_end IS NULL THEN RAISE EXCEPTION 'Essai indisponible.'; END IF;
  RETURN trial_end;
END $$;
REVOKE ALL ON FUNCTION app.start_organization_trial(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.start_organization_trial(text) TO atacuisine_app;


INSERT INTO schema_versions(version) VALUES(195) ON CONFLICT DO NOTHING;
