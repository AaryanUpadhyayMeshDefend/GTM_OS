import { randomUUID } from "node:crypto";
import { type IncomingMessage, type ServerResponse } from "node:http";
import { type Pool } from "pg";
import { ApiError, readJson, sendJson } from "../http/json.js";
import { validatePublicHttpsUrl } from "../services/blog-crawler.js";
import { collectFromSource, type SourceCollectRecord } from "../services/incident-collectors.js";
import {
  escapeCsvCell,
  formatIncidentsCsv,
  generateDeepIncidentDossier,
  generatePendingDeepBriefs,
  type CyberIncidentCsvRow,
} from "../services/incident-dossier.js";
import {
  getBackfill180dStatus,
  runIncidentCollect,
  runIncidentDigest,
  seedIncidentSources,
  startBackfill180dBackground,
} from "../services/incident-pipeline.js";
import type { ActorContext } from "../lib/team-rbac.js";
import {
  askIncidentContextualAi,
  clearContextualAskHistory,
  loadContextualAskHistory,
  parseContextualAskRequest,
  type ContextualAskLlmFn,
  type ContextualWebSearchFn,
} from "../services/contextual-ask.js";
import {
  handleCyberIncidentsV2Route,
  handleV2CsvExport,
  hydrateSalesQueueRows,
  loadSalesQueueKpis,
} from "./cyber-incidents-v2.js";

const VALID_TRIAGE_STATUSES = new Set([
  "new",
  "reviewing",
  "relevant",
  "monitoring",
  "used_in_content",
  "drafted",
  "dismissed",
  "archived",
]);

const VALID_NEXT_ACTIONS = new Set([
  "DEFER UNTIL RECOVERY",
  "INVESTIGATE",
  "MONITOR",
  "OUTREACH READY",
  "DISMISS",
]);

const VALID_SENSITIVITIES = new Set(["HIGH", "MODERATE", "LOW"]);

const VALID_SOURCE_TYPES = new Set(["rss", "json_api", "rss_query", "html_list"]);

export type CyberIncidentRouteDeps = {
  seedSources?: typeof seedIncidentSources;
  runCollect?: typeof runIncidentCollect;
  runDigest?: typeof runIncidentDigest;
  testCollectSource?: typeof collectFromSource;
  validateUrl?: typeof validatePublicHttpsUrl;
  generateDeepBrief?: typeof generateDeepIncidentDossier;
  generatePendingBriefs?: typeof generatePendingDeepBriefs;
  getBackfillStatus?: typeof getBackfill180dStatus;
  startBackfill180d?: typeof startBackfill180dBackground;
  askAiFn?: ContextualAskLlmFn;
  askWebSearchFn?: ContextualWebSearchFn;
  fetchFn?: typeof fetch;
  triggeredByName?: string;
  actor?: ActorContext;
};

const syncState: {
  running: boolean;
  mode: "24h" | "full";
  triggeredByName: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  lastError: string | null;
  lastSummary: { incidentsNew: number; incidentsMerged: number; itemsFetched: number } | null;
} = {
  running: false,
  mode: "24h",
  triggeredByName: null,
  startedAt: null,
  finishedAt: null,
  lastError: null,
  lastSummary: null,
};

function requirePool(pool: Pool | null): Pool {
  if (!pool) {
    throw new ApiError(503, "PostgreSQL is not configured. Cyber Incidents requires Postgres storage.");
  }
  return pool;
}

export async function handleCyberIncidents(
  request: IncomingMessage,
  response: ServerResponse,
  url: URL,
  ownerOid: string,
  pool: Pool | null,
  deps: CyberIncidentRouteDeps = {},
): Promise<void> {
  const method = (request.method ?? "GET").toUpperCase();
  const path = url.pathname.replace(/\/+$/, "") || "/";

  const seedSources = deps.seedSources ?? seedIncidentSources;
  const runCollect = deps.runCollect ?? runIncidentCollect;
  const runDigest = deps.runDigest ?? runIncidentDigest;
  const testCollectSource = deps.testCollectSource ?? collectFromSource;
  const validateUrl = deps.validateUrl ?? validatePublicHttpsUrl;
  const generateDeepBrief = deps.generateDeepBrief ?? generateDeepIncidentDossier;
  const generatePendingBriefs = deps.generatePendingBriefs ?? generatePendingDeepBriefs;
  const getBackfillStatus = deps.getBackfillStatus ?? getBackfill180dStatus;
  const startBackfill180d = deps.startBackfill180d ?? startBackfill180dBackground;

  const INCIDENT_SELECT_FIELDS = `
    ci.id, ci.group_key, ci.victim, ci.victim_normalized, ci.title, ci.kind,
    ci.attack_type, ci.country, ci.sector, ci.severity,
    to_char(ci.incident_date, 'YYYY-MM-DD') AS incident_date,
    to_char(ci.reported_date, 'YYYY-MM-DD') AS reported_date,
    ci.first_seen_at, ci.last_seen_at, ci.summary, ci.confidence,
    ci.source_count, ci.triage_status, ci.notes,
    ci.event_type, ci.first_public_disclosure, ci.material_update_date,
    ci.verified_attack_facts, ci.updates_detail, ci.disruption_downtime,
    ci.recovery_status, ci.not_confirmed, ci.extra_info, ci.official_source_url,
    ci.additional_source_urls, ci.resoc_operational_fit,
    ci.buyer_role_suggested, ci.people_to_contact,
    ci.outreach_sensitivity, ci.outreach_sensitivity_reason,
    ci.next_action, ci.is_material, ci.deep_brief_status, ci.deep_brief_updated_at,
    COALESCE(ci.version, 1) AS version
  `;

  const parseIsoDateParam = (key: string): string | null => {
    const raw = url.searchParams.get(key)?.trim();
    if (!raw) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
      throw new ApiError(400, `Invalid "${key}" date. Expected YYYY-MM-DD.`);
    }
    const parsed = new Date(`${raw}T00:00:00.000Z`);
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== raw) {
      throw new ApiError(400, `Invalid calendar date for "${key}".`);
    }
    return raw;
  };

  const resolveOrderByClause = () => {
    const sort = (url.searchParams.get("sort") || "newest").trim().toLowerCase();
    if (sort === "oldest") {
      return `
        ci.reported_date ASC,
        ci.first_seen_at ASC,
        CASE ci.severity WHEN 'critical' THEN 4 WHEN 'high' THEN 3 WHEN 'medium' THEN 2 ELSE 1 END DESC,
        ci.source_count DESC`;
    }
    if (sort === "severity") {
      return `
        CASE ci.severity WHEN 'critical' THEN 4 WHEN 'high' THEN 3 WHEN 'medium' THEN 2 ELSE 1 END DESC,
        ci.reported_date DESC,
        ci.source_count DESC,
        ci.last_seen_at DESC`;
    }
    if (sort === "priority" || sort === "priority_queue") {
      return `
        CASE COALESCE(ci.recommended_next_action, 'INVESTIGATE')
          WHEN 'OUTREACH_READY' THEN 6
          WHEN 'INVESTIGATE' THEN 5
          WHEN 'DEFER' THEN 4
          WHEN 'MONITOR' THEN 3
          WHEN 'UNCLASSIFIED' THEN 2
          ELSE 1
        END DESC,
        CASE COALESCE(ci.commercial_priority, 'UNRATED')
          WHEN 'P1' THEN 5 WHEN 'P2' THEN 4 WHEN 'P3' THEN 3 WHEN 'UNRATED' THEN 2 ELSE 1
        END DESC,
        ci.last_material_update_at DESC NULLS LAST,
        ci.reported_date DESC,
        ci.id DESC`;
    }
    if (sort === "company") {
      return `LOWER(ci.victim) ASC, ci.last_material_update_at DESC NULLS LAST, ci.id DESC`;
    }
    if (sort === "material_update") {
      return `ci.last_material_update_at DESC NULLS LAST, ci.reported_date DESC, ci.id DESC`;
    }
    return `
      ci.reported_date DESC,
      CASE ci.deep_brief_status WHEN 'ready' THEN 1 ELSE 0 END DESC,
      CASE ci.severity WHEN 'critical' THEN 4 WHEN 'high' THEN 3 WHEN 'medium' THEN 2 ELSE 1 END DESC,
      ci.source_count DESC,
      ci.last_seen_at DESC`;
  };

  const buildFilterQuery = (opts?: { maxLimit?: number; defaultLimit?: number; ignoreView?: boolean; ignoreExportType?: boolean }) => {
    const rawFrom = parseIsoDateParam("from");
    const rawTo = parseIsoDateParam("to");
    let dateFrom = rawFrom;
    let dateTo = rawTo;
    if (dateFrom && dateTo && dateFrom > dateTo) {
      [dateFrom, dateTo] = [dateTo, dateFrom];
    }
    const hasCustomRange = Boolean(dateFrom || dateTo);

    const daysRawStr = (url.searchParams.get("days") || "7").trim().toLowerCase();
    const isRange30To90 = !hasCustomRange && daysRawStr === "30-90";
    const isRange90To180 = !hasCustomRange && daysRawStr === "90-180";
    const isRange180Plus = !hasCustomRange && (daysRawStr === "180+" || daysRawStr === "180_plus");
    const isAllDays = hasCustomRange || daysRawStr === "all" || daysRawStr === "0";
    const daysRaw = Number.parseInt(daysRawStr, 10);
    const days =
      isAllDays || isRange30To90 || isRange90To180 || isRange180Plus
        ? 0
        : Number.isFinite(daysRaw)
          ? Math.min(Math.max(daysRaw, 1), 3650)
          : 7;
    const hasDateFilter =
      hasCustomRange || isRange30To90 || isRange90To180 || isRange180Plus || (!isAllDays && days > 0);
    const kind = url.searchParams.get("kind")?.trim() || "all";
    const rawTypeParam = url.searchParams.get("type")?.trim() || "all";
    const explicitAttackType = url.searchParams.get("attackType")?.trim();
    const type =
      explicitAttackType ||
      (opts?.ignoreExportType && ["opportunities", "updates", "evidence", "legacy"].includes(rawTypeParam.toLowerCase())
        ? "all"
        : rawTypeParam);
    const country = url.searchParams.get("country")?.trim().toUpperCase() || "ALL";
    const sector = url.searchParams.get("sector")?.trim() || "all";
    const severity = url.searchParams.get("severity")?.trim() || "all";
    const triage = url.searchParams.get("triage")?.trim() || "all";
    const event = url.searchParams.get("event")?.trim().toUpperCase() || "ALL";
    const nextAction = url.searchParams.get("next_action")?.trim().toUpperCase() || "ALL";
    const sensitivity = url.searchParams.get("sensitivity")?.trim().toUpperCase() || "ALL";
    const materialParam = url.searchParams.get("material")?.trim().toLowerCase() || "all";
    const savedOnly = url.searchParams.get("saved")?.trim().toLowerCase() === "true";
    const savedScope = url.searchParams.get("savedScope")?.trim().toLowerCase() === "my" ? "my" : "team";
    const q = url.searchParams.get("q")?.trim() || "";
    const viewParam = url.searchParams.get("view")?.trim().toLowerCase() || "";
    const relevanceParam = url.searchParams.get("relevance")?.trim().toUpperCase() || "ALL";
    const strategicRelevanceParam = url.searchParams.get("strategicRelevance")?.trim().toUpperCase() || "ALL";
    const industryParam = url.searchParams.get("industry")?.trim() || "all";
    const impactParam = url.searchParams.get("impact")?.trim().toUpperCase() || "ALL";
    const recoveryParam = url.searchParams.get("recovery")?.trim().toUpperCase() || "ALL";
    const priorityParam = url.searchParams.get("priority")?.trim().toUpperCase() || "ALL";
    const actionParam = url.searchParams.get("action")?.trim().toUpperCase() || "ALL";
    const ownerFilter = url.searchParams.get("owner")?.trim() || "ALL";
    const dateField = url.searchParams.get("dateField")?.trim().toLowerCase() || "reported";
    const maxLimit = opts?.maxLimit ?? 500;
    const defaultLimit = opts?.defaultLimit ?? 120;
    const limitRaw = Number.parseInt(url.searchParams.get("limit") || String(defaultLimit), 10);
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), maxLimit) : defaultLimit;
    const offsetRaw = Number.parseInt(url.searchParams.get("offset") || "0", 10);
    const offset = Number.isFinite(offsetRaw) && offsetRaw > 0 ? Math.min(offsetRaw, 50_000) : 0;

    const params: any[] = [];
    const conditions: string[] = [];

    const dateExpr =
      dateField === "material_update"
        ? `COALESCE(ci.last_material_update_at::date, ci.reported_date, (ci.first_seen_at AT TIME ZONE 'UTC')::date)`
        : dateField === "disclosure"
          ? `COALESCE(ci.first_disclosure_at::date, ci.reported_date, (ci.first_seen_at AT TIME ZONE 'UTC')::date)`
          : dateField === "event_date"
            ? `COALESCE(ci.event_date_start, ci.incident_date, ci.reported_date, (ci.first_seen_at AT TIME ZONE 'UTC')::date)`
            : `COALESCE(ci.reported_date, (ci.first_seen_at AT TIME ZONE 'UTC')::date)`;

    if (dateFrom) {
      params.push(dateFrom);
      conditions.push(`${dateExpr} >= $${params.length}::date`);
    }
    if (dateTo) {
      params.push(dateTo);
      conditions.push(`${dateExpr} <= $${params.length}::date`);
    }
    if (isRange30To90) {
      conditions.push(
        `${dateExpr} >= ((NOW() AT TIME ZONE 'UTC')::date - INTERVAL '90 days') AND ${dateExpr} < ((NOW() AT TIME ZONE 'UTC')::date - INTERVAL '30 days')`,
      );
    } else if (isRange90To180) {
      conditions.push(
        `${dateExpr} >= ((NOW() AT TIME ZONE 'UTC')::date - INTERVAL '180 days') AND ${dateExpr} < ((NOW() AT TIME ZONE 'UTC')::date - INTERVAL '90 days')`,
      );
    } else if (isRange180Plus) {
      conditions.push(
        `${dateExpr} < ((NOW() AT TIME ZONE 'UTC')::date - INTERVAL '180 days')`,
      );
    } else if (!hasCustomRange && !isAllDays && days > 0) {
      params.push(days);
      conditions.push(
        `${dateExpr} >= ((NOW() AT TIME ZONE 'UTC')::date - make_interval(days => $${params.length}))`,
      );
    }

    if (savedOnly) {
      params.push(ownerOid);
      if (savedScope === "my") {
        conditions.push(
          `EXISTS (SELECT 1 FROM saved_cyber_incidents sc WHERE sc.incident_id = ci.id AND sc.owner_oid = $${params.length})`,
        );
      } else {
        conditions.push(
          `EXISTS (SELECT 1 FROM saved_cyber_incidents sc WHERE sc.incident_id = ci.id AND (sc.owner_oid = $${params.length} OR COALESCE(sc.visibility, 'team') = 'team'))`,
        );
      }
    }

    if (kind !== "all" && !savedOnly) {
      const kinds = kind.split(",").map((k) => k.trim()).filter(Boolean);
      if (kinds.length === 1) {
        params.push(kinds[0]);
        conditions.push(`ci.kind = $${params.length}`);
      } else if (kinds.length > 1) {
        params.push(kinds);
        conditions.push(`ci.kind = ANY($${params.length}::text[])`);
      }
    }
    if (materialParam === "true" && !savedOnly) {
      conditions.push(`ci.is_material = true`);
    }
    if (type !== "all") {
      params.push(type);
      conditions.push(`ci.attack_type = $${params.length}`);
    }
    if (country !== "ALL") {
      params.push(country);
      conditions.push(`UPPER(ci.country) = $${params.length}`);
    }
    if (sector !== "all") {
      params.push(sector.toLowerCase());
      conditions.push(`LOWER(ci.sector) = $${params.length}`);
    }
    if (severity !== "all") {
      params.push(severity);
      conditions.push(`ci.severity = $${params.length}`);
    }
    if (event === "NEW" || event === "UPDATE") {
      params.push(event);
      conditions.push(`ci.event_type = $${params.length}`);
    }
    if (nextAction !== "ALL") {
      params.push(nextAction);
      conditions.push(`ci.next_action = $${params.length}`);
    }
    if (sensitivity !== "ALL") {
      params.push(sensitivity);
      conditions.push(`ci.outreach_sensitivity = $${params.length}`);
    }
    if (triage !== "all") {
      params.push(triage);
      conditions.push(`ci.triage_status = $${params.length}`);
    } else if (!savedOnly && !opts?.ignoreView && viewParam !== "all" && viewParam !== "archived") {
      conditions.push(`ci.triage_status <> 'dismissed' AND ci.next_action <> 'DISMISS'`);
    }
    if (viewParam && !opts?.ignoreView) {
      conditions.push(`ci.merged_into_incident_id IS NULL`);
      if (viewParam === "qualified") {
        conditions.push(
          `NOT COALESCE(ci.manual_archived, false) AND COALESCE(ci.commercial_priority, 'UNRATED') IN ('P1', 'P2') AND COALESCE(ci.current_relevance, 'UNKNOWN') IN ('HIGH', 'POTENTIAL')`,
        );
      } else if (viewParam === "outreach_ready") {
        params.push(ownerOid);
        conditions.push(
          `NOT COALESCE(ci.manual_archived, false) AND ci.recommended_next_action = 'OUTREACH_READY' AND (ci.engagement_status = 'UNCLAIMED' OR EXISTS (SELECT 1 FROM cyber_incident_outreach_workflows wf WHERE wf.incident_id = ci.id AND wf.owner_oid = $${params.length}))`,
        );
      } else if (viewParam === "research") {
        conditions.push(`NOT COALESCE(ci.manual_archived, false) AND ci.recommended_next_action = 'INVESTIGATE'`);
      } else if (viewParam === "monitor_deferred") {
        conditions.push(`NOT COALESCE(ci.manual_archived, false) AND ci.recommended_next_action IN ('MONITOR', 'DEFER')`);
      } else if (viewParam === "recent_updates") {
        conditions.push(`NOT COALESCE(ci.manual_archived, false) AND COALESCE(ci.material_update_count, 0) > 0`);
      } else if (viewParam === "archived") {
        conditions.push(
          `(COALESCE(ci.manual_archived, false) = true OR ci.recommended_next_action = 'ARCHIVE' OR ci.triage_status IN ('dismissed', 'archived'))`,
        );
      }
    } else if (opts?.ignoreView) {
      conditions.push(`ci.merged_into_incident_id IS NULL`);
    }
    if (relevanceParam !== "ALL") {
      params.push(relevanceParam);
      conditions.push(`ci.current_relevance = $${params.length}`);
    }
    if (strategicRelevanceParam !== "ALL") {
      params.push(strategicRelevanceParam);
      conditions.push(`ci.strategic_relevance = $${params.length}`);
    }
    if (industryParam !== "all") {
      params.push(industryParam);
      conditions.push(
        `(ci.sector ILIKE '%' || $${params.length} || '%' OR EXISTS (SELECT 1 FROM cyber_companies cc WHERE cc.id = ci.company_id AND cc.industry ILIKE '%' || $${params.length} || '%'))`,
      );
    }
    if (impactParam !== "ALL") {
      params.push(impactParam);
      conditions.push(`ci.business_impact_status = $${params.length}`);
    }
    if (recoveryParam !== "ALL") {
      params.push(recoveryParam);
      conditions.push(`ci.recovery_status_enum = $${params.length}`);
    }
    if (priorityParam !== "ALL") {
      params.push(priorityParam);
      conditions.push(`ci.commercial_priority = $${params.length}`);
    }
    if (actionParam !== "ALL") {
      params.push(actionParam);
      conditions.push(`ci.recommended_next_action = $${params.length}`);
    }
    if (ownerFilter !== "ALL") {
      if (ownerFilter === "UNCLAIMED") {
        conditions.push(`COALESCE(ci.engagement_status, 'UNCLAIMED') = 'UNCLAIMED'`);
      } else if (ownerFilter === "MINE") {
        params.push(ownerOid);
        conditions.push(
          `EXISTS (SELECT 1 FROM cyber_incident_outreach_workflows wf WHERE wf.incident_id = ci.id AND wf.owner_oid = $${params.length})`,
        );
      } else if (ownerFilter === "CLAIMED_OTHER") {
        params.push(ownerOid);
        conditions.push(
          `EXISTS (SELECT 1 FROM cyber_incident_outreach_workflows wf WHERE wf.incident_id = ci.id AND wf.owner_oid IS NOT NULL AND wf.owner_oid <> $${params.length})`,
        );
      } else {
        params.push(ownerFilter);
        conditions.push(
          `EXISTS (SELECT 1 FROM cyber_incident_outreach_workflows wf WHERE wf.incident_id = ci.id AND wf.owner_oid = $${params.length})`,
        );
      }
    }
    if (q) {
      params.push(q);
      const pIdx = params.length;
      conditions.push(
        `(ci.title ILIKE '%' || $${pIdx} || '%' OR ci.victim ILIKE '%' || $${pIdx} || '%' OR ci.summary ILIKE '%' || $${pIdx} || '%' OR ci.verified_attack_facts ILIKE '%' || $${pIdx} || '%' OR COALESCE(ci.extra_info, '') ILIKE '%' || $${pIdx} || '%' OR ci.sector ILIKE '%' || $${pIdx} || '%' OR COALESCE(ci.affected_services::text, '') ILIKE '%' || $${pIdx} || '%' OR COALESCE(ci.factual_summary_short, '') ILIKE '%' || $${pIdx} || '%' OR EXISTS (SELECT 1 FROM cyber_companies cc WHERE cc.id = ci.company_id AND (cc.verified_domain ILIKE '%' || $${pIdx} || '%' OR cc.aliases::text ILIKE '%' || $${pIdx} || '%')))`,
      );
    }

    if (conditions.length === 0) {
      conditions.push("TRUE");
    }

    return { days, dateFrom, dateTo, hasCustomRange, hasDateFilter, savedScope, conditions, params, limit, offset };
  };

  if (
    pool &&
    await handleCyberIncidentsV2Route({
      request,
      response,
      path,
      method,
      url,
      ownerOid,
      actor: deps.actor,
      db: pool,
      generateDeepBrief,
    })
  ) {
    return;
  }

  // 1a. GET /api/cyber-incidents/export.csv — Supports legacy 18-col sheet + v2 opportunities/updates/evidence CSVs
  if (method === "GET" && path === "/api/cyber-incidents/export.csv") {
    const db = requirePool(pool);
    await seedSources(db);
    const dateStamp = new Date().toISOString().slice(0, 10);
    const exportTypeParam = (url.searchParams.get("type") || "legacy").trim().toLowerCase();
    const exportScopeParam = (url.searchParams.get("scope") || "filtered").trim().toLowerCase();
    const idsParam = (url.searchParams.get("ids") || "").split(",").map((s) => s.trim()).filter(Boolean);

    if (exportTypeParam === "opportunities" || exportTypeParam === "updates" || exportTypeParam === "evidence") {
      const { conditions, params } = buildFilterQuery({
        maxLimit: 10_000,
        defaultLimit: 10_000,
        ignoreExportType: true,
      });
      await handleV2CsvExport({
        db,
        exportType: exportTypeParam,
        scope: exportScopeParam === "selected" ? "selected" : exportScopeParam === "all" ? "all" : "filtered",
        selectedIds: idsParam,
        conditions,
        params,
        orderBy: resolveOrderByClause(),
        response,
      });
      return;
    }

    if (url.searchParams.get("view") === "sources") {
      const srcRowsRes = await db.query<{
        name: string;
        source_type: string;
        country_focus: string;
        layer: number;
        tier: number;
        is_active: boolean;
        url: string;
        fail_count: number;
        consecutive_zero_runs: number;
        last_ok_at: Date | string | null;
        last_error: string | null;
      }>(
        `SELECT name, source_type, country_focus, layer, tier, is_active, url,
                fail_count, consecutive_zero_runs,
                to_char(last_ok_at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI:SS "UTC"') AS last_ok_at,
                last_error
           FROM incident_sources_registry
          ORDER BY is_active DESC, tier ASC, layer ASC, name ASC`,
      );
      const lines = [
        ["Source Name", "Type", "Region", "Layer", "Tier", "Status", "Feed URL", "Fail Count", "Zero Runs", "Last OK At", "Last Error"]
          .map(escapeCsvCell)
          .join(","),
        ...srcRowsRes.rows.map((s) =>
          [
            s.name,
            s.source_type,
            s.country_focus,
            s.layer,
            s.tier,
            s.is_active ? "Active" : "Paused",
            s.url,
            s.fail_count,
            s.consecutive_zero_runs,
            s.last_ok_at,
            s.last_error,
          ]
            .map(escapeCsvCell)
            .join(","),
        ),
      ];
      response.writeHead(200, {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="meshdefend-incident-sources-${dateStamp}.csv"`,
        "X-Export-Row-Count": String(srcRowsRes.rows.length),
        "Cache-Control": "no-store",
      });
      response.end(`\uFEFF${lines.join("\r\n")}\r\n`);
      return;
    }

    const legacyScope = exportScopeParam === "selected" ? "selected" : exportScopeParam === "all" ? "all" : "filtered";
    const { conditions, params, limit } = buildFilterQuery({
      maxLimit: 15_000,
      defaultLimit: 10_000,
      ignoreExportType: true,
    });
    let targetConditions = conditions;
    let targetParams = [...params];
    if (legacyScope === "selected") {
      if (idsParam.length === 0) throw new ApiError(400, "Select at least one incident to export selected rows.");
      targetConditions = ["ci.id = ANY($1::text[])"];
      targetParams = [idsParam, 10_000];
    } else if (legacyScope === "all") {
      targetConditions = ["ci.merged_into_incident_id IS NULL"];
      targetParams = [15_000];
    } else {
      targetParams.push(limit);
    }

    const incidentsRes = await db.query<CyberIncidentCsvRow>(
      `SELECT ${INCIDENT_SELECT_FIELDS}
         FROM cyber_incidents ci
        WHERE ${targetConditions.join(" AND ")}
        ORDER BY ${resolveOrderByClause()}
        LIMIT $${targetParams.length}`,
      targetParams,
    );

    const incidentIds = incidentsRes.rows.map((r) => r.id).filter((id): id is string => Boolean(id));
    const extraUrlsByIncident = new Map<string, string[]>();
    if (incidentIds.length > 0) {
      const srcRes = await db.query<{ incident_id: string; canonical_url: string }>(
        `SELECT incident_id, canonical_url
           FROM cyber_incident_sources
          WHERE incident_id = ANY($1::text[])
          ORDER BY published_at_utc DESC`,
        [incidentIds],
      );
      for (const s of srcRes.rows) {
        const list = extraUrlsByIncident.get(s.incident_id) ?? [];
        if (s.canonical_url && !list.includes(s.canonical_url)) {
          list.push(s.canonical_url);
        }
        extraUrlsByIncident.set(s.incident_id, list);
      }
    }

    const enrichedRows: CyberIncidentCsvRow[] = incidentsRes.rows.map((r) => {
      if (!r.id) return r;
      const official = (r.official_source_url || "").trim();
      const existingAdd = (r.additional_source_urls || "")
        .split(/\s*\|\s*|[\s,]+/)
        .map((u) => u.trim())
        .filter((u) => /^https?:\/\//i.test(u));
      const merged = [...existingAdd];
      for (const u of extraUrlsByIncident.get(r.id) ?? []) {
        if (u && u !== official && !merged.includes(u)) {
          merged.push(u);
        }
      }
      return {
        ...r,
        additional_source_urls: merged.slice(0, 6).join(" | "),
      };
    });

    const csv = formatIncidentsCsv(enrichedRows);
    const isSavedExport = url.searchParams.get("saved")?.trim().toLowerCase() === "true";
    const filename = isSavedExport
      ? `meshdefend-saved-cyber-incidents-${dateStamp}.csv`
      : `meshdefend-cyber-incidents-${dateStamp}.csv`;
    response.writeHead(200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "X-Export-Row-Count": String(enrichedRows.length),
      "Cache-Control": "no-store",
    });
    response.end(csv);
    return;
  }

  // 1. GET /api/cyber-incidents — List filtered, clustered incidents + attached sources + KPIs
  if (method === "GET" && path === "/api/cyber-incidents") {
    const db = requirePool(pool);
    await seedSources(db);

    const { days, dateFrom, dateTo, hasCustomRange, savedScope, conditions, params, limit, offset } = buildFilterQuery({
      maxLimit: 500,
      defaultLimit: 120,
    });
    const pinIds =
      offset === 0
        ? (url.searchParams.get("pin_ids") || "")
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
            .slice(0, 12)
        : [];
    const pinOrderPrefix =
      pinIds.length > 0
        ? `CASE WHEN ci.id = ANY($${params.push(pinIds)}::text[]) THEN 0 ELSE 1 END ASC, `
        : "";
    params.push(limit, offset);
    const limitIdx = params.length - 1;
    const offsetIdx = params.length;

    const incidentsRes = await db.query(
      `SELECT ${INCIDENT_SELECT_FIELDS}, count(*) OVER()::int AS _total_count
       FROM cyber_incidents ci
       WHERE ${conditions.join(" AND ")}
       ORDER BY ${pinOrderPrefix}${resolveOrderByClause()}
       LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      params,
    );

    const incidents = incidentsRes.rows;
    const totalCount = Number(incidents[0]?._total_count ?? incidents.length);
    const sourcesByIncident = new Map<string, any[]>();
    if (incidents.length > 0) {
      const ids = incidents.map((r) => r.id);
      const srcRes = await db.query(
        `SELECT id, incident_id, source_name, title, canonical_url, published_at_utc, attribution_label
           FROM cyber_incident_sources
          WHERE incident_id = ANY($1::text[])
          ORDER BY published_at_utc DESC`,
        [ids],
      );
      for (const s of srcRes.rows) {
        const list = sourcesByIncident.get(s.incident_id) ?? [];
        list.push(s);
        sourcesByIncident.set(s.incident_id, list);
      }
    }

    const kpiQuerySql = hasCustomRange
      ? `SELECT
           count(*) FILTER (
             WHERE kind = 'incident' AND triage_status <> 'dismissed' AND next_action <> 'DISMISS'
               AND COALESCE(reported_date, (first_seen_at AT TIME ZONE 'UTC')::date) >= ((NOW() AT TIME ZONE 'UTC')::date - INTERVAL '1 day')
           )::int AS total_24h,
           count(*) FILTER (
             WHERE kind = 'incident' AND triage_status <> 'dismissed' AND next_action <> 'DISMISS'
               AND ($1::date IS NULL OR COALESCE(reported_date, (first_seen_at AT TIME ZONE 'UTC')::date) >= $1::date)
               AND ($2::date IS NULL OR COALESCE(reported_date, (first_seen_at AT TIME ZONE 'UTC')::date) <= $2::date)
           )::int AS total_window,
           count(*) FILTER (
             WHERE kind = 'incident' AND triage_status <> 'dismissed' AND next_action <> 'DISMISS'
               AND ($1::date IS NULL OR COALESCE(reported_date, (first_seen_at AT TIME ZONE 'UTC')::date) >= $1::date)
               AND ($2::date IS NULL OR COALESCE(reported_date, (first_seen_at AT TIME ZONE 'UTC')::date) <= $2::date)
               AND severity IN ('critical', 'high')
           )::int AS critical_high,
           count(*) FILTER (
             WHERE kind = 'incident' AND triage_status <> 'dismissed' AND next_action <> 'DISMISS'
               AND ($1::date IS NULL OR COALESCE(reported_date, (first_seen_at AT TIME ZONE 'UTC')::date) >= $1::date)
               AND ($2::date IS NULL OR COALESCE(reported_date, (first_seen_at AT TIME ZONE 'UTC')::date) <= $2::date)
               AND UPPER(country) = 'IN'
           )::int AS india_count,
           count(*) FILTER (
             WHERE kind = 'incident' AND triage_status <> 'dismissed' AND next_action <> 'DISMISS'
               AND ($1::date IS NULL OR COALESCE(reported_date, (first_seen_at AT TIME ZONE 'UTC')::date) >= $1::date)
               AND ($2::date IS NULL OR COALESCE(reported_date, (first_seen_at AT TIME ZONE 'UTC')::date) <= $2::date)
               AND UPPER(country) = 'US'
           )::int AS usa_count,
           count(*) FILTER (
             WHERE kind = 'incident' AND triage_status <> 'dismissed' AND next_action <> 'DISMISS'
               AND ($1::date IS NULL OR COALESCE(reported_date, (first_seen_at AT TIME ZONE 'UTC')::date) >= $1::date)
               AND ($2::date IS NULL OR COALESCE(reported_date, (first_seen_at AT TIME ZONE 'UTC')::date) <= $2::date)
               AND deep_brief_status = 'ready'
           )::int AS deep_briefs_ready
         FROM cyber_incidents`
      : `SELECT
           count(*) FILTER (
             WHERE kind = 'incident' AND triage_status <> 'dismissed' AND next_action <> 'DISMISS'
               AND COALESCE(reported_date, (first_seen_at AT TIME ZONE 'UTC')::date) >= ((NOW() AT TIME ZONE 'UTC')::date - INTERVAL '1 day')
           )::int AS total_24h,
           count(*) FILTER (
             WHERE kind = 'incident' AND triage_status <> 'dismissed' AND next_action <> 'DISMISS'
               AND ($1::int = 0 OR COALESCE(reported_date, (first_seen_at AT TIME ZONE 'UTC')::date) >= ((NOW() AT TIME ZONE 'UTC')::date - make_interval(days => $1)))
           )::int AS total_window,
           count(*) FILTER (
             WHERE kind = 'incident' AND triage_status <> 'dismissed' AND next_action <> 'DISMISS'
               AND ($1::int = 0 OR COALESCE(reported_date, (first_seen_at AT TIME ZONE 'UTC')::date) >= ((NOW() AT TIME ZONE 'UTC')::date - make_interval(days => $1)))
               AND severity IN ('critical', 'high')
           )::int AS critical_high,
           count(*) FILTER (
             WHERE kind = 'incident' AND triage_status <> 'dismissed' AND next_action <> 'DISMISS'
               AND ($1::int = 0 OR COALESCE(reported_date, (first_seen_at AT TIME ZONE 'UTC')::date) >= ((NOW() AT TIME ZONE 'UTC')::date - make_interval(days => $1)))
               AND UPPER(country) = 'IN'
           )::int AS india_count,
           count(*) FILTER (
             WHERE kind = 'incident' AND triage_status <> 'dismissed' AND next_action <> 'DISMISS'
               AND ($1::int = 0 OR COALESCE(reported_date, (first_seen_at AT TIME ZONE 'UTC')::date) >= ((NOW() AT TIME ZONE 'UTC')::date - make_interval(days => $1)))
               AND UPPER(country) = 'US'
           )::int AS usa_count,
           count(*) FILTER (
             WHERE kind = 'incident' AND triage_status <> 'dismissed' AND next_action <> 'DISMISS'
               AND ($1::int = 0 OR COALESCE(reported_date, (first_seen_at AT TIME ZONE 'UTC')::date) >= ((NOW() AT TIME ZONE 'UTC')::date - make_interval(days => $1)))
               AND deep_brief_status = 'ready'
           )::int AS deep_briefs_ready
         FROM cyber_incidents`;
    const kpiParams: any[] = hasCustomRange ? [dateFrom ?? null, dateTo ?? null] : [days];

    const [kpiRes, srcStatsRes, savedRes] = await Promise.all([
      db.query<Record<string, any>>(kpiQuerySql, kpiParams),
      db.query(
        `SELECT
           count(*) FILTER (WHERE is_active = true)::int AS sources_active,
           count(*) FILTER (WHERE is_active = true AND fail_count < 3 AND consecutive_zero_runs < 12)::int AS sources_healthy,
           count(*) FILTER (WHERE is_active = true AND (fail_count >= 3 OR consecutive_zero_runs >= 12))::int AS active_alerts
         FROM incident_sources_registry`,
      ),
      db.query<{
        incident_id: string;
        owner_oid?: string;
        saved_at: string;
        visibility?: string;
        follow_up_at?: string | null;
      }>(
        `SELECT incident_id, owner_oid, saved_at, COALESCE(visibility, 'team') AS visibility, follow_up_at
           FROM saved_cyber_incidents
          WHERE owner_oid = $1 OR COALESCE(visibility, 'team') = 'team'`,
        [ownerOid],
      ).catch(() => ({
        rows: [] as Array<{
          incident_id: string;
          owner_oid?: string;
          saved_at: string;
          visibility?: string;
          follow_up_at?: string | null;
        }>,
      })),
    ]);

    const kpis = kpiRes.rows[0] ?? {};
    const srcStats = srcStatsRes.rows[0] ?? {};
    const mySavedMap = new Map<string, { savedAt: string; visibility: string; followUpAt: string | null }>();
    const teamSavedMap = new Map<string, { savedAt: string; followUpAt: string | null }>();
    for (const s of savedRes.rows) {
      if (!s.owner_oid || s.owner_oid === ownerOid) {
        mySavedMap.set(s.incident_id, {
          savedAt: s.saved_at,
          visibility: s.visibility || "team",
          followUpAt: s.follow_up_at ?? null,
        });
      }
      if (s.visibility !== "private" || !s.owner_oid || s.owner_oid === ownerOid) {
        if (!teamSavedMap.has(s.incident_id)) {
          teamSavedMap.set(s.incident_id, { savedAt: s.saved_at, followUpAt: s.follow_up_at ?? null });
        }
      }
    }

    const kpiFilter = buildFilterQuery({ ignoreView: true });
    const [hydratedIncidents, v2Kpis] = await Promise.all([
      hydrateSalesQueueRows(db, incidents, ownerOid),
      loadSalesQueueKpis(db, ownerOid, {
        whereSql: kpiFilter.conditions.join(" AND "),
        params: kpiFilter.params,
        hasDateFilter: kpiFilter.hasDateFilter,
      }),
    ]);

    return sendJson(response, 200, {
      incidents: hydratedIncidents.map(({ _total_count, ...inc }) => {
        const mine = mySavedMap.get(inc.id);
        const shared = teamSavedMap.get(inc.id);
        return {
          ...inc,
          is_saved: Boolean(mine),
          team_saved: Boolean(shared),
          saved_at: mine?.savedAt ?? shared?.savedAt ?? null,
          save_visibility: mine?.visibility ?? (shared ? "team" : null),
          follow_up_at: mine?.followUpAt ?? shared?.followUpAt ?? null,
          sources: sourcesByIncident.get(inc.id) ?? [],
        };
      }),
      totalCount,
      telemetry: {
        total24h: Number(kpis.total_24h ?? 0),
        totalWindow: Number(v2Kpis.totalFilteredActive ?? kpis.total_window ?? 0),
        criticalHigh: Number(kpis.critical_high ?? 0),
        indiaCount: Number(kpis.india_count ?? 0),
        usaCount: Number(kpis.usa_count ?? 0),
        deepBriefsReady: Number(kpis.deep_briefs_ready ?? 0),
        savedCount: savedScope === "my" ? mySavedMap.size : teamSavedMap.size,
        sourcesActive: Number(srcStats.sources_active ?? 0),
        sourcesHealthy: Number(srcStats.sources_healthy ?? 0),
        activeAlerts: Number(srcStats.active_alerts ?? 0),
        ...v2Kpis,
      },
    });
  }

  // 1b. GET /api/cyber-incidents/saved — List incidents saved in saved_cyber_incidents table
  if (method === "GET" && path === "/api/cyber-incidents/saved") {
    const db = requirePool(pool);
    const scope = url.searchParams.get("scope")?.trim().toLowerCase() === "my" ? "my" : "team";
    const savedRes = await db.query(
      `SELECT ${INCIDENT_SELECT_FIELDS},
              sc.owner_oid AS saved_by_oid,
              COALESCE(NULLIF(u.display_name, ''), u.email, sc.owner_oid) AS saved_by_name,
              COALESCE(sc.visibility, 'team') AS visibility,
              sc.follow_up_at,
              sc.saved_at,
              sc.notes AS saved_notes
         FROM saved_cyber_incidents sc
         JOIN cyber_incidents ci ON ci.id = sc.incident_id
         LEFT JOIN app_users u ON u.entra_oid = sc.owner_oid
        WHERE (sc.owner_oid = $1 OR ($2 = 'team' AND COALESCE(sc.visibility, 'team') = 'team'))
        ORDER BY sc.saved_at DESC
        LIMIT 200`,
      [ownerOid, scope],
    );
    const incidents = savedRes.rows;
    const sourcesByIncident = new Map<string, any[]>();
    if (incidents.length > 0) {
      const ids = incidents.map((r) => r.id);
      const srcRes = await db.query(
        `SELECT id, incident_id, source_name, title, canonical_url, published_at_utc, attribution_label
           FROM cyber_incident_sources
          WHERE incident_id = ANY($1::text[])
          ORDER BY published_at_utc DESC`,
        [ids],
      );
      for (const s of srcRes.rows) {
        const list = sourcesByIncident.get(s.incident_id) ?? [];
        list.push(s);
        sourcesByIncident.set(s.incident_id, list);
      }
    }
    return sendJson(response, 200, {
      scope,
      incidents: incidents.map((inc) => ({
        ...inc,
        is_saved: inc.saved_by_oid === ownerOid,
        is_saved_by_me: inc.saved_by_oid === ownerOid,
        team_saved: inc.visibility !== "private",
        sources: sourcesByIncident.get(inc.id) ?? [],
      })),
    });
  }

  // 2. GET /api/cyber-incidents/sources — Registry health table
  if (method === "GET" && path === "/api/cyber-incidents/sources") {
    const db = requirePool(pool);
    await seedSources(db);
    const res = await db.query(
      `SELECT r.id, r.name, r.source_type, r.url, r.layer, r.tier, r.country_focus, r.lang,
              r.is_active, r.requires_attribution, r.commercial_restricted, r.is_custom,
              r.last_ok_at, r.last_item_at, r.fail_count, r.consecutive_zero_runs, r.last_error, r.updated_at,
              c.last_attempted_at, c.last_succeeded_at, c.last_item_count, c.last_unique_count
         FROM incident_sources_registry r
         LEFT JOIN incident_source_checkpoints c ON c.source_id = r.id
        ORDER BY r.tier ASC, r.layer ASC, r.name ASC`,
    );
    return sendJson(response, 200, { sources: res.rows });
  }

  // 3. POST /api/cyber-incidents/sources — Add custom source with SSRF validation
  if (method === "POST" && path === "/api/cyber-incidents/sources") {
    const db = requirePool(pool);
    const body = (await readJson(request, 64_000)) as Record<string, any>;
    const name = typeof body?.name === "string" ? body.name.trim() : "";
    const sourceType = typeof body?.source_type === "string" ? body.source_type.trim() : "";
    const rawUrl = typeof body?.url === "string" ? body.url.trim() : "";
    const layer = typeof body?.layer === "string" && body.layer.trim() ? body.layer.trim() : "custom";
    const tierRaw = Number(body?.tier ?? 2);
    const tier = Number.isFinite(tierRaw) && tierRaw >= 1 && tierRaw <= 3 ? Math.round(tierRaw) : 2;
    const countryFocus = typeof body?.country_focus === "string" && body.country_focus.trim()
      ? body.country_focus.trim().toUpperCase().slice(0, 12)
      : "GLOBAL";
    const lang = typeof body?.lang === "string" && body.lang.trim() ? body.lang.trim().slice(0, 8) : "en";

    if (!name || name.length > 140) {
      throw new ApiError(400, "Provide a valid source name (1-140 chars).");
    }
    if (!VALID_SOURCE_TYPES.has(sourceType)) {
      throw new ApiError(400, "source_type must be one of: rss, json_api, rss_query, html_list.");
    }
    if (!rawUrl) {
      throw new ApiError(400, "Source URL is required.");
    }

    try {
      validateUrl(rawUrl);
    } catch (err) {
      throw new ApiError(400, err instanceof Error ? err.message : "Invalid or blocked URL.");
    }

    const id = randomUUID();
    try {
      const ins = await db.query(
        `INSERT INTO incident_sources_registry (
           id, name, source_type, url, layer, tier, country_focus, lang, is_active, is_custom
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, true, true)
         RETURNING id, name, source_type, url, layer, tier, country_focus, lang,
                   is_active, requires_attribution, commercial_restricted, is_custom,
                   last_ok_at, last_item_at, fail_count, consecutive_zero_runs, last_error, updated_at`,
        [id, name, sourceType, rawUrl, layer, tier, countryFocus, lang],
      );
      return sendJson(response, 201, { source: ins.rows[0] });
    } catch (err: any) {
      if (err?.code === "23505") {
        throw new ApiError(409, `A source named "${name}" already exists.`);
      }
      throw err;
    }
  }

  // 4. POST /api/cyber-incidents/sources/:id/test — Live dry-run check of a single source
  const testMatch = path.match(/^\/api\/cyber-incidents\/sources\/([^/]+)\/test$/);
  if (method === "POST" && testMatch) {
    const db = requirePool(pool);
    const sourceId = testMatch[1];
    const srcRes = await db.query<SourceCollectRecord>(
      `SELECT id, name, source_type, url, layer, tier, country_focus, lang, etag, last_modified, requires_attribution
         FROM incident_sources_registry
        WHERE id = $1`,
      [sourceId],
    );
    if (!srcRes.rowCount) {
      throw new ApiError(404, "Incident source not found.");
    }
    const src = srcRes.rows[0];
    const startedAt = Date.now();
    try {
      validateUrl(src.url);
      const outcome = await testCollectSource({ ...src, etag: null, last_modified: null });
      return sendJson(response, 200, {
        ok: true,
        sourceName: src.name,
        latencyMs: Date.now() - startedAt,
        itemCount: outcome.items.length,
        sampleTitles: outcome.items.slice(0, 5).map((i) => i.title),
      });
    } catch (err) {
      return sendJson(response, 200, {
        ok: false,
        sourceName: src.name,
        latencyMs: Date.now() - startedAt,
        itemCount: 0,
        sampleTitles: [],
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // 5. PATCH /api/cyber-incidents/sources/:id — Toggle active / update tier
  const sourcePatchMatch = path.match(/^\/api\/cyber-incidents\/sources\/([^/]+)$/);
  if (method === "PATCH" && sourcePatchMatch) {
    const db = requirePool(pool);
    const sourceId = sourcePatchMatch[1];
    const body = (await readJson(request, 32_000)) as Record<string, any>;

    const updates: string[] = [`updated_at = NOW()`];
    const params: any[] = [sourceId];

    if (typeof body?.is_active === "boolean") {
      params.push(body.is_active);
      updates.push(`is_active = $${params.length}`);
      if (body.is_active) {
        updates.push(`fail_count = 0, last_error = NULL`);
      }
    }
    if (body?.tier !== undefined) {
      const t = Number(body.tier);
      if (!Number.isFinite(t) || t < 1 || t > 3) {
        throw new ApiError(400, "tier must be 1, 2, or 3.");
      }
      params.push(Math.round(t));
      updates.push(`tier = $${params.length}`);
    }
    if (typeof body?.country_focus === "string" && body.country_focus.trim()) {
      params.push(body.country_focus.trim().toUpperCase().slice(0, 12));
      updates.push(`country_focus = $${params.length}`);
    }

    const res = await db.query(
      `UPDATE incident_sources_registry
          SET ${updates.join(", ")}
        WHERE id = $1
        RETURNING id, name, source_type, url, layer, tier, country_focus, lang,
                  is_active, requires_attribution, commercial_restricted, is_custom,
                  last_ok_at, last_item_at, fail_count, consecutive_zero_runs, last_error, updated_at`,
      params,
    );
    if (!res.rowCount) {
      throw new ApiError(404, "Incident source not found.");
    }
    return sendJson(response, 200, { source: res.rows[0] });
  }

  // 6. DELETE /api/cyber-incidents/sources/:id — Remove custom source
  if (method === "DELETE" && sourcePatchMatch) {
    const db = requirePool(pool);
    const sourceId = sourcePatchMatch[1];
    const existing = await db.query<{ is_custom: boolean }>(
      `SELECT is_custom FROM incident_sources_registry WHERE id = $1`,
      [sourceId],
    );
    if (!existing.rowCount) {
      throw new ApiError(404, "Incident source not found.");
    }
    if (!existing.rows[0].is_custom) {
      throw new ApiError(400, "Built-in sources cannot be deleted; disable them instead.");
    }
    await db.query(`DELETE FROM incident_sources_registry WHERE id = $1`, [sourceId]);
    return sendJson(response, 200, { deleted: true, id: sourceId });
  }

  // 7. GET /api/cyber-incidents/runs — Collect/digest telemetry & active source alerts
  if (method === "GET" && path === "/api/cyber-incidents/runs") {
    const db = requirePool(pool);
    await seedSources(db);
    const [runsRes, alertsRes, rawStatsRes] = await Promise.all([
      db.query(
        `SELECT id, run_type, started_at, completed_at, window_start, sources_checked,
                items_fetched, items_new_raw, items_deduped, items_passed_filter, incidents_new,
                incidents_merged, errors, status
           FROM incident_pipeline_runs
          ORDER BY started_at DESC
          LIMIT 30`,
      ),
      db.query(
        `SELECT id, name, source_type, fail_count, consecutive_zero_runs, last_ok_at, last_error
           FROM incident_sources_registry
          WHERE is_active = true AND (fail_count >= 3 OR consecutive_zero_runs >= 12)
          ORDER BY fail_count DESC, consecutive_zero_runs DESC`,
      ),
      db.query(
        `SELECT
           count(*)::int AS total_raw,
           count(*) FILTER (WHERE digest_status = 'pending')::int AS pending_raw,
           count(*) FILTER (WHERE digest_status = 'filtered_out')::int AS filtered_out_raw
         FROM incident_raw_items`,
      ),
    ]);
    return sendJson(response, 200, {
      runs: runsRes.rows,
      alerts: alertsRes.rows,
      rawStats: rawStatsRes.rows[0] ?? { total_raw: 0, pending_raw: 0, filtered_out_raw: 0 },
    });
  }

  // 8a. GET /api/cyber-incidents/sync/status — Poll non-blocking background sync & daily 24h auto-scrape schedule
  if (method === "GET" && path === "/api/cyber-incidents/sync/status") {
    let lastAutoSyncAt: string | null = syncState.finishedAt;
    if (pool) {
      try {
        const lastRunRes = await pool.query<{ completed_at: Date | string }>(
          `SELECT completed_at
             FROM incident_pipeline_runs
            WHERE status = 'completed' AND completed_at IS NOT NULL
            ORDER BY completed_at DESC
            LIMIT 1`,
        );
        const dbAt = lastRunRes.rows[0]?.completed_at;
        if (dbAt) {
          const iso = dbAt instanceof Date ? dbAt.toISOString() : new Date(dbAt).toISOString();
          if (!lastAutoSyncAt || iso > lastAutoSyncAt) lastAutoSyncAt = iso;
        }
      } catch {}
    }
    return sendJson(response, 200, {
      ...syncState,
      lastAutoSyncAt,
      autoSchedule: "Every 2h & Daily 08:00 IST (Last 24h window)",
    });
  }

  // 8a-2. GET /api/cyber-incidents/backfill-180d/status — Poll full 180-day backfill & Groq queue drain telemetry
  if (method === "GET" && path === "/api/cyber-incidents/backfill-180d/status") {
    const db = requirePool(pool);
    const st = await getBackfillStatus(db);
    return sendJson(response, 200, st);
  }

  // 8b. POST /api/cyber-incidents/sync (or /sync-24h) — Non-blocking Last-24h Collect + Digest + Deep Brief run
  if (method === "POST" && (path === "/api/cyber-incidents/sync" || path === "/api/cyber-incidents/sync-24h")) {
    const db = requirePool(pool);
    if (syncState.running) {
      return sendJson(response, 202, { started: false, ...syncState });
    }
    const body = (await readJson(request, 16_000).catch(() => ({}))) as Record<string, any>;
    const rawDays = Number(url.searchParams.get("daysBack") ?? body?.daysBack);
    const modeParam = (url.searchParams.get("mode") ?? body?.mode ?? "").toString().toLowerCase();
    const is24hMode = path === "/api/cyber-incidents/sync-24h" || modeParam === "24h" || !Number.isFinite(rawDays);
    const daysBack = is24hMode ? 2 : Math.min(45, Math.max(1, Math.round(rawDays)));
    const enableDeepBrief = is24hMode || body?.autoDeepBrief === true;

    syncState.running = true;
    syncState.mode = is24hMode ? "24h" : "full";
    syncState.triggeredByName = deps.triggeredByName || "MeshDefend Member";
    syncState.startedAt = new Date().toISOString();
    syncState.finishedAt = null;
    syncState.lastError = null;

    void (async () => {
      try {
        const col = await runCollect(db, { daysBack });
        const dig1 = await runDigest(db, {
          maxItemsPerRun: 60,
          autoDeepBrief: enableDeepBrief,
          autoDeepBriefLimit: 6,
        });
        const dig2 = await runDigest(db, { maxItemsPerRun: 60, autoDeepBrief: false });
        syncState.lastSummary = {
          incidentsNew: dig1.incidentsNew + dig2.incidentsNew,
          incidentsMerged: dig1.incidentsMerged + dig2.incidentsMerged,
          itemsFetched: col.itemsFetched,
        };
      } catch (err) {
        syncState.lastError = err instanceof Error ? err.message : String(err);
      } finally {
        syncState.running = false;
        syncState.finishedAt = new Date().toISOString();
      }
    })();

    return sendJson(response, 202, {
      started: true,
      running: true,
      mode: syncState.mode,
      triggeredByName: syncState.triggeredByName,
      daysBack,
      startedAt: syncState.startedAt,
    });
  }

  // 8c. POST /api/cyber-incidents/backfill-180d — Non-blocking 180-day historical collect + 0-LLM structured backfill + continuous AI drain
  if (method === "POST" && path === "/api/cyber-incidents/backfill-180d") {
    const db = requirePool(pool);
    const st = await startBackfill180d(db);
    return sendJson(response, 202, { started: true, ...st });
  }

  // 8. POST /api/cyber-incidents/collect — Manual Stage 0-2 collect trigger
  if (method === "POST" && path === "/api/cyber-incidents/collect") {
    const db = requirePool(pool);
    const body = (await readJson(request, 32_000).catch(() => ({}))) as Record<string, any>;
    const sourceIds = Array.isArray(body?.sourceIds)
      ? body.sourceIds.filter((s: unknown): s is string => typeof s === "string" && s.length > 0)
      : undefined;
    const summary = await runCollect(db, { sourceIds });
    return sendJson(response, 200, summary);
  }

  // 9. POST /api/cyber-incidents/digest — Manual Stage 3-7 + Stage 9 digest trigger
  if (method === "POST" && path === "/api/cyber-incidents/digest") {
    const db = requirePool(pool);
    const body = (await readJson(request, 32_000).catch(() => ({}))) as Record<string, any>;
    const maxItemsRaw = Number(body?.maxItemsPerRun);
    const maxItemsPerRun =
      Number.isFinite(maxItemsRaw) && maxItemsRaw >= 1 && maxItemsRaw <= 300
        ? Math.round(maxItemsRaw)
        : undefined;
    const batchDelayRaw = Number(body?.batchDelayMs);
    const batchDelayMs =
      Number.isFinite(batchDelayRaw) && batchDelayRaw >= 0 && batchDelayRaw <= 30_000
        ? Math.round(batchDelayRaw)
        : undefined;
    const summary = await runDigest(db, { maxItemsPerRun, batchDelayMs });
    return sendJson(response, 200, summary);
  }

  // 10. GET /api/cyber-incidents/audit-sample — Stage 9 Weekly QA 10-sample audit
  if (method === "GET" && path === "/api/cyber-incidents/audit-sample") {
    const db = requirePool(pool);
    const [incidentsRes, droppedRes] = await Promise.all([
      db.query(
        `SELECT id, victim, title, kind, attack_type, country, sector, severity,
                to_char(incident_date, 'YYYY-MM-DD') AS incident_date,
                to_char(reported_date, 'YYYY-MM-DD') AS reported_date,
                summary, confidence, source_count
           FROM cyber_incidents
          WHERE first_seen_at >= NOW() - INTERVAL '14 days'
          ORDER BY random()
          LIMIT 7`,
      ),
      db.query(
        `SELECT id, source_name, title, canonical_url, snippet, published_at_utc
           FROM incident_raw_items
          WHERE digest_status = 'filtered_out'
            AND fetched_at >= NOW() - INTERVAL '14 days'
          ORDER BY random()
          LIMIT 3`,
      ),
    ]);
    return sendJson(response, 200, {
      classifiedIncidents: incidentsRes.rows,
      filteredOutSamples: droppedRes.rows,
    });
  }

  // 10b. POST /api/cyber-incidents/deep-briefs — Paced batch generation of 19-col deep dossiers
  if (method === "POST" && path === "/api/cyber-incidents/deep-briefs") {
    const db = requirePool(pool);
    const body = (await readJson(request, 32_000).catch(() => ({}))) as Record<string, any>;
    const limitRaw = Number(body?.limit);
    const limit = Number.isFinite(limitRaw) && limitRaw >= 1 && limitRaw <= 15 ? Math.round(limitRaw) : 5;
    const delayRaw = Number(body?.delayMs);
    const delayMs = Number.isFinite(delayRaw) && delayRaw >= 0 && delayRaw <= 30_000 ? Math.round(delayRaw) : 15_000;
    const out = await generatePendingBriefs(db, { limit, delayMs });
    return sendJson(response, 200, out);
  }

  // 10c. POST /api/cyber-incidents/:id/deep-brief — On-demand 19-col Deep Brief for a single incident
  const deepBriefMatch = path.match(/^\/api\/cyber-incidents\/([^/]+)\/deep-brief$/);
  if (method === "POST" && deepBriefMatch) {
    const db = requirePool(pool);
    const incidentId = deepBriefMatch[1];
    try {
      await generateDeepBrief(db, incidentId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.startsWith("Incident not found")) {
        throw new ApiError(404, msg);
      }
      throw new ApiError(502, `Deep brief extraction failed: ${msg}`);
    }
    const updatedRes = await db.query(
      `SELECT ${INCIDENT_SELECT_FIELDS} FROM cyber_incidents ci WHERE ci.id = $1`,
      [incidentId],
    );
    const srcRes = await db.query(
      `SELECT id, incident_id, source_name, title, canonical_url, published_at_utc, attribution_label
         FROM cyber_incident_sources
        WHERE incident_id = $1
        ORDER BY published_at_utc DESC`,
      [incidentId],
    );
    return sendJson(response, 200, {
      incident: {
        ...updatedRes.rows[0],
        sources: srcRes.rows,
      },
    });
  }

  // 10d. POST / DELETE /api/cyber-incidents/:id/save — Persist or remove from saved_cyber_incidents table
  const saveMatch = path.match(/^\/api\/cyber-incidents\/([^/]+)\/save$/);
  if (saveMatch && (method === "POST" || method === "DELETE")) {
    const db = requirePool(pool);
    const incidentId = saveMatch[1];
    if (method === "DELETE") {
      await db.query(
        `DELETE FROM saved_cyber_incidents WHERE owner_oid = $1 AND incident_id = $2`,
        [ownerOid, incidentId],
      );
      return sendJson(response, 200, { saved: false, incidentId });
    }
    const existsRes = await db.query(`SELECT id FROM cyber_incidents WHERE id = $1`, [incidentId]);
    if (!existsRes.rowCount) {
      throw new ApiError(404, "Cyber incident not found.");
    }
    const body = (await readJson(request, 32_000).catch(() => ({}))) as Record<string, any>;
    const notes = typeof body?.notes === "string" ? body.notes.slice(0, 2000) : "";
    const visibility = body?.visibility === "private" ? "private" : "team";
    const followUpAt =
      typeof body?.followUpAt === "string" && body.followUpAt.trim() && !Number.isNaN(Date.parse(body.followUpAt))
        ? new Date(body.followUpAt).toISOString()
        : null;
    const ins = await db.query<{ saved_at: string }>(
      `INSERT INTO saved_cyber_incidents (id, owner_oid, incident_id, notes, visibility, follow_up_at)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (owner_oid, incident_id) DO UPDATE
         SET saved_at = NOW(),
             visibility = EXCLUDED.visibility,
             follow_up_at = CASE WHEN $6::timestamptz IS NOT NULL THEN $6::timestamptz ELSE saved_cyber_incidents.follow_up_at END,
             notes = CASE WHEN EXCLUDED.notes <> '' THEN EXCLUDED.notes ELSE saved_cyber_incidents.notes END
       RETURNING saved_at`,
      [randomUUID(), ownerOid, incidentId, notes, visibility, followUpAt],
    );
    return sendJson(response, 200, {
      saved: true,
      incidentId,
      visibility,
      followUpAt,
      savedAt: ins.rows[0]?.saved_at ?? new Date().toISOString(),
    });
  }

  // 10e. GET / POST / DELETE /api/cyber-incidents/:id/ask-ai — Scoped Groq Q&A + live web search + persistent thread
  const askAiMatch = path.match(/^\/api\/cyber-incidents\/([^/]+)\/ask-ai$/);
  if (askAiMatch && (method === "GET" || method === "POST" || method === "DELETE")) {
    const db = requirePool(pool);
    const incidentId = decodeURIComponent(askAiMatch[1]);
    if (method === "GET") {
      const messages = await loadContextualAskHistory(db, "incident", incidentId, ownerOid);
      return sendJson(response, 200, {
        ok: true,
        entityId: incidentId,
        messages,
        webSearchAvailable: Boolean(process.env.SERPER_API_KEY?.trim()),
      });
    }
    if (method === "DELETE") {
      await clearContextualAskHistory(db, "incident", incidentId, ownerOid);
      return sendJson(response, 200, { ok: true, entityId: incidentId, messages: [] });
    }
    const body = await readJson(request, 64_000);
    const { messages, webSearch } = parseContextualAskRequest(body);
    const result = await askIncidentContextualAi({
      pool: db,
      incidentId,
      ownerOid,
      messages,
      webSearch,
      llmFn: deps.askAiFn,
      webSearchFn: deps.askWebSearchFn,
      fetchFn: deps.fetchFn,
    });
    return sendJson(response, 200, {
      ok: true,
      entityId: incidentId,
      reply: result.reply,
      provider: result.provider,
      modelUsed: result.modelUsed,
      webSources: result.webSources,
      webSearchUsed: result.webSearchUsed,
      webSearchQuery: result.webSearchQuery,
      messages: result.messages,
    });
  }

  // 11. PATCH /api/cyber-incidents/:id — Triage status, GTM action & analyst notes
  const incidentMatch = path.match(/^\/api\/cyber-incidents\/([^/]+)$/);
  if (method === "PATCH" && incidentMatch) {
    const db = requirePool(pool);
    const incidentId = incidentMatch[1];
    const body = (await readJson(request, 32_000)) as Record<string, any>;

    const updates: string[] = [`last_seen_at = last_seen_at`];
    const params: any[] = [incidentId];

    if (typeof body?.triage_status === "string") {
      if (!VALID_TRIAGE_STATUSES.has(body.triage_status)) {
        throw new ApiError(400, "Invalid triage_status.");
      }
      params.push(body.triage_status);
      updates.push(`triage_status = $${params.length}`);
    }
    if (typeof body?.notes === "string") {
      params.push(body.notes.slice(0, 2000));
      updates.push(`notes = $${params.length}`);
    }
    if (typeof body?.next_action === "string") {
      if (!VALID_NEXT_ACTIONS.has(body.next_action)) {
        throw new ApiError(400, "Invalid next_action.");
      }
      params.push(body.next_action);
      updates.push(`next_action = $${params.length}`);
    }
    if (typeof body?.outreach_sensitivity === "string") {
      if (!VALID_SENSITIVITIES.has(body.outreach_sensitivity)) {
        throw new ApiError(400, "Invalid outreach_sensitivity.");
      }
      params.push(body.outreach_sensitivity);
      updates.push(`outreach_sensitivity = $${params.length}`);
    }
    if (typeof body?.is_material === "boolean") {
      params.push(body.is_material);
      updates.push(`is_material = $${params.length}`);
    }
    if (updates.length === 1) {
      throw new ApiError(400, "Provide at least one updatable field.");
    }
    updates.push(`version = COALESCE(ci.version, 1) + 1`);

    const expectedVersion =
      typeof body?.expected_version === "number" && Number.isInteger(body.expected_version)
        ? body.expected_version
        : null;

    let whereSql = `ci.id = $1`;
    if (expectedVersion !== null) {
      params.push(expectedVersion);
      whereSql += ` AND COALESCE(ci.version, 1) = $${params.length}`;
    }

    const res = await db.query(
      `UPDATE cyber_incidents ci
          SET ${updates.join(", ")}
        WHERE ${whereSql}
        RETURNING ${INCIDENT_SELECT_FIELDS}`,
      params,
    );
    if (!res.rowCount) {
      if (expectedVersion !== null) {
        const exists = await db.query(`SELECT COALESCE(version, 1) AS version FROM cyber_incidents WHERE id = $1`, [incidentId]);
        if (exists.rowCount) {
          throw new ApiError(409, "This incident was updated by a teammate. Refresh before saving your changes.");
        }
      }
      throw new ApiError(404, "Cyber incident not found.");
    }
    return sendJson(response, 200, { incident: res.rows[0] });
  }

  throw new ApiError(404, `Unknown cyber-incidents route: ${method} ${path}`);
}
