-- 014_cyber_incidents_dedupe.sql
-- Safely merges any historical duplicate (kind, group_key) incident clusters without losing bookmarks, sources, or deep briefs,
-- and adds a permanent unique index so overlapping digest workers can never create duplicate rows again.

CREATE TEMP TABLE IF NOT EXISTS _ci_dedupe_map (
  loser_id TEXT PRIMARY KEY,
  keep_id TEXT NOT NULL
) ON COMMIT DROP;

TRUNCATE TABLE _ci_dedupe_map;

WITH ranked AS (
  SELECT
    ci.id,
    ci.kind,
    ci.group_key,
    FIRST_VALUE(ci.id) OVER (
      PARTITION BY ci.kind, ci.group_key
      ORDER BY
        EXISTS (SELECT 1 FROM saved_cyber_incidents sci WHERE sci.incident_id = ci.id) DESC,
        (ci.deep_brief_status = 'ready') DESC,
        ci.source_count DESC,
        ci.first_seen_at ASC,
        ci.id ASC
    ) AS keep_id
  FROM cyber_incidents ci
)
INSERT INTO _ci_dedupe_map (loser_id, keep_id)
SELECT id, keep_id
FROM ranked
WHERE id <> keep_id;

-- 1. Preserve all user bookmarks onto keep_id safely
DELETE FROM saved_cyber_incidents s
USING _ci_dedupe_map m
WHERE s.incident_id = m.loser_id
  AND EXISTS (
    SELECT 1 FROM saved_cyber_incidents k
    WHERE k.owner_oid = s.owner_oid AND k.incident_id = m.keep_id
  );

DELETE FROM saved_cyber_incidents s
USING (
  SELECT sub.id
  FROM (
    SELECT s2.id,
           ROW_NUMBER() OVER (PARTITION BY s2.owner_oid, m2.keep_id ORDER BY s2.saved_at ASC, s2.id ASC) AS rn
    FROM saved_cyber_incidents s2
    JOIN _ci_dedupe_map m2 ON s2.incident_id = m2.loser_id
  ) sub
  WHERE sub.rn > 1
) dup_saved
WHERE s.id = dup_saved.id;

UPDATE saved_cyber_incidents s
SET incident_id = m.keep_id
FROM _ci_dedupe_map m
WHERE s.incident_id = m.loser_id;

-- 2. Reassign all unique source links onto keep_id safely
DELETE FROM cyber_incident_sources s
USING _ci_dedupe_map m
WHERE s.incident_id = m.loser_id
  AND EXISTS (
    SELECT 1 FROM cyber_incident_sources k
    WHERE k.incident_id = m.keep_id AND k.canonical_url = s.canonical_url
  );

DELETE FROM cyber_incident_sources s
USING (
  SELECT sub.id
  FROM (
    SELECT s2.id,
           ROW_NUMBER() OVER (PARTITION BY m2.keep_id, s2.canonical_url ORDER BY s2.published_at_utc DESC, s2.id ASC) AS rn
    FROM cyber_incident_sources s2
    JOIN _ci_dedupe_map m2 ON s2.incident_id = m2.loser_id
  ) sub
  WHERE sub.rn > 1
) dup_src
WHERE s.id = dup_src.id;

UPDATE cyber_incident_sources s
SET incident_id = m.keep_id
FROM _ci_dedupe_map m
WHERE s.incident_id = m.loser_id;

-- 3. Re-point raw ingested item references to the surviving cluster
UPDATE incident_raw_items r
SET incident_id = m.keep_id
FROM _ci_dedupe_map m
WHERE r.incident_id = m.loser_id;

-- 4. Roll up best dossier metadata, earliest dates, highest severity, and exact source_count onto keep_id
WITH keepers AS (
  SELECT DISTINCT keep_id FROM _ci_dedupe_map
),
best_brief AS (
  SELECT DISTINCT ON (m.keep_id)
    m.keep_id,
    ci.victim,
    ci.title,
    ci.sector,
    ci.country,
    ci.first_public_disclosure,
    ci.material_update_date,
    ci.verified_attack_facts,
    ci.updates_detail,
    ci.disruption_downtime,
    ci.recovery_status,
    ci.not_confirmed,
    ci.official_source_url,
    ci.additional_source_urls,
    ci.resoc_operational_fit,
    ci.buyer_role_suggested,
    ci.people_to_contact,
    ci.outreach_sensitivity,
    ci.outreach_sensitivity_reason,
    ci.next_action,
    ci.deep_brief_status,
    ci.deep_brief_updated_at
  FROM (
    SELECT k.keep_id, k.keep_id AS member_id FROM keepers k
    UNION ALL
    SELECT m.keep_id, m.loser_id AS member_id FROM _ci_dedupe_map m
  ) m
  JOIN cyber_incidents ci ON ci.id = m.member_id
  ORDER BY
    m.keep_id,
    (ci.deep_brief_status = 'ready') DESC,
    ci.source_count DESC,
    ci.first_seen_at ASC
),
agg AS (
  SELECT
    m.keep_id,
    MIN(ci.incident_date) AS min_incident_date,
    MIN(ci.reported_date) AS min_reported_date,
    MIN(ci.first_seen_at) AS min_first_seen_at,
    MAX(ci.last_seen_at) AS max_last_seen_at,
    BOOL_OR(ci.is_material) AS any_material,
    MAX(CASE ci.severity WHEN 'critical' THEN 4 WHEN 'high' THEN 3 WHEN 'medium' THEN 2 ELSE 1 END) AS max_sev_rank,
    STRING_AGG(DISTINCT NULLIF(trim(ci.notes), ''), E'\n') AS merged_notes
  FROM (
    SELECT k.keep_id, k.keep_id AS member_id FROM keepers k
    UNION ALL
    SELECT m.keep_id, m.loser_id AS member_id FROM _ci_dedupe_map m
  ) m
  JOIN cyber_incidents ci ON ci.id = m.member_id
  GROUP BY m.keep_id
)
UPDATE cyber_incidents ci
SET
  incident_date = COALESCE(agg.min_incident_date, ci.incident_date),
  reported_date = LEAST(ci.reported_date, agg.min_reported_date),
  first_seen_at = LEAST(ci.first_seen_at, agg.min_first_seen_at),
  last_seen_at = GREATEST(ci.last_seen_at, agg.max_last_seen_at),
  is_material = COALESCE(agg.any_material, ci.is_material),
  severity = CASE agg.max_sev_rank WHEN 4 THEN 'critical' WHEN 3 THEN 'high' WHEN 2 THEN 'medium' ELSE 'low' END,
  notes = COALESCE(NULLIF(agg.merged_notes, ''), ci.notes),
  victim = CASE WHEN ci.deep_brief_status <> 'ready' AND bb.deep_brief_status = 'ready' THEN bb.victim ELSE ci.victim END,
  title = CASE WHEN ci.deep_brief_status <> 'ready' AND bb.deep_brief_status = 'ready' THEN bb.title ELSE ci.title END,
  sector = CASE WHEN ci.deep_brief_status <> 'ready' AND bb.deep_brief_status = 'ready' THEN bb.sector ELSE ci.sector END,
  country = CASE WHEN ci.deep_brief_status <> 'ready' AND bb.deep_brief_status = 'ready' THEN bb.country ELSE ci.country END,
  first_public_disclosure = CASE WHEN ci.deep_brief_status <> 'ready' AND bb.deep_brief_status = 'ready' THEN bb.first_public_disclosure ELSE ci.first_public_disclosure END,
  material_update_date = CASE WHEN ci.deep_brief_status <> 'ready' AND bb.deep_brief_status = 'ready' THEN bb.material_update_date ELSE ci.material_update_date END,
  verified_attack_facts = CASE WHEN ci.deep_brief_status <> 'ready' AND bb.deep_brief_status = 'ready' THEN bb.verified_attack_facts ELSE ci.verified_attack_facts END,
  updates_detail = CASE WHEN ci.deep_brief_status <> 'ready' AND bb.deep_brief_status = 'ready' THEN bb.updates_detail ELSE ci.updates_detail END,
  disruption_downtime = CASE WHEN ci.deep_brief_status <> 'ready' AND bb.deep_brief_status = 'ready' THEN bb.disruption_downtime ELSE ci.disruption_downtime END,
  recovery_status = CASE WHEN ci.deep_brief_status <> 'ready' AND bb.deep_brief_status = 'ready' THEN bb.recovery_status ELSE ci.recovery_status END,
  not_confirmed = CASE WHEN ci.deep_brief_status <> 'ready' AND bb.deep_brief_status = 'ready' THEN bb.not_confirmed ELSE ci.not_confirmed END,
  official_source_url = COALESCE(NULLIF(ci.official_source_url, ''), bb.official_source_url),
  additional_source_urls = COALESCE(NULLIF(ci.additional_source_urls, ''), bb.additional_source_urls),
  resoc_operational_fit = COALESCE(NULLIF(ci.resoc_operational_fit, ''), bb.resoc_operational_fit),
  buyer_role_suggested = CASE WHEN ci.deep_brief_status <> 'ready' AND bb.deep_brief_status = 'ready' THEN bb.buyer_role_suggested ELSE ci.buyer_role_suggested END,
  people_to_contact = CASE WHEN ci.deep_brief_status <> 'ready' AND bb.deep_brief_status = 'ready' THEN bb.people_to_contact ELSE ci.people_to_contact END,
  outreach_sensitivity = CASE WHEN ci.deep_brief_status <> 'ready' AND bb.deep_brief_status = 'ready' THEN bb.outreach_sensitivity ELSE ci.outreach_sensitivity END,
  outreach_sensitivity_reason = CASE WHEN ci.deep_brief_status <> 'ready' AND bb.deep_brief_status = 'ready' THEN bb.outreach_sensitivity_reason ELSE ci.outreach_sensitivity_reason END,
  next_action = CASE WHEN ci.deep_brief_status <> 'ready' AND bb.deep_brief_status = 'ready' THEN bb.next_action ELSE ci.next_action END,
  deep_brief_status = CASE WHEN ci.deep_brief_status <> 'ready' AND bb.deep_brief_status = 'ready' THEN bb.deep_brief_status ELSE ci.deep_brief_status END,
  deep_brief_updated_at = COALESCE(ci.deep_brief_updated_at, bb.deep_brief_updated_at),
  source_count = GREATEST(1, (SELECT count(*)::int FROM cyber_incident_sources s WHERE s.incident_id = ci.id))
FROM agg
JOIN best_brief bb ON bb.keep_id = agg.keep_id
WHERE ci.id = agg.keep_id;

-- 5. Remove duplicate rows now that all child records & fields are merged
DELETE FROM cyber_incidents ci
USING _ci_dedupe_map m
WHERE ci.id = m.loser_id;

-- 6. Permanent database-level unique constraint across (kind, group_key)
CREATE UNIQUE INDEX IF NOT EXISTS uniq_cyber_incidents_kind_group_key
  ON cyber_incidents(kind, group_key);
