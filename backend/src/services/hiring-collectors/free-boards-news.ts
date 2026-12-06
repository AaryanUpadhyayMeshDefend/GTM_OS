import {
  GOOGLE_NEWS_HIRING_QUERIES,
  matchHiringRole,
  SERPER_JOB_DORK_QUERIES,
} from "../../lib/hiring-taxonomy.js";
import { ssrfSafeFetch, type DnsLookupFn } from "../../lib/rfp-ssrf.js";
import {
  canonicalizeJobUrl,
  extractDomainFromUrl,
  extractEmailsFromText,
  inferWorkMode,
  normalizeCountryCode,
  stripHtmlToText,
  type RawHiringCandidate,
} from "./types.js";

export type FreeBoardCollectorDeps = {
  fetchFn?: typeof fetch;
  dnsLookup?: DnsLookupFn;
};

function asObj(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function num(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Number(value.replace(/[^0-9.]/g, ""));
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  return null;
}

function safeIsoDate(val: unknown): string | null {
  if (val === null || val === undefined || val === "") return null;
  const d = typeof val === "number" ? new Date(val) : new Date(String(val));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

const USAJOBS_KEYWORDS = [
  "Cyber Resilience",
  "Business Continuity",
  "Chief Information Security Officer",
  "Chief Risk Officer",
  "Technology Risk",
  "IT Resilience",
];

export async function collectUsaJobs(
  deps?: FreeBoardCollectorDeps,
  options?: { datePostedDays?: number },
): Promise<{ candidates: RawHiringCandidate[]; error?: string }> {
  const apiKey = process.env.USAJOBS_API_KEY?.trim();
  const userAgent = process.env.USAJOBS_USER_AGENT?.trim();
  if (!apiKey || !userAgent) return { candidates: [] };

  const fetcher = deps?.fetchFn ?? fetch;
  const datePosted = Math.min(60, Math.max(1, options?.datePostedDays ?? 3));
  const out: RawHiringCandidate[] = [];
  const seenIds = new Set<string>();

  try {
    for (const kw of USAJOBS_KEYWORDS) {
      const url = `https://data.usajobs.gov/api/search?Keyword=${encodeURIComponent(kw)}&ResultsPerPage=25&DatePosted=${datePosted}`;
      const res = await fetcher(url, {
        headers: {
          Host: "data.usajobs.gov",
          "User-Agent": userAgent,
          "Authorization-Key": apiKey,
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) {
        throw new Error(`USAJOBS returned HTTP ${res.status}`);
      }
      const json = asObj(await res.json());
      const items = Array.isArray(asObj(json.SearchResult).SearchResultItems)
        ? (asObj(json.SearchResult).SearchResultItems as unknown[])
        : [];

      for (const raw of items) {
        const entry = asObj(raw);
        const matchId = str(entry.MatchedObjectId);
        const d = asObj(entry.MatchedObjectDescriptor);
        const title = str(d.PositionTitle);
        const org = str(d.OrganizationName) || str(d.DepartmentName) || "US Federal Agency";
        const jobUrl = canonicalizeJobUrl(str(d.PositionURI));
        if (!title || !jobUrl || seenIds.has(matchId || jobUrl)) continue;
        const summary = stripHtmlToText(str(asObj(asObj(d.UserArea).Details).JobSummary) || str(d.QualificationSummary));
        const match = matchHiringRole(title, summary, "job_listing");
        if (!match.matched) continue;
        seenIds.add(matchId || jobUrl);

        const remun = Array.isArray(d.PositionRemuneration) ? asObj(d.PositionRemuneration[0]) : {};
        const minSal = num(remun.MinimumRange);
        const maxSal = num(remun.MaximumRange);
        const loc = str(d.PositionLocationDisplay);
        const pub = str(d.PublicationStartDate);
        out.push({
          externalId: matchId || jobUrl,
          sourceId: "free-usajobs",
          platform: "usajobs",
          signalKind: "job_listing",
          companyName: org,
          rawTitle: title,
          canonicalUrl: jobUrl,
          directApplyUrl: jobUrl,
          locationRaw: loc || "United States",
          countryCode: "US",
          workMode: inferWorkMode(loc, asObj(asObj(d.UserArea).Details).TeleworkEligible === true, summary),
          salaryMin: minSal,
          salaryMax: maxSal,
          salaryCurrency: minSal || maxSal ? "USD" : "",
          salaryInterval: str(remun.Description) || "yearly",
          salaryText: minSal && maxSal ? `$${Math.round(minSal).toLocaleString()}-$${Math.round(maxSal).toLocaleString()}` : "",
          jobType: "fulltime",
          experienceRange: "",
          vacancyCount: null,
          bodyText: summary,
          matchedSearchTerm: kw,
          extractedEmails: extractEmailsFromText(summary),
          postedAt: safeIsoDate(pub),
          hiringManagerName: "",
          hiringManagerHeadline: "",
          hiringManagerProfileUrl: "",
          hiringManagerAvatarUrl: "",
          companyIndustry: "Government / Public Sector",
          companyEmployeesLabel: "",
          companyRevenueLabel: "",
          companyRating: null,
          companyLogoUrl: "",
          companyDomain: "usajobs.gov",
          rawPayload: entry,
        });
      }
    }
    return { candidates: out };
  } catch (err) {
    return { candidates: out, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function collectArbeitnow(
  deps?: FreeBoardCollectorDeps,
  options?: { maxPages?: number },
): Promise<{ candidates: RawHiringCandidate[]; error?: string }> {
  const out: RawHiringCandidate[] = [];
  const maxPages = Math.min(8, Math.max(1, options?.maxPages ?? 2));
  try {
    for (let page = 1; page <= maxPages; page++) {
      const res = await ssrfSafeFetch(`https://www.arbeitnow.com/api/job-board-api?page=${page}`, {
        timeoutMs: 12_000,
        maxBytes: 4 * 1024 * 1024,
        fetchFn: deps?.fetchFn,
        dnsLookup: deps?.dnsLookup,
      });
      if (!res.ok) break;
      const parsed = asObj(JSON.parse(res.body.toString("utf8")));
      const jobs = Array.isArray(parsed.data) ? (parsed.data as unknown[]) : [];
      for (const raw of jobs) {
        const job = asObj(raw);
        const title = str(job.title);
        const body = stripHtmlToText(str(job.description));
        const url = canonicalizeJobUrl(str(job.url));
        if (!title || !url) continue;
        const match = matchHiringRole(title, body, "job_listing");
        if (!match.matched) continue;
        const loc = str(job.location);
        const createdAt = typeof job.created_at === "number" ? safeIsoDate(job.created_at * 1000) : null;
        out.push({
          externalId: str(job.slug) || url,
          sourceId: "free-arbeitnow",
          platform: "arbeitnow",
          signalKind: "job_listing",
          companyName: str(job.company_name) || "Unknown Company",
          rawTitle: title,
          canonicalUrl: url,
          directApplyUrl: url,
          locationRaw: loc,
          countryCode: normalizeCountryCode(loc, "EU"),
          workMode: inferWorkMode(loc, job.remote === true, body),
          salaryMin: null,
          salaryMax: null,
          salaryCurrency: "",
          salaryInterval: "",
          salaryText: "",
          jobType: Array.isArray(job.job_types) ? str(job.job_types[0]) : "",
          experienceRange: "",
          vacancyCount: null,
          bodyText: body,
          matchedSearchTerm: match.canonicalTitle,
          extractedEmails: extractEmailsFromText(body),
          postedAt: createdAt,
          hiringManagerName: "",
          hiringManagerHeadline: "",
          hiringManagerProfileUrl: "",
          hiringManagerAvatarUrl: "",
          companyIndustry: "",
          companyEmployeesLabel: "",
          companyRevenueLabel: "",
          companyRating: null,
          companyLogoUrl: "",
          companyDomain: extractDomainFromUrl(url),
          rawPayload: job,
        });
      }
    }
    return { candidates: out };
  } catch (err) {
    return { candidates: out, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function collectRemotiveAndJobicy(deps?: FreeBoardCollectorDeps): Promise<{ candidates: RawHiringCandidate[]; errors: string[] }> {
  const out: RawHiringCandidate[] = [];
  const errors: string[] = [];

  try {
    const res = await ssrfSafeFetch("https://remotive.com/api/remote-jobs?limit=100", {
      timeoutMs: 12_000,
      maxBytes: 4 * 1024 * 1024,
      fetchFn: deps?.fetchFn,
      dnsLookup: deps?.dnsLookup,
    });
    if (res.ok) {
      const parsed = asObj(JSON.parse(res.body.toString("utf8")));
      const jobs = Array.isArray(parsed.jobs) ? (parsed.jobs as unknown[]) : [];
      for (const raw of jobs) {
        const job = asObj(raw);
        const title = str(job.title);
        const body = stripHtmlToText(str(job.description));
        const url = canonicalizeJobUrl(str(job.url));
        if (!title || !url || !matchHiringRole(title, body, "job_listing").matched) continue;
        const loc = str(job.candidate_required_location) || "Remote";
        const pub = str(job.publication_date);
        out.push({
          externalId: String(job.id ?? url),
          sourceId: "free-remotive",
          platform: "remotive",
          signalKind: "job_listing",
          companyName: str(job.company_name) || "Unknown Company",
          rawTitle: title,
          canonicalUrl: url,
          directApplyUrl: url,
          locationRaw: loc,
          countryCode: normalizeCountryCode(loc, "GLOBAL"),
          workMode: "remote",
          salaryMin: null,
          salaryMax: null,
          salaryCurrency: "",
          salaryInterval: "",
          salaryText: str(job.salary),
          jobType: str(job.job_type),
          experienceRange: "",
          vacancyCount: null,
          bodyText: body,
          matchedSearchTerm: title,
          extractedEmails: extractEmailsFromText(body),
          postedAt: safeIsoDate(pub),
          hiringManagerName: "",
          hiringManagerHeadline: "",
          hiringManagerProfileUrl: "",
          hiringManagerAvatarUrl: "",
          companyIndustry: str(job.category),
          companyEmployeesLabel: "",
          companyRevenueLabel: "",
          companyRating: null,
          companyLogoUrl: str(job.company_logo),
          companyDomain: "",
          rawPayload: job,
        });
      }
    }
  } catch (err) {
    errors.push(`Remotive: ${err instanceof Error ? err.message : String(err)}`);
  }

  try {
    const res = await ssrfSafeFetch("https://jobicy.com/api/v2/remote-jobs?count=50", {
      timeoutMs: 12_000,
      maxBytes: 4 * 1024 * 1024,
      fetchFn: deps?.fetchFn,
      dnsLookup: deps?.dnsLookup,
    });
    if (res.ok) {
      const parsed = asObj(JSON.parse(res.body.toString("utf8")));
      const jobs = Array.isArray(parsed.jobs) ? (parsed.jobs as unknown[]) : [];
      for (const raw of jobs) {
        const job = asObj(raw);
        const title = str(job.jobTitle);
        const body = stripHtmlToText(str(job.jobDescription) || str(job.jobExcerpt));
        const url = canonicalizeJobUrl(str(job.url));
        if (!title || !url || !matchHiringRole(title, body, "job_listing").matched) continue;
        const loc = str(job.jobGeo) || "Remote";
        const pub = str(job.pubDate);
        out.push({
          externalId: String(job.id ?? url),
          sourceId: "free-jobicy",
          platform: "jobicy",
          signalKind: "job_listing",
          companyName: str(job.companyName) || "Unknown Company",
          rawTitle: title,
          canonicalUrl: url,
          directApplyUrl: url,
          locationRaw: loc,
          countryCode: normalizeCountryCode(loc, "GLOBAL"),
          workMode: "remote",
          salaryMin: num(job.annualSalaryMin),
          salaryMax: num(job.annualSalaryMax),
          salaryCurrency: str(job.salaryCurrency),
          salaryInterval: "yearly",
          salaryText: "",
          jobType: Array.isArray(job.jobType) ? str(job.jobType[0]) : "",
          experienceRange: str(job.jobLevel),
          vacancyCount: null,
          bodyText: body,
          matchedSearchTerm: title,
          extractedEmails: extractEmailsFromText(body),
          postedAt: safeIsoDate(pub),
          hiringManagerName: "",
          hiringManagerHeadline: "",
          hiringManagerProfileUrl: "",
          hiringManagerAvatarUrl: "",
          companyIndustry: Array.isArray(job.jobIndustry) ? str(job.jobIndustry[0]) : "",
          companyEmployeesLabel: "",
          companyRevenueLabel: "",
          companyRating: null,
          companyLogoUrl: str(job.companyLogo),
          companyDomain: "",
          rawPayload: job,
        });
      }
    }
  } catch (err) {
    errors.push(`Jobicy: ${err instanceof Error ? err.message : String(err)}`);
  }

  return { candidates: out, errors };
}

function parseRssItems(xml: string): Array<{ title: string; link: string; pubDate: string; description: string; source: string }> {
  const items: Array<{ title: string; link: string; pubDate: string; description: string; source: string }> = [];
  const blocks = xml.match(/<(?:item|entry)(?:\s[^>]*)?>[\s\S]*?<\/(?:item|entry)>/gi) ?? [];
  const unwrap = (b: string, tag: string) => {
    const m = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "i").exec(b);
    return m ? m[1].replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/, "$1").trim() : "";
  };
  for (const b of blocks.slice(0, 60)) {
    const title = stripHtmlToText(unwrap(b, "title"), 260);
    const linkMatch = /<link[^>]+href=["']([^"']+)["']/i.exec(b);
    const link = unwrap(b, "link") || (linkMatch?.[1]?.trim() ?? "");
    const pubDate = unwrap(b, "pubDate") || unwrap(b, "published") || unwrap(b, "updated");
    const description = stripHtmlToText(unwrap(b, "description") || unwrap(b, "content") || unwrap(b, "summary"), 1600);
    const source = stripHtmlToText(unwrap(b, "source"), 120);
    if (title && link) items.push({ title, link, pubDate, description, source });
  }
  return items;
}

function extractCompanyFromNewsHeadline(title: string, fallbackSource: string): string {
  const cleanTitle = title.replace(/\s+-\s+[^-]+$/, "").trim();
  const patterns: RegExp[] = [
    /\bjoins\s+([A-Z][A-Za-z0-9&.,'() ]{1,60}?)\s+as\b/i,
    /^([A-Z][A-Za-z0-9&.,'() ]{1,60}?)\s+(?:appoints|names|hires|taps|promotes|recruits)\b/i,
    /\bat\s+([A-Z][A-Za-z0-9&.,'() ]{1,60}?)(?:[.!]|$)/i,
  ];
  for (const re of patterns) {
    const m = re.exec(cleanTitle);
    if (m?.[1]) {
      const candidate = m[1].replace(/[.,]+$/, "").trim();
      if (candidate.length >= 2 && candidate.length <= 70 && !/^(israeli|new|global|former|veteran)\b/i.test(candidate)) {
        return candidate;
      }
    }
  }
  return fallbackSource || "Executive Hire Signal";
}

const GENERIC_JOB_BOARD_SUFFIX_RE =
  /^(?:myworkdayjobs\.com|workday|greenhouse|greenhouse\.io|lever|lever\.co|ashby|ashbyhq\.com|wellfound|builtin|built in|linkedin|indeed|glassdoor|naukri|ziprecruiter|smartrecruiters|workable|jobs|post|posts|careers|career|x)$/i;

export async function collectGoogleNewsAndCommunity(
  deps?: FreeBoardCollectorDeps,
  options?: { lookbackDays?: number },
): Promise<{ candidates: RawHiringCandidate[]; errors: string[] }> {
  const out: RawHiringCandidate[] = [];
  const errors: string[] = [];
  const lookbackDays = Math.min(370, Math.max(1, options?.lookbackDays ?? 30));
  const nowMs = Date.now();
  const fmtDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  // Google News RSS caps individual queries (~40 items); split >=180d into quarterly date windows for full 1-year history.
  const queryModifiers: string[] =
    lookbackDays >= 180
      ? [0, 1, 2, 3].map((qIdx) => {
          const endMs = nowMs - qIdx * 91 * 86_400_000;
          const startMs = Math.max(nowMs - lookbackDays * 86_400_000, endMs - 92 * 86_400_000);
          return `after:${fmtDate(startMs)} before:${fmtDate(endMs + 86_400_000)}`;
        })
      : [`when:${lookbackDays <= 7 ? "7d" : lookbackDays <= 30 ? "30d" : "90d"}`];
  const seenUrls = new Set<string>();

  for (const q of GOOGLE_NEWS_HIRING_QUERIES) {
    for (const mod of queryModifiers) {
      try {
        const rssUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(`${q.query} ${mod}`)}&hl=en-US&gl=${q.country === "IN" ? "IN" : "US"}&ceid=${q.country === "IN" ? "IN:en" : "US:en"}`;
        const res = await ssrfSafeFetch(rssUrl, {
          timeoutMs: 12_000,
          maxBytes: 2 * 1024 * 1024,
          fetchFn: deps?.fetchFn,
          dnsLookup: deps?.dnsLookup,
        });
        if (!res.ok) continue;
        for (const item of parseRssItems(res.body.toString("utf8"))) {
          const url = canonicalizeJobUrl(item.link);
          if (!url || seenUrls.has(url)) continue;
          const headlineAndDesc = `${item.title} ${item.description}`;
          if (
            /\b(fraud|scam|embezzlement|forensic audit|arrested|indicted|rigging|money laundering|cyberattack)\b/i.test(
              headlineAndDesc,
            ) &&
            !/\b(appointed|appoints|named|names|hires|hiring|joins as|takes charge|takes on)\b/i.test(item.title)
          ) {
            continue;
          }
          if (!matchHiringRole(item.title, item.description, "exec_hire_news").matched) continue;
          const ts = item.pubDate ? Date.parse(item.pubDate) : NaN;
          if (Number.isFinite(ts) && nowMs - ts > lookbackDays * 86_400_000) continue;
          seenUrls.add(url);
          const countryCode = normalizeCountryCode(headlineAndDesc, q.country);
          out.push({
            externalId: url,
            sourceId: "free-google-news-rss",
            platform: "google_news",
            signalKind: "exec_hire_news",
            companyName: extractCompanyFromNewsHeadline(item.title, item.source),
            rawTitle: item.title,
            canonicalUrl: url,
            directApplyUrl: url,
            locationRaw: countryCode === "IN" ? "India" : countryCode === "US" ? "United States" : "Global",
            countryCode,
            workMode: "unknown",
            salaryMin: null,
            salaryMax: null,
            salaryCurrency: "",
            salaryInterval: "",
            salaryText: "",
            jobType: "",
            experienceRange: "",
            vacancyCount: null,
            bodyText: item.description || item.title,
            matchedSearchTerm: q.label,
            extractedEmails: [],
            postedAt: Number.isFinite(ts) ? new Date(ts).toISOString() : null,
            hiringManagerName: "",
            hiringManagerHeadline: "",
            hiringManagerProfileUrl: "",
            hiringManagerAvatarUrl: "",
            companyIndustry: "",
            companyEmployeesLabel: "",
            companyRevenueLabel: "",
            companyRating: null,
            companyLogoUrl: "",
            companyDomain: "",
            rawPayload: { source: item.source, query: q.label, window: mod },
          });
        }
      } catch (err) {
        errors.push(`GoogleNews(${q.label}): ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  // Hacker News Algolia recent hiring comments
  try {
    const hnUrl = `https://hn.algolia.com/api/v1/search_by_date?tags=comment&query=${encodeURIComponent('"Cyber Resilience" OR "Business Continuity" OR "CISO" OR "Technology Risk"')}&hitsPerPage=30`;
    const res = await ssrfSafeFetch(hnUrl, {
      timeoutMs: 12_000,
      maxBytes: 2 * 1024 * 1024,
      fetchFn: deps?.fetchFn,
      dnsLookup: deps?.dnsLookup,
    });
    if (res.ok) {
      const parsed = asObj(JSON.parse(res.body.toString("utf8")));
      const hits = Array.isArray(parsed.hits) ? (parsed.hits as unknown[]) : [];
      for (const raw of hits) {
        const hit = asObj(raw);
        const text = stripHtmlToText(str(hit.comment_text), 2000);
        const storyTitle = str(hit.story_title);
        if (!/who is hiring/i.test(storyTitle) && !/\b(hiring|apply|remote|full-?time)\b/i.test(text)) continue;
        const firstLine = text.split("\n")[0]?.slice(0, 180) || storyTitle;
        if (!matchHiringRole(firstLine, text, "job_listing").matched) continue;
        const companyGuess = firstLine.split(/[|—–-]/)[0]?.trim().slice(0, 80) || "HN Hiring Company";
        const objId = str(hit.objectID);
        const url = `https://news.ycombinator.com/item?id=${encodeURIComponent(objId)}`;
        out.push({
          externalId: `hn-${objId}`,
          sourceId: "free-hn-jobs",
          platform: "hacker_news",
          signalKind: "job_listing",
          companyName: companyGuess,
          rawTitle: firstLine,
          canonicalUrl: url,
          directApplyUrl: url,
          locationRaw: /\bremote\b/i.test(text) ? "Remote" : "",
          countryCode: normalizeCountryCode(text, "US"),
          workMode: inferWorkMode("", false, text),
          salaryMin: null,
          salaryMax: null,
          salaryCurrency: "",
          salaryInterval: "",
          salaryText: "",
          jobType: "",
          experienceRange: "",
          vacancyCount: null,
          bodyText: text,
          matchedSearchTerm: "HN Who is Hiring",
          extractedEmails: extractEmailsFromText(text),
          postedAt: str(hit.created_at) || null,
          hiringManagerName: str(hit.author),
          hiringManagerHeadline: "Hacker News Poster",
          hiringManagerProfileUrl: `https://news.ycombinator.com/user?id=${encodeURIComponent(str(hit.author))}`,
          hiringManagerAvatarUrl: "",
          companyIndustry: "Technology",
          companyEmployeesLabel: "",
          companyRevenueLabel: "",
          companyRating: null,
          companyLogoUrl: "",
          companyDomain: "",
          rawPayload: hit,
        });
      }
    }
  } catch (err) {
    errors.push(`HackerNews: ${err instanceof Error ? err.message : String(err)}`);
  }

  return { candidates: out, errors };
}

export async function collectSerperJobsAndX(
  deps?: FreeBoardCollectorDeps,
  options?: { timeBox?: "qdr:d" | "qdr:w" | "qdr:m" | "qdr:y"; numPerQuery?: number; pages?: number },
): Promise<{ candidates: RawHiringCandidate[]; errors: string[] }> {
  const apiKey = process.env.SERPER_API_KEY?.trim();
  if (!apiKey) return { candidates: [], errors: [] };

  const fetcher = deps?.fetchFn ?? fetch;
  const timeBox = options?.timeBox ?? "qdr:w";
  // Serper free tier rejects num > 10 with HTTP 400; paginate via page: 1..N instead.
  const numPerQuery = Math.min(10, Math.max(5, options?.numPerQuery ?? 10));
  const pages = Math.min(3, Math.max(1, options?.pages ?? 1));
  const out: RawHiringCandidate[] = [];
  const errors: string[] = [];

  for (const dork of SERPER_JOB_DORK_QUERIES) {
    for (let page = 1; page <= pages; page++) {
      try {
        const res = await fetcher("https://google.serper.dev/search", {
          method: "POST",
          headers: {
            "X-API-KEY": apiKey,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            q: dork.query,
            num: numPerQuery,
            tbs: timeBox,
            ...(page > 1 ? { page } : {}),
          }),
          signal: AbortSignal.timeout(15_000),
        });
        if (!res.ok) {
          errors.push(`Serper(${dork.label}): HTTP ${res.status}`);
          break;
        }
        const data = asObj(await res.json());
        const organic = Array.isArray(data.organic) ? (data.organic as unknown[]) : [];
        if (organic.length === 0) break;
        for (const raw of organic) {
          const item = asObj(raw);
          const title = str(item.title);
          const snippet = str(item.snippet);
          const url = canonicalizeJobUrl(str(item.link));
          if (!title || !url) continue;

          const parsedUrl = new URL(url);
          const host = parsedUrl.hostname.toLowerCase();
          // Skip opaque Google redirect wrappers that hide the real ATS destination
          if (host.endsWith("google.com") && parsedUrl.pathname === "/goto") continue;

          const isX = /(?:^|\.)(x\.com|twitter\.com)$/i.test(host);
          const isLinkedInPost = host.includes("linkedin.com") && (/\/(?:posts|pulse)\//i.test(parsedUrl.pathname) || /\/feed\/update\//i.test(parsedUrl.pathname));
          if (
            (isX || isLinkedInPost) &&
            !/\b(hiring|looking\s+for|open\s+role|join\s+(?:my|our)\s+team|we'?re\s+hiring|we\s+are\s+hiring|apply|jobs\.|careers|seeking\s+a|appointed|joined\s+as|joins\s+as)\b/i.test(
              `${title} ${snippet}`,
            )
          ) {
            continue;
          }

          const isAts =
            url.includes("myworkdayjobs.com") ||
            url.includes("greenhouse.io") ||
            url.includes("lever.co") ||
            url.includes("ashbyhq.com") ||
            url.includes("smartrecruiters.com") ||
            url.includes("apply.workable.com");
          const signalKind = isX ? "x_hiring_post" : isLinkedInPost ? "linkedin_hiring_post" : isAts ? "career_page_job" : "job_listing";
          const roleMatch = matchHiringRole(title, snippet, signalKind);
          if (!roleMatch.matched) continue;

          const pathParts = parsedUrl.pathname.split("/").filter(Boolean);
          const atsSlug =
            host.includes("greenhouse.io") ||
            host.endsWith("lever.co") ||
            host.endsWith("ashbyhq.com") ||
            host.includes("smartrecruiters.com") ||
            host === "apply.workable.com"
              ? (pathParts[0] || "")
              : host.endsWith(".myworkdayjobs.com") || host.endsWith(".myworkdaysite.com")
                ? (() => {
                    const firstSub = host.split(".")[0] || "";
                    const siteSeg =
                      (/^[a-z]{2}(?:-[a-z]{2})?$/i.test(pathParts[0] || "") ? pathParts[1] : pathParts[0]) || "";
                    if (/^wd\d+$/i.test(firstSub)) {
                      return siteSeg || "";
                    }
                    if (
                      firstSub.length <= 2 &&
                      siteSeg &&
                      !/^(?:careers?|jobs?|external|search|apply)$/i.test(siteSeg)
                    ) {
                      return siteSeg;
                    }
                    return firstSub;
                  })()
                : "";
          const liHiringMatch = /^(.+?)\s+hiring\s+(.+?)(?:\s+in\s+[^|]+)?(?:\s*[|-].*)?$/i.exec(title);
          const liSlugMatch = host.includes("linkedin.com")
            ? /-at-([a-z0-9-]+?)(?:-\d+)?$/i.exec(pathParts[pathParts.length - 1] || "")
            : null;
          const liSlugCompany = liSlugMatch?.[1]
            ? liSlugMatch[1].replace(/-/g, " ").replace(/\b\w/g, (ch) => ch.toUpperCase())
            : "";
          const appForMatch = /^job application for\s+(.+?)\s+at\s+(.+?)(?:\s*[-|].*)?$/i.exec(title);
          const titleParts = title
            .split(/\s+[-|@]\s+|\s*:\s+/)
            .map((part) => part.trim())
            .filter((part) => part.length > 0 && !GENERIC_JOB_BOARD_SUFFIX_RE.test(part));
          const firstPartIsRole = titleParts.length > 0 ? matchHiringRole(titleParts[0], "", signalKind).matched : false;
          const lastPartIsRole = titleParts.length > 1 ? matchHiringRole(titleParts[titleParts.length - 1], "", signalKind).matched : false;
          const singlePartIsXAuthor = (isX || isLinkedInPost) && titleParts.length === 1 && !firstPartIsRole;
          const swappedOrder = titleParts.length > 1 && !firstPartIsRole && lastPartIsRole;
          const xHandle = isX && pathParts[0] ? pathParts[0] : "";
          const companyFromTitle =
            liHiringMatch?.[1]?.trim() ||
            appForMatch?.[2]?.trim() ||
            (singlePartIsXAuthor ? titleParts[0].replace(/'s Post$/i, "") : "") ||
            (titleParts.length > 1 ? (swappedOrder ? titleParts[0] : titleParts[titleParts.length - 1]) : "") ||
            liSlugCompany;
          const companyGuess =
            atsSlug && atsSlug.length >= 2
              ? atsSlug
              : companyFromTitle || (xHandle ? `@${xHandle}` : "Discovered via Web");
          let cleanRawTitle =
            liHiringMatch?.[2]?.trim() ||
            appForMatch?.[1]?.trim() ||
            (singlePartIsXAuthor ? roleMatch.canonicalTitle : "") ||
            (swappedOrder ? titleParts[titleParts.length - 1] : titleParts[0]) ||
            roleMatch.canonicalTitle ||
            title;
          if ((isX || isLinkedInPost) && (!cleanRawTitle || GENERIC_JOB_BOARD_SUFFIX_RE.test(cleanRawTitle) || cleanRawTitle.toLowerCase() === companyGuess.toLowerCase())) {
            cleanRawTitle = roleMatch.canonicalTitle || title;
          }

          const platform = isX
            ? "x_twitter"
            : isLinkedInPost
              ? "linkedin_post"
              : host.includes("linkedin.com")
                ? "linkedin"
              : host.includes("indeed.com")
                ? "indeed"
                : host.includes("naukri.com")
                  ? "naukri"
                  : host.includes("workday")
                    ? "workday"
                    : host.includes("greenhouse")
                      ? "greenhouse"
                      : host.includes("lever.co")
                        ? "lever"
                        : host.includes("ashbyhq")
                          ? "ashby"
                          : host.includes("smartrecruiters")
                            ? "smartrecruiters"
                            : host.includes("workable")
                              ? "workable"
                              : host.includes("wellfound")
                                ? "wellfound"
                                : "web_search";

          out.push({
            externalId: url,
            sourceId: isX ? "serper-x-hiring" : "serper-workday-ats",
            platform,
            signalKind,
            companyName: companyGuess.replace(/\s+(careers|jobs)$/i, "").slice(0, 120),
            rawTitle: cleanRawTitle,
            canonicalUrl: url,
            directApplyUrl: isAts ? url : "",
            locationRaw: "",
            countryCode: normalizeCountryCode(`${title} ${snippet}`, host.includes("naukri.com") ? "IN" : (dork.country ?? "GLOBAL")),
            workMode: inferWorkMode(snippet, false, title),
            salaryMin: null,
            salaryMax: null,
            salaryCurrency: "",
            salaryInterval: "",
            salaryText: "",
            jobType: "",
            experienceRange: "",
            vacancyCount: null,
            bodyText: snippet,
            matchedSearchTerm: dork.label,
            extractedEmails: extractEmailsFromText(snippet),
            postedAt: null,
            hiringManagerName: isX ? title.replace(/\s+on\s+X.*$/i, "").slice(0, 100) : "",
            hiringManagerHeadline: isX ? "X / Twitter Poster" : "",
            hiringManagerProfileUrl: isX ? url.split("/status/")[0] : "",
            hiringManagerAvatarUrl: "",
            companyIndustry: "",
            companyEmployeesLabel: "",
            companyRevenueLabel: "",
            companyRating: null,
            companyLogoUrl: "",
            companyDomain: extractDomainFromUrl(url),
            rawPayload: item,
          });
        }
        if (organic.length < numPerQuery) break;
      } catch (err) {
        errors.push(`Serper(${dork.label}): ${err instanceof Error ? err.message : String(err)}`);
        break;
      }
    }
  }

  return { candidates: out, errors };
}
