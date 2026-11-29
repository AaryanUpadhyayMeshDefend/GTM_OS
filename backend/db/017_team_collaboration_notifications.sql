-- 017_team_collaboration_notifications.sql
-- Internal card comments + @mentions, task assignments, signal reactions, and in-app team notifications.

CREATE TABLE IF NOT EXISTS entity_comments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  author_oid TEXT NOT NULL,
  parent_id UUID,
  body TEXT NOT NULL,
  mentioned_oids TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_entity_comments_lookup
  ON entity_comments (entity_type, entity_id, created_at ASC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS entity_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  assignee_oid TEXT NOT NULL,
  assigned_by_oid TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'done')),
  due_at TIMESTAMPTZ,
  note TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_entity_assignments_unique
  ON entity_assignments (entity_type, entity_id, assignee_oid);

CREATE INDEX IF NOT EXISTS idx_entity_assignments_assignee
  ON entity_assignments (assignee_oid, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS entity_reactions (
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  actor_oid TEXT NOT NULL,
  reaction TEXT NOT NULL CHECK (reaction IN ('useful', 'outreach', 'content', 'urgent')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (entity_type, entity_id, actor_oid, reaction)
);

CREATE INDEX IF NOT EXISTS idx_entity_reactions_lookup
  ON entity_reactions (entity_type, entity_id);

CREATE TABLE IF NOT EXISTS team_notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_oid TEXT NOT NULL,
  actor_oid TEXT,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  link_url TEXT NOT NULL DEFAULT '/',
  entity_type TEXT,
  entity_id TEXT,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_team_notifications_recipient
  ON team_notifications (recipient_oid, read_at, created_at DESC);
