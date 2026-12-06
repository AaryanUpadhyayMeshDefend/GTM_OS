import { ssrfSafeFetch, type DnsLookupFn } from "../../lib/rfp-ssrf.js";
import { matchHiringRole } from "../../lib/hiring-taxonomy.js";
import {
  canonicalizeJobUrl,
  extractEmailsFromText,
  inferWorkMode,
  normalizeCountryCode,
  stripHtmlToText,
  type AtsProvider,
  type RawHiringCandidate,
} from "./types.js";

export type WatchedAtsCompany = {
  id: string;
  displayName: string;
  atsProvider: AtsProvider | "";
  atsSlug: string;
  careerUrl: string;
  hqCountry: string;
  domain: string;
};

export type AtsCollectorDeps = {
  fetchFn?: typeof fetch;
  dnsLookup?: DnsLookupFn;
};

async function fetchJsonSafe(
  url: string,
  deps?: AtsCollectorDeps,
): Promise<{ ok: boolean; status: number; data: unknown }> {
  const res = await ssrfSafeFetch(url, {
    timeoutMs: 12_000,
    maxBytes: 4 * 1024 * 1024,
    headers: {
      Accept: "application/json, text/html, */*",
      "User-Agent": "MeshDefend-HiringRadar/1.0 (+https://meshdefend.ai)",
    },
    fetchFn: deps?.fetchFn,
    dnsLookup: deps?.dnsLookup,
  });
  if (!res.ok) return { ok: false, status: res.status, data: null };
  try {
    return { ok: true, status: res.status, data: JSON.parse(res.body.toString("utf8")) };
  } catch {
    return { ok: false, status: res.status, data: null };
  }
}

function asObj(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function filterAndBuildCandidate(input: {
  sourceId: string;
  platform: string;
  externalId: string;
  companyName: string;
  companyDomain: string;
  rawTitle: string;
  canonicalUrl: string;
  locationRaw: string;
  countryHint: string;
  isRemote?: boolean;
  bodyText: string;
  postedAt: string | null;
  salaryText?: string;
  jobType?: string;
  rawPayload: Record<string, unknown>;
}): RawHiringCandidate | null {
  if (!input.rawTitle || !input.canonicalUrl) return null;
  const roleCheck = matchHiringRole(input.rawTitle, input.bodyText, "career_page_job");
  if (!roleCheck.matched) return null;
  const canonicalUrl = canonicalizeJobUrl(input.canonicalUrl);
  if (!canonicalUrl) return null;
  return {
    externalId: input.externalId || canonicalUrl,
    sourceId: input.sourceId,
    platform: input.platform,
    signalKind: "career_page_job",
    companyName: input.companyName,
    rawTitle: input.rawTitle,
    canonicalUrl,
    directApplyUrl: canonicalUrl,
    locationRaw: input.locationRaw,
    countryCode: normalizeCountryCode(input.locationRaw, input.countryHint),
    workMode: inferWorkMode(input.locationRaw, input.isRemote, input.bodyText),
    salaryMin: null,
    salaryMax: null,
    salaryCurrency: "",
    salaryInterval: "",
    salaryText: input.salaryText ?? "",
    jobType: input.jobType ?? "",
    experienceRange: "",
    vacancyCount: null,
    bodyText: input.bodyText,
    matchedSearchTerm: roleCheck.canonicalTitle,
    extractedEmails: extractEmailsFromText(input.bodyText),
    postedAt: input.postedAt,
    hiringManagerName: "",
    hiringManagerHeadline: "",
    hiringManagerProfileUrl: "",
    hiringManagerAvatarUrl: "",
    companyIndustry: "",
    companyEmployeesLabel: "",
    companyRevenueLabel: "",
    companyRating: null,
    companyLogoUrl: "",
    companyDomain: input.companyDomain,
    rawPayload: input.rawPayload,
  };
}

function safeIsoDate(val: unknown): string | null {
  if (val === null || val === undefined || val === "") return null;
  const d = typeof val === "number" ? new Date(val) : new Date(String(val));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export async function collectGreenhouseCompany(
  company: WatchedAtsCompany,
  deps?: AtsCollectorDeps,
): Promise<RawHiringCandidate[]> {
  if (!company.atsSlug) return [];
  const res = await fetchJsonSafe(
    `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(company.atsSlug)}/jobs?content=true`,
    deps,
  );
  if (!res.ok) return [];
  const jobs = Array.isArray(asObj(res.data).jobs) ? (asObj(res.data).jobs as unknown[]) : [];
  const out: RawHiringCandidate[] = [];
  for (const raw of jobs) {
    const job = asObj(raw);
    const title = str(job.title);
    const url = str(job.absolute_url);
    const loc = str(asObj(job.location).name);
    const body = stripHtmlToText(str(job.content));
    const updatedAt = str(job.updated_at) || str(job.first_published);
    const cand = filterAndBuildCandidate({
      sourceId: "free-greenhouse",
      platform: "greenhouse",
      externalId: String(job.id ?? url),
      companyName: company.displayName,
      companyDomain: company.domain,
      rawTitle: title,
      canonicalUrl: url,
      locationRaw: loc,
      countryHint: company.hqCountry,
      bodyText: body,
      postedAt: safeIsoDate(updatedAt),
      rawPayload: job,
    });
    if (cand) out.push(cand);
  }
  return out;
}

export async function collectLeverCompany(
  company: WatchedAtsCompany,
  deps?: AtsCollectorDeps,
): Promise<RawHiringCandidate[]> {
  if (!company.atsSlug) return [];
  let res = await fetchJsonSafe(`https://api.lever.co/v0/postings/${encodeURIComponent(company.atsSlug)}?mode=json`, deps);
  if (!res.ok && res.status === 404) {
    res = await fetchJsonSafe(`https://api.eu.lever.co/v0/postings/${encodeURIComponent(company.atsSlug)}?mode=json`, deps);
  }
  if (!res.ok || !Array.isArray(res.data)) return [];
  const out: RawHiringCandidate[] = [];
  for (const raw of res.data) {
    const job = asObj(raw);
    const cats = asObj(job.categories);
    const title = str(job.text);
    const url = str(job.hostedUrl) || str(job.applyUrl);
    const loc = str(cats.location);
    const body = stripHtmlToText(str(job.descriptionPlain) || str(job.description));
    const createdMs = typeof job.createdAt === "number" ? safeIsoDate(job.createdAt) : null;
    const cand = filterAndBuildCandidate({
      sourceId: "free-lever",
      platform: "lever",
      externalId: str(job.id) || url,
      companyName: company.displayName,
      companyDomain: company.domain,
      rawTitle: title,
      canonicalUrl: url,
      locationRaw: loc,
      countryHint: company.hqCountry,
      bodyText: body,
      postedAt: createdMs,
      jobType: str(cats.commitment),
      rawPayload: job,
    });
    if (cand) out.push(cand);
  }
  return out;
}

export async function collectAshbyCompany(
  company: WatchedAtsCompany,
  deps?: AtsCollectorDeps,
): Promise<RawHiringCandidate[]> {
  if (!company.atsSlug) return [];
  const res = await fetchJsonSafe(
    `https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(company.atsSlug)}?includeCompensation=true`,
    deps,
  );
  if (!res.ok) return [];
  const jobs = Array.isArray(asObj(res.data).jobs) ? (asObj(res.data).jobs as unknown[]) : [];
  const out: RawHiringCandidate[] = [];
  for (const raw of jobs) {
    const job = asObj(raw);
    const title = str(job.title);
    const url = str(job.jobUrl) || str(job.applyUrl);
    const loc = str(job.location);
    const body = stripHtmlToText(str(job.descriptionPlain) || str(job.descriptionHtml));
    const published = str(job.publishedAt);
    const comp = asObj(job.compensation);
    const cand = filterAndBuildCandidate({
      sourceId: "free-ashby",
      platform: "ashby",
      externalId: str(job.id) || url,
      companyName: company.displayName,
      companyDomain: company.domain,
      rawTitle: title,
      canonicalUrl: url,
      locationRaw: loc,
      countryHint: company.hqCountry,
      isRemote: job.isRemote === true,
      bodyText: body,
      postedAt: safeIsoDate(published),
      salaryText: str(comp.compensationTierSummary),
      jobType: str(job.employmentType),
      rawPayload: job,
    });
    if (cand) out.push(cand);
  }
  return out;
}

export async function collectSmartRecruitersCompany(
  company: WatchedAtsCompany,
  deps?: AtsCollectorDeps,
): Promise<RawHiringCandidate[]> {
  if (!company.atsSlug) return [];
  const res = await fetchJsonSafe(
    `https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(company.atsSlug)}/postings?limit=100`,
    deps,
  );
  if (!res.ok) return [];
  const content = Array.isArray(asObj(res.data).content) ? (asObj(res.data).content as unknown[]) : [];
  const out: RawHiringCandidate[] = [];
  for (const raw of content) {
    const job = asObj(raw);
    const locObj = asObj(job.location);
    const loc = [str(locObj.city), str(locObj.region), str(locObj.country)].filter(Boolean).join(", ");
    const id = str(job.id);
    const refUrl = `https://jobs.smartrecruiters.com/${encodeURIComponent(company.atsSlug)}/${encodeURIComponent(id)}`;
    const released = str(job.releasedDate);
    const cand = filterAndBuildCandidate({
      sourceId: "free-smartrecruiters",
      platform: "smartrecruiters",
      externalId: id || refUrl,
      companyName: company.displayName,
      companyDomain: company.domain,
      rawTitle: str(job.name),
      canonicalUrl: refUrl,
      locationRaw: loc,
      countryHint: str(locObj.country) || company.hqCountry,
      isRemote: locObj.remote === true,
      bodyText: [str(asObj(job.department).label), str(asObj(job.experienceLevel).label)].filter(Boolean).join(" · "),
      postedAt: safeIsoDate(released),
      jobType: str(asObj(job.typeOfEmployment).label),
      rawPayload: job,
    });
    if (cand) out.push(cand);
  }
  return out;
}

export async function collectWorkableCompany(
  company: WatchedAtsCompany,
  deps?: AtsCollectorDeps,
): Promise<RawHiringCandidate[]> {
  if (!company.atsSlug) return [];
  const res = await fetchJsonSafe(
    `https://apply.workable.com/api/v1/widget/accounts/${encodeURIComponent(company.atsSlug)}?details=true`,
    deps,
  );
  if (!res.ok) return [];
  const jobs = Array.isArray(asObj(res.data).jobs) ? (asObj(res.data).jobs as unknown[]) : [];
  const out: RawHiringCandidate[] = [];
  for (const raw of jobs) {
    const job = asObj(raw);
    const locObj = asObj(job.location);
    const loc = [str(locObj.city), str(locObj.country)].filter(Boolean).join(", ") || str(job.city);
    const url = str(job.url);
    const body = stripHtmlToText(str(job.description));
    const published = str(job.published_on);
    const cand = filterAndBuildCandidate({
      sourceId: "free-workable",
      platform: "workable",
      externalId: str(job.shortcode) || url,
      companyName: company.displayName,
      companyDomain: company.domain,
      rawTitle: str(job.title),
      canonicalUrl: url,
      locationRaw: loc,
      countryHint: str(locObj.country_code) || company.hqCountry,
      isRemote: job.telecommuting === true,
      bodyText: body,
      postedAt: safeIsoDate(published),
      jobType: str(job.employment_type),
      rawPayload: job,
    });
    if (cand) out.push(cand);
  }
  return out;
}

export async function collectCareerJsonLdPage(
  company: WatchedAtsCompany,
  deps?: AtsCollectorDeps,
): Promise<RawHiringCandidate[]> {
  if (!company.careerUrl) return [];
  const res = await ssrfSafeFetch(company.careerUrl, {
    timeoutMs: 12_000,
    maxBytes: 3 * 1024 * 1024,
    headers: {
      Accept: "text/html, application/xhtml+xml",
      "User-Agent": "MeshDefend-HiringRadar/1.0 (+https://meshdefend.ai)",
    },
    fetchFn: deps?.fetchFn,
    dnsLookup: deps?.dnsLookup,
  });
  if (!res.ok) return [];
  const html = res.body.toString("utf8");
  const scripts = [...html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  const out: RawHiringCandidate[] = [];

  const flattenNodes = (node: unknown): Record<string, unknown>[] => {
    if (Array.isArray(node)) return node.flatMap(flattenNodes);
    const obj = asObj(node);
    if (Array.isArray(obj["@graph"])) return flattenNodes(obj["@graph"]);
    return Object.keys(obj).length ? [obj] : [];
  };

  for (const m of scripts) {
    try {
      const parsed = JSON.parse(m[1].trim());
      for (const node of flattenNodes(parsed)) {
        const typeVal = node["@type"];
        const isJob =
          typeVal === "JobPosting" ||
          (Array.isArray(typeVal) && typeVal.includes("JobPosting"));
        if (!isJob) continue;
        const title = str(node.title);
        const url = str(node.url) || company.careerUrl;
        const body = stripHtmlToText(str(node.description));
        const orgName = str(asObj(node.hiringOrganization).name) || company.displayName;
        const jobLoc = asObj(Array.isArray(node.jobLocation) ? node.jobLocation[0] : node.jobLocation);
        const addr = asObj(jobLoc.address);
        const loc = [str(addr.addressLocality), str(addr.addressRegion), str(addr.addressCountry)].filter(Boolean).join(", ");
        const datePosted = str(node.datePosted);
        const cand = filterAndBuildCandidate({
          sourceId: "free-career-jsonld",
          platform: "career_site",
          externalId: str(asObj(node.identifier).value) || `${url}#${title}`,
          companyName: orgName,
          companyDomain: company.domain,
          rawTitle: title,
          canonicalUrl: url,
          locationRaw: loc,
          countryHint: str(addr.addressCountry) || company.hqCountry,
          isRemote: str(node.jobLocationType).toUpperCase().includes("TELECOMMUTE"),
          bodyText: body,
          postedAt: safeIsoDate(datePosted),
          jobType: str(node.employmentType),
          rawPayload: node,
        });
        if (cand) out.push(cand);
      }
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  }
  return out;
}

export async function collectWatchedCompanyAts(
  companies: WatchedAtsCompany[],
  deps?: AtsCollectorDeps,
): Promise<{ candidates: RawHiringCandidate[]; errors: string[] }> {
  const candidates: RawHiringCandidate[] = [];
  const errors: string[] = [];
  const queue = companies.slice(0, 60);

  const runOne = async (company: WatchedAtsCompany) => {
    try {
      switch (company.atsProvider) {
        case "greenhouse":
          return await collectGreenhouseCompany(company, deps);
        case "lever":
          return await collectLeverCompany(company, deps);
        case "ashby":
          return await collectAshbyCompany(company, deps);
        case "smartrecruiters":
          return await collectSmartRecruitersCompany(company, deps);
        case "workable":
          return await collectWorkableCompany(company, deps);
        default:
          return company.careerUrl ? await collectCareerJsonLdPage(company, deps) : [];
      }
    } catch (err) {
      errors.push(`${company.displayName} (${company.atsProvider || "career"}): ${err instanceof Error ? err.message : String(err)}`);
      return [];
    }
  };

  for (let i = 0; i < queue.length; i += 3) {
    const batch = queue.slice(i, i + 3);
    const settled = await Promise.all(batch.map(runOne));
    for (const items of settled) candidates.push(...items);
  }
  return { candidates, errors };
}
