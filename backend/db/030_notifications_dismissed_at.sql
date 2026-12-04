-- 030_notifications_dismissed_at.sql
-- Supports clearing individual or all in-app notifications without breaking reminder deduplication.

ALTER TABLE team_notifications
  ADD COLUMN IF NOT EXISTS dismissed_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_team_notifications_recipient_active
  ON team_notifications (recipient_oid, dismissed_at, read_at, created_at DESC);
