import { createHash } from "node:crypto";
import { z } from "zod";
import { tokenSetRatio } from "./incident-utils.js";

export { tokenSetRatio };

export const RFP_XLSX_HEADERS = [
  "Buyer Organization",
  "Country",
  "Opportunity Title",
  "Notice / Tender ID",
  "Issue / Publish Date",
  "Late Discovery",
  "Bid Deadline",
  "Budget / EMD",
  "Verified Portal Status",
  "Notice Stage",
  "Official Source URL",
  "Aggregator / Discovery URL",
  "Verification Tier & Notes",
  "Verified Requirements / Scope",
  "Stated Tech / Incumbent",
  "Buyer Team & Contacts",
  "MeshDefend Fit & Route",
  "Technical & Eligibility Risks",
  "Outreach Rationale & Procurement Route",
] as const;

export type RfpXlsxHeader = (typeof RFP_XLSX_HEADERS)[number];

export const RfpCountrySchema = z.enum(["US", "IN", "ID"]);
export type RfpCountry = z.infer<typeof RfpCountrySchema>;

export const VerificationTierSchema = z.enum([
  "PRIMARY_VERIFIED",
  "BUYER_ATTRIBUTED",
  "AGGREGATOR_ONLY",
]);
export type VerificationTier = z.infer<typeof VerificationTierSchema>;

export const FitRouteSchema = z.enum([
  "DIRECT_BID",
  "MSP_PARTNER_COSELL",
  "RESELLER_ADJACENCY",
  "ARCHIVED_NO_FIT",
]);
export type FitRoute = z.infer<typeof FitRouteSchema>;

export const PortalStatusSchema = z.enum([
  "open",
  "deadline_passed",
  "unverified_timeout",
  "cancelled",
  "unknown",
]);
export type PortalStatus = z.infer<typeof PortalStatusSchema>;

export const NoticeStageSchema = z.enum(["ACTIVE_TENDER", "RFI", "PLAN_RUP"]);
export type NoticeStage = z.infer<typeof NoticeStageSchema>;

export const ContactEntrySchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("verified_rfp_contact"),
    name: z.string().trim().min(1),
    role: z.string().trim().default(""),
    email: z.string().trim().optional(),
    phone: z.string().trim().optional(),
    source_url: z.string().trim().default(""),
    portal_verified: z.boolean().default(true),
    notes: z.string().trim().default(""),
  }),
  z.object({
    kind: z.literal("corporate_directory_only"),
    name: z.string().trim().min(1),
    role: z.string().trim().default(""),
    email: z.string().trim().optional(),
    phone: z.string().trim().optional(),
    source_url: z.string().trim().default(""),
    do_not_bypass_procurement: z.literal(true),
    notes: z.string().trim().default(""),
  }),
  z.object({
    kind: z.literal("unverified_role_target"),
    role: z.string().trim().min(1),
    department: z.string().trim().default(""),
    name: z.string().trim().optional(),
    notes: z.string().trim().default(""),
  }),
]);
export type ContactEntry = z.infer<typeof ContactEntrySchema>;

export const CitationSpanSchema = z.object({
  source_url: z.string().trim().default(""),
  source_label: z.string().trim().default(""),
  page_or_section: z.string().trim().default(""),
  quote: z.string().trim().min(1),
  captured_at: z.string().trim().optional(),
});
export type CitationSpan = z.infer<typeof CitationSpanSchema>;

export const ClauseFitStatusSchema = z.enum([
  "direct_fit",
  "partial_cosell",
  "adjacent_discovery",
  "out_of_scope",
  "unassessed",
]);
export type ClauseFitStatus = z.infer<typeof ClauseFitStatusSchema>;

export const ClauseConfidenceSchema = z.enum(["high", "medium", "low"]);
export type ClauseConfidence = z.infer<typeof ClauseConfidenceSchema>;

export const RequirementClauseSchema = z.object({
  clause_id: z.string().trim().default(""),
  category: z.string().trim().default("technical"),
  requirement: z.string().trim().min(1),
  mandatory: z.boolean().default(true),
  raw_language: z.string().trim().max(8).default("en"),
  citations: z.array(CitationSpanSchema).default([]),
  section_ref: z.string().trim().default(""),
  doc_name: z.string().trim().default(""),
  page_number: z.number().int().min(0).nullable().default(null),
  fit_status: ClauseFitStatusSchema.default("unassessed"),
  matched_capabilities: z.array(z.string().trim()).default([]),
  how_meshdefend_fits: z.string().trim().default(""),
  gap_or_boundary: z.string().trim().default(""),
  confidence: ClauseConfidenceSchema.default("medium"),
  quote_verified: z.boolean().default(false),
});
export type RequirementClause = z.infer<typeof RequirementClauseSchema>;

export const RfpDeepAnalysisStatusSchema = z.enum([
  "not_started",
  "queued",
  "running",
  "completed",
  "ocr_needed",
  "blocked",
  "failed",
]);
export type RfpDeepAnalysisStatus = z.infer<typeof RfpDeepAnalysisStatusSchema>;

export const RfpDeepAnalysisSummarySchema = z.object({
  docs_read: z.number().int().min(0).default(0),
  docs_total: z.number().int().min(0).default(0),
  pages_read: z.number().int().min(0).default(0),
  sections_parsed: z.number().int().min(0).default(0),
  total_clauses: z.number().int().min(0).default(0),
  direct_fit_count: z.number().int().min(0).default(0),
  partial_cosell_count: z.number().int().min(0).default(0),
  adjacent_count: z.number().int().min(0).default(0),
  out_of_scope_count: z.number().int().min(0).default(0),
  blockers_count: z.number().int().min(0).default(0),
  ocr_needed_docs: z.number().int().min(0).default(0),
  blocked_docs: z.number().int().min(0).default(0),
  capabilities_version: z.string().trim().default(""),
  doc_sha256_bundle: z.string().trim().default(""),
  corrigendum_diff_notes: z.array(z.string().trim()).default([]),
  score_breakdown: z.record(z.string(), z.unknown()).default({}),
  error: z.string().trim().default(""),
  analyzed_at: z.string().trim().optional(),
});
export type RfpDeepAnalysisSummary = z.infer<typeof RfpDeepAnalysisSummarySchema>;

export type RfpDocumentRecord = {
  id: string;
  opportunity_id: string;
  source_url: string;
  filename: string;
  doc_role: "notice" | "sow_pws" | "corrigendum" | "boq" | "uploaded" | "solicitation";
  mime_type: string;
  doc_sha256: string;
  page_count: number;
  ocr_needed: boolean;
  fetch_status: "fetched" | "pending" | "skipped_auth" | "blocked_captcha" | "ocr_needed" | "unsupported" | "failed";
  fetch_error: string;
  pages_json?: Array<{ page: number; text: string }>;
  sections_json?: Array<{
    section_id: string;
    section_ref: string;
    section_type: string;
    page_start: number;
    page_end: number;
    char_count: number;
  }>;
  raw_meta?: Record<string, unknown>;
  analyzed_at: Date | string | null;
  created_at?: Date | string;
  updated_at?: Date | string;
};

export const DeadlineHistoryEntrySchema = z.object({
  recorded_at: z.string().trim().min(1),
  bid_deadline_utc: z.string().trim().nullable(),
  bid_deadline_display: z.string().trim().default(""),
  bid_deadline_tz: z.string().trim().default("UTC"),
  is_verified: z.boolean().default(false),
  source_url: z.string().trim().default(""),
  reason: z.string().trim().default(""),
});
export type DeadlineHistoryEntry = z.infer<typeof DeadlineHistoryEntrySchema>;

export const SubmissionChannelSchema = z.object({
  portal_name: z.string().trim().default(""),
  portal_url: z.string().trim().default(""),
  method: z
    .enum([
      "electronic_portal",
      "email",
      "sealed_physical",
      "hybrid",
      "partner_registered",
      "unknown",
    ])
    .default("unknown"),
  registration_required: z.boolean().default(false),
  local_entity_required: z.boolean().default(false),
  notes: z.string().trim().default(""),
});
export type SubmissionChannel = z.infer<typeof SubmissionChannelSchema>;

const IsoTimestampOrDateSchema = z.union([
  z.date().refine((d) => !Number.isNaN(d.getTime()), "Invalid Date"),
  z
    .string()
    .trim()
    .min(1)
    .refine((s) => !Number.isNaN(Date.parse(s)), "Invalid timestamp string"),
]);

export const RfpOpportunityInputSchema = z.object({
  id: z.string().uuid().optional(),
  buyer_org: z.string().trim().min(1),
  country: RfpCountrySchema,
  opportunity_title: z.string().trim().min(1),
  original_title: z.string().trim().default(""),
  stable_notice_id: z.string().trim().default(""),
  normalized_notice_key: z.string().trim().default(""),
  is_internal_key: z.boolean().default(false),
  issue_date_text: z.string().trim().default(""),
  issue_date_utc: IsoTimestampOrDateSchema.nullable().default(null),
  first_seen_at: IsoTimestampOrDateSchema.optional(),
  is_late_discovery: z.boolean().default(false),
  bid_deadline_utc: IsoTimestampOrDateSchema.nullable().default(null),
  bid_deadline_display: z.string().trim().default(""),
  bid_deadline_tz: z.string().trim().default("UTC"),
  deadline_is_verified: z.boolean().default(false),
  deadline_history: z.array(DeadlineHistoryEntrySchema).default([]),
  budget_emd_text: z.string().trim().default(""),
  budget_verified: z.boolean().default(false),
  verified_status_summary: z.string().trim().default(""),
  last_checked_at: IsoTimestampOrDateSchema.nullable().default(null),
  portal_status: PortalStatusSchema.default("unknown"),
  notice_stage: NoticeStageSchema.default("ACTIVE_TENDER"),
  official_source_url: z.string().trim().default(""),
  canonical_url_hash: z.string().trim().default(""),
  aggregator_url: z.string().trim().default(""),
  verification_tier: VerificationTierSchema.default("AGGREGATOR_ONLY"),
  verification_flag_notes: z.string().trim().default(""),
  requirements_verified: z.string().trim().default(""),
  buyer_need_summary: z.string().trim().default(""),
  fit_summary_plain: z.string().trim().default(""),
  matched_capabilities: z.array(z.string().trim()).default([]),
  requirement_clauses_json: z.array(RequirementClauseSchema).default([]),
  raw_language: z.string().trim().max(8).default("en"),
  stated_tech_incumbent: z.string().trim().default(""),
  tech_tags: z.array(z.string().trim()).default([]),
  incumbent_name: z.string().trim().default(""),
  estate_summary: z.string().trim().default(""),
  buyer_team: z.string().trim().default(""),
  contacts_json: z.array(ContactEntrySchema).default([]),
  contacts_display: z.string().trim().default(""),
  meshdefend_fit_analysis: z.string().trim().default(""),
  fit_route: FitRouteSchema.default("DIRECT_BID"),
  fit_score: z.number().int().min(0).max(100).default(0),
  technical_eligibility_risks: z.string().trim().default(""),
  eligibility_flags: z.array(z.string().trim()).default([]),
  outreach_rationale: z.string().trim().default(""),
  procurement_route: z.string().trim().default(""),
  submission_channel_json: SubmissionChannelSchema.default(() => ({
    portal_name: "",
    portal_url: "",
    method: "unknown" as const,
    registration_required: false,
    local_entity_required: false,
    notes: "",
  })),
  duplicate_candidate_of: z.string().uuid().nullable().default(null),
  is_bookmarked: z.boolean().default(false),
  archived_at: IsoTimestampOrDateSchema.nullable().default(null),
  campaign_collection_id: z.string().uuid().nullable().default(null),
  version: z.number().int().min(1).default(1),
  notes: z.string().trim().default(""),
  raw_import_row: z.record(z.string(), z.unknown()).nullable().default(null),
  deep_analysis_status: RfpDeepAnalysisStatusSchema.default("not_started"),
  deep_analysis_summary_json: RfpDeepAnalysisSummarySchema.default(() => ({
    docs_read: 0,
    docs_total: 0,
    pages_read: 0,
    sections_parsed: 0,
    total_clauses: 0,
    direct_fit_count: 0,
    partial_cosell_count: 0,
    adjacent_count: 0,
    out_of_scope_count: 0,
    blockers_count: 0,
    ocr_needed_docs: 0,
    blocked_docs: 0,
    capabilities_version: "",
    doc_sha256_bundle: "",
    corrigendum_diff_notes: [],
    score_breakdown: {},
    error: "",
  })),
  deep_analysis_at: IsoTimestampOrDateSchema.nullable().default(null),
  attachment_urls: z.array(z.string().trim()).default([]),
});

export type RfpOpportunityInput = z.infer<typeof RfpOpportunityInputSchema>;

export type RfpOpportunityRecord = {
  id: string;
  buyer_org: string;
  country: RfpCountry;
  opportunity_title: string;
  original_title: string;
  stable_notice_id: string;
  normalized_notice_key: string;
  is_internal_key: boolean;
  issue_date_text: string;
  issue_date_utc: Date | string | null;
  first_seen_at: Date | string;
  is_late_discovery: boolean;
  bid_deadline_utc: Date | string | null;
  bid_deadline_display: string;
  bid_deadline_tz: string;
  deadline_is_verified: boolean;
  deadline_history: DeadlineHistoryEntry[];
  budget_emd_text: string;
  budget_verified: boolean;
  verified_status_summary: string;
  last_checked_at: Date | string | null;
  portal_status: PortalStatus;
  notice_stage: NoticeStage;
  official_source_url: string;
  canonical_url_hash: string;
  aggregator_url: string;
  verification_tier: VerificationTier;
  verification_flag_notes: string;
  requirements_verified: string;
  buyer_need_summary?: string;
  fit_summary_plain?: string;
  matched_capabilities?: string[];
  requirement_clauses_json: RequirementClause[];
  raw_language: string;
  stated_tech_incumbent: string;
  tech_tags: string[];
  incumbent_name: string;
  estate_summary: string;
  buyer_team: string;
  contacts_json: ContactEntry[];
  contacts_display: string;
  meshdefend_fit_analysis: string;
  fit_route: FitRoute;
  fit_score: number;
  technical_eligibility_risks: string;
  eligibility_flags: string[];
  outreach_rationale: string;
  procurement_route: string;
  submission_channel_json: SubmissionChannel;
  duplicate_candidate_of: string | null;
  is_bookmarked: boolean;
  archived_at: Date | string | null;
  campaign_collection_id: string | null;
  version: number;
  notes: string;
  raw_import_row: Record<string, unknown> | null;
  deep_analysis_status?: RfpDeepAnalysisStatus;
  deep_analysis_summary_json?: RfpDeepAnalysisSummary | null;
  deep_analysis_at?: Date | string | null;
  attachment_urls?: string[];
  created_at?: Date | string;
  updated_at?: Date | string;
};

const COUNTRY_INPUT_MAP: Record<string, RfpCountry> = {
  US: "US",
  USA: "US",
  "U.S.": "US",
  "U.S.A.": "US",
  "UNITED STATES": "US",
  "UNITED STATES OF AMERICA": "US",
  AMERICA: "US",
  IN: "IN",
  IND: "IN",
  INDIA: "IN",
  "REPUBLIC OF INDIA": "IN",
  BHARAT: "IN",
  ID: "ID",
  IDN: "ID",
  INA: "ID",
  INDONESIA: "ID",
  "REPUBLIC OF INDONESIA": "ID",
  "REPUBLIK INDONESIA": "ID",
};

/** Maps country variants ("USA", "United States", "India", "Indonesia") to canonical ISO-2 codes ('US' | 'IN' | 'ID'). */
export function normalizeRfpCountry(raw: string | null | undefined): RfpCountry | null;
export function normalizeRfpCountry(raw: string | null | undefined, fallback: RfpCountry): RfpCountry;
export function normalizeRfpCountry(
  raw: string | null | undefined,
  fallback?: RfpCountry,
): RfpCountry | null {
  const cleaned = String(raw ?? "")
    .trim()
    .replace(/\s+/g, " ");
  if (!cleaned) return fallback ?? null;
  const upper = cleaned.toUpperCase();
  if (COUNTRY_INPUT_MAP[upper]) return COUNTRY_INPUT_MAP[upper];

  const parenMatch = upper.match(/\(([A-Z]{2,3})\)$/);
  if (parenMatch && COUNTRY_INPUT_MAP[parenMatch[1]]) {
    return COUNTRY_INPUT_MAP[parenMatch[1]];
  }
  if (/\b(UNITED STATES|U\.S\.A?\.|USA)\b/.test(upper)) return "US";
  if (/\b(INDIA|BHARAT)\b/.test(upper)) return "IN";
  if (/\b(INDONESIA|REPUBLIK INDONESIA)\b/.test(upper)) return "ID";

  return fallback ?? null;
}

/** Converts canonical RFP country codes ('US' | 'IN' | 'ID') to human-readable Excel labels. */
export function countryCodeToExcelLabel(code: RfpCountry | string): "USA" | "India" | "Indonesia" {
  const normalized = normalizeRfpCountry(code, "US");
  if (normalized === "IN") return "India";
  if (normalized === "ID") return "Indonesia";
  return "USA";
}

const MISSING_OR_INTERNAL_NOTICE_RE =
  /^(?:n\/?a|none|null|tbd|pending|unknown|-+|internal[\s_-]*key|no\s+(?:public\s+)?(?:notice|tender|bid|solicitation|ref(?:erence)?)\s*id)$/i;
const INTERNAL_KEY_CUE_RE =
  /\b(?:internal[\s_-]*key|no\s+(?:public\s+)?(?:notice|tender|bid|solicitation|ref(?:erence)?)\s*id|not\s+(?:assigned|posted|available|disclosed))\b/i;
const SYNTHETIC_INTERNAL_ID_RE = /^INT-[0-9A-F]{12}$/i;

function slugifyDeterministicPart(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
}

function toIsoDateSegment(raw: Date | string | null | undefined): string {
  if (!raw) return "OPEN";
  const d = raw instanceof Date ? raw : new Date(raw);
  if (Number.isNaN(d.getTime())) return "OPEN";
  return d.toISOString().slice(0, 10);
}

export type DeterministicNoticeKeyResult = {
  stableNoticeId: string;
  normalizedNoticeKey: string;
  isInternalKey: boolean;
};

/**
 * Derives a stable, collision-resistant notice deduplication key.
 * Never depends on discovery/scrape timestamps so re-imports and repeat runs match cleanly.
 */
export function buildDeterministicNoticeKey(params: {
  country: RfpCountry;
  stableNoticeId?: string | null;
  buyerOrg: string;
  opportunityTitle: string;
  deadlineUtc?: Date | string | null;
}): DeterministicNoticeKeyResult {
  const country = normalizeRfpCountry(params.country, "US");
  const rawId = String(params.stableNoticeId ?? "").trim();

  const isInternal =
    !rawId ||
    MISSING_OR_INTERNAL_NOTICE_RE.test(rawId) ||
    INTERNAL_KEY_CUE_RE.test(rawId) ||
    SYNTHETIC_INTERNAL_ID_RE.test(rawId);

  if (isInternal) {
    const buyerSlug = slugifyDeterministicPart(params.buyerOrg) || "unknown-buyer";
    const titleSlug = slugifyDeterministicPart(params.opportunityTitle) || "untitled-opportunity";
    const deadlineDate = toIsoDateSegment(params.deadlineUtc);
    const hash = createHash("sha256")
      .update(`${country}|${buyerSlug}|${titleSlug}|${deadlineDate}`)
      .digest("hex");
    return {
      stableNoticeId: rawId || `INT-${hash.slice(0, 12).toUpperCase()}`,
      normalizedNoticeKey: `internal:${country}:${hash.slice(0, 24)}`,
      isInternalKey: true,
    };
  }

  const normalizedPart = rawId
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return {
    stableNoticeId: rawId,
    normalizedNoticeKey: `${country}:${normalizedPart}`,
    isInternalKey: false,
  };
}

const MONTH_NAME_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  januari: 1,
  feb: 2,
  february: 2,
  februari: 2,
  peb: 2,
  mar: 3,
  march: 3,
  maret: 3,
  apr: 4,
  april: 4,
  may: 5,
  mei: 5,
  jun: 6,
  june: 6,
  juni: 6,
  jul: 7,
  july: 7,
  juli: 7,
  aug: 8,
  august: 8,
  agustus: 8,
  agu: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  oktober: 10,
  okt: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
  desember: 12,
  des: 12,
};

const TZ_ALIAS_TO_IANA: Array<[RegExp, string]> = [
  [/\bAmerica\/Los_Angeles\b/i, "America/Los_Angeles"],
  [/\bAmerica\/New_York\b/i, "America/New_York"],
  [/\bAmerica\/Chicago\b/i, "America/Chicago"],
  [/\bAmerica\/Denver\b/i, "America/Denver"],
  [/\bAsia\/Kolkata\b/i, "Asia/Kolkata"],
  [/\bAsia\/Calcutta\b/i, "Asia/Kolkata"],
  [/\bAsia\/Jakarta\b/i, "Asia/Jakarta"],
  [/\bAsia\/Makassar\b/i, "Asia/Makassar"],
  [/\bAsia\/Jayapura\b/i, "Asia/Jayapura"],
  [/\b(?:UTC|GMT)\s*\+\s*0?5:?30\b/i, "Asia/Kolkata"],
  [/\b(?:UTC|GMT)\s*\+\s*0?7(?::?00)?\b/i, "Asia/Jakarta"],
  [/\b(?:UTC|GMT)\s*\+\s*0?8(?::?00)?\b/i, "Asia/Makassar"],
  [/\b(?:UTC|GMT)\s*\+\s*0?9(?::?00)?\b/i, "Asia/Jayapura"],
  [/\b(PST|PDT|Pacific\s+Standard\s+Time|Pacific\s+Daylight\s+Time|Pacific\s+Time)\b/i, "America/Los_Angeles"],
  [/\b(EST|EDT|Eastern\s+Standard\s+Time|Eastern\s+Daylight\s+Time|Eastern\s+Time)\b/i, "America/New_York"],
  [/\b(CST|CDT|Central\s+Standard\s+Time|Central\s+Daylight\s+Time)\b/i, "America/Chicago"],
  [/\b(MST|MDT|Mountain\s+Standard\s+Time|Mountain\s+Daylight\s+Time)\b/i, "America/Denver"],
  [/\b(IST|India\s+Standard\s+Time)\b/i, "Asia/Kolkata"],
  [/\bWITA\b/i, "Asia/Makassar"],
  [/\bWIB\b/i, "Asia/Jakarta"],
  [/\bWIT\b/i, "Asia/Jayapura"],
  [/\b(UTC|GMT)\b(?![+-]\d)/i, "UTC"],
  [/(?<!^)\b(PT|ET|CT|MT)\b/, "__US_SHORT_TZ__"],
];

export function defaultTimezoneForCountry(country?: RfpCountry | string | null): string {
  const code = normalizeRfpCountry(country ?? "US", "US");
  if (code === "IN") return "Asia/Kolkata";
  if (code === "ID") return "Asia/Jakarta";
  return "America/New_York";
}

const dtfCache = new Map<string, Intl.DateTimeFormat>();

function getFormatterForTz(timeZone: string): Intl.DateTimeFormat {
  let fmt = dtfCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    dtfCache.set(timeZone, fmt);
  }
  return fmt;
}

function zonedWallClockToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  timeZone: string,
): Date | null {
  const checkDate = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (
    Number.isNaN(checkDate.getTime()) ||
    checkDate.getUTCFullYear() !== year ||
    checkDate.getUTCMonth() !== month - 1 ||
    checkDate.getUTCDate() !== day
  ) {
    return null;
  }

  if (timeZone === "UTC") {
    return checkDate;
  }

  const fmt = getFormatterForTz(timeZone);
  const toUtcOfParts = (ms: number): number => {
    const partsMap: Record<string, number> = {};
    for (const p of fmt.formatToParts(new Date(ms))) {
      if (p.type !== "literal") partsMap[p.type] = Number(p.value);
    }
    return Date.UTC(
      partsMap.year,
      partsMap.month - 1,
      partsMap.day,
      partsMap.hour,
      partsMap.minute,
      partsMap.second,
    );
  };

  const guess = Date.UTC(year, month - 1, day, hour, minute, second);
  const off1 = toUtcOfParts(guess) - guess;
  const cand1 = guess - off1;
  const off2 = toUtcOfParts(cand1) - cand1;
  return new Date(guess - off2);
}

function resolveTimezoneToken(
  text: string,
  country?: RfpCountry | string | null,
): { tz: string; stripped: string; explicit: boolean } {
  for (const [re, mapped] of TZ_ALIAS_TO_IANA) {
    const match = text.match(re);
    if (!match) continue;
    let resolved = mapped;
    if (mapped === "__US_SHORT_TZ__") {
      const tok = match[1];
      resolved =
        tok === "PT"
          ? "America/Los_Angeles"
          : tok === "ET"
            ? "America/New_York"
            : tok === "CT"
              ? "America/Chicago"
              : "America/Denver";
    }
    const stripped = text.replace(re, " ").replace(/\s+/g, " ").trim();
    return { tz: resolved, stripped, explicit: true };
  }
  return { tz: defaultTimezoneForCountry(country), stripped: text, explicit: false };
}

function parseTimeParts(rawTime: string): { hour: number; minute: number; second: number } | null {
  const m = rawTime.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?/i);
  if (!m) return null;
  let hour = Number.parseInt(m[1], 10);
  const minute = Number.parseInt(m[2], 10);
  const second = m[3] ? Number.parseInt(m[3], 10) : 0;
  const meridiem = m[4]?.toUpperCase();
  if (minute < 0 || minute > 59 || second < 0 || second > 59) return null;
  if (meridiem) {
    if (hour < 1 || hour > 12) return null;
    if (meridiem === "AM") {
      if (hour === 12) hour = 0;
    } else if (meridiem === "PM") {
      if (hour !== 12) hour += 12;
    }
  } else if (hour < 0 || hour > 23) {
    return null;
  }
  return { hour, minute, second };
}

export type ParsedDeadlineResult = {
  utc: Date | null;
  tz: string;
  display: string;
  isVerifiedHint: boolean;
};

const OPEN_DEADLINE_RE =
  /^(?:open(?:\s*\/\s*continuous)?(?:\s*\(rfi\))?|continuous(?:\s*\/\s*open)?|rolling|ongoing|no\s+(?:fixed\s+)?deadline|until\s+filled|tbd|n\/?a|none|not\s+(?:specified|disclosed|posted))$/i;

/**
 * Parses multilingual procurement deadlines (US PST/PDT/PT/EST/EDT, India IST, Indonesia WIB/WITA/WIT)
 * into real UTC instants respecting US DST rules via Intl.DateTimeFormat.
 */
export function parseDeadlineWithTimezone(
  rawText: string | null | undefined,
  country?: RfpCountry | string | null,
): ParsedDeadlineResult {
  const display = String(rawText ?? "")
    .trim()
    .replace(/\s+/g, " ");
  const fallbackTz = defaultTimezoneForCountry(country);

  if (!display || OPEN_DEADLINE_RE.test(display)) {
    return {
      utc: null,
      tz: fallbackTz,
      display: display || "Open / Continuous",
      isVerifiedHint: false,
    };
  }

  const hasUncertaintyCue = /\b(unverified|tentative|approx(?:imate)?|estimated|pending|tbd|unknown)\b/i.test(
    display,
  );

  // 1. Direct ISO-8601 with explicit Z or numeric offset (e.g. 2026-12-18T17:00:00-08:00 or ...Z)
  const isoOffsetMatch = display.match(
    /^(\d{4})-(\d{2})-(\d{2})[T\s](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})$/i,
  );
  if (isoOffsetMatch) {
    const parsed = new Date(display);
    if (!Number.isNaN(parsed.getTime())) {
      const offsetStr = isoOffsetMatch[7].toUpperCase();
      let tz = "UTC";
      if (offsetStr === "+05:30" || offsetStr === "+0530") tz = "Asia/Kolkata";
      else if (offsetStr === "+07:00" || offsetStr === "+0700") tz = "Asia/Jakarta";
      else if (offsetStr === "+08:00" || offsetStr === "+0800") tz = "Asia/Makassar";
      else if (offsetStr === "+09:00" || offsetStr === "+0900") tz = "Asia/Jayapura";
      else if (offsetStr !== "Z") tz = fallbackTz;
      return {
        utc: parsed,
        tz,
        display,
        isVerifiedHint: !hasUncertaintyCue,
      };
    }
  }

  const cleanedForParse = display
    .replace(/\((?:unverified|tentative|approx(?:imate)?|estimated|rfi|verified|local)\)/gi, " ")
    .replace(/\bat\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

  const { tz, stripped } = resolveTimezoneToken(cleanedForParse, country);

  let year: number | null = null;
  let month: number | null = null;
  let day: number | null = null;
  let dateRemainder = stripped;

  // 2a. YYYY-MM-DD or YYYY/MM/DD
  const ymd = stripped.match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (ymd) {
    year = Number.parseInt(ymd[1], 10);
    month = Number.parseInt(ymd[2], 10);
    day = Number.parseInt(ymd[3], 10);
    dateRemainder = stripped.replace(ymd[0], " ");
  }

  // 2b. DD-MMM-YYYY or DD MMM YYYY (English & Indonesian month names)
  if (year === null) {
    const dmyText = stripped.match(/\b(\d{1,2})[\s-]+([a-zA-Z]+)[\s,.-]+(\d{4})\b/);
    if (dmyText) {
      const mNum = MONTH_NAME_MAP[dmyText[2].toLowerCase()];
      if (mNum) {
        day = Number.parseInt(dmyText[1], 10);
        month = mNum;
        year = Number.parseInt(dmyText[3], 10);
        dateRemainder = stripped.replace(dmyText[0], " ");
      }
    }
  }

  // 2c. MMM DD, YYYY (US natural month-first)
  if (year === null) {
    const mdyText = stripped.match(/\b([a-zA-Z]+)\s+(\d{1,2})(?:st|nd|rd|th)?[\s,]+(\d{4})\b/);
    if (mdyText) {
      const mNum = MONTH_NAME_MAP[mdyText[1].toLowerCase()];
      if (mNum) {
        month = mNum;
        day = Number.parseInt(mdyText[2], 10);
        year = Number.parseInt(mdyText[3], 10);
        dateRemainder = stripped.replace(mdyText[0], " ");
      }
    }
  }

  // 2d. Numeric DD/MM/YYYY or MM/DD/YYYY or DD-MM-YYYY
  if (year === null) {
    const numDate = stripped.match(/\b(\d{1,2})[-/](\d{1,2})[-/](\d{4})\b/);
    if (numDate) {
      const p1 = Number.parseInt(numDate[1], 10);
      const p2 = Number.parseInt(numDate[2], 10);
      year = Number.parseInt(numDate[3], 10);
      const normalizedCountry = normalizeRfpCountry(country ?? "US", "US");
      if (p1 > 12) {
        day = p1;
        month = p2;
      } else if (p2 > 12) {
        month = p1;
        day = p2;
      } else if (normalizedCountry === "US") {
        month = p1;
        day = p2;
      } else {
        day = p1;
        month = p2;
      }
      dateRemainder = stripped.replace(numDate[0], " ");
    }
  }

  if (year === null || month === null || day === null) {
    return {
      utc: null,
      tz,
      display,
      isVerifiedHint: false,
    };
  }

  const timeParts = parseTimeParts(dateRemainder);
  const hasExplicitTime = timeParts !== null;
  const hour = timeParts ? timeParts.hour : 23;
  const minute = timeParts ? timeParts.minute : 59;
  const second = timeParts ? timeParts.second : 0;

  const utc = zonedWallClockToUtc(year, month, day, hour, minute, second, tz);
  if (!utc) {
    return {
      utc: null,
      tz,
      display,
      isVerifiedHint: false,
    };
  }

  return {
    utc,
    tz,
    display,
    isVerifiedHint: hasExplicitTime && !hasUncertaintyCue,
  };
}

const TEN_DAYS_MS = 10 * 24 * 60 * 60 * 1000;

/**
 * Flags opportunities discovered within <= 10 days of their submission deadline (or explicitly tagged late).
 */
export function computeIsLateDiscovery(params: {
  taggedLate?: boolean | string | null;
  deadlineUtc?: Date | string | null;
  firstSeenAt?: Date | string | null;
}): boolean {
  if (typeof params.taggedLate === "boolean") {
    if (params.taggedLate) return true;
  } else if (typeof params.taggedLate === "string") {
    const trimmed = params.taggedLate.trim();
    if (trimmed && !/^(no|false|n|0|none)$/i.test(trimmed)) {
      if (/^(yes|true|y|1)$/i.test(trimmed) || /\blate\b/i.test(trimmed)) {
        return true;
      }
    }
  }

  if (!params.deadlineUtc) return false;
  const deadline = params.deadlineUtc instanceof Date ? params.deadlineUtc : new Date(params.deadlineUtc);
  if (Number.isNaN(deadline.getTime())) return false;

  const firstSeen = params.firstSeenAt
    ? params.firstSeenAt instanceof Date
      ? params.firstSeenAt
      : new Date(params.firstSeenAt)
    : new Date();
  if (Number.isNaN(firstSeen.getTime())) return false;

  return deadline.getTime() - firstSeen.getTime() <= TEN_DAYS_MS;
}

const RFP_TRACKING_QUERY_PARAMS = new Set([
  "fbclid",
  "gclid",
  "dclid",
  "msclkid",
  "mc_cid",
  "mc_eid",
  "ocid",
  "cmpid",
  "_hsenc",
  "_hsmi",
  "mkt_tok",
  "yclid",
  "igshid",
]);

/**
 * Normalizes an HTTP(S) procurement URL (lowercase host, strip www., drop tracking params, sort query keys).
 * Returns "" when raw input is empty or non-URL status prose (e.g. "No direct portal link posted").
 */
export function canonicalizeRfpUrl(raw: string | null | undefined): string {
  const cleaned = String(raw ?? "").trim();
  if (!cleaned || !/^https?:\/\//i.test(cleaned)) return "";

  let parsed: URL;
  try {
    parsed = new URL(cleaned);
  } catch {
    return "";
  }

  const protocol = parsed.protocol.toLowerCase();
  if (protocol !== "http:" && protocol !== "https:") return "";
  if (!parsed.hostname || (!parsed.hostname.includes(".") && parsed.hostname !== "localhost")) {
    return "";
  }

  parsed.protocol = protocol;
  parsed.hostname = parsed.hostname.toLowerCase().replace(/^www\./, "");
  parsed.hash = "";

  for (const key of [...parsed.searchParams.keys()]) {
    const low = key.toLowerCase();
    if (low.startsWith("utm_") || RFP_TRACKING_QUERY_PARAMS.has(low)) {
      parsed.searchParams.delete(key);
    }
  }

  const sorted = [...parsed.searchParams.entries()].sort(([k1, v1], [k2, v2]) =>
    k1 === k2 ? v1.localeCompare(v2) : k1.localeCompare(k2),
  );
  parsed.search = "";
  for (const [k, v] of sorted) parsed.searchParams.append(k, v);

  let out = parsed.toString();
  if (parsed.pathname.length > 1 && parsed.pathname.endsWith("/")) {
    out = out.replace(/\/(\?|$)/, "$1");
  }
  return out;
}

/**
 * Returns SHA-256 hex digest of a canonicalized HTTP(S) URL, or "" if input is not a valid URL.
 */
export function hashUrl(url: string | null | undefined): string {
  const canonical = canonicalizeRfpUrl(url);
  if (!canonical) return "";
  return createHash("sha256").update(canonical).digest("hex");
}

/**
 * Resolves the canonical URL hash preferring `officialSourceUrl` and falling back cleanly to `aggregatorUrl`
 * when `officialSourceUrl` is empty or contains non-URL status text.
 */
export function computeCanonicalUrlHash(
  officialSourceUrl: string | null | undefined,
  aggregatorUrl?: string | null | undefined,
): string {
  const chosen = canonicalizeRfpUrl(officialSourceUrl) || canonicalizeRfpUrl(aggregatorUrl);
  return chosen ? createHash("sha256").update(chosen).digest("hex") : "";
}

/**
 * Neutralizes spreadsheet formula injection triggers (`^[=+\-@\t\r]`) cleanly for both .xlsx string cells and .csv.
 * Idempotent: already-escaped strings starting with `'` are preserved without double-escaping.
 */
export function sanitizeSpreadsheetCell(
  val: string | number | boolean | Date | null | undefined,
): string {
  if (val === null || val === undefined) return "";
  const raw = val instanceof Date ? val.toISOString() : String(val);
  if (/^[=+\-@\t\r]/.test(raw)) {
    return `'${raw}`;
  }
  return raw;
}

const IT_CYBER_CONTEXT_RESCUE_RE =
  /\b(?:ransomware|cyber\s+recovery|cyber\s+resilien|veeam|rubrik|cohesity|commvault|zerto|netbackup|acronis|resoc|immutable\s+backup|air[\s-]?gap(?:ped)?\s+(?:backup|recovery|vault)|active\s+directory|virtual\s+machine|vmware|hyper-v|cloud\s+infrastructure|siem|soar|crowdstrike|sentinelone)\b/i;

/**
 * Strips physical, clinical, aviation, and financial-audit homonyms before IT/cyber keyword matching
 * so non-IT terms ("Class 100 Cleanroom", "BACKUP FLIGHT DISPL", "SOC 1 Type 2", "Dental EDR",
 * "Auxiliary Water Supply (AWS)") do not falsely trigger cyber-resilience tags or fit scores.
 */
export function stripPhysicalRfpAmbiguities(text: string): string {
  const source = String(text ?? "");
  let out = source
    .replace(/\b(?:auxiliary\s+)?water\s+supply\s*\(?\s*aws\s*\)?/gi, " ")
    .replace(
      /\bbackup\s+(?:flight\s+displ\w*|display|camera|sensor|mirror|brake|hydraulic|actuator|instrument\w*|alarm|horn|light|lamp|debris|generator|power|battery|water|valve|pump|intake|structure|facility|diesel|engine|tank|supply)s?\b/gi,
      " ",
    )
    .replace(/\bhull\/backup\b/gi, " ")
    .replace(/\b(?:bulk\s+fuel|fuel|water|cold|grain|chemical)\s+storage(?:\s+tanks?)?\b/gi, " ")
    .replace(
      /\b(?:systems?\s+operational\s+controls?|service\s+organization\s+controls?)\s*\(?soc\)?(?:\s*[123](?:\s+type\s*(?:i|ii|iii|1|2|3))?)?/gi,
      " ",
    )
    .replace(/\bsoc\s*[123](?:\s+type\s*(?:i|ii|iii|1|2|3)|\s+(?:report|audit|assessment|attestation|examination))?\b/gi, " ")
    .replace(/\bsoc\s+type\s*(?:i|ii|iii|1|2|3)\b/gi, " ")
    .replace(/\b(?:electronic|enterprise)\s+dental\s+records?\s*(?:\(\s*edr\s*\))?/gi, " ")
    .replace(
      /\bedr\b(?=.{0,90}\b(?:dental|dentist|clinical\s+record|patient\s+record|oral\s+health)\b)/gi,
      " ",
    )
    .replace(
      /\b(?:dental|dentist|clinical\s+record|oral\s+health)\b.{0,90}\bedr\b/gi,
      " ",
    )
    .replace(
      /\b(?:class\s+(?:1|10|100|1000|10000|100k?)|iso\s+class\s*[3-8]|sterile|pharmaceutical|pharmacy|semiconductor|microelectronics?|laboratory|lab|modular|usp\s*(?:797|800)|hepa|ulpa|laminar\s+airflow)\s+(?:[a-z0-9-]+\s+){0,3}?clean[\s-]?rooms?\b/gi,
      " ",
    )
    .replace(
      /\bclean[\s-]?rooms?\s+(?:services?|calibration|certification|testing|cleaning|construction|renovation|hvac|airflow|gowning|supplies|equipment|facility|facilities)\b/gi,
      " ",
    );

  if (
    /\b(?:pharmacy|laminar\s+airflow|usp\s*(?:797|800)|particle\s+count(?:er|ing)|clean[\s-]?room\s+garment|gowning|calibration\s+verification)\b/i.test(
      source,
    ) &&
    !IT_CYBER_CONTEXT_RESCUE_RE.test(source)
  ) {
    out = out.replace(/\bclean[\s-]?rooms?\b/gi, " ");
  }
  return out;
}

/**
 * Returns true when an opportunity is physically oriented (cleanroom lab/pharmacy, aviation part,
 * DLA component supply with DFARS CMMC boilerplate, or civil construction DR) rather than IT/cyber.
 */
export function detectNonItPhysicalHomonym(title: string, text: string): {
  isNonIt: boolean;
  reason: string;
} {
  const cleanTitle = String(title ?? "").trim();
  const combined = `${cleanTitle}\n${String(text ?? "")}`;
  const hasExplicitItCyber = IT_CYBER_CONTEXT_RESCUE_RE.test(combined);

  if (
    !hasExplicitItCyber &&
    /\b(?:class\s+(?:1|10|100|1000|10000|100k?)\s+clean[\s-]?room|laminar\s+airflow|usp\s*(?:797|800)|certification\s+services?\s+for\s+pharmacy|clean[\s-]?room\s+(?:services?|calibration|certification|hvac|gowning))\b/i.test(
      combined,
    )
  ) {
    return {
      isNonIt: true,
      reason:
        "Physical cleanroom facility/laboratory or pharmacy airflow calibration solicitation — not cyber cleanroom recovery.",
    };
  }

  if (
    !hasExplicitItCyber &&
    /\bbackup\s+(?:flight\s+displ\w*|display|camera|sensor|mirror|brake|hydraulic|actuator|instrument\w*|alarm|horn|light|lamp)\b/i.test(
      combined,
    )
  ) {
    return {
      isNonIt: true,
      reason:
        "Physical avionics/mechanical backup hardware part — not enterprise data backup or cyber recovery.",
    };
  }

  if (
    !hasExplicitItCyber &&
    !(/\b(?:security\s+operations\s+cent(?:er|re)|24\s*[x×]\s*7\s+soc|managed\s+soc|\bsiem\b|\bsoar\b)\b/i.test(
      combined,
    )) &&
    /\b(?:systems?\s+operational\s+controls?|service\s+organization\s+controls?)\s*\(?soc\)?(?:\s*[123])?|\bsoc\s*[123]\s+type\s*(?:i|ii|iii|1|2|3)\b/i.test(
      combined,
    )
  ) {
    return {
      isNonIt: true,
      reason:
        "Financial/internal-control SOC 1/2/3 CPA audit attestation — not a Security Operations Center (SOC) or ResOC telemetry platform.",
    };
  }

  const hasDlaBoilerplate =
    /\b(?:item\s+unique\s+identification\s+and\s+valuation|inspection\s+and\s+acceptance\s*-\s*short\s+version|wide\s+area\s+workflow\s+payment\s+instructions|transportation\s+of\s+supplies\s+by\s+sea|fms\s+delivery\s+and\s+shipping)\b/i.test(
      combined,
    );
  const hasDlaPartTitle =
    /^(?:backplane\s+assembly|electronic\s+componen\w*|power\s+supply|transmitter\s*,\s*pressur\w*|circuit\s+card\s+assemb\w*|gage\s*,|thermometer\s*,|headset\s*,|mount\s*,\s*resilient\w*|control\s*,\s*i\/o\s+plate|15--\s*firewall\s*,\s*fuselage|backup\s+flight\s+displ\w*)/i.test(
      cleanTitle,
    ) ||
    /\b(?:334412|33441\d|335\d{3}|332\d{3}|333\d{3}|336\d{3})\b/.test(combined);
  if (
    !hasExplicitItCyber &&
    (hasDlaPartTitle || (hasDlaBoilerplate && !/\b(?:software|cyber\s+resilien|disaster\s+recovery|backup|siem|mdr)\b/i.test(cleanTitle)))
  ) {
    return {
      isNonIt: true,
      reason:
        "Defense logistics / mechanical/electronic hardware spare-part procurement with standard CMMC/DFARS supplier clauses — outside MeshDefend enterprise IT software scope.",
    };
  }

  if (
    !hasExplicitItCyber &&
    !/\b(?:it\s+disaster\s+recovery|data\s+center|server|network|cloud|software|database|cyber|backup)\b/i.test(
      combined,
    ) &&
    (/^c--\s*disaster\s+recovery\b/i.test(cleanTitle) ||
      /\bforest\s+service\b.*\bdisaster\s+recovery\s+architecture\s*(?:&|and)\s*engineering\b/i.test(combined))
  ) {
    return {
      isNonIt: true,
      reason:
        "Civil / architectural & engineering disaster-recovery construction scope (PSC C--) — not IT disaster recovery or business resilience software.",
    };
  }

  if (
    !hasExplicitItCyber &&
    /\b(?:sensitive\s+compartmented\s+information\s+facility|\bt?-?scif\b|turnkey\s+secure\s+(?:space|facility|room|enclosure)|secure\s+area\s+enclosure|modular\s+(?:vault|scif|enclosure))\b/i.test(
      combined,
    ) &&
    /\b(?:interior|building|planning,?\s*design,?\s*build|design[\s,-]+build|turnkey|construction|accreditation|acoustic|tempest)\b/i.test(
      combined,
    )
  ) {
    return {
      isNonIt: true,
      reason:
        "Physical SCIF / turnkey secure-space facility construction & accreditation scope — not enterprise IT cyber resilience software.",
    };
  }

  return { isNonIt: false, reason: "" };
}

/**
 * Returns true when an IT tender is strictly commodity license/warranty/maintenance renewal
 * rather than multi-vendor resilience orchestration, dependency mapping, or readiness assessment.
 */
export function isCommodityBackupOrSecurityRenewal(title: string, text: string): boolean {
  const combined = `${String(title ?? "")} ${String(text ?? "")}`;
  const looksRenewalOrLicense =
    /\b(?:additional\s+\d+\s*(?:tb|pb|gb)\s+capacity\s+backup\s+software\s+license|backup\s+software\s+license|license\s+renewal\s+only|software\s+subscription\s+licen[cs]e|renewal\s+(?:garansi|subscription\s+warranty|warranty|amc)|maintenance\s+system\s+backup)\b/i.test(
      combined,
    );
  const asksResilienceOrObs =
    /\b(?:observability|dependency\s+mapping|application\s+dependency|business\s+impact\s+analysis|\bbia\b|crown\s+jewels|clean[\s-]?room\s+recovery|recovery\s+(?:readiness|orchestration|drill|validation)|resoc|agentic)\b/i.test(
      combined,
    );
  return looksRenewalOrLicense && !asksResilienceOrObs;
}

/**
 * Cleans scraped `[Page N]`, repeated agency prefixes, and FAR/DFARS table-pipe noise into readable prose.
 */
export function cleanRfpDisplaySnippet(
  raw: string,
  title?: string,
  buyerOrg?: string,
  maxLen = 320,
): string {
  let out = String(raw ?? "")
    .replace(/\[Page\s+\d+\]\s*/gi, "")
    .replace(/\*THIS IS A SOURCES SOUGHT ONLY\.[^*]*\*/gi, "")
    .replace(/\|{2,}/g, " ")
    .replace(/\|[^|\n]{0,40}\|/g, " ");

  if (title) {
    const escapedTitle = title.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (escapedTitle) {
      out = out.replace(new RegExp(`^\\s*${escapedTitle}\\s*`, "i"), "");
    }
  }
  if (buyerOrg) {
    const escapedBuyer = buyerOrg.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (escapedBuyer) {
      out = out.replace(new RegExp(`(?:Agency|Buyer)\\s*:\\s*${escapedBuyer}\\s*`, "gi"), "");
    }
  } else {
    out = out.replace(/(?:Agency|Buyer)\s*:\s*[^\n]{2,120}(?=\s{2,}|$)/i, "");
  }

  out = out.replace(/\s+/g, " ").trim();
  if (!out) return "";
  return out.length > maxLen ? `${out.slice(0, maxLen).trimEnd()}…` : out;
}
