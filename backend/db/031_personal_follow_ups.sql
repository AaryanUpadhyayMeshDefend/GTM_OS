-- 031_personal_follow_ups.sql
-- Private manual follow-up reminders owned by individual team members

CREATE TABLE IF NOT EXISTS personal_follow_ups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_oid TEXT NOT NULL,
  title TEXT NOT NULL,
  company TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  due_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'done')),
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_personal_follow_ups_owner_due
  ON personal_follow_ups (owner_oid, status, due_at ASC);
