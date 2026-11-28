import assert from "node:assert/strict";
import test from "node:test";
import { distributePageBudgets, linkedinStudioDraftRequestSchema, parseProfilePage } from "./linkedin-ingestion-worker.js";
import { createLinkedInPipeline } from "../lib/agents/linkedin-graph.js";
import { CorpusPostSchema, dedupeCorpusPosts } from "../lib/agents/signal-harvester.js";
import { chatClientConfig } from "../lib/llm.js";

test("chat uses the configured Gemini key when no LiteLLM proxy URL is set", () => {
  assert.deepEqual(chatClientConfig({ GEMINI_API_KEY: "gemini-key", LITELLM_API_KEY: "proxy-key" } as NodeJS.ProcessEnv), {
    apiKey: "gemini-key",
    baseURL: "https://generativelanguage.googleapis.com/v1beta/openai",
  });
  assert.deepEqual(chatClientConfig({ GEMINI_API_KEY: "gemini-key", LITELLM_API_KEY: "proxy-key", LITELLM_BASE_URL: "http://127.0.0.1:4000/v1", LLM_CHAT_PROVIDER: "gemini" } as NodeJS.ProcessEnv), {
    apiKey: "gemini-key",
    baseURL: "https://generativelanguage.googleapis.com/v1beta/openai",
  });
  assert.deepEqual(chatClientConfig({ GEMINI_API_KEY: "gemini-key", LITELLM_API_KEY: "proxy-key", LITELLM_BASE_URL: "https://llm.example/v1/" } as NodeJS.ProcessEnv), {
    apiKey: "proxy-key",
    baseURL: "https://llm.example/v1",
  });
  assert.equal(chatClientConfig({ LITELLM_BASE_URL: "https://llm.example/v1", GEMINI_API_KEY: "gemini-key" } as NodeJS.ProcessEnv), null);
});

test("corpus pagination budgets never exceed the run cap and stay fair", () => {
  const budgets = distributePageBudgets(14, 1000);
  assert.equal(budgets.reduce((sum, value) => sum + value, 0), 1000);
  assert.ok(Math.max(...budgets) <= 100);
  assert.ok(Math.max(...budgets) - Math.min(...budgets) <= 1);
  assert.deepEqual(distributePageBudgets(3, 1000), [100, 100, 100]);
  assert.deepEqual(distributePageBudgets(3, 101), [34, 34, 33]);
  assert.deepEqual(distributePageBudgets(0, 10), []);
});

test("profile actor page preserves continuation tokens and counts raw results", () => {
  const page = parseProfilePage([{
    data: {
      posts: [{
        full_urn: "urn:li:activity:123",
        author: { name: "Tejas Pandit" },
        posted_at: { timestamp: 1_790_000_000_000 },
        text: "A technical post",
      }],
      pagination_token: "next-page-token",
    },
  }], "tejaspandit1");

  assert.equal(page.resultCount, 1);
  assert.equal(page.paginationToken, "next-page-token");
  assert.equal(page.posts[0]?.urn, "urn:li:activity:123");
  assert.equal(page.posts[0]?.author_username, "tejaspandit1");
  assert.deepEqual(page.posts[0]?.tracked_usernames, ["tejaspandit1"]);
  assert.equal(page.posts[0]?.engagement_velocity, 0);
  assert.equal(CorpusPostSchema.parse(page.posts[0]).is_founder, undefined);
});

test("corpus input deduplicates by URN and merges tracked profiles", () => {
  const post = parseProfilePage([{ full_urn: "urn:li:activity:dedupe", text: "technical post" }], "profile-one").posts[0];
  assert.ok(post);
  const duplicate = { ...post, tracked_usernames: ["profile-two"] };
  const unique = dedupeCorpusPosts([post, duplicate]);
  assert.equal(unique.length, 1);
  assert.deepEqual(unique[0]?.tracked_usernames, ["profile-one", "profile-two"]);
});

test("a tracked reshare keeps the actual author's identity", () => {
  const [post]=parseProfilePage([{urn:"urn:li:activity:reshared",text:"A public technical article",author:{name:"Another Author",profile_url:"https://www.linkedin.com/in/another-author?source=share"}}],"tejaspandit1").posts;
  assert.equal(post.author_username,"another-author");
  assert.deepEqual(post.tracked_usernames,["tejaspandit1"]);
});

test("draft graph contains four agents while ingestion stays separate", () => {
  const graph = createLinkedInPipeline({} as never);
  assert.equal(typeof graph.invoke, "function");
  const graphText = graph.getGraph().drawMermaid();
  for (const node of ["trendSynthesizer", "evidenceGrounder", "tejasVoice", "complianceAuditor"]) {
    assert.ok(graphText.includes(node), `missing ${node} drafting node`);
  }
  assert.equal(graphText.includes("signalHarvester"), false);
});

test("Studio draft requests require a post or prompt and cap selected saved posts", () => {
  assert.equal(linkedinStudioDraftRequestSchema.parse({ selectedSavedPostIds: ["saved-1"], userPrompt: "" }).selectedSavedPostIds.length, 1);
  assert.equal(linkedinStudioDraftRequestSchema.parse({ selectedSavedPostIds: [], userPrompt: "Write a short post" }).userPrompt, "Write a short post");
  assert.throws(() => linkedinStudioDraftRequestSchema.parse({ selectedSavedPostIds: [], userPrompt: "" }));
  assert.throws(() => linkedinStudioDraftRequestSchema.parse({ selectedSavedPostIds: ["same", "same"], userPrompt: "" }));
  assert.throws(() => linkedinStudioDraftRequestSchema.parse({ selectedSavedPostIds: Array.from({ length: 11 }, (_, index) => `post-${index}`), userPrompt: "" }));
  assert.throws(() => linkedinStudioDraftRequestSchema.parse({ selectedSavedPostIds: Array.from({ length: 10 }, (_, index) => `post-${index}`), contextPostId: "feed-post", userPrompt: "" }));
});
