import { createHash, randomUUID } from "node:crypto";
import { ChatOpenAI } from "@langchain/openai";
import type { Pool } from "pg";
import type { PgBoss } from "pg-boss";
import { z } from "zod";
import { chatClientConfig, extractModelTextContent, modelFor, parseGroqJsonObjectPayload, resolveGroqEnrichModels, runWithGroqPool, stripReasoningBlocks, structuredOutputSchema } from "../lib/llm.js";
import { chunkDocumentText } from "../lib/skills/ingest-document.js";
import { meshdefendMemoryTemplates } from "../lib/skills/templates.js";
import { textSearchQuery } from "../lib/agents/retrieval.js";
import { founderAngles as builtinAngles, hookFormulas as builtinFormulas } from "../lib/agents/linkedin-formulas.js";
import { editorialStandardsCompact } from "../lib/agents/editorial-standards.js";

export const SHARED_WORKSPACE_OID = "workspace";

export function resolveSharedBrandOwner(ownerOid: string): string {
  const trimmed = ownerOid.trim();
  if (
    !trimmed ||
    trimmed === "local-preview" ||
    trimmed === "meshdefend-local-dev" ||
    trimmed.startsWith("email:") ||
    trimmed.startsWith("entra:")
  ) {
    return SHARED_WORKSPACE_OID;
  }
  return trimmed;
}

export const docCategories = [
  "company_product",
  "approved_claims",
  "case_study",
  "founder_story",
  "voice_style",
  "competitor_battlecard",
  "audience_icp",
  "content_playbook",
  "transcript",
  "custom",
] as const;
export type KnowledgeDocCategory = typeof docCategories[number];

export const trustTiers = ["verified_internal", "author_work", "external_blog"] as const;
export type DocTrustTier = typeof trustTiers[number];

export const injectModes = ["always_core", "rag_search", "disabled"] as const;
export type DocInjectMode = typeof injectModes[number];

export type TargetAudienceRule = { key: string; label: string; description: string };
export type PreferredTermRule = { avoid: string; use_instead: string; reason?: string };
export type PostTypeGuidance = { key: string; label: string; guidance: string };
export type LengthPresetRange = { min: number; max: number; label: string };
export type LengthPresets = {
  short: LengthPresetRange;
  standard: LengthPresetRange;
  deep: LengthPresetRange;
};

export type WorkspaceBrandConfig = {
  ownerOid: string;
  companyName: string;
  ownedDomains: string[];
  competitorDomains: string[];
  positioningSummary: string;
  targetAudiences: TargetAudienceRule[];
  newsletterName: string;
  newsletterTagline: string;
  newsletterFooter: string;
  newsletterAccentHex: string;
  timezone: string;
  blogSyncCron: string;
  peopleSyncCron: string;
  socialSyncCron: string;
  blogLookbackDays: number;
  updatedAt?: string;
};

export type WorkspaceAuthorProfile = {
  id: string;
  ownerOid: string;
  slug: string;
  displayName: string;
  roleTitle: string;
  linkedinProfileUrl: string;
  voiceSummary: string;
  stylePostUrns: string[];
  isDefault: boolean;
  active: boolean;
  updatedAt?: string;
};

export type WorkspaceKnowledgeDoc = {
  id: string;
  ownerOid: string;
  slug: string;
  title: string;
  category: KnowledgeDocCategory;
  trustTier: DocTrustTier;
  authorProfileId: string | null;
  injectMode: DocInjectMode;
  isActive: boolean;
  contentMarkdown: string;
  legacyPath: string | null;
  version: number;
  chunkCount?: number;
  updatedAt?: string;
};

export type WorkspaceWritingRules = {
  ownerOid: string;
  bannedPhrases: string[];
  preferredTerms: PreferredTermRule[];
  editorialStandardsPrompt: string;
  blogSystemPrompt: string;
  newsletterSystemPrompt: string;
  requireClosingQuestion: boolean;
  allowQuestionHooks: boolean;
  maxPostChars: number;
  lengthPresets: LengthPresets;
  postTypes: PostTypeGuidance[];
  updatedAt?: string;
};

export type WorkspaceFramework = {
  id: string;
  ownerOid: string;
  code: string;
  kind: "formula" | "angle" | "preset";
  name: string;
  summary: string;
  skeleton: string;
  metadata: Record<string, unknown>;
  isActive: boolean;
  sortOrder: number;
  updatedAt?: string;
};

export type LoadedBrandBrain = {
  ownerOid: string;
  brand: WorkspaceBrandConfig;
  authors: WorkspaceAuthorProfile[];
  activeAuthor: WorkspaceAuthorProfile;
  rules: WorkspaceWritingRules;
  frameworks: WorkspaceFramework[];
  alwaysCoreDocs: WorkspaceKnowledgeDoc[];
};

export type DynamicAuditRules = {
  bannedPhrases: string[];
  preferredTerms: PreferredTermRule[];
  requireClosingQuestion: boolean;
  allowQuestionHooks: boolean;
  companyNames: string[];
  maxPostChars: number;
  lengthPresets: LengthPresets;
  postTypes: PostTypeGuidance[];
  authorDisplayName: string;
  companyName: string;
};

export type BudgetedBrainContext = {
  coreBrandAuthorPrompt: string;
  alwaysCorePrompt: string;
  ragChunksPrompt: string;
  rulesPrompt: string;
  combinedPrompt: string;
  estimatedTokens: number;
  matchedDocs: Array<{
    slug: string;
    title: string;
    category: string;
    trustTier: DocTrustTier;
    sourceFile: string;
    snippet: string;
  }>;
};

export const DEFAULT_BANNED_PHRASES = [
  "game changer",
  "revolutionary",
  "unlock",
  "seamlessly",
  "cutting-edge",
  "synergy",
  "world-class",
  "best-in-class",
  "guaranteed recovery",
  "eliminates downtime",
  "world's first",
  "works with every tool",
  "universal compatibility",
  "fully autonomous recovery",
];

export const DEFAULT_TARGET_AUDIENCES: TargetAudienceRule[] = [
  { key: "ceo_board", label: "CEO / board", description: "Executive committees overseeing business continuity, loss exposure, and accountability" },
  { key: "cio", label: "CIO", description: "Chief Information Officers connecting IT and protection operations to business services" },
  { key: "ciso", label: "CISO", description: "Chief Information Security Officers managing recovery readiness alongside prevention" },
  { key: "cro_risk", label: "CRO / risk leader", description: "Risk leaders focused on business impact tolerances, controls, and recovery evidence" },
  { key: "cto", label: "CTO / infrastructure", description: "Infrastructure leaders managing heterogeneous environments, dependencies, and workflows" },
  { key: "operator", label: "IT operations / service delivery", description: "Teams handling recurring incidents, cross-tool handoffs, and recovery execution" },
  { key: "bcdr", label: "Business continuity / DR", description: "BC/DR leaders connecting business priorities and exercises with operational evidence" },
  { key: "compliance", label: "Compliance / audit", description: "Leaders evaluating traceability, evidence quality, and assurance readiness" },
  { key: "si_advisory", label: "Systems integrators & advisory", description: "Partners implementing and advising on business-service resilience operations" },
  { key: "msp", label: "Managed service providers", description: "MSPs delivering ongoing managed resilience operations and readiness reviews" },
];

export const DEFAULT_POST_TYPES: PostTypeGuidance[] = [
  { key: "auto", label: "Choose for me", guidance: "Choose the format that best serves this specific idea; do not reuse a fixed hook-body-takeaway template." },
  { key: "technical", label: "Technical insight", guidance: "Explain one non-obvious mechanism, limitation or engineering trade-off with enough concrete detail to teach a practitioner something. Avoid a glossary or generic checklist." },
  { key: "ceo_perspective", label: "CEO perspective", guidance: "Make a defensible leadership judgement about a decision, incentive, priority or business trade-off. Explain the reasoning without inventing personal experience or turning it into a technical checklist." },
  { key: "practical", label: "Practical breakdown", guidance: "Solve one specific operating problem. Explain the context, the decision and why the proposed action helps; avoid a long list of obvious best practices." },
  { key: "product", label: "Product story", guidance: "Start from a specific buyer problem and explain the useful application. Only verified internal evidence may establish capabilities or differentiation. Omit unsubstantiated product claims." },
  { key: "market_commentary", label: "Market commentary", guidance: "Identify what actually changed, establish its date and significance from sources, then develop a useful interpretation. Avoid merely summarizing news or attaching generic advice to an event." },
];

export const DEFAULT_LENGTH_PRESETS: LengthPresets = {
  short: { min: 300, max: 500, label: "Short · 300–500 characters" },
  standard: { min: 900, max: 1300, label: "Medium · 900–1,300 characters" },
  deep: { min: 1500, max: 1900, label: "Long · 1,500–1,900 characters" },
};

const DEFAULT_BLOG_PROMPT =
  "Lead with the business recovery readiness problem, not the technology stack. Distinguish data restoration from resuming critical business operations using verified mechanisms and independent sources. Do not use em dashes, hype, or unverified product, metric, or automated cleanroom claims.";

const DEFAULT_NEWSLETTER_PROMPT =
  "Write What The Resilience (WTR) for CIOs, CISOs, risk leaders, and infrastructure teams. Connect verified industry developments to business impact, service dependencies, and recovery readiness. Keep competitor claims strictly attributed to their domains. Do not use em dashes or fabricate statistics or episodes.";

const DEFAULT_TOOL_STARTERS: Array<{ code: string; name: string; surface: "tools" | "super_intelligence"; skillId?: string; prompt: string }> = [
  { code: "P_WRITER", name: "Post Studio Starter", surface: "tools", skillId: "linkedin-post-writer", prompt: "Write a LinkedIn post aligned with our company knowledge. Help choose the audience, perspective, and structure first." },
  { code: "P_INT_COMPANY", name: "Capture Company Knowledge", surface: "tools", skillId: "linkedin-interviewer", prompt: "Tell me about our company architecture, capabilities, or target buyers — and save it to Company Knowledge." },
  { code: "P_INT_STORY", name: "Record Author Experience", surface: "tools", skillId: "linkedin-interviewer", prompt: "Help me record a real experience or decision for our Experience Library. Ask one question at a time and do not invent details." },
  { code: "P_HUM_DRAFT", name: "Review Draft Claims & Tone", surface: "tools", skillId: "linkedin-humanizer", prompt: "Review this draft for clarity, technical credibility, and unsupported claims:\n" },
  { code: "P_HUM_VOICE", name: "Build Voice Guidelines", surface: "tools", skillId: "linkedin-humanizer", prompt: "Extract writing guidelines from these approved examples:\n" },
  { code: "P_PLANNER", name: "7-Day Content Calendar", surface: "tools", skillId: "linkedin-content-planner", prompt: "Create a 7-day LinkedIn content plan aligned with our core positioning and target audience. Ask about goals and evidence first." },
  { code: "P_HOOK", name: "Analyse Post Structure", surface: "tools", skillId: "linkedin-hook-extractor", prompt: "Analyse the opening and structure of this reference post without copying its wording or claims:\n" },
  { code: "P_REPURPOSE", name: "Adapt Existing Content", surface: "tools", skillId: "linkedin-repurposer", prompt: "Prepare a LinkedIn post brief from this article, technical note, or transcript:\n" },
  { code: "P_COMMENT", name: "Draft Comment", surface: "tools", skillId: "linkedin-comment-drafter", prompt: "Draft a thoughtful, technical comment on this LinkedIn post URL:\n" },
  { code: "P_REPLY", name: "Draft Replies", surface: "tools", skillId: "linkedin-reply-handler", prompt: "Sweep this post thread and prepare replies for substantive comments:\n" },
  { code: "P_MONITOR", name: "Conversation Follow-ups", surface: "tools", skillId: "linkedin-thread-monitor", prompt: "Check recent comment threads for author replies. Ask for the relevant profile or post URLs." },
  { code: "P_ENGAGERS", name: "Audience Insights", surface: "tools", skillId: "linkedin-engager-analytics", prompt: "Assess how the audience of this post relates to our target ICP buyers:\n" },
  { code: "P_PROFILE", name: "Profile Review", surface: "tools", skillId: "linkedin-profile-optimizer", prompt: "Review and sharpen this LinkedIn profile for our target buyer audience:\n" },
  { code: "P_ADVOCACY", name: "Team Content Plan", surface: "tools", skillId: "linkedin-employee-advocacy", prompt: "Plan a 14-day LinkedIn content programme for participating team members. Ask about team roles and approval steps." },
  { code: "P_SI_COMP", name: "Compare Competitor Blogs vs Signals", surface: "super_intelligence", prompt: "Summarize the biggest themes across recent monitored competitor blogs vs our LinkedIn signals." },
  { code: "P_SI_GAP", name: "Compare Created Blogs vs Internal Docs", surface: "super_intelligence", prompt: "Compare what we have in our Created Blogs vs Internal Knowledge Base on our core positioning." },
  { code: "P_SI_HEALTH", name: "Check System Sync Health", surface: "super_intelligence", prompt: "Check full system sync health across Blog Intelligence, People Tracker, Knowledge Base, and LinkedIn drafts." },
  { code: "P_SI_OUTLINE", name: "Draft Blog Outline From Signals", surface: "super_intelligence", prompt: "Create a new blog draft outline synthesizing recent competitor announcements with our verified internal truth." },
];

export const brandConfigUpdateSchema = z.object({
  companyName: z.string().trim().min(1).max(120),
  ownedDomains: z.array(z.string().trim().min(2).max(120)).max(20),
  competitorDomains: z.array(z.string().trim().min(2).max(120)).max(40),
  positioningSummary: z.string().trim().max(1200),
  targetAudiences: z.array(z.object({
    key: z.string().trim().min(1).max(40).regex(/^[a-z0-9_-]+$/i),
    label: z.string().trim().min(1).max(80),
    description: z.string().trim().max(240),
  }).strict()).max(25),
  newsletterName: z.string().trim().min(1).max(140),
  newsletterTagline: z.string().trim().max(200),
  newsletterFooter: z.string().trim().max(240),
  newsletterAccentHex: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  timezone: z.string().trim().min(1).max(80).refine((tz) => isValidIanaTimeZone(tz), { message: "Invalid IANA timezone (e.g. Asia/Kolkata, America/New_York)." }),
  blogSyncCron: z.string().trim().refine((c) => isValidCronExpression(c), { message: "Invalid 5-field cron expression for blog sync." }),
  peopleSyncCron: z.string().trim().refine((c) => isValidCronExpression(c), { message: "Invalid 5-field cron expression for people tracker sync." }),
  socialSyncCron: z.string().trim().refine((c) => isValidCronExpression(c), { message: "Invalid 5-field cron expression for social feed sync." }),
  blogLookbackDays: z.number().int().min(7).max(365),
}).strict();

export const authorProfileUpsertSchema = z.object({
  id: z.string().uuid().optional(),
  slug: z.string().trim().min(2).max(100).regex(/^[a-z0-9._-]+$/i, "Author slug may contain letters, digits, dots, underscores, or hyphens."),
  displayName: z.string().trim().min(1).max(120),
  roleTitle: z.string().trim().max(120).default(""),
  linkedinProfileUrl: z.string().trim().max(400).default(""),
  voiceSummary: z.string().trim().max(1000).default(""),
  stylePostUrns: z.array(z.string().trim().min(1).max(200)).max(30).default([]),
  isDefault: z.boolean().default(false),
  active: z.boolean().default(true),
}).strict();

export const writingRulesUpdateSchema = z.object({
  bannedPhrases: z.array(z.string().trim().min(1).max(80)).max(50),
  preferredTerms: z.array(z.object({
    avoid: z.string().trim().min(1).max(80),
    use_instead: z.string().trim().min(1).max(120),
    reason: z.string().trim().max(200).optional().default(""),
  }).strict()).max(30),
  editorialStandardsPrompt: z.string().trim().max(1500),
  blogSystemPrompt: z.string().trim().max(1500),
  newsletterSystemPrompt: z.string().trim().max(1500),
  requireClosingQuestion: z.boolean(),
  allowQuestionHooks: z.boolean(),
  maxPostChars: z.number().int().min(300).max(3000),
  lengthPresets: z.object({
    short: z.object({ min: z.number().int().min(50).max(2500), max: z.number().int().min(100).max(3000), label: z.string().trim().min(1).max(80) }).strict(),
    standard: z.object({ min: z.number().int().min(50).max(2500), max: z.number().int().min(100).max(3000), label: z.string().trim().min(1).max(80) }).strict(),
    deep: z.object({ min: z.number().int().min(50).max(2500), max: z.number().int().min(100).max(3000), label: z.string().trim().min(1).max(80) }).strict(),
  }).strict(),
  postTypes: z.array(z.object({
    key: z.string().trim().min(1).max(40).regex(/^[a-z0-9_-]+$/i),
    label: z.string().trim().min(1).max(80),
    guidance: z.string().trim().max(400),
  }).strict()).max(16),
}).strict();

export const knowledgeDocUpsertSchema = z.object({
  id: z.string().uuid().optional(),
  slug: z.string().trim().min(1).max(120).optional(),
  title: z.string().trim().min(1).max(160),
  category: z.enum(docCategories).default("custom"),
  trustTier: z.enum(trustTiers).default("verified_internal"),
  authorProfileId: z.string().uuid().nullable().optional().default(null),
  injectMode: z.enum(injectModes).default("rag_search"),
  isActive: z.boolean().default(true),
  contentMarkdown: z.string().max(500_000),
  expectedVersion: z.number().int().min(0).optional(),
}).strict();

export const frameworkUpsertSchema = z.object({
  id: z.string().uuid().optional(),
  code: z.string().trim().min(1).max(40),
  kind: z.enum(["formula", "angle", "preset"]),
  name: z.string().trim().min(1).max(140),
  summary: z.string().trim().max(400).default(""),
  skeleton: z.string().trim().max(3000).default(""),
  metadata: z.record(z.string(), z.unknown()).default({}),
  isActive: z.boolean().default(true),
  sortOrder: z.number().int().min(0).max(10000).default(100),
}).strict();

export function isValidIanaTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return Boolean(tz.trim());
  } catch {
    return false;
  }
}

export function isValidCronExpression(cron: string): boolean {
  const parts = cron.trim().split(/\s+/);
  if (parts.length !== 5) return false;
  return parts.every((part) => /^[0-9*,/\-]+$/.test(part) && part.length <= 24);
}

export function slugifyBrainKey(raw: string, fallback = "doc"): string {
  const base = raw
    .toLowerCase()
    .replace(/^references\//, "")
    .replace(/\.md$/i, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 72);
  if (base.length >= 2) return base;
  const h = createHash("sha256").update(raw || fallback).digest("hex").slice(0, 8);
  return `${fallback}-${h}`;
}

export function escapeRegexLiteral(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function defaultBuiltinFrameworks(ownerOid: string): WorkspaceFramework[] {
  const formulas: WorkspaceFramework[] = builtinFormulas.map((f, idx) => ({
    id: `builtin-formula-${f.id}`,
    ownerOid,
    code: f.id,
    kind: "formula",
    name: f.name,
    summary: f.shape,
    skeleton: f.skeleton,
    metadata: {
      goals: [...f.goals],
      useWhen: f.useWhen,
      caution: f.caution,
      reference: f.reference,
      referenceKind: f.referenceKind,
      why: f.why,
      reachNote: f.reachNote,
    },
    isActive: true,
    sortOrder: idx + 1,
  }));

  const angles: WorkspaceFramework[] = builtinAngles.map((a, idx) => ({
    id: `builtin-angle-${a.id}`,
    ownerOid,
    code: a.id,
    kind: "angle",
    name: a.name,
    summary: a.territory,
    skeleton: a.skeleton,
    metadata: {
      tension: a.tension,
      when: a.when,
      goalFormula: a.goalFormula,
      formulaIds: [...a.formulaIds],
      requires: a.requires,
      why: a.why,
      trap: a.trap,
    },
    isActive: true,
    sortOrder: idx + 1,
  }));

  const presets: WorkspaceFramework[] = DEFAULT_TOOL_STARTERS.map((p, idx) => ({
    id: `builtin-preset-${p.code}`,
    ownerOid,
    code: p.code,
    kind: "preset",
    name: p.name,
    summary: p.skillId || p.surface,
    skeleton: p.prompt,
    metadata: {
      surface: p.surface,
      skillId: p.skillId ?? null,
    },
    isActive: true,
    sortOrder: idx + 1,
  }));

  return [...formulas, ...angles, ...presets];
}

export function defaultBrandBrain(ownerOid = "default"): LoadedBrandBrain {
  const defaultAuthor: WorkspaceAuthorProfile = {
    id: "00000000-0000-4000-8000-000000000001",
    ownerOid,
    slug: "tejaspandit1",
    displayName: "Tejas Pandit",
    roleTitle: "Founder & CEO",
    linkedinProfileUrl: "https://www.linkedin.com/in/tejaspandit1",
    voiceSummary: "Precise, direct, technically credible, commercially aware and natural executive voice.",
    stylePostUrns: [],
    isDefault: true,
    active: true,
  };

  return {
    ownerOid,
    brand: {
      ownerOid,
      companyName: "MeshDefend",
      ownedDomains: ["meshdefend.ai", "meshdefend.com"],
      competitorDomains: ["rubrik.com", "cohesity.com", "commvault.com", "veeam.com"],
      positioningSummary:
        "MeshDefend is an Agentic Resilience Operations Platform powered by Agent Mesh™ (ResOC™: Resilience Operations Centre) that helps enterprises strengthen business recovery readiness by connecting business services with IT infrastructure, data protection, and security operations.",
      targetAudiences: DEFAULT_TARGET_AUDIENCES,
      newsletterName: "What The Resilience (WTR)",
      newsletterTagline: "Business Recovery Readiness & Resilience Operations",
      newsletterFooter: "MeshDefend | What The Resilience (WTR) | https://www.meshdefend.ai/",
      newsletterAccentHex: "#0f172a",
      timezone: "Asia/Kolkata",
      blogSyncCron: "0 9 * * *",
      peopleSyncCron: "0 10 * * *",
      socialSyncCron: "0 9 * * *",
      blogLookbackDays: 95,
    },
    authors: [defaultAuthor],
    activeAuthor: defaultAuthor,
    rules: {
      ownerOid,
      bannedPhrases: [...DEFAULT_BANNED_PHRASES],
      preferredTerms: [
        { avoid: "utilize", use_instead: "use", reason: "Prefer crisp plain wording" },
        { avoid: "leverage", use_instead: "apply / use", reason: "Avoid generic corporate filler" },
        { avoid: "—", use_instead: ", or : (no em dashes)", reason: "MeshDefend style prohibits em dashes" },
        { avoid: "Mesh Defend", use_instead: "MeshDefend", reason: "Exact brand capitalization" },
        { avoid: "AgentMesh", use_instead: "Agent Mesh™", reason: "Always include space in Agent Mesh™" },
        { avoid: "Resilience Operations Center", use_instead: "Resilience Operations Centre", reason: "Use British spelling in ResOC™ expansion" },
        { avoid: "guaranteed recovery", use_instead: "business recovery readiness", reason: "Avoid unqualified recovery guarantees" },
        { avoid: "works with every tool", use_instead: "supported integrations and workflows", reason: "Scope compatibility to supported environments" },
        { avoid: "fully autonomous recovery", use_instead: "human-governed AI-assisted operations", reason: "Emphasize governed execution" },
      ],
      editorialStandardsPrompt: editorialStandardsCompact.slice(0, 1500),
      blogSystemPrompt: DEFAULT_BLOG_PROMPT,
      newsletterSystemPrompt: DEFAULT_NEWSLETTER_PROMPT,
      requireClosingQuestion: true,
      allowQuestionHooks: false,
      maxPostChars: 3000,
      lengthPresets: DEFAULT_LENGTH_PRESETS,
      postTypes: DEFAULT_POST_TYPES,
    },
    frameworks: defaultBuiltinFrameworks(ownerOid),
    alwaysCoreDocs: [],
  };
}

// Single-flight seeding promise coalescer prevents concurrent duplicate initialization per owner_oid
const seedingLocks = new Map<string, Promise<void>>();

const starterLegacyDocs: Array<{
  slug: string;
  legacyPath: string;
  title: string;
  category: KnowledgeDocCategory;
  trustTier: DocTrustTier;
  injectMode: DocInjectMode;
}> = [
  {
    slug: "company-knowledge",
    legacyPath: "references/company-knowledge.md",
    title: "Company & Product Knowledge",
    category: "company_product",
    trustTier: "verified_internal",
    injectMode: "always_core",
  },
  {
    slug: "story-bank",
    legacyPath: "references/story-bank.md",
    title: "Experience Library",
    category: "founder_story",
    trustTier: "author_work",
    injectMode: "rag_search",
  },
  {
    slug: "voice-profile",
    legacyPath: "references/voice-profile.md",
    title: "Writing Guidelines",
    category: "voice_style",
    trustTier: "author_work",
    injectMode: "always_core",
  },
  {
    slug: "content-plan",
    legacyPath: "references/content-plan.md",
    title: "Content Calendar",
    category: "content_playbook",
    trustTier: "author_work",
    injectMode: "disabled",
  },
  {
    slug: "engagement-log",
    legacyPath: "references/engagement-log.md",
    title: "Conversation Notes",
    category: "custom",
    trustTier: "author_work",
    injectMode: "disabled",
  },
];

function stripFilledPrefix(markdown: string): string {
  return markdown.replace(/^[ \t]*-?[ \t]*filled:[ \t]*(?:yes|no)[^\r\n]*(?:\r?\n|$)/gim, "").trim();
}

function isLegacyFilled(markdown: string): boolean {
  return /(?:^|\n)\s*-?\s*filled:\s*yes\b/i.test(markdown);
}

export async function ensureWorkspaceBrainSeeded(pool: Pool | undefined | null, ownerOid: string): Promise<void> {
  if (!pool || typeof (pool as { connect?: unknown }).connect !== "function") return;

  // Quick check without acquiring lock or transaction when already initialized
  try {
    const check = await pool.query<{ bc: number; wr: number; ap: number }>(
      `SELECT
         (SELECT count(*)::int FROM workspace_brand_config WHERE owner_oid = $1) AS bc,
         (SELECT count(*)::int FROM workspace_writing_rules WHERE owner_oid = $1) AS wr,
         (SELECT count(*)::int FROM workspace_author_profiles WHERE owner_oid = $1) AS ap`,
      [ownerOid],
    );
    const row = check.rows[0];
    if (row && row.bc > 0 && row.wr > 0 && row.ap > 0) {
      return;
    }
  } catch {
    // Table may not exist yet inside isolated mocked pool tests
    return;
  }

  const inflight = seedingLocks.get(ownerOid);
  if (inflight) {
    return inflight;
  }

  const run = (async () => {
    const defaults = defaultBrandBrain(ownerOid);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1), 9918273)", [ownerOid]);

      await client.query(
        `INSERT INTO workspace_brand_config (
           owner_oid, company_name, owned_domains, competitor_domains, positioning_summary,
           target_audiences, newsletter_name, newsletter_tagline, newsletter_footer, newsletter_accent_hex,
           timezone, blog_sync_cron, people_sync_cron, social_sync_cron, blog_lookback_days
         ) VALUES ($1,$2,$3::text[],$4::text[],$5,$6::jsonb,$7,$8,$9,$10,$11,$12,$13,$14,$15)
         ON CONFLICT (owner_oid) DO NOTHING`,
        [
          ownerOid,
          defaults.brand.companyName,
          defaults.brand.ownedDomains,
          defaults.brand.competitorDomains,
          defaults.brand.positioningSummary,
          JSON.stringify(defaults.brand.targetAudiences),
          defaults.brand.newsletterName,
          defaults.brand.newsletterTagline,
          defaults.brand.newsletterFooter,
          defaults.brand.newsletterAccentHex,
          defaults.brand.timezone,
          defaults.brand.blogSyncCron,
          defaults.brand.peopleSyncCron,
          defaults.brand.socialSyncCron,
          defaults.brand.blogLookbackDays,
        ],
      );

      await client.query(
        `INSERT INTO workspace_author_profiles (
           owner_oid, slug, display_name, role_title, linkedin_profile_url, voice_summary, style_post_urns, is_default, active
         ) VALUES ($1,$2,$3,$4,$5,$6,$7::text[],true,true)
         ON CONFLICT (owner_oid, slug) DO NOTHING`,
        [
          ownerOid,
          defaults.activeAuthor.slug,
          defaults.activeAuthor.displayName,
          defaults.activeAuthor.roleTitle,
          defaults.activeAuthor.linkedinProfileUrl,
          defaults.activeAuthor.voiceSummary,
          defaults.activeAuthor.stylePostUrns,
        ],
      );

      await client.query(
        `INSERT INTO account_watchlist (username, profile_url, display_name, is_founder)
         VALUES ($1,$2,$3,true)
         ON CONFLICT (username) DO UPDATE SET
           profile_url = COALESCE(NULLIF(account_watchlist.profile_url,''), EXCLUDED.profile_url),
           display_name = COALESCE(NULLIF(account_watchlist.display_name,''), EXCLUDED.display_name),
           is_founder = true`,
        [defaults.activeAuthor.slug, defaults.activeAuthor.linkedinProfileUrl, defaults.activeAuthor.displayName],
      );

      await client.query(
        `INSERT INTO workspace_writing_rules (
           owner_oid, banned_phrases, preferred_terms, editorial_standards_prompt, blog_system_prompt,
           newsletter_system_prompt, require_closing_question, allow_question_hooks, max_post_chars,
           length_presets, post_types
         ) VALUES ($1,$2::text[],$3::jsonb,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb)
         ON CONFLICT (owner_oid) DO NOTHING`,
        [
          ownerOid,
          defaults.rules.bannedPhrases,
          JSON.stringify(defaults.rules.preferredTerms),
          defaults.rules.editorialStandardsPrompt,
          defaults.rules.blogSystemPrompt,
          defaults.rules.newsletterSystemPrompt,
          defaults.rules.requireClosingQuestion,
          defaults.rules.allowQuestionHooks,
          defaults.rules.maxPostChars,
          JSON.stringify(defaults.rules.lengthPresets),
          JSON.stringify(defaults.rules.postTypes),
        ],
      );

      // Seed frameworks (formulas, angles, presets) cleanly
      const fwPayload = defaults.frameworks.map((f) => ({
        code: f.code,
        kind: f.kind,
        name: f.name,
        summary: f.summary,
        skeleton: f.skeleton,
        metadata: f.metadata,
        is_active: f.isActive,
        sort_order: f.sortOrder,
      }));
      await client.query(
        `INSERT INTO workspace_frameworks (owner_oid, code, kind, name, summary, skeleton, metadata, is_active, sort_order)
         SELECT $1, x.code, x.kind, x.name, x.summary, x.skeleton, x.metadata, x.is_active, x.sort_order
         FROM jsonb_to_recordset($2::jsonb) AS x(
           code text, kind text, name text, summary text, skeleton text, metadata jsonb, is_active boolean, sort_order int
         )
         ON CONFLICT (owner_oid, kind, code) DO NOTHING`,
        [ownerOid, JSON.stringify(fwPayload)],
      );

      // Migrate existing linkedin_skill_memory rows or seed clean starter docs
      const existingLegacy = await client.query<{ path: string; content: string; version: number }>(
        `SELECT path, content, version FROM linkedin_skill_memory WHERE owner_oid = $1`,
        [ownerOid],
      );
      const byPath = new Map(existingLegacy.rows.map((r) => [r.path, r]));

      for (const spec of starterLegacyDocs) {
        const legacy = byPath.get(spec.legacyPath);
        const raw = legacy?.content ?? meshdefendMemoryTemplates[spec.legacyPath] ?? "";
        const filled =
          spec.slug === "company-knowledge" || spec.slug === "voice-profile"
            ? true
            : legacy
              ? isLegacyFilled(raw)
              : false;
        const cleanBody = stripFilledPrefix(raw);
        await client.query(
          `INSERT INTO workspace_knowledge_docs (
             owner_oid, slug, title, category, trust_tier, inject_mode, is_active, content_markdown, legacy_path, version
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
           ON CONFLICT (owner_oid, slug) DO NOTHING`,
          [
            ownerOid,
            spec.slug,
            spec.title,
            spec.category,
            spec.trustTier,
            spec.injectMode,
            filled,
            cleanBody,
            spec.legacyPath,
            legacy?.version ?? 1,
          ],
        );
      }

      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
      seedingLocks.delete(ownerOid);
    }
  })();

  seedingLocks.set(ownerOid, run);
  return run;
}

function mapDocRow(r: Record<string, unknown>): WorkspaceKnowledgeDoc {
  return {
    id: String(r.id),
    ownerOid: String(r.owner_oid),
    slug: String(r.slug),
    title: String(r.title),
    category: (docCategories.includes(String(r.category) as KnowledgeDocCategory)
      ? String(r.category)
      : "custom") as KnowledgeDocCategory,
    trustTier: (trustTiers.includes(String(r.trust_tier) as DocTrustTier)
      ? String(r.trust_tier)
      : "verified_internal") as DocTrustTier,
    authorProfileId: r.author_profile_id ? String(r.author_profile_id) : null,
    injectMode: (injectModes.includes(String(r.inject_mode) as DocInjectMode)
      ? String(r.inject_mode)
      : "rag_search") as DocInjectMode,
    isActive: Boolean(r.is_active),
    contentMarkdown: String(r.content_markdown ?? ""),
    legacyPath: r.legacy_path ? String(r.legacy_path) : null,
    version: Number(r.version ?? 1),
    chunkCount: r.chunk_count !== undefined ? Number(r.chunk_count) : undefined,
    updatedAt: r.updated_at ? new Date(String(r.updated_at)).toISOString() : undefined,
  };
}

/**
 * Reads (brand_config, author_profiles, writing_rules, frameworks, always_core_docs) fresh in ONE atomic SQL query.
 * Zero 10s stale cache; safe fallback to defaults if pool is omitted (unit tests).
 */
export async function loadBrandBrain(
  pool: Pool | undefined | null,
  rawOwnerOid: string,
  authorProfileId?: string | null,
): Promise<LoadedBrandBrain> {
  const ownerOid = resolveSharedBrandOwner(rawOwnerOid);
  const defaults = defaultBrandBrain(ownerOid);
  if (!pool) return defaults;

  try {
    await ensureWorkspaceBrainSeeded(pool, ownerOid);

    const res = await pool.query<{
      brand: Record<string, unknown> | null;
      authors: Array<Record<string, unknown>> | null;
      rules: Record<string, unknown> | null;
      frameworks: Array<Record<string, unknown>> | null;
      core_docs: Array<Record<string, unknown>> | null;
    }>(
      `WITH b AS (SELECT to_jsonb(c) AS row FROM workspace_brand_config c WHERE c.owner_oid = $1),
            a AS (SELECT COALESCE(jsonb_agg(to_jsonb(ap) ORDER BY ap.is_default DESC, ap.created_at ASC), '[]'::jsonb) AS rows
                  FROM workspace_author_profiles ap WHERE ap.owner_oid = $1),
            r AS (SELECT to_jsonb(wr) AS row FROM workspace_writing_rules wr WHERE wr.owner_oid = $1),
            f AS (SELECT COALESCE(jsonb_agg(to_jsonb(fw) ORDER BY fw.sort_order ASC, fw.code ASC), '[]'::jsonb) AS rows
                  FROM workspace_frameworks fw WHERE fw.owner_oid = $1),
            d AS (SELECT COALESCE(jsonb_agg(to_jsonb(kd) ORDER BY kd.updated_at DESC), '[]'::jsonb) AS rows
                  FROM workspace_knowledge_docs kd WHERE kd.owner_oid = $1 AND kd.is_active = true AND kd.inject_mode = 'always_core')
       SELECT
         (SELECT row FROM b) AS brand,
         (SELECT rows FROM a) AS authors,
         (SELECT row FROM r) AS rules,
         (SELECT rows FROM f) AS frameworks,
         (SELECT rows FROM d) AS core_docs`,
      [ownerOid],
    );

    const row = res.rows[0];
    if (!row || (!row.brand && !row.rules)) {
      return defaults;
    }

    const b = row.brand ?? {};
    const brand: WorkspaceBrandConfig = {
      ownerOid,
      companyName: typeof b.company_name === "string" && b.company_name.trim() ? b.company_name : defaults.brand.companyName,
      ownedDomains: Array.isArray(b.owned_domains) ? (b.owned_domains as string[]) : defaults.brand.ownedDomains,
      competitorDomains: Array.isArray(b.competitor_domains) ? (b.competitor_domains as string[]) : defaults.brand.competitorDomains,
      positioningSummary: typeof b.positioning_summary === "string" ? b.positioning_summary : defaults.brand.positioningSummary,
      targetAudiences: Array.isArray(b.target_audiences) && b.target_audiences.length
        ? (b.target_audiences as TargetAudienceRule[])
        : defaults.brand.targetAudiences,
      newsletterName: typeof b.newsletter_name === "string" && b.newsletter_name.trim() ? b.newsletter_name : defaults.brand.newsletterName,
      newsletterTagline: typeof b.newsletter_tagline === "string" ? b.newsletter_tagline : defaults.brand.newsletterTagline,
      newsletterFooter: typeof b.newsletter_footer === "string" ? b.newsletter_footer : defaults.brand.newsletterFooter,
      newsletterAccentHex: typeof b.newsletter_accent_hex === "string" && /^#[0-9a-fA-F]{6}$/.test(b.newsletter_accent_hex)
        ? b.newsletter_accent_hex
        : defaults.brand.newsletterAccentHex,
      timezone: typeof b.timezone === "string" && isValidIanaTimeZone(b.timezone) ? b.timezone : defaults.brand.timezone,
      blogSyncCron: typeof b.blog_sync_cron === "string" && isValidCronExpression(b.blog_sync_cron) ? b.blog_sync_cron : defaults.brand.blogSyncCron,
      peopleSyncCron: typeof b.people_sync_cron === "string" && isValidCronExpression(b.people_sync_cron) ? b.people_sync_cron : defaults.brand.peopleSyncCron,
      socialSyncCron: typeof b.social_sync_cron === "string" && isValidCronExpression(b.social_sync_cron) ? b.social_sync_cron : defaults.brand.socialSyncCron,
      blogLookbackDays: Number.isFinite(Number(b.blog_lookback_days)) ? Math.min(365, Math.max(7, Number(b.blog_lookback_days))) : defaults.brand.blogLookbackDays,
      updatedAt: b.updated_at ? String(b.updated_at) : undefined,
    };

    const parsedAuthors: WorkspaceAuthorProfile[] = Array.isArray(row.authors) && row.authors.length
      ? row.authors.map((ap) => ({
          id: String(ap.id),
          ownerOid: String(ap.owner_oid ?? ownerOid),
          slug: String(ap.slug).toLowerCase(),
          displayName: String(ap.display_name),
          roleTitle: String(ap.role_title ?? ""),
          linkedinProfileUrl: String(ap.linkedin_profile_url ?? ""),
          voiceSummary: String(ap.voice_summary ?? ""),
          stylePostUrns: Array.isArray(ap.style_post_urns) ? (ap.style_post_urns as string[]) : [],
          isDefault: Boolean(ap.is_default),
          active: ap.active !== false,
          updatedAt: ap.updated_at ? String(ap.updated_at) : undefined,
        }))
      : defaults.authors;

    const activeAuthor =
      (authorProfileId ? parsedAuthors.find((a) => a.id === authorProfileId && a.active) : undefined) ||
      parsedAuthors.find((a) => a.isDefault && a.active) ||
      parsedAuthors.find((a) => a.active) ||
      parsedAuthors[0] ||
      defaults.activeAuthor;

    const r = row.rules ?? {};
    const rules: WorkspaceWritingRules = {
      ownerOid,
      bannedPhrases: Array.isArray(r.banned_phrases) ? (r.banned_phrases as string[]) : defaults.rules.bannedPhrases,
      preferredTerms: Array.isArray(r.preferred_terms) ? (r.preferred_terms as PreferredTermRule[]) : defaults.rules.preferredTerms,
      editorialStandardsPrompt: typeof r.editorial_standards_prompt === "string" && r.editorial_standards_prompt.trim()
        ? r.editorial_standards_prompt
        : defaults.rules.editorialStandardsPrompt,
      blogSystemPrompt: typeof r.blog_system_prompt === "string" && r.blog_system_prompt.trim()
        ? r.blog_system_prompt
        : defaults.rules.blogSystemPrompt,
      newsletterSystemPrompt: typeof r.newsletter_system_prompt === "string" && r.newsletter_system_prompt.trim()
        ? r.newsletter_system_prompt
        : defaults.rules.newsletterSystemPrompt,
      requireClosingQuestion: r.require_closing_question !== undefined ? Boolean(r.require_closing_question) : defaults.rules.requireClosingQuestion,
      allowQuestionHooks: r.allow_question_hooks !== undefined ? Boolean(r.allow_question_hooks) : defaults.rules.allowQuestionHooks,
      maxPostChars: Number.isFinite(Number(r.max_post_chars)) ? Math.min(3000, Math.max(300, Number(r.max_post_chars))) : defaults.rules.maxPostChars,
      lengthPresets: r.length_presets && typeof r.length_presets === "object" && "short" in r.length_presets
        ? (r.length_presets as LengthPresets)
        : defaults.rules.lengthPresets,
      postTypes: Array.isArray(r.post_types) && r.post_types.length
        ? (r.post_types as PostTypeGuidance[])
        : defaults.rules.postTypes,
      updatedAt: r.updated_at ? String(r.updated_at) : undefined,
    };

    const frameworks: WorkspaceFramework[] = Array.isArray(row.frameworks) && row.frameworks.length
      ? row.frameworks.map((fw) => ({
          id: String(fw.id),
          ownerOid: String(fw.owner_oid ?? ownerOid),
          code: String(fw.code),
          kind: String(fw.kind) as "formula" | "angle" | "preset",
          name: String(fw.name),
          summary: String(fw.summary ?? ""),
          skeleton: String(fw.skeleton ?? ""),
          metadata: (fw.metadata && typeof fw.metadata === "object" ? fw.metadata : {}) as Record<string, unknown>,
          isActive: fw.is_active !== false,
          sortOrder: Number(fw.sort_order ?? 100),
          updatedAt: fw.updated_at ? String(fw.updated_at) : undefined,
        }))
      : defaults.frameworks;

    const alwaysCoreDocs = Array.isArray(row.core_docs) ? row.core_docs.map(mapDocRow) : [];

    return {
      ownerOid,
      brand,
      authors: parsedAuthors,
      activeAuthor,
      rules,
      frameworks,
      alwaysCoreDocs,
    };
  } catch {
    return defaults;
  }
}

export function resolveClaimMappingForDoc(doc: {
  category: KnowledgeDocCategory;
  trustTier: DocTrustTier;
}): { effectiveTrustTier: DocTrustTier; claimType: "positioning" | "approved_claim" | "bio" | "transcript" | "external_source"; sourceType: "internal_truth" | "external_blog"; verified: boolean } {
  // Competitor battlecards can NEVER pass as verified internal product capabilities
  if (doc.category === "competitor_battlecard" || doc.trustTier === "external_blog") {
    return {
      effectiveTrustTier: "external_blog",
      claimType: "external_source",
      sourceType: "external_blog",
      verified: false,
    };
  }
  if (doc.category === "approved_claims" || doc.category === "case_study") {
    return {
      effectiveTrustTier: doc.trustTier,
      claimType: "approved_claim",
      sourceType: "internal_truth",
      verified: doc.trustTier === "verified_internal",
    };
  }
  if (doc.category === "founder_story" || doc.category === "voice_style") {
    return {
      effectiveTrustTier: doc.trustTier === "verified_internal" ? "verified_internal" : "author_work",
      claimType: "bio",
      sourceType: "internal_truth",
      verified: false,
    };
  }
  if (doc.category === "transcript") {
    return {
      effectiveTrustTier: doc.trustTier,
      claimType: "transcript",
      sourceType: "internal_truth",
      verified: doc.trustTier === "verified_internal",
    };
  }
  return {
    effectiveTrustTier: doc.trustTier,
    claimType: "positioning",
    sourceType: "internal_truth",
    verified: doc.trustTier === "verified_internal",
  };
}

export function kbSourceFileForDoc(ownerOid: string, slug: string): string {
  return `workspace-doc/${ownerOid}/${slug}`;
}

export async function syncDocChunksToKb(
  pool: Pool,
  ownerOid: string,
  doc: WorkspaceKnowledgeDoc,
): Promise<{ sourceFile: string; chunksIndexed: number }> {
  const sourceFile = kbSourceFileForDoc(ownerOid, doc.slug);
  const cleanBody = doc.contentMarkdown.trim();
  const shouldIndex = doc.isActive && doc.injectMode !== "disabled" && cleanBody.length > 0;

  if (!shouldIndex) {
    // Preserve markdown in workspace_knowledge_docs while removing deactivated/disabled chunks from RAG KB immediately
    await pool.query(
      `DELETE FROM tejas_knowledge_base WHERE source_file = $1`,
      [sourceFile],
    );
    return { sourceFile, chunksIndexed: 0 };
  }

  const mapping = resolveClaimMappingForDoc(doc);
  const chunks = chunkDocumentText(cleanBody, 1500);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (let idx = 0; idx < chunks.length; idx++) {
      const metadata = {
        verified: mapping.verified,
        user_approved: true,
        owner_oid: ownerOid,
        doc_id: doc.id,
        doc_slug: doc.slug,
        doc_title: doc.title,
        category: doc.category,
        trust_tier: mapping.effectiveTrustTier,
        author_profile_id: doc.authorProfileId,
        source_kind: "workspace_knowledge_doc",
        evidence_scope:
          mapping.effectiveTrustTier === "external_blog"
            ? "External competitor / market notes only. Do not attribute to company capabilities."
            : mapping.effectiveTrustTier === "author_work"
              ? "Author-approved perspective / experience only."
              : "Verified internal company / product documentation configured in Writing Knowledge Brain.",
        chunk_index: idx,
        total_chunks: chunks.length,
        total_chars: cleanBody.length,
      };
      await client.query(
        `INSERT INTO tejas_knowledge_base (source_file, chunk_index, source_type, claim_type, content, metadata, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb,NOW())
         ON CONFLICT (source_file, chunk_index) DO UPDATE SET
           source_type = EXCLUDED.source_type,
           claim_type = EXCLUDED.claim_type,
           content = EXCLUDED.content,
           metadata = EXCLUDED.metadata,
           updated_at = NOW()`,
        [sourceFile, idx, mapping.sourceType, mapping.claimType, chunks[idx], JSON.stringify(metadata)],
      );
    }
    await client.query(
      `DELETE FROM tejas_knowledge_base WHERE source_file = $1 AND chunk_index >= $2`,
      [sourceFile, chunks.length],
    );
    await client.query("COMMIT");
    return { sourceFile, chunksIndexed: chunks.length };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function upsertWorkspaceKnowledgeDoc(
  pool: Pool,
  ownerOid: string,
  rawInput: unknown,
): Promise<WorkspaceKnowledgeDoc & { chunksIndexed: number }> {
  await ensureWorkspaceBrainSeeded(pool, ownerOid);
  const parsed = knowledgeDocUpsertSchema.parse(rawInput);
  const slug = slugifyBrainKey(parsed.slug || parsed.title, "custom-doc");
  const mapping = resolveClaimMappingForDoc({ category: parsed.category, trustTier: parsed.trustTier });

  const client = await pool.connect();
  let savedRow: Record<string, unknown>;
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))", [ownerOid, slug]);

    const existing = parsed.id
      ? await client.query(`SELECT * FROM workspace_knowledge_docs WHERE id = $1::uuid AND owner_oid = $2 FOR UPDATE`, [parsed.id, ownerOid])
      : await client.query(`SELECT * FROM workspace_knowledge_docs WHERE owner_oid = $1 AND slug = $2 FOR UPDATE`, [ownerOid, slug]);

    const current = existing.rows[0];
    if (current && parsed.expectedVersion !== undefined && Number(current.version) !== parsed.expectedVersion) {
      throw new Error("Knowledge document changed in another request. Reload before saving.");
    }

    let nextVersion = 1;
    let docId = current ? String(current.id) : randomUUID();

    if (current) {
      nextVersion = Number(current.version) + 1;
      await client.query(
        `INSERT INTO workspace_knowledge_doc_history (doc_id, owner_oid, version, title, content_markdown)
         VALUES ($1::uuid, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
        [docId, ownerOid, current.version, current.title, current.content_markdown],
      );
      const upd = await client.query(
        `UPDATE workspace_knowledge_docs
            SET title = $3,
                category = $4,
                trust_tier = $5,
                author_profile_id = $6::uuid,
                inject_mode = $7,
                is_active = $8,
                content_markdown = $9,
                version = $10,
                updated_at = NOW()
          WHERE id = $1::uuid AND owner_oid = $2
          RETURNING *`,
        [
          docId,
          ownerOid,
          parsed.title,
          parsed.category,
          mapping.effectiveTrustTier,
          parsed.authorProfileId,
          parsed.injectMode,
          parsed.isActive,
          parsed.contentMarkdown,
          nextVersion,
        ],
      );
      savedRow = upd.rows[0];
    } else {
      const ins = await client.query(
        `INSERT INTO workspace_knowledge_docs (
           id, owner_oid, slug, title, category, trust_tier, author_profile_id, inject_mode, is_active, content_markdown, version
         ) VALUES ($1::uuid,$2,$3,$4,$5,$6,$7::uuid,$8,$9,$10,1)
         RETURNING *`,
        [
          docId,
          ownerOid,
          slug,
          parsed.title,
          parsed.category,
          mapping.effectiveTrustTier,
          parsed.authorProfileId,
          parsed.injectMode,
          parsed.isActive,
          parsed.contentMarkdown,
        ],
      );
      savedRow = ins.rows[0];
    }

    // Keep legacy linkedin_skill_memory table bidirectionally synced for any legacy caller
    if (savedRow.legacy_path) {
      const legacyText = `- filled: ${savedRow.is_active ? "yes" : "no"}\n\n${parsed.contentMarkdown}`;
      await client.query(
        `INSERT INTO linkedin_skill_memory (owner_oid, path, content, version, updated_at)
         VALUES ($1,$2,$3,$4,NOW())
         ON CONFLICT (owner_oid, path) DO UPDATE SET content = EXCLUDED.content, version = EXCLUDED.version, updated_at = NOW()`,
        [ownerOid, savedRow.legacy_path, legacyText, nextVersion],
      );
    }

    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  const mapped = mapDocRow(savedRow);
  const { chunksIndexed } = await syncDocChunksToKb(pool, ownerOid, mapped);
  return { ...mapped, chunkCount: chunksIndexed, chunksIndexed };
}

export async function deleteWorkspaceKnowledgeDoc(pool: Pool, ownerOid: string, idOrSlug: string): Promise<boolean> {
  const isUuid = /^[0-9a-f-]{36}$/i.test(idOrSlug);
  const found = await pool.query<{ id: string; slug: string; legacy_path: string | null }>(
    isUuid
      ? `SELECT id, slug, legacy_path FROM workspace_knowledge_docs WHERE owner_oid = $1 AND id = $2::uuid`
      : `SELECT id, slug, legacy_path FROM workspace_knowledge_docs WHERE owner_oid = $1 AND slug = $2`,
    [ownerOid, idOrSlug],
  );
  if (!found.rowCount) return false;
  const doc = found.rows[0];
  if (doc.legacy_path) {
    throw new Error("Built-in starter documents cannot be deleted; disable their Active toggle instead.");
  }
  await pool.query(`DELETE FROM workspace_knowledge_docs WHERE id = $1::uuid AND owner_oid = $2`, [doc.id, ownerOid]);
  await pool.query(`DELETE FROM tejas_knowledge_base WHERE source_file = $1`, [kbSourceFileForDoc(ownerOid, doc.slug)]);
  return true;
}

export async function upsertAuthorProfile(
  pool: Pool,
  ownerOid: string,
  rawInput: unknown,
): Promise<WorkspaceAuthorProfile> {
  await ensureWorkspaceBrainSeeded(pool, ownerOid);
  const parsed = authorProfileUpsertSchema.parse(rawInput);
  const slug = parsed.slug.toLowerCase();
  const profileUrl = parsed.linkedinProfileUrl.trim() || `https://www.linkedin.com/in/${slug}`;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    if (parsed.isDefault) {
      await client.query(
        `UPDATE workspace_author_profiles SET is_default = false WHERE owner_oid = $1 AND is_default = true`,
        [ownerOid],
      );
    }

    const row = parsed.id
      ? (
          await client.query(
            `UPDATE workspace_author_profiles
                SET slug = $3, display_name = $4, role_title = $5, linkedin_profile_url = $6,
                    voice_summary = $7, style_post_urns = $8::text[], is_default = $9, active = $10, updated_at = NOW()
              WHERE id = $1::uuid AND owner_oid = $2
              RETURNING *`,
            [
              parsed.id,
              ownerOid,
              slug,
              parsed.displayName,
              parsed.roleTitle,
              profileUrl,
              parsed.voiceSummary,
              parsed.stylePostUrns,
              parsed.isDefault,
              parsed.active,
            ],
          )
        ).rows[0]
      : (
          await client.query(
            `INSERT INTO workspace_author_profiles (
               owner_oid, slug, display_name, role_title, linkedin_profile_url, voice_summary, style_post_urns, is_default, active
             ) VALUES ($1,$2,$3,$4,$5,$6,$7::text[],$8,$9)
             ON CONFLICT (owner_oid, slug) DO UPDATE SET
               display_name = EXCLUDED.display_name,
               role_title = EXCLUDED.role_title,
               linkedin_profile_url = EXCLUDED.linkedin_profile_url,
               voice_summary = EXCLUDED.voice_summary,
               style_post_urns = EXCLUDED.style_post_urns,
               is_default = EXCLUDED.is_default,
               active = EXCLUDED.active,
               updated_at = NOW()
             RETURNING *`,
            [
              ownerOid,
              slug,
              parsed.displayName,
              parsed.roleTitle,
              profileUrl,
              parsed.voiceSummary,
              parsed.stylePostUrns,
              parsed.isDefault,
              parsed.active,
            ],
          )
        ).rows[0];

    if (!row) throw new Error("Author profile not found.");

    // Ensure author exists in account_watchlist (FK target for linkedin_posts_corpus) and people_tracker_targets
    await client.query(
      `INSERT INTO account_watchlist (username, profile_url, display_name, is_founder)
       VALUES ($1,$2,$3,true)
       ON CONFLICT (username) DO UPDATE SET
         profile_url = EXCLUDED.profile_url,
         display_name = EXCLUDED.display_name,
         is_founder = true`,
      [slug, profileUrl, parsed.displayName],
    );

    if (parsed.active && /^https:\/\/(www\.)?linkedin\.com\/in\/[^/]+/i.test(profileUrl)) {
      await client.query(
        `INSERT INTO people_tracker_targets (profile_url, username, display_name, active)
         VALUES ($1,$2,$3,true)
         ON CONFLICT (profile_url) DO UPDATE SET active = true, display_name = EXCLUDED.display_name`,
        [profileUrl, slug, parsed.displayName],
      );
    }

    await client.query("COMMIT");
    return {
      id: String(row.id),
      ownerOid: String(row.owner_oid),
      slug: String(row.slug),
      displayName: String(row.display_name),
      roleTitle: String(row.role_title ?? ""),
      linkedinProfileUrl: String(row.linkedin_profile_url ?? ""),
      voiceSummary: String(row.voice_summary ?? ""),
      stylePostUrns: Array.isArray(row.style_post_urns) ? (row.style_post_urns as string[]) : [],
      isDefault: Boolean(row.is_default),
      active: row.active !== false,
      updatedAt: row.updated_at ? new Date(String(row.updated_at)).toISOString() : undefined,
    };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function updateWorkspaceBrandConfig(
  pool: Pool,
  ownerOid: string,
  rawInput: unknown,
  boss?: PgBoss | null,
): Promise<WorkspaceBrandConfig> {
  await ensureWorkspaceBrainSeeded(pool, ownerOid);
  const parsed = brandConfigUpdateSchema.parse(rawInput);

  await pool.query(
    `UPDATE workspace_brand_config
        SET company_name = $2,
            owned_domains = $3::text[],
            competitor_domains = $4::text[],
            positioning_summary = $5,
            target_audiences = $6::jsonb,
            newsletter_name = $7,
            newsletter_tagline = $8,
            newsletter_footer = $9,
            newsletter_accent_hex = $10,
            timezone = $11,
            blog_sync_cron = $12,
            people_sync_cron = $13,
            social_sync_cron = $14,
            blog_lookback_days = $15,
            updated_at = NOW()
      WHERE owner_oid = $1`,
    [
      ownerOid,
      parsed.companyName,
      parsed.ownedDomains.map((d) => d.toLowerCase()),
      parsed.competitorDomains.map((d) => d.toLowerCase()),
      parsed.positioningSummary,
      JSON.stringify(parsed.targetAudiences),
      parsed.newsletterName,
      parsed.newsletterTagline,
      parsed.newsletterFooter,
      parsed.newsletterAccentHex,
      parsed.timezone,
      parsed.blogSyncCron,
      parsed.peopleSyncCron,
      parsed.socialSyncCron,
      parsed.blogLookbackDays,
    ],
  );

  if (boss) {
    await rescheduleWorkspaceJobs(pool, boss, ownerOid).catch((err) =>
      console.warn("[KnowledgeBrain] Live pg-boss reschedule warning:", err instanceof Error ? err.message : err),
    );
  }

  return (await loadBrandBrain(pool, ownerOid)).brand;
}

export async function updateWorkspaceWritingRules(
  pool: Pool,
  ownerOid: string,
  rawInput: unknown,
): Promise<WorkspaceWritingRules> {
  await ensureWorkspaceBrainSeeded(pool, ownerOid);
  const parsed = writingRulesUpdateSchema.parse(rawInput);

  await pool.query(
    `UPDATE workspace_writing_rules
        SET banned_phrases = $2::text[],
            preferred_terms = $3::jsonb,
            editorial_standards_prompt = $4,
            blog_system_prompt = $5,
            newsletter_system_prompt = $6,
            require_closing_question = $7,
            allow_question_hooks = $8,
            max_post_chars = $9,
            length_presets = $10::jsonb,
            post_types = $11::jsonb,
            updated_at = NOW()
      WHERE owner_oid = $1`,
    [
      ownerOid,
      parsed.bannedPhrases,
      JSON.stringify(parsed.preferredTerms),
      parsed.editorialStandardsPrompt,
      parsed.blogSystemPrompt,
      parsed.newsletterSystemPrompt,
      parsed.requireClosingQuestion,
      parsed.allowQuestionHooks,
      parsed.maxPostChars,
      JSON.stringify(parsed.lengthPresets),
      JSON.stringify(parsed.postTypes),
    ],
  );

  return (await loadBrandBrain(pool, ownerOid)).rules;
}

export async function addSingleWritingRule(
  pool: Pool,
  ownerOid: string,
  input: {
    ruleType: "banned_phrase" | "preferred_term" | "editorial_note";
    phraseOrAvoid: string;
    useInstead?: string;
    reason?: string;
  },
): Promise<WorkspaceWritingRules> {
  const cleanPhrase = input.phraseOrAvoid.replace(/[\r\n<>]/g, " ").trim().slice(0, 80);
  if (!cleanPhrase) throw new Error("Provide a non-empty writing rule or banned phrase.");

  const current = (await loadBrandBrain(pool, ownerOid)).rules;
  if (input.ruleType === "banned_phrase") {
    const nextBanned = [...new Set([...current.bannedPhrases, cleanPhrase])].slice(0, 50);
    return updateWorkspaceWritingRules(pool, ownerOid, { ...current, bannedPhrases: nextBanned });
  }
  if (input.ruleType === "preferred_term") {
    const replacement = (input.useInstead || "").replace(/[\r\n<>]/g, " ").trim().slice(0, 120);
    if (!replacement) throw new Error("Provide a replacement phrase (useInstead) for preferred terminology.");
    const nextTerms = [
      ...current.preferredTerms.filter((t) => t.avoid.toLowerCase() !== cleanPhrase.toLowerCase()),
      { avoid: cleanPhrase, use_instead: replacement, reason: (input.reason || "").slice(0, 200) },
    ].slice(0, 30);
    return updateWorkspaceWritingRules(pool, ownerOid, { ...current, preferredTerms: nextTerms });
  }

  const nextEditorial = `${current.editorialStandardsPrompt}\n- ${cleanPhrase}`.trim().slice(0, 1500);
  return updateWorkspaceWritingRules(pool, ownerOid, { ...current, editorialStandardsPrompt: nextEditorial });
}

export async function upsertWorkspaceFramework(
  pool: Pool,
  ownerOid: string,
  rawInput: unknown,
): Promise<WorkspaceFramework> {
  await ensureWorkspaceBrainSeeded(pool, ownerOid);
  const parsed = frameworkUpsertSchema.parse(rawInput);

  const res = parsed.id
    ? await pool.query(
        `UPDATE workspace_frameworks
            SET code = $3, kind = $4, name = $5, summary = $6, skeleton = $7,
                metadata = $8::jsonb, is_active = $9, sort_order = $10, updated_at = NOW()
          WHERE id = $1::uuid AND owner_oid = $2
          RETURNING *`,
        [
          parsed.id,
          ownerOid,
          parsed.code,
          parsed.kind,
          parsed.name,
          parsed.summary,
          parsed.skeleton,
          JSON.stringify(parsed.metadata),
          parsed.isActive,
          parsed.sortOrder,
        ],
      )
    : await pool.query(
        `INSERT INTO workspace_frameworks (
           owner_oid, code, kind, name, summary, skeleton, metadata, is_active, sort_order
         ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9)
         ON CONFLICT (owner_oid, kind, code) DO UPDATE SET
           name = EXCLUDED.name,
           summary = EXCLUDED.summary,
           skeleton = EXCLUDED.skeleton,
           metadata = EXCLUDED.metadata,
           is_active = EXCLUDED.is_active,
           sort_order = EXCLUDED.sort_order,
           updated_at = NOW()
         RETURNING *`,
        [
          ownerOid,
          parsed.code,
          parsed.kind,
          parsed.name,
          parsed.summary,
          parsed.skeleton,
          JSON.stringify(parsed.metadata),
          parsed.isActive,
          parsed.sortOrder,
        ],
      );

  if (!res.rowCount) throw new Error("Framework entry not found.");
  const fw = res.rows[0];
  return {
    id: String(fw.id),
    ownerOid: String(fw.owner_oid),
    code: String(fw.code),
    kind: String(fw.kind) as "formula" | "angle" | "preset",
    name: String(fw.name),
    summary: String(fw.summary ?? ""),
    skeleton: String(fw.skeleton ?? ""),
    metadata: (fw.metadata && typeof fw.metadata === "object" ? fw.metadata : {}) as Record<string, unknown>,
    isActive: fw.is_active !== false,
    sortOrder: Number(fw.sort_order ?? 100),
    updatedAt: fw.updated_at ? new Date(String(fw.updated_at)).toISOString() : undefined,
  };
}

export async function rescheduleWorkspaceJobs(pool: Pool, boss: PgBoss, ownerOid: string): Promise<void> {
  const { brand } = await loadBrandBrain(pool, ownerOid);
  const tz = brand.timezone;

  try {
    await boss.schedule("blog-intelligence-daily-sync", brand.blogSyncCron, {}, {
      tz,
      missed: "once",
      expireInSeconds: 3600,
      heartbeatSeconds: 60,
      retryLimit: 2,
      retryDelay: 60,
    });
  } catch (err) {
    console.warn("[KnowledgeBrain] blog-intelligence-daily-sync reschedule skipped:", err instanceof Error ? err.message : err);
  }

  if (process.env.PEOPLE_TRACKER_AUTO_SCAN_ENABLED === "true" && process.env.APIFY_API_TOKEN) {
    try {
      await boss.schedule("social-linkedin-people-tracker", brand.peopleSyncCron, {}, {
        tz,
        missed: "once",
        expireInSeconds: 3600,
        heartbeatSeconds: 60,
        retryLimit: 0,
      });
    } catch (err) {
      console.warn("[KnowledgeBrain] people tracker reschedule skipped:", err instanceof Error ? err.message : err);
    }
  }

  if (process.env.SOCIAL_AUTO_SCAN_ENABLED === "true" && process.env.APIFY_API_TOKEN) {
    try {
      await boss.schedule("social-linkedin-daily-scan", brand.socialSyncCron, {}, {
        tz,
        missed: "once",
        expireInSeconds: 1800,
        heartbeatSeconds: 60,
        retryLimit: 3,
        retryDelay: 60,
        retryBackoff: true,
      });
    } catch (err) {
      console.warn("[KnowledgeBrain] social scan reschedule skipped:", err instanceof Error ? err.message : err);
    }
  }
}

export function compileDynamicRules(brain: LoadedBrandBrain): DynamicAuditRules {
  const names = [brain.brand.companyName, ...brain.brand.ownedDomains.map((d) => d.replace(/\.[a-z]{2,}$/i, ""))]
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);
  return {
    bannedPhrases: brain.rules.bannedPhrases,
    preferredTerms: brain.rules.preferredTerms,
    requireClosingQuestion: brain.rules.requireClosingQuestion,
    allowQuestionHooks: brain.rules.allowQuestionHooks,
    companyNames: [...new Set(names)],
    maxPostChars: brain.rules.maxPostChars,
    lengthPresets: brain.rules.lengthPresets,
    postTypes: brain.rules.postTypes,
    authorDisplayName: brain.activeAuthor.displayName,
    companyName: brain.brand.companyName,
  };
}

export function formatWritingRulesForPrompt(brain: LoadedBrandBrain): string {
  const r = brain.rules;
  const parts: string[] = [];
  if (r.editorialStandardsPrompt.trim()) {
    parts.push(r.editorialStandardsPrompt.trim().slice(0, 1500));
  }
  const policyBits = [
    `Company: ${brain.brand.companyName} | Author Voice: ${brain.activeAuthor.displayName} (${brain.activeAuthor.roleTitle || "Executive"})`,
    `Max post characters: ${r.maxPostChars}`,
    r.requireClosingQuestion
      ? "Closing policy: End with one specific, experience-anchored question unless the user explicitly asks for a statement ending."
      : "Closing policy: Statement or question closing is permitted as best fits the post.",
    r.allowQuestionHooks
      ? "Opening hook: Statements or sharp opening questions are both allowed."
      : "Opening hook: Always start with a concrete declarative statement, never open with a question.",
  ];
  if (r.bannedPhrases.length) {
    policyBits.push(`Banned phrases (NEVER use): ${r.bannedPhrases.slice(0, 35).join(", ")}`);
  }
  if (r.preferredTerms.length) {
    policyBits.push(
      `Preferred terminology: ${r.preferredTerms
        .slice(0, 18)
        .map((t) => `Avoid "${t.avoid}" -> say "${t.use_instead}"`)
        .join("; ")}`,
    );
  }
  return [...parts, policyBits.join("\n")].join("\n\n").slice(0, 2600);
}

/**
 * Projects compact formulas for EditorialPlanner strictly capped <= 22 active items
 * to prevent Groq 8,000 TPM overflow even when users add custom formulas (F21+).
 */
export function projectFormulasForPlanner(brain: LoadedBrandBrain, engagementGoal = "auto") {
  const active = brain.frameworks.filter((f) => f.kind === "formula" && f.isActive);
  const prioritized = [...active].sort((a, b) => {
    const aGoals = Array.isArray(a.metadata.goals) ? (a.metadata.goals as string[]) : [];
    const bGoals = Array.isArray(b.metadata.goals) ? (b.metadata.goals as string[]) : [];
    const aMatch = engagementGoal !== "auto" && aGoals.includes(engagementGoal) ? 0 : 1;
    const bMatch = engagementGoal !== "auto" && bGoals.includes(engagementGoal) ? 0 : 1;
    if (aMatch !== bMatch) return aMatch - bMatch;
    return a.sortOrder - b.sortOrder;
  });

  return prioritized.slice(0, 22).map((f) => ({
    id: f.code,
    name: f.name,
    goals: Array.isArray(f.metadata.goals) ? (f.metadata.goals as string[]) : [],
    useWhen: String(f.metadata.useWhen ?? f.summary ?? "").slice(0, 180),
    caution: String(f.metadata.caution ?? "").slice(0, 180),
    reference: String(f.metadata.reference ?? "").slice(0, 100),
    referenceKind: String(f.metadata.referenceKind ?? "structural_no_single_reference"),
  }));
}

export function projectAnglesForPlanner(brain: LoadedBrandBrain) {
  return brain.frameworks
    .filter((f) => f.kind === "angle" && f.isActive)
    .slice(0, 14)
    .map((a) => ({
      id: a.code,
      name: a.name,
      tension: String(a.metadata.tension ?? a.summary ?? "").slice(0, 200),
      when: String(a.metadata.when ?? "").slice(0, 160),
      goalFormula: String(a.metadata.goalFormula ?? "").slice(0, 100),
      formulaIds: Array.isArray(a.metadata.formulaIds) ? (a.metadata.formulaIds as string[]) : [],
      requires: String(a.metadata.requires ?? "").slice(0, 180),
    }));
}

/**
 * Guarantees total Workspace Brain prompt budget stays <= ~2,350 tokens (~9,400 chars max),
 * safely within Groq's 8,000 TPM On-Demand ceiling even with 100+ custom documents.
 */
export async function buildBudgetedBrainContext(
  pool: Pool | undefined | null,
  ownerOid: string,
  query: string,
  opts?: { authorProfileId?: string | null; ragLimit?: number },
): Promise<BudgetedBrainContext> {
  const brain = await loadBrandBrain(pool, ownerOid, opts?.authorProfileId);

  // 1. Core Brand + Author Strip (<= 1,400 chars / ~350 tokens)
  const audienceNames = brain.brand.targetAudiences.slice(0, 8).map((a) => a.label).join(", ");
  const coreBrandAuthorPrompt = [
    `Company: ${brain.brand.companyName} | Domains: ${brain.brand.ownedDomains.join(", ")}`,
    `Competitors (attribution only, never merge with company truth): ${brain.brand.competitorDomains.join(", ")}`,
    `Positioning: ${brain.brand.positioningSummary.slice(0, 480)}`,
    audienceNames ? `Target Buyers: ${audienceNames}` : "",
    `Active Author: ${brain.activeAuthor.displayName} (${brain.activeAuthor.roleTitle || "Author"}, LinkedIn: ${brain.activeAuthor.slug}) — Voice: ${brain.activeAuthor.voiceSummary.slice(0, 320)}`,
  ]
    .filter(Boolean)
    .join("\n")
    .slice(0, 1400);

  // 2. Active Always-Core Docs (<= 2,400 chars / ~600 tokens)
  let remainingCoreBudget = 2400;
  const alwaysCoreLines: string[] = [];
  for (const doc of brain.alwaysCoreDocs) {
    if (remainingCoreBudget <= 120) break;
    const text = doc.contentMarkdown.trim();
    if (!text) continue;
    const perDocCap = Math.min(remainingCoreBudget - 80, 1650);
    const header = `[${doc.title} | tier=${doc.trustTier} | category=${doc.category}]`;
    const body = text.slice(0, perDocCap);
    alwaysCoreLines.push(`${header}\n${body}`);
    remainingCoreBudget -= header.length + body.length + 2;
  }
  const alwaysCorePrompt = alwaysCoreLines.join("\n\n");

  // 3. Query-Targeted RAG Chunks (<= 4,400 chars / ~1,100 tokens)
  const matchedDocs: BudgetedBrainContext["matchedDocs"] = [];
  const ragLines: string[] = [];
  const cleanQuery = query.trim();

  if (pool && cleanQuery.length >= 2) {
    const ragLimit = Math.min(8, Math.max(2, opts?.ragLimit ?? 5));
    try {
      const kbRows = await pool.query<{
        source_file: string;
        claim_type: string;
        content: string;
        metadata: Record<string, unknown>;
      }>(
        `SELECT source_file, claim_type, left(content, 850) AS content, metadata
           FROM tejas_knowledge_base
          WHERE claim_type <> 'voice_rule'
            AND (metadata->>'owner_oid' IS NULL OR metadata->>'owner_oid' IN ('workspace', 'local-preview', $2))
            AND (
              to_tsvector('english', COALESCE(metadata->>'doc_title', '') || ' ' || content) @@ ${textSearchQuery("$1")}
              OR content ILIKE ('%' || left($1, 64) || '%')
              OR COALESCE(metadata->>'doc_title', '') ILIKE ('%' || left($1, 64) || '%')
            )
          ORDER BY
            CASE WHEN metadata->>'author_profile_id' = COALESCE($4, '') THEN 0 ELSE 1 END,
            ts_rank(to_tsvector('english', COALESCE(metadata->>'doc_title', '') || ' ' || content), ${textSearchQuery("$1")}) DESC,
            updated_at DESC
          LIMIT $3`,
        [cleanQuery, ownerOid, ragLimit, brain.activeAuthor.id],
      );

      let ragBudget = 4400;
      for (const row of kbRows.rows) {
        if (ragBudget <= 100) break;
        const meta = row.metadata || {};
        const rawTier = String(meta.trust_tier || "");
        const tier: DocTrustTier =
          row.claim_type === "external_source" || rawTier === "external_blog" || meta.category === "competitor_battlecard"
            ? "external_blog"
            : rawTier === "author_work" || row.claim_type === "bio"
              ? "author_work"
              : "verified_internal";
        const title = String(meta.doc_title || row.source_file);
        const category = String(meta.category || row.claim_type);
        const slug = String(meta.doc_slug || row.source_file);
        const snippet = row.content.slice(0, Math.min(800, ragBudget - 90));
        const entry = `[KB | ${title} | trust=${tier} | cat=${category}]\n${snippet}`;
        ragLines.push(entry);
        ragBudget -= entry.length + 2;
        matchedDocs.push({ slug, title, category, trustTier: tier, sourceFile: row.source_file, snippet });
      }
    } catch {
      // Fall through cleanly if FTS table unavailable in isolated tests
    }
  }
  const ragChunksPrompt = ragLines.join("\n\n");

  // 4. Active Writing Rules (<= 1,200 chars / ~300 tokens)
  const rulesParts = [
    brain.rules.bannedPhrases.length ? `Banned phrases: ${brain.rules.bannedPhrases.slice(0, 25).join(", ")}` : "",
    brain.rules.preferredTerms.length
      ? `Preferred terms: ${brain.rules.preferredTerms.slice(0, 15).map((t) => `"${t.avoid}"->"${t.use_instead}"`).join("; ")}`
      : "",
    brain.rules.editorialStandardsPrompt ? `Editorial standards: ${brain.rules.editorialStandardsPrompt.slice(0, 650)}` : "",
  ]
    .filter(Boolean)
    .join("\n")
    .slice(0, 1200);

  const combinedPrompt = [
    "=== WORKSPACE BRAND & AUTHOR ===",
    coreBrandAuthorPrompt,
    alwaysCorePrompt ? `=== CORE ACTIVE DOCS ===\n${alwaysCorePrompt}` : "",
    ragChunksPrompt ? `=== MATCHED KNOWLEDGE CHUNKS ===\n${ragChunksPrompt}` : "",
    rulesParts ? `=== WRITING GUARDRAILS ===\n${rulesParts}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");

  return {
    coreBrandAuthorPrompt,
    alwaysCorePrompt,
    ragChunksPrompt,
    rulesPrompt: rulesParts,
    combinedPrompt,
    estimatedTokens: Math.ceil(combinedPrompt.length / 4),
    matchedDocs,
  };
}

export async function listWorkspaceKnowledgeDocs(
  pool: Pool,
  ownerOid: string,
): Promise<WorkspaceKnowledgeDoc[]> {
  await ensureWorkspaceBrainSeeded(pool, ownerOid);
  const res = await pool.query<Record<string, unknown>>(
    `SELECT d.*,
            COALESCE(c.cnt, 0)::int AS chunk_count
       FROM workspace_knowledge_docs d
       LEFT JOIN (
         SELECT source_file, COUNT(*)::int AS cnt
           FROM tejas_knowledge_base
          GROUP BY source_file
       ) c ON c.source_file = ('workspace-doc/' || d.owner_oid || '/' || d.slug)
      WHERE d.owner_oid = $1
      ORDER BY (d.legacy_path IS NULL) ASC, d.is_active DESC, d.updated_at DESC`,
    [ownerOid],
  );
  return res.rows.map(mapDocRow);
}

export async function listWorkspaceDocHistory(pool: Pool, ownerOid: string, docId: string) {
  const res = await pool.query<{ version: number; title: string; content_markdown: string; created_at: string }>(
    `SELECT version, title, content_markdown, created_at
       FROM workspace_knowledge_doc_history
      WHERE doc_id = $1::uuid AND owner_oid = $2
      ORDER BY version DESC
      LIMIT 25`,
    [docId, ownerOid],
  );
  return res.rows;
}

export async function listKbChunksForOwner(
  pool: Pool,
  ownerOid: string,
  options?: { search?: string; claimType?: string; limit?: number },
) {
  const limit = Math.min(200, Math.max(10, options?.limit ?? 80));
  const search = options?.search?.trim() || "";
  const claimType = options?.claimType?.trim() || "";
  const res = await pool.query<{
    id: string;
    source_file: string;
    chunk_index: number;
    source_type: string;
    claim_type: string;
    content: string;
    metadata: Record<string, unknown>;
    updated_at: string;
  }>(
    `SELECT id::text, source_file, chunk_index, source_type, claim_type, content, metadata,
            to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at
       FROM tejas_knowledge_base
      WHERE (metadata->>'owner_oid' IS NULL OR metadata->>'owner_oid' = $1)
        AND ($2 = '' OR claim_type = $2)
        AND ($3 = '' OR content ILIKE ('%' || $3 || '%') OR source_file ILIKE ('%' || $3 || '%'))
      ORDER BY updated_at DESC, source_file ASC, chunk_index ASC
      LIMIT $4`,
    [ownerOid, claimType, search, limit],
  );
  return res.rows;
}

export async function updateKbChunk(
  pool: Pool,
  ownerOid: string,
  chunkId: string,
  patch: { content?: string; verified?: boolean; claimType?: "positioning" | "approved_claim" | "voice_rule" | "bio" | "transcript" | "external_source" },
) {
  const existing = await pool.query<{
    id: string;
    content: string;
    claim_type: string;
    source_type: string;
    metadata: Record<string, unknown>;
  }>(
    `SELECT id::text, content, claim_type, source_type, metadata
       FROM tejas_knowledge_base
      WHERE id = $1::uuid AND (metadata->>'owner_oid' IS NULL OR metadata->>'owner_oid' = $2)`,
    [chunkId, ownerOid],
  );
  if (!existing.rowCount) return null;
  const row = existing.rows[0];
  const nextClaimType = patch.claimType ?? row.claim_type;
  const nextSourceType = nextClaimType === "external_source" ? "external_blog" : "internal_truth";
  const nextMeta = {
    ...(row.metadata || {}),
    owner_oid: row.metadata?.owner_oid ?? ownerOid,
    ...(patch.verified !== undefined ? { verified: nextClaimType === "external_source" ? false : Boolean(patch.verified) } : {}),
  };
  const nextContent = patch.content !== undefined ? patch.content.trim().slice(0, 8000) : row.content;

  const upd = await pool.query(
    `UPDATE tejas_knowledge_base
        SET content = $2, claim_type = $3, source_type = $4, metadata = $5::jsonb, updated_at = NOW()
      WHERE id = $1::uuid
      RETURNING id::text, source_file, chunk_index, source_type, claim_type, content, metadata, updated_at`,
    [chunkId, nextContent, nextClaimType, nextSourceType, JSON.stringify(nextMeta)],
  );
  return upd.rows[0];
}

export async function deleteKbChunk(pool: Pool, ownerOid: string, chunkId: string): Promise<boolean> {
  const res = await pool.query(
    `DELETE FROM tejas_knowledge_base
      WHERE id = $1::uuid AND (metadata->>'owner_oid' IS NULL OR metadata->>'owner_oid' = $2)`,
    [chunkId, ownerOid],
  );
  return (res.rowCount ?? 0) > 0;
}

export async function deleteAuthorProfile(pool: Pool, ownerOid: string, id: string): Promise<boolean> {
  const found = await pool.query<{ is_default: boolean }>(
    `SELECT is_default FROM workspace_author_profiles WHERE id = $1::uuid AND owner_oid = $2`,
    [id, ownerOid],
  );
  if (!found.rowCount) return false;
  if (found.rows[0].is_default) {
    throw new Error("Cannot delete the default author profile. Set another author as default first.");
  }
  await pool.query(`DELETE FROM workspace_author_profiles WHERE id = $1::uuid AND owner_oid = $2`, [id, ownerOid]);
  return true;
}

export async function deleteWorkspaceFramework(pool: Pool, ownerOid: string, id: string): Promise<boolean> {
  const res = await pool.query(
    `DELETE FROM workspace_frameworks WHERE id = $1::uuid AND owner_oid = $2`,
    [id, ownerOid],
  );
  return (res.rowCount ?? 0) > 0;
}

const ExtractedEditInsightsSchema = z.object({
  summaryNote: z.string().min(1).max(600),
  suggestedBannedPhrases: z.array(z.string().max(80)).max(8),
  suggestedPreferredTerms: z.array(z.object({
    avoid: z.string().max(80),
    use_instead: z.string().max(120),
    reason: z.string().max(180),
  }).strict()).max(8),
  voicePatternsMarkdown: z.string().max(2500),
}).strict();

export async function promoteApprovedEditsToKnowledge(pool: Pool, ownerOid: string) {
  const rows = await pool.query<{
    user_prompt: string;
    draft_text: string;
    edited_text: string;
  }>(
    `SELECT left(user_prompt, 220) AS user_prompt,
            left(draft_text, 700) AS draft_text,
            left(edited_text, 700) AS edited_text
       FROM generated_drafts
      WHERE ($1 = 'workspace' OR owner_oid = $1)
        AND status = 'approved'
        AND edited_text IS NOT NULL
        AND edited_text <> draft_text
      ORDER BY approved_at DESC NULLS LAST, created_at DESC
      LIMIT 6`,
    [ownerOid],
  );

  if (!rows.rowCount) {
    throw new Error("No human-edited approved LinkedIn drafts found yet. Edit & approve at least one draft first.");
  }

  const model = modelFor("fast");
  const config = chatClientConfig(process.env, model);
  if (!config) {
    throw new Error("Configure GROQ_API_KEY in .env to analyze approved draft edits.");
  }

  const isGroq = config.baseURL.includes("api.groq.com");
  const sysMsg =
    "Analyze before/after human edits of approved LinkedIn drafts. Extract recurring style preferences, phrasing replacements (avoid -> use_instead), phrases to ban, and clean style notes without inventing any new claims or statistics." +
    (isGroq
      ? ` Return valid JSON matching schema: ${JSON.stringify(structuredOutputSchema(ExtractedEditInsightsSchema))}`
      : "");
  const humanMsg = JSON.stringify({
    pairs: rows.rows.map((r, i) => ({
      idx: i + 1,
      direction: r.user_prompt,
      before: r.draft_text,
      after: r.edited_text,
    })),
  });

  let raw: unknown;
  if (isGroq) {
    raw = await runWithGroqPool(
      { model, fallbackModels: resolveGroqEnrichModels() },
      async (cfg) => {
        const groqClient = new ChatOpenAI({
          model: cfg.model,
          temperature: 0.1,
          maxTokens: 750,
          apiKey: cfg.apiKey,
          configuration: { baseURL: cfg.baseURL },
          modelKwargs: { response_format: { type: "json_object" } },
          timeout: 45_000,
          maxRetries: 0,
        });
        const res = await groqClient.invoke([
          ["system", sysMsg],
          ["human", humanMsg],
        ]);
        const text = extractModelTextContent(res.content);
        return parseGroqJsonObjectPayload(text);
      },
    );
  } else {
    const client = new ChatOpenAI({
      model,
      temperature: 0.1,
      maxTokens: 1600,
      apiKey: config.apiKey,
      configuration: { baseURL: config.baseURL },
      timeout: 45_000,
      maxRetries: 1,
    });
    const structured = client.withStructuredOutput(
      structuredOutputSchema(ExtractedEditInsightsSchema),
      { name: "extracted_edit_insights", method: "jsonSchema", strict: true },
    );
    raw = await structured.invoke([
      ["system", sysMsg],
      ["human", humanMsg],
    ]);
  }

  const insights = ExtractedEditInsightsSchema.parse(raw);
  return {
    analyzedPairs: rows.rowCount,
    summaryNote: stripReasoningBlocks(insights.summaryNote) || insights.summaryNote,
    suggestedBannedPhrases: insights.suggestedBannedPhrases.filter((p) => p.trim().length > 1),
    suggestedPreferredTerms: insights.suggestedPreferredTerms.filter((t) => t.avoid.trim() && t.use_instead.trim()),
    voicePatternsMarkdown: insights.voicePatternsMarkdown.trim(),
  };
}


