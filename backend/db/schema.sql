CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS account_watchlist (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  username text NOT NULL UNIQUE,
  profile_url text NOT NULL DEFAULT '',
  display_name text NOT NULL DEFAULT '',
  headline text NOT NULL DEFAULT '',
  is_founder boolean NOT NULL DEFAULT false,
  last_synced_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT account_watchlist_founder_username_check CHECK (is_founder = (lower(username) = 'tejaspandit1'))
);

CREATE TABLE IF NOT EXISTS linkedin_posts_corpus (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  urn text NOT NULL UNIQUE,
  author_username text NOT NULL REFERENCES account_watchlist(username),
  author_name text NOT NULL DEFAULT 'LinkedIn member',
  author_headline text NOT NULL DEFAULT '',
  is_founder boolean NOT NULL DEFAULT false,
  post_type text NOT NULL DEFAULT 'text' CHECK (post_type IN ('text','article','image','video','repost')),
  raw_text text NOT NULL DEFAULT '',
  url text NOT NULL DEFAULT '',
  likes integer NOT NULL DEFAULT 0,
  comments integer NOT NULL DEFAULT 0,
  reposts integer NOT NULL DEFAULT 0,
  engagement_velocity double precision NOT NULL DEFAULT 0,
  posted_at timestamptz,
  topic_cluster text NOT NULL DEFAULT '',
  is_relevant boolean NOT NULL DEFAULT false,
  embedding vector(1536),
  created_at timestamptz NOT NULL DEFAULT now(),
  tracked_usernames text[] NOT NULL DEFAULT '{}',
  media jsonb NOT NULL DEFAULT '[]'::jsonb,
  source_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  embedding_model text,
  CONSTRAINT linkedin_posts_founder_username_check CHECK (is_founder = (lower(author_username) = 'tejaspandit1'))
);

CREATE TABLE IF NOT EXISTS tejas_knowledge_base (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_file text NOT NULL,
  chunk_index integer NOT NULL,
  content text NOT NULL,
  claim_type text NOT NULL CHECK (claim_type IN ('positioning','approved_claim','voice_rule','bio','transcript','external_source')),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  embedding vector(1536),
  updated_at timestamptz NOT NULL DEFAULT now(),
  embedding_model text,
  UNIQUE (source_file, chunk_index)
);

CREATE TABLE IF NOT EXISTS generated_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL,
  source_post_urn text,
  variation_index integer NOT NULL CHECK (variation_index IN (1,2,3)),
  draft_text text NOT NULL,
  edited_text text,
  evidence_score double precision NOT NULL CHECK (evidence_score BETWEEN 0 AND 1),
  grounded_citations jsonb NOT NULL DEFAULT '[]'::jsonb,
  inferred_claims_warning jsonb,
  status text NOT NULL CHECK (status IN ('pending_review','flagged_warning','approved','rejected')),
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  owner_oid text NOT NULL,
  source_urns text[] NOT NULL DEFAULT '{}',
  source_urls text[] NOT NULL DEFAULT '{}',
  audit_feedback text NOT NULL DEFAULT '',
  UNIQUE (run_id, variation_index)
);

CREATE TABLE IF NOT EXISTS model_training_runs (
  job_id text PRIMARY KEY,
  base_model text NOT NULL,
  dataset_size integer NOT NULL CHECK (dataset_size >= 0),
  status text NOT NULL CHECK (status IN ('queued','running','succeeded','failed')),
  fine_tuned_model_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS agent_execution_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL,
  agent_name text NOT NULL,
  model_used text NOT NULL DEFAULT '',
  latency_ms integer NOT NULL DEFAULT 0,
  retry_attempt integer NOT NULL DEFAULT 0,
  status text NOT NULL CHECK (status IN ('success','failed','retried')),
  output_summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Preserve rows and legacy identifiers while migrating the first schema to the UUID contract.
DO $$
DECLARE current_type text;
BEGIN
  IF to_regclass('public.linkedin_posts_corpus') IS NOT NULL THEN
    SELECT data_type INTO current_type FROM information_schema.columns WHERE table_schema='public' AND table_name='linkedin_posts_corpus' AND column_name='id';
    IF current_type = 'bigint' THEN
      ALTER TABLE linkedin_posts_corpus ADD COLUMN IF NOT EXISTS legacy_id bigint;
      UPDATE linkedin_posts_corpus SET legacy_id=id WHERE legacy_id IS NULL;
      ALTER TABLE linkedin_posts_corpus DROP CONSTRAINT IF EXISTS linkedin_posts_corpus_pkey;
      ALTER TABLE linkedin_posts_corpus DROP COLUMN id;
      ALTER TABLE linkedin_posts_corpus ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid();
      ALTER TABLE linkedin_posts_corpus ADD CONSTRAINT linkedin_posts_corpus_pkey PRIMARY KEY (id);
      CREATE UNIQUE INDEX IF NOT EXISTS linkedin_posts_corpus_legacy_id_idx ON linkedin_posts_corpus (legacy_id) WHERE legacy_id IS NOT NULL;
    END IF;
  END IF;
  IF to_regclass('public.tejas_knowledge_base') IS NOT NULL THEN
    SELECT data_type INTO current_type FROM information_schema.columns WHERE table_schema='public' AND table_name='tejas_knowledge_base' AND column_name='id';
    IF current_type = 'bigint' THEN
      ALTER TABLE tejas_knowledge_base ADD COLUMN IF NOT EXISTS legacy_id bigint;
      UPDATE tejas_knowledge_base SET legacy_id=id WHERE legacy_id IS NULL;
      ALTER TABLE tejas_knowledge_base DROP CONSTRAINT IF EXISTS tejas_knowledge_base_pkey;
      ALTER TABLE tejas_knowledge_base DROP COLUMN id;
      ALTER TABLE tejas_knowledge_base ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid();
      ALTER TABLE tejas_knowledge_base ADD CONSTRAINT tejas_knowledge_base_pkey PRIMARY KEY (id);
      CREATE UNIQUE INDEX IF NOT EXISTS tejas_knowledge_base_legacy_id_idx ON tejas_knowledge_base (legacy_id) WHERE legacy_id IS NOT NULL;
    END IF;
  END IF;
  IF to_regclass('public.agent_execution_logs') IS NOT NULL THEN
    SELECT data_type INTO current_type FROM information_schema.columns WHERE table_schema='public' AND table_name='agent_execution_logs' AND column_name='id';
    IF current_type = 'bigint' THEN
      ALTER TABLE agent_execution_logs ADD COLUMN IF NOT EXISTS legacy_id bigint;
      UPDATE agent_execution_logs SET legacy_id=id WHERE legacy_id IS NULL;
      ALTER TABLE agent_execution_logs DROP CONSTRAINT IF EXISTS agent_execution_logs_pkey;
      ALTER TABLE agent_execution_logs DROP COLUMN id;
      ALTER TABLE agent_execution_logs ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid();
      ALTER TABLE agent_execution_logs ADD CONSTRAINT agent_execution_logs_pkey PRIMARY KEY (id);
      CREATE UNIQUE INDEX IF NOT EXISTS agent_execution_logs_legacy_id_idx ON agent_execution_logs (legacy_id) WHERE legacy_id IS NOT NULL;
    END IF;
  END IF;
  IF to_regclass('public.model_training_runs') IS NOT NULL THEN
    SELECT data_type INTO current_type FROM information_schema.columns WHERE table_schema='public' AND table_name='model_training_runs' AND column_name='id';
    IF current_type = 'bigint' THEN
      ALTER TABLE model_training_runs ADD COLUMN IF NOT EXISTS legacy_id bigint;
      UPDATE model_training_runs SET legacy_id=id WHERE legacy_id IS NULL;
      UPDATE model_training_runs SET job_id='legacy-' || id::text WHERE job_id IS NULL OR trim(job_id)='';
      WITH duplicate_jobs AS (
        SELECT id, job_id, row_number() OVER (PARTITION BY job_id ORDER BY id) AS duplicate_number
        FROM model_training_runs
      )
      UPDATE model_training_runs AS run SET job_id=run.job_id || '-legacy-' || run.id::text
      FROM duplicate_jobs WHERE run.id=duplicate_jobs.id AND duplicate_jobs.duplicate_number>1;
      ALTER TABLE model_training_runs ALTER COLUMN job_id SET NOT NULL;
      ALTER TABLE model_training_runs DROP CONSTRAINT IF EXISTS model_training_runs_pkey;
      ALTER TABLE model_training_runs DROP COLUMN id;
      ALTER TABLE model_training_runs ADD CONSTRAINT model_training_runs_pkey PRIMARY KEY (job_id);
      CREATE UNIQUE INDEX IF NOT EXISTS model_training_runs_legacy_id_idx ON model_training_runs (legacy_id) WHERE legacy_id IS NOT NULL;
    END IF;
  END IF;
END $$;

ALTER TABLE linkedin_posts_corpus ADD COLUMN IF NOT EXISTS author_name text NOT NULL DEFAULT 'LinkedIn member';
ALTER TABLE linkedin_posts_corpus ADD COLUMN IF NOT EXISTS author_headline text NOT NULL DEFAULT '';
ALTER TABLE linkedin_posts_corpus ADD COLUMN IF NOT EXISTS is_founder boolean NOT NULL DEFAULT false;
ALTER TABLE linkedin_posts_corpus ADD COLUMN IF NOT EXISTS post_type text NOT NULL DEFAULT 'text';
ALTER TABLE linkedin_posts_corpus ADD COLUMN IF NOT EXISTS raw_text text NOT NULL DEFAULT '';
ALTER TABLE linkedin_posts_corpus ADD COLUMN IF NOT EXISTS url text NOT NULL DEFAULT '';
ALTER TABLE linkedin_posts_corpus ADD COLUMN IF NOT EXISTS likes integer NOT NULL DEFAULT 0;
ALTER TABLE linkedin_posts_corpus ADD COLUMN IF NOT EXISTS comments integer NOT NULL DEFAULT 0;
ALTER TABLE linkedin_posts_corpus ADD COLUMN IF NOT EXISTS reposts integer NOT NULL DEFAULT 0;
ALTER TABLE linkedin_posts_corpus ADD COLUMN IF NOT EXISTS engagement_velocity double precision NOT NULL DEFAULT 0;
ALTER TABLE linkedin_posts_corpus ADD COLUMN IF NOT EXISTS posted_at timestamptz;
ALTER TABLE linkedin_posts_corpus ADD COLUMN IF NOT EXISTS topic_cluster text NOT NULL DEFAULT '';
ALTER TABLE linkedin_posts_corpus ADD COLUMN IF NOT EXISTS is_relevant boolean NOT NULL DEFAULT false;
ALTER TABLE linkedin_posts_corpus ADD COLUMN IF NOT EXISTS embedding vector(1536);
ALTER TABLE linkedin_posts_corpus ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE linkedin_posts_corpus ADD COLUMN IF NOT EXISTS tracked_usernames text[] NOT NULL DEFAULT '{}';
ALTER TABLE linkedin_posts_corpus ADD COLUMN IF NOT EXISTS media jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE linkedin_posts_corpus ADD COLUMN IF NOT EXISTS source_payload jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE linkedin_posts_corpus ADD COLUMN IF NOT EXISTS first_seen_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE linkedin_posts_corpus ADD COLUMN IF NOT EXISTS last_seen_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE linkedin_posts_corpus ADD COLUMN IF NOT EXISTS embedding_model text;

INSERT INTO account_watchlist (username, profile_url, display_name, is_founder)
SELECT lower(username), 'https://www.linkedin.com/in/' || lower(username), min(username), lower(username)='tejaspandit1'
FROM people_tracker_targets WHERE username IS NOT NULL GROUP BY lower(username)
ON CONFLICT (username) DO UPDATE SET profile_url=EXCLUDED.profile_url, display_name=EXCLUDED.display_name;
INSERT INTO account_watchlist (username, profile_url, display_name, is_founder)
SELECT lower(author_username), 'https://www.linkedin.com/in/' || lower(author_username), max(author_name),
       lower(author_username)='tejaspandit1'
FROM linkedin_posts_corpus WHERE nullif(trim(author_username),'') IS NOT NULL GROUP BY lower(author_username)
ON CONFLICT (username) DO UPDATE SET display_name=COALESCE(NULLIF(account_watchlist.display_name,''),EXCLUDED.display_name);
INSERT INTO account_watchlist (username, profile_url, display_name, is_founder)
VALUES ('tejaspandit1','https://www.linkedin.com/in/tejaspandit1','Tejas Pandit',true)
ON CONFLICT (username) DO UPDATE SET is_founder=true;

UPDATE linkedin_posts_corpus SET author_username=lower(author_username), is_founder=(lower(author_username)='tejaspandit1');
UPDATE linkedin_posts_corpus SET post_type=CASE lower(post_type)
  WHEN 'regular' THEN 'text' WHEN 'quote' THEN 'text' WHEN 'document' THEN 'image'
  WHEN 'text' THEN 'text' WHEN 'article' THEN 'article' WHEN 'image' THEN 'image' WHEN 'video' THEN 'video' WHEN 'repost' THEN 'repost' ELSE 'text' END;
UPDATE linkedin_posts_corpus SET embedding_model='gemini-embedding-001' WHERE embedding IS NOT NULL AND embedding_model IS NULL;
ALTER TABLE account_watchlist DROP CONSTRAINT IF EXISTS account_watchlist_founder_username_check;
ALTER TABLE account_watchlist ADD CONSTRAINT account_watchlist_founder_username_check CHECK (is_founder = (lower(username) = 'tejaspandit1'));
ALTER TABLE linkedin_posts_corpus DROP CONSTRAINT IF EXISTS linkedin_posts_founder_username_check;
ALTER TABLE linkedin_posts_corpus DROP CONSTRAINT IF EXISTS linkedin_posts_corpus_post_type_check;
ALTER TABLE linkedin_posts_corpus ADD CONSTRAINT linkedin_posts_corpus_post_type_check CHECK (post_type IN ('text','article','image','video','repost'));
ALTER TABLE linkedin_posts_corpus ADD CONSTRAINT linkedin_posts_founder_username_check CHECK (is_founder = (lower(author_username) = 'tejaspandit1'));
ALTER TABLE linkedin_posts_corpus DROP CONSTRAINT IF EXISTS linkedin_posts_corpus_author_username_fkey;
ALTER TABLE linkedin_posts_corpus ADD CONSTRAINT linkedin_posts_corpus_author_username_fkey FOREIGN KEY (author_username) REFERENCES account_watchlist(username);

ALTER TABLE tejas_knowledge_base ADD COLUMN IF NOT EXISTS source_file text NOT NULL DEFAULT '';
ALTER TABLE tejas_knowledge_base ADD COLUMN IF NOT EXISTS chunk_index integer NOT NULL DEFAULT 0;
ALTER TABLE tejas_knowledge_base ADD COLUMN IF NOT EXISTS content text NOT NULL DEFAULT '';
ALTER TABLE tejas_knowledge_base ADD COLUMN IF NOT EXISTS embedding vector(1536);
ALTER TABLE tejas_knowledge_base ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE tejas_knowledge_base ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE tejas_knowledge_base ADD COLUMN IF NOT EXISTS embedding_model text;
ALTER TABLE tejas_knowledge_base ADD COLUMN IF NOT EXISTS source_type text NOT NULL DEFAULT 'internal_truth';
ALTER TABLE tejas_knowledge_base ADD COLUMN IF NOT EXISTS claim_type text;
UPDATE tejas_knowledge_base SET claim_type=CASE
  WHEN source_type IN ('approved_claim','approved_claims') OR source_file ILIKE '%approved_claims%' THEN 'approved_claim'
  WHEN source_type IN ('voice_rule','voice_rules') OR source_file ILIKE '%voice_rules%' THEN 'voice_rule'
  WHEN source_type IN ('bio','founder_bio') OR source_file ILIKE '%bio%' THEN 'bio'
  WHEN source_type='transcript' OR source_file ILIKE '%transcript%' OR source_file ILIKE '%.vtt' THEN 'transcript'
  ELSE 'positioning' END WHERE claim_type IS NULL;
ALTER TABLE tejas_knowledge_base ALTER COLUMN claim_type SET NOT NULL;
ALTER TABLE tejas_knowledge_base DROP CONSTRAINT IF EXISTS tejas_knowledge_base_claim_type_check;
ALTER TABLE tejas_knowledge_base ADD CONSTRAINT tejas_knowledge_base_claim_type_check CHECK (claim_type IN ('positioning','approved_claim','voice_rule','bio','transcript','external_source'));
UPDATE tejas_knowledge_base SET embedding_model='gemini-embedding-001' WHERE embedding IS NOT NULL AND embedding_model IS NULL;

CREATE TABLE IF NOT EXISTS generated_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), run_id uuid NOT NULL, source_post_urn text,
  variation_index integer NOT NULL CHECK (variation_index IN (1,2,3)), draft_text text NOT NULL,
  edited_text text, evidence_score double precision NOT NULL CHECK (evidence_score BETWEEN 0 AND 1),
  grounded_citations jsonb NOT NULL DEFAULT '[]'::jsonb, inferred_claims_warning jsonb,
  status text NOT NULL CHECK (status IN ('pending_review','flagged_warning','approved','rejected')),
  approved_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), owner_oid text NOT NULL,
  source_urns text[] NOT NULL DEFAULT '{}', source_urls text[] NOT NULL DEFAULT '{}', audit_feedback text NOT NULL DEFAULT '',
  UNIQUE (run_id, variation_index)
);
ALTER TABLE generated_drafts ADD COLUMN IF NOT EXISTS edited_text text;
ALTER TABLE generated_drafts ADD COLUMN IF NOT EXISTS evidence_score double precision NOT NULL DEFAULT 0;
ALTER TABLE generated_drafts ADD COLUMN IF NOT EXISTS grounded_citations jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE generated_drafts ADD COLUMN IF NOT EXISTS inferred_claims_warning jsonb;
ALTER TABLE generated_drafts ADD COLUMN IF NOT EXISTS approved_at timestamptz;
ALTER TABLE generated_drafts ADD COLUMN IF NOT EXISTS owner_oid text NOT NULL DEFAULT 'system';
ALTER TABLE generated_drafts ADD COLUMN IF NOT EXISTS source_urns text[] NOT NULL DEFAULT '{}';
ALTER TABLE generated_drafts ADD COLUMN IF NOT EXISTS source_urls text[] NOT NULL DEFAULT '{}';
ALTER TABLE generated_drafts ADD COLUMN IF NOT EXISTS audit_feedback text NOT NULL DEFAULT '';
ALTER TABLE generated_drafts ADD COLUMN IF NOT EXISTS user_prompt text NOT NULL DEFAULT '';

ALTER TABLE linkedin_draft_approvals ADD COLUMN IF NOT EXISTS source_urns text[] NOT NULL DEFAULT '{}';
ALTER TABLE linkedin_draft_approvals ADD COLUMN IF NOT EXISTS source_urls text[] NOT NULL DEFAULT '{}';
ALTER TABLE linkedin_draft_approvals ADD COLUMN IF NOT EXISTS grounded_evidence jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE linkedin_draft_approvals ADD COLUMN IF NOT EXISTS audit_feedback text NOT NULL DEFAULT '';

INSERT INTO generated_drafts (run_id, source_post_urn, variation_index, draft_text, evidence_score, grounded_citations,
  inferred_claims_warning, status, owner_oid, source_urns, source_urls, audit_feedback, created_at)
SELECT old.run_id, old.source_urn, CASE variation->>'variation' WHEN 'A' THEN 1 WHEN 'B' THEN 2 WHEN 'C' THEN 3 ELSE row_number() OVER (PARTITION BY old.run_id ORDER BY variation)::int END,
  variation->>'text', greatest(0, least(1, old.evidence_score / 100.0)), old.grounded_evidence,
  CASE WHEN old.inferred_claims_warning THEN jsonb_build_object('audit_feedback', old.audit_feedback) ELSE NULL END,
  CASE WHEN old.status='approved' THEN 'approved' WHEN old.status='rejected' THEN 'rejected' WHEN old.inferred_claims_warning THEN 'flagged_warning' ELSE 'pending_review' END,
  old.owner_oid, old.source_urns, old.source_urls, old.audit_feedback, old.created_at
FROM linkedin_draft_approvals old
CROSS JOIN LATERAL jsonb_array_elements(old.variations) AS variation
WHERE jsonb_typeof(old.variations)='array' AND variation ? 'text' AND variation->>'variation' IN ('A','B','C')
ON CONFLICT (run_id, variation_index) DO NOTHING;

CREATE TABLE IF NOT EXISTS model_training_runs (
  job_id text PRIMARY KEY, base_model text NOT NULL, dataset_size integer NOT NULL CHECK (dataset_size>=0),
  status text NOT NULL CHECK (status IN ('queued','running','succeeded','failed')),
  fine_tuned_model_id text, created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE model_training_runs ADD COLUMN IF NOT EXISTS base_model text NOT NULL DEFAULT 'gemini-3.5-flash-lite';
ALTER TABLE model_training_runs ADD COLUMN IF NOT EXISTS dataset_size integer NOT NULL DEFAULT 0;
ALTER TABLE model_training_runs ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'queued';
ALTER TABLE model_training_runs ADD COLUMN IF NOT EXISTS fine_tuned_model_id text;
ALTER TABLE model_training_runs ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
UPDATE model_training_runs SET status=CASE WHEN lower(status) IN ('queued','running','succeeded','failed') THEN lower(status) ELSE 'queued' END;
ALTER TABLE model_training_runs DROP CONSTRAINT IF EXISTS model_training_runs_status_check;
ALTER TABLE model_training_runs ADD CONSTRAINT model_training_runs_status_check CHECK (status IN ('queued','running','succeeded','failed'));
ALTER TABLE model_training_runs ALTER COLUMN job_id SET NOT NULL;

CREATE TABLE IF NOT EXISTS agent_execution_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), run_id uuid NOT NULL, agent_name text NOT NULL,
  model_used text NOT NULL DEFAULT '', latency_ms integer NOT NULL DEFAULT 0, retry_attempt integer NOT NULL DEFAULT 0,
  status text NOT NULL CHECK (status IN ('success','failed','retried')), output_summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE agent_execution_logs ADD COLUMN IF NOT EXISTS retry_attempt integer NOT NULL DEFAULT 0;
ALTER TABLE agent_execution_logs ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE agent_execution_logs ADD COLUMN IF NOT EXISTS output_summary jsonb;
DO $$
DECLARE summary_type text;
BEGIN
  SELECT data_type INTO summary_type FROM information_schema.columns WHERE table_schema='public' AND table_name='agent_execution_logs' AND column_name='output_summary';
  IF summary_type='text' THEN
    ALTER TABLE agent_execution_logs ALTER COLUMN output_summary DROP DEFAULT;
    ALTER TABLE agent_execution_logs ALTER COLUMN output_summary TYPE jsonb USING jsonb_build_object('summary', output_summary);
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='agent_execution_logs' AND column_name='timestamp') THEN
    UPDATE agent_execution_logs SET created_at="timestamp" WHERE "timestamp" IS NOT NULL;
  END IF;
END $$;
UPDATE agent_execution_logs SET status=CASE lower(status) WHEN 'succeeded' THEN 'success' WHEN 'success' THEN 'success' WHEN 'retried' THEN 'retried' ELSE 'failed' END;
ALTER TABLE agent_execution_logs ALTER COLUMN output_summary SET DEFAULT '{}'::jsonb;
ALTER TABLE agent_execution_logs ALTER COLUMN output_summary SET NOT NULL;
ALTER TABLE agent_execution_logs DROP CONSTRAINT IF EXISTS agent_execution_logs_status_check;
ALTER TABLE agent_execution_logs ADD CONSTRAINT agent_execution_logs_status_check CHECK (status IN ('success','failed','retried'));

CREATE INDEX IF NOT EXISTS account_watchlist_founder_idx ON account_watchlist (is_founder, username);
CREATE INDEX IF NOT EXISTS linkedin_posts_corpus_posted_at_idx ON linkedin_posts_corpus (posted_at DESC NULLS LAST);
CREATE INDEX IF NOT EXISTS linkedin_posts_corpus_relevant_topic_idx ON linkedin_posts_corpus (is_relevant, topic_cluster, posted_at DESC NULLS LAST);
CREATE INDEX IF NOT EXISTS linkedin_posts_corpus_tracked_usernames_idx ON linkedin_posts_corpus USING gin (tracked_usernames);
DO $$ BEGIN
  IF to_regclass('public.linkedin_posts_corpus_embedding_idx') IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM pg_indexes WHERE schemaname='public' AND indexname='linkedin_posts_corpus_embedding_idx' AND indexdef ILIKE '%embedding_model%' AND indexdef ILIKE '%gemini-embedding-2%'
  ) THEN DROP INDEX linkedin_posts_corpus_embedding_idx; END IF;
  IF to_regclass('public.tejas_knowledge_base_embedding_idx') IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM pg_indexes WHERE schemaname='public' AND indexname='tejas_knowledge_base_embedding_idx' AND indexdef ILIKE '%embedding_model%' AND indexdef ILIKE '%gemini-embedding-2%'
  ) THEN DROP INDEX tejas_knowledge_base_embedding_idx; END IF;
END $$;
CREATE INDEX IF NOT EXISTS linkedin_posts_corpus_embedding_idx ON linkedin_posts_corpus USING hnsw (embedding vector_cosine_ops)
  WHERE embedding IS NOT NULL AND embedding_model='gemini-embedding-2';
CREATE INDEX IF NOT EXISTS tejas_knowledge_base_embedding_idx ON tejas_knowledge_base USING hnsw (embedding vector_cosine_ops)
  WHERE embedding IS NOT NULL AND embedding_model='gemini-embedding-2';
CREATE INDEX IF NOT EXISTS generated_drafts_owner_created_idx ON generated_drafts (owner_oid, created_at DESC);
CREATE INDEX IF NOT EXISTS generated_drafts_training_idx ON generated_drafts (status, created_at DESC) WHERE edited_text IS NOT NULL;
CREATE INDEX IF NOT EXISTS agent_execution_logs_run_idx ON agent_execution_logs (run_id, created_at);
CREATE INDEX IF NOT EXISTS agent_execution_logs_created_idx ON agent_execution_logs (created_at DESC);

ALTER TABLE generated_drafts ADD COLUMN IF NOT EXISTS audit_details jsonb;
ALTER TABLE generated_drafts ADD COLUMN IF NOT EXISTS selected_context jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE generated_drafts ADD COLUMN IF NOT EXISTS use_as_style boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS generated_drafts_style_idx ON generated_drafts (owner_oid,approved_at DESC)
  WHERE status='approved' AND use_as_style=true;

CREATE TABLE IF NOT EXISTS linkedin_corpus_index_queue (
  urn text PRIMARY KEY,
  payload jsonb NOT NULL,
  classification jsonb,
  version uuid NOT NULL DEFAULT gen_random_uuid(),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  locked_until timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS linkedin_corpus_index_queue_ready_idx ON linkedin_corpus_index_queue (next_attempt_at,created_at);
ALTER TABLE linkedin_corpus_index_queue ADD COLUMN IF NOT EXISTS lease_id uuid;
UPDATE linkedin_corpus_index_queue SET locked_until=NULL WHERE lease_id IS NULL AND locked_until IS NOT NULL;

CREATE TABLE IF NOT EXISTS linkedin_draft_checkpoints (
  run_id uuid NOT NULL,
  step_key text NOT NULL,
  owner_oid text NOT NULL,
  result jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (run_id,step_key)
);
