export type HiringRoleFamily =
  | "c_suite_executive"
  | "cyber_resilience"
  | "business_resilience"
  | "technology_resilience"
  | "it_resilience"
  | "enterprise_resilience"
  | "business_continuity"
  | "it_service_continuity"
  | "enterprise_risk_management"
  | "technology_risk"
  | "it_risk"
  | "cyber_risk";

export type HiringSeniorityTier =
  | "c_suite"
  | "vp_head"
  | "director_gm"
  | "manager_lead"
  | "architect_specialist";

export type HiringRoleDefinition = {
  canonicalTitle: string;
  normalizedTitle: string;
  roleFamily: HiringRoleFamily;
  seniorityTier: HiringSeniorityTier;
  domainCluster: string;
  isAmbiguousAcronym: boolean;
};

export const ROLE_FAMILY_LABELS: Record<HiringRoleFamily, string> = {
  c_suite_executive: "C-Suite & Deputy Executives",
  cyber_resilience: "Cyber Resilience",
  business_resilience: "Business Resilience",
  technology_resilience: "Technology Resilience",
  it_resilience: "IT Resilience",
  enterprise_resilience: "Enterprise Resilience",
  business_continuity: "Business Continuity",
  it_service_continuity: "IT Service Continuity",
  enterprise_risk_management: "Enterprise Risk Management",
  technology_risk: "Technology Risk",
  it_risk: "IT Risk",
  cyber_risk: "Cyber Risk",
};

export const SENIORITY_LABELS: Record<HiringSeniorityTier, string> = {
  c_suite: "C-Suite / Deputy",
  vp_head: "VP / Head / EVP / SVP",
  director_gm: "Director / GM",
  manager_lead: "Manager / Lead",
  architect_specialist: "Architect / Engineer / Specialist",
};

export function normalizeRoleText(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const ROLE_EQUIV_EXPANSIONS: Array<[RegExp, string]> = [
  [/\bsr\.?\b/g, "senior"],
  [/\bassoc\.?\b/g, "associate"],
  [/\basst\.?\b/g, "assistant"],
  [/\bexec\.?\b/g, "executive"],
  [/\bmgr\.?\b/g, "manager"],
  [/\bdir\.?\b/g, "director"],
  [/\bengr\.?\b/g, "engineer"],
  [/\bevp\b/g, "executive vice president"],
  [/\bsvp\b/g, "senior vice president"],
  [/\bvp\b/g, "vice president"],
  [/\bgm\b/g, "general manager"],
  [/\bciso\b/g, "chief information security officer"],
  [/\bciro\b/g, "chief information risk officer"],
  [/\bcio\b/g, "chief information officer"],
  [/\bcro\b/g, "chief risk officer"],
];

/**
 * Produces a canonical equivalence key so synonymous titles across boards
 * (e.g. "VP, Cyber Resilience - US", "Cyber Resilience VP", "Vice President of Cyber Resilience (Remote)")
 * collapse cleanly into a single dedupe target.
 */
export function canonicalRoleEquivalenceKey(rawTitle: string): string {
  // Strip trailing region/work-mode suffixes like "(Remote)", "— Americas", "| Hybrid"
  let cleaned = rawTitle
    .replace(/\([^)]*\)/g, " ")
    .replace(/\s+(?:—|–|-|\|)\s+(?:remote|hybrid|on-?site|onsite|americas|emea|apac|global|india|us|usa|uk|europe|singapore|london|new york|bengaluru|bangalore|mumbai).*$/i, "")
    .trim();

  let norm = normalizeRoleText(cleaned);
  for (const [rx, replacement] of ROLE_EQUIV_EXPANSIONS) {
    norm = norm.replace(rx, replacement);
  }
  // Drop connector words ("of", "the", "for")
  const tokens = norm.split(" ").filter((t) => t && !["of", "the", "for", "and"].includes(t));
  let joined = tokens.join(" ");
  // Normalize trailing "vice president" (e.g., "cyber resilience vice president" -> "vice president cyber resilience")
  if (joined.endsWith(" vice president") && !joined.startsWith("vice president")) {
    joined = `vice president ${joined.slice(0, -" vice president".length).trim()}`;
  }
  // Remove duplicated words caused by expanded acronyms like "chief risk officer chief risk officer"
  const dedupedTokens: string[] = [];
  for (const tok of joined.split(" ")) {
    if (dedupedTokens[dedupedTokens.length - 1] !== tok) dedupedTokens.push(tok);
  }
  return dedupedTokens.join(" ").trim();
}

function makeEntry(
  canonicalTitle: string,
  roleFamily: HiringRoleFamily,
  seniorityTier: HiringSeniorityTier,
  domainCluster: string,
  isAmbiguousAcronym = false,
): HiringRoleDefinition {
  return {
    canonicalTitle,
    normalizedTitle: normalizeRoleText(canonicalTitle),
    roleFamily,
    seniorityTier,
    domainCluster,
    isAmbiguousAcronym,
  };
}

type DomainSpec = {
  family: HiringRoleFamily;
  domain: string;
  includeGmShort?: boolean;
  includeFullLeadership?: boolean;
  extraTitles: Array<{ title: string; tier: HiringSeniorityTier }>;
};

function buildDomainRoleEntries(spec: DomainSpec): HiringRoleDefinition[] {
  const { family, domain, includeGmShort = true, includeFullLeadership = true, extraTitles } = spec;
  const entries: HiringRoleDefinition[] = [];
  if (includeFullLeadership) {
    const leadershipTemplates: Array<{ title: string; tier: HiringSeniorityTier }> = [
      { title: `Global Head of ${domain}`, tier: "vp_head" },
      { title: `Regional Head of ${domain}`, tier: "vp_head" },
      { title: `Group Head of ${domain}`, tier: "vp_head" },
      { title: `Head of ${domain}`, tier: "vp_head" },
      { title: `Executive Vice President of ${domain}`, tier: "vp_head" },
      { title: `Senior Vice President of ${domain}`, tier: "vp_head" },
      { title: `Vice President of ${domain}`, tier: "vp_head" },
      { title: `Associate Vice President of ${domain}`, tier: "vp_head" },
      { title: `Assistant Vice President of ${domain}`, tier: "vp_head" },
      { title: `EVP of ${domain}`, tier: "vp_head" },
      { title: `SVP of ${domain}`, tier: "vp_head" },
      { title: `VP of ${domain}`, tier: "vp_head" },
      { title: `VP, ${domain}`, tier: "vp_head" },
      { title: `${domain} VP`, tier: "vp_head" },
      { title: `AVP of ${domain}`, tier: "vp_head" },
      { title: `Senior Director of ${domain}`, tier: "director_gm" },
      { title: `Director of ${domain}`, tier: "director_gm" },
      { title: `Associate Director of ${domain}`, tier: "director_gm" },
      { title: `Executive Director of ${domain}`, tier: "director_gm" },
      { title: `General Manager of ${domain}`, tier: "director_gm" },
    ];
    if (includeGmShort) {
      leadershipTemplates.push({ title: `GM of ${domain}`, tier: "director_gm" });
    }
    for (const item of leadershipTemplates) {
      entries.push(makeEntry(item.title, family, item.tier, domain));
    }
  }
  for (const extra of extraTitles) {
    entries.push(makeEntry(extra.title, family, extra.tier, domain));
  }
  return entries;
}

const C_SUITE_ROLES: HiringRoleDefinition[] = [
  makeEntry("Chief Risk Officer", "c_suite_executive", "c_suite", "Executive Risk"),
  makeEntry("Chief Risk Officer (CRO)", "c_suite_executive", "c_suite", "Executive Risk", true),
  makeEntry("Chief Information Risk Officer", "c_suite_executive", "c_suite", "Executive Risk"),
  makeEntry("Chief Information Risk Officer (CIRO)", "c_suite_executive", "c_suite", "Executive Risk", true),
  makeEntry("Chief Resilience Officer", "c_suite_executive", "c_suite", "Executive Resilience"),
  makeEntry("Chief Information Officer", "c_suite_executive", "c_suite", "Executive Technology", true),
  makeEntry("Chief Information Officer (CIO)", "c_suite_executive", "c_suite", "Executive Technology", true),
  makeEntry("Chief Information Security Officer", "c_suite_executive", "c_suite", "Executive Security"),
  makeEntry("Chief Information Security Officer (CISO)", "c_suite_executive", "c_suite", "Executive Security"),
  makeEntry("Chief Infrastructure Officer", "c_suite_executive", "c_suite", "Executive Infrastructure"),
  makeEntry("Chief Technology Risk Officer", "c_suite_executive", "c_suite", "Executive Risk"),
  makeEntry("Chief Cyber Risk Officer", "c_suite_executive", "c_suite", "Executive Risk"),
  makeEntry("Deputy Chief Information Officer", "c_suite_executive", "c_suite", "Executive Technology", true),
  makeEntry("Deputy CIO", "c_suite_executive", "c_suite", "Executive Technology", true),
  makeEntry("Deputy Chief Information Security Officer", "c_suite_executive", "c_suite", "Executive Security"),
  makeEntry("Deputy CISO", "c_suite_executive", "c_suite", "Executive Security"),
  makeEntry("Deputy Chief Risk Officer", "c_suite_executive", "c_suite", "Executive Risk"),
  makeEntry("Deputy CRO", "c_suite_executive", "c_suite", "Executive Risk", true),
];

const DOMAIN_ROLE_SPECS: DomainSpec[] = [
  {
    family: "cyber_resilience",
    domain: "Cyber Resilience",
    extraTitles: [
      { title: "Senior Cyber Resilience Manager", tier: "manager_lead" },
      { title: "Cyber Resilience Manager", tier: "manager_lead" },
      { title: "Cyber Resilience Lead", tier: "manager_lead" },
      { title: "Principal Cyber Resilience Architect", tier: "architect_specialist" },
      { title: "Distinguished Cyber Resilience Architect", tier: "architect_specialist" },
      { title: "Chief Cyber Resilience Architect", tier: "architect_specialist" },
      { title: "Senior Cyber Resilience Architect", tier: "architect_specialist" },
      { title: "Cyber Resilience Architect", tier: "architect_specialist" },
      { title: "Cyber Resilience Solution Architect", tier: "architect_specialist" },
      { title: "Senior Cyber Resilience Engineer", tier: "architect_specialist" },
    ],
  },
  {
    family: "business_resilience",
    domain: "Business Resilience",
    extraTitles: [
      { title: "Senior Business Resilience Manager", tier: "manager_lead" },
      { title: "Principal Business Resilience Consultant", tier: "architect_specialist" },
    ],
  },
  {
    family: "technology_resilience",
    domain: "Technology Resilience",
    extraTitles: [
      { title: "Senior Technology Resilience Manager", tier: "manager_lead" },
      { title: "Technology Resilience Manager", tier: "manager_lead" },
      { title: "Technology Resilience Lead", tier: "manager_lead" },
      { title: "Principal Technology Resilience Architect", tier: "architect_specialist" },
      { title: "Distinguished Technology Resilience Architect", tier: "architect_specialist" },
      { title: "Chief Technology Resilience Architect", tier: "architect_specialist" },
      { title: "Senior Technology Resilience Architect", tier: "architect_specialist" },
      { title: "Technology Resilience Architect", tier: "architect_specialist" },
      { title: "Technology Resilience Engineer", tier: "architect_specialist" },
      { title: "Technology Resilience Specialist", tier: "architect_specialist" },
      { title: "Technology Resilience Analyst", tier: "architect_specialist" },
    ],
  },
  {
    family: "it_resilience",
    domain: "IT Resilience",
    extraTitles: [
      { title: "Senior IT Resilience Manager", tier: "manager_lead" },
      { title: "IT Resilience Manager", tier: "manager_lead" },
      { title: "IT Resilience Lead", tier: "manager_lead" },
      { title: "Principal IT Resilience Architect", tier: "architect_specialist" },
      { title: "Distinguished IT Resilience Architect", tier: "architect_specialist" },
      { title: "Chief IT Resilience Architect", tier: "architect_specialist" },
      { title: "Senior IT Resilience Architect", tier: "architect_specialist" },
      { title: "IT Resilience Architect", tier: "architect_specialist" },
    ],
  },
  {
    family: "enterprise_resilience",
    domain: "Enterprise Resilience",
    includeGmShort: false,
    extraTitles: [
      { title: "Senior Enterprise Resilience Manager", tier: "manager_lead" },
      { title: "Enterprise Resilience Manager", tier: "manager_lead" },
      { title: "Enterprise Resilience Lead", tier: "manager_lead" },
      { title: "Enterprise Resilience Architect", tier: "architect_specialist" },
      { title: "Enterprise Resilience Specialist", tier: "architect_specialist" },
    ],
  },
  {
    family: "business_continuity",
    domain: "Business Continuity",
    extraTitles: [],
  },
  {
    family: "it_service_continuity",
    domain: "IT Service Continuity",
    includeFullLeadership: false,
    extraTitles: [
      { title: "IT Service Continuity VP", tier: "vp_head" },
      { title: "AVP of IT Service Continuity", tier: "vp_head" },
      { title: "Senior Director of IT Service Continuity", tier: "director_gm" },
      { title: "Director of IT Service Continuity", tier: "director_gm" },
      { title: "Associate Director of IT Service Continuity", tier: "director_gm" },
      { title: "Executive Director of IT Service Continuity", tier: "director_gm" },
      { title: "General Manager of IT Service Continuity", tier: "director_gm" },
      { title: "Senior IT Service Continuity Manager", tier: "manager_lead" },
      { title: "IT Service Continuity Manager", tier: "manager_lead" },
      { title: "IT Service Continuity Lead", tier: "manager_lead" },
      { title: "IT Service Continuity Specialist", tier: "architect_specialist" },
    ],
  },
  {
    family: "enterprise_risk_management",
    domain: "Enterprise Risk Management",
    extraTitles: [
      { title: "Senior Enterprise Risk Manager", tier: "manager_lead" },
      { title: "Enterprise Risk Manager", tier: "manager_lead" },
      { title: "Enterprise Risk Management Lead", tier: "manager_lead" },
      { title: "Principal Enterprise Risk Consultant", tier: "architect_specialist" },
    ],
  },
  {
    family: "technology_risk",
    domain: "Technology Risk",
    extraTitles: [
      { title: "Senior Technology Risk Manager", tier: "manager_lead" },
      { title: "Technology Risk Manager", tier: "manager_lead" },
      { title: "Technology Risk Lead", tier: "manager_lead" },
      { title: "Principal Technology Risk Consultant", tier: "architect_specialist" },
      { title: "Technology Risk Specialist", tier: "architect_specialist" },
    ],
  },
  {
    family: "it_risk",
    domain: "IT Risk",
    extraTitles: [
      { title: "Senior IT Risk Manager", tier: "manager_lead" },
      { title: "IT Risk Manager", tier: "manager_lead" },
      { title: "IT Risk Lead", tier: "manager_lead" },
      { title: "Principal IT Risk Consultant", tier: "architect_specialist" },
      { title: "IT Risk Specialist", tier: "architect_specialist" },
    ],
  },
  {
    family: "cyber_risk",
    domain: "Cyber Risk",
    extraTitles: [
      { title: "Senior Cyber Risk Manager", tier: "manager_lead" },
      { title: "Cyber Risk Manager", tier: "manager_lead" },
      { title: "Cyber Risk Lead", tier: "manager_lead" },
      { title: "Principal Cyber Risk Consultant", tier: "architect_specialist" },
      { title: "Cyber Risk Specialist", tier: "architect_specialist" },
    ],
  },
];

const RAW_CATALOG: HiringRoleDefinition[] = [
  ...C_SUITE_ROLES,
  ...DOMAIN_ROLE_SPECS.flatMap(buildDomainRoleEntries),
];

const DEDUPED_MAP = new Map<string, HiringRoleDefinition>();
for (const item of RAW_CATALOG) {
  if (!DEDUPED_MAP.has(item.normalizedTitle)) {
    DEDUPED_MAP.set(item.normalizedTitle, item);
  }
}

export const HIRING_ROLE_CATALOG: HiringRoleDefinition[] = [...DEDUPED_MAP.values()];

const SORTED_CATALOG_LONGEST_FIRST = [...HIRING_ROLE_CATALOG].sort(
  (a, b) => b.normalizedTitle.length - a.normalizedTitle.length,
);

/**
 * Compact batches (<= 5 queries each, as enforced by openclawai/job-board-scraper).
 * Excludes bare "CRO"/"CIO" acronyms so paid Apify rows are never wasted on Chief Revenue/Investment Officer noise.
 */
export const OPENCLAWAI_CORE_BATCHES: string[][] = [
  [
    "Cyber Resilience",
    "Business Resilience",
    "Technology Resilience",
    "IT Resilience",
    "Enterprise Resilience",
  ],
  [
    "Business Continuity",
    "IT Service Continuity",
    "Cyber Risk",
    "Technology Risk",
    "CISO",
  ],
];

export const OPENCLAWAI_EXEC_BATCHES: string[][] = [
  [
    "IT Risk",
    "Enterprise Risk Management",
    "Chief Resilience Officer",
    "Chief Risk Officer",
    "Chief Information Security Officer",
  ],
  [
    "Chief Information Risk Officer",
    "Chief Technology Risk Officer",
    "Chief Cyber Risk Officer",
    "Chief Infrastructure Officer",
    "Chief Information Officer",
  ],
];

export const LINKEDIN_HIRING_POST_QUERIES: string[] = [
  '"hiring" AND ("Cyber Resilience" OR "Technology Resilience" OR "IT Resilience" OR "Enterprise Resilience")',
  '"hiring" AND ("Business Resilience" OR "Business Continuity" OR "IT Service Continuity")',
  '"hiring" AND ("CISO" OR "Chief Information Security Officer" OR "Chief Resilience Officer" OR "Deputy CISO")',
  '"hiring" AND ("Chief Risk Officer" OR "Chief Information Risk Officer" OR "Chief Cyber Risk Officer" OR "Technology Risk" OR "Cyber Risk")',
];

export const SERPER_JOB_DORK_QUERIES: Array<{ label: string; query: string; country?: "US" | "IN" | "GLOBAL" }> = [
  {
    label: "Workday Resilience & Continuity",
    query: 'site:myworkdayjobs.com ("Cyber Resilience" OR "Technology Resilience" OR "IT Resilience" OR "Enterprise Resilience" OR "Business Continuity")',
    country: "GLOBAL",
  },
  {
    label: "Workday CISO & Cyber Risk",
    query: 'site:myworkdayjobs.com ("Chief Information Security Officer" OR "Chief Resilience Officer" OR "Technology Risk" OR "Cyber Risk" OR "IT Risk")',
    country: "GLOBAL",
  },
  {
    label: "Greenhouse Active Resilience & Risk",
    query: '(site:boards.greenhouse.io OR site:job-boards.greenhouse.io) ("Cyber Resilience" OR "Business Continuity" OR "Technology Risk" OR "IT Risk" OR "Cyber Risk" OR "CISO")',
    country: "GLOBAL",
  },
  {
    label: "Lever & Ashby Active Resilience & Risk",
    query: '(site:jobs.lever.co OR site:jobs.ashbyhq.com) ("Cyber Resilience" OR "Business Continuity" OR "Technology Risk" OR "Cyber Risk" OR "IT Risk" OR "CISO")',
    country: "GLOBAL",
  },
  {
    label: "Wellfound & BuiltIn Cyber Leadership",
    query: '(site:wellfound.com/jobs OR site:builtin.com/job) ("Cyber Resilience" OR "CISO" OR "Technology Risk" OR "Business Continuity")',
    country: "US",
  },
  {
    label: "LinkedIn Cyber Resilience & CISO Jobs",
    query: 'site:linkedin.com/jobs/view ("Cyber Resilience" OR "Business Resilience" OR "Technology Resilience" OR "IT Resilience" OR "Business Continuity" OR "Chief Information Security Officer")',
    country: "GLOBAL",
  },
  {
    label: "LinkedIn Tech Risk & Operational Resilience",
    query: 'site:linkedin.com/jobs/view ("Technology Risk" OR "IT Risk" OR "Cyber Risk" OR "Operational Resilience") ("Head" OR "Director" OR "VP" OR "Lead" OR "Manager")',
    country: "GLOBAL",
  },
  {
    label: "Indeed Resilience & CISO Jobs",
    query: '(site:indeed.com/viewjob OR site:in.indeed.com/viewjob) ("Cyber Resilience" OR "Business Continuity" OR "Technology Risk" OR "IT Risk" OR "CISO")',
    country: "GLOBAL",
  },
  {
    label: "Naukri & Global ATS Resilience Jobs",
    query: '(site:naukri.com/job-listings OR site:jobs.smartrecruiters.com OR site:apply.workable.com) ("Cyber Resilience" OR "Business Continuity" OR "Technology Risk" OR "IT Risk" OR "CISO")',
    country: "GLOBAL",
  },
  {
    label: "LinkedIn Public Hiring & Appointment Posts",
    query: '(site:linkedin.com/posts OR site:linkedin.com/pulse) ("hiring" OR "looking for" OR "joined as" OR "appointed") ("CISO" OR "Chief Resilience Officer" OR "Cyber Resilience" OR "Business Continuity" OR "Technology Risk")',
    country: "GLOBAL",
  },
  {
    label: "X Hiring Posts",
    query: 'site:x.com ("hiring" OR "looking for") ("Cyber Resilience" OR "Business Resilience" OR "CISO" OR "Chief Resilience Officer" OR "Technology Risk")',
    country: "GLOBAL",
  },
];

export const GOOGLE_NEWS_HIRING_QUERIES: Array<{ label: string; query: string; country?: "US" | "IN" | "GLOBAL" }> = [
  {
    label: "Exec CISO & Resilience Appointments (Global)",
    query: '("appointed" OR "named" OR "joins as") ("Chief Information Security Officer" OR "Chief Resilience Officer" OR "Chief Cyber Risk Officer" OR "Head of Cyber Resilience")',
    country: "GLOBAL",
  },
  {
    label: "Executive Continuity, Risk & CIO Appointments",
    query: '("appointed" OR "named" OR "joins as" OR "hired") ("Chief Information Risk Officer" OR "Head of Business Continuity" OR "VP of Business Continuity" OR "Head of Technology Risk" OR "Chief Risk Officer" cyber)',
    country: "GLOBAL",
  },
  {
    label: "India CISO & Technology Resilience Hiring",
    query: 'India ("CISO" OR "Chief Information Security Officer" OR "Head of Cyber Resilience" OR "Business Continuity") ("appointed" OR "hiring" OR "joins as" OR "takes charge")',
    country: "IN",
  },
  {
    label: "US Cyber & Operational Resilience Hiring",
    query: '("Chief Resilience Officer" OR "VP of Cyber Resilience" OR "Chief Information Risk Officer" OR "Head of Business Continuity") ("hiring" OR "named" OR "appointed" OR "joins as")',
    country: "US",
  },
];

const NON_TECH_RESILIENCE_DISQUALIFIERS =
  /\b(climate\s+resilience|coastal\s+resilience|urban\s+resilience|flood\s+resilience|ecological\s+resilience|mental\s+health\s+resilience|youth\s+resilience|community\s+resilience|trauma\s+resilience|agricultural\s+resilience|food\s+system\s+resilience|soil\s+resilience|disaster\s+relief\s+volunteer)\b/i;

const FALSE_CRO_DISQUALIFIERS =
  /\b(chief\s+revenue\s+officer|revenue\s+operations|revops|sales\s+pipeline|quota\s+attainment|contract\s+research\s+organization|clinical\s+research\s+organization|conversion\s+rate\s+optimization|chief\s+research\s+officer)\b/i;

const FALSE_CIO_DISQUALIFIERS =
  /\b(chief\s+investment\s+officer|portfolio\s+management|hedge\s+fund|private\s+equity\s+investments|chief\s+impact\s+officer|chief\s+innovation\s+officer)\b/i;

const TECH_CYBER_RISK_SIGNALS =
  /\b(cyber|information\s+security|infosec|it\s+risk|technology\s+risk|operational\s+resilience|business\s+continuity|disaster\s+recovery|dora|nis2|iso\s*22301|iso\s*27001|nist|soc\s*2|ransomware|zero\s+trust|cloud\s+infrastructure|enterprise\s+risk|ciso|ciro)\b/i;

const DOMAIN_FALLBACK_PATTERNS: Array<{
  rx: RegExp;
  domain: string;
  family: HiringRoleFamily;
}> = [
  { rx: /\bcyber\s+resilience\b/i, domain: "Cyber Resilience", family: "cyber_resilience" },
  { rx: /\btechnology\s+resilience\b/i, domain: "Technology Resilience", family: "technology_resilience" },
  { rx: /\bit\s+resilience\b/i, domain: "IT Resilience", family: "it_resilience" },
  { rx: /\benterprise\s+resilience\b/i, domain: "Enterprise Resilience", family: "enterprise_resilience" },
  { rx: /\bbusiness\s+resilience\b/i, domain: "Business Resilience", family: "business_resilience" },
  { rx: /\bit\s+service\s+continuity\b/i, domain: "IT Service Continuity", family: "it_service_continuity" },
  { rx: /\bbusiness\s+continuity\b/i, domain: "Business Continuity", family: "business_continuity" },
  { rx: /\benterprise\s+risk(?:\s+management)?\b/i, domain: "Enterprise Risk Management", family: "enterprise_risk_management" },
  { rx: /\btechnology\s+risk\b/i, domain: "Technology Risk", family: "technology_risk" },
  { rx: /\bit\s+risk\b/i, domain: "IT Risk", family: "it_risk" },
  { rx: /\bcyber\s+risk\b/i, domain: "Cyber Risk", family: "cyber_risk" },
];

export function inferSeniorityFromTitle(title: string): HiringSeniorityTier {
  const norm = normalizeRoleText(title);
  if (
    /\b(chief\s+[a-z\s]*officer|deputy\s+(?:chief|ciso|cio|cro)|ciso|ciro)\b/.test(norm) ||
    /\b(cro|cio)\b/.test(norm)
  ) {
    return "c_suite";
  }
  if (
    /\b(global\s+head|regional\s+head|group\s+head|head\s+of|evp|svp|avp|vice\s+president|executive\s+vice\s+president|senior\s+vice\s+president|associate\s+vice\s+president|assistant\s+vice\s+president)\b/.test(
      norm,
    ) ||
    /\bvp\b/.test(norm)
  ) {
    return "vp_head";
  }
  if (/\b(senior\s+director|executive\s+director|associate\s+director|director|general\s+manager|gm)\b/.test(norm)) {
    return "director_gm";
  }
  if (/\b(senior\s+[a-z\s]*manager|manager|lead)\b/.test(norm)) {
    return "manager_lead";
  }
  return "architect_specialist";
}

export type RoleMatchResult = {
  matched: boolean;
  canonicalTitle: string;
  roleFamily: HiringRoleFamily | null;
  seniorityTier: HiringSeniorityTier | null;
  needsLlmVerification: boolean;
  disqualifiedReason: string;
  score: number;
};

export function matchHiringRole(
  rawTitle: string,
  contextText = "",
  signalKind: "job_listing" | "linkedin_hiring_post" | "x_hiring_post" | "career_page_job" | "exec_hire_news" = "job_listing",
): RoleMatchResult {
  const titleClean = rawTitle.trim();
  const titleNorm = normalizeRoleText(titleClean);
  const combined = `${titleClean}\n${contextText.slice(0, 3000)}`;

  if (NON_TECH_RESILIENCE_DISQUALIFIERS.test(combined)) {
    return {
      matched: false,
      canonicalTitle: "",
      roleFamily: null,
      seniorityTier: null,
      needsLlmVerification: false,
      disqualifiedReason: "Non-cyber/non-IT resilience domain.",
      score: 0,
    };
  }

  if (FALSE_CRO_DISQUALIFIERS.test(combined) && !/\bchief\s+(?:risk|information\s+risk|cyber\s+risk|resilience|information\s+security)\s+officer\b/i.test(combined)) {
    return {
      matched: false,
      canonicalTitle: "",
      roleFamily: null,
      seniorityTier: null,
      needsLlmVerification: false,
      disqualifiedReason: "CRO refers to Revenue/Research rather than Risk Officer.",
      score: 0,
    };
  }

  if (FALSE_CIO_DISQUALIFIERS.test(combined) && !/\bchief\s+information\s+officer\b/i.test(combined)) {
    return {
      matched: false,
      canonicalTitle: "",
      roleFamily: null,
      seniorityTier: null,
      needsLlmVerification: false,
      disqualifiedReason: "CIO refers to Investment/Innovation rather than Information Officer.",
      score: 0,
    };
  }

  const isSocialOrNews =
    signalKind === "linkedin_hiring_post" ||
    signalKind === "x_hiring_post" ||
    signalKind === "exec_hire_news";

function escapeRoleRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasWholeRolePhrase(haystackNorm: string, phraseNorm: string): boolean {
  if (!haystackNorm || !phraseNorm) return false;
  if (haystackNorm === phraseNorm) return true;
  return new RegExp(`(?:^|\\s)${escapeRoleRegex(phraseNorm)}(?:$|\\s)`).test(haystackNorm);
}

  // 1. Exact or word-boundary phrase match against full 240+ catalog
  for (const role of SORTED_CATALOG_LONGEST_FIRST) {
    // Strip optional "of" / "," variation when matching (e.g., "VP Cyber Resilience" vs "VP of Cyber Resilience")
    const noOfRole = role.normalizedTitle.replace(/\bof\s+/g, "");
    const noOfTitle = titleNorm.replace(/\bof\s+/g, "");
    if (
      hasWholeRolePhrase(titleNorm, role.normalizedTitle) ||
      hasWholeRolePhrase(noOfTitle, noOfRole)
    ) {
      const ambiguous =
        role.isAmbiguousAcronym && !TECH_CYBER_RISK_SIGNALS.test(combined);
      return {
        matched: true,
        canonicalTitle: role.canonicalTitle,
        roleFamily: role.roleFamily,
        seniorityTier: role.seniorityTier,
        needsLlmVerification: isSocialOrNews || ambiguous,
        disqualifiedReason: "",
        score: role.seniorityTier === "c_suite" ? 95 : role.seniorityTier === "vp_head" ? 88 : 80,
      };
    }
  }

  // 2. Compact C-suite acronym shortcuts in job titles (e.g., "Global CISO", "Interim CISO", "VP / CISO")
  if (/\bciso\b/i.test(titleClean)) {
    const isDeputy = /\bdeputy\b/i.test(titleClean);
    return {
      matched: true,
      canonicalTitle: isDeputy ? "Deputy CISO" : "Chief Information Security Officer (CISO)",
      roleFamily: "c_suite_executive",
      seniorityTier: "c_suite",
      needsLlmVerification: isSocialOrNews,
      disqualifiedReason: "",
      score: 94,
    };
  }
  if (/\bciro\b/i.test(titleClean)) {
    return {
      matched: true,
      canonicalTitle: "Chief Information Risk Officer (CIRO)",
      roleFamily: "c_suite_executive",
      seniorityTier: "c_suite",
      needsLlmVerification: isSocialOrNews,
      disqualifiedReason: "",
      score: 92,
    };
  }
  if (/\b(cio|cro)\b/i.test(titleClean) && !isSocialOrNews) {
    const isCro = /\bcro\b/i.test(titleClean);
    const isDeputy = /\bdeputy\b/i.test(titleClean);
    return {
      matched: true,
      canonicalTitle: isCro
        ? isDeputy
          ? "Deputy CRO"
          : "Chief Risk Officer (CRO)"
        : isDeputy
          ? "Deputy CIO"
          : "Chief Information Officer (CIO)",
      roleFamily: "c_suite_executive",
      seniorityTier: "c_suite",
      needsLlmVerification: !TECH_CYBER_RISK_SIGNALS.test(combined),
      disqualifiedReason: "",
      score: 82,
    };
  }

  // 3. Domain cluster fallback on title or social body (e.g., "VP - Cyber Resilience (Americas)")
  const searchSpace = isSocialOrNews ? combined : titleClean;
  for (const fallback of DOMAIN_FALLBACK_PATTERNS) {
    if (fallback.rx.test(searchSpace)) {
      const seniority = inferSeniorityFromTitle(titleClean || combined.slice(0, 140));
      return {
        matched: true,
        canonicalTitle: titleClean.slice(0, 140) || fallback.domain,
        roleFamily: fallback.family,
        seniorityTier: seniority,
        needsLlmVerification: isSocialOrNews || fallback.family === "enterprise_risk_management",
        disqualifiedReason: "",
        score: seniority === "c_suite" ? 90 : seniority === "vp_head" ? 84 : 74,
      };
    }
  }

  // 4. For social/news items mentioning explicit CISO / Chief Resilience Officer in body
  if (
    isSocialOrNews &&
    /\b(chief\s+information\s+security\s+officer|ciso|chief\s+resilience\s+officer|chief\s+cyber\s+risk\s+officer|chief\s+technology\s+risk\s+officer|chief\s+information\s+risk\s+officer|ciro|chief\s+risk\s+officer|chief\s+infrastructure\s+officer)\b/i.test(
      combined,
    )
  ) {
    return {
      matched: true,
      canonicalTitle: titleClean.slice(0, 140) || "Executive Cyber Resilience / Risk Role",
      roleFamily: "c_suite_executive",
      seniorityTier: "c_suite",
      needsLlmVerification: true,
      disqualifiedReason: "",
      score: 86,
    };
  }

  return {
    matched: false,
    canonicalTitle: "",
    roleFamily: null,
    seniorityTier: null,
    needsLlmVerification: false,
    disqualifiedReason: "No matching cyber resilience, continuity, risk, or target executive role.",
    score: 0,
  };
}

const TECH_AND_COMPLIANCE_RULES: Array<[RegExp, string]> = [
  [/\brubrik\b/i, "Rubrik"],
  [/\bcohesity\b/i, "Cohesity"],
  [/\bveeam\b/i, "Veeam"],
  [/\bzerto\b/i, "Zerto"],
  [/\bcommvault\b/i, "Commvault"],
  [/\bpowerprotect|cyber\s+recovery\s+vault\b/i, "Dell PowerProtect"],
  [/\bservicenow\b/i, "ServiceNow"],
  [/\barcher\b/i, "RSA Archer"],
  [/\bfusion\s+risk\b/i, "Fusion Risk Management"],
  [/\bmetricstream\b/i, "MetricStream"],
  [/\bonetrust\b/i, "OneTrust"],
  [/\bcrowdstrike\b/i, "CrowdStrike"],
  [/\bpalo\s+alto|cortex\b/i, "Palo Alto"],
  [/\bwiz\b/i, "Wiz"],
  [/\bsplunk\b/i, "Splunk"],
  [/\bsentinel\b/i, "Microsoft Sentinel"],
  [/\bdora\b/i, "DORA"],
  [/\bnis\s*2\b/i, "NIS2"],
  [/\biso\s*22301\b/i, "ISO 22301"],
  [/\biso\s*27001\b/i, "ISO 27001"],
  [/\bnist\b/i, "NIST"],
  [/\bsoc\s*2\b/i, "SOC 2"],
  [/\brbi\b/i, "RBI"],
  [/\bsebi\b/i, "SEBI"],
  [/\bffiec\b/i, "FFIEC"],
  [/\bapra\s*cps\s*230\b/i, "APRA CPS 230"],
  [/\bclean\s*room|cleanroom\b/i, "Cleanroom Recovery"],
  [/\bimmutable\b/i, "Immutable Backup"],
  [/\bransomware\b/i, "Ransomware Recovery"],
  [/\bzero\s+trust\b/i, "Zero Trust"],
  [/\bdisaster\s+recovery|\bdr\s+drill/i, "Disaster Recovery"],
];

export function extractHiringTechTags(text: string): string[] {
  const found: string[] = [];
  for (const [rx, label] of TECH_AND_COMPLIANCE_RULES) {
    if (rx.test(text) && !found.includes(label)) {
      found.push(label);
    }
    if (found.length >= 10) break;
  }
  return found;
}
