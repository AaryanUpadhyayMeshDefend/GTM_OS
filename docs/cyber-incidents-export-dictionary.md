# MeshDefend Cyber Incidents — Data Dictionary & CSV Export Contracts

All CSV exports use **UTF-8 encoding (with BOM)**, real column headers in Row 1 (no decorative header rows on v2 GTM exports), ISO 8601 timestamps/dates (UTC storage), empty cells (`""`) for `null` values, `; ` separator for multi-value lists, and spreadsheet formula-injection neutralization (`'=` / `'@` / `'+` / `'-` prefixing on risky text cells).

Private bookmarks (`visibility = 'private'`) and internal team comments (`entity_comments`, private notes) are **excluded by default** from all GTM exports.

---

## 1. Export Types (`GET /api/cyber-incidents/export.csv?type=...&scope=...`)

| `type` parameter | Description | Granularity |
|---|---|---|
| `opportunities` | Canonical GTM sales queue opportunities (`company_id` groups multiple incidents for the same company) | One row per incident |
| `updates` | Append-only chronological incident updates ledger (`NEW_INCIDENT`, `MATERIAL_UPDATE`, `CORRECTION`, `CONFLICT`, etc.) | One row per update |
| `evidence` | Traceable claim-to-evidence-to-source citation links | One row per evidence item |
| `legacy` *(default when omitted)* | Legacy 18-column ResOC intelligence sheet retained for backward integration compatibility | One row per incident |

### Export Scope (`scope` parameter)
- `filtered` *(default)*: Exports rows matching the active queue filters and view.
- `selected`: Exports only the incident IDs passed via `?ids=id1,id2,...` (including associated updates/evidence for `updates`/`evidence` exports).
- `all`: Exports all authorized non-merged records visible to the caller's workspace.

---

## 2. Enum Dictionaries

### `incident_verification` (`verification_status`)
- `CONFIRMED`: Credible primary disclosure or corroborated independent reporting confirms the event.
- `REPORTED`: Credible secondary reporting describes the event, pending primary corroboration.
- `CLAIMED`: Attacker leak-site or tracker claim only (`ransomware.live`, `Ransomlook`, `Ransomwatch`, unverified social).
- `SUSPECTED`: Investigation or suspicion only.
- `CONTESTED`: Material facts conflict across sources and await review.
- `UNKNOWN`: Insufficient evidence.

### `business_impact_status`
- `CONFIRMED`: Specific affected business services, applications, or operational disruption evidenced.
- `POSSIBLE`: Credible warning or uncorroborated operational disruption indication.
- `EXPLICITLY_NONE`: Credible disclosure confirms operations remained unaffected.
- `UNKNOWN`: Not disclosed / insufficient evidence (AI `none_reported` maps here, never to `EXPLICITLY_NONE`).

### `recovery_status` (`recovery_status_enum`)
- `ACTIVE_DISRUPTION` | `RECOVERING` | `PARTIALLY_RESTORED` | `RESTORED` | `NO_DISRUPTION_CONFIRMED` | `UNKNOWN`

### `current_relevance` & `strategic_relevance`
- `HIGH`: Evidenced operational consequence matches an active `current` or `scoped` MeshDefend capability (`strategic_relevance` tracks `roadmap` capability themes separately and never upgrades `current_relevance`).
- `POTENTIAL`: Plausible operational fit missing confirmation, impact details, or prerequisites.
- `NONE`: Out-of-scope standalone issue (phishing, EDR/malware only, CVE advisory, mitigated DDoS, confidentiality-only breach/settlement without operational resilience signal).
- `UNKNOWN`: Processing incomplete or insufficient evidence.

### `icp_fit`
- `STRONG`: Resolved enterprise matching workspace region (`US`, `IN`, `ID` default) & scale (`500+` employees default) or approved exception.
- `MODERATE`: Plausible fit requiring scale/region/partner confirmation.
- `POOR`: Consumer-only or mismatched target.
- `UNKNOWN`: Entity or core firmographics unresolved.

### `commercial_priority` (separate from outreach timing)
- `P1` | `P2` | `P3` | `EXCLUDED` | `UNRATED`

### `recommended_next_action` (server-enforced via 9 mandatory gates)
- `OUTREACH_READY`: All 9 readiness gates passed — eligible for human claim, draft review, and approval (never auto-sends).
- `INVESTIGATE`: Plausible/strong fit missing verifiable evidence, entity resolution, ICP, recovery status, or verified contact route.
- `MONITOR`: Monitoring for material developments.
- `DEFER`: Temporarily blocked by active disruption, cooling-off period (`7d` post-stabilization default), sensitivity, suppression, or active teammate claim.
- `ARCHIVE`: No current product fit, poor ICP, stale with no trigger, or manually archived.
- `UNCLASSIFIED`: Extraction or assessment pending/failed.

### `engagement_status` (human-owned workflow state)
- `UNCLAIMED` | `CLAIMED` | `DRAFT_PENDING_REVIEW` | `APPROVED_FOR_OUTREACH` | `CONTACTED` | `RESPONDED` | `MEETING_BOOKED` | `NURTURE` | `CLOSED` | `DO_NOT_CONTACT`
