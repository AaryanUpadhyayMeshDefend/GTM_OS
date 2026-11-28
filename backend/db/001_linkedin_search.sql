CREATE TABLE IF NOT EXISTS linkedin_search_sessions (
  id uuid PRIMARY KEY,
  owner_oid text NOT NULL,
  fingerprint text NOT NULL,
  criteria jsonb NOT NULL,
  posts jsonb NOT NULL DEFAULT '[]'::jsonb,
  next_page integer NOT NULL DEFAULT 1,
  exhausted boolean NOT NULL DEFAULT false,
  active_run_id text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS linkedin_search_runs (
  actor_run_id text PRIMARY KEY,
  session_id uuid NOT NULL REFERENCES linkedin_search_sessions(id) ON DELETE CASCADE,
  page_number integer NOT NULL,
  requested_count integer NOT NULL,
  status text NOT NULL DEFAULT 'READY',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS linkedin_search_sessions_owner_updated_idx
  ON linkedin_search_sessions(owner_oid, updated_at DESC);
CREATE INDEX IF NOT EXISTS linkedin_search_runs_session_created_idx
  ON linkedin_search_runs(session_id, created_at DESC);
