import { setTimeout as delay } from "node:timers/promises";
import {
  LINKEDIN_HIRING_POST_QUERIES,
  matchHiringRole,
  OPENCLAWAI_CORE_BATCHES,
  OPENCLAWAI_EXEC_BATCHES,
} from "../../lib/hiring-taxonomy.js";
import { firstDate, firstNumber, firstString, normalizePost, record, secureHttpsUrl } from "../../lib/social-normalization.js";
import {
  canonicalizeJobUrl,
  extractDomainFromUrl,
  extractEmailsFromText,
  inferWorkMode,
  normalizeCountryCode,
  type RawHiringCandidate,
} from "./types.js";

const DEFAULT_OPENCLAWAI_ACTOR = "openclawai~job-board-scraper";
const DEFAULT_LINKEDIN_POSTS_ACTOR = "automation-lab~linkedin-public-post-search-scraper";
const HIRING_LINKEDIN_STATE_KEY = "meshdefend-hiring-radar-posts-v1";

export type ApifyCollectorDeps = {
  fetchFn?: typeof fetch;
  pollIntervalMs?: number;
};

export function resolveHiringApifyToken(): string {
  return (process.env.APIFY_HIRING_API_TOKEN || process.env.APIFY_API_TOKEN || "").trim();
}

function openClawSitesForCountry(countryIndeed: string): string[] {
  const c = countryIndeed.trim().toLowerCase();
  // Never pass "google" or "bdjobs" (currently return 0 results per openclawai docs).
  if (c === "usa" || c === "us") return ["linkedin", "indeed", "glassdoor", "zip_recruiter"];
  if (c === "canada" || c === "ca") return ["linkedin", "indeed", "glassdoor", "zip_recruiter"];
  if (c === "india" || c === "in") return ["linkedin", "indeed", "glassdoor", "naukri"];
  if (["uae", "saudi arabia", "qatar", "bahrain", "kuwait", "oman"].includes(c)) {
    return ["linkedin", "indeed", "glassdoor", "bayt"];
  }
  return ["linkedin", "indeed", "glassdoor"];
}

export function buildOpenClawRunInput(opts: {
  searchTerms: string[];
  countryIndeed: string;
  maxResults: number;
  hoursOld?: number;
  linkedinFetchDescription?: boolean;
}) {
  // Enforce <= 5 terms & never combine hoursOld with easyApply/jobType/isRemote (Indeed/LinkedIn quirk).
  const terms = opts.searchTerms.slice(0, 5);
  const input: Record<string, unknown> = {
    searchTerms: terms,
    sites: openClawSitesForCountry(opts.countryIndeed),
    countryIndeed: opts.countryIndeed,
    maxResults: Math.min(100, Math.max(1, opts.maxResults)),
    descriptionFormat: "markdown",
    enforceAnnualSalary: true,
    linkedinFetchDescription: Boolean(opts.linkedinFetchDescription),
    proxyConfiguration: { useApifyProxy: true, apifyProxyGroups: ["RESIDENTIAL"] },
  };
  if (opts.hoursOld && opts.hoursOld > 0) {
    input.hoursOld = Math.min(720, Math.max(1, Math.trunc(opts.hoursOld)));
  }
  return input;
}

async function runApifyActorAndFetchDataset(
  actorId: string,
  input: Record<string, unknown>,
  token: string,
  limit: number,
  deps?: ApifyCollectorDeps,
): Promise<{ items: unknown[]; runId: string; status: string }> {
  const fetcher = deps?.fetchFn ?? fetch;
  const pollMs = deps?.pollIntervalMs ?? 3000;
  const startRes = await fetcher(`https://api.apify.com/v2/acts/${encodeURIComponent(actorId)}/runs`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(30_000),
  });
  if (!startRes.ok) {
    const errText = await startRes.text().catch(() => "");
    let reason = "";
    try {
      const parsed = JSON.parse(errText) as { error?: { message?: string } };
      if (parsed?.error?.message) reason = `: ${parsed.error.message.slice(0, 180)}`;
    } catch {
      if (errText.trim()) reason = `: ${errText.trim().slice(0, 140)}`;
    }
    throw new Error(`Apify actor ${actorId} failed to start (HTTP ${startRes.status}${reason}).`);
  }
  const started = record(record(await startRes.json()).data);
  const runId = firstString(started.id);
  if (!runId) throw new Error(`Apify actor ${actorId} returned no run ID.`);

  let status = firstString(started.status);
  let datasetId = firstString(started.defaultDatasetId);
  const deadline = Date.now() + 12 * 60_000;

  while (status !== "SUCCEEDED" && Date.now() < deadline) {
    if (["FAILED", "ABORTED", "TIMED-OUT"].includes(status)) {
      throw new Error(`Apify run ${runId} (${actorId}) ended with status ${status}.`);
    }
    await delay(pollMs);
    const pollRes = await fetcher(`https://api.apify.com/v2/actor-runs/${encodeURIComponent(runId)}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(20_000),
    });
    if (!pollRes.ok) throw new Error(`Could not poll Apify run ${runId} (HTTP ${pollRes.status}).`);
    const runData = record(record(await pollRes.json()).data);
    status = firstString(runData.status);
    datasetId = firstString(runData.defaultDatasetId) || datasetId;
  }

  if (status !== "SUCCEEDED" || !datasetId) {
    throw new Error(`Apify run ${runId} (${actorId}) did not finish with a dataset (status=${status}).`);
  }

  const dsRes = await fetcher(
    `https://api.apify.com/v2/datasets/${encodeURIComponent(datasetId)}/items?format=json&clean=true&limit=${Math.max(1, limit)}`,
    {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(30_000),
    },
  );
  if (!dsRes.ok) {
    throw new Error(`Could not fetch Apify dataset ${datasetId} (HTTP ${dsRes.status}).`);
  }
  const items: unknown = await dsRes.json();
  if (!Array.isArray(items)) {
    throw new Error(`Apify dataset ${datasetId} returned unexpected format.`);
  }
  return { items, runId, status };
}

export function normalizeOpenClawRow(raw: unknown, countryHint: string): RawHiringCandidate | null {
  const row = record(raw);
  const title = firstString(row.title);
  const company = firstString(row.company);
  const jobUrl = canonicalizeJobUrl(firstString(row.job_url));
  const directUrl = canonicalizeJobUrl(firstString(row.job_url_direct));
  const canonicalUrl = jobUrl || directUrl;
  if (!title || !company || !canonicalUrl) return null;

  const description = firstString(row.description);
  const roleCheck = matchHiringRole(title, description, "job_listing");
  if (!roleCheck.matched) return null;

  const site = firstString(row.site).toLowerCase() || "job_board";
  const locationRaw = firstString(row.location);
  const countryCode = normalizeCountryCode(locationRaw || firstString(row.company_country), countryHint);
  const salaryMin = firstNumber(row.salary_min);
  const salaryMax = firstNumber(row.salary_max);
  const salaryCurrency = firstString(row.salary_currency);
  const salaryInterval = firstString(row.salary_interval);
  const salaryText =
    salaryMin && salaryMax
      ? `${salaryCurrency ? `${salaryCurrency} ` : ""}${Math.round(salaryMin).toLocaleString()}-${Math.round(salaryMax).toLocaleString()}${salaryInterval ? ` / ${salaryInterval}` : ""}`
      : salaryMin
        ? `${salaryCurrency ? `${salaryCurrency} ` : ""}${Math.round(salaryMin).toLocaleString()}${salaryInterval ? ` / ${salaryInterval}` : ""}`
        : "";

  const rawEmails = Array.isArray(row.emails)
    ? row.emails.filter((e): e is string => typeof e === "string" && e.includes("@"))
    : [];
  const emails = [...new Set([...rawEmails.map((e) => e.toLowerCase()), ...extractEmailsFromText(description)])].slice(0, 8);
  const posted = firstDate(row.date_posted, row.scraped_at);
  const postedAt = posted && !Number.isNaN(Date.parse(posted)) ? new Date(posted).toISOString() : null;

  return {
    externalId: firstString(row.id) || canonicalUrl,
    sourceId: `openclawai-${countryHint.toLowerCase()}`,
    platform: site === "zip_recruiter" ? "ziprecruiter" : site,
    signalKind: "job_listing",
    companyName: company,
    rawTitle: title,
    canonicalUrl,
    directApplyUrl: directUrl || canonicalUrl,
    locationRaw,
    countryCode,
    workMode: inferWorkMode(firstString(row.work_from_home_type, locationRaw), row.is_remote, description),
    salaryMin,
    salaryMax,
    salaryCurrency,
    salaryInterval,
    salaryText,
    jobType: firstString(row.job_type),
    experienceRange: firstString(row.experience_range),
    vacancyCount: firstNumber(row.vacancy_count),
    bodyText: description,
    matchedSearchTerm: firstString(row.matched_search_term, row.search_term, roleCheck.canonicalTitle),
    extractedEmails: emails,
    postedAt,
    hiringManagerName: "",
    hiringManagerHeadline: "",
    hiringManagerProfileUrl: "",
    hiringManagerAvatarUrl: "",
    companyIndustry: firstString(row.company_industry),
    companyEmployeesLabel: firstString(row.company_employees_label, row.company_num_employees),
    companyRevenueLabel: firstString(row.company_revenue_label, row.company_revenue),
    companyRating: firstNumber(row.company_rating),
    companyLogoUrl: secureHttpsUrl(firstString(row.company_logo)),
    companyDomain: extractDomainFromUrl(firstString(row.company_url_direct, directUrl)),
    rawPayload: row,
  };
}

export async function collectOpenClawAiJobs(
  options: {
    countries?: string[];
    maxResultsTotal?: number;
    hoursOld?: number;
    includeExecBatches?: boolean;
    maxPerSite?: number;
    linkedinFetchDescription?: boolean;
  },
  deps?: ApifyCollectorDeps,
): Promise<{ candidates: RawHiringCandidate[]; rawCount: number; estimatedCostUsd: number; errors: string[]; capped: boolean; succeededRuns: number }> {
  const token = resolveHiringApifyToken();
  if (!token) throw new Error("APIFY_API_TOKEN is not configured.");

  const actorId = process.env.HIRING_JOB_BOARD_ACTOR_ID?.trim() || DEFAULT_OPENCLAWAI_ACTOR;
  const countries = options.countries?.length
    ? options.countries
    : (process.env.HIRING_COUNTRIES || "usa,india").split(",").map((s) => s.trim()).filter(Boolean);
  const batches = options.includeExecBatches
    ? [...OPENCLAWAI_CORE_BATCHES, ...OPENCLAWAI_EXEC_BATCHES]
    : OPENCLAWAI_CORE_BATCHES;
  const budgetCap = Math.max(10, Math.min(2000, options.maxResultsTotal ?? (Number(process.env.HIRING_DAILY_MAX_RESULTS) || 300)));
  const maxPerSite = Math.max(5, Math.min(100, options.maxPerSite ?? 15));
  const hoursOld = options.hoursOld ?? 24;
  const fetchDesc = options.linkedinFetchDescription ?? (process.env.HIRING_LINKEDIN_FETCH_DESC === "true");

  const candidates: RawHiringCandidate[] = [];
  const errors: string[] = [];
  let rawCount = 0;
  let capped = false;
  let succeededRuns = 0;

  for (const country of countries) {
    for (const batch of batches) {
      if (rawCount >= budgetCap) {
        capped = true;
        break;
      }
      const remaining = budgetCap - rawCount;
      const runInput = buildOpenClawRunInput({
        searchTerms: batch,
        countryIndeed: country,
        maxResults: Math.min(maxPerSite, Math.max(5, Math.floor(remaining / 4))),
        hoursOld,
        linkedinFetchDescription: fetchDesc,
      });

      try {
        const res = await runApifyActorAndFetchDataset(actorId, runInput, token, remaining, deps);
        succeededRuns += 1;
        rawCount += res.items.length;
        for (const item of res.items) {
          const norm = normalizeOpenClawRow(item, country);
          if (norm) candidates.push(norm);
        }
      } catch (err) {
        errors.push(`openclawai(${country}): ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (capped) break;
  }

  return {
    candidates,
    rawCount,
    estimatedCostUsd: Math.round(rawCount * 0.005 * 1000) / 1000,
    errors,
    capped,
    succeededRuns,
  };
}

function guessCompanyFromPost(authorCompany: string, headline: string, text: string): string {
  if (authorCompany.trim()) return authorCompany.trim();
  const headlineMatch = /\b(?:at|@)\s+([A-Z][A-Za-z0-9&.,\s-]{1,50}?)(?:\s*[|·•(]|$)/.exec(headline);
  if (headlineMatch?.[1]) return headlineMatch[1].trim();
  const postMatch = /\b(?:join|at)\s+([A-Z][A-Za-z0-9&.\s-]{1,40}?)\s+(?:as|to lead|team)\b/.exec(text.slice(0, 500));
  if (postMatch?.[1]) return postMatch[1].trim();
  return "LinkedIn Hiring Post";
}

export async function collectLinkedInHiringPosts(
  options: { maxPostsTotal?: number; lookbackDays?: number; incrementalStateKey?: string },
  deps?: ApifyCollectorDeps,
): Promise<{ candidates: RawHiringCandidate[]; rawCount: number; estimatedCostUsd: number; errors: string[]; succeededRuns: number }> {
  const token = resolveHiringApifyToken();
  if (!token) throw new Error("APIFY_API_TOKEN is not configured.");

  const actorId = process.env.HIRING_LINKEDIN_POSTS_ACTOR_ID?.trim() || DEFAULT_LINKEDIN_POSTS_ACTOR;
  const maxPostsTotal = Math.max(10, Math.min(250, options.maxPostsTotal ?? 80));
  const lookbackDays = Math.max(1, Math.min(365, options.lookbackDays ?? 4));
  const now = new Date();
  const after = new Date(now.getTime() - lookbackDays * 86_400_000).toISOString().slice(0, 10);
  const before = now.toISOString().slice(0, 10);

  const input = {
    searchQueries: LINKEDIN_HIRING_POST_QUERIES,
    postedAfter: after,
    postedBefore: before,
    sortBy: "date",
    maxPostsPerQuery: 35,
    maxPostsTotal,
    incrementalStateKey: options.incrementalStateKey || HIRING_LINKEDIN_STATE_KEY,
    includeComments: false,
  };

  const candidates: RawHiringCandidate[] = [];
  const errors: string[] = [];
  let rawCount = 0;
  let succeededRuns = 0;

  try {
    const res = await runApifyActorAndFetchDataset(actorId, input, token, maxPostsTotal, deps);
    succeededRuns += 1;
    rawCount = res.items.length;
    for (const raw of res.items) {
      const post = normalizePost(raw, "Hiring Radar");
      if (!post.text.trim()) continue;
      const firstLine = post.text.split("\n")[0]?.slice(0, 160) || "LinkedIn Hiring Post";
      const roleCheck = matchHiringRole(firstLine, post.text, "linkedin_hiring_post");
      if (!roleCheck.matched) continue;
      // Quick hiring intent heuristic before LLM batch verification
      if (!/\b(hiring|looking for|open role|join (?:my|our) team|apply|we need a|seeking a|dm me|reach out|opening for)\b/i.test(post.text)) {
        continue;
      }

      const canonicalUrl = canonicalizeJobUrl(post.postUrl || `https://www.linkedin.com/feed/update/${encodeURIComponent(post.id)}`);
      if (!canonicalUrl) continue;

      const companyName = guessCompanyFromPost(post.authorCompany, post.authorHeadline, post.text);
      candidates.push({
        externalId: post.id,
        sourceId: "linkedin-hiring-posts",
        platform: "linkedin_post",
        signalKind: "linkedin_hiring_post",
        companyName,
        rawTitle: roleCheck.canonicalTitle || firstLine,
        canonicalUrl,
        directApplyUrl: canonicalUrl,
        locationRaw: "",
        countryCode: normalizeCountryCode(post.text, "GLOBAL"),
        workMode: inferWorkMode("", false, post.text),
        salaryMin: null,
        salaryMax: null,
        salaryCurrency: "",
        salaryInterval: "",
        salaryText: "",
        jobType: "",
        experienceRange: "",
        vacancyCount: null,
        bodyText: post.text,
        matchedSearchTerm: post.keyword || "LinkedIn Hiring Post",
        extractedEmails: extractEmailsFromText(post.text),
        postedAt: post.publishedAt && !Number.isNaN(Date.parse(post.publishedAt)) ? new Date(post.publishedAt).toISOString() : null,
        hiringManagerName: post.author,
        hiringManagerHeadline: post.authorHeadline,
        hiringManagerProfileUrl: post.authorProfileUrl,
        hiringManagerAvatarUrl: post.authorAvatarUrl ?? "",
        companyIndustry: "",
        companyEmployeesLabel: "",
        companyRevenueLabel: "",
        companyRating: null,
        companyLogoUrl: "",
        companyDomain: "",
        rawPayload: record(raw),
      });
    }
  } catch (err) {
    errors.push(`LinkedInPosts: ${err instanceof Error ? err.message : String(err)}`);
  }

  return {
    candidates,
    rawCount,
    estimatedCostUsd: Math.round((rawCount * 0.0015 + 0.00005) * 1000) / 1000,
    errors,
    succeededRuns,
  };
}
