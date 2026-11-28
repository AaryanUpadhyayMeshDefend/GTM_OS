-- 011_cyber_incidents.sql
-- Global + India + USA Cyber Incident Intelligence Tracker (Collect/Digest Split)

CREATE TABLE IF NOT EXISTS incident_sources_registry (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  source_type TEXT NOT NULL,
  url TEXT NOT NULL,
  layer INTEGER NOT NULL DEFAULT 1,
  tier INTEGER NOT NULL DEFAULT 2,
  country_focus TEXT NOT NULL DEFAULT 'GLOBAL',
  lang TEXT NOT NULL DEFAULT 'en',
  etag TEXT,
  last_modified TEXT,
  last_ok_at TIMESTAMPTZ,
  last_item_at TIMESTAMPTZ,
  fail_count INTEGER NOT NULL DEFAULT 0,
  consecutive_zero_runs INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  requires_attribution TEXT,
  commercial_restricted BOOLEAN NOT NULL DEFAULT false,
  is_custom BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_incident_sources_active
  ON incident_sources_registry(is_active, layer, tier);

CREATE TABLE IF NOT EXISTS incident_raw_items (
  id TEXT PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES incident_sources_registry(id) ON DELETE CASCADE,
  source_name TEXT NOT NULL,
  canonical_url TEXT NOT NULL,
  url_hash TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  normalized_title TEXT NOT NULL,
  snippet TEXT NOT NULL DEFAULT '',
  published_at_utc TIMESTAMPTZ NOT NULL,
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  lang TEXT NOT NULL DEFAULT 'en',
  raw_meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  prefilter_passed BOOLEAN NOT NULL DEFAULT false,
  digest_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (digest_status IN ('pending', 'filtered_out', 'duplicate_title', 'enriched', 'clustered', 'failed')),
  incident_id TEXT
);

CREATE INDEX IF NOT EXISTS idx_incident_raw_digest_window
  ON incident_raw_items(digest_status, fetched_at DESC);

CREATE INDEX IF NOT EXISTS idx_incident_raw_source
  ON incident_raw_items(source_id, fetched_at DESC);

CREATE TABLE IF NOT EXISTS cyber_incidents (
  id TEXT PRIMARY KEY,
  group_key TEXT NOT NULL,
  victim TEXT NOT NULL,
  victim_normalized TEXT NOT NULL,
  title TEXT NOT NULL,
  kind TEXT NOT NULL
    CHECK (kind IN ('incident', 'vulnerability', 'threat_report', 'advisory')),
  attack_type TEXT NOT NULL
    CHECK (attack_type IN ('ransomware', 'data_breach', 'ddos', 'malware', 'phishing', 'espionage', 'supply_chain', 'vulnerability', 'other')),
  country TEXT NOT NULL DEFAULT 'Unknown',
  sector TEXT NOT NULL DEFAULT 'Unknown',
  severity TEXT NOT NULL
    CHECK (severity IN ('low', 'medium', 'high', 'critical')),
  incident_date DATE,
  reported_date DATE NOT NULL,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  summary TEXT NOT NULL,
  confidence DOUBLE PRECISION NOT NULL DEFAULT 0.75,
  source_count INTEGER NOT NULL DEFAULT 1,
  triage_status TEXT NOT NULL DEFAULT 'new'
    CHECK (triage_status IN ('new', 'monitoring', 'drafted', 'archived')),
  notes TEXT NOT NULL DEFAULT '',
  tsv TSVECTOR GENERATED ALWAYS AS (
    to_tsvector(
      'english',
      coalesce(title, '') || ' ' ||
      coalesce(victim, '') || ' ' ||
      coalesce(summary, '') || ' ' ||
      coalesce(sector, '') || ' ' ||
      coalesce(country, '')
    )
  ) STORED
);

CREATE INDEX IF NOT EXISTS idx_cyber_incidents_listing
  ON cyber_incidents(kind, first_seen_at DESC, severity);

CREATE INDEX IF NOT EXISTS idx_cyber_incidents_cluster
  ON cyber_incidents(victim_normalized, first_seen_at DESC);

CREATE INDEX IF NOT EXISTS idx_cyber_incidents_group_key
  ON cyber_incidents(group_key, first_seen_at DESC);

CREATE INDEX IF NOT EXISTS idx_cyber_incidents_country_type
  ON cyber_incidents(country, attack_type);

CREATE INDEX IF NOT EXISTS idx_cyber_incidents_tsv
  ON cyber_incidents USING GIN(tsv);

CREATE TABLE IF NOT EXISTS cyber_incident_sources (
  id TEXT PRIMARY KEY,
  incident_id TEXT NOT NULL REFERENCES cyber_incidents(id) ON DELETE CASCADE,
  source_name TEXT NOT NULL,
  title TEXT NOT NULL,
  canonical_url TEXT NOT NULL,
  published_at_utc TIMESTAMPTZ NOT NULL,
  attribution_label TEXT,
  UNIQUE(incident_id, canonical_url)
);

CREATE INDEX IF NOT EXISTS idx_cyber_incident_sources_inc
  ON cyber_incident_sources(incident_id, published_at_utc DESC);

CREATE TABLE IF NOT EXISTS incident_pipeline_runs (
  id TEXT PRIMARY KEY,
  run_type TEXT NOT NULL CHECK (run_type IN ('collect', 'digest')),
  status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'failed')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ,
  window_start TIMESTAMPTZ,
  sources_checked INTEGER NOT NULL DEFAULT 0,
  items_fetched INTEGER NOT NULL DEFAULT 0,
  items_new_raw INTEGER NOT NULL DEFAULT 0,
  items_deduped INTEGER NOT NULL DEFAULT 0,
  items_passed_filter INTEGER NOT NULL DEFAULT 0,
  incidents_new INTEGER NOT NULL DEFAULT 0,
  incidents_merged INTEGER NOT NULL DEFAULT 0,
  errors JSONB NOT NULL DEFAULT '[]'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_incident_runs_type_started
  ON incident_pipeline_runs(run_type, started_at DESC);
