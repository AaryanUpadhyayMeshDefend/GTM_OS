import { createHash } from "node:crypto";
import { ChatOpenAI } from "@langchain/openai";
import type { Pool } from "pg";
import { z } from "zod";
import {
  chatClientConfig,
  modelFor,
  parseGroqJsonObjectPayload,
  resolveGroqEnrichModels,
  runWithGroqPool,
  stripReasoningBlocks,
} from "../lib/llm.js";
import {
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

const LlmClauseBatchSchema = z.object({
  clauses: z
    .array(
      z.object({
        clause_id: z.string().trim().optional().default("").transform((s) => s.slice(0, 40)),
        section_ref: z.string().trim().optional().default("").transform((s) => s.slice(0, 160)),
        doc_name: z.string().trim().optional().default("").transform((s) => s.slice(0, 160)),
        page_number: z.number().int().min(0).nullable().optional().default(null),
        requirement: z.string().trim().min(8).transform((s) => s.slice(0, 700)),
        source_quote: z.string().trim().min(6).transform((s) => s.slice(0, 360)),
        category: z
          .enum([
            "resilience_dr",
            "observability_soc",
            "backup_recovery",
            "compliance_governance",
            "hardware_infra",
            "staffing_managed",
            "technical",
          ])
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
      }),
    )
    .max(20)
    .default([]),
});

export type ClauseBatchLlmFn = (args: {
  batch: ProposalAnalysisBatch;
  prompt: string;
  systemPrompt: string;
}) => Promise<Record<string, unknown>>;

/**
 * Loads live MeshDefend capabilities from `cyber_capability_registry` (or built-in fallback)
 * along with workspace knowledge snippets and computes a deterministic hash for cache invalidation.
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
      const wsRes = await pool.query<{ title: string; content_markdown: string }>(
        `SELECT title, left(content_markdown, 500) AS content_markdown
           FROM workspace_knowledge_docs
          WHERE (owner_oid = $1 OR owner_oid = 'workspace')
            AND is_active = true
            AND category IN ('company_product', 'approved_claims', 'case_study')
          ORDER BY updated_at DESC
          LIMIT 3`,
        [ownerOid],
      );
      for (const r of wsRes.rows) {
        const cleaned = String(r.content_markdown ?? "")
          .replace(/^---[\s\S]*?---\s*/m, "")
          .replace(/[#*_`>|]+/g, " ")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 220);
        if (cleaned.length >= 25) kbHighlights.push(`${r.title}: ${cleaned}`);
      }
    } catch {
      // Optional enrichment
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

const NON_IT_FALSE_POSITIVE_RE =
  /\b(?:water\s+supply|debris\s+management|standoff\s+defeat|explosive\s+hazards?|munitions|ammunition|ordnance|janitorial|custodial|landscaping|road\s+paving|asphalt|catering|plumbing|roofing|hvac\s+(?:duct|filter|chiller)|office\s+furniture|uniforms|medical\s+consumables|concrete\s+work|excavation)\b/i;

const PHYSICAL_HARDWARE_BOX_RE =
  /\b(?:(?:supply|delivery|procure(?:ment)?)\s+(?:and\s+)?(?:install(?:ation)?|delivery|deployment)?(?:\s+of)?\s+(?:[a-z0-9()-]+\s+){0,5}?(?:ngfw|next[\s-]+generation\s+firewalls?|firewalls?|switches|routers|laptops|desktops|printers|appliances|physical\s+servers|ups|racks?)|hardware\s+(?:supply|procurement|amc)|blanket\s+purchase\s+of\s+laptops|physical\s+cabling|earthing|structured\s+cabling|dg\s+set|rack\s+mount)\b/i;

const DIRECT_RESILIENCE_OBS_RE =
  /\b(?:backup\s+(?:monitoring|verification|validation|audit|readiness|reporting)|immutable\s+backup|immutability|air[\s-]?gap(?:ped)?|cyber\s+resilien(?:ce|t)|resoc|recovery\s+(?:readiness|posture|testing|validation|assurance|verification)|rpo\b|rto\b|disaster\s+recovery|bcdr|application\s+dependency|service\s+dependency|crown\s+jewels|minimum\s+viable|observability|multi[\s-]?vendor\s+(?:monitoring|visibility|telemetry)|correlat(?:e|ing)\s+.*(?:signals?|alerts?|failures?)|incident\s+(?:triage|root\s+cause|correlation|troubleshooting)|veeam|rubrik|cohesity|commvault)\b/i;

const PARTIAL_IT_OPS_RE =
  /\b(?:24\s*[x×]\s*7\s+(?:monitoring|soc|noc|support|operations)|siem|soar|mdr|edr|xdr|noc|soc\b|telemetry|syslog|snmp|integration\s+with\s+(?:siem|soc|itsm|cmdb|existing)|managed\s+(?:security|services)|sla\s+(?:monitoring|uptime|reporting)|availability\s+(?:99|monitoring)|cmdb|asset\s+discovery|vulnerability\s+remediation|maintenance\s+and\s+support)\b/i;

const ADJACENT_IT_RE =
  /\b(?:software\s+(?:subscription|licensing|deployment)|authorization\s+and\s+assessment|ato\b|nist\s+800|iso\s*27001|fedramp|cmmc|penetration\s+test|vapt|varonis|data\s+governance|cybersecurity\s+assessment|cloud\s+(?:infrastructure|security|migration)|data\s+cent(?:er|re)|co-?location|root\s+ca|pki|websites?\s+and\s+mobile|management\s+information\s+system|intelligent\s+transportation|keamanan\s+siber|keamanan\s+informasi|pusat\s+data|pemeliharaan\s+server|sistem\s+informasi|perangkat\s+lunak|lisensi\s+(?:aplikasi|software)|alat\s+pengolah\s+data)\b/i;

const BROAD_IT_SOFTWARE_RE =
  /\b(?:software|cyber|network|server|storage|backup|disaster\s+recovery|database|virtuali[sz]ation|firewall|endpoint|cloud|soc|siem|monitoring|application|system\s+integration|managed\s+services?|empanelment|pelayanan\s+ti|jaringan\s+komputer|komputer)\b/i;

const ELIGIBILITY_CLAUSE_RE =
  /\b(?:cert-?in|empanel|oem\s+authori|maf\b|manufacturer\s+authorization|make\s+in\s+india|local\s+(?:entity|presence|content|office)|tkdn|\bnib\b|sikap|turnover|net\s*worth|past\s+performance|security\s+clearance|\bemd\b|earnest\s+money|bid\s+bond)\b/i;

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
function sanitizeAndVerifyClause(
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
  },
): RequirementClause {
  const combined = `${raw.requirement} ${raw.source_quote}`.trim();
  const quoteCheck = verifyQuoteInPages(raw.source_quote, opts.pages, raw.page_number);

  let fitStatus: ClauseFitStatus = raw.fit_status;
  let matchedCaps = normalizeCapabilityMatches(raw.matched_capabilities ?? [], opts.snapshot);
  let howFits = (raw.how_meshdefend_fits ?? "").trim();
  let gap = (raw.gap_or_boundary ?? "").trim();
  let category = raw.category || "technical";

  // 1. Block non-IT physical keywords masquerading as backup/security
  if (
    NON_IT_FALSE_POSITIVE_RE.test(combined) &&
    !/\b(?:veeam|rubrik|cohesity|commvault|siem|soar|resoc|immutable\s+backup|enterprise\s+it)\b/i.test(combined)
  ) {
    fitStatus = "out_of_scope";
    matchedCaps = [];
    category = "hardware_infra";
    howFits =
      "Out of scope: Clause describes physical, civil, defense ordnance, or facility operations rather than enterprise IT or cyber resilience software.";
    gap = gap || "Non-IT / physical work scope outside MeshDefend software platform.";
  }

  // 2. Hardware appliance box supply must not be labeled direct_fit
  if (
    PHYSICAL_HARDWARE_BOX_RE.test(combined) &&
    !DIRECT_RESILIENCE_OBS_RE.test(combined) &&
    fitStatus === "direct_fit"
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
        "Out of scope for direct product delivery: covers hardware appliance procurement/maintenance rather than cyber resilience or observability software.";
      gap = gap || "Hardware OEM supply, rack installation, or physical AMC outside MeshDefend core scope.";
    }
  }

  // 3. Contractual boilerplate (Right to Audit, legal DPDP/privacy obligations, policy facilitation) != direct_fit
  const auditScopeText = `${raw.section_ref ?? ""} ${combined}`;
  if (
    fitStatus === "direct_fit" &&
    /\b(?:right\s+to\s+audit|furnish.*(?:records|information).*auditors?|deficiencies?\s+identified\s+by\s+the\s+audit|digital\s+personal\s+data\s+protection|common\s+agreement|caucuses?\s+and\s+workgroups)\b/i.test(
      auditScopeText,
    ) &&
    !DIRECT_RESILIENCE_OBS_RE.test(auditScopeText)
  ) {
    fitStatus = "out_of_scope";
    matchedCaps = [];
    category = "compliance_governance";
    howFits =
      "Contractual/legal or governance obligation for the prime bidder — not a technical software requirement for cyber resilience or observability.";
    gap = gap || "Standard contractual/governance clause handled by prime bidder.";
  }

  // 4. Capability Anchor Guard: general app dev / QA staffing / business workflows without telemetry/resilience keywords != direct_fit
  const RESILIENCE_ANCHOR_RE =
    /\b(?:monitor(?:ing)?|telemetry|observability|backup|restor(?:e|ation)|recover(?:y|ing)|resilien(?:ce|t)|failover|rpo|rto|dependenc(?:y|ies)|topology|cmdb|incident|outage|correlat(?:e|ing)|remediat(?:e|ion)|siem|soar|mdr|edr|xdr|soc\b|veeam|rubrik|cohesity|commvault|immutable|air[\s-]?gap)\b/i;
  if (
    fitStatus === "direct_fit" &&
    !RESILIENCE_ANCHOR_RE.test(auditScopeText)
  ) {
    fitStatus = /\b(?:payroll|pension|staffing|manpower|qa\s+testing|interoperability|stakeholder|training|education)\b/i.test(
      auditScopeText,
    )
      ? "out_of_scope"
      : "adjacent_discovery";
    matchedCaps = fitStatus === "out_of_scope" ? [] : matchedCaps.slice(0, 1);
    howFits =
      fitStatus === "out_of_scope"
        ? "General business process, staffing, or training scope outside MeshDefend's cyber resilience and observability software."
        : "General IT/modernization clause without explicit backup, DR, or multi-vendor observability scope — qualify whether resilience visibility is in scope.";
    gap = gap || "Confirm concrete telemetry, backup/DR, or operational visibility deliverables.";
  }

  // 5. Strictly prevent roadmap capability from inflating fit_status to direct_fit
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
}): RequirementClause[] {
  const maxClauses = opts.maxClauses ?? 24;
  const results: RequirementClause[] = [];
  const seenReqs = new Set<string>();

  const candidateSections = opts.sections
    .filter((s) => s.section_type !== "boilerplate_legal")
    .sort((a, b) => b.signal_score - a.signal_score);

  for (const sec of candidateSections) {
    if (results.length >= maxClauses) break;

    // Break section into substantive sentences / bullet points (40..360 chars)
    const rawUnits = sec.text
      .split(/\n+|(?<=[.!?])\s+(?=[A-Z0-9•\-])/)
      .map((u) => u.replace(/^[\s•\-–*]+/, "").replace(/\s+/g, " ").trim())
      .filter((u) => u.length >= 45 && u.length <= 420);

    for (const unit of rawUnits) {
      if (results.length >= maxClauses) break;
      const normKey = unit.toLowerCase().slice(0, 90);
      if (seenReqs.has(normKey)) continue;

      const hasTech =
        DIRECT_RESILIENCE_OBS_RE.test(unit) ||
        PARTIAL_IT_OPS_RE.test(unit) ||
        ADJACENT_IT_RE.test(unit) ||
        BROAD_IT_SOFTWARE_RE.test(unit);
      const hasHw = PHYSICAL_HARDWARE_BOX_RE.test(unit);
      const hasElig = ELIGIBILITY_CLAUSE_RE.test(unit);
      const hasNonIt = NON_IT_FALSE_POSITIVE_RE.test(unit);

      if (!hasTech && !hasHw && !hasElig && !hasNonIt) continue;
      seenReqs.add(normKey);

      let fitStatus: Exclude<ClauseFitStatus, "unassessed"> = "out_of_scope";
      let matchedCaps: string[] = [];
      let category = "technical";
      let howFits = "";
      let gap = "";

      if (hasNonIt && !/\b(?:veeam|rubrik|cohesity|commvault|siem|resoc|immutable\s+backup)\b/i.test(unit)) {
        fitStatus = "out_of_scope";
        category = "hardware_infra";
        howFits = "Non-IT / physical work scope (outside MeshDefend software platform).";
        gap = "Exclude from MeshDefend delivery.";
      } else if (DIRECT_RESILIENCE_OBS_RE.test(unit) && !hasHw) {
        fitStatus = "direct_fit";
        category = "resilience_dr";
        matchedCaps = ["Unified Observability", "Recovery Readiness Assessment"];
        if (/\b(?:dependency|topology|application|crown\s+jewel|business\s+service|blast\s+radius|rto|rpo)\b/i.test(unit)) {
          matchedCaps.push("Application Dependency Mapping", "Critical Service Mapping (Crown Jewels / MVC)");
        }
        if (/\b(?:correlat|root\s+cause|troubleshoot|incident|failure)\b/i.test(unit)) {
          matchedCaps.push("Agentic Troubleshooting");
        }
        howFits = `Directly maps to MeshDefend ${matchedCaps.slice(0, 2).join(" & ")}: provides unified multi-vendor resilience telemetry, service-dependency context, and ongoing recovery readiness verification for this clause.`;
      } else if (hasHw && PARTIAL_IT_OPS_RE.test(unit)) {
        fitStatus = "partial_cosell";
        category = "hardware_infra";
        matchedCaps = ["Unified Observability", "Application Dependency Mapping"];
        howFits =
          "Hardware appliance supply sits with OEM/SI partner, while operational telemetry, SLA visibility, and upstream service dependency monitoring fit MeshDefend Unified Observability.";
        gap = "Partner/SI required for physical appliance delivery, installation, and OEM warranty.";
      } else if (hasHw) {
        fitStatus = "out_of_scope";
        category = "hardware_infra";
        howFits = "Hardware supply / physical AMC item — outside MeshDefend software scope unless bundled with resilience observability.";
        gap = "OEM / System Integrator supply scope.";
      } else if (PARTIAL_IT_OPS_RE.test(unit)) {
        fitStatus = "partial_cosell";
        category = "observability_soc";
        matchedCaps = ["Unified Observability", "Agentic Troubleshooting"];
        howFits =
          "Supports IT/SOC monitoring & operations by correlating infrastructure, backup, and security telemetry to isolate operational bottlenecks and speed up resilience triage.";
        gap = "Confirm whether buyer expects full L1/L2 SOC analyst staffing (partner-led) vs visibility software.";
      } else if (ADJACENT_IT_RE.test(unit) || BROAD_IT_SOFTWARE_RE.test(unit)) {
        fitStatus = "adjacent_discovery";
        category = "compliance_governance";
        matchedCaps = ["Critical Service Mapping (Crown Jewels / MVC)", "Recovery Readiness Assessment"];
        howFits =
          "Supports assessment/licensing workstreams by inventorying critical business services, dependencies, and protection posture; formal audit sign-off or license resale stays partner-led.";
        gap = "Clarify whether software/assessment delivery includes resilience visibility or pure compliance/resale.";
      } else if (hasElig) {
        fitStatus = "partial_cosell";
        category = "compliance_governance";
        matchedCaps = [];
        howFits =
          "Procurement eligibility / commercial prerequisite (e.g., OEM MAF, CERT-In, turnover, or local entity) — fulfill through a prime partner or SI consortium.";
        gap = "Prime/local partner qualification required.";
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
          },
        ),
      );
    }
  }

  return results;
}

function buildBatchSystemPrompt(snapshot: CapabilitySnapshot): string {
  const currentBlock = snapshot.capabilities
    .filter((c) => c.availability === "current")
    .map((c) => `- [CURRENT / GA] ${c.label}: ${c.description} (Boundary: ${c.boundaries})`)
    .join("\n");
  const scopedBlock = snapshot.capabilities
    .filter((c) => c.availability === "scoped")
    .map((c) => `- [SCOPED] ${c.label}: ${c.description} (Boundary: ${c.boundaries})`)
    .join("\n");
  const roadmapBlock = snapshot.capabilities
    .filter((c) => c.availability === "roadmap")
    .map((c) => `- [ROADMAP ONLY — NEVER DIRECT_FIT] ${c.label}: ${c.description}`)
    .join("\n");

  return [
    "You are MeshDefend's principal cyber-resilience solutions architect evaluating an official procurement/RFP document.",
    "Read the proposal sections carefully and extract discrete, concrete requirements, technical deliverables, SLAs, architecture clauses, BoQ items, and bidder eligibility rules.",
    "For EACH extracted point, evaluate honestly and specifically HOW MeshDefend can fit (or why it does NOT fit).",
    "",
    "MeshDefend Capabilities Matrix:",
    currentBlock,
    scopedBlock,
    roadmapBlock,
    "",
    "Strict Grounding & Fit Rules:",
    "1. NEVER inflate roadmap capabilities into direct_fit.",
    "2. Physical/non-IT work (water supply, debris, explosives, construction, catering, furniture) -> ALWAYS out_of_scope even if words like 'backup' or 'AWS' appear.",
    "3. Physical hardware supply (e.g., 'supply 12 firewalls/switches/laptops', 'IBM P880 server hardware AMC') -> out_of_scope for boxes/AMC; ONLY mark partial_cosell if the specific clause ALSO explicitly requires software telemetry/monitoring/failover readiness/dependency visibility.",
    "4. Legal/contractual clauses (Right to Audit, DPDP/Privacy Law liability, Indemnity, Dispute Resolution, Stakeholder Facilitation) -> ALWAYS out_of_scope (NEVER direct_fit).",
    "5. Only cite `matched_capabilities` from the exact bracketed labels above (use [] for out_of_scope).",
    "6. `source_quote` MUST be an exact verbatim 1-2 sentence quote copied straight from the proposal text (15-300 chars) so we can verify the citation.",
    "7. If text is non-English (e.g. Indonesian), translate `requirement`, `how_meshdefend_fits`, and `gap_or_boundary` to clear English while keeping `source_quote` verbatim.",
    "8. Return strictly valid JSON: { \"clauses\": [ ... ] }.",
  ].join("\n");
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
  const invokePoolOnce = async () => {
    const rawText = await runWithGroqPool(
      { model: mdl, fallbackModels },
      async (cfg) => {
        const isGroq = cfg.baseURL.includes("api.groq.com");
        const llm = new ChatOpenAI({
          model: cfg.model || mdl,
          temperature: 0,
          maxTokens: isGroq ? 2200 : 3500,
          timeout: 70_000,
          maxRetries: 1,
          ...(isGroq ? { modelKwargs: { response_format: { type: "json_object" } } } : {}),
          apiKey: cfg.apiKey,
          configuration: { baseURL: cfg.baseURL },
        });
        const resp = await llm.invoke([
          { role: "system", content: input.systemPrompt },
          { role: "human", content: userPrompt },
        ]);
        return typeof resp.content === "string" ? resp.content : JSON.stringify(resp.content);
      },
    );
    const cleaned = stripReasoningBlocks(rawText);
    const obj = parseGroqJsonObjectPayload(cleaned);
    return LlmClauseBatchSchema.parse(obj);
  };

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
      warning: `Groq clause mapping fallback on ${input.batch.batch_id}: ${err instanceof Error ? err.message : String(err)}`,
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

  const hasLiveLlm = !input.mockLlm && (Boolean(input.customLlmFn) || chatClientConfig(process.env, modelFor("fast")) !== null);

  if (!hasLiveLlm || input.batches.length === 0) {
    const detClauses = deterministicExtractProposalClauses({
      sections: input.sections,
      pages: input.pages,
      sourceUrl: input.sourceUrl,
      rawLanguage: input.rawLanguage,
      snapshot: input.snapshot,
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
  outreach_rationale: string;
  eligibility_flags: string[];
  technical_eligibility_risks: string;
  summary: RfpDeepAnalysisSummary;
} {
  const directClauses = input.clauses.filter((c) => c.fit_status === "direct_fit");
  const partialClauses = input.clauses.filter((c) => c.fit_status === "partial_cosell");
  const adjacentClauses = input.clauses.filter((c) => c.fit_status === "adjacent_discovery");
  const outClauses = input.clauses.filter((c) => c.fit_status === "out_of_scope");

  const titleAndRaw = `${input.opportunityTitle} ${input.combinedRawText.slice(0, 6_000)}`;
  const hayLower = titleAndRaw.toLowerCase();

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

  const isNonItDominant =
    NON_IT_FALSE_POSITIVE_RE.test(input.opportunityTitle) ||
    (directClauses.length === 0 &&
      partialClauses.length === 0 &&
      adjacentClauses.length === 0 &&
      outClauses.length > 0);

  if (isNonItDominant && directClauses.length === 0 && partialClauses.length === 0) {
    score = 10;
  } else {
    const weightedPoints =
      directClauses.length * 16 +
      partialClauses.length * 8 +
      adjacentClauses.length * 4;
    const coverageShare =
      (directClauses.length * 1.0 + partialClauses.length * 0.55 + adjacentClauses.length * 0.3) /
      substantiveTotal;

    score = 18 + Math.min(48, weightedPoints) + Math.round(coverageShare * 28);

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
      score = Math.min(score, 65);
    }
  }

  score = Math.max(0, Math.min(98, Math.round(score)));

  const hasOutDominance =
    (outClauses.length >= 6 && outClauses.length > directClauses.length * 2) ||
    (directClauses.length > 0 &&
      directClauses.every((c) => /\b(?:appendix|annex|exhibit|attachment)\b/i.test(c.section_ref || "")) &&
      outClauses.length >= 4);

  // Route calculation grounded in clause breakdown & blockers
  let fitRoute: FitRoute = "DIRECT_BID";
  if (score < 32 || (directClauses.length === 0 && partialClauses.length === 0 && adjacentClauses.length === 0)) {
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
    fitRoute = "MSP_PARTNER_COSELL";
  } else if (directClauses.length === 0 && adjacentClauses.length > 0) {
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
      : input.combinedRawText.slice(0, 900).replace(/\s+/g, " ").trim();

  return {
    clauses: input.clauses,
    fit_score: score,
    fit_route: fitRoute,
    meshdefend_fit_analysis: fitAnalysis.trim(),
    requirements_verified: requirementsVerified,
    outreach_rationale: outreachRationale,
    eligibility_flags: [...flags],
    technical_eligibility_risks:
      risks.join(" ") || "Confirm portal registration, submission format, and SLA penalties.",
    summary: {
      docs_read: input.docsRead,
      docs_total: input.docsTotal,
      pages_read: input.pagesRead,
      sections_parsed: input.sectionsParsed,
      total_clauses: input.clauses.length,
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
