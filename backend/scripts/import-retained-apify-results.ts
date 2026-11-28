import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import { parseProfilePage } from "../src/workers/linkedin-ingestion-worker.js";
import type { CorpusPost } from "../src/lib/agents/signal-harvester.js";
import { harvestPosts } from "../src/lib/agents/signal-harvester.js";
import { isChatModelConfigured } from "../src/lib/llm.js";

const actor = "apimaestro~linkedin-profile-posts";
// shortcut: this recovery import is fixed to the Nov 18 retained run window; replace the bounds before reusing it for another import.
const runStartedAfter = "2026-11-18T11:40:00.000Z";
const runStartedBefore = "2026-11-18T12:05:00.000Z";
const batchSize = 20;

function threeMonthsAgo(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now).map(({ type, value }) => [type, value]));
  let year = Number(parts.year);
  let month = Number(parts.month);
  const day = Number(parts.day);
  const monthIndex = month - 1 - 3;
  year += Math.floor(monthIndex / 12);
  month = (monthIndex % 12 + 12) % 12 + 1;
  const cutoffDay = Math.min(day, new Date(Date.UTC(year, month, 0)).getUTCDate());
  return new Date(`${year}-${String(month).padStart(2, "0")}-${String(cutoffDay).padStart(2, "0")}T00:00:00+05:30`);
}

assert.equal(threeMonthsAgo(new Date("2026-11-19T12:00:00.000Z")).toISOString(), "2026-08-18T18:30:00.000Z");

const token = process.env.APIFY_API_TOKEN;
if (!token || !process.env.DATABASE_URL || !process.env.GEMINI_API_KEY || !isChatModelConfigured()) {
  throw new Error("APIFY_API_TOKEN, DATABASE_URL, Gemini embeddings, and chat LLM credentials must be configured.");
}

const headers = { Authorization: `Bearer ${token}` };
async function apifyJson(url: string) {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`Retained Apify data request failed (HTTP ${response.status}).`);
  return response.json() as Promise<Record<string, any>>;
}

const runList = await apifyJson(`https://api.apify.com/v2/acts/${actor}/runs?desc=1&limit=100`);
const retainedRuns = (runList.data?.items ?? []).filter((run: Record<string, any>) =>
  run.status === "SUCCEEDED" && run.startedAt >= runStartedAfter && run.startedAt <= runStartedBefore,
);
if (!retainedRuns.length) throw new Error("No completed retained Apify runs matched the original import window.");

const collected: CorpusPost[] = [];
for (let index = 0; index < retainedRuns.length; index += 5) {
  const batch = await Promise.all(retainedRuns.slice(index, index + 5).map(async (run: Record<string, any>) => {
    const [inputResult, itemsResult] = await Promise.all([
      apifyJson(`https://api.apify.com/v2/key-value-stores/${run.defaultKeyValueStoreId}/records/INPUT`),
      apifyJson(`https://api.apify.com/v2/datasets/${run.defaultDatasetId}/items?format=json&clean=true&limit=1000`),
    ]);
    const username = String(inputResult.username ?? "").trim();
    const items = Array.isArray(itemsResult) ? itemsResult : [];
    return username && items.length ? parseProfilePage(items, username).posts : [];
  }));
  collected.push(...batch.flat());
}

const cutoff = threeMonthsAgo();
const now = Date.now();
const unique = new Map<string, CorpusPost>();
for (const post of collected) {
  const posted = post.posted_at ? Date.parse(post.posted_at) : Number.NaN;
  if (Number.isFinite(posted) && posted >= cutoff.getTime() && posted <= now) {
    const previous = unique.get(post.urn);
    unique.set(post.urn, previous ? {
      ...post,
      tracked_usernames: [...new Set([...previous.tracked_usernames, ...post.tracked_usernames])],
    } : post);
  }
}
const posts = [...unique.values()];
if (!posts.length) throw new Error("No unique dated posts from the retained runs fall inside the three-month window.");

const ssl = process.env.DATABASE_SSL === "true"
  ? { rejectUnauthorized: true, ...(process.env.DATABASE_SSL_CA_FILE ? { ca: await readFile(process.env.DATABASE_SSL_CA_FILE, "utf8") } : {}) }
  : undefined;
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl, max: 3, connectionTimeoutMillis: 5_000 });
const runId = randomUUID();
let saved = 0;
try {
  const active = await pool.query("SELECT 1 FROM linkedin_corpus_sync_runs WHERE status IN ('QUEUED','RUNNING') LIMIT 1");
  if (active.rowCount) throw new Error("A corpus collection is already active; retained import stopped before writing.");
  await pool.query(
    `UPDATE linkedin_posts_corpus AS corpus SET tracked_usernames = ARRAY(
       SELECT DISTINCT username FROM unnest(corpus.tracked_usernames || imported.tracked_usernames) AS names(username) ORDER BY username
     ) FROM jsonb_to_recordset($1::jsonb) AS imported(urn text, tracked_usernames text[]) WHERE corpus.urn = imported.urn`,
    [JSON.stringify(posts.map(({ urn, tracked_usernames }) => ({ urn, tracked_usernames })))],
  );
  const existing = await pool.query<{ urn: string }>("SELECT urn FROM linkedin_posts_corpus WHERE urn = ANY($1::text[])", [posts.map(({ urn }) => urn)]);
  const present = new Set(existing.rows.map(({ urn }) => urn));
  const pending = posts.filter(({ urn }) => !present.has(urn));
  const sourceCount = collected.length;
  await pool.query(
    "INSERT INTO linkedin_corpus_sync_runs (run_id, owner_oid, status, max_results, lookback_days) VALUES ($1::uuid,'retained-apify-import','RUNNING',$2,90)",
    [runId, sourceCount],
  );
  saved = present.size;
  for (let offset = 0; offset < pending.length; offset += batchSize) {
    const batch = pending.slice(offset, offset + batchSize);
    const result = await harvestPosts(pool, runId, batch);
    saved += result.inserted;
    await pool.query("UPDATE linkedin_corpus_sync_runs SET results_saved = $2 WHERE run_id = $1::uuid", [runId, saved]);
    console.log(`Imported ${saved}/${posts.length} unique in-window posts.`);
  }
  await pool.query(
    "UPDATE linkedin_corpus_sync_runs SET status='SUCCEEDED', warning=$2, completed_at=now() WHERE run_id=$1::uuid",
    [runId, `Reused ${sourceCount} retained Apify result rows from ${retainedRuns.length} completed runs; no new Apify runs were started.`],
  );
  const counts = await pool.query<{ total: string; relevant: string }>(
    "SELECT count(*)::text AS total, count(*) FILTER (WHERE is_relevant)::text AS relevant FROM linkedin_posts_corpus",
  );
  console.log(JSON.stringify({ importedUniquePosts: posts.length - present.size, alreadyPresent: present.size, uniqueInWindow: posts.length, retainedRuns: retainedRuns.length, corpusTotal: counts.rows[0].total, corpusRelevant: counts.rows[0].relevant }));
} catch (error) {
  if (saved || error instanceof Error) {
    await pool.query(
      "UPDATE linkedin_corpus_sync_runs SET status='FAILED', results_saved=$2, error=$3, completed_at=now() WHERE run_id=$1::uuid AND status='RUNNING'",
      [runId, saved, error instanceof Error ? error.message.slice(0, 1000) : "Retained Apify import failed."],
    ).catch(() => undefined);
  }
  throw error;
} finally {
  await pool.end();
}
