-- 027_cyber_incidents_sales_queue.sql
-- Additive, non-destructive upgrade for Cyber Incidents evidence-backed GTM sales queue.
-- Preserves all existing rows, legacy IDs, saved_cyber_incidents, account_outreach_locks, and team collab data.

-- 1. Versioned, editable MeshDefend capability registry
CREATE TABLE IF NOT EXISTS cyber_capability_registry (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  availability TEXT NOT NULL CHECK (availability IN ('current', 'scoped', 'roadmap')),
  description TEXT NOT NULL,
  addressable_signals JSONB NOT NULL DEFAULT '[]'::jsonb,
  boundaries TEXT NOT NULL DEFAULT '',
  supported_integrations JSONB NOT NULL DEFAULT '[]'::jsonb,
  prerequisites TEXT NOT NULL DEFAULT '',
  active BOOLEAN NOT NULL DEFAULT true,
  registry_version INTEGER NOT NULL DEFAULT 1,
  updated_by_oid TEXT NOT NULL DEFAULT 'system',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO cyber_capability_registry
  (id, label, availability, description, addressable_signals, boundaries, supported_integrations, prerequisites)
VALUES
  (
    'unified_observability',
    'Unified Observability',
    'current',
    'Unified resilience, backup, and infrastructure visibility across multi-vendor environments.',
    '["Fragmented resilience/backup/infrastructure visibility","Multi-vendor operational complexity","Difficulty identifying affected components"]'::jsonb,
    'Do not imply visibility into arbitrary tools or unconnected environments.',
    '["Supported backup platforms","Supported IT/infrastructure telemetry","Supported ITSM/CMDB sources"]'::jsonb,
    'Requires supported telemetry/API read connectivity in customer environment.'
  ),
  (
    'application_dependency_mapping',
    'Application Dependency Mapping',
    'current',
    'Application View mapping upstream/downstream dependencies and infrastructure-to-application-to-business-service relationships.',
    '["Application View","Upstream/downstream dependencies","Infrastructure-to-application-to-business-service relationships","Blast-radius and impact assessment"]'::jsonb,
    'Mapping is not automatic repair or automated recovery sequencing.',
    '["Application discovery metadata","CMDB / service telemetry","Infrastructure topology sources"]'::jsonb,
    'Requires access to environment inventory/topology metadata for scoped applications.'
  ),
  (
    'critical_service_mapping',
    'Critical Service Mapping (Crown Jewels / MVC)',
    'current',
    'Crown Jewels and Minimum Viable Company (MVC) visualization for critical service prioritization and business impact clarity.',
    '["Crown Jewels and Minimum Viable Company (MVC) visualization","Critical service prioritization","Identifying what matters to the business during incident response"]'::jsonb,
    'Do not infer customer''s actual crown jewels from a news article; do not claim full automated BIA.',
    '["Business service catalog","Dependency inventory"]'::jsonb,
    'Requires human/stakeholder input to validate business criticality and MVC scope.'
  ),
  (
    'agentic_troubleshooting',
    'Agentic Troubleshooting',
    'current',
    'Supported diagnosis of operational incidents by correlating multi-vendor signals and isolating recurring operational failures.',
    '["Supported diagnosis of operational incidents","Correlating multi-vendor signals","Recurring failures","Manual troubleshooting burden across IT and protection systems"]'::jsonb,
    'Do not promise diagnosis of arbitrary security exploits or application code bugs.',
    '["Supported infrastructure logs","Supported backup/protection job telemetry"]'::jsonb,
    'Scoped to supported integrations and operational failure domains.'
  ),
  (
    'agentic_remediation',
    'Agentic Remediation',
    'current',
    'Supported operational remediation workflows with explicit human approval gates.',
    '["Supported operational remediation workflows and approved actions","Operational configuration or job recovery fixes within supported tooling"]'::jsonb,
    'Require supported integrations, access and human approvals where applicable; not universal autonomous repair.',
    '["Supported remediation runbooks","Approved ITSM/infrastructure connectors"]'::jsonb,
    'Requires supported target integration, explicit permissions, and human approval policy.'
  ),
  (
    'recovery_readiness',
    'Recovery Readiness Assessment',
    'scoped',
    'Assess relevant resilience gaps, dependencies, protection posture, and recovery preparedness using available MeshDefend capabilities.',
    '["Assess relevant resilience gaps","Protection posture and dependency preparedness","Post-incident resilience or readiness initiatives"]'::jsonb,
    'Do not promise automated clean-room validation, guaranteed RTO/RPO or continuous testing unless registry confirms availability.',
    '["Backup posture metadata","Critical service & dependency mappings"]'::jsonb,
    'Scoped assessment only; guarantees around RTO/RPO or automated clean-room testing remain out of bounds unless explicitly updated here.'
  ),
  (
    'business_recovery_orchestration',
    'Business Recovery Orchestration',
    'roadmap',
    'Automated end-to-end restoration, recovery sequencing and coordination, and clean-room workflows.',
    '["Automated end-to-end restoration","Recovery sequencing and coordination","Clean-room recovery workflows"]'::jsonb,
    'Strategic relevance only until product owner verifies production availability.',
    '[]'::jsonb,
    'Roadmap capability; must not raise current_relevance or be pitched as generally available.'
  )
ON CONFLICT (id) DO NOTHING;

-- 2. Editable Workspace GTM Qualification & Timing Configuration
CREATE TABLE IF NOT EXISTS cyber_incident_config (
  id TEXT PRIMARY KEY DEFAULT 'default',
  priority_regions JSONB NOT NULL DEFAULT '["US","IN","ID"]'::jsonb,
  preferred_employee_min INTEGER NOT NULL DEFAULT 500,
  priority_sectors JSONB NOT NULL DEFAULT '["BFSI","Healthcare","Manufacturing","Retail","Telecom","Logistics","Energy"]'::jsonb,
  cooling_off_days INTEGER NOT NULL DEFAULT 7,
  freshness_horizon_days INTEGER NOT NULL DEFAULT 90,
  followup_daily_days INTEGER NOT NULL DEFAULT 14,
  followup_3d_until_days INTEGER NOT NULL DEFAULT 30,
  followup_weekly_until_days INTEGER NOT NULL DEFAULT 90,
  enable_sales_queue_default BOOLEAN NOT NULL DEFAULT true,
  disable_auto_outreach_readiness BOOLEAN NOT NULL DEFAULT false,
  approved_outreach_sequence JSONB NOT NULL DEFAULT '[{"day":1,"channel":"email_or_warm_intro","label":"Day 1 personalized email or warm intro"},{"day":4,"channel":"followup_linkedin","label":"Day 4 follow-up / LinkedIn touch"},{"day":9,"channel":"value_led","label":"Day 9 value-led follow-up"},{"day":15,"channel":"final_or_nurture","label":"Day 15 final follow-up or nurture"}]'::jsonb,
  config_version INTEGER NOT NULL DEFAULT 1,
  updated_by_oid TEXT NOT NULL DEFAULT 'system',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO cyber_incident_config (id) VALUES ('default') ON CONFLICT (id) DO NOTHING;

-- 3. Company Registry (Affected Organizations & Account Suppression / ICP)
CREATE TABLE IF NOT EXISTS cyber_companies (
  id TEXT PRIMARY KEY,
  legal_name TEXT NOT NULL,
  display_name TEXT NOT NULL,
  normalized_name TEXT NOT NULL UNIQUE,
  aliases JSONB NOT NULL DEFAULT '[]'::jsonb,
  verified_domain TEXT NULL,
  domain_verification_source TEXT NULL,
  parent_company_id TEXT NULL REFERENCES cyber_companies(id) ON DELETE SET NULL,
  industry TEXT NOT NULL DEFAULT 'Unknown',
  hq_country TEXT NOT NULL DEFAULT 'Unknown',
  employee_band TEXT NULL,
  revenue_band TEXT NULL,
  icp_fit TEXT NOT NULL DEFAULT 'UNKNOWN'
    CHECK (icp_fit IN ('STRONG', 'MODERATE', 'POOR', 'UNKNOWN')),
  icp_reasons JSONB NOT NULL DEFAULT '[]'::jsonb,
  icp_exception_approved BOOLEAN NOT NULL DEFAULT false,
  icp_exception_rationale TEXT NULL,
  icp_exception_by_oid TEXT NULL,
  icp_exception_at TIMESTAMPTZ NULL,
  crm_account_ref TEXT NULL,
  crm_owner_name TEXT NULL,
  crm_owner_email TEXT NULL,
  crm_status TEXT NOT NULL DEFAULT 'unknown'
    CHECK (crm_status IN ('clear', 'existing_owner', 'active_deal', 'partner_managed', 'unknown')),
  suppression_status TEXT NOT NULL DEFAULT 'none'
    CHECK (suppression_status IN ('none', 'opt_out', 'legal_block', 'crm_block', 'manual_dnc')),
  suppression_reason TEXT NULL,
  suppression_updated_by TEXT NULL,
  suppression_updated_at TIMESTAMPTZ NULL,
  partner_route TEXT NULL,
  warm_intro_route TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_cyber_companies_domain
  ON cyber_companies(lower(verified_domain)) WHERE verified_domain IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_cyber_companies_icp
  ON cyber_companies(icp_fit, hq_country);

-- 4. Per-source checkpoints & operational telemetry
CREATE TABLE IF NOT EXISTS incident_source_checkpoints (
  source_id TEXT PRIMARY KEY REFERENCES incident_sources_registry(id) ON DELETE CASCADE,
  last_attempted_at TIMESTAMPTZ NULL,
  last_succeeded_at TIMESTAMPTZ NULL,
  checkpoint_published_at TIMESTAMPTZ NULL,
  last_item_count INTEGER NOT NULL DEFAULT 0,
  last_unique_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT NULL,
  dead_letter_count INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 5. Additive raw article columns for full provenance, caching, syndication, and bounded retries
ALTER TABLE incident_raw_items
  ADD COLUMN IF NOT EXISTS original_url TEXT NULL,
  ADD COLUMN IF NOT EXISTS redirect_resolved_url TEXT NULL,
  ADD COLUMN IF NOT EXISTS source_type_family TEXT NULL,
  ADD COLUMN IF NOT EXISTS content_hash TEXT NULL,
  ADD COLUMN IF NOT EXISTS fetch_status TEXT NOT NULL DEFAULT 'metadata_only',
  ADD COLUMN IF NOT EXISTS full_text_excerpt TEXT NULL,
  ADD COLUMN IF NOT EXISTS extraction_status TEXT NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS extraction_error TEXT NULL,
  ADD COLUMN IF NOT EXISTS extraction_model TEXT NULL,
  ADD COLUMN IF NOT EXISTS prompt_version TEXT NULL,
  ADD COLUMN IF NOT EXISTS schema_version TEXT NULL,
  ADD COLUMN IF NOT EXISTS structured_extraction JSONB NULL,
  ADD COLUMN IF NOT EXISTS syndication_group_id TEXT NULL,
  ADD COLUMN IF NOT EXISTS retry_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS next_retry_at TIMESTAMPTZ NULL;

CREATE INDEX IF NOT EXISTS idx_incident_raw_items_content_hash
  ON incident_raw_items(content_hash) WHERE content_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_incident_raw_items_extraction_status
  ON incident_raw_items(extraction_status, next_retry_at);
CREATE INDEX IF NOT EXISTS idx_incident_raw_items_syndication
  ON incident_raw_items(syndication_group_id) WHERE syndication_group_id IS NOT NULL;

-- 6. Additive structured intelligence & sales-queue columns on cyber_incidents
ALTER TABLE cyber_incidents
  ADD COLUMN IF NOT EXISTS company_id TEXT NULL REFERENCES cyber_companies(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS entity_resolution_status TEXT NOT NULL DEFAULT 'unresolved',
  ADD COLUMN IF NOT EXISTS incident_type_v2 TEXT NULL,
  ADD COLUMN IF NOT EXISTS routing_category TEXT NOT NULL DEFAULT 'incident',
  ADD COLUMN IF NOT EXISTS verification_status TEXT NOT NULL DEFAULT 'UNKNOWN',
  ADD COLUMN IF NOT EXISTS event_date_start DATE NULL,
  ADD COLUMN IF NOT EXISTS event_date_end DATE NULL,
  ADD COLUMN IF NOT EXISTS first_disclosure_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS last_material_update_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS last_checked_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS stabilized_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS factual_summary_short TEXT NULL,
  ADD COLUMN IF NOT EXISTS unknowns_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS review_reasons_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS business_impact_status TEXT NOT NULL DEFAULT 'UNKNOWN',
  ADD COLUMN IF NOT EXISTS business_impact_short TEXT NULL,
  ADD COLUMN IF NOT EXISTS affected_services JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS affected_systems JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS downtime_minutes INTEGER NULL,
  ADD COLUMN IF NOT EXISTS downtime_text TEXT NULL,
  ADD COLUMN IF NOT EXISTS recovery_status_enum TEXT NOT NULL DEFAULT 'UNKNOWN',
  ADD COLUMN IF NOT EXISTS recovery_as_of TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS evidence_confidence TEXT NOT NULL DEFAULT 'LOW',
  ADD COLUMN IF NOT EXISTS current_relevance TEXT NOT NULL DEFAULT 'UNKNOWN',
  ADD COLUMN IF NOT EXISTS strategic_relevance TEXT NOT NULL DEFAULT 'UNKNOWN',
  ADD COLUMN IF NOT EXISTS commercial_priority TEXT NOT NULL DEFAULT 'UNRATED',
  ADD COLUMN IF NOT EXISTS recommended_next_action TEXT NOT NULL DEFAULT 'UNCLASSIFIED',
  ADD COLUMN IF NOT EXISTS engagement_status TEXT NOT NULL DEFAULT 'UNCLAIMED',
  ADD COLUMN IF NOT EXISTS outreach_sensitivity_v2 TEXT NULL,
  ADD COLUMN IF NOT EXISTS why_meshdefend TEXT NULL,
  ADD COLUMN IF NOT EXISTS action_blocker_reasons JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS missing_gates JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS research_checklist JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS approved_outreach_angle TEXT NULL,
  ADD COLUMN IF NOT EXISTS independent_source_count INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS article_count INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS material_update_version INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS material_update_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS manual_archived BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS manual_archive_reason TEXT NULL,
  ADD COLUMN IF NOT EXISTS manual_archived_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS manual_archived_by TEXT NULL,
  ADD COLUMN IF NOT EXISTS backfill_status TEXT NOT NULL DEFAULT 'legacy_pending',
  ADD COLUMN IF NOT EXISTS merged_into_incident_id TEXT NULL,
  ADD COLUMN IF NOT EXISTS legacy_next_action_snapshot TEXT NULL;

CREATE INDEX IF NOT EXISTS idx_cyber_incidents_sales_queue
  ON cyber_incidents(recommended_next_action, commercial_priority, last_material_update_at DESC NULLS LAST, id);
CREATE INDEX IF NOT EXISTS idx_cyber_incidents_company_id
  ON cyber_incidents(company_id) WHERE company_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_cyber_incidents_relevance
  ON cyber_incidents(current_relevance, strategic_relevance, recovery_status_enum, verification_status);
CREATE INDEX IF NOT EXISTS idx_cyber_incidents_backfill_status
  ON cyber_incidents(backfill_status, reported_date DESC);

-- Snapshot legacy next_action cleanly before any backfill touches computed status
UPDATE cyber_incidents
   SET legacy_next_action_snapshot = COALESCE(legacy_next_action_snapshot, next_action),
       first_disclosure_at = COALESCE(first_disclosure_at, reported_date::timestamptz, first_seen_at),
       last_material_update_at = COALESCE(last_material_update_at,
         CASE
           WHEN NULLIF(material_update_date, '') ~ '^\d{4}-\d{2}-\d{2}' THEN (left(material_update_date, 10))::date::timestamptz
           ELSE COALESCE(reported_date::timestamptz, last_seen_at)
         END),
       article_count = GREATEST(1, COALESCE(source_count, 1)),
       routing_category = CASE
         WHEN kind IN ('incident', 'advisory', 'threat_report', 'vulnerability') THEN kind
         ELSE 'incident'
       END
 WHERE legacy_next_action_snapshot IS NULL;

-- 7. M:N Incident <-> Source Article link with matching & review status
CREATE TABLE IF NOT EXISTS cyber_incident_articles (
  id TEXT PRIMARY KEY,
  incident_id TEXT NOT NULL REFERENCES cyber_incidents(id) ON DELETE CASCADE,
  raw_item_id TEXT NULL REFERENCES incident_raw_items(id) ON DELETE SET NULL,
  canonical_url TEXT NOT NULL,
  publisher TEXT NOT NULL,
  source_type TEXT NOT NULL DEFAULT 'unknown',
  title TEXT NOT NULL,
  published_at TIMESTAMPTZ NULL,
  discovered_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  relationship TEXT NOT NULL DEFAULT 'initial'
    CHECK (relationship IN ('initial', 'duplicate_reporting', 'update', 'conflicting', 'correction', 'related_subsidiary')),
  matching_confidence DOUBLE PRECISION NOT NULL DEFAULT 0.7,
  review_status TEXT NOT NULL DEFAULT 'accepted'
    CHECK (review_status IN ('accepted', 'needs_review', 'split', 'rejected')),
  syndication_group_id TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (incident_id, canonical_url)
);

CREATE INDEX IF NOT EXISTS idx_cyber_incident_articles_incident
  ON cyber_incident_articles(incident_id, published_at DESC NULLS LAST);
CREATE INDEX IF NOT EXISTS idx_cyber_incident_articles_review
  ON cyber_incident_articles(review_status) WHERE review_status = 'needs_review';

-- 8. Typed Evidence Claims & Direct Excerpts
CREATE TABLE IF NOT EXISTS cyber_incident_evidence (
  id TEXT PRIMARY KEY,
  incident_id TEXT NOT NULL REFERENCES cyber_incidents(id) ON DELETE CASCADE,
  raw_item_id TEXT NULL REFERENCES incident_raw_items(id) ON DELETE SET NULL,
  article_url TEXT NULL,
  publisher TEXT NOT NULL DEFAULT 'Unknown',
  source_type TEXT NOT NULL DEFAULT 'unknown',
  claim_id TEXT NOT NULL,
  claim_type TEXT NOT NULL DEFAULT 'other'
    CHECK (claim_type IN ('incident', 'impact', 'asset', 'downtime', 'recovery', 'investment', 'other')),
  claim_text TEXT NOT NULL,
  excerpt TEXT NOT NULL,
  attribution TEXT NOT NULL DEFAULT '',
  assertion_status TEXT NOT NULL DEFAULT 'reported'
    CHECK (assertion_status IN ('confirmed', 'reported', 'claimed', 'suspected', 'contradicted', 'unknown')),
  as_of_date TIMESTAMPTZ NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  superseded_by_evidence_id TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_cyber_incident_evidence_incident
  ON cyber_incident_evidence(incident_id, is_active, created_at DESC);

-- 9. Append-Only Incident Timeline Updates
CREATE TABLE IF NOT EXISTS cyber_incident_updates (
  id TEXT PRIMARY KEY,
  incident_id TEXT NOT NULL REFERENCES cyber_incidents(id) ON DELETE CASCADE,
  raw_item_id TEXT NULL REFERENCES incident_raw_items(id) ON DELETE SET NULL,
  update_type TEXT NOT NULL
    CHECK (update_type IN ('NEW_INCIDENT', 'DUPLICATE_REPORTING', 'MATERIAL_UPDATE', 'CORRECTION', 'CONFLICT', 'UNRELATED', 'SYSTEM_RECOMPUTE', 'MANUAL_OVERRIDE')),
  event_at TIMESTAMPTZ NULL,
  reported_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  discovered_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  material BOOLEAN NOT NULL DEFAULT false,
  change_summary TEXT NOT NULL,
  prior_facts JSONB NOT NULL DEFAULT '{}'::jsonb,
  new_facts JSONB NOT NULL DEFAULT '{}'::jsonb,
  evidence_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  source_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
  supersedes_update_id TEXT NULL,
  material_version INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL DEFAULT 'system',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_cyber_incident_updates_incident
  ON cyber_incident_updates(incident_id, reported_at DESC, discovered_at DESC);
CREATE INDEX IF NOT EXISTS idx_cyber_incident_updates_material
  ON cyber_incident_updates(incident_id, material, discovered_at DESC);

-- 10. Versioned Opportunity Assessments & Reviewer Override Audit
CREATE TABLE IF NOT EXISTS cyber_opportunity_assessments (
  id TEXT PRIMARY KEY,
  incident_id TEXT NOT NULL REFERENCES cyber_incidents(id) ON DELETE CASCADE,
  company_id TEXT NULL REFERENCES cyber_companies(id) ON DELETE SET NULL,
  capability_matches JSONB NOT NULL DEFAULT '[]'::jsonb,
  current_relevance TEXT NOT NULL,
  strategic_relevance TEXT NOT NULL,
  icp_fit TEXT NOT NULL,
  commercial_priority TEXT NOT NULL,
  recommended_next_action TEXT NOT NULL,
  blocked_reasons JSONB NOT NULL DEFAULT '[]'::jsonb,
  missing_gates JSONB NOT NULL DEFAULT '[]'::jsonb,
  why_meshdefend TEXT NOT NULL DEFAULT '',
  research_checklist JSONB NOT NULL DEFAULT '[]'::jsonb,
  approved_angle TEXT NOT NULL DEFAULT '',
  suggested_buyer_roles TEXT NOT NULL DEFAULT '',
  outreach_route TEXT NOT NULL DEFAULT 'unverified',
  evidence_version INTEGER NOT NULL DEFAULT 1,
  capability_registry_version INTEGER NOT NULL DEFAULT 1,
  config_version INTEGER NOT NULL DEFAULT 1,
  shadow_action_differs BOOLEAN NOT NULL DEFAULT false,
  is_override BOOLEAN NOT NULL DEFAULT false,
  override_rationale TEXT NULL,
  reviewer_oid TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_cyber_opp_assess_incident
  ON cyber_opportunity_assessments(incident_id, created_at DESC);

-- 11. Human-Owned Outreach Workflows & Draft Approvals (NEVER Auto-Sends)
CREATE TABLE IF NOT EXISTS cyber_incident_outreach_workflows (
  incident_id TEXT PRIMARY KEY REFERENCES cyber_incidents(id) ON DELETE CASCADE,
  company_id TEXT NULL REFERENCES cyber_companies(id) ON DELETE SET NULL,
  engagement_status TEXT NOT NULL DEFAULT 'UNCLAIMED'
    CHECK (engagement_status IN ('UNCLAIMED','CLAIMED','DRAFT_PENDING_REVIEW','APPROVED_FOR_OUTREACH','CONTACTED','RESPONDED','MEETING_BOOKED','NURTURE','CLOSED','DO_NOT_CONTACT')),
  owner_oid TEXT NULL,
  owner_name TEXT NULL,
  verified_contacts JSONB NOT NULL DEFAULT '[]'::jsonb,
  outreach_route TEXT NOT NULL DEFAULT 'unverified',
  next_action_date DATE NULL,
  last_contact_at TIMESTAMPTZ NULL,
  draft_subject TEXT NULL,
  draft_body TEXT NULL,
  draft_word_count INTEGER NULL,
  draft_evidence_version INTEGER NULL,
  draft_message_hash TEXT NULL,
  approval_status TEXT NOT NULL DEFAULT 'none'
    CHECK (approval_status IN ('none', 'pending_review', 'approved', 'invalidated')),
  approved_by_oid TEXT NULL,
  approved_by_name TEXT NULL,
  approved_at TIMESTAMPTZ NULL,
  invalidation_reason TEXT NULL,
  sequence_tasks JSONB NOT NULL DEFAULT '[]'::jsonb,
  contact_history JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 12. Per-User Material Update Read State (keeps shared data separate)
CREATE TABLE IF NOT EXISTS cyber_user_read_states (
  user_oid TEXT NOT NULL,
  incident_id TEXT NOT NULL REFERENCES cyber_incidents(id) ON DELETE CASCADE,
  last_seen_material_version INTEGER NOT NULL DEFAULT 0,
  last_viewed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_oid, incident_id)
);

-- 13. Targeted Follow-up Intelligence Watch Queue
CREATE TABLE IF NOT EXISTS cyber_followup_jobs (
  incident_id TEXT PRIMARY KEY REFERENCES cyber_incidents(id) ON DELETE CASCADE,
  company_id TEXT NULL REFERENCES cyber_companies(id) ON DELETE SET NULL,
  watch_enabled BOOLEAN NOT NULL DEFAULT true,
  watch_reason TEXT NOT NULL DEFAULT '',
  cadence_tier TEXT NOT NULL DEFAULT 'daily_14d',
  paused BOOLEAN NOT NULL DEFAULT false,
  pause_reason TEXT NULL,
  last_checked_at TIMESTAMPTZ NULL,
  next_review_at TIMESTAMPTZ NULL,
  horizon_ends_at TIMESTAMPTZ NULL,
  manual_extended BOOLEAN NOT NULL DEFAULT false,
  last_query_used TEXT NULL,
  last_status TEXT NOT NULL DEFAULT 'pending',
  last_error TEXT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_cyber_followup_due
  ON cyber_followup_jobs(watch_enabled, paused, next_review_at ASC)
  WHERE watch_enabled = true AND paused = false;

-- 14. Deduplicated Incident Notifications Log
CREATE TABLE IF NOT EXISTS cyber_notification_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_id TEXT NOT NULL REFERENCES cyber_incidents(id) ON DELETE CASCADE,
  update_id TEXT NULL,
  material_version INTEGER NOT NULL DEFAULT 1,
  notification_type TEXT NOT NULL,
  recipient_oid TEXT NOT NULL,
  title TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (incident_id, material_version, notification_type, recipient_oid)
);

-- 15. Merge & Split Audit Trail
CREATE TABLE IF NOT EXISTS cyber_incident_merge_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_incident_id TEXT NOT NULL,
  target_incident_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('merge', 'split')),
  actor_oid TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 16. Non-destructive seeding of cyber_incident_articles from existing cyber_incident_sources
INSERT INTO cyber_incident_articles
  (id, incident_id, canonical_url, publisher, source_type, title, published_at, discovered_at, relationship, review_status)
SELECT
  s.id,
  s.incident_id,
  s.canonical_url,
  s.source_name,
  CASE
    WHEN s.canonical_url ~* '\.(gov|mil|edu)(/|$)|sec\.gov|hhs\.gov|cert-' THEN 'primary'
    WHEN s.source_name ~* 'ransomware\.live|ransomlook|ransomwatch' THEN 'attacker_claim'
    WHEN s.source_name ~* 'reddit|mastodon|hacker news' THEN 'social'
    WHEN s.canonical_url ~* 'news\.google\.com' THEN 'syndicated'
    ELSE 'independent_reporting'
  END,
  s.title,
  s.published_at_utc,
  s.published_at_utc,
  'initial',
  'accepted'
FROM cyber_incident_sources s
ON CONFLICT (incident_id, canonical_url) DO NOTHING;
