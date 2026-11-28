import { createHash, randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { CorpusPostSchema, HarvestClassificationSchema, harvestPosts, linkedinAuthorUsername, type CorpusPost } from "./signal-harvester.js";
import { syncTejasKnowledge } from "./tejas-memory.js";

type Classification = { urn: string; is_relevant: boolean; topic_cluster: string; reason: string };

export function socialCorpusPost(post: {
  id: string; author: string; authorHeadline: string; authorProfileUrl: string; text: string; postUrl: string;
  publishedAt: string; likes: number | null; reactions: number | null; comments: number | null; mediaUrls: string[];
}): CorpusPost {
  const username = linkedinAuthorUsername(post.authorProfileUrl,`public-${createHash("sha256").update(post.authorProfileUrl || post.postUrl).digest("hex").slice(0,20)}`);
  const postedAt = Number.isFinite(Date.parse(post.publishedAt)) ? new Date(post.publishedAt).toISOString() : null;
  const likes = Math.max(0,Math.floor(post.likes ?? post.reactions ?? 0));
  const comments = Math.max(0,Math.floor(post.comments ?? 0));
  return CorpusPostSchema.parse({
    urn: /^urn:/.test(post.id) ? post.id : /^\d+$/.test(post.id) ? `urn:li:activity:${post.id}` : post.id,
    author_username:username,tracked_usernames:[username],author_name:post.author || "LinkedIn member",author_headline:post.authorHeadline.slice(0,2000),
    post_type:post.mediaUrls.length ? "image" : "text",raw_text:post.text,url:post.postUrl,likes,comments,reposts:0,
    engagement_velocity:postedAt ? (likes+comments*2)/Math.max(1,(Date.now()-Date.parse(postedAt))/3_600_000) : 0,
    posted_at:postedAt,media:post.mediaUrls.slice(0,30),source_payload:{...post,author:{name:post.author,profile_url:post.authorProfileUrl,headline:post.authorHeadline}},
  });
}

export async function queueCorpusPosts(db: Pick<Pool,"query">, posts: CorpusPost[], classifications: Classification[] = []) {
  if (!posts.length) return;
  const classified = new Map(classifications.map((value) => { const item = HarvestClassificationSchema.parse(value); return [item.urn,item]; }));
  const unique = new Map(posts.map((value) => { const post = CorpusPostSchema.parse(value); return [post.urn,post]; }));
  await db.query(
    `INSERT INTO linkedin_corpus_index_queue (urn,payload,classification)
     SELECT urn,payload,classification FROM jsonb_to_recordset($1::jsonb) AS row(urn text,payload jsonb,classification jsonb)
     ON CONFLICT (urn) DO UPDATE SET payload=EXCLUDED.payload,classification=EXCLUDED.classification,
       version=gen_random_uuid(),attempts=0,next_attempt_at=now(),last_error=NULL
     WHERE linkedin_corpus_index_queue.payload IS DISTINCT FROM EXCLUDED.payload
       OR linkedin_corpus_index_queue.classification IS DISTINCT FROM EXCLUDED.classification`,
    [JSON.stringify([...unique.values()].map((post) => ({ urn:post.urn,payload:post,classification:classified.get(post.urn) ?? null })))],
  );
}

export async function indexQueuedCorpusPosts(pool: Pool) {
  const batch = await pool.query<{ urn: string; payload: unknown; classification: unknown; version: string; lease_id: string; attempts: number }>(
    `UPDATE linkedin_corpus_index_queue SET locked_until=now()+interval '3 minutes',lease_id=gen_random_uuid(),attempts=attempts+1
     WHERE urn IN (SELECT urn FROM linkedin_corpus_index_queue WHERE next_attempt_at<=now()
       AND (locked_until IS NULL OR locked_until<now()) ORDER BY created_at LIMIT 20 FOR UPDATE SKIP LOCKED)
     RETURNING urn,payload,classification,version::text,lease_id::text,attempts`,
  );
  if (!batch.rows.length) return 0;
  const owned=JSON.stringify(batch.rows.map(({urn,version,lease_id})=>({urn,version,lease_id})));
  const heartbeat=setInterval(()=>{
    void pool.query(`UPDATE linkedin_corpus_index_queue q SET locked_until=now()+interval '3 minutes'
      FROM jsonb_to_recordset($1::jsonb) AS owner(urn text,lease_id uuid) WHERE q.urn=owner.urn AND q.lease_id=owner.lease_id`,[owned]).catch(()=>{});
  },30_000);
  try {
    const posts = batch.rows.map(({ payload }) => CorpusPostSchema.parse(payload));
    const classifications = batch.rows.filter(({ classification }) => classification).map(({ classification }) => HarvestClassificationSchema.parse(classification));
    await harvestPosts(pool,randomUUID(),posts,classifications);
    await syncTejasKnowledge(pool);
    await pool.query(
      `DELETE FROM linkedin_corpus_index_queue q USING jsonb_to_recordset($1::jsonb) AS done(urn text,version uuid,lease_id uuid)
       WHERE q.urn=done.urn AND q.version=done.version AND q.lease_id=done.lease_id`, [owned],
    );
    return posts.length;
  } catch (error) {
    await pool.query(
      `UPDATE linkedin_corpus_index_queue q SET next_attempt_at=now()+make_interval(secs=>least(3600,30*power(2,least(q.attempts,7)))::int),last_error=$2
       FROM jsonb_to_recordset($1::jsonb) AS failed(urn text,version uuid,lease_id uuid)
       WHERE q.urn=failed.urn AND q.version=failed.version AND q.lease_id=failed.lease_id`,
      [owned,error instanceof Error ? error.message.slice(0,500) : "Corpus indexing failed"],
    );
    throw error;
  } finally {
    clearInterval(heartbeat);
    await pool.query(`UPDATE linkedin_corpus_index_queue q SET locked_until=NULL,lease_id=NULL
      FROM jsonb_to_recordset($1::jsonb) AS owner(urn text,lease_id uuid) WHERE q.urn=owner.urn AND q.lease_id=owner.lease_id`,[owned]);
  }
}
