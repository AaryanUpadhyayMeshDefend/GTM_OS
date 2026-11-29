import { createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Pool } from "pg";
import type { PgBoss } from "pg-boss";
import { z } from "zod";
import { ApiError, readJson, sendJson } from "../http/json.js";
import { record, firstString, textList, secureHttpsUrl, firstNumber, linkedinUrl } from "../lib/social-normalization.js";
import { createPostFeed } from "../services/post-feed.js";
import type { createPeopleTrackerService } from "../services/people-tracker.js";
import { enqueueTejasDraft, linkedinDraftRequestSchema } from "../workers/linkedin-ingestion-worker.js";
import type { LinkedInPost } from "../types/social.js";

const trackerTargetSchema = z.object({ profileUrl: z.string().trim().min(1).max(500) }).strict();
const trackerSavedPostSchema = z.object({
  profileUrl: z.string().trim().min(1).max(500),
  postId: z.string().trim().min(1).max(2048),
  note: z.string().max(2000).optional().default(""),
  visibility: z.enum(["team", "private"]).optional().default("team"),
  followUpAt: z.string().trim().max(64).nullable().optional(),
}).strict();

function trackerSavedPostId(profileUrl: string, postId: string) {
  return `people-tracker:${createHash("sha256").update(`${profileUrl}\n${postId}`).digest("hex")}`;
}

export async function handlePeopleTracker(input: {
  request: IncomingMessage;
  response: ServerResponse;
  url: URL;
  ownerOid: string;
  pool: Pool | undefined;
  boss: PgBoss | undefined;
  peopleTracker: () => ReturnType<typeof createPeopleTrackerService>;
}): Promise<boolean> {
  const { request, response, url, ownerOid, pool, boss, peopleTracker } = input;
  const trackerBase = "/api/people-tracker";
  if (!url.pathname.startsWith(`${trackerBase}/`)) return false;

  if (request.method === "POST" && url.pathname === `${trackerBase}/drafts`) {
    const parsed = linkedinDraftRequestSchema.safeParse(await readJson(request));
    if (!parsed.success) throw new ApiError(400, "LinkedIn post details are invalid.");
    if (!pool || !boss) throw new ApiError(503, "The Tejas draft worker is not available; configure PostgreSQL and an AI provider, then restart the backend.");
    try {
      sendJson(response, 202, await enqueueTejasDraft(boss, pool, ownerOid, parsed.data));
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : "The Tejas draft pipeline could not be queued.";
      throw new ApiError(message.includes("no longer available") ? 404 : 503, message);
    }
  }
  if (request.method === "GET" && url.pathname === `${trackerBase}/targets`) {
    sendJson(response, 200, { targets: await peopleTracker().getTrackerTargets() });
    return true;
  }
  if (request.method === "POST" && url.pathname === `${trackerBase}/targets`) {
    const parsed = trackerTargetSchema.safeParse(await readJson(request));
    if (!parsed.success) throw new ApiError(400, "Enter a valid LinkedIn profile URL.");
    sendJson(response, 200, { target: await peopleTracker().saveTrackerTarget(parsed.data.profileUrl) });
    return true;
  }
  if (request.method === "DELETE" && url.pathname === `${trackerBase}/targets`) {
    const parsed = trackerTargetSchema.safeParse(await readJson(request));
    if (!parsed.success) throw new ApiError(400, "Tracked profile details are invalid.");
    sendJson(response, 200, await peopleTracker().deactivateTrackerTarget(parsed.data.profileUrl));
    return true;
  }
  if (request.method === "GET" && url.pathname === `${trackerBase}/posts`) {
    sendJson(response, 200, await createPostFeed(pool).getTrackerPosts(url.searchParams));
    return true;
  }
  if (request.method === "GET" && url.pathname === `${trackerBase}/saved`) {
    if (!pool) throw new ApiError(503, "PostgreSQL is required for saved LinkedIn posts.");
    const scope = url.searchParams.get("scope")?.trim().toLowerCase() === "my" ? "my" : "team";
    const result = await pool.query<{
      owner_oid: string;
      source_profile_url: string;
      source_post_id: string;
      visibility: string | null;
      follow_up_at: Date | null;
    }>(
      `SELECT owner_oid, source_profile_url, source_post_id,
              COALESCE(visibility, 'team') AS visibility, follow_up_at
         FROM social_linkedin_saved_posts
        WHERE (owner_oid = $1 OR ($2 = 'team' AND COALESCE(visibility, 'team') = 'team'))
          AND source = 'people-tracker'
          AND source_profile_url IS NOT NULL AND source_post_id IS NOT NULL`,
      [ownerOid, scope],
    );
    sendJson(response, 200, {
      scope,
      savedPosts: result.rows.map((r) => ({
        profileUrl: r.source_profile_url,
        postId: r.source_post_id,
        savedByOid: r.owner_oid,
        visibility: (r.visibility === "private" ? "private" : "team") as "team" | "private",
        followUpAt: r.follow_up_at,
        isMine: r.owner_oid === ownerOid,
      })),
    });
    return true;
  }
  if (request.method === "POST" && url.pathname === `${trackerBase}/saved`) {
    const parsed = trackerSavedPostSchema.safeParse(await readJson(request));
    if (!parsed.success) throw new ApiError(400, "Saved post details are invalid.");
    if (!pool) throw new ApiError(503, "PostgreSQL is required for saved LinkedIn posts.");
    const normalizedProfileUrl = peopleTracker().parseTrackerProfile(parsed.data.profileUrl).profileUrl;
    const result = await pool.query<{
      post_id: string; post_url: string; author_name: string; author_headline: string; author_profile_url: string;
      author_avatar_url: string; published_at: string | null; text: string; stats: Record<string, unknown>;
      media: unknown; article: unknown; document: unknown; matched_terms: string[]; topic: string;
    }>(
      `SELECT post.post_id, post.post_url, post.author_name, post.author_headline, post.author_profile_url,
         post.author_avatar_url, to_char(post.posted_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS published_at,
         post.text, post.stats, post.media, post.article, post.document, post.matched_terms, post.topic
       FROM people_tracker_posts post JOIN people_tracker_targets target USING (profile_url)
       WHERE target.active = true AND post.profile_url = $1 AND post.post_id = $2`,
      [normalizedProfileUrl, parsed.data.postId],
    );
    const row = result.rows[0];
    if (!row) throw new ApiError(404, "This post is no longer available in People Tracker.");
    const stats = record(row.stats);
    const media = record(row.media);
    const article = record(row.article);
    const document = record(row.document);
    const mediaUrls = [...textList(media.images), ...textList(media.videos), firstString(media.url), firstString(article.url), firstString(document.url)]
      .map(secureHttpsUrl).filter(Boolean).slice(0, 5);
    const reactionCounts = ["like", "support", "love", "insight", "celebrate", "funny"]
      .map((type) => firstNumber(stats[type], stats[type.toUpperCase()]));
    const payload: LinkedInPost = {
      id: trackerSavedPostId(normalizedProfileUrl, parsed.data.postId),
      author: row.author_name,
      authorHeadline: row.author_headline,
      authorCompany: "",
      authorProfileUrl: linkedinUrl(row.author_profile_url) || normalizedProfileUrl,
      authorAvatarUrl: secureHttpsUrl(row.author_avatar_url),
      text: row.text,
      postUrl: linkedinUrl(row.post_url),
      publishedAt: row.published_at ?? "",
      keyword: row.matched_terms.join(", ") || row.topic,
      reactions: reactionCounts.every((count) => count === null) ? null : reactionCounts.reduce<number>((sum, count) => sum + (count ?? 0), 0),
      likes: firstNumber(stats.like, stats.likes),
      comments: firstNumber(stats.comments),
      hashtags: [],
      mediaUrls,
    };
    const followUpAt =
      parsed.data.followUpAt && !Number.isNaN(Date.parse(parsed.data.followUpAt))
        ? new Date(parsed.data.followUpAt).toISOString()
        : null;
    const saved = await pool.query<{
      post_payload: LinkedInPost;
      note: string;
      saved_at: Date;
      visibility: string;
      follow_up_at: Date | null;
    }>(
      `INSERT INTO social_linkedin_saved_posts (owner_oid, post_id, post_payload, note, source, source_profile_url, source_post_id, visibility, follow_up_at)
       VALUES ($1, $2, $3::jsonb, $4, 'people-tracker', $5, $6, $7, $8::timestamptz)
       ON CONFLICT (owner_oid, post_id) DO UPDATE SET post_payload = EXCLUDED.post_payload, note = EXCLUDED.note,
         source = EXCLUDED.source, source_profile_url = EXCLUDED.source_profile_url, source_post_id = EXCLUDED.source_post_id,
         visibility = EXCLUDED.visibility,
         follow_up_at = CASE WHEN $8::timestamptz IS NOT NULL THEN $8::timestamptz ELSE social_linkedin_saved_posts.follow_up_at END,
         updated_at = now()
       RETURNING post_payload, note, saved_at, COALESCE(visibility, 'team') AS visibility, follow_up_at`,
      [
        ownerOid,
        payload.id,
        JSON.stringify(payload),
        parsed.data.note,
        normalizedProfileUrl,
        parsed.data.postId,
        parsed.data.visibility,
        followUpAt,
      ],
    );
    const savedRow = saved.rows[0];
    sendJson(response, 200, {
      savedPost: {
        post: savedRow.post_payload,
        note: savedRow.note,
        savedAt: savedRow.saved_at,
        source: "people-tracker",
        sourceProfileUrl: normalizedProfileUrl,
        sourcePostId: parsed.data.postId,
        visibility: savedRow.visibility,
        followUpAt: savedRow.follow_up_at,
        isMine: true,
      },
    });
    return true;
  }
  if (request.method === "DELETE" && url.pathname === `${trackerBase}/saved`) {
    const parsed = trackerSavedPostSchema.pick({ profileUrl: true, postId: true }).safeParse(await readJson(request));
    if (!parsed.success) throw new ApiError(400, "Saved post details are invalid.");
    if (!pool) throw new ApiError(503, "PostgreSQL is required for saved LinkedIn posts.");
    const normalizedProfileUrl = peopleTracker().parseTrackerProfile(parsed.data.profileUrl).profileUrl;
    await pool.query(
      "DELETE FROM social_linkedin_saved_posts WHERE owner_oid = $1 AND source = 'people-tracker' AND source_profile_url = $2 AND source_post_id = $3",
      [ownerOid, normalizedProfileUrl, parsed.data.postId],
    );
    sendJson(response, 200, { removed: true });
    return true;
  }
  if (request.method === "GET" && url.pathname === `${trackerBase}/status`) {
    sendJson(response, 200, await peopleTracker().getTrackerStatus());
    return true;
  }
  if (request.method === "POST" && url.pathname === `${trackerBase}/backfill`) {
    sendJson(response, 202, await peopleTracker().enqueuePeopleBackfill());
    return true;
  }
  if (request.method === "POST" && url.pathname === `${trackerBase}/retry-daily`) {
    sendJson(response, 202, await peopleTracker().retryFailedDailyRun());
    return true;
  }
  return false;
}
