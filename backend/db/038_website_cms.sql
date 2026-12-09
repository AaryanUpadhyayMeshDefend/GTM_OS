-- 038_website_cms.sql
-- MeshDefend Website CMS: Published Blogs, 2D Broadcast YouTube Podcasts,
-- Layout/Chrome Configuration, Revisions, and Stored Media Assets

CREATE TABLE IF NOT EXISTS website_blog_posts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_draft_id TEXT,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  excerpt TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'Engineering',
  tags JSONB NOT NULL DEFAULT '[]'::jsonb,
  content_markdown TEXT NOT NULL DEFAULT '',
  cover_image_url TEXT NOT NULL DEFAULT '',
  cover_image_alt TEXT NOT NULL DEFAULT '',
  author_name TEXT NOT NULL DEFAULT 'MeshDefend Editorial',
  author_role TEXT NOT NULL DEFAULT 'Systems Architecture',
  author_avatar_url TEXT NOT NULL DEFAULT '',
  read_time_minutes INTEGER NOT NULL DEFAULT 5,
  layout_template TEXT NOT NULL DEFAULT 'editorial'
    CHECK (layout_template IN ('editorial', 'split-hero', 'with-toc')),
  show_toc BOOLEAN NOT NULL DEFAULT true,
  is_featured BOOLEAN NOT NULL DEFAULT false,
  allow_index BOOLEAN NOT NULL DEFAULT true,
  seo_title TEXT NOT NULL DEFAULT '',
  seo_description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'published', 'archived')),
  published_at TIMESTAMPTZ,
  sort_order INTEGER NOT NULL DEFAULT 100,
  created_by_oid TEXT NOT NULL DEFAULT '',
  updated_by_oid TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_website_blog_posts_status_order
  ON website_blog_posts(status, is_featured DESC, sort_order ASC, published_at DESC NULLS LAST, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_website_blog_posts_source_draft
  ON website_blog_posts(source_draft_id)
  WHERE source_draft_id IS NOT NULL AND source_draft_id <> '';

CREATE TABLE IF NOT EXISTS website_podcasts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT NOT NULL UNIQUE,
  episode_number TEXT NOT NULL DEFAULT '01',
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Autonomous Operations',
  guest TEXT NOT NULL DEFAULT 'Tejas Pandit',
  published_label TEXT NOT NULL DEFAULT '',
  published_at TIMESTAMPTZ,
  duration_label TEXT NOT NULL DEFAULT '15 min',
  youtube_url TEXT NOT NULL DEFAULT '',
  youtube_id TEXT NOT NULL,
  thumbnail_url TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  show_notes_markdown TEXT NOT NULL DEFAULT '',
  chapters JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_featured BOOLEAN NOT NULL DEFAULT false,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'published', 'archived')),
  sort_order INTEGER NOT NULL DEFAULT 100,
  created_by_oid TEXT NOT NULL DEFAULT '',
  updated_by_oid TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_website_podcasts_status_order
  ON website_podcasts(status, is_featured DESC, sort_order ASC, published_at DESC NULLS LAST, created_at DESC);

CREATE TABLE IF NOT EXISTS website_layout_settings (
  id TEXT PRIMARY KEY DEFAULT 'default',
  draft_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  published_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  blogs_seeded BOOLEAN NOT NULL DEFAULT false,
  podcasts_seeded BOOLEAN NOT NULL DEFAULT false,
  published_version INTEGER NOT NULL DEFAULT 1,
  published_by_oid TEXT NOT NULL DEFAULT '',
  published_at TIMESTAMPTZ,
  updated_by_oid TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS website_layout_revisions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  version INTEGER NOT NULL,
  config JSONB NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  published_by_oid TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_website_layout_revisions_version
  ON website_layout_revisions(version DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS website_media (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  filename TEXT NOT NULL DEFAULT 'upload.png',
  content_type TEXT NOT NULL,
  byte_size INTEGER NOT NULL,
  data BYTEA NOT NULL,
  created_by_oid TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
