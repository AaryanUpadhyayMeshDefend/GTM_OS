import { setTimeout as delay } from "node:timers/promises";
import {
  canonicalizeIncidentUrl,
  hashIncidentUrl,
  inferAttackTypeFromText,
  inferCountryFromText,
  mapCisaKevToIncident,
  mapHibpBreachToIncident,
  mapRansomwareLiveToIncident,
  normalizeTitleForDedupe,
  normalizeUtcDate,
  normalizeVictimName,
  slugifyGroupKey,
  stripHtmlToSnippet,
  toIsoDateOnly,
  type NormalizedEnrichedCandidate,
} from "../lib/incident-utils.js";
import { ssrfSafeHttpsResponse } from "../lib/rfp-ssrf.js";
import { validatePublicHttpsUrl } from "./blog-crawler.js";
import type { SourceSeedSpec } from "./incident-sources-seed.js";

export type SourceCollectRecord = {
  id: string;
  name: string;
  source_type: SourceSeedSpec["source_type"];
  url: string;
  layer: number;
  tier: number;
  country_focus: string;
  lang: string;
  etag: string | null;
  last_modified: string | null;
  requires_attribution: string | null;
};

export type CollectedRawCandidate = {
  canonical_url: string;
  url_hash: string;
  title: string;
  normalized_title: string;
  snippet: string;
  published_at_utc: Date;
  fetched_at: Date;
  lang: string;
  raw_meta: Record<string, unknown>;
  structured_candidate?: NormalizedEnrichedCandidate;
};

export type CollectSourceOutcome = {
  notModified: boolean;
  etag?: string | null;
  lastModified?: string | null;
  items: CollectedRawCandidate[];
  skippedReason?: string;
};

export type CollectSourceOptions = {
  daysBack?: number;
  backfill?: boolean;
};

const DEFAULT_UA =
  "Mozilla/5.0 (compatible; MeshDefend-CyberIntelBot/1.0; +https://meshdefend.io)";
const SEC_COMPLIANT_UA = "MeshDefend-GTM-Research/1.0 security-ops@meshdefend.io";

function unwrapTagContent(block: string, tagName: string): string {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, "i");
  const m = re.exec(block);
  if (!m) return "";
  return m[1].replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/, "$1").trim();
}

function extractAtomLink(entry: string): string {
  const alt = /<link[^>]+rel=["']alternate["'][^>]+href=["']([^"']+)["']/i.exec(entry);
  if (alt?.[1]) return alt[1].trim();
  const anyHref = /<link[^>]+href=["']([^"']+)["']/i.exec(entry);
  if (anyHref?.[1]) return anyHref[1].trim();
  return unwrapTagContent(entry, "link");
}

function parseXmlFeedItems(
  xml: string,
  lang: string,
  fetchedAt: Date,
  maxItems = 80,
): CollectedRawCandidate[] {
  const items: CollectedRawCandidate[] = [];
  const itemMatches = xml.match(/<(?:item|entry)(?:\s[^>]*)?>[\s\S]*?<\/(?:item|entry)>/gi) ?? [];

  for (const block of itemMatches.slice(0, 200)) {
    const rawTitle = stripHtmlToSnippet(unwrapTagContent(block, "title"), 240);
    const rawLink = block.trim().toLowerCase().startsWith("<entry")
      ? extractAtomLink(block)
      : unwrapTagContent(block, "link") || extractAtomLink(block);

    if (!rawTitle || !rawLink) continue;
    try {
      validatePublicHttpsUrl(rawLink);
    } catch {
      continue;
    }

    const rawDesc =
      unwrapTagContent(block, "description") ||
      unwrapTagContent(block, "summary") ||
      unwrapTagContent(block, "content:encoded") ||
      unwrapTagContent(block, "content");
    const rawDate =
      unwrapTagContent(block, "pubDate") ||
      unwrapTagContent(block, "published") ||
      unwrapTagContent(block, "updated") ||
      unwrapTagContent(block, "dc:date");

    const canonical = canonicalizeIncidentUrl(rawLink);
    items.push({
      canonical_url: canonical,
      url_hash: hashIncidentUrl(canonical),
      title: rawTitle,
      normalized_title: normalizeTitleForDedupe(rawTitle),
      snippet: stripHtmlToSnippet(rawDesc, 480),
      published_at_utc: normalizeUtcDate(rawDate, fetchedAt),
      fetched_at: fetchedAt,
      lang,
      raw_meta: {},
    });
  }

  return items
    .sort((a, b) => b.published_at_utc.getTime() - a.published_at_utc.getTime())
    .slice(0, maxItems);
}

async function fetchWithTimeout(
  url: string,
  opts?: { headers?: Record<string, string>; timeoutMs?: number },
): Promise<Response> {
  const { response } = await ssrfSafeHttpsResponse(url, {
    headers: {
      "User-Agent": DEFAULT_UA,
      Accept: "application/rss+xml, application/atom+xml, application/xml, application/json, text/xml, text/html, */*",
      ...(opts?.headers ?? {}),
    },
    timeoutMs: opts?.timeoutMs ?? 15_000,
  });
  return response;
}

function buildItemFromStructured(
  canonicalUrl: string,
  title: string,
  snippet: string,
  published: Date,
  fetchedAt: Date,
  lang: string,
  candidate: NormalizedEnrichedCandidate,
  extraMeta?: Record<string, unknown>,
): CollectedRawCandidate {
  const canonical = canonicalizeIncidentUrl(canonicalUrl);
  return {
    canonical_url: canonical,
    url_hash: hashIncidentUrl(canonical),
    title: title.slice(0, 260),
    normalized_title: normalizeTitleForDedupe(title),
    snippet: stripHtmlToSnippet(snippet, 480),
    published_at_utc: published,
    fetched_at: fetchedAt,
    lang,
    raw_meta: { structured: true, ...(extraMeta ?? {}) },
    structured_candidate: candidate,
  };
}

async function readJsonSafe(res: Response, sourceLabel: string): Promise<any> {
  const txt = await res.text();
  const trimmed = txt.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) {
    throw new Error(`Non-JSON response from ${sourceLabel}`);
  }
  const parsed = JSON.parse(trimmed);
  if (parsed && !Array.isArray(parsed) && typeof parsed.error === "string") {
    throw new Error(`${sourceLabel}: ${parsed.error}`);
  }
  return parsed;
}

async function collectGoogleNewsSlices(
  baseUrl: string,
  lang: string,
  fetchedAt: Date,
  daysBack: number,
): Promise<CollectedRawCandidate[]> {
  const byHash = new Map<string, CollectedRawCandidate>();
  const sliceDays = 15;
  const totalSlices = Math.ceil(daysBack / sliceDays);

  for (let i = 0; i < totalSlices; i++) {
    const sliceEnd = new Date(fetchedAt.getTime() - i * sliceDays * 86400_000);
    const sliceStart = new Date(fetchedAt.getTime() - Math.min(daysBack, (i + 1) * sliceDays) * 86400_000);
    const afterStr = sliceStart.toISOString().slice(0, 10);
    const beforeStr = new Date(sliceEnd.getTime() + 86400_000).toISOString().slice(0, 10);

    try {
      const parsed = new URL(baseUrl);
      const rawQ = parsed.searchParams.get("q") || "";
      const strippedQ = rawQ.replace(/\bwhen:\d+[dhmy]\b/gi, "").replace(/\s+/g, " ").trim();
      parsed.searchParams.set("q", `${strippedQ} after:${afterStr} before:${beforeStr}`);
      const sliceUrl = parsed.toString();

      const res = await fetchWithTimeout(sliceUrl, { timeoutMs: 18_000 });
      if (res.ok) {
        const xml = await res.text();
        if (/<(?:rss|feed|rdf:RDF)/i.test(xml)) {
          for (const item of parseXmlFeedItems(xml, lang, fetchedAt, 120)) {
            if (!byHash.has(item.url_hash)) {
              byHash.set(item.url_hash, item);
            }
          }
        }
      }
    } catch {}

    if (i + 1 < totalSlices) {
      await delay(300);
    }
  }

  return [...byHash.values()].sort(
    (a, b) => b.published_at_utc.getTime() - a.published_at_utc.getTime(),
  );
}

async function collectWordpressPaginatedRss(
  baseUrl: string,
  lang: string,
  fetchedAt: Date,
  daysBack: number,
  initialItems: CollectedRawCandidate[],
): Promise<CollectedRawCandidate[]> {
  const byHash = new Map<string, CollectedRawCandidate>();
  for (const it of initialItems) byHash.set(it.url_hash, it);

  // Only attempt WP RSS pagination (?paged=N) for compact RSS feeds without explicit paged=
  if (
    initialItems.length === 0 ||
    initialItems.length > 25 ||
    baseUrl.includes("paged=") ||
    baseUrl.includes("news.google.com")
  ) {
    return initialItems;
  }

  const cutoffMs = fetchedAt.getTime() - daysBack * 86400_000;
  const oldestInit = Math.min(...initialItems.map((it) => it.published_at_utc.getTime()));
  if (oldestInit < cutoffMs) return initialItems;

  for (let page = 2; page <= 6; page++) {
    try {
      const sep = baseUrl.includes("?") ? "&" : "?";
      const pageUrl = `${baseUrl}${sep}paged=${page}`;
      const res = await fetchWithTimeout(pageUrl, { timeoutMs: 12_000 });
      if (!res.ok) break;
      const xml = await res.text();
      if (!/<(?:rss|feed|rdf:RDF)/i.test(xml)) break;
      const pageItems = parseXmlFeedItems(xml, lang, fetchedAt, 50);
      let added = 0;
      let pageOldest = Number.POSITIVE_INFINITY;
      for (const it of pageItems) {
        if (it.published_at_utc.getTime() < pageOldest) {
          pageOldest = it.published_at_utc.getTime();
        }
        if (!byHash.has(it.url_hash)) {
          byHash.set(it.url_hash, it);
          added += 1;
        }
      }
      // Feed ignored ?paged=N or reached end / outside 180d window
      if (added < 2 || pageOldest < cutoffMs) break;
      await delay(250);
    } catch {
      break;
    }
  }

  return [...byHash.values()].sort(
    (a, b) => b.published_at_utc.getTime() - a.published_at_utc.getTime(),
  );
}

/** Executes the isolated Stage 1 + Stage 2 collector for one source row. */
export async function collectFromSource(
  source: SourceCollectRecord,
  opts?: CollectSourceOptions,
): Promise<CollectSourceOutcome> {
  const fetchedAt = new Date();
  const daysBack = Math.min(Math.max(opts?.daysBack ?? 35, 1), 365);
  const isBackfill = Boolean(opts?.backfill || daysBack > 45);
  const maxAgeMs = daysBack * 24 * 3600_000;
  const cutoffIsoDate = new Date(fetchedAt.getTime() - maxAgeMs).toISOString().slice(0, 10);

  const baseHeaders: Record<string, string> = {};
  if (!isBackfill) {
    if (source.etag) baseHeaders["If-None-Match"] = source.etag;
    if (source.last_modified) baseHeaders["If-Modified-Since"] = source.last_modified;
  }

  switch (source.source_type) {
    case "rss":
    case "atom":
    case "rss_query": {
      if (
        isBackfill &&
        source.source_type === "rss_query" &&
        source.url.includes("news.google.com/rss/search")
      ) {
        const sliced = await collectGoogleNewsSlices(source.url, source.lang, fetchedAt, daysBack);
        return { notModified: false, items: sliced };
      }

      const res = await fetchWithTimeout(source.url, { headers: baseHeaders });
      if (res.status === 304) {
        return { notModified: true, etag: source.etag, lastModified: source.last_modified, items: [] };
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} fetching XML feed`);
      }
      const xml = await res.text();
      if (!/<(?:rss|feed|rdf:RDF)/i.test(xml)) {
        throw new Error("Response was not valid RSS/Atom XML");
      }
      let items = parseXmlFeedItems(xml, source.lang, fetchedAt, isBackfill ? 200 : 80);
      if (isBackfill && source.source_type === "rss") {
        items = await collectWordpressPaginatedRss(source.url, source.lang, fetchedAt, daysBack, items);
      }
      return {
        notModified: false,
        etag: res.headers.get("etag") ?? source.etag,
        lastModified: res.headers.get("last-modified") ?? source.last_modified,
        items,
      };
    }

    case "json_cisa_kev": {
      const res = await fetchWithTimeout(source.url, { headers: baseHeaders });
      if (res.status === 304) return { notModified: true, items: [] };
      if (!res.ok) throw new Error(`HTTP ${res.status} from CISA KEV`);
      const data = (await readJsonSafe(res, "CISA KEV")) as { vulnerabilities?: any[] };
      // Sort newest dateAdded descending (CISA JSON does NOT end with the newest items)
      const sorted = [...(data.vulnerabilities ?? [])].sort(
        (a, b) => (Date.parse(String(b?.dateAdded || "")) || 0) - (Date.parse(String(a?.dateAdded || "")) || 0),
      );
      const filtered = isBackfill
        ? sorted.filter((v) => String(v?.dateAdded || "") >= cutoffIsoDate).slice(0, 600)
        : sorted.slice(0, 35);
      return {
        notModified: false,
        etag: res.headers.get("etag"),
        lastModified: res.headers.get("last-modified"),
        items: filtered.map((v) => {
          const mapped = mapCisaKevToIncident(v);
          const url = `https://nvd.nist.gov/vuln/detail/${encodeURIComponent(String(v.cveID || ""))}`;
          return buildItemFromStructured(
            url,
            mapped.title,
            mapped.summary,
            normalizeUtcDate(v.dateAdded, fetchedAt),
            fetchedAt,
            "en",
            mapped,
            { cveID: v.cveID },
          );
        }),
      };
    }

    case "json_nvd": {
      const end = new Date();
      const start = new Date(end.getTime() - Math.min(daysBack, 115) * 24 * 3600_000);
      const effectiveStart = isBackfill ? start : new Date(end.getTime() - 24 * 3600_000);
      const url = `${source.url}?pubStartDate=${effectiveStart.toISOString()}&pubEndDate=${end.toISOString()}&resultsPerPage=${isBackfill ? 80 : 25}`;
      const headers: Record<string, string> = {};
      if (process.env.NVD_API_KEY) headers.apiKey = process.env.NVD_API_KEY;
      const res = await fetchWithTimeout(url, { headers, timeoutMs: 25_000 });
      if (!res.ok) throw new Error(`HTTP ${res.status} from NVD 2.0 API`);
      const json = (await readJsonSafe(res, "NVD 2.0 API")) as { vulnerabilities?: Array<{ cve?: any }> };
      const items: CollectedRawCandidate[] = [];
      for (const row of json.vulnerabilities ?? []) {
        const cve = row.cve;
        if (!cve?.id) continue;
        const metricScore =
          cve.metrics?.cvssMetricV31?.[0]?.cvssData?.baseScore ??
          cve.metrics?.cvssMetricV40?.[0]?.cvssData?.baseScore ??
          0;
        if (metricScore < 7.0) continue; // Keep high/critical CVEs only to avoid low-noise floods
        const desc = (cve.descriptions ?? []).find((d: any) => d.lang === "en")?.value || "";
        const severity = metricScore >= 9.0 ? "critical" : "high";
        const pub = normalizeUtcDate(cve.published, fetchedAt);
        const day = toIsoDateOnly(pub) || toIsoDateOnly(fetchedAt)!;
        const mapped: NormalizedEnrichedCandidate = {
          is_incident: true,
          kind: "vulnerability",
          type: "vulnerability",
          victim: "Multi-Vendor CVE",
          victim_normalized: "nvd-cve",
          title: `${cve.id} (CVSS ${metricScore})`,
          country: "GLOBAL",
          sector: "Technology",
          severity,
          incident_date: day,
          reported_date: day,
          summary: stripHtmlToSnippet(desc, 220),
          group_key: slugifyGroupKey(`nvd-${cve.id}`),
          confidence: 0.96,
        };
        items.push(
          buildItemFromStructured(
            `https://nvd.nist.gov/vuln/detail/${encodeURIComponent(cve.id)}`,
            mapped.title,
            mapped.summary,
            pub,
            fetchedAt,
            "en",
            mapped,
            { cvss: metricScore },
          ),
        );
      }
      return { notModified: false, items };
    }

    case "json_ransomware_live": {
      const proKey = process.env.RANSOMWARE_LIVE_API_KEY;
      let targetUrl = source.url;
      const headers: Record<string, string> = {};
      if (proKey) {
        headers["X-API-KEY"] = proKey;
        if (source.country_focus === "IN") targetUrl = "https://api-pro.ransomware.live/victims/?country=IN";
        else if (source.country_focus === "US") targetUrl = "https://api-pro.ransomware.live/victims/?country=US";
        else targetUrl = "https://api-pro.ransomware.live/victims/recent";
      } else if (isBackfill && source.country_focus === "GLOBAL") {
        // Use official full archive during 180d backfill when Pro API isn't configured
        targetUrl = "https://data.ransomware.live/victims.json";
      }

      let payload: any;
      try {
        const res = await fetchWithTimeout(targetUrl, {
          headers,
          timeoutMs: targetUrl.includes("data.ransomware.live") ? 90_000 : 30_000,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status} from ransomware.live`);
        payload = await readJsonSafe(res, "ransomware.live");
      } catch (err) {
        if (targetUrl !== source.url) {
          const fallbackRes = await fetchWithTimeout(source.url, { headers, timeoutMs: 30_000 });
          if (!fallbackRes.ok) throw new Error(`HTTP ${fallbackRes.status} from ransomware.live`);
          payload = await readJsonSafe(fallbackRes, "ransomware.live");
        } else {
          throw err;
        }
      }

      const arr: any[] = Array.isArray(payload) ? payload : Array.isArray(payload?.victims) ? payload.victims : [];
      const sorted = [...arr].sort(
        (a, b) =>
          (Date.parse(String(b?.discovered || b?.published || "")) || 0) -
          (Date.parse(String(a?.discovered || a?.published || "")) || 0),
      );
      const limit = isBackfill ? 15_000 : 100;
      const items: CollectedRawCandidate[] = [];
      for (const entry of sorted.slice(0, limit)) {
        const pubDate = normalizeUtcDate(entry.discovered || entry.published, fetchedAt);
        if (fetchedAt.getTime() - pubDate.getTime() > maxAgeMs) continue;
        const mapped = mapRansomwareLiveToIncident(entry);
        if (source.country_focus !== "GLOBAL" && mapped.country === "UNKNOWN") {
          mapped.country = source.country_focus;
          if (mapped.country === "IN" || mapped.country === "US") {
            mapped.is_material = true;
            mapped.severity = "high";
          }
        }
        const slugUrl =
          typeof entry.post_url === "string" && entry.post_url.startsWith("https://")
            ? entry.post_url
            : `https://www.ransomware.live/id/${encodeURIComponent(
                slugifyGroupKey(`${entry.group_name || entry.group || "g"}-${mapped.victim}`),
              )}`;
        items.push(
          buildItemFromStructured(
            slugUrl,
            mapped.title,
            mapped.summary,
            pubDate,
            fetchedAt,
            "en",
            mapped,
            { attribution: "ransomware.live" },
          ),
        );
      }
      return { notModified: false, items };
    }

    case "json_ransomlook":
    case "json_ransomwatch": {
      const targetUrl =
        source.source_type === "json_ransomlook" && isBackfill
          ? `https://www.ransomlook.io/api/last/${Math.min(daysBack, 365)}`
          : source.url;
      const res = await fetchWithTimeout(targetUrl, { timeoutMs: isBackfill ? 45_000 : 20_000 });
      if (!res.ok) throw new Error(`HTTP ${res.status} from ${source.name}`);
      const payload = (await readJsonSafe(res, source.name)) as any;
      const arr: any[] = Array.isArray(payload) ? payload : [];
      const sorted = [...arr].sort(
        (a, b) => (Date.parse(String(b?.discovered || "")) || 0) - (Date.parse(String(a?.discovered || "")) || 0),
      );
      const limit = isBackfill ? 15_000 : 60;
      const items: CollectedRawCandidate[] = [];
      for (const entry of sorted.slice(0, limit)) {
        const pubDate = normalizeUtcDate(entry.discovered, fetchedAt);
        if (fetchedAt.getTime() - pubDate.getTime() > maxAgeMs) continue;
        const mapped = mapRansomwareLiveToIncident({
          victim: entry.post_title || entry.victim,
          group: entry.group_name || entry.group,
          discovered: entry.discovered,
          country: inferCountryFromText(`${entry.post_title || ""} ${entry.description || ""}`, "Unknown"),
        });
        const idSlug = slugifyGroupKey(`${mapped.group_key}-${entry.discovered || ""}`);
        const fallbackUrl =
          source.source_type === "json_ransomlook"
            ? `https://www.ransomlook.io/group/${encodeURIComponent(String(entry.group_name || "unknown"))}?victim=${encodeURIComponent(idSlug)}`
            : `https://ransomwatch.telemetry.ltd/?victim=${encodeURIComponent(idSlug)}`;
        items.push(
          buildItemFromStructured(
            fallbackUrl,
            mapped.title,
            mapped.summary,
            pubDate,
            fetchedAt,
            "en",
            mapped,
          ),
        );
      }
      return { notModified: false, items };
    }

    case "json_hibp": {
      const res = await fetchWithTimeout(source.url, { timeoutMs: 25_000 });
      if (!res.ok) throw new Error(`HTTP ${res.status} from Have I Been Pwned`);
      const arr = (await readJsonSafe(res, "Have I Been Pwned")) as any[];
      const recentCutoff = Date.now() - maxAgeMs;
      const recent = (Array.isArray(arr) ? arr : [])
        .filter((b) => {
          const addedMs = Date.parse(String(b.AddedDate || ""));
          return !Number.isNaN(addedMs) && addedMs >= recentCutoff;
        })
        .sort((a, b) => Date.parse(String(b.AddedDate || "")) - Date.parse(String(a.AddedDate || "")))
        .slice(0, isBackfill ? 500 : 40);
      return {
        notModified: false,
        items: recent.map((b) => {
          const mapped = mapHibpBreachToIncident(b);
          const url = `https://haveibeenpwned.com/api/v3/breach/${encodeURIComponent(String(b.Name || mapped.victim_normalized))}`;
          return buildItemFromStructured(
            url,
            mapped.title,
            mapped.summary,
            normalizeUtcDate(b.AddedDate || b.BreachDate, fetchedAt),
            fetchedAt,
            "en",
            mapped,
            { attribution: "Have I Been Pwned (CC BY 4.0)" },
          );
        }),
      };
    }

    case "sec_edgar": {
      const endDt = fetchedAt.toISOString().slice(0, 10);
      const startDt = new Date(fetchedAt.getTime() - maxAgeMs).toISOString().slice(0, 10);
      const sep = source.url.includes("?") ? "&" : "?";
      const allHits: Array<{ _id?: string; _source?: any }> = [];
      const maxPages = isBackfill ? 5 : 1;

      for (let page = 0; page < maxPages; page++) {
        const fromOffset = page * 100;
        const baseWindowUrl = source.url.includes("startdt=")
          ? source.url
          : `${source.url}${sep}dateRange=custom&startdt=${startDt}&enddt=${endDt}`;
        const pageUrl = `${baseWindowUrl}&from=${fromOffset}`;
        const res = await fetchWithTimeout(pageUrl, {
          headers: { "User-Agent": SEC_COMPLIANT_UA, Accept: "application/json" },
        });
        if (!res.ok) {
          if (page === 0) throw new Error(`HTTP ${res.status} from SEC EDGAR`);
          break;
        }
        const data = (await readJsonSafe(res, "SEC EDGAR")) as {
          hits?: { total?: { value?: number }; hits?: Array<{ _id?: string; _source?: any }> };
        };
        const pageHits = data.hits?.hits ?? [];
        allHits.push(...pageHits);
        const total = Number(data.hits?.total?.value ?? pageHits.length);
        if (pageHits.length === 0 || allHits.length >= total) break;
        await delay(250);
      }

      const hits = [...allHits].sort(
        (a, b) => (Date.parse(String(b?._source?.file_date || "")) || 0) - (Date.parse(String(a?._source?.file_date || "")) || 0),
      );
      const items: CollectedRawCandidate[] = [];
      for (const h of hits.slice(0, isBackfill ? 500 : 35)) {
        const src = h._source ?? {};
        const company =
          (Array.isArray(src.display_names) ? src.display_names[0] : src.entity) || "US Public Company";
        const fileDate = toIsoDateOnly(src.file_date) || toIsoDateOnly(fetchedAt)!;
        const accession = String(src.adsh || h._id || "").replace(/-/g, "");
        const cik = String((Array.isArray(src.ciks) ? src.ciks[0] : "") || "").replace(/^0+/, "");
        const filingUrl =
          cik && accession
            ? `https://www.sec.gov/Archives/edgar/data/${cik}/${accession}/${String(src.adsh || "")}-index.htm`
            : `https://www.sec.gov/edgar/search/#/q=%2522Item%25201.05%2522`;
        const cleanCompany = String(company).replace(/\s*\(CIK.*?\)\s*/gi, "").replace(/\s+/g, " ").trim();
        const mapped: NormalizedEnrichedCandidate = {
          is_incident: true,
          kind: "incident",
          type: inferAttackTypeFromText(String(src.file_description || "")),
          victim: cleanCompany,
          victim_normalized: normalizeVictimName(cleanCompany),
          title: `SEC Form 8-K Item 1.05 Cyber Disclosure: ${cleanCompany}`,
          country: "US",
          sector: "US Public Listed Enterprise",
          severity: "high",
          incident_date: fileDate,
          reported_date: fileDate,
          summary: `${cleanCompany} filed mandatory SEC Form 8-K Item 1.05 material cybersecurity incident disclosure on ${fileDate}.`,
          group_key: slugifyGroupKey(`sec-8k-${normalizeVictimName(cleanCompany)}-${fileDate}`),
          confidence: 0.99,
        };
        items.push(
          buildItemFromStructured(
            filingUrl,
            mapped.title,
            mapped.summary,
            normalizeUtcDate(src.file_date, fetchedAt),
            fetchedAt,
            "en",
            mapped,
          ),
        );
      }
      return { notModified: false, items };
    }

    case "html_cert_in": {
      const res = await fetchWithTimeout(source.url, { timeoutMs: 20_000 });
      if (!res.ok) throw new Error(`HTTP ${res.status} from CERT-In`);
      let combinedHtml = await res.text();
      const year = fetchedAt.getUTCFullYear();
      const extraPages = [
        `https://www.cert-in.org.in/s2cMainServlet?pageid=PUBADVLIST02&year=${year}`,
        ...(isBackfill ? [`https://www.cert-in.org.in/s2cMainServlet?pageid=VLNLIST02&year=${year}`] : []),
      ];
      if (isBackfill && fetchedAt.getUTCMonth() < 6) {
        extraPages.push(
          `https://www.cert-in.org.in/s2cMainServlet?pageid=PUBADVLIST02&year=${year - 1}`,
          `https://www.cert-in.org.in/s2cMainServlet?pageid=VLNLIST02&year=${year - 1}`,
        );
      }
      for (const extraUrl of extraPages) {
        const extraRes = await fetchWithTimeout(extraUrl, { timeoutMs: 15_000 }).catch(() => null);
        if (extraRes?.ok) {
          combinedHtml += "\n" + (await extraRes.text());
        }
        await delay(300);
      }

      const items: CollectedRawCandidate[] = [];
      const linkRe = /<a[^>]+href=["']([^"']*(?:CIVN|CIAD|VLCODE=)[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;
      let match: RegExpExecArray | null;
      const seen = new Set<string>();
      const maxCertItems = isBackfill ? 200 : 40;
      while ((match = linkRe.exec(combinedHtml)) !== null && items.length < maxCertItems) {
        if (/^\s*javascript:/i.test(match[1])) continue;
        const href = match[1].startsWith("http")
          ? match[1]
          : `https://www.cert-in.org.in/${match[1].replace(/^\/+/, "")}`;
        const linkTitle = stripHtmlToSnippet(match[2], 220);
        if (!linkTitle || linkTitle.length < 8 || seen.has(href)) continue;
        seen.add(href);

        // Extract publication date ("(November 27, 2026)") & descriptive text right after the link
        const tailHtml = combinedHtml.slice(match.index + match[0].length, match.index + match[0].length + 450);
        const dateMatch = /\(([A-Za-z]+\s+\d{1,2},\s+20\d{2})\)/.exec(tailHtml);
        const pubDate = dateMatch ? normalizeUtcDate(dateMatch[1], fetchedAt) : fetchedAt;
        if (fetchedAt.getTime() - pubDate.getTime() > maxAgeMs) continue;
        const day = toIsoDateOnly(pubDate) || toIsoDateOnly(fetchedAt)!;

        const descMatch = /class=["']?verblack2["']?[^>]*>([\s\S]*?)<\/span>/i.exec(tailHtml);
        const rawDesc = descMatch ? stripHtmlToSnippet(descMatch[1], 180) : "";
        const fullTitle = rawDesc && rawDesc.length > 6 ? `${linkTitle}: ${rawDesc}`.slice(0, 220) : linkTitle;

        const isAdvisory = /CIAD/i.test(href) || /advisory/i.test(linkTitle);
        const mapped: NormalizedEnrichedCandidate = {
          is_incident: true,
          kind: isAdvisory ? "advisory" : "vulnerability",
          type: "vulnerability",
          victim: "India CERT-In Bulletin",
          victim_normalized: "cert-in",
          title: fullTitle,
          country: "IN",
          sector: "India Critical Sectors & Enterprise",
          severity: /critical|high/i.test(fullTitle) ? "high" : "medium",
          incident_date: day,
          reported_date: day,
          summary: stripHtmlToSnippet(`Official CERT-In bulletin for India (${day}): ${fullTitle}`, 220),
          group_key: slugifyGroupKey(`certin-${linkTitle.slice(0, 60)}`),
          confidence: 0.95,
        };
        items.push(
          buildItemFromStructured(href, fullTitle, mapped.summary, pubDate, fetchedAt, "en", mapped),
        );
      }
      return { notModified: false, items };
    }

    case "html_hhs_ocr": {
      const res = await fetchWithTimeout(source.url, { timeoutMs: 20_000 });
      if (!res.ok) throw new Error(`HTTP ${res.status} from HHS OCR`);
      const html = await res.text();
      const rows = html.match(/<tr[^>]*>[\s\S]*?<\/tr>/gi) ?? [];
      const items: CollectedRawCandidate[] = [];
      for (const tr of rows) {
        const cols = [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) =>
          stripHtmlToSnippet(m[1], 140),
        );
        if (cols.length < 6) continue;
        const entity = cols[0];
        const state = cols[1];
        const affected = Number(cols[3]?.replace(/[^0-9]/g, "") || "0");
        const submitted = cols[4];
        const breachType = cols[5] || "Healthcare Data Breach";
        if (!entity || entity.length < 2) continue;
        const day = toIsoDateOnly(submitted) || toIsoDateOnly(fetchedAt)!;
        const mapped: NormalizedEnrichedCandidate = {
          is_incident: true,
          kind: "incident",
          type: inferAttackTypeFromText(breachType),
          victim: entity,
          victim_normalized: normalizeVictimName(entity),
          title: `HHS Healthcare Breach: ${entity}${state ? ` (${state})` : ""}`,
          country: "US",
          sector: "Healthcare / Pharma",
          severity: affected >= 100_000 ? "critical" : affected >= 10_000 ? "high" : "medium",
          incident_date: day,
          reported_date: day,
          summary: `${entity} (${state || "US"}) reported ${breachType}${affected ? ` affecting ${affected.toLocaleString()} individuals` : ""} to HHS OCR.`,
          group_key: slugifyGroupKey(`hhs-${normalizeVictimName(entity)}-${day}`),
          confidence: 0.97,
        };
        items.push(
          buildItemFromStructured(
            `https://ocrportal.hhs.gov/ocr/breach/breach_report.jsf?victim=${encodeURIComponent(slugifyGroupKey(`${entity}-${day}`))}`,
            mapped.title,
            mapped.summary,
            normalizeUtcDate(submitted, fetchedAt),
            fetchedAt,
            "en",
            mapped,
          ),
        );
        if (items.length >= 25) break;
      }
      return { notModified: false, items };
    }

    case "json_gdelt": {
      const res = await fetchWithTimeout(source.url, { timeoutMs: 20_000 });
      if (!res.ok) throw new Error(`HTTP ${res.status} from GDELT`);
      const data = (await readJsonSafe(res, "GDELT")) as { articles?: any[] };
      const items: CollectedRawCandidate[] = [];
      for (const a of (data.articles ?? []).slice(0, isBackfill ? 100 : 40)) {
        if (!a?.url || !a?.title) continue;
        try {
          validatePublicHttpsUrl(a.url);
        } catch {
          continue;
        }
        const canonical = canonicalizeIncidentUrl(a.url);
        const pub = a.seendate
          ? normalizeUtcDate(
              String(a.seendate).replace(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/, "$1-$2-$3T$4:$5:$6Z"),
              fetchedAt,
            )
          : fetchedAt;
        items.push({
          canonical_url: canonical,
          url_hash: hashIncidentUrl(canonical),
          title: stripHtmlToSnippet(String(a.title), 240),
          normalized_title: normalizeTitleForDedupe(String(a.title)),
          snippet: stripHtmlToSnippet(`${a.domain || ""} (${a.sourcecountry || "Global"}): ${a.title}`, 420),
          published_at_utc: pub,
          fetched_at: fetchedAt,
          lang: String(a.language || source.lang || "en").slice(0, 12),
          raw_meta: { domain: a.domain, sourcecountry: a.sourcecountry },
        });
      }
      return { notModified: false, items };
    }

    case "json_hn": {
      const cutoffSec = Math.floor((fetchedAt.getTime() - maxAgeMs) / 1000);
      const queries = isBackfill
        ? [
            `https://hn.algolia.com/api/v1/search_by_date?query=${encodeURIComponent('"data breach"')}&tags=story&numericFilters=created_at_i>${cutoffSec}&hitsPerPage=100`,
            `https://hn.algolia.com/api/v1/search_by_date?query=ransomware&tags=story&numericFilters=created_at_i>${cutoffSec}&hitsPerPage=100`,
            `https://hn.algolia.com/api/v1/search_by_date?query=cyberattack&tags=story&numericFilters=created_at_i>${cutoffSec}&hitsPerPage=100`,
          ]
        : [source.url];

      const byHash = new Map<string, CollectedRawCandidate>();
      for (const qUrl of queries) {
        const res = await fetchWithTimeout(qUrl);
        if (!res.ok) {
          if (qUrl === source.url) throw new Error(`HTTP ${res.status} from Hacker News Algolia`);
          continue;
        }
        const data = (await readJsonSafe(res, "Hacker News Algolia")) as { hits?: any[] };
        for (const h of data.hits ?? []) {
          const url = h.url || (h.objectID ? `https://news.ycombinator.com/item?id=${h.objectID}` : "");
          if (!url || !h.title) continue;
          try {
            validatePublicHttpsUrl(url);
          } catch {
            continue;
          }
          const canonical = canonicalizeIncidentUrl(url);
          const urlHash = hashIncidentUrl(canonical);
          if (byHash.has(urlHash)) continue;
          byHash.set(urlHash, {
            canonical_url: canonical,
            url_hash: urlHash,
            title: stripHtmlToSnippet(String(h.title), 240),
            normalized_title: normalizeTitleForDedupe(String(h.title)),
            snippet: stripHtmlToSnippet(h.story_text || `Hacker News discussion (${h.points ?? 0} points): ${h.title}`, 420),
            published_at_utc: normalizeUtcDate(h.created_at, fetchedAt),
            fetched_at: fetchedAt,
            lang: "en",
            raw_meta: { points: h.points, num_comments: h.num_comments },
          });
        }
        if (queries.length > 1) await delay(200);
      }
      return { notModified: false, items: [...byHash.values()] };
    }

    case "json_mastodon": {
      const res = await fetchWithTimeout(source.url);
      if (!res.ok) throw new Error(`HTTP ${res.status} from Mastodon`);
      const arr = (await readJsonSafe(res, "Mastodon")) as any[];
      const items: CollectedRawCandidate[] = [];
      for (const post of (Array.isArray(arr) ? arr : []).slice(0, 25)) {
        const url = post?.url || post?.uri;
        const snippet = stripHtmlToSnippet(String(post?.content || ""), 420);
        if (!url || !snippet) continue;
        try {
          validatePublicHttpsUrl(url);
        } catch {
          continue;
        }
        const canonical = canonicalizeIncidentUrl(url);
        const title = snippet.slice(0, 120);
        items.push({
          canonical_url: canonical,
          url_hash: hashIncidentUrl(canonical),
          title,
          normalized_title: normalizeTitleForDedupe(title),
          snippet,
          published_at_utc: normalizeUtcDate(post.created_at, fetchedAt),
          fetched_at: fetchedAt,
          lang: String(post.language || "en"),
          raw_meta: { acct: post.account?.acct },
        });
      }
      return { notModified: false, items };
    }

    case "json_ioda": {
      const nowSec = Math.floor(Date.now() / 1000);
      const fromSec = nowSec - 24 * 3600;
      const url = `${source.url}?from=${fromSec}&until=${nowSec}&limit=25`;
      const res = await fetchWithTimeout(url);
      if (!res.ok) throw new Error(`HTTP ${res.status} from IODA`);
      const json = (await readJsonSafe(res, "IODA")) as { data?: any[] };
      const items: CollectedRawCandidate[] = [];
      for (const alert of (json.data ?? []).slice(0, 20)) {
        const entity = alert.entity?.name || alert.entity?.code || "Regional Network";
        const tsMs = alert.time ? Number(alert.time) * 1000 : fetchedAt.getTime();
        const day = toIsoDateOnly(new Date(tsMs)) || toIsoDateOnly(fetchedAt)!;
        const mapped: NormalizedEnrichedCandidate = {
          is_incident: true,
          kind: "incident",
          type: "ddos",
          victim: entity,
          victim_normalized: normalizeVictimName(entity),
          title: `Internet Connectivity Disruption Detected: ${entity}`,
          country: inferCountryFromText(entity, String(alert.entity?.code || "GLOBAL").slice(0, 10)),
          sector: "Telecom / Internet Infrastructure",
          severity: alert.level === "critical" ? "critical" : "medium",
          incident_date: day,
          reported_date: day,
          summary: `IODA telemetry recorded significant connectivity disruption affecting ${entity}.`,
          group_key: slugifyGroupKey(`ioda-${normalizeVictimName(entity)}-${day}`),
          confidence: 0.85,
        };
        items.push(
          buildItemFromStructured(
            `https://ioda.inetintel.cc.gatech.edu/?alert=${encodeURIComponent(slugifyGroupKey(`${entity}-${tsMs}`))}`,
            mapped.title,
            mapped.summary,
            new Date(tsMs),
            fetchedAt,
            "en",
            mapped,
          ),
        );
      }
      return { notModified: false, items };
    }

    case "json_cloudflare_radar": {
      const token = process.env.CLOUDFLARE_RADAR_TOKEN;
      if (!token) {
        return { notModified: true, items: [], skippedReason: "CLOUDFLARE_RADAR_TOKEN not configured" };
      }
      const res = await fetchWithTimeout(source.url, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} from Cloudflare Radar`);
      const json = (await readJsonSafe(res, "Cloudflare Radar")) as { result?: { annotations?: any[] } };
      const items: CollectedRawCandidate[] = [];
      for (const a of (json.result?.annotations ?? []).slice(0, 20)) {
        const title = a.description || `Cloudflare Radar Outage (${a.scope || "Global"})`;
        const day = toIsoDateOnly(a.startDate) || toIsoDateOnly(fetchedAt)!;
        const mapped: NormalizedEnrichedCandidate = {
          is_incident: true,
          kind: "incident",
          type: "ddos",
          victim: a.asnsDetails?.[0]?.name || a.locationsDetails?.[0]?.name || "Network Infrastructure",
          victim_normalized: normalizeVictimName(a.asnsDetails?.[0]?.name || "network-outage"),
          title,
          country: a.locations?.[0] || "GLOBAL",
          sector: "Internet / Cloud Infrastructure",
          severity: "high",
          incident_date: day,
          reported_date: day,
          summary: stripHtmlToSnippet(title, 220),
          group_key: slugifyGroupKey(`cf-radar-${a.id || day}`),
          confidence: 0.92,
        };
        items.push(
          buildItemFromStructured(
            `https://radar.cloudflare.com/outage-center?outage=${encodeURIComponent(String(a.id || day))}`,
            title,
            mapped.summary,
            normalizeUtcDate(a.startDate, fetchedAt),
            fetchedAt,
            "en",
            mapped,
          ),
        );
      }
      return { notModified: false, items };
    }
  }
}
