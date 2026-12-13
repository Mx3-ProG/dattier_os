-- Migration 220 : mode maintenance de toute la plateforme.
-- * Une seule ligne d'état : ouvert, lecture seule (pages visibles, écritures refusées) ou fermé.
-- * Lu par le proxy à chaque requête (cache de quelques secondes) via app.maintenance_state().
-- * Seul un Super Admin le change, via app.set_maintenance() ; chaque changement est journalisé.
-- * La table n'est accessible qu'au travers de ces deux fonctions.
-- Idempotente : peut être rejouée sur une base qui l'a déjà reçue.

CREATE TABLE IF NOT EXISTS app.platform_maintenance(
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  mode text NOT NULL DEFAULT 'open' CHECK (mode IN ('open','read_only','closed')),
  message text CHECK (message IS NULL OR length(message) <= 500),
  announcement text CHECK (announcement IS NULL OR length(announcement) <= 300),
  planned_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text
);
INSERT INTO app.platform_maintenance(id) VALUES(true) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS app.platform_maintenance_journal(
  id bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  actor text,
  mode text NOT NULL,
  message text,
  announcement text,
  planned_at timestamptz
);
ALTER TABLE app.platform_maintenance ENABLE ROW LEVEL SECURITY;
ALTER TABLE app.platform_maintenance_journal ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON app.platform_maintenance, app.platform_maintenance_journal FROM PUBLIC;

CREATE OR REPLACE FUNCTION app.maintenance_state()
RETURNS TABLE(mode text, message text, announcement text, planned_at timestamptz, updated_at timestamptz, updated_by text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public,pg_temp AS $$
  SELECT m.mode, m.message, m.announcement, m.planned_at, m.updated_at, m.updated_by
  FROM app.platform_maintenance m WHERE m.id
$$;

CREATE OR REPLACE FUNCTION app.set_maintenance(pmode text, pmessage text, pannouncement text, pplanned timestamptz)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
  IF NOT coalesce(app.is_platform_admin(app.user_id()), false) THEN
    RAISE EXCEPTION 'Accès refusé : Super Admin requis pour la maintenance.';
  END IF;
  IF pmode IS NULL OR pmode NOT IN ('open','read_only','closed') THEN
    RAISE EXCEPTION 'Mode de maintenance inconnu.';
  END IF;
  UPDATE app.platform_maintenance SET
    mode = pmode,
    message = nullif(btrim(pmessage), ''),
    announcement = nullif(btrim(pannouncement), ''),
    planned_at = pplanned,
    updated_at = now(),
    updated_by = app.user_id()
  WHERE id;
  INSERT INTO app.platform_maintenance_journal(actor, mode, message, announcement, planned_at)
  VALUES (app.user_id(), pmode, nullif(btrim(pmessage), ''), nullif(btrim(pannouncement), ''), pplanned);
END $$;

REVOKE ALL ON FUNCTION app.maintenance_state() FROM PUBLIC;
REVOKE ALL ON FUNCTION app.set_maintenance(text, text, text, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.maintenance_state() TO atacuisine_app;
GRANT EXECUTE ON FUNCTION app.set_maintenance(text, text, text, timestamptz) TO atacuisine_app;

INSERT INTO schema_versions(version) VALUES(220) ON CONFLICT DO NOTHING;
