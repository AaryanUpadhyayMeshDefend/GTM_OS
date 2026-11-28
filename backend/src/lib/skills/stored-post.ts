import type { Pool } from "pg";

export async function storedPost(pool:Pool,url:string) {
  const normalized=new URL(url);normalized.search="";normalized.hash="";
  const canonical=normalized.href.replace(/\/$/,"");
  const row=(await pool.query<{author_name:string;raw_text:string;url:string}>(
    `SELECT author_name,raw_text,url FROM (
       SELECT author_name,raw_text,url FROM linkedin_posts_corpus
       UNION ALL SELECT author_name,text,post_url FROM people_tracker_posts
       UNION ALL SELECT author,post_text,post_url FROM social_linkedin_posts
     ) posts WHERE rtrim(split_part(url,'?',1),'/')=$1 LIMIT 1`,[canonical],
  )).rows[0];
  return row?{text:row.raw_text,authorName:row.author_name,url:row.url,source:"stored_intelligence",notice:"Stored snapshot reused; engagement and content may have changed since collection."}:null;
}
