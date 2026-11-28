import type { Pool } from "pg";
import { modelFor } from "../llm.js";
import { useTextRetrieval, textSearchQuery } from "./retrieval.js";

export const tejasAuthorFilter = `lower(author_username) = 'tejaspandit1'`;

export async function syncTejasKnowledge(pool: Pool) {
  const result = await pool.query(
    `INSERT INTO tejas_knowledge_base (source_file,chunk_index,content,claim_type,metadata,embedding,embedding_model,updated_at)
     SELECT 'linkedin-post/' || urn,0,raw_text,'external_source',
       jsonb_build_object('verified',true,'source_kind','tejas_public_linkedin_post','source_urn',urn,
         'author_username',lower(author_username),'source_url',url,'evidence_scope','Publication and attribution only; not independent verification of product or performance claims.'),
       embedding,embedding_model,now()
     FROM linkedin_posts_corpus
     WHERE (
       is_founder = true
       OR lower(author_username) IN (SELECT lower(slug) FROM workspace_author_profiles WHERE active = true)
     )
       AND ($2::boolean OR (embedding IS NOT NULL AND embedding_model=$1)) AND length(trim(raw_text))>=80 AND url ~ '^https://'
     ON CONFLICT (source_file,chunk_index) DO UPDATE SET content=EXCLUDED.content,metadata=EXCLUDED.metadata,
       embedding=EXCLUDED.embedding,embedding_model=EXCLUDED.embedding_model,updated_at=now()
     WHERE tejas_knowledge_base.content IS DISTINCT FROM EXCLUDED.content
       OR tejas_knowledge_base.embedding_model IS DISTINCT FROM EXCLUDED.embedding_model
       OR tejas_knowledge_base.embedding IS DISTINCT FROM EXCLUDED.embedding
       OR tejas_knowledge_base.metadata->>'source_url' IS DISTINCT FROM EXCLUDED.metadata->>'source_url'`,
    [modelFor("embedding"), useTextRetrieval()],
  );
  return result.rowCount ?? 0;
}

export async function getTejasStyleExamples(
  pool: Pool,
  vector: string | null,
  ownerOid: string,
  direction = "",
  authorSlug = "tejaspandit1",
  authorProfileId?: string | null,
) {
  const cleanSlug = (authorSlug || "tejaspandit1").toLowerCase();
  const [founder, approved] = await Promise.all([
    pool.query<{ raw_text: string; urn: string }>(
      `SELECT raw_text,urn FROM linkedin_posts_corpus
       WHERE (lower(author_username) = $4 OR ($4 = 'tejaspandit1' AND is_founder = true))
         AND ($1::vector IS NULL OR (embedding IS NOT NULL AND embedding_model=$2))
       ORDER BY CASE WHEN $1::vector IS NULL THEN -ts_rank(to_tsvector('english',raw_text),${textSearchQuery("$3")})
         ELSE embedding <=> $1::vector END, posted_at DESC NULLS LAST,urn LIMIT 5`,
      [vector, modelFor("embedding"), direction, cleanSlug],
    ),
    pool.query<{ id: string; edited_text: string }>(
      `SELECT id::text,edited_text FROM generated_drafts
       WHERE owner_oid=$1 AND status='approved' AND use_as_style=true
         AND length(trim(edited_text))>=40
         AND ($3::uuid IS NULL OR author_profile_id IS NULL OR author_profile_id = $3::uuid)
       ORDER BY ts_rank_cd(to_tsvector('english',edited_text),plainto_tsquery('english',$2)) DESC,approved_at DESC,id LIMIT 5`,
      [ownerOid, direction, authorProfileId ?? null],
    ),
  ]);
  return { founder: founder.rows, approved: approved.rows };
}
