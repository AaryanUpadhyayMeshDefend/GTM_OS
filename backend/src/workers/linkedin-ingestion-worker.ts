import {assertRunActive} from "../lib/agents/cancellation.js";
import {getRunContext} from "../lib/agents/run-context.js";
import { EditorialOptionsSchema } from "../lib/agents/editorial.js";
import { useTextRetrieval } from "../lib/agents/retrieval.js";
import { createHash, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { Pool } from "pg";
import { PgBoss } from "pg-boss";
import { z } from "zod";
import { getTejasDraftReadiness, runLinkedInPipeline } from "../lib/agents/linkedin-graph.js";
import { CorpusPostSchema, harvestPosts, linkedinAuthorUsername } from "../lib/agents/signal-harvester.js";
import { isEmbeddingConfigured, isChatModelConfigured, modelFor } from "../lib/llm.js";
import { indexQueuedCorpusPosts } from "../lib/agents/corpus-index.js";
import { HookFormulaIdSchema } from "../lib/agents/linkedin-formulas.js";
import { loadBrandBrain, SHARED_WORKSPACE_OID } from "../services/knowledge-brain.js";

const ingestionQueue = "linkedin-corpus-ingestion";
const draftQueue = "linkedin-founder-drafts";
const weeklyBriefQueue = "linkedin-weekly-market-briefs";
export const linkedinDraftRequestSchema = z.object({ profileUrl: z.string().url(), postId: z.string().min(1).max(500) }).strict();
export const linkedinStudioDraftRequestSchema = z.object({
  selectedSavedPostIds: z.array(z.string().trim().min(1).max(500)).max(10).default([]),
  handoffSessionId:z.string().uuid().optional(),
  authorProfileId:z.string().uuid().nullable().optional(),
  contextPostId: z.string().trim().min(1).max(500).optional(),
  userPrompt: z.string().trim().max(4000).default(""),
  editorialOptions: EditorialOptionsSchema.default(() => EditorialOptionsSchema.parse({})),
}).strict().superRefine((value, context) => {
  if (!value.selectedSavedPostIds.length && !value.contextPostId && !value.userPrompt) {
    context.addIssue({ code: "custom", message: "Select a post or enter a writing direction." });
  }
  if (new Set(value.selectedSavedPostIds).size !== value.selectedSavedPostIds.length) {
    context.addIssue({ code: "custom", path: ["selectedSavedPostIds"], message: "Saved post selections must be unique." });
  }
  if (value.selectedSavedPostIds.length + (value.contextPostId && !value.selectedSavedPostIds.includes(value.contextPostId) ? 1 : 0) > 10) {
    context.addIssue({ code: "custom", message: "Select no more than 10 posts including the feed post." });
  }
});
const syncJobSchema = z.object({
  runId: z.string().uuid(), ownerOid: z.string().min(1).max(300),
  profileUsernames: z.array(z.string().min(1).max(300)).max(100).optional(),
}).strict();
const legacyDraftJobSchema = syncJobSchema.extend({ profileUrl: z.string().url(), postId: z.string().min(1).max(500) }).strict();
const studioDraftJobSchema = syncJobSchema.extend({
  studio: z.literal(true), ...linkedinStudioDraftRequestSchema.shape,
  formulaSelectionRequired: z.boolean().default(false),
  selectedHookFormulaId: HookFormulaIdSchema.optional(),
}).strict();
const draftJobSchema = z.union([legacyDraftJobSchema, studioDraftJobSchema]);

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function firstString(...values: unknown[]) {
  return values.find((value): value is string => typeof value === "string" && Boolean(value.trim()))?.trim() ?? "";
}

function count(...values: unknown[]) {
  for (const value of values) {
    const number = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
    if (Number.isFinite(number) && number > 0) return Math.floor(number);
  }
  return 0;
}

function profileUsername(value: string) {
  try {
    const url = new URL(value);
    if (!["linkedin.com","www.linkedin.com"].includes(url.hostname.toLowerCase())) return "";
    const match = url.pathname.match(/^\/in\/([^/]+)\/?$/i);
    return match?.[1]?.toLowerCase() ?? "";
  } catch { return ""; }
}

function profilePost(value: unknown, targetUsername: string) {
  const item = record(value);
  const author = record(item.author);
  const posted = record(item.posted_at ?? item.postedAt);
  const authorProfile = firstString(author.profile_url, author.profileUrl, item.author_profile_url, item.authorProfileUrl);
  const authorUsername = linkedinAuthorUsername(authorProfile,targetUsername);
  const authorName = firstString(author.name, `${firstString(author.first_name, author.firstName)} ${firstString(author.last_name, author.lastName)}`.trim(), item.author_name, item.authorName) || "LinkedIn member";
  const text = firstString(item.text, item.post_text, item.postText, item.content);
  const requestedType = firstString(item.post_type, item.postType).toLowerCase();
  const mediaType = firstString(record(item.media).type, item.media_type).toLowerCase();
  const postType = /repost|reshare/.test(requestedType) || item.is_repost === true || Boolean(item.reshared_post)
    ? "repost"
    : /article/.test(requestedType) || Object.keys(record(item.article)).length > 0 ? "article"
      : /video/.test(requestedType) || /video/.test(mediaType) ? "video"
        : /image|photo|document/.test(requestedType) || Array.isArray(record(item.media).images) || Array.isArray(item.images) ? "image" : "text";
  const url = firstString(item.post_url, item.postUrl, item.url, item.linkedin_url, item.linkedinUrl);
  const postedValue = posted.timestamp ?? posted.date ?? item.published_at ?? item.publishedAt ?? item.created_at ?? item.createdAt;
  const parsedDate = typeof postedValue === "number" ? new Date(postedValue < 10_000_000_000 ? postedValue * 1000 : postedValue) : new Date(String(postedValue ?? ""));
  const postedAt = Number.isNaN(parsedDate.getTime()) ? null : parsedDate.toISOString();
  const urn = firstString(item.full_urn, item.urn, item.activity_urn, item.activityUrn, item.id, item.post_id, item.postId)
    || `urn:linkedin:sha256:${createHash("sha256").update(`${authorUsername}\n${url}\n${postedAt ?? ""}\n${text}`).digest("hex")}`;
  const media = record(item.media);
  const imageValues = Array.isArray(media.images) ? media.images : Array.isArray(item.images) ? item.images : [];
  const article = record(item.article);
  const document = record(item.document);
  const stats = record(item.stats);
  const likes = count(stats.likes, stats.like, stats.total_reactions, item.likes, item.likeCount);
  const comments = count(stats.comments, item.comments, item.commentCount);
  const reposts = count(stats.reposts, stats.reshare, item.reposts, item.repostCount);
  const ageHours = postedAt ? Math.max(1, (Date.now() - Date.parse(postedAt)) / 3_600_000) : Number.POSITIVE_INFINITY;
  const engagementVelocity = Number.isFinite(ageHours) ? (likes + comments * 2 + reposts * 3) / ageHours : 0;
  const mediaUrls = [...imageValues.map((image) => typeof image === "string" ? image : firstString(record(image).url, record(image).image_url, record(image).imageUrl)), media.url, media.thumbnail, article.url, article.thumbnail, document.url, document.thumbnail]
    .filter((image): image is string => typeof image === "string" && /^https:\/\//i.test(image)).slice(0, 30);
  return CorpusPostSchema.parse({
    urn,
    author_username: authorUsername,
    tracked_usernames: [targetUsername.toLowerCase()],
    author_name: authorName,
    author_headline: firstString(author.headline, author.job_title, author.jobTitle, item.author_headline, item.authorHeadline).slice(0, 2000),
    post_type: postType,
    raw_text: text,
    url: /^https:\/\//i.test(url) ? url : "",
    likes,
    comments,
    reposts,
    engagement_velocity: engagementVelocity,
    posted_at: postedAt,
    media: mediaUrls,
    source_payload: item,
  });
}

type ProfilePage = { posts: ReturnType<typeof profilePost>[]; paginationToken: string; resultCount: number };

export function parseProfilePage(values: unknown[], username: string): ProfilePage {
  const rawPosts: unknown[] = [];
  let paginationToken = "";
  for (const value of values) {
    const item = record(value);
    const data = record(item.data);
    const posts = Array.isArray(data.posts) ? data.posts : Array.isArray(item.posts) ? item.posts : [item];
    rawPosts.push(...posts);
    paginationToken = firstString(data.pagination_token, data.paginationToken, item.pagination_token, item.paginationToken) || paginationToken;
  }
  return { posts: rawPosts.map((post) => profilePost(post, username)).filter((post) => post !== null), paginationToken, resultCount: rawPosts.length };
}

export function distributePageBudgets(activeProfiles: number, remainingResults: number, maxPageSize = 100) {
  if (activeProfiles < 1 || remainingResults < 1 || maxPageSize < 1) return [];
  const allocation = Math.min(remainingResults, activeProfiles * maxPageSize);
  const pageCount = Math.min(activeProfiles, allocation);
  const pageBudget = Math.floor(allocation / pageCount);
  const unallocated = allocation - pageBudget * pageCount;
  return Array.from({ length: pageCount }, (_, index) => pageBudget + (index < unallocated ? 1 : 0));
}

function kolkataDate(date: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return [Number(values.year), Number(values.month), Number(values.day)];
}

function threeMonthsAgo() {
  const [year, month, day] = kolkataDate(new Date());
  const monthIndex = month - 1 - 3;
  const cutoffYear = year + Math.floor(monthIndex / 12);
  const cutoffMonth = (monthIndex % 12 + 12) % 12;
  const cutoffDay = Math.min(day, new Date(Date.UTC(cutoffYear, cutoffMonth + 1, 0)).getUTCDate());
  return new Date(`${cutoffYear}-${String(cutoffMonth + 1).padStart(2, "0")}-${String(cutoffDay).padStart(2, "0")}T00:00:00+05:30`);
}

function yesterdayKolkataMidnight() {
  const [year, month, day] = kolkataDate(new Date());
  const yesterday = new Date(Date.UTC(year, month - 1, day - 1)).toISOString().slice(0, 10);
  return new Date(`${yesterday}T00:00:00+05:30`);
}

async function fetchProfilePosts(username: string, pageNumber: number, paginationToken: string, limit: number) {
  const token = process.env.APIFY_API_TOKEN;
  if (!token) throw new Error("APIFY_API_TOKEN is not configured.");
  const actor = process.env.LINKEDIN_PROFILE_POSTS_ACTOR_ID || "apimaestro~linkedin-profile-posts";
  const startedResponse = await fetch(`https://api.apify.com/v2/acts/${encodeURIComponent(actor)}/runs`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ username, page_number: pageNumber, limit, ...(paginationToken ? { pagination_token: paginationToken } : {}) }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!startedResponse.ok) throw new Error(`Apify could not start a LinkedIn profile run (HTTP ${startedResponse.status}).`);
  const started = record(record(await startedResponse.json()).data);
  const runId = firstString(started.id);
  if (!runId) throw new Error("Apify returned an incomplete profile run response.");
  let status = firstString(started.status);
  let datasetId = firstString(started.defaultDatasetId);
  const deadline = Date.now() + 10 * 60_000;
  while (status !== "SUCCEEDED" && Date.now() < deadline) {
    if (["FAILED", "ABORTED", "TIMED-OUT"].includes(status)) throw new Error(`Apify profile run ended with status ${status}.`);
    await delay(3000);
    const statusResponse = await fetch(`https://api.apify.com/v2/actor-runs/${encodeURIComponent(runId)}`, {
      headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000),
    });
    if (!statusResponse.ok) throw new Error(`Could not check the Apify profile run (HTTP ${statusResponse.status}).`);
    const data = record(record(await statusResponse.json()).data);
    status = firstString(data.status);
    datasetId = firstString(data.defaultDatasetId) || datasetId;
  }
  if (status !== "SUCCEEDED" || !datasetId) throw new Error("Apify did not finish with a usable profile dataset.");
  const datasetResponse = await fetch(`https://api.apify.com/v2/datasets/${encodeURIComponent(datasetId)}/items?format=json&clean=true`, {
    headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30_000),
  });
  if (!datasetResponse.ok) throw new Error(`Could not load the Apify profile dataset (HTTP ${datasetResponse.status}).`);
  const values: unknown = await datasetResponse.json();
  if (!Array.isArray(values)) throw new Error("Apify returned an unexpected profile dataset format.");
  const page = parseProfilePage(values, username);
  if (page.resultCount > limit) throw new Error("Apify returned more profile results than the requested page cap.");
  return page;
}

async function startCorpusSync(
  boss: PgBoss,
  pool: Pool,
  ownerOid: string,
  mode: "backfill" | "daily" = "backfill",
  options?: { profileUsernames?: string[]; maxResults?: number },
) {
  if (!process.env.APIFY_API_TOKEN) throw new Error("APIFY_API_TOKEN is not configured.");
  if (!isChatModelConfigured(process.env, modelFor("fast"))) throw new Error("Configure credentials for the selected chat model.");
  if (!useTextRetrieval() && !isEmbeddingConfigured()) throw new Error("Embedding credentials must be configured before starting an Apify sync.");
  const resultLimit = Math.min(1000, Math.max(1, Number(process.env.LINKEDIN_INGESTION_MAX_RESULTS) || 1000));
  const allTargets = await pool.query<{ username: string }>(
    `SELECT watch.username FROM account_watchlist watch
     WHERE watch.is_founder=true OR EXISTS (
       SELECT 1 FROM people_tracker_targets target WHERE target.active=true AND target.username=watch.username
     ) ORDER BY watch.username`,
  );
  const usernames = options?.profileUsernames;
  if (usernames && new Set(usernames).size !== usernames.length) throw new Error("Resume profile list contains duplicates.");
  const available = new Set(allTargets.rows.map(({ username }) => username));
  if (usernames?.some((username) => !available.has(username))) throw new Error("Resume profile list contains a profile that is not actively tracked.");
  const targets = usernames ? allTargets.rows.filter(({ username }) => usernames.includes(username)) : allTargets.rows;
  const resultCap = Math.min(resultLimit, Math.max(1, Math.floor(options?.maxResults ?? resultLimit)));
  if (!targets.length) throw new Error("There are no LinkedIn profiles to collect.");
  if (targets.length > resultCap) throw new Error("The configured Apify result cap is lower than the number of tracked profiles.");
  const dailyPerProfile = Math.min(100, Math.max(1, Number(process.env.LINKEDIN_CORPUS_DAILY_LIMIT_PER_PROFILE) || 10));
  const maxResults = mode === "daily" ? Math.min(resultCap, targets.length * dailyPerProfile) : resultCap;
  const lookbackDays = mode === "daily" ? 1 : 90;
  const runId = randomUUID();
  try {
    await pool.query(
      "INSERT INTO linkedin_corpus_sync_runs (run_id, owner_oid, status, max_results, lookback_days) VALUES ($1::uuid,$2,'QUEUED',$3,$4)",
      [runId, ownerOid, maxResults, lookbackDays],
    );
  } catch (error) {
    if (record(error).code === "23505") throw new Error("A LinkedIn corpus sync is already queued or running.");
    throw error;
  }
  const jobId = await boss.send(ingestionQueue, { runId, ownerOid, ...(usernames ? { profileUsernames: usernames } : {}) });
  if (!jobId) {
    await pool.query("UPDATE linkedin_corpus_sync_runs SET status = 'FAILED', error = 'Queue rejected the job', completed_at = now() WHERE run_id = $1::uuid", [runId]);
    throw new Error("The LinkedIn corpus sync could not be queued.");
  }
  return { runId, status: "QUEUED", mode, profileCount: targets.length, maxResults, estimatedMaxCostUsd: Math.round(maxResults * 0.005 * 100) / 100 };
}

export async function enqueueLinkedInCorpusSync(jobBoss: PgBoss, database: Pool, ownerOid: string) {
  return startCorpusSync(jobBoss, database, ownerOid);
}

export async function enqueueFailedCorpusSyncResume(jobBoss: PgBoss, database: Pool, ownerOid: string) {
  const previous = await database.query<{ created_at: Date }>(
    "SELECT created_at FROM linkedin_corpus_sync_runs WHERE status='FAILED' ORDER BY created_at DESC LIMIT 1",
  );
  if (!previous.rowCount) throw new Error("There is no failed corpus sync to resume.");
  const unfinished = await database.query<{ username: string }>(
    `SELECT watch.username FROM account_watchlist watch
     WHERE (watch.is_founder=true OR EXISTS (
       SELECT 1 FROM people_tracker_targets target WHERE target.active=true AND target.username=watch.username
     )) AND (watch.last_synced_at IS NULL OR watch.last_synced_at < $1)
     ORDER BY watch.username`, [previous.rows[0].created_at],
  );
  if (!unfinished.rowCount) throw new Error("All profiles in the failed corpus sync are already complete.");
  return startCorpusSync(jobBoss, database, ownerOid, "backfill", {
    profileUsernames: unfinished.rows.map(({ username }) => username),
    maxResults: 300,
  });
}

export async function enqueueTejasDraft(jobBoss: PgBoss, database: Pool, ownerOid: string, value: unknown) {
  const { profileUrl, postId } = linkedinDraftRequestSchema.parse(value);
  const readiness = await getTejasDraftReadiness(database);
  if (!readiness.draftingConfigured) throw new Error(`Tejas drafting is fail-closed: ${readiness.draftingBlockers.join("; ")}.`);
  const post = await database.query<{ profile_url: string; post_id: string }>(
    "SELECT profile_url, post_id FROM people_tracker_posts WHERE profile_url = $1 AND post_id = $2",
    [profileUrl, postId],
  );
  if (!post.rowCount) throw new Error("The selected LinkedIn post is no longer available.");
  const runId = randomUUID();
  const jobId = await jobBoss.send(draftQueue, { runId, ownerOid, profileUrl, postId });
  if (!jobId) throw new Error("The Tejas draft pipeline could not be queued.");
  return { runId, status: "QUEUED" };
}

export async function enqueueTejasStudioDraft(jobBoss: PgBoss, database: Pool, ownerOid: string, value: unknown) {
  const request = linkedinStudioDraftRequestSchema.parse(value);
  // Formula selection is a Studio-only step. Keep this output to one post even for stale clients.
  const parsed = { ...request, editorialOptions: { ...request.editorialOptions, variations: 1 as const } };
  const readiness = await getTejasDraftReadiness(database, ownerOid, parsed.authorProfileId ?? null);
  if (!readiness.draftingConfigured) throw new Error(`Tejas drafting is fail-closed: ${readiness.draftingBlockers.join("; ")}.`);
  const ids = parsed.selectedSavedPostIds;
  if (ids.length) {
    const uniqueIds = Array.from(new Set(ids));
    const saved = await database.query<{ post_id: string }>(
      "SELECT DISTINCT post_id FROM social_linkedin_saved_posts WHERE (owner_oid=$1 OR COALESCE(visibility, 'team')='team') AND post_id=ANY($2::text[])",
      [ownerOid, uniqueIds],
    );
    if (saved.rowCount !== uniqueIds.length) throw new Error("One or more selected saved posts are no longer available.");
  }
  if (parsed.contextPostId) {
    const context = await database.query(
      `SELECT 1 FROM social_linkedin_posts WHERE post_id=$1
       UNION ALL SELECT 1 FROM social_linkedin_saved_posts WHERE (owner_oid=$2 OR COALESCE(visibility, 'team')='team') AND post_id=$1 LIMIT 1`, [parsed.contextPostId, ownerOid],
    );
    if (!context.rowCount) throw new Error("The selected feed post is no longer available.");
  }
  const runId = randomUUID();
  const jobId = await jobBoss.send(draftQueue, { runId, ownerOid, studio: true, formulaSelectionRequired: true, ...parsed });
  if (!jobId) throw new Error("The Tejas draft pipeline could not be queued.");
  return { runId, status: "QUEUED" };
}

export const linkedinFormulaSelectionSchema = z.object({
  runId: z.string().uuid(),
  formulaId: HookFormulaIdSchema,
  currentInputs:linkedinStudioDraftRequestSchema,
}).strict();

export async function enqueueTejasStudioFormulaSelection(jobBoss: PgBoss, database: Pool, ownerOid: string, value: unknown) {
  const { runId, formulaId,currentInputs } = linkedinFormulaSelectionSchema.parse(value);
  await assertRunActive(database,runId,ownerOid);
  const client = await database.connect();
  try {
    await client.query("BEGIN");
    // Serialize formula selection for this run so repeated clicks cannot enqueue duplicate LLM work.
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [runId]);
    const prepared = await client.query<{ data: unknown; state: string }>(
      `SELECT data,state FROM pgboss.job WHERE name=$1 AND data->>'runId'=$2 AND data->>'ownerOid'=$3
       ORDER BY created_on DESC LIMIT 1`, [draftQueue, runId, ownerOid],
    );
    if (!prepared.rows[0]) throw new Error("Draft run not found or access denied.");
    const base = studioDraftJobSchema.parse(prepared.rows[0].data);
    if(currentInputs && (JSON.stringify([...currentInputs.selectedSavedPostIds].sort())!==JSON.stringify([...base.selectedSavedPostIds].sort()) || currentInputs.userPrompt!==base.userPrompt || JSON.stringify(currentInputs.editorialOptions)!==JSON.stringify(base.editorialOptions) || currentInputs.handoffSessionId!==base.handoffSessionId || (currentInputs.authorProfileId??null)!==(base.authorProfileId??null))) throw new Error("Writing inputs changed. Prepare new formula choices before continuing.");
    if (!base.formulaSelectionRequired) throw new Error("This draft run does not require formula selection.");

    const brief = await client.query<{ output_summary: Record<string, unknown> }>(
      `SELECT output_summary FROM agent_execution_logs WHERE run_id=$1::uuid AND agent_name='EditorialPlanner'
       ORDER BY created_at DESC LIMIT 1`, [runId],
    );
    const summary = brief.rows[0]?.output_summary ?? {};
    const choices = z.array(z.object({ formula_id: HookFormulaIdSchema }).passthrough()).min(2).max(3)
      .safeParse((summary.editorialBrief as Record<string, unknown> | undefined)?.hook_formula_choices);
    if (!choices.success || !choices.data.some(({ formula_id }) => formula_id === formulaId)) {
      throw new Error("That formula was not offered for this draft. Refresh the formula choices and try again.");
    }
    const selected = await client.query<{ result: { formulaId?: string } }>(
      `SELECT result FROM linkedin_draft_checkpoints WHERE run_id=$1::uuid AND step_key='studio-formula-selection' AND owner_oid=$2`, [runId, ownerOid],
    );
    if (selected.rows[0] && selected.rows[0].result.formulaId !== formulaId) {
      throw new Error("A formula has already been selected for this draft. Start a new draft to choose another.");
    }
    const draft = await client.query("SELECT 1 FROM generated_drafts WHERE run_id=$1::uuid AND owner_oid=$2 LIMIT 1", [runId, ownerOid]);
    if (draft.rowCount) {
      await client.query("COMMIT");
      return { runId, status: "COMPLETED" };
    }
    const writing = await client.query<{ state: string }>(
      `SELECT state FROM pgboss.job WHERE name=$1 AND data->>'runId'=$2 AND data->>'ownerOid'=$3
        AND data->>'selectedHookFormulaId'=$4 ORDER BY created_on DESC LIMIT 1`, [draftQueue, runId, ownerOid, formulaId],
    );
    if (writing.rows[0] && !["failed", "cancelled"].includes(writing.rows[0].state)) {
      await client.query("COMMIT");
      return { runId, status: writing.rows[0].state.toUpperCase() };
    }
    const retryingSameFormula = selected.rows[0]?.result.formulaId === formulaId && ["failed", "cancelled"].includes(prepared.rows[0].state);
    if (prepared.rows[0].state !== "completed" && !retryingSameFormula) throw new Error("The writing brief is still being prepared. Wait for the formula choices to appear.");

    await client.query(
      `INSERT INTO linkedin_draft_checkpoints (run_id,step_key,owner_oid,result)
       VALUES ($1::uuid,'studio-formula-selection',$2,$3::jsonb)
       ON CONFLICT (run_id,step_key) DO UPDATE SET result=EXCLUDED.result,created_at=now()`,
      [runId, ownerOid, JSON.stringify({ formulaId })],
    );
    const jobId = await jobBoss.send(draftQueue, { ...base, selectedHookFormulaId: formulaId });
    if (!jobId) throw new Error("The selected formula could not be queued. Please retry.");
    await client.query("COMMIT");
    return { runId, status: "QUEUED" };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function runCorpusSync(pool: Pool, job: z.infer<typeof syncJobSchema>) {
  const targets = await pool.query<{ username: string }>(
    `SELECT watch.username FROM account_watchlist watch
     WHERE (watch.is_founder=true OR EXISTS (
       SELECT 1 FROM people_tracker_targets target WHERE target.active=true AND target.username=watch.username
     )) AND ($1::text[] IS NULL OR watch.username=ANY($1::text[])) ORDER BY watch.username`,
    [job.profileUsernames ?? null],
  );
  const run = await pool.query<{ max_results: number; lookback_days: number }>("UPDATE linkedin_corpus_sync_runs SET status = 'RUNNING' WHERE run_id = $1::uuid AND status = 'QUEUED' RETURNING max_results, lookback_days", [job.runId]);
  if (!run.rowCount) return;
  const graphOwner = job.ownerOid || "system";
  let saved = 0;
  try {
    const daily = run.rows[0].lookback_days === 1;
    const cutoff = daily ? yesterdayKolkataMidnight() : threeMonthsAgo();
    const cursors = targets.rows.map(({ username }) => ({ username, pageNumber: 1, paginationToken: "", finished: false }));
    let fetched = 0;
    while (fetched < run.rows[0].max_results && cursors.some((cursor) => !cursor.finished)) {
      const active = cursors.filter((cursor) => !cursor.finished);
      const budgets = distributePageBudgets(active.length, run.rows[0].max_results - fetched);
      for (let index = 0; index < active.length && fetched < run.rows[0].max_results; index++) {
        const cursor = active[index];
        const page = await fetchProfilePosts(cursor.username, cursor.pageNumber, cursor.paginationToken, budgets[index]);
        if (page.resultCount > run.rows[0].max_results - fetched) throw new Error("Apify results exceeded the configured corpus sync cap.");
        fetched += page.resultCount;
        const datedPosts = page.posts.filter((post) => post.posted_at);
        const reachedCutoff = datedPosts.some((post) => Date.parse(post.posted_at!) < cutoff.getTime());
        const inWindow = page.posts.filter((post) => post.posted_at && Date.parse(post.posted_at) >= cutoff.getTime() && Date.parse(post.posted_at) <= Date.now());
        for (let index = 0; index < inWindow.length; index += 20) {
          const batch = inWindow.slice(index, index + 20);
          const result = await harvestPosts(pool, job.runId, batch);
          saved += result.inserted;
          await pool.query("UPDATE linkedin_corpus_sync_runs SET results_saved = $2 WHERE run_id = $1::uuid", [job.runId, saved]);
        }
        const previousToken = cursor.paginationToken;
        cursor.paginationToken = page.paginationToken;
        cursor.pageNumber++;
        cursor.finished = !page.paginationToken || reachedCutoff || !page.resultCount || page.paginationToken === previousToken;
        if (cursor.finished) await pool.query("UPDATE account_watchlist SET last_synced_at=now() WHERE username=$1", [cursor.username]);
      }
    }
    const capped = fetched >= run.rows[0].max_results && cursors.some((cursor) => !cursor.finished);
    await pool.query(
      "UPDATE linkedin_corpus_sync_runs SET status = $2, warning = $3, completed_at = now() WHERE run_id = $1::uuid",
      [job.runId, capped ? "CAP_REACHED" : "SUCCEEDED", capped ? `The ${daily ? "daily" : "three-month"} import reached the Apify result cap; some profiles may have older posts in this date window not collected.` : ""],
    );
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 1000) : "LinkedIn corpus sync failed.";
    await pool.query("UPDATE linkedin_corpus_sync_runs SET status = 'FAILED', results_saved = $2, error = $3, completed_at = now() WHERE run_id = $1::uuid", [job.runId, saved, message]);
    throw error;
  }
}

async function runTejasDraft(pool: Pool, job: z.infer<typeof legacyDraftJobSchema>) {
  const selected = await pool.query<Record<string, unknown>>(
    `SELECT post.profile_url, post.post_id, post.post_url, post.author_name, post.author_headline,
       post.author_profile_url, post.post_type, post.posted_at, post.text, post.stats, post.media, post.payload,
       target.username
     FROM people_tracker_posts post JOIN people_tracker_targets target USING (profile_url)
     WHERE post.profile_url = $1 AND post.post_id = $2`, [job.profileUrl, job.postId],
  );
  if (!selected.rowCount) throw new Error("The selected LinkedIn post could not be loaded for drafting.");
  const row = selected.rows[0];
  const source = record(row);
  const stats = record(source.stats);
  const media = record(source.media);
  const sourcePayload = record(source.payload);
  const trackedUsername = firstString(source.username).toLowerCase();
  const authorUsername = linkedinAuthorUsername(firstString(source.author_profile_url,record(sourcePayload.author).profile_url),trackedUsername);
  const rawText = firstString(source.text);
  const requestedType = firstString(source.post_type).toLowerCase();
  const postType = /repost|reshare/.test(requestedType) || Boolean(source.reshared_post) ? "repost"
    : /article/.test(requestedType) || Object.keys(record(source.article)).length > 0 ? "article"
      : /video/.test(requestedType) ? "video"
        : /image|photo|document/.test(requestedType) || Array.isArray(media.images) ? "image" : "text";
  const likes = count(stats.likes, stats.like);
  const comments = count(stats.comments);
  const reposts = count(stats.reposts, stats.reshare);
  const postedAt = source.posted_at instanceof Date ? source.posted_at.toISOString() : firstString(source.posted_at) || null;
  const ageHours = postedAt ? Math.max(1, (Date.now() - Date.parse(postedAt)) / 3_600_000) : Number.POSITIVE_INFINITY;
  const post = CorpusPostSchema.parse({
    urn: firstString(source.post_id),
    author_username: authorUsername,
    tracked_usernames: [trackedUsername],
    author_name: firstString(source.author_name) || "LinkedIn member",
    author_headline: firstString(source.author_headline),
    post_type: postType,
    raw_text: rawText,
    url: firstString(source.post_url),
    likes,
    comments,
    reposts,
    engagement_velocity: Number.isFinite(ageHours) ? (likes + comments * 2 + reposts * 3) / ageHours : 0,
    posted_at: postedAt,
    media: Array.isArray(media.images) ? media.images.map((item) => firstString(record(item).url, record(item).image_url, record(item).imageUrl)).filter((url) => /^https:\/\//i.test(url)) : [],
    source_payload: sourcePayload,
  });
  await harvestPosts(pool, job.runId, [post]);
  await runLinkedInPipeline(pool, { runId: job.runId, ownerOid: job.ownerOid, trigger: "draft", sourceUrn: post.urn });
}

async function runTejasStudioDraft(pool: Pool, job: z.infer<typeof studioDraftJobSchema>) {
  const frozen=await getRunContext(pool,job.runId,job.ownerOid);
  if(frozen){await runLinkedInPipeline(pool,{runId:job.runId,ownerOid:job.ownerOid,authorProfileId:job.authorProfileId ?? null,trigger:"draft",sourceUrn:"",selectedSavedPosts:frozen.selectedSavedPosts,userPrompt:job.userPrompt,editorialOptions:job.editorialOptions,formulaSelectionRequired:job.formulaSelectionRequired,selectedHookFormulaId:job.selectedHookFormulaId,handoffSessionId:job.handoffSessionId});return;}
  const posts: Array<{ urn: string; authorName: string; rawText: string; url: string }> = [];
  if (job.selectedSavedPostIds.length) {
    const uniqueIds = Array.from(new Set(job.selectedSavedPostIds));
    const saved = await pool.query<{ post_id: string; source_post_id: string | null; post_payload: unknown }>(
      `SELECT DISTINCT ON (post_id) post_id, source_post_id, post_payload
         FROM social_linkedin_saved_posts
        WHERE (owner_oid=$1 OR COALESCE(visibility, 'team')='team') AND post_id=ANY($2::text[])
        ORDER BY post_id, (owner_oid=$1) DESC, saved_at DESC`,
      [job.ownerOid, uniqueIds],
    );
    if (saved.rowCount !== uniqueIds.length) throw new Error("One or more selected saved posts are no longer available.");
    const byId = new Map(saved.rows.map((row) => [row.post_id, row]));
    for (const postId of uniqueIds) {
      const row = byId.get(postId);
      if (!row) throw new Error("A selected saved post could not be loaded.");
      const payload = record(row.post_payload);
      posts.push({
        urn: firstString(row.source_post_id, payload.urn, payload.id, row.post_id),
        authorName: firstString(payload.author, payload.authorName),
        rawText: firstString(payload.text, payload.rawText),
        url: firstString(payload.postUrl, payload.url),
      });
    }
  }
  if (job.contextPostId) {
    let context = await pool.query<{ post_id: string; payload: unknown; source_post_id?: string | null }>(
      "SELECT post_id, payload FROM social_linkedin_posts WHERE post_id=$1", [job.contextPostId],
    );
    if (!context.rows[0]) context = await pool.query<{ post_id: string; payload: unknown; source_post_id?: string | null }>(
      "SELECT post_id, post_payload AS payload, source_post_id FROM social_linkedin_saved_posts WHERE (owner_oid=$1 OR COALESCE(visibility, 'team')='team') AND post_id=$2 ORDER BY (owner_oid=$1) DESC, saved_at DESC LIMIT 1",
      [job.ownerOid, job.contextPostId],
    );
    if (!context.rows[0]) throw new Error("The selected feed post is no longer available.");
    const payload = record(context.rows[0].payload);
    const post = {
      urn: firstString(context.rows[0].source_post_id, payload.urn, payload.id, context.rows[0].post_id),
      authorName: firstString(payload.author, payload.authorName),
      rawText: firstString(payload.text, payload.rawText),
      url: firstString(payload.postUrl, payload.url),
    };
    if (!posts.some(({ urn }) => urn === post.urn)) posts.push(post);
  }
  if (posts.some(({ urn, authorName, rawText, url }) => !urn || !authorName || !rawText || !/^https:\/\//i.test(url))) {
    throw new Error("A selected post is missing its author, text, or LinkedIn source URL.");
  }
  await runLinkedInPipeline(pool, {
    runId: job.runId, ownerOid: job.ownerOid, authorProfileId: job.authorProfileId ?? null, trigger: "draft", sourceUrn: "",
    selectedSavedPosts: posts, userPrompt: job.userPrompt, editorialOptions: job.editorialOptions,
    formulaSelectionRequired: job.formulaSelectionRequired,
    selectedHookFormulaId: job.selectedHookFormulaId,
    handoffSessionId:job.handoffSessionId,
  });
}

export async function registerLinkedInIngestionWorker(jobBoss: PgBoss, database: Pool) {
  const brain = await loadBrandBrain(database, SHARED_WORKSPACE_OID).catch(() => null);
  const scheduleTz = brain?.brand.timezone || "Asia/Kolkata";
  const indexQueue = "linkedin-corpus-index";
  await jobBoss.createQueue(indexQueue, { expireInSeconds: 1200, heartbeatSeconds: 60, retryLimit: 0 });
  await jobBoss.work(indexQueue, { batchSize: 1, localConcurrency: 1 }, async () => {
    for (let batch=0; batch<5; batch++) if (!await indexQueuedCorpusPosts(database)) break;
  });
  await jobBoss.schedule(indexQueue, "* * * * *", {}, { tz: scheduleTz, missed: "once" });
  await jobBoss.createQueue(ingestionQueue, { expireInSeconds: 3600, heartbeatSeconds: 60, retryLimit: 0 });
  await jobBoss.createQueue(draftQueue, { expireInSeconds: 3600, heartbeatSeconds: 60, retryLimit: 2, retryDelay: 30, retryBackoff: true });
  await jobBoss.updateQueue(draftQueue, { retryLimit: 2, retryDelay: 30, retryBackoff: true });
  await jobBoss.createQueue(weeklyBriefQueue, { expireInSeconds: 3600, heartbeatSeconds: 60, retryLimit: 0 });
  await jobBoss.work(ingestionQueue, { batchSize: 1, localConcurrency: 1 }, async (jobs) => {
    for (const job of jobs) {
      if (record(job.data).scheduled === true) {
        try { await startCorpusSync(jobBoss, database, "system", "daily"); }
        catch (error) {
          if (!(error instanceof Error) || !error.message.includes("already queued or running")) throw error;
        }
        continue;
      }
      const parsed = syncJobSchema.safeParse(job.data);
      if (!parsed.success) throw new Error("LinkedIn ingestion job data is invalid.");
      await runCorpusSync(database, parsed.data);
    }
  });
  await jobBoss.work(draftQueue, { batchSize: 1, localConcurrency: 1 }, async (jobs) => {
    for (const job of jobs) {
      const parsed = draftJobSchema.safeParse(job.data);
      if (!parsed.success) throw new Error("Tejas draft job data is invalid.");
      try {
        if ("studio" in parsed.data) await runTejasStudioDraft(database, parsed.data);
        else await runTejasDraft(database, parsed.data);
      } catch (error) {
        await database.query(
          `INSERT INTO agent_execution_logs (run_id,agent_name,model_used,latency_ms,retry_attempt,status,output_summary)
           VALUES ($1::uuid,'DraftPipeline',$2,0,0,'failed',$3::jsonb)`,
          [parsed.data.runId,modelFor("draft"),JSON.stringify({error:error instanceof Error ? error.message.slice(0,300) : "Draft generation failed."})],
        );
        throw error;
      }
    }
  });
  await jobBoss.work(weeklyBriefQueue, { batchSize: 1, localConcurrency: 1 }, async (jobs) => {
    for (const job of jobs) {
      if (record(job.data).scheduled !== true) continue;
      const seed = await database.query<{ urn: string }>(
        `SELECT urn FROM linkedin_posts_corpus
         WHERE is_founder = false AND is_relevant = true AND embedding IS NOT NULL AND embedding_model=$1 AND url <> ''
           AND posted_at >= now() - interval '7 days'
         ORDER BY engagement_velocity DESC, (likes + comments + reposts) DESC, posted_at DESC LIMIT 1`, [modelFor("embedding")],
      );
      if (!seed.rows[0]) continue;
      const result = await runLinkedInPipeline(database, {
        runId: randomUUID(), ownerOid: "system", trigger: "weekly", sourceUrn: seed.rows[0].urn,
      });
      if (!result.angleBrief) throw new Error("The weekly market-angle graph returned no brief.");
      await database.query(
        `INSERT INTO linkedin_weekly_market_briefs (week_start, run_id, seed_urn, brief)
         VALUES (date_trunc('week', now() AT TIME ZONE $4)::date,$1::uuid,$2,$3::jsonb)
         ON CONFLICT (week_start) DO UPDATE SET run_id=EXCLUDED.run_id, seed_urn=EXCLUDED.seed_urn, brief=EXCLUDED.brief, created_at=now()`,
        [result.runId, seed.rows[0].urn, JSON.stringify(result.angleBrief), scheduleTz],
      );
    }
  });
  if (process.env.LINKEDIN_CORPUS_AUTO_SCAN_ENABLED === "true") {
    if (!process.env.APIFY_API_TOKEN || !isChatModelConfigured(process.env, modelFor("fast")) || (!useTextRetrieval() && !isEmbeddingConfigured())) throw new Error("Configure Apify, chat, and embedding credentials for scheduled collection.");
    if (process.env.PEOPLE_TRACKER_AUTO_SCAN_ENABLED === "true") throw new Error("Disable PEOPLE_TRACKER_AUTO_SCAN_ENABLED before enabling LINKEDIN_CORPUS_AUTO_SCAN_ENABLED to prevent duplicate paid profile runs.");
    await jobBoss.schedule(ingestionQueue, brain?.brand.peopleSyncCron || "0 10 * * *", { scheduled: true }, {
      tz: scheduleTz, missed: "once", expireInSeconds: 3600, heartbeatSeconds: 60, retryLimit: 0,
    });
  }
  if (process.env.LINKEDIN_WEEKLY_SYNTH_ENABLED === "true") {
    if (!isChatModelConfigured(process.env, modelFor("fast"))) throw new Error("Chat credentials are required for the weekly market-brief schedule.");
    await jobBoss.schedule(weeklyBriefQueue, "0 14 * * 1", { scheduled: true }, {
      tz: scheduleTz, missed: "once", expireInSeconds: 3600, heartbeatSeconds: 60, retryLimit: 0,
    });
  }
}
