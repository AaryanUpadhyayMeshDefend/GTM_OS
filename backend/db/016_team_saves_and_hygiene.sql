-- 016_team_saves_and_hygiene.sql
-- Shared vs Private bookmarks, follow-up snooze dates, cross-module 14d outreach cooldown locks,
-- soft-delete recycle bin on Social posts, optimistic concurrency on cyber_incidents,
-- and Team/Private visibility on drafts, newsletters, and Super Intelligence sessions.

ALTER TABLE saved_cyber_incidents
  ADD COLUMN IF NOT EXISTS visibility TEXT NOT NULL DEFAULT 'team' CHECK (visibility IN ('team', 'private'));
ALTER TABLE saved_cyber_incidents
  ADD COLUMN IF NOT EXISTS follow_up_at TIMESTAMPTZ;
ALTER TABLE saved_cyber_incidents
  ADD COLUMN IF NOT EXISTS collection_id UUID;

ALTER TABLE social_linkedin_saved_posts
  ADD COLUMN IF NOT EXISTS visibility TEXT NOT NULL DEFAULT 'team' CHECK (visibility IN ('team', 'private'));
ALTER TABLE social_linkedin_saved_posts
  ADD COLUMN IF NOT EXISTS follow_up_at TIMESTAMPTZ;
ALTER TABLE social_linkedin_saved_posts
  ADD COLUMN IF NOT EXISTS collection_id UUID;

CREATE INDEX IF NOT EXISTS idx_saved_cyber_visibility
  ON saved_cyber_incidents (visibility, saved_at DESC);
CREATE INDEX IF NOT EXISTS idx_saved_social_visibility
  ON social_linkedin_saved_posts (visibility, saved_at DESC);

CREATE TABLE IF NOT EXISTS saved_blog_articles (
  owner_oid TEXT NOT NULL,
  article_id TEXT NOT NULL REFERENCES blog_articles(id) ON DELETE CASCADE,
  notes TEXT NOT NULL DEFAULT '',
  tags TEXT[] NOT NULL DEFAULT '{}',
  visibility TEXT NOT NULL DEFAULT 'team' CHECK (visibility IN ('team', 'private')),
  follow_up_at TIMESTAMPTZ,
  collection_id UUID,
  saved_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_oid, article_id)
);

CREATE INDEX IF NOT EXISTS idx_saved_blog_articles_vis
  ON saved_blog_articles (visibility, saved_at DESC);

INSERT INTO saved_blog_articles (owner_oid, article_id, notes, tags, visibility, saved_at)
SELECT 'local-preview',
       id,
       COALESCE(saved_notes, ''),
       COALESCE(saved_tags, '{}'),
       'team',
       COALESCE(created_at, now())
  FROM blog_articles
 WHERE is_saved = true
ON CONFLICT (owner_oid, article_id) DO NOTHING;

CREATE TABLE IF NOT EXISTS account_outreach_locks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  normalized_company TEXT NOT NULL,
  company_display TEXT NOT NULL,
  claimed_by_oid TEXT NOT NULL,
  claim_status TEXT NOT NULL DEFAULT 'claimed'
    CHECK (claim_status IN ('claimed', 'contacted', 'replied', 'won', 'closed')),
  cooldown_until TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '14 days'),
  source_entity_type TEXT,
  source_entity_id TEXT,
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_account_outreach_locks_company
  ON account_outreach_locks (normalized_company);

ALTER TABLE social_linkedin_posts
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
ALTER TABLE social_linkedin_posts
  ADD COLUMN IF NOT EXISTS deleted_by_oid TEXT;
ALTER TABLE social_linkedin_posts
  ADD COLUMN IF NOT EXISTS delete_reason TEXT;

CREATE INDEX IF NOT EXISTS idx_social_linkedin_posts_deleted
  ON social_linkedin_posts (deleted_at) WHERE deleted_at IS NOT NULL;

ALTER TABLE cyber_incidents
  ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;

ALTER TABLE blog_drafts
  ADD COLUMN IF NOT EXISTS visibility TEXT NOT NULL DEFAULT 'team' CHECK (visibility IN ('team', 'private'));
ALTER TABLE blog_newsletters
  ADD COLUMN IF NOT EXISTS visibility TEXT NOT NULL DEFAULT 'team' CHECK (visibility IN ('team', 'private'));
ALTER TABLE generated_drafts
  ADD COLUMN IF NOT EXISTS visibility TEXT NOT NULL DEFAULT 'team' CHECK (visibility IN ('team', 'private'));
ALTER TABLE super_intel_sessions
  ADD COLUMN IF NOT EXISTS visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('team', 'private'));
