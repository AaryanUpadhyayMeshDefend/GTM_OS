import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import {
  chatClientConfig,
  extractModelTextContent,
  groqApiKeys,
  groqClientConfigs,
  invokeWithGroqCooldown,
  isRfpLlmConfigured,
  normalizeChatRateLimitError,
  parseGroqJsonObjectPayload,
  resetRfpGeminiCooldownForTest,
  resolveRfpGeminiConfig,
  rfpGeminiApiKeys,
  runRfpModelWithFallback,
  runWithGroqPool,
  stripReasoningBlocks,
  stripThinkingStreamChunk,
  structuredOutputSchema,
  trimChatHistoryForBudget,
} from "./llm.js";

test("Groq routes all project models to api.groq.com when LLM_CHAT_PROVIDER=groq", () => {
  const env = {
    LLM_CHAT_PROVIDER: "groq",
    GROQ_API_KEY: "groq-test-key",
    OPENAI_API_KEY: "openai-key",
    GEMINI_API_KEY: "gemini-key",
  };
  assert.deepEqual(chatClientConfig(env, "qwen/qwen3.8-27b"), {
    apiKey: "groq-test-key",
    baseURL: "https://api.groq.com/openai/v1",
  });
  assert.deepEqual(chatClientConfig(env, "gpt-6-luna"), {
    apiKey: "groq-test-key",
    baseURL: "https://api.groq.com/openai/v1",
  });
  assert.equal(chatClientConfig({ LLM_CHAT_PROVIDER: "groq" }, "qwen/qwen3.8-27b"), null);

  const multiEnv = {
    LLM_CHAT_PROVIDER: "groq",
    GROQ_API_KEY: "groq-key-1",
    GROQ_API_KEY_2: "groq-key-2",
    GROQ_API_KEY_3: "groq-key-3",
    GROQ_API_KEY_4: "groq-key-4",
    GROQ_API_KEY_5: "groq-key-5",
    GROQ_API_KEY_6: "groq-key-6",
  };
  assert.deepEqual(groqApiKeys(multiEnv), [
    "groq-key-1",
    "groq-key-2",
    "groq-key-3",
    "groq-key-4",
    "groq-key-5",
    "groq-key-6",
  ]);
  assert.equal(groqClientConfigs(multiEnv, "qwen/qwen3.8-27b").length, 6);
  assert.equal(chatClientConfig(multiEnv, "qwen/qwen3.8-27b", 0)?.apiKey, "groq-key-1");
  assert.equal(chatClientConfig(multiEnv, "qwen/qwen3.8-27b", 1)?.apiKey, "groq-key-2");
  assert.equal(chatClientConfig(multiEnv, "qwen/qwen3.8-27b", 4)?.apiKey, "groq-key-5");
  assert.equal(chatClientConfig(multiEnv, "qwen/qwen3.8-27b", 5)?.apiKey, "groq-key-6");
});

test("Luna uses the OpenAI key even when collection uses Gemini", () => {
  const env = { LLM_CHAT_PROVIDER: "gemini", GEMINI_API_KEY: "gemini-key", OPENAI_API_KEY: "openai-key" };
  assert.deepEqual(chatClientConfig(env, "gpt-6-luna"), { apiKey: "openai-key", baseURL: "https://api.openai.com/v1" });
  assert.equal(chatClientConfig({ GEMINI_API_KEY: "gemini-key" }, "gpt-6-luna"), null);
});

test("Gemini receives a small grammar while strict local validation still rejects invalid drafts", () => {
  const schema = z.object({ drafts: z.array(z.object({
    variation: z.enum(["A", "B", "C"]), text: z.string().min(40).max(4000),
  }).strict()).length(3) }).strict();
  const wire = structuredOutputSchema(schema);
  assert.doesNotMatch(JSON.stringify(wire), /"(?:minLength|maxLength|minItems|maxItems)"/);
  assert.match(JSON.stringify(wire), /"enum":\["A","B","C"\]/);
  assert.match(JSON.stringify(wire), /"additionalProperties":false/);
  assert.equal(schema.safeParse({ drafts: [{ variation: "A", text: "too short" }] }).success, false);
  assert.equal(schema.safeParse({ drafts: ["A", "B", "C"].map((variation) => ({ variation, text: "x".repeat(40) })) }).success, true);
  const urls = z.object({ url: z.string().url() }).strict();
  assert.doesNotMatch(JSON.stringify(structuredOutputSchema(urls)), /"format":"uri"/);
  assert.equal(urls.safeParse({ url: "invalid" }).success, false);
});

test("Chat history budget keeps latest prompt prefix and enforces maxHistoryChars for 7K ITPM limits", async () => {
  const longHistory = Array.from({ length: 9 }, (_, idx) => ({
    role: (idx % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
    content: `Turn ${idx}: ${"x".repeat(900)}`,
  }));
  const trimmed = trimChatHistoryForBudget(longHistory, {
    maxHistoryChars: 2_200,
    latestTurnPrefix: "[Linked posts: #1 Mehul]\n",
    latestCap: 1_200,
  });
  assert.ok(trimmed.length >= 2 && trimmed.length <= 6);
  const last = trimmed[trimmed.length - 1];
  assert.equal(last[0], "human");
  assert.ok(last[1].startsWith("[Linked posts: #1 Mehul]"));
  const totalChars = trimmed.reduce((sum, [, text]) => sum + text.length, 0);
  assert.ok(totalChars <= 2_200);

  const err413 = normalizeChatRateLimitError(
    new Error("413 Request too large for model qwen/qwen3.8-27b on input tokens per minute (ITPM): Limit 7000"),
  );
  assert.match(err413.message, /Groq per-minute input\/output token quota/);

  let attempts = 0;
  const recovered = await invokeWithGroqCooldown(async () => {
    attempts += 1;
    if (attempts === 1) throw new Error("429 OTPM limit try again in 0.1s");
    return "ok";
  });
  assert.equal(attempts, 2);
  assert.equal(recovered, "ok");
});

test("RFP LLM uses gemini-3.5-flash-lite first with Groq fallback without affecting other modules", async () => {
  resetRfpGeminiCooldownForTest();
  const env: NodeJS.ProcessEnv = {
    LLM_CHAT_PROVIDER: "groq",
    GROQ_API_KEY: "groq-only-key",
    RFP_GEMINI_API_KEY: "rfp-gemini-key",
  };

  // Non-RFP routes continue using Groq even when RFP_GEMINI_API_KEY is present
  assert.deepEqual(chatClientConfig(env, "qwen/qwen3.8-27b"), {
    apiKey: "groq-only-key",
    baseURL: "https://api.groq.com/openai/v1",
  });
  assert.deepEqual(resolveRfpGeminiConfig(env), {
    apiKey: "rfp-gemini-key",
    baseURL: "https://generativelanguage.googleapis.com/v1beta/openai",
    model: "gemini-3.5-flash-lite",
  });
  assert.equal(isRfpLlmConfigured({ RFP_GEMINI_API_KEY: "rfp-gemini-key" }), true);

  // Primary succeeds on Gemini without touching Groq
  const providersCalled1: string[] = [];
  const res1 = await runRfpModelWithFallback(
    { groqModel: "openai/gpt-oss-120b", env },
    async (cfg) => {
      providersCalled1.push(`${cfg.provider}:${cfg.model}`);
      return { ok: true, used: cfg.provider };
    },
  );
  assert.deepEqual(providersCalled1, ["gemini:gemini-3.5-flash-lite"]);
  assert.equal(res1.used, "gemini");

  // Gemini error triggers immediate seamless fallback to Groq & sets cooldown
  const providersCalled2: string[] = [];
  const res2 = await runRfpModelWithFallback(
    { groqModel: "openai/gpt-oss-120b", env },
    async (cfg) => {
      providersCalled2.push(`${cfg.provider}:${cfg.model}`);
      if (cfg.provider === "gemini") {
        throw new Error("429 RESOURCE_EXHAUSTED: Quota exceeded per day");
      }
      return { ok: true, used: cfg.provider };
    },
  );
  assert.deepEqual(providersCalled2, ["gemini:gemini-3.5-flash-lite", "groq:openai/gpt-oss-120b"]);
  assert.equal(res2.used, "groq");

  // During active cooldown, subsequent call skips Gemini cleanly and uses Groq directly
  const providersCalled3: string[] = [];
  const res3 = await runRfpModelWithFallback(
    { groqModel: "openai/gpt-oss-120b", env },
    async (cfg) => {
      providersCalled3.push(`${cfg.provider}:${cfg.model}`);
      return { ok: true, used: cfg.provider };
    },
  );
  assert.deepEqual(providersCalled3, ["groq:openai/gpt-oss-120b"]);
  assert.equal(res3.used, "groq");

  // Multi-key pool round-robins across RFP_GEMINI_API_KEY..3 and fails over sequentially before Groq
  resetRfpGeminiCooldownForTest();
  const multiEnv: NodeJS.ProcessEnv = {
    LLM_CHAT_PROVIDER: "groq",
    GROQ_API_KEY: "groq-only-key",
    RFP_GEMINI_API_KEY: "gem-key-1",
    RFP_GEMINI_API_KEY_2: "gem-key-2",
    RFP_GEMINI_API_KEY_3: "gem-key-3",
  };
  assert.deepEqual(rfpGeminiApiKeys(multiEnv), ["gem-key-1", "gem-key-2", "gem-key-3"]);

  const failoverSequence: string[] = [];
  const multiRes = await runRfpModelWithFallback(
    { groqModel: "openai/gpt-oss-120b", offset: 0, env: multiEnv },
    async (cfg) => {
      failoverSequence.push(`${cfg.provider}:${cfg.apiKey}`);
      if (cfg.apiKey === "gem-key-1" || cfg.apiKey === "gem-key-2") {
        throw new Error("429 RESOURCE_EXHAUSTED");
      }
      return { used: cfg.apiKey };
    },
  );
  assert.deepEqual(failoverSequence, ["gemini:gem-key-1", "gemini:gem-key-2", "gemini:gem-key-3"]);
  assert.equal(multiRes.used, "gem-key-3");
  resetRfpGeminiCooldownForTest();
});

test("LLM parsers handle truncated <think> blocks, multimodal arrays, and shortest cooldown failover", async () => {
  assert.equal(stripReasoningBlocks("<think>unclosed internal reasoning"), "");
  assert.equal(stripReasoningBlocks("</think>Final answer"), "Final answer");
  assert.equal(
    extractModelTextContent([
      { type: "text", text: "Hello " },
      { type: "text", text: "world" },
      "!",
    ]),
    "Hello world!",
  );
  assert.deepEqual(
    parseGroqJsonObjectPayload("reasoning leak </think>\n```json\n{\"ok\":true,\"count\":2}\n```"),
    { ok: true, count: 2 },
  );

  const env: NodeJS.ProcessEnv = {
    LLM_CHAT_PROVIDER: "groq",
    GROQ_API_KEY: "pool-key-long",
    GROQ_API_KEY_2: "pool-key-short",
  };
  await assert.rejects(
    runWithGroqPool(
      { model: "qwen/qwen3.8-27b", offset: 0, env },
      async (cfg) => {
        if (cfg.apiKey === "pool-key-long") {
          throw new Error("429 Rate limit reached: try again in 45s");
        }
        throw new Error("429 Rate limit reached: try again in 2s");
      },
    ),
  );
  const triedOrder: string[] = [];
  const recovered = await runWithGroqPool(
    { model: "qwen/qwen3.8-27b", offset: 0, env },
    async (cfg) => {
      triedOrder.push(cfg.apiKey);
      return cfg.apiKey;
    },
  );
  assert.equal(triedOrder[0], "pool-key-short");
  assert.equal(recovered, "pool-key-short");

  const streamState = { inThink: false, carry: "" };
  const s1 = stripThinkingStreamChunk("Visible <TH", streamState, false);
  const s2 = stripThinkingStreamChunk("INK>hidden</thi", streamState, false);
  const s3 = stripThinkingStreamChunk("nk> answer", streamState, false);
  const s4 = stripThinkingStreamChunk("", streamState, true);
  assert.equal(`${s1}${s2}${s3}${s4}`, "Visible  answer");
});
