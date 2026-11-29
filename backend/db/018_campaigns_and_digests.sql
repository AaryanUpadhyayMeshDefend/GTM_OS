-- 018_campaigns_and_digests.sql
-- Cross-module Team Collections / Campaign Boards & User Notification Preferences.

CREATE TABLE IF NOT EXISTS team_collections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  owner_oid TEXT NOT NULL,
  visibility TEXT NOT NULL DEFAULT 'team' CHECK (visibility IN ('team', 'private')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_team_collections_vis
  ON team_collections (visibility, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS team_collection_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  collection_id UUID NOT NULL REFERENCES team_collections(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  title_snapshot TEXT NOT NULL DEFAULT '',
  subtitle_snapshot TEXT NOT NULL DEFAULT '',
  added_by_oid TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  added_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_team_collection_items_unique
  ON team_collection_items (collection_id, entity_type, entity_id);

CREATE TABLE IF NOT EXISTS user_notification_prefs (
  owner_oid TEXT PRIMARY KEY,
  morning_digest_enabled BOOLEAN NOT NULL DEFAULT true,
  digest_email BOOLEAN NOT NULL DEFAULT false,
  mention_realtime BOOLEAN NOT NULL DEFAULT true,
  follow_up_reminders BOOLEAN NOT NULL DEFAULT true,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
