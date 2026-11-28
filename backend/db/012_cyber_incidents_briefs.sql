-- 012_cyber_incidents_briefs.sql
-- Adds the 19-column MeshDefend ResOC / GTM Daily Intelligence dossier columns & materiality filtering

ALTER TABLE cyber_incidents
  ADD COLUMN IF NOT EXISTS event_type TEXT NOT NULL DEFAULT 'NEW'
    CHECK (event_type IN ('NEW', 'UPDATE')),
  ADD COLUMN IF NOT EXISTS first_public_disclosure TEXT,
  ADD COLUMN IF NOT EXISTS material_update_date TEXT,
  ADD COLUMN IF NOT EXISTS verified_attack_facts TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS updates_detail TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS disruption_downtime TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS recovery_status TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS not_confirmed TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS official_source_url TEXT,
  ADD COLUMN IF NOT EXISTS additional_source_urls TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS resoc_operational_fit TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS buyer_role_suggested TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS people_to_contact TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS outreach_sensitivity TEXT NOT NULL DEFAULT 'MODERATE'
    CHECK (outreach_sensitivity IN ('HIGH', 'MODERATE', 'LOW')),
  ADD COLUMN IF NOT EXISTS outreach_sensitivity_reason TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS next_action TEXT NOT NULL DEFAULT 'INVESTIGATE'
    CHECK (next_action IN ('DEFER UNTIL RECOVERY', 'INVESTIGATE', 'MONITOR', 'OUTREACH READY', 'DISMISS')),
  ADD COLUMN IF NOT EXISTS is_material BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS deep_brief_status TEXT NOT NULL DEFAULT 'none'
    CHECK (deep_brief_status IN ('none', 'pending', 'ready', 'failed')),
  ADD COLUMN IF NOT EXISTS deep_brief_updated_at TIMESTAMPTZ;

ALTER TABLE cyber_incidents
  DROP CONSTRAINT IF EXISTS cyber_incidents_triage_status_check;

ALTER TABLE cyber_incidents
  ADD CONSTRAINT cyber_incidents_triage_status_check
  CHECK (triage_status IN ('new', 'reviewing', 'relevant', 'monitoring', 'used_in_content', 'drafted', 'dismissed', 'archived'));

CREATE INDEX IF NOT EXISTS idx_cyber_incidents_material_action
  ON cyber_incidents(kind, is_material, next_action, reported_date DESC);
