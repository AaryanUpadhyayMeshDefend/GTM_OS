import { createHash, randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Pool } from "pg";
import type { PgBoss } from "pg-boss";
import { z } from "zod";
import { ApiError, readJson, sendJson } from "../http/json.js";
import {
  buildDeterministicNoticeKey,
  canonicalizeRfpUrl,
  computeCanonicalUrlHash,
  FitRouteSchema,
  NoticeStageSchema,
  normalizeRfpCountry,
  RfpCountrySchema,
  VerificationTierSchema,
  type DeadlineHistoryEntry,
  type FitRoute,
  type NoticeStage,
  type PortalStatus,
  type RfpCountry,
  type RfpOpportunityRecord,
  type VerificationTier,
} from "../lib/rfp-contracts.js";
import { extractRfpPdfPages, preExtractDeterministicSignals } from "../lib/rfp-pdf.js";
import {
  isValidPdfMagicBytes,
  SsrfBlockedError,
  validatePublicUrlWithDns,
  type DnsLookupFn,
} from "../lib/rfp-ssrf.js";
import {
  buildRfpPdfStorageKey,
  createSignedPdfUploadUrl,
  deleteRfpObject,
  downloadRfpObject,
  isRfpBlobStorageConfigured,
  isStorageKeyOwnedByRfp,
  RFP_MAX_PDF_BYTES,
  saveLocalRfpObject,
} from "../lib/rfp-storage.js";
import {
  assertCanWrite,
  assertRole,
  recordAuditEvent,
  type ActorContext,
} from "../lib/team-rbac.js";
import {
  analyzeAndPersistRfp,
  generateRouteBriefMarkdown,
  runComplianceAudit,
  type RfpLlmExtractorFn,
} from "../services/rfp-graph.js";
import {
  harvestManualUrl,
  probeIndiaGemCppp,
  runCountryHarvest,
  type RawHarvestedOpportunity,
} from "../services/rfp-harvesters.js";
import { seedRfpSources } from "../services/rfp-sources-seed.js";
import {
  buildRfpWorkbookBuffer,
  parseRfpWorkbookBuffer,
  SAMPLE_RFP_FIXTURES,
} from "../services/rfp-xlsx.js";

const LOCAL_INLINE_PDF_MAX_BYTES = 4 * 1024 * 1024; // 4 MiB fallback limit
const MAX_XLSX_IMPORT_JSON_BYTES = 6_000_000;
const MAX_INLINE_PDF_JSON_BYTES = 6_500_000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type RfpRouteDeps = {
  seedSources?: typeof seedRfpSources;
  runHarvest?: typeof runCountryHarvest;
  harvestManual?: typeof harvestManualUrl;
  probeGemCppp?: typeof probeIndiaGemCppp;
  validateUrl?: typeof validatePublicUrlWithDns;
  dnsLookup?: DnsLookupFn;
  fetchFn?: typeof fetch;
  storageFetchFn?: typeof fetch;
  extractPdf?: typeof extractRfpPdfPages;
  analyzeAndPersist?: typeof analyzeAndPersistRfp;
  llmFn?: RfpLlmExtractorFn;
  mockLlm?: boolean;
};

function requirePool(pool: Pool | undefined): Pool {
  if (!pool) {
    throw new ApiError(503, "PostgreSQL is required for RFP Radar.");
  }
  return pool;
}

function resolveActor(ownerOid: string, actor?: ActorContext): ActorContext {
  if (actor) return actor;
  return {
    oid: ownerOid,
    name: ownerOid === "local-preview" ? "Local Preview" : ownerOid,
    email: "",
    department: "GTM / Sales",
    roles: ownerOid === "local-preview" ? ["admin", "approver", "member"] : ["member"],
  };
}

function assertUuid(id: string, label = "RFP opportunity"): string {
  if (!UUID_RE.test(id)) {
    throw new ApiError(400, `Invalid ${label} ID.`);
  }
  return id;
}

async function readOptionalJson(request: IncomingMessage, limit = 64_000): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > limit) {
      throw new ApiError(413, "Request is too large.");
    }
    chunks.push(buffer);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    throw new ApiError(400, "Request body must be valid JSON.");
  }
}

function decodeBase64Payload(raw: string): Buffer {
  const trimmed = raw.trim();
  const commaIdx = trimmed.indexOf(",");
  const b64 = /^data:[^;]+;base64,/i.test(trimmed) && commaIdx >= 0
    ? trimmed.slice(commaIdx + 1)
    : trimmed;
  if (!b64) {
    throw new ApiError(400, "Missing base64 file content.");
  }
  return Buffer.from(b64, "base64");
}

function effectivePortalStatusSql(alias = "o"): string {
  return `CASE
    WHEN ${alias}.portal_status = 'cancelled' THEN 'cancelled'
    WHEN ${alias}.bid_deadline_utc IS NOT NULL AND ${alias}.bid_deadline_utc < NOW() THEN 'deadline_passed'
    ELSE ${alias}.portal_status
  END`;
}

const RFP_SELECT_COLUMNS = `
  o.id::text AS id,
  o.buyer_org,
  o.country,
  o.opportunity_title,
  o.original_title,
  o.stable_notice_id,
  o.normalized_notice_key,
  o.is_internal_key,
  o.issue_date_text,
  o.issue_date_utc,
  o.first_seen_at,
  o.is_late_discovery,
  o.bid_deadline_utc,
  o.bid_deadline_display,
  o.bid_deadline_tz,
  o.deadline_is_verified,
  o.deadline_history,
  o.budget_emd_text,
  o.budget_verified,
  o.verified_status_summary,
  o.last_checked_at,
  ${effectivePortalStatusSql("o")} AS portal_status,
  o.notice_stage,
  o.official_source_url,
  o.canonical_url_hash,
  o.aggregator_url,
  o.verification_tier,
  o.verification_flag_notes,
  o.requirements_verified,
  o.requirement_clauses_json,
  o.raw_language,
  o.stated_tech_incumbent,
  o.tech_tags,
  o.incumbent_name,
  o.estate_summary,
  o.buyer_team,
  o.contacts_json,
  o.contacts_display,
  o.meshdefend_fit_analysis,
  o.fit_route,
  o.fit_score,
  o.technical_eligibility_risks,
  o.eligibility_flags,
  o.outreach_rationale,
  o.procurement_route,
  o.submission_channel_json,
  o.duplicate_candidate_of::text AS duplicate_candidate_of,
  o.is_bookmarked,
  o.archived_at,
  o.campaign_collection_id::text AS campaign_collection_id,
  COALESCE(o.version, 1) AS version,
  o.notes,
  o.raw_import_row,
  o.created_at,
  o.updated_at
`;

function computeEffectivePortalStatusJs(row: {
  portal_status: PortalStatus;
  bid_deadline_utc: Date | string | null;
}): PortalStatus {
  if (row.portal_status === "cancelled") return "cancelled";
  if (row.bid_deadline_utc) {
    const ms = new Date(row.bid_deadline_utc).getTime();
    if (Number.isFinite(ms) && ms < Date.now()) return "deadline_passed";
  }
  return row.portal_status;
}

function buildListFilters(url: URL, opts?: { defaultLimit?: number; maxLimit?: number }) {
  const countryRaw = (url.searchParams.get("country") ?? "all").trim();
  const country = countryRaw.toLowerCase() === "all" ? "ALL" : normalizeRfpCountry(countryRaw);
  if (countryRaw.toLowerCase() !== "all" && !country) {
    throw new ApiError(400, "Invalid country filter. Expected US, IN, ID, or all.");
  }

  const stageRaw = (url.searchParams.get("stage") ?? "all").trim();
  const stageUpper = stageRaw.toUpperCase();
  if (stageRaw.toLowerCase() !== "all" && !NoticeStageSchema.safeParse(stageUpper).success) {
    throw new ApiError(400, "Invalid stage filter. Expected ACTIVE_TENDER, RFI, PLAN_RUP, or all.");
  }

  const tierRaw = (url.searchParams.get("tier") ?? "all").trim();
  const tierUpper = tierRaw.toUpperCase();
  if (tierRaw.toLowerCase() !== "all" && !VerificationTierSchema.safeParse(tierUpper).success) {
    throw new ApiError(400, "Invalid tier filter.");
  }

  const routeRaw = (url.searchParams.get("route") ?? "all").trim();
  const routeUpper = routeRaw.toUpperCase();
  if (routeRaw.toLowerCase() !== "all" && !FitRouteSchema.safeParse(routeUpper).success) {
    throw new ApiError(400, "Invalid route filter.");
  }

  const tech = (url.searchParams.get("tech") ?? "").trim();
  const q = (url.searchParams.get("q") ?? "").trim();
  const hideExpired = ["true", "1", "yes"].includes((url.searchParams.get("hideExpired") ?? "").trim().toLowerCase());
  const hideNoFit = ["true", "1", "yes"].includes((url.searchParams.get("hideNoFit") ?? "").trim().toLowerCase());
  const bookmarked = ["true", "1", "yes"].includes((url.searchParams.get("bookmarked") ?? "").trim().toLowerCase());
  const archivedParam = (url.searchParams.get("archived") ?? "false").trim().toLowerCase();

  const maxLimit = opts?.maxLimit ?? 500;
  const defaultLimit = opts?.defaultLimit ?? 100;
  const limitRaw = Number.parseInt(url.searchParams.get("limit") ?? String(defaultLimit), 10);
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), maxLimit) : defaultLimit;
  const offsetRaw = Number.parseInt(url.searchParams.get("offset") ?? "0", 10);
  const offset = Number.isFinite(offsetRaw) && offsetRaw > 0 ? Math.min(offsetRaw, 50_000) : 0;

  const params: unknown[] = [];
  const conditions: string[] = [];

  if (archivedParam === "true" || archivedParam === "1") {
    conditions.push(`o.archived_at IS NOT NULL`);
  } else if (archivedParam !== "all") {
    conditions.push(`o.archived_at IS NULL`);
  }

  if (country && country !== "ALL") {
    params.push(country);
    conditions.push(`o.country = $${params.length}`);
  }
  if (stageRaw.toLowerCase() !== "all") {
    params.push(stageUpper);
    conditions.push(`o.notice_stage = $${params.length}`);
  }
  if (tierRaw.toLowerCase() !== "all") {
    params.push(tierUpper);
    conditions.push(`o.verification_tier = $${params.length}`);
  }
  if (routeRaw.toLowerCase() !== "all") {
    params.push(routeUpper);
    conditions.push(`o.fit_route = $${params.length}`);
  }
  if (tech && tech.toLowerCase() !== "all") {
    params.push(tech);
    conditions.push(`EXISTS (SELECT 1 FROM unnest(o.tech_tags) t WHERE lower(t) = lower($${params.length}))`);
  }
  if (hideExpired) {
    conditions.push(
      `(o.bid_deadline_utc IS NULL OR o.bid_deadline_utc >= NOW()) AND o.portal_status NOT IN ('deadline_passed', 'cancelled')`,
    );
  }
  if (hideNoFit) {
    conditions.push(`o.fit_route <> 'ARCHIVED_NO_FIT'`);
  }
  if (bookmarked) {
    conditions.push(`o.is_bookmarked = true`);
  }
  if (q) {
    params.push(q);
    const idx = params.length;
    conditions.push(
      `(o.buyer_org ILIKE '%' || $${idx} || '%' OR o.opportunity_title ILIKE '%' || $${idx} || '%' OR o.original_title ILIKE '%' || $${idx} || '%' OR o.stable_notice_id ILIKE '%' || $${idx} || '%' OR o.requirements_verified ILIKE '%' || $${idx} || '%' OR o.stated_tech_incumbent ILIKE '%' || $${idx} || '%' OR o.meshdefend_fit_analysis ILIKE '%' || $${idx} || '%' OR EXISTS (SELECT 1 FROM unnest(o.tech_tags) t WHERE t ILIKE '%' || $${idx} || '%'))`,
    );
  }

  if (conditions.length === 0) conditions.push("TRUE");
  return { conditions, params, limit, offset };
}

export function mapRawHarvestedToAnalyzeInput(item: RawHarvestedOpportunity, ownerOid: string, mockLlm?: boolean) {
  const rawPayload = item.rawPayload ?? {};
  const aggregatorUrl =
    typeof rawPayload.aggregatorUrl === "string" && rawPayload.aggregatorUrl.trim()
      ? rawPayload.aggregatorUrl.trim()
      : undefined;
  const docSha256 =
    typeof rawPayload.docSha256 === "string" && rawPayload.docSha256.trim()
      ? rawPayload.docSha256.trim()
      : undefined;
  const buyerDomain =
    typeof rawPayload.buyerDomain === "string" && rawPayload.buyerDomain.trim()
      ? rawPayload.buyerDomain.trim()
      : undefined;
  return {
    ownerOid,
    sourceUrl: item.sourceUrl,
    aggregatorUrl,
    sourceName: item.sourceName,
    sourceKind: item.sourceType,
    httpStatus: item.portalStatus === "verified" ? 200 : null,
    docSha256,
    buyerDomain,
    portalProbeStatus: item.portalStatus,
    rawTier: item.verificationTier,
    country: item.country,
    noticeStage: item.recordKind,
    stableNoticeId: item.externalNoticeId ?? undefined,
    buyerOrg: item.buyerOrg ?? undefined,
    opportunityTitle: item.title,
    rawText: `${item.title}\n${item.buyerOrg ? `Agency: ${item.buyerOrg}\n` : ""}${item.summary}`,
    deadlineRaw: item.deadlineRaw,
    deadlineUtc: item.deadlineAt,
    budgetText: item.budgetRaw ?? (item.budgetAmount !== null ? `${item.budgetCurrency ?? ""} ${item.budgetAmount}` : undefined),
    budgetVerifiedHint: item.budgetVerified,
    contactEmails: item.contactEmails,
    mockLlm,
  };
}

async function upsertImportedWorkbookRows(
  db: Pool,
  rows: ReturnType<typeof parseRfpWorkbookBuffer>,
  now = new Date(),
): Promise<{ importedCount: number; updatedCount: number; opportunities: RfpOpportunityRecord[] }> {
  let importedCount = 0;
  let updatedCount = 0;
  const opportunities: RfpOpportunityRecord[] = [];

  for (const row of rows) {
    const corpusText = [
      row.buyer_org,
      row.opportunity_title,
      row.original_title,
      row.requirements_verified,
      row.stated_tech_incumbent,
      row.contacts_display,
      row.buyer_team,
      row.technical_eligibility_risks,
    ]
      .filter(Boolean)
      .join("\n");

    const audited = runComplianceAudit({
      rawText: corpusText,
      contacts: row.contacts_json,
      buyerTeam: row.buyer_team,
      outreachRationale: row.outreach_rationale,
      procurementRoute: row.procurement_route,
      meshdefendFitAnalysis: row.meshdefend_fit_analysis,
      submissionChannel: row.submission_channel_json,
      officialSourceUrl: row.official_source_url,
      aggregatorUrl: row.aggregator_url,
      portalStatus: row.portal_status,
      bidDeadlineUtc: row.bid_deadline_utc,
      firstSeenAt: row.first_seen_at,
      isLateDiscoveryHint: row.is_late_discovery,
      now,
    });

    const noticeKey = buildDeterministicNoticeKey({
      country: row.country,
      stableNoticeId: row.stable_notice_id,
      buyerOrg: row.buyer_org,
      opportunityTitle: row.opportunity_title,
      deadlineUtc: row.bid_deadline_utc,
    });

    const rowId = row.id && UUID_RE.test(row.id) ? row.id : randomUUID();
    const res = await db.query<RfpOpportunityRecord & { _inserted?: boolean }>(
      `INSERT INTO rfp_opportunities (
         id, buyer_org, country, opportunity_title, original_title,
         stable_notice_id, normalized_notice_key, is_internal_key,
         issue_date_text, issue_date_utc, first_seen_at, is_late_discovery,
         bid_deadline_utc, bid_deadline_display, bid_deadline_tz,
         deadline_is_verified, deadline_history,
         budget_emd_text, budget_verified, verified_status_summary,
         last_checked_at, portal_status, notice_stage,
         official_source_url, canonical_url_hash, aggregator_url,
         verification_tier, verification_flag_notes,
         requirements_verified, requirement_clauses_json, raw_language,
         stated_tech_incumbent, tech_tags, incumbent_name, estate_summary,
         buyer_team, contacts_json, contacts_display,
         meshdefend_fit_analysis, fit_route, fit_score,
         technical_eligibility_risks, eligibility_flags,
         outreach_rationale, procurement_route, submission_channel_json,
         raw_import_row
       )
       VALUES (
         $1::uuid, $2, $3, $4, $5,
         $6, $7, $8,
         $9, $10::timestamptz, $11::timestamptz, $12,
         $13::timestamptz, $14, $15,
         $16, $17::jsonb,
         $18, $19, $20,
         NOW(), $21, $22,
         $23, $24, $25,
         $26, $27,
         $28, $29::jsonb, $30,
         $31, $32::text[], $33, $34,
         $35, $36::jsonb, $37,
         $38, $39, $40,
         $41, $42::text[],
         $43, $44, $45::jsonb,
         $46::jsonb
       )
       ON CONFLICT (normalized_notice_key) DO UPDATE
         SET buyer_org = EXCLUDED.buyer_org,
             opportunity_title = EXCLUDED.opportunity_title,
             original_title = EXCLUDED.original_title,
             issue_date_text = EXCLUDED.issue_date_text,
             issue_date_utc = COALESCE(EXCLUDED.issue_date_utc, rfp_opportunities.issue_date_utc),
             is_late_discovery = EXCLUDED.is_late_discovery,
             bid_deadline_utc = COALESCE(EXCLUDED.bid_deadline_utc, rfp_opportunities.bid_deadline_utc),
             bid_deadline_display = EXCLUDED.bid_deadline_display,
             bid_deadline_tz = EXCLUDED.bid_deadline_tz,
             deadline_is_verified = EXCLUDED.deadline_is_verified,
             budget_emd_text = EXCLUDED.budget_emd_text,
             budget_verified = EXCLUDED.budget_verified,
             verified_status_summary = EXCLUDED.verified_status_summary,
             last_checked_at = NOW(),
             portal_status = EXCLUDED.portal_status,
             notice_stage = EXCLUDED.notice_stage,
             official_source_url = EXCLUDED.official_source_url,
             canonical_url_hash = EXCLUDED.canonical_url_hash,
             aggregator_url = EXCLUDED.aggregator_url,
             verification_tier = EXCLUDED.verification_tier,
             verification_flag_notes = EXCLUDED.verification_flag_notes,
             requirements_verified = EXCLUDED.requirements_verified,
             raw_language = EXCLUDED.raw_language,
             stated_tech_incumbent = EXCLUDED.stated_tech_incumbent,
             tech_tags = EXCLUDED.tech_tags,
             incumbent_name = EXCLUDED.incumbent_name,
             buyer_team = EXCLUDED.buyer_team,
             contacts_json = EXCLUDED.contacts_json,
             contacts_display = EXCLUDED.contacts_display,
             meshdefend_fit_analysis = EXCLUDED.meshdefend_fit_analysis,
             fit_route = EXCLUDED.fit_route,
             fit_score = EXCLUDED.fit_score,
             technical_eligibility_risks = EXCLUDED.technical_eligibility_risks,
             eligibility_flags = EXCLUDED.eligibility_flags,
             outreach_rationale = EXCLUDED.outreach_rationale,
             procurement_route = EXCLUDED.procurement_route,
             submission_channel_json = EXCLUDED.submission_channel_json,
             raw_import_row = COALESCE(EXCLUDED.raw_import_row, rfp_opportunities.raw_import_row),
             version = rfp_opportunities.version + 1,
             updated_at = NOW()
       RETURNING *, (xmax = 0) AS _inserted`,
      [
        rowId,
        row.buyer_org,
        row.country,
        row.opportunity_title,
        row.original_title,
        noticeKey.stableNoticeId,
        noticeKey.normalizedNoticeKey,
        noticeKey.isInternalKey,
        row.issue_date_text,
        row.issue_date_utc ? new Date(row.issue_date_utc).toISOString() : null,
        row.first_seen_at ? new Date(row.first_seen_at).toISOString() : now.toISOString(),
        audited.is_late_discovery,
        row.bid_deadline_utc ? new Date(row.bid_deadline_utc).toISOString() : null,
        row.bid_deadline_display,
        row.bid_deadline_tz,
        row.deadline_is_verified,
        JSON.stringify(row.deadline_history ?? []),
        row.budget_emd_text,
        row.budget_verified,
        row.verified_status_summary,
        audited.portal_status,
        row.notice_stage,
        row.official_source_url,
        computeCanonicalUrlHash(row.official_source_url, row.aggregator_url),
        row.aggregator_url,
        row.verification_tier,
        row.verification_flag_notes,
        row.requirements_verified,
        JSON.stringify(row.requirement_clauses_json ?? []),
        row.raw_language,
        row.stated_tech_incumbent,
        row.tech_tags,
        row.incumbent_name,
        row.estate_summary,
        row.buyer_team,
        JSON.stringify(audited.contacts_json),
        audited.contacts_display,
        audited.meshdefend_fit_analysis,
        row.fit_route,
        row.fit_score,
        row.technical_eligibility_risks,
        row.eligibility_flags,
        audited.outreach_rationale,
        audited.procurement_route,
        JSON.stringify(audited.submission_channel_json),
        row.raw_import_row ? JSON.stringify(row.raw_import_row) : null,
      ],
    );

    const saved = res.rows[0];
    if (saved) {
      if (saved._inserted) importedCount += 1;
      else updatedCount += 1;
      const { _inserted, ...clean } = saved;
      opportunities.push(clean as RfpOpportunityRecord);
    }
  }

  return { importedCount, updatedCount, opportunities };
}

export async function handleRfpRoutes(input: {
  request: IncomingMessage;
  response: ServerResponse;
  url: URL;
  ownerOid: string;
  actor?: ActorContext;
  pool: Pool | undefined;
  boss?: PgBoss;
  deps?: RfpRouteDeps;
}): Promise<boolean> {
  const { request, response, url, ownerOid, pool, boss, deps } = input;
  const path = url.pathname.replace(/\/+$/, "") || "/";
  if (path !== "/api/rfps" && !path.startsWith("/api/rfps/")) {
    return false;
  }

  const method = (request.method ?? "GET").toUpperCase();
  const actor = resolveActor(ownerOid, input.actor);
  const seedSourcesFn = deps?.seedSources ?? seedRfpSources;
  const runHarvestFn = deps?.runHarvest ?? runCountryHarvest;
  const harvestManualFn = deps?.harvestManual ?? harvestManualUrl;
  const probeGemCpppFn = deps?.probeGemCppp ?? probeIndiaGemCppp;
  const validateUrlFn = deps?.validateUrl ?? validatePublicUrlWithDns;
  const extractPdfFn = deps?.extractPdf ?? extractRfpPdfPages;
  const analyzeAndPersistFn = deps?.analyzeAndPersist ?? analyzeAndPersistRfp;

  // 1. GET /api/rfps — List filtered opportunities + KPI summary with dynamic SQL expiration
  if (method === "GET" && path === "/api/rfps") {
    const db = requirePool(pool);
    await seedSourcesFn(db).catch(() => {});

    const { conditions, params, limit, offset } = buildListFilters(url, { defaultLimit: 100, maxLimit: 500 });
    params.push(limit, offset);
    const limitIdx = params.length - 1;
    const offsetIdx = params.length;

    const [listRes, kpiRes] = await Promise.all([
      db.query<RfpOpportunityRecord & { _total_count?: number }>(
        `SELECT ${RFP_SELECT_COLUMNS}, count(*) OVER()::int AS _total_count
           FROM rfp_opportunities o
          WHERE ${conditions.join(" AND ")}
          ORDER BY
            CASE WHEN ${effectivePortalStatusSql("o")} = 'deadline_passed' OR o.portal_status = 'cancelled' THEN 1 ELSE 0 END ASC,
            o.fit_score DESC,
            o.bid_deadline_utc ASC NULLS LAST,
            o.updated_at DESC
          LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
        params,
      ),
      db.query<{
        active_open: number;
        closing_soon_7d: number;
        late_discovery_closing_soon: number;
        primary_verified: number;
        partner_and_high_fit: number;
      }>(
        `SELECT
           count(*) FILTER (
             WHERE o.archived_at IS NULL
               AND ${effectivePortalStatusSql("o")} NOT IN ('deadline_passed', 'cancelled')
               AND o.fit_route <> 'ARCHIVED_NO_FIT'
           )::int AS active_open,
           count(*) FILTER (
             WHERE o.archived_at IS NULL
               AND o.portal_status <> 'cancelled'
               AND o.bid_deadline_utc >= NOW()
               AND o.bid_deadline_utc <= NOW() + INTERVAL '7 days'
           )::int AS closing_soon_7d,
           count(*) FILTER (
             WHERE o.archived_at IS NULL
               AND o.portal_status <> 'cancelled'
               AND o.is_late_discovery = true
               AND o.bid_deadline_utc >= NOW()
               AND o.bid_deadline_utc <= NOW() + INTERVAL '10 days'
           )::int AS late_discovery_closing_soon,
           count(*) FILTER (
             WHERE o.archived_at IS NULL
               AND o.verification_tier = 'PRIMARY_VERIFIED'
               AND ${effectivePortalStatusSql("o")} <> 'deadline_passed'
           )::int AS primary_verified,
           count(*) FILTER (
             WHERE o.archived_at IS NULL
               AND o.fit_route IN ('MSP_PARTNER_COSELL', 'DIRECT_BID')
               AND o.fit_score >= 70
               AND ${effectivePortalStatusSql("o")} NOT IN ('deadline_passed', 'cancelled')
           )::int AS partner_and_high_fit
         FROM rfp_opportunities o`,
      ),
    ]);

    const totalCount = Number(listRes.rows[0]?._total_count ?? listRes.rows.length);
    const opportunities = listRes.rows.map(({ _total_count, ...row }) => row);
    const kpiRow = kpiRes.rows[0];

    sendJson(response, 200, {
      opportunities,
      totalCount,
      kpis: {
        activeOpen: Number(kpiRow?.active_open ?? 0),
        closingSoon7d: Number(kpiRow?.closing_soon_7d ?? 0),
        lateDiscoveryClosingSoon: Number(kpiRow?.late_discovery_closing_soon ?? 0),
        primaryVerified: Number(kpiRow?.primary_verified ?? 0),
        partnerAndHighFit: Number(kpiRow?.partner_and_high_fit ?? 0),
      },
    });
    return true;
  }

  // 2. GET /api/rfps/sources — List RFP sources registry
  if (method === "GET" && path === "/api/rfps/sources") {
    const db = requirePool(pool);
    await seedSourcesFn(db).catch(() => {});
    const res = await db.query(
      `SELECT id, name, source_type, record_kind, country, url, portal_domain,
              tier, lang, seed_version, user_overridden, is_active, is_custom,
              fail_count, consecutive_zero_runs, last_ok_at, last_item_at, last_error,
              config_json, created_at, updated_at
         FROM rfp_sources_registry
        ORDER BY country ASC, tier ASC, name ASC`,
    );
    sendJson(response, 200, { sources: res.rows });
    return true;
  }

  // 3. POST /api/rfps/sources — Add SSRF-guarded custom RFP source
  if (method === "POST" && path === "/api/rfps/sources") {
    assertCanWrite(actor);
    const db = requirePool(pool);
    const body = await readJson(request, 64_000);
    const parsed = z
      .object({
        name: z.string().trim().min(1).max(160),
        country: z.enum(["US", "IN", "ID", "GLOBAL"]).default("US"),
        source_type: z.string().trim().min(1).max(60).default("custom_url"),
        record_kind: NoticeStageSchema.default("ACTIVE_TENDER"),
        url: z.string().trim().min(1).max(2048),
        lang: z.string().trim().min(1).max(8).default("en"),
        tier: z.number().int().min(1).max(3).default(2),
      })
      .strict()
      .safeParse(body);

    if (!parsed.success) {
      throw new ApiError(400, parsed.error.issues[0]?.message || "Invalid RFP source payload.");
    }

    let validatedUrl: URL;
    try {
      validatedUrl = await validateUrlFn(parsed.data.url, deps?.dnsLookup);
    } catch (err) {
      throw new ApiError(400, err instanceof Error ? err.message : "Blocked or invalid source URL.");
    }

    const id = randomUUID();
    try {
      const ins = await db.query(
        `INSERT INTO rfp_sources_registry (
           id, name, source_type, record_kind, country, url, portal_domain,
           tier, lang, seed_version, user_overridden, is_active, is_custom
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 1, false, true, true)
         RETURNING *`,
        [
          id,
          parsed.data.name,
          parsed.data.source_type,
          parsed.data.record_kind,
          parsed.data.country,
          validatedUrl.toString(),
          validatedUrl.hostname.toLowerCase(),
          parsed.data.tier,
          parsed.data.lang,
        ],
      );

      await recordAuditEvent(db, {
        actorOid: actor.oid,
        action: "rfp_source.created",
        entityType: "rfp_source",
        entityId: id,
        details: { name: parsed.data.name, country: parsed.data.country, url: validatedUrl.toString() },
      });

      sendJson(response, 201, { source: ins.rows[0] });
      return true;
    } catch (err: any) {
      if (err?.code === "23505") {
        throw new ApiError(409, `An RFP source named "${parsed.data.name}" already exists.`);
      }
      throw err;
    }
  }

  // 4. PATCH /api/rfps/sources/:id — Toggle/update source (marks user_overridden = true)
  const sourceMatch = path.match(/^\/api\/rfps\/sources\/([^/]+)$/);
  if (method === "PATCH" && sourceMatch) {
    assertCanWrite(actor);
    const db = requirePool(pool);
    const sourceId = decodeURIComponent(sourceMatch[1]);
    const body = await readJson(request, 64_000);
    const parsed = z
      .object({
        name: z.string().trim().min(1).max(160).optional(),
        is_active: z.boolean().optional(),
        url: z.string().trim().min(1).max(2048).optional(),
        country: z.enum(["US", "IN", "ID", "GLOBAL"]).optional(),
        record_kind: NoticeStageSchema.optional(),
        tier: z.number().int().min(1).max(3).optional(),
      })
      .strict()
      .safeParse(body);

    if (!parsed.success) {
      throw new ApiError(400, parsed.error.issues[0]?.message || "Invalid source update payload.");
    }

    const updates: string[] = [`user_overridden = true`, `updated_at = NOW()`];
    const params: unknown[] = [sourceId];

    if (parsed.data.name !== undefined) {
      params.push(parsed.data.name);
      updates.push(`name = $${params.length}`);
    }
    if (parsed.data.is_active !== undefined) {
      params.push(parsed.data.is_active);
      updates.push(`is_active = $${params.length}`);
      if (parsed.data.is_active) {
        updates.push(`fail_count = 0, last_error = NULL`);
      }
    }
    if (parsed.data.url !== undefined) {
      let validated: URL;
      try {
        validated = await validateUrlFn(parsed.data.url, deps?.dnsLookup);
      } catch (err) {
        throw new ApiError(400, err instanceof Error ? err.message : "Blocked or invalid source URL.");
      }
      params.push(validated.toString());
      updates.push(`url = $${params.length}`);
      params.push(validated.hostname.toLowerCase());
      updates.push(`portal_domain = $${params.length}`);
    }
    if (parsed.data.country !== undefined) {
      params.push(parsed.data.country);
      updates.push(`country = $${params.length}`);
    }
    if (parsed.data.record_kind !== undefined) {
      params.push(parsed.data.record_kind);
      updates.push(`record_kind = $${params.length}`);
    }
    if (parsed.data.tier !== undefined) {
      params.push(parsed.data.tier);
      updates.push(`tier = $${params.length}`);
    }

    const res = await db.query(
      `UPDATE rfp_sources_registry
          SET ${updates.join(", ")}
        WHERE id = $1
        RETURNING *`,
      params,
    );
    if (!res.rowCount) {
      throw new ApiError(404, "RFP source not found.");
    }

    await recordAuditEvent(db, {
      actorOid: actor.oid,
      action: "rfp_source.updated",
      entityType: "rfp_source",
      entityId: sourceId,
      details: { user_overridden: true, fields: Object.keys(parsed.data) },
    });

    sendJson(response, 200, { source: res.rows[0] });
    return true;
  }

  // 5. DELETE /api/rfps/sources/:id — Admin/Approver only
  if (method === "DELETE" && sourceMatch) {
    assertCanWrite(actor);
    assertRole(actor, ["admin", "approver"], "Only Admins or Approvers can delete RFP sources.");
    const db = requirePool(pool);
    const sourceId = decodeURIComponent(sourceMatch[1]);

    const del = await db.query(`DELETE FROM rfp_sources_registry WHERE id = $1 RETURNING id, name`, [sourceId]);
    if (!del.rowCount) {
      throw new ApiError(404, "RFP source not found.");
    }

    await recordAuditEvent(db, {
      actorOid: actor.oid,
      action: "rfp_source.deleted",
      entityType: "rfp_source",
      entityId: sourceId,
      details: { name: del.rows[0]?.name },
    });

    sendJson(response, 200, { deleted: true, id: sourceId });
    return true;
  }

  // 6. POST /api/rfps/harvest — Enqueue rfp.harvest.* or run bounded synchronous harvest
  if (method === "POST" && path === "/api/rfps/harvest") {
    assertCanWrite(actor);
    const db = requirePool(pool);
    const body = await readOptionalJson(request, 64_000);
    const parsed = z
      .object({
        country: z.enum(["US", "IN", "ID", "ALL"]).default("ALL"),
        sourceIds: z.array(z.string().min(1)).max(30).optional(),
        async: z.boolean().optional().default(false),
        maxItems: z.number().int().min(1).max(40).optional().default(20),
        mockLlm: z.boolean().optional(),
      })
      .strict()
      .safeParse(body);

    if (!parsed.success) {
      throw new ApiError(400, parsed.error.issues[0]?.message || "Invalid harvest parameters.");
    }

    const countries: RfpCountry[] =
      parsed.data.country === "ALL" ? ["US", "IN", "ID"] : [parsed.data.country];

    if (boss && parsed.data.async) {
      const queueName = `rfp.harvest.${parsed.data.country.toLowerCase()}`;
      const jobId = await boss.send(queueName, {
        country: parsed.data.country,
        sourceIds: parsed.data.sourceIds ?? null,
        triggeredByOid: actor.oid,
      });
      await recordAuditEvent(db, {
        actorOid: actor.oid,
        action: "rfp.harvest_enqueued",
        entityType: "rfp_pipeline",
        entityId: queueName,
        details: { country: parsed.data.country, jobId },
      });
      sendJson(response, 202, { ok: true, queued: true, queue: queueName, jobId });
      return true;
    }

    const perCountry: RawHarvestedOpportunity[][] = [];
    for (const c of countries) {
      const items = await runHarvestFn(db, c, {
        sourceIds: parsed.data.sourceIds,
        fetchFn: deps?.fetchFn,
        dnsLookup: deps?.dnsLookup,
      });
      perCountry.push(items);
    }

    // Interleave round-robin across countries so ALL (US + IN + ID) never starve India/Indonesia!
    const harvestedAll = perCountry.flat();
    const bounded: RawHarvestedOpportunity[] = [];
    const maxLen = Math.max(0, ...perCountry.map((arr) => arr.length));
    for (let i = 0; i < maxLen && bounded.length < parsed.data.maxItems; i++) {
      for (const arr of perCountry) {
        if (i < arr.length && bounded.length < parsed.data.maxItems) {
          bounded.push(arr[i]);
        }
      }
    }
    let insertedCount = 0;
    let updatedCount = 0;
    const opportunities: RfpOpportunityRecord[] = [];

    for (const rawItem of bounded) {
      const res = await analyzeAndPersistFn(
        db,
        mapRawHarvestedToAnalyzeInput(rawItem, actor.oid, parsed.data.mockLlm ?? deps?.mockLlm),
        { llmFn: deps?.llmFn },
      );
      if (res.created) insertedCount += 1;
      else updatedCount += 1;
      opportunities.push(res.opportunity);
    }

    await recordAuditEvent(db, {
      actorOid: actor.oid,
      action: "rfp.harvest_completed",
      entityType: "rfp_pipeline",
      entityId: parsed.data.country,
      details: {
        fetchedCount: harvestedAll.length,
        processedCount: bounded.length,
        insertedCount,
        updatedCount,
      },
    });

    sendJson(response, 200, {
      ok: true,
      fetchedCount: harvestedAll.length,
      processedCount: bounded.length,
      insertedCount,
      updatedCount,
      opportunities,
    });
    return true;
  }

  // 7. POST /api/rfps/track-url — SSRF-safe manual URL fetch + 4-node graph
  if (method === "POST" && path === "/api/rfps/track-url") {
    assertCanWrite(actor);
    const db = requirePool(pool);
    const body = await readJson(request, 64_000);
    const parsed = z
      .object({
        url: z.string().trim().min(1).max(2048),
        country: RfpCountrySchema.optional(),
        noticeStage: NoticeStageSchema.optional(),
        mockLlm: z.boolean().optional(),
      })
      .strict()
      .safeParse(body);

    if (!parsed.success) {
      throw new ApiError(400, parsed.error.issues[0]?.message || "Invalid track-url payload.");
    }

    try {
      await validateUrlFn(parsed.data.url, deps?.dnsLookup);
    } catch (err) {
      throw new ApiError(400, err instanceof Error ? err.message : "Blocked or invalid URL.");
    }

    let harvested;
    try {
      harvested = await harvestManualFn(parsed.data.url, {
        country: parsed.data.country,
        recordKind: parsed.data.noticeStage === "PLAN_RUP" ? "PLAN_RUP" : "ACTIVE_TENDER",
        fetchFn: deps?.fetchFn,
        dnsLookup: deps?.dnsLookup,
      });
    } catch (err) {
      if (err instanceof SsrfBlockedError) {
        throw new ApiError(400, err.message);
      }
      throw new ApiError(400, err instanceof Error ? err.message : "Could not fetch manual RFP URL.");
    }

    const pdfSha256 = harvested.extractedPdf
      ? createHash("sha256").update(harvested.extractedPdf.fullText || harvested.sourceUrl).digest("hex")
      : "";

    const result = await analyzeAndPersistFn(
      db,
      {
        ownerOid: actor.oid,
        sourceUrl: harvested.sourceUrl,
        sourceName: harvested.sourceName,
        sourceKind: harvested.extractedPdf ? "manual_pdf_url" : "manual_url",
        httpStatus: 200,
        docSha256: pdfSha256,
        portalProbeStatus: harvested.portalStatus,
        rawTier: harvested.verificationTier,
        country: parsed.data.country ?? harvested.country,
        noticeStage: parsed.data.noticeStage ?? harvested.recordKind,
        stableNoticeId: harvested.externalNoticeId ?? undefined,
        buyerOrg: harvested.buyerOrg ?? undefined,
        opportunityTitle: harvested.title,
        rawText: harvested.extractedPdf?.fullText || `${harvested.title}\n${harvested.summary}`,
        pages: harvested.extractedPdf?.extractedPages,
        extractedPdf: harvested.extractedPdf,
        signals: harvested.signals,
        deadlineRaw: harvested.deadlineRaw,
        deadlineUtc: harvested.deadlineAt,
        budgetText: harvested.budgetRaw ?? undefined,
        budgetVerifiedHint: harvested.budgetVerified,
        contactEmails: harvested.contactEmails,
        mockLlm: parsed.data.mockLlm ?? deps?.mockLlm,
      },
      { llmFn: deps?.llmFn },
    );

    await recordAuditEvent(db, {
      actorOid: actor.oid,
      action: "rfp.track_url",
      entityType: "rfp_opportunity",
      entityId: result.opportunity.id,
      details: {
        url: harvested.sourceUrl,
        verificationTier: result.opportunity.verification_tier,
        created: result.created,
      },
    });

    sendJson(response, result.created ? 201 : 200, {
      ok: true,
      created: result.created,
      opportunity: result.opportunity,
      sourceId: result.sourceId,
    });
    return true;
  }

  // 8. POST /api/rfps/import.xlsx — Import workbook or sample fixtures
  if (method === "POST" && path === "/api/rfps/import.xlsx") {
    assertCanWrite(actor);
    const db = requirePool(pool);
    const body = await readJson(request, MAX_XLSX_IMPORT_JSON_BYTES);
    const parsed = z
      .object({
        filename: z.string().trim().max(240).optional(),
        contentBase64: z.string().optional(),
        loadSampleFixtures: z.boolean().optional().default(false),
        fallbackCountry: RfpCountrySchema.optional(),
      })
      .strict()
      .safeParse(body);

    if (!parsed.success) {
      throw new ApiError(400, parsed.error.issues[0]?.message || "Invalid import.xlsx payload.");
    }

    const rows = parsed.data.loadSampleFixtures
      ? SAMPLE_RFP_FIXTURES
      : (() => {
          if (!parsed.data.contentBase64) {
            throw new ApiError(400, "Provide contentBase64 or set loadSampleFixtures=true.");
          }
          const buf = decodeBase64Payload(parsed.data.contentBase64);
          return parseRfpWorkbookBuffer(buf, { fallbackCountry: parsed.data.fallbackCountry });
        })();

    if (rows.length === 0) {
      throw new ApiError(400, "No valid RFP rows found in workbook.");
    }

    const outcome = await upsertImportedWorkbookRows(db, rows);

    await recordAuditEvent(db, {
      actorOid: actor.oid,
      action: "rfp.imported",
      entityType: "rfp_opportunity",
      entityId: parsed.data.loadSampleFixtures ? "sample-fixtures" : parsed.data.filename || "workbook.xlsx",
      details: {
        importedCount: outcome.importedCount,
        updatedCount: outcome.updatedCount,
        totalRows: outcome.opportunities.length,
      },
    });

    sendJson(response, 200, {
      ok: true,
      importedCount: outcome.importedCount,
      updatedCount: outcome.updatedCount,
      opportunities: outcome.opportunities,
    });
    return true;
  }

  // 9. GET /api/rfps/export.xlsx — Export 19-column sanitized Excel workbook
  if (method === "GET" && path === "/api/rfps/export.xlsx") {
    const db = requirePool(pool);
    const { conditions, params, limit } = buildListFilters(url, { defaultLimit: 5000, maxLimit: 5000 });
    params.push(limit);

    const res = await db.query<RfpOpportunityRecord>(
      `SELECT ${RFP_SELECT_COLUMNS}
         FROM rfp_opportunities o
        WHERE ${conditions.join(" AND ")}
        ORDER BY o.fit_score DESC, o.bid_deadline_utc ASC NULLS LAST, o.updated_at DESC
        LIMIT $${params.length}`,
      params,
    );

    const buf = buildRfpWorkbookBuffer(res.rows);
    const dateStamp = new Date().toISOString().slice(0, 10);
    response.writeHead(200, {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="meshdefend-rfp-radar-${dateStamp}.xlsx"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    response.end(buf);
    return true;
  }

  // 10. Sub-routes under /api/rfps/:id/*
  const subRouteMatch = path.match(/^\/api\/rfps\/([^/]+)\/(upload-url|upload-pdf|reverify|draft-brief)$/);
  if (subRouteMatch) {
    const rfpId = assertUuid(decodeURIComponent(subRouteMatch[1]));
    const action = subRouteMatch[2];
    const db = requirePool(pool);

    if (method === "POST" && action === "upload-url") {
      assertCanWrite(actor);
      const exists = await db.query<{ id: string }>(`SELECT id::text FROM rfp_opportunities WHERE id = $1::uuid`, [rfpId]);
      if (!exists.rowCount) {
        throw new ApiError(404, "RFP opportunity not found.");
      }

      const body = await readJson(request, 16_000);
      const parsed = z
        .object({ filename: z.string().trim().min(1).max(200) })
        .strict()
        .safeParse(body);
      if (!parsed.success) {
        throw new ApiError(400, "Provide a valid PDF filename.");
      }

      const signed = await createSignedPdfUploadUrl(rfpId, parsed.data.filename, deps?.storageFetchFn);
      if (signed.mode === "local" || !isRfpBlobStorageConfigured() && !deps?.storageFetchFn) {
        sendJson(response, 200, {
          mode: "local",
          storageKey: signed.storageKey,
          signedUrl: null,
          token: null,
          maxBytes: RFP_MAX_PDF_BYTES,
        });
        return true;
      }

      sendJson(response, 200, {
        mode: "supabase",
        storageKey: signed.storageKey,
        signedUrl: signed.signedUrl,
        token: signed.token,
        maxBytes: RFP_MAX_PDF_BYTES,
      });
      return true;
    }

    if (method === "POST" && action === "upload-pdf") {
      assertCanWrite(actor);
      const existingRes = await db.query<RfpOpportunityRecord>(
        `SELECT ${RFP_SELECT_COLUMNS} FROM rfp_opportunities o WHERE o.id = $1::uuid`,
        [rfpId],
      );
      const existing = existingRes.rows[0];
      if (!existing) {
        throw new ApiError(404, "RFP opportunity not found.");
      }

      const body = await readJson(request, MAX_INLINE_PDF_JSON_BYTES);
      const parsed = z
        .object({
          storageKey: z.string().trim().min(1).max(400).optional(),
          filename: z.string().trim().min(1).max(200).optional(),
          contentBase64: z.string().min(1).optional(),
          mockLlm: z.boolean().optional(),
        })
        .strict()
        .safeParse(body);

      if (!parsed.success) {
        throw new ApiError(400, parsed.error.issues[0]?.message || "Invalid upload-pdf payload.");
      }

      let pdfBuffer: Buffer;
      let storageKey: string;
      let filename = parsed.data.filename || "solicitation.pdf";

      if (parsed.data.storageKey) {
        storageKey = parsed.data.storageKey;
        if (!isStorageKeyOwnedByRfp(storageKey, rfpId)) {
          throw new ApiError(403, "Storage key does not belong to this RFP opportunity (IDOR blocked).");
        }
        try {
          pdfBuffer = await downloadRfpObject(storageKey, RFP_MAX_PDF_BYTES, deps?.storageFetchFn);
        } catch (err) {
          throw new ApiError(400, err instanceof Error ? err.message : "Failed retrieving uploaded PDF object.");
        }
        if (pdfBuffer.byteLength > RFP_MAX_PDF_BYTES || !isValidPdfMagicBytes(pdfBuffer)) {
          await deleteRfpObject(storageKey, deps?.storageFetchFn).catch(() => {});
          throw new ApiError(400, "Rejected file: missing %PDF- magic bytes or exceeded 25 MB limit.");
        }
      } else if (parsed.data.contentBase64) {
        pdfBuffer = decodeBase64Payload(parsed.data.contentBase64);
        if (pdfBuffer.byteLength === 0) {
          throw new ApiError(400, "Uploaded PDF payload is empty.");
        }
        if (pdfBuffer.byteLength > LOCAL_INLINE_PDF_MAX_BYTES) {
          throw new ApiError(413, "Inline local PDF upload exceeds 4 MB cap; use signed storage upload for files up to 25 MB.");
        }
        if (!isValidPdfMagicBytes(pdfBuffer)) {
          throw new ApiError(400, "Rejected upload: invalid PDF binary (missing %PDF- magic bytes).");
        }
        storageKey = buildRfpPdfStorageKey(rfpId, filename);
        await saveLocalRfpObject(storageKey, pdfBuffer, RFP_MAX_PDF_BYTES);
      } else {
        throw new ApiError(400, "Provide either storageKey or contentBase64.");
      }

      const docSha256 = createHash("sha256").update(pdfBuffer).digest("hex");
      let extracted;
      try {
        extracted = await extractPdfFn(pdfBuffer, 150);
      } catch (err) {
        if (parsed.data.storageKey) {
          await deleteRfpObject(storageKey, deps?.storageFetchFn).catch(() => {});
        }
        throw new ApiError(400, err instanceof Error ? err.message : "Failed parsing PDF document.");
      }

      const signals = preExtractDeterministicSignals(extracted.extractedPages);
      const canonicalStorageUrl = `storage://${storageKey}`;
      const storageUrlHash = createHash("sha256").update(canonicalStorageUrl).digest("hex");

      await db.query(
        `INSERT INTO rfp_sources (
           id, opportunity_id, source_name, source_kind, source_url, canonical_url, url_hash,
           verification_tier, http_status, raw_excerpt, raw_meta, fetched_at
         )
         VALUES ($1::uuid, $2::uuid, $3, 'manual_pdf_upload', $4, $5, $6, 'PRIMARY_VERIFIED', 200, $7, $8::jsonb, NOW())
         ON CONFLICT (opportunity_id, canonical_url) DO UPDATE
           SET source_name = EXCLUDED.source_name,
               source_kind = 'manual_pdf_upload',
               verification_tier = 'PRIMARY_VERIFIED',
               http_status = 200,
               raw_excerpt = EXCLUDED.raw_excerpt,
               raw_meta = rfp_sources.raw_meta || EXCLUDED.raw_meta,
               fetched_at = NOW()`,
        [
          randomUUID(),
          rfpId,
          `Manual PDF Upload (${filename})`,
          existing.official_source_url || existing.aggregator_url || canonicalStorageUrl,
          canonicalStorageUrl,
          storageUrlHash,
          extracted.fullText.slice(0, 1200),
          JSON.stringify({
            storageKey,
            filename,
            doc_sha256: docSha256,
            totalPages: extracted.totalPages,
            ocrNeeded: extracted.ocrNeeded,
          }),
        ],
      );

      const pipelineRes = await analyzeAndPersistFn(
        db,
        {
          opportunityId: rfpId,
          ownerOid: actor.oid,
          sourceUrl: existing.official_source_url || existing.aggregator_url || canonicalStorageUrl,
          aggregatorUrl: existing.aggregator_url,
          sourceName: `Manual PDF Upload (${filename})`,
          sourceKind: "manual_pdf_upload",
          httpStatus: 200,
          docSha256,
          country: existing.country,
          noticeStage: existing.notice_stage,
          stableNoticeId: existing.stable_notice_id,
          buyerOrg: existing.buyer_org,
          opportunityTitle: existing.opportunity_title,
          originalTitle: existing.original_title,
          issueDateText: existing.issue_date_text,
          firstSeenAt: existing.first_seen_at,
          rawText: extracted.fullText,
          pages: extracted.extractedPages,
          extractedPdf: extracted,
          signals,
          deadlineRaw: existing.bid_deadline_display,
          deadlineUtc: existing.bid_deadline_utc,
          deadlineHistory: existing.deadline_history,
          budgetText: existing.budget_emd_text,
          budgetVerifiedHint: existing.budget_verified || signals.currencies.length > 0,
          buyerTeam: existing.buyer_team,
          statedTech: existing.stated_tech_incumbent,
          mockLlm: parsed.data.mockLlm ?? deps?.mockLlm,
        },
        { llmFn: deps?.llmFn },
      );

      await recordAuditEvent(db, {
        actorOid: actor.oid,
        action: "rfp.pdf_uploaded",
        entityType: "rfp_opportunity",
        entityId: rfpId,
        details: {
          storageKey,
          filename,
          docSha256,
          totalPages: extracted.totalPages,
          ocrNeeded: extracted.ocrNeeded,
          verificationTier: pipelineRes.opportunity.verification_tier,
        },
      });

      sendJson(response, 200, {
        ok: true,
        storageKey,
        docSha256,
        totalPages: extracted.totalPages,
        ocrNeeded: extracted.ocrNeeded,
        opportunity: pipelineRes.opportunity,
      });
      return true;
    }

    if (method === "POST" && action === "reverify") {
      assertCanWrite(actor);
      const existingRes = await db.query<RfpOpportunityRecord>(
        `SELECT ${RFP_SELECT_COLUMNS} FROM rfp_opportunities o WHERE o.id = $1::uuid`,
        [rfpId],
      );
      const existing = existingRes.rows[0];
      if (!existing) {
        throw new ApiError(404, "RFP opportunity not found.");
      }

      const body = await readOptionalJson(request, 32_000);
      const targetUrl =
        (typeof body?.url === "string" && body.url.trim()) ||
        canonicalizeRfpUrl(existing.official_source_url) ||
        canonicalizeRfpUrl(existing.aggregator_url);

      if (!targetUrl) {
        throw new ApiError(400, "No valid HTTP(S) source URL is associated with this opportunity.");
      }

      try {
        await validateUrlFn(targetUrl, deps?.dnsLookup);
      } catch (err) {
        throw new ApiError(400, err instanceof Error ? err.message : "Blocked or invalid URL.");
      }

      const isIndiaOfficial = /(?:gem\.gov\.in|etenders\.gov\.in|eprocure)/i.test(targetUrl);
      let nextAnalyzeInput: Parameters<typeof analyzeAndPersistFn>[1];

      if (isIndiaOfficial) {
        const probe = await probeGemCpppFn(targetUrl, {
          fetchFn: deps?.fetchFn,
          dnsLookup: deps?.dnsLookup,
        });
        nextAnalyzeInput = {
          opportunityId: rfpId,
          ownerOid: actor.oid,
          sourceUrl: targetUrl,
          aggregatorUrl: existing.aggregator_url,
          sourceKind: "in_gem_cppp_probe",
          httpStatus: probe.statusCode,
          docSha256: probe.portalStatus === "verified" && probe.pdfUrls.length > 0 ? createHash("sha256").update(probe.pdfUrls[0]).digest("hex") : "",
          portalProbeStatus: probe.portalStatus,
          rawTier: probe.verificationTier,
          country: existing.country,
          noticeStage: existing.notice_stage,
          stableNoticeId: probe.externalNoticeId || existing.stable_notice_id,
          buyerOrg: probe.buyerOrg || existing.buyer_org,
          opportunityTitle: probe.title || existing.opportunity_title,
          originalTitle: existing.original_title,
          rawText: existing.requirements_verified || existing.opportunity_title,
          deadlineRaw: probe.deadlineRaw || existing.bid_deadline_display,
          deadlineUtc: probe.deadlineAt || existing.bid_deadline_utc,
          deadlineHistory: existing.deadline_history,
          budgetText: probe.budgetAmount !== null ? `INR ${probe.budgetAmount}` : existing.budget_emd_text,
          budgetVerifiedHint: probe.budgetVerified,
          mockLlm: typeof body?.mockLlm === "boolean" ? body.mockLlm : deps?.mockLlm,
        };
      } else {
        try {
          const harvested = await harvestManualFn(targetUrl, {
            country: existing.country,
            recordKind: existing.notice_stage === "PLAN_RUP" ? "PLAN_RUP" : "ACTIVE_TENDER",
            fetchFn: deps?.fetchFn,
            dnsLookup: deps?.dnsLookup,
          });
          const pdfSha = harvested.extractedPdf
            ? createHash("sha256").update(harvested.extractedPdf.fullText || targetUrl).digest("hex")
            : "";
          nextAnalyzeInput = {
            opportunityId: rfpId,
            ownerOid: actor.oid,
            sourceUrl: harvested.sourceUrl,
            aggregatorUrl: existing.aggregator_url,
            sourceKind: harvested.extractedPdf ? "manual_pdf_url" : "manual_url",
            httpStatus: 200,
            docSha256: pdfSha,
            portalProbeStatus: harvested.portalStatus,
            rawTier: harvested.verificationTier,
            country: existing.country,
            noticeStage: existing.notice_stage,
            stableNoticeId: harvested.externalNoticeId || existing.stable_notice_id,
            buyerOrg: harvested.buyerOrg || existing.buyer_org,
            opportunityTitle: harvested.title || existing.opportunity_title,
            originalTitle: existing.original_title,
            rawText: harvested.extractedPdf?.fullText || harvested.summary || existing.requirements_verified,
            pages: harvested.extractedPdf?.extractedPages,
            extractedPdf: harvested.extractedPdf,
            signals: harvested.signals,
            deadlineRaw: harvested.deadlineRaw || existing.bid_deadline_display,
            deadlineUtc: harvested.deadlineAt || existing.bid_deadline_utc,
            deadlineHistory: existing.deadline_history,
            budgetText: harvested.budgetRaw || existing.budget_emd_text,
            budgetVerifiedHint: harvested.budgetVerified,
            contactEmails: harvested.contactEmails,
            mockLlm: typeof body?.mockLlm === "boolean" ? body.mockLlm : deps?.mockLlm,
          };
        } catch (err) {
          if (err instanceof SsrfBlockedError) {
            throw new ApiError(400, err.message);
          }
          nextAnalyzeInput = {
            opportunityId: rfpId,
            ownerOid: actor.oid,
            sourceUrl: targetUrl,
            aggregatorUrl: existing.aggregator_url,
            sourceKind: "reverify_probe",
            httpStatus: null,
            docSha256: "",
            portalProbeStatus: "unverified_timeout",
            rawTier: "AGGREGATOR_ONLY",
            country: existing.country,
            noticeStage: existing.notice_stage,
            stableNoticeId: existing.stable_notice_id,
            buyerOrg: existing.buyer_org,
            opportunityTitle: existing.opportunity_title,
            originalTitle: existing.original_title,
            rawText: existing.requirements_verified || existing.opportunity_title,
            deadlineRaw: existing.bid_deadline_display,
            deadlineUtc: existing.bid_deadline_utc,
            deadlineHistory: existing.deadline_history,
            budgetText: existing.budget_emd_text,
            budgetVerifiedHint: false,
            mockLlm: typeof body?.mockLlm === "boolean" ? body.mockLlm : deps?.mockLlm,
          };
        }
      }

      const prevDeadlineMs = existing.bid_deadline_utc ? new Date(existing.bid_deadline_utc).getTime() : null;
      const nextDeadlineMs = nextAnalyzeInput.deadlineUtc ? new Date(nextAnalyzeInput.deadlineUtc).getTime() : null;
      const deadlineChanged =
        nextDeadlineMs !== null &&
        Number.isFinite(nextDeadlineMs) &&
        prevDeadlineMs !== nextDeadlineMs;

      if (deadlineChanged && prevDeadlineMs !== null) {
        const history: DeadlineHistoryEntry[] = [
          ...(existing.deadline_history ?? []),
          {
            recorded_at: new Date().toISOString(),
            bid_deadline_utc: new Date(prevDeadlineMs).toISOString(),
            bid_deadline_display: existing.bid_deadline_display,
            bid_deadline_tz: existing.bid_deadline_tz,
            is_verified: existing.deadline_is_verified,
            source_url: targetUrl,
            reason: "Previous deadline prior to portal re-verification",
          },
        ];
        nextAnalyzeInput.deadlineHistory = history;
      }

      const result = await analyzeAndPersistFn(db, nextAnalyzeInput, { llmFn: deps?.llmFn });

      await recordAuditEvent(db, {
        actorOid: actor.oid,
        action: "rfp.reverified",
        entityType: "rfp_opportunity",
        entityId: rfpId,
        details: {
          url: targetUrl,
          deadlineChanged,
          portalStatus: result.opportunity.portal_status,
          verificationTier: result.opportunity.verification_tier,
        },
      });

      sendJson(response, 200, {
        ok: true,
        deadlineChanged,
        opportunity: result.opportunity,
      });
      return true;
    }

    if (method === "POST" && action === "draft-brief") {
      assertCanWrite(actor);
      const existingRes = await db.query<RfpOpportunityRecord>(
        `SELECT ${RFP_SELECT_COLUMNS} FROM rfp_opportunities o WHERE o.id = $1::uuid`,
        [rfpId],
      );
      const opportunity = existingRes.rows[0];
      if (!opportunity) {
        throw new ApiError(404, "RFP opportunity not found.");
      }

      const body = await readOptionalJson(request, 64_000);
      const parsed = z
        .object({
          briefType: z.string().trim().min(1).max(80).optional(),
          targetRoute: FitRouteSchema.optional(),
          collectionId: z.string().uuid().optional(),
          collectionName: z.string().trim().min(2).max(120).optional(),
          assignToOid: z.string().trim().min(1).max(120).optional(),
          mockLlm: z.boolean().optional(),
        })
        .strict()
        .safeParse(body);

      if (!parsed.success) {
        throw new ApiError(400, parsed.error.issues[0]?.message || "Invalid draft-brief payload.");
      }

      const effectivePortalStatus = computeEffectivePortalStatusJs(opportunity);
      const targetRoute: FitRoute = parsed.data.targetRoute ?? opportunity.fit_route;
      const briefType =
        parsed.data.briefType ||
        (targetRoute === "MSP_PARTNER_COSELL"
          ? "partner_cosell"
          : targetRoute === "RESELLER_ADJACENCY"
            ? "reseller_adjacency"
            : "direct_bid");

      const isClarificationPrep = /^(?:clarification|clarification_prep)$/i.test(briefType);
      const explicitDirectOutreach = /^(?:direct_bid|direct_buyer_outreach|buyer_outreach|cold_outreach)$/i.test(
        parsed.data.briefType ?? "",
      );
      const isPartnerOrReseller =
        targetRoute === "MSP_PARTNER_COSELL" || targetRoute === "RESELLER_ADJACENCY";
      const isClosed = effectivePortalStatus === "deadline_passed" || effectivePortalStatus === "cancelled";
      const isAggregatorOnly = opportunity.verification_tier === "AGGREGATOR_ONLY";

      if ((isAggregatorOnly || isClosed) && (explicitDirectOutreach || (!isPartnerOrReseller && !isClarificationPrep))) {
        throw new ApiError(
          400,
          isClosed
            ? "Direct buyer outreach is blocked on closed or expired tenders. Use partner co-sell planning or clarification prep."
            : "Direct buyer outreach is blocked on AGGREGATOR_ONLY opportunities. Upload the official RFP PDF, reverify on an official portal, or choose MSP_PARTNER_COSELL / RESELLER_ADJACENCY / clarification_prep.",
        );
      }

      const generated = await generateRouteBriefMarkdown(
        { ...opportunity, portal_status: effectivePortalStatus },
        {
          briefType,
          targetRoute,
          pool: db,
          ownerOid: actor.oid,
          mockLlm: parsed.data.mockLlm ?? deps?.mockLlm,
        },
      );

      const briefId = randomUUID();
      const briefIns = await db.query(
        `INSERT INTO rfp_outreach_briefs (
           id, opportunity_id, brief_type, target_route, title, executive_summary,
           draft_body, eligibility_checklist, citations_json, status, created_by_oid, model_used
         )
         VALUES ($1::uuid, $2::uuid, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, 'draft', $10, $11)
         RETURNING *`,
        [
          briefId,
          rfpId,
          generated.briefType,
          generated.targetRoute,
          generated.title,
          generated.executiveSummary,
          generated.draftBody,
          JSON.stringify(generated.eligibilityChecklist),
          JSON.stringify(generated.citations),
          actor.oid,
          generated.modelUsed,
        ],
      );

      // Link to team_collections (and update rfp_opportunities.campaign_collection_id)
      let collectionId: string | null = parsed.data.collectionId ?? opportunity.campaign_collection_id ?? null;
      if (collectionId) {
        const colCheck = await db.query<{ id: string }>(
          `SELECT id::text FROM team_collections WHERE id = $1::uuid LIMIT 1`,
          [collectionId],
        );
        if (!colCheck.rowCount) {
          throw new ApiError(404, "Target campaign collection not found.");
        }
      } else {
        const colName = parsed.data.collectionName || "RFP Radar & Partner Briefs";
        const existingCol = await db
          .query<{ id: string }>(
            `SELECT id::text FROM team_collections WHERE name = $1 AND status = 'active' ORDER BY updated_at DESC LIMIT 1`,
            [colName],
          )
          .catch(() => ({ rows: [] as Array<{ id: string }> }));
        if (existingCol.rows[0]?.id) {
          collectionId = existingCol.rows[0].id;
        } else {
          collectionId = randomUUID();
          await db.query(
            `INSERT INTO team_collections (id, name, description, owner_oid, visibility, status)
             VALUES ($1::uuid, $2, $3, $4, 'team', 'active')`,
            [
              collectionId,
              colName,
              "Procurement bids, MSP partner co-sell briefs, and clarification checklists.",
              actor.oid,
            ],
          );
        }
      }

      await db.query(
        `INSERT INTO team_collection_items (
           id, collection_id, entity_type, entity_id, title_snapshot, subtitle_snapshot, added_by_oid, note
         )
         VALUES ($1::uuid, $2::uuid, 'rfp_opportunity', $3, $4, $5, $6, $7)
         ON CONFLICT (collection_id, entity_type, entity_id) DO UPDATE
           SET title_snapshot = EXCLUDED.title_snapshot,
               subtitle_snapshot = EXCLUDED.subtitle_snapshot,
               note = EXCLUDED.note`,
        [
          randomUUID(),
          collectionId,
          rfpId,
          opportunity.opportunity_title.slice(0, 300),
          `${opportunity.buyer_org} (${opportunity.country} · ${generated.targetRoute})`.slice(0, 300),
          actor.oid,
          `Brief ${generated.briefType} created`,
        ],
      );

      await db.query(
        `UPDATE rfp_opportunities SET campaign_collection_id = $2::uuid, updated_at = NOW() WHERE id = $1::uuid`,
        [rfpId, collectionId],
      );

      if (parsed.data.assignToOid) {
        await db
          .query(
            `INSERT INTO team_notifications (
               id, recipient_oid, actor_oid, kind, title, body, link_url, entity_type, entity_id
             )
             VALUES ($1::uuid, $2, $3, 'rfp_brief_assigned', $4, $5, $6, 'rfp_opportunity', $7)`,
            [
              randomUUID(),
              parsed.data.assignToOid,
              actor.oid,
              `${actor.name} assigned an RFP brief (${generated.targetRoute})`.slice(0, 200),
              generated.title.slice(0, 500),
              `/rfp-radar?id=${rfpId}`,
              rfpId,
            ],
          )
          .catch(() => {});
      }

      await recordAuditEvent(db, {
        actorOid: actor.oid,
        action: "rfp.brief_created",
        entityType: "rfp_opportunity",
        entityId: rfpId,
        details: {
          briefId,
          briefType: generated.briefType,
          targetRoute: generated.targetRoute,
          collectionId,
          assignToOid: parsed.data.assignToOid ?? null,
        },
      });

      sendJson(response, 201, {
        ok: true,
        brief: briefIns.rows[0],
        collectionId,
      });
      return true;
    }
  }

  // 11. /api/rfps/:id — GET, PATCH, DELETE
  const idMatch = path.match(/^\/api\/rfps\/([^/]+)$/);
  if (idMatch) {
    const rfpId = assertUuid(decodeURIComponent(idMatch[1]));
    const db = requirePool(pool);

    if (method === "GET") {
      const oppRes = await db.query<RfpOpportunityRecord>(
        `SELECT ${RFP_SELECT_COLUMNS} FROM rfp_opportunities o WHERE o.id = $1::uuid`,
        [rfpId],
      );
      const opportunity = oppRes.rows[0];
      if (!opportunity) {
        throw new ApiError(404, "RFP opportunity not found.");
      }

      const [sourcesRes, runsRes, briefsRes] = await Promise.all([
        db.query(
          `SELECT * FROM rfp_sources WHERE opportunity_id = $1::uuid ORDER BY fetched_at DESC`,
          [rfpId],
        ),
        db.query(
          `SELECT * FROM rfp_pipeline_runs
            WHERE summary_json->>'opportunityId' = $1
               OR country_filter = $2
            ORDER BY started_at DESC
            LIMIT 20`,
          [rfpId, opportunity.country],
        ),
        db.query(
          `SELECT * FROM rfp_outreach_briefs WHERE opportunity_id = $1::uuid ORDER BY created_at DESC`,
          [rfpId],
        ),
      ]);

      sendJson(response, 200, {
        opportunity,
        sources: sourcesRes.rows,
        runs: runsRes.rows,
        briefs: briefsRes.rows,
      });
      return true;
    }

    if (method === "PATCH") {
      assertCanWrite(actor);
      const body = await readJson(request, 32_000);
      const parsed = z
        .object({
          version: z.number().int().min(1).optional(),
          expected_version: z.number().int().min(1).optional(),
          is_bookmarked: z.boolean().optional(),
          archived: z.boolean().optional(),
          notes: z.string().max(4000).optional(),
          fit_route: FitRouteSchema.optional(),
        })
        .strict()
        .safeParse(body);

      if (!parsed.success) {
        throw new ApiError(400, parsed.error.issues[0]?.message || "Invalid RFP update payload.");
      }

      const updates: string[] = [];
      const params: unknown[] = [rfpId];

      if (parsed.data.is_bookmarked !== undefined) {
        params.push(parsed.data.is_bookmarked);
        updates.push(`is_bookmarked = $${params.length}`);
      }
      if (parsed.data.archived !== undefined) {
        if (parsed.data.archived) {
          updates.push(`archived_at = NOW()`);
        } else {
          updates.push(`archived_at = NULL`);
        }
      }
      if (parsed.data.notes !== undefined) {
        params.push(parsed.data.notes);
        updates.push(`notes = $${params.length}`);
      }
      if (parsed.data.fit_route !== undefined) {
        params.push(parsed.data.fit_route);
        updates.push(`fit_route = $${params.length}`);
      }

      if (updates.length === 0) {
        throw new ApiError(400, "Provide at least one updatable field.");
      }

      updates.push(`version = COALESCE(o.version, 1) + 1`, `updated_at = NOW()`);
      const expectedVersion = parsed.data.version ?? parsed.data.expected_version ?? null;
      let whereClause = `o.id = $1::uuid`;
      if (expectedVersion !== null) {
        params.push(expectedVersion);
        whereClause += ` AND COALESCE(o.version, 1) = $${params.length}`;
      }

      const updRes = await db.query<RfpOpportunityRecord>(
        `UPDATE rfp_opportunities o
            SET ${updates.join(", ")}
          WHERE ${whereClause}
          RETURNING ${RFP_SELECT_COLUMNS}`,
        params,
      );

      if (!updRes.rowCount) {
        if (expectedVersion !== null) {
          const exists = await db.query(`SELECT version FROM rfp_opportunities WHERE id = $1::uuid`, [rfpId]);
          if (exists.rowCount) {
            throw new ApiError(409, "This RFP opportunity was modified by another teammate. Refresh before saving.");
          }
        }
        throw new ApiError(404, "RFP opportunity not found.");
      }

      await recordAuditEvent(db, {
        actorOid: actor.oid,
        action: "rfp.updated",
        entityType: "rfp_opportunity",
        entityId: rfpId,
        details: { updatedFields: Object.keys(parsed.data) },
      });

      sendJson(response, 200, { ok: true, opportunity: updRes.rows[0] });
      return true;
    }

    if (method === "DELETE") {
      assertCanWrite(actor);
      assertRole(actor, ["admin", "approver"], "Only Admins or Approvers can delete RFP opportunities.");
      const delRes = await db.query(
        `DELETE FROM rfp_opportunities WHERE id = $1::uuid RETURNING id::text, buyer_org, stable_notice_id`,
        [rfpId],
      );
      if (!delRes.rowCount) {
        throw new ApiError(404, "RFP opportunity not found.");
      }

      await recordAuditEvent(db, {
        actorOid: actor.oid,
        action: "rfp.deleted",
        entityType: "rfp_opportunity",
        entityId: rfpId,
        details: {
          buyer_org: delRes.rows[0]?.buyer_org,
          stable_notice_id: delRes.rows[0]?.stable_notice_id,
        },
      });

      sendJson(response, 200, { deleted: true, id: rfpId });
      return true;
    }
  }

  throw new ApiError(404, `Unknown RFP route: ${method} ${path}`);
}
