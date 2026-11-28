CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS linkedin_posts_corpus (
  id bigserial PRIMARY KEY,
  urn text NOT NULL UNIQUE,
  author_username text NOT NULL,
  tracked_usernames text[] NOT NULL DEFAULT '{}',
  author_name text NOT NULL DEFAULT 'LinkedIn member',
  author_headline text NOT NULL DEFAULT '',
  is_founder boolean NOT NULL DEFAULT false,
  post_type text NOT NULL DEFAULT 'regular',
  raw_text text NOT NULL DEFAULT '',
  url text NOT NULL DEFAULT '',
  likes integer NOT NULL DEFAULT 0,
  comments integer NOT NULL DEFAULT 0,
  reposts integer NOT NULL DEFAULT 0,
  engagement_velocity numeric(14, 4) NOT NULL DEFAULT 0,
  posted_at timestamptz,
  topic_cluster text NOT NULL DEFAULT '',
  is_relevant boolean NOT NULL DEFAULT false,
  embedding vector(1536),
  media jsonb NOT NULL DEFAULT '[]'::jsonb,
  source_payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT linkedin_posts_founder_username_check
    CHECK (is_founder = (lower(author_username) = 'tejaspandit1'))
);

ALTER TABLE linkedin_posts_corpus
  ADD COLUMN IF NOT EXISTS engagement_velocity numeric(14, 4) NOT NULL DEFAULT 0;
ALTER TABLE linkedin_posts_corpus
  ADD COLUMN IF NOT EXISTS tracked_usernames text[] NOT NULL DEFAULT '{}';

CREATE INDEX IF NOT EXISTS linkedin_posts_corpus_posted_at_idx
  ON linkedin_posts_corpus (posted_at DESC NULLS LAST);
CREATE INDEX IF NOT EXISTS linkedin_posts_corpus_relevant_topic_idx
  ON linkedin_posts_corpus (is_relevant, topic_cluster, posted_at DESC NULLS LAST);
CREATE INDEX IF NOT EXISTS linkedin_posts_corpus_tracked_usernames_idx
  ON linkedin_posts_corpus USING gin (tracked_usernames);
CREATE INDEX IF NOT EXISTS linkedin_posts_corpus_embedding_idx
  ON linkedin_posts_corpus USING hnsw (embedding vector_cosine_ops);

CREATE TABLE IF NOT EXISTS linkedin_weekly_market_briefs (
  week_start date PRIMARY KEY,
  run_id uuid NOT NULL,
  seed_urn text NOT NULL,
  brief jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS tejas_knowledge_base (
  id bigserial PRIMARY KEY,
  source_file text NOT NULL,
  chunk_index integer NOT NULL,
  source_type text NOT NULL DEFAULT 'internal_truth',
  content text NOT NULL,
  embedding vector(1536),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_file, chunk_index)
);

CREATE INDEX IF NOT EXISTS tejas_knowledge_base_embedding_idx
  ON tejas_knowledge_base USING hnsw (embedding vector_cosine_ops);

CREATE TABLE IF NOT EXISTS model_training_runs (
  id bigserial PRIMARY KEY,
  job_id text NOT NULL UNIQUE,
  base_model text NOT NULL,
  dataset_size integer NOT NULL CHECK (dataset_size >= 0),
  status text NOT NULL,
  fine_tuned_model_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS agent_execution_logs (
  id bigserial PRIMARY KEY,
  run_id uuid NOT NULL,
  agent_name text NOT NULL,
  model_used text NOT NULL DEFAULT '',
  latency_ms integer NOT NULL DEFAULT 0,
  status text NOT NULL,
  output_summary text NOT NULL DEFAULT '',
  timestamp timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS agent_execution_logs_run_idx
  ON agent_execution_logs (run_id, timestamp);

CREATE TABLE IF NOT EXISTS linkedin_corpus_sync_runs (
  run_id uuid PRIMARY KEY,
  owner_oid text NOT NULL,
  status text NOT NULL CHECK (status IN ('QUEUED', 'RUNNING', 'SUCCEEDED', 'CAP_REACHED', 'FAILED')),
  max_results integer NOT NULL CHECK (max_results > 0),
  lookback_days integer NOT NULL DEFAULT 90 CHECK (lookback_days > 0),
  results_saved integer NOT NULL DEFAULT 0,
  warning text NOT NULL DEFAULT '',
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);

ALTER TABLE linkedin_corpus_sync_runs ADD COLUMN IF NOT EXISTS warning text NOT NULL DEFAULT '';
ALTER TABLE linkedin_corpus_sync_runs ADD COLUMN IF NOT EXISTS lookback_days integer NOT NULL DEFAULT 90;
ALTER TABLE linkedin_corpus_sync_runs DROP CONSTRAINT IF EXISTS linkedin_corpus_sync_runs_status_check;
ALTER TABLE linkedin_corpus_sync_runs ADD CONSTRAINT linkedin_corpus_sync_runs_status_check
  CHECK (status IN ('QUEUED', 'RUNNING', 'SUCCEEDED', 'CAP_REACHED', 'FAILED'));

CREATE UNIQUE INDEX IF NOT EXISTS linkedin_corpus_one_active_sync_idx
  ON linkedin_corpus_sync_runs ((true)) WHERE status IN ('QUEUED', 'RUNNING');

CREATE TABLE IF NOT EXISTS linkedin_draft_approvals (
  id bigserial PRIMARY KEY,
  run_id uuid NOT NULL UNIQUE,
  owner_oid text NOT NULL,
  source_urn text NOT NULL,
  source_urns text[] NOT NULL DEFAULT '{}',
  source_urls text[] NOT NULL DEFAULT '{}',
  grounded_evidence jsonb NOT NULL DEFAULT '[]'::jsonb,
  variations jsonb NOT NULL,
  evidence_score integer NOT NULL CHECK (evidence_score BETWEEN 0 AND 100),
  inferred_claims_warning boolean NOT NULL DEFAULT false,
  audit_feedback text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT now()
);
