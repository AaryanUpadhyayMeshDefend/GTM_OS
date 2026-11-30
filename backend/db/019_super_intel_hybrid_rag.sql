-- 019_super_intel_hybrid_rag.sql
-- Groq-only Multi-Query FTS + pg_trgm Fuzzy Retrieval, Dossier FTS Indexing,
-- Optional Dormant Vector Columns, and Shared Workspace KB Backfill.

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Optional dormant semantic vector columns (activated automatically if an embedding key is configured)
ALTER TABLE blog_articles
  ADD COLUMN IF NOT EXISTS embedding vector(1536),
  ADD COLUMN IF NOT EXISTS embedding_model TEXT NOT NULL DEFAULT '';

ALTER TABLE cyber_incidents
  ADD COLUMN IF NOT EXISTS embedding vector(1536),
  ADD COLUMN IF NOT EXISTS embedding_model TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_blog_articles_embedding_hnsw
  ON blog_articles USING hnsw (embedding vector_cosine_ops)
  WHERE embedding IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_cyber_incidents_embedding_hnsw
  ON cyber_incidents USING hnsw (embedding vector_cosine_ops)
  WHERE embedding IS NOT NULL;

-- Trigram indexes for accurate fuzzy, CVE, acronym, product, and company-name recall
CREATE INDEX IF NOT EXISTS idx_cyber_incidents_victim_trgm
  ON cyber_incidents USING GIN (victim gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_cyber_incidents_title_trgm
  ON cyber_incidents USING GIN (title gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_blog_articles_title_trgm
  ON blog_articles USING GIN (title gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_tejas_kb_content_trgm
  ON tejas_knowledge_base USING GIN (content gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_wdocs_title_trgm
  ON workspace_knowledge_docs USING GIN (title gin_trgm_ops);

-- Expanded 19-column ResOC dossier FTS index for cyber_incidents
CREATE INDEX IF NOT EXISTS idx_cyber_incidents_dossier_fts
  ON cyber_incidents USING GIN (
    to_tsvector(
      'english',
      coalesce(victim, '') || ' ' ||
      coalesce(title, '') || ' ' ||
      coalesce(attack_type, '') || ' ' ||
      coalesce(summary, '') || ' ' ||
      coalesce(verified_attack_facts, '') || ' ' ||
      coalesce(resoc_operational_fit, '') || ' ' ||
      coalesce(buyer_role_suggested, '') || ' ' ||
      coalesce(updates_detail, '')
    )
  );

-- Speed up active 14d outreach lock snapshots and join lookups
CREATE INDEX IF NOT EXISTS idx_account_outreach_locks_cooldown
  ON account_outreach_locks (cooldown_until DESC);

-- Re-home legacy local-preview KB chunks to shared workspace scope so Brain RAG and teammates see them
UPDATE tejas_knowledge_base
   SET metadata = jsonb_set(COALESCE(metadata, '{}'::jsonb), '{owner_oid}', '"workspace"'::jsonb, true),
       updated_at = NOW()
 WHERE metadata->>'owner_oid' = 'local-preview';
