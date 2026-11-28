-- 013_cyber_incidents_saved.sql
-- Separate table for analyst-saved cyber incidents (bookmarking & follow-up queue)

CREATE TABLE IF NOT EXISTS saved_cyber_incidents (
  id TEXT PRIMARY KEY,
  owner_oid TEXT NOT NULL,
  incident_id TEXT NOT NULL REFERENCES cyber_incidents(id) ON DELETE CASCADE,
  notes TEXT NOT NULL DEFAULT '',
  saved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(owner_oid, incident_id)
);

CREATE INDEX IF NOT EXISTS idx_saved_cyber_incidents_owner
  ON saved_cyber_incidents(owner_oid, saved_at DESC);

CREATE INDEX IF NOT EXISTS idx_saved_cyber_incidents_inc
  ON saved_cyber_incidents(incident_id);
