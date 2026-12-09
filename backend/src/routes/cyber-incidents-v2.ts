import { randomUUID, createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Pool } from "pg";
import { z } from "zod";
import { ApiError, readJson, sendJson } from "../http/json.js";
import {
  buildSafeOutreachDraft,
  evaluateQualificationGates,
  isNonEntityOrGenericVictim,
  suggestBuyerRolesForUseCase,
  type CapabilityAvailability,
  type CapabilityMatch,
  type CommercialPriority,
  type EngagementStatus,
  type IcpFitLevel,
  type RecommendedNextAction,
  type RelevanceLevel,
} from "../lib/incident-qualification.js";
import { hasAnyRole, recordAuditEvent, type ActorContext } from "../lib/team-rbac.js";
import { findOutreachLockForUpdate, isCooldownActive, normalizeCompanyKey } from "../lib/team-outreach.js";
import {
  formatGtmOpportunitiesCsv,
  formatIncidentEvidenceCsv,
  formatIncidentUpdatesCsv,
  generateDeepIncidentDossier,
} from "../services/incident-dossier.js";
import { groqApiKeys } from "../lib/llm.js";
import {
  createCapabilityDefinition,
  deleteCapabilityDefinition,
  ensureIncidentTimelinePopulated,
  loadCapabilityRegistry,
  loadWorkspaceConfig,
  mergeIncidentsSafe,
  recomputeIncidentQualification,
  runFollowupWatchJob,
  runSafeBackfillAndShadowBatch,
  searchFollowupLeadsForIncident,
  slugifyCapabilityId,
  splitIncidentArticleSafe,
  updateWorkspaceConfig,
  upsertCapabilityDefinition,
} from "../services/incident-qualification-service.js";

function actorCanApprove(actor?: ActorContext): boolean {
  if (!actor) return false;
  return hasAnyRole(actor, ["admin", "approver"]);
}

function actorCanWrite(actor?: ActorContext): boolean {
  if (!actor) return true; // Backward-compat when invoked directly in isolated unit tests without RBAC middleware
  return hasAnyRole(actor, ["admin", "approver", "member"]);
}

/** Executes an async worker across incident IDs with bounded concurrency and isolated per-ID failure tracking. */
async function runIncidentBatch(
  ids: string[],
  concurrency: number,
  workerFn: (id: string) => Promise<unknown>,
): Promise<{ updatedCount: number; failedIds: string[]; errors: string[] }> {
  if (ids.length === 0) return { updatedCount: 0, failedIds: [], errors: [] };
  let cursor = 0;
  let updatedCount = 0;
  const failedIds: string[] = [];
  const errors: string[] = [];
  let firstError: unknown = null;
  const workerCount = Math.min(Math.max(1, concurrency), ids.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (cursor < ids.length) {
        const id = ids[cursor++];
        try {
          await workerFn(id);
          updatedCount += 1;
        } catch (err) {
          failedIds.push(id);
          const msg = err instanceof Error ? err.message : String(err);
          if (errors.length < 5) errors.push(msg.slice(0, 180));
          if (!firstError) firstError = err;
        }
      }
    }),
  );
  if (updatedCount === 0 && firstError) {
    throw firstError;
  }
  return { updatedCount, failedIds, errors };
}

/** Runs qualification gate recomputation across multiple incidents with bounded concurrency and isolated per-ID failure tracking. */
async function recomputeIncidentBatch(
  db: Pool,
  ids: string[],
  opts: { reviewerOid: string; notifyOnTransitions?: boolean },
): Promise<{ updatedCount: number; failedIds: string[] }> {
  const res = await runIncidentBatch(ids, 6, (id) => recomputeIncidentQualification(db, id, opts));
  return { updatedCount: res.updatedCount, failedIds: res.failedIds };
}

/** Hydrates paginated incident rows with v2 company, assessment, outreach workflow, claim lock, and per-user unread counts. */
export async function hydrateSalesQueueRows(
  db: Pool,
  rows: any[],
  ownerOid: string,
): Promise<any[]> {
  if (!rows.length) return rows;
  const ids = rows.map((r) => r.id).filter(Boolean);
  const companyIds = [...new Set(rows.map((r) => r.company_id).filter(Boolean))];
  const normCompanies = [
    ...new Set(
      rows
        .map((r) => normalizeCompanyKey(r.victim || r.victim_normalized || ""))
        .filter((v): v is string => Boolean(v)),
    ),
  ];

  const [v2ColsRes, companiesRes, workflowsRes, assessmentsRes, readStatesRes, locksRes, siblingRes, followupsRes, evidenceRes] =
    await Promise.all([
      db
        .query<any>(
          `SELECT id, company_id, entity_resolution_status, incident_type_v2, routing_category,
                  verification_status, to_char(event_date_start, 'YYYY-MM-DD') AS event_date_start,
                  first_disclosure_at, last_material_update_at, last_checked_at, stabilized_at,
                  factual_summary_short, extra_info, unknowns_json, review_reasons_json,
                  business_impact_status, business_impact_short, affected_services, affected_systems,
                  downtime_minutes, downtime_text, recovery_status_enum, recovery_as_of,
                  evidence_confidence, current_relevance, strategic_relevance,
                  commercial_priority, recommended_next_action, engagement_status,
                  outreach_sensitivity_v2, why_meshdefend, action_blocker_reasons,
                  missing_gates, research_checklist, approved_outreach_angle,
                  independent_source_count, article_count, material_update_version,
                  material_update_count, manual_archived, manual_archive_reason,
                  backfill_status, legacy_next_action_snapshot, merged_into_incident_id
             FROM cyber_incidents
            WHERE id = ANY($1::text[])`,
          [ids],
        )
        .catch(() => ({ rows: [] as any[] })),
      companyIds.length > 0
        ? db
            .query<any>(`SELECT * FROM cyber_companies WHERE id = ANY($1::text[])`, [companyIds])
            .catch(() => ({ rows: [] as any[] }))
        : Promise.resolve({ rows: [] as any[] }),
      db
        .query<any>(`SELECT * FROM cyber_incident_outreach_workflows WHERE incident_id = ANY($1::text[])`, [ids])
        .catch(() => ({ rows: [] as any[] })),
      db
        .query<any>(
          `SELECT DISTINCT ON (incident_id) *
             FROM cyber_opportunity_assessments
            WHERE incident_id = ANY($1::text[])
            ORDER BY incident_id, created_at DESC`,
          [ids],
        )
        .catch(() => ({ rows: [] as any[] })),
      db
        .query<{ incident_id: string; last_seen_material_version: number }>(
          `SELECT incident_id, last_seen_material_version
             FROM cyber_user_read_states
            WHERE user_oid = $1 AND incident_id = ANY($2::text[])`,
          [ownerOid, ids],
        )
        .catch(() => ({ rows: [] as any[] })),
      normCompanies.length > 0
        ? db
            .query<any>(
              `SELECT l.normalized_company, l.claimed_by_oid,
                      COALESCE(NULLIF(u.display_name, ''), u.email, l.claimed_by_oid) AS claimed_by_name,
                      l.claim_status, l.cooldown_until::text
                 FROM account_outreach_locks l
                 LEFT JOIN app_users u ON u.entra_oid = l.claimed_by_oid
                WHERE l.normalized_company = ANY($1::text[])`,
              [normCompanies],
            )
            .catch(() => ({ rows: [] as any[] }))
        : Promise.resolve({ rows: [] as any[] }),
      companyIds.length > 0
        ? db
            .query<{ company_id: string; cnt: number }>(
              `SELECT company_id, count(*)::int AS cnt
                 FROM cyber_incidents
                WHERE company_id = ANY($1::text[]) AND merged_into_incident_id IS NULL
                GROUP BY company_id`,
              [companyIds],
            )
            .catch(() => ({ rows: [] as any[] }))
        : Promise.resolve({ rows: [] as any[] }),
      db
        .query<any>(`SELECT * FROM cyber_followup_jobs WHERE incident_id = ANY($1::text[])`, [ids])
        .catch(() => ({ rows: [] as any[] })),
      db
        .query<any>(
          `SELECT * FROM cyber_incident_evidence
            WHERE incident_id = ANY($1::text[]) AND is_active = true
            ORDER BY created_at DESC`,
          [ids],
        )
        .catch(() => ({ rows: [] as any[] })),
    ]);

  const v2ById = new Map(v2ColsRes.rows.map((r) => [r.id, r]));
  const compById = new Map(companiesRes.rows.map((c) => [c.id, c]));
  const wfById = new Map(workflowsRes.rows.map((w) => [w.incident_id, w]));
  const assessById = new Map(assessmentsRes.rows.map((a) => [a.incident_id, a]));
  const readById = new Map(readStatesRes.rows.map((r) => [r.incident_id, Number(r.last_seen_material_version ?? 0)]));
  const lockByNorm = new Map(locksRes.rows.map((l) => [l.normalized_company, l]));
  const siblingByComp = new Map(siblingRes.rows.map((s) => [s.company_id, Number(s.cnt ?? 1)]));
  const fwById = new Map(followupsRes.rows.map((f) => [f.incident_id, f]));
  const evByInc = new Map<string, any[]>();
  for (const e of evidenceRes.rows) {
    const arr = evByInc.get(e.incident_id) ?? [];
    if (arr.length < 6) arr.push(e);
    evByInc.set(e.incident_id, arr);
  }

  return rows.map((row) => {
    const v2 = v2ById.get(row.id) ?? {};
    const comp = v2.company_id ? compById.get(v2.company_id) : null;
    const wf = wfById.get(row.id) ?? null;
    const assess = assessById.get(row.id) ?? null;
    const normComp = normalizeCompanyKey(row.victim || row.victim_normalized || "");
    const lock = normComp ? lockByNorm.get(normComp) : null;
    const lockActive = lock ? isCooldownActive(lock.cooldown_until, lock.claim_status) : false;

    const matVersion = Number(v2.material_update_version ?? 1);
    const seenVersion = readById.get(row.id) ?? 0;
    const unreadUpdates = Math.max(0, Number(v2.material_update_count ?? 0) > 0 && matVersion > seenVersion ? 1 : 0);

    const allMatches: CapabilityMatch[] = Array.isArray(assess?.capability_matches) ? assess.capability_matches : [];
    const currentCapabilities = allMatches.filter((m) => m.availability !== "roadmap");
    const roadmapMatches = allMatches.filter((m) => m.availability === "roadmap");

    return {
      ...row,
      ...v2,
      company: comp
        ? {
            id: comp.id,
            legal_name: comp.legal_name,
            display_name: comp.display_name,
            verified_domain: comp.verified_domain,
            industry: comp.industry,
            hq_country: comp.hq_country,
            employee_band: comp.employee_band,
            icp_fit: comp.icp_fit,
            icp_reasons: comp.icp_reasons ?? [],
            icp_exception_approved: Boolean(comp.icp_exception_approved),
            crm_status: comp.crm_status,
            crm_owner_name: comp.crm_owner_name,
            suppression_status: comp.suppression_status,
            suppression_reason: comp.suppression_reason,
            warm_intro_route: comp.warm_intro_route,
            partner_route: comp.partner_route,
          }
        : null,
      icp_fit: assess?.icp_fit ?? comp?.icp_fit ?? "UNKNOWN",
      capability_matches: currentCapabilities,
      roadmap_matches: roadmapMatches,
      outreach_route: assess?.outreach_route ?? wf?.outreach_route ?? "unverified",
      other_company_incidents_count: Math.max(0, (v2.company_id ? (siblingByComp.get(v2.company_id) ?? 1) : 1) - 1),
      active_claim: lock
        ? {
            claimed_by_oid: lock.claimed_by_oid,
            claimed_by_name: lock.claimed_by_name,
            claim_status: lock.claim_status,
            cooldown_until: lock.cooldown_until,
            active: lockActive,
            is_mine: lock.claimed_by_oid === ownerOid,
          }
        : null,
      outreach_workflow: wf ?? null,
      followup_job: fwById.get(row.id) ?? null,
      evidence_preview: evByInc.get(row.id) ?? [],
      unread_updates_count: unreadUpdates,
    };
  });
}

/** Filter-aware canonical KPI summary counts for header shortcuts (Spec §9.1). */
export async function loadSalesQueueKpis(
  db: Pool,
  ownerOid: string,
  filter?: { whereSql?: string; params?: any[]; hasDateFilter?: boolean },
): Promise<Record<string, number>> {
  try {
    const whereClause = filter?.whereSql?.trim() ? filter.whereSql : "TRUE";
    const params = filter?.params ?? [];
    const matWindowCondition = filter?.hasDateFilter
      ? "COALESCE(ci.material_update_count, 0) > 0"
      : "ci.last_material_update_at >= NOW() - INTERVAL '24 hours' AND COALESCE(ci.material_update_count, 0) > 0";

    const res = await db.query<any>(
      `SELECT
         count(*) FILTER (WHERE ci.kind = 'incident' AND ci.merged_into_incident_id IS NULL AND NOT COALESCE(ci.manual_archived, false) AND ci.recommended_next_action = 'OUTREACH_READY')::int AS outreach_ready_incidents,
         count(DISTINCT COALESCE(ci.company_id, NULLIF(ci.victim_normalized, ''))) FILTER (WHERE ci.kind = 'incident' AND ci.merged_into_incident_id IS NULL AND NOT COALESCE(ci.manual_archived, false) AND ci.recommended_next_action = 'OUTREACH_READY')::int AS outreach_ready_accounts,
         count(*) FILTER (WHERE ci.kind = 'incident' AND ci.merged_into_incident_id IS NULL AND NOT COALESCE(ci.manual_archived, false) AND ci.recommended_next_action = 'INVESTIGATE')::int AS research_needed_count,
         count(*) FILTER (WHERE ci.kind = 'incident' AND ci.merged_into_incident_id IS NULL AND NOT COALESCE(ci.manual_archived, false) AND ci.recommended_next_action = 'MONITOR')::int AS monitoring_count,
         count(*) FILTER (WHERE ci.kind = 'incident' AND ci.merged_into_incident_id IS NULL AND NOT COALESCE(ci.manual_archived, false) AND ci.recommended_next_action = 'DEFER')::int AS deferred_count,
         count(*) FILTER (WHERE ci.kind = 'incident' AND ci.merged_into_incident_id IS NULL AND NOT COALESCE(ci.manual_archived, false) AND ci.recommended_next_action = 'UNCLASSIFIED')::int AS unclassified_count,
         count(*) FILTER (WHERE ci.kind = 'incident' AND ci.merged_into_incident_id IS NULL AND NOT COALESCE(ci.manual_archived, false) AND ${matWindowCondition})::int AS material_updates_24h,
         count(*) FILTER (WHERE ci.kind = 'incident' AND ci.merged_into_incident_id IS NULL AND NOT COALESCE(ci.manual_archived, false) AND ci.commercial_priority IN ('P1', 'P2'))::int AS qualified_count,
         count(*) FILTER (WHERE ci.merged_into_incident_id IS NULL AND NOT COALESCE(ci.manual_archived, false) AND ci.triage_status <> 'dismissed' AND ci.next_action <> 'DISMISS')::int AS total_filtered_active
       FROM cyber_incidents AS ci
      WHERE ${whereClause}`,
      params,
    );
    const ownerParamIdx = params.length + 1;
    const unreadRes = await db
      .query<{ unread_cnt: number }>(
        `SELECT count(*)::int AS unread_cnt
           FROM cyber_incidents AS ci
           LEFT JOIN cyber_user_read_states rs ON rs.incident_id = ci.id AND rs.user_oid = $${ownerParamIdx}
          WHERE (${whereClause})
            AND ci.kind = 'incident'
            AND ci.merged_into_incident_id IS NULL
            AND NOT COALESCE(ci.manual_archived, false)
            AND COALESCE(ci.material_update_count, 0) > 0
            AND ci.material_update_version > COALESCE(rs.last_seen_material_version, 0)`,
        [...params, ownerOid],
      )
      .catch(() => ({ rows: [{ unread_cnt: 0 }] }));

    const r = res.rows[0] ?? {};
    const out: Record<string, number> = {
      outreachReadyDistinctAccounts: Number(r.outreach_ready_accounts ?? 0),
      outreachReadyIncidents: Number(r.outreach_ready_incidents ?? 0),
      researchNeededCount: Number(r.research_needed_count ?? 0),
      monitoringCount: Number(r.monitoring_count ?? 0),
      deferredCount: Number(r.deferred_count ?? 0),
      unclassifiedCount: Number(r.unclassified_count ?? 0),
      materialUpdates24h: Number(r.material_updates_24h ?? 0),
      qualifiedCount: Number(r.qualified_count ?? 0),
      unreadMaterialUpdatesTotal: Number(unreadRes.rows[0]?.unread_cnt ?? 0),
    };
    if (r.total_filtered_active !== undefined && r.total_filtered_active !== null) {
      out.totalFilteredActive = Number(r.total_filtered_active);
    }
    return out;
  } catch {
    return {
      outreachReadyDistinctAccounts: 0,
      outreachReadyIncidents: 0,
      researchNeededCount: 0,
      monitoringCount: 0,
      deferredCount: 0,
      unclassifiedCount: 0,
      materialUpdates24h: 0,
      qualifiedCount: 0,
      unreadMaterialUpdatesTotal: 0,
    };
  }
}

/** Handles v2 GTM CSV exports (opportunities | updates | evidence) respecting workspace scope & excluding private notes/comments. */
export async function handleV2CsvExport(input: {
  db: Pool;
  exportType: "opportunities" | "updates" | "evidence";
  scope: "filtered" | "selected" | "all";
  selectedIds: string[];
  conditions: string[];
  params: any[];
  orderBy: string;
  response: ServerResponse;
}): Promise<boolean> {
  const { db, exportType, scope, selectedIds, conditions, params, orderBy, response } = input;
  const dateStamp = new Date().toISOString().slice(0, 10);

  let targetConditions = [...conditions];
  let targetParams = [...params];
  if (scope === "selected") {
    if (selectedIds.length === 0) throw new ApiError(400, "Select at least one incident to export selected rows.");
    targetParams = [selectedIds];
    targetConditions = ["ci.id = ANY($1::text[])"];
  } else if (scope === "all") {
    targetParams = [];
    targetConditions = ["ci.merged_into_incident_id IS NULL"];
  }

  targetParams.push(scope === "all" ? 15_000 : 10_000);
  const incSql =
    exportType === "opportunities"
      ? `SELECT ci.id, ci.company_id, ci.victim AS company_name, ci.country, ci.sector AS industry,
                ci.attack_type, ci.incident_type_v2, ci.verification_status,
                to_char(COALESCE(ci.event_date_start, ci.incident_date), 'YYYY-MM-DD') AS event_date,
                ci.first_disclosure_at, ci.last_material_update_at,
                COALESCE(NULLIF(ci.factual_summary_short, ''), ci.summary) AS summary,
                COALESCE(NULLIF(ci.extra_info, ''), '') AS extra_info,
                ci.business_impact_status, ci.business_impact_short AS business_impact,
                ci.affected_services, ci.affected_systems, ci.downtime_minutes,
                ci.recovery_status_enum, ci.recovery_as_of,
                ci.current_relevance, ci.strategic_relevance,
                ci.commercial_priority, ci.why_meshdefend, ci.evidence_confidence,
                COALESCE(ci.outreach_sensitivity_v2, ci.outreach_sensitivity) AS outreach_sensitivity,
                ci.recommended_next_action, ci.action_blocker_reasons AS blocked_reasons,
                ci.engagement_status, ci.buyer_role_suggested AS suggested_buyer_roles,
                ci.approved_outreach_angle, ci.official_source_url AS primary_source_url,
                ci.additional_source_urls, ci.material_update_count,
                cc.verified_domain AS company_domain, cc.employee_band, cc.icp_fit,
                wf.owner_name AS owner, wf.outreach_route,
                aol.cooldown_until AS claim_expires_at,
                fj.next_review_at
           FROM cyber_incidents ci
           LEFT JOIN cyber_companies cc ON cc.id = ci.company_id
           LEFT JOIN cyber_incident_outreach_workflows wf ON wf.incident_id = ci.id
           LEFT JOIN account_outreach_locks aol ON aol.normalized_company = COALESCE(cc.normalized_name, ci.victim_normalized)
           LEFT JOIN cyber_followup_jobs fj ON fj.incident_id = ci.id
          WHERE ${targetConditions.join(" AND ")}
          ORDER BY ${orderBy}
          LIMIT $${targetParams.length}`
      : `SELECT ci.id
           FROM cyber_incidents ci
          WHERE ${targetConditions.join(" AND ")}
          ORDER BY ${orderBy}
          LIMIT $${targetParams.length}`;
  const incRes = await db.query<any>(incSql, targetParams);

  const incRows = incRes.rows;
  const incIds = incRows.map((r) => r.id);

  let csv = "";
  let rowCount = 0;
  let filename = `meshdefend-cyber-${exportType}-${dateStamp}.csv`;

  if (exportType === "opportunities") {
    const assessRes =
      incIds.length > 0
        ? await db
            .query<{ incident_id: string; capability_matches: any }>(
              `SELECT DISTINCT ON (incident_id) incident_id, capability_matches
                 FROM cyber_opportunity_assessments
                WHERE incident_id = ANY($1::text[])
                ORDER BY incident_id, created_at DESC`,
              [incIds],
            )
            .catch(() => ({ rows: [] as any[] }))
        : { rows: [] as any[] };
    const assessMap = new Map(assessRes.rows.map((a) => [a.incident_id, a.capability_matches ?? []]));
    const enriched = incRows.map((r) => {
      const caps: CapabilityMatch[] = Array.isArray(assessMap.get(r.id)) ? assessMap.get(r.id) : [];
      const bestAdditional = String(r.additional_source_urls || "").split(/\s*\|\s*/).find(Boolean) || "";
      return {
        ...r,
        incident_id: r.id,
        matched_current_capabilities: caps.filter((c) => c.availability !== "roadmap").map((c) => c.capability_id),
        roadmap_matches: caps.filter((c) => c.availability === "roadmap").map((c) => c.capability_id),
        best_available_source_url: r.primary_source_url || bestAdditional,
      };
    });
    rowCount = enriched.length;
    csv = formatGtmOpportunitiesCsv(enriched);
  } else if (exportType === "updates") {
    const updRes =
      incIds.length > 0
        ? await db.query<any>(
            `SELECT u.id AS update_id, u.incident_id, ci.company_id, u.update_type,
                    u.event_at, u.reported_at, u.discovered_at, u.material,
                    u.change_summary, u.prior_facts, u.new_facts,
                    u.evidence_ids, u.source_urls, u.supersedes_update_id
               FROM cyber_incident_updates u
               JOIN cyber_incidents ci ON ci.id = u.incident_id
              WHERE u.incident_id = ANY($1::text[])
              ORDER BY u.reported_at DESC`,
            [incIds],
          )
        : { rows: [] };
    rowCount = updRes.rows.length;
    csv = formatIncidentUpdatesCsv(updRes.rows);
  } else {
    const evRes =
      incIds.length > 0
        ? await db.query<any>(
            `SELECT e.id AS evidence_id, e.incident_id, e.claim_id, e.raw_item_id AS source_article_id,
                    e.source_type, e.publisher, e.article_url AS original_url,
                    e.as_of_date AS published_at, e.assertion_status AS assertion, e.excerpt
               FROM cyber_incident_evidence e
              WHERE e.incident_id = ANY($1::text[])
              ORDER BY e.created_at DESC`,
            [incIds],
          )
        : { rows: [] };
    rowCount = evRes.rows.length;
    csv = formatIncidentEvidenceCsv(evRes.rows);
  }

  response.writeHead(200, {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": `attachment; filename="${filename}"`,
    "X-Export-Row-Count": String(rowCount),
    "Cache-Control": "no-store",
  });
  response.end(csv);
  return true;
}

/** Handles all new v2 Sales Queue, Capability Registry, Compliance, Claim, Draft, Merge/Split, and Monitoring endpoints. */
export async function handleCyberIncidentsV2Route(ctx: {
  request: IncomingMessage;
  response: ServerResponse;
  path: string;
  method: string;
  url: URL;
  ownerOid: string;
  actor?: ActorContext;
  db: Pool;
  generateDeepBrief?: typeof generateDeepIncidentDossier;
}): Promise<boolean> {
  const { request, response, path, method, url, ownerOid, actor, db } = ctx;
  const generateDeepBrief = ctx.generateDeepBrief ?? generateDeepIncidentDossier;

  // 1. Workspace GTM Configuration (GET / PATCH)
  if (path === "/api/cyber-incidents/config") {
    if (method === "GET") {
      const config = await loadWorkspaceConfig(db);
      return sendJson(response, 200, { config }), true;
    }
    if (method === "PATCH") {
      if (!actorCanApprove(actor)) {
        throw new ApiError(403, "Only Admins or Approvers can update Cyber Incidents GTM configuration.");
      }
      const patch = (await readJson(request, 32_000)) as Record<string, any>;
      const updated = await updateWorkspaceConfig(db, patch, ownerOid);
      await recordAuditEvent(db, {
        actorOid: ownerOid,
        action: "cyber_incidents.config_updated",
        entityType: "cyber_incident_config",
        entityId: "default",
        details: { version: updated.config_version, patch },
      });
      return sendJson(response, 200, { config: updated }), true;
    }
  }

  // 2. Versioned Capability Registry (GET / POST / PUT / DELETE)
  const capabilityPayloadSchema = z.object({
    label: z.string().trim().min(2).max(160),
    availability: z.enum(["current", "scoped", "roadmap"]),
    description: z.string().trim().min(4).max(1000),
    addressable_signals: z.array(z.string().trim().max(240)).default([]),
    boundaries: z.string().trim().max(1000).default(""),
    supported_integrations: z.array(z.string().trim().max(200)).default([]),
    prerequisites: z.string().trim().max(1000).default(""),
    active: z.boolean().default(true),
  });

  if (path === "/api/cyber-incidents/capabilities") {
    if (method === "GET") {
      const capabilities = await loadCapabilityRegistry(db);
      return sendJson(response, 200, { capabilities }), true;
    }
    if (method === "POST") {
      if (!actorCanApprove(actor)) {
        throw new ApiError(403, "Only Admins or Approvers can modify MeshDefend capability registry entries.");
      }
      const rawBody = await readJson(request, 32_000);
      const createSchema = capabilityPayloadSchema.extend({
        id: z
          .string()
          .trim()
          .regex(/^[a-z][a-z0-9_]{1,63}$/, "Capability ID must start with a letter and use lowercase letters, numbers, or underscores.")
          .optional(),
      });
      const parsed = createSchema.safeParse(rawBody);
      if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message || "Invalid capability payload.");
      const { id: explicitId, ...fields } = parsed.data;
      const capId = explicitId || slugifyCapabilityId(fields.label);
      try {
        const created = await createCapabilityDefinition(db, { id: capId, ...fields }, ownerOid);
        await recordAuditEvent(db, {
          actorOid: ownerOid,
          action: "cyber_incidents.capability_created",
          entityType: "cyber_capability",
          entityId: created.id,
          details: { label: created.label, availability: created.availability, version: created.registry_version },
        });
        return sendJson(response, 201, { capability: created }), true;
      } catch (err: any) {
        if (err?.code === "23505" || /duplicate key|already exists/i.test(String(err?.message ?? ""))) {
          throw new ApiError(409, `A capability with ID "${capId}" already exists.`);
        }
        throw err;
      }
    }
  }
  const capMatch = path.match(/^\/api\/cyber-incidents\/capabilities\/([^/]+)$/);
  if (capMatch && method === "PUT") {
    if (!actorCanApprove(actor)) {
      throw new ApiError(403, "Only Admins or Approvers can modify MeshDefend capability registry entries.");
    }
    const parsed = capabilityPayloadSchema.safeParse(await readJson(request, 32_000));
    if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message || "Invalid capability payload.");
    const capId = decodeURIComponent(capMatch[1]).trim();
    const saved = await upsertCapabilityDefinition(db, { id: capId, ...parsed.data }, ownerOid);
    await recordAuditEvent(db, {
      actorOid: ownerOid,
      action: "cyber_incidents.capability_updated",
      entityType: "cyber_capability",
      entityId: saved.id,
      details: { availability: saved.availability, version: saved.registry_version },
    });
    return sendJson(response, 200, { capability: saved }), true;
  }
  if (capMatch && method === "DELETE") {
    if (!actorCanApprove(actor)) {
      throw new ApiError(403, "Only Admins or Approvers can modify MeshDefend capability registry entries.");
    }
    const capId = decodeURIComponent(capMatch[1]).trim();
    const out = await deleteCapabilityDefinition(db, capId);
    if (!out.deleted) {
      if (out.reason === "last_remaining") {
        throw new ApiError(400, "At least one capability must remain in the registry.");
      }
      throw new ApiError(404, `Capability "${capId}" was not found.`);
    }
    await recordAuditEvent(db, {
      actorOid: ownerOid,
      action: "cyber_incidents.capability_deleted",
      entityType: "cyber_capability",
      entityId: out.id,
      details: { label: out.label ?? out.id },
    });
    return sendJson(response, 200, { ok: true, deletedId: out.id, label: out.label }), true;
  }

  // 3. Operational Pipeline & Observability Metrics (Spec §12 #5)
  if (method === "GET" && path === "/api/cyber-incidents/metrics") {
    const [rawMetrics, routeMetrics, incMetrics, topSourcesRes] = await Promise.all([
      db.query<any>(
        `SELECT count(*)::int AS total_raw,
                count(DISTINCT content_hash) FILTER (WHERE content_hash IS NOT NULL)::int AS unique_hashes,
                count(*) FILTER (WHERE digest_status = 'duplicate_title')::int AS deduped_titles,
                count(*) FILTER (WHERE extraction_status = 'failed')::int AS extraction_failed,
                count(*) FILTER (WHERE extraction_status = 'dead_letter')::int AS extraction_dead_letter,
                count(*) FILTER (WHERE digest_status = 'pending')::int AS backlog_pending
           FROM incident_raw_items`,
      ),
      db.query<any>(
        `SELECT routing_category, count(*)::int AS cnt
           FROM cyber_incidents WHERE merged_into_incident_id IS NULL
          GROUP BY routing_category ORDER BY cnt DESC`,
      ),
      db.query<any>(
        `SELECT
           count(*) FILTER (WHERE backfill_status = 'legacy_insufficient_evidence')::int AS missing_source_evidence,
           count(*) FILTER (WHERE commercial_priority = 'P1' AND NOT COALESCE(manual_archived, false))::int AS p1_count,
           count(*) FILTER (WHERE commercial_priority IN ('P1', 'P2') AND NOT COALESCE(manual_archived, false))::int AS qualified_count,
           count(DISTINCT company_id) FILTER (WHERE company_id IS NOT NULL AND commercial_priority IN ('P1', 'P2') AND NOT COALESCE(manual_archived, false))::int AS distinct_qualified_accounts,
           count(*) FILTER (WHERE recommended_next_action = 'OUTREACH_READY' AND NOT COALESCE(manual_archived, false))::int AS outreach_ready_count,
           count(*) FILTER (WHERE last_material_update_at >= NOW() - INTERVAL '7 days' AND COALESCE(material_update_count, 0) > 0)::int AS material_updates_7d,
           count(*) FILTER (WHERE backfill_status = 'legacy_pending')::int AS legacy_pending_backfill
         FROM cyber_incidents
        WHERE merged_into_incident_id IS NULL`,
      ),
      db.query<any>(
        `SELECT a.publisher,
                count(DISTINCT ci.id) FILTER (WHERE ci.current_relevance IN ('HIGH', 'POTENTIAL'))::int AS relevant_incidents,
                count(DISTINCT a.incident_id)::int AS total_incidents
           FROM cyber_incident_articles a
           JOIN cyber_incidents ci ON ci.id = a.incident_id
          GROUP BY a.publisher
          ORDER BY relevant_incidents DESC, total_incidents DESC
          LIMIT 15`,
      ),
    ]);
    return sendJson(response, 200, {
      raw: rawMetrics.rows[0] ?? {},
      routingBreakdown: routeMetrics.rows,
      qualification: incMetrics.rows[0] ?? {},
      topRelevantSources: topSourcesRes.rows,
    }), true;
  }

  // 4. Safe Resumable Qualification Backfill & Shadow Evaluation (Spec §12)
  if (method === "POST" && path === "/api/cyber-incidents/backfill-qualification") {
    if (!actorCanWrite(actor)) throw new ApiError(403, "Write permission required.");
    const body = (await readJson(request, 16_000).catch(() => ({}))) as Record<string, any>;
    const limit = typeof body.limit === "number" ? body.limit : 150;
    const dryRunShadow = Boolean(body.dryRunShadow);
    const out = await runSafeBackfillAndShadowBatch(db, { limit, dryRunShadow });
    return sendJson(response, 200, out), true;
  }

  // 5. Merge Duplicate Incidents Safely (Spec §4.1)
  if (method === "POST" && path === "/api/cyber-incidents/merge") {
    if (!actorCanWrite(actor)) throw new ApiError(403, "Write permission required.");
    const schema = z.object({
      sourceIncidentId: z.string().trim().min(1),
      targetIncidentId: z.string().trim().min(1),
      reason: z.string().trim().max(400).default("Duplicate event merged by analyst"),
    });
    const parsed = schema.safeParse(await readJson(request, 16_000));
    if (!parsed.success) throw new ApiError(400, "Provide sourceIncidentId and targetIncidentId.");
    const out = await mergeIncidentsSafe(
      db,
      parsed.data.sourceIncidentId,
      parsed.data.targetIncidentId,
      ownerOid,
      parsed.data.reason,
    );
    await recordAuditEvent(db, {
      actorOid: ownerOid,
      action: "cyber_incidents.merged",
      entityType: "cyber_incident",
      entityId: out.targetIncidentId,
      details: parsed.data,
    });
    return sendJson(response, 200, out), true;
  }

  // 6. Bulk Operations (Strict whitelist: never bulk approve/send! Spec §9.2)
  if (method === "POST" && path === "/api/cyber-incidents/bulk") {
    if (!actorCanWrite(actor)) throw new ApiError(403, "Read-only viewers cannot run bulk updates.");
    const schema = z.object({
      incidentIds: z.array(z.string().trim().min(1)).min(1).max(100),
      action: z.enum(["archive", "unarchive", "save", "assign", "recompute", "refresh_ai"]),
      reason: z.string().trim().max(300).optional(),
      assignToOid: z.string().trim().optional(),
    });
    const parsed = schema.safeParse(await readJson(request, 32_000));
    if (!parsed.success) throw new ApiError(400, "Invalid bulk operation payload.");

    const { incidentIds, action, reason, assignToOid } = parsed.data;
    let updatedCount = incidentIds.length;
    let failedIds: string[] = [];
    let errors: string[] = [];
    if (action === "archive") {
      await db.query(
        `UPDATE cyber_incidents
            SET manual_archived = true,
                manual_archive_reason = $2,
                manual_archived_at = NOW(),
                manual_archived_by = $3,
                recommended_next_action = 'ARCHIVE',
                commercial_priority = 'EXCLUDED'
          WHERE id = ANY($1::text[])`,
        [incidentIds, reason || "Bulk archived from sales queue", ownerOid],
      );
    } else if (action === "unarchive") {
      await db.query(
        `UPDATE cyber_incidents SET manual_archived = false, manual_archive_reason = NULL WHERE id = ANY($1::text[])`,
        [incidentIds],
      );
      const res = await recomputeIncidentBatch(db, incidentIds, { reviewerOid: ownerOid });
      updatedCount = res.updatedCount;
      failedIds = res.failedIds;
    } else if (action === "save") {
      for (const id of incidentIds) {
        await db.query(
          `INSERT INTO saved_cyber_incidents (id, owner_oid, incident_id, notes, visibility)
           VALUES ($1, $2, $3, $4, 'team')
           ON CONFLICT (owner_oid, incident_id) DO NOTHING`,
          [randomUUID(), ownerOid, id, reason || ""],
        );
      }
    } else if (action === "assign") {
      const targetOid = assignToOid || ownerOid;
      for (const id of incidentIds) {
        await db.query(
          `INSERT INTO entity_assignments (entity_type, entity_id, assignee_oid, assigned_by_oid, status)
           VALUES ('cyber_incident', $1, $2, $3, 'open')
           ON CONFLICT DO NOTHING`,
          [id, targetOid, ownerOid],
        ).catch(() => {});
      }
    } else if (action === "recompute") {
      const res = await recomputeIncidentBatch(db, incidentIds, { reviewerOid: ownerOid });
      updatedCount = res.updatedCount;
      failedIds = res.failedIds;
    } else if (action === "refresh_ai") {
      const aiConcurrency = Math.min(3, Math.max(2, groqApiKeys().length || 2));
      const res = await runIncidentBatch(incidentIds, aiConcurrency, async (id) => {
        await generateDeepBrief(db, id);
      });
      updatedCount = res.updatedCount;
      failedIds = res.failedIds;
      errors = res.errors;
    }

    await recordAuditEvent(db, {
      actorOid: ownerOid,
      action: `cyber_incidents.bulk_${action}`,
      entityType: "cyber_incidents",
      entityId: incidentIds.slice(0, 5).join(","),
      details: { count: incidentIds.length, updatedCount, failedCount: failedIds.length, action, reason },
    });
    return sendJson(response, 200, { ok: true, updatedCount, failedCount: failedIds.length, failedIds, errors, action }), true;
  }

  // 7. Company Profile / Suppression / Exception Update (recomputes linked incidents immediately!)
  const companyMatch = path.match(/^\/api\/cyber-incidents\/companies\/([^/]+)$/);
  if (companyMatch && method === "PATCH") {
    if (!actorCanWrite(actor)) throw new ApiError(403, "Write permission required.");
    const companyId = companyMatch[1];
    const body = (await readJson(request, 32_000)) as Record<string, any>;

    const updates: string[] = [];
    const params: any[] = [companyId];
    if (typeof body.verified_domain === "string") {
      const dom = body.verified_domain.trim().toLowerCase();
      if (dom && !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(dom)) throw new ApiError(400, "Invalid verified_domain format.");
      params.push(dom || null);
      updates.push(`verified_domain = $${params.length}`, `domain_verification_source = 'manual_analyst'`);
    }
    if (typeof body.industry === "string") {
      params.push(body.industry.trim().slice(0, 100));
      updates.push(`industry = $${params.length}`);
    }
    if (typeof body.employee_band === "string") {
      params.push(body.employee_band.trim().slice(0, 60));
      updates.push(`employee_band = $${params.length}`);
    }
    if (typeof body.hq_country === "string") {
      params.push(body.hq_country.trim().toUpperCase().slice(0, 16));
      updates.push(`hq_country = $${params.length}`);
    }
    if (typeof body.crm_status === "string" && ["clear", "existing_owner", "active_deal", "partner_managed", "unknown"].includes(body.crm_status)) {
      params.push(body.crm_status);
      updates.push(`crm_status = $${params.length}`);
    }
    if (typeof body.crm_owner_name === "string") {
      params.push(body.crm_owner_name.trim().slice(0, 160));
      updates.push(`crm_owner_name = $${params.length}`);
    }
    if (typeof body.suppression_status === "string" && ["none", "opt_out", "legal_block", "crm_block", "manual_dnc"].includes(body.suppression_status)) {
      params.push(body.suppression_status);
      const statusParam = `$${params.length}`;
      params.push(ownerOid);
      const ownerParam = `$${params.length}`;
      updates.push(`suppression_status = ${statusParam}`, `suppression_updated_by = ${ownerParam}`, `suppression_updated_at = NOW()`);
    }
    if (typeof body.suppression_reason === "string") {
      params.push(body.suppression_reason.trim().slice(0, 400));
      updates.push(`suppression_reason = $${params.length}`);
    }
    if (typeof body.warm_intro_route === "string") {
      params.push(body.warm_intro_route.trim().slice(0, 200) || null);
      updates.push(`warm_intro_route = $${params.length}`);
    }
    if (typeof body.partner_route === "string") {
      params.push(body.partner_route.trim().slice(0, 200) || null);
      updates.push(`partner_route = $${params.length}`);
    }
    if (typeof body.icp_exception_approved === "boolean") {
      if (body.icp_exception_approved && !actorCanApprove(actor)) {
        throw new ApiError(403, "Only Admins or Approvers can grant ICP exceptions.");
      }
      params.push(body.icp_exception_approved, body.icp_exception_rationale || "Reviewer exception", ownerOid);
      updates.push(
        `icp_exception_approved = $${params.length - 2}`,
        `icp_exception_rationale = $${params.length - 1}`,
        `icp_exception_by_oid = $${params.length}`,
        `icp_exception_at = NOW()`,
      );
    }

    if (updates.length === 0) throw new ApiError(400, "No valid company fields provided.");
    updates.push(`updated_at = NOW()`);

    const upd = await db.query<any>(
      `UPDATE cyber_companies SET ${updates.join(", ")} WHERE id = $1 RETURNING *`,
      params,
    );
    if (!upd.rowCount) throw new ApiError(404, "Company record not found.");

    const linkedRes = await db.query<{ id: string }>(
      `SELECT id FROM cyber_incidents WHERE company_id = $1 AND merged_into_incident_id IS NULL`,
      [companyId],
    );
    const linkedBatch = await recomputeIncidentBatch(
      db,
      linkedRes.rows.map((r) => r.id),
      { reviewerOid: ownerOid, notifyOnTransitions: true },
    );
    await recordAuditEvent(db, {
      actorOid: ownerOid,
      action: "cyber_company.updated",
      entityType: "cyber_company",
      entityId: companyId,
      details: body,
    });
    return sendJson(response, 200, { company: upd.rows[0], recomputedIncidents: linkedBatch.updatedCount }), true;
  }

  // 8. Full Incident Dossier Detail Endpoint (Overview, Fit, Timeline, Outreach, Evidence, Sibling Incidents)
  const dossierMatch = path.match(/^\/api\/cyber-incidents\/([^/]+)\/dossier$/);
  if (dossierMatch && method === "GET") {
    const incidentId = dossierMatch[1];
    const incRes = await db.query<any>(
      `SELECT ci.*, to_char(ci.incident_date, 'YYYY-MM-DD') AS incident_date_str,
              to_char(ci.reported_date, 'YYYY-MM-DD') AS reported_date_str,
              to_char(ci.event_date_start, 'YYYY-MM-DD') AS event_date_start_str
         FROM cyber_incidents ci
        WHERE ci.id = $1
        LIMIT 1`,
      [incidentId],
    );
    const rawInc = incRes.rows[0];
    if (!rawInc) throw new ApiError(404, "Cyber incident not found.");

    const [hydrated] = await hydrateSalesQueueRows(db, [rawInc], ownerOid);
    const config = await loadWorkspaceConfig(db);

    await ensureIncidentTimelinePopulated(db, incidentId);

    const [updatesRes, articlesRes, evidenceRes, otherIncRes, assessmentsRes] = await Promise.all([
      db.query<any>(
        `SELECT * FROM cyber_incident_updates WHERE incident_id = $1 ORDER BY reported_at DESC, discovered_at DESC`,
        [incidentId],
      ),
      db.query<any>(
        `SELECT * FROM cyber_incident_articles WHERE incident_id = $1 ORDER BY published_at DESC NULLS LAST`,
        [incidentId],
      ),
      db.query<any>(
        `SELECT * FROM cyber_incident_evidence WHERE incident_id = $1 ORDER BY is_active DESC, created_at DESC`,
        [incidentId],
      ),
      rawInc.company_id
        ? db.query<any>(
            `SELECT id, victim, title, kind, attack_type, incident_type_v2,
                    to_char(COALESCE(event_date_start, incident_date, reported_date), 'YYYY-MM-DD') AS event_date,
                    recommended_next_action, recovery_status_enum, verification_status, commercial_priority
               FROM cyber_incidents
              WHERE company_id = $1 AND id <> $2 AND merged_into_incident_id IS NULL
              ORDER BY reported_date DESC LIMIT 20`,
            [rawInc.company_id, incidentId],
          )
        : Promise.resolve({ rows: [] as any[] }),
      db.query<any>(
        `SELECT * FROM cyber_opportunity_assessments WHERE incident_id = $1 ORDER BY created_at DESC LIMIT 5`,
        [incidentId],
      ),
    ]);

    const latestAssessment = assessmentsRes.rows[0] ?? null;
    const comp = hydrated.company;
    const wf = hydrated.outreach_workflow;
    const lock = hydrated.active_claim;

    // Live gate breakdown for UI readiness checklist (Spec §9.3 tab 4)
    const gateEval = evaluateQualificationGates({
      incident_id: incidentId,
      entity_resolution_status: hydrated.entity_resolution_status || (comp ? "resolved" : "unresolved"),
      company_name: comp?.display_name || (isNonEntityOrGenericVictim(hydrated.victim) ? null : hydrated.victim),
      verification_status: hydrated.verification_status || "UNKNOWN",
      has_unresolved_conflict: articlesRes.rows.some((a: any) => a.relationship === "conflicting" && a.review_status !== "accepted"),
      evidence_confidence: hydrated.evidence_confidence || "LOW",
      current_relevance: hydrated.current_relevance || "UNKNOWN",
      strategic_relevance: hydrated.strategic_relevance || "UNKNOWN",
      capability_matches: [...(hydrated.capability_matches || []), ...(hydrated.roadmap_matches || [])],
      why_meshdefend: hydrated.why_meshdefend || "",
      icp_fit: hydrated.icp_fit || "UNKNOWN",
      icp_exception_approved: Boolean(comp?.icp_exception_approved),
      business_impact_status: hydrated.business_impact_status || "UNKNOWN",
      recovery_status: hydrated.recovery_status_enum || "UNKNOWN",
      stabilized_at: hydrated.stabilized_at ?? null,
      post_incident_initiative_evidenced: evidenceRes.rows.some((e: any) => e.claim_type === "investment"),
      outreach_sensitivity: (hydrated.outreach_sensitivity_v2 || hydrated.outreach_sensitivity || "MODERATE") as any,
      last_material_update_at: hydrated.last_material_update_at || hydrated.reported_date_str,
      suggested_buyer_roles: hydrated.buyer_role_suggested || "",
      verified_contacts_count: Array.isArray(wf?.verified_contacts) ? wf.verified_contacts.length : 0,
      warm_intro_route: comp?.warm_intro_route ?? null,
      partner_route: comp?.partner_route ?? null,
      crm_status: comp?.crm_status || "unknown",
      suppression_status: comp?.suppression_status || "none",
      active_claim_by_other: Boolean(lock?.active && !lock?.is_mine),
      active_claim_owner_name: lock?.claimed_by_name ?? null,
      active_claim_expires_at: lock?.cooldown_until ?? null,
      approved_outreach_angle: hydrated.approved_outreach_angle ?? null,
      processing_status:
        hydrated.backfill_status === "legacy_insufficient_evidence"
          ? "legacy_insufficient_evidence"
          : hydrated.backfill_status === "legacy_pending"
            ? "pending"
            : "completed",
      manual_archived: Boolean(hydrated.manual_archived),
      missing_research_fields: Array.isArray(hydrated.research_checklist) ? hydrated.research_checklist : [],
      config,
    });

    const manualSearch = await searchFollowupLeadsForIncident({
      id: incidentId,
      victim: hydrated.victim,
      incident_date: hydrated.incident_date_str,
    });

    return sendJson(response, 200, {
      incident: {
        ...hydrated,
        incident_date: hydrated.incident_date_str,
        reported_date: hydrated.reported_date_str,
      },
      gates: gateEval.gates,
      timeline: updatesRes.rows,
      articles: articlesRes.rows,
      evidence: evidenceRes.rows,
      otherCompanyIncidents: otherIncRes.rows,
      assessmentHistory: assessmentsRes.rows,
      latestAssessment,
      config,
      manualSearchUrl: manualSearch.manualSearchUrl,
      searchProviderStatus: manualSearch.provider,
    }), true;
  }

  // 9. Per-User Read State (mark updates viewed)
  const readMatch = path.match(/^\/api\/cyber-incidents\/([^/]+)\/read$/);
  if (readMatch && method === "POST") {
    const incidentId = readMatch[1];
    const incRes = await db.query<{ material_update_version: number }>(
      `SELECT COALESCE(material_update_version, 1) AS material_update_version FROM cyber_incidents WHERE id = $1 LIMIT 1`,
      [incidentId],
    );
    if (!incRes.rowCount) throw new ApiError(404, "Cyber incident not found.");
    const matVer = incRes.rows[0]!.material_update_version;
    await db.query(
      `INSERT INTO cyber_user_read_states (user_oid, incident_id, last_seen_material_version, last_viewed_at)
       VALUES ($1, $2, $3, NOW())
       ON CONFLICT (user_oid, incident_id) DO UPDATE
         SET last_seen_material_version = GREATEST(cyber_user_read_states.last_seen_material_version, EXCLUDED.last_seen_material_version),
             last_viewed_at = NOW()`,
      [ownerOid, incidentId, matVer],
    );
    return sendJson(response, 200, { ok: true, lastSeenVersion: matVer }), true;
  }

  // 10. Audited Reviewer Qualification Override (cannot bypass hard safety/crisis blockers!)
  const overrideMatch = path.match(/^\/api\/cyber-incidents\/([^/]+)\/override$/);
  if (overrideMatch && method === "POST") {
    if (!actorCanWrite(actor)) throw new ApiError(403, "Write permission required.");
    const incidentId = overrideMatch[1];
    const schema = z.object({
      rationale: z.string().trim().min(4, "Audit rationale is required.").max(600),
      overrideRelevance: z.enum(["HIGH", "POTENTIAL", "NONE", "UNKNOWN"]).optional(),
      overrideIcpFit: z.enum(["STRONG", "MODERATE", "POOR", "UNKNOWN"]).optional(),
      timingReviewApproved: z.boolean().optional(),
      freshnessOverrideApproved: z.boolean().optional(),
      manualArchived: z.boolean().optional(),
      resolveConflictArticleId: z.string().trim().optional(),
    });
    const parsed = schema.safeParse(await readJson(request, 32_000));
    if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message || "Invalid override payload.");

    if (typeof parsed.data.manualArchived === "boolean") {
      await db.query(
        `UPDATE cyber_incidents
            SET manual_archived = $2,
                manual_archive_reason = CASE WHEN $2 THEN $3 ELSE NULL END,
                manual_archived_at = CASE WHEN $2 THEN NOW() ELSE NULL END,
                manual_archived_by = CASE WHEN $2 THEN $4 ELSE NULL END
          WHERE id = $1`,
        [incidentId, parsed.data.manualArchived, parsed.data.rationale, ownerOid],
      );
    }
    if (parsed.data.resolveConflictArticleId) {
      await db.query(
        `UPDATE cyber_incident_articles SET review_status = 'accepted' WHERE id = $1 AND incident_id = $2`,
        [parsed.data.resolveConflictArticleId, incidentId],
      );
    }

    await db.query(
      `INSERT INTO cyber_incident_updates
         (id, incident_id, update_type, reported_at, material, change_summary, created_by)
       VALUES ($1, $2, 'MANUAL_OVERRIDE', NOW(), false, $3, $4)`,
      [randomUUID(), incidentId, `Reviewer adjustment: ${parsed.data.rationale}`, ownerOid],
    );

    const recomputed = await recomputeIncidentQualification(db, incidentId, {
      overrideRelevance: parsed.data.overrideRelevance as RelevanceLevel | undefined,
      overrideIcpFit: parsed.data.overrideIcpFit as IcpFitLevel | undefined,
      overrideRationale: parsed.data.rationale,
      reviewerOid: ownerOid,
      timingReviewApproved: parsed.data.timingReviewApproved,
      freshnessOverrideApproved: parsed.data.freshnessOverrideApproved,
    });
    await recordAuditEvent(db, {
      actorOid: ownerOid,
      action: "cyber_incident.reviewer_override",
      entityType: "cyber_incident",
      entityId: incidentId,
      details: parsed.data,
    });
    return sendJson(response, 200, { ok: true, qualification: recomputed }), true;
  }

  // 11. Split Mis-Clustered Article into New Incident
  const splitMatch = path.match(/^\/api\/cyber-incidents\/([^/]+)\/split$/);
  if (splitMatch && method === "POST") {
    if (!actorCanWrite(actor)) throw new ApiError(403, "Write permission required.");
    const schema = z.object({
      articleId: z.string().trim().min(1),
      reason: z.string().trim().max(300).default("Split into separate incident by analyst"),
    });
    const parsed = schema.safeParse(await readJson(request, 16_000));
    if (!parsed.success) throw new ApiError(400, "Provide articleId.");
    const out = await splitIncidentArticleSafe(db, splitMatch[1], parsed.data.articleId, ownerOid, parsed.data.reason);
    await recordAuditEvent(db, {
      actorOid: ownerOid,
      action: "cyber_incident.split_article",
      entityType: "cyber_incident",
      entityId: splitMatch[1],
      details: { ...parsed.data, newIncidentId: out.newIncidentId },
    });
    return sendJson(response, 200, out), true;
  }

  // 12. Atomic 14-Day Account Claim on Cyber Incident (Spec §7.4 & §13)
  const claimMatch = path.match(/^\/api\/cyber-incidents\/([^/]+)\/claim$/);
  if (claimMatch && method === "POST") {
    if (!actorCanWrite(actor)) throw new ApiError(403, "Write permission required.");
    const incidentId = claimMatch[1];
    const body = (await readJson(request, 16_000).catch(() => ({}))) as Record<string, any>;
    const action = body.action === "release" ? "release" : "claim";
    const incRes = await db.query<any>(
      `SELECT ci.*, cc.normalized_name, cc.suppression_status, cc.crm_status, wf.verified_contacts
         FROM cyber_incidents ci
         LEFT JOIN cyber_companies cc ON cc.id = ci.company_id
         LEFT JOIN cyber_incident_outreach_workflows wf ON wf.incident_id = ci.id
        WHERE ci.id = $1 LIMIT 1`,
      [incidentId],
    );
    const inc = incRes.rows[0];
    if (!inc) throw new ApiError(404, "Cyber incident not found.");

    const companyKey = inc.normalized_name || normalizeCompanyKey(inc.victim || inc.victim_normalized || "");
    if (!companyKey || inc.entity_resolution_status === "unresolved") {
      throw new ApiError(400, "Resolve the affected company identity before claiming this account.");
    }

    if (action === "release") {
      const existing = await db.query<{ claimed_by_oid: string }>(
        `SELECT claimed_by_oid FROM account_outreach_locks WHERE normalized_company = $1 LIMIT 1`,
        [companyKey],
      );
      if (existing.rows[0] && existing.rows[0].claimed_by_oid !== ownerOid && !actorCanApprove(actor)) {
        throw new ApiError(403, "Only the claim owner or an admin can release an active account claim.");
      }
      await db.query(`DELETE FROM account_outreach_locks WHERE normalized_company = $1`, [companyKey]);
      await db.query(
        `UPDATE cyber_incidents SET engagement_status = 'UNCLAIMED' WHERE id = $1 AND engagement_status = 'CLAIMED'`,
        [incidentId],
      );
      await db.query(
        `UPDATE cyber_incident_outreach_workflows SET engagement_status = 'UNCLAIMED', owner_oid = NULL, owner_name = NULL, updated_at = NOW() WHERE incident_id = $1`,
        [incidentId],
      );
      return sendJson(response, 200, { released: true, normalizedCompany: companyKey }), true;
    }

    // Atomic transactional claim check across concurrent requests!
    const dbWithConnect = db as unknown as { connect?: () => Promise<{ query: Pool["query"]; release: () => void }> };
    const client = typeof dbWithConnect.connect === "function" ? await dbWithConnect.connect() : null;
    const tx = (client ?? db) as Pool;

    await tx.query(`BEGIN`);
    try {
      const exLock = await findOutreachLockForUpdate(tx, companyKey);
      if (exLock && exLock.claimed_by_oid !== ownerOid && isCooldownActive(exLock.cooldown_until, exLock.claim_status)) {
        await tx.query(`ROLLBACK`).catch(() => {});
        return sendJson(response, 409, {
          error: `${inc.victim} is already claimed by ${exLock.claimed_by_name} until ${exLock.cooldown_until.slice(0, 10)}.`,
          existingLock: exLock,
        }), true;
      }

      const up = await tx.query<any>(
        `INSERT INTO account_outreach_locks
           (normalized_company, company_display, claimed_by_oid, claim_status, cooldown_until, source_entity_type, source_entity_id, note)
         VALUES ($1, $2, $3, 'claimed', NOW() + INTERVAL '14 days', 'cyber_incident', $4, $5)
         ON CONFLICT (normalized_company) DO UPDATE
           SET claimed_by_oid = EXCLUDED.claimed_by_oid,
               claim_status = 'claimed',
               cooldown_until = NOW() + INTERVAL '14 days',
               source_entity_type = 'cyber_incident',
               source_entity_id = EXCLUDED.source_entity_id,
               updated_at = NOW()
         RETURNING id, normalized_company, company_display, claimed_by_oid, claim_status, cooldown_until::text`,
        [companyKey, inc.victim, ownerOid, incidentId, typeof body.note === "string" ? body.note.slice(0, 400) : ""],
      );
      await tx.query(
        `UPDATE cyber_incidents
            SET engagement_status = CASE WHEN engagement_status = 'UNCLAIMED' THEN 'CLAIMED' ELSE engagement_status END
          WHERE id = $1`,
        [incidentId],
      );
      await tx.query(
        `INSERT INTO cyber_incident_outreach_workflows
           (incident_id, company_id, engagement_status, owner_oid, owner_name, updated_at)
         VALUES ($1, $2, 'CLAIMED', $3, $4, NOW())
         ON CONFLICT (incident_id) DO UPDATE
           SET owner_oid = EXCLUDED.owner_oid,
               owner_name = EXCLUDED.owner_name,
               engagement_status = CASE
                 WHEN cyber_incident_outreach_workflows.engagement_status = 'UNCLAIMED' THEN 'CLAIMED'
                 ELSE cyber_incident_outreach_workflows.engagement_status
               END,
               updated_at = NOW()`,
        [incidentId, inc.company_id ?? null, ownerOid, actor?.name || ownerOid],
      );
      await tx.query(`COMMIT`);
      return sendJson(response, 200, { claimed: true, lock: up.rows[0] }), true;
    } catch (err) {
      await tx.query(`ROLLBACK`).catch(() => {});
      throw err;
    } finally {
      client?.release();
    }
  }

  // 13. Outreach Draft Preparation, Human Approval, Contact Logging & Sequence Tasks (NO AUTO-SEND!)
  const draftMatch = path.match(/^\/api\/cyber-incidents\/([^/]+)\/outreach-draft$/);
  if (draftMatch && method === "POST") {
    if (!actorCanWrite(actor)) throw new ApiError(403, "Write permission required.");
    const incidentId = draftMatch[1];
    const body = (await readJson(request, 48_000)) as Record<string, any>;
    const action = String(body.action || "save_draft");
    if (action === "approve" && !actorCanApprove(actor)) {
      throw new ApiError(403, "Only Admins or Approvers can approve outreach drafts.");
    }

    const incRes = await db.query<any>(
      `SELECT ci.*, cc.normalized_name, cc.suppression_status, cc.crm_status, cc.warm_intro_route, cc.partner_route,
              cc.icp_fit AS comp_icp_fit, cc.icp_exception_approved
         FROM cyber_incidents ci
         LEFT JOIN cyber_companies cc ON cc.id = ci.company_id
        WHERE ci.id = $1 LIMIT 1`,
      [incidentId],
    );
    const inc = incRes.rows[0];
    if (!inc) throw new ApiError(404, "Cyber incident not found.");

    // Ensure workflow row exists
    const wfRes = await db.query<any>(`SELECT * FROM cyber_incident_outreach_workflows WHERE incident_id = $1`, [incidentId]);
    let wf = wfRes.rows[0];
    const config = await loadWorkspaceConfig(db);

    if (action === "generate_draft") {
      if (
        inc.entity_resolution_status !== "resolved" ||
        inc.verification_status !== "CONFIRMED" ||
        inc.current_relevance !== "HIGH"
      ) {
        throw new ApiError(
          409,
          `Draft generation is blocked until company identity is resolved, incident is CONFIRMED, and MeshDefend capability fit is HIGH (currently ${inc.recommended_next_action}).`,
        );
      }
      const capLabel = inc.why_meshdefend || "Critical Service & Application Dependency Mapping";
      const gen = buildSafeOutreachDraft({
        companyName: inc.victim,
        capabilityLabel: capLabel,
        observedContext: inc.business_impact_short || inc.factual_summary_short || inc.summary,
        recoveryStatus: inc.recovery_status_enum,
      });
      const msgHash = createHash("sha256").update(`${gen.subject}\n${gen.body}`).digest("hex");
      await db.query(
        `INSERT INTO cyber_incident_outreach_workflows
           (incident_id, company_id, owner_oid, owner_name, draft_subject, draft_body, draft_word_count,
            draft_evidence_version, draft_message_hash, approval_status, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'none', NOW())
         ON CONFLICT (incident_id) DO UPDATE
           SET draft_subject = EXCLUDED.draft_subject,
               draft_body = EXCLUDED.draft_body,
               draft_word_count = EXCLUDED.draft_word_count,
               draft_evidence_version = EXCLUDED.draft_evidence_version,
               draft_message_hash = EXCLUDED.draft_message_hash,
               approval_status = 'none',
               updated_at = NOW()`,
        [
          incidentId,
          inc.company_id ?? null,
          wf?.owner_oid || ownerOid,
          wf?.owner_name || actor?.name || ownerOid,
          gen.subject,
          gen.body,
          gen.wordCount,
          Number(inc.material_update_version ?? 1),
          msgHash,
        ],
      );
      await db.query(`UPDATE cyber_incidents SET approved_outreach_angle = $2 WHERE id = $1`, [incidentId, gen.body]);
      await recomputeIncidentQualification(db, incidentId, { reviewerOid: ownerOid });
      const refreshed = await db.query(`SELECT * FROM cyber_incident_outreach_workflows WHERE incident_id = $1`, [incidentId]);
      return sendJson(response, 200, { workflow: refreshed.rows[0] }), true;
    }

    if (action === "update_route_contacts") {
      const verifiedContacts = Array.isArray(body.verified_contacts) ? body.verified_contacts : wf?.verified_contacts ?? [];
      const route = typeof body.outreach_route === "string" ? body.outreach_route : wf?.outreach_route ?? "unverified";
      await db.query(
        `INSERT INTO cyber_incident_outreach_workflows
           (incident_id, company_id, verified_contacts, outreach_route, owner_oid, owner_name, updated_at)
         VALUES ($1, $2, $3::jsonb, $4, $5, $6, NOW())
         ON CONFLICT (incident_id) DO UPDATE
           SET verified_contacts = EXCLUDED.verified_contacts,
               outreach_route = EXCLUDED.outreach_route,
               updated_at = NOW()`,
        [incidentId, inc.company_id ?? null, JSON.stringify(verifiedContacts), route, ownerOid, actor?.name || ownerOid],
      );
      await recomputeIncidentQualification(db, incidentId, { reviewerOid: ownerOid, notifyOnTransitions: true });
      const refreshed = await db.query(`SELECT * FROM cyber_incident_outreach_workflows WHERE incident_id = $1`, [incidentId]);
      return sendJson(response, 200, { workflow: refreshed.rows[0] }), true;
    }

    if (action === "submit_review" || action === "save_draft") {
      const subject = String(body.draft_subject ?? wf?.draft_subject ?? "").trim();
      const draftBody = String(body.draft_body ?? wf?.draft_body ?? "").trim();
      const wordCount = draftBody ? draftBody.split(/\s+/).filter(Boolean).length : 0;
      const msgHash = createHash("sha256").update(`${subject}\n${draftBody}`).digest("hex");
      const textChangedSinceLastSave = Boolean(wf?.draft_message_hash && wf.draft_message_hash !== msgHash);
      const nextEng: EngagementStatus =
        action === "submit_review"
          ? "DRAFT_PENDING_REVIEW"
          : wf?.engagement_status === "APPROVED_FOR_OUTREACH" && textChangedSinceLastSave
            ? "CLAIMED"
            : (wf?.engagement_status || "CLAIMED");

      await db.query(
        `INSERT INTO cyber_incident_outreach_workflows
           (incident_id, company_id, engagement_status, owner_oid, owner_name, draft_subject, draft_body,
            draft_word_count, draft_evidence_version, draft_message_hash, approval_status, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NOW())
         ON CONFLICT (incident_id) DO UPDATE
           SET engagement_status = EXCLUDED.engagement_status,
               draft_subject = EXCLUDED.draft_subject,
               draft_body = EXCLUDED.draft_body,
               draft_word_count = EXCLUDED.draft_word_count,
               draft_evidence_version = EXCLUDED.draft_evidence_version,
               draft_message_hash = EXCLUDED.draft_message_hash,
               approval_status = CASE
                 WHEN $12 = 'submit_review' THEN 'pending_review'
                 WHEN cyber_incident_outreach_workflows.draft_message_hash IS DISTINCT FROM EXCLUDED.draft_message_hash THEN 'none'
                 ELSE cyber_incident_outreach_workflows.approval_status
               END,
               updated_at = NOW()`,
        [
          incidentId,
          inc.company_id ?? null,
          nextEng,
          wf?.owner_oid || ownerOid,
          wf?.owner_name || actor?.name || ownerOid,
          subject,
          draftBody,
          wordCount,
          Number(inc.material_update_version ?? 1),
          msgHash,
          action === "submit_review" ? "pending_review" : "none",
          action,
        ],
      );
      if (action === "submit_review") {
        await db.query(`UPDATE cyber_incidents SET engagement_status = 'DRAFT_PENDING_REVIEW' WHERE id = $1`, [incidentId]);
      } else if (wf?.engagement_status === "APPROVED_FOR_OUTREACH" && textChangedSinceLastSave) {
        await db.query(
          `UPDATE cyber_incidents SET engagement_status = 'CLAIMED' WHERE id = $1 AND engagement_status = 'APPROVED_FOR_OUTREACH'`,
          [incidentId],
        );
      }
      if (draftBody.length >= 15) {
        await db.query(`UPDATE cyber_incidents SET approved_outreach_angle = $2 WHERE id = $1`, [incidentId, draftBody]);
        await recomputeIncidentQualification(db, incidentId, { reviewerOid: ownerOid });
      }
      const refreshed = await db.query(`SELECT * FROM cyber_incident_outreach_workflows WHERE incident_id = $1`, [incidentId]);
      return sendJson(response, 200, { workflow: refreshed.rows[0] }), true;
    }

    if (action === "approve") {
      if (!actorCanApprove(actor)) {
        throw new ApiError(403, "Only Admins or Approvers can approve outreach drafts.");
      }
      const subject = String(body.draft_subject ?? wf?.draft_subject ?? "").trim();
      const draftBody = String(body.draft_body ?? wf?.draft_body ?? "").trim();
      if (!draftBody) throw new ApiError(400, "Draft message text is required before approval.");

      // Persist the exact draft body being approved BEFORE gate evaluation so G9 validates the actual approved copy.
      await db.query(`UPDATE cyber_incidents SET approved_outreach_angle = $2 WHERE id = $1`, [incidentId, draftBody]);

      // Enforce ALL 9 gates AGAIN right at approval time! Never allow approval while blocked/suppressed/not ready!
      const recomputed = await recomputeIncidentQualification(db, incidentId, { reviewerOid: ownerOid });
      const latestInc = (await db.query<any>(`SELECT * FROM cyber_incidents WHERE id = $1`, [incidentId])).rows[0];
      if (recomputed.recommended_next_action !== "OUTREACH_READY") {
        throw new ApiError(
          409,
          `Cannot approve outreach: mandatory gates failed (${(latestInc?.action_blocker_reasons ?? []).slice(0, 2).join("; ")}).`,
        );
      }

      const msgHash = createHash("sha256").update(`${subject}\n${draftBody}`).digest("hex");
      const sequenceTasks = config.approved_outreach_sequence.map((s) => ({
        day: s.day,
        channel: s.channel,
        label: s.label,
        status: "pending",
      }));

      await db.query(
        `UPDATE cyber_incident_outreach_workflows
            SET engagement_status = 'APPROVED_FOR_OUTREACH',
                draft_subject = $2,
                draft_body = $3,
                draft_word_count = $4,
                draft_evidence_version = $5,
                draft_message_hash = $6,
                approval_status = 'approved',
                approved_by_oid = $7,
                approved_by_name = $8,
                approved_at = NOW(),
                invalidation_reason = NULL,
                sequence_tasks = CASE WHEN jsonb_array_length(COALESCE(sequence_tasks, '[]'::jsonb)) = 0 THEN $9::jsonb ELSE sequence_tasks END,
                updated_at = NOW()
          WHERE incident_id = $1`,
        [
          incidentId,
          subject,
          draftBody,
          draftBody.split(/\s+/).filter(Boolean).length,
          Number(latestInc.material_update_version ?? 1),
          msgHash,
          ownerOid,
          actor?.name || ownerOid,
          JSON.stringify(sequenceTasks),
        ],
      );
      await db.query(`UPDATE cyber_incidents SET engagement_status = 'APPROVED_FOR_OUTREACH' WHERE id = $1`, [incidentId]);
      await recordAuditEvent(db, {
        actorOid: ownerOid,
        action: "cyber_incident.outreach_approved",
        entityType: "cyber_incident",
        entityId: incidentId,
        details: { msgHash, evidenceVersion: latestInc.material_update_version },
      });
      const refreshed = await db.query(`SELECT * FROM cyber_incident_outreach_workflows WHERE incident_id = $1`, [incidentId]);
      return sendJson(response, 200, { approved: true, workflow: refreshed.rows[0] }), true;
    }

    if (action === "log_engagement") {
      const status = String(body.engagement_status || "").toUpperCase();
      if (!["CONTACTED", "RESPONDED", "MEETING_BOOKED", "NURTURE", "CLOSED", "DO_NOT_CONTACT"].includes(status)) {
        throw new ApiError(400, "Invalid engagement_status transition.");
      }
      // Block CONTACTED if not approved or suppressed
      if (status === "CONTACTED") {
        if (inc.suppression_status && inc.suppression_status !== "none") {
          throw new ApiError(409, `Account suppressed (${inc.suppression_status}); contact prohibited.`);
        }
        if (wf?.approval_status !== "approved") {
          throw new ApiError(409, "Cannot mark CONTACTED without a valid human-approved draft.");
        }
      }

      const entry = {
        at: new Date().toISOString(),
        byOid: ownerOid,
        byName: actor?.name || ownerOid,
        status,
        note: typeof body.note === "string" ? body.note.slice(0, 300) : "",
      };
      const nextHistory = [entry, ...(Array.isArray(wf?.contact_history) ? wf.contact_history : [])].slice(0, 30);

      await db.query(
        `INSERT INTO cyber_incident_outreach_workflows
           (incident_id, company_id, engagement_status, owner_oid, owner_name, last_contact_at, contact_history, updated_at)
         VALUES ($1, $2, $3, $4, $5, CASE WHEN $3 = 'CONTACTED' THEN NOW() ELSE NULL END, $6::jsonb, NOW())
         ON CONFLICT (incident_id) DO UPDATE
           SET engagement_status = EXCLUDED.engagement_status,
               last_contact_at = CASE WHEN EXCLUDED.engagement_status = 'CONTACTED' THEN NOW() ELSE cyber_incident_outreach_workflows.last_contact_at END,
               contact_history = EXCLUDED.contact_history,
               updated_at = NOW()`,
        [incidentId, inc.company_id ?? null, status, ownerOid, actor?.name || ownerOid, JSON.stringify(nextHistory)],
      );
      await db.query(`UPDATE cyber_incidents SET engagement_status = $2 WHERE id = $1`, [incidentId, status]);

      if (status === "DO_NOT_CONTACT" && inc.company_id) {
        await db.query(
          `UPDATE cyber_companies SET suppression_status = 'opt_out', suppression_reason = $2, suppression_updated_by = $3, suppression_updated_at = NOW() WHERE id = $1`,
          [inc.company_id, entry.note || "Opt-out logged by GTM user", ownerOid],
        );
        await recomputeIncidentQualification(db, incidentId, { reviewerOid: ownerOid, notifyOnTransitions: true });
      }
      const refreshed = await db.query(`SELECT * FROM cyber_incident_outreach_workflows WHERE incident_id = $1`, [incidentId]);
      return sendJson(response, 200, { workflow: refreshed.rows[0] }), true;
    }

    throw new ApiError(400, `Unsupported outreach-draft action: ${action}`);
  }

  // 14. Follow-Up Watch Control & Manual Trigger (Spec §8)
  const watchMatch = path.match(/^\/api\/cyber-incidents\/([^/]+)\/followup-watch$/);
  if (watchMatch && method === "POST") {
    if (!actorCanWrite(actor)) throw new ApiError(403, "Write permission required.");
    const incidentId = watchMatch[1];
    const body = (await readJson(request, 16_000).catch(() => ({}))) as Record<string, any>;

    if (body.runNow) {
      const out = await runFollowupWatchJob(db, { incidentId });
      return sendJson(response, 200, out), true;
    }

    await db.query(
      `INSERT INTO cyber_followup_jobs (incident_id, watch_enabled, paused, pause_reason, manual_extended, watch_reason)
       VALUES ($1, COALESCE($2, true), COALESCE($3, false), $4, COALESCE($5, false), 'Manual team watch')
       ON CONFLICT (incident_id) DO UPDATE
         SET watch_enabled = COALESCE($2, cyber_followup_jobs.watch_enabled),
             paused = COALESCE($3, cyber_followup_jobs.paused),
             pause_reason = COALESCE($4, cyber_followup_jobs.pause_reason),
             manual_extended = COALESCE($5, cyber_followup_jobs.manual_extended),
             updated_at = NOW()`,
      [
        incidentId,
        typeof body.watch_enabled === "boolean" ? body.watch_enabled : null,
        typeof body.paused === "boolean" ? body.paused : null,
        typeof body.pause_reason === "string" ? body.pause_reason.slice(0, 240) : null,
        typeof body.manual_extended === "boolean" ? body.manual_extended : null,
      ],
    );
    const refreshed = await db.query(`SELECT * FROM cyber_followup_jobs WHERE incident_id = $1`, [incidentId]);
    return sendJson(response, 200, { followupJob: refreshed.rows[0] }), true;
  }

  return false;
}
