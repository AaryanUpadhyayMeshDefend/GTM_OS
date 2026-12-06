import { performance } from "node:perf_hooks";
import { setTimeout as delay } from "node:timers/promises";
import { ChatOpenAI } from "@langchain/openai";
import type { Pool } from "pg";
import { z } from "zod";

export type AgentMessage = ["system" | "human", string];
export type AgentStatus = "success" | "failed" | "retried";

export function stripReasoningBlocks(text: string): string {
  return text
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/<think>[\s\S]*$/gi, "")
    .replace(/<\/think>/gi, "")
    .trim();
}

export function extractModelTextContent(content: unknown): string {
  if (typeof content === "string") return content.trim();
  if (Array.isArray(content)) {
    return content
      .map((part: any) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object" && typeof part.text === "string") return part.text;
        return "";
      })
      .join("")
      .trim();
  }
  return "";
}

export function modelFor(agent: "fast" | "draft" | "voice" | "embedding") {
  const groqActive =
    process.env.LLM_CHAT_PROVIDER === "groq" ||
    (!process.env.LLM_CHAT_PROVIDER && Boolean(process.env.GROQ_API_KEY) && !process.env.GEMINI_API_KEY && !process.env.OPENAI_API_KEY);
  const defaultGroqModel = process.env.GROQ_MODEL || "qwen/qwen3.8-27b";

  if (agent === "embedding") return process.env.LLM_EMBEDDING_MODEL || "gemini-embedding-2";
  if (agent === "voice") {
    return (!groqActive && process.env.TEJAS_FINE_TUNED_MODEL_ID) || process.env.LLM_VOICE_MODEL || (groqActive ? defaultGroqModel : "gemini-3.5-flash-lite");
  }
  if (agent === "draft") {
    return process.env.LLM_DRAFT_MODEL || (groqActive ? defaultGroqModel : "gemini-3.5-flash-lite");
  }
  return process.env.LLM_FAST_MODEL || (groqActive ? defaultGroqModel : "gemini-3.5-flash-lite");
}

export const isOpenAIModel = (model: string) => model.startsWith("gpt-") || model.startsWith("ft:gpt-");

export function groqApiKeys(env: NodeJS.ProcessEnv = process.env): string[] {
  const numbered = Object.keys(env)
    .map((k) => {
      const m = k.match(/^GROQ_API_KEY_(\d+)$/);
      return m ? { idx: Number.parseInt(m[1], 10), val: env[k] } : null;
    })
    .filter((x): x is { idx: number; val: string | undefined } => x !== null && Number.isFinite(x.idx))
    .sort((a, b) => a.idx - b.idx)
    .map((x) => x.val);

  const raw = [
    env.GROQ_API_KEY,
    ...numbered,
    ...(env.GROQ_API_KEYS ? env.GROQ_API_KEYS.split(",") : []),
  ];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const key = (item ?? "").trim();
    if (key && !seen.has(key)) {
      seen.add(key);
      out.push(key);
    }
  }
  return out;
}

export function groqClientConfigs(
  env: NodeJS.ProcessEnv = process.env,
  model = "",
): Array<{ apiKey: string; baseURL: string }> {
  const keys = groqApiKeys(env);
  if (keys.length === 0) return [];
  const baseURL = "https://api.groq.com/openai/v1";
  const useGroq =
    env.LLM_CHAT_PROVIDER === "groq" ||
    (!env.LLM_CHAT_PROVIDER && keys.length > 0 && !isOpenAIModel(model) && !env.GEMINI_API_KEY && !env.LITELLM_API_KEY);
  return useGroq ? keys.map((apiKey) => ({ apiKey, baseURL })) : [];
}

export function chatClientConfig(env: NodeJS.ProcessEnv = process.env, model = "", keyIndex = 0) {
  const groqKeys = groqApiKeys(env);
  const useGroq =
    env.LLM_CHAT_PROVIDER === "groq" ||
    (!env.LLM_CHAT_PROVIDER && groqKeys.length > 0 && !isOpenAIModel(model) && !env.GEMINI_API_KEY && !env.LITELLM_API_KEY);
  if (useGroq) {
    if (groqKeys.length === 0) return null;
    const idx = ((keyIndex % groqKeys.length) + groqKeys.length) % groqKeys.length;
    return { apiKey: groqKeys[idx], baseURL: "https://api.groq.com/openai/v1" };
  }
  if (isOpenAIModel(model)) {
    return env.OPENAI_API_KEY ? { apiKey: env.OPENAI_API_KEY, baseURL: "https://api.openai.com/v1" } : null;
  }
  const useGemini = env.LLM_CHAT_PROVIDER === "gemini" || (!env.LITELLM_BASE_URL && Boolean(env.GEMINI_API_KEY));
  const apiKey = useGemini ? env.GEMINI_API_KEY : env.LITELLM_API_KEY;
  if (!apiKey) return null;
  return {
    apiKey,
    baseURL: (useGemini
      ? "https://generativelanguage.googleapis.com/v1beta/openai"
      : env.LITELLM_BASE_URL || "http://127.0.0.1:4000/v1").replace(/\/+$/, ""),
  };
}

export function isChatModelConfigured(env: NodeJS.ProcessEnv = process.env, model = "") {
  return chatClientConfig(env, model) !== null;
}

function chat(model: string) {
  const config = chatClientConfig(process.env, model);
  if (!config) throw new Error(isOpenAIModel(model) ? "Configure OPENAI_API_KEY for the selected OpenAI model." : "Configure GROQ_API_KEY, GEMINI_API_KEY, or LITELLM_API_KEY for the configured LLM endpoint.");
  const useOpenAIResponses = config.baseURL === "https://api.openai.com/v1" && isOpenAIModel(model);
  const isGroq = config.baseURL.includes("api.groq.com");
  return new ChatOpenAI({
    model,
    ...(useOpenAIResponses
      ? { useResponsesApi: true, ...(model.startsWith("gpt-6") ? { reasoning: { effort: "low" as const } } : {}) }
      : { temperature: 0, maxTokens: isGroq ? 850 : 2500 }),
    timeout: 120_000, maxRetries: 2,
    apiKey: config.apiKey,
    configuration: { baseURL: config.baseURL },
  });
}

async function logAgent(pool: Pool, runId: string, agentName: string, model: string, started: number, status: AgentStatus, retryAttempt: number, summary: unknown) {
  await pool.query(
    `INSERT INTO agent_execution_logs (run_id, agent_name, model_used, latency_ms, retry_attempt, status, output_summary)
     VALUES ($1::uuid,$2,$3,$4,$5,$6,$7::jsonb)`,
    [runId, agentName, model, Math.max(0, Math.round(performance.now() - started)), retryAttempt, status, JSON.stringify({ ...(typeof summary === "object" && summary !== null ? summary : { result: summary }), ...(model.startsWith("gpt-") ? { reasoningEffort: "low" } : {}) })],
  );
}

export async function addAgentLogOutcome(pool: Pool, runId: string, agentName: string, summary: Record<string, unknown>) {
  await pool.query(
    `UPDATE agent_execution_logs SET output_summary=output_summary || $3::jsonb
     WHERE id=(SELECT id FROM agent_execution_logs WHERE run_id=$1::uuid AND agent_name=$2 ORDER BY created_at DESC LIMIT 1)`,
    [runId, agentName, JSON.stringify(summary)],
  );
}

export function structuredOutputSchema(schema: z.ZodType) {
  // Gemini's grammar compiler can reject bounded strings inside fixed-size arrays; validate bounds locally instead.
  return JSON.parse(JSON.stringify(z.toJSONSchema(schema), (key, value) =>
    ["$schema", "minLength", "maxLength", "minItems", "maxItems"].includes(key) || (key === "format" && value === "uri") ? undefined : value,
  )) as Record<string, unknown>;
}

function formatJsonSchemaHint(schema: Record<string, unknown>): string {
  try {
    return JSON.stringify(schema);
  } catch {
    return "";
  }
}

export function parseGroqJsonObjectPayload(rawText: string): unknown {
  const cleaned = stripReasoningBlocks(rawText.replace(/^[\s\S]*?<\/think>/i, ""))
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  const slice = start >= 0 && end > start ? cleaned.slice(start, end + 1) : cleaned;
  return JSON.parse(slice);
}

export async function invokeStructured<T>(input: {
  pool: Pool;
  runId: string;
  agentName: string;
  model: string;
  schema: z.ZodType<T>;
  messages: AgentMessage[];
  summary: (value: T) => Record<string, unknown>;
  retryAttempt?: number;
  fallbackModel?: string;
  onValidationFailure?: (output:unknown)=>T;
}): Promise<T> {
  const { pool, runId, agentName, model, schema, messages } = input;
  const retryAttempt = input.retryAttempt ?? 0;
  const outputSchema = structuredOutputSchema(schema);
  const attemptModel = async (modelId: string, fallback = false): Promise<T> => {
    const config = chatClientConfig(process.env, modelId);
    const isGroq = Boolean(config?.baseURL.includes("api.groq.com"));
    let conversation = isGroq
      ? [
          ...messages,
          [
            "system",
            `Return a single complete JSON object matching this exact JSON Schema (never truncate text mid-sentence): ${formatJsonSchemaHint(outputSchema)}`,
          ] as AgentMessage,
        ]
      : messages;
    for (let correction = 0; correction <= 1; correction++) {
      const started = performance.now();
      let usage: unknown = null;
      try {
        let response: { parsed: unknown; raw?: any };
        for (let rateAttempt = 0; rateAttempt <= 2; rateAttempt++) {
          try {
            if (isGroq && config) {
              // Groq strict json_schema (XGrammar) truncates string fields around ~1,460 chars; json_object + Zod preserves full completions.
              const invokeGroqCandidate = async (cfg: { apiKey: string; baseURL: string; model: string }) => {
                const isQwen = cfg.model.toLowerCase().includes("qwen");
                const groqClient = new ChatOpenAI({
                  model: cfg.model,
                  temperature: 0,
                  maxTokens: isQwen ? 850 : 1600,
                  timeout: 120_000,
                  maxRetries: 0,
                  apiKey: cfg.apiKey,
                  configuration: { baseURL: cfg.baseURL },
                  modelKwargs: { response_format: { type: "json_object" } },
                });
                return groqClient.invoke(conversation);
              };
              const rawMsg =
                groqApiKeys(process.env).length > 0
                  ? await runWithGroqPool(
                      {
                        model: modelId,
                        fallbackModels: resolveGroqEnrichModels().filter((m) => m !== modelId),
                      },
                      invokeGroqCandidate,
                    )
                  : await invokeGroqCandidate({ ...config, model: modelId });
              const rawText = extractModelTextContent(rawMsg.content);
              let parsedCandidate: unknown = null;
              try {
                parsedCandidate = parseGroqJsonObjectPayload(rawText);
              } catch {
                parsedCandidate = { __parseError: rawText.slice(0, 300) };
              }
              response = { parsed: parsedCandidate, raw: rawMsg };
            } else {
              response = await chat(modelId).withStructuredOutput(outputSchema, { name: "agent_output", method: "jsonSchema", strict: true, includeRaw: true }).invoke(conversation);
            }
            break;
          } catch (invokeErr: any) {
            const errMsg = invokeErr instanceof Error ? invokeErr.message : String(invokeErr || "");
            const status = invokeErr?.status ?? invokeErr?.lc_error_code;
            const isRateLimit = status === 429 || /\b429\b|rate limit|tokens per minute|try again in/i.test(errMsg);
            if (!isRateLimit || rateAttempt === 2) throw invokeErr;
            const matchSec = /try again in\s+(\d+(?:\.\d+)?)\s*s/i.exec(errMsg);
            const waitMs = matchSec ? Math.min(25_000, Math.max(2_000, Math.ceil(Number(matchSec[1]) * 1000) + 500)) : (rateAttempt + 1) * 7_000;
            await delay(waitMs);
          }
        }
        usage = response!.raw && "usage_metadata" in response!.raw ? response!.raw.usage_metadata : null;
        const parsed = schema.safeParse(response!.parsed);
        if (!parsed.success) {
          await logAgent(pool,runId,agentName,modelId,started,correction === 0 ? "retried" : "failed",retryAttempt,
            { validationAttempt:correction,error:parsed.error.message.slice(0,500),usage });
          if (correction === 1) {
            if(input.onValidationFailure){
              const safe=input.onValidationFailure(response!.parsed);
              await logAgent(pool,runId,agentName,modelId,started,"retried",retryAttempt,{...input.summary(safe),validationSanitized:true,usage});
              return safe;
            }
            throw parsed.error;
          }
          conversation = [...conversation,["human", `Your JSON response failed validation. Return corrected JSON only. Resolve each constraint: ${JSON.stringify(parsed.error.issues.map(({path,message})=>({path,message})))}`]];
          continue;
        }
        await logAgent(pool,runId,agentName,modelId,started,retryAttempt || correction || fallback ? "retried" : "success",retryAttempt,
          { ...input.summary(parsed.data),validationAttempt:correction,usage });
        return parsed.data;
      } catch (error) {
        if (!(error instanceof z.ZodError)) await logAgent(pool,runId,agentName,modelId,started,"failed",retryAttempt,
          { error:error instanceof Error ? error.message.slice(0,300) : "LLM call failed",usage });
        throw error;
      }
    }
    throw new Error("Structured response validation failed.");
  };
  try { return await attemptModel(model); }
  catch (error) {
    const fallback=input.fallbackModel;
    if (!fallback || fallback===model || !isChatModelConfigured(process.env,fallback)) throw error;
    return attemptModel(fallback,true);
  }
}

export function vectorLiteral(vector: number[]) {
  if (vector.length !== 1536 || vector.some((value) => !Number.isFinite(value))) throw new Error("The embedding provider returned an invalid 1536-dimensional vector.");
  return `[${vector.join(",")}]`;
}

export type EmbeddingPurpose = "document" | "query";

export function isEmbeddingConfigured() {
  return modelFor("embedding") === "text-embedding-3-small"
    ? Boolean(process.env.OPENAI_API_KEY)
    : modelFor("embedding") === "gemini-embedding-2" && Boolean(process.env.GEMINI_API_KEY);
}

async function requestOpenAIEmbeddings(texts: string[]): Promise<number[][]> {
  const response = await fetch("https://api.openai.com/v1/embeddings", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: "text-embedding-3-small", input: texts, dimensions: 1536 }),
    signal: AbortSignal.timeout(45_000),
  });
  if (!response.ok) throw new Error(response.status === 403
    ? "The OpenAI project does not have access to text-embedding-3-small. Enable this model for the project or configure a key with embedding access."
    : `OpenAI embeddings request failed (HTTP ${response.status}).`);
  const parsed = z.object({ data: z.array(z.object({ index: z.number().int(), embedding: z.array(z.number()) })) }).parse(await response.json());
  const ordered = parsed.data.sort((a, b) => a.index - b.index);
  if (ordered.length !== texts.length || ordered.some((item, index) => item.index !== index)) throw new Error("OpenAI returned an incomplete embedding batch.");
  return ordered.map(({ embedding }) => { vectorLiteral(embedding); return embedding; });
}

export function embeddingInput(text: string, purpose: EmbeddingPurpose) {
  return purpose === "document" ? `title: none | text: ${text}` : `task: search result | query: ${text}`;
}

async function requestGeminiEmbeddings(texts: string[], purpose: EmbeddingPurpose): Promise<number[][]> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelFor("embedding")}:batchEmbedContents`;
  const body = JSON.stringify({
    requests: texts.map((text) => ({
      model: `models/${modelFor("embedding")}`,
      content: { parts: [{ text: embeddingInput(text, purpose) }] },
      embedContentConfig: { outputDimensionality: 1536 },
    })),
  });
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(url, {
      method: "POST",
      headers: { "x-goog-api-key": process.env.GEMINI_API_KEY!, "Content-Type": "application/json" },
      body,
      signal: AbortSignal.timeout(45_000),
    });
    if (response.ok) {
      const parsed = z.object({ embeddings: z.array(z.object({ values: z.array(z.number()) }).passthrough()) }).passthrough().parse(await response.json());
      if (parsed.embeddings.length !== texts.length) throw new Error("Gemini returned an incomplete embedding batch.");
      return parsed.embeddings.map(({ values }) => {
        vectorLiteral(values);
        return values;
      });
    }
    const message = await response.text();
    if (response.status === 400 && texts.length > 1) {
      const middle = Math.ceil(texts.length / 2);
      return [
        ...await requestGeminiEmbeddings(texts.slice(0, middle), purpose),
        ...await requestGeminiEmbeddings(texts.slice(middle), purpose),
      ];
    }
    if (![429, 500, 502, 503, 504].includes(response.status) || attempt >= 3 || /per day|daily quota|limit:\s*0/i.test(message)) {
      throw new Error(`Gemini embeddings request failed (HTTP ${response.status}).`);
    }
    const retryAfter = Number(response.headers.get("retry-after"));
    const retryInBody = Number(/retry in\s+([\d.]+)s/i.exec(message)?.[1]);
    const waitMs = Number.isFinite(retryInBody) && retryInBody > 0
      ? retryInBody * 1000 + 250
      : Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 1000 * (2 ** attempt);
    await delay(Math.min(waitMs, 60_000));
  }
}

export async function embedTexts(
  texts: string[],
  trace?: { pool: Pool; runId: string; agentName: string },
  purpose: EmbeddingPurpose = "document",
): Promise<(number[] | null)[]> {
  if (!texts.length) return [];
  if (!isEmbeddingConfigured()) throw new Error("Configure the API key for the selected embedding model before ingestion.");
  const started = performance.now();
  try {
    const vectors: number[][] = [];
    for (let offset = 0; offset < texts.length; offset += 16) {
      const batch = texts.slice(offset, offset + 16);
      vectors.push(...await (modelFor("embedding") === "text-embedding-3-small" ? requestOpenAIEmbeddings(batch) : requestGeminiEmbeddings(batch, purpose)));
    }
    if (trace) await logAgent(trace.pool, trace.runId, trace.agentName, modelFor("embedding"), started, "success", 0, { inputCount: texts.length, vectorCount: vectors.length });
    return vectors;
  } catch (error) {
    if (trace) await logAgent(trace.pool, trace.runId, trace.agentName, modelFor("embedding"), started, "failed", 0, { inputCount: texts.length, error: error instanceof Error ? error.message.slice(0, 300) : "Embedding request failed" });
    throw error;
  }
}

export function trimChatHistoryForBudget(
  messages: Array<{ role: "user" | "assistant"; content: string }>,
  opts?: { maxHistoryChars?: number; latestTurnPrefix?: string; latestCap?: number },
): Array<["human" | "assistant", string]> {
  const maxHistoryChars = opts?.maxHistoryChars ?? 2_200;
  const latestCap = opts?.latestCap ?? 1_200;
  const recent = messages.slice(-6);
  if (recent.length === 0) return [];

  const out: Array<["human" | "assistant", string]> = [];
  let usedChars = 0;

  for (let i = recent.length - 1; i >= 0; i--) {
    const m = recent[i];
    const role: "human" | "assistant" = m.role === "assistant" ? "assistant" : "human";
    const isLatest = i === recent.length - 1;
    const perTurnCap = isLatest ? latestCap : role === "assistant" ? 420 : 500;
    const prefix = isLatest && role === "human" && opts?.latestTurnPrefix ? opts.latestTurnPrefix : "";
    const text = `${prefix}${m.content.trim().slice(0, perTurnCap)}`;

    if (!isLatest && usedChars + text.length > maxHistoryChars) break;
    usedChars += text.length;
    out.unshift([role, text]);
  }
  return out;
}

export function normalizeChatRateLimitError(err: unknown): Error {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  if (/413|429|ITPM|OTPM|TPM|rate[_\s-]*limit|Request too large|tokens per minute/i.test(msg)) {
    return new Error(
      "Groq per-minute input/output token quota (7K input / 1K output TPM) is temporarily busy — wait ~15–20 seconds and retry.",
    );
  }
  return err instanceof Error ? err : new Error(msg || "AI chat request failed.");
}

export async function invokeWithGroqCooldown<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err ?? "");
    const status = (err as any)?.status ?? (err as any)?.lc_error_code;
    const isQuota =
      status === 429 ||
      status === 413 ||
      /413|429|ITPM|OTPM|TPM|rate[_\s-]*limit|try again in/i.test(msg);
    if (!isQuota) throw err;
    const matchSec = /try again in\s+(\d+(?:\.\d+)?)\s*s/i.exec(msg);
    const waitMs = matchSec
      ? Math.min(12_000, Math.max(2_000, Math.ceil(Number(matchSec[1]) * 1000) + 400))
      : 4_500;
    await delay(waitMs);
    try {
      return await fn();
    } catch (retryErr) {
      throw normalizeChatRateLimitError(retryErr);
    }
  }
}

export type GroqModelLane = {
  laneId: string;
  apiKey: string;
  baseURL: string;
  model: string;
};

export const DEFAULT_GROQ_MULTI_MODELS = ["openai/gpt-oss-120b", "openai/gpt-oss-20b"] as const;

/** Resolves ordered distinct Groq models for high-throughput background pipelines. */
export function resolveGroqEnrichModels(env: NodeJS.ProcessEnv = process.env): string[] {
  const rawOverride = env.GROQ_BATCH_MODELS?.trim();
  const configuredFast = env.GROQ_MODEL?.trim() || modelFor("fast");
  const list = rawOverride
    ? rawOverride.split(",").map((s) => s.trim()).filter(Boolean)
    : [...DEFAULT_GROQ_MULTI_MODELS, configuredFast];
  return [...new Set(list)];
}

/** Parses Groq 429/413/404 errors into per-lane cooldown durations distinguishing TPM vs TPD limits. */
export function parseGroqCooldownMs(message: string): { isRateLimitOrModelDead: boolean; cooldownMs: number } {
  const isModelOrAuthDead =
    /\b(401|403|404)\b|model[_\s-]*not[_\s-]*found|decommissioned|invalid[_\s-]*api[_\s-]*key|does not exist/i.test(
      message,
    );
  if (isModelOrAuthDead) {
    return { isRateLimitOrModelDead: true, cooldownMs: 60 * 60_000 };
  }
  const isQuota =
    /413|429|ITPM|OTPM|TPM|TPD|RPM|RPD|tokens per day|requests per day|rate[_\s-]*limit|quota|try again in/i.test(
      message,
    );
  if (!isQuota) {
    return { isRateLimitOrModelDead: false, cooldownMs: 0 };
  }

  const waitMatch = message.match(
    /try again in\s+(?:(\d+(?:\.\d+)?)h)?\s*(?:(\d+(?:\.\d+)?)m(?!s))?\s*(?:(\d+(?:\.\d+)?)ms|(\d+(?:\.\d+)?)s)?/i,
  );
  let parsedMs = 0;
  if (waitMatch && (waitMatch[1] || waitMatch[2] || waitMatch[3] || waitMatch[4])) {
    const hours = Number(waitMatch[1] || 0);
    const mins = Number(waitMatch[2] || 0);
    const msecs = Number(waitMatch[3] || 0);
    const secs = Number(waitMatch[4] || 0);
    parsedMs = Math.ceil(hours * 3_600_000 + mins * 60_000 + secs * 1_000 + msecs) + 1_500;
  }

  const isDaily = /TPD|RPD|tokens per day|requests per day/i.test(message);
  if (isDaily) {
    return {
      isRateLimitOrModelDead: true,
      cooldownMs: Math.min(60 * 60_000, Math.max(5_000, parsedMs || 10 * 60_000)),
    };
  }
  return {
    isRateLimitOrModelDead: true,
    cooldownMs: Math.min(5 * 60_000, Math.max(5_000, parsedMs || 20_000)),
  };
}

/** Builds interleaved (model x Groq API key) lanes so requests balance across keys and independent model buckets. */
export function buildGroqModelLanes(
  env: NodeJS.ProcessEnv = process.env,
  models: string[] = resolveGroqEnrichModels(env),
): GroqModelLane[] {
  const keyConfigs = groqClientConfigs(env, models[0] || "openai/gpt-oss-120b");
  const lanes: GroqModelLane[] = [];
  for (const mdl of models) {
    for (let keyIdx = 0; keyIdx < keyConfigs.length; keyIdx++) {
      const cfg = keyConfigs[keyIdx];
      lanes.push({
        laneId: `groq-k${keyIdx}:${mdl}`,
        apiKey: cfg.apiKey,
        baseURL: cfg.baseURL,
        model: mdl,
      });
    }
  }
  return lanes;
}

const groqLaneCooldowns = new Map<string, number>();
let groqRoundRobinCursor = 0;

function laneCooldownKey(apiKey: string, model: string): string {
  return `${apiKey.slice(-10)}:${model}`;
}

/**
 * Executes an LLM call across all configured Groq API keys (and optional fallback models),
 * skipping keys currently in cooldown and immediately failing over on 429/413/TPM pressure.
 */
export async function runWithGroqPool<T>(
  options: {
    model: string;
    fallbackModels?: string[];
    offset?: number;
    env?: NodeJS.ProcessEnv;
  },
  fn: (cfg: { apiKey: string; baseURL: string; model: string }) => Promise<T>,
): Promise<T> {
  const env = options.env ?? process.env;
  const candidateModels = [...new Set([options.model, ...(options.fallbackModels ?? [])].filter(Boolean))];
  const lanes: GroqModelLane[] = [];
  for (const mdl of candidateModels) {
    const keyCfgs = groqClientConfigs(env, mdl);
    if (keyCfgs.length > 0) {
      const start = ((options.offset ?? groqRoundRobinCursor++) % keyCfgs.length + keyCfgs.length) % keyCfgs.length;
      for (let i = 0; i < keyCfgs.length; i++) {
        const cfg = keyCfgs[(start + i) % keyCfgs.length];
        lanes.push({ laneId: `pool-${i}:${mdl}`, apiKey: cfg.apiKey, baseURL: cfg.baseURL, model: mdl });
      }
    }
  }

  if (lanes.length === 0) {
    const single = chatClientConfig(env, options.model);
    if (!single) throw new Error("Configure GROQ_API_KEY (or LLM credentials) to run AI completions.");
    return fn({ apiKey: single.apiKey, baseURL: single.baseURL, model: options.model });
  }

  const now = Date.now();
  const ready = lanes.filter((l) => (groqLaneCooldowns.get(laneCooldownKey(l.apiKey, l.model)) ?? 0) <= now);
  const ordered =
    ready.length > 0
      ? ready
      : [...lanes].sort(
          (a, b) =>
            (groqLaneCooldowns.get(laneCooldownKey(a.apiKey, a.model)) ?? 0) -
            (groqLaneCooldowns.get(laneCooldownKey(b.apiKey, b.model)) ?? 0),
        );

  let lastErr: unknown = null;
  for (const lane of ordered) {
    try {
      const res = await fn({ apiKey: lane.apiKey, baseURL: lane.baseURL, model: lane.model });
      groqLaneCooldowns.delete(laneCooldownKey(lane.apiKey, lane.model));
      return res;
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err ?? "");
      const parsed = parseGroqCooldownMs(msg);
      if (parsed.isRateLimitOrModelDead) {
        groqLaneCooldowns.set(laneCooldownKey(lane.apiKey, lane.model), Date.now() + parsed.cooldownMs);
        continue;
      }
      throw err;
    }
  }
  throw normalizeChatRateLimitError(lastErr);
}

export const RFP_GEMINI_DEFAULT_MODEL = "gemini-3.5-flash-lite";
const RFP_GEMINI_OPENAI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai";
const rfpGeminiCooldowns = new Map<string, number>();
let rfpGeminiCursor = 0;

export function resetRfpGeminiCooldownForTest() {
  rfpGeminiCooldowns.clear();
  rfpGeminiCursor = 0;
}

export function rfpGeminiApiKeys(env: NodeJS.ProcessEnv = process.env): string[] {
  const numbered = Object.keys(env)
    .map((k) => {
      const m = k.match(/^RFP_GEMINI_API_KEY_(\d+)$/);
      return m ? { idx: Number.parseInt(m[1], 10), val: env[k] } : null;
    })
    .filter((x): x is { idx: number; val: string | undefined } => x !== null && Number.isFinite(x.idx))
    .sort((a, b) => a.idx - b.idx)
    .map((x) => x.val);

  const raw = [
    env.RFP_GEMINI_API_KEY,
    ...numbered,
    ...(env.RFP_GEMINI_API_KEYS ? env.RFP_GEMINI_API_KEYS.split(",") : []),
    ...(env.RFP_GEMINI_KEYS ? env.RFP_GEMINI_KEYS.split(",") : []),
  ];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const key = (item ?? "").trim();
    if (key && !seen.has(key)) {
      seen.add(key);
      out.push(key);
    }
  }
  return out;
}

export function rfpGeminiClientConfigs(
  env: NodeJS.ProcessEnv = process.env,
): Array<{ apiKey: string; baseURL: string; model: string }> {
  const keys = rfpGeminiApiKeys(env);
  if (keys.length === 0) return [];
  const model = (env.RFP_GEMINI_MODEL ?? RFP_GEMINI_DEFAULT_MODEL).trim() || RFP_GEMINI_DEFAULT_MODEL;
  const baseURL = (env.RFP_GEMINI_BASE_URL ?? RFP_GEMINI_OPENAI_BASE_URL).trim().replace(/\/+$/, "");
  return keys.map((apiKey) => ({ apiKey, baseURL, model }));
}

export function resolveRfpGeminiConfig(
  env: NodeJS.ProcessEnv = process.env,
): { apiKey: string; baseURL: string; model: string } | null {
  return rfpGeminiClientConfigs(env)[0] ?? null;
}

export function isRfpLlmConfigured(
  env: NodeJS.ProcessEnv = process.env,
  groqFallbackModel = modelFor("fast"),
): boolean {
  return rfpGeminiClientConfigs(env).length > 0 || chatClientConfig(env, groqFallbackModel) !== null;
}

function classifyRfpGeminiCooldownMs(err: unknown): number {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  const status = (err as any)?.status ?? (err as any)?.lc_error_code;
  if (
    status === 401 ||
    status === 403 ||
    status === 404 ||
    /\b(401|403|404)\b|not available to new users|api[_\s-]*key|per day|daily|RPD/i.test(msg)
  ) {
    return 10 * 60_000;
  }
  if (status === 429 || /429|RESOURCE_EXHAUSTED|quota|rate[_\s-]*limit|500|502|503|504|timeout/i.test(msg)) {
    return 60_000;
  }
  return 15_000;
}

/**
 * RFP-only LLM runner: round-robins and fails over across all configured Gemini keys
 * (`RFP_GEMINI_API_KEY`, `RFP_GEMINI_API_KEY_2..N`, `RFP_GEMINI_API_KEYS`) using `gemini-3.5-flash-lite`,
 * and automatically falls back to Groq (`runWithGroqPool`) if every Gemini key fails or cools down.
 */
export async function runRfpModelWithFallback<T>(
  options: {
    groqModel: string;
    groqFallbackModels?: string[];
    offset?: number;
    env?: NodeJS.ProcessEnv;
  },
  fn: (cfg: { apiKey: string; baseURL: string; model: string; provider: "gemini" | "groq" }) => Promise<T>,
): Promise<T> {
  const env = options.env ?? process.env;
  const geminiCfgs = rfpGeminiClientConfigs(env);

  if (geminiCfgs.length > 0) {
    const start = ((options.offset ?? rfpGeminiCursor++) % geminiCfgs.length + geminiCfgs.length) % geminiCfgs.length;
    const ordered = Array.from({ length: geminiCfgs.length }, (_, i) => geminiCfgs[(start + i) % geminiCfgs.length]);
    const now = Date.now();
    const ready = ordered.filter((cfg) => (rfpGeminiCooldowns.get(`${cfg.apiKey.slice(-10)}:${cfg.model}`) ?? 0) <= now);

    for (const cfg of ready) {
      const cooldownKey = `${cfg.apiKey.slice(-10)}:${cfg.model}`;
      try {
        const result = await fn({
          apiKey: cfg.apiKey,
          baseURL: cfg.baseURL,
          model: cfg.model,
          provider: "gemini",
        });
        rfpGeminiCooldowns.delete(cooldownKey);
        return result;
      } catch (geminiErr) {
        const msg = geminiErr instanceof Error ? geminiErr.message : String(geminiErr ?? "");
        rfpGeminiCooldowns.set(cooldownKey, Date.now() + classifyRfpGeminiCooldownMs(geminiErr));
        console.warn(`[RFP LLM] Gemini (${cfg.model} ···${cfg.apiKey.slice(-4)}) failed (${msg.slice(0, 140)}), trying next key/Groq.`);
      }
    }
  }

  return await runWithGroqPool(
    {
      model: options.groqModel,
      fallbackModels: options.groqFallbackModels,
      offset: options.offset,
      env,
    },
    (cfg) => fn({ ...cfg, provider: "groq" }),
  );
}

/** Incrementally removes `<think>...</think>` reasoning blocks across streaming text chunks. */
export function stripThinkingStreamChunk(
  chunk: string,
  state: { inThink: boolean; carry: string },
  flushFinal = false,
): string {
  const combined = `${state.carry}${chunk}`;
  const combinedLower = combined.toLowerCase();
  state.carry = "";
  let out = "";
  let idx = 0;

  while (idx < combined.length) {
    if (state.inThink) {
      const closeIdx = combinedLower.indexOf("</think>", idx);
      if (closeIdx === -1) {
        if (!flushFinal && combined.length - idx > 8) {
          state.carry = combined.slice(-8);
        } else if (!flushFinal) {
          state.carry = combined.slice(idx);
        }
        break;
      }
      state.inThink = false;
      idx = closeIdx + 8;
      continue;
    }

    const openIdx = combinedLower.indexOf("<think>", idx);
    if (openIdx === -1) {
      if (!flushFinal) {
        const partialPos = combinedLower.lastIndexOf("<");
        if (partialPos >= idx && "<think>".startsWith(combinedLower.slice(partialPos))) {
          out += combined.slice(idx, partialPos);
          state.carry = combined.slice(partialPos);
          break;
        }
      }
      out += combined.slice(idx);
      break;
    }

    out += combined.slice(idx, openIdx);
    state.inThink = true;
    idx = openIdx + 7;
  }

  return out;
}
