-- 009_super_intelligence.sql
-- Unified Super Intelligence: persistent cross-domain sessions, transactional agent actions, and FTS indexes

CREATE TABLE IF NOT EXISTS super_intel_sessions (
  id UUID PRIMARY KEY,
  owner_oid TEXT NOT NULL,
  title TEXT NOT NULL,
  scopes TEXT[] NOT NULL DEFAULT ARRAY['all']::TEXT[],
  messages JSONB NOT NULL DEFAULT '[]'::jsonb,
  pinned_context JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'idle' CHECK (status IN ('idle', 'running')),
  active_job_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS super_intel_sessions_owner_idx
  ON super_intel_sessions (owner_oid, updated_at DESC);

CREATE TABLE IF NOT EXISTS super_intel_actions (
  id UUID PRIMARY KEY,
  session_id UUID NOT NULL REFERENCES super_intel_sessions(id) ON DELETE CASCADE,
  owner_oid TEXT NOT NULL,
  tool TEXT NOT NULL,
  args JSONB NOT NULL DEFAULT '{}'::jsonb,
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'executing', 'succeeded', 'failed', 'rejected')),
  result JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS super_intel_actions_session_idx
  ON super_intel_actions (owner_oid, session_id, created_at DESC);

-- Missing full-text search GIN indexes for user-created blogs and newsletters
CREATE INDEX IF NOT EXISTS idx_blog_drafts_fts
  ON blog_drafts USING GIN (to_tsvector('english', coalesce(title, '') || ' ' || coalesce(markdown_content, '')));

CREATE INDEX IF NOT EXISTS idx_blog_newsletters_fts
  ON blog_newsletters USING GIN (to_tsvector('english', coalesce(subject_line, '') || ' ' || coalesce(preview_text, '') || ' ' || coalesce(full_markdown, '')));
