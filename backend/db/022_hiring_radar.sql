-- 022_hiring_radar.sql
-- MeshDefend Cyber Resilience Multi-Platform Hiring Radar
-- Tracks formal job openings, LinkedIn/X hiring posts, company ATS career feeds, and executive appointment news.

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE IF NOT EXISTS hiring_role_taxonomy (
  normalized_title TEXT PRIMARY KEY,
  canonical_title TEXT NOT NULL,
  role_family TEXT NOT NULL,
  seniority_tier TEXT NOT NULL
    CHECK (seniority_tier IN ('c_suite', 'vp_head', 'director_gm', 'manager_lead', 'architect_specialist')),
  domain_cluster TEXT NOT NULL,
  is_ambiguous_acronym BOOLEAN NOT NULL DEFAULT false,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_hiring_role_taxonomy_family
  ON hiring_role_taxonomy (role_family, seniority_tier)
  WHERE is_active = true;

CREATE TABLE IF NOT EXISTS hiring_sources_registry (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  source_type TEXT NOT NULL
    CHECK (source_type IN (
      'openclawai_jobs',
      'linkedin_posts',
      'ats_greenhouse',
      'ats_lever',
      'ats_ashby',
      'ats_smartrecruiters',
      'ats_workable',
      'career_jsonld',
      'usajobs',
      'arbeitnow',
      'remotive',
      'jobicy',
      'hn_jobs',
      'reddit_rss',
      'google_news_rss',
      'serper_search',
      'x_posts'
    )),
  platform_label TEXT NOT NULL,
  is_free_source BOOLEAN NOT NULL DEFAULT true,
  actor_id TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  country_focus TEXT NOT NULL DEFAULT 'GLOBAL',
  is_active BOOLEAN NOT NULL DEFAULT true,
  is_custom BOOLEAN NOT NULL DEFAULT false,
  fail_count INTEGER NOT NULL DEFAULT 0,
  last_ok_at TIMESTAMPTZ,
  last_item_at TIMESTAMPTZ,
  last_error TEXT,
  config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_hiring_sources_active
  ON hiring_sources_registry (is_active, is_free_source, source_type);

CREATE TABLE IF NOT EXISTS hiring_companies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_key TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  domain TEXT NOT NULL DEFAULT '',
  linkedin_url TEXT NOT NULL DEFAULT '',
  ats_provider TEXT NOT NULL DEFAULT ''
    CHECK (ats_provider IN ('', 'greenhouse', 'lever', 'ashby', 'smartrecruiters', 'workable', 'workday', 'custom')),
  ats_slug TEXT NOT NULL DEFAULT '',
  career_url TEXT NOT NULL DEFAULT '',
  industry TEXT NOT NULL DEFAULT '',
  employee_range TEXT NOT NULL DEFAULT '',
  revenue_label TEXT NOT NULL DEFAULT '',
  company_rating DOUBLE PRECISION,
  logo_url TEXT NOT NULL DEFAULT '',
  hq_country TEXT NOT NULL DEFAULT '',
  is_watched BOOLEAN NOT NULL DEFAULT false,
  active_signal_count INTEGER NOT NULL DEFAULT 0,
  highest_seniority TEXT NOT NULL DEFAULT '',
  last_signal_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_hiring_companies_watched
  ON hiring_companies (is_watched, last_signal_at DESC NULLS LAST);

CREATE INDEX IF NOT EXISTS idx_hiring_companies_key_trgm
  ON hiring_companies USING GIN (display_name gin_trgm_ops);

CREATE TABLE IF NOT EXISTS hiring_signals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id UUID REFERENCES hiring_companies(id) ON DELETE SET NULL,
  company_name TEXT NOT NULL,
  company_key TEXT NOT NULL,
  signal_kind TEXT NOT NULL DEFAULT 'job_listing'
    CHECK (signal_kind IN ('job_listing', 'linkedin_hiring_post', 'x_hiring_post', 'career_page_job', 'exec_hire_news')),
  primary_platform TEXT NOT NULL,
  platforms_seen TEXT[] NOT NULL DEFAULT '{}',
  canonical_url TEXT NOT NULL,
  direct_apply_url TEXT NOT NULL DEFAULT '',
  url_hash TEXT NOT NULL,
  dedupe_key TEXT NOT NULL UNIQUE,
  raw_title TEXT NOT NULL,
  matched_role_title TEXT NOT NULL,
  role_family TEXT NOT NULL,
  seniority_tier TEXT NOT NULL
    CHECK (seniority_tier IN ('c_suite', 'vp_head', 'director_gm', 'manager_lead', 'architect_specialist')),
  location_raw TEXT NOT NULL DEFAULT '',
  country_code VARCHAR(8) NOT NULL DEFAULT 'GLOBAL',
  work_mode TEXT NOT NULL DEFAULT 'unknown'
    CHECK (work_mode IN ('remote', 'hybrid', 'onsite', 'unknown')),
  salary_min DOUBLE PRECISION,
  salary_max DOUBLE PRECISION,
  salary_currency TEXT NOT NULL DEFAULT '',
  salary_interval TEXT NOT NULL DEFAULT '',
  salary_text TEXT NOT NULL DEFAULT '',
  job_type TEXT NOT NULL DEFAULT '',
  experience_range TEXT NOT NULL DEFAULT '',
  vacancy_count INTEGER,
  body_text TEXT NOT NULL DEFAULT '',
  matched_search_term TEXT NOT NULL DEFAULT '',
  extracted_emails TEXT[] NOT NULL DEFAULT '{}',
  tech_stack_tags TEXT[] NOT NULL DEFAULT '{}',
  gtm_fit_angle TEXT NOT NULL DEFAULT '',
  relevance_score SMALLINT NOT NULL DEFAULT 70 CHECK (relevance_score BETWEEN 0 AND 100),
  classification_source TEXT NOT NULL DEFAULT 'deterministic'
    CHECK (classification_source IN ('deterministic', 'llm_verified')),
  hiring_manager_name TEXT NOT NULL DEFAULT '',
  hiring_manager_headline TEXT NOT NULL DEFAULT '',
  hiring_manager_profile_url TEXT NOT NULL DEFAULT '',
  hiring_manager_avatar_url TEXT NOT NULL DEFAULT '',
  triage_status TEXT NOT NULL DEFAULT 'new'
    CHECK (triage_status IN ('new', 'reviewing', 'qualified', 'outreach_planned', 'archived', 'dismissed')),
  notes TEXT NOT NULL DEFAULT '',
  posted_at TIMESTAMPTZ,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ,
  raw_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  tsv TSVECTOR GENERATED ALWAYS AS (
    to_tsvector(
      'english',
      coalesce(company_name, '') || ' ' ||
      coalesce(raw_title, '') || ' ' ||
      coalesce(matched_role_title, '') || ' ' ||
      coalesce(role_family, '') || ' ' ||
      coalesce(location_raw, '') || ' ' ||
      coalesce(hiring_manager_name, '') || ' ' ||
      coalesce(hiring_manager_headline, '') || ' ' ||
      coalesce(gtm_fit_angle, '') || ' ' ||
      left(coalesce(body_text, ''), 6000)
    )
  ) STORED,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') THEN
    ALTER TABLE hiring_signals ADD COLUMN IF NOT EXISTS embedding VECTOR(1536);
    CREATE INDEX IF NOT EXISTS idx_hiring_signals_embedding_hnsw
      ON hiring_signals USING hnsw (embedding vector_cosine_ops)
      WHERE embedding IS NOT NULL;
  END IF;
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

CREATE INDEX IF NOT EXISTS idx_hiring_signals_feed
  ON hiring_signals (posted_at DESC NULLS LAST, first_seen_at DESC)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_hiring_signals_company_key
  ON hiring_signals (company_key, posted_at DESC NULLS LAST)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_hiring_signals_role_country
  ON hiring_signals (role_family, seniority_tier, country_code, triage_status)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_hiring_signals_platforms
  ON hiring_signals USING GIN (platforms_seen);

CREATE INDEX IF NOT EXISTS idx_hiring_signals_tech_tags
  ON hiring_signals USING GIN (tech_stack_tags);

CREATE INDEX IF NOT EXISTS idx_hiring_signals_tsv
  ON hiring_signals USING GIN (tsv);

CREATE INDEX IF NOT EXISTS idx_hiring_signals_url_hash
  ON hiring_signals (url_hash);

CREATE TABLE IF NOT EXISTS hiring_signal_sources (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  signal_id UUID NOT NULL REFERENCES hiring_signals(id) ON DELETE CASCADE,
  registry_source_id TEXT REFERENCES hiring_sources_registry(id) ON DELETE SET NULL,
  platform TEXT NOT NULL,
  signal_kind TEXT NOT NULL,
  source_url TEXT NOT NULL,
  canonical_url TEXT NOT NULL,
  url_hash TEXT NOT NULL,
  external_id TEXT NOT NULL DEFAULT '',
  posted_at TIMESTAMPTZ,
  discovered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  raw_meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (signal_id, canonical_url)
);

CREATE INDEX IF NOT EXISTS idx_hiring_signal_sources_lookup
  ON hiring_signal_sources (signal_id, discovered_at DESC);

CREATE TABLE IF NOT EXISTS hiring_seen_items (
  item_key TEXT PRIMARY KEY,
  platform TEXT NOT NULL,
  source_url TEXT NOT NULL DEFAULT '',
  was_relevant BOOLEAN NOT NULL DEFAULT false,
  reject_reason TEXT NOT NULL DEFAULT '',
  seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_hiring_seen_items_seen_at
  ON hiring_seen_items (seen_at DESC);

CREATE TABLE IF NOT EXISTS hiring_saved_signals (
  owner_oid TEXT NOT NULL,
  signal_id UUID NOT NULL REFERENCES hiring_signals(id) ON DELETE CASCADE,
  note TEXT NOT NULL DEFAULT '',
  visibility TEXT NOT NULL DEFAULT 'team' CHECK (visibility IN ('team', 'private')),
  follow_up_at TIMESTAMPTZ,
  saved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (owner_oid, signal_id)
);

CREATE INDEX IF NOT EXISTS idx_hiring_saved_signals_vis
  ON hiring_saved_signals (visibility, saved_at DESC);

CREATE TABLE IF NOT EXISTS hiring_pipeline_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_type TEXT NOT NULL DEFAULT 'manual'
    CHECK (run_type IN ('manual', 'daily_apify', 'free_ats', 'free_boards')),
  status TEXT NOT NULL DEFAULT 'QUEUED'
    CHECK (status IN ('QUEUED', 'RUNNING', 'SUCCEEDED', 'CAP_REACHED', 'FAILED')),
  platforms TEXT[] NOT NULL DEFAULT '{}',
  triggered_by_oid TEXT NOT NULL DEFAULT 'system',
  max_results INTEGER NOT NULL DEFAULT 300,
  results_seen INTEGER NOT NULL DEFAULT 0,
  signals_saved INTEGER NOT NULL DEFAULT 0,
  signals_deduped INTEGER NOT NULL DEFAULT 0,
  signals_ignored INTEGER NOT NULL DEFAULT 0,
  estimated_cost_usd DOUBLE PRECISION NOT NULL DEFAULT 0,
  warning TEXT NOT NULL DEFAULT '',
  error TEXT,
  summary_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_hiring_pipeline_runs_created
  ON hiring_pipeline_runs (created_at DESC);
