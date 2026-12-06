import { createHash } from "node:crypto";
import { normalizeCompanyKey } from "../../lib/team-outreach.js";
import { canonicalRoleEquivalenceKey, normalizeRoleText } from "../../lib/hiring-taxonomy.js";

export type HiringSignalKind =
  | "job_listing"
  | "linkedin_hiring_post"
  | "x_hiring_post"
  | "career_page_job"
  | "exec_hire_news";

export type HiringWorkMode = "remote" | "hybrid" | "onsite" | "unknown";

export type AtsProvider =
  | "greenhouse"
  | "lever"
  | "ashby"
  | "smartrecruiters"
  | "workable"
  | "workday"
  | "custom";

export type RawHiringCandidate = {
  externalId: string;
  sourceId: string;
  platform: string;
  signalKind: HiringSignalKind;
  companyName: string;
  rawTitle: string;
  canonicalUrl: string;
  directApplyUrl: string;
  locationRaw: string;
  countryCode: string;
  workMode: HiringWorkMode;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryCurrency: string;
  salaryInterval: string;
  salaryText: string;
  jobType: string;
  experienceRange: string;
  vacancyCount: number | null;
  bodyText: string;
  matchedSearchTerm: string;
  extractedEmails: string[];
  postedAt: string | null;
  hiringManagerName: string;
  hiringManagerHeadline: string;
  hiringManagerProfileUrl: string;
  hiringManagerAvatarUrl: string;
  companyIndustry: string;
  companyEmployeesLabel: string;
  companyRevenueLabel: string;
  companyRating: number | null;
  companyLogoUrl: string;
  companyDomain: string;
  rawPayload: Record<string, unknown>;
};

export function canonicalizeJobUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    if (parsed.username || parsed.password) return "";
    // Strip transient tracking query parameters while keeping core job ID parameters (like ?jk= or ?gh_jid=)
    for (const param of [
      "utm_source",
      "utm_medium",
      "utm_campaign",
      "utm_term",
      "utm_content",
      "refId",
      "trackingId",
      "trk",
      "trkInfo",
      "eBP",
      "position",
      "pageNum",
      "src",
      "source",
      "gh_src",
      "lever-source",
      "ashby_jid",
      "currentJobId",
      "ref",
      "from",
      "rx_campaign",
      "fbclid",
      "gclid",
    ]) {
      parsed.searchParams.delete(param);
    }
    parsed.hash = "";
    if (parsed.pathname.length > 1 && parsed.pathname.endsWith("/")) {
      parsed.pathname = parsed.pathname.slice(0, -1);
    }
    return parsed.toString();
  } catch {
    return "";
  }
}

export function hashStringSha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function stripHtmlToText(raw: string, maxLen = 12_000): string {
  if (!raw) return "";
  const cleaned = raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|h[1-6]|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;|&rsquo;|&lsquo;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return cleaned.length <= maxLen ? cleaned : `${cleaned.slice(0, maxLen - 1)}…`;
}

export function extractEmailsFromText(text: string): string[] {
  if (!text) return [];
  const matches = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) ?? [];
  return [...new Set(matches.map((m) => m.toLowerCase()))].slice(0, 8);
}

export function inferWorkMode(locationRaw: string, isRemoteFlag?: unknown, text = ""): HiringWorkMode {
  if (isRemoteFlag === true) return "remote";
  const combined = `${locationRaw} ${text.slice(0, 800)}`.toLowerCase();
  if (/\bhybrid\b/.test(combined)) return "hybrid";
  if (/\b(remote|work from home|wfh|distributed)\b/.test(combined)) return "remote";
  if (/\b(on-?site|onsite|in-?office)\b/.test(combined)) return "onsite";
  return "unknown";
}

export function normalizeCountryCode(locationRaw: string, hintCountry = ""): string {
  const hint = hintCountry.trim().toUpperCase();
  const loc = locationRaw.toLowerCase();
  if (/\b(india|bengaluru|bangalore|mumbai|pune|hyderabad|chennai|delhi|noida|gurugram|gurgaon|kolkata|ahmedabad)\b/.test(loc)) {
    return "IN";
  }
  if (
    /\b(united states|usa|u\.s\.|new york|san francisco|california|texas|austin|seattle|chicago|boston|virginia|washington,\s*dc|atlanta|dallas)\b/.test(loc) ||
    /\bU\.?S\.?(?:A\.?)?\b/.test(locationRaw) ||
    /,\s*(ny|ca|tx|wa|ma|va|il|ga|nj|fl|nc|co|pa|dc)\b/i.test(locationRaw)
  ) {
    return "US";
  }
  if (/\b(united kingdom|uk|london|manchester|edinburgh|england|scotland)\b/.test(loc)) return "UK";
  if (/\b(indonesia|jakarta|surabaya|bandung)\b/.test(loc)) return "ID";
  if (/\b(singapore)\b/.test(loc)) return "SG";
  if (/\b(united arab emirates|uae|dubai|abu dhabi|saudi arabia|riyadh|qatar|doha|bahrain|kuwait|oman)\b/.test(loc)) return "AE";
  if (/\b(canada|toronto|vancouver|montreal|ottawa|calgary)\b/.test(loc)) return "CA";
  if (/\b(australia|sydney|melbourne|brisbane|perth)\b/.test(loc)) return "AU";
  if (/\b(germany|berlin|munich|frankfurt|hamburg|deutschland)\b/.test(loc)) return "DE";
  if (/\b(france|paris|lyon)\b/.test(loc)) return "FR";
  if (/\b(netherlands|amsterdam|ireland|dublin|switzerland|zurich|luxembourg)\b/.test(loc)) return "EU";

  if (hint === "USA" || hint === "US") return "US";
  if (hint === "INDIA" || hint === "IN") return "IN";
  if (hint === "INDONESIA" || hint === "ID") return "ID";
  if (hint === "UK" || hint === "GB") return "UK";
  if (hint === "UAE" || hint === "AE") return "AE";
  if (hint === "SINGAPORE" || hint === "SG") return "SG";
  if (hint.length === 2) return hint;
  return "GLOBAL";
}

export function detectAtsFromUrl(rawUrl: string): { provider: AtsProvider; slug: string; domain: string } | null {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();
    const parts = u.pathname.split("/").filter(Boolean);

    if (host === "boards.greenhouse.io" || host === "job-boards.greenhouse.io") {
      if (parts[0]?.toLowerCase() === "embed") {
        const forSlug = u.searchParams.get("for")?.trim().toLowerCase();
        if (forSlug) return { provider: "greenhouse", slug: forSlug, domain: "" };
      } else if (parts[0]) {
        return { provider: "greenhouse", slug: parts[0].toLowerCase(), domain: "" };
      }
    }
    if ((host === "jobs.lever.co" || host === "jobs.eu.lever.co") && parts[0]) {
      return { provider: "lever", slug: parts[0].toLowerCase(), domain: "" };
    }
    if (host === "jobs.ashbyhq.com" && parts[0]) {
      return { provider: "ashby", slug: parts[0], domain: "" };
    }
    if (host === "jobs.smartrecruiters.com" && parts[0]) {
      return { provider: "smartrecruiters", slug: parts[0], domain: "" };
    }
    if (host === "apply.workable.com" && parts[0]) {
      return { provider: "workable", slug: parts[0].toLowerCase(), domain: "" };
    }
    if (host.endsWith(".myworkdayjobs.com") || host.endsWith(".myworkdaysite.com")) {
      const firstSub = host.split(".")[0] ?? "";
      const tenant = /^wd\d+$/i.test(firstSub)
        ? (/^[a-z]{2}(?:-[a-z]{2})?$/i.test(parts[0] || "") ? (parts[1] ?? "") : (parts[0] ?? ""))
        : firstSub;
      if (tenant) {
        return { provider: "workday", slug: `${u.origin}${parts[0] ? `/${parts[0]}` : ""}`, domain: tenant };
      }
    }
    return null;
  } catch {
    return null;
  }
}

export function extractDomainFromUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    if (
      /(linkedin|indeed|glassdoor|ziprecruiter|naukri|bayt|greenhouse|lever|ashbyhq|smartrecruiters|workable|myworkdayjobs|google|usajobs|arbeitnow|remotive|jobicy|ycombinator|reddit|x\.com|twitter)\.com$/i.test(
        host,
      )
    ) {
      return "";
    }
    return host;
  } catch {
    return "";
  }
}

export function computeSignalDedupeKey(input: {
  companyName: string;
  canonicalRoleTitle: string;
  rawTitle: string;
  countryCode: string;
  postedAt?: string | null;
  signalKind: HiringSignalKind;
  canonicalUrl: string;
}): string {
  const companyKey = normalizeCompanyKey(input.companyName) || normalizeRoleText(input.companyName) || "unknown";
  const roleEquiv = canonicalRoleEquivalenceKey(input.canonicalRoleTitle || input.rawTitle) || normalizeRoleText(input.rawTitle);
  // Group executive appointment news across outlets for the same company + role within a 30-day period
  if (input.signalKind === "exec_hire_news") {
    const monthBucket = input.postedAt && !Number.isNaN(Date.parse(input.postedAt))
      ? new Date(input.postedAt).toISOString().slice(0, 7)
      : "recent";
    return hashStringSha256(`exec_hire_news|${companyKey}|${roleEquiv || "exec"}|${monthBucket}`);
  }
  // Social posts stay keyed by canonical URL unless merged via post similarity
  if (input.signalKind === "linkedin_hiring_post" || input.signalKind === "x_hiring_post") {
    return hashStringSha256(`${input.signalKind}|${companyKey}|${input.canonicalUrl || normalizeRoleText(input.rawTitle)}`);
  }
  return hashStringSha256(`job|${companyKey}|${roleEquiv}|${input.countryCode || "GLOBAL"}`);
}
