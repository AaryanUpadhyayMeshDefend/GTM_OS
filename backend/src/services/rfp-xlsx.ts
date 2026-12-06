import * as XLSX from "xlsx";
import {
  buildDeterministicNoticeKey,
  canonicalizeRfpUrl,
  computeCanonicalUrlHash,
  computeIsLateDiscovery,
  ContactEntrySchema,
  countryCodeToExcelLabel,
  normalizeRfpCountry,
  parseDeadlineWithTimezone,
  RFP_XLSX_HEADERS,
  sanitizeSpreadsheetCell,
  SubmissionChannelSchema,
  type ContactEntry,
  type DeadlineHistoryEntry,
  type FitRoute,
  type NoticeStage,
  type PortalStatus,
  type RequirementClause,
  type RfpCountry,
  type RfpOpportunityRecord,
  type RfpXlsxHeader,
  type SubmissionChannel,
  type VerificationTier,
} from "../lib/rfp-contracts.js";

export type ParsedRfpImportRow = Omit<RfpOpportunityRecord, "id" | "created_at" | "updated_at"> & {
  id?: string;
  created_at?: Date | string;
  updated_at?: Date | string;
};

export type ParseRfpWorkbookOptions = {
  /** Override discovery timestamp used when Late Discovery column is blank. */
  firstSeenAt?: Date;
  /** Optional fallback country when a row omits Country and text/URLs are ambiguous. */
  fallbackCountry?: RfpCountry;
};

function normalizeHeaderKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const HEADER_ALIAS_MAP: Record<string, RfpXlsxHeader> = (() => {
  const entries: Array<[RfpXlsxHeader, string[]]> = [
    [
      "Buyer Organization",
      [
        "buyer organization",
        "buyer org",
        "buyer",
        "buyer procuring organization",
        "procuring entity",
        "procuring organization",
        "organization",
        "agency",
        "customer agency",
        "client",
      ],
    ],
    ["Country", ["country", "jurisdiction", "market", "region"]],
    [
      "Opportunity Title",
      [
        "opportunity title",
        "title",
        "rfp title",
        "tender title",
        "solicitation title",
        "opportunity",
        "project title",
        "subject",
      ],
    ],
    [
      "Notice / Tender ID",
      [
        "notice tender id",
        "stable notice id",
        "notice id",
        "tender id",
        "bid number",
        "bid id",
        "solicitation id",
        "solicitation number",
        "rfp id",
        "reference number",
        "ref no",
        "gem bid number",
        "rup id",
      ],
    ],
    [
      "Issue / Publish Date",
      [
        "issue publish date",
        "issue date",
        "publish date",
        "published date",
        "posted date",
        "release date",
        "date issued",
      ],
    ],
    [
      "Late Discovery",
      [
        "late discovery",
        "late discovery flag",
        "is late discovery",
        "late flag",
        "late",
        "discovery timing",
      ],
    ],
    [
      "Bid Deadline",
      [
        "bid deadline",
        "deadline",
        "submission deadline",
        "due date",
        "closing date",
        "response deadline",
        "bid end date",
      ],
    ],
    [
      "Budget / EMD",
      [
        "budget emd",
        "budget",
        "emd",
        "estimated value",
        "estimated budget",
        "budget estimated value emd",
        "contract value",
        "value emd",
        "pagu hps",
      ],
    ],
    [
      "Verified Portal Status",
      [
        "verified portal status",
        "verified status",
        "verified status summary",
        "portal status",
        "status",
        "current status",
      ],
    ],
    [
      "Notice Stage",
      ["notice stage", "stage", "procurement stage", "notice type", "tender stage"],
    ],
    [
      "Official Source URL",
      [
        "official source url",
        "official url",
        "official portal url",
        "primary source url",
        "official primary source url",
        "source url",
        "portal url",
      ],
    ],
    [
      "Aggregator / Discovery URL",
      [
        "aggregator discovery url",
        "aggregator url",
        "discovery url",
        "secondary url",
        "additional source url",
        "mirror url",
      ],
    ],
    [
      "Verification Tier & Notes",
      [
        "verification tier notes",
        "verification tier",
        "verification flag notes",
        "verification flag",
        "verification status",
        "source verification",
        "tier",
      ],
    ],
    [
      "Verified Requirements / Scope",
      [
        "verified requirements scope",
        "verified requirements",
        "requirements verified",
        "requirements",
        "scope",
        "scope of work",
        "technical requirements",
      ],
    ],
    [
      "Stated Tech / Incumbent",
      [
        "stated tech incumbent",
        "stated tech",
        "tech incumbent",
        "incumbent tech stack",
        "technology stack",
        "estate tech incumbent",
      ],
    ],
    [
      "Buyer Team & Contacts",
      [
        "buyer team contacts",
        "buyer team",
        "contacts",
        "contacts display",
        "points of contact",
        "poc",
        "procurement contact",
        "people to contact",
      ],
    ],
    [
      "MeshDefend Fit & Route",
      [
        "meshdefend fit route",
        "meshdefend fit analysis",
        "meshdefend fit",
        "fit route",
        "fit analysis",
        "resoc fit",
      ],
    ],
    [
      "Technical & Eligibility Risks",
      [
        "technical eligibility risks",
        "eligibility risks",
        "technical risks",
        "risks",
        "compliance eligibility risks",
        "eligibility flags",
      ],
    ],
    [
      "Outreach Rationale & Procurement Route",
      [
        "outreach rationale procurement route",
        "outreach rationale",
        "procurement route",
        "submission channel",
        "bid route rationale",
        "next action rationale",
      ],
    ],
  ];

  const map: Record<string, RfpXlsxHeader> = {};
  for (const [canonical, aliases] of entries) {
    map[normalizeHeaderKey(canonical)] = canonical;
    for (const alias of aliases) {
      map[normalizeHeaderKey(alias)] = canonical;
    }
  }
  return map;
})();

function stripSpreadsheetFormulaGuard(val: string): string {
  if (val.length >= 2 && val[0] === "'" && /^[=+\-@\t\r]/.test(val[1])) {
    return val.slice(1);
  }
  return val;
}

function cellValueToString(val: unknown): string {
  if (val === null || val === undefined) return "";
  if (val instanceof Date) {
    if (Number.isNaN(val.getTime())) return "";
    const iso = val.toISOString();
    return iso.endsWith("T00:00:00.000Z")
      ? iso.slice(0, 10)
      : `${iso.slice(0, 16).replace("T", " ")} UTC`;
  }
  return stripSpreadsheetFormulaGuard(String(val));
}

function findHeaderRow(rows: unknown[][]): {
  headerIndex: number;
  columnMap: Map<number, RfpXlsxHeader>;
  extraHeaders: Map<number, string>;
} {
  let bestIdx = 0;
  let bestScore = -1;
  let bestColMap = new Map<number, RfpXlsxHeader>();
  let bestExtra = new Map<number, string>();

  const scanLimit = Math.min(rows.length, 6);
  for (let r = 0; r < scanLimit; r++) {
    const row = rows[r] ?? [];
    const colMap = new Map<number, RfpXlsxHeader>();
    const extra = new Map<number, string>();
    const usedCanonical = new Set<RfpXlsxHeader>();

    for (let c = 0; c < row.length; c++) {
      const rawHeader = cellValueToString(row[c]).trim();
      if (!rawHeader) continue;
      const mapped = HEADER_ALIAS_MAP[normalizeHeaderKey(rawHeader)];
      if (mapped && !usedCanonical.has(mapped)) {
        colMap.set(c, mapped);
        usedCanonical.add(mapped);
      } else {
        extra.set(c, rawHeader);
      }
    }

    if (colMap.size > bestScore) {
      bestScore = colMap.size;
      bestIdx = r;
      bestColMap = colMap;
      bestExtra = extra;
    }
    if (colMap.size >= 15) break;
  }

  return { headerIndex: bestIdx, columnMap: bestColMap, extraHeaders: bestExtra };
}

function inferCountryFromRowSignals(
  rawCountry: string,
  officialUrl: string,
  aggregatorUrl: string,
  noticeId: string,
  buyerOrg: string,
  title: string,
  fallback: RfpCountry,
): RfpCountry {
  const direct = normalizeRfpCountry(rawCountry);
  if (direct) return direct;

  const hay = `${officialUrl} ${aggregatorUrl} ${noticeId} ${buyerOrg} ${title}`.toLowerCase();
  if (
    /gem\.gov\.in|\.gov\.in|\.nic\.in|\bgem\/\d{4}\/|\b(india|nielit|cert-in|meity|inr|crore|lakh)\b/.test(
      hay,
    )
  ) {
    return "IN";
  }
  if (
    /\.go\.id|\b(inaproc|sirup|lkpp|lpse|pengadaan|kementerian|pemerintah|pusintek|wib|wita|wit|idr)\b/.test(
      hay,
    )
  ) {
    return "ID";
  }
  if (/sam\.gov|\.gov\b|bidnetdirect|\b(pst|pdt|est|edt|usd|county|city of|state of)\b/.test(hay)) {
    return "US";
  }
  return fallback;
}

function parseTitleAndOriginal(rawTitle: string): { title: string; originalTitle: string } {
  const cleaned = rawTitle.trim();
  const match = cleaned.match(/^(.*?)\s*\[Original:\s*([^\]]+)\]\s*$/i);
  if (match) {
    return {
      title: match[1].trim() || cleaned,
      originalTitle: match[2].trim(),
    };
  }
  return { title: cleaned, originalTitle: "" };
}

function inferBudgetVerified(rawBudget: string): boolean {
  const trimmed = rawBudget.trim();
  if (!trimmed) return false;
  if (
    /\b(not\s+(?:publicly\s+)?(?:disclosed|verified|specified|stated|available|provided)|unverified|unknown|tbd|n\/?a|none|pending)\b/i.test(
      trimmed,
    )
  ) {
    return false;
  }
  return /(?:\$|₹|rs\.?|inr|usd|rp\.?|idr|lakh|crore|miliar|juta|emd|budget|pagu|hps)\s*[\d,.]+|\d[\d,.]*\s*(?:usd|inr|idr|lakh|crore|million|miliar|juta)/i.test(
    trimmed,
  );
}

function inferPortalStatus(summary: string, deadlineUtc: Date | null): PortalStatus {
  const low = summary.toLowerCase();
  if (!low) {
    return deadlineUtc && deadlineUtc.getTime() < Date.now() ? "deadline_passed" : "unknown";
  }
  if (/\b(cancel(?:led|ed)?|withdrawn|annulled|discontinued)\b/.test(low)) return "cancelled";
  if (/\b(deadline[\s_-]*passed|closed|expired|ended|submission closed)\b/.test(low)) {
    return "deadline_passed";
  }
  if (/\b(unverified[\s_-]*timeout|timed?\s*out|unreachable|403|503|blocked)\b/.test(low)) {
    return "unverified_timeout";
  }
  if (deadlineUtc && deadlineUtc.getTime() < Date.now()) {
    return "deadline_passed";
  }
  if (/\b(open|active|live|accepting|ongoing|continuous|aktif)\b/.test(low)) {
    return "open";
  }
  return "unknown";
}

function parseNoticeStage(rawStage: string, title: string): NoticeStage {
  const norm = rawStage.trim().toUpperCase();
  if (norm === "PLAN_RUP" || /\b(PLAN_RUP|RUP|SIRUP|RENCANA|PLAN)\b/.test(norm)) {
    return "PLAN_RUP";
  }
  if (norm === "RFI" || /\b(RFI|REQUEST FOR INFORMATION|SOURCES SOUGHT|MARKET RESEARCH)\b/.test(norm)) {
    return "RFI";
  }
  if (norm === "ACTIVE_TENDER" || /\b(ACTIVE_TENDER|ACTIVE|RFP|RFQ|IFB|TENDER|BID)\b/.test(norm)) {
    return "ACTIVE_TENDER";
  }
  if (/\b(RFI|REQUEST FOR INFORMATION|SOURCES SOUGHT)\b/i.test(title)) return "RFI";
  if (/\b(RUP|SIRUP|RENCANA UMUM)\b/i.test(title)) return "PLAN_RUP";
  return "ACTIVE_TENDER";
}

function parseVerificationTier(
  rawCell: string,
  officialSourceUrl: string,
): { tier: VerificationTier; notes: string } {
  const trimmed = rawCell.trim();
  const prefixMatch = trimmed.match(
    /^(PRIMARY_VERIFIED|BUYER_ATTRIBUTED|AGGREGATOR_ONLY)(?:\s*[—\-:|]+\s*(.*))?$/i,
  );
  if (prefixMatch) {
    return {
      tier: prefixMatch[1].toUpperCase() as VerificationTier,
      notes: (prefixMatch[2] ?? "").trim(),
    };
  }

  let tier: VerificationTier = "AGGREGATOR_ONLY";
  if (/primary[\s_-]*verified|official\s+portal\s+verified/i.test(trimmed)) {
    tier = "PRIMARY_VERIFIED";
  } else if (/buyer[\s_-]*attributed|buyer\s+confirmed/i.test(trimmed)) {
    tier = "BUYER_ATTRIBUTED";
  } else if (/aggregator[\s_-]*only|unverified/i.test(trimmed)) {
    tier = "AGGREGATOR_ONLY";
  } else {
    const canonicalOfficial = canonicalizeRfpUrl(officialSourceUrl);
    if (
      canonicalOfficial &&
      /\.(gov|mil|edu)(\/|$)|\.(gov|nic|ac)\.in(\/|$)|\.go\.id(\/|$)|inaproc\.id|lkpp\.go\.id|sam\.gov/i.test(
        canonicalOfficial,
      )
    ) {
      tier = "PRIMARY_VERIFIED";
    } else if (canonicalOfficial) {
      tier = "BUYER_ATTRIBUTED";
    }
  }
  return { tier, notes: trimmed };
}

const TECH_TAG_PATTERNS: Array<[string, RegExp]> = [
  ["SOC", /\b(?:24x7\s+)?soc\b|security operations cent(?:er|re)/i],
  ["SIEM", /\bsiem\b|splunk|sentinel|qradar|elastic security/i],
  ["MDR", /\bmdr\b|managed detection/i],
  ["EDR", /\bedr\b|crowdstrike|defender for endpoint|sentinelone/i],
  ["XDR", /\bxdr\b/i],
  ["SOAR", /\bsoar\b/i],
  ["Firewall", /\bfirewall\b|ngfw|palo alto|fortinet|fortigate|cisco asa/i],
  ["Zero Trust", /\bzero[\s-]?trust\b|\bztna\b/i],
  ["IAM", /\biam\b|identity and access|active directory|entra/i],
  ["PAM", /\bpam\b|privileged access/i],
  ["Backup & Recovery", /\bbackup\b|veeam|rubrik|cohesity|commvault/i],
  ["Immutable Backups", /\bimmutable\b/i],
  ["Disaster Recovery", /\bdisaster recovery\b|\bdr\b|\bpemulihan bencana\b/i],
  ["Cloud Security", /\bcloud security\b|\bcspm\b|\bcnapp\b/i],
  ["M365 / Azure", /\bm365\b|microsoft 365|office 365|\bazure\b/i],
  ["AWS", /\baws\b|amazon web services/i],
  ["VAPT / Penetration Testing", /\bvapt\b|penetration test|pentest/i],
  ["Vulnerability Management", /\bvulnerability\b|\bqualys\b|\btenable\b|\bnessus\b/i],
  ["ISO 27001", /\biso[\s/-]*27001\b/i],
  ["NIST", /\bnist\b/i],
  ["Ransomware Readiness", /\bransomware\b|\bcyber resilience\b/i],
  ["WAF", /\bwaf\b|web application firewall/i],
  ["OT / SCADA", /\bot\b|\bscada\b|\bics\b/i],
];

function extractTechTags(text: string): string[] {
  const tags: string[] = [];
  for (const [label, re] of TECH_TAG_PATTERNS) {
    if (re.test(text)) tags.push(label);
  }
  return tags;
}

function extractIncumbentName(statedTechIncumbent: string): string {
  const m = statedTechIncumbent.match(/incumbent\s*:\s*([^;|.]+)/i);
  if (!m) return "";
  const val = m[1].trim();
  if (/^(?:not\s+disclosed|unknown|none|n\/?a|tbd)$/i.test(val)) return "";
  return val;
}

function parseContactsCell(rawCell: string, officialUrl: string): {
  buyerTeam: string;
  contactsDisplay: string;
  contactsJson: ContactEntry[];
} {
  const trimmed = rawCell.trim();
  if (!trimmed) {
    return { buyerTeam: "", contactsDisplay: "", contactsJson: [] };
  }

  let buyerTeam = "";
  let contactsDisplay = "";

  const parts = trimmed.split(/\s*\|\s*/);
  const contactParts: string[] = [];
  for (const part of parts) {
    if (/^team\s*:/i.test(part)) {
      buyerTeam = part.replace(/^team\s*:\s*/i, "").trim();
    } else if (/^contacts?\s*:/i.test(part)) {
      contactParts.push(part.replace(/^contacts?\s*:\s*/i, "").trim());
    } else {
      contactParts.push(part.trim());
    }
  }
  contactsDisplay = contactParts.filter(Boolean).join(" | ");
  if (!buyerTeam && !contactsDisplay) {
    contactsDisplay = trimmed;
  }

  const contactsJson: ContactEntry[] = [];
  for (const seg of contactsDisplay.split(/\s*\|\s*/).filter(Boolean)) {
    const emailMatch = seg.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
    const phoneMatch = seg.match(/(?:\+?\d[\d\s()-]{6,}\d)/);
    if (/corporate\s+directory\s+only|do\s+not\s+bypass/i.test(seg)) {
      const nameRole = seg.split(/\[|\(/)[0].trim();
      const [name, role] = nameRole.split(/\s*[—–-]\s*/);
      const parsed = ContactEntrySchema.safeParse({
        kind: "corporate_directory_only",
        name: (name || nameRole || "Directory Contact").trim(),
        role: (role || "").trim(),
        ...(emailMatch ? { email: emailMatch[0] } : {}),
        ...(phoneMatch ? { phone: phoneMatch[0].trim() } : {}),
        source_url: canonicalizeRfpUrl(officialUrl),
        do_not_bypass_procurement: true,
        notes: seg,
      });
      if (parsed.success) contactsJson.push(parsed.data);
    } else if (/verified\s+rfp\s+contact/i.test(seg) || emailMatch) {
      const nameRole = seg.split(/\[|\(/)[0].trim();
      const [roleOrName, secondPart] = nameRole.split(/\s*[—–-]\s*/);
      const parsed = ContactEntrySchema.safeParse({
        kind: "verified_rfp_contact",
        name: (secondPart || roleOrName || "Procurement Contact").trim(),
        role: (secondPart ? roleOrName : "Procurement Desk").trim(),
        ...(emailMatch ? { email: emailMatch[0] } : {}),
        ...(phoneMatch ? { phone: phoneMatch[0].trim() } : {}),
        source_url: canonicalizeRfpUrl(officialUrl),
        portal_verified: true,
        notes: seg,
      });
      if (parsed.success) contactsJson.push(parsed.data);
    } else {
      const roleOnly = seg.split(/\[|\(/)[0].trim();
      const parsed = ContactEntrySchema.safeParse({
        kind: "unverified_role_target",
        role: roleOnly || "Procurement Officer",
        department: buyerTeam,
        notes: seg,
      });
      if (parsed.success) contactsJson.push(parsed.data);
    }
  }

  return { buyerTeam, contactsDisplay, contactsJson };
}

function parseFitCell(rawCell: string): {
  fitRoute: FitRoute;
  fitScore: number;
  fitAnalysis: string;
} {
  const trimmed = rawCell.trim();
  if (!trimmed) {
    return { fitRoute: "DIRECT_BID", fitScore: 0, fitAnalysis: "" };
  }

  const bracketMatch = trimmed.match(
    /^\[(DIRECT_BID|MSP_PARTNER_COSELL|RESELLER_ADJACENCY|ARCHIVED_NO_FIT)(?:\s*\((\d{1,3})\/100\))?\]\s*(.*)$/is,
  );
  if (bracketMatch) {
    const scoreNum = bracketMatch[2] ? Math.min(100, Math.max(0, Number(bracketMatch[2]))) : 0;
    return {
      fitRoute: bracketMatch[1].toUpperCase() as FitRoute,
      fitScore: scoreNum,
      fitAnalysis: bracketMatch[3].trim(),
    };
  }

  let fitRoute: FitRoute = "DIRECT_BID";
  if (/MSP_PARTNER_COSELL|partner|co-?sell|consortium|local\s+si/i.test(trimmed)) {
    fitRoute = "MSP_PARTNER_COSELL";
  } else if (/RESELLER_ADJACENCY|reseller|adjacent/i.test(trimmed)) {
    fitRoute = "RESELLER_ADJACENCY";
  } else if (/ARCHIVED_NO_FIT|no[\s_-]*fit|out[\s_-]*of[\s_-]*scope/i.test(trimmed)) {
    fitRoute = "ARCHIVED_NO_FIT";
  }

  const scoreMatch = trimmed.match(/\b(?:score\s*:\s*)?(\d{1,3})\s*\/\s*100\b/i);
  const fitScore = scoreMatch ? Math.min(100, Math.max(0, Number(scoreMatch[1]))) : 0;
  return { fitRoute, fitScore, fitAnalysis: trimmed };
}

function extractEligibilityFlags(
  risksText: string,
  country: RfpCountry,
  isLateDiscovery: boolean,
  verificationTier: VerificationTier,
  rawLanguage: string,
): string[] {
  const flags = new Set<string>();
  const hay = risksText.toLowerCase();
  if (/local\s+(?:entity|pt|presence|content)|non-resident|make-in-india|class-i|sikap|nib\b/.test(hay)) {
    flags.add("LOCAL_ENTITY_REQUIRED");
  }
  if (/oem\s+authori|maf\b|manufacturer/.test(hay)) flags.add("OEM_AUTHORIZATION");
  if (/turnover|revenue|net\s*worth/.test(hay)) flags.add("TURNOVER_REQUIREMENT");
  if (/past\s+performance|experience|prior\s+government/.test(hay)) flags.add("PAST_PERFORMANCE");
  if (/cert-?in|iso\s*27001|soc\s*2|fedramp|cmmc|empanel/.test(hay)) {
    flags.add("CERTIFICATION_REQUIRED");
  }
  if (/clearance|itar|fedramp/.test(hay)) flags.add("CLEARANCE_REQUIRED");
  if (/registration|gem\s+seller|sam\.gov|bidnet|inaproc|spse/.test(hay)) {
    flags.add("PORTAL_REGISTRATION");
  }
  if (/emd\b|bid\s+bond|bank\s+guarantee/.test(hay)) flags.add("BOND_EMD_REQUIRED");
  if (isLateDiscovery || /late\s+discovery/.test(hay)) flags.add("LATE_DISCOVERY");
  if (verificationTier === "AGGREGATOR_ONLY") flags.add("UNVERIFIED_AGGREGATOR");
  if (country === "ID" || rawLanguage === "id" || /bahasa\s+indonesia/.test(hay)) {
    flags.add("LANGUAGE_BARRIER_ID");
  }
  return [...flags];
}

function parseProcurementAndRationale(
  rawCell: string,
  officialSourceUrl: string,
  aggregatorUrl: string,
  risksText: string,
): {
  procurementRoute: string;
  outreachRationale: string;
  submissionChannel: SubmissionChannel;
} {
  const trimmed = rawCell.trim();
  let procurementRoute = "";
  let outreachRationale = "";

  if (trimmed) {
    const parts = trimmed.split(/\s*\|\s*/);
    const rationaleParts: string[] = [];
    for (const part of parts) {
      if (/^route\s*:/i.test(part)) {
        procurementRoute = part.replace(/^route\s*:\s*/i, "").trim();
      } else if (/^rationale\s*:/i.test(part)) {
        rationaleParts.push(part.replace(/^rationale\s*:\s*/i, "").trim());
      } else {
        rationaleParts.push(part.trim());
      }
    }
    outreachRationale = rationaleParts.filter(Boolean).join(" | ");
    if (!procurementRoute && !outreachRationale) {
      outreachRationale = trimmed;
    }
  }

  const portalUrl = canonicalizeRfpUrl(officialSourceUrl) || canonicalizeRfpUrl(aggregatorUrl);
  let portalName = "";
  let method: SubmissionChannel["method"] = "unknown";
  const hay = `${procurementRoute} ${portalUrl} ${outreachRationale}`.toLowerCase();

  if (/gem\.gov\.in|\bgem\b/.test(hay)) {
    portalName = "GeM (Government e-Marketplace)";
    method = "electronic_portal";
  } else if (/inaproc|spse|lkpp/.test(hay)) {
    portalName = "INAPROC / SPSE";
    method = "partner_registered";
  } else if (/sam\.gov/.test(hay)) {
    portalName = "SAM.gov";
    method = "electronic_portal";
  } else if (/bidnet/.test(hay)) {
    portalName = "BidNet Direct";
    method = "electronic_portal";
  } else if (/bonfire/.test(hay)) {
    portalName = "Bonfire Portal";
    method = "electronic_portal";
  } else if (/email|e-mail/.test(hay)) {
    method = "email";
  } else if (/sealed|physical|hard\s*copy/.test(hay)) {
    method = "sealed_physical";
  } else if (/electronic|portal/.test(hay)) {
    method = "electronic_portal";
  }

  const submissionChannel = SubmissionChannelSchema.parse({
    portal_name: portalName || procurementRoute,
    portal_url: portalUrl,
    method,
    registration_required:
      method === "electronic_portal" ||
      method === "partner_registered" ||
      /registration|gem|sam\.gov|inaproc|bidnet/i.test(hay + " " + risksText),
    local_entity_required: /local\s+(?:entity|pt)|sikap|nib|make-in-india/i.test(
      hay + " " + risksText,
    ),
    notes: procurementRoute || outreachRationale,
  });

  return { procurementRoute, outreachRationale, submissionChannel };
}

function detectLanguage(title: string, requirements: string): string {
  const hay = `${title} ${requirements}`.toLowerCase();
  if (/\b(pengadaan|layanan|keamanan|pemulihan|rencana|kementerian|pemerintah)\b/.test(hay)) {
    return "id";
  }
  return "en";
}

/**
 * Parses an `.xlsx` / `.xls` workbook buffer (first sheet) into normalized, schema-ready RFP rows.
 * Preserves lossless `raw_import_row` snapshots and enforces deterministic notice keys & URL hash fallbacks.
 */
export function parseRfpWorkbookBuffer(
  buffer: Buffer,
  options: ParseRfpWorkbookOptions = {},
): ParsedRfpImportRow[] {
  if (!buffer || buffer.length === 0) return [];

  const workbook = XLSX.read(buffer, { type: "buffer", cellDates: true });
  const firstSheetName = workbook.SheetNames[0];
  if (!firstSheetName) return [];
  const sheet = workbook.Sheets[firstSheetName];
  if (!sheet) return [];

  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    raw: true,
    defval: "",
  });
  if (rows.length <= 1) return [];

  const { headerIndex, columnMap, extraHeaders } = findHeaderRow(rows);
  if (columnMap.size === 0) return [];

  const parsedRows: ParsedRfpImportRow[] = [];
  for (let r = headerIndex + 1; r < rows.length; r++) {
    const rawArr = rows[r] ?? [];
    const hasAnyValue = rawArr.some((cell) => cellValueToString(cell).trim().length > 0);
    if (!hasAnyValue) continue;

    const canonicalCells: Partial<Record<RfpXlsxHeader, string>> = {};
    const rawImportRow: Record<string, unknown> = {};

    for (const [colIdx, canonicalHeader] of columnMap.entries()) {
      const val = cellValueToString(rawArr[colIdx]);
      canonicalCells[canonicalHeader] = val;
      rawImportRow[canonicalHeader] = val;
    }
    for (const [colIdx, extraHeader] of extraHeaders.entries()) {
      const val = cellValueToString(rawArr[colIdx]);
      if (val.trim()) {
        rawImportRow[extraHeader] = val;
      }
    }

    const buyerOrg = (canonicalCells["Buyer Organization"] ?? "").trim();
    const rawTitleCell = (canonicalCells["Opportunity Title"] ?? "").trim();
    if (!buyerOrg && !rawTitleCell) continue;

    const { title: opportunityTitle, originalTitle } = parseTitleAndOriginal(
      rawTitleCell || "Untitled Opportunity",
    );
    const officialSourceUrl = (canonicalCells["Official Source URL"] ?? "").trim();
    const aggregatorUrl = (canonicalCells["Aggregator / Discovery URL"] ?? "").trim();
    const rawNoticeId = (canonicalCells["Notice / Tender ID"] ?? "").trim();
    const rawCountry = (canonicalCells["Country"] ?? "").trim();

    const country = inferCountryFromRowSignals(
      rawCountry,
      officialSourceUrl,
      aggregatorUrl,
      rawNoticeId,
      buyerOrg,
      opportunityTitle,
      options.fallbackCountry ?? "US",
    );

    const rawDeadline = (canonicalCells["Bid Deadline"] ?? "").trim();
    const parsedDeadline = parseDeadlineWithTimezone(rawDeadline, country);

    const { tier: verificationTier, notes: verificationFlagNotes } = parseVerificationTier(
      canonicalCells["Verification Tier & Notes"] ?? "",
      officialSourceUrl,
    );

    const deadlineIsVerified =
      parsedDeadline.isVerifiedHint &&
      (verificationTier === "PRIMARY_VERIFIED" || verificationTier === "BUYER_ATTRIBUTED");

    const noticeKey = buildDeterministicNoticeKey({
      country,
      stableNoticeId: rawNoticeId,
      buyerOrg: buyerOrg || "Unknown Buyer",
      opportunityTitle,
      deadlineUtc: parsedDeadline.utc,
    });

    const issueDateText = (canonicalCells["Issue / Publish Date"] ?? "").trim();
    const issueParsed = issueDateText ? parseDeadlineWithTimezone(issueDateText, country) : null;

    const rawLate = (canonicalCells["Late Discovery"] ?? "").trim();
    const firstSeenAt = options.firstSeenAt ?? new Date();
    const isLateDiscovery = rawLate
      ? computeIsLateDiscovery({
          taggedLate: rawLate,
          deadlineUtc: /^(no|false|n|0|none)$/i.test(rawLate) ? null : parsedDeadline.utc,
          firstSeenAt,
        })
      : computeIsLateDiscovery({
          taggedLate: false,
          deadlineUtc: parsedDeadline.utc,
          firstSeenAt,
        });

    const budgetEmdText = (canonicalCells["Budget / EMD"] ?? "").trim();
    const budgetVerified = inferBudgetVerified(budgetEmdText);

    const verifiedStatusSummary = (canonicalCells["Verified Portal Status"] ?? "").trim();
    const portalStatus = inferPortalStatus(verifiedStatusSummary, parsedDeadline.utc);
    const noticeStage = parseNoticeStage(canonicalCells["Notice Stage"] ?? "", opportunityTitle);

    const canonicalUrlHash = computeCanonicalUrlHash(officialSourceUrl, aggregatorUrl);

    const requirementsVerified = (canonicalCells["Verified Requirements / Scope"] ?? "").trim();
    const rawLanguage = detectLanguage(opportunityTitle, requirementsVerified);

    const statedTechIncumbent = (canonicalCells["Stated Tech / Incumbent"] ?? "").trim();
    const techTags = extractTechTags(
      `${statedTechIncumbent} ${requirementsVerified} ${opportunityTitle}`,
    );
    const incumbentName = extractIncumbentName(statedTechIncumbent);

    const { buyerTeam, contactsDisplay, contactsJson } = parseContactsCell(
      canonicalCells["Buyer Team & Contacts"] ?? "",
      officialSourceUrl,
    );

    const { fitRoute, fitScore, fitAnalysis } = parseFitCell(
      canonicalCells["MeshDefend Fit & Route"] ?? "",
    );

    const technicalEligibilityRisks = (
      canonicalCells["Technical & Eligibility Risks"] ?? ""
    ).trim();
    const eligibilityFlags = extractEligibilityFlags(
      technicalEligibilityRisks,
      country,
      isLateDiscovery,
      verificationTier,
      rawLanguage,
    );

    const { procurementRoute, outreachRationale, submissionChannel } =
      parseProcurementAndRationale(
        canonicalCells["Outreach Rationale & Procurement Route"] ?? "",
        officialSourceUrl,
        aggregatorUrl,
        technicalEligibilityRisks,
      );

    const deadlineHistory: DeadlineHistoryEntry[] = [];
    const requirementClauses: RequirementClause[] = [];

    parsedRows.push({
      buyer_org: buyerOrg || "Unknown Buyer",
      country,
      opportunity_title: opportunityTitle,
      original_title: originalTitle,
      stable_notice_id: noticeKey.stableNoticeId,
      normalized_notice_key: noticeKey.normalizedNoticeKey,
      is_internal_key: noticeKey.isInternalKey,
      issue_date_text: issueDateText,
      issue_date_utc: issueParsed?.utc ?? null,
      first_seen_at: firstSeenAt,
      is_late_discovery: isLateDiscovery,
      bid_deadline_utc: parsedDeadline.utc,
      bid_deadline_display: parsedDeadline.display,
      bid_deadline_tz: parsedDeadline.tz,
      deadline_is_verified: deadlineIsVerified,
      deadline_history: deadlineHistory,
      budget_emd_text: budgetEmdText,
      budget_verified: budgetVerified,
      verified_status_summary: verifiedStatusSummary,
      last_checked_at: null,
      portal_status: portalStatus,
      notice_stage: noticeStage,
      official_source_url: officialSourceUrl,
      canonical_url_hash: canonicalUrlHash,
      aggregator_url: aggregatorUrl,
      verification_tier: verificationTier,
      verification_flag_notes: verificationFlagNotes,
      requirements_verified: requirementsVerified,
      requirement_clauses_json: requirementClauses,
      raw_language: rawLanguage,
      stated_tech_incumbent: statedTechIncumbent,
      tech_tags: techTags,
      incumbent_name: incumbentName,
      estate_summary: "",
      buyer_team: buyerTeam,
      contacts_json: contactsJson,
      contacts_display: contactsDisplay,
      meshdefend_fit_analysis: fitAnalysis,
      fit_route: fitRoute,
      fit_score: fitScore,
      technical_eligibility_risks: technicalEligibilityRisks,
      eligibility_flags: eligibilityFlags,
      outreach_rationale: outreachRationale,
      procurement_route: procurementRoute,
      submission_channel_json: submissionChannel,
      duplicate_candidate_of: null,
      is_bookmarked: false,
      archived_at: null,
      campaign_collection_id: null,
      version: 1,
      notes: "",
      raw_import_row: rawImportRow,
    });
  }

  return parsedRows;
}

type ExportableRfpRow = RfpOpportunityRecord | ParsedRfpImportRow;

function formatSynthesizedCell(row: ExportableRfpRow, header: RfpXlsxHeader): string {
  switch (header) {
    case "Buyer Organization":
      return row.buyer_org;
    case "Country":
      return countryCodeToExcelLabel(row.country);
    case "Opportunity Title":
      return row.original_title && row.original_title !== row.opportunity_title
        ? `${row.opportunity_title} [Original: ${row.original_title}]`
        : row.opportunity_title;
    case "Notice / Tender ID":
      return row.stable_notice_id;
    case "Issue / Publish Date":
      return row.issue_date_text;
    case "Late Discovery":
      return row.is_late_discovery ? "Yes" : "No";
    case "Bid Deadline":
      if (row.bid_deadline_display) return row.bid_deadline_display;
      if (row.bid_deadline_utc) {
        const d =
          row.bid_deadline_utc instanceof Date
            ? row.bid_deadline_utc
            : new Date(row.bid_deadline_utc);
        return Number.isNaN(d.getTime()) ? "Open / Continuous (RFI)" : d.toISOString();
      }
      return "Open / Continuous (RFI)";
    case "Budget / EMD":
      return row.budget_emd_text;
    case "Verified Portal Status":
      return row.verified_status_summary || row.portal_status;
    case "Notice Stage":
      return row.notice_stage;
    case "Official Source URL":
      return row.official_source_url;
    case "Aggregator / Discovery URL":
      return row.aggregator_url;
    case "Verification Tier & Notes":
      return row.verification_flag_notes
        ? `${row.verification_tier} — ${row.verification_flag_notes}`
        : row.verification_tier;
    case "Verified Requirements / Scope":
      return row.requirements_verified;
    case "Stated Tech / Incumbent":
      return row.stated_tech_incumbent;
    case "Buyer Team & Contacts":
      return [
        row.buyer_team ? `Team: ${row.buyer_team}` : "",
        row.contacts_display ? `Contacts: ${row.contacts_display}` : "",
      ]
        .filter(Boolean)
        .join(" | ");
    case "MeshDefend Fit & Route": {
      const prefix = `[${row.fit_route}${row.fit_score > 0 ? ` (${row.fit_score}/100)` : ""}]`;
      return row.meshdefend_fit_analysis ? `${prefix} ${row.meshdefend_fit_analysis}` : prefix;
    }
    case "Technical & Eligibility Risks":
      return row.technical_eligibility_risks;
    case "Outreach Rationale & Procurement Route":
      return [
        row.procurement_route ? `Route: ${row.procurement_route}` : "",
        row.outreach_rationale ? `Rationale: ${row.outreach_rationale}` : "",
      ]
        .filter(Boolean)
        .join(" | ");
  }
}

function isRawImportCellUnmodified(
  row: ExportableRfpRow,
  header: RfpXlsxHeader,
  rawVal: string,
): boolean {
  switch (header) {
    case "Buyer Organization":
      return rawVal.trim() === row.buyer_org.trim();
    case "Country":
      return normalizeRfpCountry(rawVal) === row.country;
    case "Opportunity Title": {
      const parsed = parseTitleAndOriginal(rawVal);
      return (
        parsed.title === row.opportunity_title.trim() &&
        parsed.originalTitle === (row.original_title ?? "").trim()
      );
    }
    case "Notice / Tender ID":
      return rawVal.trim() === row.stable_notice_id.trim();
    case "Issue / Publish Date":
      return rawVal.trim() === row.issue_date_text.trim();
    case "Late Discovery": {
      const trimmed = rawVal.trim();
      if (!trimmed) return false;
      const parsedLate = computeIsLateDiscovery({
        taggedLate: trimmed,
        deadlineUtc: /^(no|false|n|0|none)$/i.test(trimmed) ? null : row.bid_deadline_utc,
        firstSeenAt: row.first_seen_at,
      });
      return parsedLate === row.is_late_discovery;
    }
    case "Bid Deadline":
      return rawVal.trim() === row.bid_deadline_display.trim();
    case "Budget / EMD":
      return rawVal.trim() === row.budget_emd_text.trim();
    case "Verified Portal Status":
      return rawVal.trim() === row.verified_status_summary.trim();
    case "Notice Stage":
      return parseNoticeStage(rawVal, row.opportunity_title) === row.notice_stage;
    case "Official Source URL":
      return rawVal.trim() === row.official_source_url.trim();
    case "Aggregator / Discovery URL":
      return rawVal.trim() === row.aggregator_url.trim();
    case "Verification Tier & Notes": {
      const parsed = parseVerificationTier(rawVal, row.official_source_url);
      return (
        parsed.tier === row.verification_tier &&
        parsed.notes === row.verification_flag_notes.trim()
      );
    }
    case "Verified Requirements / Scope":
      return rawVal.trim() === row.requirements_verified.trim();
    case "Stated Tech / Incumbent":
      return rawVal.trim() === row.stated_tech_incumbent.trim();
    case "Buyer Team & Contacts": {
      const parsed = parseContactsCell(rawVal, row.official_source_url);
      return (
        parsed.buyerTeam === row.buyer_team.trim() &&
        parsed.contactsDisplay === row.contacts_display.trim()
      );
    }
    case "MeshDefend Fit & Route": {
      const parsed = parseFitCell(rawVal);
      return (
        parsed.fitRoute === row.fit_route &&
        parsed.fitScore === row.fit_score &&
        parsed.fitAnalysis === row.meshdefend_fit_analysis.trim()
      );
    }
    case "Technical & Eligibility Risks":
      return rawVal.trim() === row.technical_eligibility_risks.trim();
    case "Outreach Rationale & Procurement Route": {
      const parsed = parseProcurementAndRationale(
        rawVal,
        row.official_source_url,
        row.aggregator_url,
        row.technical_eligibility_risks,
      );
      return (
        parsed.procurementRoute === row.procurement_route.trim() &&
        parsed.outreachRationale === row.outreach_rationale.trim()
      );
    }
  }
}

function resolveCellValue(row: ExportableRfpRow, header: RfpXlsxHeader): string {
  const rawRecord = row.raw_import_row;
  if (rawRecord && typeof rawRecord === "object" && header in rawRecord) {
    const candidate = rawRecord[header];
    if (typeof candidate === "string" && isRawImportCellUnmodified(row, header, candidate)) {
      return sanitizeSpreadsheetCell(candidate);
    }
  }
  return sanitizeSpreadsheetCell(formatSynthesizedCell(row, header));
}

const COLUMN_WIDTHS = [
  { wch: 32 }, // Buyer Organization
  { wch: 12 }, // Country
  { wch: 42 }, // Opportunity Title
  { wch: 24 }, // Notice / Tender ID
  { wch: 16 }, // Issue / Publish Date
  { wch: 14 }, // Late Discovery
  { wch: 24 }, // Bid Deadline
  { wch: 28 }, // Budget / EMD
  { wch: 32 }, // Verified Portal Status
  { wch: 16 }, // Notice Stage
  { wch: 38 }, // Official Source URL
  { wch: 38 }, // Aggregator / Discovery URL
  { wch: 34 }, // Verification Tier & Notes
  { wch: 48 }, // Verified Requirements / Scope
  { wch: 36 }, // Stated Tech / Incumbent
  { wch: 38 }, // Buyer Team & Contacts
  { wch: 44 }, // MeshDefend Fit & Route
  { wch: 40 }, // Technical & Eligibility Risks
  { wch: 44 }, // Outreach Rationale & Procurement Route
];

/**
 * Generates a lossless, formula-injection-sanitized 19-column `.xlsx` workbook buffer
 * matching `RFP_XLSX_HEADERS` in exact order.
 */
export function buildRfpWorkbookBuffer(rows: ReadonlyArray<ExportableRfpRow>): Buffer {
  const aoa: string[][] = [[...RFP_XLSX_HEADERS]];
  for (const row of rows) {
    const line = RFP_XLSX_HEADERS.map((header) => resolveCellValue(row, header));
    aoa.push(line);
  }

  const ws = XLSX.utils.aoa_to_sheet(aoa);
  // Enforce string cell type & strip any accidental formula attribute across all cells.
  for (let r = 0; r < aoa.length; r++) {
    for (let c = 0; c < RFP_XLSX_HEADERS.length; c++) {
      const addr = XLSX.utils.encode_cell({ r, c });
      ws[addr] = { t: "s", v: aoa[r][c] };
    }
  }
  ws["!cols"] = COLUMN_WIDTHS;

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "RFP Radar");
  const out = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer | Uint8Array;
  return Buffer.isBuffer(out) ? out : Buffer.from(out);
}

function makeSampleFixture(params: {
  id: string;
  buyer_org: string;
  country: RfpCountry;
  opportunity_title: string;
  original_title?: string;
  stable_notice_id: string;
  issue_date_text: string;
  first_seen_at: string;
  bid_deadline_display: string;
  budget_emd_text: string;
  verified_status_summary: string;
  notice_stage: NoticeStage;
  official_source_url: string;
  aggregator_url: string;
  verification_tier: VerificationTier;
  verification_flag_notes: string;
  requirements_verified: string;
  stated_tech_incumbent: string;
  buyer_team: string;
  contacts_display: string;
  contacts_json: ContactEntry[];
  meshdefend_fit_analysis: string;
  fit_route: FitRoute;
  fit_score: number;
  technical_eligibility_risks: string;
  outreach_rationale: string;
  procurement_route: string;
}): RfpOpportunityRecord {
  const deadline = parseDeadlineWithTimezone(params.bid_deadline_display, params.country);
  const issueParsed = parseDeadlineWithTimezone(params.issue_date_text, params.country);
  const noticeKey = buildDeterministicNoticeKey({
    country: params.country,
    stableNoticeId: params.stable_notice_id,
    buyerOrg: params.buyer_org,
    opportunityTitle: params.opportunity_title,
    deadlineUtc: deadline.utc,
  });
  const firstSeenDate = new Date(params.first_seen_at);
  const isLateDiscovery = computeIsLateDiscovery({
    taggedLate: false,
    deadlineUtc: deadline.utc,
    firstSeenAt: firstSeenDate,
  });
  const rawLanguage = detectLanguage(params.opportunity_title, params.requirements_verified);
  const canonicalUrlHash = computeCanonicalUrlHash(params.official_source_url, params.aggregator_url);
  const techTags = extractTechTags(
    `${params.stated_tech_incumbent} ${params.requirements_verified} ${params.opportunity_title}`,
  );
  const { submissionChannel } = parseProcurementAndRationale(
    `Route: ${params.procurement_route} | Rationale: ${params.outreach_rationale}`,
    params.official_source_url,
    params.aggregator_url,
    params.technical_eligibility_risks,
  );

  return {
    id: params.id,
    buyer_org: params.buyer_org,
    country: params.country,
    opportunity_title: params.opportunity_title,
    original_title: params.original_title ?? "",
    stable_notice_id: noticeKey.stableNoticeId,
    normalized_notice_key: noticeKey.normalizedNoticeKey,
    is_internal_key: noticeKey.isInternalKey,
    issue_date_text: params.issue_date_text,
    issue_date_utc: issueParsed.utc,
    first_seen_at: firstSeenDate,
    is_late_discovery: isLateDiscovery,
    bid_deadline_utc: deadline.utc,
    bid_deadline_display: deadline.display,
    bid_deadline_tz: deadline.tz,
    deadline_is_verified:
      deadline.isVerifiedHint &&
      (params.verification_tier === "PRIMARY_VERIFIED" ||
        params.verification_tier === "BUYER_ATTRIBUTED"),
    deadline_history: [],
    budget_emd_text: params.budget_emd_text,
    budget_verified: inferBudgetVerified(params.budget_emd_text),
    verified_status_summary: params.verified_status_summary,
    last_checked_at: null,
    portal_status: inferPortalStatus(params.verified_status_summary, deadline.utc),
    notice_stage: params.notice_stage,
    official_source_url: params.official_source_url,
    canonical_url_hash: canonicalUrlHash,
    aggregator_url: params.aggregator_url,
    verification_tier: params.verification_tier,
    verification_flag_notes: params.verification_flag_notes,
    requirements_verified: params.requirements_verified,
    requirement_clauses_json: [],
    raw_language: rawLanguage,
    stated_tech_incumbent: params.stated_tech_incumbent,
    tech_tags: techTags,
    incumbent_name: extractIncumbentName(params.stated_tech_incumbent),
    estate_summary: "",
    buyer_team: params.buyer_team,
    contacts_json: params.contacts_json,
    contacts_display: params.contacts_display,
    meshdefend_fit_analysis: params.meshdefend_fit_analysis,
    fit_route: params.fit_route,
    fit_score: params.fit_score,
    technical_eligibility_risks: params.technical_eligibility_risks,
    eligibility_flags: extractEligibilityFlags(
      params.technical_eligibility_risks,
      params.country,
      isLateDiscovery,
      params.verification_tier,
      rawLanguage,
    ),
    outreach_rationale: params.outreach_rationale,
    procurement_route: params.procurement_route,
    submission_channel_json: submissionChannel,
    duplicate_candidate_of: null,
    is_bookmarked: false,
    archived_at: null,
    campaign_collection_id: null,
    version: 1,
    notes: "",
    raw_import_row: null,
  };
}

/** Realistic reference fixtures for USA (Thurston EDC), India (GeM GEM/2026/B/8284644), and Indonesia (INAPROC). */
export const SAMPLE_RFP_FIXTURES: RfpOpportunityRecord[] = [
  makeSampleFixture({
    id: "11111111-1111-4111-8111-111111111101",
    buyer_org: "Thurston Economic Development Council (Thurston EDC)",
    country: "US",
    opportunity_title:
      "Managed Cybersecurity Operations (24x7 SOC/MDR) and Backup Resilience Services",
    stable_notice_id: "No public notice ID (internal key)",
    issue_date_text: "2026-11-12",
    first_seen_at: "2026-11-15T18:00:00.000Z",
    bid_deadline_display: "2026-12-18 17:00 PST",
    budget_emd_text: "Not publicly disclosed (budget range shared with shortlisted bidders)",
    verified_status_summary: "Open on BidNet Direct; direct buyer portal URL not publicly posted",
    notice_stage: "ACTIVE_TENDER",
    official_source_url: "No direct public buyer portal URL posted (see BidNet aggregator)",
    aggregator_url:
      "https://www.bidnetdirect.com/washington/thurston-edc-managed-cybersecurity-rfp",
    verification_tier: "AGGREGATOR_ONLY",
    verification_flag_notes:
      "Discovered via BidNet Direct aggregator; confirm official packet directly with Thurston EDC.",
    requirements_verified:
      "24x7 managed SOC/MDR monitoring, endpoint EDR telemetry, quarterly vulnerability management, immutable backup verification, and IR retainer.",
    stated_tech_incumbent:
      "Microsoft 365, Endpoint EDR, Perimeter Firewall, Cloud Backup; Incumbent: Not disclosed",
    buyer_team: "Thurston EDC Finance & Operations",
    contacts_display:
      "Procurement Coordinator (Role Target — official RFP portal only) | Jane Doe — Director of Operations [Corporate Directory Only — Do Not Bypass Procurement]",
    contacts_json: [
      {
        kind: "unverified_role_target",
        role: "Procurement Coordinator",
        department: "Thurston EDC Finance & Operations",
        notes: "Submit clarifications solely through official solicitation channel.",
      },
      {
        kind: "corporate_directory_only",
        name: "Jane Doe",
        role: "Director of Operations",
        source_url: "",
        do_not_bypass_procurement: true,
        notes: "Directory listing only; do not bypass active procurement protocol.",
      },
    ],
    meshdefend_fit_analysis:
      "Strong fit for MeshDefend ResOC 24x7 MDR and immutable backup resilience; direct bid or WA MSP co-sell.",
    fit_route: "DIRECT_BID",
    fit_score: 86,
    technical_eligibility_risks:
      "Aggregator-only posting; BidNet vendor registration required; verify Washington State business registration.",
    outreach_rationale:
      "Request official RFP packet via Thurston EDC procurement desk before preparing technical proposal.",
    procurement_route: "BidNet Direct / Thurston EDC Procurement Desk",
  }),
  makeSampleFixture({
    id: "11111111-1111-4111-8111-111111111102",
    buyer_org:
      "National Institute of Electronics & Information Technology (NIELIT) — Ministry of Electronics & IT",
    country: "IN",
    opportunity_title:
      "Managed Security Operations Centre (SOC), SIEM Monitoring and VAPT Services",
    stable_notice_id: "GEM/2026/B/8284644",
    issue_date_text: "2026-11-24",
    first_seen_at: "2026-11-25T06:00:00.000Z",
    bid_deadline_display: "10-Dec-2026 15:00 IST",
    budget_emd_text:
      "Estimated Value: INR 1,85,00,000 | EMD: INR 3,70,000 (MSE/Startup exemption per GeM terms)",
    verified_status_summary: "Open on GeM Portal — Bid End Date 10-Dec-2026 15:00 IST",
    notice_stage: "ACTIVE_TENDER",
    official_source_url: "https://bidplus.gem.gov.in/showbidDocument/8284644",
    aggregator_url: "https://www.tendersinfo.com/in/gem-2026-b-8284644",
    verification_tier: "PRIMARY_VERIFIED",
    verification_flag_notes:
      "Official GeM Bid Document GEM/2026/B/8284644 verified on bidplus.gem.gov.in.",
    requirements_verified:
      "24x7 SOC operations, SIEM log correlation, CERT-In empanelled VAPT audit alignment, SLA-backed incident triage, and quarterly compliance reporting.",
    stated_tech_incumbent: "SIEM, Firewall, Endpoint EDR, WAF; Incumbent: Legacy SI Partner",
    buyer_team: "NIELIT Procurement & IT Security Division",
    contacts_display:
      "GeM Buyer Desk — Nodal Procurement Officer (Verified RFP Contact: gem-buyer@nielit.gov.in)",
    contacts_json: [
      {
        kind: "verified_rfp_contact",
        name: "Nodal Procurement Officer",
        role: "GeM Buyer Desk",
        email: "gem-buyer@nielit.gov.in",
        source_url: "https://bidplus.gem.gov.in/showbidDocument/8284644",
        portal_verified: true,
        notes: "Official GeM bid clarification contact",
      },
    ],
    meshdefend_fit_analysis:
      "High technical alignment with MeshDefend ResOC SOC + SIEM monitoring; partner with CERT-In empanelled Indian SI for mandatory VAPT & GeM turnover eligibility.",
    fit_route: "MSP_PARTNER_COSELL",
    fit_score: 82,
    technical_eligibility_risks:
      "CERT-In empanelment required for VAPT component; GeM Seller ID, Class-I local content, and government SOC past performance criteria apply.",
    outreach_rationale:
      "Coordinate with CERT-In empanelled GeM prime partner for consortium bid prior to pre-bid clarification deadline.",
    procurement_route: "GeM Portal Electronic Two-Packet Bid (gem.gov.in)",
  }),
  makeSampleFixture({
    id: "11111111-1111-4111-8111-111111111103",
    buyer_org: "Kementerian Keuangan Republik Indonesia (Pusintek)",
    country: "ID",
    opportunity_title:
      "Pengadaan Layanan Managed SOC, EDR dan Pemulihan Bencana Siber (Cyber Resilience)",
    original_title: "Pengadaan Layanan Managed SOC, EDR dan Pemulihan Bencana Siber",
    stable_notice_id: "RUP-2026-ID-904218",
    issue_date_text: "2026-11-28",
    first_seen_at: "2026-11-29T04:00:00.000Z",
    bid_deadline_display: "2026-12-06 16:00 WIB",
    budget_emd_text: "HPS / Pagu Anggaran: IDR 4,200,000,000",
    verified_status_summary: "Open — Jadwal Pengadaan Aktif on INAPROC / SIRUP",
    notice_stage: "PLAN_RUP",
    official_source_url: "https://inaproc.id/paket/rup-2026-id-904218",
    aggregator_url: "https://sirup.lkpp.go.id/sirup/ro/penyedia/paket/904218",
    verification_tier: "PRIMARY_VERIFIED",
    verification_flag_notes:
      "Verified on official INAPROC / SIRUP LKPP portal; Bahasa Indonesia primary notice.",
    requirements_verified:
      "24x7 Managed SOC & EDR monitoring, immutable backup and cyber disaster recovery runbooks, ISO 27001 aligned incident reporting.",
    stated_tech_incumbent:
      "SIEM, EDR, Immutable Backup, Disaster Recovery; Incumbent: Not disclosed",
    buyer_team: "Unit Kerja Pengadaan Barang/Jasa (UKPBJ) Pusintek",
    contacts_display:
      "Pokja Pemilihan UKPBJ Pusintek (Role Target — SPSE/INAPROC portal messaging only)",
    contacts_json: [
      {
        kind: "unverified_role_target",
        role: "Pokja Pemilihan / Pejabat Pengadaan",
        department: "UKPBJ Pusintek",
        notes: "Official Q&A only inside SPSE/INAPROC portal.",
      },
    ],
    meshdefend_fit_analysis:
      "Strong ResOC and cyber resilience fit; requires Indonesian PT local entity partner registered in INAPROC/SIKaP.",
    fit_route: "MSP_PARTNER_COSELL",
    fit_score: 78,
    technical_eligibility_risks:
      "Local Indonesian PT entity (NIB/OSS/SIKaP) mandatory; Bahasa Indonesia tender documentation; late discovery (<10 days remaining).",
    outreach_rationale:
      "Engage pre-qualified Indonesian MSSP partner registered on INAPROC/SIKaP for urgent co-sell qualification.",
    procurement_route: "INAPROC / SPSE Electronic Tender (inaproc.id)",
  }),
];
