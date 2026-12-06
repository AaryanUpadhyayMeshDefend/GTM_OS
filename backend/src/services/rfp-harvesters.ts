import type { Pool } from "pg";
import {
  detectNonItPhysicalHomonym,
  stripPhysicalRfpAmbiguities,
} from "../lib/rfp-contracts.js";
import {
  extractRfpPdfPages,
  preExtractDeterministicSignals,
  type DeterministicPdfSignals,
  type ExtractedRfpPdfResult,
} from "../lib/rfp-pdf.js";
import {
  isValidPdfMagicBytes,
  SsrfBlockedError,
  ssrfSafeFetch,
  type DnsLookupFn,
  type SsrfFetchOptions,
} from "../lib/rfp-ssrf.js";
import {
  seedRfpSources,
  type RfpCountryCode,
  type RfpRecordKind,
  type RfpSourceType,
} from "./rfp-sources-seed.js";

export type VerificationTier =
  | "OFFICIAL_API"
  | "OFFICIAL_PORTAL"
  | "BUYER_ATTRIBUTED"
  | "AGGREGATOR_ONLY"
  | "MANUAL_UPLOAD";

export type PortalProbeStatus = "verified" | "unverified_timeout";

export type RawHarvestedOpportunity = {
  sourceName: string;
  sourceType: RfpSourceType | "manual_url";
  country: RfpCountryCode;
  recordKind: RfpRecordKind;
  externalNoticeId: string | null;
  title: string;
  buyerOrg: string | null;
  summary: string;
  sourceUrl: string;
  pdfUrls: string[];
  postedAt: string | null;
  deadlineAt: string | null;
  deadlineRaw: string | null;
  budgetAmount: number | null;
  budgetCurrency: "USD" | "INR" | "IDR" | string | null;
  budgetRaw: string | null;
  budgetVerified: boolean;
  verificationTier: VerificationTier;
  portalStatus: PortalProbeStatus;
  language: "en" | "id" | string;
  contactEmails: string[];
  naicsOrCategory: string | null;
  rawPayload: Record<string, unknown>;
  fetchedAt: string;
};

export type GemCpppProbeResult = {
  portalStatus: PortalProbeStatus;
  verificationTier: "OFFICIAL_PORTAL" | "AGGREGATOR_ONLY";
  budgetVerified: boolean;
  url: string;
  statusCode: number | null;
  reason: string;
  pdfUrls: string[];
  externalNoticeId: string | null;
  title: string | null;
  buyerOrg: string | null;
  budgetAmount: number | null;
  budgetCurrency: "INR" | null;
  deadlineAt: string | null;
  deadlineRaw: string | null;
};

export type ManualHarvestResult = RawHarvestedOpportunity & {
  extractedPdf?: ExtractedRfpPdfResult;
  signals?: DeterministicPdfSignals;
};

export type HarvesterNetworkOpts = {
  fetchFn?: typeof fetch;
  dnsLookup?: DnsLookupFn;
  timeoutMs?: number;
  maxBytes?: number;
  apiKey?: string;
  now?: Date;
};

const DEFAULT_UA =
  "Mozilla/5.0 (compatible; MeshDefend-RfpIntelBot/1.0; +https://meshdefend.io)";

const CAPTCHA_OR_BOT_RE =
  /\b(?:captcha|recaptcha|g-recaptcha|hcaptcha|cf-turnstile|turnstile|verify\s+you\s+are\s+human|enter\s+(?:the\s+)?security\s+code|validatecaptcha|securimage|bot\s+protection|attention\s+required!\s*\|\s*cloudflare|just\s+a\s+moment\.\.\.)\b/i;

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  januari: 1,
  feb: 2,
  february: 2,
  februari: 2,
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
  agt: 8,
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
  nop: 11,
  nopember: 11,
  dec: 12,
  december: 12,
  desember: 12,
  des: 12,
};

const TZ_OFFSET_MINUTES: Record<string, number> = {
  WIB: 7 * 60,
  WITA: 8 * 60,
  WIT: 9 * 60,
  IST: 5 * 60 + 30,
  EST: -5 * 60,
  EDT: -4 * 60,
  CST: -6 * 60,
  CDT: -5 * 60,
  MST: -7 * 60,
  MDT: -6 * 60,
  PST: -8 * 60,
  PDT: -7 * 60,
  UTC: 0,
  GMT: 0,
};

function decodeHtmlEntities(input: string): string {
  if (!input) return "";
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;|&rsquo;|&lsquo;/gi, "'")
    .replace(/&rdquo;|&ldquo;/gi, '"')
    .replace(/&ndash;/gi, "-")
    .replace(/&mdash;/gi, "--")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#(\d+);/g, (_, num) => {
      const code = Number.parseInt(num, 10);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : "";
    });
}

function stripHtml(raw: string, maxLen = 600): string {
  if (!raw) return "";
  const cleaned = decodeHtmlEntities(
    raw
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 1).trimEnd()}…`;
}

function toSafePublicHttpUrl(rawHref: string, baseUrl: string): string | null {
  const trimmed = decodeHtmlEntities(rawHref).trim();
  if (!trimmed || /^(?:javascript|mailto|tel|data|#):/i.test(trimmed) || trimmed.startsWith("#")) {
    return null;
  }
  try {
    const resolved = new URL(trimmed, baseUrl);
    if (resolved.protocol !== "http:" && resolved.protocol !== "https:") return null;
    if (resolved.username || resolved.password) return null;
    const host = resolved.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      host.startsWith("127.") ||
      host.startsWith("10.") ||
      host.startsWith("192.168.") ||
      host.startsWith("169.254.")
    ) {
      return null;
    }
    return resolved.toString();
  } catch {
    return null;
  }
}

function extractPdfLinksFromHtml(html: string, baseUrl: string): string[] {
  const seen = new Set<string>();
  const pdfUrls: string[] = [];
  const hrefRe = /href=["']([^"']+)["']/gi;
  for (const match of html.matchAll(hrefRe)) {
    const resolved = toSafePublicHttpUrl(match[1], baseUrl);
    if (!resolved) continue;
    if (/\.pdf(?:[?#]|$)|download.*pdf|dokumen.*lelang/i.test(resolved)) {
      if (!seen.has(resolved)) {
        seen.add(resolved);
        pdfUrls.push(resolved);
      }
    }
  }
  return pdfUrls;
}

function extractEmailsFromText(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const m of text.matchAll(/\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\b/g)) {
    const email = m[0].trim();
    const key = email.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(email);
    }
  }
  return out;
}

function extractNoticeIdFromText(text: string): string | null {
  const patterns = [
    /\bGEM\/\d{4}\/[A-Z]\/\d+\b/gi,
    /\b20\d{2}_[A-Z0-9_]{2,}_\d+_\d+\b/g,
    /\b(?:Kode[ \t]+(?:Tender|RUP|Paket)|RUP)[ \t]*[:#-]?[ \t]*(\d{5,15})\b/gi,
    /\b(?:RFP|RFQ|RFI|IFB|NIT)-[A-Z0-9][A-Z0-9/._-]{2,36}\b/gi,
    /\b(?:Solicitation|Notice[ \t]*ID|Tender[ \t]*(?:ID|No\.?|Ref(?:\.[ \t]*No\.?)?)|NIT[ \t]*(?:No\.?)?|Bid[ \t]*(?:No\.?|Number)|RFP|RFQ|RFI|IFB)(?:[ \t]*(?:No\.?|Number|#))?[ \t]*[:#-]?[ \t]*([A-Z0-9][A-Z0-9/._-]{3,36})\b/gi,
    /\b(?:FA\d{4}|W\d{3}|47Q|140[A-Z0-9]|GS-\d{2}[A-Z]-)[A-Z0-9-]{3,28}\b/g,
  ];
  for (const re of patterns) {
    for (const m of text.matchAll(re)) {
      const val = (m[1] ?? m[0]).trim().replace(/[.,;)]+$/, "");
      if (val.length >= 4 && /\d/.test(val)) return val;
    }
  }
  return null;
}

/**
 * Parses English, Indian, and Indonesian procurement date/deadline strings (including
 * `WIB`, `WITA`, `WIT`, `IST`, US timezones, and date ranges like `... s.d. ...`) into UTC ISO strings.
 */
function getUsEasternOffsetMinutes(year: number, month: number, day: number): number {
  if (month < 3 || month > 11) return -300;
  if (month > 3 && month < 11) return -240;
  const firstDayDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  if (month === 3) {
    const secondSunday = 1 + ((7 - firstDayDow) % 7) + 7;
    return day >= secondSunday ? -240 : -300;
  }
  const firstSunday = 1 + ((7 - firstDayDow) % 7);
  return day < firstSunday ? -240 : -300;
}

function getUsEasternTzLabel(year: number, month: number, day: number): "EST" | "EDT" {
  return getUsEasternOffsetMinutes(year, month, day) === -240 ? "EDT" : "EST";
}

function formatOffsetIsoSuffix(offsetMinutes: number): string {
  const sign = offsetMinutes >= 0 ? "+" : "-";
  const abs = Math.abs(offsetMinutes);
  const hh = String(Math.floor(abs / 60)).padStart(2, "0");
  const mm = String(abs % 60).padStart(2, "0");
  return `${sign}${hh}:${mm}`;
}

export function parseProcurementDateToUtc(
  rawInput: string | null | undefined,
  countryHint?: RfpCountryCode,
): string | null {
  if (!rawInput) return null;
  let text = rawInput.replace(/\s+/g, " ").trim();
  if (!text) return null;

  // If a date range is supplied (e.g. "10 Des 2026 08:00 WIB s.d. 20 Des 2026 17:00 WIB"), pick the closing date
  const rangeParts = text.split(/\s+(?:s[./]?d\.?|hingga|sampai(?:\s+dengan)?|to)\s+|\s+-\s+/i);
  if (rangeParts.length > 1) {
    const lastPart = rangeParts[rangeParts.length - 1].trim();
    if (/\d{4}/.test(lastPart)) {
      text = lastPart;
    }
  }

  // Handle pure ISO strings with explicit offset or Z directly
  if (/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2}))$/.test(text)) {
    const parsed = new Date(text);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
  }

  // Detect explicit timezone token (match WITA before WIT using word boundaries)
  const tzMatch = /\b(WITA|WIB|WIT|IST|EST|EDT|CST|CDT|MST|MDT|PST|PDT|UTC|GMT)\b/i.exec(text);
  const tzKey = tzMatch ? tzMatch[1].toUpperCase() : null;
  const offsetMatch = /([+-])(\d{2}):?(\d{2})\b/.exec(text);

  let explicitOffsetMinutes: number | null = null;
  if (tzKey && tzKey in TZ_OFFSET_MINUTES) {
    explicitOffsetMinutes = TZ_OFFSET_MINUTES[tzKey];
  } else if (offsetMatch) {
    const sign = offsetMatch[1] === "-" ? -1 : 1;
    explicitOffsetMinutes =
      sign * (Number.parseInt(offsetMatch[2], 10) * 60 + Number.parseInt(offsetMatch[3], 10));
  }

  // Extract optional time (supports 14:00, 14.00, 2:30 PM, 14:00:59)
  let hour = 0;
  let minute = 0;
  let second = 0;
  let hasTime = false;
  const timeMatch = /\b(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?\s*(AM|PM)?\b/i.exec(
    text.replace(/\b\d{1,2}[./-]\d{1,2}[./-]\d{2,4}\b/g, " "),
  );
  if (timeMatch) {
    hasTime = true;
    hour = Number.parseInt(timeMatch[1], 10);
    minute = Number.parseInt(timeMatch[2], 10);
    second = timeMatch[3] ? Number.parseInt(timeMatch[3], 10) : 0;
    const ampm = timeMatch[4]?.toUpperCase();
    if (ampm === "PM" && hour < 12) hour += 12;
    if (ampm === "AM" && hour === 12) hour = 0;
  }

  let year: number | null = null;
  let month: number | null = null;
  let day: number | null = null;
  let matchedDatePattern = false;

  // Pattern 1: YYYY-MM-DD or YYYY/MM/DD
  const ymd = /\b(20\d{2})[-/](\d{1,2})[-/](\d{1,2})\b/.exec(text);
  if (ymd) {
    matchedDatePattern = true;
    year = Number.parseInt(ymd[1], 10);
    month = Number.parseInt(ymd[2], 10);
    day = Number.parseInt(ymd[3], 10);
  }

  // Pattern 2: DD Month YYYY or DD-Month-YYYY (English or Indonesian)
  if (year === null) {
    const dmyText = /\b(\d{1,2})[\s-]+([A-Za-z]+),?[\s-]+(20\d{2})\b/.exec(text);
    if (dmyText) {
      const mVal = MONTH_MAP[dmyText[2].toLowerCase()];
      if (mVal) {
        matchedDatePattern = true;
        day = Number.parseInt(dmyText[1], 10);
        month = mVal;
        year = Number.parseInt(dmyText[3], 10);
      }
    }
  }

  // Pattern 3: Month DD, YYYY or Month-DD-YYYY
  if (year === null) {
    const mdyText = /\b([A-Za-z]+)[\s-]+(\d{1,2}),?[\s-]+(20\d{2})\b/.exec(text);
    if (mdyText) {
      const mVal = MONTH_MAP[mdyText[1].toLowerCase()];
      if (mVal) {
        matchedDatePattern = true;
        month = mVal;
        day = Number.parseInt(mdyText[2], 10);
        year = Number.parseInt(mdyText[3], 10);
      }
    }
  }

  // Pattern 4: Numeric DD/MM/YYYY or DD.MM.YYYY or MM/DD/YYYY
  if (year === null) {
    const numDate = /\b(\d{1,2})[./-](\d{1,2})[./-](20\d{2})\b/.exec(text);
    if (numDate) {
      matchedDatePattern = true;
      const first = Number.parseInt(numDate[1], 10);
      const second = Number.parseInt(numDate[2], 10);
      year = Number.parseInt(numDate[3], 10);
      if (countryHint === "US" && first <= 12 && second <= 31) {
        month = first;
        day = second;
      } else if (second > 12 && first <= 12) {
        month = first;
        day = second;
      } else {
        day = first;
        month = second;
      }
    }
  }

  if (
    year === null ||
    month === null ||
    day === null ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59 ||
    second < 0 ||
    second > 59
  ) {
    if (matchedDatePattern) return null;
    const fallback = new Date(text);
    return Number.isNaN(fallback.getTime()) ? null : fallback.toISOString();
  }

  // Reject calendar overflows such as 2026-02-31 or 2026-04-31
  const calendarProbe = new Date(Date.UTC(year, month - 1, day));
  if (
    calendarProbe.getUTCFullYear() !== year ||
    calendarProbe.getUTCMonth() + 1 !== month ||
    calendarProbe.getUTCDate() !== day
  ) {
    return null;
  }

  let offsetMinutes = 0;
  if (explicitOffsetMinutes !== null) {
    offsetMinutes = explicitOffsetMinutes;
  } else if (hasTime) {
    if (countryHint === "IN") offsetMinutes = TZ_OFFSET_MINUTES.IST;
    else if (countryHint === "ID") offsetMinutes = TZ_OFFSET_MINUTES.WIB;
    else if (countryHint === "US") offsetMinutes = getUsEasternOffsetMinutes(year, month, day);
  }

  const utcMs = Date.UTC(year, month - 1, day, hour, minute, second) - offsetMinutes * 60_000;
  return new Date(utcMs).toISOString();
}

function parseLocaleNumber(numStr: string, style: "western" | "idr"): number | null {
  const cleaned = numStr.trim();
  if (!cleaned) return null;

  if (style === "idr") {
    // Indonesian format: 1.500.000.000,00 or 2,5 (with Miliar/Juta)
    if (/^\d{1,3}(?:\.\d{3})+(?:,\d+)?$/.test(cleaned)) {
      const normalized = cleaned.replace(/\./g, "").replace(",", ".");
      const val = Number.parseFloat(normalized);
      return Number.isFinite(val) ? val : null;
    }
    if (/^\d+,\d+$/.test(cleaned)) {
      const val = Number.parseFloat(cleaned.replace(",", "."));
      return Number.isFinite(val) ? val : null;
    }
    const val = Number.parseFloat(cleaned.replace(/,/g, ""));
    return Number.isFinite(val) ? val : null;
  }

  const val = Number.parseFloat(cleaned.replace(/,/g, ""));
  return Number.isFinite(val) ? val : null;
}

/**
 * Parses USD, INR, and IDR budget mentions into canonical numeric amounts.
 */
export function parseProcurementBudget(
  rawText: string,
  countryHint?: RfpCountryCode,
): { amount: number | null; currency: "USD" | "INR" | "IDR" | null; raw: string | null } {
  if (!rawText) return { amount: null, currency: null, raw: null };

  // IDR check first when Rupiah/IDR marker exists
  const idrMatch =
    /(?:Rp\.?|IDR)\s*(\d[\d.,]*)(?:\s*(Triliun|Miliar|Milyar|Juta|jt|T|M)(?![A-Za-z]))?/i.exec(rawText);
  if (idrMatch) {
    const base = parseLocaleNumber(idrMatch[1], "idr");
    if (base !== null) {
      const unit = (idrMatch[2] ?? "").toLowerCase();
      let mult = 1;
      if (unit === "triliun" || unit === "t") mult = 1_000_000_000_000;
      else if (unit === "miliar" || unit === "milyar" || unit === "m") mult = 1_000_000_000;
      else if (unit === "juta" || unit === "jt") mult = 1_000_000;
      return { amount: Math.round(base * mult), currency: "IDR", raw: idrMatch[0].trim() };
    }
  }

  // INR check
  const inrMatch =
    /(?:₹|INR|Rs\.?)\s*(\d[\d,]*(?:\.\d+)?)(?:\s*(Crores?|Cr\.?|Lakhs?|Lac|L|K|M)(?![A-Za-z]))?/i.exec(rawText);
  if (inrMatch) {
    const base = parseLocaleNumber(inrMatch[1], "western");
    if (base !== null) {
      const unit = (inrMatch[2] ?? "").toLowerCase().replace(/\.$/, "");
      let mult = 1;
      if (unit.startsWith("crore") || unit === "cr") mult = 10_000_000;
      else if (unit.startsWith("lakh") || unit === "lac" || unit === "l") mult = 100_000;
      else if (unit === "m") mult = 1_000_000;
      else if (unit === "k") mult = 1_000;
      return { amount: Math.round(base * mult), currency: "INR", raw: inrMatch[0].trim() };
    }
  }

  // USD check
  const usdMatch =
    /(?:\$|USD\s*)(\d[\d,]*(?:\.\d+)?)(?:\s*(billion|million|thousand|B|M|K)\b)?/i.exec(rawText);
  if (usdMatch && (countryHint === "US" || /\$|USD/i.test(usdMatch[0]))) {
    const base = parseLocaleNumber(usdMatch[1], "western");
    if (base !== null) {
      const unit = (usdMatch[2] ?? "").toLowerCase();
      let mult = 1;
      if (unit === "billion" || unit === "b") mult = 1_000_000_000;
      else if (unit === "million" || unit === "m") mult = 1_000_000;
      else if (unit === "thousand" || unit === "k") mult = 1_000;
      return { amount: Math.round(base * mult), currency: "USD", raw: usdMatch[0].trim() };
    }
  }

  return { amount: null, currency: null, raw: null };
}

function unwrapXmlTag(block: string, tagName: string): string {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, "i");
  const m = re.exec(block);
  if (!m) return "";
  return decodeHtmlEntities(m[1]).trim();
}

function extractXmlFeedEntries(xml: string, baseUrl: string) {
  const blocks = xml.match(/<(?:item|entry)(?:\s[^>]*)?>[\s\S]*?<\/(?:item|entry)>/gi) ?? [];
  const entries: Array<{
    title: string;
    link: string;
    description: string;
    pubDate: string;
    author: string;
    pdfUrls: string[];
  }> = [];

  for (const block of blocks.slice(0, 100)) {
    const title = stripHtml(unwrapXmlTag(block, "title"), 260);
    const altHref = /<link[^>]+rel=["']alternate["'][^>]+href=["']([^"']+)["']/i.exec(block)?.[1];
    const anyHref = /<link[^>]+href=["']([^"']+)["']/i.exec(block)?.[1];
    const rawLink = unwrapXmlTag(block, "link") || altHref || anyHref || "";
    const link = toSafePublicHttpUrl(rawLink, baseUrl);
    if (!title || !link) continue;

    const description =
      unwrapXmlTag(block, "description") ||
      unwrapXmlTag(block, "summary") ||
      unwrapXmlTag(block, "content:encoded") ||
      unwrapXmlTag(block, "content");
    const pubDate =
      unwrapXmlTag(block, "pubDate") ||
      unwrapXmlTag(block, "published") ||
      unwrapXmlTag(block, "updated") ||
      unwrapXmlTag(block, "dc:date");
    const author =
      unwrapXmlTag(block, "dc:creator") ||
      unwrapXmlTag(block, "author") ||
      unwrapXmlTag(block, "agency") ||
      "";
    const pdfUrls = extractPdfLinksFromHtml(`${block} ${description}`, link);
    if (/\.pdf(?:[?#]|$)/i.test(link) && !pdfUrls.includes(link)) {
      pdfUrls.unshift(link);
    }

    entries.push({ title, link, description, pubDate, author: stripHtml(author, 160), pdfUrls });
  }

  return entries;
}

type HtmlOpportunityBlock = {
  title: string;
  link: string;
  buyerOrg: string | null;
  summary: string;
  deadlineRaw: string | null;
  postedRaw: string | null;
  budgetText: string;
  noticeId: string | null;
  pdfUrls: string[];
  contactEmails: string[];
};

function extractFieldByLabel(text: string, labels: string[]): string | null {
  const joined = labels.join("|");
  const inlineRe = new RegExp(`(?:${joined})\\s*[:\\-]\\s*([^\\n|;]{2,140})`, "i");
  const inlineMatch = inlineRe.exec(text);
  if (inlineMatch) return inlineMatch[1].trim();
  const blockRe = new RegExp(`(?:^|\\n)(?:${joined})\\s*\\n\\s*([^\\n|;]{2,140})`, "i");
  const blockMatch = blockRe.exec(text);
  return blockMatch ? blockMatch[1].trim() : null;
}

function extractBalancedTagBlocks(
  html: string,
  tagName: "tr" | "article" | "div" | "li",
  openTagRe: RegExp,
): string[] {
  const blocks: string[] = [];
  const tokenRe = new RegExp(`<(\\/?)${tagName}\\b[^>]*>`, "gi");
  let openMatch: RegExpExecArray | null;

  while ((openMatch = openTagRe.exec(html)) !== null) {
    const startIdx = openMatch.index;
    tokenRe.lastIndex = startIdx + openMatch[0].length;
    let depth = 1;
    let endIdx = -1;
    let tok: RegExpExecArray | null;

    while ((tok = tokenRe.exec(html)) !== null) {
      if (tok[1] === "/") {
        depth -= 1;
        if (depth === 0) {
          endIdx = tok.index + tok[0].length;
          break;
        }
      } else if (!tok[0].endsWith("/>")) {
        depth += 1;
      }
      if (tok.index - startIdx > 30_000) break;
    }

    if (endIdx > startIdx) {
      const chunk = html.slice(startIdx, endIdx);
      if (chunk.length > 35 && chunk.length < 30_000) {
        blocks.push(chunk);
      }
    }
  }

  return blocks;
}

function extractHtmlOpportunityBlocks(html: string, baseUrl: string): HtmlOpportunityBlock[] {
  const results: HtmlOpportunityBlock[] = [];
  const seenUrls = new Set<string>();
  const cleanHtml = html
    .replace(/<nav\b[^>]*>[\s\S]*?<\/nav>/gi, " ")
    .replace(/<header\b[^>]*>[\s\S]*?<\/header>/gi, " ")
    .replace(/<footer\b[^>]*>[\s\S]*?<\/footer>/gi, " ");

  const blocks: string[] = [
    ...extractBalancedTagBlocks(cleanHtml, "tr", /<tr(?:\s[^>]*)?>/gi),
    ...extractBalancedTagBlocks(cleanHtml, "article", /<article(?:\s[^>]*)?>/gi),
    ...extractBalancedTagBlocks(
      cleanHtml,
      "div",
      /<div\s[^>]*class=["'][^"']*(?:bid|tender|opp|opportunity|notice|paket|lelang|rup|card|listing|post|row)[^"']*["'][^>]*>/gi,
    ),
    ...extractBalancedTagBlocks(
      cleanHtml,
      "li",
      /<li\s[^>]*class=["'][^"']*(?:bid|tender|opp|opportunity|notice|paket|lelang|rup|card|listing|post|row)[^"']*["'][^>]*>/gi,
    ),
  ];

  for (const block of blocks) {
    if (/<th\b/i.test(block) && !/<td\b/i.test(block)) continue;
    if (/\bmenu-item\b/i.test(block.slice(0, 120))) continue;

    const links = [...block.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)];
    let primaryLink: string | null = null;
    let primaryLinkText = "";
    for (const ln of links) {
      const candidateUrl = toSafePublicHttpUrl(ln[1], baseUrl);
      const candidateText = stripHtml(ln[2], 240);
      if (!candidateUrl) continue;
      if (/\/(?:become-a-client|sponsorship|about-apex|about-us|contact-us|privacy-policy|terms|login|register)(?:\/|$)/i.test(candidateUrl)) {
        continue;
      }
      if (/\.pdf(?:[?#]|$)/i.test(candidateUrl) && primaryLink) continue;
      if (candidateText.length >= 4) {
        primaryLink = candidateUrl;
        primaryLinkText = candidateText;
        break;
      }
    }

    const headingMatch = /<h[1-5][^>]*>([\s\S]*?)<\/h[1-5]>/i.exec(block);
    const tdCells = [...block.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => stripHtml(m[1], 240));
    const title =
      (headingMatch ? stripHtml(headingMatch[1], 240) : "") ||
      primaryLinkText ||
      tdCells.find((c) => c.length >= 10) ||
      "";

    if (!title || title.length < 8) continue;
    if (/^(?:home|login|sign in|privacy|terms|contact us|about|skip to|become a client|sponsorship|bid match)$/i.test(title)) continue;

    const resolvedUrl = primaryLink ?? baseUrl;
    const dedupeKey = `${resolvedUrl}::${title.toLowerCase()}`;
    if (seenUrls.has(dedupeKey)) continue;
    seenUrls.add(dedupeKey);

    // Preserve line boundaries for label extraction
    const blockLines = decodeHtmlEntities(
      block
        .replace(/<(?:br|\/p|\/div|\/li|\/td|\/tr|\/h[1-6])[^>]*>/gi, "\n")
        .replace(/<[^>]+>/g, " "),
    )
      .split("\n")
      .map((l) => l.replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .join("\n");

    const buyerClassMatch =
      /<(?:span|div|td|p)[^>]*class=["'][^"']*(?:agency|buyer|org|entity|department|issuer|satker|klpd)[^"']*["'][^>]*>([\s\S]*?)<\/(?:span|div|td|p)>/i.exec(
        block,
      );
    const buyerOrg =
      (buyerClassMatch ? stripHtml(buyerClassMatch[1], 160) : null) ||
      extractFieldByLabel(blockLines, [
        "Agency",
        "Buyer",
        "Organization",
        "Issued\\s+By",
        "Issuing\\s+Agency",
        "Entity",
        "Department",
        "Ministry",
        "K/L/PD",
        "KLPD",
        "Satker",
        "Instansi",
      ]) ||
      (tdCells.length >= 3 && tdCells[1].length >= 3 && tdCells[1] !== title ? tdCells[1] : null);

    const deadlineRaw =
      extractFieldByLabel(blockLines, [
        "Due\\s*Date",
        "Deadline",
        "Closing\\s*Date",
        "Response\\s*Due",
        "Submission\\s*Deadline",
        "Bid\\s*End\\s*Date",
        "End\\s*Date",
        "Batas\\s*(?:Akhir|Pemasukan)",
        "Akhir\\s*Pendaftaran",
        "Jadwal\\s*Penutupan",
      ]) ||
      (/\b\d{1,2}\s+(?:Januari|Februari|Maret|April|Mei|Juni|Juli|Agustus|September|Oktober|November|Desember)\s+20\d{2}[^\n]*(?:WITA|WIB|WIT)\b/i.exec(
        blockLines,
      )?.[0] ??
        null);

    const postedRaw = extractFieldByLabel(blockLines, [
      "Posted(?:\\s*Date)?",
      "Published",
      "Issue\\s*Date",
      "Tanggal\\s*(?:Pembuatan|Tayang|Pengumuman)",
    ]);

    const pdfUrls = extractPdfLinksFromHtml(block, baseUrl);
    if (primaryLink && /\.pdf(?:[?#]|$)/i.test(primaryLink) && !pdfUrls.includes(primaryLink)) {
      pdfUrls.unshift(primaryLink);
    }

    results.push({
      title,
      link: resolvedUrl,
      buyerOrg,
      summary: stripHtml(blockLines, 480),
      deadlineRaw,
      postedRaw,
      budgetText: blockLines,
      noticeId: extractNoticeIdFromText(blockLines),
      pdfUrls,
      contactEmails: extractEmailsFromText(blockLines),
    });
  }

  return results;
}

function isOfficialDomain(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return (
      host === "sam.gov" ||
      host.endsWith(".sam.gov") ||
      host === "data.cityofnewyork.us" ||
      host.endsWith(".nyc.gov") ||
      host.endsWith(".gov") ||
      host.endsWith(".mil") ||
      host.endsWith(".gov.in") ||
      host.endsWith(".nic.in") ||
      host === "rbi.org.in" ||
      host.endsWith(".rbi.org.in") ||
      host === "sbi.bank.in" ||
      host.endsWith(".sbi.bank.in") ||
      host === "inaproc.id" ||
      host.endsWith(".inaproc.id") ||
      host.endsWith(".go.id")
    );
  } catch {
    return false;
  }
}

const IT_CYBER_INCLUDE_RE =
  /\b(cyber(?:security)?|ransomware|backup|disaster\s+recovery|data\s+recovery|business\s+continuity|immutab\w+|cleanroom|resilien\w+|zero\s*trust|penetration\s+test(?:ing)?|incident\s+response|soc|siem|edr|xdr|ngfw|firewall|intrusion|vapt|vulnerability|varonis|veeam|rubrik|cohesity|commvault|qradar|splunk|sentinel|crowdstrike|palo\s+alto|exadata|software|information\s+technology|information\s+system|system\s+security|network\s+traffic|network|cloud|server|storage|load\s+testing|it[\s-]+(?:support|services|infrastructure|security|system|network|partner|quality|tech)|pemulihan|keamanan\s+siber|keamanan\s+informasi|server\s+virtualisasi|pusat\s+data|data\s+center|jaringan\s+komputer|komputer|sistem\s+informasi|alat\s+pengolah\s+data|aplikasi|perangkat\s+lunak|ti|tik)\b/i;

const PHYSICAL_NOISE_EXCLUDE_RE =
  /\b(janitorial|custodial|grounds\s+maintenance|grass\s+cutting|mowing|plumbing|hvac|electrical\s+works|interior\s+works|interior\s+furniture|lease\s+rental|private\s+security\s+guards?|armed\/unarmed|firefighting\s+personnel|creche|day-care|x-ray\s+baggage|turnstile|toilet\s+blocks|loading\s+dock|morgue|paving|asphalt|sewer|sewage|pumping\s+station|gabah|jalan\/gang|korsik|pju\s+kwh|jasa\s+keamanan|tenaga\s+keamanan|keamanan\s+dan\s+parkir|jaringan\s+distribusi\s+air|jaringan\s+listrik|jaringan\s+irigasi|radar\s+cuaca|cleaning\s+service|landscape\s+maintenance|apparatus.*pumper|launch\s+tube|relay\s+assembly|cylinder\s+assembly|backplane\s+assembly|backup\s+flight\s+displ\w*|electronic\s+componen\w*|transmitter\s*,\s*pressur\w*|circuit\s+card\s+assemb\w*|gage\s*,\s*diff\s+press|thermometer\s*,\s*self-in\w*|mount\s*,\s*resilient|file\s+compactor|laptops\b|b1\s+mac|weapon\s+systems|valve,\s*hull|hull\/backup|power\s+equipment|server,\s*automatic|construction\s+of\s+cso|water\s+supply|debris\s+management|bulk\s+fuel|(?:fuel|water|cold|grain|chemical)\s+storage(?:\s+tanks?)?|storage\s+tanks?|standoff\s+defeat|explosive\s+hazards?|munitions|ordnance|ammunition|facility\s+maintenance|dredging|demolition|roof\s+replacement|bridge\s+repair|fire\s+alarm\s+system|e-scrap|precision\s+air\s+conditioners|architectural\s+consultancy|collection\/recovery\s+in\s+sma|gem\s*\|\s*all\s+bids|all\s+bids\s+on\s+gem|laminar\s+airflow|calibration\s+verification\s+and\s+certification\s+services\s+for\s+pharmacy|class\s+(?:1|10|100|1000|10000)\s+clean\s*rooms?)\b/i;

function stripAmbiguousPhysicalTerms(text: string): string {
  return stripPhysicalRfpAmbiguities(text);
}

function formatSamBuyerOrg(item: Record<string, any>, det?: Record<string, any>): string {
  const hierSources = [det?.data2?.organizationHierarchy, det?.organizationHierarchy, item.organizationHierarchy];
  for (const h of hierSources) {
    if (Array.isArray(h) && h.length > 0) {
      const names = h.map((o: any) => String(o?.name ?? "").trim()).filter(Boolean);
      if (names.length > 0) {
        const cleanNames = names.slice(0, 2).join(" — ");
        if (cleanNames && !/^(?:unknown|n\/a|none)$/i.test(cleanNames)) return cleanNames;
      }
    }
  }
  const parentPath = String(det?.fullParentPathName ?? det?.data2?.fullParentPathName ?? item.fullParentPathName ?? "").trim();
  if (parentPath) {
    const segs = parentPath
      .split(".")
      .map((s) => s.trim())
      .filter((s) => s.length >= 2 && !/^\d+[A-Z0-9]*$/i.test(s));
    if (segs.length > 0) return segs.slice(0, 2).join(" — ");
  }
  const orgName = String(det?.organizationName ?? item.organizationName ?? "").trim();
  if (orgName) return orgName;
  return "US Federal Agency (SAM.gov)";
}

function computePayloadHashHex(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= (ch + i) & 0xff;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
}

/**
 * Harvests live US federal active solicitations from SAM.gov's public opportunities search API
 * (zero API key required) and enriches matching IT/Cyber opportunities from SAM.gov's detail endpoint.
 */
export async function harvestUsSamPublic(
  sourceUrl = "https://sam.gov/api/prod/sgs/v1/search/?index=opp&page=0&size=40&sort=-modifiedDate&is_active=true",
  opts?: HarvesterNetworkOpts & { sourceName?: string; queries?: string[]; maxItems?: number },
): Promise<RawHarvestedOpportunity[]> {
  const now = opts?.now ?? new Date();
  const fetchedAt = now.toISOString();
  const hasCustomQueries = Array.isArray(opts?.queries) && opts.queries.length > 0;
  const queries = opts?.queries ?? [
    "cybersecurity",
    "\"zero trust\"",
    "\"ransomware\"",
    "\"disaster recovery\"",
    "\"business continuity\"",
    "\"immutable backup\"",
    "\"incident response\"",
    "\"security operations center\"",
    "\"Veeam\"",
    "\"Rubrik\"",
    "\"Cohesity\"",
    "\"Commvault\"",
    "firewall",
    "SIEM",
    "vulnerability",
    "\"cloud security\"",
    "\"information security\"",
  ];
  const maxItems = Math.min(Math.max(1, opts?.maxItems ?? 250), 400);
  const maxPagesPerQuery = hasCustomQueries ? 1 : 3;
  const seenIds = new Set<string>();
  const collected: RawHarvestedOpportunity[] = [];
  const baseUrl = new URL(sourceUrl);

  const candidates: Array<{ item: Record<string, any>; oppId: string; title: string; rawDesc: string }> = [];

  for (const q of queries) {
    for (let page = 0; page < maxPagesPerQuery; page++) {
      const searchUrl = new URL(baseUrl.toString());
      searchUrl.searchParams.set("index", "opp");
      searchUrl.searchParams.set("page", String(page));
      searchUrl.searchParams.set("size", hasCustomQueries ? "25" : "50");
      searchUrl.searchParams.set("sort", "-modifiedDate");
      searchUrl.searchParams.set("is_active", "true");
      searchUrl.searchParams.set("q", q);

      let res;
      try {
        res = await ssrfSafeFetch(searchUrl.toString(), {
          fetchFn: opts?.fetchFn,
          dnsLookup: opts?.dnsLookup,
          timeoutMs: opts?.timeoutMs ?? 12_000,
          maxBytes: opts?.maxBytes,
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
            Accept: "*/*",
          },
        });
      } catch {
        break;
      }

      if (!res.ok) break;
      let rows: Array<Record<string, any>> = [];
      try {
        const json = JSON.parse(res.body.toString("utf8"));
        rows = Array.isArray(json?._embedded?.results) ? json._embedded.results : [];
      } catch {
        break;
      }
      if (rows.length === 0) break;

      for (const item of rows) {
        const oppId = String(item._id ?? "").trim();
        if (!oppId || seenIds.has(oppId)) continue;
        const title = stripHtml(String(item.title ?? ""), 240);
        const rawDesc = stripHtml(String(item.descriptions?.[0]?.content ?? ""), 1200);
        const combined = `${title} ${rawDesc} ${JSON.stringify(item.naics ?? [])} ${JSON.stringify(item.psc ?? [])}`;
        if (!title || PHYSICAL_NOISE_EXCLUDE_RE.test(combined) || detectNonItPhysicalHomonym(title, rawDesc).isNonIt) continue;

        const naicsCodes = Array.isArray(item.naics)
          ? item.naics.map((n: any) => String(n?.code ?? "").trim()).filter(Boolean)
          : [];
        const pscCodes = Array.isArray(item.psc)
          ? item.psc.map((p: any) => String(p?.code ?? p ?? "").trim()).filter(Boolean)
          : [];
        const naicsPscJson = `${naicsCodes.join(" ")} ${pscCodes.join(" ")}`;
        const disambiguatedTitle = stripAmbiguousPhysicalTerms(title);
        const disambiguatedDesc = stripAmbiguousPhysicalTerms(rawDesc);

        const isMechanicalOrCivilNaics =
          (naicsCodes.some((c) => /^(?:236|237|238|325|326|332|333|334|335|336|339|488|5413|562)/.test(c)) ||
            pscCodes.some((p) => /^C/i.test(p))) &&
          !IT_CYBER_INCLUDE_RE.test(disambiguatedTitle);
        if (isMechanicalOrCivilNaics) continue;

        const isIt =
          IT_CYBER_INCLUDE_RE.test(disambiguatedTitle) ||
          IT_CYBER_INCLUDE_RE.test(disambiguatedDesc) ||
          /\b(541511|541512|541513|541519|518210|D302|D307|D310|D318|D399|7030)\b/i.test(naicsPscJson);
        if (!isIt) continue;

        const deadlineRaw = item.responseDate ? String(item.responseDate) : null;
        const parsedDeadline = parseProcurementDateToUtc(deadlineRaw, "US");
        if (parsedDeadline && new Date(parsedDeadline).getTime() < now.getTime()) continue;

        seenIds.add(oppId);
        candidates.push({ item, oppId, title, rawDesc });
        if (candidates.length >= maxItems) break;
      }

      if (candidates.length >= maxItems || rows.length < (hasCustomQueries ? 25 : 50)) break;
    }
    if (candidates.length >= maxItems) break;
  }

  // Enrich top 60 candidates concurrently in batches of 6 so SAM resourceLinks & POCs populate quickly
  const detailMap = new Map<string, Record<string, any>>();
  const enrichTargets = candidates.slice(0, 60);
  for (let i = 0; i < enrichTargets.length; i += 6) {
    const batch = enrichTargets.slice(i, i + 6);
    await Promise.all(
      batch.map(async ({ oppId }) => {
        try {
          const detRes = await ssrfSafeFetch(
            `https://sam.gov/api/prod/opps/v2/opportunities/${encodeURIComponent(oppId)}`,
            {
              fetchFn: opts?.fetchFn,
              dnsLookup: opts?.dnsLookup,
              timeoutMs: 8_000,
              headers: {
                "User-Agent":
                  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
                Accept: "*/*",
              },
            },
          );
          if (detRes.ok) {
            detailMap.set(oppId, JSON.parse(detRes.body.toString("utf8")));
          }
        } catch {
          // Keep base search payload cleanly
        }
      }),
    );
  }

  for (const { item, oppId, title, rawDesc } of candidates) {
    let contactEmails: string[] = [];
    let detailDesc = rawDesc;
    const pdfUrls: string[] = [];
    const samDetailObj = detailMap.get(oppId);

    if (samDetailObj) {
      const pocs = Array.isArray(samDetailObj?.data2?.pointOfContact)
        ? samDetailObj.data2.pointOfContact
        : Array.isArray(samDetailObj?.pointOfContact)
          ? samDetailObj.pointOfContact
          : [];
      contactEmails = pocs
        .map((p: any) => String(p?.email ?? "").trim())
        .filter((e: string) => e.includes("@"));
      const richBody = stripHtml(
        String(samDetailObj?.description?.[0]?.body ?? samDetailObj?.data2?.description ?? ""),
        6_000,
      );
      if (richBody) detailDesc = richBody;
      const links = Array.isArray(samDetailObj?.data2?.resourceLinks) ? samDetailObj.data2.resourceLinks : [];
      for (const l of links) {
        const safe = toSafePublicHttpUrl(String(typeof l === "string" ? l : l?.url ?? ""), "https://sam.gov");
        if (safe && !pdfUrls.includes(safe)) pdfUrls.push(safe);
      }
    }

    if (PHYSICAL_NOISE_EXCLUDE_RE.test(`${title} ${detailDesc}`) || detectNonItPhysicalHomonym(title, detailDesc).isNonIt) continue;
    const buyerOrg = formatSamBuyerOrg(item, samDetailObj);
    const solNum = String(item.solicitationNumber ?? oppId).trim();
    const deadlineRaw = item.responseDate ? String(item.responseDate) : null;
    const officialViewUrl = `https://sam.gov/opp/${encodeURIComponent(oppId)}/view`;
    const payloadHash = computePayloadHashHex(`${oppId}|${solNum}|${detailDesc}|${deadlineRaw ?? ""}`);

    collected.push({
      sourceName: opts?.sourceName ?? "SAM.gov Public Opportunities Search",
      sourceType: "us_sam_public",
      country: "US",
      recordKind: "ACTIVE_TENDER",
      externalNoticeId: solNum,
      title,
      buyerOrg,
      summary: detailDesc || `${title} — Solicitation ${solNum} on SAM.gov`,
      sourceUrl: officialViewUrl,
      pdfUrls,
      postedAt: parseProcurementDateToUtc(item.publishDate ? String(item.publishDate) : null, "US"),
      deadlineAt: parseProcurementDateToUtc(deadlineRaw, "US"),
      deadlineRaw,
      budgetAmount: null,
      budgetCurrency: null,
      budgetRaw: "See SAM.gov solicitation",
      budgetVerified: false,
      verificationTier: "OFFICIAL_API",
      portalStatus: "verified",
      language: "en",
      contactEmails,
      naicsOrCategory: item.naics?.[0]?.code ? String(item.naics[0].code) : null,
      rawPayload: {
        samId: oppId,
        docSha256: payloadHash,
        buyerDomain: "sam.gov",
      },
      fetchedAt,
    });
  }

  return collected;
}

/**
 * Harvests live active procurement solicitations from NYC OpenData City Record Online (`dg92-zbpx.json`).
 */
export async function harvestUsNycCityRecord(
  sourceUrl = "https://data.cityofnewyork.us/resource/dg92-zbpx.json",
  opts?: HarvesterNetworkOpts & { sourceName?: string },
): Promise<RawHarvestedOpportunity[]> {
  const now = opts?.now ?? new Date();
  const fetchedAt = now.toISOString();
  const todayStr = now.toISOString().slice(0, 10);
  const terms = [
    "cybersecurity",
    "software",
    "security",
    "network",
    "cloud",
    "backup",
    "disaster recovery",
    "technology",
    "data",
    "system",
  ];
  const seen = new Set<string>();
  const out: RawHarvestedOpportunity[] = [];

  for (const term of terms) {
    const u = new URL(sourceUrl);
    u.searchParams.set("$limit", "50");
    u.searchParams.set("$order", "due_date ASC");
    u.searchParams.set("$where", `due_date >= '${todayStr}T00:00:00' AND due_date < '2035-01-01T00:00:00'`);
    u.searchParams.set("type_of_notice_description", "Solicitation");
    u.searchParams.set("$q", term);

    let res;
    try {
      res = await ssrfSafeFetch(u.toString(), {
        fetchFn: opts?.fetchFn,
        dnsLookup: opts?.dnsLookup,
        timeoutMs: opts?.timeoutMs ?? 12_000,
        headers: { "User-Agent": DEFAULT_UA, Accept: "application/json" },
      });
    } catch {
      continue;
    }
    if (!res.ok) continue;

    let rows: Array<Record<string, any>> = [];
    try {
      const parsed = JSON.parse(res.body.toString("utf8"));
      rows = Array.isArray(parsed) ? parsed : [];
    } catch {
      continue;
    }

    for (const r of rows) {
      const reqId = String(r.request_id ?? "").trim();
      const title = stripHtml(String(r.short_title ?? ""), 240);
      if (!reqId || !title || seen.has(reqId)) continue;
      if (/\b(?:cancel|cancellation|plumbing|paving|asphalt|landscape|sanctuary|fire alarm|construction of)\b/i.test(title)) {
        continue;
      }
      if (!IT_CYBER_INCLUDE_RE.test(`${title} ${r.category_description ?? ""} ${r.additional_description_1 ?? ""}`)) {
        continue;
      }

      const rawDue = r.due_date ? String(r.due_date).trim() : "";
      const dueDateParts = /^(\d{4})-(\d{2})-(\d{2})/.exec(rawDue);
      const dueOffsetMin = dueDateParts
        ? getUsEasternOffsetMinutes(Number(dueDateParts[1]), Number(dueDateParts[2]), Number(dueDateParts[3]))
        : -300;
      const dueTzLabel = dueDateParts
        ? getUsEasternTzLabel(Number(dueDateParts[1]), Number(dueDateParts[2]), Number(dueDateParts[3]))
        : "EST";
      const dueDate = rawDue ? new Date(`${rawDue.replace(/Z$/, "")}${formatOffsetIsoSuffix(dueOffsetMin)}`) : null;
      if (!rawDue || !dueDate || Number.isNaN(dueDate.getTime()) || dueDate.getTime() < now.getTime() || dueDate.getUTCFullYear() > 2035) {
        continue;
      }

      seen.add(reqId);
      const pin = String(r.pin ?? reqId).trim();
      const agency = String(r.agency_name ?? "City of New York").trim();
      const email = typeof r.email === "string" && r.email.includes("@") ? r.email.trim() : "";
      const contactLine = [r.contact_name ? String(r.contact_name).trim() : "", email].filter(Boolean).join(" — ");
      const desc = stripHtml(String(r.additional_description_1 ?? ""), 600);
      const detailUrl = `https://a856-cityrecord.nyc.gov/RequestDetail/${encodeURIComponent(reqId)}`;

      out.push({
        sourceName: opts?.sourceName ?? "NYC OpenData City Record Solicitations",
        sourceType: "us_nyc_cityrecord",
        country: "US",
        recordKind: "ACTIVE_TENDER",
        externalNoticeId: `NYC-${pin}`,
        title,
        buyerOrg: `NYC — ${agency}`,
        summary: [
          desc || title,
          r.category_description ? `Category: ${r.category_description}` : "",
          contactLine ? `RFP Contact: ${contactLine}` : "",
        ]
          .filter(Boolean)
          .join(" | "),
        sourceUrl: detailUrl,
        pdfUrls: [],
        postedAt: r.start_date
          ? (() => {
              const sDate = String(r.start_date).slice(0, 10);
              const sp = /^(\d{4})-(\d{2})-(\d{2})$/.exec(sDate);
              const startTz = sp ? getUsEasternTzLabel(Number(sp[1]), Number(sp[2]), Number(sp[3])) : "EST";
              return parseProcurementDateToUtc(`${sDate} 00:00 ${startTz}`, "US");
            })()
          : null,
        deadlineAt: dueDate.toISOString(),
        deadlineRaw: `${rawDue.slice(0, 16).replace("T", " ")} ${dueTzLabel}`,
        budgetAmount: r.contract_amount ? parseProcurementBudget(String(r.contract_amount), "US").amount : null,
        budgetCurrency: r.contract_amount ? "USD" : null,
        budgetRaw: r.contract_amount ? `$${r.contract_amount}` : "Not disclosed on City Record",
        budgetVerified: Boolean(r.contract_amount),
        verificationTier: "OFFICIAL_API",
        portalStatus: "verified",
        language: "en",
        contactEmails: email ? [email] : [],
        naicsOrCategory: r.category_description ? String(r.category_description) : null,
        rawPayload: {
          requestId: reqId,
          pin,
          docSha256: computePayloadHashHex(`${reqId}|${pin}|${title}|${rawDue}`),
          buyerDomain: "nyc.gov",
        },
        fetchedAt,
      });

      if (out.length >= 80) break;
    }
    if (out.length >= 80) break;
  }

  return out;
}

/**
 * Harvests live open US federal cybersecurity funding/RFP opportunities from Grants.gov public search2 API.
 */
export async function harvestUsGrantsGov(
  sourceUrl = "https://api.grants.gov/v1/api/search2",
  opts?: HarvesterNetworkOpts & { sourceName?: string },
): Promise<RawHarvestedOpportunity[]> {
  const now = opts?.now ?? new Date();
  const fetchedAt = now.toISOString();
  const keywords = [
    "cybersecurity",
    "cyber resilience",
    "information security",
    "critical infrastructure",
    "network security",
  ];
  const seenIds = new Set<string>();
  const out: RawHarvestedOpportunity[] = [];

  for (const keyword of keywords) {
    let res;
    try {
      res = await ssrfSafeFetch(sourceUrl, {
        method: "POST",
        fetchFn: opts?.fetchFn,
        dnsLookup: opts?.dnsLookup,
        timeoutMs: opts?.timeoutMs ?? 12_000,
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "User-Agent": DEFAULT_UA,
        },
        body: JSON.stringify({ rows: 50, keyword, oppStatuses: "posted" }),
      });
    } catch {
      continue;
    }

    if (!res.ok) continue;
    let hits: Array<Record<string, any>> = [];
    try {
      const json = JSON.parse(res.body.toString("utf8"));
      hits = Array.isArray(json?.data?.oppHits) ? json.data.oppHits : [];
    } catch {
      continue;
    }

    for (const h of hits) {
      const id = String(h.id ?? "").trim();
      const num = String(h.number ?? id).trim();
      const title = stripHtml(String(h.title ?? ""), 240);
      if (!id || seenIds.has(id) || !title || !IT_CYBER_INCLUDE_RE.test(title)) continue;
      const closeDateRaw = typeof h.closeDate === "string" && h.closeDate.trim() ? h.closeDate.trim() : null;
      const parsedClose = closeDateRaw ? parseProcurementDateToUtc(closeDateRaw, "US") : null;
      if (parsedClose && new Date(parsedClose).getTime() < now.getTime()) continue;

      seenIds.add(id);
      out.push({
        sourceName: opts?.sourceName ?? "Grants.gov Federal Cyber Grants API",
        sourceType: "us_grants_gov",
        country: "US",
        recordKind: "ACTIVE_TENDER",
        externalNoticeId: num,
        title,
        buyerOrg: String(h.agency ?? h.agencyCode ?? "US Federal Agency").trim(),
        summary: `Federal Grants.gov Opportunity ${num} — ${title}`,
        sourceUrl: `https://www.grants.gov/search-results-detail/${encodeURIComponent(id)}`,
        pdfUrls: [],
        postedAt: h.openDate ? parseProcurementDateToUtc(String(h.openDate), "US") : null,
        deadlineAt: parsedClose,
        deadlineRaw: closeDateRaw
          ? `${closeDateRaw} ${
              parsedClose
                ? (() => {
                    const d = new Date(parsedClose);
                    return getUsEasternTzLabel(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
                  })()
                : "EST"
            }`
          : null,
        budgetAmount: null,
        budgetCurrency: null,
        budgetRaw: "Federal grant ceiling",
        budgetVerified: false,
        verificationTier: "OFFICIAL_API",
        portalStatus: "verified",
        language: "en",
        contactEmails: [],
        naicsOrCategory: null,
        rawPayload: {
          grantsId: id,
          docSha256: computePayloadHashHex(`${id}|${num}|${title}`),
          buyerDomain: "grants.gov",
        },
        fetchedAt,
      });

      if (out.length >= 60) break;
    }
    if (out.length >= 60) break;
  }

  return out;
}

/**
 * Harvests live active Indian public-sector bank IT / Cybersecurity / NGFW / Backup tenders
 * from State Bank of India's official procurement portal (`sbi.bank.in`).
 */
export async function harvestIndiaSbiTenders(
  sourceUrl = "https://sbi.bank.in/web/sbi-in-the-news/procurement-news",
  opts?: HarvesterNetworkOpts & { sourceName?: string },
): Promise<RawHarvestedOpportunity[]> {
  const now = opts?.now ?? new Date();
  const fetchedAt = now.toISOString();

  const res = await ssrfSafeFetch(sourceUrl, {
    fetchFn: opts?.fetchFn,
    dnsLookup: opts?.dnsLookup,
    timeoutMs: opts?.timeoutMs ?? 15_000,
    maxBytes: opts?.maxBytes ?? 6 * 1024 * 1024,
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      Accept: "text/html,*/*",
    },
  });
  if (!res.ok) throw new Error(`SBI Procurement HTTP ${res.status}`);

  const html = res.body.toString("utf8");
  const trMatches = html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi);
  const out: RawHarvestedOpportunity[] = [];
  const seen = new Set<string>();

  for (const m of trMatches) {
    const raw = m[1];
    const text = stripHtml(raw, 900);
    if (!text || !/\b20\d{2}\b/.test(text)) continue;
    if (PHYSICAL_NOISE_EXCLUDE_RE.test(text)) continue;
    if (!IT_CYBER_INCLUDE_RE.test(text)) continue;

    const pdfLinks = [...raw.matchAll(/href=["']([^"']+\.pdf[^"']*)["']/gi)]
      .map((x) => toSafePublicHttpUrl(x[1], "https://sbi.bank.in"))
      .filter((u): u is string => Boolean(u));
    if (pdfLinks.length === 0) continue;

    // Extract SBI notice code (e.g. SBI/GITC/IT-NETWORK TECHNOLOGY/2026/2027/1518 or SBIT/AMC-HW/2026-27/01)
    const idMatch = /\b((?:SBI|SBIT|ITS|GEM)\/[A-Z0-9 ._-]{2,}(?:\/[A-Z0-9 ._-]{2,}){1,5})\b/i.exec(text);
    const noticeId = idMatch ? idMatch[1].trim() : computePayloadHashHex(text);
    if (seen.has(noticeId)) continue;

    // Dates formatted like 30-Nov-2026 22-Dec-2026
    const dates = [...text.matchAll(/\b(\d{1,2}-[A-Za-z]{3}-20\d{2})\b/g)].map((d) => d[1]);
    const postedRaw = dates[0] ?? null;
    const closeRaw = dates[1] ?? dates[0] ?? null;
    const deadlineAt = closeRaw ? parseProcurementDateToUtc(`${closeRaw} 17:00 IST`, "IN") : null;
    if (deadlineAt && new Date(deadlineAt).getTime() < now.getTime()) continue;

    // Extract title cleanly from ": REQUEST FOR PROPOSAL ... DD-MMM-YYYY"
    const colonIdx = text.indexOf(":");
    let title = colonIdx >= 0 ? text.slice(colonIdx + 1) : text;
    if (closeRaw) {
      const dateCut = title.search(/\b\d{1,2}-[A-Za-z]{3}-20\d{2}\b/);
      if (dateCut > 12) title = title.slice(0, dateCut);
    }
    title = title.replace(/\b(?:REQUEST FOR PROPOSAL|TENDER NOTICE|RFP)\s+FOR\s+/i, "RFP: ").trim().slice(0, 220);
    if (title.length < 12) continue;

    const buyerOrg = /^SBI,\s*GITC|^GLOBAL IT CENTRE/i.test(text)
      ? "State Bank of India — Global IT Centre (GITC)"
      : "State Bank of India (Public Sector Bank)";

    seen.add(noticeId);
    out.push({
      sourceName: opts?.sourceName ?? "SBI Official Procurement & GITC RFPs",
      sourceType: "in_sbi_procurement",
      country: "IN",
      recordKind: "ACTIVE_TENDER",
      externalNoticeId: noticeId,
      title,
      buyerOrg,
      summary: text.slice(0, 500),
      sourceUrl: pdfLinks[0],
      pdfUrls: pdfLinks,
      postedAt: postedRaw ? parseProcurementDateToUtc(`${postedRaw} 09:00 IST`, "IN") : null,
      deadlineAt,
      deadlineRaw: closeRaw ? `${closeRaw} 17:00 IST` : null,
      budgetAmount: null,
      budgetCurrency: "INR",
      budgetRaw: "See SBI RFP PDF",
      budgetVerified: false,
      verificationTier: "OFFICIAL_PORTAL",
      portalStatus: "verified",
      language: "en",
      contactEmails: extractEmailsFromText(text),
      naicsOrCategory: "Banking IT / Cybersecurity",
      rawPayload: {
        portalUrl: sourceUrl,
        docSha256: computePayloadHashHex(`${noticeId}|${pdfLinks[0]}|${closeRaw ?? ""}`),
        buyerDomain: "sbi.bank.in",
      },
      fetchedAt,
    });

    if (out.length >= 100) break;
  }

  return out;
}

/**
 * Harvests live active Indian central bank IT / Network / Security RFPs
 * from Reserve Bank of India (`rbi.org.in`).
 */
export async function harvestIndiaRbiTenders(
  sourceUrl = "https://www.rbi.org.in/Scripts/bs_viewTenders.aspx",
  opts?: HarvesterNetworkOpts & { sourceName?: string },
): Promise<RawHarvestedOpportunity[]> {
  const now = opts?.now ?? new Date();
  const fetchedAt = now.toISOString();

  const res = await ssrfSafeFetch(sourceUrl, {
    fetchFn: opts?.fetchFn,
    dnsLookup: opts?.dnsLookup,
    timeoutMs: opts?.timeoutMs ?? 15_000,
    maxBytes: opts?.maxBytes,
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      Accept: "text/html,*/*",
    },
  });
  if (!res.ok) throw new Error(`RBI Tenders HTTP ${res.status}`);

  const html = res.body.toString("utf8");
  const out: RawHarvestedOpportunity[] = [];
  const seen = new Set<string>();

  for (const m of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const raw = m[1];
    const text = stripHtml(raw, 700);
    if (!text || text.length < 30 || PHYSICAL_NOISE_EXCLUDE_RE.test(text)) continue;
    if (!IT_CYBER_INCLUDE_RE.test(text)) continue;

    const pdfLinks = [...raw.matchAll(/href=["']([^"']+\.pdf[^"']*)["']/gi)]
      .map((x) => toSafePublicHttpUrl(x[1], "https://www.rbi.org.in"))
      .filter((u): u is string => Boolean(u));
    if (pdfLinks.length === 0) continue;

    const dates = [...text.matchAll(/\b([A-Z][a-z]{2}\s+\d{1,2},\s+20\d{2})\b/g)].map((d) => d[1]);
    const closeRaw = dates.length >= 2 ? dates[dates.length - 1] : dates[0] ?? null;
    const deadlineAt = closeRaw ? parseProcurementDateToUtc(`${closeRaw} 17:00 IST`, "IN") : null;
    if (deadlineAt && new Date(deadlineAt).getTime() < now.getTime()) continue;

    const cleanTitle = text
      .replace(/^[A-Z][a-z]{2}\s+\d{1,2},\s+20\d{2}\s+/, "")
      .replace(/\s+[A-Z][a-z]{2}\s+\d{1,2},\s+20\d{2}(?:\s+\d+\s*kb)?$/i, "")
      .replace(/\s+\d+\s*kb$/i, "")
      .trim()
      .slice(0, 220);

    if (cleanTitle.length < 15 || seen.has(pdfLinks[0])) continue;
    seen.add(pdfLinks[0]);

    const fileCode = /\/([^/]+)\.PDF/i.exec(pdfLinks[0])?.[1]?.slice(0, 24) ?? computePayloadHashHex(pdfLinks[0]);
    out.push({
      sourceName: opts?.sourceName ?? "RBI Official Tenders Portal",
      sourceType: "in_rbi_tenders",
      country: "IN",
      recordKind: "ACTIVE_TENDER",
      externalNoticeId: `RBI-${fileCode}`,
      title: cleanTitle,
      buyerOrg: "Reserve Bank of India (RBI)",
      summary: text.slice(0, 500),
      sourceUrl: pdfLinks[0],
      pdfUrls: pdfLinks,
      postedAt: dates[0] ? parseProcurementDateToUtc(`${dates[0]} 09:00 IST`, "IN") : null,
      deadlineAt,
      deadlineRaw: closeRaw ? `${closeRaw} 17:00 IST` : null,
      budgetAmount: null,
      budgetCurrency: "INR",
      budgetRaw: "See RBI RFP document",
      budgetVerified: false,
      verificationTier: "OFFICIAL_PORTAL",
      portalStatus: "verified",
      language: "en",
      contactEmails: [],
      naicsOrCategory: "Central Bank IT / Network Security",
      rawPayload: {
        portalUrl: sourceUrl,
        docSha256: computePayloadHashHex(`${fileCode}|${pdfLinks[0]}|${closeRaw ?? ""}`),
        buyerDomain: "rbi.org.in",
      },
      fetchedAt,
    });

    if (out.length >= 100) break;
  }

  return out;
}

/**
 * Harvests live IT / SIEM / VAPT / Server tenders from Bank of Baroda Corporate Office (`bankofbaroda.bank.in/tenders/corporate-office`).
 */
export async function harvestIndiaBobTenders(
  sourceUrl = "https://bankofbaroda.bank.in/tenders/corporate-office",
  opts?: HarvesterNetworkOpts & { sourceName?: string },
): Promise<RawHarvestedOpportunity[]> {
  const now = opts?.now ?? new Date();
  const fetchedAt = now.toISOString();

  const res = await ssrfSafeFetch(sourceUrl, {
    fetchFn: opts?.fetchFn,
    dnsLookup: opts?.dnsLookup,
    timeoutMs: opts?.timeoutMs ?? 15_000,
    maxBytes: opts?.maxBytes ?? 6 * 1024 * 1024,
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      Accept: "text/html,*/*",
    },
  });
  if (!res.ok) throw new Error(`Bank of Baroda Tenders HTTP ${res.status}`);

  const html = res.body.toString("utf8");
  const seen = new Set<string>();
  const linkCandidates: Array<{ url: string; title: string; slug: string }> = [];

  for (const m of html.matchAll(/<a[^>]+href=["']([^"']*\/tenders\/corporate-office\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const rawHref = m[1];
    if (/archived/i.test(rawHref)) continue;
    const safeUrl = toSafePublicHttpUrl(rawHref, "https://bankofbaroda.bank.in");
    if (!safeUrl || seen.has(safeUrl)) continue;
    const title = stripHtml(m[2], 240);
    if (!title || title.length < 15) continue;
    if (PHYSICAL_NOISE_EXCLUDE_RE.test(title) || !IT_CYBER_INCLUDE_RE.test(title)) continue;
    seen.add(safeUrl);
    const slug = new URL(safeUrl).pathname.split("/").filter(Boolean).pop() ?? "";
    linkCandidates.push({ url: safeUrl, title, slug });
    if (linkCandidates.length >= 60) break;
  }

  const out: RawHarvestedOpportunity[] = [];
  for (let i = 0; i < linkCandidates.length; i += 3) {
    const batch = linkCandidates.slice(i, i + 3);
    const results = await Promise.all(
      batch.map(async ({ url: detailUrl, title, slug }) => {
        let publishDate: string | null = null;
        let closeDate: string | null = null;
        let pdfUrls: string[] = [];
        let cleanDetail = title;

        try {
          const detRes = await ssrfSafeFetch(detailUrl, {
            fetchFn: opts?.fetchFn,
            dnsLookup: opts?.dnsLookup,
            timeoutMs: 12_000,
            headers: {
              "User-Agent":
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
              Accept: "text/html,*/*",
            },
          });
          if (detRes.ok) {
            const detHtml = detRes.body.toString("utf8");
            const mainText = detHtml
              .replace(/<header[\s\S]*?<\/header>/gi, " ")
              .replace(/<nav[\s\S]*?<\/nav>/gi, " ")
              .replace(/<footer[\s\S]*?<\/footer>/gi, " ");
            cleanDetail = stripHtml(mainText, 900) || title;

            const pubMatch = /Publish\s+Date\s*:\s*([A-Za-z]+\s+\d{1,2},?\s+20\d{2}|\d{1,2}[-/]\w+[-/]20\d{2})/i.exec(cleanDetail);
            const closeMatch = /Last\s+Date\s+(?:of|for)\s+Submission\s*:\s*([A-Za-z]+\s+\d{1,2},?\s+20\d{2}|\d{1,2}[-/]\w+[-/]20\d{2})/i.exec(cleanDetail);
            if (pubMatch) publishDate = pubMatch[1];
            if (closeMatch) closeDate = closeMatch[1];

            pdfUrls = [...detHtml.matchAll(/href=["']([^"']+\.pdf[^"']*)["']/gi)]
              .map((x) => toSafePublicHttpUrl(x[1], "https://bankofbaroda.bank.in"))
              .filter((u): u is string => typeof u === "string" && /\/tenders2?\//i.test(u));
          }
        } catch {
          // Proceed cleanly with listing metadata
        }

        if (PHYSICAL_NOISE_EXCLUDE_RE.test(cleanDetail)) return null;
        const deadlineAt = closeDate ? parseProcurementDateToUtc(`${closeDate} 17:00 IST`, "IN") : null;
        if (deadlineAt && new Date(deadlineAt).getTime() < now.getTime()) return null;

        const gemMatch = /\b(GEM\/20\d{2}\/[A-Z0-9]+\/\d+)\b/i.exec(`${title} ${cleanDetail}`);
        const noticeId = gemMatch
          ? gemMatch[1].toUpperCase()
          : `BOB-${(slug.slice(0, 28) || computePayloadHashHex(detailUrl)).toUpperCase()}`;

        return {
          sourceName: opts?.sourceName ?? "Bank of Baroda Corporate Office Tenders",
          sourceType: "in_bob_tenders",
          country: "IN" as const,
          recordKind: "ACTIVE_TENDER" as const,
          externalNoticeId: noticeId,
          title,
          buyerOrg: "Bank of Baroda — Corporate Office",
          summary: cleanDetail.slice(0, 500),
          sourceUrl: detailUrl,
          pdfUrls,
          postedAt: publishDate ? parseProcurementDateToUtc(`${publishDate} 09:00 IST`, "IN") : null,
          deadlineAt,
          deadlineRaw: closeDate ? `${closeDate} 17:00 IST` : null,
          budgetAmount: null,
          budgetCurrency: "INR",
          budgetRaw: "See Bank of Baroda RFP PDF",
          budgetVerified: false,
          verificationTier: "OFFICIAL_PORTAL" as const,
          portalStatus: "verified" as const,
          language: "en" as const,
          contactEmails: extractEmailsFromText(cleanDetail),
          naicsOrCategory: "Banking IT / Cybersecurity",
          rawPayload: {
            portalUrl: sourceUrl,
            detailUrl,
            docSha256: computePayloadHashHex(`${noticeId}|${detailUrl}|${closeDate ?? ""}`),
            buyerDomain: "bankofbaroda.bank.in",
          },
          fetchedAt,
        } satisfies RawHarvestedOpportunity;
      }),
    );

    for (const item of results) {
      if (item) out.push(item);
    }
  }

  return out;
}

/**
 * Harvests live official Indian Government (MeitY) C-DAC IT, Cloud/DC, HPC, and Application Support tenders (`cdac.in`).
 */
export async function harvestIndiaCdacTenders(
  sourceUrl = "https://www.cdac.in/index.aspx?id=tenders",
  opts?: HarvesterNetworkOpts & { sourceName?: string },
): Promise<RawHarvestedOpportunity[]> {
  const now = opts?.now ?? new Date();
  const fetchedAt = now.toISOString();

  const res = await ssrfSafeFetch(sourceUrl, {
    fetchFn: opts?.fetchFn,
    dnsLookup: opts?.dnsLookup,
    timeoutMs: opts?.timeoutMs ?? 15_000,
    maxBytes: opts?.maxBytes,
    headers: { "User-Agent": DEFAULT_UA, Accept: "text/html,*/*" },
  });
  if (!res.ok) throw new Error(`C-DAC Tenders HTTP ${res.status}`);

  const html = res.body.toString("utf8");
  const seen = new Set<string>();
  const out: RawHarvestedOpportunity[] = [];

  for (const m of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const raw = m[1];
    const text = stripHtml(raw.replace(/--!?>/g, " "), 700);
    if (!text || !/\b20\d{2}\b/.test(text)) continue;

    const dtMatch = /\b(20\d{2}-\d{2}-\d{2})(?:\s+(\d{2}:\d{2})(?::\d{2})?)?\b/.exec(text);
    if (!dtMatch) continue;
    const deadlineAt = parseProcurementDateToUtc(`${dtMatch[1]} ${dtMatch[2] || "17:00"} IST`, "IN");
    if (deadlineAt && new Date(deadlineAt).getTime() < now.getTime()) continue;

    const cleanTitle = text
      .slice(0, dtMatch.index)
      .replace(/--!?>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 220);
    if (cleanTitle.length < 15) continue;
    if (PHYSICAL_NOISE_EXCLUDE_RE.test(cleanTitle)) continue;
    if (
      !IT_CYBER_INCLUDE_RE.test(cleanTitle) &&
      !/\b(?:cloud|dc\s+infrastructure|data\s+center|hpc|server|application\s+support|l1\s+application|helpdesk)\b/i.test(cleanTitle)
    ) {
      continue;
    }

    const detailRel = /href=["']([^"']*tenders_details[^"']*)["']/i.exec(raw)?.[1];
    const detailUrl = detailRel ? toSafePublicHttpUrl(detailRel, "https://www.cdac.in") : null;
    const targetUrl = detailUrl || sourceUrl;
    if (seen.has(cleanTitle.toLowerCase())) continue;
    seen.add(cleanTitle.toLowerCase());

    const tokenMatch = /token=([A-Za-z0-9_=+-]+)/i.exec(detailRel || "");
    const noticeId = tokenMatch
      ? `CDAC-${tokenMatch[1].replace(/=+$/, "").slice(0, 18).toUpperCase()}`
      : `CDAC-${computePayloadHashHex(cleanTitle)}`;

    out.push({
      sourceName: opts?.sourceName ?? "C-DAC Official Tenders (MeitY India)",
      sourceType: "in_cdac_tenders",
      country: "IN",
      recordKind: "ACTIVE_TENDER",
      externalNoticeId: noticeId,
      title: cleanTitle,
      buyerOrg: "Centre for Development of Advanced Computing (C-DAC)",
      summary: `${cleanTitle} (Deadline: ${dtMatch[1]} ${dtMatch[2] || "17:00"} IST)`,
      sourceUrl: targetUrl,
      pdfUrls: [],
      postedAt: null,
      deadlineAt,
      deadlineRaw: `${dtMatch[1]} ${dtMatch[2] || "17:00"} IST`,
      budgetAmount: null,
      budgetCurrency: "INR",
      budgetRaw: "See C-DAC Tender Portal",
      budgetVerified: false,
      verificationTier: "OFFICIAL_PORTAL",
      portalStatus: "verified",
      language: "en",
      contactEmails: [],
      naicsOrCategory: "Government Cloud / HPC / IT Infrastructure",
      rawPayload: {
        portalUrl: sourceUrl,
        docSha256: computePayloadHashHex(`${noticeId}|${cleanTitle}|${dtMatch[1]}`),
        buyerDomain: "cdac.in",
      },
      fetchedAt,
    });
  }

  return out;
}

/**
 * Harvests live active tenders from RailTel Corporation of India (`railtel.in/tenders/active-tenders.html`).
 */
export async function harvestIndiaRailtelTenders(
  sourceUrl = "https://www.railtel.in/tenders/active-tenders.html",
  opts?: HarvesterNetworkOpts & { sourceName?: string },
): Promise<RawHarvestedOpportunity[]> {
  const now = opts?.now ?? new Date();
  const fetchedAt = now.toISOString();

  const res = await ssrfSafeFetch(sourceUrl, {
    fetchFn: opts?.fetchFn,
    dnsLookup: opts?.dnsLookup,
    timeoutMs: opts?.timeoutMs ?? 15_000,
    maxBytes: opts?.maxBytes,
    headers: { "User-Agent": DEFAULT_UA, Accept: "text/html,*/*" },
  });
  if (!res.ok) throw new Error(`RailTel Tenders HTTP ${res.status}`);

  const html = res.body.toString("utf8");
  const seen = new Set<string>();
  const out: RawHarvestedOpportunity[] = [];

  for (const m of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const raw = m[1];
    const text = stripHtml(raw, 800);
    if (!text || !/\b20\d{2}\b/.test(text)) continue;
    const dmy = /\b(\d{2})\/(\d{2})\/(20\d{2})\b/.exec(text);
    if (!dmy) continue;

    const isoDate = `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
    const deadlineAt = parseProcurementDateToUtc(`${isoDate} 17:00 IST`, "IN");
    if (deadlineAt && new Date(deadlineAt).getTime() < now.getTime()) continue;

    if (PHYSICAL_NOISE_EXCLUDE_RE.test(text)) continue;
    if (
      !IT_CYBER_INCLUDE_RE.test(text) &&
      !/\b(?:router|switch|optic\s*fib(?:er|re)|wi-?fi|network|server|data\s+center|cloud|cyber|firewall|software)\b/i.test(text)
    ) {
      continue;
    }

    const gemMatch = /\b(GEM\/20\d{2}\/[A-Z0-9]+\/\d+)\b/i.exec(text);
    const noticeId = gemMatch ? gemMatch[1].toUpperCase() : `RAILTEL-${computePayloadHashHex(text)}`;
    if (seen.has(noticeId)) continue;
    seen.add(noticeId);

    const detailRel = /href=["']([^"']*active-tenders\/[^"']+)["']/i.exec(raw)?.[1];
    const detailUrl = (detailRel ? toSafePublicHttpUrl(detailRel, "https://www.railtel.in") : null) || sourceUrl;
    const cleanTitle = text
      .slice((dmy.index ?? 0) + dmy[0].length)
      .replace(/\s+View$/i, "")
      .trim()
      .slice(0, 220);
    if (cleanTitle.length < 15) continue;

    out.push({
      sourceName: opts?.sourceName ?? "RailTel Corporation Active Tenders",
      sourceType: "in_railtel_tenders",
      country: "IN",
      recordKind: "ACTIVE_TENDER",
      externalNoticeId: noticeId,
      title: cleanTitle,
      buyerOrg: "RailTel Corporation of India Ltd. (PSU)",
      summary: `${noticeId}: ${cleanTitle} (Due ${isoDate} IST)`,
      sourceUrl: detailUrl,
      pdfUrls: [],
      postedAt: null,
      deadlineAt,
      deadlineRaw: `${isoDate} 17:00 IST`,
      budgetAmount: null,
      budgetCurrency: "INR",
      budgetRaw: "See RailTel / GeM Tender Notice",
      budgetVerified: false,
      verificationTier: "OFFICIAL_PORTAL",
      portalStatus: "verified",
      language: "en",
      contactEmails: [],
      naicsOrCategory: "Telecom / Networking / IT PSU Tender",
      rawPayload: {
        portalUrl: sourceUrl,
        docSha256: computePayloadHashHex(`${noticeId}|${cleanTitle}|${isoDate}`),
        buyerDomain: "railtel.in",
      },
      fetchedAt,
    });
  }

  return out;
}

/**
 * Harvests live active tenders from SEBI (`sebi.gov.in/sebiweb/about/AboutAction.do?doTender=yes`).
 */
export async function harvestIndiaSebiTenders(
  sourceUrl = "https://www.sebi.gov.in/sebiweb/about/AboutAction.do?doTender=yes",
  opts?: HarvesterNetworkOpts & { sourceName?: string },
): Promise<RawHarvestedOpportunity[]> {
  const now = opts?.now ?? new Date();
  const fetchedAt = now.toISOString();

  const res = await ssrfSafeFetch(sourceUrl, {
    fetchFn: opts?.fetchFn,
    dnsLookup: opts?.dnsLookup,
    timeoutMs: opts?.timeoutMs ?? 15_000,
    maxBytes: opts?.maxBytes,
    headers: { "User-Agent": DEFAULT_UA, Accept: "text/html,*/*" },
  });
  if (!res.ok) throw new Error(`SEBI Tenders HTTP ${res.status}`);

  const html = res.body.toString("utf8");
  const seen = new Set<string>();
  const out: RawHarvestedOpportunity[] = [];

  for (const m of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const rawRow = m[1];
    const tdCells = [...rawRow.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((x) => x[1]);
    if (tdCells.length < 4) continue;

    const noticeCol = stripHtml(tdCells[0], 120);
    const issuedRaw = stripHtml(tdCells[1], 60);
    const endRaw = stripHtml(tdCells[2], 60);
    const detailsHtml = tdCells[3];

    if (/(?:awarded\s+contracts|contracts\s+awarded|list\s+of\s+empanelled|probable\s+newspapers)/i.test(detailsHtml)) {
      continue;
    }

    const pdfUrls = [...detailsHtml.matchAll(/setIframeTender\(\s*['"]([^'"]+)['"]/gi)]
      .map((x) => toSafePublicHttpUrl(x[1], "https://www.sebi.gov.in"))
      .filter((u): u is string => typeof u === "string");

    const iframeTitleMatch = /setIframeTender\(\s*['"][^'"]+['"]\s*,\s*['"]([^'"]+)['"]/i.exec(detailsHtml);
    const titleAttrMatch = /\btitle=["']([^"']{15,260})["']/i.exec(detailsHtml);
    const rawTitle = (iframeTitleMatch?.[1] || titleAttrMatch?.[1] || stripHtml(detailsHtml, 260))
      .replace(/\[(?:Advertisment|Advertisement|Event Details|Minutes of Pre-Bid Meeting|Intimation of pre-bid meeting venue)\]/gi, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 220);

    if (rawTitle.length < 15 || PHYSICAL_NOISE_EXCLUDE_RE.test(rawTitle)) continue;
    if (
      !IT_CYBER_INCLUDE_RE.test(rawTitle) &&
      !/\b(?:software\s+assurance|microsoft|itd|licen[cs]e|firewall|vapt|soc|cyber|network|server|storage|audit)\b/i.test(
        rawTitle,
      )
    ) {
      continue;
    }

    const deadlineAt = endRaw ? parseProcurementDateToUtc(`${endRaw} 17:00 IST`, "IN") : null;
    if (deadlineAt && new Date(deadlineAt).getTime() < now.getTime()) continue;

    const gemMatch = /\b(GEM\/20\d{2}\/[A-Z0-9]+\/\d+)\b/i.exec(noticeCol);
    const cleanNoticeId = gemMatch
      ? gemMatch[1].toUpperCase()
      : noticeCol.replace(/\[.*$/, "").trim() || `SEBI-${computePayloadHashHex(rawTitle)}`;
    if (seen.has(cleanNoticeId.toLowerCase())) continue;
    seen.add(cleanNoticeId.toLowerCase());

    out.push({
      sourceName: opts?.sourceName ?? "SEBI Official Tenders (ITD & GeM)",
      sourceType: "in_sebi_tenders",
      country: "IN",
      recordKind: "ACTIVE_TENDER",
      externalNoticeId: cleanNoticeId,
      title: rawTitle,
      buyerOrg: "Securities and Exchange Board of India (SEBI)",
      summary: `${cleanNoticeId}: ${rawTitle}${endRaw ? ` (Closes ${endRaw})` : ""}`,
      sourceUrl: pdfUrls[0] || sourceUrl,
      pdfUrls,
      postedAt: issuedRaw ? parseProcurementDateToUtc(`${issuedRaw} 09:00 IST`, "IN") : null,
      deadlineAt,
      deadlineRaw: endRaw ? `${endRaw} 17:00 IST` : null,
      budgetAmount: null,
      budgetCurrency: "INR",
      budgetRaw: "See SEBI RFP PDF",
      budgetVerified: false,
      verificationTier: "OFFICIAL_PORTAL",
      portalStatus: "verified",
      language: "en",
      contactEmails: [],
      naicsOrCategory: "Regulatory IT / Software / Security",
      rawPayload: {
        portalUrl: sourceUrl,
        docSha256: computePayloadHashHex(`${cleanNoticeId}|${rawTitle}|${endRaw}`),
        buyerDomain: "sebi.gov.in",
      },
      fetchedAt,
    });
  }

  return out;
}

/**
 * Extracts `tpsTenderTables.content` rows from TendersPlus Angular SSR `<script id="ng-state">`,
 * or falls back to `.card-left` anchor blocks when testing/parsing simpler HTML.
 */
function parseTendersPlusJsonRecords(html: string): Array<Record<string, any>> {
  const ngMatch = /<script[^>]+id=["']ng-state["'][^>]*>([\s\S]*?)<\/script>/i.exec(html);
  if (!ngMatch) return [];
  try {
    const state = JSON.parse(ngMatch[1]) as Record<string, any>;
    const rows: Array<Record<string, any>> = [];
    for (const k of Object.keys(state)) {
      const content = state[k]?.data?.tpsTenderTables?.content;
      if (Array.isArray(content)) rows.push(...content);
    }
    return rows;
  } catch {
    return [];
  }
}

function slugifyTendersPlusSegment(value: string, fallback: string): string {
  const slug = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || fallback;
}

/**
 * Harvests public active Indian IT/Cyber tenders from TendersPlus SSR ministry/state feeds
 * (`tendersplus.com/India-tenders/meity-tenders/active`, `/active-tender`, etc.).
 */
export async function harvestIndiaTendersPlus(
  sourceUrl = "https://tendersplus.com/active-tender",
  opts?: HarvesterNetworkOpts & { sourceName?: string; maxPages?: number },
): Promise<RawHarvestedOpportunity[]> {
  const now = opts?.now ?? new Date();
  const fetchedAt = now.toISOString();
  const seenUrls = new Set<string>();
  const seenNoticeIds = new Set<string>();
  const out: RawHarvestedOpportunity[] = [];

  const tpIncludeRe = new RegExp(
    `${IT_CYBER_INCLUDE_RE.source}|\\b(?:root\\s+ca|internal\\s+ca|pki|websites?\\s+and\\s+mobile|e-?governance|data\\s+processing|nvr|vms)\\b`,
    "i",
  );
  const tpNoiseRe =
    /\b(?:(?:toner|ink)\s+cartridges?|photocopier|stationary|stationery|water\s+vending|tea\s+stall|catering\s+stall|scrap\s+furniture|bundle\s+counting|spares\s+for\s+mig|amisp\s+for\s+smart\s+(?:prepaid|distribution\s+transformer)\s+metering|rf\s+power\s+meter|gafchromic|thermocouple|water\s+purification|construction\s+of\s+power\s*house|pumped\s+storage\s+(?:project|plant|scheme)|hydro[\s-]*electric|civil\s+works|pcb\b.*selection\s+of\s+partner)\b/i;

  const targetUrls =
    opts?.fetchFn || opts?.maxPages === 1 || !/tendersplus\.com\/active-tender/i.test(sourceUrl)
      ? [sourceUrl]
      : [
          "https://tendersplus.com/India-tenders/meity-tenders/active",
          "https://tendersplus.com/India-tenders/department-of-space-tenders/active",
          "https://tendersplus.com/India-tenders/ministry-of-finance-tenders/active",
          "https://tendersplus.com/India-tenders/ministry-of-home-affairs-tenders/active",
          "https://tendersplus.com/India-tenders/ministry-of-science-and-technology-tenders/active",
          "https://tendersplus.com/India-tenders/ministry-of-power-tenders/active",
          "https://tendersplus.com/karnataka-tenders/active",
          "https://tendersplus.com/delhi-tenders/active",
          sourceUrl,
        ];

  const htmlPages: Array<{ url: string; html: string }> = [];
  for (let i = 0; i < targetUrls.length; i += 4) {
    const batch = targetUrls.slice(i, i + 4);
    const settled = await Promise.all(
      batch.map(async (pageUrl) => {
        try {
          const res = await ssrfSafeFetch(pageUrl, {
            fetchFn: opts?.fetchFn,
            dnsLookup: opts?.dnsLookup,
            timeoutMs: opts?.timeoutMs ?? 12_000,
            headers: { "User-Agent": DEFAULT_UA, Accept: "text/html,*/*" },
          });
          return res.ok ? { url: pageUrl, html: res.body.toString("utf8") } : null;
        } catch {
          return null;
        }
      }),
    );
    for (const item of settled) {
      if (item) htmlPages.push(item);
    }
  }

  for (const { html } of htmlPages) {
    // 1. Prefer structured Angular SSR `ng-state` JSON records when present.
    const ngRecords = parseTendersPlusJsonRecords(html);
    for (const row of ngRecords) {
      const uuid = String(row.uuid ?? "").trim();
      const rawSummary = stripHtml(String(row.summary || row.highlighted_summary || row.product_category || ""), 360);
      const rawOrg = stripHtml(String(row.organization_name || row.authority_name || ""), 140) || "Indian Govt Agency";
      const noticeId = String(row.tenderId ?? "").trim() || `TP-${(uuid || computePayloadHashHex(rawSummary)).slice(0, 16).toUpperCase()}`;
      if (!rawSummary || rawSummary.length < 15) continue;
      if (seenNoticeIds.has(noticeId.toLowerCase())) continue;

      const subjectText = `${rawSummary} ${row.product_category ?? ""}`;
      const combined = `${subjectText} ${rawOrg}`;
      if (PHYSICAL_NOISE_EXCLUDE_RE.test(combined) || tpNoiseRe.test(combined)) continue;
      if (!tpIncludeRe.test(subjectText)) continue;

      const closeRaw = typeof row.endDate === "string" ? row.endDate.trim() : null;
      const deadlineAt = closeRaw ? parseProcurementDateToUtc(`${closeRaw} 17:00 IST`, "IN") : null;
      if (deadlineAt && new Date(deadlineAt).getTime() < now.getTime()) continue;

      const stateSlug = slugifyTendersPlusSegment(String(row.state ?? ""), "india");
      const orgSlug = slugifyTendersPlusSegment(rawOrg, "govt");
      const extSource = String(row.external_source || "eproc").replace(/[^a-zA-Z0-9_-]/g, "");
      const candidateUrl = uuid
        ? `https://tendersplus.com/${stateSlug}/${orgSlug}/td-${extSource}-${uuid}`
        : `https://tendersplus.com/active-tender#${encodeURIComponent(noticeId)}`;
      const cardUrl = toSafePublicHttpUrl(candidateUrl, "https://tendersplus.com");
      if (!cardUrl || seenUrls.has(cardUrl)) continue;
      seenUrls.add(cardUrl);
      seenNoticeIds.add(noticeId.toLowerCase());

      const rawVal = typeof row.estimated_bid_value === "string" ? row.estimated_bid_value.trim() : "";
      const budgetHint =
        rawVal && !/^(?:0\.00|refer\s+documents?)$/i.test(rawVal)
          ? `${rawVal} (unverified aggregator hint)`
          : "See TendersPlus notice (verify official portal)";

      out.push({
        sourceName: opts?.sourceName ?? "TendersPlus India Active Feed",
        sourceType: "in_tendersplus",
        country: "IN",
        recordKind: "ACTIVE_TENDER",
        externalNoticeId: noticeId,
        title: rawSummary.slice(0, 220),
        buyerOrg: rawOrg,
        summary: `${noticeId}: ${rawSummary}${row.ministry ? ` [${row.ministry}]` : ""}`.slice(0, 500),
        sourceUrl: cardUrl,
        pdfUrls: [],
        postedAt: row.startDate ? parseProcurementDateToUtc(`${String(row.startDate).trim()} 09:00 IST`, "IN") : null,
        deadlineAt,
        deadlineRaw: closeRaw ? `${closeRaw} 17:00 IST` : null,
        budgetAmount: null,
        budgetCurrency: "INR",
        budgetRaw: budgetHint,
        budgetVerified: false,
        verificationTier: "AGGREGATOR_ONLY",
        portalStatus: "verified",
        language: "en",
        contactEmails: [],
        naicsOrCategory: "Indian IT / Cyber Aggregator",
        rawPayload: {
          aggregatorUrl: cardUrl,
          docSha256: computePayloadHashHex(`${noticeId}|${cardUrl}|${closeRaw ?? ""}`),
        },
        fetchedAt,
      });
    }

    // 2. Fallback HTML `.card-left` parser only when SSR `ng-state` JSON is absent (e.g., unit fixtures).
    if (ngRecords.length > 0) continue;
    const chunks = html.split(/<a[^>]+(?:data-href|href)=["'](https:\/\/tendersplus\.com\/[a-z0-9-]+\/[a-z0-9-]+\/td-[^"']+)["'][^>]*>/gi);
    if (chunks.length < 3) continue;

    for (let i = 1; i + 1 < chunks.length; i += 2) {
      const cardUrl = toSafePublicHttpUrl(chunks[i], "https://tendersplus.com");
      const rawChunk = chunks[i + 1] || "";
      const closeAnchorIdx = rawChunk.search(/<\/a>/i);
      const bodySlice = (closeAnchorIdx >= 0 ? rawChunk.slice(0, closeAnchorIdx) : rawChunk).slice(0, 2500);
      if (!cardUrl || seenUrls.has(cardUrl)) continue;

      const text = stripHtml(bodySlice, 900);
      if (!text || text.length < 25 || /^tender\s+details\b/i.test(text) || PHYSICAL_NOISE_EXCLUDE_RE.test(text) || tpNoiseRe.test(text)) {
        continue;
      }
      if (!tpIncludeRe.test(text)) continue;

      const closeMatch = /Closing\s+Date\s+(\d{1,2}\s+[A-Za-z]{3}\s+20\d{2})/i.exec(text);
      const closeRaw = closeMatch?.[1] ?? null;
      const deadlineAt = closeRaw ? parseProcurementDateToUtc(`${closeRaw} 17:00 IST`, "IN") : null;
      if (deadlineAt && new Date(deadlineAt).getTime() < now.getTime()) continue;

      seenUrls.add(cardUrl);
      const agencyMatch = /<span[^>]*class=["']heading-text["'][^>]*>([\s\S]*?)<\/span>/i.exec(bodySlice);
      const buyerOrg = (agencyMatch ? stripHtml(agencyMatch[1], 140) : "").replace(/\s+Tender$/i, "").trim() || "Indian Govt Agency";
      const slug = new URL(cardUrl).pathname.split("/").filter(Boolean).pop() ?? "";
      const noticeId = `TP-${(slug.replace(/^td-/i, "").slice(0, 20) || computePayloadHashHex(cardUrl)).toUpperCase()}`;

      out.push({
        sourceName: opts?.sourceName ?? "TendersPlus India Active Feed",
        sourceType: "in_tendersplus",
        country: "IN",
        recordKind: "ACTIVE_TENDER",
        externalNoticeId: noticeId,
        title: text.slice(0, 220),
        buyerOrg,
        summary: text.slice(0, 500),
        sourceUrl: cardUrl,
        pdfUrls: [],
        postedAt: null,
        deadlineAt,
        deadlineRaw: closeRaw ? `${closeRaw} 17:00 IST` : null,
        budgetAmount: null,
        budgetCurrency: "INR",
        budgetRaw: "See TendersPlus notice (verify official portal)",
        budgetVerified: false,
        verificationTier: "AGGREGATOR_ONLY",
        portalStatus: "verified",
        language: "en",
        contactEmails: [],
        naicsOrCategory: "Indian IT / Cyber Aggregator",
        rawPayload: {
          aggregatorUrl: cardUrl,
          docSha256: computePayloadHashHex(`${cardUrl}|${closeRaw ?? ""}`),
        },
        fetchedAt,
      });
    }
  }

  return out;
}

/**
 * Harvests active US 50-state cooperative IT/Cyber/Storage solicitations from NASPO ValuePoint.
 */
export async function harvestUsNaspoValuePoint(
  sourceUrl = "https://www.naspovaluepoint.org/solicitations/",
  opts?: HarvesterNetworkOpts & { sourceName?: string },
): Promise<RawHarvestedOpportunity[]> {
  const now = opts?.now ?? new Date();
  const fetchedAt = now.toISOString();

  const res = await ssrfSafeFetch(sourceUrl, {
    fetchFn: opts?.fetchFn,
    dnsLookup: opts?.dnsLookup,
    timeoutMs: opts?.timeoutMs ?? 15_000,
    maxBytes: opts?.maxBytes,
    headers: { "User-Agent": DEFAULT_UA, Accept: "text/html,*/*" },
  });
  if (!res.ok) throw new Error(`NASPO ValuePoint HTTP ${res.status}`);

  const html = res.body.toString("utf8");
  const openStart = html.search(/id=["']solicitations-open_opportunities["']/i);
  const inProgStart = html.search(/id=["']solicitations-in_progress["']/i);
  const upcomingStart = html.search(/id=["']solicitations-upcoming["']/i);

  const blocks: Array<{ isUpcoming: boolean; slice: string }> = [];
  if (openStart >= 0) {
    const end = inProgStart > openStart ? inProgStart : upcomingStart > openStart ? upcomingStart : html.length;
    blocks.push({ isUpcoming: false, slice: html.slice(openStart, end) });
  }
  if (upcomingStart >= 0) {
    const end = openStart > upcomingStart ? openStart : inProgStart > upcomingStart ? inProgStart : html.length;
    blocks.push({ isUpcoming: true, slice: html.slice(upcomingStart, end) });
  }
  if (blocks.length === 0) {
    blocks.push({ isUpcoming: false, slice: html });
  }

  const seen = new Set<string>();
  const out: RawHarvestedOpportunity[] = [];
  const naspoItRe =
    /\b(?:computer\s+and\s+storage|emerging\s+technologies|public\s+safety\s+communications|public\s+safety\s+video|isp\s+and\s+broadband|cyber|software|cloud|network|security|it\s+solutions|disaster\s+recovery)\b/i;

  for (const { isUpcoming, slice } of blocks) {
    for (const m of slice.matchAll(/<article[^>]*class=["'][^"']*(?:card5|entry1)[^"']*["'][^>]*>([\s\S]*?)<\/article>/gi)) {
      const art = m[1];
      const titleMatch = /<h3[^>]*>([\s\S]*?)<\/h3>/i.exec(art);
      const title = titleMatch ? stripHtml(titleMatch[1], 220) : "";
      if (!title || seen.has(title.toLowerCase())) continue;
      if (PHYSICAL_NOISE_EXCLUDE_RE.test(title)) continue;
      if (!IT_CYBER_INCLUDE_RE.test(title) && !naspoItRe.test(title)) continue;
      seen.add(title.toLowerCase());

      const text = stripHtml(art, 900);
      const leadMatch = /Lead\s+State\s*:\s*([A-Za-z\s]{2,30})/i.exec(text);
      const leadState = leadMatch?.[1]?.trim() || "NASPO Multi-State";
      const solMatch = /Solicitation\s+Number\s*:\s*([A-Za-z0-9._-]{3,40})/i.exec(text);
      const solNum = solMatch?.[1]?.trim() || `NASPO-${computePayloadHashHex(title).slice(0, 10).toUpperCase()}`;

      const closeMatch = !isUpcoming
        ? /Close\s+Date\s*:[\s\S]{0,60}?datetime=["'](\d{4}-\d{2}-\d{2})["']/i.exec(art)
        : null;
      const closeParts = closeMatch ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(closeMatch[1]) : null;
      const closeTz = closeParts
        ? getUsEasternTzLabel(Number(closeParts[1]), Number(closeParts[2]), Number(closeParts[3]))
        : "EST";
      const deadlineIso = closeMatch ? parseProcurementDateToUtc(`${closeMatch[1]} 17:00 ${closeTz}`, "US") : null;
      if (deadlineIso && new Date(deadlineIso).getTime() < now.getTime()) continue;

      const relMatch = /Release\s+Date\s*:[\s\S]{0,60}?datetime=["'](\d{4}-\d{2}-\d{2})["']/i.exec(art);
      const relParts = relMatch ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(relMatch[1]) : null;
      const relTz = relParts
        ? getUsEasternTzLabel(Number(relParts[1]), Number(relParts[2]), Number(relParts[3]))
        : "EST";
      const linkMatch = /href=["'](https?:\/\/[^"']+)["']/i.exec(art);
      const extUrl = (linkMatch ? toSafePublicHttpUrl(linkMatch[1], "https://www.naspovaluepoint.org") : null) || sourceUrl;

      out.push({
        sourceName: opts?.sourceName ?? "NASPO ValuePoint (50-State IT/Cyber Cooperatives)",
        sourceType: "us_naspo",
        country: "US",
        recordKind: "ACTIVE_TENDER",
        externalNoticeId: solNum,
        title: `NASPO ValuePoint: ${title}`,
        buyerOrg: `NASPO ValuePoint — State of ${leadState}`,
        summary: text.slice(0, 500),
        sourceUrl: extUrl,
        pdfUrls: [],
        postedAt: relMatch ? parseProcurementDateToUtc(`${relMatch[1]} 09:00 ${relTz}`, "US") : null,
        deadlineAt: deadlineIso,
        deadlineRaw: closeMatch ? `${closeMatch[1]} ${closeTz}` : isUpcoming ? "Upcoming 50-State Solicitation" : null,
        budgetAmount: null,
        budgetCurrency: "USD",
        budgetRaw: "50-State Cooperative Master Agreement",
        budgetVerified: false,
        verificationTier: "OFFICIAL_PORTAL",
        portalStatus: "verified",
        language: "en",
        contactEmails: [],
        naicsOrCategory: "50-State Cooperative IT / Cyber",
        rawPayload: {
          portalUrl: sourceUrl,
          docSha256: computePayloadHashHex(`${solNum}|${title}|${isUpcoming ? "upcoming" : "open"}`),
          buyerDomain: "naspovaluepoint.org",
        },
        fetchedAt,
      });
    }
  }

  return out;
}

/**
 * Harvests live open World Bank Procurement Notices (IFB / REOI / RFP) for India or Indonesia,
 * filtering out Contract Awards and civil/infrastructure works to capture high-value Digital/Cyber ICB bids.
 */
export async function harvestWorldBankNotices(
  sourceUrl: string,
  opts?: HarvesterNetworkOpts & { sourceName?: string; country?: "IN" | "ID" },
): Promise<RawHarvestedOpportunity[]> {
  const now = opts?.now ?? new Date();
  const fetchedAt = now.toISOString();
  const inferredCountry: "IN" | "ID" =
    opts?.country ?? (/project_ctry_code=ID\b/i.test(sourceUrl) ? "ID" : "IN");
  const isCustomOrMock = Boolean(opts?.fetchFn);

  const queryUrls = isCustomOrMock
    ? [sourceUrl]
    : [
        `https://search.worldbank.org/api/v2/procnotices?format=json&rows=100&srt=submission_deadline_date&order=desc&project_ctry_code=${inferredCountry}&notice_status=Published&notice_type=Invitation%20for%20Bids`,
        `https://search.worldbank.org/api/v2/procnotices?format=json&rows=100&srt=submission_deadline_date&order=desc&project_ctry_code=${inferredCountry}&notice_status=Published&notice_type=Request%20for%20Expression%20of%20Interest`,
        `https://search.worldbank.org/api/v2/procnotices?format=json&rows=60&srt=submission_deadline_date&order=desc&project_ctry_code=${inferredCountry}&notice_status=Published&notice_type=Request%20for%20Proposals`,
        `https://search.worldbank.org/api/v2/procnotices?format=json&rows=50&srt=submission_deadline_date&order=desc&project_ctry_code=${inferredCountry}&notice_status=Published&qterm=cyber`,
        `https://search.worldbank.org/api/v2/procnotices?format=json&rows=50&srt=submission_deadline_date&order=desc&project_ctry_code=${inferredCountry}&notice_status=Published&qterm=software`,
        `https://search.worldbank.org/api/v2/procnotices?format=json&rows=50&srt=submission_deadline_date&order=desc&project_ctry_code=${inferredCountry}&notice_status=Published&qterm=security`,
      ];

  const wbCivilNoiseRe =
    /\b(?:civil\s+works|dam\s+rehabilitation|canal|bridge|culvert|bitumen|skid\s+steer|trolley\s+mounted|highway|road\s+widening|hospital\s+building|drinking\s+water|sewerage|pesticide|fertilizer|hydrology|hydrometeorological|chemistry\s+analyzer|ambulance|medical\s+equipment|solar\s+pumping|light\s+commercial\s+vehicle|knowledge\s+attitude\s+and\s+practice|kap\s+assessment|social\s+and\s+behavior\s+change|ncd\s+risk\s+factor|steps\s+survey)\b/i;
  const wbItRe =
    /\b(?:data\s+cent(?:er|re)|sdc\s*2\.0|ict\s+infrastructure|e-?mobility\s+portal|management\s+information\s+system|\bmis\b|\berp\b|intelligent\s+transportation|network\s+infrastructure|co-?location|digital\s+platform|call\s+cent(?:er|re)|portal\s+and\s+app)\b/i;

  const seenIds = new Set<string>();
  const out: RawHarvestedOpportunity[] = [];

  for (const apiUrl of queryUrls) {
    let res;
    try {
      res = await ssrfSafeFetch(apiUrl, {
        fetchFn: opts?.fetchFn,
        dnsLookup: opts?.dnsLookup,
        timeoutMs: opts?.timeoutMs ?? 12_000,
        headers: { "User-Agent": DEFAULT_UA, Accept: "application/json" },
      });
    } catch {
      continue;
    }
    if (!res.ok) continue;

    let notices: Array<Record<string, any>> = [];
    try {
      const json = JSON.parse(res.body.toString("utf8"));
      notices = Array.isArray(json?.procnotices) ? json.procnotices : [];
    } catch {
      continue;
    }

    for (const n of notices) {
      const id = String(n.id ?? "").trim();
      if (!id || seenIds.has(id)) continue;
      const noticeType = String(n.notice_type ?? "").trim();
      if (/contract\s+award/i.test(noticeType)) continue;

      const deadlineRaw = typeof n.submission_deadline_date === "string" ? n.submission_deadline_date.trim() : null;
      const parsedDeadline = deadlineRaw && !Number.isNaN(Date.parse(deadlineRaw)) ? new Date(deadlineRaw) : null;
      if (parsedDeadline && parsedDeadline.getTime() < now.getTime()) continue;
      if (!parsedDeadline && !/general\s+procurement/i.test(noticeType)) continue;

      const title = stripHtml(String(n.bid_description || n.project_name || ""), 220);
      const noticeBody = stripHtml(String(n.notice_text || ""), 1200);
      const combined = `${title} ${n.project_name ?? ""} ${noticeBody}`;
      if (!title || PHYSICAL_NOISE_EXCLUDE_RE.test(combined) || wbCivilNoiseRe.test(title)) continue;
      if (!IT_CYBER_INCLUDE_RE.test(combined) && !wbItRe.test(combined)) continue;

      seenIds.add(id);
      const detailUrl =
        toSafePublicHttpUrl(String(n.url ?? ""), "https://projects.worldbank.org") ||
        `https://projects.worldbank.org/en/projects-operations/procurement-detail/${encodeURIComponent(id)}`;
      const projectTitle = stripHtml(String(n.project_name ?? ""), 120);
      const refNo = String(n.bid_reference_no ?? id).trim();

      out.push({
        sourceName: opts?.sourceName ?? `World Bank ICB & Digital Tenders (${inferredCountry === "ID" ? "Indonesia" : "India"})`,
        sourceType: "worldbank_procnotices",
        country: inferredCountry,
        recordKind: "ACTIVE_TENDER",
        externalNoticeId: refNo || id,
        title,
        buyerOrg: `World Bank / ${projectTitle || (inferredCountry === "ID" ? "Indonesia Digital Project" : "India Digital Project")}`,
        summary: `${noticeType} (${n.procurement_method_name || "ICB"}): ${noticeBody || title}`.slice(0, 700),
        sourceUrl: detailUrl,
        pdfUrls: [],
        postedAt: n.noticedate ? parseProcurementDateToUtc(String(n.noticedate), inferredCountry) : null,
        deadlineAt: parsedDeadline ? parsedDeadline.toISOString() : null,
        deadlineRaw: deadlineRaw ? deadlineRaw.slice(0, 10) : null,
        budgetAmount: null,
        budgetCurrency: "USD",
        budgetRaw: `World Bank ${n.procurement_method_name || "ICB"} Project (${n.project_id || ""})`,
        budgetVerified: false,
        verificationTier: "OFFICIAL_API",
        portalStatus: "verified",
        language: inferredCountry === "ID" && /\bpengadaan|sistem|jaringan\b/i.test(title) ? "id" : "en",
        contactEmails: extractEmailsFromText(noticeBody),
        naicsOrCategory: `World Bank ${n.procurement_group || "ICB"} / Digital Systems`,
        rawPayload: {
          worldBankId: id,
          projectId: n.project_id,
          docSha256: computePayloadHashHex(`${id}|${title}|${deadlineRaw ?? ""}`),
          buyerDomain: "worldbank.org",
        },
        fetchedAt,
      });
    }
  }

  return out;
}

/**
 * Harvests live active Indonesian LPSE tenders from `pengadaan.info/lelang` and `/search?judul=...`
 * (strictly marking entries as `AGGREGATOR_ONLY` with `budgetVerified: false` while linking `.go.id` LPSE packets).
 */
export async function harvestIndonesiaPengadaanInfo(
  sourceUrl = "https://pengadaan.info/lelang",
  opts?: HarvesterNetworkOpts & { sourceName?: string; maxPages?: number; includeSearch?: boolean },
): Promise<RawHarvestedOpportunity[]> {
  const now = opts?.now ?? new Date();
  const fetchedAt = now.toISOString();
  const maxPages = Math.min(Math.max(1, opts?.maxPages ?? 15), 20);
  const includeSearch = opts?.includeSearch ?? (opts?.maxPages !== 1);
  const ua =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

  const candidateUrls: string[] = [];
  if (includeSearch && /\/lelang(?:$|[?#])/i.test(sourceUrl)) {
    const searchKeywords = [
      "keamanan siber",
      "keamanan informasi",
      "sistem informasi",
      "server",
      "jaringan komputer",
      "jaringan",
      "backup",
      "software",
      "data center",
      "pusat data",
      "aplikasi",
      "firewall",
      "cloud",
    ];
    const origin = new URL(sourceUrl).origin;
    for (const kw of searchKeywords) {
      for (let sp = 1; sp <= 2; sp++) {
        candidateUrls.push(
          sp === 1
            ? `${origin}/search?judul=${encodeURIComponent(kw)}`
            : `${origin}/search?judul=${encodeURIComponent(kw)}&page=${sp}`,
        );
      }
    }
  }
  for (let page = 1; page <= maxPages; page++) {
    candidateUrls.push(page === 1 ? sourceUrl : `${sourceUrl}${sourceUrl.includes("?") ? "&" : "?"}page=${page}`);
  }

  const seenKeys = new Set<string>();
  const itMatched: RawHarvestedOpportunity[] = [];
  const generalActive: RawHarvestedOpportunity[] = [];

  for (const pageUrl of candidateUrls) {
    let res;
    try {
      res = await ssrfSafeFetch(pageUrl, {
        fetchFn: opts?.fetchFn,
        dnsLookup: opts?.dnsLookup,
        timeoutMs: opts?.timeoutMs ?? 12_000,
        headers: { "User-Agent": ua, Accept: "text/html,*/*" },
      });
    } catch {
      continue;
    }
    if (!res.ok) continue;

    const html = res.body.toString("utf8");
    const chunks = html.split(/<div\s+class="col-md-11">/i).slice(1);
    if (chunks.length === 0) continue;

    for (const chunk of chunks) {
      const titleMatch = /<h4[^>]*>\s*<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i.exec(chunk);
      const aggHref = titleMatch ? toSafePublicHttpUrl(titleMatch[1], "https://pengadaan.info") : null;
      const title = titleMatch ? stripHtml(titleMatch[2], 240) : "";
      if (!title || title.length < 6) continue;

      const lpseMatch = /href=["'](https?:\/\/[^"']*\/eproc\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/i.exec(chunk);
      const lpseUrl = lpseMatch ? toSafePublicHttpUrl(lpseMatch[1], "https://pengadaan.info") : null;
      const dateRange = lpseMatch ? stripHtml(lpseMatch[2], 140) : "";
      const orgMatch = /<h5[^>]*>([\s\S]*?)<\/h5>/i.exec(chunk);
      const orgRaw = orgMatch ? stripHtml(orgMatch[1], 180) : "";
      const satkerMatch = /Satker\s*:\s*([^<\n]+)/i.exec(chunk);
      const satker = satkerMatch ? stripHtml(satkerMatch[1], 140) : "";
      const hpsMatch = /(Hps\s*Rp[^<]+)/i.exec(chunk);
      const hpsRaw = hpsMatch ? stripHtml(hpsMatch[1], 64) : "";

      const tenderIdMatch = /\/(\d{6,14})(?:$|\?|\/)/.exec(lpseUrl ?? "");
      const tenderId = tenderIdMatch ? `LPSE-${tenderIdMatch[1]}` : `ID-${computePayloadHashHex(title + orgRaw)}`;
      if (seenKeys.has(tenderId)) continue;
      seenKeys.add(tenderId);

      const deadlineAt = dateRange ? parseProcurementDateToUtc(`${dateRange} WIB`, "ID") : null;
      if (deadlineAt && new Date(deadlineAt).getTime() < now.getTime()) continue;

      const budget = parseProcurementBudget(hpsRaw, "ID");
      const satkerClean = satker && !/^[-–—.\s]+$/.test(satker) ? satker.replace(/\s*[—\-–:]+\s*$/, "").trim() : "";
      const buyerOrg = [orgRaw.replace(/\s*[—\-–:]+\s*$/, "").trim(), satkerClean]
        .filter(Boolean)
        .join(" — ")
        .replace(/\s*[—\-–:]+\s*$/, "")
        .trim() || "LPSE Indonesia";
      const combined = `${title} ${buyerOrg}`;
      const isNoise =
        PHYSICAL_NOISE_EXCLUDE_RE.test(combined) ||
        /\b(?:pembangunan jalan|renovasi|pemeliharaan gedung|jasa keamanan|tenaga keamanan|keamanan dan parkir|jaringan distribusi air|jaringan listrik|katering)\b/i.test(
          title,
        );
      const isIt =
        IT_CYBER_INCLUDE_RE.test(combined) ||
        /\b(?:server|jaringan\s+komputer|komputer|laptop|virtualisasi|pusat\s+data|software|aplikasi|cyber|keamanan\s+siber)\b/i.test(
          title,
        );

      const opp: RawHarvestedOpportunity = {
        sourceName: opts?.sourceName ?? "Pengadaan.info Live LPSE Indonesia",
        sourceType: "id_pengadaan_info",
        country: "ID",
        recordKind: "ACTIVE_TENDER",
        externalNoticeId: tenderId,
        title,
        buyerOrg,
        summary: `${buyerOrg} — ${title}${hpsRaw ? ` (${hpsRaw})` : ""}${dateRange ? ` [${dateRange} WIB]` : ""}`,
        sourceUrl: lpseUrl || aggHref || pageUrl,
        pdfUrls: [],
        postedAt: null,
        deadlineAt,
        deadlineRaw: dateRange ? `${dateRange} WIB` : null,
        budgetAmount: budget.amount,
        budgetCurrency: "IDR",
        budgetRaw: hpsRaw ? `${hpsRaw} (Aggregator HPS — belum terverifikasi primer)` : "Lihat portal LPSE",
        budgetVerified: false,
        verificationTier: "AGGREGATOR_ONLY",
        portalStatus: "verified",
        language: "id",
        contactEmails: [],
        naicsOrCategory: isIt ? "Pengadaan TI / Sistem Informasi" : "Pengadaan Pemerintah Indonesia",
        rawPayload: {
          aggregatorUrl: aggHref || pageUrl,
          lpseUrl: lpseUrl || "",
        },
        fetchedAt,
      };

      if (isIt && !isNoise) {
        itMatched.push(opp);
      } else if (!isNoise) {
        generalActive.push(opp);
      }
    }
    if (itMatched.length >= 150) break;
  }

  return itMatched.length > 0 ? itMatched.slice(0, 150) : generalActive.slice(0, 15);
}

/**
 * Harvests US federal procurement opportunities from SAM.gov Opportunities v2 API.
 * Cleanly returns `[]` if `SAM_GOV_API_KEY` is not configured.
 */
export async function harvestUsSamGov(
  opts?: HarvesterNetworkOpts & {
    sourceUrl?: string;
    sourceName?: string;
    keywords?: string[];
    daysBack?: number;
    limit?: number;
  },
): Promise<RawHarvestedOpportunity[]> {
  const apiKey = opts?.apiKey?.trim() || process.env.SAM_GOV_API_KEY?.trim() || "";
  if (!apiKey) {
    return [];
  }

  const now = opts?.now ?? new Date();
  const daysBack = Math.max(1, opts?.daysBack ?? 14);
  const fromDate = new Date(now.getTime() - daysBack * 86_400_000);
  const fmtUsDate = (d: Date) =>
    `${String(d.getUTCMonth() + 1).padStart(2, "0")}/${String(d.getUTCDate()).padStart(2, "0")}/${d.getUTCFullYear()}`;

  const base = new URL(opts?.sourceUrl || "https://api.sam.gov/opportunities/v2/search");
  base.searchParams.set("api_key", apiKey);
  base.searchParams.set("postedFrom", fmtUsDate(fromDate));
  base.searchParams.set("postedTo", fmtUsDate(now));
  base.searchParams.set("limit", String(opts?.limit ?? 25));
  base.searchParams.set("ptype", "o,p,k,r");
  if (opts?.keywords?.length) {
    base.searchParams.set("title", opts.keywords.join(" OR "));
  }

  const res = await ssrfSafeFetch(base.toString(), {
    fetchFn: opts?.fetchFn,
    dnsLookup: opts?.dnsLookup,
    timeoutMs: opts?.timeoutMs ?? 15_000,
    maxBytes: opts?.maxBytes,
    headers: {
      Accept: "application/json",
      "User-Agent": DEFAULT_UA,
    },
  });

  if (!res.ok) {
    throw new Error(`SAM.gov v2 API HTTP ${res.status}`);
  }

  const json = JSON.parse(res.body.toString("utf8")) as {
    opportunitiesData?: Array<Record<string, any>>;
  };
  const rows = Array.isArray(json?.opportunitiesData) ? json.opportunitiesData : [];
  const fetchedAt = now.toISOString();

  return rows.map((opp) => {
    const noticeId = opp.noticeId ? String(opp.noticeId) : opp.solicitationNumber ? String(opp.solicitationNumber) : null;
    const rawUiLink = typeof opp.uiLink === "string" ? opp.uiLink : "";
    const sourceUrl =
      toSafePublicHttpUrl(rawUiLink, "https://sam.gov") ||
      (noticeId ? `https://sam.gov/opp/${encodeURIComponent(noticeId)}/view` : "https://sam.gov");

    const resourceLinks = Array.isArray(opp.resourceLinks) ? opp.resourceLinks : [];
    const pdfUrls: string[] = [];
    for (const rl of resourceLinks) {
      const candidate = typeof rl === "string" ? rl : typeof rl?.url === "string" ? rl.url : "";
      const safe = toSafePublicHttpUrl(candidate, sourceUrl);
      if (safe && !pdfUrls.includes(safe)) {
        pdfUrls.push(safe);
      }
    }

    const pocs = Array.isArray(opp.pointOfContact) ? opp.pointOfContact : [];
    const contactEmails = pocs
      .map((p: any) => (typeof p?.email === "string" ? p.email.trim() : ""))
      .filter((e: string) => e.includes("@"));

    const awardAmountRaw = opp.award?.amount ?? opp.estimatedTotalValue ?? null;
    const parsedBudget =
      typeof awardAmountRaw === "number"
        ? { amount: awardAmountRaw, currency: "USD" as const, raw: `$${awardAmountRaw}` }
        : parseProcurementBudget(String(awardAmountRaw ?? ""), "US");

    const buyerOrg =
      (typeof opp.fullParentPathName === "string" && opp.fullParentPathName.trim()) ||
      (typeof opp.department === "string" && opp.department.trim()) ||
      (typeof opp.subTier === "string" && opp.subTier.trim()) ||
      null;

    const deadlineRaw = opp.responseDeadLine ? String(opp.responseDeadLine) : null;

    return {
      sourceName: opts?.sourceName ?? "SAM.gov Opportunities v2 API",
      sourceType: "sam_gov_api",
      country: "US",
      recordKind: "ACTIVE_TENDER",
      externalNoticeId: noticeId || (opp.solicitationNumber ? String(opp.solicitationNumber) : null),
      title: stripHtml(String(opp.title || "Untitled Federal Opportunity"), 260),
      buyerOrg,
      summary: stripHtml(String(opp.description || opp.title || ""), 600),
      sourceUrl,
      pdfUrls,
      postedAt: parseProcurementDateToUtc(opp.postedDate ? String(opp.postedDate) : null, "US"),
      deadlineAt: parseProcurementDateToUtc(deadlineRaw, "US"),
      deadlineRaw,
      budgetAmount: parsedBudget.amount,
      budgetCurrency: parsedBudget.amount !== null ? "USD" : null,
      budgetRaw: parsedBudget.raw,
      budgetVerified: parsedBudget.amount !== null,
      verificationTier: "OFFICIAL_API",
      portalStatus: "verified",
      language: "en",
      contactEmails,
      naicsOrCategory: opp.naicsCode ? String(opp.naicsCode) : null,
      rawPayload: {
        noticeId,
        solicitationNumber: opp.solicitationNumber ?? null,
        type: opp.type ?? null,
        baseType: opp.baseType ?? null,
        setAside: opp.typeOfSetAsideDescription ?? opp.typeOfSetAside ?? null,
      },
      fetchedAt,
    };
  });
}

/**
 * Harvests US state/local procurement RSS/Atom feeds or APEX HTML bid-match pages
 * (normalizing Washington APEX opportunities to `BUYER_ATTRIBUTED`).
 */
export async function harvestUsApexOrHtml(
  sourceUrl = "https://washingtonapex.org/resources/bid-match/",
  opts?: HarvesterNetworkOpts & { sourceName?: string; sourceType?: RfpSourceType },
): Promise<RawHarvestedOpportunity[]> {
  const now = opts?.now ?? new Date();
  const fetchedAt = now.toISOString();
  const res = await ssrfSafeFetch(sourceUrl, {
    fetchFn: opts?.fetchFn,
    dnsLookup: opts?.dnsLookup,
    timeoutMs: opts?.timeoutMs ?? 15_000,
    maxBytes: opts?.maxBytes,
    headers: {
      "User-Agent": DEFAULT_UA,
      Accept: "text/html, application/rss+xml, application/atom+xml, application/xml, */*",
    },
  });

  if (!res.ok) {
    throw new Error(`US APEX/State feed HTTP ${res.status} (${res.url})`);
  }

  const text = res.body.toString("utf8");
  const isApex = /washingtonapex\.org/i.test(res.url) || opts?.sourceType === "us_apex_html";
  const sourceType: RfpSourceType = opts?.sourceType ?? (isApex ? "us_apex_html" : "us_state_feed");
  const sourceName =
    opts?.sourceName ?? (isApex ? "Washington APEX Bid Match" : "US State & Local Procurement Feed");

  if (/<(?:rss|feed|rdf:RDF)\b/i.test(text)) {
    const entries = extractXmlFeedEntries(text, res.url);
    return entries.map((entry) => {
      const combined = `${entry.title} ${entry.description}`;
      const budget = parseProcurementBudget(combined, "US");
      const buyerOrg = entry.author || extractFieldByLabel(stripHtml(entry.description, 600), ["Agency", "Buyer", "Issued By"]) || null;
      const tier: VerificationTier = isApex
        ? "BUYER_ATTRIBUTED"
        : isOfficialDomain(entry.link)
          ? "OFFICIAL_PORTAL"
          : buyerOrg
            ? "BUYER_ATTRIBUTED"
            : "AGGREGATOR_ONLY";
      return {
        sourceName,
        sourceType,
        country: "US",
        recordKind: "ACTIVE_TENDER",
        externalNoticeId: extractNoticeIdFromText(combined),
        title: entry.title,
        buyerOrg,
        summary: stripHtml(entry.description, 480),
        sourceUrl: entry.link,
        pdfUrls: entry.pdfUrls,
        postedAt: parseProcurementDateToUtc(entry.pubDate, "US"),
        deadlineAt: null,
        deadlineRaw: null,
        budgetAmount: budget.amount,
        budgetCurrency: budget.amount !== null ? "USD" : null,
        budgetRaw: budget.raw,
        budgetVerified: budget.amount !== null && tier === "OFFICIAL_PORTAL",
        verificationTier: tier,
        portalStatus: "verified",
        language: "en",
        contactEmails: extractEmailsFromText(entry.description),
        naicsOrCategory: null,
        rawPayload: { feedUrl: res.url },
        fetchedAt,
      };
    });
  }

  const blocks = extractHtmlOpportunityBlocks(text, res.url);
  return blocks.map((b) => {
    const budget = parseProcurementBudget(`${b.title} ${b.budgetText}`, "US");
    const tier: VerificationTier = isApex
      ? "BUYER_ATTRIBUTED"
      : isOfficialDomain(b.link)
        ? "OFFICIAL_PORTAL"
        : b.buyerOrg
          ? "BUYER_ATTRIBUTED"
          : "AGGREGATOR_ONLY";

    return {
      sourceName,
      sourceType,
      country: "US",
      recordKind: "ACTIVE_TENDER",
      externalNoticeId: b.noticeId,
      title: b.title,
      buyerOrg: b.buyerOrg || (isApex ? "Washington APEX Attributed Buyer" : null),
      summary: b.summary,
      sourceUrl: b.link,
      pdfUrls: b.pdfUrls,
      postedAt: parseProcurementDateToUtc(b.postedRaw, "US"),
      deadlineAt: parseProcurementDateToUtc(b.deadlineRaw, "US"),
      deadlineRaw: b.deadlineRaw,
      budgetAmount: budget.amount,
      budgetCurrency: budget.amount !== null ? "USD" : null,
      budgetRaw: budget.raw,
      budgetVerified: budget.amount !== null && tier === "OFFICIAL_PORTAL",
      verificationTier: tier,
      portalStatus: "verified",
      language: "en",
      contactEmails: b.contactEmails,
      naicsOrCategory: null,
      rawPayload: { pageUrl: res.url },
      fetchedAt,
    };
  });
}

/**
 * Harvests Indian tender aggregators (e.g. TenderHut).
 * Always tags aggregator-sourced entries as `AGGREGATOR_ONLY` with `budgetVerified: false`
 * until corroborated on an official GeM/CPPP portal. Never bypasses CAPTCHAs.
 */
export async function harvestIndiaAggregators(
  sourceUrl = "https://www.tenderhut.in/search?q=cyber+backup+veeam+ransomware",
  opts?: HarvesterNetworkOpts & { sourceName?: string },
): Promise<RawHarvestedOpportunity[]> {
  const now = opts?.now ?? new Date();
  const fetchedAt = now.toISOString();

  const res = await ssrfSafeFetch(sourceUrl, {
    fetchFn: opts?.fetchFn,
    dnsLookup: opts?.dnsLookup,
    timeoutMs: opts?.timeoutMs ?? 15_000,
    maxBytes: opts?.maxBytes,
    headers: {
      "User-Agent": DEFAULT_UA,
      Accept: "text/html, application/rss+xml, application/xml, */*",
    },
  });

  if (res.status === 403 || res.status === 429) {
    return [];
  }
  if (!res.ok) {
    throw new Error(`India aggregator HTTP ${res.status} (${res.url})`);
  }

  const bodyText = res.body.toString("utf8");
  if (CAPTCHA_OR_BOT_RE.test(bodyText)) {
    return [];
  }

  const sourceName = opts?.sourceName ?? "TenderHut India (Cyber / Backup / Veeam)";

  if (/<(?:rss|feed|rdf:RDF)\b/i.test(bodyText)) {
    return extractXmlFeedEntries(bodyText, res.url).map((entry) => {
      const combined = `${entry.title} ${entry.description}`;
      const budget = parseProcurementBudget(combined, "IN");
      return {
        sourceName,
        sourceType: "in_aggregator",
        country: "IN",
        recordKind: "ACTIVE_TENDER",
        externalNoticeId: extractNoticeIdFromText(combined),
        title: entry.title,
        buyerOrg: entry.author || null,
        summary: stripHtml(entry.description, 480),
        sourceUrl: entry.link,
        pdfUrls: entry.pdfUrls,
        postedAt: parseProcurementDateToUtc(entry.pubDate, "IN"),
        deadlineAt: null,
        deadlineRaw: null,
        budgetAmount: budget.amount,
        budgetCurrency: budget.amount !== null ? "INR" : null,
        budgetRaw: budget.raw,
        budgetVerified: false,
        verificationTier: "AGGREGATOR_ONLY",
        portalStatus: "verified",
        language: "en",
        contactEmails: extractEmailsFromText(entry.description),
        naicsOrCategory: null,
        rawPayload: { aggregatorUrl: res.url },
        fetchedAt,
      };
    });
  }

  return extractHtmlOpportunityBlocks(bodyText, res.url).map((b) => {
    const budget = parseProcurementBudget(`${b.title} ${b.budgetText}`, "IN");
    return {
      sourceName,
      sourceType: "in_aggregator",
      country: "IN",
      recordKind: "ACTIVE_TENDER",
      externalNoticeId: b.noticeId,
      title: b.title,
      buyerOrg: b.buyerOrg,
      summary: b.summary,
      sourceUrl: b.link,
      pdfUrls: b.pdfUrls,
      postedAt: parseProcurementDateToUtc(b.postedRaw, "IN"),
      deadlineAt: parseProcurementDateToUtc(b.deadlineRaw, "IN"),
      deadlineRaw: b.deadlineRaw,
      budgetAmount: budget.amount,
      budgetCurrency: budget.amount !== null ? "INR" : null,
      budgetRaw: budget.raw,
      budgetVerified: false,
      verificationTier: "AGGREGATOR_ONLY",
      portalStatus: "verified",
      language: "en",
      contactEmails: b.contactEmails,
      naicsOrCategory: null,
      rawPayload: { aggregatorUrl: res.url },
      fetchedAt,
    };
  });
}

/**
 * Executes a polite 12-second bounded SSRF probe against India GeM / CPPP portal URLs.
 * Never solves or bypasses CAPTCHAs: cleanly degrades on CAPTCHA, HTTP 403/429/5xx,
 * or timeout to `portalStatus: 'unverified_timeout'`, `verificationTier: 'AGGREGATOR_ONLY'`,
 * `budgetVerified: false`.
 */
export async function probeIndiaGemCppp(
  targetUrl: string,
  opts?: HarvesterNetworkOpts,
): Promise<GemCpppProbeResult> {
  const boundedTimeoutMs = Math.min(Math.max(100, opts?.timeoutMs ?? 12_000), 12_000);

  let res;
  try {
    res = await ssrfSafeFetch(targetUrl, {
      fetchFn: opts?.fetchFn,
      dnsLookup: opts?.dnsLookup,
      timeoutMs: boundedTimeoutMs,
      maxBytes: opts?.maxBytes ?? 5 * 1024 * 1024,
      headers: {
        "User-Agent": DEFAULT_UA,
        Accept: "text/html,application/pdf,application/json,*/*",
      },
    });
  } catch (err) {
    if (err instanceof SsrfBlockedError) {
      throw err;
    }
    return {
      portalStatus: "unverified_timeout",
      verificationTier: "AGGREGATOR_ONLY",
      budgetVerified: false,
      url: targetUrl,
      statusCode: null,
      reason: err instanceof Error ? err.message : String(err),
      pdfUrls: [],
      externalNoticeId: null,
      title: null,
      buyerOrg: null,
      budgetAmount: null,
      budgetCurrency: null,
      deadlineAt: null,
      deadlineRaw: null,
    };
  }

  if (res.status === 403 || res.status === 401 || res.status === 429 || !res.ok) {
    return {
      portalStatus: "unverified_timeout",
      verificationTier: "AGGREGATOR_ONLY",
      budgetVerified: false,
      url: res.url,
      statusCode: res.status,
      reason: `Official portal returned HTTP ${res.status}; skipping bypass.`,
      pdfUrls: [],
      externalNoticeId: null,
      title: null,
      buyerOrg: null,
      budgetAmount: null,
      budgetCurrency: null,
      deadlineAt: null,
      deadlineRaw: null,
    };
  }

  if (isValidPdfMagicBytes(res.body)) {
    return {
      portalStatus: "verified",
      verificationTier: "OFFICIAL_PORTAL",
      budgetVerified: false,
      url: res.url,
      statusCode: res.status,
      reason: "Official portal PDF document fetched directly.",
      pdfUrls: [res.url],
      externalNoticeId: extractNoticeIdFromText(res.url),
      title: null,
      buyerOrg: null,
      budgetAmount: null,
      budgetCurrency: null,
      deadlineAt: null,
      deadlineRaw: null,
    };
  }

  const html = res.body.toString("utf8");
  if (CAPTCHA_OR_BOT_RE.test(html)) {
    return {
      portalStatus: "unverified_timeout",
      verificationTier: "AGGREGATOR_ONLY",
      budgetVerified: false,
      url: res.url,
      statusCode: res.status,
      reason: "CAPTCHA or anti-bot gate encountered; zero bypass performed.",
      pdfUrls: [],
      externalNoticeId: null,
      title: null,
      buyerOrg: null,
      budgetAmount: null,
      budgetCurrency: null,
      deadlineAt: null,
      deadlineRaw: null,
    };
  }

  const plain = stripHtml(html, 4_000);
  const pdfUrls = extractPdfLinksFromHtml(html, res.url);
  const titleMatch = /<h1[^>]*>([\s\S]*?)<\/h1>|<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const title = titleMatch ? stripHtml(titleMatch[1] ?? titleMatch[2], 240) : null;
  const buyerOrg = extractFieldByLabel(plain, [
    "Ministry",
    "Department",
    "Organisation",
    "Organization",
    "Buyer",
  ]);
  const deadlineRaw = extractFieldByLabel(plain, [
    "Bid End Date",
    "Closing Date",
    "Submission End Date",
    "Deadline",
  ]);
  const budget = parseProcurementBudget(plain, "IN");

  return {
    portalStatus: "verified",
    verificationTier: "OFFICIAL_PORTAL",
    budgetVerified: budget.amount !== null,
    url: res.url,
    statusCode: res.status,
    reason: "Official portal page verified without CAPTCHA gate.",
    pdfUrls,
    externalNoticeId: extractNoticeIdFromText(plain),
    title,
    buyerOrg,
    budgetAmount: budget.amount,
    budgetCurrency: budget.amount !== null ? "INR" : null,
    deadlineAt: parseProcurementDateToUtc(deadlineRaw, "IN"),
    deadlineRaw,
  };
}

/**
 * Harvests Indonesian procurement feeds (`inaproc.id`, regional `lpse` SPSE portals as `ACTIVE_TENDER`,
 * and `sirup.lkpp.go.id` strictly separated as `PLAN_RUP`).
 * Normalizes WIB (`+07:00`), WITA (`+08:00`), and WIT (`+09:00`) deadlines to UTC ISO timestamps.
 */
export async function harvestIndonesiaInaproc(
  sourceUrl = "https://inaproc.id/",
  opts?: HarvesterNetworkOpts & {
    sourceName?: string;
    sourceType?: RfpSourceType;
    recordKind?: RfpRecordKind;
  },
): Promise<RawHarvestedOpportunity[]> {
  const now = opts?.now ?? new Date();
  const fetchedAt = now.toISOString();

  const res = await ssrfSafeFetch(sourceUrl, {
    fetchFn: opts?.fetchFn,
    dnsLookup: opts?.dnsLookup,
    timeoutMs: opts?.timeoutMs ?? 15_000,
    maxBytes: opts?.maxBytes,
    headers: {
      "User-Agent": DEFAULT_UA,
      Accept: "application/json, text/html, application/xml, */*",
    },
  });

  if (res.status === 403 || res.status === 429) {
    return [];
  }
  if (!res.ok) {
    throw new Error(`Indonesia procurement HTTP ${res.status} (${res.url})`);
  }

  const isSirup =
    opts?.recordKind === "PLAN_RUP" ||
    opts?.sourceType === "id_sirup_rup" ||
    /sirup\.lkpp\.go\.id/i.test(res.url);
  const recordKind: RfpRecordKind = isSirup ? "PLAN_RUP" : "ACTIVE_TENDER";
  const sourceType: RfpSourceType =
    opts?.sourceType ?? (isSirup ? "id_sirup_rup" : /lpse\./i.test(res.url) ? "id_lpse" : "id_inaproc");
  const sourceName =
    opts?.sourceName ??
    (isSirup ? "SiRUP LKPP Rencana Umum Pengadaan (RUP)" : "INAPROC Pengadaan Nasional");

  const bodyText = res.body.toString("utf8");
  if (CAPTCHA_OR_BOT_RE.test(bodyText)) {
    return [];
  }

  const tier: VerificationTier = isOfficialDomain(res.url) ? "OFFICIAL_PORTAL" : "BUYER_ATTRIBUTED";
  const trimmed = bodyText.trim();

  // Support JSON responses (SPSE DataTables / SiRUP JSON / INAPROC API)
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    const parsed = JSON.parse(trimmed) as any;
    const rows: any[] = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.data)
        ? parsed.data
        : Array.isArray(parsed?.aaData)
          ? parsed.aaData
          : Array.isArray(parsed?.items)
            ? parsed.items
            : [];

    const out: RawHarvestedOpportunity[] = [];
    for (const row of rows) {
      if (Array.isArray(row)) {
        const kode = row[0] ? String(row[0]).trim() : null;
        const namaRaw = String(row[1] ?? "");
        const title = stripHtml(namaRaw, 260);
        if (!title) continue;
        const hrefMatch = /href=["']([^"']+)["']/i.exec(namaRaw);
        const link = (hrefMatch && toSafePublicHttpUrl(hrefMatch[1], res.url)) || res.url;
        const buyerOrg = row[2] ? stripHtml(String(row[2]), 160) : null;
        const budgetRawStr = row[3] ? stripHtml(String(row[3]), 120) : "";
        const deadlineRaw = row[4] ? stripHtml(String(row[4]), 120) : null;
        const budget = parseProcurementBudget(budgetRawStr, "ID");
        out.push({
          sourceName,
          sourceType,
          country: "ID",
          recordKind,
          externalNoticeId: kode,
          title,
          buyerOrg,
          summary: stripHtml(`${title} — ${buyerOrg ?? ""} ${budgetRawStr}`, 480),
          sourceUrl: link,
          pdfUrls: extractPdfLinksFromHtml(namaRaw, res.url),
          postedAt: null,
          deadlineAt: parseProcurementDateToUtc(deadlineRaw, "ID"),
          deadlineRaw,
          budgetAmount: budget.amount,
          budgetCurrency: budget.amount !== null ? "IDR" : null,
          budgetRaw: budget.raw,
          budgetVerified: budget.amount !== null && tier === "OFFICIAL_PORTAL",
          verificationTier: tier,
          portalStatus: "verified",
          language: "id",
          contactEmails: [],
          naicsOrCategory: row[5] ? stripHtml(String(row[5]), 120) : null,
          rawPayload: { row },
          fetchedAt,
        });
      } else if (row && typeof row === "object") {
        const title = stripHtml(
          String(row.nama_paket ?? row.nama ?? row.title ?? row.pkt_nama ?? ""),
          260,
        );
        if (!title) continue;
        const kode = String(
          row.kode_rup ?? row.kode_tender ?? row.lls_id ?? row.id ?? row.noticeId ?? "",
        ).trim() || null;
        const buyerOrg =
          stripHtml(String(row.nama_klpd ?? row.klpd ?? row.instansi ?? row.satker ?? row.buyer ?? ""), 160) ||
          null;
        const rawBudgetVal =
          row.pagu ?? row.hps ?? row.nilai_pagu ?? row.budget ?? row.total_pagu ?? null;
        const budget =
          typeof rawBudgetVal === "number"
            ? { amount: rawBudgetVal, currency: "IDR" as const, raw: `Rp ${rawBudgetVal}` }
            : parseProcurementBudget(String(rawBudgetVal ?? ""), "ID");
        const deadlineRaw =
          row.batas_akhir ?? row.akhir_pemasukan ?? row.deadline ?? row.tgl_akhir ?? null;
        const postedRaw = row.tgl_pengumuman ?? row.tanggal_umumkan ?? row.postedAt ?? null;
        const link =
          toSafePublicHttpUrl(String(row.url ?? row.link ?? ""), res.url) || res.url;

        out.push({
          sourceName,
          sourceType,
          country: "ID",
          recordKind,
          externalNoticeId: kode,
          title,
          buyerOrg,
          summary: stripHtml(String(row.deskripsi ?? row.uraian ?? title), 480),
          sourceUrl: link,
          pdfUrls: Array.isArray(row.pdfUrls)
            ? row.pdfUrls
                .map((u: unknown) => toSafePublicHttpUrl(String(u), res.url))
                .filter((u: string | null): u is string => Boolean(u))
            : [],
          postedAt: parseProcurementDateToUtc(postedRaw ? String(postedRaw) : null, "ID"),
          deadlineAt: parseProcurementDateToUtc(deadlineRaw ? String(deadlineRaw) : null, "ID"),
          deadlineRaw: deadlineRaw ? String(deadlineRaw) : null,
          budgetAmount: budget.amount,
          budgetCurrency: budget.amount !== null ? "IDR" : null,
          budgetRaw: budget.raw,
          budgetVerified: budget.amount !== null && tier === "OFFICIAL_PORTAL",
          verificationTier: tier,
          portalStatus: "verified",
          language: "id",
          contactEmails: [],
          naicsOrCategory: row.kbli ? String(row.kbli) : row.kategori ? String(row.kategori) : null,
          rawPayload: row,
          fetchedAt,
        });
      }
    }
    return out;
  }

  return extractHtmlOpportunityBlocks(bodyText, res.url).map((b) => {
    const budget = parseProcurementBudget(`${b.title} ${b.budgetText}`, "ID");
    return {
      sourceName,
      sourceType,
      country: "ID",
      recordKind,
      externalNoticeId: b.noticeId,
      title: b.title,
      buyerOrg: b.buyerOrg,
      summary: b.summary,
      sourceUrl: b.link,
      pdfUrls: b.pdfUrls,
      postedAt: parseProcurementDateToUtc(b.postedRaw, "ID"),
      deadlineAt: parseProcurementDateToUtc(b.deadlineRaw, "ID"),
      deadlineRaw: b.deadlineRaw,
      budgetAmount: budget.amount,
      budgetCurrency: budget.amount !== null ? "IDR" : null,
      budgetRaw: budget.raw,
      budgetVerified: budget.amount !== null && tier === "OFFICIAL_PORTAL",
      verificationTier: tier,
      portalStatus: "verified",
      language: "id",
      contactEmails: b.contactEmails,
      naicsOrCategory: null,
      rawPayload: { pageUrl: res.url },
      fetchedAt,
    };
  });
}

function inferCountryFromUrlOrText(url: string, text: string): RfpCountryCode {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host.endsWith(".id")) return "ID";
    if (host.endsWith(".in")) return "IN";
    if (host.endsWith(".gov") || host.endsWith(".mil") || host.endsWith(".us")) return "US";
  } catch {}
  if (/\b(?:wib|wita|wit|rup|lpse|inaproc|tkdn|kbli)\b|rp\.?\s*\d/i.test(text)) return "ID";
  if (/\b(?:crore|lakh|gem\/\d{4}|cppp|etenders\.gov\.in|emd)\b|₹/i.test(text)) return "IN";
  return "US";
}

/**
 * Fetches and parses an operator-supplied manual tender webpage or direct PDF URL
 * using full SSRF protections and PDF magic-byte validation.
 */
export async function harvestManualUrl(
  rawUrl: string,
  ssrfOpts?: SsrfFetchOptions & {
    country?: RfpCountryCode;
    recordKind?: RfpRecordKind;
  },
): Promise<ManualHarvestResult> {
  const fetchedAt = new Date().toISOString();
  const res = await ssrfSafeFetch(rawUrl, {
    ...ssrfOpts,
    headers: {
      "User-Agent": DEFAULT_UA,
      Accept: "application/pdf, text/html, application/json, */*",
      ...(ssrfOpts?.headers ?? {}),
    },
  });

  if (!res.ok) {
    throw new Error(`Manual URL returned HTTP ${res.status} (${res.url})`);
  }

  const isPdfMagic = isValidPdfMagicBytes(res.body);
  const claimsPdf =
    res.contentType.toLowerCase().includes("application/pdf") || /\.pdf(?:[?#]|$)/i.test(res.url);

  if (claimsPdf && !isPdfMagic && !/<html/i.test(res.body.subarray(0, 512).toString("utf8"))) {
    throw new Error("Manual PDF URL failed %PDF- magic byte verification.");
  }

  if (isPdfMagic) {
    const extractedPdf = await extractRfpPdfPages(res.body);
    const signals = preExtractDeterministicSignals(extractedPdf.extractedPages);
    const sampleText = extractedPdf.extractedPages.slice(0, 3).map((p) => p.text).join("\n");
    const country = ssrfOpts?.country ?? inferCountryFromUrlOrText(res.url, sampleText);
    const recordKind: RfpRecordKind =
      ssrfOpts?.recordKind ?? (/sirup\.lkpp\.go\.id/i.test(res.url) ? "PLAN_RUP" : "ACTIVE_TENDER");

    const firstLines = sampleText
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l.length >= 6);
    const title = firstLines[0]?.slice(0, 220) || `Manual PDF (${new URL(res.url).hostname})`;
    const budget = parseProcurementBudget(signals.currencies[0]?.quote || sampleText, country);
    const deadlineRaw = signals.dates[0]?.value ?? null;

    return {
      sourceName: "Manual PDF URL",
      sourceType: "manual_url",
      country,
      recordKind,
      externalNoticeId: signals.noticeIds[0]?.value ?? null,
      title,
      buyerOrg: extractFieldByLabel(sampleText, ["Agency", "Buyer", "Organization", "Department", "Ministry", "Instansi"]),
      summary: stripHtml(sampleText, 480),
      sourceUrl: res.url,
      pdfUrls: [res.url],
      postedAt: null,
      deadlineAt: parseProcurementDateToUtc(deadlineRaw, country),
      deadlineRaw,
      budgetAmount: budget.amount,
      budgetCurrency: budget.currency,
      budgetRaw: budget.raw,
      budgetVerified: budget.amount !== null && isOfficialDomain(res.url),
      verificationTier: isOfficialDomain(res.url) ? "OFFICIAL_PORTAL" : "MANUAL_UPLOAD",
      portalStatus: "verified",
      language: country === "ID" ? "id" : "en",
      contactEmails: signals.emails.map((e) => e.value),
      naicsOrCategory: null,
      rawPayload: {
        totalPages: extractedPdf.totalPages,
        ocrNeeded: extractedPdf.ocrNeeded,
        outboundLinksCount: extractedPdf.outboundLinks.length,
      },
      fetchedAt,
      extractedPdf,
      signals,
    };
  }

  const html = res.body.toString("utf8");
  const plain = stripHtml(html, 4_000);
  const country = ssrfOpts?.country ?? inferCountryFromUrlOrText(res.url, plain);
  const recordKind: RfpRecordKind =
    ssrfOpts?.recordKind ?? (/sirup\.lkpp\.go\.id/i.test(res.url) ? "PLAN_RUP" : "ACTIVE_TENDER");

  const titleMatch = /<h1[^>]*>([\s\S]*?)<\/h1>|<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const title =
    (titleMatch ? stripHtml(titleMatch[1] ?? titleMatch[2], 240) : "") ||
    `Manual Tender (${new URL(res.url).hostname})`;
  const buyerOrg = extractFieldByLabel(plain, [
    "Agency",
    "Buyer",
    "Organization",
    "Issued By",
    "Department",
    "Ministry",
    "Instansi",
    "Satker",
  ]);
  const deadlineRaw = extractFieldByLabel(plain, [
    "Due Date",
    "Deadline",
    "Closing Date",
    "Response Due",
    "Batas Akhir",
  ]);
  const budget = parseProcurementBudget(plain, country);
  const tier: VerificationTier = isOfficialDomain(res.url) ? "OFFICIAL_PORTAL" : "MANUAL_UPLOAD";

  return {
    sourceName: "Manual Web URL",
    sourceType: "manual_url",
    country,
    recordKind,
    externalNoticeId: extractNoticeIdFromText(plain),
    title,
    buyerOrg,
    summary: stripHtml(plain, 480),
    sourceUrl: res.url,
    pdfUrls: extractPdfLinksFromHtml(html, res.url),
    postedAt: null,
    deadlineAt: parseProcurementDateToUtc(deadlineRaw, country),
    deadlineRaw,
    budgetAmount: budget.amount,
    budgetCurrency: budget.currency,
    budgetRaw: budget.raw,
    budgetVerified: budget.amount !== null && tier === "OFFICIAL_PORTAL",
    verificationTier: tier,
    portalStatus: "verified",
    language: country === "ID" ? "id" : "en",
    contactEmails: extractEmailsFromText(plain),
    naicsOrCategory: null,
    rawPayload: { contentType: res.contentType },
    fetchedAt,
  };
}

type RfpSourceDbRow = {
  id: string;
  name: string;
  country: RfpCountryCode;
  source_type: RfpSourceType;
  record_kind: RfpRecordKind;
  url: string;
};

/**
 * Runs all active seeded harvesters for a target country (`US` | `IN` | `ID`) and returns
 * deduplicated `RawHarvestedOpportunity[]` candidates ready for DB persistence and LangGraph triage.
 */
export async function runCountryHarvest(
  pool: Pool,
  country: RfpCountryCode,
  opts?: HarvesterNetworkOpts & { sourceIds?: string[]; skipSeed?: boolean },
): Promise<RawHarvestedOpportunity[]> {
  if (!opts?.skipSeed) {
    await seedRfpSources(pool);
  }

  const res = await pool.query<RfpSourceDbRow>(
    `SELECT id, name, country, source_type, record_kind, url
       FROM rfp_sources_registry
      WHERE country = $1
        AND ($2::text[] IS NULL AND is_active = true OR $2::text[] IS NOT NULL AND id = ANY($2::text[]))
      ORDER BY name ASC`,
    [country, opts?.sourceIds?.length ? opts.sourceIds : null],
  );

  const collected: RawHarvestedOpportunity[] = [];
  const seenKeys = new Set<string>();

  for (const src of res.rows) {
    try {
      let items: RawHarvestedOpportunity[] = [];
      switch (src.source_type) {
        case "sam_gov_api":
          items = await harvestUsSamGov({
            ...opts,
            sourceUrl: src.url,
            sourceName: src.name,
          });
          break;

        case "us_sam_public":
          items = await harvestUsSamPublic(src.url, {
            ...opts,
            sourceName: src.name,
          });
          break;

        case "us_nyc_cityrecord":
          items = await harvestUsNycCityRecord(src.url, {
            ...opts,
            sourceName: src.name,
          });
          break;

        case "us_grants_gov":
          items = await harvestUsGrantsGov(src.url, {
            ...opts,
            sourceName: src.name,
          });
          break;

        case "us_naspo":
          items = await harvestUsNaspoValuePoint(src.url, {
            ...opts,
            sourceName: src.name,
          });
          break;

        case "us_apex_html":
        case "us_state_feed":
          items = await harvestUsApexOrHtml(src.url, {
            ...opts,
            sourceName: src.name,
            sourceType: src.source_type,
          });
          break;

        case "in_sbi_procurement":
          items = await harvestIndiaSbiTenders(src.url, {
            ...opts,
            sourceName: src.name,
          });
          break;

        case "in_rbi_tenders":
          items = await harvestIndiaRbiTenders(src.url, {
            ...opts,
            sourceName: src.name,
          });
          break;

        case "in_bob_tenders":
          items = await harvestIndiaBobTenders(src.url, {
            ...opts,
            sourceName: src.name,
          });
          break;

        case "in_cdac_tenders":
          items = await harvestIndiaCdacTenders(src.url, {
            ...opts,
            sourceName: src.name,
          });
          break;

        case "in_railtel_tenders":
          items = await harvestIndiaRailtelTenders(src.url, {
            ...opts,
            sourceName: src.name,
          });
          break;

        case "in_sebi_tenders":
          items = await harvestIndiaSebiTenders(src.url, {
            ...opts,
            sourceName: src.name,
          });
          break;

        case "in_tendersplus":
          items = await harvestIndiaTendersPlus(src.url, {
            ...opts,
            sourceName: src.name,
          });
          break;

        case "worldbank_procnotices":
          items = await harvestWorldBankNotices(src.url, {
            ...opts,
            sourceName: src.name,
            country: country === "ID" ? "ID" : "IN",
          });
          break;

        case "in_aggregator":
          items = await harvestIndiaAggregators(src.url, {
            ...opts,
            sourceName: src.name,
          });
          break;

        case "in_gem_cppp_probe": {
          const probe = await probeIndiaGemCppp(src.url, opts);
          const isPortalIndex =
            /\/all-bids(?:$|[?#])/i.test(probe.url) ||
            /^(?:GeM\s*\|\s*All Bids|All Bids on GeM|Government e Marketplace)/i.test(probe.title ?? "");
          if (
            probe.portalStatus === "verified" &&
            !isPortalIndex &&
            probe.buyerOrg &&
            (probe.externalNoticeId || probe.pdfUrls.length > 0)
          ) {
            items = [
              {
                sourceName: src.name,
                sourceType: src.source_type,
                country: "IN",
                recordKind: src.record_kind,
                externalNoticeId: probe.externalNoticeId,
                title: probe.title || `Official Portal Notice (${probe.externalNoticeId ?? src.name})`,
                buyerOrg: probe.buyerOrg,
                summary: probe.reason,
                sourceUrl: probe.url,
                pdfUrls: probe.pdfUrls,
                postedAt: null,
                deadlineAt: probe.deadlineAt,
                deadlineRaw: probe.deadlineRaw,
                budgetAmount: probe.budgetAmount,
                budgetCurrency: probe.budgetCurrency,
                budgetRaw: null,
                budgetVerified: probe.budgetVerified,
                verificationTier: probe.verificationTier,
                portalStatus: probe.portalStatus,
                language: "en",
                contactEmails: [],
                naicsOrCategory: null,
                rawPayload: { statusCode: probe.statusCode, probeReason: probe.reason },
                fetchedAt: (opts?.now ?? new Date()).toISOString(),
              },
            ];
          }
          break;
        }

        case "id_pengadaan_info":
          items = await harvestIndonesiaPengadaanInfo(src.url, {
            ...opts,
            sourceName: src.name,
          });
          break;

        case "id_inaproc":
        case "id_lpse":
        case "id_sirup_rup":
          items = await harvestIndonesiaInaproc(src.url, {
            ...opts,
            sourceName: src.name,
            sourceType: src.source_type,
            recordKind: src.record_kind,
          });
          break;
      }

      for (const item of items) {
        const key = `${item.recordKind}::${item.sourceUrl}::${(item.externalNoticeId ?? item.title).toLowerCase()}`;
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          collected.push(item);
        }
      }

      await pool
        .query(
          `UPDATE rfp_sources_registry
              SET last_ok_at = NOW(),
                  last_item_at = CASE WHEN $2::int > 0 THEN NOW() ELSE last_item_at END,
                  last_error = NULL,
                  fail_count = 0,
                  updated_at = NOW()
            WHERE id = $1`,
          [src.id, items.length],
        )
        .catch(() => {});
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await pool
        .query(
          `UPDATE rfp_sources_registry
              SET last_error = $2, fail_count = COALESCE(fail_count, 0) + 1, updated_at = NOW()
            WHERE id = $1`,
          [src.id, msg.slice(0, 500)],
        )
        .catch(() => {});
    }
  }

  return collected;
}
