import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import type { IncomingMessage, ServerResponse } from "node:http";
import { normalizeScopes, allKnowledgeDomains } from "./super-knowledge.js";
import { buildRawArgsFromProposal, executeSuperAction, validateActionArgs } from "./super-intelligence.js";
import { stripReasoningBlocks } from "../lib/llm.js";
import {
  chunkDocumentText,
  compactLongTextForPrompt,
  extractDocumentText,
} from "../lib/skills/ingest-document.js";
import { handleSuperIntelligence } from "../routes/super-intelligence.js";

function mockRequest(method: string, url: string, body?: unknown): IncomingMessage {
  const payload = body !== undefined ? JSON.stringify(body) : "";
  const stream = Readable.from(payload ? [payload] : []);
  return Object.assign(stream, {
    method,
    url,
    headers: { "content-type": "application/json" },
  }) as unknown as IncomingMessage;
}

function mockResponse() {
  let body = "";
  const headers: Record<string, string> = {};
  const res: any = {
    statusCode: 200,
    writeHead(status: number, hdrs?: Record<string, string>) {
      res.statusCode = status;
      if (hdrs) Object.assign(headers, hdrs);
    },
    setHeader(k: string, v: string) {
      headers[k.toLowerCase()] = String(v);
    },
    end(chunk?: string) {
      if (chunk) body += chunk;
    },
    get body() {
      return body;
    },
  };
  return res as ServerResponse & { body: string };
}

test("Super Knowledge normalizes domain scopes safely", () => {
  assert.deepEqual(normalizeScopes(undefined), allKnowledgeDomains);
  assert.deepEqual(normalizeScopes(["all"]), allKnowledgeDomains);
  assert.deepEqual(normalizeScopes(["blogs", "created_blogs", "invalid_scope"]), ["blogs", "created_blogs"]);
  assert.deepEqual(normalizeScopes(["unknown_only"]), allKnowledgeDomains);
});

test("Super Intelligence validates allowed tool payloads strictly", () => {
  const blogArgs = validateActionArgs("create_blog_draft", {
    title: "Cleanroom AD Validation",
    markdown_content: "## Key Gates",
  });
  assert.equal(blogArgs.title, "Cleanroom AD Validation");

  assert.throws(() => validateActionArgs("create_blog_draft", { title: "" }));
  assert.throws(() => validateActionArgs("add_people_tracker_target", { profileUrl: "short" }));
  assert.throws(() =>
    validateActionArgs("save_founder_memory", {
      path: "references/unauthorized.md",
      addition: "Something",
    }),
  );

  const memArgs = validateActionArgs("save_founder_memory", {
    path: "references/story-bank.md",
    addition: "Tested isolated AD forest recovery in 14 minutes.",
  });
  assert.equal(memArgs.path, "references/story-bank.md");
});

test("Super Intelligence API sessions lifecycle and validation", async () => {
  const createReq = mockRequest("POST", "/api/super-intelligence/sessions", {
    title: "Q4 Intel Briefing",
    scopes: ["blogs", "linkedin"],
  });
  const createRes = mockResponse();
  await handleSuperIntelligence({
    request: createReq,
    response: createRes,
    url: new URL("http://127.0.0.1:4100/api/super-intelligence/sessions"),
    ownerOid: "owner-1",
    pool: undefined,
    boss: undefined,
  });
  assert.equal(createRes.statusCode, 201);
  const createdSession = JSON.parse(createRes.body).session;
  assert.equal(createdSession.title, "Q4 Intel Briefing");

  // List sessions isolated by ownerOid
  const listOtherRes = mockResponse();
  await handleSuperIntelligence({
    request: mockRequest("GET", "/api/super-intelligence/sessions"),
    response: listOtherRes,
    url: new URL("http://127.0.0.1:4100/api/super-intelligence/sessions"),
    ownerOid: "other-user",
    pool: undefined,
    boss: undefined,
  });
  assert.equal(JSON.parse(listOtherRes.body).sessions.length, 0);

  // Empty message must fail with 400
  await assert.rejects(
    () =>
      handleSuperIntelligence({
        request: mockRequest("POST", `/api/super-intelligence/sessions/${createdSession.id}/messages`, { text: "   " }),
        response: mockResponse(),
        url: new URL(`http://127.0.0.1:4100/api/super-intelligence/sessions/${createdSession.id}/messages`),
        ownerOid: "owner-1",
        pool: undefined,
        boss: undefined,
      }),
    (err: any) => err?.status === 400,
  );

  // Search endpoint without pool returns clean empty hits array
  const searchRes = mockResponse();
  await handleSuperIntelligence({
    request: mockRequest("GET", "/api/super-intelligence/search?q=cleanroom"),
    response: searchRes,
    url: new URL("http://127.0.0.1:4100/api/super-intelligence/search?q=cleanroom"),
    ownerOid: "owner-1",
    pool: undefined,
    boss: undefined,
  });
  assert.equal(searchRes.statusCode, 200);
  assert.deepEqual(JSON.parse(searchRes.body).hits, []);

  // Delete session cleanly
  const delRes = mockResponse();
  await handleSuperIntelligence({
    request: mockRequest("DELETE", `/api/super-intelligence/sessions/${createdSession.id}`),
    response: delRes,
    url: new URL(`http://127.0.0.1:4100/api/super-intelligence/sessions/${createdSession.id}`),
    ownerOid: "owner-1",
    pool: undefined,
    boss: undefined,
  });
  assert.equal(delRes.statusCode, 200);
});

test("Super Intelligence strips reasoning blocks and maps flat proposals cleanly", () => {
  assert.equal(
    stripReasoningBlocks("<think>internal chain of thought</think>\n\nVerified answer."),
    "Verified answer.",
  );

  const rawDraft = buildRawArgsFromProposal({
    tool: "create_blog_draft",
    title: "Draft Cleanroom Post",
    reason: "User requested draft creation.",
    draftTitle: "Cleanroom Verification Gates",
    markdownBody: "## Overview\n\nStage backups in an isolated cleanroom.",
    subjectLine: null,
    previewText: null,
    issueNumber: null,
    referenceIds: ["art-1"],
    promptText: null,
    variationsCount: null,
    webResearch: null,
    fullWindow: null,
    profileUrl: null,
    memoryPath: null,
    memoryAddition: null,
    docCategory: null,
    docTrustTier: null,
    docInjectMode: null,
    ruleType: null,
    rulePhrase: null,
    ruleReplacement: null,
  });
  const validatedDraft = validateActionArgs("create_blog_draft", rawDraft);
  assert.equal(validatedDraft.title, "Cleanroom Verification Gates");
  assert.deepEqual(validatedDraft.reference_article_ids, ["art-1"]);

  const rawMem = buildRawArgsFromProposal({
    tool: "save_founder_memory",
    title: "Save Story",
    reason: "Record AD recovery metric",
    draftTitle: null,
    markdownBody: null,
    subjectLine: null,
    previewText: null,
    issueNumber: null,
    referenceIds: null,
    promptText: null,
    variationsCount: null,
    webResearch: null,
    fullWindow: null,
    profileUrl: null,
    memoryPath: "references/story-bank.md",
    memoryAddition: "Verified isolated forest restore drill completed in 14m.",
    docCategory: null,
    docTrustTier: null,
    docInjectMode: null,
    ruleType: null,
    rulePhrase: null,
    ruleReplacement: null,
  });
  const validatedMem = validateActionArgs("save_founder_memory", rawMem);
  assert.equal(validatedMem.path, "references/story-bank.md");

  const rawDoc = buildRawArgsFromProposal({
    tool: "upsert_knowledge_doc",
    title: "Save Customer Case Study",
    reason: "Store enterprise cleanroom study",
    draftTitle: "FinServ Cleanroom Case Study",
    markdownBody: "## Outcome\nZero re-infection during domain controller recovery.",
    subjectLine: null,
    previewText: null,
    issueNumber: null,
    referenceIds: null,
    promptText: null,
    variationsCount: null,
    webResearch: null,
    fullWindow: null,
    profileUrl: null,
    memoryPath: null,
    memoryAddition: null,
    docCategory: "case_study",
    docTrustTier: "verified_internal",
    docInjectMode: "rag_search",
    ruleType: null,
    rulePhrase: null,
    ruleReplacement: null,
  });
  const validatedDoc = validateActionArgs("upsert_knowledge_doc", rawDoc);
  assert.equal(validatedDoc.category, "case_study");

  const rawRule = buildRawArgsFromProposal({
    tool: "add_writing_rule",
    title: "Ban Corporate Cliché",
    reason: "Avoid generic word",
    draftTitle: null,
    markdownBody: null,
    subjectLine: null,
    previewText: null,
    issueNumber: null,
    referenceIds: null,
    promptText: null,
    variationsCount: null,
    webResearch: null,
    fullWindow: null,
    profileUrl: null,
    memoryPath: null,
    memoryAddition: null,
    docCategory: null,
    docTrustTier: null,
    docInjectMode: null,
    ruleType: "preferred_term",
    rulePhrase: "leverage",
    ruleReplacement: "use",
  });
  const validatedRule = validateActionArgs("add_writing_rule", rawRule);
  assert.equal(validatedRule.useInstead, "use");
});

test("Super Intelligence executes draft and newsletter creation preserving titles and deep links", async () => {
  const execBlog = await executeSuperAction({
    pool: undefined,
    boss: undefined,
    ownerOid: "owner-1",
    tool: "create_blog_draft",
    args: {
      title: "Cleanroom Staging Gate",
      markdown_content: "## Architecture\n\nVerify AD snapshots.",
      reference_article_ids: ["art-1"],
    },
  });
  assert.ok(execBlog.targetRoute.startsWith("/blog-intelligence/create-blog?draft="));
  assert.ok(execBlog.summary.includes("Cleanroom Staging Gate"));

  const execNl = await executeSuperAction({
    pool: undefined,
    boss: undefined,
    ownerOid: "owner-1",
    tool: "create_newsletter_edition",
    args: {
      issue_number: 99,
      subject_line: "WTR #99: Verified Restores",
      preview_text: "Executive brief",
      draft_ids: [],
      reference_article_ids: [],
      full_markdown: "# WTR #99\n\nSummary body.",
    },
  });
  assert.ok(execNl.targetRoute.startsWith("/blog-intelligence/create-newsletter?edition="));
});

test("Document parser extracts text/HTML cleanly, chunks large text without truncation, and compacts prompts", () => {
  const mdDoc = extractDocumentText({
    name: "meshdefend-overview.md",
    contentBase64: Buffer.from("# MeshDefend Platform\n\nCleanroom recovery validation for Active Directory.", "utf8").toString("base64"),
  });
  assert.equal(mdDoc.format, "md");
  assert.ok(mdDoc.text.includes("Cleanroom recovery validation"));

  const htmlDoc = extractDocumentText({
    name: "brief.html",
    contentBase64: Buffer.from("<html><body><h1>Title</h1><script>evil()</script><p>Verified &amp; safe.</p></body></html>", "utf8").toString("base64"),
  });
  assert.ok(htmlDoc.text.includes("Verified & safe."));
  assert.ok(!htmlDoc.text.includes("evil()"));

  assert.throws(() =>
    extractDocumentText({
      name: "binary.png",
      contentBase64: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]).toString("base64"),
    }),
  );

  const big = Array.from({ length: 12 }, (_, i) => `Paragraph ${i + 1}: ` + "A".repeat(400)).join("\n\n");
  const chunks = chunkDocumentText(big, 1200);
  assert.ok(chunks.length >= 4);
  assert.ok(chunks.every((c) => c.length <= 1200));

  const compact = compactLongTextForPrompt(big, 1500);
  assert.ok(compact.length <= 1600);
  assert.ok(compact.includes("Paragraph 1:"));
  assert.ok(compact.includes("Paragraph 12:"));
});

test("Super Knowledge federated query balances unsaved competitor blogs and LinkedIn signals without starvation", async () => {
  const { queryUnifiedKnowledge } = await import("./super-knowledge.js");
  let capturedSql = "";
  let capturedParams: unknown[] = [];
  const fakePool = {
    query: async (sql: string, params: unknown[]) => {
      capturedSql = sql;
      capturedParams = params;
      return {
        rows: [
          {
            entity_type: "blogs",
            entity_id: "art-1",
            trust_tier: "external_blog",
            title: "AI Recovery Is the New Cyber Resilience Gap",
            source_label: "commvault.com",
            url: "https://commvault.com/blogs/ai-recovery",
            snippet: "Competitor perspective on AI recovery readiness.",
            published_at: "2026-11-24T14:00:52Z",
            score: 0.06,
          },
          {
            entity_type: "linkedin",
            entity_id: "corpus-1",
            trust_tier: "external_social",
            title: "Resilience has become our core focus",
            source_label: "Tejas Pandit (Founder Signal · Business Resilience)",
            url: "https://linkedin.com/posts/1",
            snippet: "Business resilience across vendors and clouds.",
            published_at: "2026-10-02T17:28:25Z",
            score: 0.085,
          },
        ],
      };
    },
  };

  const hits = await queryUnifiedKnowledge(
    fakePool as never,
    "owner-1",
    "Summarize the biggest themes across recent monitored competitor blogs vs our LinkedIn signals.",
    { limit: 16, maxSnippetChars: 320 },
  );

  assert.equal(hits.length, 2);
  assert.equal(hits[0]?.entityType, "blogs");
  assert.equal(hits[1]?.entityType, "linkedin");
  assert.equal(capturedParams[3], 320);
  assert.equal(capturedParams[4], 16);
  assert.ok(capturedSql.includes("FROM blog_articles ba"), "queries all recent blog_articles");
  assert.ok(!capturedSql.includes("WHERE ba.is_saved = TRUE"), "does not restrict blogs to saved bookmarks");
  assert.ok(capturedSql.includes("FROM linkedin_posts_corpus lpc"), "includes relevant LinkedIn corpus posts");
  assert.ok(capturedSql.includes("priority_tier") && capturedSql.includes("domain_rank"), "uses balanced per-domain quota ranking");

  const emptyHits = await queryUnifiedKnowledge(fakePool as never, "owner-1", "");
  assert.ok(Array.isArray(emptyHits));
  assert.ok(capturedSql.includes("$6::text"), "always binds $6::text even for empty queries so pg never throws 42P18");
});

test("Super Intelligence JSON mode parser handles long answers and omits unused nullable fields cleanly", async () => {
  const { parseSuperIntelJsonResponse } = await import("./super-intelligence.js");
  const longAnswer = "Theme 1: Resilience.\n\n" + "Complete detailed comparative analysis across Commvault, Rubrik, Veeam and LinkedIn signals. ".repeat(35);
  const parsed = parseSuperIntelJsonResponse(
    `<think>plan</think>\n\`\`\`json\n${JSON.stringify({
      answer: longAnswer,
      usedCitationIds: ["art-1", "corpus-2"],
      proposedActions: [
        {
          tool: "sync_blog_sources",
          title: "Sync competitor blogs",
          reason: "User asked to refresh",
          fullWindow: true,
        },
      ],
    })}\n\`\`\``,
  );

  assert.ok(parsed.answer.length > 2500, "does not truncate answers beyond 1460 characters");
  assert.deepEqual(parsed.usedCitationIds, ["art-1", "corpus-2"]);
  assert.equal(parsed.proposedActions[0]?.tool, "sync_blog_sources");
  assert.equal(parsed.proposedActions[0]?.draftTitle, null);
});

test("Intent planner, BM25 reranker, and streaming <think> filter work accurately", async () => {
  const { parseRetrievalIntent, rerankKnowledgeHits } = await import("./super-knowledge.js");
  const { stripThinkingStreamChunk } = await import("../lib/llm.js");

  const plan = parseRetrievalIntent("Draft a post on last 7 days critical saved ransomware breaches and claim outreach for Foxxcon", allKnowledgeDomains);
  assert.equal(plan.dateWindowDays, 7);
  assert.equal(plan.savedOnly, true);
  assert.equal(plan.severityFocus, "critical");
  assert.equal(plan.writeIntent, true);

  const reranked = rerankKnowledgeHits(
    "Foxxcon cleanroom recovery",
    [
      {
        entityType: "blogs",
        entityId: "b1",
        trustTier: "external_blog",
        title: "Generic backup note",
        sourceLabel: "rubrik.com",
        url: "https://rubrik.com/1",
        snippet: "Backup trends for cloud workloads.",
        publishedAt: null,
        score: 0.4,
      },
      {
        entityType: "founder_truth",
        entityId: "k1",
        trustTier: "verified_internal",
        title: "Foxxcon Cleanroom Recovery Brief",
        sourceLabel: "MeshDefend Docs",
        url: "",
        snippet: "Foxxcon cleanroom recovery validates domain controllers before restore.",
        publishedAt: null,
        score: 0.35,
      },
    ],
    "Foxxcon cleanroom",
    5,
  );
  assert.equal(reranked[0]?.entityId, "k1");

  const state = { inThink: false, carry: "" };
  const chunks = ["Hello ", "<thi", "nk>secret internal", " thought</thi", "nk>World!"];
  const visible = chunks.map((c) => stripThinkingStreamChunk(c, state, false)).join("") + stripThinkingStreamChunk("", state, true);
  assert.equal(visible, "Hello World!");
});

test("New GTM tools validate arguments and enforce role boundaries cleanly", async () => {
  const { isAdminApproverOnlyTool } = await import("./super-intelligence.js");
  assert.equal(isAdminApproverOnlyTool("upsert_knowledge_doc"), true);
  assert.equal(isAdminApproverOnlyTool("add_writing_rule"), true);
  assert.equal(isAdminApproverOnlyTool("claim_outreach_lock"), false);
  assert.equal(isAdminApproverOnlyTool("add_to_collection"), false);

  const claimArgs = validateActionArgs("claim_outreach_lock", {
    company: "Foxxcon",
    status: "claimed",
    cooldownDays: 14,
    note: "Starting outreach",
  });
  assert.equal(claimArgs.company, "Foxxcon");

  const saveArgs = validateActionArgs("save_workspace_item", {
    entityType: "incident",
    entityId: "inc-123",
    visibility: "team",
    followUpDays: 3,
  });
  assert.equal(saveArgs.followUpDays, 3);

  assert.throws(() =>
    validateActionArgs("add_to_collection", {
      entityType: "incident",
      entityId: "inc-1",
    }),
  );
});

test("Team-shared Super Intelligence session allows teammate access and owner PATCH updates", async () => {
  const createRes = mockResponse();
  await handleSuperIntelligence({
    request: mockRequest("POST", "/api/super-intelligence/sessions", {
      title: "Team Threat Brief",
      visibility: "team",
      scopes: ["incidents", "founder_truth"],
    }),
    response: createRes,
    url: new URL("http://127.0.0.1:4100/api/super-intelligence/sessions"),
    ownerOid: "alice",
    pool: undefined,
    boss: undefined,
  });
  const created = JSON.parse(createRes.body).session;
  assert.equal(created.visibility, "team");

  const bobListRes = mockResponse();
  await handleSuperIntelligence({
    request: mockRequest("GET", "/api/super-intelligence/sessions"),
    response: bobListRes,
    url: new URL("http://127.0.0.1:4100/api/super-intelligence/sessions"),
    ownerOid: "bob",
    pool: undefined,
    boss: undefined,
  });
  const bobIds = JSON.parse(bobListRes.body).sessions.map((s: any) => s.id);
  assert.ok(bobIds.includes(created.id), "team session is visible to teammates");

  const patchRes = mockResponse();
  await handleSuperIntelligence({
    request: mockRequest("PATCH", `/api/super-intelligence/sessions/${created.id}`, {
      title: "Updated Brief Title",
    }),
    response: patchRes,
    url: new URL(`http://127.0.0.1:4100/api/super-intelligence/sessions/${created.id}`),
    ownerOid: "alice",
    pool: undefined,
    boss: undefined,
  });
  assert.equal(JSON.parse(patchRes.body).session.title, "Updated Brief Title");
});

test("executeSuperAction claim_outreach_lock enforces 409 teammate lock and immediate cooldown on closed/won", async () => {
  // 1. Conflict with another owner whose cooldown is active -> ApiError(409)
  const conflictPool = {
    query: async (sql: string) => {
      if (sql.includes("account_outreach_locks")) {
        return {
          rows: [
            {
              id: "lock-1",
              normalized_company: "acme corp",
              company_display: "Acme Corp",
              claimed_by_oid: "teammate-oid",
              claimed_by_name: "Teammate",
              claim_status: "contacted",
              cooldown_until: new Date(Date.now() + 7 * 86400_000).toISOString(),
            },
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    },
  };
  await assert.rejects(
    () =>
      executeSuperAction({
        pool: conflictPool as any,
        boss: undefined,
        ownerOid: "alice",
        tool: "claim_outreach_lock",
        args: { company: "Acme Corp", status: "claimed", cooldownDays: 14 },
      }),
    (err: any) => err?.status === 409,
  );

  // 2. Setting status='closed' clears/releases active future cooldown immediately using now()
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const closePool = {
    query: async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (sql.includes("FROM account_outreach_locks")) {
        return {
          rows: [
            {
              id: "lock-1",
              normalized_company: "acme corp",
              company_display: "Acme Corp",
              claimed_by_oid: "alice",
              claimed_by_name: "Alice",
              claim_status: "claimed",
              cooldown_until: new Date(Date.now() + 7 * 86400_000).toISOString(),
            },
          ],
          rowCount: 1,
        };
      }
      return {
        rows: [{ id: "lock-1", company_display: "Acme Corp", claim_status: "closed", cooldown_until: new Date().toISOString() }],
        rowCount: 1,
      };
    },
  };
  const closedRes = await executeSuperAction({
    pool: closePool as any,
    boss: undefined,
    ownerOid: "alice",
    tool: "claim_outreach_lock",
    args: { company: "Acme Corp", status: "closed", cooldownDays: 14 },
  });
  assert.ok(closedRes.summary.includes("Acme Corp"));
  const upsertQ = queries.find((q) => q.sql.includes("INSERT INTO account_outreach_locks"));
  assert.ok(upsertQ);
  assert.ok(upsertQ.sql.includes("closed") && upsertQ.sql.includes("won") && upsertQ.sql.includes("now()"));
});

test("executeSuperAction save_workspace_item linkedin reads p.payload and throws 404 when missing", async () => {
  const missingPool = { query: async () => ({ rows: [], rowCount: 0 }) };
  await assert.rejects(
    () =>
      executeSuperAction({
        pool: missingPool as any,
        boss: undefined,
        ownerOid: "alice",
        tool: "save_workspace_item",
        args: { entityType: "linkedin", entityId: "urn:li:missing" },
      }),
    (err: any) => err?.status === 404,
  );

  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const okPool = {
    query: async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (sql.toLowerCase().includes("social_linkedin_posts")) {
        return {
          rows: [
            {
              post_id: "urn:li:post:123",
              payload: {
                id: "urn:li:post:123",
                text: "Cleanroom recovery walkthrough",
                author: { name: "Jane CISO" },
              },
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.toLowerCase().includes("social_linkedin_saved_posts")) {
        return { rows: [{ post_id: "urn:li:post:123" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
  };
  const saved = await executeSuperAction({
    pool: okPool as any,
    boss: undefined,
    ownerOid: "alice",
    tool: "save_workspace_item",
    args: { entityType: "linkedin", entityId: "urn:li:post:123", visibility: "team", notes: "Good hook" },
  });
  assert.ok(saved.targetRoute.includes("/social-intelligence"));
  const selectPostQ = queries.find((q) => q.sql.toLowerCase().includes("social_linkedin_posts"));
  assert.ok(selectPostQ);
  assert.ok(selectPostQ.sql.includes("p.payload"));
  assert.ok(selectPostQ.sql.includes("deleted_at IS NULL"));
  assert.ok(!selectPostQ.sql.includes("to_jsonb(p.*)"));
  const insertSavedQ = queries.find((q) => q.sql.includes("INSERT INTO social_linkedin_saved_posts"));
  assert.ok(insertSavedQ);
});

test("Super Intelligence validates nullable source metadata, enforces collection visibility 404, and saves corpus posts", async () => {
  const lockArgs = validateActionArgs("claim_outreach_lock", {
    company: "Acme Corp",
    sourceEntityType: null,
    sourceEntityId: null,
  });
  assert.equal(lockArgs.sourceEntityType, undefined);
  assert.equal(lockArgs.sourceEntityId, undefined);

  let attemptedItemInsert = false;
  const privateColPool = {
    query: async (sql: string) => {
      if (sql.includes("INSERT INTO team_collection_items")) attemptedItemInsert = true;
      return { rows: [], rowCount: 0 };
    },
  };
  await assert.rejects(
    () =>
      executeSuperAction({
        pool: privateColPool as any,
        boss: undefined,
        ownerOid: "bob",
        tool: "add_to_collection",
        args: {
          collectionId: "11111111-1111-4111-8111-111111111111",
          entityType: "incident",
          entityId: "inc-1",
        },
      }),
    (err: any) => err?.status === 404,
  );
  assert.equal(attemptedItemInsert, false);

  const savedParams: unknown[][] = [];
  const corpusPool = {
    query: async (sql: string, params: unknown[] = []) => {
      if (sql.includes("FROM social_linkedin_posts")) return { rows: [], rowCount: 0 };
      if (sql.includes("FROM linkedin_posts_corpus")) {
        return {
          rows: [{
            id: 42,
            urn: "urn:li:activity:corpus42",
            raw_text: "Founder resilience insight",
            url: "https://www.linkedin.com/posts/tejas-42",
            posted_at: "2026-11-28T10:00:00Z",
          }],
          rowCount: 1,
        };
      }
      if (sql.includes("INSERT INTO social_linkedin_saved_posts")) {
        savedParams.push(params);
        return { rows: [{ post_id: params[1] }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
  };
  const saved = await executeSuperAction({
    pool: corpusPool as any,
    boss: undefined,
    ownerOid: "alice",
    tool: "save_workspace_item",
    args: { entityType: "linkedin", entityId: "corpus-42", visibility: "team" },
  });
  assert.equal(saved.targetRoute, "/social-intelligence");
  assert.equal(savedParams.length, 1);
  assert.equal(savedParams[0][1], "corpus-42");
  assert.match(String(savedParams[0][2]), /Founder resilience insight/);

  const colRaw = buildRawArgsFromProposal({
    tool: "add_to_collection",
    title: "Add incident",
    reason: "High urgency",
    draftTitle: null,
    markdownBody: null,
    subjectLine: null,
    previewText: null,
    issueNumber: null,
    referenceIds: null,
    promptText: null,
    variationsCount: null,
    webResearch: null,
    fullWindow: null,
    profileUrl: null,
    memoryPath: null,
    memoryAddition: null,
    docCategory: null,
    docTrustTier: null,
    docInjectMode: null,
    ruleType: null,
    rulePhrase: null,
    ruleReplacement: null,
    entityType: "incidents",
    entityId: "inc-99",
    collectionName: "Q4 Targets",
  });
  assert.equal(validateActionArgs("add_to_collection", colRaw).entityType, "incident");
});

test("Super Intelligence claim_outreach_lock uses single pooled tx client (BEGIN / FOR UPDATE / ROLLBACK or COMMIT) and releases", async () => {
  const clientSqls: string[] = [];
  let released = 0;
  let hasConflict = true;

  const mockPool = {
    query: async () => ({ rows: [], rowCount: 0 }),
    connect: async () => ({
      query: async (sql: string) => {
        clientSqls.push(sql.trim());
        if (sql.includes("FROM account_outreach_locks") && sql.includes("FOR UPDATE")) {
          return hasConflict
            ? {
                rows: [
                  {
                    claimed_by_oid: "rep-other",
                    claimed_by_name: "Other Rep",
                    claim_status: "claimed",
                    cooldown_until: "2027-01-01T00:00:00.000Z",
                  },
                ],
                rowCount: 1,
              }
            : { rows: [], rowCount: 0 };
        }
        if (sql.includes("INSERT INTO account_outreach_locks")) {
          return { rows: [{ id: "lock-si-1", cooldown_until: "2027-01-01T00:00:00.000Z" }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      },
      release: () => {
        released += 1;
      },
    }),
  };

  await assert.rejects(
    () =>
      executeSuperAction({
        pool: mockPool as any,
        boss: undefined,
        ownerOid: "rep-1",
        tool: "claim_outreach_lock",
        args: { company: "Global Acme Corp", cooldownDays: 14, status: "claimed", note: "Claim" },
      }),
    (err: any) => err?.status === 409,
  );
  assert.equal(released, 1);
  assert.ok(clientSqls.includes("BEGIN"));
  assert.ok(clientSqls.some((s) => s.includes("FOR UPDATE OF l")));
  assert.ok(clientSqls.includes("ROLLBACK"));
  assert.equal(clientSqls.some((s) => s.includes("INSERT INTO account_outreach_locks")), false);

  hasConflict = false;
  clientSqls.length = 0;
  const okRes = await executeSuperAction({
    pool: mockPool as any,
    boss: undefined,
    ownerOid: "rep-1",
    tool: "claim_outreach_lock",
    args: { company: "Global Acme Corp", cooldownDays: 14, status: "claimed", note: "Claim" },
  });
  assert.equal(released, 2);
  assert.ok(clientSqls.includes("BEGIN"));
  assert.ok(clientSqls.includes("COMMIT"));
  assert.equal(okRes.data?.lockId, "lock-si-1");
});
