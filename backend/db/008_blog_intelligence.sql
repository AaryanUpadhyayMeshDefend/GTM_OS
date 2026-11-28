-- 008_blog_intelligence.sql
-- Blog & Web Intelligence Engine: Sources, Extracted Articles, Drafts, and Newsletters

CREATE TABLE IF NOT EXISTS blog_sources (
  id TEXT PRIMARY KEY,
  website_url TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  feed_url TEXT,
  feed_type TEXT NOT NULL DEFAULT 'rss',
  category TEXT NOT NULL DEFAULT 'competitor',
  favicon_url TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_by_oid TEXT NOT NULL,
  last_synced_at TIMESTAMPTZ,
  last_status TEXT NOT NULL DEFAULT 'pending',
  last_error TEXT,
  article_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS blog_articles (
  id TEXT PRIMARY KEY,
  source_id TEXT REFERENCES blog_sources(id) ON DELETE CASCADE,
  domain TEXT NOT NULL,
  canonical_url TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  author TEXT NOT NULL DEFAULT 'Editorial Team',
  published_at TIMESTAMPTZ NOT NULL,
  summary TEXT,
  content_markdown TEXT NOT NULL,
  reading_time_minutes INTEGER NOT NULL DEFAULT 5,
  is_saved BOOLEAN NOT NULL DEFAULT false,
  saved_notes TEXT,
  saved_tags TEXT[] DEFAULT '{}',
  tsv TSVECTOR GENERATED ALWAYS AS (
    to_tsvector('english', coalesce(title, '') || ' ' || coalesce(summary, '') || ' ' || coalesce(author, ''))
  ) STORED,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_blog_articles_published ON blog_articles(published_at DESC);
CREATE INDEX IF NOT EXISTS idx_blog_articles_domain ON blog_articles(domain);
CREATE INDEX IF NOT EXISTS idx_blog_articles_is_saved ON blog_articles(is_saved) WHERE is_saved = true;
CREATE INDEX IF NOT EXISTS idx_blog_articles_tsv ON blog_articles USING GIN(tsv);

CREATE TABLE IF NOT EXISTS blog_drafts (
  id TEXT PRIMARY KEY,
  author_oid TEXT NOT NULL,
  title TEXT NOT NULL,
  user_prompt TEXT NOT NULL,
  reference_article_ids TEXT[] NOT NULL DEFAULT '{}',
  markdown_content TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS blog_newsletters (
  id TEXT PRIMARY KEY,
  author_oid TEXT NOT NULL,
  issue_number INTEGER NOT NULL,
  subject_line TEXT NOT NULL,
  preview_text TEXT NOT NULL,
  full_markdown TEXT NOT NULL,
  rendered_html TEXT NOT NULL,
  reference_article_ids TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
