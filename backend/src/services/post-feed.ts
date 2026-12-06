import type { Pool } from "pg";
import { ApiError } from "../http/json.js";
import { normalizeSearchText, isValidDateOnly, kolkataMidnight, shiftDate } from "../lib/search-filters.js";
import type { LinkedInPost, MatchMode, SearchCriteria } from "../types/social.js";
export function createPostFeed(pool: Pool | undefined) {
async function getTrackerPosts(searchParams: URLSearchParams) {
  if (!pool) throw new ApiError(503, "PostgreSQL is required for People Tracker.");
  const limit = Math.max(1, Math.min(200, Number.parseInt(searchParams.get("limit") ?? "200", 10) || 200));
  const offset = Math.max(0, Math.min(1_000_000, Number.parseInt(searchParams.get("offset") ?? "0", 10) || 0));
  const excluded = parseExcludedTerms(searchParams.get("exclude") ?? "");
  const pinIds = (searchParams.get("pin_ids") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s.length <= 512)
    .slice(0, 12);
  const values: unknown[] = [];
  const add = (value: unknown) => { values.push(value); return `$${values.length}`; };
  const where = ["target.active = true"];
  for (const term of excluded) where.push(`NOT (to_tsvector('simple', coalesce(post.text, '')) @@ phraseto_tsquery('simple', ${add(term)}))`);
  const whereClause = `WHERE ${where.join(" AND ")}`;
  const selectCols = `SELECT post_id AS id, profile_url AS "targetUrl", post_url AS url, author_name AS "authorName",
       author_headline AS "authorHeadline", author_profile_url AS "authorProfileUrl",
       author_avatar_url AS "authorAvatar", post_type AS "postType", posted_at AS "postedAt",
       text, stats, media, article, document, reshared_post AS "resharedPost",
       matched_terms AS "matchedTerms", topic, relevance_reason AS "relevanceReason",
       target.display_name AS "targetName"`;
  const [result, count, pinnedRes] = await Promise.all([
    pool.query(
      `${selectCols}
       FROM people_tracker_posts post JOIN people_tracker_targets target USING (profile_url)
       ${whereClause} ORDER BY posted_at DESC NULLS LAST LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
      [...values, limit, offset],
    ),
    pool.query<{ total: string }>(`SELECT count(*)::text AS total FROM people_tracker_posts post JOIN people_tracker_targets target USING (profile_url) ${whereClause}`, values),
    pinIds.length > 0 && offset === 0
      ? pool.query(
          `${selectCols}
           FROM people_tracker_posts post JOIN people_tracker_targets target USING (profile_url)
          WHERE target.active = true AND post.post_id = ANY($1::text[])
          ORDER BY posted_at DESC NULLS LAST`,
          [pinIds],
        )
      : Promise.resolve({ rows: [] as any[] }),
  ]);
  const merged = [...pinnedRes.rows, ...result.rows];
  const seen = new Set<string>();
  const deduped = merged.filter((r) => {
    if (seen.has(r.id)) return false;
    seen.add(r.id);
    return true;
  });
  const total = Number(count.rows[0]?.total ?? 0);
  return { posts: deduped, offset, nextOffset: offset + result.rows.length, total, hasMore: offset + result.rows.length < total };
}

function parseExcludedTerms(input: string) {
  if (input.length > 300) throw new ApiError(400, "Excluded words must be 300 characters or fewer.");
  const terms = [...new Set(input.split(/[,\n]+/).map(normalizeSearchText).filter(Boolean))];
  if (terms.length > 20) throw new ApiError(400, "Enter no more than 20 excluded phrases.");
  return terms;
}

async function getSocialPosts(parameters: URLSearchParams) {
  if (!pool) throw new ApiError(503, "PostgreSQL is required for the shared LinkedIn feed.");
  const keyword = parameters.get("keyword")?.trim() ?? "";
  if (keyword.length > 300) throw new ApiError(400, "Search text must be 300 characters or fewer.");
  const excluded = parseExcludedTerms(parameters.get("exclude") ?? "");
  const matchMode = parameters.get("matchMode") ?? "any";
  if (!(["any", "all", "phrase"] as const).includes(matchMode as MatchMode)) throw new ApiError(400, "Keyword match mode is invalid.");
  const groupKey = parameters.get("group") ?? "all";
  const sort = parameters.get("sort") ?? "date_posted";
  if (!(["relevance", "date_posted", "likes", "comments"] as const).includes(sort as SearchCriteria["sort_type"])) throw new ApiError(400, "Sort order is invalid.");
  const limitValue = Number(parameters.get("count") ?? 30);
  if (!Number.isInteger(limitValue) || limitValue < 1 || limitValue > 500) throw new ApiError(400, "Result count must be from 1 to 500.");
  const conditions: string[] = ["post.deleted_at IS NULL"];
  const values: unknown[] = [];
  const add = (value: unknown) => { values.push(value); return `$${values.length}`; };
  if (groupKey !== "all") conditions.push(`EXISTS (SELECT 1 FROM social_linkedin_post_terms term JOIN social_watchlist_terms watch USING (phrase) WHERE term.post_id = post.post_id AND watch.group_key = ${add(groupKey)} AND watch.active = true)`);
  if (keyword) {
    const normalized = normalizeSearchText(keyword);
    const terms = matchMode === "phrase" ? [normalized] : [...new Set(keyword.split(/[,\n]+/).map(normalizeSearchText).filter(Boolean))];
    if (!terms.length) throw new ApiError(400, "Enter one or more search phrases.");
    if (terms.length > 20) throw new ApiError(400, "Enter no more than 20 search phrases.");
    const matches = terms.map((term) => `post.search_document @@ phraseto_tsquery('simple', ${add(term)})`);
    conditions.push(`(${matches.join(matchMode === "all" ? " AND " : " OR ")})`);
  }
  for (const term of excluded) conditions.push(`NOT (post.search_document @@ phraseto_tsquery('simple', ${add(term)}))`);
  const fromDate = parameters.get("from_date") ?? "";
  const toDate = parameters.get("to_date") ?? "";
  if (!isValidDateOnly(fromDate) || !isValidDateOnly(toDate)) throw new ApiError(400, "The selected date range is invalid.");
  if (fromDate && toDate && fromDate > toDate) throw new ApiError(400, "The start date must be on or before the end date.");
  if (fromDate) conditions.push(`post.published_at >= ${add(kolkataMidnight(fromDate).toISOString())}::timestamptz`);
  if (toDate) conditions.push(`post.published_at < ${add(kolkataMidnight(shiftDate(toDate, 1)).toISOString())}::timestamptz`);
  const minLikes = parameters.get("min_likes") ?? "";
  if (minLikes) {
    const value = Number(minLikes);
    if (!Number.isSafeInteger(value) || value < 0) throw new ApiError(400, "Minimum likes or reactions must be a non-negative whole number.");
    conditions.push(`COALESCE(post.likes, post.reactions) >= ${add(value)}`);
  }
  const tag = parameters.get("tag") ?? "";
  if (tag.length > 100) throw new ApiError(400, "Hashtag filter is too long.");
  if (tag) conditions.push(`post.hashtags @> ${add(JSON.stringify([tag]))}::jsonb`);
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const order = sort === "likes" ? "COALESCE(post.likes, post.reactions) DESC NULLS LAST, post.published_at DESC NULLS LAST"
    : sort === "comments" ? "post.comments DESC NULLS LAST, post.published_at DESC NULLS LAST"
      : sort === "date_posted" ? "post.published_at DESC NULLS LAST"
        : "post.last_seen_at DESC, post.published_at DESC NULLS LAST";
  const countResult = await pool.query<{ count: string; earliest_post_date: string | null; latest_post_date: string | null }>(
    `SELECT count(*)::text AS count,
       (SELECT min((published_at AT TIME ZONE 'Asia/Kolkata')::date)::text FROM social_linkedin_posts WHERE published_at IS NOT NULL AND deleted_at IS NULL) AS earliest_post_date,
       (SELECT max((published_at AT TIME ZONE 'Asia/Kolkata')::date)::text FROM social_linkedin_posts WHERE published_at IS NOT NULL AND deleted_at IS NULL) AS latest_post_date
       FROM social_linkedin_posts post ${where}`,
    values,
  );
  const earliestPostDate = countResult.rows[0]?.earliest_post_date ?? null;
  const latestPostDate = countResult.rows[0]?.latest_post_date ?? null;
  if (latestPostDate && ((fromDate && fromDate > latestPostDate) || (toDate && toDate > latestPostDate))) {
    throw new ApiError(400, `Dates must be on or before the latest collected post date (${latestPostDate}).`);
  }
  const pinIds = (parameters.get("pin_ids") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s.length <= 512)
    .slice(0, 12);
  const totalCount = Number(countResult.rows[0]?.count ?? 0);
  const [rows, pinnedRows] = await Promise.all([
    pool.query<{ payload: LinkedInPost }>(
      `SELECT payload FROM social_linkedin_posts post ${where} ORDER BY ${order} LIMIT ${add(limitValue)}`,
      values,
    ),
    pinIds.length > 0
      ? pool.query<{ payload: LinkedInPost }>(
          `SELECT payload FROM social_linkedin_posts WHERE deleted_at IS NULL AND post_id = ANY($1::text[])`,
          [pinIds],
        )
      : Promise.resolve({ rows: [] as Array<{ payload: LinkedInPost }> }),
  ]);
  const merged = [...pinnedRows.rows, ...rows.rows].map(({ payload }) => payload);
  const seen = new Set<string>();
  const deduped = merged.filter((p) => {
    if (seen.has(p.id)) return false;
    seen.add(p.id);
    return true;
  });
  return { posts: deduped, resultCount: totalCount, fetchedCount: rows.rowCount ?? 0, requestedCount: limitValue, earliestPostDate, latestPostDate };
}


return { getTrackerPosts, getSocialPosts };
}
