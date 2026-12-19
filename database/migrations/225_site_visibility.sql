ALTER TABLE restaurant_cms ADD COLUMN IF NOT EXISTS visibility text NOT NULL DEFAULT 'online'
  CHECK (visibility IN ('online','offline','archived'));
INSERT INTO schema_versions(version) VALUES(225) ON CONFLICT DO NOTHING;
