-- 036_contextual_ask_threads.sql
-- Persistent conversation threads for the floating MeshDefend AI Pet (scoped per entity + user).

CREATE TABLE IF NOT EXISTS contextual_ask_threads (
  scope TEXT NOT NULL CHECK (scope IN ('rfp', 'incident')),
  entity_id TEXT NOT NULL,
  owner_oid TEXT NOT NULL,
  messages_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (scope, entity_id, owner_oid)
);

CREATE INDEX IF NOT EXISTS idx_contextual_ask_threads_updated
  ON contextual_ask_threads (owner_oid, updated_at DESC);
