import { createHash, randomUUID } from "node:crypto";
import type { Pool } from "pg";
import {
  canonicalizeRfpUrl,
  computeIsLateDiscovery,
  type RequirementClause,
  type RfpDeepAnalysisStatus,
  type RfpDeepAnalysisSummary,
  type RfpDocumentRecord,
  type RfpOpportunityRecord,
} from "../lib/rfp-contracts.js";
import type { ExtractedPdfPage } from "../lib/rfp-pdf.js";
import {
  buildProposalAnalysisBatches,
  extractRfpDocumentBuffer,
  inferProposalDocRole,
  paginateLogicalText,
  splitProposalIntoSections,
  type ExtractedProposalDocument,
  type ProposalSection,
} from "../lib/rfp-proposal-parser.js";
import {
  DEFAULT_MAX_PDF_BYTES,
  isValidPdfMagicBytes,
  SsrfBlockedError,
  ssrfSafeFetch,
  validatePublicUrlWithDns,
  type DnsLookupFn,
} from "../lib/rfp-ssrf.js";
import {
  analyzeProposalClausesMapPhase,
  loadProposalCapabilitySnapshot,
  reduceProposalClausesToFit,
  synthesizeProposalVerdictWithAi,
  type ClauseBatchLlmFn,
  type ProposalVerdictAiFn,
} from "./rfp-proposal-reasoner.js";

const DEFAULT_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const BOT_OR_AUTH_BLOCK_RE =
  /\b(?:captcha|recaptcha|g-recaptcha|hcaptcha|cf-turnstile|turnstile|verify\s+you\s+are\s+human|human\s+visitor|prevent\s+automated\s+spam|what\s+code\s+is\s+in\s+the\s+image|support\s+id\s+is:|just\s+a\s+moment\.\.\.|attention\s+required!\s*\|\s*cloudflare|sign\s+in\s+to\s+continue|please\s+login|access\s+denied)\b/i;

export type AnalyzeOpportunityProposalOpts = {
  force?: boolean;
  reanalyzeLlm?: boolean;
  mockLlm?: boolean;
  extraUrls?: string[];
  uploadedDoc?: {
    filename: string;
    sourceUrl: string;
    mimeType?: string;
    extracted: ExtractedProposalDocument;
  };
  maxAttachments?: number;
  fetchFn?: typeof fetch;
  dnsLookup?: DnsLookupFn;
  customClauseLlmFn?: ClauseBatchLlmFn;
  customVerdictLlmFn?: ProposalVerdictAiFn;
  ownerOid?: string;
};

export type AnalyzeOpportunityProposalResult = {
  opportunity: RfpOpportunityRecord;
  documents: RfpDocumentRecord[];
  summary: RfpDeepAnalysisSummary;
  status: RfpDeepAnalysisStatus;
  reusedCache: boolean;
  warnings: string[];
};

function filenameFromUrl(urlStr: string, contentDisposition?: string | null): string {
  if (contentDisposition) {
    const m = /filename\*?=(?:UTF-8''|["']?)([^"';\n]+)/i.exec(contentDisposition);
    if (m?.[1]) {
      try {
        return decodeURIComponent(m[1].trim()).slice(0, 180);
      } catch {
        return m[1].trim().slice(0, 180);
      }
    }
  }
  try {
    const u = new URL(urlStr);
    const seg = u.pathname.split("/").filter(Boolean).pop() || u.hostname;
    return decodeURIComponent(seg).slice(0, 180);
  } catch {
    return "solicitation-document";
  }
}

function isPriorityDownloadUrl(url: string): number {
  const low = url.toLowerCase();
  if (/\.pdf(?:$|[?#])/i.test(low)) return 100;
  if (/\/resources\/files\/.*\/download/i.test(low)) return 95;
  if (/\.docx?(?:$|[?#])/i.test(low)) return 90;
  if (/\.xlsx?(?:$|[?#])/i.test(low)) return 85;
  if (/sam\.gov\/opp\//i.test(low)) return 80;
  if (/rbi\.org\.in|sbi\.bank\.in|washingtonapex\.org|cityrecord\.nyc\.gov|grants\.gov/i.test(low)) return 75;
  if (/^storage:\/\//i.test(low)) return 0;
  return 40;
}

function parseSamOppId(url: string): string | null {
  const m = /sam\.gov\/opp\/([a-z0-9]+)\/view/i.exec(url);
  return m?.[1] ?? null;
}

async function fetchSamGovPackage(
  oppId: string,
  opts: { fetchFn?: typeof fetch; dnsLookup?: DnsLookupFn },
): Promise<{ descriptionText: string; resourceUrls: string[]; noticeMetaText: string }> {
  const apiUrl = `https://sam.gov/api/prod/opps/v2/opportunities/${encodeURIComponent(oppId)}`;
  const res = await ssrfSafeFetch(apiUrl, {
    fetchFn: opts.fetchFn,
    dnsLookup: opts.dnsLookup,
    timeoutMs: 12_000,
    maxBytes: 4 * 1024 * 1024,
    headers: { "User-Agent": DEFAULT_UA, Accept: "application/json,*/*" },
  });
  if (!res.ok) {
    throw new Error(`SAM.gov API HTTP ${res.status}`);
  }
  const det = JSON.parse(res.body.toString("utf8"));
  const descParts: string[] = [];

  const title = String(det?.title ?? det?.data2?.title ?? "").trim();
  const solNum = String(det?.solicitationNumber ?? det?.data2?.solicitationNumber ?? "").trim();
  if (title) descParts.push(`Solicitation Title: ${title}${solNum ? ` (${solNum})` : ""}`);

  const rawBody = String(det?.description?.[0]?.body ?? det?.data2?.description ?? "");
  if (rawBody.trim()) {
    const cleanBody = rawBody
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(?:p|div|li|tr|h[1-6])>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/[ \t]+/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    descParts.push(cleanBody);
  }

  const pocs = Array.isArray(det?.data2?.pointOfContact)
    ? det.data2.pointOfContact
    : Array.isArray(det?.pointOfContact)
      ? det.pointOfContact
      : [];
  const pocText = pocs
    .map((p: any) => [p?.fullName, p?.title, p?.email, p?.phone].filter(Boolean).join(" · "))
    .filter(Boolean)
    .join("\n");
  if (pocText) descParts.push(`Points of Contact:\n${pocText}`);

  const linksRaw = Array.isArray(det?.data2?.resourceLinks)
    ? det.data2.resourceLinks
    : Array.isArray(det?.resourceLinks)
      ? det.resourceLinks
      : [];
  const resourceUrls: string[] = [];
  for (const l of linksRaw) {
    const candidate = typeof l === "string" ? l : String(l?.url ?? "");
    const clean = canonicalizeRfpUrl(candidate);
    if (clean && !resourceUrls.includes(clean)) resourceUrls.push(clean);
  }

  return {
    descriptionText: descParts.join("\n\n").trim(),
    resourceUrls,
    noticeMetaText: pocText,
  };
}

function resolvePortalFetchUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.hostname.toLowerCase() === "sebi.gov.in" && /^\/sebi_data\//i.test(parsed.pathname)) {
      parsed.hostname = "www.sebi.gov.in";
      return parsed.toString();
    }
  } catch {
    // Fall through cleanly
  }
  return rawUrl;
}

function parseWorldBankNoticeId(url: string): string | null {
  const m = /projects\.worldbank\.org\/.*\/procurement-detail\/(OP\d{4,12})/i.exec(url);
  return m?.[1]?.toUpperCase() ?? null;
}

async function fetchWorldBankNoticePackage(
  wbId: string,
  opts: { fetchFn?: typeof fetch; dnsLookup?: DnsLookupFn },
): Promise<{ descriptionText: string; noticeMetaText: string }> {
  const apiUrl = `https://search.worldbank.org/api/v2/procnotices?format=json&id=${encodeURIComponent(wbId)}`;
  const res = await ssrfSafeFetch(apiUrl, {
    fetchFn: opts.fetchFn,
    dnsLookup: opts.dnsLookup,
    timeoutMs: 12_000,
    maxBytes: 2 * 1024 * 1024,
    headers: { "User-Agent": DEFAULT_UA, Accept: "application/json,*/*" },
  });
  if (!res.ok) {
    throw new Error(`World Bank API HTTP ${res.status}`);
  }
  const payload = JSON.parse(res.body.toString("utf8")) as { procnotices?: Array<Record<string, unknown>> };
  const notice = Array.isArray(payload?.procnotices) ? payload.procnotices[0] : null;
  if (!notice) {
    return { descriptionText: "", noticeMetaText: "" };
  }

  const parts: string[] = [];
  const bidDesc = String(notice.bid_description ?? "").trim();
  const projectName = String(notice.project_name ?? "").trim();
  const refNo = String(notice.bid_reference_no ?? wbId).trim();
  if (bidDesc || projectName) {
    parts.push(`Notice Title: ${bidDesc || projectName} (${refNo})`);
  }
  if (projectName) parts.push(`Project: ${projectName} (${String(notice.project_id ?? "").trim()})`);
  if (notice.notice_type || notice.procurement_method_name) {
    parts.push(`Procurement Method: ${String(notice.notice_type ?? "")} · ${String(notice.procurement_method_name ?? "")}`);
  }
  if (notice.submission_deadline_date) {
    parts.push(`Submission Deadline: ${String(notice.submission_deadline_date).slice(0, 10)} ${String(notice.submission_deadline_time ?? "").trim()}`);
  }

  const rawBody = String(notice.notice_text ?? "").trim();
  if (rawBody) {
    const cleanBody = rawBody
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(?:p|div|li|tr|h[1-6])>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/[ \t]+/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    if (cleanBody) parts.push(cleanBody);
  }

  const contactBits = [
    notice.contact_organization,
    notice.contact_name,
    notice.contact_email,
    notice.contact_phone_no,
    notice.contact_address,
  ]
    .map((x) => String(x ?? "").trim())
    .filter(Boolean);
  const contactText = contactBits.join(" · ");
  if (contactText) parts.push(`Contact: ${contactText}`);

  return { descriptionText: parts.join("\n\n").trim(), noticeMetaText: contactText };
}

function extractTendersPlusDetailText(html: string): string | null {
  const ngMatch = /<script[^>]+id=["']ng-state["'][^>]*>([\s\S]*?)<\/script>/i.exec(html);
  if (!ngMatch) return null;
  try {
    const state = JSON.parse(ngMatch[1]) as Record<string, any>;
    for (const k of Object.keys(state)) {
      const body = state[k]?.body;
      if (body && typeof body === "object" && (body.tenderId || body.summary)) {
        const lines = [
          body.tenderId ? `Tender ID: ${body.tenderId}` : "",
          body.organization_chain ? `Organization: ${body.organization_chain}` : body.organization_name ? `Organization: ${body.organization_name}` : "",
          body.ministry ? `Ministry: ${body.ministry}` : "",
          body.authority_address ? `Authority Address: ${body.authority_address}` : "",
          body.summary ? `Scope & Summary: ${String(body.summary).trim()}` : "",
          body.product_category ? `Product / Category: ${body.product_category}` : "",
          body.tender_type ? `Bid Type: ${body.tender_type}` : "",
          body.general_technical_evaluation_allowed ? `Evaluation: ${body.general_technical_evaluation_allowed}` : "",
          body.startDate || body.endDate ? `Dates: Opening ${body.startDate || "N/A"} · Closing ${body.endDate || "N/A"}` : "",
          body.estimated_bid_value ? `Estimated Bid Value (Aggregator Hint): ${body.estimated_bid_value}` : "",
          body.tender_url ? `Portal Reference: ${body.tender_url}` : "",
        ].filter(Boolean);
        return lines.length >= 2 ? lines.join("\n") : null;
      }
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Persists or updates a parsed document inside `rfp_documents` cleanly.
 */
export async function upsertRfpDocumentRow(
  db: Pool,
  doc: {
    opportunityId: string;
    sourceUrl: string;
    filename: string;
    docRole: RfpDocumentRecord["doc_role"];
    mimeType: string;
    docSha256: string;
    pageCount: number;
    ocrNeeded: boolean;
    fetchStatus: RfpDocumentRecord["fetch_status"];
    fetchError?: string;
    pagesJson?: ExtractedPdfPage[];
    sectionsJson?: Array<{
      section_id: string;
      section_ref: string;
      section_type: string;
      page_start: number;
      page_end: number;
      char_count: number;
    }>;
    rawMeta?: Record<string, unknown>;
    analyzedAt?: Date | null;
  },
): Promise<RfpDocumentRecord | null> {
  try {
    const res = await db.query<RfpDocumentRecord>(
      `INSERT INTO rfp_documents (
         id, opportunity_id, source_url, filename, doc_role, mime_type,
         doc_sha256, page_count, ocr_needed, fetch_status, fetch_error,
         pages_json, sections_json, raw_meta, analyzed_at, updated_at
       )
       VALUES (
         $1::uuid, $2::uuid, $3, $4, $5, $6,
         $7, $8, $9, $10, $11,
         $12::jsonb, $13::jsonb, $14::jsonb, $15::timestamptz, NOW()
       )
       ON CONFLICT (opportunity_id, source_url) DO UPDATE
         SET filename = CASE WHEN EXCLUDED.filename <> '' THEN EXCLUDED.filename ELSE rfp_documents.filename END,
             doc_role = EXCLUDED.doc_role,
             mime_type = EXCLUDED.mime_type,
             doc_sha256 = CASE WHEN EXCLUDED.doc_sha256 <> '' THEN EXCLUDED.doc_sha256 ELSE rfp_documents.doc_sha256 END,
             page_count = GREATEST(EXCLUDED.page_count, rfp_documents.page_count),
             ocr_needed = EXCLUDED.ocr_needed,
             fetch_status = EXCLUDED.fetch_status,
             fetch_error = EXCLUDED.fetch_error,
             pages_json = CASE WHEN jsonb_array_length(EXCLUDED.pages_json) > 0 THEN EXCLUDED.pages_json ELSE rfp_documents.pages_json END,
             sections_json = CASE WHEN jsonb_array_length(EXCLUDED.sections_json) > 0 THEN EXCLUDED.sections_json ELSE rfp_documents.sections_json END,
             raw_meta = rfp_documents.raw_meta || EXCLUDED.raw_meta,
             analyzed_at = COALESCE(EXCLUDED.analyzed_at, rfp_documents.analyzed_at),
             updated_at = NOW()
       RETURNING id::text AS id, opportunity_id::text AS opportunity_id, source_url, filename, doc_role,
                 mime_type, doc_sha256, page_count, ocr_needed, fetch_status, fetch_error,
                 analyzed_at, created_at, updated_at`,
      [
        randomUUID(),
        doc.opportunityId,
        doc.sourceUrl,
        doc.filename.slice(0, 240),
        doc.docRole,
        doc.mimeType.slice(0, 120),
        doc.docSha256,
        doc.pageCount,
        doc.ocrNeeded,
        doc.fetchStatus,
        (doc.fetchError ?? "").slice(0, 400),
        JSON.stringify((doc.pagesJson ?? []).slice(0, 200)),
        JSON.stringify((doc.sectionsJson ?? []).slice(0, 150)),
        JSON.stringify(doc.rawMeta ?? {}),
        doc.analyzedAt ? doc.analyzedAt.toISOString() : null,
      ],
    );
    return res.rows[0] ?? null;
  } catch {
    return null;
  }
}

/**
 * Full end-to-end Deep Proposal Reader:
 * 1. Collects all linked documents + portal API bodies + previously uploaded files for this RFP
 * 2. Downloads & parses uncached `.pdf`, `.docx`, `.xlsx`, and HTML notice pages safely (with OCR & CAPTCHA gating)
 * 3. Runs deterministic hierarchical section splitting + batched Map-Reduce MeshDefend fit evaluation
 * 4. Verifies verbatim quotes & page numbers, scores overall bid fit deterministically, and persists results
 */
export async function analyzeOpportunityProposal(
  db: Pool,
  opportunityId: string,
  opts: AnalyzeOpportunityProposalOpts = {},
): Promise<AnalyzeOpportunityProposalResult> {
  const warnings: string[] = [];
  const oppRes = await db.query<RfpOpportunityRecord>(
    `SELECT * FROM rfp_opportunities WHERE id = $1::uuid`,
    [opportunityId],
  );
  const existing = oppRes.rows[0];
  if (!existing) {
    throw new Error(`RFP opportunity ${opportunityId} not found.`);
  }

  // Mark status as running atomically (safe best-effort on mock DBs)
  await db
    .query(
      `UPDATE rfp_opportunities SET deep_analysis_status = 'running', updated_at = NOW() WHERE id = $1::uuid`,
      [opportunityId],
    )
    .catch(() => {});

  const [existingDocsRes, existingSourcesRes, capabilitySnapshot] = await Promise.all([
    db
      .query<RfpDocumentRecord>(
        `SELECT id::text AS id, opportunity_id::text AS opportunity_id, source_url, filename,
                doc_role, mime_type, doc_sha256, page_count, ocr_needed, fetch_status, fetch_error,
                pages_json, sections_json, raw_meta, analyzed_at, created_at, updated_at
           FROM rfp_documents
          WHERE opportunity_id = $1::uuid
          ORDER BY created_at DESC`,
        [opportunityId],
      )
      .catch(() => ({ rows: [] as RfpDocumentRecord[] })),
    db
      .query<{ source_url: string; raw_meta: Record<string, unknown> }>(
        `SELECT source_url, raw_meta FROM rfp_sources WHERE opportunity_id = $1::uuid`,
        [opportunityId],
      )
      .catch(() => ({ rows: [] as Array<{ source_url: string; raw_meta: Record<string, unknown> }> })),
    loadProposalCapabilitySnapshot(db, opts.ownerOid ?? "workspace"),
  ]);

  const docsByUrl = new Map<string, RfpDocumentRecord>();
  const prevShaSet = new Set<string>();
  for (const d of existingDocsRes.rows) {
    docsByUrl.set(d.source_url, d);
    if (d.doc_sha256) prevShaSet.add(d.doc_sha256);
  }

  // If uploaded doc was passed right now (from upload-pdf), store/update immediately
  if (opts.uploadedDoc) {
    const up = opts.uploadedDoc;
    const sections = splitProposalIntoSections(up.extracted.extractedPages, {
      docName: up.filename,
      sourceUrl: up.sourceUrl,
    });
    const savedUp = await upsertRfpDocumentRow(db, {
      opportunityId,
      sourceUrl: up.sourceUrl,
      filename: up.filename,
      docRole: "uploaded",
      mimeType: up.mimeType ?? up.extracted.mimeType,
      docSha256: up.extracted.docSha256,
      pageCount: up.extracted.totalPages,
      ocrNeeded: up.extracted.ocrNeeded,
      fetchStatus: up.extracted.ocrNeeded ? "ocr_needed" : "fetched",
      pagesJson: up.extracted.extractedPages,
      sectionsJson: sections.map((s) => ({
        section_id: s.section_id,
        section_ref: s.section_ref,
        section_type: s.section_type,
        page_start: s.page_start,
        page_end: s.page_end,
        char_count: s.char_count,
      })),
    });
    if (savedUp) {
      docsByUrl.set(up.sourceUrl, {
        ...savedUp,
        pages_json: up.extracted.extractedPages,
      });
    }
  }

  // Build ordered list of candidate remote URLs to fetch if not already cached
  const candidateUrlSet = new Set<string>();
  const addUrl = (raw?: string | null) => {
    const u = canonicalizeRfpUrl(raw);
    if (u && !/^storage:\/\//i.test(u)) candidateUrlSet.add(u);
  };
  for (const u of opts.extraUrls ?? []) addUrl(u);
  for (const u of existing.attachment_urls ?? []) addUrl(u);
  addUrl(existing.official_source_url);
  for (const s of existingSourcesRes.rows) addUrl(s.source_url);
  if (candidateUrlSet.size === 0) addUrl(existing.aggregator_url);

  const prioritizedUrls = [...candidateUrlSet]
    .sort((a, b) => isPriorityDownloadUrl(b) - isPriorityDownloadUrl(a))
    .slice(0, opts.maxAttachments ?? 6);

  const newlyDiscoveredShas: string[] = [];
  const extractedDocsInRun: Array<{
    docName: string;
    sourceUrl: string;
    docRole: RfpDocumentRecord["doc_role"];
    docSha256: string;
    pages: ExtractedPdfPage[];
    ocrNeeded: boolean;
  }> = [];

  // Rehydrate previously uploaded or already cached docs from DB first (skipping stale HTML CAPTCHA wrappers on .pdf URLs)
  for (const cachedDoc of docsByUrl.values()) {
    const isStaleHtmlOnPdf =
      /\.pdf(?:$|[?#])/i.test(cachedDoc.source_url) &&
      String(cachedDoc.mime_type ?? "").toLowerCase().includes("html");
    const isUploadedDoc = cachedDoc.doc_role === "uploaded" || cachedDoc.source_url.startsWith("upload://");
    const isBinaryDoc =
      /\.(?:pdf|docx?|xlsx?)(?:$|[?#])/i.test(cachedDoc.source_url) ||
      /application\/(?:pdf|vnd\.openxml|msword|vnd\.ms-excel)/i.test(String(cachedDoc.mime_type ?? ""));
    const skipCachedWhenForced = Boolean(opts.force && !isUploadedDoc && (!isBinaryDoc || /sebi\.gov\.in/i.test(cachedDoc.source_url)));
    const cachedPages = Array.isArray(cachedDoc.pages_json) ? cachedDoc.pages_json : [];
    if (cachedDoc.fetch_status === "fetched" && cachedPages.length > 0 && !isStaleHtmlOnPdf && !skipCachedWhenForced) {
      extractedDocsInRun.push({
        docName: cachedDoc.filename || filenameFromUrl(cachedDoc.source_url),
        sourceUrl: cachedDoc.source_url,
        docRole: cachedDoc.doc_role,
        docSha256: cachedDoc.doc_sha256,
        pages: cachedPages,
        ocrNeeded: cachedDoc.ocr_needed,
      });
    }
  }

  // Fetch uncached / refreshed remote URLs (and expand SAM.gov / World Bank APIs!)
  const queuedUrls = [...prioritizedUrls];
  const processedUrls = new Set<string>(extractedDocsInRun.map((d) => d.sourceUrl));

  while (queuedUrls.length > 0 && processedUrls.size < (opts.maxAttachments ?? 6) + 4) {
    const targetUrl = queuedUrls.shift()!;
    if (processedUrls.has(targetUrl)) continue;
    processedUrls.add(targetUrl);

    const existingCached = docsByUrl.get(targetUrl);
    if (
      !opts.force &&
      existingCached &&
      existingCached.fetch_status === "fetched" &&
      Array.isArray(existingCached.pages_json) &&
      existingCached.pages_json.length > 0
    ) {
      continue;
    }

    const fetchTargetUrl = resolvePortalFetchUrl(targetUrl);

    try {
      await validatePublicUrlWithDns(fetchTargetUrl, opts.dnsLookup);
    } catch (err) {
      if (err instanceof SsrfBlockedError) {
        warnings.push(`Blocked URL ${fetchTargetUrl}: ${err.message}`);
        continue;
      }
      continue;
    }

    // Special rich handling for World Bank /procurement-detail/OP... links
    const wbNoticeId = parseWorldBankNoticeId(targetUrl);
    if (wbNoticeId) {
      try {
        const wbPkg = await fetchWorldBankNoticePackage(wbNoticeId, {
          fetchFn: opts.fetchFn,
          dnsLookup: opts.dnsLookup,
        });
        if (wbPkg.descriptionText.length >= 60) {
          const wbPages = paginateLogicalText(wbPkg.descriptionText, 3_600, 30);
          const wbSha = createHash("sha256").update(wbPkg.descriptionText).digest("hex");
          const wbSections = splitProposalIntoSections(wbPages, {
            docName: `WorldBank-${wbNoticeId}-Notice`,
            sourceUrl: targetUrl,
          });
          await upsertRfpDocumentRow(db, {
            opportunityId,
            sourceUrl: targetUrl,
            filename: `WB-${wbNoticeId}-Notice.txt`,
            docRole: "notice",
            mimeType: "text/plain",
            docSha256: wbSha,
            pageCount: wbPages.length,
            ocrNeeded: false,
            fetchStatus: "fetched",
            pagesJson: wbPages,
            sectionsJson: wbSections.map((s) => ({
              section_id: s.section_id,
              section_ref: s.section_ref,
              section_type: s.section_type,
              page_start: s.page_start,
              page_end: s.page_end,
              char_count: s.char_count,
            })),
          });
          extractedDocsInRun.push({
            docName: `WB-${wbNoticeId}-Notice`,
            sourceUrl: targetUrl,
            docRole: "notice",
            docSha256: wbSha,
            pages: wbPages,
            ocrNeeded: false,
          });
          continue;
        }
      } catch (err) {
        warnings.push(`World Bank API fetch failed (${wbNoticeId}): ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    // Special rich handling for SAM.gov /opp/<id>/view SPA links
    const samOppId = parseSamOppId(targetUrl);
    if (samOppId) {
      try {
        const samPkg = await fetchSamGovPackage(samOppId, {
          fetchFn: opts.fetchFn,
          dnsLookup: opts.dnsLookup,
        });
        for (const resUrl of samPkg.resourceUrls.slice(0, 4)) {
          if (!processedUrls.has(resUrl) && !queuedUrls.includes(resUrl)) {
            queuedUrls.unshift(resUrl);
            candidateUrlSet.add(resUrl);
          }
        }
        if (samPkg.descriptionText.length >= 60) {
          const samPages = paginateLogicalText(samPkg.descriptionText, 3_600, 30);
          const samSha = createHash("sha256").update(samPkg.descriptionText).digest("hex");
          const samSections = splitProposalIntoSections(samPages, {
            docName: `SAM.gov Notice ${samOppId}`,
            sourceUrl: targetUrl,
          });
          await upsertRfpDocumentRow(db, {
            opportunityId,
            sourceUrl: targetUrl,
            filename: `SAM-${samOppId}-Notice.txt`,
            docRole: "notice",
            mimeType: "text/plain",
            docSha256: samSha,
            pageCount: samPages.length,
            ocrNeeded: false,
            fetchStatus: "fetched",
            pagesJson: samPages,
            sectionsJson: samSections.map((s) => ({
              section_id: s.section_id,
              section_ref: s.section_ref,
              section_type: s.section_type,
              page_start: s.page_start,
              page_end: s.page_end,
              char_count: s.char_count,
            })),
          });
          extractedDocsInRun.push({
            docName: `SAM-${samOppId}-Notice`,
            sourceUrl: targetUrl,
            docRole: "notice",
            docSha256: samSha,
            pages: samPages,
            ocrNeeded: false,
          });
        }
      } catch (err) {
        warnings.push(`SAM.gov API fetch failed (${samOppId}): ${err instanceof Error ? err.message : String(err)}`);
      }
      continue;
    }

    try {
      const fetchRes = await ssrfSafeFetch(fetchTargetUrl, {
        fetchFn: opts.fetchFn,
        dnsLookup: opts.dnsLookup,
        timeoutMs: 18_000,
        maxBytes: DEFAULT_MAX_PDF_BYTES,
        headers: {
          "User-Agent": DEFAULT_UA,
          Accept: "application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/html,*/*",
        },
      });

      if (!fetchRes.ok) {
        const statusType: RfpDocumentRecord["fetch_status"] =
          fetchRes.status === 401 || fetchRes.status === 403 ? "skipped_auth" : "failed";
        await upsertRfpDocumentRow(db, {
          opportunityId,
          sourceUrl: targetUrl,
          filename: filenameFromUrl(targetUrl),
          docRole: inferProposalDocRole(targetUrl),
          mimeType: fetchRes.contentType || "application/octet-stream",
          docSha256: "",
          pageCount: 0,
          ocrNeeded: false,
          fetchStatus: statusType,
          fetchError: `HTTP ${fetchRes.status}`,
        });
        warnings.push(`Attachment HTTP ${fetchRes.status}: ${targetUrl}`);
        continue;
      }

      const contentTypeLow = fetchRes.contentType.toLowerCase();
      const expectsBinaryPdf = /\.pdf(?:$|[?#])/i.test(targetUrl);
      if (contentTypeLow.includes("html") || (expectsBinaryPdf && !isValidPdfMagicBytes(fetchRes.body))) {
        const headSample = fetchRes.body.subarray(0, 4_000).toString("utf8");
        if (BOT_OR_AUTH_BLOCK_RE.test(headSample) || expectsBinaryPdf) {
          const isCaptcha =
            BOT_OR_AUTH_BLOCK_RE.test(headSample) &&
            /captcha|turnstile|cloudflare|human|spam|code is in the image/i.test(headSample);
          await upsertRfpDocumentRow(db, {
            opportunityId,
            sourceUrl: targetUrl,
            filename: filenameFromUrl(targetUrl),
            docRole: inferProposalDocRole(targetUrl),
            mimeType: fetchRes.contentType || "text/html",
            docSha256: "",
            pageCount: 0,
            ocrNeeded: false,
            fetchStatus: isCaptcha ? "blocked_captcha" : expectsBinaryPdf ? "blocked_captcha" : "skipped_auth",
            fetchError: isCaptcha
              ? "Portal returned CAPTCHA challenge instead of PDF file."
              : "Portal returned HTML viewer/gate instead of downloadable binary PDF.",
          });
          warnings.push(`Portal CAPTCHA/HTML gate on ${targetUrl}`);
          continue;
        }
      }

      const filename = filenameFromUrl(targetUrl, fetchRes.headers.get("content-disposition"));
      const parsedDoc = await extractRfpDocumentBuffer(fetchRes.body, {
        filename,
        mimeType: fetchRes.contentType,
        url: targetUrl,
        maxPages: 180,
      });

      if (/tendersplus\.com/i.test(targetUrl) && parsedDoc.docFormat === "html") {
        const tpDetailText = extractTendersPlusDetailText(fetchRes.body.toString("utf8"));
        if (tpDetailText && tpDetailText.length >= 60) {
          const tpPages = paginateLogicalText(tpDetailText, 3_600, 12);
          parsedDoc.extractedPages = tpPages;
          parsedDoc.totalPages = tpPages.length;
          parsedDoc.ocrNeeded = false;
        }
      }

      if (parsedDoc.docSha256 && !prevShaSet.has(parsedDoc.docSha256)) {
        newlyDiscoveredShas.push(`${filename} (${parsedDoc.docRole})`);
      }

      // Discover linked PDF/DOCX attachments inside an official HTML tender page!
      if (parsedDoc.docFormat === "html") {
        for (const outUrl of parsedDoc.outboundLinks) {
          if (/\.(?:pdf|docx?|xlsx?)(?:$|[?#])/i.test(outUrl) && !processedUrls.has(outUrl) && !queuedUrls.includes(outUrl)) {
            const cleanOut = canonicalizeRfpUrl(outUrl);
            if (cleanOut) {
              queuedUrls.push(cleanOut);
              candidateUrlSet.add(cleanOut);
            }
          }
        }
      }

      const sections = splitProposalIntoSections(parsedDoc.extractedPages, {
        docName: filename,
        sourceUrl: targetUrl,
      });

      const docStatus: RfpDocumentRecord["fetch_status"] = parsedDoc.ocrNeeded ? "ocr_needed" : "fetched";
      await upsertRfpDocumentRow(db, {
        opportunityId,
        sourceUrl: targetUrl,
        filename,
        docRole: parsedDoc.docRole,
        mimeType: parsedDoc.mimeType,
        docSha256: parsedDoc.docSha256,
        pageCount: parsedDoc.totalPages,
        ocrNeeded: parsedDoc.ocrNeeded,
        fetchStatus: docStatus,
        fetchError: parsedDoc.ocrNeeded ? "Scanned image PDF detected with <40 chars/page visible text." : "",
        pagesJson: parsedDoc.extractedPages,
        sectionsJson: sections.map((s) => ({
          section_id: s.section_id,
          section_ref: s.section_ref,
          section_type: s.section_type,
          page_start: s.page_start,
          page_end: s.page_end,
          char_count: s.char_count,
        })),
      });

      if (!parsedDoc.ocrNeeded && parsedDoc.extractedPages.length > 0) {
        extractedDocsInRun.push({
          docName: filename,
          sourceUrl: targetUrl,
          docRole: parsedDoc.docRole,
          docSha256: parsedDoc.docSha256,
          pages: parsedDoc.extractedPages,
          ocrNeeded: false,
        });
      }
    } catch (err) {
      warnings.push(`Failed reading ${targetUrl}: ${err instanceof Error ? err.message : String(err)}`);
      await upsertRfpDocumentRow(db, {
        opportunityId,
        sourceUrl: targetUrl,
        filename: filenameFromUrl(targetUrl),
        docRole: inferProposalDocRole(targetUrl),
        mimeType: "application/octet-stream",
        docSha256: "",
        pageCount: 0,
        ocrNeeded: false,
        fetchStatus: "failed",
        fetchError: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // Fallback: if no external document succeeded, analyze existing portal requirements text deeply
  if (extractedDocsInRun.length === 0) {
    const fallbackText = [existing.opportunity_title, existing.requirements_verified].filter(Boolean).join("\n\n").trim();
    if (fallbackText) {
      extractedDocsInRun.push({
        docName: "Portal Notice Summary",
        sourceUrl: existing.official_source_url || existing.aggregator_url || "",
        docRole: "notice",
        docSha256: createHash("sha256").update(fallbackText).digest("hex"),
        pages: paginateLogicalText(fallbackText, 3_600, 10),
        ocrNeeded: false,
      });
    }
  }

  const bundleSha = createHash("sha256")
    .update(extractedDocsInRun.map((d) => d.docSha256).sort().join("|"))
    .digest("hex")
    .slice(0, 20);

  const existingSummary = (existing.deep_analysis_summary_json ?? {}) as Partial<RfpDeepAnalysisSummary>;
  const existingClauses = Array.isArray(existing.requirement_clauses_json) ? existing.requirement_clauses_json : [];
  const hasRichClauses = existingClauses.some((c) => c.fit_status && c.fit_status !== "unassessed");

  // Cache hit when force/reanalyzeLlm are false, doc sha bundle + capabilities version match, and rich clauses already stored
  if (
    !opts.force &&
    !opts.reanalyzeLlm &&
    existing.deep_analysis_status === "completed" &&
    hasRichClauses &&
    existingSummary.doc_sha256_bundle === bundleSha &&
    existingSummary.capabilities_version === capabilitySnapshot.capabilitiesVersion
  ) {
    const latestDocs = await db
      .query<RfpDocumentRecord>(
        `SELECT id::text AS id, opportunity_id::text AS opportunity_id, source_url, filename,
                doc_role, mime_type, doc_sha256, page_count, ocr_needed, fetch_status, fetch_error,
                analyzed_at, created_at, updated_at
           FROM rfp_documents
          WHERE opportunity_id = $1::uuid
          ORDER BY created_at DESC`,
        [opportunityId],
      )
      .catch(() => ({ rows: [] as RfpDocumentRecord[] }));
    return {
      opportunity: existing,
      documents: latestDocs.rows,
      summary: existingSummary as RfpDeepAnalysisSummary,
      status: existing.deep_analysis_status,
      reusedCache: true,
      warnings,
    };
  }

  // Segment ALL extracted documents cleanly and run Map-Reduce clause fit reasoner
  const allSections: ProposalSection[] = [];
  const allPages: ExtractedPdfPage[] = [];
  for (const doc of extractedDocsInRun) {
    const docSecs = splitProposalIntoSections(doc.pages, {
      docName: doc.docName,
      sourceUrl: doc.sourceUrl,
    });
    allSections.push(...docSecs);
    allPages.push(...doc.pages);
  }

  const latestDocsAfterFetch = await db
    .query<RfpDocumentRecord>(
      `SELECT id::text AS id, opportunity_id::text AS opportunity_id, source_url, filename,
              doc_role, mime_type, doc_sha256, page_count, ocr_needed, fetch_status, fetch_error,
              analyzed_at, created_at, updated_at
         FROM rfp_documents
        WHERE opportunity_id = $1::uuid
        ORDER BY created_at DESC`,
      [opportunityId],
    )
    .catch(() => ({ rows: [] as RfpDocumentRecord[] }));

  const ocrNeededDocs = latestDocsAfterFetch.rows.filter((d) => d.fetch_status === "ocr_needed" || d.ocr_needed).length;
  const blockedDocs = latestDocsAfterFetch.rows.filter(
    (d) => d.fetch_status === "blocked_captcha" || d.fetch_status === "skipped_auth",
  ).length;

  const batches = buildProposalAnalysisBatches(allSections, { maxBatchChars: 5_200, maxBatches: 8 });
  const mapRes = await analyzeProposalClausesMapPhase({
    batches,
    sections: allSections,
    pages: allPages,
    country: existing.country,
    rawLanguage: existing.raw_language || "en",
    opportunityTitle: existing.opportunity_title,
    buyerOrg: existing.buyer_org,
    sourceUrl: extractedDocsInRun[0]?.sourceUrl || existing.official_source_url || existing.aggregator_url,
    snapshot: capabilitySnapshot,
    mockLlm: opts.mockLlm,
    customLlmFn: opts.customClauseLlmFn,
  });
  warnings.push(...mapRes.warnings);

  const isLate = computeIsLateDiscovery({
    deadlineUtc: existing.bid_deadline_utc,
    firstSeenAt: existing.first_seen_at,
  });

  const combinedRawText = allPages
    .slice(0, 12)
    .map((p) => p.text)
    .join("\n")
    .slice(0, 20_000);

  const corrigendumNotes: string[] = [];
  if (prevShaSet.size > 0 && newlyDiscoveredShas.length > 0) {
    corrigendumNotes.push(`New/updated document detected: ${newlyDiscoveredShas.slice(0, 3).join(", ")}`);
  }

  const totalPagesRead = extractedDocsInRun.reduce(
    (sum, d) => sum + (d.docRole === "notice" && d.docName === "Portal Notice Summary" ? 0 : d.pages.length),
    0,
  );
  const docsRead = extractedDocsInRun.filter((d) => d.docName !== "Portal Notice Summary").length;

  const reduced = reduceProposalClausesToFit({
    clauses: mapRes.clauses,
    country: existing.country,
    rawLanguage: existing.raw_language || "en",
    opportunityTitle: existing.opportunity_title,
    verificationTier:
      docsRead > 0 && existing.verification_tier === "AGGREGATOR_ONLY"
        ? "PRIMARY_VERIFIED"
        : existing.verification_tier,
    isLateDiscovery: isLate,
    officialSourceUrl: existing.official_source_url,
    aggregatorUrl: existing.aggregator_url,
    combinedRawText,
    capabilitiesVersion: capabilitySnapshot.capabilitiesVersion,
    docSha256Bundle: bundleSha,
    docsRead,
    docsTotal: latestDocsAfterFetch.rows.length || docsRead,
    pagesRead: totalPagesRead,
    sectionsParsed: allSections.length,
    ocrNeededDocs,
    blockedDocs,
    corrigendumDiffNotes: corrigendumNotes,
  });

  const verdict = await synthesizeProposalVerdictWithAi({
    opportunityTitle: existing.opportunity_title,
    buyerOrg: existing.buyer_org,
    country: existing.country,
    verificationTier:
      docsRead > 0 && existing.verification_tier === "AGGREGATOR_ONLY"
        ? "PRIMARY_VERIFIED"
        : existing.verification_tier,
    docsRead,
    pagesRead: totalPagesRead,
    clauses: reduced.clauses,
    baselineScore: reduced.fit_score,
    baselineRoute: reduced.fit_route,
    eligibilityFlags: reduced.eligibility_flags,
    technicalEligibilityRisks: reduced.technical_eligibility_risks,
    buyerNeedSummary: reduced.buyer_need_summary,
    fitSummaryPlain: reduced.fit_summary_plain,
    meshdefendFitAnalysis: reduced.meshdefend_fit_analysis,
    outreachRationale: reduced.outreach_rationale,
    matchedCapabilities: reduced.matched_capabilities,
    isNonItRejected: Boolean(reduced.summary.score_breakdown?.non_it_rejected),
    snapshot: capabilitySnapshot,
    mockLlm: opts.mockLlm,
    customVerdictFn: opts.customVerdictLlmFn,
  });

  const finalSummary: RfpDeepAnalysisSummary = {
    ...reduced.summary,
    score_breakdown: {
      direct_fit_count: reduced.summary.score_breakdown?.direct_fit_count ?? reduced.summary.direct_fit_count,
      partial_cosell_count: reduced.summary.score_breakdown?.partial_cosell_count ?? reduced.summary.partial_cosell_count,
      adjacent_count: reduced.summary.score_breakdown?.adjacent_count ?? reduced.summary.adjacent_count,
      out_of_scope_count: reduced.summary.score_breakdown?.out_of_scope_count ?? reduced.summary.out_of_scope_count,
      non_it_rejected: verdict.non_it_rejected,
    },
  };

  const finalStatus: RfpDeepAnalysisStatus =
    reduced.clauses.length > 0
      ? "completed"
      : ocrNeededDocs > 0
        ? "ocr_needed"
        : blockedDocs > 0
          ? "blocked"
          : "completed";

  const mergedFlags = [...new Set([...(existing.eligibility_flags ?? []), ...reduced.eligibility_flags])];
  const mergedAttachmentUrls = [...new Set([...(existing.attachment_urls ?? []), ...candidateUrlSet])].slice(0, 20);
  const clearNoFitTags =
    verdict.non_it_rejected ||
    (verdict.fit_route === "ARCHIVED_NO_FIT" &&
      reduced.summary.direct_fit_count === 0 &&
      reduced.summary.partial_cosell_count === 0);
  const nextTechTags = clearNoFitTags
    ? []
    : verdict.relevant_tech_tags !== null
      ? verdict.relevant_tech_tags
      : existing.tech_tags ?? [];

  // Persist analyzed clauses, AI verdict/score/route, and document coverage summary
  const updRes = await db.query<RfpOpportunityRecord>(
    `UPDATE rfp_opportunities
        SET requirement_clauses_json = $2::jsonb,
            requirements_verified = CASE WHEN $3 <> '' THEN $3 ELSE requirements_verified END,
            meshdefend_fit_analysis = $4,
            fit_route = $5,
            fit_score = $6,
            outreach_rationale = $7,
            eligibility_flags = $8::text[],
            technical_eligibility_risks = $9,
            deep_analysis_status = $10,
            deep_analysis_summary_json = $11::jsonb,
            deep_analysis_at = NOW(),
            attachment_urls = $12::text[],
            tech_tags = $13::text[],
            buyer_need_summary = CASE WHEN $14 <> '' THEN $14 ELSE buyer_need_summary END,
            fit_summary_plain = CASE WHEN $15 <> '' THEN $15 ELSE fit_summary_plain END,
            matched_capabilities = $16::text[],
            version = COALESCE(version, 1) + 1,
            updated_at = NOW()
      WHERE id = $1::uuid
      RETURNING *`,
    [
      opportunityId,
      JSON.stringify(reduced.clauses),
      reduced.requirements_verified,
      verdict.meshdefend_fit_analysis,
      verdict.fit_route,
      verdict.fit_score,
      verdict.outreach_rationale,
      mergedFlags,
      reduced.technical_eligibility_risks,
      finalStatus,
      JSON.stringify(finalSummary),
      mergedAttachmentUrls,
      nextTechTags,
      verdict.buyer_need_summary,
      verdict.fit_summary_plain,
      verdict.matched_capabilities,
    ],
  );

  // Stamp analyzed_at on rfp_documents rows
  await db
    .query(`UPDATE rfp_documents SET analyzed_at = NOW() WHERE opportunity_id = $1::uuid AND fetch_status = 'fetched'`, [
      opportunityId,
    ])
    .catch(() => {});

  const updatedOpp = updRes.rows[0] ?? {
    ...existing,
    requirement_clauses_json: reduced.clauses,
    requirements_verified: reduced.requirements_verified,
    buyer_need_summary: verdict.buyer_need_summary,
    fit_summary_plain: verdict.fit_summary_plain,
    matched_capabilities: verdict.matched_capabilities,
    tech_tags: nextTechTags,
    meshdefend_fit_analysis: verdict.meshdefend_fit_analysis,
    fit_route: verdict.fit_route,
    fit_score: verdict.fit_score,
    outreach_rationale: verdict.outreach_rationale,
    eligibility_flags: mergedFlags,
    technical_eligibility_risks: reduced.technical_eligibility_risks,
    deep_analysis_status: finalStatus,
    deep_analysis_summary_json: finalSummary,
    deep_analysis_at: new Date().toISOString(),
    attachment_urls: mergedAttachmentUrls,
  };

  return {
    opportunity: updatedOpp,
    documents: latestDocsAfterFetch.rows,
    summary: finalSummary,
    status: finalStatus,
    reusedCache: false,
    warnings,
  };
}
