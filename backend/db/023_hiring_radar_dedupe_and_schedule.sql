-- 023_hiring_radar_dedupe_and_schedule.sql
-- Adds 5-layer zero-duplicate indexes/columns, 3-day Apify run tracking, and one-time backfill lock.

ALTER TABLE hiring_signals
  ADD COLUMN IF NOT EXISTS normalized_role_equiv TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS direct_url_hash TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS related_signal_id UUID REFERENCES hiring_signals(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_hiring_signals_direct_url_hash
  ON hiring_signals (direct_url_hash)
  WHERE direct_url_hash <> '' AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_hiring_signals_equiv_lookup
  ON hiring_signals (company_key, normalized_role_equiv, country_code)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_hiring_signals_company_family_tier
  ON hiring_signals (company_key, role_family, seniority_tier, posted_at DESC NULLS LAST)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_hiring_signals_title_trgm
  ON hiring_signals USING GIN (raw_title gin_trgm_ops);

DO $$
BEGIN
  ALTER TABLE hiring_pipeline_runs DROP CONSTRAINT IF EXISTS hiring_pipeline_runs_run_type_check;
  ALTER TABLE hiring_pipeline_runs
    ADD CONSTRAINT hiring_pipeline_runs_run_type_check
    CHECK (run_type IN ('manual', 'daily_apify', 'apify_3day', 'one_time_backfill', 'free_ats', 'free_boards'));
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS hiring_one_time_backfill_idx
  ON hiring_pipeline_runs (run_type)
  WHERE run_type = 'one_time_backfill' AND status IN ('QUEUED', 'RUNNING', 'SUCCEEDED', 'CAP_REACHED');
