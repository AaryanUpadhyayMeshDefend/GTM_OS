import { createHash, randomUUID } from "node:crypto";

export type IncidentKind = "incident" | "vulnerability" | "threat_report" | "advisory";
export type IncidentAttackType =
  | "ransomware"
  | "data_breach"
  | "ddos"
  | "malware"
  | "phishing"
  | "espionage"
  | "supply_chain"
  | "vulnerability"
  | "other";
export type IncidentSeverity = "low" | "medium" | "high" | "critical";

export type NormalizedEnrichedCandidate = {
  is_incident: boolean;
  kind: IncidentKind;
  type: IncidentAttackType;
  victim: string;
  victim_normalized: string;
  title: string;
  country: string;
  sector: string;
  severity: IncidentSeverity;
  incident_date: string | null; // YYYY-MM-DD
  reported_date: string; // YYYY-MM-DD
  summary: string;
  group_key: string;
  confidence: number;
  is_material?: boolean;
};

export type IncidentDossierDefaults = {
  event_type: "NEW" | "UPDATE";
  first_public_disclosure: string;
  material_update_date: string;
  verified_attack_facts: string;
  updates_detail: string;
  disruption_downtime: string;
  recovery_status: string;
  not_confirmed: string;
  official_source_url: string | null;
  additional_source_urls: string;
  resoc_operational_fit: string;
  buyer_role_suggested: string;
  people_to_contact: string;
  outreach_sensitivity: "HIGH" | "MODERATE" | "LOW";
  outreach_sensitivity_reason: string;
  next_action: "DEFER UNTIL RECOVERY" | "INVESTIGATE" | "MONITOR" | "OUTREACH READY" | "DISMISS";
  is_material: boolean;
};

const TRACKING_QUERY_PARAMS = new Set([
  "fbclid",
  "gclid",
  "dclid",
  "msclkid",
  "mc_cid",
  "mc_eid",
  "ref",
  "referrer",
  "source",
  "src",
  "ocid",
  "cmpid",
  "_hsenc",
  "_hsmi",
  "mkt_tok",
  "yclid",
  "igshid",
]);

/** Strips UTM/tracking noise, normalizes host casing, and removes fragments & trailing slashes. */
export function canonicalizeIncidentUrl(rawUrl: string): string {
  const cleaned = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(cleaned);
  } catch {
    return cleaned.split("#")[0].replace(/\/+$/, "");
  }

  parsed.protocol = parsed.protocol.toLowerCase();
  parsed.hostname = parsed.hostname.toLowerCase().replace(/^www\./, "");
  parsed.hash = "";

  for (const key of [...parsed.searchParams.keys()]) {
    const low = key.toLowerCase();
    if (low.startsWith("utm_") || TRACKING_QUERY_PARAMS.has(low)) {
      parsed.searchParams.delete(key);
    }
  }

  // Sort query params deterministically so ?b=2&a=1 == ?a=1&b=2
  const sorted = [...parsed.searchParams.entries()].sort(([k1], [k2]) => k1.localeCompare(k2));
  parsed.search = "";
  for (const [k, v] of sorted) parsed.searchParams.append(k, v);

  let out = parsed.toString();
  if (parsed.pathname.length > 1 && parsed.pathname.endsWith("/")) {
    out = out.replace(/\/(\?|$)/, "$1");
  }
  return out;
}

export function hashIncidentUrl(canonicalUrl: string): string {
  return createHash("sha256").update(canonicalUrl).digest("hex");
}

/** Groups syndicated/near-identical stories across publishers while preserving individual source links. */
export function computeSyndicationGroupId(title: string, publishedAtUtc: Date | string): string {
  const norm = normalizeTitleForDedupe(title)
    .split(/\s+/)
    .filter((w) => w.length >= 3)
    .slice(0, 10)
    .join("-");
  const day = toIsoDateOnly(publishedAtUtc) ?? "undated";
  const seed = `${day}:${norm || "untitled"}`;
  return createHash("sha256").update(seed).digest("hex").slice(0, 24);
}

function decodeHtmlEntities(input: string): string {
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
    .replace(/&hellip;/gi, "...")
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

/** Strips tags/scripts and caps stored snippet cleanly at <= 480 chars (copyright/storage safe). */
export function stripHtmlToSnippet(raw: string, maxLen = 480): string {
  if (!raw) return "";
  const noScripts = raw
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ");
  const noTags = noScripts.replace(/<[^>]+>/g, " ");
  const text = decodeHtmlEntities(noTags).replace(/\s+/g, " ").trim();
  if (text.length <= maxLen) return text;
  const sliced = text.slice(0, maxLen - 1);
  const lastSpace = sliced.lastIndexOf(" ");
  return `${(lastSpace > maxLen * 0.6 ? sliced.slice(0, lastSpace) : sliced).trim()}…`;
}

export function normalizeUtcDate(raw?: string | Date | null, fallback = new Date()): Date {
  if (!raw) return fallback;
  const parsed = raw instanceof Date ? raw : new Date(String(raw).trim());
  const ms = parsed.getTime();
  if (!Number.isFinite(ms)) return fallback;
  // Guard corrupt future dates (> 48h ahead) or epoch artifacts
  if (ms > fallback.getTime() + 48 * 3600_000 || ms < Date.UTC(2000, 0, 1)) {
    return fallback;
  }
  return new Date(ms);
}

export function toIsoDateOnly(d: Date | string | null | undefined): string | null {
  if (!d) return null;
  const parsed = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().slice(0, 10);
}

/** Strips trailing outlet suffix (" - BleepingComputer") & normalizes words for dedupe. */
export function normalizeTitleForDedupe(rawTitle: string): string {
  const clean = decodeHtmlEntities(rawTitle)
    .replace(/\s+[-|–—]\s+(BleepingComputer|The Hacker News|SecurityWeek|Dark Reading|The Record|CSO Online|SC Media|ET CISO|GBHackers|Hackread|DataBreaches\.net|CyberScoop|Infosecurity Magazine|The Register|Reuters|Bloomberg|TechCrunch|Mint|LiveMint|Moneycontrol|Business Standard|Economic Times|The Hindu|The Indian Express|Indian Express|NDTV|Hindustan Times|Times of India|The Times of India|Deccan Herald|India Today|Telegraph India|MediaNama|Inc42|TechGig|CloudSEK|The Cyber Express).*$/i, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return clean;
}

const CORPORATE_SUFFIXES = new Set([
  "inc",
  "incorporated",
  "corp",
  "corporation",
  "ltd",
  "limited",
  "llc",
  "llp",
  "pvt",
  "private",
  "plc",
  "gmbh",
  "ag",
  "sa",
  "co",
  "company",
  "group",
  "holdings",
  "international",
]);

export function normalizeVictimName(victim: string): string {
  const words = victim
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return "unknown";
  const stripped = words.filter((w) => !CORPORATE_SUFFIXES.has(w));
  return (stripped.length > 0 ? stripped : words).join("-");
}

function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const curr = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    prev = curr;
  }
  return prev[b.length];
}

function normalizedSimRatio(a: string, b: string): number {
  if (!a && !b) return 100;
  const maxLen = a.length + b.length;
  if (maxLen === 0) return 0;
  const dist = levenshteinDistance(a, b);
  return ((maxLen - dist) / maxLen) * 100;
}

function stemLightToken(word: string): string {
  if (word.length > 4 && word.endsWith("ing")) return word.slice(0, -3);
  if (word.length > 4 && word.endsWith("ed")) return word.slice(0, -2);
  if (word.length > 4 && word.endsWith("es")) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  return word;
}

const FUZZ_STOPWORDS = new Set(["the", "a", "an", "by", "of", "in", "on", "to", "for", "and", "after", "with", "via"]);

/**
 * Pure TypeScript RapidFuzz-equivalent token_set_ratio (0..100) for Stage 4 near-duplicate title & clustering matching.
 * Handles word reordering & active/passive phrasing ("LockBit hits Acme Corp" vs "Acme Corp hit by LockBit ransomware").
 */
export function tokenSetRatio(rawA: string, rawB: string): number {
  const tokenize = (s: string) =>
    [
      ...new Set(
        s
          .toLowerCase()
          .replace(/[^a-z0-9\s]/g, " ")
          .split(/\s+/)
          .filter((w) => w && !FUZZ_STOPWORDS.has(w))
          .map(stemLightToken),
      ),
    ];

  const tokensA = tokenize(rawA);
  const tokensB = tokenize(rawB);
  if (tokensA.length === 0 || tokensB.length === 0) return 0;

  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  const intersection = tokensA.filter((t) => setB.has(t)).sort();
  if (intersection.length === 0) return 0;

  // Guard against false merges on a single generic word like "ransomware" or "microsoft"
  if (tokensA.length >= 3 && tokensB.length >= 3 && intersection.length < 2) {
    return normalizedSimRatio(tokensA.sort().join(" "), tokensB.sort().join(" "));
  }

  const diffAB = tokensA.filter((t) => !setB.has(t)).sort();
  const diffBA = tokensB.filter((t) => !setA.has(t)).sort();

  const sortedSect = intersection.join(" ");
  const comb1 = [...intersection, ...diffAB].join(" ");
  const comb2 = [...intersection, ...diffBA].join(" ");

  return Math.max(
    normalizedSimRatio(sortedSect, comb1),
    normalizedSimRatio(sortedSect, comb2),
    normalizedSimRatio(comb1, comb2),
  );
}

const SECURITY_SIGNAL_RE =
  /\b(breach(?:ed|es)?|ransomware|hack(?:ed|er|ers|ing)?|cyber[\s-]?attack(?:s|ed)?|exploit(?:ed|ation|s)?|zero[\s-]?day|0[\s-]?day|leak(?:ed|s)?|extort(?:ed|ion)?|ddos|dos attack|malware|trojan|wiper|backdoor|phishing|credential(?:s)?|apt\d*|espionage|supply[\s-]?chain|compromis(?:ed|e)|unauthori[sz]ed access|data theft|stolen data|data leak|data exposure|exposed (?:sensitive )?(?:data|records|database|db|server|bucket|files|credentials|pii|backups?)|leaving (?:them|backups?|data|servers?) exposed|infostealer|stealer log(?:s)?|dark[\s-]?web|threat actor(?:s)?|security flaw|privacy flaw|api flaw|hijack(?:ed|ing)?|malicious|at risk|cyber warning|security advisory|mha advisory|vulnerability|vulnerabilities|cve-\d{4}-\d+|critical flaw|remote code execution|rce|cert-in|cisa kev|item 1\.05)\b/i;

const NOISE_ONLY_RE =
  /\b(raises (?:\$|₹|rs\.?\s*)\d+|series [a-d] funding|quarterly earnings|quarterly results|stock price|block deal|stake sale|lays off \d+|layoffs|ipo filing|usage limits?|hit usage|webinar|podcast|best antivirus|deals|gift guide|career tips|hiring|job opening|how to (?:prevent|protect|secure|choose)|top \d+ (?:tools|tips|ways|lessons)|weekly (?:roundup|digest|recap)|buyers guide|market size|forecast report|announces partnership|sponsor(?:ed|ship)|training course|certification exam|predictions for 202\d|survey finds)\b/i;

/** Stage 5 strict keyword gate: blocks marketing/AI-product/funding/hiring noise before Groq LLM. */
export function passesIncidentKeywordPrefilter(
  title: string,
  snippet: string,
  structuredBypass = false,
): boolean {
  if (structuredBypass) return true;
  const hay = `${title} ${snippet}`.trim();
  if (!hay) return false;
  if (NOISE_ONLY_RE.test(hay)) {
    // Allow only if there is an unmistakable real victim breach/ransomware filing
    const hardBreach = /\b(ransomware attack|data breach|filed 8-k|item 1\.05|disclosed.*breach|confirm(?:ed|s).*cyberattack)\b/i;
    if (!hardBreach.test(hay)) return false;
  }
  if (SECURITY_SIGNAL_RE.test(hay)) return true;
  if (/\boutage\b/i.test(hay) && /\b(cyber|hack|ddos|ransom|intrusion|breach)\b/i.test(hay)) {
    return true;
  }
  return false;
}

export function slugifyGroupKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 96) || `inc-${randomUUID().slice(0, 8)}`;
}

export function inferAttackTypeFromText(text: string): IncidentAttackType {
  const low = text.toLowerCase();
  if (/ransomware|lockbit|alphv|blackcat|clop|akira|play|qilin|ransomhub|inc ransom|extort/.test(low)) return "ransomware";
  if (/data breach|exposed records|leaked database|pii|hipaa|hibp|stolen customer|item 1\.05/.test(low)) return "data_breach";
  if (/supply[\s-]?chain|npm|pypi|solarwinds|xz utils|third-party vendor/.test(low)) return "supply_chain";
  if (/ddos|distributed denial|traffic flood/.test(low)) return "ddos";
  if (/phishing|credential harvesting|smishing|bec\b/.test(low)) return "phishing";
  if (/espionage|apt\d*|nation-state|state-sponsored|lazarus|volt typhoon|midnight blizzard/.test(low)) return "espionage";
  if (/cve-\d{4}-\d+|actively exploited|zero-day|cisa kev|patch now/.test(low)) return "vulnerability";
  if (/malware|trojan|infostealer|botnet|wiper|stealer|rat\b/.test(low)) return "malware";
  return "other";
}

export function inferCountryFromText(text: string, fallback = "Unknown"): string {
  const low = ` ${text.toLowerCase()} `;
  if (/\b(india|indian|mumbai|bengaluru|bangalore|delhi|hyderabad|chennai|pune|cert-in|rbi|npci|aadhaar)\b|\.(?:co|org|gov|ac|edu|net)?\.in(?:\b|\/|$)/i.test(low)) {
    return "IN";
  }
  if (/\b(u\.s\.|usa|united states|american|sec edgar|8-k|hhs|cisa|california|texas|new york|federal)\b/.test(low)) {
    return "US";
  }
  if (/\b(uk|britain|british|london|nhs|ncsc)\b/.test(low)) return "UK";
  if (/\b(australia|australian|sydney|melbourne|acsc)\b/.test(low)) return "AU";
  if (/\b(canada|canadian|toronto|vancouver|cccs)\b/.test(low)) return "CA";
  if (/\b(japan|japanese|tokyo|jpcert)\b/.test(low)) return "JP";
  if (/\b(europe|eu|germany|france|cert-eu|cert-fr)\b/.test(low)) return "EU";
  return fallback;
}

const COUNTRY_CODE_MAP: Record<string, string> = {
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
  UK: "UK",
  GB: "UK",
  GBR: "UK",
  BRITAIN: "UK",
  "GREAT BRITAIN": "UK",
  ENGLAND: "UK",
  "UNITED KINGDOM": "UK",
  EU: "EU",
  EUROPE: "EU",
  "EUROPEAN UNION": "EU",
  GLOBAL: "GLOBAL",
  WORLDWIDE: "GLOBAL",
  INTERNATIONAL: "GLOBAL",
  UNKNOWN: "Unknown",
  "N/A": "Unknown",
  NONE: "Unknown",
  NA: "Unknown",
  AU: "AU",
  AUS: "AU",
  AUSTRALIA: "AU",
  CA: "CA",
  CAN: "CA",
  CANADA: "CA",
  DE: "DE",
  GERMANY: "DE",
  FR: "FR",
  FRANCE: "FR",
  JP: "JP",
  JPN: "JP",
  JAPAN: "JP",
  SG: "SG",
  SINGAPORE: "SG",
  AE: "AE",
  UAE: "AE",
  "UNITED ARAB EMIRATES": "AE",
  BR: "BR",
  BRAZIL: "BR",
  KR: "KR",
  "SOUTH KOREA": "KR",
  CN: "CN",
  CHINA: "CN",
  RU: "RU",
  RUSSIA: "RU",
  IL: "IL",
  ISRAEL: "IL",
  NL: "NL",
  NETHERLANDS: "NL",
  IT: "IT",
  ITALY: "IT",
  ES: "ES",
  SPAIN: "ES",
};

/** Maps LLM country variants ("USA", "United States", "India", "GB") to canonical short codes. */
export function normalizeIncidentCountry(raw: string | null | undefined): string {
  const cleaned = String(raw || "").trim().replace(/\s+/g, " ");
  if (!cleaned) return "Unknown";
  const upper = cleaned.toUpperCase();
  if (COUNTRY_CODE_MAP[upper]) return COUNTRY_CODE_MAP[upper];
  const parenIso = upper.match(/\(([A-Z]{2,4})\)$/);
  if (parenIso && COUNTRY_CODE_MAP[parenIso[1]]) return COUNTRY_CODE_MAP[parenIso[1]];
  if (/^[A-Z]{2}$/.test(upper)) return upper;
  return upper.slice(0, 16);
}

export function mapCisaKevToIncident(entry: {
  cveID: string;
  vendorProject?: string;
  product?: string;
  vulnerabilityName?: string;
  shortDescription?: string;
  dateAdded?: string;
  knownRansomwareCampaignUse?: string;
}): NormalizedEnrichedCandidate {
  const vendor = (entry.vendorProject || "Vendor").trim();
  const product = (entry.product || "Software").trim();
  const victim = `${vendor} ${product}`.trim();
  const title = entry.vulnerabilityName?.trim() || `${entry.cveID}: ${victim} Actively Exploited Vulnerability`;
  const summary = stripHtmlToSnippet(
    entry.shortDescription || `CISA added ${entry.cveID} affecting ${victim} to Known Exploited Vulnerabilities.`,
    220,
  );
  const severity: IncidentSeverity =
    entry.knownRansomwareCampaignUse === "Known" ? "critical" : "high";
  const added = toIsoDateOnly(entry.dateAdded) || toIsoDateOnly(new Date())!;
  return {
    is_incident: true,
    kind: "vulnerability",
    type: "vulnerability",
    victim,
    victim_normalized: normalizeVictimName(victim),
    title,
    country: "GLOBAL",
    sector: "Technology / Enterprise Software",
    severity,
    incident_date: added,
    reported_date: added,
    summary,
    group_key: slugifyGroupKey(`kev-${entry.cveID}`),
    confidence: 0.99,
  };
}

export function mapRansomwareLiveToIncident(entry: {
  victim?: string;
  post_title?: string;
  group?: string;
  group_name?: string;
  country?: string;
  activity?: string;
  sector?: string;
  discovered?: string;
  published?: string;
  description?: string;
}): NormalizedEnrichedCandidate {
  const victim = (entry.victim || entry.post_title || "Undisclosed Victim").trim();
  const group = (entry.group || entry.group_name || "ransomware-group").trim();
  const sector = (entry.activity || entry.sector || "Unknown").trim() || "Unknown";
  const rawCountry = (entry.country || "Unknown").trim().toUpperCase().slice(0, 12) || "Unknown";
  const country =
    rawCountry === "UNKNOWN"
      ? inferCountryFromText(`${victim} ${sector} ${entry.description || ""}`, "UNKNOWN")
      : rawCountry;
  const discoveredDate = toIsoDateOnly(entry.discovered || entry.published) || toIsoDateOnly(new Date())!;
  const victimNorm = normalizeVictimName(victim);
  const PRIORITY_COUNTRIES = new Set(["IN", "US", "UK", "GB", "AU", "CA", "JP", "DE", "FR", "NL", "SG", "NO", "SE", "CH", "EU"]);
  const isNamedVictim = victim.length >= 2 && !["undisclosed victim", "unknown"].includes(victim.toLowerCase());
  const isMaterial = isNamedVictim;
  const severity: IncidentSeverity =
    country === "IN" || country === "US" || PRIORITY_COUNTRIES.has(country) ? "high" : "medium";
  return {
    is_incident: true,
    kind: "incident",
    type: "ransomware",
    victim,
    victim_normalized: victimNorm,
    title: `${victim} — ${group} ransomware leak`,
    country,
    sector,
    severity,
    incident_date: discoveredDate,
    reported_date: discoveredDate,
    summary: stripHtmlToSnippet(
      entry.description || `${group} listed ${victim} (${sector}, ${country}).`,
      220,
    ),
    group_key: slugifyGroupKey(`${group}-${victimNorm}-ransomware`),
    confidence: 0.92,
    is_material: isMaterial,
  };
}

export function mapHibpBreachToIncident(entry: {
  Name?: string;
  Title?: string;
  Domain?: string;
  BreachDate?: string;
  AddedDate?: string;
  PwnCount?: number;
  Description?: string;
  DataClasses?: string[];
}): NormalizedEnrichedCandidate {
  const victim = (entry.Title || entry.Name || entry.Domain || "Disclosed Organization").trim();
  const count = Number(entry.PwnCount || 0);
  const severity: IncidentSeverity =
    count >= 1_000_000 ? "critical" : count >= 100_000 ? "high" : "medium";
  const classes = Array.isArray(entry.DataClasses) ? entry.DataClasses.slice(0, 4).join(", ") : "user records";
  return {
    is_incident: true,
    kind: "incident",
    type: "data_breach",
    victim,
    victim_normalized: normalizeVictimName(victim),
    title: `${victim} Data Breach (${count ? `${count.toLocaleString()} accounts` : "Disclosed"})`,
    country: inferCountryFromText(`${victim} ${entry.Domain || ""} ${entry.Description || ""}`, "GLOBAL"),
    sector: "Online Service / Enterprise",
    severity,
    incident_date: toIsoDateOnly(entry.BreachDate),
    reported_date: toIsoDateOnly(entry.AddedDate) || toIsoDateOnly(new Date())!,
    summary: stripHtmlToSnippet(
      `${victim} breach indexed by Have I Been Pwned affecting ${count.toLocaleString()} records (${classes}).`,
      220,
    ),
    group_key: slugifyGroupKey(`hibp-${normalizeVictimName(victim)}-breach`),
    confidence: 0.98,
    is_material: true,
  };
}

/**
 * Generates conservative, anti-hallucination defaults for the 19-column MeshDefend ResOC sheet
 * prior to running a Deep Brief fetch + Groq extraction.
 */
export function buildInitialDossierDefaults(
  cand: NormalizedEnrichedCandidate,
  sourceUrl: string,
): IncidentDossierDefaults {
  const isOfficial = /\.(gov|mil|edu)(\/|$)|\.(gov|nic|ac)\.[a-z]{2}(\/|$)|sec\.gov|cert-in\.org\.in|cisa\.gov/i.test(
    sourceUrl,
  );
  const isRansomware = cand.type === "ransomware";
  const sensitivity: "HIGH" | "MODERATE" | "LOW" = isRansomware || cand.severity === "critical" ? "HIGH" : "MODERATE";

  return {
    event_type: "NEW",
    first_public_disclosure: cand.reported_date,
    material_update_date: "",
    verified_attack_facts: cand.summary,
    updates_detail: "",
    disruption_downtime: "",
    recovery_status: "",
    not_confirmed: "Primary disclosure details (downtime, backup status, attribution) pending deep verification.",
    official_source_url: isOfficial ? sourceUrl : null,
    additional_source_urls: isOfficial ? "" : sourceUrl,
    resoc_operational_fit: "",
    buyer_role_suggested: `CIO / CISO / IT Infrastructure Lead (${cand.sector})`,
    people_to_contact: `Head of IT Infrastructure / Business Continuity Lead (${cand.sector}) (SUGGESTED JOB TITLES, NOT VERIFIED INDIVIDUALS).`,
    outreach_sensitivity: sensitivity,
    outreach_sensitivity_reason:
      sensitivity === "HIGH"
        ? "Active incident or critical exposure — defer outreach during response."
        : "Under review — confirm impact before outreach.",
    next_action: sensitivity === "HIGH" ? "DEFER UNTIL RECOVERY" : "INVESTIGATE",
    is_material: cand.is_material ?? (cand.confidence >= 0.72),
  };
}
