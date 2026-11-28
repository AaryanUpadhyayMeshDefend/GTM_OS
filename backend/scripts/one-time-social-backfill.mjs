import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";

const actorId = "harvestapi~linkedin-post-search";
const resultCap = 1000;
const chargeCapUsd = Number(process.env.SOCIAL_BACKFILL_CHARGE_CAP_USD ?? 4.97);
const startPage = Number(process.env.SOCIAL_BACKFILL_START_PAGE ?? 1);
const now = new Date();
const cutoff = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
const utcDate = (date) => date.toISOString().slice(0, 10);
const indiaDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
}).format(now);

function object(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function text(value) {
  return typeof value === "string" ? value.trim() : "";
}

function number(value) {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : null;
}

function firstText(...values) {
  return values.find((value) => typeof value === "string" && value.trim())?.trim() ?? "";
}

function firstNumber(...values) {
  return values.map(number).find((value) => value !== null) ?? null;
}

function linkedinUrl(...values) {
  for (const value of values) {
    try {
      const parsed = new URL(text(value));
      if (parsed.protocol === "https:" && (parsed.hostname === "linkedin.com" || parsed.hostname.endsWith(".linkedin.com"))) return parsed.toString();
    } catch {}
  }
  return "";
}

function linkedinAvatarUrl(...values) {
  for (const value of values) {
    try {
      const parsed = new URL(text(value));
      if (parsed.protocol === "https:" && (parsed.hostname === "licdn.com" || parsed.hostname.endsWith(".licdn.com"))) return parsed.toString();
    } catch {}
  }
  return "";
}

function textList(value) {
  if (typeof value === "string") return value.split(/[\s,]+/).filter(Boolean);
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => typeof entry === "string" ? [entry] : [firstText(object(entry).url, object(entry).src, object(entry).text)]).filter(Boolean);
}

function reactionCountByType(type, ...values) {
  for (const value of values) {
    if (Array.isArray(value)) {
      const reaction = value.map(object).find((item) => firstText(item.type, item.name).toUpperCase() === type);
      const count = number(object(reaction).count);
      if (count !== null) return count;
    } else {
      const counts = object(value);
      const count = firstNumber(counts[type], counts[type.toLowerCase()]);
      if (count !== null) return count;
    }
  }
  return null;
}

function normalize(value, phrases) {
  const item = object(value);
  const author = object(item.author);
  const authorAvatar = object(author.avatar);
  const stats = object(item.stats);
  const engagement = object(item.engagement);
  const reactionsRecord = object(item.reactions);
  const posted = object(item.posted_at ?? item.postedAt);
  const content = object(item.content);
  const hashtags = textList(item.hashtags);
  const postText = firstText(item.text, item.post_text, item.postText, typeof item.content === "string" ? item.content : null, content.text, content.description, item.description);
  const allText = `${postText} ${hashtags.join(" ")}`.normalize("NFKC").toLocaleLowerCase("en-US").replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, " ");
  const matches = phrases.filter((phrase) => {
    const normalized = phrase.normalize("NFKC").toLocaleLowerCase("en-US").replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, " ");
    return ` ${allText} `.includes(` ${normalized} `);
  });
  const postedAt = firstText(posted.date, posted.timestamp, item.postedAtTimestamp, item.posted_at, item.postedAt, item.published_at, item.publishedAt, item.created_at, item.createdAt, item.date)
    || (number(item.postedAtTimestamp) !== null ? new Date(item.postedAtTimestamp).toISOString() : "");
  const postUrl = linkedinUrl(item.linkedinUrl, item.url, item.postUrl, item.post_url, item.linkedin_url);
  const authorName = typeof item.author === "string" ? item.author : "";
  const authorNameValue = firstText(author.name, author.full_name, author.fullName, item.author_name, item.authorName, authorName) || "LinkedIn member";
  const id = firstText(item.postId, item.activity_id, item.activityId, item.postUrn, item.full_urn, item.fullUrn, item.urn, item.id, postUrl)
    || createHash("sha256").update(`${postedAt}\n${authorNameValue}\n${postText}`).digest("hex");
  const media = item.media ?? item.attachments ?? item.images ?? item.media_attachments ?? content.media ?? content.images ?? content.image ?? content.video;
  const mediaUrls = textList(media).filter((url) => {
    try { return new URL(url).protocol === "https:"; } catch { return false; }
  }).slice(0, 5);
  const reactions = firstNumber(stats.total_reactions, stats.totalReactions, stats.reactions, item.total_reactions, item.totalReactions, item.reaction_count, item.reactionCount, item.reactions, reactionsRecord.total, reactionsRecord.count, engagement.reactions, engagement.totalReactions);
  const likes = firstNumber(stats.likes, stats.like_count, stats.likeCount, item.like_count, item.likeCount, item.likes, engagement.likes, engagement.likeCount)
    ?? reactionCountByType("LIKE", stats.reactions, item.reactions, engagement.topReactionTypes);
  const comments = firstNumber(stats.comments, stats.comment_count, stats.commentCount, item.comments_count, item.commentsCount, item.comment_count, item.commentCount, item.comments, engagement.comments, engagement.commentCount);
  return {
    id,
    author: authorNameValue,
    authorHeadline: firstText(author.headline, author.info, item.author_headline, item.authorHeadline),
    authorCompany: firstText(author.company, author.company_name, author.companyName, item.author_company, item.authorCompany),
    authorProfileUrl: linkedinUrl(author.profile_url, author.profileUrl, author.linkedinUrl, author.url, item.author_url, item.authorUrl, item.authorLinkedinUrl),
    authorAvatarUrl: linkedinAvatarUrl(authorAvatar.url, author.avatarUrl, author.profilePictureUrl, item.authorAvatarUrl, item.author_avatar_url),
    text: postText,
    postUrl,
    publishedAt: postedAt,
    keyword: matches.join(", "),
    reactions,
    likes,
    comments,
    hashtags,
    mediaUrls,
    matches,
  };
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_SSL === "true"
    ? { rejectUnauthorized: true, ca: await readFile(process.env.DATABASE_SSL_CA_FILE, "utf8") }
    : undefined,
  max: 2,
  connectionTimeoutMillis: 10_000,
});

let runId = "";
let scanReserved = false;

try {
  assert.ok(process.env.APIFY_API_TOKEN, "APIFY_API_TOKEN is missing.");
  assert.ok(process.env.DATABASE_URL, "DATABASE_URL is missing.");
  assert.ok(Number.isFinite(chargeCapUsd) && chargeCapUsd > 0 && chargeCapUsd <= 4.97, "The remaining spend cap must be between $0 and $4.97.");
  assert.ok(Number.isInteger(startPage) && startPage >= 1 && startPage <= 100, "The LinkedIn start page must be between 1 and 100.");
  assert.ok(containsPhrase("cyber recovery", "cyber recovery"));
  assert.ok(!containsPhrase("cyber resilience", "cyber recovery"));

  function containsPhrase(source, phrase) {
    const normalizeText = (value) => value.normalize("NFKC").toLocaleLowerCase("en-US").replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, " ");
    return ` ${normalizeText(source)} `.includes(` ${normalizeText(phrase)} `);
  }

  const apifyCheck = await fetch("https://api.apify.com/v2/users/me", {
    headers: { Authorization: `Bearer ${process.env.APIFY_API_TOKEN}` },
    signal: AbortSignal.timeout(15_000),
  });
  if (!apifyCheck.ok) throw new Error(`Apify token validation failed (HTTP ${apifyCheck.status}).`);

  const termsResult = await pool.query(
    `SELECT watchlist.phrase
       FROM social_watchlist_terms AS watchlist
       LEFT JOIN social_linkedin_post_terms AS post_term ON post_term.phrase = watchlist.phrase
      WHERE watchlist.active = true
      GROUP BY watchlist.phrase
      ORDER BY count(post_term.post_id), watchlist.phrase`,
  );
  const phrases = termsResult.rows.map(({ phrase }) => phrase);
  assert.ok(phrases.length > 0, "The active watchlist must contain at least one phrase before the run.");
  const queryPhraseLimit = Number(process.env.SOCIAL_BACKFILL_QUERY_PHRASE_LIMIT ?? phrases.length);
  assert.ok(Number.isInteger(queryPhraseLimit) && queryPhraseLimit > 0 && queryPhraseLimit <= phrases.length, "The phrase query limit must be between 1 and the active watchlist size.");
  const searchQueries = phrases.slice(0, queryPhraseLimit).map((phrase) => `"${phrase.replaceAll('"', '\\"')}"`);
  const postsPerQuery = Number(process.env.SOCIAL_BACKFILL_POSTS_PER_QUERY ?? Math.floor(resultCap / searchQueries.length));
  assert.ok(Number.isInteger(postsPerQuery) && postsPerQuery > 0 && postsPerQuery * searchQueries.length <= resultCap, "Per-phrase result caps must not exceed the 1,000-post limit.");
  assert.ok(searchQueries.every((query) => query.length <= 500), "Search queries must fit LinkedIn's query length limit.");
  assert.ok(postsPerQuery * searchQueries.length <= resultCap, "Search result caps must not exceed the 1,000-post limit.");

  const reservation = await pool.query(
    `INSERT INTO social_scan_runs (run_date, status, window_start, window_end, requested_count)
     VALUES ($1::date, 'STARTING', $2::date, $3::date, $4)
     ON CONFLICT (run_date) DO UPDATE
       SET status = 'STARTING', actor_run_id = NULL, dataset_id = NULL,
           total_posts = CASE WHEN social_scan_runs.status = 'SUCCEEDED' THEN social_scan_runs.total_posts ELSE 0 END,
           new_posts = CASE WHEN social_scan_runs.status = 'SUCCEEDED' THEN social_scan_runs.new_posts ELSE 0 END,
           error = NULL, started_at = now(), completed_at = NULL
       WHERE (social_scan_runs.status = 'FAILED'
         AND social_scan_runs.error IN (
           'Apify run ended with status FAILED.',
           'Actor returned no watchlist phrase matches; no posts were imported.'
         )
         AND social_scan_runs.actor_run_id IS NOT NULL
         AND social_scan_runs.total_posts IN (0, 1)
         AND social_scan_runs.new_posts = 0)
         OR (social_scan_runs.status = 'SUCCEEDED' AND social_scan_runs.new_posts < social_scan_runs.requested_count)
     RETURNING run_date, new_posts`,
    [indiaDate, utcDate(cutoff), utcDate(now), resultCap],
  );
  if (!reservation.rowCount) throw new Error("A scan is already recorded for today; no paid run was started.");
  scanReserved = true;
  const savedBeforeRun = Number(reservation.rows[0].new_posts);
  const remainingPostSlots = Math.max(0, resultCap - savedBeforeRun);
  if (!remainingPostSlots) throw new Error("The 1,000-post database limit is already reached.");

  const startResponse = await fetch(`https://api.apify.com/v2/acts/${actorId}/runs?maxTotalChargeUsd=${chargeCapUsd}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.APIFY_API_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      searchQueries,
      maxPosts: postsPerQuery,
      startPage,
      postedLimit: "month",
      sortBy: "date",
      scrapeReactions: false,
      scrapeComments: false,
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!startResponse.ok) {
    throw new Error(`Apify rejected the run (HTTP ${startResponse.status}).`);
  }
  const started = object(object(await startResponse.json()).data);
  runId = text(started.id);
  if (!runId) throw new Error("Apify accepted a run but returned no run ID; the database reservation prevents a duplicate run today.");
  await pool.query("UPDATE social_scan_runs SET actor_run_id = $2, status = 'RUNNING' WHERE run_date = $1::date", [indiaDate, runId]);
  console.log(`Started HarvestAPI page ${startPage} (up to ${postsPerQuery * searchQueries.length} results; ${remainingPostSlots} database slots remain; $${chargeCapUsd} hard charge cap).`);

  const deadline = Date.now() + 30 * 60 * 1000;
  let actorRun = {};
  while (Date.now() < deadline) {
    const statusResponse = await fetch(`https://api.apify.com/v2/actor-runs/${encodeURIComponent(runId)}`, {
      headers: { Authorization: `Bearer ${process.env.APIFY_API_TOKEN}` },
      signal: AbortSignal.timeout(20_000),
    });
    if (!statusResponse.ok) throw new Error(`Could not read the Apify run status (HTTP ${statusResponse.status}); its ID is saved in the database.`);
    actorRun = object(object(await statusResponse.json()).data);
    const status = text(actorRun.status);
    if (status === "SUCCEEDED") break;
    if (["FAILED", "ABORTED", "TIMED-OUT"].includes(status)) throw new Error(`Apify run ended with status ${status}.`);
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }
  if (text(actorRun.status) !== "SUCCEEDED") throw new Error("Apify run is still processing after 30 minutes; its run ID is saved for recovery.");

  const datasetId = text(actorRun.defaultDatasetId);
  if (!datasetId) throw new Error("Apify run succeeded without a result dataset.");
  const datasetResponse = await fetch(`https://api.apify.com/v2/datasets/${encodeURIComponent(datasetId)}/items?format=json&clean=true&limit=${resultCap}`, {
    headers: { Authorization: `Bearer ${process.env.APIFY_API_TOKEN}` },
    signal: AbortSignal.timeout(45_000),
  });
  if (!datasetResponse.ok) throw new Error(`Could not load the Apify dataset (HTTP ${datasetResponse.status}).`);
  const rawItems = await datasetResponse.json();
  if (!Array.isArray(rawItems)) throw new Error("Apify returned an unexpected dataset format.");

  const deduplicated = new Map();
  for (const item of rawItems) {
    const post = normalize(item, phrases);
    const published = Date.parse(post.publishedAt);
    if (post.text && post.matches.length && Number.isFinite(published) && published >= cutoff.getTime() && published <= now.getTime()) {
      deduplicated.set(post.id, post);
    }
  }
  const matchingRecords = [...deduplicated.values()];
  const records = matchingRecords.slice(0, remainingPostSlots);
  if (!records.length) throw new Error("Actor returned no watchlist phrase matches; no posts were imported.");
  const client = await pool.connect();
  let insertedCount = 0;
  try {
    await client.query("BEGIN");
    const existingIds = new Set((await client.query(
      "SELECT post_id FROM social_linkedin_posts WHERE post_id = ANY($1::text[])",
      [records.map(({ id }) => id)],
    )).rows.map(({ post_id }) => post_id));
    const serialized = JSON.stringify(records.map((post) => ({
      id: post.id,
      post_url: post.postUrl,
      author: post.author,
      author_headline: post.authorHeadline,
      author_company: post.authorCompany,
      author_profile_url: post.authorProfileUrl,
      post_text: post.text,
      published_at: post.publishedAt,
      keyword: post.keyword,
      reactions: post.reactions,
      likes: post.likes,
      comments: post.comments,
      hashtags: post.hashtags,
      media_urls: post.mediaUrls,
      payload: post,
      matches: post.matches,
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
       SELECT p.post_id, matched.phrase
         FROM jsonb_to_recordset($1::jsonb) AS p(post_id text, matches jsonb)
         CROSS JOIN LATERAL jsonb_array_elements_text(p.matches) AS matched(phrase)
       ON CONFLICT DO NOTHING`,
      [JSON.stringify(records.map(({ id, matches }) => ({ post_id: id, matches })))],
    );
    insertedCount = records.filter(({ id }) => !existingIds.has(id)).length;
    await client.query(
      `UPDATE social_scan_runs
          SET status = 'SUCCEEDED', dataset_id = $2, total_posts = total_posts + $3,
              new_posts = new_posts + $4, error = NULL, completed_at = now()
        WHERE run_date = $1::date`,
      [indiaDate, datasetId, rawItems.length, insertedCount],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }

  const summary = await pool.query(
    `SELECT count(*)::int AS posts,
            count(*) FILTER (WHERE published_at >= $1::timestamptz)::int AS past_month,
            count(*) FILTER (WHERE likes IS NOT NULL)::int AS exact_likes,
            count(*) FILTER (WHERE reactions IS NOT NULL)::int AS with_reactions,
            COALESCE(max(COALESCE(likes, reactions)), 0)::int AS highest_engagement
       FROM social_linkedin_posts`,
    [cutoff.toISOString()],
  );
  console.log(JSON.stringify({
    actorItems: rawItems.length,
    strictPhraseMatches: records.length,
    newlyInserted: insertedCount,
    database: summary.rows[0],
    actorRunId: runId,
    actorCharge: actorRun.usageTotalUsd,
    chargedEvents: actorRun.chargedEventCounts,
    matchingCandidatesThisPage: matchingRecords.length,
  }));
} catch (error) {
  if (scanReserved) {
    await pool.query(
      `UPDATE social_scan_runs SET status = CASE WHEN status = 'FAILED' THEN 'FAILED' WHEN actor_run_id IS NULL THEN 'UNKNOWN' ELSE 'FAILED' END,
              error = $2, completed_at = now()
        WHERE run_date = $1::date AND status <> 'SUCCEEDED'`,
      [indiaDate, error instanceof Error ? error.message.slice(0, 1000) : "The one-time backfill failed."],
    ).catch(() => {});
  }
  console.error(error instanceof Error ? error.message : "One-time social backfill failed.");
  process.exitCode = 1;
} finally {
  await pool.end();
}
