import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import { embedTexts, isEmbeddingConfigured, modelFor, vectorLiteral } from "../src/lib/llm.js";

if (!process.env.DATABASE_URL || !isEmbeddingConfigured()) {
  throw new Error("DATABASE_URL and embedding credentials must be configured.");
}


const ssl = process.env.DATABASE_SSL === "true"
  ? { rejectUnauthorized: true, ...(process.env.DATABASE_SSL_CA_FILE ? { ca: await readFile(process.env.DATABASE_SSL_CA_FILE, "utf8") } : {}) }
  : undefined;
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl, max: 2, connectionTimeoutMillis: 5_000 });
const runId = randomUUID();
const voiceRules = await readFile(new URL("../knowledge/tejas_voice_rules.yaml", import.meta.url), "utf8");

try {
  const { rows: posts } = await pool.query<{
    urn: string;
    author_name: string;
    posted_at: Date | null;
    topic_cluster: string;
    raw_text: string;
    url: string;
  }>(
    `SELECT urn, author_name, posted_at, topic_cluster, raw_text, url
     FROM linkedin_posts_corpus
     WHERE is_founder=true AND lower(author_username)='tejaspandit1'
       AND author_name ILIKE 'Tejas Pandit%'
       AND source_payload #>> '{author,profile_url}' ~* '^https?://(www\\.)?linkedin\\.com/in/tejaspandit1([/?#]|$)'
       AND length(trim(raw_text)) >= 80 AND url ~* '^https?://(www\\.)?linkedin\\.com/posts/'
     ORDER BY posted_at DESC NULLS LAST`,
  );
  assert.ok(posts.length > 0, "No authored Tejas posts with a matching profile and public post URL were found.");
  assert.ok(posts.every(({ urn, url, raw_text }) => urn && /^https:\/\//i.test(url) && raw_text.trim().length >= 80));

  const rows = [
    ...posts.map((post) => ({
      sourceFile: `linkedin-post/${post.urn}`,
      claimType: "external_source",
      content: `Public LinkedIn post by ${post.author_name}, posted ${post.posted_at?.toISOString() ?? "on an unknown date"}. Topic label: ${post.topic_cluster || "unclassified"}. Source URL: ${post.url}\nEvidence scope: confirms only that this public profile published this text; it does not independently verify any product, customer, performance, or numeric claim.\n\nPost text:\n${post.raw_text}`,
      metadata: {
        verified: true,
        source_kind: "tejas_public_linkedin_post",
        source_urn: post.urn,
        source_url: post.url,
        evidence_scope: "Publication and attribution only; not independent verification of factual or product claims.",
      },
    })),
    {
      sourceFile: "derived/tejas_voice_rules.yaml",
      claimType: "voice_rule",
      content: voiceRules,
      metadata: { derived: true, derived_from_count: posts.length, source_urns: posts.map(({ urn }) => urn) },
    },
  ];
  const vectors = await embedTexts(rows.map(({ content }) => content), { pool, runId, agentName: "TejasDerivedKnowledgeImporter" });
  assert.equal(vectors.length, rows.length);

  for (let index = 0; index < rows.length; index++) {
    const row = rows[index];
    const vector = vectors[index];
    assert.ok(vector, `Embedding missing for ${row.sourceFile}.`);
    await pool.query(
      `INSERT INTO tejas_knowledge_base (source_file, chunk_index, content, claim_type, metadata, embedding, embedding_model, updated_at)
       VALUES ($1,0,$2,$3,$4::jsonb,$5::vector,$6,now())
       ON CONFLICT (source_file,chunk_index) DO UPDATE SET content=EXCLUDED.content, claim_type=EXCLUDED.claim_type,
         metadata=EXCLUDED.metadata, embedding=EXCLUDED.embedding, embedding_model=EXCLUDED.embedding_model, updated_at=now()`,
      [row.sourceFile, row.content, row.claimType, JSON.stringify(row.metadata), vectorLiteral(vector), modelFor("embedding")],
    );
  }
  console.log(JSON.stringify({ authoredPostsImported: posts.length, derivedVoiceGuides: 1, embeddingModel: modelFor("embedding") }));
} finally {
  await pool.end();
}
