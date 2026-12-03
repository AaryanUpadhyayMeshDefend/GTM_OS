-- 029_rfp_deep_proposal_analysis.sql
-- Additive schema for full-proposal reading, multi-document caching,
-- deterministic section chunking, and point-by-point MeshDefend capability fit mapping.

CREATE TABLE IF NOT EXISTS rfp_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  opportunity_id UUID NOT NULL REFERENCES rfp_opportunities(id) ON DELETE CASCADE,
  source_url TEXT NOT NULL DEFAULT '',
  filename TEXT NOT NULL DEFAULT '',
  doc_role TEXT NOT NULL DEFAULT 'solicitation'
    CHECK (doc_role IN ('notice', 'sow_pws', 'corrigendum', 'boq', 'uploaded', 'solicitation')),
  mime_type TEXT NOT NULL DEFAULT 'application/pdf',
  doc_sha256 TEXT NOT NULL DEFAULT '',
  page_count INTEGER NOT NULL DEFAULT 0,
  ocr_needed BOOLEAN NOT NULL DEFAULT false,
  fetch_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (fetch_status IN ('fetched', 'pending', 'skipped_auth', 'blocked_captcha', 'ocr_needed', 'unsupported', 'failed')),
  fetch_error TEXT NOT NULL DEFAULT '',
  pages_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  sections_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  raw_meta JSONB NOT NULL DEFAULT '{}'::jsonb,
  analyzed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (opportunity_id, source_url)
);

CREATE INDEX IF NOT EXISTS idx_rfp_documents_opportunity
  ON rfp_documents (opportunity_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_rfp_documents_sha256
  ON rfp_documents (doc_sha256)
  WHERE doc_sha256 <> '';

ALTER TABLE rfp_opportunities
  ADD COLUMN IF NOT EXISTS deep_analysis_status TEXT NOT NULL DEFAULT 'not_started'
    CHECK (deep_analysis_status IN ('not_started', 'queued', 'running', 'completed', 'ocr_needed', 'blocked', 'failed')),
  ADD COLUMN IF NOT EXISTS deep_analysis_summary_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS deep_analysis_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS attachment_urls TEXT[] NOT NULL DEFAULT '{}';
