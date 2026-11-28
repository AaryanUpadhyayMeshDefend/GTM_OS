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

try {
  const missingPosts = await pool.query<{ urn: string; raw_text: string }>(
    "SELECT urn, raw_text FROM linkedin_posts_corpus WHERE raw_text <> '' AND (embedding IS NULL OR embedding_model IS DISTINCT FROM $1) ORDER BY posted_at DESC",
    [modelFor("embedding")],
  );
  const missingKnowledge = await pool.query<{ id: string; content: string }>(
    "SELECT id::text, content FROM tejas_knowledge_base WHERE content <> '' AND (embedding IS NULL OR embedding_model IS DISTINCT FROM $1) ORDER BY source_file, chunk_index",
    [modelFor("embedding")],
  );
  let embeddedPosts = 0;
  let embeddedKnowledge = 0;
  const posts = missingPosts.rows;
  const knowledge = missingKnowledge.rows;
  for (let offset = 0; offset < posts.length; offset += 10) {
    const batch = posts.slice(offset, offset + 10);
    const vectors = await embedTexts(batch.map(({ raw_text }) => raw_text), { pool, runId, agentName: "CorpusEmbeddingBackfill" }, "document");
    for (let index = 0; index < batch.length; index++) {
      const vector = vectors[index];
      if (!vector) throw new Error("LiteLLM returned an empty corpus embedding.");
      const result = await pool.query(
        "UPDATE linkedin_posts_corpus SET embedding=$2::vector, embedding_model=$3 WHERE urn=$1 AND (embedding IS NULL OR embedding_model IS DISTINCT FROM $3)",
        [batch[index].urn, vectorLiteral(vector), modelFor("embedding")],
      );
      embeddedPosts += result.rowCount ?? 0;
    }
  }
  for (let offset = 0; offset < knowledge.length; offset += 10) {
    const batch = knowledge.slice(offset, offset + 10);
    const vectors = await embedTexts(batch.map(({ content }) => content), { pool, runId, agentName: "KnowledgeEmbeddingBackfill" }, "document");
    for (let index = 0; index < batch.length; index++) {
      const vector = vectors[index];
      if (!vector) throw new Error("LiteLLM returned an empty knowledge-base embedding.");
      const result = await pool.query(
        "UPDATE tejas_knowledge_base SET embedding=$2::vector, embedding_model=$3, updated_at=now() WHERE id=$1::uuid AND (embedding IS NULL OR embedding_model IS DISTINCT FROM $3)",
        [batch[index].id, vectorLiteral(vector), modelFor("embedding")],
      );
      embeddedKnowledge += result.rowCount ?? 0;
    }
  }
  console.log(JSON.stringify({ embeddedPosts, embeddedKnowledge, missingPostText: await pool.query<{ count: string }>("SELECT count(*)::text AS count FROM linkedin_posts_corpus WHERE embedding IS NULL AND raw_text='' ").then(({ rows }) => rows[0].count) }));
} finally {
  await pool.end();
}
