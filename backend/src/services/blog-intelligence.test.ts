import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { EventEmitter } from "node:events";
import {
  validatePublicHttpsUrl,
  isCandidateBlogUrl,
  resolveSitemapDateWindow,
  extractPublishedDateFromHtml,
} from "./blog-crawler.js";
import { generateTechnicalBlog, generateNewsletterEmailHtml, prepareMarkdownForSummary } from "./blog-generator.js";
import { handleBlogIntelligence } from "../routes/blog-intelligence.js";

test("SSRF guard blocks insecure, internal, and cloud metadata targets", () => {
  assert.throws(() => validatePublicHttpsUrl("http://insecure.com"), /HTTPS/);
  assert.throws(() => validatePublicHttpsUrl("https://localhost/blog"), /blocked/);
  assert.throws(() => validatePublicHttpsUrl("https://127.0.0.1:8080/feed"), /blocked/);
  assert.throws(() => validatePublicHttpsUrl("https://10.0.0.5/rss"), /blocked/);
  assert.throws(() => validatePublicHttpsUrl("https://192.168.1.1/feed"), /blocked/);
  assert.throws(() => validatePublicHttpsUrl("https://172.20.0.1/feed"), /blocked/);
  assert.throws(() => validatePublicHttpsUrl("https://169.254.169.254/latest/meta-data"), /blocked/);
  assert.throws(() => validatePublicHttpsUrl("https://internal.local/blog"), /blocked/);

  // Valid public URLs pass
  const valid = validatePublicHttpsUrl("https://www.rubrik.com/blog");
  assert.equal(valid.hostname, "www.rubrik.com");
});

test("Blog generator produces grounded technical markdown from references", async () => {
  const result = await generateTechnicalBlog({
    references: [
      {
        title: "Active Directory Ransomware Recovery Pitfalls",
        domain: "rubrik.com",
        content: "Threat actors persist using golden tickets inside backup snapshots.",
      },
    ],
    prompt: "Contrast snapshot immutability with cleanroom recovery.",
  });

  assert.ok(result.title.length > 5, "Draft has a meaningful title");
  assert.ok(result.markdown.includes("Business Recovery"), "Draft focuses on business recovery readiness");
  assert.ok(result.markdown.includes("# "), "Draft has markdown headings");
});

test("Newsletter generator produces responsive HTML email with subject lines", () => {
  const html = generateNewsletterEmailHtml({
    issueNumber: 42,
    subjectLine: "WTR #42: Cleanroom Recovery vs Immutability Myth",
    previewText: "Why snapshots fail without validation.",
    leadArticle: {
      title: "The Immutability Paradox",
      markdown: "Details here...",
    },
    marketSignals: [
      {
        headline: "Active Directory Golden Tickets in Snapshots",
        domain: "rubrik.com",
        takeaway: "Cleanroom isolation is mandatory before reconnection.",
      },
    ],
  });

  assert.ok(html.includes("<!DOCTYPE html>"), "Valid HTML document");
  assert.ok(html.includes("Issue #42"), "Includes issue number");
  assert.ok(html.includes("rubrik.com"), "Includes competitor domain");
  assert.ok(html.includes("Why snapshots fail without validation."), "Includes preview text");
});

function mockRequest(method: string, path: string, body?: any) {
  const stream = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []) as any;
  stream.method = method;
  stream.url = path;
  stream.headers = { host: "127.0.0.1:4100" };
  return stream;
}

function mockResponse() {
  const res = new EventEmitter() as any;
  res.statusCode = 200;
  res.headers = {};
  res.body = "";

  res.setHeader = (key: string, value: string) => {
    res.headers[key.toLowerCase()] = value;
  };
  res.getHeader = (key: string) => res.headers[key.toLowerCase()];
  res.writeHead = (code: number, headers?: any) => {
    res.statusCode = code;
    if (headers) Object.assign(res.headers, headers);
    return res;
  };
  res.end = (chunk?: any) => {
    if (chunk) res.body += chunk.toString();
    res.emit("finish");
    return res;
  };

  return res;
}

test("API route: GET /api/blog-intelligence/articles returns feed items and supports summaryOnly=1", async () => {
  const req = mockRequest("GET", "/api/blog-intelligence/articles");
  const res = mockResponse();
  const url = new URL("http://127.0.0.1:4100/api/blog-intelligence/articles");

  await handleBlogIntelligence(req, res, url, "test-user", null, null);

  assert.equal(res.statusCode, 200);
  const data = JSON.parse(res.body);
  assert.ok(Array.isArray(data.articles));

  const sumReq = mockRequest("GET", "/api/blog-intelligence/articles?summaryOnly=1");
  const sumRes = mockResponse();
  const sumUrl = new URL("http://127.0.0.1:4100/api/blog-intelligence/articles?summaryOnly=1");
  await handleBlogIntelligence(sumReq, sumRes, sumUrl, "test-user", null, null);
  assert.equal(sumRes.statusCode, 200);
  const sumData = JSON.parse(sumRes.body);
  assert.ok(Array.isArray(sumData.articles));
  for (const item of sumData.articles) {
    assert.equal(item.content_markdown, "");
  }
});

test("API route: POST /api/blog-intelligence/articles/:id/save toggles bookmark", async () => {
  const req = mockRequest("POST", "/api/blog-intelligence/articles/art-001/save", { notes: "Testing bookmark notes" });
  const res = mockResponse();
  const url = new URL("http://127.0.0.1:4100/api/blog-intelligence/articles/art-001/save");

  await handleBlogIntelligence(req, res, url, "test-user", null, null);

  assert.equal(res.statusCode, 200);
  const data = JSON.parse(res.body);
  assert.ok(data.article || data.articleId);
});

test("API route: source lifecycle - PATCH active and DELETE /api/blog-intelligence/sources/:id", async () => {
  // 1. Deactivate source
  const patchReq = mockRequest("PATCH", "/api/blog-intelligence/sources/src-test", { is_active: false });
  const patchRes = mockResponse();
  const patchUrl = new URL("http://127.0.0.1:4100/api/blog-intelligence/sources/src-test");
  await handleBlogIntelligence(patchReq, patchRes, patchUrl, "test-user", null, null);
  assert.equal(patchRes.statusCode, 200);

  // 2. Delete source
  const delReq = mockRequest("DELETE", "/api/blog-intelligence/sources/src-test");
  const delRes = mockResponse();
  const delUrl = new URL("http://127.0.0.1:4100/api/blog-intelligence/sources/src-test");
  await handleBlogIntelligence(delReq, delRes, delUrl, "test-user", null, null);
  assert.equal(delRes.statusCode, 200);
  const delData = JSON.parse(delRes.body);
  assert.equal(delData.ok, true);
  assert.equal(delData.sourceId, "src-test");
});

test("API route: POST /api/blog-intelligence/generate-blog creates technical draft", async () => {
  const req = mockRequest("POST", "/api/blog-intelligence/generate-blog", {
    prompt: "Write on why cleanrooms beat immutability",
    referenceArticleIds: ["art-001", "art-002"],
  });
  const res = mockResponse();
  const url = new URL("http://127.0.0.1:4100/api/blog-intelligence/generate-blog");

  await handleBlogIntelligence(req, res, url, "test-user", null, null);

  assert.equal(res.statusCode, 200);
  const data = JSON.parse(res.body);
  assert.ok(data.title);
  assert.ok(data.markdown);
});

test("API route: POST /api/blog-intelligence/generate-newsletter creates newsletter edition", async () => {
  const req = mockRequest("POST", "/api/blog-intelligence/generate-newsletter", {
    issueNumber: 43,
    referenceArticleIds: ["art-001"],
  });
  const res = mockResponse();
  const url = new URL("http://127.0.0.1:4100/api/blog-intelligence/generate-newsletter");

  await handleBlogIntelligence(req, res, url, "test-user", null, null);

  assert.equal(res.statusCode, 200);
  const data = JSON.parse(res.body);
  assert.equal(data.issueNumber, 43);
  assert.ok(Array.isArray(data.subjectLines));
  assert.equal(data.subjectLines.length, 3);
  assert.ok(data.renderedHtml.includes("<!DOCTYPE html>"));
  assert.ok(data.fullMarkdown.includes("What The Resilience"));
});

test("Universal blog URL filter rejects hubs, author/product taxonomies, and foreign translations", () => {
  const rubrik = new URL("https://www.rubrik.com/blog");
  assert.equal(
    isCandidateBlogUrl("https://www.rubrik.com/blog/technology/26/11/agent-rewind", rubrik),
    true
  );
  assert.equal(isCandidateBlogUrl("https://www.rubrik.com/blog/technology/26/11", rubrik), false);
  assert.equal(isCandidateBlogUrl("https://www.rubrik.com/blog", rubrik), false);

  const commvault = new URL("https://www.commvault.com/blogs");
  assert.equal(
    isCandidateBlogUrl("https://www.commvault.com/blogs/ai-recovery-gap", commvault),
    true
  );
  assert.equal(
    isCandidateBlogUrl("https://www.commvault.com/fr-fr/blogs/ai-recovery-gap", commvault),
    false
  );

  const dell = new URL("https://www.dell.com/en-us/blog");
  assert.equal(
    isCandidateBlogUrl("https://www.dell.com/en-us/blog/building-ai-that-scales", dell),
    true
  );
  assert.equal(
    isCandidateBlogUrl("https://www.dell.com/en-us/blog/authors/dell-technologies", dell),
    false
  );
  assert.equal(
    isCandidateBlogUrl("https://www.dell.com/en-us/blog/product/dell-pro-laptop", dell),
    false
  );
  assert.equal(
    isCandidateBlogUrl("https://www.dell.com/en-in/blog/activate-more-data", dell),
    false
  );

  const cloudflare = new URL("https://blog.cloudflare.com");
  assert.equal(
    isCandidateBlogUrl("https://blog.cloudflare.com/clef-decision-models", cloudflare),
    true
  );
  assert.equal(isCandidateBlogUrl("https://blog.cloudflare.com/nl-nl/", cloudflare), false);
  assert.equal(
    isCandidateBlogUrl("https://blog.cloudflare.com/it-it/java4shell-waf-protection", cloudflare),
    false
  );
});

test("Sitemap date window keeps late-boundary posts and blocks migrated legacy URLs", () => {
  // Exact day from same-month lastmod
  const nov = resolveSitemapDateWindow(
    "https://www.rubrik.com/blog/technology/26/11/sample-post",
    Date.UTC(2026, 10, 20)
  );
  assert.equal(new Date(nov.dateHintMs).toISOString().slice(0, 10), "2026-11-20");

  // Borderline Aug 2026 post without day keeps end-of-month candidateMaxMs so Aug 24 posts are not dropped
  const aug = resolveSitemapDateWindow(
    "https://www.rubrik.com/blog/technology/26/8/late-aug-post",
    Date.UTC(2026, 8, 5) // lastmod in Sep 2026
  );
  assert.equal(new Date(aug.candidateMaxMs).toISOString().slice(0, 10), "2026-08-31");

  // Migrated 2017 post with 2026 lastmod stays blocked at 2017
  const old = resolveSitemapDateWindow(
    "https://www.rubrik.com/blog/company/17/5/very-old-post",
    Date.UTC(2026, 8, 10)
  );
  assert.ok(old.candidateMaxMs < Date.UTC(2018, 0, 1));
});

test("HTML publish date extractor parses meta, JSON-LD, time, and rejects undated pages", () => {
  const fromMeta = extractPublishedDateFromHtml(
    `<meta content="2026-11-24T10:00:00Z" property="article:published_time" />`
  );
  assert.equal(new Date(fromMeta!).toISOString().slice(0, 10), "2026-11-24");

  const fromJsonLd = extractPublishedDateFromHtml(
    `<script type="application/ld+json">{"datePublished":"2026-10-18T08:00:00Z"}</script>`
  );
  assert.equal(new Date(fromJsonLd!).toISOString().slice(0, 10), "2026-10-18");

  const fromUndated = extractPublishedDateFromHtml(`<html><body><h1>Category Index</h1></body></html>`);
  assert.equal(fromUndated, null);
});

test("API route: GET /schedule and POST /schedule/trigger return async sync status cleanly", async () => {
  const triggerReq = mockRequest("POST", "/api/blog-intelligence/schedule/trigger");
  const triggerRes = mockResponse();
  await handleBlogIntelligence(
    triggerReq,
    triggerRes,
    new URL("http://127.0.0.1:4100/api/blog-intelligence/schedule/trigger"),
    "test-user",
    null,
    null
  );
  assert.equal(triggerRes.statusCode, 202);
  const triggerData = JSON.parse(triggerRes.body);
  assert.equal(triggerData.ok, true);
  assert.equal(triggerData.status, "running");

  const schedReq = mockRequest("GET", "/api/blog-intelligence/schedule");
  const schedRes = mockResponse();
  await handleBlogIntelligence(
    schedReq,
    schedRes,
    new URL("http://127.0.0.1:4100/api/blog-intelligence/schedule"),
    "test-user",
    null,
    null
  );
  assert.equal(schedRes.statusCode, 200);
  const schedData = JSON.parse(schedRes.body);
  assert.equal(schedData.cronExpression, "0 9 * * *");
  assert.equal(typeof schedData.isSyncing, "boolean");
});

test("API route: manual blog drafts CRUD lifecycle (create, list, update, delete)", async () => {
  // 1. Create manual draft
  const createReq = mockRequest("POST", "/api/blog-intelligence/drafts", {
    title: "Manual Cleanroom Deep Dive",
    markdown_content: "## Why Cleanroom Matters\n\nSnapshots alone do not clean AD.",
    reference_article_ids: ["art-001"],
  });
  const createRes = mockResponse();
  await handleBlogIntelligence(
    createReq,
    createRes,
    new URL("http://127.0.0.1:4100/api/blog-intelligence/drafts"),
    "test-user",
    null,
    null
  );
  assert.equal(createRes.statusCode, 201);
  const created = JSON.parse(createRes.body);
  assert.ok(created.draft?.id);
  assert.equal(created.draft.title, "Manual Cleanroom Deep Dive");
  assert.equal(created.draft.version, 1);

  const draftId = created.draft.id;

  // 2. List drafts
  const listReq = mockRequest("GET", "/api/blog-intelligence/drafts");
  const listRes = mockResponse();
  await handleBlogIntelligence(
    listReq,
    listRes,
    new URL("http://127.0.0.1:4100/api/blog-intelligence/drafts"),
    "test-user",
    null,
    null
  );
  assert.equal(listRes.statusCode, 200);
  const listed = JSON.parse(listRes.body);
  assert.ok(listed.drafts.some((d: any) => d.id === draftId));

  // 3. Update manual draft
  const updateReq = mockRequest("PUT", `/api/blog-intelligence/drafts/${draftId}`, {
    title: "Manual Cleanroom Deep Dive v2",
    markdown_content: "## Updated Section\n\nExpanded manual notes.",
    reference_article_ids: ["art-001", "art-002"],
  });
  const updateRes = mockResponse();
  await handleBlogIntelligence(
    updateReq,
    updateRes,
    new URL(`http://127.0.0.1:4100/api/blog-intelligence/drafts/${draftId}`),
    "test-user",
    null,
    null
  );
  assert.equal(updateRes.statusCode, 200);
  const updated = JSON.parse(updateRes.body);
  assert.equal(updated.draft.title, "Manual Cleanroom Deep Dive v2");
  assert.equal(updated.draft.version, 2);

  // 4. Delete draft
  const delReq = mockRequest("DELETE", `/api/blog-intelligence/drafts/${draftId}`);
  const delRes = mockResponse();
  await handleBlogIntelligence(
    delReq,
    delRes,
    new URL(`http://127.0.0.1:4100/api/blog-intelligence/drafts/${draftId}`),
    "test-user",
    null,
    null
  );
  assert.equal(delRes.statusCode, 200);
  assert.equal(JSON.parse(delRes.body).ok, true);
});

test("Blog Chat route validates messages and reports 503 cleanly without an LLM key", async () => {
  // 1. Empty messages array -> 400
  const badReq = mockRequest("POST", "/api/blog-intelligence/chat", {
    messages: [],
    referenceArticleIds: [],
  });
  const badRes = mockResponse();

  await assert.rejects(
    () =>
      handleBlogIntelligence(
        badReq,
        badRes,
        new URL("http://127.0.0.1:4100/api/blog-intelligence/chat"),
        "test-user",
        null,
        null
      ),
    (err: any) => err?.status === 400
  );

  // 2. Valid message without configured API key -> 503
  const savedKeys = {
    GROQ_API_KEY: process.env.GROQ_API_KEY,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
    GOOGLE_API_KEY: process.env.GOOGLE_API_KEY,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    LLM_CHAT_PROVIDER: process.env.LLM_CHAT_PROVIDER,
  };
  delete process.env.GROQ_API_KEY;
  delete process.env.OPENAI_API_KEY;
  delete process.env.GOOGLE_API_KEY;
  delete process.env.GEMINI_API_KEY;
  process.env.LLM_CHAT_PROVIDER = "groq";

  try {
    const req = mockRequest("POST", "/api/blog-intelligence/chat", {
      messages: [{ role: "user", content: "Compare ransomware recovery architectures." }],
      referenceArticleIds: [],
      currentDraft: { title: "Zero Trust Notes", markdown: "## Intro\nInitial thoughts." },
    });
    const res = mockResponse();

    await assert.rejects(
      () =>
        handleBlogIntelligence(
          req,
          res,
          new URL("http://127.0.0.1:4100/api/blog-intelligence/chat"),
          "test-user",
          null,
          null
        ),
      (err: any) => err?.status === 503
    );
  } finally {
    for (const [k, v] of Object.entries(savedKeys)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test("Newsletter manual CRUD and generate-from-created-blogs workflow", async () => {
  // 1. Create a blog draft first
  const createBlogReq = mockRequest("POST", "/api/blog-intelligence/drafts", {
    title: "Immutable Storage vs Validated Restores",
    markdown_content: "Cleanroom staging catches golden tickets before production cutover.",
    reference_article_ids: [],
  });
  const createBlogRes = mockResponse();
  await handleBlogIntelligence(
    createBlogReq,
    createBlogRes,
    new URL("http://127.0.0.1:4100/api/blog-intelligence/drafts"),
    "test-user",
    null,
    null
  );
  assert.equal(createBlogRes.statusCode, 201);
  const createdBlogId = JSON.parse(createBlogRes.body).draft.id;

  // 2. Generate newsletter edition from the created blog
  const genReq = mockRequest("POST", "/api/blog-intelligence/generate-newsletter", {
    issueNumber: 88,
    selectedDraftIds: [createdBlogId],
    referenceArticleIds: [],
  });
  const genRes = mockResponse();
  await handleBlogIntelligence(
    genReq,
    genRes,
    new URL("http://127.0.0.1:4100/api/blog-intelligence/generate-newsletter"),
    "test-user",
    null,
    null
  );
  assert.equal(genRes.statusCode, 200);
  const genBody = JSON.parse(genRes.body);
  assert.equal(genBody.issueNumber, 88);
  assert.ok(genBody.fullMarkdown.includes("Immutable Storage vs Validated Restores"));
  assert.ok(genBody.renderedHtml.includes("Cleanroom staging catches golden tickets"));

  // 3. Save manual newsletter edition, list, update, delete
  const saveReq = mockRequest("POST", "/api/blog-intelligence/newsletters", {
    issue_number: 88,
    subject_line: "Issue #88: Validated Recovery Brief",
    preview_text: "From our latest cleanroom blog.",
    full_markdown: genBody.fullMarkdown,
    reference_article_ids: [createdBlogId],
  });
  const saveRes = mockResponse();
  await handleBlogIntelligence(
    saveReq,
    saveRes,
    new URL("http://127.0.0.1:4100/api/blog-intelligence/newsletters"),
    "test-user",
    null,
    null
  );
  assert.equal(saveRes.statusCode, 201);
  const editionId = JSON.parse(saveRes.body).newsletter.id;

  const listReq = mockRequest("GET", "/api/blog-intelligence/newsletters");
  const listRes = mockResponse();
  await handleBlogIntelligence(
    listReq,
    listRes,
    new URL("http://127.0.0.1:4100/api/blog-intelligence/newsletters"),
    "test-user",
    null,
    null
  );
  assert.equal(listRes.statusCode, 200);
  assert.ok(JSON.parse(listRes.body).newsletters.some((n: any) => n.id === editionId));

  const putReq = mockRequest("PUT", `/api/blog-intelligence/newsletters/${editionId}`, {
    issue_number: 88,
    subject_line: "Issue #88: Updated Subject",
    preview_text: "Updated preheader",
    full_markdown: "## Custom Section\nEdited manually.",
    reference_article_ids: [createdBlogId],
  });
  const putRes = mockResponse();
  await handleBlogIntelligence(
    putReq,
    putRes,
    new URL(`http://127.0.0.1:4100/api/blog-intelligence/newsletters/${editionId}`),
    "test-user",
    null,
    null
  );
  assert.equal(putRes.statusCode, 200);
  assert.equal(JSON.parse(putRes.body).newsletter.subject_line, "Issue #88: Updated Subject");

  const delReq = mockRequest("DELETE", `/api/blog-intelligence/newsletters/${editionId}`);
  const delRes = mockResponse();
  await handleBlogIntelligence(
    delReq,
    delRes,
    new URL(`http://127.0.0.1:4100/api/blog-intelligence/newsletters/${editionId}`),
    "test-user",
    null,
    null
  );
  assert.equal(delRes.statusCode, 200);

  // Cleanup test draft
  await handleBlogIntelligence(
    mockRequest("DELETE", `/api/blog-intelligence/drafts/${createdBlogId}`),
    mockResponse(),
    new URL(`http://127.0.0.1:4100/api/blog-intelligence/drafts/${createdBlogId}`),
    "test-user",
    null,
    null
  );
});

test("API route: GET /api/blog-intelligence/articles sanitizes non-numeric limit and prioritizes pin_ids", async () => {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const mockPool = {
    query: async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      return { rows: [], rowCount: 0 };
    },
  };

  const req = mockRequest("GET", "/api/blog-intelligence/articles?limit=abc&pin_ids=a1,a2");
  const res = mockResponse();
  await handleBlogIntelligence(
    req,
    res,
    new URL("http://127.0.0.1:4100/api/blog-intelligence/articles?limit=abc&pin_ids=a1,a2"),
    "test-user",
    mockPool as any,
    null,
  );

  assert.equal(res.statusCode, 200);
  const articleQ = queries.find((q) => q.sql.includes("FROM blog_articles"));
  assert.ok(articleQ, "expected query against blog_articles");
  assert.ok(!articleQ.sql.includes("NaN"), "must never interpolate NaN into LIMIT SQL");
  assert.ok(articleQ.params.includes(2000), "non-numeric limit falls back to bounded integer 2000");
  assert.ok(
    articleQ.params.some((p) => Array.isArray(p) && p.includes("a1") && p.includes("a2")),
    "passes parsed pin_ids array parameter",
  );
  assert.ok(articleQ.sql.includes("CASE WHEN"), "applies pin_ids priority ordering");
});

test("Newsletter HTML escapes XSS payloads and blog chat includes team-visible drafts", async () => {
  const html = generateNewsletterEmailHtml({
    issueNumber: 9,
    subjectLine: `<script>alert(1)</script> WTR`,
    previewText: `"<img src=x onerror=alert(2)>`,
    leadArticle: { title: `Lead <svg onload=alert(3)>`, markdown: "Ok" },
    marketSignals: [
      {
        domain: `<script>x</script>.com`,
        headline: `<b>Injected</b> Title`,
        takeaway: `Takeaway <iframe src="evil">`,
      },
    ],
  });
  assert.equal(html.includes("<script>"), false);
  assert.equal(html.includes("<svg onload"), false);
  assert.equal(html.includes("<iframe"), false);
  assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));

  const queries: string[] = [];
  const mockPool = {
    query: async (sql: string) => {
      queries.push(sql);
      return { rows: [], rowCount: 0 };
    },
  };
  const prevGroq = process.env.GROQ_API_KEY;
  delete process.env.GROQ_API_KEY;
  try {
    await assert.rejects(
      () =>
        handleBlogIntelligence(
          mockRequest("POST", "/api/blog-intelligence/chat", {
            messages: [{ role: "user", content: "Summarize selected draft" }],
            referenceDraftIds: ["11111111-1111-4111-8111-111111111111"],
          }),
          mockResponse(),
          new URL("http://127.0.0.1:4100/api/blog-intelligence/chat"),
          "teammate-2",
          mockPool as any,
          null,
        ),
    );
  } finally {
    if (prevGroq !== undefined) process.env.GROQ_API_KEY = prevGroq;
  }
  const draftSql = queries.find((s) => s.includes("FROM blog_drafts"));
  assert.ok(draftSql);
  assert.match(draftSql, /COALESCE\(visibility,\s*'team'\)\s*=\s*'team'/i);
});

test("Blog SSRF blocks mapped IPv6, CGNAT, credentials, and single-label hosts; draft update preserves private visibility", async () => {
  assert.throws(() => validatePublicHttpsUrl("https://[::ffff:127.0.0.1]/rss"), /blocked/i);
  assert.throws(() => validatePublicHttpsUrl("https://100.64.0.1/feed"), /blocked/i);
  assert.throws(() => validatePublicHttpsUrl("https://user:pass@example.com/feed"), /blocked/i);
  assert.throws(() => validatePublicHttpsUrl("https://intranet/blog"), /blocked/i);

  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const mockPool = {
    query: async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (sql.includes("UPDATE blog_drafts")) {
        return {
          rows: [{ id: "draft-1", title: "Updated Title", visibility: "private", owner_oid: "owner-1" }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    },
  };

  const res = mockResponse();
  await handleBlogIntelligence(
    mockRequest("PUT", "/api/blog-intelligence/drafts/draft-1", { title: "Updated Title" }),
    res,
    new URL("http://127.0.0.1:4100/api/blog-intelligence/drafts/draft-1"),
    "owner-1",
    mockPool as any,
    null,
  );
  assert.equal(res.statusCode, 200);
  const updateQ = queries.find((q) => q.sql.includes("UPDATE blog_drafts"));
  assert.ok(updateQ);
  assert.ok(updateQ.sql.includes("COALESCE($6"));
  assert.equal(updateQ.params[5], null);

  const cleanedBody = prepareMarkdownForSummary(
    "Hello world ![img](data:image/webp;base64,AAAA1234==) and <img src='data:image/png;base64,BBBB'> end.",
  );
  assert.equal(cleanedBody.includes("data:image/"), false);
  assert.ok(cleanedBody.includes("Hello world"));

  await assert.rejects(
    () =>
      handleBlogIntelligence(
        mockRequest("POST", "/api/blog-intelligence/summarize", { title: "   ", contentMarkdown: "" }),
        mockResponse(),
        new URL("http://127.0.0.1:4100/api/blog-intelligence/summarize"),
        "owner-1",
        mockPool as any,
        null,
      ),
    /Add a headline or article content/i,
  );
});
