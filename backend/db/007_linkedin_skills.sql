CREATE TABLE IF NOT EXISTS linkedin_skill_sessions (
 id uuid PRIMARY KEY, owner_oid text NOT NULL, skill text NOT NULL, title text NOT NULL,
 messages jsonb NOT NULL DEFAULT '[]', status text NOT NULL DEFAULT 'idle',
 updated_at timestamptz NOT NULL DEFAULT now(), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS linkedin_skill_sessions_owner ON linkedin_skill_sessions(owner_oid, updated_at DESC);
CREATE TABLE IF NOT EXISTS linkedin_skill_memory (
 owner_oid text NOT NULL, path text NOT NULL, content text NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(owner_oid,path)
);
CREATE TABLE IF NOT EXISTS linkedin_skill_actions (
 id uuid PRIMARY KEY, session_id uuid NOT NULL REFERENCES linkedin_skill_sessions(id),
 owner_oid text NOT NULL, tool text NOT NULL, args jsonb NOT NULL,
 reason text NOT NULL, status text NOT NULL DEFAULT 'pending', result jsonb,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS linkedin_skill_actions_session ON linkedin_skill_actions(owner_oid,session_id,created_at);
ALTER TABLE linkedin_skill_memory ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;
CREATE TABLE IF NOT EXISTS linkedin_skill_memory_history (
 owner_oid text NOT NULL,path text NOT NULL,version integer NOT NULL,content text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(owner_oid,path,version)
);
ALTER TABLE linkedin_skill_sessions ADD COLUMN IF NOT EXISTS writing_brief text;
ALTER TABLE generated_drafts ADD COLUMN IF NOT EXISTS audited_text text;
CREATE TABLE IF NOT EXISTS linkedin_run_context (
 run_id uuid PRIMARY KEY,owner_oid text NOT NULL,context jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE linkedin_skill_sessions ADD COLUMN IF NOT EXISTS active_job_id uuid;
CREATE TABLE IF NOT EXISTS linkedin_internal_runs(run_id uuid PRIMARY KEY,reason text NOT NULL);
INSERT INTO linkedin_internal_runs(run_id,reason) VALUES('0482ab84-4c53-44f1-a847-6c1512194ff9','Agent verification run') ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS linkedin_cancelled_runs(run_id uuid PRIMARY KEY,owner_oid text NOT NULL,cancelled_at timestamptz NOT NULL DEFAULT now());
