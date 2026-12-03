-- 028_cyber_incidents_extra_info.sql
-- Adds extra_info column on cyber_incidents for supplementary factual context not yet covered in summary/impact/recovery/unknowns.

ALTER TABLE cyber_incidents
  ADD COLUMN IF NOT EXISTS extra_info TEXT NOT NULL DEFAULT '';
