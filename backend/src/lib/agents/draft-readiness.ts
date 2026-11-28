import type { Pool } from "pg";
import { isEmbeddingConfigured, isChatModelConfigured, modelFor } from "../llm.js";
import { syncTejasKnowledge } from "./tejas-memory.js";
import { useTextRetrieval } from "./retrieval.js";
import { loadBrandBrain } from "../../services/knowledge-brain.js";

export async function getTejasDraftReadiness(pool: Pool, ownerOid = "local-preview", authorProfileId?: string | null) {
  await syncTejasKnowledge(pool);
  const brain = await loadBrandBrain(pool, ownerOid, authorProfileId).catch(() => null);
  const authorSlug = (brain?.activeAuthor.slug || "tejaspandit1").toLowerCase();
  const embeddingConfigured = isEmbeddingConfigured();
  const [founder, knowledge] = await Promise.all([
    pool.query<{ count: string; imported: string }>(
      `SELECT count(*) FILTER (WHERE $2::boolean OR (embedding IS NOT NULL AND embedding_model=$1))::text AS count,
         count(*)::text AS imported FROM linkedin_posts_corpus WHERE (lower(author_username) = $3 OR ($3 = 'tejaspandit1' AND is_founder = true))`,
      [modelFor("embedding"), useTextRetrieval(), authorSlug],
    ),
    pool.query<{ chunks: string; voice_rules: string; imported_chunks: string; imported_voice_rules: string }>(
      `SELECT count(*) FILTER (WHERE claim_type<>'voice_rule' AND ($2::boolean OR (embedding IS NOT NULL AND embedding_model=$1)))::text AS chunks,
         count(*) FILTER (WHERE claim_type='voice_rule' AND ($2::boolean OR (embedding IS NOT NULL AND embedding_model=$1)))::text AS voice_rules,
         count(*) FILTER (WHERE claim_type<>'voice_rule')::text AS imported_chunks,
         count(*) FILTER (WHERE claim_type='voice_rule')::text AS imported_voice_rules
       FROM tejas_knowledge_base
      WHERE metadata->>'owner_oid' IS NULL OR metadata->>'owner_oid' = $3`,
      [modelFor("embedding"), useTextRetrieval(), ownerOid],
    ),
  ]);
  const founderPosts = Number(founder.rows[0]?.count ?? 0);
  const knowledgeChunks = Number(knowledge.rows[0]?.chunks ?? 0);
  const voiceRuleChunks = Number(knowledge.rows[0]?.voice_rules ?? 0);
  const draftingBlockers = [
    !isChatModelConfigured(process.env, modelFor("draft")) || !isChatModelConfigured(process.env, modelFor("voice")) ? "Configure the API key for the selected drafting and voice models" : "",
    !useTextRetrieval() && !embeddingConfigured ? "Configure credentials for the selected embedding model" : "",
  ].filter(Boolean);
  return { embeddingConfigured, retrievalMode: useTextRetrieval() ? "text" : "vector", founderPosts, knowledgeChunks, voiceRuleChunks,
    savedFounderPosts: Number(founder.rows[0]?.imported ?? 0),
    savedKnowledgeChunks: Number(knowledge.rows[0]?.imported_chunks ?? 0),
    savedVoiceRuleChunks: Number(knowledge.rows[0]?.imported_voice_rules ?? 0),
    draftingConfigured: draftingBlockers.length === 0, draftingBlockers };
}

