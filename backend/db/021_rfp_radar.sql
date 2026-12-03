-- 021_rfp_radar.sql
-- MeshDefend RFP/RFI & Public Procurement Radar (US, India, Indonesia)
-- Canonical opportunity registry, source registry, evidence links, pipeline run logs, and outreach/partner briefs.

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE IF NOT EXISTS rfp_opportunities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  buyer_org TEXT NOT NULL,
  country VARCHAR(2) NOT NULL CHECK (country IN ('US', 'IN', 'ID')),
  opportunity_title TEXT NOT NULL,
  original_title TEXT NOT NULL DEFAULT '',
  stable_notice_id TEXT NOT NULL,
  normalized_notice_key TEXT NOT NULL UNIQUE,
  is_internal_key BOOLEAN NOT NULL DEFAULT false,
  issue_date_text TEXT NOT NULL DEFAULT '',
  issue_date_utc TIMESTAMPTZ,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  is_late_discovery BOOLEAN NOT NULL DEFAULT false,
  bid_deadline_utc TIMESTAMPTZ,
  bid_deadline_display TEXT NOT NULL DEFAULT '',
  bid_deadline_tz TEXT NOT NULL DEFAULT 'UTC',
  deadline_is_verified BOOLEAN NOT NULL DEFAULT false,
  deadline_history JSONB NOT NULL DEFAULT '[]'::jsonb,
  budget_emd_text TEXT NOT NULL DEFAULT '',
  budget_verified BOOLEAN NOT NULL DEFAULT false,
  verified_status_summary TEXT NOT NULL DEFAULT '',
  last_checked_at TIMESTAMPTZ,
  portal_status TEXT NOT NULL DEFAULT 'unknown'
    CHECK (portal_status IN ('open', 'deadline_passed', 'unverified_timeout', 'cancelled', 'unknown')),
  notice_stage TEXT NOT NULL DEFAULT 'ACTIVE_TENDER'
    CHECK (notice_stage IN ('ACTIVE_TENDER', 'RFI', 'PLAN_RUP')),
  official_source_url TEXT NOT NULL DEFAULT '',
  canonical_url_hash TEXT NOT NULL DEFAULT '',
  aggregator_url TEXT NOT NULL DEFAULT '',
  verification_tier TEXT NOT NULL DEFAULT 'AGGREGATOR_ONLY'
    CHECK (verification_tier IN ('PRIMARY_VERIFIED', 'BUYER_ATTRIBUTED', 'AGGREGATOR_ONLY')),
  verification_flag_notes TEXT NOT NULL DEFAULT '',
  requirements_verified TEXT NOT NULL DEFAULT '',
  requirement_clauses_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  raw_language VARCHAR(8) NOT NULL DEFAULT 'en',
  stated_tech_incumbent TEXT NOT NULL DEFAULT '',
  tech_tags TEXT[] NOT NULL DEFAULT '{}',
  incumbent_name TEXT NOT NULL DEFAULT '',
  estate_summary TEXT NOT NULL DEFAULT '',
  buyer_team TEXT NOT NULL DEFAULT '',
  contacts_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  contacts_display TEXT NOT NULL DEFAULT '',
  meshdefend_fit_analysis TEXT NOT NULL DEFAULT '',
  fit_route TEXT NOT NULL DEFAULT 'DIRECT_BID'
    CHECK (fit_route IN ('DIRECT_BID', 'MSP_PARTNER_COSELL', 'RESELLER_ADJACENCY', 'ARCHIVED_NO_FIT')),
  fit_score SMALLINT NOT NULL DEFAULT 0 CHECK (fit_score BETWEEN 0 AND 100),
  technical_eligibility_risks TEXT NOT NULL DEFAULT '',
  eligibility_flags TEXT[] NOT NULL DEFAULT '{}',
  outreach_rationale TEXT NOT NULL DEFAULT '',
  procurement_route TEXT NOT NULL DEFAULT '',
  submission_channel_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  duplicate_candidate_of UUID REFERENCES rfp_opportunities(id) ON DELETE SET NULL,
  is_bookmarked BOOLEAN NOT NULL DEFAULT false,
  archived_at TIMESTAMPTZ,
  campaign_collection_id UUID,
  version INTEGER NOT NULL DEFAULT 1,
  notes TEXT NOT NULL DEFAULT '',
  raw_import_row JSONB,
  tsv TSVECTOR GENERATED ALWAYS AS (
    to_tsvector(
      'english',
      coalesce(buyer_org, '') || ' ' ||
      coalesce(opportunity_title, '') || ' ' ||
      coalesce(stable_notice_id, '') || ' ' ||
      coalesce(requirements_verified, '') || ' ' ||
      coalesce(stated_tech_incumbent, '') || ' ' ||
      coalesce(meshdefend_fit_analysis, '')
    )
  ) STORED,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Optional dormant semantic vector column (enabled cleanly when pgvector is installed)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') THEN
    ALTER TABLE rfp_opportunities ADD COLUMN IF NOT EXISTS embedding VECTOR(1536);
    CREATE INDEX IF NOT EXISTS idx_rfp_opportunities_embedding_hnsw
      ON rfp_opportunities USING hnsw (embedding vector_cosine_ops)
      WHERE embedding IS NOT NULL;
  END IF;
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

-- GIN indexes (tech tags, full-text search, and pg_trgm hybrid dedupe/fuzzy search)
CREATE INDEX IF NOT EXISTS idx_rfp_opportunities_tech_tags
  ON rfp_opportunities USING GIN (tech_tags);

CREATE INDEX IF NOT EXISTS idx_rfp_opportunities_tsv
  ON rfp_opportunities USING GIN (tsv);

CREATE INDEX IF NOT EXISTS idx_rfp_opportunities_buyer_title_trgm
  ON rfp_opportunities USING GIN ((buyer_org || ' ' || opportunity_title) gin_trgm_ops);

-- B-tree listing, URL deduplication, triage, and duplicate-candidate indexes
CREATE INDEX IF NOT EXISTS idx_rfp_opportunities_listing
  ON rfp_opportunities (country, notice_stage, bid_deadline_utc);

CREATE INDEX IF NOT EXISTS idx_rfp_opportunities_canonical_url_hash
  ON rfp_opportunities (canonical_url_hash);

CREATE INDEX IF NOT EXISTS idx_rfp_opportunities_archived_bookmarked
  ON rfp_opportunities (archived_at, is_bookmarked);

CREATE INDEX IF NOT EXISTS idx_rfp_opportunities_fit_route
  ON rfp_opportunities (fit_route, fit_score DESC);

CREATE INDEX IF NOT EXISTS idx_rfp_opportunities_dup_candidate
  ON rfp_opportunities (duplicate_candidate_of)
  WHERE duplicate_candidate_of IS NOT NULL;

-- Source registry (official government portals, state/agency portals, and aggregator/search feeds)
CREATE TABLE IF NOT EXISTS rfp_sources_registry (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  source_type TEXT NOT NULL,
  record_kind TEXT NOT NULL DEFAULT 'ACTIVE_TENDER'
    CHECK (record_kind IN ('ACTIVE_TENDER', 'RFI', 'PLAN_RUP')),
  country VARCHAR(6) NOT NULL DEFAULT 'US'
    CHECK (country IN ('US', 'IN', 'ID', 'GLOBAL')),
  url TEXT NOT NULL,
  portal_domain TEXT NOT NULL DEFAULT '',
  tier SMALLINT NOT NULL DEFAULT 2,
  lang VARCHAR(8) NOT NULL DEFAULT 'en',
  seed_version INTEGER NOT NULL DEFAULT 1,
  user_overridden BOOLEAN NOT NULL DEFAULT false,
  is_active BOOLEAN NOT NULL DEFAULT true,
  is_custom BOOLEAN NOT NULL DEFAULT false,
  fail_count INTEGER NOT NULL DEFAULT 0,
  consecutive_zero_runs INTEGER NOT NULL DEFAULT 0,
  last_ok_at TIMESTAMPTZ,
  last_item_at TIMESTAMPTZ,
  last_error TEXT,
  etag TEXT,
  last_modified TEXT,
  config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_rfp_sources_registry_active
  ON rfp_sources_registry (is_active, country, tier);

-- Per-opportunity source & verification trail links
CREATE TABLE IF NOT EXISTS rfp_sources (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  opportunity_id UUID NOT NULL REFERENCES rfp_opportunities(id) ON DELETE CASCADE,
  registry_source_id TEXT REFERENCES rfp_sources_registry(id) ON DELETE SET NULL,
  source_name TEXT NOT NULL,
  source_kind TEXT NOT NULL DEFAULT 'aggregator',
  source_url TEXT NOT NULL,
  canonical_url TEXT NOT NULL,
  url_hash TEXT NOT NULL,
  verification_tier TEXT NOT NULL DEFAULT 'AGGREGATOR_ONLY'
    CHECK (verification_tier IN ('PRIMARY_VERIFIED', 'BUYER_ATTRIBUTED', 'AGGREGATOR_ONLY')),
  http_status INTEGER,
  raw_excerpt TEXT NOT NULL DEFAULT '',
  raw_meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (opportunity_id, canonical_url)
);

CREATE INDEX IF NOT EXISTS idx_rfp_sources_opportunity
  ON rfp_sources (opportunity_id, fetched_at DESC);

CREATE INDEX IF NOT EXISTS idx_rfp_sources_url_hash
  ON rfp_sources (url_hash);

-- Pipeline execution telemetry
CREATE TABLE IF NOT EXISTS rfp_pipeline_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_type TEXT NOT NULL DEFAULT 'harvest',
  status TEXT NOT NULL DEFAULT 'running'
    CHECK (status IN ('running', 'completed', 'partial', 'failed')),
  country_filter TEXT,
  triggered_by_oid TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  sources_checked INTEGER NOT NULL DEFAULT 0,
  items_fetched INTEGER NOT NULL DEFAULT 0,
  items_inserted INTEGER NOT NULL DEFAULT 0,
  items_updated INTEGER NOT NULL DEFAULT 0,
  items_deduped INTEGER NOT NULL DEFAULT 0,
  items_flagged_late INTEGER NOT NULL DEFAULT 0,
  errors JSONB NOT NULL DEFAULT '[]'::jsonb,
  summary_json JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_rfp_pipeline_runs_type_started
  ON rfp_pipeline_runs (run_type, started_at DESC);

CREATE INDEX IF NOT EXISTS idx_rfp_pipeline_runs_status_started
  ON rfp_pipeline_runs (status, started_at DESC);

-- Evidence-linked bid, MSP partner co-sell, and procurement clarification briefs (human-approved only)
CREATE TABLE IF NOT EXISTS rfp_outreach_briefs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  opportunity_id UUID NOT NULL REFERENCES rfp_opportunities(id) ON DELETE CASCADE,
  brief_type TEXT NOT NULL DEFAULT 'partner_cosell',
  target_route TEXT NOT NULL DEFAULT 'DIRECT_BID'
    CHECK (target_route IN ('DIRECT_BID', 'MSP_PARTNER_COSELL', 'RESELLER_ADJACENCY', 'ARCHIVED_NO_FIT')),
  title TEXT NOT NULL DEFAULT '',
  executive_summary TEXT NOT NULL DEFAULT '',
  draft_body TEXT NOT NULL DEFAULT '',
  eligibility_checklist JSONB NOT NULL DEFAULT '[]'::jsonb,
  citations_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'reviewed', 'approved', 'archived')),
  created_by_oid TEXT,
  approved_by_oid TEXT,
  approved_at TIMESTAMPTZ,
  model_used TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_rfp_outreach_briefs_opportunity
  ON rfp_outreach_briefs (opportunity_id, created_at DESC);
