import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Pool } from "pg";
import type { PgBoss } from "pg-boss";
import { z } from "zod";
import { ApiError, readJson, sendJson } from "../http/json.js";
import { HIRING_ROLE_CATALOG, ROLE_FAMILY_LABELS, SENIORITY_LABELS } from "../lib/hiring-taxonomy.js";
import { isChatModelConfigured } from "../lib/llm.js";
import { assertRole, recordAuditEvent, type ActorContext } from "../lib/team-rbac.js";
import { normalizeCompanyKey } from "../lib/team-outreach.js";
import { resolveHiringApifyToken } from "../services/hiring-collectors/apify-collectors.js";
import { detectAtsFromUrl } from "../services/hiring-collectors/types.js";
import {
  getApifyScheduleStatus,
  hiringManualQueue,
  runHiringSync,
  seedHiringRegistry,
  type HiringSyncMode,
} from "../services/hiring-pipeline.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function requirePool(pool: Pool | undefined): Pool {
  if (!pool) throw new ApiError(503, "PostgreSQL is required for Hiring Radar.");
  return pool;
}

const syncBodySchema = z
  .object({
    mode: z.enum(["free_all", "free_ats", "free_boards", "apify_jobs", "apify_posts", "apify_3day", "one_time_backfill", "all"]).default("free_all"),
    hoursOld: z.number().int().min(1).max(720).optional(),
    maxResults: z.number().int().min(10).max(2000).optional(),
    includeExecBatches: z.boolean().optional(),
    countries: z.array(z.string().trim().min(2).max(32)).max(6).optional(),
  })
  .strict();

const watchCompanySchema = z
  .object({
    companyName: z.string().trim().min(2).max(120),
    atsUrlOrDomain: z.string().trim().max(500).optional().default(""),
    atsProvider: z.enum(["", "greenhouse", "lever", "ashby", "smartrecruiters", "workable", "workday", "custom"]).optional().default(""),
    atsSlug: z.string().trim().max(240).optional().default(""),
    hqCountry: z.string().trim().max(16).optional().default("GLOBAL"),
    isWatched: z.boolean().optional().default(true),
  })
  .strict();

const triageSchema = z
  .object({
    triageStatus: z.enum(["new", "reviewing", "qualified", "outreach_planned", "archived", "dismissed"]).optional(),
    notes: z.string().max(4000).optional(),
  })
  .strict();

const saveSignalSchema = z
  .object({
    note: z.string().max(2000).optional().default(""),
    visibility: z.enum(["team", "private"]).optional().default("team"),
    followUpAt: z.string().trim().max(64).nullable().optional(),
  })
  .strict();

export async function handleHiringRadarRoutes(params: {
  request: IncomingMessage;
  response: ServerResponse;
  url: URL;
  ownerOid: string;
  actor: ActorContext;
  pool: Pool | undefined;
  boss?: PgBoss | undefined;
}): Promise<boolean> {
  const { request, response, url, ownerOid, actor, pool, boss } = params;
  const path = url.pathname.replace(/\/+$/, "") || "/";
  if (path !== "/api/hiring-radar" && !path.startsWith("/api/hiring-radar/")) {
    return false;
  }
  const method = (request.method ?? "GET").toUpperCase();
  const db = requirePool(pool);
  await seedHiringRegistry(db);

  // GET /api/hiring-radar — Filtered DB-only feed + KPI strip
  if (method === "GET" && path === "/api/hiring-radar") {
    const sp = url.searchParams;
    const q = (sp.get("q") ?? "").trim();
    const platform = (sp.get("platform") ?? "").trim().toLowerCase();
    const signalKind = (sp.get("signalKind") ?? "").trim();
    const roleFamily = (sp.get("roleFamily") ?? "").trim();
    const seniority = (sp.get("seniority") ?? "").trim();
    const country = (sp.get("country") ?? "").trim().toUpperCase();
    const workMode = (sp.get("workMode") ?? "").trim().toLowerCase();
    const triage = (sp.get("triage") ?? "").trim();
    const companyKey = (sp.get("companyKey") ?? "").trim();
    const savedOnly = sp.get("savedOnly") === "true";
    const rawWindowDays = sp.get("windowDays");
    const parsedWindowDays =
      rawWindowDays !== null && rawWindowDays.trim() !== "" ? Number(rawWindowDays) : 30;
    const windowDays = Number.isFinite(parsedWindowDays)
      ? Math.min(365, Math.max(0, Math.trunc(parsedWindowDays)))
      : 30;
    const sort = sp.get("sort") ?? "newest";
    const parsedLimit = Number(sp.get("limit") ?? 50);
    const limit = Number.isFinite(parsedLimit) ? Math.min(150, Math.max(1, Math.trunc(parsedLimit))) : 50;
    const parsedOffset = Number(sp.get("offset") ?? 0);
    const offset = Number.isFinite(parsedOffset) ? Math.max(0, Math.trunc(parsedOffset)) : 0;
    const pinIds =
      offset === 0
        ? (sp.get("pin_ids") ?? "")
            .split(",")
            .map((s) => s.trim())
            .filter((s) => UUID_RE.test(s))
            .slice(0, 12)
        : [];

    const where: string[] = ["hs.deleted_at IS NULL"];
    const args: unknown[] = [ownerOid];
    const addArg = (val: unknown) => {
      args.push(val);
      return `$${args.length}`;
    };

    if (q) {
      const p = addArg(q);
      where.push(`(hs.tsv @@ plainto_tsquery('english', ${p}) OR hs.company_name ILIKE ('%' || ${p} || '%') OR hs.raw_title ILIKE ('%' || ${p} || '%'))`);
    }
    if (platform && platform !== "all") {
      const p = addArg(platform);
      where.push(`(${p} = ANY(hs.platforms_seen) OR hs.primary_platform = ${p})`);
    }
    if (signalKind === "active_openings") {
      where.push(`hs.signal_kind IN ('job_listing', 'career_page_job', 'linkedin_hiring_post', 'x_hiring_post')`);
    } else if (signalKind && signalKind !== "all") {
      where.push(`hs.signal_kind = ${addArg(signalKind)}`);
    }
    if (roleFamily && roleFamily !== "all") {
      where.push(`hs.role_family = ${addArg(roleFamily)}`);
    }
    if (seniority && seniority !== "all") {
      const tiers = seniority
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      if (tiers.length === 1) {
        where.push(`hs.seniority_tier = ${addArg(tiers[0])}`);
      } else if (tiers.length > 1) {
        where.push(`hs.seniority_tier = ANY(${addArg(tiers)}::text[])`);
      }
    }
    if (country && country !== "ALL") {
      where.push(`upper(hs.country_code) = ${addArg(country)}`);
    }
    if (workMode && workMode !== "all") {
      where.push(`hs.work_mode = ${addArg(workMode)}`);
    }
    if (triage && triage !== "all") {
      where.push(`hs.triage_status = ${addArg(triage)}`);
    } else {
      where.push(`hs.triage_status <> 'dismissed'`);
    }
    if (companyKey) {
      where.push(`hs.company_key = ${addArg(companyKey)}`);
    }
    if (windowDays > 0) {
      where.push(`COALESCE(hs.posted_at, hs.first_seen_at) >= NOW() - make_interval(days => ${addArg(windowDays)})`);
    }
    if (savedOnly) {
      where.push(`saved.signal_id IS NOT NULL`);
    }

    const baseOrderClause =
      sort === "relevance"
        ? `hs.relevance_score DESC, COALESCE(hs.posted_at, hs.first_seen_at) DESC`
        : sort === "seniority"
          ? `CASE hs.seniority_tier WHEN 'c_suite' THEN 1 WHEN 'vp_head' THEN 2 WHEN 'director_gm' THEN 3 WHEN 'manager_lead' THEN 4 ELSE 5 END ASC, COALESCE(hs.posted_at, hs.first_seen_at) DESC`
          : sort === "multi_platform"
            ? `cardinality(hs.platforms_seen) DESC, COALESCE(hs.posted_at, hs.first_seen_at) DESC`
            : sort === "company"
              ? `hs.company_name ASC, COALESCE(hs.posted_at, hs.first_seen_at) DESC`
              : `COALESCE(hs.posted_at, hs.first_seen_at) DESC, hs.first_seen_at DESC`;

    const orderClause =
      pinIds.length > 0
        ? `CASE WHEN hs.id = ANY(${addArg(pinIds)}::uuid[]) THEN 0 ELSE 1 END ASC, ${baseOrderClause}`
        : baseOrderClause;

    const countArgLength = pinIds.length > 0 ? args.length - 1 : args.length;
    const limitArg = addArg(limit);
    const offsetArg = addArg(offset);

    const [feedRes, countRes, kpiRes] = await Promise.all([
      db.query(
        `SELECT hs.id::text, hs.company_id::text, hs.company_name, hs.company_key, hs.signal_kind,
                hs.primary_platform, hs.platforms_seen, hs.canonical_url, hs.direct_apply_url,
                hs.raw_title, hs.matched_role_title, hs.role_family, hs.seniority_tier,
                hs.location_raw, hs.country_code, hs.work_mode, hs.salary_min, hs.salary_max,
                hs.salary_currency, hs.salary_interval, hs.salary_text, hs.job_type, hs.experience_range,
                hs.vacancy_count, left(hs.body_text, 2400) AS body_text, hs.matched_search_term,
                hs.extracted_emails, hs.tech_stack_tags, hs.gtm_fit_angle, hs.relevance_score,
                hs.classification_source, hs.hiring_manager_name, hs.hiring_manager_headline,
                hs.hiring_manager_profile_url, hs.hiring_manager_avatar_url, hs.triage_status, hs.notes,
                hs.posted_at, hs.first_seen_at, hs.last_seen_at,
                hc.industry AS company_industry, hc.employee_range AS company_employees,
                hc.revenue_label AS company_revenue, hc.company_rating, hc.logo_url AS company_logo,
                hc.ats_provider AS company_ats_provider, hc.is_watched AS company_watched,
                (saved.signal_id IS NOT NULL) AS is_saved,
                saved.note AS saved_note, saved.visibility AS saved_visibility, saved.follow_up_at,
                COALESCE(srcs.sources, '[]'::jsonb) AS sources
           FROM hiring_signals hs
           LEFT JOIN hiring_companies hc ON hc.id = hs.company_id
           LEFT JOIN LATERAL (
             SELECT s.signal_id, s.note, s.visibility, s.follow_up_at
               FROM hiring_saved_signals s
              WHERE s.signal_id = hs.id AND (s.owner_oid = $1 OR s.visibility = 'team')
              ORDER BY (s.owner_oid = $1) DESC, s.saved_at DESC
              LIMIT 1
           ) saved ON TRUE
           LEFT JOIN LATERAL (
             SELECT jsonb_agg(
               jsonb_build_object(
                 'platform', ss.platform,
                 'signalKind', ss.signal_kind,
                 'url', ss.canonical_url,
                 'discoveredAt', ss.discovered_at
               ) ORDER BY ss.discovered_at DESC
             ) AS sources
               FROM hiring_signal_sources ss
              WHERE ss.signal_id = hs.id
           ) srcs ON TRUE
          WHERE ${where.join(" AND ")}
          ORDER BY ${orderClause}
          LIMIT ${limitArg} OFFSET ${offsetArg}`,
        args,
      ),
      db.query<{ total: number }>(
        `SELECT count(*)::int AS total
           FROM hiring_signals hs
           LEFT JOIN LATERAL (
             SELECT s.signal_id FROM hiring_saved_signals s
              WHERE s.signal_id = hs.id AND (s.owner_oid = $1 OR s.visibility = 'team') LIMIT 1
           ) saved ON TRUE
          WHERE ${where.join(" AND ")}`,
        args.slice(0, countArgLength),
      ),
      db.query<{
        new_24h: number;
        total_active: number;
        active_companies: number;
        c_suite_vp: number;
        hiring_posts: number;
        saved_count: number;
        watched_companies: number;
      }>(
        `SELECT
           (SELECT count(*)::int FROM hiring_signals WHERE deleted_at IS NULL AND triage_status <> 'dismissed' AND first_seen_at >= NOW() - INTERVAL '24 hours') AS new_24h,
           (SELECT count(*)::int FROM hiring_signals WHERE deleted_at IS NULL AND triage_status <> 'dismissed') AS total_active,
           (SELECT count(DISTINCT company_key)::int FROM hiring_signals WHERE deleted_at IS NULL AND triage_status <> 'dismissed') AS active_companies,
           (SELECT count(*)::int FROM hiring_signals WHERE deleted_at IS NULL AND triage_status <> 'dismissed' AND seniority_tier IN ('c_suite', 'vp_head')) AS c_suite_vp,
           (SELECT count(*)::int FROM hiring_signals WHERE deleted_at IS NULL AND triage_status <> 'dismissed' AND signal_kind IN ('linkedin_hiring_post', 'x_hiring_post', 'exec_hire_news')) AS hiring_posts,
           (SELECT count(DISTINCT s.signal_id)::int
              FROM hiring_saved_signals s
              JOIN hiring_signals hs ON hs.id = s.signal_id
             WHERE (s.owner_oid = $1 OR s.visibility = 'team')
               AND hs.deleted_at IS NULL
               AND hs.triage_status <> 'dismissed') AS saved_count,
           (SELECT count(*)::int FROM hiring_companies WHERE is_watched = true) AS watched_companies`,
        [ownerOid],
      ),
    ]);

    const k = kpiRes.rows[0];
    sendJson(response, 200, {
      signals: feedRes.rows,
      total: countRes.rows[0]?.total ?? 0,
      kpis: {
        new24h: k?.new_24h ?? 0,
        totalActive: k?.total_active ?? 0,
        activeCompanies: k?.active_companies ?? 0,
        cSuiteAndVp: k?.c_suite_vp ?? 0,
        hiringPosts: k?.hiring_posts ?? 0,
        savedCount: k?.saved_count ?? 0,
        watchedCompanies: k?.watched_companies ?? 0,
      },
    });
    return true;
  }

  // GET /api/hiring-radar/companies — Account-centric rollup
  if (method === "GET" && path === "/api/hiring-radar/companies") {
    const q = (url.searchParams.get("q") ?? "").trim();
    const watchedOnly = url.searchParams.get("watchedOnly") === "true";
    const where: string[] = ["(hc.active_signal_count > 0 OR hc.is_watched = true)"];
    const args: unknown[] = [];
    if (q) {
      args.push(q);
      where.push(`(hc.display_name ILIKE ('%' || $1 || '%') OR hc.industry ILIKE ('%' || $1 || '%'))`);
    }
    if (watchedOnly) {
      where.push("hc.is_watched = true");
    }

    const res = await db.query(
      `SELECT hc.id::text, hc.company_key, hc.display_name, hc.domain, hc.ats_provider, hc.ats_slug,
              hc.career_url, hc.industry, hc.employee_range, hc.revenue_label, hc.company_rating,
              hc.logo_url, hc.hq_country, hc.is_watched, hc.active_signal_count, hc.highest_seniority,
              hc.last_signal_at,
              COALESCE(roles.recent_roles, '[]'::jsonb) AS recent_roles
         FROM hiring_companies hc
         LEFT JOIN LATERAL (
           SELECT jsonb_agg(
             jsonb_build_object(
               'id', hs.id::text,
               'title', hs.raw_title,
               'matchedRole', hs.matched_role_title,
               'seniority', hs.seniority_tier,
               'signalKind', hs.signal_kind,
               'platforms', hs.platforms_seen,
               'postedAt', hs.posted_at
             ) ORDER BY COALESCE(hs.posted_at, hs.first_seen_at) DESC
           ) AS recent_roles
             FROM (
               SELECT id, raw_title, matched_role_title, seniority_tier, signal_kind, platforms_seen, posted_at, first_seen_at
                 FROM hiring_signals
                WHERE company_key = hc.company_key AND deleted_at IS NULL AND triage_status <> 'dismissed'
                ORDER BY COALESCE(posted_at, first_seen_at) DESC
                LIMIT 6
             ) hs
         ) roles ON TRUE
        WHERE ${where.join(" AND ")}
        ORDER BY hc.is_watched DESC, hc.active_signal_count DESC, hc.last_signal_at DESC NULLS LAST
        LIMIT 100`,
      args,
    );
    sendJson(response, 200, { companies: res.rows });
    return true;
  }

  // POST /api/hiring-radar/companies/watch — Add or toggle watched company ATS/career URL
  if (method === "POST" && path === "/api/hiring-radar/companies/watch") {
    const parsed = watchCompanySchema.safeParse(await readJson(request));
    if (!parsed.success) throw new ApiError(400, "Invalid company watchlist payload.");

    const { companyName, atsUrlOrDomain, hqCountry, isWatched } = parsed.data;
    const detected = atsUrlOrDomain ? detectAtsFromUrl(atsUrlOrDomain) : null;
    const atsProvider = parsed.data.atsProvider || detected?.provider || (atsUrlOrDomain ? "custom" : "");
    const atsSlug = parsed.data.atsSlug || detected?.slug || "";
    const careerUrl = /^https?:\/\//i.test(atsUrlOrDomain) ? atsUrlOrDomain : "";
    const companyKey = normalizeCompanyKey(companyName) || companyName.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

    const res = await db.query(
      `INSERT INTO hiring_companies (company_key, display_name, ats_provider, ats_slug, career_url, hq_country, is_watched)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (company_key) DO UPDATE SET
         ats_provider = CASE
           WHEN EXCLUDED.ats_provider IN ('greenhouse', 'lever', 'ashby', 'smartrecruiters', 'workable', 'workday')
             THEN EXCLUDED.ats_provider
           WHEN hiring_companies.ats_provider IN ('greenhouse', 'lever', 'ashby', 'smartrecruiters', 'workable', 'workday')
             THEN hiring_companies.ats_provider
           ELSE COALESCE(NULLIF(EXCLUDED.ats_provider, ''), hiring_companies.ats_provider)
         END,
         ats_slug = COALESCE(NULLIF(EXCLUDED.ats_slug, ''), hiring_companies.ats_slug),
         career_url = CASE
           WHEN EXCLUDED.ats_provider IN ('greenhouse', 'lever', 'ashby', 'smartrecruiters', 'workable', 'workday')
             THEN COALESCE(NULLIF(EXCLUDED.career_url, ''), hiring_companies.career_url)
           WHEN hiring_companies.career_url <> '' THEN hiring_companies.career_url
           ELSE COALESCE(NULLIF(EXCLUDED.career_url, ''), hiring_companies.career_url)
         END,
         hq_country = COALESCE(NULLIF(EXCLUDED.hq_country, ''), hiring_companies.hq_country),
         is_watched = EXCLUDED.is_watched,
         updated_at = NOW()
       RETURNING id::text, company_key, display_name, ats_provider, ats_slug, career_url, is_watched`,
      [companyKey, companyName, atsProvider, atsSlug, careerUrl, hqCountry.toUpperCase(), isWatched],
    );

    void recordAuditEvent(db, {
      actorOid: actor.oid,
      action: "hiring_company.watch_updated",
      entityType: "hiring_company",
      entityId: res.rows[0]?.id ?? companyKey,
      details: { companyName, atsProvider, atsSlug, isWatched },
    });

    sendJson(response, 200, { company: res.rows[0] });
    return true;
  }

  // GET /api/hiring-radar/taxonomy
  if (method === "GET" && path === "/api/hiring-radar/taxonomy") {
    const familyCounts: Record<string, number> = {};
    for (const r of HIRING_ROLE_CATALOG) {
      familyCounts[r.roleFamily] = (familyCounts[r.roleFamily] ?? 0) + 1;
    }
    sendJson(response, 200, {
      totalRoles: HIRING_ROLE_CATALOG.length,
      families: Object.entries(ROLE_FAMILY_LABELS).map(([key, label]) => ({
        key,
        label,
        count: familyCounts[key] ?? 0,
      })),
      seniorities: Object.entries(SENIORITY_LABELS).map(([key, label]) => ({ key, label })),
      roles: HIRING_ROLE_CATALOG,
    });
    return true;
  }

  // GET /api/hiring-radar/sources
  if (method === "GET" && path === "/api/hiring-radar/sources") {
    const res = await db.query(
      `SELECT id, name, source_type, platform_label, is_free_source, actor_id, url, country_focus,
              is_active, fail_count, last_ok_at, last_item_at, last_error
         FROM hiring_sources_registry
        ORDER BY is_free_source DESC, name ASC`,
    );
    sendJson(response, 200, {
      sources: res.rows,
      integrations: {
        apify: Boolean(resolveHiringApifyToken()),
        serper: Boolean(process.env.SERPER_API_KEY?.trim()),
        usajobs: Boolean(process.env.USAJOBS_API_KEY?.trim() && process.env.USAJOBS_USER_AGENT?.trim()),
        llm: isChatModelConfigured(),
        apifyAutoScanEnabled: process.env.HIRING_AUTO_SCAN_ENABLED === "true",
        freeAutoScanEnabled: process.env.HIRING_FREE_SOURCES_AUTO_SCAN_ENABLED !== "false",
      },
    });
    return true;
  }

  // PATCH /api/hiring-radar/sources/:id
  const sourceMatch = path.match(/^\/api\/hiring-radar\/sources\/([A-Za-z0-9_-]{2,80})$/);
  if (method === "PATCH" && sourceMatch) {
    assertRole(actor, ["admin", "approver"], "Only Admins or Approvers can modify Hiring Radar sources.");
    const body = z.object({ isActive: z.boolean() }).strict().safeParse(await readJson(request));
    if (!body.success) throw new ApiError(400, "Invalid source toggle payload.");
    const res = await db.query(
      `UPDATE hiring_sources_registry SET is_active = $2, updated_at = NOW() WHERE id = $1 RETURNING id, is_active`,
      [sourceMatch[1], body.data.isActive],
    );
    if (!res.rowCount) throw new ApiError(404, "Hiring source not found.");
    sendJson(response, 200, { source: res.rows[0] });
    return true;
  }

  // GET /api/hiring-radar/runs
  if (method === "GET" && path === "/api/hiring-radar/runs") {
    const [res, backfillRes, schedule] = await Promise.all([
      db.query(
        `SELECT id::text, run_type, status, platforms, triggered_by_oid, max_results, results_seen,
                signals_saved, signals_deduped, signals_ignored, estimated_cost_usd, warning, error,
                started_at, completed_at, created_at
           FROM hiring_pipeline_runs
          ORDER BY created_at DESC
          LIMIT 20`,
      ),
      db.query(
        `SELECT id::text, status, results_seen, signals_saved, signals_deduped, estimated_cost_usd, warning, error, completed_at
           FROM hiring_pipeline_runs
          WHERE run_type = 'one_time_backfill'
          ORDER BY created_at DESC
          LIMIT 1`,
      ),
      getApifyScheduleStatus(db),
    ]);
    sendJson(response, 200, {
      runs: res.rows,
      backfillRun: backfillRes.rows[0] ?? null,
      schedule: {
        freeDailyAt: "06:30 IST",
        freeAutoEnabled: process.env.HIRING_FREE_SOURCES_AUTO_SCAN_ENABLED !== "false",
        apifyEveryDays: 3,
        ...schedule,
      },
    });
    return true;
  }

  // POST /api/hiring-radar/sync
  if (method === "POST" && path === "/api/hiring-radar/sync") {
    const chunks: Buffer[] = [];
    let bodySize = 0;
    for await (const chunk of request) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      bodySize += buf.length;
      if (bodySize > 16_384) throw new ApiError(413, "Request is too large.");
      chunks.push(buf);
    }
    const rawStr = Buffer.concat(chunks).toString("utf8").trim();
    let rawBody: unknown = {};
    if (rawStr) {
      try { rawBody = JSON.parse(rawStr); }
      catch { throw new ApiError(400, "Request body must be valid JSON."); }
    }
    const parsed = syncBodySchema.safeParse(rawBody);
    if (!parsed.success) throw new ApiError(400, "Invalid sync options.");
    const mode: HiringSyncMode = parsed.data.mode;
    const isBackfill = mode === "one_time_backfill";
    const requiresApifyOnly = mode === "apify_jobs" || mode === "apify_posts" || mode === "apify_3day" || mode === "all";
    const usesAsyncQueue = requiresApifyOnly || isBackfill;

    if (isBackfill) {
      const doneBackfill = await db.query<{ status: string }>(
        `SELECT status FROM hiring_pipeline_runs
          WHERE run_type = 'one_time_backfill' AND status IN ('QUEUED', 'RUNNING', 'SUCCEEDED', 'CAP_REACHED')
          LIMIT 1`,
      );
      if (doneBackfill.rowCount) {
        throw new ApiError(409, `One-time full backfill has already ${String(doneBackfill.rows[0]?.status).toLowerCase()}.`);
      }
    }

    if ((requiresApifyOnly || isBackfill) && !resolveHiringApifyToken()) {
      throw new ApiError(503, "APIFY_API_TOKEN is required for Apify job/post collection.");
    }

    if (usesAsyncQueue && boss) {
      const activeRun = await db.query(`SELECT id FROM hiring_pipeline_runs WHERE status IN ('QUEUED', 'RUNNING') LIMIT 1`);
      if (activeRun.rowCount) {
        throw new ApiError(409, "Another Hiring Radar collection is already running.");
      }
      const runId = randomUUID();
      const defaultMax = isBackfill
        ? Number(process.env.HIRING_BACKFILL_MAX_RESULTS) || 1000
        : mode === "apify_3day"
          ? Number(process.env.HIRING_3DAY_MAX_RESULTS) || 350
          : Number(process.env.HIRING_DAILY_MAX_RESULTS) || 300;
      const maxResults = Math.max(10, Math.min(2000, parsed.data.maxResults ?? defaultMax));
      const runType = isBackfill ? "one_time_backfill" : mode === "apify_3day" ? "apify_3day" : "manual";
      await db.query(
        `INSERT INTO hiring_pipeline_runs (id, run_type, status, platforms, triggered_by_oid, max_results)
         VALUES ($1::uuid, $2, 'QUEUED', $3::text[], $4, $5)`,
        [runId, runType, [mode], actor.oid, maxResults],
      );
      const jobId = await boss.send(hiringManualQueue, {
        runId,
        mode,
        triggeredByOid: actor.oid,
        hoursOld: parsed.data.hoursOld,
        maxResults,
        includeExecBatches: parsed.data.includeExecBatches,
        countries: parsed.data.countries,
      });
      if (!jobId) {
        await db.query(
          `UPDATE hiring_pipeline_runs SET status = 'FAILED', error = 'Could not queue Hiring Radar job.', completed_at = NOW() WHERE id = $1::uuid`,
          [runId],
        );
        throw new ApiError(503, "Could not queue Hiring Radar job.");
      }
      void recordAuditEvent(db, {
        actorOid: actor.oid,
        action: "hiring_radar.sync_queued",
        entityType: "hiring_radar",
        entityId: runId,
        details: { mode, maxResults },
      });
      sendJson(response, 202, { runId, status: "QUEUED", mode, maxResults });
      return true;
    }

    const result = await runHiringSync(db, {
      mode,
      triggeredByOid: actor.oid,
      hoursOld: parsed.data.hoursOld,
      maxResults: parsed.data.maxResults,
      includeExecBatches: parsed.data.includeExecBatches,
      countries: parsed.data.countries,
    });
    void recordAuditEvent(db, {
      actorOid: actor.oid,
      action: "hiring_radar.sync_triggered",
      entityType: "hiring_radar",
      entityId: result.runId,
      details: { mode, saved: result.saved, deduped: result.deduped, estimatedCostUsd: result.estimatedCostUsd },
    });
    sendJson(response, 200, result);
    return true;
  }

  // POST / DELETE /api/hiring-radar/:id/save
  const saveMatch = path.match(/^\/api\/hiring-radar\/([^/]+)\/save$/);
  if (saveMatch) {
    const signalId = saveMatch[1];
    if (!UUID_RE.test(signalId)) throw new ApiError(400, "Invalid hiring signal ID.");
    if (method === "DELETE") {
      await db.query(
        `DELETE FROM hiring_saved_signals
          WHERE signal_id = $2::uuid
            AND (owner_oid = $1 OR visibility = 'team')`,
        [ownerOid, signalId],
      );
      sendJson(response, 200, { saved: false, signalId });
      return true;
    }
    if (method === "POST") {
      const exists = await db.query(
        `SELECT 1 FROM hiring_signals WHERE id = $1::uuid AND deleted_at IS NULL`,
        [signalId],
      );
      if (!exists.rowCount) {
        throw new ApiError(404, "Hiring signal not found.");
      }
      const parsed = saveSignalSchema.safeParse(await readJson(request).catch(() => ({})));
      if (!parsed.success) throw new ApiError(400, "Invalid bookmark payload.");
      const followUp =
        parsed.data.followUpAt && !Number.isNaN(Date.parse(parsed.data.followUpAt))
          ? new Date(parsed.data.followUpAt).toISOString()
          : null;
      await db.query(
        `INSERT INTO hiring_saved_signals (owner_oid, signal_id, note, visibility, follow_up_at)
         VALUES ($1, $2::uuid, $3, $4, $5::timestamptz)
         ON CONFLICT (owner_oid, signal_id) DO UPDATE SET
           note = CASE WHEN EXCLUDED.note <> '' THEN EXCLUDED.note ELSE hiring_saved_signals.note END,
           visibility = EXCLUDED.visibility,
           follow_up_at = COALESCE(EXCLUDED.follow_up_at, hiring_saved_signals.follow_up_at),
           updated_at = NOW()`,
        [ownerOid, signalId, parsed.data.note, parsed.data.visibility, followUp],
      );
      sendJson(response, 200, { saved: true, signalId });
      return true;
    }
  }

  // PATCH /api/hiring-radar/:id/triage
  const triageMatch = path.match(/^\/api\/hiring-radar\/([^/]+)\/triage$/);
  if (method === "PATCH" && triageMatch) {
    const signalId = triageMatch[1];
    if (!UUID_RE.test(signalId)) throw new ApiError(400, "Invalid hiring signal ID.");
    const parsed = triageSchema.safeParse(await readJson(request));
    if (!parsed.success) throw new ApiError(400, "Invalid triage payload.");
    const res = await db.query(
      `UPDATE hiring_signals
          SET triage_status = COALESCE($2, triage_status),
              notes = COALESCE($3, notes),
              updated_at = NOW()
        WHERE id = $1::uuid AND deleted_at IS NULL
        RETURNING id::text, triage_status, notes`,
      [signalId, parsed.data.triageStatus ?? null, parsed.data.notes ?? null],
    );
    if (!res.rowCount) throw new ApiError(404, "Hiring signal not found.");
    sendJson(response, 200, { signal: res.rows[0] });
    return true;
  }

  // GET /api/hiring-radar/:id — Direct single-signal fetch for deep links
  const detailMatch = path.match(/^\/api\/hiring-radar\/([^/]+)$/);
  if (method === "GET" && detailMatch) {
    const signalId = detailMatch[1];
    if (!UUID_RE.test(signalId)) throw new ApiError(400, "Invalid hiring signal ID.");
    const res = await db.query(
      `SELECT hs.id::text, hs.company_id::text, hs.company_name, hs.company_key, hs.signal_kind,
              hs.primary_platform, hs.platforms_seen, hs.canonical_url, hs.direct_apply_url,
              hs.raw_title, hs.matched_role_title, hs.role_family, hs.seniority_tier,
              hs.location_raw, hs.country_code, hs.work_mode, hs.salary_min, hs.salary_max,
              hs.salary_currency, hs.salary_interval, hs.salary_text, hs.job_type, hs.experience_range,
              hs.vacancy_count, left(hs.body_text, 4000) AS body_text, hs.matched_search_term,
              hs.extracted_emails, hs.tech_stack_tags, hs.gtm_fit_angle, hs.relevance_score,
              hs.classification_source, hs.hiring_manager_name, hs.hiring_manager_headline,
              hs.hiring_manager_profile_url, hs.hiring_manager_avatar_url, hs.triage_status, hs.notes,
              hs.posted_at, hs.first_seen_at, hs.last_seen_at,
              hc.industry AS company_industry, hc.employee_range AS company_employees,
              hc.revenue_label AS company_revenue, hc.company_rating, hc.logo_url AS company_logo,
              hc.ats_provider AS company_ats_provider, hc.is_watched AS company_watched,
              (saved.signal_id IS NOT NULL) AS is_saved,
              saved.note AS saved_note, saved.visibility AS saved_visibility, saved.follow_up_at,
              COALESCE(srcs.sources, '[]'::jsonb) AS sources
         FROM hiring_signals hs
         LEFT JOIN hiring_companies hc ON hc.id = hs.company_id
         LEFT JOIN LATERAL (
           SELECT s.signal_id, s.note, s.visibility, s.follow_up_at
             FROM hiring_saved_signals s
            WHERE s.signal_id = hs.id AND (s.owner_oid = $1 OR s.visibility = 'team')
            ORDER BY (s.owner_oid = $1) DESC, s.saved_at DESC
            LIMIT 1
         ) saved ON TRUE
         LEFT JOIN LATERAL (
           SELECT jsonb_agg(
             jsonb_build_object(
               'platform', ss.platform,
               'signalKind', ss.signal_kind,
               'url', ss.canonical_url,
               'discoveredAt', ss.discovered_at
             ) ORDER BY ss.discovered_at DESC
           ) AS sources
             FROM hiring_signal_sources ss
            WHERE ss.signal_id = hs.id
         ) srcs ON TRUE
        WHERE hs.id = $2::uuid AND hs.deleted_at IS NULL
        LIMIT 1`,
      [ownerOid, signalId],
    );
    if (!res.rowCount) throw new ApiError(404, "Hiring signal not found.");
    sendJson(response, 200, { signal: res.rows[0] });
    return true;
  }

  // DELETE /api/hiring-radar/:id
  const deleteMatch = path.match(/^\/api\/hiring-radar\/([^/]+)$/);
  if (method === "DELETE" && deleteMatch) {
    const signalId = deleteMatch[1];
    if (!UUID_RE.test(signalId)) throw new ApiError(400, "Invalid hiring signal ID.");
    assertRole(actor, ["admin", "approver"], "Only Admins or Approvers can remove hiring signals.");
    const res = await db.query(
      `UPDATE hiring_signals SET deleted_at = NOW(), updated_at = NOW() WHERE id = $1::uuid AND deleted_at IS NULL RETURNING id::text`,
      [signalId],
    );
    if (!res.rowCount) throw new ApiError(404, "Hiring signal not found.");
    sendJson(response, 200, { deleted: true, id: signalId });
    return true;
  }

  return false;
}
