import { randomUUID } from "node:crypto";
import { ChatOpenAI } from "@langchain/openai";
import type { Pool } from "pg";
import type { PgBoss } from "pg-boss";
import { z } from "zod";
import {
  chatClientConfig,
  invokeWithGroqCooldown,
  modelFor,
  normalizeChatRateLimitError,
  stripReasoningBlocks,
  structuredOutputSchema,
  trimChatHistoryForBudget,
} from "../lib/llm.js";
import { saveMemory } from "../lib/skills/memory.js";
import { memoryPaths } from "../lib/skills/catalog.js";
import { ingestCompanyDocumentToKb } from "../lib/skills/ingest-document.js";
import { enqueueTejasStudioDraft } from "../workers/linkedin-ingestion-worker.js";
import { runDailyBlogSync } from "../routes/blog-intelligence.js";
import { renderManualNewsletterHtml } from "./blog-generator.js";
import type { createPeopleTrackerService } from "./people-tracker.js";
import { queryUnifiedKnowledge, getWorkspaceTelemetry, normalizeScopes, type TrustTier, type UnifiedKnowledgeHit, type WorkspaceTelemetry } from "./super-knowledge.js";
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
  | "add_writing_rule";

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
  })
  .strict();

export const SuperIntelResponseSchema = z.object({
  answer: z.string().min(1).max(16000),
  usedCitationIds: z.array(z.string().max(200)).max(12),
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
] as const;

/** Parses Groq json_object completions into validated SuperIntelResponseSchema without XGrammar 1460-char truncation. */
export function parseSuperIntelJsonResponse(rawText: string): z.infer<typeof SuperIntelResponseSchema> {
  const cleaned = stripReasoningBlocks(rawText)
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  const jsonSlice = start >= 0 && end > start ? cleaned.slice(start, end + 1) : cleaned;
  const obj = JSON.parse(jsonSlice) as Record<string, unknown>;
  const rawActions = Array.isArray(obj.proposedActions) ? obj.proposedActions : [];
  const normalizedActions = rawActions.map((entry) => {
    const item = typeof entry === "object" && entry !== null ? { ...(entry as Record<string, unknown>) } : {};
    for (const key of ACTION_NULLABLE_KEYS) {
      if (!(key in item)) item[key] = null;
    }
    return item;
  });
  return SuperIntelResponseSchema.parse({
    answer: typeof obj.answer === "string" ? obj.answer : "",
    usedCitationIds: Array.isArray(obj.usedCitationIds) ? obj.usedCitationIds : [],
    proposedActions: normalizedActions,
  });
}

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
  }
}

export type SuperMessage = {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  model?: string;
  citations?: Array<{
    entityType: string;
    entityId: string;
    trustTier: TrustTier;
    title: string;
    sourceLabel: string;
    url: string;
  }>;
  createdAt: string;
};

export function validateActionArgs(tool: SuperToolName, rawArgs: unknown): Record<string, unknown> {
  if (!rawArgs || Array.isArray(rawArgs) || typeof rawArgs !== "object") {
    throw new Error(`Invalid object arguments for tool ${tool}.`);
  }
  switch (tool) {
    case "create_blog_draft": {
      const parsed = z.object({
        title: z.string().trim().min(1).max(240),
        markdown_content: z.string().max(30000).default(""),
        reference_article_ids: z.array(z.string()).max(12).optional().default([]),
      }).parse(rawArgs);
      return parsed;
    }
    case "create_newsletter_edition": {
      const parsed = z.object({
        issue_number: z.coerce.number().int().min(1).max(10000).default(42),
        subject_line: z.string().trim().min(1).max(240),
        preview_text: z.string().max(240).optional().default(""),
        draft_ids: z.array(z.string()).max(10).optional().default([]),
        reference_article_ids: z.array(z.string()).max(12).optional().default([]),
        full_markdown: z.string().max(30000).optional().default(""),
      }).parse(rawArgs);
      return parsed;
    }
    case "queue_linkedin_post": {
      const parsed = z.object({
        prompt: z.string().trim().min(5).max(4000),
        variations: z.union([z.literal(1), z.literal(3)]).optional().default(1),
        webResearch: z.boolean().optional().default(false),
        reference_post_ids: z.array(z.string()).max(8).optional().default([]),
      }).parse(rawArgs);
      return parsed;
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
  }
}

async function buildSignalMacroDigest(pool: Pool | undefined): Promise<string> {
  if (!pool) return "";
  try {
    const res = await pool.query<{
      blog_domains: string | null;
      watchlist_keywords: string | null;
      corpus_clusters: string | null;
      corpus_total: number;
      corpus_founder: number;
    }>(`
      SELECT
        (
          SELECT string_agg(domain || ' (' || cnt || ', latest ' || latest_date || ')', '; ')
          FROM (
            SELECT
              domain,
              COUNT(*)::int AS cnt,
              to_char(MAX(published_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS latest_date
            FROM blog_articles
            WHERE published_at >= NOW() - INTERVAL '95 days'
            GROUP BY domain
            ORDER BY cnt DESC
            LIMIT 8
          ) bd
        ) AS blog_domains,
        (
          SELECT string_agg(kw || ' (' || cnt || ')', ', ')
          FROM (
            SELECT COALESCE(NULLIF(keyword, ''), 'Watchlist') AS kw, COUNT(*)::int AS cnt
            FROM social_linkedin_posts
            GROUP BY 1
            ORDER BY cnt DESC
            LIMIT 8
          ) wk
        ) AS watchlist_keywords,
        (
          SELECT string_agg(cluster || ' (' || cnt || ')', ', ')
          FROM (
            SELECT COALESCE(NULLIF(topic_cluster, ''), 'Uncategorized') AS cluster, COUNT(*)::int AS cnt
            FROM linkedin_posts_corpus
            WHERE is_relevant = TRUE
            GROUP BY 1
            ORDER BY cnt DESC
            LIMIT 8
          ) cc
        ) AS corpus_clusters,
        (SELECT COUNT(*)::int FROM linkedin_posts_corpus WHERE is_relevant = TRUE) AS corpus_total,
        (SELECT COUNT(*)::int FROM linkedin_posts_corpus WHERE is_relevant = TRUE AND is_founder = TRUE) AS corpus_founder
    `);
    const row = res.rows[0];
    if (!row) return "";
    const parts: string[] = [];
    if (row.blog_domains) parts.push(`Monitored Blog Volume by Domain (95d): ${row.blog_domains}`);
    if (row.watchlist_keywords) parts.push(`LinkedIn Watchlist Top Keywords: ${row.watchlist_keywords}`);
    if (row.corpus_clusters) {
      parts.push(
        `LinkedIn Relevant Corpus (${row.corpus_total} posts, ${row.corpus_founder} founder): ${row.corpus_clusters}`,
      );
    }
    return parts.join("\n");
  } catch {
    return "";
  }
}

export async function runSuperIntelligenceTurn(input: {
  pool: Pool | undefined;
  ownerOid: string;
  userMessage: string;
  history: SuperMessage[];
  scopes?: string[];
  pageContext?: { pathname?: string; note?: string };
}): Promise<{
  answer: string;
  model: string;
  citations: NonNullable<SuperMessage["citations"]>;
  proposedActions: Array<{ tool: SuperToolName; title: string; reason: string; args: Record<string, unknown> }>;
  telemetry: WorkspaceTelemetry;
}> {
  const model = modelFor("draft");
  const config = chatClientConfig(process.env, model);
  if (!config) {
    throw new Error("Configure GROQ_API_KEY in .env to run Super Intelligence.");
  }

  const scopes = normalizeScopes(input.scopes);

  // Run sequentially to consume max 1 pool connection at a time (Pool max: 6 safety)
  const brain = await loadBrandBrain(input.pool, SHARED_WORKSPACE_OID).catch(() => null);
  const brainCtx = await buildBudgetedBrainContext(input.pool, SHARED_WORKSPACE_OID, input.userMessage, { ragLimit: 4 }).catch(() => null);
  const telemetry = await getWorkspaceTelemetry(input.pool, input.ownerOid);
  const includeSignalDigest = scopes.some((s) => s === "blogs" || s === "linkedin" || s === "people");
  const signalDigest = includeSignalDigest ? await buildSignalMacroDigest(input.pool) : "";
  const hits: UnifiedKnowledgeHit[] = await queryUnifiedKnowledge(
    input.pool,
    input.ownerOid,
    input.userMessage,
    { scopes, limit: 10, maxSnippetChars: 170 },
  );

  const companyName = brain?.brand.companyName || "MeshDefend";
  const competitorLabels = brain?.brand.competitorDomains.slice(0, 4).join(", ") || "competitor domains";

  const contextBlock = hits.length
    ? hits
        .map(
          (h, idx) =>
            `[REF-${idx + 1} | id=${h.entityId} | type=${h.entityType} | trust=${h.trustTier} | source=${h.sourceLabel}${
              h.publishedAt ? ` | date=${h.publishedAt.slice(0, 10)}` : ""
            }${h.url ? ` | url=${h.url}` : ""}]\nTitle: ${h.title.slice(0, 90)}\nExcerpt: ${h.snippet.slice(0, 170)}`,
        )
        .join("\n")
        .slice(0, 2_600)
    : "No indexed items matched this query yet.";

  const trimmedHistory = trimChatHistoryForBudget(
    input.history.filter((m) => m.role === "user" || m.role === "assistant") as Array<{
      role: "user" | "assistant";
      content: string;
    }>,
    { maxHistoryChars: 1_800, latestCap: 1_000 },
  );
  const historyChars = trimmedHistory.reduce((sum, [, txt]) => sum + txt.length, 0);
  const safeUserMessage = input.userMessage.slice(0, 1_800);
  const maxSystemChars = Math.max(3_600, 8_800 - historyChars - safeUserMessage.length);

  const compactBrain = brainCtx ? brainCtx.combinedPrompt.slice(0, 1_100) : "";
  const compactDigest = signalDigest ? signalDigest.slice(0, 650) : "";

  const baseInstructions = `You are **${companyName} Super Intelligence** across Blogs, Created Blogs, Newsletters, LinkedIn Feed, People Tracker, LinkedIn Studio & Writing Knowledge Brain.

${compactBrain ? `${compactBrain}\n\n` : ""}TRUST & GROUNDING:
1. Separate competitor/external claims (${competitorLabels}) from ${companyName}: verified_internal (company truth), author_work (created blogs/drafts), external_blog (competitor articles), external_social (LinkedIn). Cite matching ids in usedCitationIds.
2. ALL Crawled Articles & LinkedIn/People records below are ALREADY searchable (bookmarks=0 never means unindexed). Never invent URLs or stats.
3. ACTIONS: Populate proposedActions ONLY when user asks to create/draft/compile/sync/track/save knowledge/add rules (set unused nullable fields to null; Q&A returns []). Actions require user approval before executing.
4. STYLE: Write crisp, scannable Markdown with clean "### Heading" sections and "- **Label:** insight" bullets. Open directly with key substance (never "Based on retrieved knowledge"). NEVER write "(Reference N)" or "[REF-N]" inline — name people/sources naturally and put matching ids in usedCitationIds.
Tools: upsert_knowledge_doc (draftTitle, docCategory, docTrustTier, docInjectMode, markdownBody) | add_writing_rule (ruleType, rulePhrase, ruleReplacement) | create_blog_draft (draftTitle, markdownBody, referenceIds) | create_newsletter_edition (issueNumber, subjectLine, previewText, referenceIds, markdownBody) | queue_linkedin_post (promptText, variationsCount 1|3, webResearch, referenceIds) | sync_blog_sources (fullWindow) | retry_people_tracker | add_people_tracker_target (profileUrl) | save_founder_memory (memoryPath, memoryAddition).

=== TELEMETRY ===
Blog Sources: ${telemetry.crawledBlogSources} | Crawled Articles: ${telemetry.crawledBlogArticles} (Saved: ${telemetry.savedBlogArticles}) | Created Blogs: ${telemetry.createdBlogDrafts} | Newsletters: ${telemetry.createdNewsletters} | Approved LI Drafts: ${telemetry.linkedinDraftsApproved}
LinkedIn Feed: ${telemetry.linkedinFeedPosts} (Saved: ${telemetry.linkedinSavedPosts}) | People Tracker: ${telemetry.peopleTargets} profiles/${telemetry.peoplePosts} posts | Knowledge Chunks: ${telemetry.founderKnowledgeChunks}
${compactDigest ? `${compactDigest}\n` : ""}${input.pageContext?.pathname ? `Page: ${input.pageContext.pathname}\n` : ""}
=== RETRIEVED CROSS-DOMAIN KNOWLEDGE ===
${contextBlock}`;

  const isGroq = config.baseURL.includes("api.groq.com");
  const jsonModeHint = isGroq
    ? `\n\nOUTPUT VALID JSON ONLY: {"answer":"concise structured markdown <= 360 words so JSON closes cleanly","usedCitationIds":[...],"proposedActions":[...]}.`
    : "";

  const systemBudgetForBase = Math.max(2_200, maxSystemChars - jsonModeHint.length);
  const finalSystemPrompt = `${baseInstructions.slice(0, systemBudgetForBase)}${jsonModeHint}`;

  const client = new ChatOpenAI({
    model,
    temperature: 0.2,
    maxTokens: isGroq ? 900 : 2500,
    apiKey: config.apiKey,
    configuration: { baseURL: config.baseURL },
    ...(isGroq ? { modelKwargs: { response_format: { type: "json_object" } } } : {}),
    timeout: 45_000,
    maxRetries: 1,
  });

  const messages: Array<["system" | "human" | "assistant", string]> = [
    ["system", finalSystemPrompt],
    ...trimmedHistory,
    ["human", safeUserMessage],
  ];

  const extractContentText = (msg: { content: unknown }): string =>
    typeof msg.content === "string"
      ? msg.content
      : Array.isArray(msg.content)
        ? msg.content.map((p: any) => (typeof p?.text === "string" ? p.text : "")).join("")
        : String(msg.content ?? "");

  let parsed: z.infer<typeof SuperIntelResponseSchema>;
  try {
    if (isGroq) {
      // Groq's strict json_schema truncates ~1,460 chars; json_object can occasionally throw 400 json_validate_failed under tight OTPM.
      try {
        const rawMsg = await invokeWithGroqCooldown(() => client.invoke(messages));
        parsed = parseSuperIntelJsonResponse(extractContentText(rawMsg));
      } catch (jsonModeErr) {
        const errMsg = jsonModeErr instanceof Error ? jsonModeErr.message : String(jsonModeErr ?? "");
        if (!/Failed to generate JSON|json_validate_failed|400|JSON/i.test(errMsg)) {
          throw jsonModeErr;
        }
        const plainClient = new ChatOpenAI({
          model,
          temperature: 0.2,
          maxTokens: 900,
          apiKey: config.apiKey,
          configuration: { baseURL: config.baseURL },
          timeout: 45_000,
          maxRetries: 1,
        });
        const plainMsg = await invokeWithGroqCooldown(() => plainClient.invoke(messages));
        const rawPlain = extractContentText(plainMsg);
        try {
          parsed = parseSuperIntelJsonResponse(rawPlain);
        } catch {
          const cleanedText = stripReasoningBlocks(rawPlain).trim();
          if (!cleanedText) throw jsonModeErr;
          parsed = {
            answer: cleanedText.slice(0, 15_900),
            usedCitationIds: [],
            proposedActions: [],
          };
        }
      }
    } else {
      const structuredClient = client.withStructuredOutput(
        structuredOutputSchema(SuperIntelResponseSchema),
        { name: "super_intelligence_response", method: "jsonSchema", strict: true, includeRaw: true },
      );
      const response = await structuredClient.invoke(messages);
      parsed = SuperIntelResponseSchema.parse(response.parsed);
    }
  } catch (err) {
    throw normalizeChatRateLimitError(err);
  }

  // Bind citations only to real hits actually retrieved in this pass
  const hitById = new Map(hits.map((h) => [h.entityId, h]));
  const citations: NonNullable<SuperMessage["citations"]> = [];
  const seen = new Set<string>();
  for (const cid of parsed.usedCitationIds) {
    const match = hitById.get(cid);
    if (match && !seen.has(match.entityId)) {
      seen.add(match.entityId);
      citations.push({
        entityType: match.entityType,
        entityId: match.entityId,
        trustTier: match.trustTier,
        title: match.title,
        sourceLabel: match.sourceLabel,
        url: match.url,
      });
    }
  }
  if (citations.length === 0 && hits.length > 0) {
    for (const h of hits.slice(0, 4)) {
      citations.push({
        entityType: h.entityType,
        entityId: h.entityId,
        trustTier: h.trustTier,
        title: h.title,
        sourceLabel: h.sourceLabel,
        url: h.url,
      });
    }
  }

  const proposedActions: Array<{ tool: SuperToolName; title: string; reason: string; args: Record<string, unknown> }> = [];
  for (const act of parsed.proposedActions) {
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
      console.warn(`[SuperIntelligence] Skipped invalid proposed action (${act.tool}):`, err instanceof Error ? err.message : err);
    }
  }

  return {
    answer: stripReasoningBlocks(parsed.answer) || parsed.answer,
    model,
    citations,
    proposedActions,
    telemetry,
  };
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
          `INSERT INTO blog_drafts (id, author_oid, title, user_prompt, reference_article_ids, markdown_content, version, created_at, updated_at)
           VALUES ($1, $2, $3, 'Created by Super Intelligence command', $4, $5, 1, $6, $6)`,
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
            WHERE id = ANY($1) AND author_oid = $2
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
          `INSERT INTO blog_newsletters (id, author_oid, issue_number, subject_line, preview_text, full_markdown, rendered_html, reference_article_ids)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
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
          "SELECT post_id FROM social_linkedin_saved_posts WHERE owner_oid = $1 AND post_id = ANY($2::text[])",
          [ownerOid, rawRefIds],
        );
        validSavedIds = check.rows.map((r) => r.post_id);
      }
      const res = await enqueueTejasStudioDraft(boss, pool, ownerOid, {
        selectedSavedPostIds: validSavedIds,
        userPrompt: String(validated.prompt),
        editorialOptions: {
          variations: 1,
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
  }
}
