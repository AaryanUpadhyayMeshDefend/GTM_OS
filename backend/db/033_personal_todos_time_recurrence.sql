-- 033_personal_todos_time_recurrence.sql
-- Adds optional due_time (HH:MM), daily/one_time recurrence, and timezone offset to personal_todos

ALTER TABLE personal_todos
  ADD COLUMN IF NOT EXISTS due_time TEXT,
  ADD COLUMN IF NOT EXISTS recurrence TEXT NOT NULL DEFAULT 'one_time',
  ADD COLUMN IF NOT EXISTS tz_offset_minutes INTEGER NOT NULL DEFAULT -330;

ALTER TABLE personal_todos DROP CONSTRAINT IF EXISTS personal_todos_due_time_check;
ALTER TABLE personal_todos
  ADD CONSTRAINT personal_todos_due_time_check
    CHECK (due_time IS NULL OR due_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');

ALTER TABLE personal_todos DROP CONSTRAINT IF EXISTS personal_todos_recurrence_check;
ALTER TABLE personal_todos
  ADD CONSTRAINT personal_todos_recurrence_check
    CHECK (recurrence IN ('one_time', 'daily'));

DROP INDEX IF EXISTS idx_personal_todos_owner_state;
CREATE INDEX IF NOT EXISTS idx_personal_todos_owner_state
  ON personal_todos (owner_oid, is_completed, recurrence, due_date ASC NULLS LAST, due_time ASC NULLS LAST, created_at DESC);
