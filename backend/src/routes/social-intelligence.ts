import { createHash, randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import { ApiError, readJson, sendJson } from "../http/json.js";
import { record, firstString, normalizePost } from "../lib/social-normalization.js";
import { includesPhrase, normalizeSearchText, isValidDateOnly, dateInTimeZone, shiftDate, kolkataMidnight } from "../lib/search-filters.js";
import { createPostFeed } from "../services/post-feed.js";
import { queueCorpusPosts, socialCorpusPost } from "../lib/agents/corpus-index.js";
import type { LinkedInPost, MatchMode, DateFilter, SearchCriteria } from "../types/social.js";

const actorId = "data_minds~linkedin-post-scraper";
const dailyActorId = "automation-lab~linkedin-public-post-search-scraper";
const dailyStateKey = "meshdefend-social-watchlist-v1";
const dailyScanLimit = 350;
const maxAvatarBytes = 2 * 1024 * 1024;
const linkedinImageHosts = new Set(["media.licdn.com", "dms.licdn.com"]);

type SearchSession = {
  id: string;
  ownerOid: string;
  fingerprint: string;
  criteria: SearchCriteria;
  posts: LinkedInPost[];
  nextPage: number;
  exhausted: boolean;
  activeRunId: string;
};
type SearchRun = {
  actorRunId: string;
  sessionId: string;
  pageNumber: number;
  requestedCount: number;
  status: string;
};
type SessionRow = {
  id: string;
  owner_oid: string;
  fingerprint: string;
  criteria: SearchCriteria;
  posts: LinkedInPost[];
  next_page: number;
  exhausted: boolean;
  active_run_id: string | null;
};
type RunRow = {
  actor_run_id: string;
  session_id: string;
  page_number: number;
  requested_count: number;
  status: string;
};

const searchSchema = z.object({
  keyword: z.string().trim().min(1).max(300),
  matchMode: z.enum(["any", "all", "phrase"]),
  sort_type: z.enum(["relevance", "date_posted", "likes", "comments"]),
  date_filter: z.enum(["", "past-1h", "past-24h", "past-week", "past-month"]),
  scrape_until: z.string().regex(/^$|^\d{4}-\d{2}-\d{2}$/),
  count: z.number().int().min(1).max(500),
  sessionId: z.string().uuid().optional(),
  allowExpand: z.boolean().optional(),
}).strict();

const savedPostSchema = z.object({
  postId: z.string().trim().min(1).max(2048),
  note: z.string().max(2000).optional().default(""),
  visibility: z.enum(["team", "private"]).optional().default("team"),
  followUpAt: z.string().trim().max(64).nullable().optional(),
}).strict();

const legacySavedPostsSchema = z.object({ postIds: z.array(z.string().trim().min(1).max(2048)).max(500) }).strict();

const watchlistUpdateSchema = z.object({
  groups: z.array(z.object({
    key: z.string().min(1).max(80),
    label: z.string().trim().min(1).max(80),
    terms: z.array(z.string().trim().min(1).max(100)).max(100),
  }).strict()).min(1).max(20),
}).strict();

function toActorSearchKeyword(keyword: string, mode: MatchMode) {
  const normalized = normalizeSearchText(keyword);
  if (mode === "phrase") return `"${normalized}"`;
  const operator = mode === "all" ? " AND " : " OR ";
  return [...new Set(normalized.split(" ").filter(Boolean))].map((word) => `"${word}"`).join(operator);
}

function actorScrapeUntil(criteria: SearchCriteria) {
  if (criteria.scrape_until) return criteria.scrape_until;
  return ({
    "past-1h": "1 hour",
    "past-24h": "24 hours",
    "past-week": "1 week",
    "past-month": "1 month",
    "": "",
  } satisfies Record<DateFilter, string>)[criteria.date_filter];
}

function actorCostEstimate(count: number) {
  return Math.round((count * 0.0015 + 0.00005) * 100_000) / 100_000;
}

function fingerprint(criteria: SearchCriteria) {
  const stable = {
    keyword: normalizeSearchText(criteria.keyword),
    matchMode: criteria.matchMode,
    date_filter: criteria.date_filter,
    scrape_until: criteria.scrape_until,
  };
  return createHash("sha256").update(JSON.stringify(stable)).digest("hex");
}

function legacyFingerprint(criteria: SearchCriteria) {
  const stable = {
    keyword: normalizeSearchText(criteria.keyword),
    matchMode: criteria.matchMode,
    sort_type: criteria.sort_type === "date_posted" ? "date_posted" : "relevance",
    date_filter: criteria.date_filter,
    scrape_until: criteria.scrape_until,
  };
  return createHash("sha256").update(JSON.stringify(stable)).digest("hex");
}

function fromSessionRow(row: SessionRow): SearchSession {
  return {
    id: row.id,
    ownerOid: row.owner_oid,
    fingerprint: row.fingerprint,
    criteria: row.criteria,
    posts: Array.isArray(row.posts) ? row.posts : [],
    nextPage: Number(row.next_page),
    exhausted: row.exhausted,
    activeRunId: row.active_run_id ?? "",
  };
}

function fromRunRow(row: RunRow): SearchRun {
  return {
    actorRunId: row.actor_run_id,
    sessionId: row.session_id,
    pageNumber: Number(row.page_number),
    requestedCount: Number(row.requested_count),
    status: row.status,
  };
}

function resultPayload(session: SearchSession, requestedCount: number, status: string, runId = "") {
  const posts = session.posts.slice(0, requestedCount);
  return {
    status,
    runId,
    sessionId: session.id,
    posts,
    resultCount: posts.length,
    fetchedCount: session.posts.length,
    requestedCount,
    hasMore: false,
  };
}

export function createSocialIntelligenceController(getPool: () => Pool | undefined) {
  const searchSessions = new Map<string, SearchSession>();
  const searchRuns = new Map<string, SearchRun>();
  const locks = new Map<string, Promise<void>>();

  async function withSessionLock<T>(id: string, task: () => Promise<T>): Promise<T> {
    const previous = locks.get(id) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => { release = resolve; });
    locks.set(id, current);
    await previous;
    try { return await task(); }
    finally {
      release();
      if (locks.get(id) === current) locks.delete(id);
    }
  }

  async function loadSession(id: string, ownerOid: string, db: Pool | PoolClient | undefined = getPool(), lock = false) {
    if (!db) {
      const session = searchSessions.get(id);
      return session?.ownerOid === ownerOid ? session : null;
    }
    const result = await db.query<SessionRow>(
      `SELECT id, owner_oid, fingerprint, criteria, posts, next_page, exhausted, active_run_id
         FROM linkedin_search_sessions WHERE id = $1 AND owner_oid = $2${lock ? " FOR UPDATE" : ""}`,
      [id, ownerOid],
    );
    return result.rows[0] ? fromSessionRow(result.rows[0]) : null;
  }

  async function saveSession(session: SearchSession, db: Pool | PoolClient | undefined = getPool()) {
    if (!db) { searchSessions.set(session.id, session); return; }
    await db.query(
      `UPDATE linkedin_search_sessions
          SET fingerprint = $3, criteria = $4::jsonb, posts = $5::jsonb, next_page = $6,
              exhausted = $7, active_run_id = $8, updated_at = now()
        WHERE id = $1 AND owner_oid = $2`,
      [session.id, session.ownerOid, session.fingerprint, JSON.stringify(session.criteria), JSON.stringify(session.posts), session.nextPage, session.exhausted, session.activeRunId || null],
    );
  }

  async function createSession(ownerOid: string, criteria: SearchCriteria, db: Pool | PoolClient | undefined = getPool()) {
    const session: SearchSession = {
      id: randomUUID(), ownerOid, fingerprint: fingerprint(criteria), criteria,
      posts: [], nextPage: 1, exhausted: false, activeRunId: "",
    };
    if (!db) { searchSessions.set(session.id, session); return session; }
    await db.query(
      `INSERT INTO linkedin_search_sessions (id, owner_oid, fingerprint, criteria)
       VALUES ($1, $2, $3, $4::jsonb)`,
      [session.id, ownerOid, session.fingerprint, JSON.stringify(criteria)],
    );
    return session;
  }

  async function loadRun(runId: string, ownerOid: string, db: Pool | PoolClient | undefined = getPool()) {
    if (!db) {
      const run = searchRuns.get(runId);
      const session = run ? searchSessions.get(run.sessionId) : undefined;
      return run && session?.ownerOid === ownerOid ? run : null;
    }
    const result = await db.query<RunRow>(
      `SELECT r.actor_run_id, r.session_id, r.page_number, r.requested_count, r.status
         FROM linkedin_search_runs r
         JOIN linkedin_search_sessions s ON s.id = r.session_id
        WHERE r.actor_run_id = $1 AND s.owner_oid = $2`,
      [runId, ownerOid],
    );
    return result.rows[0] ? fromRunRow(result.rows[0]) : null;
  }

  async function saveRun(run: SearchRun, db: Pool | PoolClient | undefined = getPool()) {
    if (!db) { searchRuns.set(run.actorRunId, run); return; }
    await db.query(
      `INSERT INTO linkedin_search_runs (actor_run_id, session_id, page_number, requested_count, status)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (actor_run_id) DO UPDATE SET status = EXCLUDED.status, updated_at = now()`,
      [run.actorRunId, run.sessionId, run.pageNumber, run.requestedCount, run.status],
    );
  }

  async function sendLinkedInAvatar(rawUrl: string, response: ServerResponse) {
    let imageUrl: URL;
    try { imageUrl = new URL(rawUrl); }
    catch { throw new ApiError(400, "LinkedIn image URL is invalid."); }
    if (imageUrl.protocol !== "https:" || !linkedinImageHosts.has(imageUrl.hostname) || imageUrl.username || imageUrl.password || (imageUrl.port && imageUrl.port !== "443")) {
      throw new ApiError(400, "Only public LinkedIn images are allowed.");
    }
    let upstream: Response;
    try {
      upstream = await fetch(imageUrl, { headers: { Accept: "image/avif,image/webp,image/png,image/jpeg,image/gif" }, redirect: "error", signal: AbortSignal.timeout(8_000) });
    } catch {
      throw new ApiError(502, "LinkedIn profile image is temporarily unavailable.");
    }
    const contentType = upstream.headers.get("content-type")?.split(";")[0].trim().toLowerCase() ?? "";
    const contentLength = Number(upstream.headers.get("content-length") ?? 0);
    if (!upstream.ok || !["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"].includes(contentType) || contentLength > maxAvatarBytes) {
      throw new ApiError(502, "LinkedIn profile image is temporarily unavailable.");
    }
    const image = Buffer.from(await upstream.arrayBuffer());
    if (image.length > maxAvatarBytes) throw new ApiError(502, "LinkedIn profile image is too large.");
    response.writeHead(200, {
      "Content-Type": contentType,
      "Cache-Control": "private, max-age=86400, stale-while-revalidate=604800",
      "Content-Length": image.length,
      "X-Content-Type-Options": "nosniff",
    });
    response.end(image);
  }

  async function startDailyActorRun(input: Record<string, unknown>) {
    const token = process.env.APIFY_API_TOKEN;
    if (!token) throw new ApiError(503, "APIFY_API_TOKEN is not configured on the server.");
    const response = await fetch(`https://api.apify.com/v2/acts/${dailyActorId}/runs`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(input),
      cache: "no-store",
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new ApiError(502, `Apify could not start the daily LinkedIn scan (HTTP ${response.status}).`);
    const payload = record(await response.json());
    const data = record(payload.data);
    if (typeof data.id !== "string" || typeof data.status !== "string") throw new ApiError(502, "Apify returned an incomplete daily scan response.");
    return { id: data.id, status: data.status };
  }

  async function runDailySocialScan() {
    const pool = getPool();
    if (!pool) throw new Error("PostgreSQL is required for the daily social scan.");
    const now = new Date();
    const today = dateInTimeZone(now, "Asia/Kolkata");
    const pendingResult = await pool.query<{ run_date: string; window_start: string }>(
      `SELECT run_date::text, window_start::text FROM social_scan_runs
        WHERE status IN ('STARTING', 'RUNNING') ORDER BY run_date ASC LIMIT 1`,
    );
    const pendingRun = pendingResult.rows[0];
    const runDate = pendingRun?.run_date ?? today;
    const windowStart = pendingRun?.window_start ?? shiftDate(runDate, -1);
    // Apify accepts UTC calendar dates; widen the start by one day to include midnight IST.
    const providerStart = shiftDate(windowStart, -1);
    const existing = pendingRun ? { rowCount: 0 } : await pool.query(
      `INSERT INTO social_scan_runs (run_date, status, window_start, window_end, requested_count)
       VALUES ($1::date, 'STARTING', $2::date, $1::date, $3)
       ON CONFLICT (run_date) DO NOTHING
       RETURNING run_date`, [runDate, windowStart, dailyScanLimit],
    );
    const run = (await pool.query(
      `SELECT run_date::text, status, actor_run_id, dataset_id, window_start::text, window_end::text
         FROM social_scan_runs WHERE run_date = $1::date`, [runDate],
    )).rows[0] as { run_date: string; status: string; actor_run_id: string | null; dataset_id: string | null; window_start: string; window_end: string } | undefined;
    if (!run) throw new Error("Could not create or load today's social scan record.");
    if (run.status === "SUCCEEDED") return;
    if (!run.actor_run_id) {
      if (!existing.rowCount) {
        await pool.query(
          `UPDATE social_scan_runs SET status = 'UNKNOWN', error = 'Previous run start was interrupted before its Apify run ID was saved.' WHERE run_date = $1::date`,
          [runDate],
        );
        return;
      }
      const terms = await pool.query<{ phrase: string }>("SELECT phrase FROM social_watchlist_terms WHERE active = true ORDER BY group_key, phrase");
      const input = {
        searchQueries: terms.rows.map(({ phrase }) => `"${phrase}"`),
        postedAfter: providerStart,
        postedBefore: runDate,
        sortBy: "date",
        maxPostsPerQuery: 50,
        maxPostsTotal: dailyScanLimit,
        incrementalStateKey: dailyStateKey,
        includeComments: false,
      };
      try {
        const started = await startDailyActorRun(input);
        await pool.query(
          `UPDATE social_scan_runs SET actor_run_id = $2, status = 'RUNNING', error = NULL WHERE run_date = $1::date`,
          [runDate, started.id],
        );
        run.actor_run_id = started.id;
        run.status = started.status;
      } catch (error) {
        const message = error instanceof Error ? error.message : "Apify run could not be started.";
        await pool.query(
          `UPDATE social_scan_runs SET status = 'FAILED', error = $2, completed_at = now() WHERE run_date = $1::date`,
          [runDate, message.slice(0, 1000)],
        );
        return;
      }
    }

    const token = process.env.APIFY_API_TOKEN;
    if (!token || !run.actor_run_id) throw new Error("The daily Apify run cannot be resumed without its run ID and API token.");
    const deadline = Date.now() + 24 * 60 * 1000;
    let actorRun: Record<string, unknown> = {};
    let terminalFailure = "";
    while (Date.now() < deadline) {
      const response = await fetch(`https://api.apify.com/v2/actor-runs/${encodeURIComponent(run.actor_run_id)}`, {
        headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) throw new Error(`Could not read daily Apify run ${run.actor_run_id} (HTTP ${response.status}).`);
      actorRun = record(record(await response.json()).data);
      const status = firstString(actorRun.status);
      if (status === "SUCCEEDED") break;
      if (["FAILED", "ABORTED", "TIMED-OUT"].includes(status)) {
        terminalFailure = status;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
    if (!terminalFailure && firstString(actorRun.status) !== "SUCCEEDED") throw new Error(`Daily Apify run ${run.actor_run_id} is still processing; it will resume from the same run.`);

    const datasetId = firstString(actorRun.defaultDatasetId);
    if (!datasetId && terminalFailure) {
      await pool.query(
        `UPDATE social_scan_runs SET status = 'FAILED', error = $2, completed_at = now() WHERE run_date = $1::date`,
        [runDate, `Apify run ended with status ${terminalFailure} and returned no dataset.`],
      );
      return;
    }
    if (!datasetId) throw new Error("The daily Apify run completed without a dataset ID.");
    await pool.query(`UPDATE social_scan_runs SET dataset_id = $2 WHERE run_date = $1::date`, [runDate, datasetId]);
    const datasetResponse = await fetch(`https://api.apify.com/v2/datasets/${encodeURIComponent(datasetId)}/items?format=json&clean=true&limit=${dailyScanLimit}`, {
      headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal: AbortSignal.timeout(30_000),
    });
    if (!datasetResponse.ok) throw new Error(`Could not read daily Apify dataset ${datasetId} (HTTP ${datasetResponse.status}).`);
    const values: unknown = await datasetResponse.json();
    if (!Array.isArray(values)) throw new Error("Apify returned an unexpected daily dataset format.");
    const posts = [...new Map(values.map((value) => normalizePost(value)).filter((post) => post.text.trim()).map((post) => [post.id, post])).values()];
    const terms = (await pool.query<{ phrase: string }>("SELECT phrase FROM social_watchlist_terms WHERE active = true")).rows.map(({ phrase }) => phrase);
    const startAt = kolkataMidnight(windowStart);
    const records = posts.flatMap((post) => {
      const postedAt = Date.parse(post.publishedAt);
      if (!Number.isFinite(postedAt) || postedAt < startAt.getTime() || postedAt > Date.now()) return [];
      const matches = terms.filter((phrase) => includesPhrase(`${post.text} ${post.hashtags.join(" ")}`, phrase));
      return matches.length ? [{ ...post, keyword: matches.join(", "), matches }] : [];
    });
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const existingIds = new Set((await client.query<{ post_id: string }>(
        "SELECT post_id FROM social_linkedin_posts WHERE post_id = ANY($1::text[])", [records.map(({ id }) => id)],
      )).rows.map(({ post_id }) => post_id));
      const serialized = JSON.stringify(records.map((post) => ({
        id: post.id, post_url: post.postUrl, author: post.author, author_headline: post.authorHeadline,
        author_company: post.authorCompany, author_profile_url: post.authorProfileUrl, post_text: post.text,
        published_at: post.publishedAt, keyword: post.keyword, reactions: post.reactions, likes: post.likes,
        comments: post.comments, hashtags: post.hashtags, media_urls: post.mediaUrls, payload: post, matches: post.matches,
      })));
      await client.query(
        `INSERT INTO social_linkedin_posts (
           post_id, post_url, author, author_headline, author_company, author_profile_url,
           post_text, published_at, keyword, reactions, likes, comments, hashtags, media_urls, payload, first_seen_at, last_seen_at
         )
         SELECT p.id, p.post_url, p.author, p.author_headline, p.author_company, p.author_profile_url,
                p.post_text, p.published_at, p.keyword, p.reactions, p.likes, p.comments, p.hashtags, p.media_urls, p.payload, now(), now()
           FROM jsonb_to_recordset($1::jsonb) AS p(
             id text, post_url text, author text, author_headline text, author_company text, author_profile_url text,
             post_text text, published_at timestamptz, keyword text, reactions integer, likes integer, comments integer,
             hashtags jsonb, media_urls jsonb, payload jsonb, matches jsonb
           )
         ON CONFLICT (post_id) DO UPDATE SET
           post_url = COALESCE(NULLIF(EXCLUDED.post_url, ''), social_linkedin_posts.post_url),
           author = COALESCE(NULLIF(EXCLUDED.author, ''), social_linkedin_posts.author),
           author_headline = COALESCE(NULLIF(EXCLUDED.author_headline, ''), social_linkedin_posts.author_headline),
           author_company = COALESCE(NULLIF(EXCLUDED.author_company, ''), social_linkedin_posts.author_company),
           author_profile_url = COALESCE(NULLIF(EXCLUDED.author_profile_url, ''), social_linkedin_posts.author_profile_url),
           post_text = COALESCE(NULLIF(EXCLUDED.post_text, ''), social_linkedin_posts.post_text),
           published_at = COALESCE(EXCLUDED.published_at, social_linkedin_posts.published_at),
           keyword = COALESCE(NULLIF(EXCLUDED.keyword, ''), social_linkedin_posts.keyword),
           reactions = COALESCE(EXCLUDED.reactions, social_linkedin_posts.reactions),
           likes = COALESCE(EXCLUDED.likes, social_linkedin_posts.likes),
           comments = COALESCE(EXCLUDED.comments, social_linkedin_posts.comments),
           hashtags = CASE WHEN EXCLUDED.hashtags = '[]'::jsonb THEN social_linkedin_posts.hashtags ELSE EXCLUDED.hashtags END,
           media_urls = CASE WHEN EXCLUDED.media_urls = '[]'::jsonb THEN social_linkedin_posts.media_urls ELSE EXCLUDED.media_urls END,
           payload = social_linkedin_posts.payload || EXCLUDED.payload,
           last_seen_at = now()`,
        [serialized],
      );
      await client.query(
        `INSERT INTO social_linkedin_post_terms (post_id, phrase)
         SELECT p.post_id, term.phrase
           FROM jsonb_to_recordset($1::jsonb) AS p(post_id text, matches jsonb)
           CROSS JOIN LATERAL jsonb_array_elements_text(p.matches) AS term(phrase)
         ON CONFLICT DO NOTHING`,
        [JSON.stringify(records.map(({ id, matches }) => ({ post_id: id, matches })))],
      );
      const insertedCount = records.filter(({ id }) => !existingIds.has(id)).length;
      await queueCorpusPosts(client, records.map(socialCorpusPost));
      await client.query(
        `UPDATE social_scan_runs
            SET status = $5, dataset_id = $2, total_posts = $3, new_posts = $4, error = $6, completed_at = now()
          WHERE run_date = $1::date`,
        [runDate, datasetId, posts.length, insertedCount, terminalFailure ? "FAILED" : "SUCCEEDED", terminalFailure ? `Apify run ended with status ${terminalFailure}; available results were imported.` : null],
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
    if (runDate < dateInTimeZone(new Date(), "Asia/Kolkata")) await runDailySocialScan();
  }

  async function getWatchlists() {
    const pool = getPool();
    if (!pool) throw new ApiError(503, "PostgreSQL is required for the saved LinkedIn watchlists.");
    const result = await pool.query<{ group_key: string; label: string; terms: string[] }>(
      `SELECT groups.group_key, groups.label,
              COALESCE(jsonb_agg(terms.phrase ORDER BY terms.phrase) FILTER (WHERE terms.active), '[]'::jsonb) AS terms
         FROM social_watchlist_groups groups
         LEFT JOIN social_watchlist_terms terms USING (group_key)
        GROUP BY groups.group_key, groups.label
        ORDER BY groups.label`,
    );
    return { groups: result.rows.map(({ group_key, label, terms }) => ({ key: group_key, label, terms })) };
  }

  async function saveWatchlists(groups: z.infer<typeof watchlistUpdateSchema>["groups"]) {
    const pool = getPool();
    if (!pool) throw new ApiError(503, "PostgreSQL is required for the saved LinkedIn watchlists.");
    const submittedKeys = new Set(groups.map(({ key }) => key));
    if (submittedKeys.size !== groups.length) throw new ApiError(400, "Each keyword group must appear exactly once.");
    const normalized = groups.map(({ key, label, terms }) => ({
      key,
      label: label.trim().replace(/\s+/g, " "),
      terms: terms.map((term) => term.trim().replace(/\s+/g, " ")),
    }));
    const normalizedLabels = new Set(normalized.map(({ label }) => normalizeSearchText(label)));
    if (normalizedLabels.size !== normalized.length || normalizedLabels.has("all topics")) {
      throw new ApiError(400, "Group names must be unique and cannot be All topics.");
    }
    const allTerms = normalized.flatMap(({ key, terms }) => terms.map((phrase) => ({ key, phrase })));
    if (!allTerms.length || allTerms.length > 100) throw new ApiError(400, "Keep between 1 and 100 active keywords.");
    const uniqueTerms = new Set(allTerms.map(({ phrase }) => normalizeSearchText(phrase)));
    if (uniqueTerms.size !== allTerms.length) throw new ApiError(400, "Keywords must be unique, ignoring capitalization and punctuation.");

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const existingGroups = (await client.query<{ group_key: string }>("SELECT group_key FROM social_watchlist_groups")).rows.map(({ group_key }) => group_key);
      if (existingGroups.length !== normalized.length || existingGroups.some((key) => !submittedKeys.has(key))) {
        throw new ApiError(400, "The submitted keyword groups do not match the configured groups.");
      }
      for (const { key, label } of normalized) {
        await client.query("UPDATE social_watchlist_groups SET label = $2 WHERE group_key = $1", [key, label]);
      }
      const phrases = allTerms.map(({ phrase }) => phrase);
      await client.query("UPDATE social_watchlist_terms SET active = false WHERE active AND NOT (phrase = ANY($1::text[]))", [phrases]);
      for (const { key, phrase } of allTerms) {
        await client.query(
          `INSERT INTO social_watchlist_terms (phrase, group_key, active) VALUES ($1, $2, true)
           ON CONFLICT (phrase) DO UPDATE SET group_key = EXCLUDED.group_key, active = true`,
          [phrase, key],
        );
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
    return getWatchlists();
  }

  async function getSavedSocialPosts(ownerOid: string, scope: "my" | "team" = "team") {
    const pool = getPool();
    if (!pool) throw new ApiError(503, "PostgreSQL is required for saved LinkedIn posts.");
    const result = await pool.query<{
      owner_oid: string;
      saved_by_name: string | null;
      post_payload: LinkedInPost;
      note: string;
      saved_at: Date;
      source: string;
      source_profile_url: string | null;
      source_post_id: string | null;
      visibility: string | null;
      follow_up_at: Date | null;
    }>(
      `SELECT s.owner_oid,
              COALESCE(NULLIF(u.display_name, ''), u.email, s.owner_oid) AS saved_by_name,
              s.post_payload, s.note, s.saved_at, s.source, s.source_profile_url, s.source_post_id,
              COALESCE(s.visibility, 'team') AS visibility, s.follow_up_at
         FROM social_linkedin_saved_posts s
         LEFT JOIN app_users u ON u.entra_oid = s.owner_oid
        WHERE (s.owner_oid = $1 OR ($2 = 'team' AND COALESCE(s.visibility, 'team') = 'team'))
        ORDER BY s.saved_at DESC`,
      [ownerOid, scope],
    );
    return {
      scope,
      savedPosts: result.rows.map((r) => ({
        post: r.post_payload,
        note: r.note,
        savedAt: r.saved_at,
        source: r.source,
        sourceProfileUrl: r.source_profile_url,
        sourcePostId: r.source_post_id,
        savedByOid: r.owner_oid,
        savedByName: r.saved_by_name || "MeshDefend Member",
        visibility: (r.visibility === "private" ? "private" : "team") as "team" | "private",
        followUpAt: r.follow_up_at,
        isMine: r.owner_oid === ownerOid,
      })),
    };
  }

  async function getSocialPostContext(ownerOid: string, postId: string) {
    const pool = getPool();
    if (!pool) throw new ApiError(503, "PostgreSQL is required to load a LinkedIn post context.");
    const saved = await pool.query<{ payload: LinkedInPost }>(
      "SELECT post_payload AS payload FROM social_linkedin_saved_posts WHERE (owner_oid=$1 OR COALESCE(visibility, 'team') = 'team') AND post_id=$2 LIMIT 1",
      [ownerOid, postId],
    );
    if (saved.rows[0]) return { post: saved.rows[0].payload };
    const result = await pool.query<{ payload: LinkedInPost }>(
      "SELECT payload FROM social_linkedin_posts WHERE post_id=$1 AND deleted_at IS NULL",
      [postId],
    );
    if (!result.rows[0]) throw new ApiError(404, "This feed post is no longer available.");
    return { post: result.rows[0].payload };
  }

  async function saveSocialPost(
    ownerOid: string,
    postId: string,
    note: string,
    visibility: "team" | "private" = "team",
    followUpAt: string | null = null,
  ) {
    const pool = getPool();
    if (!pool) throw new ApiError(503, "PostgreSQL is required for saved LinkedIn posts.");
    const normalizedFollowUp =
      followUpAt && !Number.isNaN(Date.parse(followUpAt)) ? new Date(followUpAt).toISOString() : null;
    const result = await pool.query<{
      post_payload: LinkedInPost;
      note: string;
      saved_at: Date;
      visibility: string;
      follow_up_at: Date | null;
    }>(
      `INSERT INTO social_linkedin_saved_posts (owner_oid, post_id, post_payload, note, visibility, follow_up_at)
       SELECT $1, post.post_id, post.payload, $3, $4, $5::timestamptz
         FROM social_linkedin_posts post WHERE post.post_id = $2 AND post.deleted_at IS NULL
       ON CONFLICT (owner_oid, post_id) DO UPDATE
         SET post_payload = EXCLUDED.post_payload,
             note = EXCLUDED.note,
             visibility = EXCLUDED.visibility,
             follow_up_at = CASE WHEN $5::timestamptz IS NOT NULL THEN $5::timestamptz ELSE social_linkedin_saved_posts.follow_up_at END,
             updated_at = now()
       RETURNING post_payload, note, saved_at, COALESCE(visibility, 'team') AS visibility, follow_up_at`,
      [ownerOid, postId, note, visibility, normalizedFollowUp],
    );
    if (!result.rowCount) throw new ApiError(404, "This post is no longer available in the collected feed.");
    const { post_payload, note: savedNote, saved_at, visibility: vis, follow_up_at } = result.rows[0];
    return {
      savedPost: {
        post: post_payload,
        note: savedNote,
        savedAt: saved_at,
        visibility: vis,
        followUpAt: follow_up_at,
        isMine: true,
      },
    };
  }

  async function removeSavedSocialPost(ownerOid: string, postId: string) {
    const pool = getPool();
    if (!pool) throw new ApiError(503, "PostgreSQL is required for saved LinkedIn posts.");
    await pool.query("DELETE FROM social_linkedin_saved_posts WHERE owner_oid = $1 AND post_id = $2", [ownerOid, postId]);
    return { removed: true };
  }

  async function deleteSocialPost(postId: string, actorOid = "system", reason = "") {
    const pool = getPool();
    if (!pool) throw new ApiError(503, "PostgreSQL is required to delete LinkedIn posts.");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const deleted = await client.query<{ post_id: string }>(
        `UPDATE social_linkedin_posts
            SET deleted_at = now(),
                deleted_by_oid = $2,
                delete_reason = $3
          WHERE post_id = $1 AND deleted_at IS NULL
          RETURNING post_id`,
        [postId, actorOid, reason],
      );
      if (!deleted.rowCount) {
        await client.query("ROLLBACK");
        throw new ApiError(404, "This LinkedIn post was not found in the database.");
      }
      await client.query("COMMIT");
      return { deleted: true, softDeleted: true, postId };
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async function importLegacySavedSocialPosts(ownerOid: string, postIds: string[]) {
    const pool = getPool();
    if (!pool) throw new ApiError(503, "PostgreSQL is required for saved LinkedIn posts.");
    if (postIds.length) {
      await pool.query(
        `INSERT INTO social_linkedin_saved_posts (owner_oid, post_id, post_payload)
         SELECT $1, post.post_id, post.payload FROM social_linkedin_posts post WHERE post.post_id = ANY($2::text[])
         ON CONFLICT (owner_oid, post_id) DO NOTHING`,
        [ownerOid, [...new Set(postIds)]],
      );
    }
    return getSavedSocialPosts(ownerOid);
  }

  async function getScanStatus() {
    const pool = getPool();
    if (!pool) throw new ApiError(503, "PostgreSQL is required for the shared LinkedIn feed.");
    const result = await pool.query(
      `SELECT run_date::text, status, requested_count, total_posts, new_posts, error, started_at, completed_at
         FROM social_scan_runs ORDER BY run_date DESC LIMIT 1`,
    );
    const enabled = process.env.SOCIAL_AUTO_SCAN_ENABLED === "true";
    const now = new Date();
    const today = dateInTimeZone(now, "Asia/Kolkata");
    const todaySchedule = new Date(`${today}T09:00:00+05:30`);
    const nextRunAt = enabled
      ? (todaySchedule > now ? todaySchedule : new Date(`${shiftDate(today, 1)}T09:00:00+05:30`)).toISOString()
      : null;
    return { scheduleEnabled: enabled, nextRunAt, maxNewPostsPerScan: dailyScanLimit, latestScan: result.rows[0] ?? null };
  }

  async function startActorRun(criteria: SearchCriteria, requestedCount: number) {
    const token = process.env.APIFY_API_TOKEN;
    if (!token) throw new ApiError(503, "APIFY_API_TOKEN is not configured on the server.");
    const linkedinSearch = new URL("https://www.linkedin.com/search/results/content/");
    linkedinSearch.searchParams.set("keywords", toActorSearchKeyword(criteria.keyword, criteria.matchMode));
    const scrapeUntil = actorScrapeUntil(criteria);
    const response = await fetch(`https://api.apify.com/v2/acts/${actorId}/runs`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        urls: [linkedinSearch.toString()],
        limitPerSource: requestedCount,
        ...(scrapeUntil ? { scrapeUntil } : {}),
        deepScrape: true,
        numComments: 0,
        outputFormat: "simple",
        discoverMorePosts: false,
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) throw new ApiError(502, `Apify could not start the LinkedIn search (HTTP ${response.status}).`);
    const payload: unknown = await response.json();
    const data = record(record(payload).data);
    if (typeof data.id !== "string" || typeof data.status !== "string") throw new ApiError(502, "Apify returned an incomplete run response.");
    return { id: data.id, status: data.status };
  }

  async function startSearch(ownerOid: string, criteria: SearchCriteria, requestedCount: number, sessionId: string | undefined, allowExpand: boolean) {
    const pool = getPool();
    const expectedFingerprint = fingerprint(criteria);
    const start = async (db: Pool | PoolClient | undefined, lock = false, targetSessionId = sessionId) => {
      const session = targetSessionId ? await loadSession(targetSessionId, ownerOid, db, lock) : await createSession(ownerOid, criteria, db);
      if (!session) throw new ApiError(404, "Search session was not found. Start a new search.");
      if (session.fingerprint !== expectedFingerprint && session.fingerprint !== legacyFingerprint(session.criteria)) {
        throw new ApiError(409, "Search filters changed. Start a new search to apply them.");
      }
      session.fingerprint = expectedFingerprint;
      session.criteria = criteria;
      if (session.activeRunId) {
        const active = await loadRun(session.activeRunId, ownerOid, db);
        if (active) return { ...resultPayload(session, requestedCount, active.status, active.actorRunId), estimatedMaxCostUsd: actorCostEstimate(requestedCount) };
      }
      if (!allowExpand || session.posts.length >= requestedCount || session.posts.length >= 500) {
        session.exhausted ||= session.posts.length >= 500;
        if (db) await saveSession(session, db);
        return { ...resultPayload(session, requestedCount, "SUCCEEDED"), estimatedMaxCostUsd: 0 };
      }

      const pageNumber = session.nextPage;
      const runResponse = await startActorRun(criteria, requestedCount);
      session.activeRunId = runResponse.id;
      const run: SearchRun = { actorRunId: runResponse.id, sessionId: session.id, pageNumber, requestedCount, status: "RUNNING" };
      await saveRun(run, db);
      if (db) await saveSession(session, db);
      else searchSessions.set(session.id, session);
      return { ...resultPayload(session, requestedCount, "RUNNING", runResponse.id), estimatedMaxCostUsd: actorCostEstimate(requestedCount) };
    };

    if (!pool) {
      const targetSessionId = sessionId ?? (await createSession(ownerOid, criteria, undefined)).id;
      return withSessionLock(targetSessionId, () => start(undefined, false, targetSessionId));
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const response = await start(client, true);
      await client.query("COMMIT");
      return response;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  }

  async function getRunResult(ownerOid: string, runId: string) {
    const pool = getPool();
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(runId)) throw new ApiError(400, "Run ID is invalid.");
    const run = await loadRun(runId, ownerOid);
    if (!run) throw new ApiError(404, "LinkedIn search run was not found.");
    const session = await loadSession(run.sessionId, ownerOid);
    if (!session) throw new ApiError(404, "Search session was not found.");
    const searchKeyword = session.criteria.keyword;
    if (run.status === "SUCCEEDED") return resultPayload(session, run.requestedCount, run.status, run.actorRunId);

    const token = process.env.APIFY_API_TOKEN;
    if (!token) throw new ApiError(503, "APIFY_API_TOKEN is not configured on the server.");
    const runResponse = await fetch(`https://api.apify.com/v2/actor-runs/${encodeURIComponent(runId)}`, {
      headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal: AbortSignal.timeout(15_000),
    });
    if (!runResponse.ok) throw new ApiError(502, `Could not read the Apify run (HTTP ${runResponse.status}).`);
    const runPayload: unknown = await runResponse.json();
    const actorRun = record(record(runPayload).data);
    const status = firstString(actorRun.status);
    run.status = status;
    if (status !== "SUCCEEDED") {
      if (["FAILED", "ABORTED", "TIMED-OUT"].includes(status)) {
        session.activeRunId = "";
        await saveSession(session);
      }
      await saveRun(run);
      return { status, runId, sessionId: session.id, error: ["FAILED", "ABORTED", "TIMED-OUT"].includes(status) ? `The LinkedIn search ended with status ${status}.` : undefined };
    }

    const datasetId = firstString(actorRun.defaultDatasetId);
    if (!datasetId) throw new ApiError(502, "Apify completed without a result dataset.");
    const datasetResponse = await fetch(`https://api.apify.com/v2/datasets/${encodeURIComponent(datasetId)}/items?format=json&clean=true&limit=${run.requestedCount}`, {
      headers: { Authorization: `Bearer ${token}` }, cache: "no-store", signal: AbortSignal.timeout(20_000),
    });
    if (!datasetResponse.ok) throw new ApiError(502, "Could not load LinkedIn results from Apify.");
    const items: unknown = await datasetResponse.json();
    if (!Array.isArray(items)) throw new ApiError(502, "Apify returned an unexpected dataset format.");
    const incoming = items.map((item) => normalizePost(item, searchKeyword)).filter((post) => post.text.trim().length > 0);

    if (pool) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const lockedSession = await loadSession(run.sessionId, ownerOid, client, true);
        if (!lockedSession) throw new ApiError(404, "Search session was not found.");
        const known = new Set(lockedSession.posts.map((post) => post.id));
        lockedSession.posts.push(...incoming.filter((post) => !known.has(post.id) && known.add(post.id)));
        lockedSession.posts = lockedSession.posts.slice(0, 500);
        lockedSession.nextPage = Math.max(lockedSession.nextPage, run.pageNumber + 1);
        lockedSession.exhausted = lockedSession.posts.length >= 500;
        lockedSession.activeRunId = "";
        run.status = "SUCCEEDED";
        await saveSession(lockedSession, client);
        await saveRun(run, client);
        await client.query("COMMIT");
        return resultPayload(lockedSession, run.requestedCount, "SUCCEEDED", run.actorRunId);
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally { client.release(); }
    } else {
      const known = new Set(session.posts.map((post) => post.id));
      session.posts.push(...incoming.filter((post) => !known.has(post.id) && known.add(post.id)));
      session.posts = session.posts.slice(0, 500);
      session.nextPage = Math.max(session.nextPage, run.pageNumber + 1);
      session.exhausted = session.posts.length >= 500;
      session.activeRunId = "";
      run.status = "SUCCEEDED";
      searchSessions.set(session.id, session);
      searchRuns.set(run.actorRunId, run);
      return resultPayload(session, run.requestedCount, "SUCCEEDED", run.actorRunId);
    }
  }

  async function handleSocialIntelligence(
    request: IncomingMessage,
    response: ServerResponse,
    url: URL,
    ownerOid: string,
  ): Promise<boolean> {
    const base = "/api/social-intelligence/linkedin";
    const pool = getPool();

    if (request.method === "GET" && url.pathname === `${base}/avatar`) {
      await sendLinkedInAvatar(url.searchParams.get("url") ?? "", response);
      return true;
    }
    if (request.method === "GET" && url.pathname === `${base}/posts`) {
      sendJson(response, 200, await createPostFeed(pool).getSocialPosts(url.searchParams));
      return true;
    }
    if (request.method === "DELETE" && url.pathname === `${base}/posts`) {
      const parsed = savedPostSchema.pick({ postId: true }).safeParse(await readJson(request));
      if (!parsed.success) throw new ApiError(400, "Feed post ID is invalid.");
      sendJson(response, 200, await deleteSocialPost(parsed.data.postId, ownerOid));
      return true;
    }
    if (request.method === "GET" && url.pathname === `${base}/watchlists`) {
      sendJson(response, 200, await getWatchlists());
      return true;
    }
    if (request.method === "PUT" && url.pathname === `${base}/watchlists`) {
      const parsed = watchlistUpdateSchema.safeParse(await readJson(request));
      if (!parsed.success) throw new ApiError(400, "Group names or keywords are invalid. Use one keyword per line.");
      sendJson(response, 200, await saveWatchlists(parsed.data.groups));
      return true;
    }
    if (request.method === "GET" && url.pathname === `${base}/status`) {
      sendJson(response, 200, await getScanStatus());
      return true;
    }
    if (request.method === "GET" && url.pathname === `${base}/saved`) {
      const scope = url.searchParams.get("scope")?.trim().toLowerCase() === "my" ? "my" : "team";
      sendJson(response, 200, await getSavedSocialPosts(ownerOid, scope));
      return true;
    }
    if (request.method === "GET" && url.pathname === `${base}/context`) {
      const postId = url.searchParams.get("postId")?.trim() ?? "";
      if (!postId || postId.length > 500) throw new ApiError(400, "Feed post ID is invalid.");
      sendJson(response, 200, await getSocialPostContext(ownerOid, postId));
      return true;
    }
    if (request.method === "POST" && url.pathname === `${base}/saved/import`) {
      const parsed = legacySavedPostsSchema.safeParse(await readJson(request));
      if (!parsed.success) throw new ApiError(400, "Legacy saved post IDs are invalid.");
      sendJson(response, 200, await importLegacySavedSocialPosts(ownerOid, parsed.data.postIds));
      return true;
    }
    if (request.method === "POST" && url.pathname === `${base}/saved`) {
      const parsed = savedPostSchema.safeParse(await readJson(request));
      if (!parsed.success) throw new ApiError(400, "Saved post details are invalid.");
      sendJson(
        response,
        200,
        await saveSocialPost(
          ownerOid,
          parsed.data.postId,
          parsed.data.note,
          parsed.data.visibility,
          parsed.data.followUpAt ?? null,
        ),
      );
      return true;
    }
    if (request.method === "DELETE" && url.pathname === `${base}/saved`) {
      const parsed = savedPostSchema.pick({ postId: true }).safeParse(await readJson(request));
      if (!parsed.success) throw new ApiError(400, "Saved post details are invalid.");
      sendJson(response, 200, await removeSavedSocialPost(ownerOid, parsed.data.postId));
      return true;
    }
    if (request.method === "POST" && url.pathname === base) {
      const parsed = searchSchema.safeParse(await readJson(request));
      if (!parsed.success) throw new ApiError(400, "Search settings are invalid.");
      if (!isValidDateOnly(parsed.data.scrape_until)) throw new ApiError(400, "The Scrape until date must be a valid calendar date.");
      const { count, sessionId, allowExpand = true, ...criteria } = parsed.data;
      const result = await startSearch(ownerOid, criteria, count, sessionId, allowExpand);
      sendJson(response, result.status === "SUCCEEDED" ? 200 : 202, result);
      return true;
    }
    const match = url.pathname.match(/^\/api\/social-intelligence\/linkedin\/runs\/([A-Za-z0-9_-]{1,64})$/);
    if (request.method === "GET" && match) {
      const result = await getRunResult(ownerOid, match[1]);
      sendJson(response, result.status === "SUCCEEDED" ? 200 : 202, result);
      return true;
    }
    return false;
  }

  return {
    runDailySocialScan,
    getWatchlists,
    handleSocialIntelligence,
  };
}
