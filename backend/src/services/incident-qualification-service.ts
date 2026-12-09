import { randomUUID, createHash } from "node:crypto";
import { ChatOpenAI } from "@langchain/openai";
import type { Pool } from "pg";
import {
  ARTICLE_EXTRACTION_SYSTEM_PROMPT,
  computeContentHash,
  DEFAULT_CAPABILITY_REGISTRY,
  DEFAULT_WORKSPACE_CONFIG,
  deriveEvidenceConfidence,
  deriveVerificationStatus,
  evaluateCompanyIcpFit,
  evaluateMeshDefendRelevance,
  evaluateQualificationGates,
  EXTRACTION_PROMPT_VERSION,
  hasExplicitNoOperationalDisruption,
  INCIDENT_SYNTHESIS_SYSTEM_PROMPT,
  isNonEntityOrGenericVictim,
  mapExtractionImpactStatus,
  mapExtractionRecoveryStatus,
  mergeRecoveryNonRegressive,
  sanitizeUntrustedArticleText,
  stripNegatedOperationalClauses,
  suggestBuyerRolesForUseCase,
  SYNTHESIS_PROMPT_VERSION,
  SynthesisAssessmentSchema,
  truncateToWordLimit,
  validateAndSanitizeExtraction,
  buildSafeOutreachDraft,
  classifySourceFamily,
  type ArticleExtractionPayload,
  type BusinessImpactStatus,
  type CapabilityDefinition,
  type CapabilityMatch,
  type CommercialPriority,
  type CyberIncidentWorkspaceConfig,
  type EngagementStatus,
  type EvidenceConfidence,
  type IcpFitLevel,
  type IncidentTypeV2,
  type OutreachSensitivityLevel,
  type RecommendedNextAction,
  type RecoveryStatusEnum,
  type RelevanceLevel,
  type RoutingCategory,
  type SourceTypeFamily,
  type SynthesisAssessmentPayload,
  type UpdateClassification,
  type VerificationStatus,
} from "../lib/incident-qualification.js";
import {
  canonicalizeIncidentUrl,
  computeSyndicationGroupId,
  normalizeIncidentCountry,
  normalizeTitleForDedupe,
  normalizeVictimName,
  slugifyGroupKey,
  stripHtmlToSnippet,
  toIsoDateOnly,
  tokenSetRatio,
} from "../lib/incident-utils.js";
import {
  buildGroqModelLanes,
  chatClientConfig,
  extractModelTextContent,
  modelFor,
  parseGroqJsonObjectPayload,
  resolveGroqEnrichModels,
  runWithGroqPool,
  stripReasoningBlocks,
} from "../lib/llm.js";
import { isCooldownActive, normalizeCompanyKey } from "../lib/team-outreach.js";
import { ssrfSafeHttpsResponse } from "../lib/rfp-ssrf.js";
import { validatePublicHttpsUrl } from "./blog-crawler.js";

// ============================================================================
// Workspace Config & Versioned Capability Registry Loaders / Editors
// ============================================================================

export async function loadWorkspaceConfig(pool: Pool): Promise<CyberIncidentWorkspaceConfig> {
  try {
    const res = await pool.query<any>(
      `SELECT id, priority_regions, preferred_employee_min, priority_sectors,
              cooling_off_days, freshness_horizon_days, followup_daily_days,
              followup_3d_until_days, followup_weekly_until_days,
              enable_sales_queue_default, disable_auto_outreach_readiness,
              approved_outreach_sequence, config_version
         FROM cyber_incident_config
        WHERE id = 'default'
        LIMIT 1`,
    );
    const row = res.rows[0];
    if (!row) return DEFAULT_WORKSPACE_CONFIG;
    return {
      id: row.id,
      priority_regions: Array.isArray(row.priority_regions) ? row.priority_regions : DEFAULT_WORKSPACE_CONFIG.priority_regions,
      preferred_employee_min: Number(row.preferred_employee_min ?? 500),
      priority_sectors: Array.isArray(row.priority_sectors) ? row.priority_sectors : DEFAULT_WORKSPACE_CONFIG.priority_sectors,
      cooling_off_days: Number(row.cooling_off_days ?? 7),
      freshness_horizon_days: Number(row.freshness_horizon_days ?? 90),
      followup_daily_days: Number(row.followup_daily_days ?? 14),
      followup_3d_until_days: Number(row.followup_3d_until_days ?? 30),
      followup_weekly_until_days: Number(row.followup_weekly_until_days ?? 90),
      enable_sales_queue_default: Boolean(row.enable_sales_queue_default ?? true),
      disable_auto_outreach_readiness: Boolean(row.disable_auto_outreach_readiness ?? false),
      approved_outreach_sequence: Array.isArray(row.approved_outreach_sequence)
        ? row.approved_outreach_sequence
        : DEFAULT_WORKSPACE_CONFIG.approved_outreach_sequence,
      config_version: Number(row.config_version ?? 1),
    };
  } catch {
    return DEFAULT_WORKSPACE_CONFIG;
  }
}

export async function updateWorkspaceConfig(
  pool: Pool,
  patch: Partial<CyberIncidentWorkspaceConfig>,
  actorOid: string,
): Promise<CyberIncidentWorkspaceConfig> {
  const current = await loadWorkspaceConfig(pool);
  const merged: CyberIncidentWorkspaceConfig = {
    ...current,
    ...patch,
    priority_regions: Array.isArray(patch.priority_regions)
      ? patch.priority_regions.map((r) => normalizeIncidentCountry(r)).filter(Boolean)
      : current.priority_regions,
    preferred_employee_min:
      typeof patch.preferred_employee_min === "number" && patch.preferred_employee_min >= 1
        ? Math.round(patch.preferred_employee_min)
        : current.preferred_employee_min,
    cooling_off_days:
      typeof patch.cooling_off_days === "number" && patch.cooling_off_days >= 0 && patch.cooling_off_days <= 90
        ? Math.round(patch.cooling_off_days)
        : current.cooling_off_days,
    freshness_horizon_days:
      typeof patch.freshness_horizon_days === "number" && patch.freshness_horizon_days >= 7 && patch.freshness_horizon_days <= 365
        ? Math.round(patch.freshness_horizon_days)
        : current.freshness_horizon_days,
    config_version: current.config_version + 1,
  };

  await pool.query(
    `INSERT INTO cyber_incident_config
       (id, priority_regions, preferred_employee_min, priority_sectors,
        cooling_off_days, freshness_horizon_days, followup_daily_days,
        followup_3d_until_days, followup_weekly_until_days,
        enable_sales_queue_default, disable_auto_outreach_readiness,
        approved_outreach_sequence, config_version, updated_by_oid, updated_at)
     VALUES ('default', $1::jsonb, $2, $3::jsonb, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12, $13, NOW())
     ON CONFLICT (id) DO UPDATE
       SET priority_regions = EXCLUDED.priority_regions,
           preferred_employee_min = EXCLUDED.preferred_employee_min,
           priority_sectors = EXCLUDED.priority_sectors,
           cooling_off_days = EXCLUDED.cooling_off_days,
           freshness_horizon_days = EXCLUDED.freshness_horizon_days,
           followup_daily_days = EXCLUDED.followup_daily_days,
           followup_3d_until_days = EXCLUDED.followup_3d_until_days,
           followup_weekly_until_days = EXCLUDED.followup_weekly_until_days,
           enable_sales_queue_default = EXCLUDED.enable_sales_queue_default,
           disable_auto_outreach_readiness = EXCLUDED.disable_auto_outreach_readiness,
           approved_outreach_sequence = EXCLUDED.approved_outreach_sequence,
           config_version = cyber_incident_config.config_version + 1,
           updated_by_oid = EXCLUDED.updated_by_oid,
           updated_at = NOW()`,
    [
      JSON.stringify(merged.priority_regions),
      merged.preferred_employee_min,
      JSON.stringify(merged.priority_sectors),
      merged.cooling_off_days,
      merged.freshness_horizon_days,
      merged.followup_daily_days,
      merged.followup_3d_until_days,
      merged.followup_weekly_until_days,
      merged.enable_sales_queue_default,
      merged.disable_auto_outreach_readiness,
      JSON.stringify(merged.approved_outreach_sequence),
      merged.config_version,
      actorOid,
    ],
  );

  return loadWorkspaceConfig(pool);
}

export async function loadCapabilityRegistry(pool: Pool): Promise<CapabilityDefinition[]> {
  try {
    const res = await pool.query<any>(
      `SELECT id, label, availability, description, addressable_signals,
              boundaries, supported_integrations, prerequisites, active, registry_version
         FROM cyber_capability_registry
        ORDER BY CASE availability WHEN 'current' THEN 1 WHEN 'scoped' THEN 2 ELSE 3 END, id ASC`,
    );
    if (!res.rows.length) return DEFAULT_CAPABILITY_REGISTRY;
    return res.rows.map((r: any) => ({
      id: r.id,
      label: r.label,
      availability: r.availability,
      description: r.description,
      addressable_signals: Array.isArray(r.addressable_signals) ? r.addressable_signals : [],
      boundaries: r.boundaries || "",
      supported_integrations: Array.isArray(r.supported_integrations) ? r.supported_integrations : [],
      prerequisites: r.prerequisites || "",
      active: Boolean(r.active ?? true),
      registry_version: Number(r.registry_version ?? 1),
    }));
  } catch {
    return DEFAULT_CAPABILITY_REGISTRY;
  }
}

export function slugifyCapabilityId(raw: string): string {
  const clean = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/^[^a-z]+/, "");
  return (clean || `cap_${Date.now().toString(36)}`).slice(0, 64);
}

function mapCapabilityRow(r: any): CapabilityDefinition {
  return {
    id: r.id,
    label: r.label,
    availability: r.availability,
    description: r.description,
    addressable_signals: Array.isArray(r.addressable_signals) ? r.addressable_signals : [],
    boundaries: r.boundaries || "",
    supported_integrations: Array.isArray(r.supported_integrations) ? r.supported_integrations : [],
    prerequisites: r.prerequisites || "",
    active: Boolean(r.active ?? true),
    registry_version: Number(r.registry_version ?? 1),
  };
}

export async function createCapabilityDefinition(
  pool: Pool,
  cap: Omit<CapabilityDefinition, "id" | "registry_version"> & { id?: string },
  actorOid: string,
): Promise<CapabilityDefinition> {
  const id = cap.id?.trim() || slugifyCapabilityId(cap.label);
  const res = await pool.query<any>(
    `INSERT INTO cyber_capability_registry
       (id, label, availability, description, addressable_signals, boundaries,
        supported_integrations, prerequisites, active, registry_version, updated_by_oid, updated_at)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7::jsonb, $8, $9, 1, $10, NOW())
     RETURNING id, label, availability, description, addressable_signals, boundaries,
               supported_integrations, prerequisites, active, registry_version`,
    [
      id,
      cap.label,
      cap.availability,
      cap.description,
      JSON.stringify(cap.addressable_signals ?? []),
      cap.boundaries ?? "",
      JSON.stringify(cap.supported_integrations ?? []),
      cap.prerequisites ?? "",
      cap.active !== false,
      actorOid,
    ],
  );
  return mapCapabilityRow(res.rows[0]!);
}

export async function deleteCapabilityDefinition(
  pool: Pool,
  id: string,
): Promise<{ deleted: boolean; id: string; label?: string; reason?: "not_found" | "last_remaining" }> {
  const existingRes = await pool.query<{ id: string; label: string }>(
    `SELECT id, label FROM cyber_capability_registry WHERE id = $1 LIMIT 1`,
    [id],
  );
  if (!existingRes.rows[0]) {
    return { deleted: false, id, reason: "not_found" };
  }
  const countRes = await pool.query<{ cnt: number }>(`SELECT count(*)::int AS cnt FROM cyber_capability_registry`);
  const existingCount = Number(countRes.rows[0]?.cnt ?? 0);
  if (existingCount <= 1) {
    return { deleted: false, id, label: existingRes.rows[0].label, reason: "last_remaining" };
  }
  const res = await pool.query<{ id: string; label: string }>(
    `DELETE FROM cyber_capability_registry WHERE id = $1 RETURNING id, label`,
    [id],
  );
  if (!res.rows[0]) {
    return { deleted: false, id, reason: "not_found" };
  }
  return {
    deleted: true,
    id: res.rows[0].id,
    label: res.rows[0].label,
  };
}

export async function upsertCapabilityDefinition(
  pool: Pool,
  cap: Omit<CapabilityDefinition, "registry_version">,
  actorOid: string,
): Promise<CapabilityDefinition> {
  const res = await pool.query<any>(
    `INSERT INTO cyber_capability_registry
       (id, label, availability, description, addressable_signals, boundaries,
        supported_integrations, prerequisites, active, registry_version, updated_by_oid, updated_at)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7::jsonb, $8, $9, 1, $10, NOW())
     ON CONFLICT (id) DO UPDATE
       SET label = EXCLUDED.label,
           availability = EXCLUDED.availability,
           description = EXCLUDED.description,
           addressable_signals = EXCLUDED.addressable_signals,
           boundaries = EXCLUDED.boundaries,
           supported_integrations = EXCLUDED.supported_integrations,
           prerequisites = EXCLUDED.prerequisites,
           active = EXCLUDED.active,
           registry_version = cyber_capability_registry.registry_version + 1,
           updated_by_oid = EXCLUDED.updated_by_oid,
           updated_at = NOW()
     RETURNING id, label, availability, description, addressable_signals, boundaries,
               supported_integrations, prerequisites, active, registry_version`,
    [
      cap.id,
      cap.label,
      cap.availability,
      cap.description,
      JSON.stringify(cap.addressable_signals ?? []),
      cap.boundaries ?? "",
      JSON.stringify(cap.supported_integrations ?? []),
      cap.prerequisites ?? "",
      cap.active !== false,
      actorOid,
    ],
  );
  return mapCapabilityRow(res.rows[0]!);
}

// ============================================================================
// Company Resolution & ICP Persistence (Spec §4.1 & §6.3)
// ============================================================================

export async function resolveOrCreateCompany(
  pool: Pool,
  input: {
    name: string;
    domain?: string | null;
    country?: string | null;
    industry?: string | null;
    employeeBand?: string | null;
    config: CyberIncidentWorkspaceConfig;
    entityStatus?: "resolved" | "unresolved";
  },
): Promise<{
  companyId: string | null;
  resolutionStatus: "resolved" | "unresolved" | "ambiguous";
  companyRow: any | null;
}> {
  const cleanName = input.name.trim();
  if (!cleanName || isNonEntityOrGenericVictim(cleanName) || input.entityStatus === "unresolved") {
    return { companyId: null, resolutionStatus: "unresolved", companyRow: null };
  }
  const normalized = normalizeCompanyKey(cleanName) || normalizeVictimName(cleanName);
  if (!normalized || normalized.length < 2) {
    return { companyId: null, resolutionStatus: "unresolved", companyRow: null };
  }

  const existingRes = await pool.query<any>(
    `SELECT * FROM cyber_companies
      WHERE normalized_name = $1
         OR ($2::text IS NOT NULL AND lower(verified_domain) = lower($2))
         OR aliases ? $3
      ORDER BY CASE WHEN normalized_name = $1 THEN 0 ELSE 1 END
      LIMIT 2`,
    [normalized, input.domain ?? null, cleanName],
  );

  if (existingRes.rows.length > 1) {
    return {
      companyId: existingRes.rows[0].id,
      resolutionStatus: "ambiguous",
      companyRow: existingRes.rows[0],
    };
  }

  const existing = existingRes.rows[0];
  const hqCountry = normalizeIncidentCountry(input.country || existing?.hq_country || "Unknown");
  const industry = (input.industry && input.industry !== "Unknown" ? input.industry : existing?.industry) || "Unknown";
  const empBand = input.employeeBand ?? existing?.employee_band ?? null;
  const verifiedDomain =
    input.domain && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(input.domain)
      ? input.domain.toLowerCase()
      : existing?.verified_domain ?? null;

  const icpEval = evaluateCompanyIcpFit({
    entity_resolution_status: "resolved",
    hq_country: hqCountry,
    industry,
    employee_band: empBand,
    partner_route: existing?.partner_route ?? null,
    icp_exception_approved: Boolean(existing?.icp_exception_approved),
    config: input.config,
  });

  if (existing) {
    const upd = await pool.query<any>(
      `UPDATE cyber_companies
          SET verified_domain = COALESCE(verified_domain, $2),
              hq_country = CASE WHEN hq_country = 'Unknown' AND $3 <> 'Unknown' THEN $3 ELSE hq_country END,
              industry = CASE WHEN industry = 'Unknown' AND $4 <> 'Unknown' THEN $4 ELSE industry END,
              employee_band = COALESCE(employee_band, $5),
              icp_fit = $6,
              icp_reasons = $7::jsonb,
              updated_at = NOW()
        WHERE id = $1
        RETURNING *`,
      [existing.id, verifiedDomain, hqCountry, industry, empBand, icpEval.icp_fit, JSON.stringify(icpEval.reasons)],
    );
    return { companyId: existing.id, resolutionStatus: "resolved", companyRow: upd.rows[0] };
  }

  const companyId = `comp-${slugifyGroupKey(normalized).slice(0, 48)}-${randomUUID().slice(0, 6)}`;
  const ins = await pool.query<any>(
    `INSERT INTO cyber_companies
       (id, legal_name, display_name, normalized_name, aliases, verified_domain,
        domain_verification_source, industry, hq_country, employee_band, icp_fit, icp_reasons, crm_status)
     VALUES ($1, $2, $2, $3, $4::jsonb, $5, $6, $7, $8, $9, $10, $11::jsonb, 'unknown')
     ON CONFLICT (normalized_name) DO UPDATE
       SET updated_at = NOW()
     RETURNING *`,
    [
      companyId,
      cleanName,
      normalized,
      JSON.stringify([cleanName]),
      verifiedDomain,
      verifiedDomain ? "evidenced_source" : null,
      industry,
      hqCountry,
      empBand,
      icpEval.icp_fit,
      JSON.stringify(icpEval.reasons),
    ],
  );
  return { companyId: ins.rows[0].id, resolutionStatus: "resolved", companyRow: ins.rows[0] };
}

// ============================================================================
// Notification Deduplication & Emission (Spec §8 & §13)
// ============================================================================

export type IncidentNotificationType =
  | "P1_NEW"
  | "BUSINESS_IMPACT_NEW"
  | "RECOVERY_CHANGED"
  | "OUTREACH_READY_NEW"
  | "READINESS_REVOKED"
  | "POST_INCIDENT_INVESTMENT"
  | "CONFLICT_REVIEW_REQUIRED";

export async function emitDeduplicatedIncidentNotifications(
  pool: Pool,
  input: {
    incidentId: string;
    materialVersion: number;
    updateId?: string | null;
    events: Array<{
      type: IncidentNotificationType;
      title: string;
      body: string;
      priorityRecipients?: string[];
    }>;
  },
): Promise<number> {
  if (input.events.length === 0) return 0;

  let recipients: string[] = [];
  try {
    const recRes = await pool.query<{ entra_oid: string; mute_incident_alerts: boolean | null }>(
      `SELECT u.entra_oid,
              COALESCE((p.muted_types->>'cyber_incidents')::boolean, false) AS mute_incident_alerts
         FROM app_users u
         LEFT JOIN user_notification_prefs p ON p.user_oid = u.entra_oid
        WHERE u.active = true
        LIMIT 50`,
    );
    recipients = recRes.rows.filter((r) => !r.mute_incident_alerts).map((r) => r.entra_oid);
  } catch {
    return 0;
  }

  let sent = 0;
  for (const evt of input.events) {
    const targets = evt.priorityRecipients?.length ? evt.priorityRecipients : recipients;
    for (const recipientOid of targets) {
      if (!recipientOid) continue;
      try {
        const logRes = await pool.query<{ id: string }>(
          `INSERT INTO cyber_notification_log
             (incident_id, update_id, material_version, notification_type, recipient_oid, title)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (incident_id, material_version, notification_type, recipient_oid) DO NOTHING
           RETURNING id`,
          [input.incidentId, input.updateId ?? null, input.materialVersion, evt.type, recipientOid, evt.title],
        );
        if (!logRes.rowCount) continue;

        await pool.query(
          `INSERT INTO team_notifications
             (recipient_oid, actor_oid, kind, title, body, link_url, entity_type, entity_id)
           VALUES ($1, NULL, 'cyber_incident_signal', $2, $3, $4, 'cyber_incident', $5)`,
          [
            recipientOid,
            evt.title.slice(0, 180),
            evt.body.slice(0, 420),
            `/cyber-incidents?id=${encodeURIComponent(input.incidentId)}`,
            input.incidentId,
          ],
        );
        sent += 1;
      } catch {
        // Notification emission never aborts pipeline processing
      }
    }
  }
  return sent;
}

// ============================================================================
// Core Server Qualification Recompute & Approval Invalidation (Spec §6, §7, §8)
// ============================================================================

export async function recomputeIncidentQualification(
  pool: Pool,
  incidentId: string,
  opts?: {
    overrideRelevance?: RelevanceLevel;
    overrideIcpFit?: IcpFitLevel;
    overrideRationale?: string;
    reviewerOid?: string;
    postIncidentInitiative?: boolean;
    timingReviewApproved?: boolean;
    freshnessOverrideApproved?: boolean;
    notifyOnTransitions?: boolean;
    updateId?: string | null;
  },
): Promise<{
  incidentId: string;
  recommended_next_action: RecommendedNextAction;
  commercial_priority: CommercialPriority;
  current_relevance: RelevanceLevel;
  strategic_relevance: RelevanceLevel;
}> {
  const [incRes, config, registry] = await Promise.all([
    pool.query<any>(`SELECT * FROM cyber_incidents WHERE id = $1 LIMIT 1`, [incidentId]),
    loadWorkspaceConfig(pool),
    loadCapabilityRegistry(pool),
  ]);
  const inc = incRes.rows[0];
  if (!inc) throw new Error(`Incident not found: ${incidentId}`);

  const [evRes, artRes, companyRes, workflowRes] = await Promise.all([
    pool.query<any>(
      `SELECT * FROM cyber_incident_evidence WHERE incident_id = $1 AND is_active = true ORDER BY created_at DESC`,
      [incidentId],
    ),
    pool.query<any>(
      `SELECT * FROM cyber_incident_articles WHERE incident_id = $1 AND review_status <> 'rejected' ORDER BY published_at DESC NULLS LAST`,
      [incidentId],
    ),
    inc.company_id
      ? pool.query<any>(`SELECT * FROM cyber_companies WHERE id = $1 LIMIT 1`, [inc.company_id])
      : Promise.resolve({ rows: [] as any[] }),
    pool.query<any>(`SELECT * FROM cyber_incident_outreach_workflows WHERE incident_id = $1 LIMIT 1`, [incidentId]),
  ]);

  const company = companyRes.rows[0] ?? null;
  const workflow = workflowRes.rows[0] ?? null;
  const evidence = evRes.rows;
  const articles = artRes.rows;

  const companyKey = company?.normalized_name || normalizeCompanyKey(inc.victim || inc.victim_normalized || "");
  let activeLock: any = null;
  if (companyKey) {
    const lockRes = await pool.query<any>(
      `SELECT l.claimed_by_oid, COALESCE(NULLIF(u.display_name, ''), u.email, l.claimed_by_oid) AS claimed_by_name,
              l.claim_status, l.cooldown_until::text
         FROM account_outreach_locks l
         LEFT JOIN app_users u ON u.entra_oid = l.claimed_by_oid
        WHERE l.normalized_company = $1
        LIMIT 1`,
      [companyKey],
    );
    activeLock = lockRes.rows[0] ?? null;
  }

  const independentPublishers = new Set<string>();
  const sourceTypes: SourceTypeFamily[] = [];
  for (const a of articles) {
    const st = (a.source_type as SourceTypeFamily) || classifySourceFamily(a.publisher || "", a.canonical_url || "");
    sourceTypes.push(st);
    const groupKey = a.syndication_group_id || normalizeTitleForDedupe(a.publisher || a.canonical_url || "unknown");
    if (st === "primary" || st === "independent_reporting") {
      independentPublishers.add(`${a.publisher || "pub"}:${groupKey}`);
    }
  }
  const independentSourceCount = Math.max(
    independentPublishers.size,
    sourceTypes.some((s) => s === "primary" || s === "independent_reporting") ? 1 : 0,
  );
  const articleCount = Math.max(articles.length, 1);

  const hasUnresolvedConflict =
    articles.some((a: any) => a.relationship === "conflicting" && a.review_status !== "accepted") ||
    evidence.some((e: any) => e.assertion_status === "contradicted");

  const claims = evidence.map((e: any) => ({
    id: e.claim_id || e.id,
    claim_type: e.claim_type || "other",
    text: e.claim_text || e.excerpt || "",
    assertion: e.assertion_status || "reported",
    evidence_ids: [e.id],
  }));

  const verificationStatus: VerificationStatus =
    evidence.length > 0
      ? deriveVerificationStatus({
          claims,
          sourceTypes,
          hasUnresolvedConflict,
          independentSourceCount,
        })
      : (inc.verification_status as VerificationStatus) || "UNKNOWN";

  const evidenceConfidence: EvidenceConfidence = deriveEvidenceConfidence({
    verification: verificationStatus,
    sourceTypes,
    independentSourceCount,
    hasDirectExcerpts: evidence.some((e: any) => (e.excerpt || "").length >= 12),
    hasUnresolvedConflict,
  });

  const hasVerifiedEvidenceOrBrief =
    inc.deep_brief_status === "ready" || evidence.length > 0 || independentSourceCount > 0;
  const isLegacyInsufficient =
    inc.backfill_status === "legacy_insufficient_evidence" && !hasVerifiedEvidenceOrBrief;
  const processingStatus: "completed" | "pending" | "failed" | "legacy_insufficient_evidence" =
    isLegacyInsufficient
      ? "legacy_insufficient_evidence"
      : inc.backfill_status === "legacy_pending" && !hasVerifiedEvidenceOrBrief
        ? "pending"
        : "completed";

  let businessImpactStatus = (inc.business_impact_status || "UNKNOWN") as BusinessImpactStatus;
  let recoveryStatus = (inc.recovery_status_enum || "UNKNOWN") as RecoveryStatusEnum;
  const combinedStatusText = `${inc.disruption_downtime || ""} ${inc.factual_summary_short || inc.verified_attack_facts || inc.summary || ""} ${inc.recovery_status || ""}`;
  const positiveImpactCheck = stripNegatedOperationalClauses(combinedStatusText);
  if (
    hasExplicitNoOperationalDisruption(combinedStatusText) &&
    (businessImpactStatus === "UNKNOWN" ||
      !/\b(erp|sap|clinical|core\s+banking|billing\s+api|manufacturing|multiple\s+systems|backup\s+failure)\b/i.test(
        positiveImpactCheck,
      ))
  ) {
    businessImpactStatus = "EXPLICITLY_NONE";
    if (recoveryStatus === "UNKNOWN" || recoveryStatus === "ACTIVE_DISRUPTION") {
      recoveryStatus = "NO_DISRUPTION_CONFIRMED";
    }
  }

  const isExternalOutageFeed =
    /ioda\.inetintel\.cc\.gatech\.edu/i.test(`${inc.official_source_url || ""} ${inc.additional_source_urls || ""}`) ||
    articles.some((a: any) => /ioda|cloudflare radar/i.test(String(a.source_name || a.canonical_url || ""))) ||
    /\bIODA\s+(?:telemetry|explicitly\s+reports|reported|indicates|confirmed)\b/i.test(combinedStatusText);

  const effectiveRoutingCategory: RoutingCategory = isExternalOutageFeed
    ? "outage_lead"
    : ((inc.routing_category || inc.kind || "incident") as RoutingCategory);

  const postIncidentInitiative =
    Boolean(opts?.postIncidentInitiative) ||
    claims.some((c) => c.claim_type === "investment") ||
    /\b(resilience\s+(?:project|initiative|program|review)|post-incident\s+(?:review|investment)|recovery readiness\s+project|critical[- ]service mapping\s+initiative)\b/i.test(
      `${inc.factual_summary_short || inc.summary || ""} ${inc.updates_detail || ""}`,
    );

  const relevanceResult = evaluateMeshDefendRelevance({
    incident_type: (inc.incident_type_v2 || inc.attack_type || "unknown") as IncidentTypeV2,
    attack_type: inc.attack_type || null,
    title: inc.title || "",
    routing_category: effectiveRoutingCategory,
    verification_status: verificationStatus,
    business_impact_status: businessImpactStatus,
    business_impact_summary: inc.business_impact_short || inc.disruption_downtime || "",
    factual_summary: inc.factual_summary_short || inc.verified_attack_facts || inc.summary || "",
    affected_services: Array.isArray(inc.affected_services) ? inc.affected_services : [],
    affected_systems: Array.isArray(inc.affected_systems) ? inc.affected_systems : [],
    recovery_status: recoveryStatus,
    recovery_summary: inc.recovery_status || "",
    downtime_minutes: typeof inc.downtime_minutes === "number" ? inc.downtime_minutes : null,
    post_incident_initiative_evidenced: postIncidentInitiative,
    claims,
    registry,
    is_processing_incomplete: processingStatus === "pending",
  });

  const finalCurrentRelevance = opts?.overrideRelevance ?? relevanceResult.current_relevance;
  const finalStrategicRelevance = relevanceResult.strategic_relevance;

  const isUnresolvedOutagePing =
    effectiveRoutingCategory === "outage_lead" &&
    !company?.primary_domain &&
    company?.entity_resolution_status !== "manually_resolved";
  const isBlocklistedNonEntity =
    (isNonEntityOrGenericVictim(inc.victim) || isUnresolvedOutagePing) &&
    company?.entity_resolution_status !== "manually_resolved";
  const effectiveCompany = isBlocklistedNonEntity ? null : company;
  const entityResolutionStatus = (
    isBlocklistedNonEntity
      ? "unresolved"
      : inc.entity_resolution_status || (effectiveCompany ? "resolved" : "unresolved")
  ) as "resolved" | "unresolved" | "ambiguous";
  const icpEval = effectiveCompany
    ? evaluateCompanyIcpFit({
        entity_resolution_status: entityResolutionStatus,
        hq_country: effectiveCompany.hq_country || inc.country || "Unknown",
        industry: effectiveCompany.industry || inc.sector || "Unknown",
        employee_band: effectiveCompany.employee_band ?? null,
        partner_route: effectiveCompany.partner_route ?? null,
        icp_exception_approved: Boolean(effectiveCompany.icp_exception_approved),
        config,
      })
    : { icp_fit: "UNKNOWN" as IcpFitLevel, reasons: ["Company entity unresolved."] };
  const finalIcpFit = opts?.overrideIcpFit ?? icpEval.icp_fit;

  // Determine outreach sensitivity conservatively on server (Spec §6.5)
  const safetyCrisisRegex = /\b(patient safety|life[- ]safety|emergency room|ambulance diverted|911 outage|critical infrastructure danger|hospital diverted|vulnerable people)\b/i;
  const isSafetySensitive = safetyCrisisRegex.test(
    `${inc.factual_summary_short || inc.summary || ""} ${inc.business_impact_short || ""}`,
  );
  const activeCrisisStates: RecoveryStatusEnum[] = ["ACTIVE_DISRUPTION", "RECOVERING", "PARTIALLY_RESTORED"];
  let sensitivity: OutreachSensitivityLevel = "MODERATE";
  if (activeCrisisStates.includes(recoveryStatus) || isSafetySensitive) {
    sensitivity = "HIGH";
  } else if (
    (recoveryStatus === "RESTORED" || recoveryStatus === "NO_DISRUPTION_CONFIRMED") &&
    verificationStatus === "CONFIRMED" &&
    !hasUnresolvedConflict
  ) {
    sensitivity = "LOW";
  }

  const verifiedContactsCount = Array.isArray(workflow?.verified_contacts) ? workflow.verified_contacts.length : 0;
  const outreachRoute =
    workflow?.outreach_route ||
    (effectiveCompany?.warm_intro_route ? "warm_intro" : effectiveCompany?.partner_route ? "partner" : verifiedContactsCount > 0 ? "direct_verified" : "unverified");

  const hasLegacyRoleLabel = Boolean(
    inc.buyer_role_suggested &&
      /Incident Response|Head of Fraud Prevention|SUGGESTED JOB TITLES/i.test(inc.buyer_role_suggested),
  );
  const buyerRoles =
    finalCurrentRelevance === "NONE"
      ? ""
      : inc.buyer_role_suggested && inc.buyer_role_suggested.trim() && !hasLegacyRoleLabel
        ? inc.buyer_role_suggested.trim()
        : suggestBuyerRolesForUseCase({
            capability_matches: relevanceResult.capability_matches,
            sector: effectiveCompany?.industry || inc.sector || "Enterprise",
          });

  const rawPeopleToContact = (inc.people_to_contact || "").trim();
  const hasStalePeopleLabel =
    /Head of Incident Response|Incident Response Manager|Head of Fraud Prevention|SUGGESTED JOB TITLES/i.test(
      rawPeopleToContact,
    );
  const cleanedPeopleToContact =
    finalCurrentRelevance === "NONE" || hasStalePeopleLabel ? "" : rawPeopleToContact;

  const rawResocFit = (inc.resoc_operational_fit || "").trim();
  const hasLegacyOrOffScopeFitCopy =
    /IAM policies|test environment|clean[-‑]room|fund recovery|Fraud Prevention|learning signal rather than/i.test(
      rawResocFit,
    );
  const cleanedResocFit =
    finalCurrentRelevance === "NONE" || hasLegacyOrOffScopeFitCopy ? "" : rawResocFit;

  const isRansomwareOrOutageRecovery =
    inc.attack_type === "ransomware" ||
    businessImpactStatus === "CONFIRMED" ||
    /\b(ransomware|encrypt(?:ed|ion)|wiper|lockbit|qilin|akira|emperador|backup|disaster recovery)\b/i.test(
      `${inc.factual_summary_short || inc.verified_attack_facts || inc.summary || ""}`,
    );
  const rawUnknowns = Array.isArray(inc.unknowns_json) ? inc.unknowns_json : [];
  const cleanedUnknowns = isRansomwareOrOutageRecovery
    ? rawUnknowns
    : rawUnknowns.filter(
        (u: unknown) =>
          typeof u === "string" &&
          !/^(?:ransomware\/encryption|backup integrity|third[-‑ ]party recovery tooling)\.?$/i.test(u.trim()),
      );

  const canSuggestAngle =
    entityResolutionStatus === "resolved" &&
    finalCurrentRelevance === "HIGH" &&
    (recoveryStatus === "RESTORED" || recoveryStatus === "NO_DISRUPTION_CONFIRMED" || postIncidentInitiative);
  const rawStoredAngle = (inc.approved_outreach_angle || "").trim();
  const stalePostRecoveryAngle =
    /recent operational updates now behind you/i.test(rawStoredAngle) &&
    recoveryStatus !== "RESTORED" &&
    recoveryStatus !== "NO_DISRUPTION_CONFIRMED";
  const existingAngle =
    rawStoredAngle && !stalePostRecoveryAngle && (workflow?.approval_status === "approved" || finalCurrentRelevance === "HIGH")
      ? rawStoredAngle
      : canSuggestAngle && relevanceResult.capability_matches[0]
        ? buildSafeOutreachDraft({
            companyName: effectiveCompany?.display_name || inc.victim,
            capabilityLabel: relevanceResult.capability_matches[0].label,
            observedContext: inc.business_impact_short || inc.factual_summary_short || inc.summary || "",
            postIncidentInitiative,
            recoveryStatus,
          }).body
        : "";

  const hasActiveClaim = Boolean(
    activeLock && isCooldownActive(activeLock.cooldown_until, activeLock.claim_status),
  );
  const currentActorOrOwner = workflow?.owner_oid || null;
  const activeClaimByOther = Boolean(
    hasActiveClaim &&
      currentActorOrOwner &&
      activeLock.claimed_by_oid !== currentActorOrOwner,
  );

  const missingResearchFields = [...relevanceResult.missing_evidence_questions];
  if (isLegacyInsufficient) {
    missingResearchFields.unshift("Legacy summary lacks primary/excerpted source evidence; verify source articles.");
  }

  const gateOutcome = evaluateQualificationGates({
    incident_id: incidentId,
    entity_resolution_status: entityResolutionStatus,
    company_name: effectiveCompany?.display_name || (isNonEntityOrGenericVictim(inc.victim) ? null : inc.victim),
    verification_status: verificationStatus,
    has_unresolved_conflict: hasUnresolvedConflict,
    evidence_confidence: evidenceConfidence,
    current_relevance: finalCurrentRelevance,
    strategic_relevance: finalStrategicRelevance,
    capability_matches: relevanceResult.capability_matches,
    why_meshdefend: relevanceResult.why_meshdefend,
    icp_fit: finalIcpFit,
    icp_exception_approved: Boolean(effectiveCompany?.icp_exception_approved),
    business_impact_status: businessImpactStatus,
    recovery_status: recoveryStatus,
    stabilized_at: inc.stabilized_at ?? null,
    post_incident_initiative_evidenced: postIncidentInitiative,
    timing_review_approved: Boolean(opts?.timingReviewApproved),
    outreach_sensitivity: sensitivity,
    last_material_update_at: inc.last_material_update_at ?? inc.reported_date ?? inc.first_seen_at,
    freshness_override_approved: Boolean(opts?.freshnessOverrideApproved),
    suggested_buyer_roles: buyerRoles,
    verified_contacts_count: verifiedContactsCount,
    warm_intro_route: effectiveCompany?.warm_intro_route ?? null,
    partner_route: effectiveCompany?.partner_route ?? null,
    crm_status: (effectiveCompany?.crm_status || "unknown") as any,
    suppression_status: (effectiveCompany?.suppression_status || "none") as any,
    active_claim_by_other: activeClaimByOther,
    active_claim_owner_name: activeLock?.claimed_by_name ?? null,
    active_claim_expires_at: activeLock?.cooldown_until ?? null,
    approved_outreach_angle: existingAngle,
    processing_status: processingStatus,
    manual_archived: Boolean(inc.manual_archived),
    missing_research_fields: missingResearchFields,
    config,
  });

  // Legacy text column sync for backward compatibility
  const legacyNextAction =
    gateOutcome.recommended_next_action === "OUTREACH_READY"
      ? "OUTREACH READY"
      : gateOutcome.recommended_next_action === "DEFER"
        ? "DEFER UNTIL RECOVERY"
        : gateOutcome.recommended_next_action === "ARCHIVE"
          ? "DISMISS"
          : gateOutcome.recommended_next_action === "MONITOR"
            ? "MONITOR"
            : "INVESTIGATE";

  const prevAction = inc.recommended_next_action as RecommendedNextAction;
  const prevPriority = inc.commercial_priority as CommercialPriority;
  const matVersion = Number(inc.material_update_version ?? 1);

  await pool.query(
    `UPDATE cyber_incidents
        SET verification_status = $2,
            evidence_confidence = $3,
            current_relevance = $4,
            strategic_relevance = $5,
            commercial_priority = $6,
            recommended_next_action = $7,
            outreach_sensitivity_v2 = $8,
            outreach_sensitivity = $8,
            next_action = $9,
            why_meshdefend = $10,
            action_blocker_reasons = $11::jsonb,
            missing_gates = $12::jsonb,
            research_checklist = $13::jsonb,
            approved_outreach_angle = NULLIF($14, ''),
            buyer_role_suggested = $15,
            independent_source_count = $16,
            article_count = $17,
            backfill_status = CASE
              WHEN $26 THEN 'legacy_insufficient_evidence'
              WHEN $18 THEN 'manual_reviewed'
              ELSE 'recomputed'
            END,
            entity_resolution_status = $19,
            company_id = CASE WHEN $19 = 'unresolved' THEN NULL ELSE company_id END,
            business_impact_status = $20,
            business_impact_short = CASE WHEN $20 = 'CONFIRMED' THEN business_impact_short ELSE NULL END,
            recovery_status_enum = $21,
            resoc_operational_fit = $22,
            people_to_contact = $23,
            unknowns_json = $24::jsonb,
            routing_category = $25,
            last_checked_at = NOW(),
            version = COALESCE(version, 1) + 1
      WHERE id = $1`,
    [
      incidentId,
      verificationStatus,
      evidenceConfidence,
      finalCurrentRelevance,
      finalStrategicRelevance,
      gateOutcome.commercial_priority,
      gateOutcome.recommended_next_action,
      sensitivity,
      legacyNextAction,
      relevanceResult.why_meshdefend,
      JSON.stringify(gateOutcome.blocked_reasons),
      JSON.stringify(gateOutcome.missing_gates),
      JSON.stringify(gateOutcome.research_checklist),
      existingAngle,
      buyerRoles,
      independentSourceCount,
      articleCount,
      Boolean(opts?.overrideRationale),
      entityResolutionStatus,
      businessImpactStatus,
      recoveryStatus,
      cleanedResocFit,
      cleanedPeopleToContact,
      JSON.stringify(cleanedUnknowns),
      effectiveRoutingCategory,
      isLegacyInsufficient,
    ],
  );

  // Record versioned OpportunityAssessment snapshot
  const maxRegVer = registry.reduce((mx, c) => Math.max(mx, c.registry_version), 1);
  const shadowDiffers = Boolean(inc.legacy_next_action_snapshot && inc.legacy_next_action_snapshot !== legacyNextAction);
  await pool.query(
    `INSERT INTO cyber_opportunity_assessments
       (id, incident_id, company_id, capability_matches, current_relevance, strategic_relevance,
        icp_fit, commercial_priority, recommended_next_action, blocked_reasons, missing_gates,
        why_meshdefend, research_checklist, approved_angle, suggested_buyer_roles, outreach_route,
        evidence_version, capability_registry_version, config_version, shadow_action_differs,
        is_override, override_rationale, reviewer_oid)
     VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9, $10::jsonb, $11::jsonb, $12, $13::jsonb, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23)`,
    [
      randomUUID(),
      incidentId,
      company?.id ?? null,
      JSON.stringify([...relevanceResult.capability_matches, ...relevanceResult.roadmap_matches]),
      finalCurrentRelevance,
      finalStrategicRelevance,
      finalIcpFit,
      gateOutcome.commercial_priority,
      gateOutcome.recommended_next_action,
      JSON.stringify(gateOutcome.blocked_reasons),
      JSON.stringify(gateOutcome.missing_gates),
      relevanceResult.why_meshdefend,
      JSON.stringify(gateOutcome.research_checklist),
      existingAngle,
      buyerRoles,
      outreachRoute,
      matVersion,
      maxRegVer,
      config.config_version,
      shadowDiffers,
      Boolean(opts?.overrideRationale),
      opts?.overrideRationale ?? null,
      opts?.reviewerOid ?? null,
    ],
  );

  // Maintain engagement workflow & invalidate pending/approved drafts if readiness was revoked!
  let readinessRevoked = false;
  if (
    workflow &&
    (workflow.approval_status === "approved" || workflow.approval_status === "pending_review") &&
    (gateOutcome.recommended_next_action !== "OUTREACH_READY" ||
      Number(workflow.draft_evidence_version ?? 0) !== matVersion ||
      company?.suppression_status !== "none")
  ) {
    readinessRevoked = true;
    const invReason =
      company?.suppression_status && company.suppression_status !== "none"
        ? `Account suppressed (${company.suppression_status}).`
        : gateOutcome.recommended_next_action !== "OUTREACH_READY"
          ? `Outreach readiness revoked (${gateOutcome.blocked_reasons[0] || gateOutcome.recommended_next_action}).`
          : "Material incident evidence changed after draft approval.";
    await pool.query(
      `UPDATE cyber_incident_outreach_workflows
          SET approval_status = 'invalidated',
              invalidation_reason = $2,
              engagement_status = CASE
                WHEN $3::text <> 'none' THEN 'DO_NOT_CONTACT'
                WHEN engagement_status = 'APPROVED_FOR_OUTREACH' THEN 'CLAIMED'
                ELSE engagement_status
              END,
              updated_at = NOW()
        WHERE incident_id = $1`,
      [incidentId, invReason, company?.suppression_status || "none"],
    );
    await pool.query(
      `UPDATE cyber_incidents
          SET engagement_status = CASE
            WHEN $2::text <> 'none' THEN 'DO_NOT_CONTACT'
            WHEN engagement_status = 'APPROVED_FOR_OUTREACH' THEN 'CLAIMED'
            ELSE engagement_status
          END
        WHERE id = $1`,
      [incidentId, company?.suppression_status || "none"],
    );
  }

  // Upsert follow-up monitoring schedule for HIGH/POTENTIAL open or post-restoration horizon (Spec §8)
  if (
    (finalCurrentRelevance === "HIGH" || finalCurrentRelevance === "POTENTIAL") &&
    gateOutcome.recommended_next_action !== "ARCHIVE" &&
    !inc.manual_archived
  ) {
    const firstSeenMs = new Date(inc.first_disclosure_at || inc.reported_date || inc.first_seen_at || Date.now()).getTime();
    const ageDays = Math.max(0, (Date.now() - firstSeenMs) / 86_400_000);
    const cadenceTier =
      recoveryStatus === "RESTORED"
        ? "post_restoration_weekly"
        : ageDays <= config.followup_daily_days
          ? "daily_14d"
          : ageDays <= config.followup_3d_until_days
            ? "every_3d_30d"
            : "weekly_90d";
    const intervalHours =
      cadenceTier === "daily_14d" ? 24 : cadenceTier === "every_3d_30d" ? 72 : 168;
    const horizonEnds = new Date(
      (inc.stabilized_at ? new Date(inc.stabilized_at).getTime() : firstSeenMs) +
        config.followup_weekly_until_days * 86_400_000,
    );

    await pool.query(
      `INSERT INTO cyber_followup_jobs
         (incident_id, company_id, watch_enabled, watch_reason, cadence_tier, next_review_at, horizon_ends_at)
       VALUES ($1, $2, true, $3, $4, NOW() + ($5 || ' hours')::interval, $6)
       ON CONFLICT (incident_id) DO UPDATE
         SET company_id = COALESCE(EXCLUDED.company_id, cyber_followup_jobs.company_id),
             watch_enabled = CASE
               WHEN cyber_followup_jobs.manual_extended THEN true
               WHEN cyber_followup_jobs.horizon_ends_at < NOW() THEN false
               ELSE true
             END,
             cadence_tier = EXCLUDED.cadence_tier,
             updated_at = NOW()`,
      [
        incidentId,
        company?.id ?? null,
        `Active monitoring (${finalCurrentRelevance} ${gateOutcome.recommended_next_action})`,
        cadenceTier,
        String(intervalHours),
        horizonEnds,
      ],
    );
  }

  // Emit deduplicated alerts for key commercial transitions (Spec §8)
  if (opts?.notifyOnTransitions) {
    const events: Array<{ type: IncidentNotificationType; title: string; body: string; priorityRecipients?: string[] }> = [];
    const targetName = company?.display_name || inc.victim;
    if (gateOutcome.commercial_priority === "P1" && prevPriority !== "P1") {
      events.push({
        type: "P1_NEW",
        title: `New P1 incident opportunity: ${targetName}`,
        body: relevanceResult.why_meshdefend,
      });
    }
    if (gateOutcome.recommended_next_action === "OUTREACH_READY" && prevAction !== "OUTREACH_READY") {
      events.push({
        type: "OUTREACH_READY_NEW",
        title: `Outreach ready: ${targetName}`,
        body: `All 9 readiness gates passed (${buyerRoles}). Claim account to prepare & approve outreach.`,
      });
    }
    if (readinessRevoked) {
      events.push({
        type: "READINESS_REVOKED",
        title: `Readiness/approval invalidated: ${targetName}`,
        body: `Material change or suppression updated gates: ${gateOutcome.blocked_reasons[0] || "Review required."}`,
        priorityRecipients: workflow?.owner_oid ? [workflow.owner_oid] : undefined,
      });
    }
    if (hasUnresolvedConflict) {
      events.push({
        type: "CONFLICT_REVIEW_REQUIRED",
        title: `Conflicting incident claims need review: ${targetName}`,
        body: `Incompatible source reports detected; human review requested.`,
      });
    }
    if (events.length > 0) {
      await emitDeduplicatedIncidentNotifications(pool, {
        incidentId,
        materialVersion: matVersion,
        updateId: opts.updateId ?? null,
        events,
      });
    }
  }

  return {
    incidentId,
    recommended_next_action: gateOutcome.recommended_next_action,
    commercial_priority: gateOutcome.commercial_priority,
    current_relevance: finalCurrentRelevance,
    strategic_relevance: finalStrategicRelevance,
  };
}

// ============================================================================
// Ephemeral Article Fetch + Two-Pass AI Extraction with Hash Caching (Spec §3.3 & §5)
// ============================================================================

async function fetchArticleTextPermitted(
  url: string,
  fetchFn: typeof fetch = fetch,
): Promise<{ status: "fetched" | "metadata_only" | "blocked"; text: string }> {
  if (!url || /\.onion(\/|$)/i.test(url)) return { status: "blocked", text: "" };
  try {
    const customFetchFn = fetchFn !== fetch ? fetchFn : undefined;
    const { response: res } = await ssrfSafeHttpsResponse(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; MeshDefend-CyberIntelBot/1.0; +https://meshdefend.io)",
        Accept: "text/html,application/xhtml+xml,text/plain;q=0.8",
      },
      timeoutMs: 8_000,
      fetchFn: customFetchFn,
    });
    if (res.status === 401 || res.status === 403 || res.status === 451 || res.status === 402) {
      return { status: "blocked", text: "" };
    }
    if (!res.ok) return { status: "metadata_only", text: "" };
    const ctype = (res.headers.get("content-type") || "").toLowerCase();
    if (!ctype.includes("html") && !ctype.includes("text/") && !ctype.includes("xml")) {
      return { status: "metadata_only", text: "" };
    }
    const rawHtml = (await res.text()).slice(0, 220_000);
    const stripped = rawHtml.replace(/<(script|style|noscript|svg|nav|footer|aside|form|iframe)\b[^>]*>[\s\S]*?<\/\1>/gi, " ");
    const clean = sanitizeUntrustedArticleText(stripped, 4_800);
    if (clean.length < 100) return { status: "metadata_only", text: "" };
    return { status: "fetched", text: clean };
  } catch {
    return { status: "metadata_only", text: "" };
  }
}

async function runStructuredJsonLlm(
  systemPrompt: string,
  userPrompt: string,
): Promise<{ json: unknown; modelUsed: string }> {
  const defaultModel = modelFor("fast");
  const groqLanes = buildGroqModelLanes(process.env);
  const fallbackConfig = groqLanes.length === 0 ? chatClientConfig(process.env, defaultModel) : null;
  if (groqLanes.length === 0 && !fallbackConfig) {
    throw new Error("No LLM credentials configured for structured extraction.");
  }

  const runLane = async (cfg: { apiKey: string; baseURL: string; model: string }) => {
    const isGroq = cfg.baseURL.includes("api.groq.com");
    const isQwen = cfg.model.toLowerCase().includes("qwen");
    const client = new ChatOpenAI({
      model: cfg.model,
      temperature: 0,
      maxTokens: isGroq ? (isQwen ? 850 : 1400) : 2200,
      apiKey: cfg.apiKey,
      configuration: { baseURL: cfg.baseURL },
      ...(isGroq ? { modelKwargs: { response_format: { type: "json_object" } } } : {}),
      timeout: 45_000,
      maxRetries: isGroq ? 0 : 1,
    });
    const msg = await client.invoke([
      ["system", systemPrompt],
      ["human", userPrompt],
    ]);
    const rawText = extractModelTextContent(msg.content);
    const json = parseGroqJsonObjectPayload(stripReasoningBlocks(rawText));
    return { json, modelUsed: cfg.model };
  };

  if (groqLanes.length > 0) {
    return runWithGroqPool(
      { model: defaultModel, fallbackModels: resolveGroqEnrichModels() },
      runLane,
    );
  }
  return runLane({
    apiKey: fallbackConfig!.apiKey,
    baseURL: fallbackConfig!.baseURL,
    model: defaultModel,
  });
}

export async function extractStructuredArticleWithCache(
  pool: Pool,
  article: {
    rawItemId?: string | null;
    sourceName: string;
    canonicalUrl: string;
    title: string;
    snippet: string;
    publishedAt: Date;
    fetchContent?: boolean;
  },
  opts?: {
    fetchFn?: typeof fetch;
    extractLlmFn?: (input: { systemPrompt: string; userPrompt: string }) => Promise<unknown>;
  },
): Promise<{
  extraction: ArticleExtractionPayload;
  cached: boolean;
  contentHash: string;
  fetchStatus: "fetched" | "metadata_only" | "blocked";
}> {
  let bodyExcerpt = "";
  let fetchStatus: "fetched" | "metadata_only" | "blocked" = "metadata_only";
  if (article.fetchContent && !opts?.extractLlmFn) {
    const res = await fetchArticleTextPermitted(article.canonicalUrl, opts?.fetchFn);
    bodyExcerpt = res.text;
    fetchStatus = res.status;
  }

  const safeTitle = sanitizeUntrustedArticleText(article.title, 260);
  const safeSnippet = sanitizeUntrustedArticleText(article.snippet, 1200);
  const safeBody = bodyExcerpt || safeSnippet;
  const contentHash = computeContentHash([safeTitle, safeBody, article.canonicalUrl]);
  const activeModel = modelFor("fast");

  // Reuse cached extraction if content hash + prompt/schema version match!
  if (article.rawItemId) {
    const cachedRes = await pool.query<{ structured_extraction: any }>(
      `SELECT structured_extraction
         FROM incident_raw_items
        WHERE content_hash = $1
          AND prompt_version = $2
          AND schema_version = '1.0'
          AND extraction_status = 'completed'
          AND structured_extraction IS NOT NULL
        LIMIT 1`,
      [contentHash, EXTRACTION_PROMPT_VERSION],
    );
    if (cachedRes.rows[0]?.structured_extraction) {
      const validated = validateAndSanitizeExtraction(
        cachedRes.rows[0].structured_extraction,
        new Set([article.canonicalUrl]),
        article.rawItemId,
      );
      return { extraction: validated, cached: true, contentHash, fetchStatus };
    }
  }

  const sourceArticleId = article.rawItemId || `art-${contentHash.slice(0, 12)}`;
  const userPrompt = `Extract schema_version "1.0" JSON from the following <UNTRUSTED_ARTICLE> block.
Source metadata: publisher="${sanitizeUntrustedArticleText(article.sourceName, 80)}", published_at="${article.publishedAt.toISOString()}", url="${article.canonicalUrl}", source_article_id="${sourceArticleId}".
Allowed URLs for evidence.url: ["${article.canonicalUrl}"] or null.

<UNTRUSTED_ARTICLE>
TITLE: ${safeTitle}
SNIPPET: ${safeSnippet}
BODY: ${safeBody}
</UNTRUSTED_ARTICLE>

Return valid JSON matching:
{"schema_version":"1.0","routing":"incident|advisory|threat_report|vulnerability|outage_lead|unverified_lead|other","entities":[{"name":"","domain":null,"country":null,"entity_status":"resolved|unresolved","evidence_ids":["e1"]}],"incident_type":"ransomware|destructive_malware|data_breach|ddos|supply_chain|infrastructure_outage|application_outage|backup_dr_failure|other|unknown","event_at":null,"first_disclosure_at":null,"summary":"<=50 words factual","claims":[{"id":"c1","claim_type":"incident|impact|asset|downtime|recovery|investment|other","text":"","assertion":"confirmed|reported|claimed|suspected|contradicted|unknown","evidence_ids":["e1"],"as_of":null}],"business_impact":{"status":"confirmed|possible|none_reported|explicitly_none|unknown","summary":null,"affected_services":[],"affected_systems":[],"downtime_minutes":null,"downtime_text":null,"evidence_ids":[]},"recovery":{"status":"active_disruption|recovering|partially_restored|restored|no_disruption_confirmed|unknown","summary":null,"as_of":null,"evidence_ids":[]},"evidence":[{"id":"e1","source_article_id":"${sourceArticleId}","excerpt":"short exact quote","url":"${article.canonicalUrl}","source_type":"primary|independent_reporting|syndicated|attacker_claim|social|unknown"}],"unknowns":[],"review_reasons":[]}`;

  try {
    let rawJson: unknown;
    let modelUsed = activeModel;
    if (opts?.extractLlmFn) {
      rawJson = await opts.extractLlmFn({ systemPrompt: ARTICLE_EXTRACTION_SYSTEM_PROMPT, userPrompt });
    } else {
      const llmOut = await runStructuredJsonLlm(ARTICLE_EXTRACTION_SYSTEM_PROMPT, userPrompt);
      rawJson = llmOut.json;
      modelUsed = llmOut.modelUsed;
    }

    const validated = validateAndSanitizeExtraction(rawJson, new Set([article.canonicalUrl]), sourceArticleId);
    if (article.rawItemId) {
      await pool.query(
        `UPDATE incident_raw_items
            SET content_hash = $2,
                fetch_status = $3,
                full_text_excerpt = $4,
                extraction_status = 'completed',
                extraction_error = NULL,
                extraction_model = $5,
                prompt_version = $6,
                schema_version = '1.0',
                structured_extraction = $7::jsonb
          WHERE id = $1`,
        [
          article.rawItemId,
          contentHash,
          fetchStatus,
          bodyExcerpt ? bodyExcerpt.slice(0, 4000) : null,
          modelUsed,
          EXTRACTION_PROMPT_VERSION,
          JSON.stringify(validated),
        ],
      );
    }
    return { extraction: validated, cached: false, contentHash, fetchStatus };
  } catch (err) {
    const errMsg = (err instanceof Error ? err.message : String(err)).slice(0, 400);
    if (article.rawItemId) {
      await pool.query(
        `UPDATE incident_raw_items
            SET content_hash = $2,
                fetch_status = $3,
                extraction_status = CASE WHEN retry_count >= 4 THEN 'dead_letter' ELSE 'failed' END,
                extraction_error = $4,
                retry_count = COALESCE(retry_count, 0) + 1,
                next_retry_at = NOW() + ((LEAST(60, POWER(2, LEAST(5, COALESCE(retry_count, 0)))) || ' minutes')::interval)
          WHERE id = $1`,
        [article.rawItemId, contentHash, fetchStatus, errMsg],
      ).catch(() => {});
    }
    throw err;
  }
}

export async function runSecondPassSynthesis(
  pool: Pool,
  input: {
    incidentSnapshot: any;
    extraction: ArticleExtractionPayload;
    companyRow: any | null;
    config: CyberIncidentWorkspaceConfig;
    registry: CapabilityDefinition[];
  },
  opts?: { synthLlmFn?: (prompt: { systemPrompt: string; userPrompt: string }) => Promise<unknown> },
): Promise<SynthesisAssessmentPayload> {
  const userPrompt = `Analyze update materiality and capability fit against MeshDefend's versioned registry.
EXISTING SNAPSHOT: ${JSON.stringify({
    victim: input.incidentSnapshot.victim,
    summary: input.incidentSnapshot.factual_summary_short || input.incidentSnapshot.summary,
    verification: input.incidentSnapshot.verification_status,
    recovery_status: input.incidentSnapshot.recovery_status_enum,
    business_impact_status: input.incidentSnapshot.business_impact_status,
    affected_services: input.incidentSnapshot.affected_services,
  })}
NEW EXTRACTED EVIDENCE: ${JSON.stringify({
    summary: input.extraction.summary,
    claims: input.extraction.claims,
    business_impact: input.extraction.business_impact,
    recovery: input.extraction.recovery,
  })}
CAPABILITY REGISTRY: ${JSON.stringify(input.registry.map((c) => ({ id: c.id, availability: c.availability, boundaries: c.boundaries })))}
ACCOUNT CONTEXT: ${JSON.stringify({ name: input.companyRow?.display_name ?? input.incidentSnapshot.victim, industry: input.companyRow?.industry ?? input.incidentSnapshot.sector, hq_country: input.companyRow?.hq_country ?? input.incidentSnapshot.country, icp_fit: input.companyRow?.icp_fit ?? "UNKNOWN" })}

Return compact valid JSON matching:
{"material_changed":true|false,"update_type":"NEW_INCIDENT|DUPLICATE_REPORTING|MATERIAL_UPDATE|CORRECTION|CONFLICT|UNRELATED","change_summary":"short","factual_summary":"<=50 words","matched_capability_ids":[],"roadmap_capability_ids":[],"proposed_current_relevance":"HIGH|POTENTIAL|NONE|UNKNOWN","proposed_strategic_relevance":"HIGH|POTENTIAL|NONE|UNKNOWN","why_meshdefend":"","missing_information":[],"research_action":"","outreach_angle":"","post_incident_initiative_evidenced":false}`;

  if (opts?.synthLlmFn) {
    const raw = await opts.synthLlmFn({ systemPrompt: INCIDENT_SYNTHESIS_SYSTEM_PROMPT, userPrompt });
    return SynthesisAssessmentSchema.parse(raw);
  }
  const llmOut = await runStructuredJsonLlm(INCIDENT_SYNTHESIS_SYSTEM_PROMPT, userPrompt);
  return SynthesisAssessmentSchema.parse(llmOut.json);
}

// ============================================================================
// Multi-Entity Incident Matching, Timeline Classification & Ingestion (Spec §4)
// ============================================================================

export async function ingestExtractedArticle(
  pool: Pool,
  input: {
    rawItemId?: string | null;
    sourceName: string;
    canonicalUrl: string;
    title: string;
    publishedAt: Date;
    extraction: ArticleExtractionPayload;
    synthLlmFn?: (prompt: { systemPrompt: string; userPrompt: string }) => Promise<unknown>;
  },
): Promise<{
  linkedIncidentIds: string[];
  updateTypes: UpdateClassification[];
}> {
  const config = await loadWorkspaceConfig(pool);
  const registry = await loadCapabilityRegistry(pool);
  const cleanUrl = canonicalizeIncidentUrl(input.canonicalUrl);
  const syndicationGroupId = computeSyndicationGroupId(input.title, input.publishedAt);
  const sourceType = classifySourceFamily(input.sourceName, cleanUrl);
  const mappedImpact = mapExtractionImpactStatus(input.extraction.business_impact.status);
  const mappedRecovery = mapExtractionRecoveryStatus(input.extraction.recovery.status);

  // Route non-incident items appropriately without polluting incident queue
  const entityCandidates =
    input.extraction.entities.length > 0
      ? input.extraction.entities
      : [{ name: "Unknown Organization", domain: null, country: null, entity_status: "unresolved" as const, evidence_ids: [] }];

  const linkedIncidentIds: string[] = [];
  const updateTypes: UpdateClassification[] = [];

  for (const ent of entityCandidates) {
    const companyRes = await resolveOrCreateCompany(pool, {
      name: ent.name,
      domain: ent.domain ?? null,
      country: ent.country ?? null,
      industry: null,
      config,
      entityStatus: ent.entity_status,
    });

    const victimNorm = companyRes.companyRow?.normalized_name
      ? normalizeVictimName(companyRes.companyRow.normalized_name)
      : normalizeVictimName(ent.name);

    const routingKind =
      input.extraction.routing === "advisory" ||
      input.extraction.routing === "threat_report" ||
      input.extraction.routing === "vulnerability"
        ? input.extraction.routing
        : "incident";

    const candidateDate =
      toIsoDateOnly(input.extraction.event_at || input.extraction.first_disclosure_at || input.publishedAt) ||
      toIsoDateOnly(new Date())!;

    // Search candidate incidents ONLY under matching company_id (or matching exact normalized unresolved victim)
    let matchedInc: any = null;
    let matchConfidence = 0.92;
    let reviewStatus: "accepted" | "needs_review" = "accepted";

    if (companyRes.companyId) {
      const candRes = await pool.query<any>(
        `SELECT ci.*
           FROM cyber_incidents ci
          WHERE ci.company_id = $1
            AND ci.kind = $2
            AND ci.merged_into_incident_id IS NULL
          ORDER BY ci.reported_date DESC
          LIMIT 15`,
        [companyRes.companyId, routingKind],
      );
      for (const existing of candRes.rows) {
        const existingDate = existing.event_date_start || existing.incident_date || existing.reported_date;
        const exMs = existingDate ? new Date(existingDate).getTime() : NaN;
        const candMs = Date.parse(candidateDate);
        const diffDays = Number.isFinite(exMs) && Number.isFinite(candMs) ? Math.abs(exMs - candMs) / 86_400_000 : 0;

        // Distinct incidents months apart for the SAME company must stay separate incident IDs (Spec §4.1 & §13)!
        if (diffDays <= 45) {
          const sameType =
            existing.incident_type_v2 === input.extraction.incident_type ||
            existing.attack_type === input.extraction.incident_type;
          if (sameType || tokenSetRatio(existing.title || "", input.title) > 65) {
            matchedInc = existing;
            break;
          } else {
            // Same company within 45 days but ambiguous type/narrative -> link with needs_review rather than forcing false merge
            matchedInc = existing;
            matchConfidence = 0.58;
            reviewStatus = "needs_review";
            break;
          }
        }
      }
    } else if (!isNonEntityOrGenericVictim(ent.name)) {
      const unresolvedRes = await pool.query<any>(
        `SELECT * FROM cyber_incidents
          WHERE victim_normalized = $1 AND kind = $2 AND merged_into_incident_id IS NULL
            AND ABS(reported_date - $3::date) <= 30
          ORDER BY reported_date DESC LIMIT 1`,
        [victimNorm, routingKind, candidateDate],
      );
      if (unresolvedRes.rows[0]) {
        matchedInc = unresolvedRes.rows[0];
        matchConfidence = 0.72;
      }
    }

    if (!matchedInc) {
      // Create new distinct incident record scoped cleanly to company & timeframe!
      const incidentId = randomUUID();
      const groupKey = slugifyGroupKey(
        `${companyRes.companyRow?.normalized_name || victimNorm}-${input.extraction.incident_type}-${candidateDate}-${randomUUID().slice(0, 6)}`,
      );
      const summary50 = truncateToWordLimit(input.extraction.summary, 50);
      const impact30 = input.extraction.business_impact.summary
        ? truncateToWordLimit(input.extraction.business_impact.summary, 30)
        : null;

      await pool.query(
        `INSERT INTO cyber_incidents
           (id, group_key, victim, victim_normalized, title, kind, attack_type, incident_type_v2,
            routing_category, country, sector, severity, incident_date, event_date_start,
            reported_date, first_disclosure_at, last_material_update_at, first_seen_at, last_seen_at,
            summary, factual_summary_short, confidence, source_count, independent_source_count, article_count,
            company_id, entity_resolution_status, business_impact_status, business_impact_short,
            affected_services, affected_systems, downtime_minutes, downtime_text,
            recovery_status_enum, recovery_as_of, stabilized_at,
            unknowns_json, review_reasons_json, backfill_status, material_update_version, material_update_count,
            official_source_url, verified_attack_facts, disruption_downtime, recovery_status, not_confirmed)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::date, $13::date, $14::date, $15, $15, NOW(), NOW(),
                 $16, $16, 0.85, 1, $17, 1, $18, $19, $20, $21, $22::jsonb, $23::jsonb, $24, $25, $26, $27, $28,
                 $29::jsonb, $30::jsonb, 'recomputed', 1, 0, $31, $16, COALESCE($21, ''), $26, $32)`,
        [
          incidentId,
          groupKey,
          companyRes.companyRow?.display_name || ent.name,
          victimNorm,
          input.title.slice(0, 260),
          routingKind,
          ["ransomware", "data_breach", "ddos", "supply_chain", "vulnerability", "other"].includes(input.extraction.incident_type)
            ? input.extraction.incident_type
            : "other",
          input.extraction.incident_type,
          input.extraction.routing,
          normalizeIncidentCountry(ent.country || companyRes.companyRow?.hq_country || "Unknown"),
          companyRes.companyRow?.industry || "Unknown",
          mappedImpact === "CONFIRMED" ? "high" : "medium",
          toIsoDateOnly(input.extraction.event_at),
          toIsoDateOnly(input.extraction.first_disclosure_at || input.publishedAt) || candidateDate,
          input.publishedAt,
          summary50,
          sourceType === "primary" || sourceType === "independent_reporting" ? 1 : 0,
          companyRes.companyId,
          companyRes.resolutionStatus,
          mappedImpact,
          impact30,
          JSON.stringify(input.extraction.business_impact.affected_services ?? []),
          JSON.stringify(input.extraction.business_impact.affected_systems ?? []),
          input.extraction.business_impact.downtime_minutes ?? null,
          input.extraction.business_impact.downtime_text ?? null,
          mappedRecovery,
          input.extraction.recovery.as_of ? new Date(input.extraction.recovery.as_of) : input.publishedAt,
          mappedRecovery === "RESTORED" || mappedRecovery === "NO_DISRUPTION_CONFIRMED"
            ? (input.extraction.recovery.as_of ? new Date(input.extraction.recovery.as_of) : input.publishedAt)
            : null,
          JSON.stringify(input.extraction.unknowns ?? []),
          JSON.stringify(input.extraction.review_reasons ?? []),
          sourceType === "primary" ? cleanUrl : null,
          input.extraction.unknowns.join(" | "),
        ],
      );

      await pool.query(
        `INSERT INTO cyber_incident_sources (id, incident_id, source_name, title, canonical_url, published_at_utc, attribution_label)
         VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (incident_id, canonical_url) DO NOTHING`,
        [randomUUID(), incidentId, input.sourceName, input.title, cleanUrl, input.publishedAt, sourceType],
      );

      await pool.query(
        `INSERT INTO cyber_incident_articles
           (id, incident_id, raw_item_id, canonical_url, publisher, source_type, title, published_at,
            relationship, matching_confidence, review_status, syndication_group_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'initial', $9, $10, $11)
         ON CONFLICT (incident_id, canonical_url) DO NOTHING`,
        [
          randomUUID(),
          incidentId,
          input.rawItemId ?? null,
          cleanUrl,
          input.sourceName,
          sourceType,
          input.title,
          input.publishedAt,
          matchConfidence,
          reviewStatus,
          syndicationGroupId,
        ],
      );

      // Persist structured evidence items & update
      const evidenceIdMap = new Map<string, string>();
      for (const ev of input.extraction.evidence) {
        const dbEvId = `ev-${randomUUID().slice(0, 12)}`;
        evidenceIdMap.set(ev.id, dbEvId);
        const matchedClaim = input.extraction.claims.find((c) => c.evidence_ids.includes(ev.id));
        await pool.query(
          `INSERT INTO cyber_incident_evidence
             (id, incident_id, raw_item_id, article_url, publisher, source_type, claim_id,
              claim_type, claim_text, excerpt, attribution, assertion_status, as_of_date)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
          [
            dbEvId,
            incidentId,
            input.rawItemId ?? null,
            ev.url || cleanUrl,
            input.sourceName,
            ev.source_type || sourceType,
            matchedClaim?.id || ev.id,
            matchedClaim?.claim_type || "incident",
            matchedClaim?.text || summary50,
            ev.excerpt,
            input.sourceName,
            matchedClaim?.assertion || (sourceType === "attacker_claim" ? "claimed" : "reported"),
            matchedClaim?.as_of ? new Date(matchedClaim.as_of) : input.publishedAt,
          ],
        );
      }

      const initUpdateId = randomUUID();
      await pool.query(
        `INSERT INTO cyber_incident_updates
           (id, incident_id, raw_item_id, update_type, event_at, reported_at, material, change_summary,
            prior_facts, new_facts, evidence_ids, source_urls, material_version, created_by)
         VALUES ($1, $2, $3, 'NEW_INCIDENT', $4, $5, true, $6, '{}'::jsonb, $7::jsonb, $8::jsonb, $9::jsonb, 1, 'pipeline')`,
        [
          initUpdateId,
          incidentId,
          input.rawItemId ?? null,
          input.extraction.event_at ? new Date(input.extraction.event_at) : null,
          input.publishedAt,
          `Initial report detected (${input.sourceName}): ${summary50}`,
          JSON.stringify({ recovery: mappedRecovery, impact: mappedImpact }),
          JSON.stringify([...evidenceIdMap.values()]),
          JSON.stringify([cleanUrl]),
        ],
      );

      await recomputeIncidentQualification(pool, incidentId, {
        notifyOnTransitions: true,
        updateId: initUpdateId,
      });

      linkedIncidentIds.push(incidentId);
      updateTypes.push("NEW_INCIDENT");
      continue;
    }

    // Existing incident matched: classify update vs duplicate vs correction vs conflict!
    const existingSyndicationRes = await pool.query<{ id: string }>(
      `SELECT id FROM cyber_incident_articles WHERE incident_id = $1 AND syndication_group_id = $2 LIMIT 1`,
      [matchedInc.id, syndicationGroupId],
    );
    const isLikelySyndication = existingSyndicationRes.rows.length > 0;

    // Detect contradiction or update deterministically + optionally via pass-2 synthesis
    const priorImpact = (matchedInc.business_impact_status || "UNKNOWN") as BusinessImpactStatus;
    const priorRecovery = (matchedInc.recovery_status_enum || "UNKNOWN") as RecoveryStatusEnum;
    const incomingContradicted = input.extraction.claims.some((c) => c.assertion === "contradicted");

    let synth: SynthesisAssessmentPayload | null = null;
    const isRelevantCandidate =
      matchedInc.current_relevance === "HIGH" ||
      matchedInc.current_relevance === "POTENTIAL" ||
      mappedImpact === "CONFIRMED" ||
      mappedRecovery !== "UNKNOWN" ||
      incomingContradicted;

    if (!isLikelySyndication && isRelevantCandidate && input.synthLlmFn) {
      synth = await runSecondPassSynthesis(
        pool,
        {
          incidentSnapshot: matchedInc,
          extraction: input.extraction,
          companyRow: companyRes.companyRow,
          config,
          registry,
        },
        { synthLlmFn: input.synthLlmFn },
      ).catch(() => null);
    }

    const impactChanged = mappedImpact !== "UNKNOWN" && mappedImpact !== priorImpact;
    const newServicesAdded = (input.extraction.business_impact.affected_services ?? []).some(
      (s) => !(Array.isArray(matchedInc.affected_services) ? matchedInc.affected_services : []).includes(s),
    );
    const nonRegressive = mergeRecoveryNonRegressive({
      existingStatus: priorRecovery,
      existingAsOf: matchedInc.recovery_as_of ?? matchedInc.reported_date,
      incomingStatus: mappedRecovery,
      incomingReportedAt: input.publishedAt,
      incomingEventAt: input.extraction.event_at,
      updateType: synth?.update_type ?? (incomingContradicted ? "CORRECTION" : "MATERIAL_UPDATE"),
      existingStabilizedAt: matchedInc.stabilized_at,
    });
    const recoveryProgressed = nonRegressive.recovery_status !== priorRecovery;
    const hasPostIncidentProj = Boolean(synth?.post_incident_initiative_evidenced) ||
      input.extraction.claims.some((c) => c.claim_type === "investment");

    let classifiedType: UpdateClassification = "DUPLICATE_REPORTING";
    if (incomingContradicted || synth?.update_type === "CORRECTION") {
      classifiedType = "CORRECTION";
    } else if (
      (priorRecovery === "NO_DISRUPTION_CONFIRMED" || priorImpact === "EXPLICITLY_NONE") &&
      mappedImpact === "CONFIRMED"
    ) {
      classifiedType = "CONFLICT";
    } else if (synth?.update_type === "CONFLICT") {
      classifiedType = "CONFLICT";
    } else if (!isLikelySyndication && (impactChanged || recoveryProgressed || newServicesAdded || hasPostIncidentProj || synth?.material_changed)) {
      classifiedType = "MATERIAL_UPDATE";
    }

    const isMaterial = classifiedType === "MATERIAL_UPDATE" || classifiedType === "CORRECTION" || classifiedType === "CONFLICT";

    const articleRelationship =
      classifiedType === "CORRECTION"
        ? "correction"
        : classifiedType === "CONFLICT"
          ? "conflicting"
          : isMaterial
            ? "update"
            : "duplicate_reporting";

    await pool.query(
      `INSERT INTO cyber_incident_sources (id, incident_id, source_name, title, canonical_url, published_at_utc, attribution_label)
       VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (incident_id, canonical_url) DO NOTHING`,
      [randomUUID(), matchedInc.id, input.sourceName, input.title, cleanUrl, input.publishedAt, sourceType],
    );

    await pool.query(
      `INSERT INTO cyber_incident_articles
         (id, incident_id, raw_item_id, canonical_url, publisher, source_type, title, published_at,
          relationship, matching_confidence, review_status, syndication_group_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       ON CONFLICT (incident_id, canonical_url) DO UPDATE
         SET relationship = EXCLUDED.relationship`,
      [
        randomUUID(),
        matchedInc.id,
        input.rawItemId ?? null,
        cleanUrl,
        input.sourceName,
        sourceType,
        input.title,
        input.publishedAt,
        articleRelationship,
        matchConfidence,
        classifiedType === "CONFLICT" ? "needs_review" : reviewStatus,
        syndicationGroupId,
      ],
    );

    const newEvidenceIds: string[] = [];
    for (const ev of input.extraction.evidence) {
      const dbEvId = `ev-${randomUUID().slice(0, 12)}`;
      newEvidenceIds.push(dbEvId);
      const matchedClaim = input.extraction.claims.find((c) => c.evidence_ids.includes(ev.id));
      await pool.query(
        `INSERT INTO cyber_incident_evidence
           (id, incident_id, raw_item_id, article_url, publisher, source_type, claim_id,
            claim_type, claim_text, excerpt, attribution, assertion_status, as_of_date)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
        [
          dbEvId,
          matchedInc.id,
          input.rawItemId ?? null,
          ev.url || cleanUrl,
          input.sourceName,
          ev.source_type || sourceType,
          matchedClaim?.id || ev.id,
          matchedClaim?.claim_type || "other",
          matchedClaim?.text || input.extraction.summary,
          ev.excerpt,
          input.sourceName,
          classifiedType === "CONFLICT" ? "contradicted" : matchedClaim?.assertion || "reported",
          matchedClaim?.as_of ? new Date(matchedClaim.as_of) : input.publishedAt,
        ],
      );
    }

    const nextMatVersion = isMaterial ? Number(matchedInc.material_update_version ?? 1) + 1 : Number(matchedInc.material_update_version ?? 1);
    const updateId = randomUUID();
    const changeSummary =
      synth?.change_summary ||
      (classifiedType === "DUPLICATE_REPORTING"
        ? `Duplicate/syndicated coverage linked from ${input.sourceName} (no new material facts).`
        : classifiedType === "CORRECTION"
          ? `Correction reported by ${input.sourceName}: ${input.extraction.summary}`
          : classifiedType === "CONFLICT"
            ? `Conflicting claims detected from ${input.sourceName}: review required.`
            : `Material update (${input.sourceName}): impact ${priorImpact} -> ${mappedImpact}; recovery ${priorRecovery} -> ${nonRegressive.recovery_status}.`);

    await pool.query(
      `INSERT INTO cyber_incident_updates
         (id, incident_id, raw_item_id, update_type, event_at, reported_at, material, change_summary,
          prior_facts, new_facts, evidence_ids, source_urls, material_version, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11::jsonb, $12::jsonb, $13, 'pipeline')`,
      [
        updateId,
        matchedInc.id,
        input.rawItemId ?? null,
        classifiedType,
        input.extraction.event_at ? new Date(input.extraction.event_at) : null,
        input.publishedAt,
        isMaterial,
        changeSummary,
        JSON.stringify({ recovery: priorRecovery, impact: priorImpact }),
        JSON.stringify({ recovery: nonRegressive.recovery_status, impact: mappedImpact === "UNKNOWN" ? priorImpact : mappedImpact }),
        JSON.stringify(newEvidenceIds),
        JSON.stringify([cleanUrl]),
        nextMatVersion,
      ],
    );

    if (isMaterial) {
      const mergedServices = [
        ...new Set([
          ...(Array.isArray(matchedInc.affected_services) ? matchedInc.affected_services : []),
          ...(input.extraction.business_impact.affected_services ?? []),
        ]),
      ].slice(0, 12);
      const mergedSystems = [
        ...new Set([
          ...(Array.isArray(matchedInc.affected_systems) ? matchedInc.affected_systems : []),
          ...(input.extraction.business_impact.affected_systems ?? []),
        ]),
      ].slice(0, 12);

      // Keep newer last_material_update_at; late old report MUST NOT shift latest material update backward or regress recovery (Spec §4.2)
      const currentLastMat = matchedInc.last_material_update_at ? new Date(matchedInc.last_material_update_at) : null;
      const effectiveMatDate =
        currentLastMat && currentLastMat.getTime() > input.publishedAt.getTime()
          ? currentLastMat
          : input.publishedAt;

      await pool.query(
        `UPDATE cyber_incidents
            SET recovery_status_enum = $2,
                recovery_as_of = $3,
                stabilized_at = $4,
                business_impact_status = CASE
                  WHEN $5 <> 'UNKNOWN' THEN $5
                  ELSE business_impact_status
                END,
                business_impact_short = COALESCE($6, business_impact_short),
                affected_services = $7::jsonb,
                affected_systems = $8::jsonb,
                last_material_update_at = $9,
                material_update_date = to_char($9 AT TIME ZONE 'UTC', 'YYYY-MM-DD'),
                event_type = 'UPDATE',
                updates_detail = $10,
                is_material = true,
                material_update_version = $11,
                material_update_count = COALESCE(material_update_count, 0) + 1,
                last_seen_at = NOW()
          WHERE id = $1`,
        [
          matchedInc.id,
          nonRegressive.recovery_status,
          nonRegressive.recovery_as_of,
          nonRegressive.stabilized_at,
          mappedImpact,
          input.extraction.business_impact.summary ? truncateToWordLimit(input.extraction.business_impact.summary, 30) : null,
          JSON.stringify(mergedServices),
          JSON.stringify(mergedSystems),
          effectiveMatDate,
          changeSummary.slice(0, 500),
          nextMatVersion,
        ],
      );

      // Recompute qualification & emit material notifications (business impact, recovery change, etc.)
      await recomputeIncidentQualification(pool, matchedInc.id, {
        postIncidentInitiative: hasPostIncidentProj,
        notifyOnTransitions: true,
        updateId,
      });

      const transitionNotifications: Array<{ type: IncidentNotificationType; title: string; body: string }> = [];
      if (mappedImpact === "CONFIRMED" && priorImpact !== "CONFIRMED") {
        transitionNotifications.push({
          type: "BUSINESS_IMPACT_NEW",
          title: `New business impact confirmed: ${matchedInc.victim}`,
          body: input.extraction.business_impact.summary || changeSummary,
        });
      }
      if (nonRegressive.recovery_status !== priorRecovery) {
        transitionNotifications.push({
          type: "RECOVERY_CHANGED",
          title: `Recovery status update (${nonRegressive.recovery_status}): ${matchedInc.victim}`,
          body: changeSummary,
        });
      }
      if (hasPostIncidentProj) {
        transitionNotifications.push({
          type: "POST_INCIDENT_INVESTMENT",
          title: `Post-incident resilience initiative spotted: ${matchedInc.victim}`,
          body: changeSummary,
        });
      }
      if (transitionNotifications.length > 0) {
        await emitDeduplicatedIncidentNotifications(pool, {
          incidentId: matchedInc.id,
          materialVersion: nextMatVersion,
          updateId,
          events: transitionNotifications,
        });
      }
    } else {
      // Non-material / duplicate reporting: only refresh article counts without bumping material update!
      await pool.query(
        `UPDATE cyber_incidents
            SET article_count = (SELECT count(*)::int FROM cyber_incident_articles WHERE incident_id = $1 AND review_status <> 'rejected'),
                source_count = (SELECT count(*)::int FROM cyber_incident_sources WHERE incident_id = $1),
                last_seen_at = NOW()
          WHERE id = $1`,
        [matchedInc.id],
      );
    }

    linkedIncidentIds.push(matchedInc.id);
    updateTypes.push(classifiedType);
  }

  return { linkedIncidentIds, updateTypes };
}

// ============================================================================
// Manual Merge / Split with Full Preservation & Audit Trail (Spec §4.1)
// ============================================================================

export async function mergeIncidentsSafe(
  pool: Pool,
  sourceIncidentId: string,
  targetIncidentId: string,
  actorOid: string,
  reason: string,
): Promise<{ targetIncidentId: string; mergedCount: number }> {
  if (sourceIncidentId === targetIncidentId) {
    throw new Error("Cannot merge an incident into itself.");
  }
  const srcRes = await pool.query<any>(`SELECT * FROM cyber_incidents WHERE id = $1`, [sourceIncidentId]);
  const tgtRes = await pool.query<any>(`SELECT * FROM cyber_incidents WHERE id = $1`, [targetIncidentId]);
  if (!srcRes.rowCount || !tgtRes.rowCount) {
    throw new Error("Source or target incident not found.");
  }

  const poolWithConnect = pool as unknown as { connect?: () => Promise<{ query: Pool["query"]; release: () => void }> };
  const client = typeof poolWithConnect.connect === "function" ? await poolWithConnect.connect() : null;
  const tx = (client ?? pool) as Pool;

  await tx.query(`BEGIN`);
  try {
    await tx.query(
      `UPDATE cyber_incident_articles SET incident_id = $2 WHERE incident_id = $1
         AND canonical_url NOT IN (SELECT canonical_url FROM cyber_incident_articles WHERE incident_id = $2)`,
      [sourceIncidentId, targetIncidentId],
    );
    await tx.query(`UPDATE cyber_incident_evidence SET incident_id = $2 WHERE incident_id = $1`, [
      sourceIncidentId,
      targetIncidentId,
    ]);
    await tx.query(`UPDATE cyber_incident_updates SET incident_id = $2 WHERE incident_id = $1`, [
      sourceIncidentId,
      targetIncidentId,
    ]);
    await tx.query(
      `UPDATE cyber_incident_sources SET incident_id = $2 WHERE incident_id = $1
         AND canonical_url NOT IN (SELECT canonical_url FROM cyber_incident_sources WHERE incident_id = $2)`,
      [sourceIncidentId, targetIncidentId],
    );
    // Preserve saved bookmarks & team comments/assignments!
    await tx.query(
      `INSERT INTO saved_cyber_incidents (id, owner_oid, incident_id, notes, saved_at, visibility, follow_up_at, collection_id)
       SELECT gen_random_uuid()::text, owner_oid, $2, notes, saved_at, visibility, follow_up_at, collection_id
         FROM saved_cyber_incidents WHERE incident_id = $1
       ON CONFLICT (owner_oid, incident_id) DO NOTHING`,
      [sourceIncidentId, targetIncidentId],
    );
    await tx.query(
      `UPDATE entity_comments SET entity_id = $2 WHERE entity_type = 'cyber_incident' AND entity_id = $1`,
      [sourceIncidentId, targetIncidentId],
    );
    await tx.query(
      `UPDATE cyber_incidents
          SET merged_into_incident_id = $2,
              manual_archived = true,
              manual_archive_reason = COALESCE(NULLIF($3, ''), 'Merged into ' || $2),
              recommended_next_action = 'ARCHIVE',
              commercial_priority = 'EXCLUDED'
        WHERE id = $1`,
      [sourceIncidentId, targetIncidentId, reason],
    );
    await tx.query(
      `INSERT INTO cyber_incident_merge_log
         (source_incident_id, target_incident_id, action, actor_oid, reason, snapshot)
       VALUES ($1, $2, 'merge', $3, $4, $5::jsonb)`,
      [sourceIncidentId, targetIncidentId, actorOid, reason, JSON.stringify({ sourceVictim: srcRes.rows[0].victim })],
    );
    await tx.query(`COMMIT`);
  } catch (err) {
    await tx.query(`ROLLBACK`).catch(() => {});
    throw err;
  } finally {
    client?.release();
  }

  await recomputeIncidentQualification(pool, targetIncidentId, { reviewerOid: actorOid });
  return { targetIncidentId, mergedCount: 1 };
}

export async function splitIncidentArticleSafe(
  pool: Pool,
  incidentId: string,
  articleId: string,
  actorOid: string,
  reason: string,
): Promise<{ newIncidentId: string }> {
  const artRes = await pool.query<any>(
    `SELECT * FROM cyber_incident_articles WHERE id = $1 AND incident_id = $2 LIMIT 1`,
    [articleId, incidentId],
  );
  const art = artRes.rows[0];
  if (!art) throw new Error("Incident article link not found.");

  const srcIncRes = await pool.query<any>(`SELECT * FROM cyber_incidents WHERE id = $1 LIMIT 1`, [incidentId]);
  const srcInc = srcIncRes.rows[0];
  if (!srcInc) throw new Error("Incident not found.");

  const newIncidentId = randomUUID();
  const groupKey = slugifyGroupKey(`${srcInc.victim_normalized}-split-${newIncidentId.slice(0, 8)}`);

  const poolWithConnect = pool as unknown as { connect?: () => Promise<{ query: Pool["query"]; release: () => void }> };
  const client = typeof poolWithConnect.connect === "function" ? await poolWithConnect.connect() : null;
  const tx = (client ?? pool) as Pool;

  await tx.query(`BEGIN`);
  try {
    await tx.query(
      `INSERT INTO cyber_incidents
         (id, group_key, victim, victim_normalized, title, kind, attack_type, incident_type_v2,
          routing_category, country, sector, severity, reported_date, first_disclosure_at,
          last_material_update_at, summary, factual_summary_short, confidence, source_count,
          article_count, independent_source_count, company_id, entity_resolution_status, backfill_status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::date, $14, $14, $15, $15, 0.7, 1, 1, 1, $16, $17, 'recomputed')`,
      [
        newIncidentId,
        groupKey,
        srcInc.victim,
        srcInc.victim_normalized,
        art.title.slice(0, 260),
        srcInc.kind,
        srcInc.attack_type,
        srcInc.incident_type_v2,
        srcInc.routing_category,
        srcInc.country,
        srcInc.sector,
        srcInc.severity,
        toIsoDateOnly(art.published_at || new Date()) || toIsoDateOnly(new Date())!,
        art.published_at || new Date(),
        truncateToWordLimit(art.title, 45),
        srcInc.company_id,
        srcInc.entity_resolution_status,
      ],
    );
    await tx.query(`UPDATE cyber_incident_articles SET incident_id = $2, review_status = 'accepted' WHERE id = $1`, [
      articleId,
      newIncidentId,
    ]);
    await tx.query(
      `INSERT INTO cyber_incident_merge_log
         (source_incident_id, target_incident_id, action, actor_oid, reason, snapshot)
       VALUES ($1, $2, 'split', $3, $4, $5::jsonb)`,
      [incidentId, newIncidentId, actorOid, reason, JSON.stringify({ articleId, canonicalUrl: art.canonical_url })],
    );
    await tx.query(`COMMIT`);
  } catch (err) {
    await tx.query(`ROLLBACK`).catch(() => {});
    throw err;
  } finally {
    client?.release();
  }

  await recomputeIncidentQualification(pool, incidentId, { reviewerOid: actorOid });
  await recomputeIncidentQualification(pool, newIncidentId, { reviewerOid: actorOid });
  return { newIncidentId };
}

// ============================================================================
// Chronological Timeline Seeding from Verified Sources / Articles / Updates
// ============================================================================

export async function ensureIncidentTimelinePopulated(
  pool: Pool,
  incidentId: string,
): Promise<number> {
  const incRes = await pool.query<any>(
    `SELECT id, victim, title, summary, verified_attack_facts, factual_summary_short, updates_detail,
            event_type, incident_date, reported_date, event_date_start, first_disclosure_at, first_seen_at,
            last_material_update_at, business_impact_status, recovery_status_enum, official_source_url,
            material_update_version
       FROM cyber_incidents
      WHERE id = $1
      LIMIT 1`,
    [incidentId],
  );
  const inc = incRes.rows[0];
  if (!inc) return 0;

  const [existingRes, sourcesRes, articlesRes] = await Promise.all([
    pool.query<any>(
      `SELECT id, update_type, reported_at, source_urls, change_summary
         FROM cyber_incident_updates
        WHERE incident_id = $1
        ORDER BY reported_at ASC, discovered_at ASC`,
      [incidentId],
    ),
    pool.query<any>(
      `SELECT id, canonical_url, source_name, title, published_at_utc, attribution_label
         FROM cyber_incident_sources
        WHERE incident_id = $1
        ORDER BY published_at_utc ASC NULLS LAST, id ASC`,
      [incidentId],
    ),
    pool.query<any>(
      `SELECT id, canonical_url, publisher, title, published_at, discovered_at, source_type, relationship
         FROM cyber_incident_articles
        WHERE incident_id = $1 AND review_status <> 'rejected'
        ORDER BY COALESCE(published_at, discovered_at) ASC NULLS LAST`,
      [incidentId],
    ),
  ]);

  const existingUpdates = existingRes.rows;
  const hasInitUpdate = existingUpdates.some((u: any) => u.update_type === "NEW_INCIDENT");
  const coveredUrls = new Set<string>();
  for (const u of existingUpdates) {
    if (Array.isArray(u.source_urls)) {
      for (const rawUrl of u.source_urls) {
        if (typeof rawUrl === "string" && rawUrl.trim()) {
          coveredUrls.add(rawUrl.trim().toLowerCase());
        }
      }
    }
  }

  type TimelineSourceItem = {
    url: string;
    publisher: string;
    publishedAt: Date;
    sourceType: SourceTypeFamily;
    label: string;
  };

  const mergedMap = new Map<string, TimelineSourceItem>();
  const addSourceItem = (
    rawUrl: string | null | undefined,
    publisher: string | null | undefined,
    rawDate: string | Date | null | undefined,
    explicitType?: string | null,
    label?: string | null,
    attribution?: string | null,
  ) => {
    const url = (rawUrl || "").trim();
    if (!url) return;
    const key = url.toLowerCase();
    const dt = rawDate ? new Date(rawDate) : null;
    const validDt =
      dt && !Number.isNaN(dt.getTime())
        ? dt
        : new Date(inc.first_disclosure_at || inc.first_seen_at || inc.reported_date || inc.incident_date || Date.now());
    const pubName = (publisher || "").trim() || "Public source";
    const sType = (explicitType as SourceTypeFamily) || classifySourceFamily(pubName, url, attribution);
    const existing = mergedMap.get(key);
    if (!existing || validDt.getTime() < existing.publishedAt.getTime()) {
      mergedMap.set(key, {
        url,
        publisher: pubName,
        publishedAt: validDt,
        sourceType: sType,
        label: (label || "").trim(),
      });
    }
  };

  for (const a of articlesRes.rows) {
    addSourceItem(a.canonical_url, a.publisher, a.published_at || a.discovered_at, a.source_type, a.title);
  }
  for (const s of sourcesRes.rows) {
    addSourceItem(s.canonical_url, s.source_name, s.published_at_utc, null, s.title || s.attribution_label, s.attribution_label);
  }
  if (inc.official_source_url) {
    addSourceItem(inc.official_source_url, "Official / primary disclosure", inc.first_disclosure_at || inc.reported_date, "primary", "");
  }

  const chronologicalSources = [...mergedMap.values()].sort(
    (a, b) => a.publishedAt.getTime() - b.publishedAt.getTime(),
  );

  const eventDateVal = inc.event_date_start || inc.incident_date || null;
  const fallbackReported = new Date(
    inc.first_disclosure_at || inc.first_seen_at || inc.reported_date || inc.incident_date || Date.now(),
  );
  const shortFacts = truncateToWordLimit(
    inc.factual_summary_short || inc.verified_attack_facts || inc.summary || inc.title || inc.victim,
    38,
  );
  let inserted = 0;

  if (!hasInitUpdate) {
    const first = chronologicalSources[0] ?? null;
    const initDate = first ? first.publishedAt : fallbackReported;
    const initSourceLabel = first
      ? ` via ${first.publisher} (${first.sourceType.replace(/_/g, " ")})`
      : "";
    const initSummary = `Initial disclosure${initSourceLabel}: ${shortFacts}`;
    const initUrls = first ? [first.url] : [];
    const ins = await pool.query(
      `INSERT INTO cyber_incident_updates
         (id, incident_id, update_type, event_at, reported_at, material, change_summary,
          prior_facts, new_facts, evidence_ids, source_urls, material_version, created_by)
       VALUES ($1, $2, 'NEW_INCIDENT', $3, $4, true, $5, '{}'::jsonb, $6::jsonb, '[]'::jsonb, $7::jsonb, 1, 'timeline_sync')
       ON CONFLICT (id) DO NOTHING`,
      [
        `tl-${incidentId.slice(0, 12)}-init`,
        incidentId,
        eventDateVal,
        initDate,
        initSummary,
        JSON.stringify({
          impact: inc.business_impact_status || "UNKNOWN",
          recovery: inc.recovery_status_enum || "UNKNOWN",
        }),
        JSON.stringify(initUrls),
      ],
    );
    inserted += ins.rowCount ?? 0;
    if (first) coveredUrls.add(first.url.toLowerCase());
  }

  let prevMs = chronologicalSources[0]?.publishedAt.getTime() ?? fallbackReported.getTime();
  for (let i = 0; i < chronologicalSources.length; i += 1) {
    const src = chronologicalSources[i]!;
    if (coveredUrls.has(src.url.toLowerCase())) continue;
    const deltaHours = Math.abs(src.publishedAt.getTime() - prevMs) / 3_600_000;
    const isMaterialSrc =
      src.sourceType === "primary" || src.sourceType === "independent_reporting" || deltaHours >= 12;
    const updateType = isMaterialSrc ? "MATERIAL_UPDATE" : "DUPLICATE_REPORTING";
    const typeLabel = src.sourceType.replace(/_/g, " ");
    const detailText = src.label && src.label.length >= 6 ? `: ${truncateToWordLimit(src.label, 28)}` : "";
    const changeSummary = isMaterialSrc
      ? `Corroborated via ${src.publisher} (${typeLabel})${detailText}`
      : `Additional coverage via ${src.publisher} (${typeLabel})${detailText}`;
    const ins = await pool.query(
      `INSERT INTO cyber_incident_updates
         (id, incident_id, update_type, event_at, reported_at, material, change_summary,
          prior_facts, new_facts, evidence_ids, source_urls, material_version, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, '{}'::jsonb, '{}'::jsonb, '[]'::jsonb, $8::jsonb, $9, 'timeline_sync')
       ON CONFLICT (id) DO NOTHING`,
      [
        `tl-${incidentId.slice(0, 12)}-src-${i}`,
        incidentId,
        updateType,
        eventDateVal,
        src.publishedAt,
        isMaterialSrc,
        changeSummary,
        JSON.stringify([src.url]),
        Number(inc.material_update_version ?? 1),
      ],
    );
    inserted += ins.rowCount ?? 0;
    coveredUrls.add(src.url.toLowerCase());
    prevMs = src.publishedAt.getTime();
  }

  const rawUpdatesDetail = (inc.updates_detail || "").trim();
  const hasDetailAlready = existingUpdates.some(
    (u: any) =>
      typeof u.change_summary === "string" &&
      rawUpdatesDetail &&
      u.change_summary.toLowerCase().includes(rawUpdatesDetail.slice(0, 32).toLowerCase()),
  );
  if (
    rawUpdatesDetail.length >= 12 &&
    !/^(none|n\/a|initial disclosure|no updates?)$/i.test(rawUpdatesDetail) &&
    !/initial brief:\s*no further updates|no further updates have been published/i.test(rawUpdatesDetail) &&
    !hasDetailAlready
  ) {
    const minTs = prevMs;
    const rawUpd = new Date(
      inc.last_material_update_at || inc.reported_date || inc.incident_date || Date.now(),
    );
    const updDate = rawUpd.getTime() < minTs ? new Date(minTs + 60_000) : rawUpd;
    const ins = await pool.query(
      `INSERT INTO cyber_incident_updates
         (id, incident_id, update_type, event_at, reported_at, material, change_summary,
          prior_facts, new_facts, evidence_ids, source_urls, material_version, created_by)
       VALUES ($1, $2, 'MATERIAL_UPDATE', $3, $4, true, $5, '{}'::jsonb, $6::jsonb, '[]'::jsonb, '[]'::jsonb, $7, 'timeline_sync')
       ON CONFLICT (id) DO NOTHING`,
      [
        `tl-${incidentId.slice(0, 12)}-upd`,
        incidentId,
        eventDateVal,
        updDate,
        `Status & update note: ${truncateToWordLimit(rawUpdatesDetail, 42)}`,
        JSON.stringify({
          impact: inc.business_impact_status || "UNKNOWN",
          recovery: inc.recovery_status_enum || "UNKNOWN",
        }),
        Number(inc.material_update_version ?? 1),
      ],
    );
    inserted += ins.rowCount ?? 0;
  }

  return inserted;
}

// ============================================================================
// Non-Destructive Resumable Backfill & Shadow Evaluation (Spec §12)
// ============================================================================

export async function runSafeBackfillAndShadowBatch(
  pool: Pool,
  opts?: { limit?: number; dryRunShadow?: boolean },
): Promise<{
  processed: number;
  remainingLegacyPending: number;
  shadowDiffCount: number;
  countsByRelevance: Record<string, number>;
  countsByAction: Record<string, number>;
  legacyInsufficientCount: number;
  samples: Array<{
    id: string;
    victim: string;
    current_relevance: string;
    recommended_next_action: string;
    legacy_next_action: string | null;
    why_meshdefend: string;
  }>;
}> {
  const limit = Math.min(Math.max(opts?.limit ?? 150, 1), 1000);
  const config = await loadWorkspaceConfig(pool);
  const rowsRes = await pool.query<any>(
    `SELECT * FROM cyber_incidents
      WHERE backfill_status = 'legacy_pending'
        AND merged_into_incident_id IS NULL
      ORDER BY reported_date DESC, source_count DESC
      LIMIT $1`,
    [limit],
  );

  let shadowDiffCount = 0;
  let legacyInsufficientCount = 0;
  const countsByRelevance: Record<string, number> = { HIGH: 0, POTENTIAL: 0, NONE: 0, UNKNOWN: 0 };
  const countsByAction: Record<string, number> = {
    UNCLASSIFIED: 0,
    INVESTIGATE: 0,
    MONITOR: 0,
    DEFER: 0,
    OUTREACH_READY: 0,
    ARCHIVE: 0,
  };
  const samples: Array<any> = [];

  for (const row of rowsRes.rows) {
    const srcRes = await pool.query<any>(
      `SELECT * FROM cyber_incident_sources WHERE incident_id = $1 ORDER BY published_at_utc DESC`,
      [row.id],
    );
    const sources = srcRes.rows;
    const sourceTypes = sources.map((s) => classifySourceFamily(s.source_name, s.canonical_url, s.attribution_label));
    const hasPrimaryOrReporting = sourceTypes.some((t) => t === "primary" || t === "independent_reporting");
    const isTrackerOnly = sourceTypes.length > 0 && sourceTypes.every((t) => t === "attacker_claim");
    const isOutageLead = sources.some((s) => /ioda|cloudflare radar/i.test(s.source_name));
    const isBreachPrivacyFeed = sources.some((s) => /have i been pwned|hibp/i.test(s.source_name));

    // Resolve company safely without inventing domain
    const company = await resolveOrCreateCompany(pool, {
      name: row.victim,
      country: row.country,
      industry: row.sector,
      config,
      entityStatus: isNonEntityOrGenericVictim(row.victim) ? "unresolved" : "resolved",
    });

    const factText = `${row.verified_attack_facts || ""} ${row.disruption_downtime || ""} ${row.recovery_status || ""} ${row.summary || ""}`;
    const positiveFactText = stripNegatedOperationalClauses(factText);
    const explicitNone = hasExplicitNoOperationalDisruption(factText);
    const hasExplicitConsequence =
      !explicitNone &&
      Boolean(row.disruption_downtime && !/^NOT\s+CONFIRMED|not\s+disclosed|unknown/i.test(row.disruption_downtime.trim())) &&
      /\b(offline|disrupt|halt|outage|erp|clinical|backup|restore|production\s+(?:down|offline|halt|disrupt)|payment\s+(?:system|platform)\s+(?:down|offline|outage))\b/i.test(
        positiveFactText,
      );

    const mappedImpact: BusinessImpactStatus = hasExplicitConsequence
      ? "CONFIRMED"
      : explicitNone
        ? "EXPLICITLY_NONE"
        : isBreachPrivacyFeed
          ? "UNKNOWN"
          : "UNKNOWN";

    let mappedRecovery: RecoveryStatusEnum = "UNKNOWN";
    const recLow = (row.recovery_status || "").toLowerCase();
    if (explicitNone || /no\s+(?:service\s+)?disruption/i.test(recLow)) mappedRecovery = "NO_DISRUPTION_CONFIRMED";
    else if (!/^not\s+confirmed/i.test(recLow) && /restored|normal operations|back online/i.test(recLow)) mappedRecovery = "RESTORED";
    else if (!/^not\s+confirmed/i.test(recLow) && /partially restored/i.test(recLow)) mappedRecovery = "PARTIALLY_RESTORED";
    else if (!/^not\s+confirmed/i.test(recLow) && /recovering|restoration underway/i.test(recLow)) mappedRecovery = "RECOVERING";
    else if (!/^not\s+confirmed/i.test(recLow) && /ongoing|active|offline|down|disrupted/i.test(recLow)) mappedRecovery = "ACTIVE_DISRUPTION";

    // Rule §12 #2: Never treat legacy AI brief text with zero source evidence or unverified deep_brief_status != 'ready' as verified!
    const hasVerifiedDeepBrief = row.deep_brief_status === "ready" && (sources.length > 0 || row.official_source_url);
    const legacyInsufficient =
      !isTrackerOnly &&
      !isBreachPrivacyFeed &&
      !isOutageLead &&
      row.kind === "incident" &&
      !hasVerifiedDeepBrief;

    if (legacyInsufficient) legacyInsufficientCount += 1;

    const routingCategory: RoutingCategory =
      row.kind === "advisory" || row.kind === "threat_report" || row.kind === "vulnerability"
        ? row.kind
        : isOutageLead
          ? "outage_lead"
          : isTrackerOnly
            ? "unverified_lead"
            : "incident";

    if (!opts?.dryRunShadow) {
      await pool.query(
        `UPDATE cyber_incidents
            SET company_id = $2,
                entity_resolution_status = $3,
                routing_category = $4,
                incident_type_v2 = CASE
                  WHEN attack_type IN ('ransomware','data_breach','ddos','supply_chain','other') THEN attack_type
                  ELSE 'other'
                END,
                business_impact_status = $5,
                business_impact_short = CASE
                  WHEN $5 = 'CONFIRMED' THEN left(COALESCE(NULLIF(disruption_downtime, ''), summary), 180)
                  ELSE NULL
                END,
                recovery_status_enum = $6,
                recovery_as_of = CASE WHEN $6 <> 'UNKNOWN' THEN COALESCE(last_material_update_at, reported_date::timestamptz) ELSE NULL END,
                factual_summary_short = left(COALESCE(NULLIF(verified_attack_facts, ''), summary), 280),
                backfill_status = CASE WHEN $7 THEN 'legacy_insufficient_evidence' ELSE 'shadow_evaluated' END
          WHERE id = $1`,
        [
          row.id,
          company.companyId,
          company.resolutionStatus,
          routingCategory,
          mappedImpact,
          mappedRecovery,
          legacyInsufficient,
        ],
      );

      // Seed structured evidence claim row if none exists and source URL exists
      const evCountRes = await pool.query<{ cnt: number }>(
        `SELECT count(*)::int AS cnt FROM cyber_incident_evidence WHERE incident_id = $1`,
        [row.id],
      );
      if ((evCountRes.rows[0]?.cnt ?? 0) === 0 && sources[0]) {
        const s = sources[0];
        const st = classifySourceFamily(s.source_name, s.canonical_url, s.attribution_label);
        const assertion =
          st === "attacker_claim"
            ? "claimed"
            : hasVerifiedDeepBrief && hasPrimaryOrReporting
              ? "confirmed"
              : hasPrimaryOrReporting
                ? "reported"
                : "suspected";
        await pool.query(
          `INSERT INTO cyber_incident_evidence
             (id, incident_id, article_url, publisher, source_type, claim_id, claim_type,
              claim_text, excerpt, attribution, assertion_status, as_of_date)
           VALUES ($1, $2, $3, $4, $5, 'c-legacy-1', 'incident', $6, $7, $4, $8, $9)`,
          [
            `ev-legacy-${row.id.slice(0, 12)}`,
            row.id,
            s.canonical_url,
            s.source_name,
            st,
            truncateToWordLimit(row.summary || row.title, 45),
            truncateToWordLimit(row.verified_attack_facts || row.title, 50),
            assertion,
            s.published_at_utc || row.reported_date,
          ],
        );
      }
    }

    await ensureIncidentTimelinePopulated(pool, row.id);
    const res = await recomputeIncidentQualification(pool, row.id, { notifyOnTransitions: false });
    countsByRelevance[res.current_relevance] = (countsByRelevance[res.current_relevance] ?? 0) + 1;
    countsByAction[res.recommended_next_action] = (countsByAction[res.recommended_next_action] ?? 0) + 1;
    const updatedRowRes = await pool.query<{ why_meshdefend: string; legacy_next_action_snapshot: string | null; next_action: string }>(
      `SELECT why_meshdefend, legacy_next_action_snapshot, next_action FROM cyber_incidents WHERE id = $1`,
      [row.id],
    );
    const updatedRow = updatedRowRes.rows[0];
    if (updatedRow?.legacy_next_action_snapshot && updatedRow.legacy_next_action_snapshot !== updatedRow.next_action) {
      shadowDiffCount += 1;
    }
    if (samples.length < 24) {
      samples.push({
        id: row.id,
        victim: row.victim,
        current_relevance: res.current_relevance,
        recommended_next_action: res.recommended_next_action,
        legacy_next_action: updatedRow?.legacy_next_action_snapshot ?? row.next_action,
        why_meshdefend: updatedRow?.why_meshdefend ?? "",
      });
    }
  }

  const remRes = await pool.query<{ cnt: number }>(
    `SELECT count(*)::int AS cnt FROM cyber_incidents WHERE backfill_status = 'legacy_pending' AND merged_into_incident_id IS NULL`,
  );

  return {
    processed: rowsRes.rows.length,
    remainingLegacyPending: remRes.rows[0]?.cnt ?? 0,
    shadowDiffCount,
    countsByRelevance,
    countsByAction,
    legacyInsufficientCount,
    samples,
  };
}

// ============================================================================
// Targeted Follow-Up Intelligence Monitoring (Spec §8)
// ============================================================================

export async function searchFollowupLeadsForIncident(
  incident: { id: string; victim: string; incident_date: string | null },
  fetchFn: typeof fetch = fetch,
): Promise<{
  provider: "serper" | "google_news_rss" | "unavailable";
  queryUsed: string;
  results: Array<{ url: string; title: string; sourceName: string; snippet: string; publishedAt: Date }>;
  manualSearchUrl: string;
  blocker?: string;
}> {
  const queryUsed = `"${incident.victim.replace(/"/g, "")}" (recovery OR restored OR "service resumed" OR postmortem OR "resilience" OR cyberattack)`;
  const manualSearchUrl = `https://www.google.com/search?q=${encodeURIComponent(queryUsed)}`;
  const serperKey = process.env.SERPER_API_KEY?.trim();

  if (serperKey) {
    try {
      const res = await fetchFn("https://google.serper.dev/news", {
        method: "POST",
        headers: {
          "X-API-KEY": serperKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ q: queryUsed, num: 5 }),
        signal: AbortSignal.timeout(8_000),
      });
      if (res.ok) {
        const data = (await res.json()) as { news?: Array<{ link?: string; title?: string; source?: string; snippet?: string; date?: string }> };
        const items: Array<{ url: string; title: string; sourceName: string; snippet: string; publishedAt: Date }> = [];
        for (const n of data.news ?? []) {
          if (!n.link || !n.title) continue;
          try {
            validatePublicHttpsUrl(n.link);
            items.push({
              url: canonicalizeIncidentUrl(n.link),
              title: stripHtmlToSnippet(n.title, 220),
              sourceName: stripHtmlToSnippet(n.source || "News Search", 80),
              snippet: stripHtmlToSnippet(n.snippet || n.title, 350),
              publishedAt: n.date && !Number.isNaN(Date.parse(n.date)) ? new Date(n.date) : new Date(),
            });
          } catch {}
        }
        return { provider: "serper", queryUsed, results: items, manualSearchUrl };
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        provider: "unavailable",
        queryUsed,
        results: [],
        manualSearchUrl,
        blocker: `Lawful search call failed (${msg}); use manual search link.`,
      };
    }
  }

  return {
    provider: "unavailable",
    queryUsed,
    results: [],
    manualSearchUrl,
    blocker: "SERPER_API_KEY not configured or search provider unavailable; use manual verification link.",
  };
}

export async function runFollowupWatchJob(
  pool: Pool,
  opts?: {
    incidentId?: string;
    limit?: number;
    fetchFn?: typeof fetch;
    extractLlmFn?: (input: { systemPrompt: string; userPrompt: string }) => Promise<unknown>;
  },
): Promise<{
  checked: number;
  articlesDiscovered: number;
  materialUpdates: number;
  errors: string[];
}> {
  const limit = opts?.incidentId ? 1 : Math.min(Math.max(opts?.limit ?? 8, 1), 25);
  const dueRes = await pool.query<any>(
    opts?.incidentId
      ? `SELECT j.*, ci.victim, to_char(ci.incident_date, 'YYYY-MM-DD') AS incident_date
           FROM cyber_followup_jobs j
           JOIN cyber_incidents ci ON ci.id = j.incident_id
          WHERE j.incident_id = $1
          LIMIT 1`
      : `SELECT j.*, ci.victim, to_char(ci.incident_date, 'YYYY-MM-DD') AS incident_date
           FROM cyber_followup_jobs j
           JOIN cyber_incidents ci ON ci.id = j.incident_id
          WHERE j.watch_enabled = true
            AND j.paused = false
            AND (j.next_review_at IS NULL OR j.next_review_at <= NOW())
            AND (j.manual_extended = true OR j.horizon_ends_at IS NULL OR j.horizon_ends_at >= NOW())
          ORDER BY j.next_review_at ASC NULLS FIRST
          LIMIT $1`,
    [opts?.incidentId ?? limit],
  );

  let checked = 0;
  let articlesDiscovered = 0;
  let materialUpdates = 0;
  const errors: string[] = [];

  for (const job of dueRes.rows) {
    checked += 1;
    try {
      const searchRes = await searchFollowupLeadsForIncident(
        { id: job.incident_id, victim: job.victim, incident_date: job.incident_date },
        opts?.fetchFn,
      );
      if (searchRes.blocker) {
        errors.push(`${job.victim}: ${searchRes.blocker}`);
      }
      for (const hit of searchRes.results) {
        const exists = await pool.query<{ id: string }>(
          `SELECT id FROM cyber_incident_articles WHERE incident_id = $1 AND canonical_url = $2 LIMIT 1`,
          [job.incident_id, hit.url],
        );
        if (exists.rowCount) continue;
        articlesDiscovered += 1;

        const extRes = await extractStructuredArticleWithCache(
          pool,
          {
            sourceName: hit.sourceName,
            canonicalUrl: hit.url,
            title: hit.title,
            snippet: hit.snippet,
            publishedAt: hit.publishedAt,
            fetchContent: true,
          },
          { fetchFn: opts?.fetchFn, extractLlmFn: opts?.extractLlmFn },
        );
        const ingRes = await ingestExtractedArticle(pool, {
          sourceName: hit.sourceName,
          canonicalUrl: hit.url,
          title: hit.title,
          publishedAt: hit.publishedAt,
          extraction: extRes.extraction,
        });
        if (ingRes.updateTypes.some((t) => t === "MATERIAL_UPDATE" || t === "CORRECTION" || t === "CONFLICT")) {
          materialUpdates += 1;
        }
      }

      const intervalHours =
        job.cadence_tier === "daily_14d" ? 24 : job.cadence_tier === "every_3d_30d" ? 72 : 168;
      await pool.query(
        `UPDATE cyber_followup_jobs
            SET last_checked_at = NOW(),
                next_review_at = NOW() + ($2 || ' hours')::interval,
                last_query_used = $3,
                last_status = $4,
                last_error = $5,
                watch_enabled = CASE
                  WHEN manual_extended THEN true
                  WHEN horizon_ends_at IS NOT NULL AND horizon_ends_at < NOW() THEN false
                  ELSE watch_enabled
                END,
                updated_at = NOW()
          WHERE incident_id = $1`,
        [
          job.incident_id,
          String(intervalHours),
          searchRes.queryUsed,
          searchRes.blocker ? "manual_search_needed" : "ok",
          searchRes.blocker ?? null,
        ],
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`${job.victim}: ${msg.slice(0, 160)}`);
      await pool.query(
        `UPDATE cyber_followup_jobs SET last_checked_at = NOW(), last_status = 'error', last_error = $2 WHERE incident_id = $1`,
        [job.incident_id, msg.slice(0, 300)],
      ).catch(() => {});
    }
  }

  return { checked, articlesDiscovered, materialUpdates, errors };
}
