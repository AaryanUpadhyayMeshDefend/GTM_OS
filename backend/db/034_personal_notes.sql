-- 034_personal_notes.sql
-- Private rich-text Writer's Pad notes scoped strictly to each user

CREATE TABLE IF NOT EXISTS personal_notes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_oid TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  content_json JSONB NOT NULL DEFAULT '{"type":"doc","content":[{"type":"paragraph"}]}'::jsonb,
  content_text TEXT NOT NULL DEFAULT '',
  tags TEXT[] NOT NULL DEFAULT '{}'::text[],
  paper_tone TEXT NOT NULL DEFAULT 'white'
    CHECK (paper_tone IN ('white', 'ivory', 'sage', 'midnight')),
  paper_ruling TEXT NOT NULL DEFAULT 'plain'
    CHECK (paper_ruling IN ('plain', 'ruled', 'dots')),
  font_family TEXT NOT NULL DEFAULT 'sans'
    CHECK (font_family IN ('sans', 'serif', 'mono')),
  font_size TEXT NOT NULL DEFAULT 'md'
    CHECK (font_size IN ('sm', 'md', 'lg')),
  sheet_width TEXT NOT NULL DEFAULT 'standard'
    CHECK (sheet_width IN ('standard', 'wide')),
  is_pinned BOOLEAN NOT NULL DEFAULT false,
  word_count INTEGER NOT NULL DEFAULT 0,
  is_trashed BOOLEAN NOT NULL DEFAULT false,
  trashed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_personal_notes_owner_active
  ON personal_notes (owner_oid, is_trashed, is_pinned DESC, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_personal_notes_tags_gin
  ON personal_notes USING GIN (tags);
