import { createHash } from "node:crypto";
import { ChatOpenAI } from "@langchain/openai";
import type { Pool } from "pg";
import { z } from "zod";
import {
  extractModelTextContent,
  isRfpLlmConfigured,
  modelFor,
  parseGroqJsonObjectPayload,
  resolveGroqEnrichModels,
  runRfpModelWithFallback,
  stripReasoningBlocks,
} from "../lib/llm.js";
import {
  cleanRfpDisplaySnippet,
  detectNonItPhysicalHomonym,
  stripPhysicalRfpAmbiguities,
  tokenSetRatio,
  type ClauseFitStatus,
  type FitRoute,
  type RequirementClause,
  type RfpCountry,
  type RfpDeepAnalysisSummary,
  type VerificationTier,
} from "../lib/rfp-contracts.js";
import type { ExtractedPdfPage } from "../lib/rfp-pdf.js";
import {
  verifyQuoteInPages,
  type ProposalAnalysisBatch,
  type ProposalSection,
} from "../lib/rfp-proposal-parser.js";

export type CapabilityEntry = {
  id: string;
  label: string;
  availability: "current" | "scoped" | "roadmap";
  description: string;
  boundaries: string;
  supported_integrations: string[];
  prerequisites: string;
};

export type CapabilitySnapshot = {
  capabilities: CapabilityEntry[];
  capabilitiesVersion: string;
  currentLabels: Set<string>;
  scopedLabels: Set<string>;
  roadmapLabels: Set<string>;
  kbHighlights: string[];
};

const BUILTIN_CAPABILITIES: CapabilityEntry[] = [
  {
    id: "unified_observability",
    label: "Unified Observability",
    availability: "current",
    description:
      "Unified resilience, backup, and infrastructure visibility across multi-vendor environments.",
    boundaries: "Do not imply visibility into arbitrary tools or unconnected environments.",
    supported_integrations: [
      "Supported backup platforms (Veeam, Rubrik, Cohesity, Commvault)",
      "Supported IT/infrastructure telemetry",
      "Supported ITSM/CMDB sources",
    ],
    prerequisites: "Requires supported telemetry/API read connectivity in customer environment.",
  },
  {
    id: "application_dependency_mapping",
    label: "Application Dependency Mapping",
    availability: "current",
    description:
      "Application View mapping upstream/downstream dependencies and infrastructure-to-application-to-business-service relationships.",
    boundaries: "Mapping is not automatic repair or automated recovery sequencing.",
    supported_integrations: [
      "Application discovery metadata",
      "CMDB / service telemetry",
      "Infrastructure topology sources",
    ],
    prerequisites: "Requires access to environment inventory/topology metadata.",
  },
  {
    id: "critical_service_mapping",
    label: "Critical Service Mapping (Crown Jewels / MVC)",
    availability: "current",
    description:
      "Crown Jewels and Minimum Viable Company (MVC) visualization for critical service prioritization and business impact clarity.",
    boundaries: "Requires stakeholder validation of business criticality and MVC scope.",
    supported_integrations: ["Business service catalog", "Dependency inventory"],
    prerequisites: "Human/stakeholder confirmation of critical business services.",
  },
  {
    id: "agentic_troubleshooting",
    label: "Agentic Troubleshooting",
    availability: "current",
    description:
      "Supported diagnosis of operational incidents by correlating multi-vendor signals and isolating recurring operational failures.",
    boundaries: "Do not promise diagnosis of arbitrary software exploits or application code bugs.",
    supported_integrations: [
      "Supported infrastructure logs",
      "Supported backup/protection job telemetry",
    ],
    prerequisites: "Scoped to supported integrations and operational failure domains.",
  },
  {
    id: "agentic_remediation",
    label: "Agentic Remediation",
    availability: "current",
    description: "Supported operational remediation workflows with explicit human approval gates.",
    boundaries: "Requires supported integrations, access and human approvals; not autonomous repair.",
    supported_integrations: ["Supported remediation runbooks", "Approved ITSM/infrastructure connectors"],
    prerequisites: "Explicit permissions and human approval policy.",
  },
  {
    id: "recovery_readiness",
    label: "Recovery Readiness Assessment",
    availability: "scoped",
    description:
      "Assess resilience gaps, dependencies, protection posture, and recovery preparedness using MeshDefend capabilities.",
    boundaries: "Do not guarantee automated clean-room validation or RTO/RPO SLA certification.",
    supported_integrations: ["Backup posture metadata", "Critical service & dependency mappings"],
    prerequisites: "Scoped readiness assessment only.",
  },
  {
    id: "business_recovery_orchestration",
    label: "Business Recovery Orchestration",
    availability: "roadmap",
    description: "Automated end-to-end restoration, recovery sequencing, and clean-room workflows.",
    boundaries: "Roadmap capability only; never pitch as GA or mark as direct_fit.",
    supported_integrations: [],
    prerequisites: "Roadmap — do not commit in direct bids.",
  },
];

const VALID_CLAUSE_CATEGORIES = new Set([
  "resilience_dr",
  "observability_soc",
  "backup_recovery",
  "compliance_governance",
  "hardware_infra",
  "staffing_managed",
  "technical",
] as const);

const LlmSingleClauseSchema = z.object({
  clause_id: z.string().trim().optional().default("").transform((s) => s.slice(0, 40)),
  section_ref: z.string().trim().optional().default("").transform((s) => s.slice(0, 160)),
  doc_name: z.string().trim().optional().default("").transform((s) => s.slice(0, 160)),
  page_number: z.preprocess(
    (val) => {
      if (val === null || val === undefined || val === "") return null;
      if (typeof val === "number") return Number.isFinite(val) && val >= 0 ? Math.trunc(val) : null;
      if (typeof val === "string") {
        const match = /\d+/.exec(val);
        if (!match) return null;
        const parsed = Number.parseInt(match[0], 10);
        return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
      }
      return null;
    },
    z.number().int().min(0).nullable().optional().default(null),
  ),
  requirement: z.string().trim().min(8).transform((s) => s.slice(0, 700)),
  source_quote: z.string().trim().min(6).transform((s) => s.slice(0, 360)),
  category: z
    .preprocess(
      (val) => {
        if (typeof val !== "string") return "technical";
        const norm = val.trim().toLowerCase();
        return VALID_CLAUSE_CATEGORIES.has(norm as any) ? norm : "technical";
      },
      z.enum([
        "resilience_dr",
        "observability_soc",
        "backup_recovery",
        "compliance_governance",
        "hardware_infra",
        "staffing_managed",
        "technical",
      ]),
    )
    .optional()
    .default("technical"),
  mandatory: z.boolean().optional().default(true),
  fit_status: z
    .enum(["direct_fit", "partial_cosell", "adjacent_discovery", "out_of_scope"])
    .default("adjacent_discovery"),
  matched_capabilities: z.array(z.string().trim()).max(8).optional().default([]),
  how_meshdefend_fits: z.string().trim().optional().default("").transform((s) => s.slice(0, 600)),
  gap_or_boundary: z.string().trim().optional().default("").transform((s) => s.slice(0, 360)),
  confidence: z.enum(["high", "medium", "low"]).optional().default("medium"),
});

const LlmClauseBatchSchema = z.object({
  clauses: z
    .preprocess((raw) => {
      if (!Array.isArray(raw)) return [];
      const kept: Array<z.infer<typeof LlmSingleClauseSchema>> = [];
      for (const item of raw) {
        const res = LlmSingleClauseSchema.safeParse(item);
        if (res.success) kept.push(res.data);
        if (kept.length >= 20) break;
      }
      return kept;
    }, z.array(LlmSingleClauseSchema).max(20))
    .default([]),
});

export type ClauseBatchLlmFn = (args: {
  batch: ProposalAnalysisBatch;
  prompt: string;
  systemPrompt: string;
}) => Promise<Record<string, unknown>>;

export const CANONICAL_RFP_CAPABILITY_LABELS = [
  "Unified Observability",
  "Application Dependency Mapping",
  "Critical Service Mapping (Crown Jewels / MVC)",
  "Agentic Troubleshooting",
  "Agentic Remediation",
  "Recovery Readiness Assessment",
] as const;

export const MESHDEFEND_SCORING_RUBRIC = [
  "UNIFIED MESHDEFEND SCORE & ROUTE RUBRIC (0-98, identical across Stage-1 Notice Review & Stage-2 Deep Read):",
  "- 8-15 (ARCHIVED_NO_FIT, is_enterprise_it_or_cyber=false): Physical construction/SCIF/facility/cleanroom/mechanical/aviation parts, electrical/HVAC, medical/lab, forestry/wildfire civil works, or manpower outside enterprise IT.",
  "- 16-28 (ARCHIVED_NO_FIT): Enterprise/government IT or audit notice with NO real role for MeshDefend resilience operations (CPA SOC 1/2/3 financial audit, single web/mobile app development, L1 helpdesk staffing, dental/clinical EHR, hardware box supply only, penetration testing only).",
  "- 36-49 (RESELLER_ADJACENCY): Commodity backup software capacity/license renewal OR narrow adjacent IT visibility without full BCDR/resilience operations scope (position only via partner/reseller overlay).",
  "- 50-68 (MSP_PARTNER_COSELL): Substantive partial IT/security telemetry, SIEM/SOC integration, infrastructure monitoring, or strong resilience scope gated by partner blockers (local entity/PT/NIB, CERT-In empanelment, OEM MAF, security clearance, hardware-heavy BoQ, or prime/SI subcontracting).",
  "- 70-95 (DIRECT_BID): Clear, substantive enterprise cyber resilience, multi-vendor backup/recovery observability (Veeam/Rubrik/Cohesity/Commvault), BCDR/DR readiness validation, BIA/MVC/Crown Jewels dependency mapping, or ResOC without disqualifying partner/hardware blockers.",
].join("\n");

export const MESHDEFEND_RFP_KNOWLEDGE_CORE = [
  "Brand & Category: MeshDefend (https://www.meshdefend.ai/) — Agentic Resilience Operations Platform powered by Agent Mesh™ (AI ResOps Engineer), defining ResOC™ (Resilience Operations Centre).",
  "Core Problem & Mission: Data restoration is a technical milestone; business recovery is a business outcome. Enterprises invest separately in backup, DR, cybersecurity, and IT infrastructure ops — creating a recovery readiness gap across TBs–PBs of heterogeneous hybrid-cloud, multi-cloud, and on-premises digital estates.",
  "ResOC Operating Model (Observe · Act · Evidence · Improve): Complementary, vendor-agnostic layer (NO rip-and-replace) connecting business services (BIA, Crown Jewels, MVC / PMVC) with IT infrastructure (Application View downward dependency & upward blast-radius mapping), data protection/backup platforms, ITSM/CMDB, and human-governed security/recovery operations (HITL/HIOL).",
  "Target Buyers & Delivery Channels: Enterprise CISOs, CIOs, CROs, CTOs, IT Ops, and BC/DR leaders across Banking/FS, Healthcare, Manufacturing, Retail, and Public Sector; also Advisory/Consulting firms, Systems Integrators (SIs), and MSPs.",
  "Hard Boundaries (What MeshDefend is NOT): NOT a backup storage appliance vendor, NOT an EDR/XDR/antivirus replacement, NOT a standalone SOC/NOC staffing provider, NOT single-application/portal/mobile development, NOT L1 helpdesk/user support or IT manpower staffing, NOT penetration-testing-only audits, and NOT physical hardware box AMC or unrestricted autonomous recovery.",
].join("\n");

function extractKnowledgeSummaryText(title: string, rawMarkdown: string): string {
  const withoutFrontmatter = String(rawMarkdown ?? "").replace(/^---[\s\S]*?---\s*/m, "");
  if (/Marketing Knowledge Base/i.test(title)) {
    const sections = withoutFrontmatter.split(/\n(?=##\s+)/);
    const prioritySections = sections.filter((s) =>
      /^##\s*(?:2\.|3\.|4\.|5\.|6\.|8\.|9\.|16\.)/.test(s.trim()),
    );
    const chosen = (prioritySections.length > 0 ? prioritySections : sections).join("\n");
    return chosen
      .replace(/```[\s\S]*?```/g, " ")
      .replace(/[#*_`>|]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 2_200);
  }
  return withoutFrontmatter
    .replace(/[#*_`>|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 900);
}

/**
 * Loads live MeshDefend capabilities from `cyber_capability_registry` (or built-in fallback)
 * along with authoritative MeshDefend Knowledge Base context and computes a deterministic hash for cache invalidation.
 */
export async function loadProposalCapabilitySnapshot(
  pool?: Pool | null,
  ownerOid = "workspace",
): Promise<CapabilitySnapshot> {
  let entries: CapabilityEntry[] = [...BUILTIN_CAPABILITIES];
  const kbHighlights: string[] = [];

  if (pool) {
    try {
      const capRes = await pool.query<{
        id: string;
        label: string;
        availability: "current" | "scoped" | "roadmap";
        description: string;
        boundaries: string;
        supported_integrations: unknown;
        prerequisites: string;
      }>(
        `SELECT id, label, availability, description, boundaries, supported_integrations, prerequisites
           FROM cyber_capability_registry
          WHERE active = true
          ORDER BY CASE availability WHEN 'current' THEN 1 WHEN 'scoped' THEN 2 ELSE 3 END, id ASC`,
      );
      if (capRes.rows.length > 0) {
        entries = capRes.rows.map((r) => ({
          id: r.id,
          label: r.label,
          availability: r.availability,
          description: r.description,
          boundaries: r.boundaries || "",
          supported_integrations: Array.isArray(r.supported_integrations)
            ? r.supported_integrations.map((x) => String(x))
            : [],
          prerequisites: r.prerequisites || "",
        }));
      }
    } catch {
      // Fall back cleanly in minimal unit-test mocks
    }

    try {
      const wsRes = await pool.query<{ title: string; category: string; content_markdown: string }>(
        `SELECT DISTINCT ON (title) title, category, content_markdown
           FROM workspace_knowledge_docs
          WHERE (owner_oid = $1 OR owner_oid = 'workspace')
            AND is_active = true
            AND category IN ('company_product', 'approved_claims', 'case_study', 'audience_icp')
          ORDER BY title, updated_at DESC
          LIMIT 6`,
        [ownerOid],
      );
      for (const r of wsRes.rows) {
        const cleaned = extractKnowledgeSummaryText(r.title, r.content_markdown);
        if (cleaned.length >= 25) kbHighlights.push(`${r.title}: ${cleaned}`);
      }
    } catch {
      // Optional enrichment
    }

    try {
      const tejasRes = await pool.query<{ source_file: string; claim_type: string; content: string }>(
        `SELECT source_file, claim_type, left(content, 450) AS content
           FROM tejas_knowledge_base
          WHERE claim_type IN ('positioning', 'approved_claim')
          ORDER BY updated_at DESC
          LIMIT 3`,
      );
      for (const r of tejasRes.rows) {
        const cleaned = String(r.content ?? "").replace(/\s+/g, " ").trim().slice(0, 320);
        if (cleaned.length >= 25) kbHighlights.push(`Verified Claim (${r.source_file}): ${cleaned}`);
      }
    } catch {
      // Optional enrichment when table is absent in unit mocks
    }
  }

  const currentLabels = new Set(entries.filter((e) => e.availability === "current").map((e) => e.label));
  const scopedLabels = new Set(entries.filter((e) => e.availability === "scoped").map((e) => e.label));
  const roadmapLabels = new Set(entries.filter((e) => e.availability === "roadmap").map((e) => e.label));

  const capabilitiesVersion = createHash("sha256")
    .update(JSON.stringify(entries.map((e) => [e.id, e.availability, e.description, e.boundaries])))
    .digest("hex")
    .slice(0, 16);

  return {
    capabilities: entries,
    capabilitiesVersion,
    currentLabels,
    scopedLabels,
    roadmapLabels,
    kbHighlights,
  };
}

export const NON_IT_FALSE_POSITIVE_RE =
  /\b(?:water\s+supply|debris\s+management|standoff\s+defeat|explosive\s+hazards?|munitions|ammunition|ordnance|janitorial|custodial|landscaping|road\s+paving|asphalt|catering|plumbing|roofing|hvac\s+(?:duct|filter|chiller|maintenance)|office\s+furniture|uniforms|medical\s+consumables|concrete\s+work|excavation|energy\s+control\s+procedures|\bloto\b|lockout[\s/-]+tagout|long-duration\s+energy\s+storage|\bldes\b|battery\s+system|hazardous\s+material\s+storage\s+shed|storage\s+shed|parking\s+gate|piv\s+badge\s+reader|clinical\s+trials?|immune\s+tolerance|vestibular\s+disorders?|hiv\/aids|scholarship\s+for\s+service|cyberai\s+sfs|agilent\s+biotek|assaymap|multimode\s+reader|nano-aerosol|hygroscopicity|alaris|olympus\s+oer|gage,\s*(?:pressure|dp)|calibrator,\s+digital|mech\s+plate|anion\s+guard\s+column|hose\s+assembly|\binductor\b|sonar\s+wiz|synthetic\s+precipitation|crada\s+opportunity|dredging|demolition|bridge\s+repair|bulk\s+fuel|storage\s+tanks?|fleet\s+vehicles)\b/i;

export const SINGLE_APP_OR_SUPPORT_EXCLUDE_RE =
  /\b(?:e-?mobility\s+portal|portal\s+and\s+(?:mobile\s+)?app|(?:design|development|deployment|sustainment|maintenance|operation|load\s+testing|performance\s+testing|testing\s+services?)\s+(?:and\s+[a-z]+\s+){0,3}(?:of|for)\s+(?:the\s+|a\s+|an\s+)?(?:[a-z0-9().-]+\s+){0,4}?(?:portal|web(?:site)?|mobile\s+app|upi\s+application|applications?)|full-stack\s+application\s+development|application\s+development\s+and\s+sustainment|application\s+development|post-go-live\s+l1|l[12]\s+(?:application\s+)?(?:support|helpdesk)|service\s+desk|help[\s-]?desk|user\s+assistance\s+and\s+training|it\s+support\s+resources|managed\s+services\s+for\s+applications|it\s+manpower|staff\s+augmentation|manpower\s+for\s+software|niche\s+technology\s+resources|empanelment\s+of\s+it\s+companies\s+for\s+providing|enterprise\s+wide\s+it\s+support\s+services|party\s+bus\s+operation|rapid\s+gate\s+services|penetration\s+testing\s+of\s+(?:bank\s+)?applications|software\s+assurance\s+for\s+microsoft|software\s+subscription\s+licen[cs]es?|pension\s+and\s+fiduciary\s+service\s+automation|appeals\s+innovation\s+and\s+integration|intelligent\s+transportation\s+system|truthpoint|dental\s+clinical\s+record\s+platform|electronic\s+dental\s+record|enterprise\s+dental\s+record|ehr\s+platform)\b/i;

export const HARDWARE_BOX_OR_AMC_EXCLUDE_RE =
  /\b(?:comprehensive\s+annual\s+maintenance\s+contract\s+of\s+computer\s+systems|hardware\s+amc\s+of\s+ibm|system\s+peripherals,\s+printers|belanja\s+modal\s+komputer|procurement\s+of\s+storage\s+for\s+dc\s+co-?location|renewal\s+of\s+amc\s+of\s+ibm\s+qradar|hardware\s+supply\s+only|license\s+renewal\s+only|supply\s+of\s+laptops|switch\s+procurement|printer\s+toner|file\s+compactor)\b/i;

export const PHYSICAL_HARDWARE_BOX_RE =
  /\b(?:(?:supply|delivery|procure(?:ment)?)\s+(?:and\s+)?(?:install(?:ation)?|delivery|deployment)?(?:\s+of)?\s+(?:[a-z0-9()-]+\s+){0,5}?(?:ngfw|next[\s-]+generation\s+firewalls?|firewalls?|switches|routers|laptops|desktops|printers|appliances|physical\s+servers|ups|racks?|storage\s+arrays?|exadata)|hardware\s+(?:supply|procurement|amc)|blanket\s+purchase\s+of\s+laptops|physical\s+cabling|earthing|structured\s+cabling|dg\s+set|rack\s+mount)\b/i;

export const DIRECT_RESILIENCE_OBS_RE =
  /\b(?:business\s+resilience|cyber\s+resilien(?:ce|t)|resoc|resilience\s+operations?\s+cent(?:er|re)|business\s+impact\s+analysis|\bbia\b|minimum\s+viable\s+company|\bmvc\b|crown\s+jewels|disaster\s+recovery|\bbcdr\b|bcp\s*\/?\s*dr|dr\s+(?:plan|site|testing|test|drill|readiness|orchestration|failover)|pemulihan\s+bencana|backup\s+(?:monitoring|verification|validation|audit|readiness|reporting|posture|orchestration)|immutable\s+backup|immutability|air[\s-]?gap(?:ped)?\s+(?:backup|recovery|vault|copy)|clean[\s-]?room\s+(?:recovery|restoration)|cyber\s+recovery\s+(?:vault|readiness|testing)|recovery\s+(?:readiness|posture|testing|validation|verification)|rpo\b.{0,24}\brto\b|\brto\b.{0,24}\brpo\b|application\s+dependency\s+mapping|critical\s+service\s+mapping|service[- ]to[- ]infrastructure|infrastructure[- ]to[- ](?:application|business)|blast[\s-]radius|multi[\s-]?vendor\s+(?:monitoring|visibility|telemetry|observability|resilience)|unified\s+observability|veeam|rubrik|cohesity|commvault|zerto|netbackup|cadangan\s+data)\b/i;

export const PARTIAL_IT_OPS_RE =
  /\b(?:24\s*[x×]\s*7\s+(?:soc|noc|security\s+operations)|managed\s+soc|siem\b|soar\b|mdr\b|cmdb\b|asset\s+discovery|asset\s+and\s+dependency|integration\s+with\s+(?:siem|soc|itsm|cmdb)|multi[\s-]?vendor\s+telemetry|enterprise\s+(?:infrastructure\s+telemetry|monitoring|observability)|(?:server|storage|infrastructure)\s+telemetry)\b/i;

const ADJACENT_ENTERPRISE_COMPLIANCE_RE =
  /\b(?:(?:enterprise|department)\s+information\s+(?:technology\s+)?systems?.*authori[sz]ations?\s+and\s+assessments?|it\s+system\s+security\s+authori[sz]ations?\s+and\s+assessments?|fedramp|cmmc|nist\s+800-(?:34|53)|iso[\s/-]*27001.{0,40}(?:business\s+continuity|disaster\s+recovery|resilience))\b/i;

const ELIGIBILITY_CLAUSE_RE =
  /\b(?:cert-?in|empanel|oem\s+authori|maf\b|manufacturer\s+authorization|make\s+in\s+india|local\s+(?:entity|presence|content|office)|tkdn|\bnib\b|sikap|turnover|net\s*worth|past\s+performance|security\s+clearance|\bemd\b|earnest\s+money|bid\s+bond)\b/i;

/**
 * Classifies whether an opportunity/clause falls into an explicit MeshDefend exclusion category
 * (physical non-IT, single-app development/testing/sustainment, L1 helpdesk/staffing, or pure box AMC/license renewal)
 * without explicit enterprise-wide data-protection, DR/BCDR, dependency-mapping, or ResOC resilience scope.
 */
export function detectRfpScopeExclusion(
  title: string,
  text: string,
): { excluded: boolean; category: "non_it" | "single_app_or_support" | "hardware_or_license" | null; reason: string } {
  const combined = `${title} ${text}`.trim();
  const homonymCheck = detectNonItPhysicalHomonym(title, text);
  if (homonymCheck.isNonIt) {
    return {
      excluded: true,
      category: "non_it",
      reason: homonymCheck.reason,
    };
  }

  const disambiguated = stripPhysicalRfpAmbiguities(combined);
  const hasExplicitEnterpriseResilience = DIRECT_RESILIENCE_OBS_RE.test(disambiguated);

  if (
    NON_IT_FALSE_POSITIVE_RE.test(combined) &&
    !/\b(?:veeam|rubrik|cohesity|commvault|zerto|resoc|immutable\s+backup|business\s+resilience|disaster\s+recovery)\b/i.test(disambiguated)
  ) {
    return {
      excluded: true,
      category: "non_it",
      reason:
        "Non-IT / physical / clinical / mechanical / safety scope outside MeshDefend enterprise cyber resilience software.",
    };
  }

  if (SINGLE_APP_OR_SUPPORT_EXCLUDE_RE.test(combined) && !hasExplicitEnterpriseResilience) {
    return {
      excluded: true,
      category: "single_app_or_support",
      reason:
        "Single-application dev/testing/sustainment, L1 helpdesk, IT staffing, or portal support — MeshDefend delivers continuous enterprise-wide business resilience (TBs–PBs), not single-app engineering or service-desk operations.",
    };
  }

  if (HARDWARE_BOX_OR_AMC_EXCLUDE_RE.test(combined) && !hasExplicitEnterpriseResilience) {
    return {
      excluded: true,
      category: "hardware_or_license",
      reason:
        "Pure hardware appliance AMC, storage box procurement, or license renewal without enterprise DR/backup resilience software scope.",
    };
  }

  return { excluded: false, category: null, reason: "" };
}

function normalizeCapabilityMatches(
  rawList: string[],
  snapshot: CapabilitySnapshot,
): string[] {
  const canonicalAll = snapshot.capabilities.map((c) => c.label);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of rawList) {
    const clean = item.trim();
    if (!clean) continue;
    const found =
      canonicalAll.find((lbl) => lbl.toLowerCase() === clean.toLowerCase()) ??
      canonicalAll.find(
        (lbl) =>
          lbl.toLowerCase().includes(clean.toLowerCase()) ||
          clean.toLowerCase().includes(lbl.toLowerCase().split(" ")[0]),
      );
    if (found && !seen.has(found)) {
      seen.add(found);
      out.push(found);
    }
  }
  return out;
}

/**
 * Enforces truth-preserving guardrails on each extracted clause:
 * - Verifies quote against parsed pages (fixing inaccurate page numbers)
 * - Blocks `roadmap` capabilities from claiming `direct_fit`
 * - Rejects physical non-IT false positives (e.g. "Water Supply Backup", "Explosive")
 */
export function sanitizeAndVerifyClause(
  raw: {
    clause_id?: string;
    section_ref?: string;
    doc_name?: string;
    page_number?: number | null;
    requirement: string;
    source_quote: string;
    category?: string;
    mandatory?: boolean;
    fit_status: Exclude<ClauseFitStatus, "unassessed">;
    matched_capabilities?: string[];
    how_meshdefend_fits?: string;
    gap_or_boundary?: string;
    confidence?: "high" | "medium" | "low";
  },
  idx: number,
  opts: {
    pages: ExtractedPdfPage[];
    sourceUrl: string;
    docName: string;
    rawLanguage: string;
    snapshot: CapabilitySnapshot;
    opportunityTitle?: string;
  },
): RequirementClause {
  const combined = `${raw.requirement} ${raw.source_quote}`.trim();
  const quoteCheck = verifyQuoteInPages(raw.source_quote, opts.pages, raw.page_number);

  let fitStatus: ClauseFitStatus = raw.fit_status;
  let matchedCaps = normalizeCapabilityMatches(raw.matched_capabilities ?? [], opts.snapshot);
  let howFits = (raw.how_meshdefend_fits ?? "").trim();
  let gap = (raw.gap_or_boundary ?? "").trim();
  let category = raw.category || "technical";

  // 1. Block non-IT physical, single-app/helpdesk, and pure box/license exclusions unless explicit enterprise resilience exists
  const exclusion = detectRfpScopeExclusion(opts.opportunityTitle ?? "", combined);
  if (exclusion.excluded) {
    fitStatus = "out_of_scope";
    matchedCaps = [];
    category = exclusion.category === "non_it" || exclusion.category === "hardware_or_license" ? "hardware_infra" : "staffing_managed";
    howFits = `Out of scope: ${exclusion.reason}`;
    gap = gap || "Outside MeshDefend enterprise resilience scope.";
  }

  // 2. Commercial / Procurement eligibility clauses (Past Performance, EMD, Turnover, MAF, CERT-In) are never product fit
  if (
    ELIGIBILITY_CLAUSE_RE.test(combined) &&
    !DIRECT_RESILIENCE_OBS_RE.test(combined) &&
    !PARTIAL_IT_OPS_RE.test(combined)
  ) {
    fitStatus = "out_of_scope";
    matchedCaps = [];
    category = "compliance_governance";
    howFits = "Commercial procurement eligibility prerequisite — handled by prime bidder/partner, not software feature fit.";
    gap = gap || "Bid eligibility criteria only.";
  }

  // 3. Hardware appliance box supply must not be labeled direct_fit
  if (
    PHYSICAL_HARDWARE_BOX_RE.test(combined) &&
    !DIRECT_RESILIENCE_OBS_RE.test(combined) &&
    fitStatus !== "out_of_scope"
  ) {
    if (PARTIAL_IT_OPS_RE.test(combined)) {
      fitStatus = "partial_cosell";
      matchedCaps = matchedCaps.filter((c) => opts.snapshot.currentLabels.has(c) || opts.snapshot.scopedLabels.has(c));
      if (matchedCaps.length === 0) matchedCaps = ["Unified Observability"];
      gap = gap || "Physical hardware OEM supply and racking require an SI/OEM partner; MeshDefend participates only on telemetry/resilience visibility.";
    } else {
      fitStatus = "out_of_scope";
      matchedCaps = [];
      category = "hardware_infra";
      howFits =
        howFits ||
        "Out of scope for direct product delivery: covers hardware appliance procurement/maintenance rather than enterprise cyber resilience or observability software.";
      gap = gap || "Hardware OEM supply, rack installation, or physical AMC outside MeshDefend core scope.";
    }
  }

  // 4. Contractual boilerplate (Right to Audit, legal DPDP/privacy obligations, policy facilitation) != direct_fit
  const auditScopeText = `${raw.section_ref ?? ""} ${combined}`;
  if (
    fitStatus !== "out_of_scope" &&
    /\b(?:right\s+to\s+audit|furnish.*(?:records|information).*auditors?|deficiencies?\s+identified\s+by\s+the\s+audit|digital\s+personal\s+data\s+protection|common\s+agreement|caucuses?\s+and\s+workgroups)\b/i.test(
      auditScopeText,
    ) &&
    !DIRECT_RESILIENCE_OBS_RE.test(auditScopeText)
  ) {
    fitStatus = "out_of_scope";
    matchedCaps = [];
    category = "compliance_governance";
    howFits =
      "Contractual/legal or governance obligation for the prime bidder — not a technical software requirement for enterprise cyber resilience.";
    gap = gap || "Standard contractual/governance clause handled by prime bidder.";
  }

  // 5. Strict Enterprise Resilience Anchor Guard: single-app ops, VEX advisories, staffing, or generic monitoring != direct_fit
  const hasEnterpriseAnchor = DIRECT_RESILIENCE_OBS_RE.test(auditScopeText);
  const hasObsPartialAnchor = PARTIAL_IT_OPS_RE.test(auditScopeText);
  if (fitStatus === "direct_fit" && !hasEnterpriseAnchor) {
    if (hasObsPartialAnchor) {
      fitStatus = "partial_cosell";
      matchedCaps = matchedCaps.slice(0, 1);
      gap = gap || "Confirm enterprise-wide multi-vendor telemetry & business recovery scope beyond general IT/SOC operations.";
    } else {
      fitStatus = "out_of_scope";
      matchedCaps = [];
      howFits =
        "Out of scope: Clause covers single-application operations, vulnerability advisory drafting, staffing, or general IT workflows without enterprise-wide data protection, DR, or ResOC resilience requirements.";
      gap = gap || "No enterprise resilience, DR, or multi-vendor backup scope evidenced.";
    }
  } else if ((fitStatus === "partial_cosell" || fitStatus === "adjacent_discovery") && !hasEnterpriseAnchor && !hasObsPartialAnchor && !ADJACENT_ENTERPRISE_COMPLIANCE_RE.test(auditScopeText)) {
    fitStatus = "out_of_scope";
    matchedCaps = [];
    howFits =
      "Out of scope: No enterprise-wide cyber resilience, backup/DR readiness, or multi-vendor infrastructure observability requirement found in this clause.";
    gap = gap || "Outside MeshDefend enterprise resilience scope.";
  }

  // 6. Strictly prevent roadmap capability from inflating fit_status to direct_fit
  const onlyRoadmap =
    matchedCaps.length > 0 &&
    matchedCaps.every((c) => opts.snapshot.roadmapLabels.has(c));
  if (onlyRoadmap && fitStatus === "direct_fit") {
    fitStatus = "adjacent_discovery";
    matchedCaps = ["Recovery Readiness Assessment"];
    gap = `${gap ? `${gap} ` : ""}Autonomous end-to-end orchestration is roadmap-only; pitch scoped Recovery Readiness Assessment & dependency mapping instead.`;
  }

  if (fitStatus === "out_of_scope" && matchedCaps.length > 0) {
    matchedCaps = [];
  }

  const pageNum = quoteCheck.matchedPage ?? (typeof raw.page_number === "number" && raw.page_number > 0 ? raw.page_number : null);
  const pageLabel = pageNum ? `p. ${pageNum}` : raw.section_ref || "Proposal";
  const sectionLabel = raw.section_ref?.trim() || `Section ${idx + 1}`;
  const pageOrSection = `${sectionLabel}${pageNum && !sectionLabel.toLowerCase().includes(`p. ${pageNum}`) ? ` (${pageLabel})` : ""}`;

  return {
    clause_id: raw.clause_id?.trim() || `CL-${idx + 1}`,
    category,
    requirement: raw.requirement.trim(),
    mandatory: raw.mandatory ?? !/\b(?:optional|desirable|nice to have|may)\b/i.test(raw.requirement),
    raw_language: opts.rawLanguage,
    section_ref: sectionLabel,
    doc_name: raw.doc_name?.trim() || opts.docName,
    page_number: pageNum,
    fit_status: fitStatus,
    matched_capabilities: matchedCaps,
    how_meshdefend_fits:
      howFits ||
      (fitStatus === "out_of_scope"
        ? "Outside MeshDefend software scope; leave to OEM or prime SI bidder."
        : "Qualify exact technical interfaces during pre-bid clarification."),
    gap_or_boundary: gap,
    confidence: raw.confidence ?? (quoteCheck.verified ? "high" : "medium"),
    quote_verified: quoteCheck.verified,
    citations: [
      {
        source_url: opts.sourceUrl,
        source_label: raw.doc_name?.trim() || opts.docName,
        page_or_section: pageOrSection,
        quote: quoteCheck.cleanQuote || raw.requirement.slice(0, 220),
      },
    ],
  };
}

/**
 * Deterministic fallback/offline clause extractor & capability mapper across structured proposal sections.
 * Extracts discrete bullet/numbered requirements instead of truncating everything to REQ-1.
 */
export function deterministicExtractProposalClauses(opts: {
  sections: ProposalSection[];
  pages: ExtractedPdfPage[];
  sourceUrl: string;
  rawLanguage: string;
  snapshot: CapabilitySnapshot;
  maxClauses?: number;
  opportunityTitle?: string;
}): RequirementClause[] {
  const maxClauses = opts.maxClauses ?? 24;
  const results: RequirementClause[] = [];
  const seenReqs = new Set<string>();

  const candidateSections = opts.sections
    .filter((s) => s.section_type !== "boilerplate_legal")
    .sort((a, b) => b.signal_score - a.signal_score);

  for (const sec of candidateSections) {
    if (results.length >= maxClauses) break;

    // Break section into substantive sentences / bullet points (40..420 chars)
    const rawUnits = sec.text
      .split(/\n+|(?<=[.!?])\s+(?=[A-Z0-9•\-])/)
      .map((u) => u.replace(/^[\s•\-–*]+/, "").replace(/\s+/g, " ").trim())
      .filter((u) => u.length >= 45 && u.length <= 420);

    for (const unit of rawUnits) {
      if (results.length >= maxClauses) break;
      const normKey = unit.toLowerCase().slice(0, 90);
      if (seenReqs.has(normKey)) continue;

      const disambiguatedUnit = stripPhysicalRfpAmbiguities(unit);
      const hasDirect = DIRECT_RESILIENCE_OBS_RE.test(disambiguatedUnit);
      const hasPartialObs = PARTIAL_IT_OPS_RE.test(disambiguatedUnit);
      const hasAdjacentCompliance = ADJACENT_ENTERPRISE_COMPLIANCE_RE.test(disambiguatedUnit);
      const hasTech = hasDirect || hasPartialObs || hasAdjacentCompliance;
      const hasHw = PHYSICAL_HARDWARE_BOX_RE.test(unit);
      const hasElig = ELIGIBILITY_CLAUSE_RE.test(unit);
      const hasNonIt = NON_IT_FALSE_POSITIVE_RE.test(unit);
      const unitExclusion = detectRfpScopeExclusion(opts.opportunityTitle ?? "", unit);

      if (!hasTech && !hasHw && !hasElig && !hasNonIt && !unitExclusion.excluded) continue;
      seenReqs.add(normKey);

      let fitStatus: Exclude<ClauseFitStatus, "unassessed"> = "out_of_scope";
      let matchedCaps: string[] = [];
      let category = "technical";
      let howFits = "";
      let gap = "";

      if (unitExclusion.excluded) {
        fitStatus = "out_of_scope";
        category = unitExclusion.category === "single_app_or_support" ? "staffing_managed" : "hardware_infra";
        howFits = `Out of scope: ${unitExclusion.reason}`;
        gap = "Exclude from MeshDefend delivery.";
      } else if (hasDirect && !hasHw) {
        fitStatus = "direct_fit";
        category = "resilience_dr";
        matchedCaps = ["Unified Observability", "Recovery Readiness Assessment"];
        if (/\b(?:dependency|topology|application|crown\s+jewel|business\s+service|blast\s+radius|rto|rpo)\b/i.test(unit)) {
          matchedCaps.push("Application Dependency Mapping", "Critical Service Mapping (Crown Jewels / MVC)");
        }
        if (/\b(?:correlat|root\s+cause|troubleshoot|incident|failure)\b/i.test(unit)) {
          matchedCaps.push("Agentic Troubleshooting");
        }
        howFits = `Directly maps to MeshDefend ${matchedCaps.slice(0, 2).join(" & ")}: provides unified multi-vendor enterprise resilience telemetry, service-dependency context, and recovery readiness verification.`;
      } else if (hasHw && hasPartialObs) {
        fitStatus = "partial_cosell";
        category = "hardware_infra";
        matchedCaps = ["Unified Observability", "Application Dependency Mapping"];
        howFits =
          "Hardware appliance supply sits with OEM/SI partner, while multi-vendor operational telemetry and service dependency monitoring fit MeshDefend Unified Observability.";
        gap = "Partner/SI required for physical appliance delivery, installation, and OEM warranty.";
      } else if (hasHw) {
        fitStatus = "out_of_scope";
        category = "hardware_infra";
        howFits = "Hardware supply / physical AMC item — outside MeshDefend enterprise resilience software scope.";
        gap = "OEM / System Integrator supply scope.";
      } else if (hasPartialObs) {
        fitStatus = "partial_cosell";
        category = "observability_soc";
        matchedCaps = ["Unified Observability", "Agentic Troubleshooting"];
        howFits =
          "Supports enterprise IT/SOC monitoring & operations by correlating infrastructure, backup, and security telemetry to isolate bottlenecks and verify recovery readiness.";
        gap = "Confirm enterprise-wide observability software scope vs L1/L2 SOC analyst staffing (partner-led).";
      } else if (hasAdjacentCompliance) {
        fitStatus = "adjacent_discovery";
        category = "compliance_governance";
        matchedCaps = ["Critical Service Mapping (Crown Jewels / MVC)", "Recovery Readiness Assessment"];
        howFits =
          "Supports enterprise compliance & continuity governance via critical service dependency mapping and protection posture visibility; formal ATO/audit sign-off stays partner-led.";
        gap = "Clarify whether continuity/resilience visibility software is included.";
      } else if (hasElig) {
        fitStatus = "out_of_scope";
        category = "compliance_governance";
        matchedCaps = [];
        howFits =
          "Commercial procurement eligibility prerequisite (OEM MAF, CERT-In, turnover, EMD, or local entity) — handled via prime/SI bidder.";
        gap = "Prime/local partner qualification prerequisite.";
      }

      results.push(
        sanitizeAndVerifyClause(
          {
            clause_id: `CL-${results.length + 1}`,
            section_ref: sec.section_ref,
            doc_name: sec.doc_name,
            page_number: sec.page_start,
            requirement: unit,
            source_quote: unit.slice(0, 300),
            category,
            mandatory: !/\b(?:optional|desirable)\b/i.test(unit),
            fit_status: fitStatus,
            matched_capabilities: matchedCaps,
            how_meshdefend_fits: howFits,
            gap_or_boundary: gap,
            confidence: "medium",
          },
          results.length,
          {
            pages: opts.pages,
            sourceUrl: opts.sourceUrl,
            docName: sec.doc_name,
            rawLanguage: opts.rawLanguage,
            snapshot: opts.snapshot,
            opportunityTitle: opts.opportunityTitle,
          },
        ),
      );
    }
  }

  return results;
}

function buildBatchSystemPrompt(snapshot: CapabilitySnapshot): string {
  const formatCap = (tag: string, c: CapabilityEntry) => {
    const intg = c.supported_integrations.length > 0 ? ` Integrations: ${c.supported_integrations.join(", ")}.` : "";
    const prereq = c.prerequisites ? ` Prereqs: ${c.prerequisites}.` : "";
    return `- [${tag}] ${c.label}: ${c.description}${intg}${prereq} (Boundary: ${c.boundaries})`;
  };
  const currentBlock = snapshot.capabilities
    .filter((c) => c.availability === "current")
    .map((c) => formatCap("CURRENT / GA", c))
    .join("\n");
  const scopedBlock = snapshot.capabilities
    .filter((c) => c.availability === "scoped")
    .map((c) => formatCap("SCOPED", c))
    .join("\n");
  const roadmapBlock = snapshot.capabilities
    .filter((c) => c.availability === "roadmap")
    .map((c) => `- [ROADMAP ONLY — NEVER DIRECT_FIT] ${c.label}: ${c.description} (Boundary: ${c.boundaries})`)
    .join("\n");
  const liveKbBlock =
    snapshot.kbHighlights.length > 0
      ? `\nVerified Workspace Knowledge Base Excerpts:\n${snapshot.kbHighlights.slice(0, 6).map((k) => `- ${k}`).join("\n")}\n`
      : "";

  return [
    "You are MeshDefend's principal cyber-resilience solutions architect evaluating an official procurement/RFP document.",
    "",
    "Authoritative MeshDefend Product & Knowledge Context:",
    MESHDEFEND_RFP_KNOWLEDGE_CORE,
    liveKbBlock.trim(),
    "",
    "MeshDefend Live Capabilities Registry:",
    currentBlock,
    scopedBlock,
    roadmapBlock,
    "",
    "Strict Grounding & Scope Exclusion Rules:",
    "1. NEVER inflate roadmap capabilities into direct_fit.",
    "2. OUT OF SCOPE (ALWAYS mark fit_status: 'out_of_scope', matched_capabilities: []):",
    "   - Single-app / web / mobile / portal design, development, deployment, CI/CD sustainment, or load/QA testing (e.g. EV portal app, USAF Party Bus platform sustainment, UPI load testing).",
    "   - L1/L2 helpdesk, user training, IT staffing/manpower augmentation, VEX advisory drafting, or single-application managed support/patching.",
    "   - Penetration testing / VAPT-only audits, pure software license renewals, physical hardware box supply/AMC, LOTO safety, batteries, lab instruments, medical devices, clinical trials, or scholarships.",
    "   - Commercial bidder eligibility rules (past performance, turnover, EMD, CERT-In, OEM MAF, local entity) and contractual clauses (Right to Audit, DPDP, Indemnity).",
    "3. ONLY mark 'direct_fit' when the clause explicitly requires enterprise-wide business resilience, Business Impact Analysis (BIA), Crown Jewels/MVC/PMVC critical service mapping, multi-vendor application dependency mapping, Disaster Recovery (DR/BCDR) readiness/testing, immutable/air-gapped backup recovery (Veeam/Rubrik/Cohesity/Commvault), or multi-vendor ResOC observability across an IT estate.",
    "4. Do NOT label generic app uptime monitoring, website patching, or vulnerability advisory writing as Unified Observability or Agentic Remediation.",
    "5. Only cite `matched_capabilities` from the exact bracketed labels above (use [] for out_of_scope).",
    "6. `source_quote` MUST be an exact verbatim 1-2 sentence quote copied straight from the proposal text (15-300 chars) so we can verify the citation.",
    "7. If text is non-English (e.g. Indonesian), translate `requirement`, `how_meshdefend_fits`, and `gap_or_boundary` to clear English while keeping `source_quote` verbatim.",
    "8. Return strictly valid JSON: { \"clauses\": [ ... ] }.",
  ]
    .filter((line) => line !== undefined)
    .join("\n");
}

async function invokeGroqClauseBatch(input: {
  batch: ProposalAnalysisBatch;
  country: RfpCountry;
  rawLanguage: string;
  opportunityTitle: string;
  buyerOrg: string;
  systemPrompt: string;
  customLlmFn?: ClauseBatchLlmFn;
}): Promise<{ clauses: z.infer<typeof LlmClauseBatchSchema>["clauses"]; warning: string | null }> {
  const userPrompt = [
    `Opportunity: ${input.opportunityTitle} (${input.buyerOrg} · Country: ${input.country} · Lang: ${input.rawLanguage})`,
    `Analyze the following structured proposal sections (${input.batch.batch_id}). Extract 2 to 10 key distinct requirements/deliverables/BoQ/eligibility points and map each point to MeshDefend:`,
    "",
    input.batch.prompt_text,
    "",
    `Return strict JSON schema: {"clauses": [{"clause_id": "SOW-3.1", "section_ref": "Section 3.1 ...", "doc_name": "...", "page_number": 4, "requirement": "...", "source_quote": "verbatim quote from text", "category": "resilience_dr|observability_soc|backup_recovery|compliance_governance|hardware_infra|staffing_managed|technical", "mandatory": true, "fit_status": "direct_fit|partial_cosell|adjacent_discovery|out_of_scope", "matched_capabilities": ["Unified Observability"], "how_meshdefend_fits": "Concrete explanation tied to this clause", "gap_or_boundary": "Any OEM/partner/eligibility gap or empty", "confidence": "high|medium|low"}]}`,
  ].join("\n");

  if (input.customLlmFn) {
    try {
      const raw = await input.customLlmFn({
        batch: input.batch,
        prompt: userPrompt,
        systemPrompt: input.systemPrompt,
      });
      const parsed = LlmClauseBatchSchema.parse(raw);
      return { clauses: parsed.clauses, warning: null };
    } catch (err) {
      return {
        clauses: [],
        warning: `Custom clause extractor error in ${input.batch.batch_id}: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  const enrichModels = resolveGroqEnrichModels();
  const mdl = enrichModels[0] || modelFor("fast");
  const fallbackModels = enrichModels.slice(1);
  const invokePoolOnce = async () =>
    runRfpModelWithFallback(
      { groqModel: mdl, groqFallbackModels: fallbackModels },
      async (cfg) => {
        const isGemini = cfg.provider === "gemini";
        const activeModel = cfg.model || mdl;
        const isQwen = activeModel.toLowerCase().includes("qwen");
        const llm = new ChatOpenAI({
          model: activeModel,
          temperature: 0,
          maxTokens: isGemini ? 4096 : isQwen ? 850 : 2200,
          timeout: 70_000,
          maxRetries: isGemini ? 0 : 1,
          modelKwargs: { response_format: { type: "json_object" } },
          apiKey: cfg.apiKey,
          configuration: { baseURL: cfg.baseURL },
        });
        const resp = await llm.invoke([
          { role: "system", content: input.systemPrompt },
          { role: "human", content: userPrompt },
        ]);
        const rawText = extractModelTextContent(resp.content);
        const cleaned = stripReasoningBlocks(rawText);
        const obj = parseGroqJsonObjectPayload(cleaned);
        return LlmClauseBatchSchema.parse(obj);
      },
    );

  try {
    let parsed;
    try {
      parsed = await invokePoolOnce();
    } catch (firstErr) {
      const msg = firstErr instanceof Error ? firstErr.message : String(firstErr ?? "");
      if (/per-minute|TPM|429|temporarily busy/i.test(msg)) {
        await new Promise((resolve) => setTimeout(resolve, 10_000));
        parsed = await invokePoolOnce();
      } else {
        throw firstErr;
      }
    }
    return { clauses: parsed.clauses, warning: null };
  } catch (err) {
    return {
      clauses: [],
      warning: `RFP clause mapping fallback on ${input.batch.batch_id}: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * Runs Map-Phase clause extraction & per-clause fit mapping across batched proposal sections.
 * Falls back cleanly to deterministic multi-clause extraction when `mockLlm` is true or no LLM key is available.
 */
export async function analyzeProposalClausesMapPhase(input: {
  batches: ProposalAnalysisBatch[];
  sections: ProposalSection[];
  pages: ExtractedPdfPage[];
  country: RfpCountry;
  rawLanguage: string;
  opportunityTitle: string;
  buyerOrg: string;
  sourceUrl: string;
  snapshot: CapabilitySnapshot;
  mockLlm?: boolean;
  customLlmFn?: ClauseBatchLlmFn;
}): Promise<{ clauses: RequirementClause[]; warnings: string[]; usedLlm: boolean }> {
  const warnings: string[] = [];
  const docNameFallback = input.sections[0]?.doc_name || "Solicitation Document";

  const hasLiveLlm = !input.mockLlm && (Boolean(input.customLlmFn) || isRfpLlmConfigured(process.env, modelFor("fast")));

  if (!hasLiveLlm || input.batches.length === 0) {
    const detClauses = deterministicExtractProposalClauses({
      sections: input.sections,
      pages: input.pages,
      sourceUrl: input.sourceUrl,
      rawLanguage: input.rawLanguage,
      snapshot: input.snapshot,
      opportunityTitle: input.opportunityTitle,
    });
    return { clauses: detClauses, warnings, usedLlm: false };
  }

  const systemPrompt = buildBatchSystemPrompt(input.snapshot);
  const collectedRaw: Array<z.infer<typeof LlmClauseBatchSchema>["clauses"][number]> = [];

  // Process batches sequentially or with small concurrency=2 to respect Groq TPM rate limits
  const concurrency = input.customLlmFn ? 3 : 2;
  for (let i = 0; i < input.batches.length; i += concurrency) {
    const slice = input.batches.slice(i, i + concurrency);
    const outcomes = await Promise.all(
      slice.map((batch) =>
        invokeGroqClauseBatch({
          batch,
          country: input.country,
          rawLanguage: input.rawLanguage,
          opportunityTitle: input.opportunityTitle,
          buyerOrg: input.buyerOrg,
          systemPrompt,
          customLlmFn: input.customLlmFn,
        }),
      ),
    );
    for (let j = 0; j < outcomes.length; j++) {
      const outcome = outcomes[j];
      const batch = slice[j];
      if (outcome.warning) warnings.push(outcome.warning);
      if (outcome.clauses.length > 0) {
        collectedRaw.push(...outcome.clauses);
      } else {
        // Deterministic backup for any single batch whose LLM call failed
        const fallback = deterministicExtractProposalClauses({
          sections: batch.sections,
          pages: input.pages,
          sourceUrl: input.sourceUrl,
          rawLanguage: input.rawLanguage,
          snapshot: input.snapshot,
          maxClauses: 6,
          opportunityTitle: input.opportunityTitle,
        });
        for (const f of fallback) {
          collectedRaw.push({
            clause_id: f.clause_id,
            section_ref: f.section_ref || "",
            doc_name: f.doc_name || docNameFallback,
            page_number: f.page_number ?? null,
            requirement: f.requirement,
            source_quote: f.citations[0]?.quote || f.requirement.slice(0, 200),
            category: (f.category as any) || "technical",
            mandatory: f.mandatory,
            fit_status: f.fit_status === "unassessed" ? "adjacent_discovery" : f.fit_status,
            matched_capabilities: f.matched_capabilities ?? [],
            how_meshdefend_fits: f.how_meshdefend_fits || "",
            gap_or_boundary: f.gap_or_boundary || "",
            confidence: f.confidence ?? "medium",
          });
        }
      }
    }
  }

  // Deduplicate near-identical clauses across batches while keeping best-quoted/highest-confidence items
  const verified: RequirementClause[] = [];
  for (let idx = 0; idx < collectedRaw.length; idx++) {
    const candidate = sanitizeAndVerifyClause(collectedRaw[idx], idx, {
      pages: input.pages,
      sourceUrl: input.sourceUrl,
      docName: docNameFallback,
      rawLanguage: input.rawLanguage,
      snapshot: input.snapshot,
      opportunityTitle: input.opportunityTitle,
    });
    const dup = verified.some((existing) => tokenSetRatio(existing.requirement, candidate.requirement) >= 84);
    if (!dup) {
      verified.push(candidate);
    }
  }

  return {
    clauses: verified.slice(0, 40),
    warnings,
    usedLlm: true,
  };
}

/**
 * Reduce Phase: aggregates per-clause evidence into deterministic fit_score (0..100),
 * fit_route, structured requirements digest, eligibility flags, and proposal-grounded executive fit narrative.
 */
export function reduceProposalClausesToFit(input: {
  clauses: RequirementClause[];
  country: RfpCountry;
  rawLanguage: string;
  opportunityTitle: string;
  verificationTier: VerificationTier;
  isLateDiscovery: boolean;
  officialSourceUrl: string;
  aggregatorUrl: string;
  combinedRawText: string;
  capabilitiesVersion: string;
  docSha256Bundle: string;
  docsRead: number;
  docsTotal: number;
  pagesRead: number;
  sectionsParsed: number;
  ocrNeededDocs?: number;
  blockedDocs?: number;
  corrigendumDiffNotes?: string[];
}): {
  clauses: RequirementClause[];
  fit_score: number;
  fit_route: FitRoute;
  meshdefend_fit_analysis: string;
  requirements_verified: string;
  buyer_need_summary: string;
  fit_summary_plain: string;
  matched_capabilities: string[];
  outreach_rationale: string;
  eligibility_flags: string[];
  technical_eligibility_risks: string;
  summary: RfpDeepAnalysisSummary;
} {
  const titleAndRaw = `${input.opportunityTitle} ${input.combinedRawText.slice(0, 6_000)}`;
  const disambiguatedHay = stripPhysicalRfpAmbiguities(titleAndRaw);
  const hayLower = disambiguatedHay.toLowerCase();
  const scopeExclusion = detectRfpScopeExclusion(input.opportunityTitle, titleAndRaw);

  const normalizedClauses = scopeExclusion.excluded
    ? input.clauses.map((c) =>
        c.fit_status === "out_of_scope"
          ? c
          : {
              ...c,
              fit_status: "out_of_scope" as const,
              matched_capabilities: [],
              how_meshdefend_fits: `Out of scope: ${scopeExclusion.reason}`,
            },
      )
    : input.clauses;

  const directClauses = normalizedClauses.filter((c) => c.fit_status === "direct_fit");
  const partialClauses = normalizedClauses.filter((c) => c.fit_status === "partial_cosell");
  const adjacentClauses = normalizedClauses.filter((c) => c.fit_status === "adjacent_discovery");
  const outClauses = normalizedClauses.filter((c) => c.fit_status === "out_of_scope");

  // Detect hard procurement eligibility blockers
  const flags = new Set<string>();
  const risks: string[] = [];

  if (/local\s+(?:entity|pt|presence|content)|make-in-india|class-i|sikap|\bnib\b|perusahaan\s+indonesia/i.test(hayLower) || input.country === "ID") {
    flags.add("LOCAL_ENTITY_REQUIRED");
    risks.push(
      input.country === "ID"
        ? "Indonesian PT entity with NIB/SIKaP/INAPROC registration required."
        : "Local entity / domestic content compliance required.",
    );
  }
  if (/cert-?in|empanel|fedramp|cmmc|iso\s*27001|soc\s*2/i.test(hayLower)) {
    flags.add("CERTIFICATION_REQUIRED");
    risks.push("Security/audit certification or empanelment criteria noted (CERT-In / ISO 27001 / FedRAMP / CMMC).");
  }
  if (/oem\s+authori|\bmaf\b|manufacturer\s+authorization/i.test(hayLower)) {
    flags.add("OEM_AUTHORIZATION");
    risks.push("OEM Manufacturer Authorization Form (MAF) required.");
  }
  if (/turnover|annual\s+revenue|net\s*worth/i.test(hayLower)) {
    flags.add("TURNOVER_REQUIREMENT");
    risks.push("Minimum annual turnover / financial standing threshold applies.");
  }
  if (/security\s+clearance|itar|secret\s+clearance/i.test(hayLower)) {
    flags.add("CLEARANCE_REQUIRED");
    risks.push("Facility or personnel security clearance required.");
  }
  if (/\bemd\b|earnest\s+money|bid\s+bond|bank\s+guarantee|jaminan\s+penawaran/i.test(hayLower)) {
    flags.add("BOND_EMD_REQUIRED");
    risks.push("Earnest Money Deposit (EMD) or bid bond required.");
  }
  if (input.isLateDiscovery) {
    flags.add("LATE_DISCOVERY");
    risks.push("Late discovery window (<= 10 days remaining).");
  }
  if (input.verificationTier === "AGGREGATOR_ONLY") {
    flags.add("UNVERIFIED_AGGREGATOR");
    risks.push("Primary official RFP packet not yet attached/verified.");
  }
  const hasHardwareBoxClause = outClauses.some((c) => c.category === "hardware_infra");
  if (
    hasHardwareBoxClause &&
    (outClauses.length >= directClauses.length + partialClauses.length || directClauses.length <= 1) &&
    (directClauses.length > 0 || partialClauses.length > 0 || adjacentClauses.length > 0)
  ) {
    flags.add("HARDWARE_HEAVY_BOQ");
    risks.push("Physical hardware/appliance supply present alongside integration/monitoring scope — requires SI/OEM prime partner.");
  }

  // Compute evidence-weighted score
  const substantiveTotal = Math.max(1, directClauses.length + partialClauses.length + adjacentClauses.length + outClauses.length);
  let score = 15;

  const hasItCyberContext =
    /\b(?:cyber|security\s+operations|managed\s+soc|\bsiem\b|\bbackup\b|disaster\s+recovery|resilien|veeam|rubrik|cohesity|commvault|observability|cmdb)\b/i.test(
      disambiguatedHay,
    );
  const isNonItDominant =
    scopeExclusion.category === "non_it" ||
    NON_IT_FALSE_POSITIVE_RE.test(input.opportunityTitle) ||
    (!hasItCyberContext &&
      directClauses.length === 0 &&
      partialClauses.length === 0 &&
      adjacentClauses.length === 0 &&
      outClauses.length > 0);

  if (scopeExclusion.excluded) {
    score = 12;
    risks.push(scopeExclusion.reason);
  } else if (isNonItDominant && directClauses.length === 0 && partialClauses.length === 0) {
    score = 10;
  } else if (directClauses.length === 0 && partialClauses.length === 0 && adjacentClauses.length === 0) {
    score = outClauses.length > 0 && hasItCyberContext ? 22 : 15;
  } else {
    const weightedPoints =
      directClauses.length * 16 +
      partialClauses.length * 8 +
      adjacentClauses.length * 4;
    const coverageShare =
      (directClauses.length * 1.0 + partialClauses.length * 0.55 + adjacentClauses.length * 0.3) /
      substantiveTotal;

    score = 18 + Math.min(48, weightedPoints) + Math.round(coverageShare * 28);

    // Sparse early COOP / DR discovery notices with explicit resilience/DR context stay discoverable as adjacency
    const hasAdjacentResilienceClause = adjacentClauses.some(
      (c) =>
        c.category === "resilience_dr" ||
        c.category === "backup_recovery" ||
        DIRECT_RESILIENCE_OBS_RE.test(c.requirement || ""),
    );
    if (
      directClauses.length === 0 &&
      partialClauses.length === 0 &&
      hasAdjacentResilienceClause &&
      adjacentClauses.length >= outClauses.length
    ) {
      score = Math.max(score, 38);
    }

    // Bonus for rich verified multi-clause proposal depth
    if (directClauses.length >= 2) score += 6;
    if (flags.has("HARDWARE_HEAVY_BOQ") || outClauses.length / substantiveTotal >= 0.55) {
      // Hardware AMC / box-heavy deals with minor telemetry hooks stay strictly capped below Direct Bid strong tier
      score = Math.min(score, directClauses.length / substantiveTotal >= 0.35 ? 66 : 56);
    }
    const coreOutHeavy = outClauses.length >= 6 && outClauses.length > directClauses.length * 2;
    const appendixOnlyDirect =
      directClauses.length > 0 &&
      directClauses.every((c) => /\b(?:appendix|annex|exhibit|attachment)\b/i.test(c.section_ref || "")) &&
      outClauses.length >= 4;
    if (coreOutHeavy || appendixOnlyDirect) {
      score = Math.min(score, appendixOnlyDirect ? 54 : 62);
      risks.push(
        "Core project scope sits predominantly outside cyber resilience (out-of-scope application/claims workflows); security compliance fits via prime partner/subcontract.",
      );
    }
    if (outClauses.length > directClauses.length * 2 && directClauses.length <= 1) {
      score = Math.min(score, 62);
    }
    if (directClauses.length === 0 && partialClauses.length > 0) {
      score = Math.min(score, 58);
    }
    if (directClauses.length === 0 && partialClauses.length === 0 && adjacentClauses.length > 0) {
      score = Math.min(score, 48);
    }
  }

  score = Math.max(0, Math.min(98, Math.round(score)));

  const hasOutDominance =
    (outClauses.length >= 6 && outClauses.length > directClauses.length * 2) ||
    (directClauses.length > 0 &&
      directClauses.every((c) => /\b(?:appendix|annex|exhibit|attachment)\b/i.test(c.section_ref || "")) &&
      outClauses.length >= 4);

  // Route calculation strictly grounded in enterprise resilience depth & partner blockers (never fall through to DIRECT_BID without direct resilience clauses)
  let fitRoute: FitRoute = "ARCHIVED_NO_FIT";
  if (
    scopeExclusion.excluded ||
    isNonItDominant ||
    score < 36 ||
    (directClauses.length === 0 && partialClauses.length === 0 && adjacentClauses.length === 0)
  ) {
    fitRoute = "ARCHIVED_NO_FIT";
  } else if (
    hasOutDominance ||
    flags.has("LOCAL_ENTITY_REQUIRED") ||
    flags.has("CLEARANCE_REQUIRED") ||
    flags.has("OEM_AUTHORIZATION") ||
    flags.has("TURNOVER_REQUIREMENT") ||
    flags.has("HARDWARE_HEAVY_BOQ") ||
    (input.country === "IN" && flags.has("CERTIFICATION_REQUIRED")) ||
    (directClauses.length <= 1 && partialClauses.length >= 2)
  ) {
    fitRoute =
      directClauses.length === 0 && partialClauses.length === 0 && adjacentClauses.length > 0
        ? "RESELLER_ADJACENCY"
        : "MSP_PARTNER_COSELL";
  } else if (directClauses.length >= 2 || (directClauses.length === 1 && partialClauses.length >= 1 && score >= 62 && outClauses.length <= 1)) {
    fitRoute = "DIRECT_BID";
  } else if (partialClauses.length > 0) {
    fitRoute = "MSP_PARTNER_COSELL";
  } else {
    fitRoute = "RESELLER_ADJACENCY";
  }

  const clipSummaryText = (raw: string, maxLen = 155): string => {
    const clean = raw.replace(/\s+/g, " ").trim().replace(/[.;,\s]+$/, "");
    if (clean.length <= maxLen) return clean;
    const sub = clean.slice(0, maxLen);
    const lastPeriod = sub.lastIndexOf(". ");
    if (lastPeriod >= Math.floor(maxLen * 0.55)) {
      return sub.slice(0, lastPeriod).replace(/[.;,\s]+$/, "");
    }
    const lastSpace = sub.lastIndexOf(" ");
    if (lastSpace >= Math.floor(maxLen * 0.5)) {
      return `${sub.slice(0, lastSpace).replace(/[.,;:\s]+$/, "")}…`;
    }
    return `${sub}…`;
  };

  // Synthesize concrete proposal-grounded fit summary citing exact sections/pages
  const citeClauseRef = (c: RequirementClause) =>
    `${c.section_ref || c.clause_id}${c.page_number ? ` (p. ${c.page_number})` : ""}`;

  const topDirectSummary = directClauses
    .slice(0, 2)
    .map((c) => `${citeClauseRef(c)}: ${clipSummaryText(c.how_meshdefend_fits, 155)}`)
    .join("; ");

  const topPartialSummary = partialClauses
    .slice(0, 2)
    .map((c) => `${citeClauseRef(c)}: ${clipSummaryText(c.how_meshdefend_fits, 155)}`)
    .join("; ");

  const topOutSummary = outClauses
    .slice(0, 2)
    .map((c) => `${citeClauseRef(c)} (${clipSummaryText(c.requirement, 80)})`)
    .join(", ");

  const docBasisNote =
    input.pagesRead > 0
      ? `Across ${input.pagesRead} page${input.pagesRead === 1 ? "" : "s"} (${input.clauses.length} clauses): ${directClauses.length} Direct Fit, ${partialClauses.length} Partial/Co-Sell, ${outClauses.length} Out of Scope.`
      : `${input.clauses.length} extracted requirement point${input.clauses.length === 1 ? "" : "s"} analyzed.`;

  let fitAnalysis = "";
  let outreachRationale = "";

  if (fitRoute === "ARCHIVED_NO_FIT") {
    fitAnalysis = `Low Fit (${score}/100) — ${docBasisNote} No substantive cyber-resilience, backup readiness, or multi-vendor IT observability requirement matches MeshDefend.${topOutSummary ? ` Out-of-scope scope includes ${topOutSummary}.` : ""}`;
    outreachRationale =
      "Archive opportunity unless a subsequent addendum introduces cyber recovery, backup visibility, or business service resilience requirements.";
  } else if (fitRoute === "MSP_PARTNER_COSELL") {
    const partnerCue =
      input.country === "IN"
        ? "CERT-In / GeM prime Indian SI partner"
        : input.country === "ID"
          ? "INAPROC-registered Indonesian PT MSSP partner"
          : "authorized US MSP/cleared prime partner";
    const matchParts = [topDirectSummary, topPartialSummary].filter(Boolean).join(" | ");
    fitAnalysis = `Partner Co-Sell (${score}/100) — ${docBasisNote}${matchParts ? ` Best entry points: ${matchParts}.` : ""}${topOutSummary ? ` SI/Partner must lead out-of-scope items (${topOutSummary}).` : ""}`;
    outreachRationale = `Co-sell through a ${partnerCue}: anchor MeshDefend around ${directClauses[0] ? citeClauseRef(directClauses[0]) : partialClauses[0] ? citeClauseRef(partialClauses[0]) : "telemetry & resilience scope"} while the prime partner carries hardware/OEM MAF and local eligibility.`;
  } else if (fitRoute === "RESELLER_ADJACENCY") {
    fitAnalysis = `Reseller Adjacency (${score}/100) — ${docBasisNote}${topPartialSummary || adjacentClauses[0]?.how_meshdefend_fits ? ` Adjacent hooks: ${topPartialSummary || `${citeClauseRef(adjacentClauses[0])}: ${clipSummaryText(adjacentClauses[0].how_meshdefend_fits, 155)}`}.` : ""}`;
    outreachRationale =
      "Qualify via partner/VAR as an assessment or dependency-visibility overlay without positioning rip-and-replace.";
  } else {
    fitAnalysis = `Direct Bid (${score}/100) — ${docBasisNote}${topDirectSummary ? ` Direct fits: ${topDirectSummary}.` : ""}${topPartialSummary ? ` Co-sell/scoped items: ${topPartialSummary}.` : ""}`;
    outreachRationale =
      input.verificationTier === "AGGREGATOR_ONLY"
        ? "Verify official tender documents on the buyer portal before submitting direct bid responses."
        : "Prepare compliant technical response anchored on the verified Direct Fit sections and submit clarifications only via the official portal.";
  }

  // Synthesize crisp Scope & Requirements digest from top clauses
  const topReqBullets = [...directClauses, ...partialClauses, ...adjacentClauses, ...outClauses]
    .slice(0, 6)
    .map(
      (c) =>
        `• [${c.section_ref || c.clause_id}${c.page_number ? ` · p.${c.page_number}` : ""}] ${c.requirement}`,
    );

  const requirementsVerified =
    topReqBullets.length > 0
      ? topReqBullets.join("\n")
      : cleanRfpDisplaySnippet(input.combinedRawText, input.opportunityTitle, undefined, 900);

  const matchedCapabilities = [
    ...new Set(
      [...directClauses, ...partialClauses, ...adjacentClauses]
        .flatMap((c) => {
          const explicit = Array.isArray(c.matched_capabilities) ? c.matched_capabilities.filter(Boolean) : [];
          if (explicit.length > 0) return explicit;
          if (c.category === "resilience_dr" || c.category === "backup_recovery") {
            return ["Recovery Readiness Assessment", "Critical Service Mapping (Crown Jewels / MVC)"];
          }
          if (c.category === "observability_soc") {
            return ["Unified Observability", "Application Dependency Mapping"];
          }
          return [];
        })
        .filter(Boolean),
    ),
  ].slice(0, 6);

  const buyerNeedSummary =
    normalizedClauses.length > 0
      ? [...directClauses, ...partialClauses, ...adjacentClauses, ...outClauses]
          .slice(0, 2)
          .map((c) => c.requirement.replace(/\s+/g, " ").trim())
          .join(" ")
      : cleanRfpDisplaySnippet(input.combinedRawText, input.opportunityTitle, undefined, 420);

  const primaryDirectFitSentence = directClauses[0]?.how_meshdefend_fits?.replace(/\s+/g, " ").trim() || "";
  const primaryPartialFitSentence = partialClauses[0]?.how_meshdefend_fits?.replace(/\s+/g, " ").trim() || "";
  const primaryAdjacentFitSentence = adjacentClauses[0]?.how_meshdefend_fits?.replace(/\s+/g, " ").trim() || "";

  const fitSummaryPlain =
    fitRoute === "ARCHIVED_NO_FIT"
      ? scopeExclusion.excluded
        ? `No Fit: ${scopeExclusion.reason}`
        : `Not a fit (${score}/100): Solicitation scope sits outside MeshDefend enterprise cyber resilience, dependency mapping, and multi-vendor ResOC observability.`
      : fitRoute === "MSP_PARTNER_COSELL"
        ? `Partner Co-Sell (${score}/100): ${matchedCapabilities.length > 0 ? `Maps to ${matchedCapabilities.slice(0, 3).join(", ")}. ` : ""}${primaryDirectFitSentence || primaryPartialFitSentence || "Position alongside a prime SI/MSP partner carrying local or managed-service delivery."}`
        : fitRoute === "RESELLER_ADJACENCY"
          ? `Reseller Adjacency (${score}/100): ${matchedCapabilities.length > 0 ? `Overlay opportunity via ${matchedCapabilities.slice(0, 2).join(" & ")}. ` : ""}${primaryPartialFitSentence || primaryAdjacentFitSentence || "Position as a complementary ResOC visibility/readiness overlay through a partner."}`
          : `Direct Bid Fit (${score}/100): ${matchedCapabilities.length > 0 ? `Strong match for ${matchedCapabilities.slice(0, 3).join(", ")}. ` : ""}${primaryDirectFitSentence || "Enterprise resilience and recovery readiness requirements match MeshDefend."}`;

  return {
    clauses: normalizedClauses,
    fit_score: score,
    fit_route: fitRoute,
    meshdefend_fit_analysis: fitAnalysis.trim(),
    requirements_verified: requirementsVerified,
    buyer_need_summary: buyerNeedSummary,
    fit_summary_plain: fitSummaryPlain.trim(),
    matched_capabilities: matchedCapabilities,
    outreach_rationale: outreachRationale,
    eligibility_flags: [...flags],
    technical_eligibility_risks:
      risks.join(" ") || "Confirm portal registration, submission format, and SLA penalties.",
    summary: {
      docs_read: input.docsRead,
      docs_total: input.docsTotal,
      pages_read: input.pagesRead,
      sections_parsed: input.sectionsParsed,
      total_clauses: normalizedClauses.length,
      direct_fit_count: directClauses.length,
      partial_cosell_count: partialClauses.length,
      adjacent_count: adjacentClauses.length,
      out_of_scope_count: outClauses.length,
      blockers_count: flags.size,
      ocr_needed_docs: input.ocrNeededDocs ?? 0,
      blocked_docs: input.blockedDocs ?? 0,
      capabilities_version: input.capabilitiesVersion,
      doc_sha256_bundle: input.docSha256Bundle,
      corrigendum_diff_notes: input.corrigendumDiffNotes ?? [],
      score_breakdown: {
        direct_fit_count: directClauses.length,
        partial_cosell_count: partialClauses.length,
        adjacent_count: adjacentClauses.length,
        out_of_scope_count: outClauses.length,
        non_it_rejected: isNonItDominant,
      },
      error: "",
      analyzed_at: new Date().toISOString(),
    },
  };
}

const DeepVerdictAiSchema = z.object({
  is_enterprise_it_or_cyber: z.boolean().default(true),
  fit_route: z
    .enum(["DIRECT_BID", "MSP_PARTNER_COSELL", "RESELLER_ADJACENCY", "ARCHIVED_NO_FIT"])
    .optional(),
  fit_score: z.preprocess(
    (v) => (typeof v === "number" && Number.isFinite(v) ? Math.min(98, Math.max(0, Math.round(v))) : undefined),
    z.number().int().min(0).max(98).optional(),
  ),
  buyer_need_summary: z.string().trim().default("").transform((s) => s.slice(0, 550)),
  fit_summary_plain: z.string().trim().default("").transform((s) => s.slice(0, 550)),
  meshdefend_fit_analysis: z.string().trim().default("").transform((s) => s.slice(0, 900)),
  outreach_rationale: z.string().trim().default("").transform((s) => s.slice(0, 450)),
  matched_capabilities: z
    .array(z.string().trim().transform((s) => s.slice(0, 120)))
    .default([])
    .transform((arr) => arr.filter(Boolean).slice(0, 6)),
  relevant_tech_tags: z
    .array(z.string().trim().transform((s) => s.slice(0, 60)))
    .default([])
    .transform((arr) => arr.filter(Boolean).slice(0, 12)),
});

export type ProposalVerdictAiFn = (args: {
  prompt: string;
  systemPrompt: string;
}) => Promise<Record<string, unknown>>;

/**
 * Synthesizes final Stage-2 Deep Read verdict, calibrated 0-98 score, and plain-English explanations
 * via Gemini using parsed clause evidence and the unified MeshDefend rubric (replacing canned templates).
 */
export async function synthesizeProposalVerdictWithAi(input: {
  opportunityTitle: string;
  buyerOrg: string;
  country: RfpCountry;
  verificationTier: VerificationTier;
  docsRead: number;
  pagesRead: number;
  clauses: RequirementClause[];
  baselineScore: number;
  baselineRoute: FitRoute;
  eligibilityFlags: string[];
  technicalEligibilityRisks: string;
  buyerNeedSummary: string;
  fitSummaryPlain: string;
  meshdefendFitAnalysis: string;
  outreachRationale: string;
  matchedCapabilities: string[];
  isNonItRejected: boolean;
  snapshot: CapabilitySnapshot;
  mockLlm?: boolean;
  customVerdictFn?: ProposalVerdictAiFn;
}): Promise<{
  fit_score: number;
  fit_route: FitRoute;
  buyer_need_summary: string;
  fit_summary_plain: string;
  meshdefend_fit_analysis: string;
  outreach_rationale: string;
  matched_capabilities: string[];
  relevant_tech_tags: string[] | null;
  non_it_rejected: boolean;
  usedAi: boolean;
}> {
  const fallback = {
    fit_score: input.baselineScore,
    fit_route: input.baselineRoute,
    buyer_need_summary: input.buyerNeedSummary,
    fit_summary_plain: input.fitSummaryPlain,
    meshdefend_fit_analysis: input.meshdefendFitAnalysis,
    outreach_rationale: input.outreachRationale,
    matched_capabilities: input.matchedCapabilities,
    relevant_tech_tags: input.isNonItRejected ? ([] as string[]) : null,
    non_it_rejected: input.isNonItRejected,
    usedAi: false,
  };

  if (input.mockLlm) return fallback;
  const groqFallback = modelFor("fast");
  if (!input.customVerdictFn && !isRfpLlmConfigured(process.env, groqFallback)) {
    return fallback;
  }

  const systemPrompt = [
    "You are MeshDefend's Senior RFP Bid & Solutions Architect reviewing Deep Read clause evidence.",
    MESHDEFEND_RFP_KNOWLEDGE_CORE,
    MESHDEFEND_SCORING_RUBRIC,
    `Allowed capability labels ONLY: ${CANONICAL_RFP_CAPABILITY_LABELS.join(", ")}.`,
    "RULES:",
    "1. Write specific, concrete plain-English assessments grounded in the extracted clauses and pages below. Avoid generic canned marketing templates.",
    "2. Never invent capabilities outside MeshDefend's verified catalog (never pitch Business Recovery Orchestration / automated cleanroom repair as GA).",
    "3. If the solicitation is physical construction, turnkey SCIF/facility enclosure, lab cleanroom, mechanical hardware, CPA SOC 1/2/3 audit, or single-app dev, set is_enterprise_it_or_cyber=false (or ARCHIVED_NO_FIT), fit_score<=15, matched_capabilities=[], relevant_tech_tags=[].",
    "4. Output ONLY valid JSON matching: {is_enterprise_it_or_cyber, fit_route, fit_score, buyer_need_summary, fit_summary_plain, meshdefend_fit_analysis, outreach_rationale, matched_capabilities, relevant_tech_tags}.",
  ].join("\n\n");

  const clauseDigest = input.clauses
    .slice(0, 18)
    .map((c, idx) => {
      const ref = `${c.section_ref || c.clause_id || `REQ-${idx + 1}`}${c.page_number ? ` p.${c.page_number}` : ""}`;
      return `- [${ref} | ${c.fit_status}] ${c.requirement.slice(0, 220)}${c.how_meshdefend_fits ? ` -> Fit: ${c.how_meshdefend_fits.slice(0, 160)}` : ""}`;
    })
    .join("\n");

  const prompt = [
    `Opportunity: ${input.opportunityTitle}`,
    `Buyer: ${input.buyerOrg} (${input.country}) | Verification: ${input.verificationTier} | Coverage: ${input.docsRead} doc(s), ${input.pagesRead} page(s), ${input.clauses.length} clause(s)`,
    `Eligibility Flags: ${input.eligibilityFlags.join(", ") || "None"} | Risks: ${input.technicalEligibilityRisks || "None"}`,
    `Extracted Clause Evidence:\n${clauseDigest || "No clauses extracted."}`,
  ].join("\n\n");

  try {
    let parsed: z.infer<typeof DeepVerdictAiSchema>;
    if (input.customVerdictFn) {
      parsed = DeepVerdictAiSchema.parse(await input.customVerdictFn({ prompt, systemPrompt }));
    } else {
      const enrichModels = resolveGroqEnrichModels();
      parsed = await runRfpModelWithFallback(
        { groqModel: enrichModels[0] || groqFallback, groqFallbackModels: enrichModels.slice(1) },
        async (cfg) => {
          const isGemini = cfg.provider === "gemini";
          const llm = new ChatOpenAI({
            model: cfg.model || groqFallback,
            temperature: 0,
            maxTokens: isGemini ? 1400 : 850,
            timeout: 40_000,
            maxRetries: isGemini ? 0 : 1,
            modelKwargs: { response_format: { type: "json_object" } },
            apiKey: cfg.apiKey,
            configuration: { baseURL: cfg.baseURL },
          });
          const msg = await llm.invoke([
            ["system", systemPrompt],
            ["human", prompt],
          ]);
          const txt =
            typeof msg.content === "string"
              ? msg.content
              : Array.isArray(msg.content)
                ? msg.content.map((p: any) => (typeof p?.text === "string" ? p.text : "")).join("")
                : String(msg.content ?? "");
          return DeepVerdictAiSchema.parse(parseGroqJsonObjectPayload(stripReasoningBlocks(txt)));
        },
      );
    }

    const directCount = input.clauses.filter((c) => c.fit_status === "direct_fit").length;
    const partialCount = input.clauses.filter((c) => c.fit_status === "partial_cosell").length;
    const adjacentCount = input.clauses.filter((c) => c.fit_status === "adjacent_discovery").length;
    const flagSet = new Set(input.eligibilityFlags);
    const hasPartnerBlocker =
      flagSet.has("LOCAL_ENTITY_REQUIRED") ||
      flagSet.has("CLEARANCE_REQUIRED") ||
      flagSet.has("OEM_AUTHORIZATION") ||
      flagSet.has("TURNOVER_REQUIREMENT") ||
      flagSet.has("HARDWARE_HEAVY_BOQ") ||
      (input.country === "IN" && flagSet.has("CERTIFICATION_REQUIRED"));

    const nonIt = input.isNonItRejected || !parsed.is_enterprise_it_or_cyber;
    let route: FitRoute = parsed.fit_route ?? input.baselineRoute;
    let score = typeof parsed.fit_score === "number" ? parsed.fit_score : input.baselineScore;

    if (nonIt) {
      route = "ARCHIVED_NO_FIT";
      score = Math.min(18, Math.max(8, score));
    } else if (directCount === 0 && partialCount === 0 && adjacentCount === 0 && input.clauses.length > 0) {
      route = "ARCHIVED_NO_FIT";
      score = Math.min(28, Math.max(10, score));
    } else if (route === "DIRECT_BID" && directCount === 0) {
      route = partialCount > 0 ? "MSP_PARTNER_COSELL" : adjacentCount > 0 ? "RESELLER_ADJACENCY" : "ARCHIVED_NO_FIT";
    }
    if (route === "DIRECT_BID" && hasPartnerBlocker) {
      route = "MSP_PARTNER_COSELL";
    }

    if (route === "ARCHIVED_NO_FIT") {
      score = Math.min(28, Math.max(8, score));
    } else if (route === "RESELLER_ADJACENCY") {
      score = Math.min(55, Math.max(36, score));
    } else if (route === "MSP_PARTNER_COSELL") {
      score = Math.min(86, Math.max(45, score));
    } else if (route === "DIRECT_BID") {
      score = Math.min(95, Math.max(62, score));
    }

    const validCaps =
      route === "ARCHIVED_NO_FIT"
        ? []
        : parsed.matched_capabilities.filter((c) =>
            (CANONICAL_RFP_CAPABILITY_LABELS as readonly string[]).includes(c),
          );

    return {
      fit_score: Math.round(score),
      fit_route: route,
      buyer_need_summary: parsed.buyer_need_summary || input.buyerNeedSummary,
      fit_summary_plain: parsed.fit_summary_plain || input.fitSummaryPlain,
      meshdefend_fit_analysis:
        parsed.meshdefend_fit_analysis || parsed.fit_summary_plain || input.meshdefendFitAnalysis,
      outreach_rationale: parsed.outreach_rationale || input.outreachRationale,
      matched_capabilities: validCaps.length > 0 ? validCaps : route === "ARCHIVED_NO_FIT" ? [] : input.matchedCapabilities,
      relevant_tech_tags: nonIt
        ? []
        : parsed.relevant_tech_tags.length > 0
          ? parsed.relevant_tech_tags.slice(0, 8)
          : route === "ARCHIVED_NO_FIT"
            ? []
            : null,
      non_it_rejected: nonIt,
      usedAi: true,
    };
  } catch {
    return fallback;
  }
}
