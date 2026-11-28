import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import { indexQueuedCorpusPosts, queueCorpusPosts, socialCorpusPost } from "../src/lib/agents/corpus-index.js";
import { parseProfilePage } from "../src/workers/linkedin-ingestion-worker.js";
import { linkedinAuthorUsername } from "../src/lib/agents/signal-harvester.js";
import { modelFor } from "../src/lib/llm.js";

const pool=new Pool({connectionString:process.env.DATABASE_URL,max:2,
  ssl:process.env.DATABASE_SSL==="true" ? {rejectUnauthorized:true,ca:await readFile(process.env.DATABASE_SSL_CA_FILE!,"utf8")} : undefined});
try {
  const authors=await pool.query<{urn:string;author_username:string;author_name:string;profile_url:string}>(
    `SELECT urn,author_username,author_name,source_payload #>> '{author,profile_url}' AS profile_url
     FROM linkedin_posts_corpus WHERE source_payload #>> '{author,profile_url}' IS NOT NULL`);
  let correctedAuthors=0;
  for(const row of authors.rows) {
    const username=linkedinAuthorUsername(row.profile_url,row.author_username);
    if(username===row.author_username)continue;
    const client=await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(`INSERT INTO account_watchlist (username,profile_url,display_name,is_founder)
        VALUES ($1,$2,$3,$1='tejaspandit1') ON CONFLICT DO NOTHING`,[username,row.profile_url,row.author_name]);
      await client.query(`UPDATE linkedin_posts_corpus SET tracked_usernames=ARRAY(SELECT DISTINCT name FROM unnest(tracked_usernames || ARRAY[author_username]) names(name)),
        author_username=$2,is_founder=($2='tejaspandit1') WHERE urn=$1`,[row.urn,username]);
      await client.query("COMMIT");correctedAuthors++;
    } catch(error) {await client.query("ROLLBACK");throw error;} finally {client.release();}
  }
  console.log(JSON.stringify({correctedAuthors}));
  const people=await pool.query<{username:string;payload:unknown;urn:string|null;topic:string;relevance_reason:string}>(
    `SELECT target.username,post.payload,corpus.urn,post.topic,post.relevance_reason FROM people_tracker_posts post
     JOIN people_tracker_targets target USING (profile_url)
     LEFT JOIN linkedin_posts_corpus corpus ON regexp_replace(corpus.urn,'^urn:li:(activity|ugcPost|share):','')=regexp_replace(post.post_id,'^urn:li:(activity|ugcPost|share):','')
     WHERE corpus.urn IS NULL OR corpus.embedding IS NULL OR corpus.embedding_model IS DISTINCT FROM $1 OR corpus.raw_text IS DISTINCT FROM post.text`,[modelFor("embedding")],
  );
  for (const row of people.rows) {
    const posts=parseProfilePage([row.payload],row.username).posts.map((post)=>({...post,urn:row.urn || post.urn}));
    await queueCorpusPosts(pool,posts,posts.map(({urn})=>({urn,is_relevant:true,topic_cluster:row.topic,reason:row.relevance_reason || "Previously classified technical post."})));
  }
  const social=await pool.query(
    `SELECT post.post_id AS id,post.author,post.author_headline AS "authorHeadline",post.author_profile_url AS "authorProfileUrl",
       post.post_text AS text,post.post_url AS "postUrl",post.published_at AS "publishedAt",post.likes,post.reactions,post.comments,post.media_urls AS "mediaUrls"
     FROM social_linkedin_posts post LEFT JOIN linkedin_posts_corpus corpus
       ON regexp_replace(corpus.urn,'^urn:li:(activity|ugcPost|share):','')=regexp_replace(post.post_id,'^urn:li:(activity|ugcPost|share):','')
     WHERE post.post_text<>'' AND post.post_url ~ '^https://' AND (corpus.urn IS NULL OR corpus.embedding IS NULL
       OR corpus.embedding_model IS DISTINCT FROM $1 OR corpus.raw_text IS DISTINCT FROM post.post_text)`,[modelFor("embedding")],
  );
  for(let i=0;i<social.rows.length;i+=100) await queueCorpusPosts(pool,social.rows.slice(i,i+100).map((row)=>socialCorpusPost({...row,
    authorHeadline:row.authorHeadline ?? "",authorProfileUrl:row.authorProfileUrl ?? "",mediaUrls:row.mediaUrls ?? [],
    publishedAt:row.publishedAt instanceof Date ? row.publishedAt.toISOString() : row.publishedAt ?? ""})));
  console.log(JSON.stringify({queuedPeople:people.rowCount,queuedSocial:social.rowCount,apifyCalls:0}));
  if(process.argv.includes("--drain")) {
    let processed=0;
    while(true) { const count=await indexQueuedCorpusPosts(pool); if(!count)break; processed+=count;console.log(JSON.stringify({indexed:processed})); }
  }
  console.log(JSON.stringify((await pool.query("SELECT count(*) pending,count(*) FILTER(WHERE last_error IS NOT NULL) retrying FROM linkedin_corpus_index_queue")).rows[0]));
} finally { await pool.end(); }
