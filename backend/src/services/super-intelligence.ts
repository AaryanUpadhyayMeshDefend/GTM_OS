import { randomUUID } from "node:crypto";
import { ChatOpenAI } from "@langchain/openai";
import type { Pool } from "pg";
import type { PgBoss } from "pg-boss";
import { z } from "zod";
import { ApiError } from "../http/json.js";
import {
  chatClientConfig,
  modelFor,
  parseGroqJsonObjectPayload,
  runWithGroqPool,
  stripReasoningBlocks,
  stripThinkingStreamChunk,
  structuredOutputSchema,
  trimChatHistoryForBudget,
} from "../lib/llm.js";
import { saveMemory } from "../lib/skills/memory.js";
import { memoryPaths } from "../lib/skills/catalog.js";
import { ingestCompanyDocumentToKb } from "../lib/skills/ingest-document.js";
import { isCooldownActive, normalizeCompanyKey } from "../lib/team-outreach.js";
import { recordAuditEvent } from "../lib/team-rbac.js";
import { enqueueTejasStudioDraft } from "../workers/linkedin-ingestion-worker.js";
import { runDailyBlogSync } from "../routes/blog-intelligence.js";
import { renderManualNewsletterHtml } from "./blog-generator.js";
import { generateDeepIncidentDossier } from "./incident-dossier.js";
import type { createPeopleTrackerService } from "./people-tracker.js";
import {
  buildLiveSignalSnapshot,
  expandQueryWithGroq,
  getWorkspaceTelemetry,
  hydrateTopEntities,
  normalizeScopes,
  parseRetrievalIntent,
  queryUnifiedKnowledge,
  rerankKnowledgeHits,
  type KnowledgeDomain,
  type TrustTier,
  type UnifiedKnowledgeHit,
  type WorkspaceTelemetry,
} from "./super-knowledge.js";
import {
  addSingleWritingRule,
  buildBudgetedBrainContext,
  docCategories,
  injectModes,
  loadBrandBrain,
  SHARED_WORKSPACE_OID,
  trustTiers,
  upsertWorkspaceKnowledgeDoc,
} from "./knowledge-brain.js";

export type SuperToolName =
  | "create_blog_draft"
  | "create_newsletter_edition"
  | "queue_linkedin_post"
  | "sync_blog_sources"
  | "retry_people_tracker"
  | "add_people_tracker_target"
  | "save_founder_memory"
  | "upsert_knowledge_doc"
  | "add_writing_rule"
  | "claim_outreach_lock"
  | "generate_incident_deep_brief"
  | "add_to_collection"
  | "save_workspace_item";

const ADMIN_APPROVER_ONLY_TOOLS = new Set<SuperToolName>([
  "upsert_knowledge_doc",
  "add_writing_rule",
  "save_founder_memory",
  "sync_blog_sources",
  "retry_people_tracker",
]);

/** Returns true when executing the given tool requires Admin or Approver role. */
export function isAdminApproverOnlyTool(tool: SuperToolName): boolean {
  return ADMIN_APPROVER_ONLY_TOOLS.has(tool);
}

export const SuperIntelActionProposalSchema = z
  .object({
    tool: z.enum([
      "create_blog_draft",
      "create_newsletter_edition",
      "queue_linkedin_post",
      "sync_blog_sources",
      "retry_people_tracker",
      "add_people_tracker_target",
      "save_founder_memory",
      "upsert_knowledge_doc",
      "add_writing_rule",
      "claim_outreach_lock",
      "generate_incident_deep_brief",
      "add_to_collection",
      "save_workspace_item",
    ]),
    title: z.string().min(1).max(140),
    reason: z.string().min(1).max(500),
    draftTitle: z.string().max(240).nullable(),
    markdownBody: z.string().max(12000).nullable(),
    subjectLine: z.string().max(240).nullable(),
    previewText: z.string().max(240).nullable(),
    issueNumber: z.number().int().min(1).max(10000).nullable(),
    referenceIds: z.array(z.string().max(300)).max(12).nullable(),
    promptText: z.string().max(4000).nullable(),
    variationsCount: z.number().int().nullable(),
    webResearch: z.boolean().nullable(),
    fullWindow: z.boolean().nullable(),
    profileUrl: z.string().max(400).nullable(),
    memoryPath: z.string().max(120).nullable(),
    memoryAddition: z.string().max(4000).nullable(),
    docCategory: z.string().max(60).nullable(),
    docTrustTier: z.string().max(40).nullable(),
    docInjectMode: z.string().max(40).nullable(),
    ruleType: z.string().max(40).nullable(),
    rulePhrase: z.string().max(120).nullable(),
    ruleReplacement: z.string().max(160).nullable(),
    companyName: z.string().max(200).nullable().optional(),
    claimStatus: z.string().max(40).nullable().optional(),
    cooldownDays: z.number().int().nullable().optional(),
    incidentId: z.string().max(200).nullable().optional(),
    collectionName: z.string().max(160).nullable().optional(),
    entityType: z.string().max(40).nullable().optional(),
    entityId: z.string().max(240).nullable().optional(),
    visibility: z.string().max(20).nullable().optional(),
    followUpDays: z.number().int().nullable().optional(),
  })
  .strict();

export const SuperIntelResponseSchema = z.object({
  answer: z.string().min(1).max(16000),
  usedCitationIds: z.array(z.string().max(200)).max(12),
  proposedActions: z.array(SuperIntelActionProposalSchema).max(4),
}).strict();

const SuperIntelActionListSchema = z.object({
  proposedActions: z.array(SuperIntelActionProposalSchema).max(4),
}).strict();

const ACTION_NULLABLE_KEYS = [
  "draftTitle",
  "markdownBody",
  "subjectLine",
  "previewText",
  "issueNumber",
  "referenceIds",
  "promptText",
  "variationsCount",
  "webResearch",
  "fullWindow",
  "profileUrl",
  "memoryPath",
  "memoryAddition",
  "docCategory",
  "docTrustTier",
  "docInjectMode",
  "ruleType",
  "rulePhrase",
  "ruleReplacement",
  "companyName",
  "claimStatus",
  "cooldownDays",
  "incidentId",
  "collectionName",
  "entityType",
  "entityId",
  "visibility",
  "followUpDays",
] as const;

function normalizeActionItems(rawActions: unknown[]): Array<Record<string, unknown>> {
  return rawActions.map((entry) => {
    const item = typeof entry === "object" && entry !== null ? { ...(entry as Record<string, unknown>) } : {};
    for (const key of ACTION_NULLABLE_KEYS) {
      if (!(key in item)) item[key] = null;
    }
    return item;
  });
}

/** Parses Groq json_object completions into validated SuperIntelResponseSchema without XGrammar 1460-char truncation. */
export function parseSuperIntelJsonResponse(rawText: string): z.infer<typeof SuperIntelResponseSchema> {
  const obj = parseGroqJsonObjectPayload(rawText) as Record<string, unknown>;
  const rawActions = Array.isArray(obj.proposedActions) ? obj.proposedActions : [];
  return SuperIntelResponseSchema.parse({
    answer: typeof obj.answer === "string" ? obj.answer : "",
    usedCitationIds: Array.isArray(obj.usedCitationIds) ? obj.usedCitationIds : [],
    proposedActions: normalizeActionItems(rawActions),
  });
}

function normalizeActionEntityType(
  raw: string | null | undefined,
  allowed: readonly string[],
  fallback: string,
): string {
  const clean = String(raw ?? "").trim().toLowerCase();
  const mapped =
    clean === "incidents" || clean === "cyber_incident" || clean === "cyber_incidents"
      ? "incident"
      : clean === "blogs" || clean === "blog_article" || clean === "blog_articles"
        ? "blog"
        : clean === "created_blogs" || clean === "blog_draft" || clean === "blog_drafts"
          ? "created_blog"
          : clean === "linkedin_posts" || clean === "social" || clean === "people"
            ? "linkedin"
            : clean;
  return allowed.includes(mapped) ? mapped : fallback;
}

/** Maps a flat LLM action proposal into strongly typed tool execution arguments. */
export function buildRawArgsFromProposal(
  act: z.infer<typeof SuperIntelActionProposalSchema>,
): Record<string, unknown> {
  switch (act.tool) {
    case "create_blog_draft":
      return {
        title: (act.draftTitle ?? act.title).trim(),
        markdown_content: act.markdownBody ?? "",
        reference_article_ids: act.referenceIds ?? [],
      };
    case "create_newsletter_edition":
      return {
        issue_number: act.issueNumber ?? 42,
        subject_line: (act.subjectLine ?? act.draftTitle ?? act.title).trim(),
        preview_text: act.previewText ?? "",
        draft_ids: act.referenceIds ?? [],
        reference_article_ids: act.referenceIds ?? [],
        full_markdown: act.markdownBody ?? "",
      };
    case "queue_linkedin_post":
      return {
        prompt: (act.promptText ?? act.reason).trim(),
        variations: act.variationsCount === 3 ? 3 : 1,
        webResearch: Boolean(act.webResearch),
        reference_post_ids: act.referenceIds ?? [],
      };
    case "sync_blog_sources":
      return { fullWindow: Boolean(act.fullWindow) };
    case "retry_people_tracker":
      return {};
    case "add_people_tracker_target":
      return { profileUrl: (act.profileUrl ?? "").trim() };
    case "save_founder_memory":
      return {
        path: (act.memoryPath ?? "references/story-bank.md").trim(),
        addition: (act.memoryAddition ?? act.markdownBody ?? "").trim(),
      };
    case "upsert_knowledge_doc":
      return {
        title: (act.draftTitle ?? act.title).trim(),
        category: act.docCategory ?? "company_product",
        trustTier: act.docTrustTier ?? "verified_internal",
        injectMode: act.docInjectMode ?? "rag_search",
        contentMarkdown: (act.markdownBody ?? act.memoryAddition ?? "").trim(),
      };
    case "add_writing_rule":
      return {
        ruleType: act.ruleType ?? "banned_phrase",
        phraseOrAvoid: (act.rulePhrase ?? act.memoryAddition ?? "").trim(),
        useInstead: (act.ruleReplacement ?? "").trim(),
      };
    case "claim_outreach_lock":
      return {
        company: (act.companyName ?? act.draftTitle ?? act.title).trim(),
        status: act.claimStatus ?? "claimed",
        cooldownDays: act.cooldownDays ?? 14,
        note: (act.memoryAddition ?? act.reason ?? "").trim(),
        sourceEntityType: act.entityType ?? undefined,
        sourceEntityId: act.entityId ?? undefined,
      };
    case "generate_incident_deep_brief":
      return {
        incidentId: (act.incidentId ?? act.entityId ?? act.referenceIds?.[0] ?? "").trim(),
      };
    case "add_to_collection":
      return {
        collectionName: (act.collectionName ?? act.draftTitle ?? act.title).trim(),
        entityType: normalizeActionEntityType(act.entityType, ["incident", "blog", "linkedin", "created_blog"], "incident"),
        entityId: (act.entityId ?? act.incidentId ?? act.referenceIds?.[0] ?? "").trim(),
        note: (act.memoryAddition ?? act.reason ?? "").trim(),
      };
    case "save_workspace_item":
      return {
        entityType: normalizeActionEntityType(act.entityType, ["incident", "blog", "linkedin"], "incident"),
        entityId: (act.entityId ?? act.incidentId ?? act.referenceIds?.[0] ?? "").trim(),
        visibility: act.visibility === "private" ? "private" : "team",
        followUpDays: act.followUpDays ?? undefined,
        notes: (act.memoryAddition ?? act.reason ?? "").trim(),
      };
  }
}

export type SuperMessage = {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  authorOid?: string;
  authorName?: string;
  model?: string;
  ragMode?: string;
  latencyMs?: number;
  citations?: Array<{
    entityType: string;
    entityId: string;
    trustTier: TrustTier;
    title: string;
    sourceLabel: string;
    url: string;
  }>;
  retrievedSources?: Array<{
    entityType: string;
    entityId: string;
    trustTier: TrustTier;
    title: string;
    sourceLabel: string;
    url: string;
    snippet: string;
    score: number;
  }>;
  createdAt: string;
};

export function validateActionArgs(tool: SuperToolName, rawArgs: unknown): Record<string, unknown> {
  if (!rawArgs || Array.isArray(rawArgs) || typeof rawArgs !== "object") {
    throw new Error(`Invalid object arguments for tool ${tool}.`);
  }
  switch (tool) {
    case "create_blog_draft": {
      return z.object({
        title: z.string().trim().min(1).max(240),
        markdown_content: z.string().max(30000).default(""),
        reference_article_ids: z.array(z.string()).max(12).optional().default([]),
      }).parse(rawArgs);
    }
    case "create_newsletter_edition": {
      return z.object({
        issue_number: z.coerce.number().int().min(1).max(10000).default(42),
        subject_line: z.string().trim().min(1).max(240),
        preview_text: z.string().max(240).optional().default(""),
        draft_ids: z.array(z.string()).max(10).optional().default([]),
        reference_article_ids: z.array(z.string()).max(12).optional().default([]),
        full_markdown: z.string().max(30000).optional().default(""),
      }).parse(rawArgs);
    }
    case "queue_linkedin_post": {
      return z.object({
        prompt: z.string().trim().min(5).max(4000),
        variations: z.union([z.literal(1), z.literal(3)]).optional().default(1),
        webResearch: z.boolean().optional().default(false),
        reference_post_ids: z.array(z.string()).max(8).optional().default([]),
      }).parse(rawArgs);
    }
    case "sync_blog_sources": {
      return z.object({
        fullWindow: z.boolean().optional().default(false),
      }).parse(rawArgs);
    }
    case "retry_people_tracker": {
      return {};
    }
    case "add_people_tracker_target": {
      return z.object({
        profileUrl: z.string().trim().min(8).max(400),
      }).parse(rawArgs);
    }
    case "save_founder_memory": {
      return z.object({
        path: z.enum(memoryPaths),
        addition: z.string().trim().min(4).max(4000),
      }).parse(rawArgs);
    }
    case "upsert_knowledge_doc": {
      return z.object({
        title: z.string().trim().min(2).max(160),
        category: z.enum(docCategories).default("company_product"),
        trustTier: z.enum(trustTiers).default("verified_internal"),
        injectMode: z.enum(injectModes).default("rag_search"),
        contentMarkdown: z.string().trim().min(8).max(30000),
      }).parse(rawArgs);
    }
    case "add_writing_rule": {
      return z.object({
        ruleType: z.enum(["banned_phrase", "preferred_term", "editorial_note"]).default("banned_phrase"),
        phraseOrAvoid: z.string().trim().min(2).max(80),
        useInstead: z.string().trim().max(120).optional().default(""),
      }).superRefine((val, ctx) => {
        if (val.ruleType === "preferred_term" && !val.useInstead.trim()) {
          ctx.addIssue({ code: "custom", path: ["useInstead"], message: "Replacement phrase required for preferred_term." });
        }
      }).parse(rawArgs);
    }
    case "claim_outreach_lock": {
      return z.object({
        company: z.string().trim().min(1).max(200),
        status: z.enum(["claimed", "contacted", "replied", "won", "closed"]).default("claimed"),
        cooldownDays: z.coerce.number().int().min(1).max(90).default(14),
        note: z.string().trim().max(600).optional().default(""),
        sourceEntityType: z.string().trim().max(50).nullish().transform((v) => v ?? undefined),
        sourceEntityId: z.string().trim().max(200).nullish().transform((v) => v ?? undefined),
      }).parse(rawArgs);
    }
    case "generate_incident_deep_brief": {
      return z.object({
        incidentId: z.string().trim().min(2).max(200),
      }).parse(rawArgs);
    }
    case "add_to_collection": {
      return z.object({
        collectionId: z.string().uuid().optional(),
        collectionName: z.string().trim().min(1).max(160).optional(),
        entityType: z.enum(["incident", "blog", "linkedin", "created_blog"]).default("incident"),
        entityId: z.string().trim().min(1).max(240),
        note: z.string().trim().max(500).optional().default(""),
      }).superRefine((val, ctx) => {
        if (!val.collectionId && !val.collectionName) {
          ctx.addIssue({ code: "custom", path: ["collectionName"], message: "Collection name or ID is required." });
        }
      }).parse(rawArgs);
    }
    case "save_workspace_item": {
      return z.object({
        entityType: z.enum(["incident", "blog", "linkedin"]),
        entityId: z.string().trim().min(1).max(240),
        visibility: z.enum(["team", "private"]).default("team"),
        followUpDays: z.coerce.number().int().min(1).max(90).optional(),
        notes: z.string().trim().max(800).optional().default(""),
      }).parse(rawArgs);
    }
  }
}

export type SuperTurnHooks = {
  onStatus?: (message: string) => void;
  onSources?: (
    sources: NonNullable<SuperMessage["retrievedSources"]>,
    telemetry: WorkspaceTelemetry,
  ) => void;
  onDelta?: (chunk: string) => void;
};

export type SuperTurnResult = {
  answer: string;
  model: string;
  ragMode: string;
  latencyMs: number;
  citations: NonNullable<SuperMessage["citations"]>;
  retrievedSources: NonNullable<SuperMessage["retrievedSources"]>;
  proposedActions: Array<{ tool: SuperToolName; title: string; reason: string; args: Record<string, unknown> }>;
  telemetry: WorkspaceTelemetry;
};

function extractTextContent(msg: { content: unknown }): string {
  if (typeof msg.content === "string") return msg.content;
  if (Array.isArray(msg.content)) {
    return msg.content.map((p: any) => (typeof p?.text === "string" ? p.text : "")).join("");
  }
  return String(msg.content ?? "");
}

/** Runs Groq-only two-pass Multi-Query Retrieval, Hydration, Streaming Markdown Synthesis, and Conditional Action Extraction. */
export async function streamSuperIntelligenceTurn(
  input: {
    pool: Pool | undefined;
    ownerOid: string;
    userMessage: string;
    history: SuperMessage[];
    scopes?: string[];
    pageContext?: { pathname?: string; note?: string };
  },
  hooks?: SuperTurnHooks,
): Promise<SuperTurnResult> {
  const startedAt = Date.now();
  const baseModel = modelFor("draft");
  const baseConfig = chatClientConfig(process.env, baseModel);
  if (!baseConfig) {
    throw new Error("Configure GROQ_API_KEY in .env to run Super Intelligence.");
  }

  const scopes = normalizeScopes(input.scopes);
  hooks?.onStatus?.("Planning search intents & synonym expansion...");

  const intent = parseRetrievalIntent(input.userMessage, scopes);
  const searchScopes: KnowledgeDomain[] =
    intent.suggestedScopes && scopes.length === 8 ? intent.suggestedScopes : scopes;

  const expandedQuery = await expandQueryWithGroq(input.userMessage);

  hooks?.onStatus?.("Searching Workspace Brain, Cyber Incidents, Blogs & LinkedIn...");
  const brain = await loadBrandBrain(input.pool, SHARED_WORKSPACE_OID).catch(() => null);
  const brainCtx = await buildBudgetedBrainContext(input.pool, SHARED_WORKSPACE_OID, expandedQuery, { ragLimit: 6 }).catch(() => null);
  const telemetry = await getWorkspaceTelemetry(input.pool, input.ownerOid);
  const signalSnapshot = await buildLiveSignalSnapshot(input.pool);
  const candidateHits: UnifiedKnowledgeHit[] = await queryUnifiedKnowledge(
    input.pool,
    input.ownerOid,
    input.userMessage,
    {
      scopes: searchScopes,
      limit: 24,
      maxSnippetChars: 420,
      expandedQuery,
      incidentDays: intent.dateWindowDays,
      savedOnly: intent.savedOnly,
      entityNeedles: intent.entityNeedles,
      countryCodes: intent.countryCodes,
      severityFocus: intent.severityFocus,
    },
  );
  const hits = rerankKnowledgeHits(input.userMessage, candidateHits, expandedQuery, 10, intent.entityNeedles);

  hooks?.onStatus?.("Hydrating top full-text dossiers & articles...");
  const hydratedBlocks = await hydrateTopEntities(input.pool, input.ownerOid, hits, 3);

  const retrievedSources: NonNullable<SuperMessage["retrievedSources"]> = hits.map((h) => ({
    entityType: h.entityType,
    entityId: h.entityId,
    trustTier: h.trustTier,
    title: h.title,
    sourceLabel: h.sourceLabel,
    url: h.url,
    snippet: h.snippet,
    score: h.score,
  }));
  hooks?.onSources?.(retrievedSources, telemetry);

  const companyName = brain?.brand.companyName || "MeshDefend";
  const competitorLabels = brain?.brand.competitorDomains.slice(0, 4).join(", ") || "competitor domains";

  const contextBlock = hits.length
    ? hits
        .map(
          (h, idx) =>
            `[REF-${idx + 1} | id=${h.entityId} | type=${h.entityType} | trust=${h.trustTier} | source=${h.sourceLabel}${
              h.publishedAt ? ` | date=${h.publishedAt.slice(0, 10)}` : ""
            }${h.url ? ` | url=${h.url}` : ""}]\nTitle: ${h.title.slice(0, 120)}\nExcerpt: ${h.snippet.slice(0, 380)}`,
        )
        .join("\n\n")
        .slice(0, 4_200)
    : "No indexed items matched this query.";

  const hydratedSection = hydratedBlocks.length > 0
    ? `\n=== DEEP HYDRATED SOURCES (FULL CONTEXT) ===\n${hydratedBlocks.join("\n\n").slice(0, 4_000)}`
    : "";

  const trimmedHistory = trimChatHistoryForBudget(
    input.history.filter((m) => m.role === "user" || m.role === "assistant") as Array<{
      role: "user" | "assistant";
      content: string;
    }>,
    { maxHistoryChars: 2_200, latestCap: 1_200 },
  );
  const historyChars = trimmedHistory.reduce((sum, [, txt]) => sum + txt.length, 0);
  const safeUserMessage = input.userMessage.slice(0, 2_200);
  const maxSystemChars = Math.max(5_200, 11_800 - historyChars - safeUserMessage.length);

  const compactBrain = brainCtx ? brainCtx.combinedPrompt.slice(0, 1_800) : "";
  const compactSnapshot = signalSnapshot ? signalSnapshot.slice(0, 1_100) : "";

  const baseInstructions = `You are **${companyName} Super Intelligence**, unifying Cyber Incidents (ResOC dossiers & 14d outreach claims), Competitor Blogs, Created Blogs, Newsletters, LinkedIn Watchlist/Corpus, People Tracker, Team Campaigns, and Shared Brand Brain.

${compactBrain ? `${compactBrain}\n\n` : ""}PROVENANCE & GROUNDING:
1. Strictly distinguish external/competitor sources (${competitorLabels}, external_blog, external_social) from ${companyName} truth (verified_internal) and team drafts (author_work). Never fabricate incidents, dates, customer names, partnerships, metrics, or unverified features such as automated cleanroom provisioning or guaranteed recovery.
2. When citing facts from retrieved items below, include compact markers like [REF-1] or [REF-2] right next to the claim so our UI links exact provenance chips. Do NOT emit raw JSON.
3. Style: Open directly with executive substance in clean Markdown ("### Section" headers, "- **Point:** ..." bullets, comparison tables when comparing entities). Follow active Brand Brain guardrails and do not use em dashes.

=== LIVE WORKSPACE SNAPSHOT ===
Blogs: ${telemetry.crawledBlogArticles} (${telemetry.crawledBlogSources} sources, ${telemetry.savedBlogArticles} saved) | Cyber Incidents: ${telemetry.cyberIncidents} (${telemetry.savedIncidents} saved) | Active 14d Claims: ${telemetry.activeOutreachLocks} | Campaigns: ${telemetry.teamCollections}
Created Blogs: ${telemetry.createdBlogDrafts} | Newsletters: ${telemetry.createdNewsletters} | LinkedIn: ${telemetry.linkedinFeedPosts} (${telemetry.linkedinSavedPosts} saved) | People Tracker: ${telemetry.peopleTargets} profiles/${telemetry.peoplePosts} posts | Knowledge Chunks: ${telemetry.founderKnowledgeChunks}
${compactSnapshot ? `${compactSnapshot}\n` : ""}${input.pageContext?.pathname ? `Active Route: ${input.pageContext.pathname}\n` : ""}
=== RETRIEVED CROSS-DOMAIN REFERENCES ===
${contextBlock}${hydratedSection}`;

  const finalSystemPrompt = baseInstructions.slice(0, maxSystemChars);
  const messages: Array<["system" | "human" | "assistant", string]> = [
    ["system", finalSystemPrompt],
    ...trimmedHistory,
    ["human", safeUserMessage],
  ];

  hooks?.onStatus?.("Synthesizing intelligence with Groq...");

  let usedModel = baseModel;
  let rawAnswer = "";
  let emittedAnyDelta = false;
  await runWithGroqPool(
    {
      model: baseModel,
      fallbackModels: ["openai/gpt-oss-120b", "openai/gpt-oss-20b"],
    },
    async (cfg) => {
      usedModel = cfg.model;
      const isGroq = cfg.baseURL.includes("api.groq.com");
      const isQwen = cfg.model.toLowerCase().includes("qwen");
      const client = new ChatOpenAI({
        model: cfg.model,
        temperature: 0.2,
        maxTokens: isGroq ? (isQwen ? 850 : 1700) : 2800,
        apiKey: cfg.apiKey,
        configuration: { baseURL: cfg.baseURL },
        timeout: 45_000,
        maxRetries: isGroq ? 0 : 1,
      });

      if (hooks?.onDelta) {
        const thinkState = { inThink: false, carry: "" };
        let accumulated = "";
        try {
          const stream = await client.stream(messages);
          for await (const chunk of stream) {
            const piece = extractTextContent(chunk);
            if (!piece) continue;
            accumulated += piece;
            const visible = stripThinkingStreamChunk(piece, thinkState, false);
            if (visible) {
              emittedAnyDelta = true;
              hooks.onDelta(visible);
            }
          }
          const flushed = stripThinkingStreamChunk("", thinkState, true);
          if (flushed) {
            emittedAnyDelta = true;
            hooks.onDelta(flushed);
          }
          rawAnswer = stripReasoningBlocks(accumulated);
        } catch (streamErr) {
          if (emittedAnyDelta) {
            // Do not restart failover onto an already partially streamed SSE turn
            throw new ApiError(502, streamErr instanceof Error ? streamErr.message : "Streaming interrupted mid-response.");
          }
          throw streamErr;
        }
      } else {
        const resMsg = await client.invoke(messages);
        rawAnswer = stripReasoningBlocks(extractTextContent(resMsg));
      }
    },
  );

  // Resolve inline [REF-N] markers into verified citations and strip bracket noise cleanly
  const usedRefNumbers = new Set<number>();
  const refMarkerRegex = /\[REF-(\d+)\]/gi;
  let refMatch: RegExpExecArray | null;
  while ((refMatch = refMarkerRegex.exec(rawAnswer)) !== null) {
    const n = Number(refMatch[1]);
    if (Number.isInteger(n) && n >= 1 && n <= hits.length) {
      usedRefNumbers.add(n);
    }
  }
  const cleanAnswer = rawAnswer
    .replace(/\s*\[REF-\d+(?:\s*,\s*REF-\d+)*\]/gi, "")
    .replace(/\s{2,}\n/g, "\n")
    .trim();

  const citations: NonNullable<SuperMessage["citations"]> = [];
  const seenCitations = new Set<string>();
  const orderedCitationHits =
    usedRefNumbers.size > 0
      ? [...usedRefNumbers].map((n) => hits[n - 1]).filter(Boolean)
      : hits.slice(0, 4);
  for (const h of orderedCitationHits) {
    if (!h || seenCitations.has(h.entityId)) continue;
    seenCitations.add(h.entityId);
    citations.push({
      entityType: h.entityType,
      entityId: h.entityId,
      trustTier: h.trustTier,
      title: h.title,
      sourceLabel: h.sourceLabel,
      url: h.url,
    });
  }

  // Pass B: Dedicated Structured Action Extractor (only when user expresses executable workflow intent)
  const proposedActions: Array<{ tool: SuperToolName; title: string; reason: string; args: Record<string, unknown> }> = [];
  if (intent.writeIntent) {
    hooks?.onStatus?.("Preparing executable workflow actions...");
    try {
      const refSummary = hits
        .slice(0, 8)
        .map((h, i) => `REF-${i + 1}: id="${h.entityId}", type="${h.entityType}", title="${h.title.slice(0, 90)}"`)
        .join("\n");
      const actionExtractorSys = `Extract executable Super Intelligence action proposals ONLY for actions the user explicitly requested. Return JSON ONLY matching: {"proposedActions":[...]}. Set unused optional fields to null.
Allowed tools:
- create_blog_draft (draftTitle, markdownBody, referenceIds)
- create_newsletter_edition (issueNumber, subjectLine, previewText, referenceIds, markdownBody)
- queue_linkedin_post (promptText, variationsCount 1|3, webResearch, referenceIds)
- sync_blog_sources (fullWindow)
- retry_people_tracker
- add_people_tracker_target (profileUrl)
- save_founder_memory (memoryPath, memoryAddition)
- upsert_knowledge_doc (draftTitle, docCategory, docTrustTier, docInjectMode, markdownBody)
- add_writing_rule (ruleType, rulePhrase, ruleReplacement)
- claim_outreach_lock (companyName, claimStatus claimed|contacted, cooldownDays, memoryAddition, entityType, entityId)
- generate_incident_deep_brief (incidentId)
- add_to_collection (collectionName, entityType incident|blog|linkedin|created_blog, entityId, memoryAddition)
- save_workspace_item (entityType incident|blog|linkedin, entityId, visibility team|private, followUpDays, memoryAddition)

Available retrieved references:
${refSummary || "(none)"}`;

      const extracted = await runWithGroqPool(
        {
          model: modelFor("fast"),
          offset: 3,
          fallbackModels: ["openai/gpt-oss-20b"],
        },
        async (cfg) => {
          const client = new ChatOpenAI({
            model: cfg.model,
            temperature: 0,
            maxTokens: 700,
            apiKey: cfg.apiKey,
            configuration: { baseURL: cfg.baseURL },
            ...(cfg.baseURL.includes("api.groq.com") ? { modelKwargs: { response_format: { type: "json_object" } } } : {}),
            timeout: 25_000,
            maxRetries: 0,
          });
          const msg = await client.invoke([
            ["system", actionExtractorSys],
            [
              "human",
              `User request: ${safeUserMessage}\n\nSynthesized context:\n${cleanAnswer.slice(0, 1400)}`,
            ],
          ]);
          const parsedObj = parseGroqJsonObjectPayload(extractTextContent(msg)) as Record<string, unknown>;
          const rawActs = Array.isArray(parsedObj?.proposedActions) ? parsedObj.proposedActions : [];
          return SuperIntelActionListSchema.parse({ proposedActions: normalizeActionItems(rawActs) });
        },
      );

      for (const act of extracted.proposedActions) {
        try {
          const rawObj = buildRawArgsFromProposal(act);
          const validArgs = validateActionArgs(act.tool, rawObj);
          proposedActions.push({
            tool: act.tool,
            title: act.title,
            reason: act.reason,
            args: validArgs,
          });
        } catch (err) {
          console.warn(
            `[SuperIntelligence] Skipped invalid proposed action (${act.tool}):`,
            err instanceof Error ? err.message : err,
          );
        }
      }
    } catch (err) {
      console.warn(
        "[SuperIntelligence] Action extraction skipped:",
        err instanceof Error ? err.message : err,
      );
    }
  }

  return {
    answer: cleanAnswer || "No grounded response generated.",
    model: usedModel,
    ragMode: telemetry.ragMode,
    latencyMs: Date.now() - startedAt,
    citations,
    retrievedSources,
    proposedActions,
    telemetry,
  };
}

/** Synchronous turn wrapper used by non-streaming POST /messages API. */
export async function runSuperIntelligenceTurn(input: {
  pool: Pool | undefined;
  ownerOid: string;
  userMessage: string;
  history: SuperMessage[];
  scopes?: string[];
  pageContext?: { pathname?: string; note?: string };
}): Promise<SuperTurnResult> {
  return streamSuperIntelligenceTurn(input);
}

export async function executeSuperAction(input: {
  pool: Pool | undefined;
  boss: PgBoss | undefined;
  ownerOid: string;
  tool: SuperToolName;
  args: Record<string, unknown>;
  peopleTracker?: () => ReturnType<typeof createPeopleTrackerService>;
}): Promise<{ summary: string; targetRoute: string; data?: Record<string, unknown> }> {
  const { pool, boss, ownerOid, tool, args, peopleTracker } = input;
  const validated = validateActionArgs(tool, args);

  switch (tool) {
    case "create_blog_draft": {
      const id = randomUUID();
      const now = new Date().toISOString();
      const title = String(validated.title);
      const markdown = String(validated.markdown_content || "");
      const refIds = (validated.reference_article_ids as string[]) || [];
      if (pool) {
        await pool.query(
          `INSERT INTO blog_drafts (id, author_oid, title, user_prompt, reference_article_ids, markdown_content, version, visibility, created_at, updated_at)
           VALUES ($1, $2, $3, 'Created by Super Intelligence command', $4, $5, 1, 'team', $6, $6)`,
          [id, ownerOid, title, refIds, markdown, now],
        );
      }
      const qp = new URLSearchParams({ draft: id });
      if (refIds.length) qp.set("ref", refIds.join(","));
      return {
        summary: `Created blog draft "${title}" in Blog Writing Pad.`,
        targetRoute: `/blog-intelligence/create-blog?${qp.toString()}`,
        data: { draftId: id, title },
      };
    }

    case "create_newsletter_edition": {
      const issueNum = Number(validated.issue_number) || 42;
      const subjectLine = String(validated.subject_line);
      const previewText = String(validated.preview_text || "");
      const draftIds = (validated.draft_ids as string[]) || [];
      const refIds = (validated.reference_article_ids as string[]) || [];
      const allIds = [...new Set([...draftIds, ...refIds])];
      let fullMarkdown = String(validated.full_markdown || "").trim();

      if (pool && allIds.length > 0 && !fullMarkdown) {
        const res = await pool.query<{ title: string; markdown_content: string }>(
          `SELECT title, markdown_content FROM blog_drafts
            WHERE id = ANY($1) AND (author_oid = $2 OR COALESCE(visibility, 'team') = 'team')
            ORDER BY updated_at DESC`,
          [allIds, ownerOid],
        );
        if (res.rowCount) {
          fullMarkdown = `# ${subjectLine}\n\n${res.rows
            .map((r, idx) => `## ${idx + 1}. ${r.title}\n\n${r.markdown_content}`)
            .join("\n\n---\n\n")}`;
        }
      }

      const brain = pool ? await loadBrandBrain(pool, SHARED_WORKSPACE_OID).catch(() => null) : null;
      const renderedHtml = renderManualNewsletterHtml({
        issueNumber: issueNum,
        subjectLine,
        previewText,
        fullMarkdown,
        brandConfig: brain ? {
          companyName: brain.brand.companyName,
          newsletterName: brain.brand.newsletterName,
          newsletterFooter: brain.brand.newsletterFooter,
          newsletterAccentHex: brain.brand.newsletterAccentHex,
        } : undefined,
      });
      const id = randomUUID();
      if (pool) {
        await pool.query(
          `INSERT INTO blog_newsletters (id, author_oid, issue_number, subject_line, preview_text, full_markdown, rendered_html, reference_article_ids, visibility)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'team')`,
          [id, ownerOid, issueNum, subjectLine, previewText, fullMarkdown, renderedHtml, allIds],
        );
      }
      return {
        summary: `Created newsletter edition "#${issueNum} · ${subjectLine}".`,
        targetRoute: `/blog-intelligence/create-newsletter?edition=${encodeURIComponent(id)}`,
        data: { newsletterId: id, issueNumber: issueNum },
      };
    }

    case "queue_linkedin_post": {
      if (!pool || !boss) {
        throw new Error("PostgreSQL and pg-boss are required to run LinkedIn Post Studio pipeline.");
      }
      const rawRefIds = (validated.reference_post_ids as string[]) || [];
      let validSavedIds: string[] = [];
      if (rawRefIds.length > 0) {
        const check = await pool.query<{ post_id: string }>(
          `SELECT post_id FROM social_linkedin_saved_posts
            WHERE (owner_oid = $1 OR COALESCE(visibility, 'team') = 'team')
              AND post_id = ANY($2::text[])`,
          [ownerOid, rawRefIds],
        );
        validSavedIds = check.rows.map((r) => r.post_id);
      }
      const res = await enqueueTejasStudioDraft(boss, pool, ownerOid, {
        selectedSavedPostIds: validSavedIds,
        userPrompt: String(validated.prompt),
        editorialOptions: {
          variations: validated.variations === 3 ? 3 : 1,
          webResearch: Boolean(validated.webResearch),
        },
      });
      return {
        summary: `Queued LinkedIn Post Studio pipeline (run ${res.runId.slice(0, 8)}). Open LinkedIn Studio to select the formula and finalize the post.`,
        targetRoute: "/social-intelligence/create-post",
        data: res,
      };
    }

    case "sync_blog_sources": {
      void runDailyBlogSync(pool ?? null, { fullWindow: Boolean(validated.fullWindow) }).catch((err) =>
        console.error("[SuperIntelligence] Background blog sync failed:", err),
      );
      return {
        summary: "Started background Blog & Web Intelligence source sync.",
        targetRoute: "/blog-intelligence",
      };
    }

    case "retry_people_tracker": {
      if (!peopleTracker) throw new Error("People Tracker service is unavailable.");
      const res = await peopleTracker().retryFailedDailyRun();
      return {
        summary: `Re-queued People Tracker daily collection (run ${res.runId.slice(0, 8)}).`,
        targetRoute: "/social-intelligence/people-tracker",
        data: res,
      };
    }

    case "add_people_tracker_target": {
      if (!peopleTracker) throw new Error("People Tracker service is unavailable.");
      const target = await peopleTracker().saveTrackerTarget(String(validated.profileUrl));
      return {
        summary: `Added ${target.name} (${target.profileUrl}) to People Tracker.`,
        targetRoute: "/social-intelligence/people-tracker",
        data: target,
      };
    }

    case "save_founder_memory": {
      if (!pool) throw new Error("PostgreSQL is required to save founder memory.");
      const docPath = validated.path as typeof memoryPaths[number];
      const existing = await pool.query<{ content: string; version: number }>(
        "SELECT content, version FROM linkedin_skill_memory WHERE owner_oid = $1 AND path = $2",
        [SHARED_WORKSPACE_OID, docPath],
      );
      const currentVersion = existing.rows[0]?.version ?? 0;
      const bodyWithoutStatus = (existing.rows[0]?.content ?? "")
        .replace(/^[ \t]*-?[ \t]*filled:[ \t]*(?:yes|no)[^\r\n]*(?:\r?\n|$)/gim, "")
        .trim();
      const nextContent = `- filled: yes\n\n${bodyWithoutStatus ? `${bodyWithoutStatus}\n\n` : ""}${String(validated.addition)}`;
      const saved = await saveMemory(pool, SHARED_WORKSPACE_OID, {
        path: docPath,
        content: nextContent,
        expectedVersion: currentVersion,
      });
      if (docPath === "references/company-knowledge.md") {
        await ingestCompanyDocumentToKb(pool, SHARED_WORKSPACE_OID, {
          title: "MeshDefend Company & Product Knowledge",
          fileName: "workspace-company-knowledge.md",
          rawText: nextContent,
          claimType: "positioning",
        }).catch(() => {});
      }
      return {
        summary: `Updated founder memory document ${saved.path} (v${saved.version}).`,
        targetRoute: "/social-intelligence/tools",
        data: saved,
      };
    }

    case "upsert_knowledge_doc": {
      if (!pool) throw new Error("PostgreSQL is required to save custom knowledge documents.");
      const saved = await upsertWorkspaceKnowledgeDoc(pool, SHARED_WORKSPACE_OID, {
        title: String(validated.title),
        category: validated.category as any,
        trustTier: validated.trustTier as any,
        injectMode: validated.injectMode as any,
        isActive: true,
        contentMarkdown: String(validated.contentMarkdown),
      });
      return {
        summary: `Saved knowledge doc "${saved.title}" (${saved.category}, ${saved.chunksIndexed} searchable chunk(s)).`,
        targetRoute: "/social-intelligence/tools?tab=memory",
        data: { id: saved.id, slug: saved.slug, version: saved.version, chunksIndexed: saved.chunksIndexed },
      };
    }

    case "add_writing_rule": {
      if (!pool) throw new Error("PostgreSQL is required to save writing rules.");
      const updated = await addSingleWritingRule(pool, SHARED_WORKSPACE_OID, {
        ruleType: validated.ruleType as "banned_phrase" | "preferred_term" | "editorial_note",
        phraseOrAvoid: String(validated.phraseOrAvoid),
        useInstead: typeof validated.useInstead === "string" ? validated.useInstead : "",
      });
      return {
        summary: `Added writing rule (${validated.ruleType}: "${validated.phraseOrAvoid}") to Editorial Guardrails.`,
        targetRoute: "/social-intelligence/tools?tab=memory",
        data: { bannedCount: updated.bannedPhrases.length, preferredTermsCount: updated.preferredTerms.length },
      };
    }

    case "claim_outreach_lock": {
      if (!pool) throw new Error("PostgreSQL is required to claim 14-day outreach locks.");
      const company = String(validated.company);
      const key = normalizeCompanyKey(company);
      if (!key) throw new Error("Could not normalize company name.");
      const cooldownDays = Number(validated.cooldownDays || 14);
      const claimStatus = String(validated.status || "claimed");
      const dbWithConnect = pool as unknown as {
        connect?: () => Promise<{ query: Pool["query"]; release: () => void }>;
      };
      const client = typeof dbWithConnect.connect === "function" ? await dbWithConnect.connect() : null;
      const tx = (client ?? pool) as Pool;

      await tx.query("BEGIN");
      let up: { rows: Array<{ id: string; cooldown_until: string }> };
      try {
        const existingRes = await tx.query<{
          claimed_by_oid: string;
          claimed_by_name: string | null;
          claim_status: string;
          cooldown_until: string;
        }>(
          `SELECT l.claimed_by_oid,
                  COALESCE(NULLIF(u.display_name, ''), u.email, l.claimed_by_oid) AS claimed_by_name,
                  l.claim_status, l.cooldown_until::text
             FROM account_outreach_locks l
             LEFT JOIN app_users u ON u.entra_oid = l.claimed_by_oid
            WHERE l.normalized_company = $1
            FOR UPDATE`,
          [key],
        );
        const existing = existingRes.rows[0];
        if (existing && existing.claimed_by_oid !== ownerOid && isCooldownActive(existing.cooldown_until, existing.claim_status)) {
          await tx.query("ROLLBACK").catch(() => {});
          throw new ApiError(
            409,
            `${company} is already claimed by ${existing.claimed_by_name || "a teammate"} (${existing.claim_status}) until ${new Date(existing.cooldown_until).toLocaleDateString()}.`,
          );
        }
        up = await tx.query<{ id: string; cooldown_until: string }>(
          `INSERT INTO account_outreach_locks (
             normalized_company, company_display, claimed_by_oid, claim_status, cooldown_until, source_entity_type, source_entity_id, note
           ) VALUES (
             $1, $2, $3, $4,
             CASE WHEN $4 IN ('closed', 'won') THEN now() ELSE now() + make_interval(days => $5) END,
             $6, $7, $8
           )
           ON CONFLICT (normalized_company) DO UPDATE
             SET company_display = EXCLUDED.company_display,
                 claimed_by_oid = EXCLUDED.claimed_by_oid,
                 claim_status = EXCLUDED.claim_status,
                 cooldown_until = EXCLUDED.cooldown_until,
                 source_entity_type = COALESCE(EXCLUDED.source_entity_type, account_outreach_locks.source_entity_type),
                 source_entity_id = COALESCE(EXCLUDED.source_entity_id, account_outreach_locks.source_entity_id),
                 note = CASE WHEN EXCLUDED.note <> '' THEN EXCLUDED.note ELSE account_outreach_locks.note END,
                 updated_at = NOW()
           RETURNING id::text, cooldown_until::text`,
          [
            key,
            company,
            ownerOid,
            claimStatus,
            cooldownDays,
            validated.sourceEntityType ?? null,
            validated.sourceEntityId ?? null,
            String(validated.note || ""),
          ],
        );
        await tx.query("COMMIT");
      } catch (err) {
        await tx.query("ROLLBACK").catch(() => {});
        throw err;
      } finally {
        client?.release();
      }
      await recordAuditEvent(pool, {
        actorOid: ownerOid,
        action: `outreach_lock.${String(validated.status || "claimed")}`,
        entityType: "outreach_lock",
        entityId: key,
        details: { company, cooldownDays, source: "super_intelligence" },
      });
      return {
        summary: `Claimed ${cooldownDays}-day outreach lock on "${company}" (${String(validated.status || "claimed")}).`,
        targetRoute: "/cyber-incidents",
        data: { lockId: up.rows[0]?.id, normalizedCompany: key, cooldownUntil: up.rows[0]?.cooldown_until },
      };
    }

    case "generate_incident_deep_brief": {
      if (!pool) throw new Error("PostgreSQL is required to generate incident deep briefs.");
      const incidentId = String(validated.incidentId);
      await generateDeepIncidentDossier(pool, incidentId);
      return {
        summary: `Generated 19-column ResOC Deep Brief for incident ${incidentId}.`,
        targetRoute: "/cyber-incidents",
        data: { incidentId },
      };
    }

    case "add_to_collection": {
      if (!pool) throw new Error("PostgreSQL is required to update Campaign Collections.");
      let collectionId = validated.collectionId ? String(validated.collectionId) : "";
      let collectionTitle = String(validated.collectionName || "GTM Campaign");
      if (collectionId) {
        const foundById = await pool.query<{ id: string; name: string }>(
          `SELECT id::text, name FROM team_collections
            WHERE id = $1::uuid AND (visibility = 'team' OR owner_oid = $2)
            LIMIT 1`,
          [collectionId, ownerOid],
        );
        if (!foundById.rowCount) {
          throw new ApiError(404, "Target campaign collection not found or access denied.");
        }
        collectionId = foundById.rows[0].id;
        collectionTitle = foundById.rows[0].name;
      } else {
        const found = await pool.query<{ id: string; name: string }>(
          `SELECT id::text, name FROM team_collections
            WHERE lower(name) = lower($1) AND (visibility = 'team' OR owner_oid = $2)
            ORDER BY updated_at DESC LIMIT 1`,
          [collectionTitle, ownerOid],
        );
        if (found.rowCount) {
          collectionId = found.rows[0].id;
          collectionTitle = found.rows[0].name;
        } else {
          const ins = await pool.query<{ id: string; name: string }>(
            `INSERT INTO team_collections (name, description, owner_oid, visibility, status)
             VALUES ($1, 'Created via Super Intelligence', $2, 'team', 'active')
             RETURNING id::text, name`,
            [collectionTitle, ownerOid],
          );
          collectionId = ins.rows[0].id;
          collectionTitle = ins.rows[0].name;
        }
      }
      const entityType = String(validated.entityType);
      const entityId = String(validated.entityId);
      await pool.query(
        `INSERT INTO team_collection_items (collection_id, entity_type, entity_id, title_snapshot, subtitle_snapshot, added_by_oid, note)
         VALUES ($1::uuid, $2, $3, $3, $2, $4, $5)
         ON CONFLICT (collection_id, entity_type, entity_id) DO UPDATE
           SET note = CASE WHEN EXCLUDED.note <> '' THEN EXCLUDED.note ELSE team_collection_items.note END,
               added_at = NOW()`,
        [collectionId, entityType, entityId, ownerOid, String(validated.note || "")],
      );
      await pool.query("UPDATE team_collections SET updated_at = NOW() WHERE id = $1::uuid", [collectionId]);
      return {
        summary: `Added ${entityType} (${entityId.slice(0, 24)}) to Campaign Board "${collectionTitle}".`,
        targetRoute: "/collections",
        data: { collectionId, entityType, entityId },
      };
    }

    case "save_workspace_item": {
      if (!pool) throw new Error("PostgreSQL is required to save workspace items.");
      const entityType = validated.entityType as "incident" | "blog" | "linkedin";
      const entityId = String(validated.entityId);
      const visibility = validated.visibility === "private" ? "private" : "team";
      const followUpAt = validated.followUpDays
        ? new Date(Date.now() + Number(validated.followUpDays) * 86_400_000).toISOString()
        : null;
      const notes = String(validated.notes || "");

      if (entityType === "incident") {
        await pool.query(
          `INSERT INTO saved_cyber_incidents (owner_oid, incident_id, notes, visibility, follow_up_at)
           VALUES ($1, $2, $3, $4, $5::timestamptz)
           ON CONFLICT (owner_oid, incident_id) DO UPDATE
             SET notes = CASE WHEN EXCLUDED.notes <> '' THEN EXCLUDED.notes ELSE saved_cyber_incidents.notes END,
                 visibility = EXCLUDED.visibility,
                 follow_up_at = COALESCE(EXCLUDED.follow_up_at, saved_cyber_incidents.follow_up_at)`,
          [ownerOid, entityId, notes, visibility, followUpAt],
        );
        return {
          summary: `Saved cyber incident (${visibility}${followUpAt ? `, follow-up in ${validated.followUpDays}d` : ""}).`,
          targetRoute: "/cyber-incidents",
          data: { entityType, entityId, visibility },
        };
      }
      if (entityType === "blog") {
        await pool.query(
          `INSERT INTO saved_blog_articles (owner_oid, article_id, notes, visibility, follow_up_at)
           VALUES ($1, $2, $3, $4, $5::timestamptz)
           ON CONFLICT (owner_oid, article_id) DO UPDATE
             SET notes = CASE WHEN EXCLUDED.notes <> '' THEN EXCLUDED.notes ELSE saved_blog_articles.notes END,
                 visibility = EXCLUDED.visibility,
                 follow_up_at = COALESCE(EXCLUDED.follow_up_at, saved_blog_articles.follow_up_at),
                 updated_at = NOW()`,
          [ownerOid, entityId, notes, visibility, followUpAt],
        );
        return {
          summary: `Saved blog article (${visibility}${followUpAt ? `, follow-up in ${validated.followUpDays}d` : ""}).`,
          targetRoute: "/blog-intelligence",
          data: { entityType, entityId, visibility },
        };
      }
      let resolvedPayload: Record<string, unknown> | null = null;
      const postRes = await pool.query<{ payload: unknown }>(
        `SELECT p.payload FROM social_linkedin_posts p WHERE p.post_id = $1 AND p.deleted_at IS NULL LIMIT 1`,
        [entityId],
      );
      if (postRes.rowCount) {
        resolvedPayload = (postRes.rows[0].payload ?? {}) as Record<string, unknown>;
      } else if (entityId.startsWith("corpus-")) {
        const corpusRes = await pool.query<{
          id: number | string;
          urn: string;
          raw_text: string;
          url: string | null;
          posted_at: string | Date | null;
        }>(
          `SELECT id, urn, raw_text, url, posted_at
             FROM linkedin_posts_corpus
            WHERE ('corpus-' || id::text) = $1
            LIMIT 1`,
          [entityId],
        );
        if (corpusRes.rowCount) {
          const row = corpusRes.rows[0];
          resolvedPayload = {
            id: entityId,
            urn: row.urn,
            author: "Tejas Pandit",
            authorHeadline: "MeshDefend Founder Corpus",
            text: row.raw_text,
            postUrl: row.url || "",
            postedAt: row.posted_at ? new Date(row.posted_at).toISOString() : undefined,
            source: "linkedin_posts_corpus",
          };
        }
      }
      if (!resolvedPayload) {
        throw new ApiError(404, "This LinkedIn post was not found or has been removed.");
      }
      await pool.query(
        `INSERT INTO social_linkedin_saved_posts (owner_oid, post_id, post_payload, note, visibility, follow_up_at)
         VALUES ($1, $2, $3::jsonb, $4, $5, $6::timestamptz)
         ON CONFLICT (owner_oid, post_id) DO UPDATE
           SET post_payload = EXCLUDED.post_payload,
               note = CASE WHEN EXCLUDED.note <> '' THEN EXCLUDED.note ELSE social_linkedin_saved_posts.note END,
               visibility = EXCLUDED.visibility,
               follow_up_at = COALESCE(EXCLUDED.follow_up_at, social_linkedin_saved_posts.follow_up_at),
               updated_at = NOW()`,
        [ownerOid, entityId, JSON.stringify(resolvedPayload), notes, visibility, followUpAt],
      );
      return {
        summary: `Saved LinkedIn post (${visibility}${followUpAt ? `, follow-up in ${validated.followUpDays}d` : ""}).`,
        targetRoute: "/social-intelligence",
        data: { entityType, entityId, visibility },
      };
    }
  }
}
