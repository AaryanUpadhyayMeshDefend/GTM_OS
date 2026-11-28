-- 010_workspace_knowledge_brain.sql
-- Unified Dynamic Brand, Multi-Author Voices, Unlimited Knowledge Docs, Writing Rules & Frameworks

-- 1. Relax legacy single-founder check constraints so workspaces can configure multiple executive/author voices
ALTER TABLE account_watchlist DROP CONSTRAINT IF EXISTS account_watchlist_founder_username_check;
ALTER TABLE linkedin_posts_corpus DROP CONSTRAINT IF EXISTS linkedin_posts_founder_username_check;

-- 2. Track per-author drafts
ALTER TABLE generated_drafts ADD COLUMN IF NOT EXISTS author_profile_id UUID;

-- 3. Add fast English FTS index on tejas_knowledge_base chunks
CREATE INDEX IF NOT EXISTS tejas_knowledge_base_fts_idx
  ON tejas_knowledge_base USING GIN (to_tsvector('english', content));

-- 4. Workspace Brand, Domain, Newsletter & Operational Schedule Configuration
CREATE TABLE IF NOT EXISTS workspace_brand_config (
  owner_oid TEXT PRIMARY KEY,
  company_name TEXT NOT NULL DEFAULT 'MeshDefend',
  owned_domains TEXT[] NOT NULL DEFAULT ARRAY['meshdefend.com']::TEXT[],
  competitor_domains TEXT[] NOT NULL DEFAULT ARRAY['rubrik.com','cohesity.com','commvault.com','veeam.com']::TEXT[],
  positioning_summary TEXT NOT NULL DEFAULT '',
  target_audiences JSONB NOT NULL DEFAULT '[]'::jsonb,
  newsletter_name TEXT NOT NULL DEFAULT 'What The Resilience (WTR Brief)',
  newsletter_tagline TEXT NOT NULL DEFAULT 'Continuous Cyber Resilience Dispatch',
  newsletter_footer TEXT NOT NULL DEFAULT 'MeshDefend Intelligence Engine · Cyber Resilience Dispatch',
  newsletter_accent_hex TEXT NOT NULL DEFAULT '#0f172a',
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  blog_sync_cron TEXT NOT NULL DEFAULT '0 9 * * *',
  people_sync_cron TEXT NOT NULL DEFAULT '0 10 * * *',
  social_sync_cron TEXT NOT NULL DEFAULT '0 9 * * *',
  blog_lookback_days INT NOT NULL DEFAULT 95 CHECK (blog_lookback_days BETWEEN 7 AND 365),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Multi-Author Voices Manager (1 to N executive/author personas per workspace)
CREATE TABLE IF NOT EXISTS workspace_author_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_oid TEXT NOT NULL,
  slug TEXT NOT NULL,
  display_name TEXT NOT NULL,
  role_title TEXT NOT NULL DEFAULT '',
  linkedin_profile_url TEXT NOT NULL DEFAULT '',
  voice_summary TEXT NOT NULL DEFAULT '',
  style_post_urns TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  is_default BOOLEAN NOT NULL DEFAULT false,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (owner_oid, slug)
);

CREATE UNIQUE INDEX IF NOT EXISTS workspace_author_one_default_idx
  ON workspace_author_profiles (owner_oid)
  WHERE is_default = true;

-- 6. Unlimited Custom Knowledge Documents with Provenance, Inject Mode & Version History
CREATE TABLE IF NOT EXISTS workspace_knowledge_docs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_oid TEXT NOT NULL,
  slug TEXT NOT NULL,
  title TEXT NOT NULL,
  category TEXT NOT NULL CHECK (
    category IN (
      'company_product',
      'approved_claims',
      'case_study',
      'founder_story',
      'voice_style',
      'competitor_battlecard',
      'audience_icp',
      'content_playbook',
      'transcript',
      'custom'
    )
  ),
  trust_tier TEXT NOT NULL DEFAULT 'verified_internal' CHECK (
    trust_tier IN ('verified_internal', 'author_work', 'external_blog')
  ),
  author_profile_id UUID REFERENCES workspace_author_profiles(id) ON DELETE SET NULL,
  inject_mode TEXT NOT NULL DEFAULT 'rag_search' CHECK (
    inject_mode IN ('always_core', 'rag_search', 'disabled')
  ),
  is_active BOOLEAN NOT NULL DEFAULT true,
  content_markdown TEXT NOT NULL DEFAULT '',
  legacy_path TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (owner_oid, slug)
);

CREATE INDEX IF NOT EXISTS workspace_knowledge_docs_owner_idx
  ON workspace_knowledge_docs (owner_oid, is_active, inject_mode, updated_at DESC);

CREATE INDEX IF NOT EXISTS workspace_knowledge_docs_fts_idx
  ON workspace_knowledge_docs USING GIN (to_tsvector('english', coalesce(title, '') || ' ' || coalesce(content_markdown, '')));

CREATE TABLE IF NOT EXISTS workspace_knowledge_doc_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  doc_id UUID NOT NULL REFERENCES workspace_knowledge_docs(id) ON DELETE CASCADE,
  owner_oid TEXT NOT NULL,
  version INTEGER NOT NULL,
  title TEXT NOT NULL,
  content_markdown TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (doc_id, version)
);

-- 7. Dynamic Editorial Guardrails, Banned Words, Preferred Terms, Prompt Overrides & Post Structure
CREATE TABLE IF NOT EXISTS workspace_writing_rules (
  owner_oid TEXT PRIMARY KEY,
  banned_phrases TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  preferred_terms JSONB NOT NULL DEFAULT '[]'::jsonb,
  editorial_standards_prompt TEXT NOT NULL DEFAULT '',
  blog_system_prompt TEXT NOT NULL DEFAULT '',
  newsletter_system_prompt TEXT NOT NULL DEFAULT '',
  require_closing_question BOOLEAN NOT NULL DEFAULT true,
  allow_question_hooks BOOLEAN NOT NULL DEFAULT false,
  max_post_chars INT NOT NULL DEFAULT 3000 CHECK (max_post_chars BETWEEN 300 AND 3000),
  length_presets JSONB NOT NULL DEFAULT '{}'::jsonb,
  post_types JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. Customizable Hook Formulas (F1..F20+), Brand Angles (A1..A10+) & UI Prompt Presets
CREATE TABLE IF NOT EXISTS workspace_frameworks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_oid TEXT NOT NULL,
  code TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('formula', 'angle', 'preset')),
  name TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  skeleton TEXT NOT NULL DEFAULT '',
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT true,
  sort_order INT NOT NULL DEFAULT 100,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (owner_oid, kind, code)
);

CREATE INDEX IF NOT EXISTS workspace_frameworks_owner_kind_idx
  ON workspace_frameworks (owner_oid, kind, is_active, sort_order);
