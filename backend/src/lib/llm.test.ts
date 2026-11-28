import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import {
  chatClientConfig,
  groqApiKeys,
  groqClientConfigs,
  invokeWithGroqCooldown,
  normalizeChatRateLimitError,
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
