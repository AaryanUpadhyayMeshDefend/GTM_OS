-- 035_rfp_fit_clarity.sql
-- Plain-English buyer need summary, honest MeshDefend fit explanation,
-- and exact matched capability labels on rfp_opportunities.

ALTER TABLE rfp_opportunities
  ADD COLUMN IF NOT EXISTS buyer_need_summary TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS fit_summary_plain TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS matched_capabilities TEXT[] NOT NULL DEFAULT '{}';
