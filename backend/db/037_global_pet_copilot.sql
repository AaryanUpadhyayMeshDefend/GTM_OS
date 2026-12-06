-- 037_global_pet_copilot.sql
-- Global Pet Copilot persistent conversation threads & LinkedIn/People approachability score cache.

CREATE TABLE IF NOT EXISTS pet_copilot_threads (
  owner_oid TEXT PRIMARY KEY,
  messages_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  last_route TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pet_copilot_threads_updated
  ON pet_copilot_threads (updated_at DESC);

ALTER TABLE social_linkedin_posts
  ADD COLUMN IF NOT EXISTS approach_score SMALLINT;
ALTER TABLE social_linkedin_posts
  ADD COLUMN IF NOT EXISTS approach_angle TEXT NOT NULL DEFAULT '';
ALTER TABLE social_linkedin_posts
  ADD COLUMN IF NOT EXISTS approach_reason TEXT NOT NULL DEFAULT '';
ALTER TABLE social_linkedin_posts
  ADD COLUMN IF NOT EXISTS approach_scored_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_social_linkedin_posts_published_ist
  ON social_linkedin_posts (published_at DESC NULLS LAST)
  WHERE deleted_at IS NULL;

ALTER TABLE people_tracker_posts
  ADD COLUMN IF NOT EXISTS approach_score SMALLINT;
ALTER TABLE people_tracker_posts
  ADD COLUMN IF NOT EXISTS approach_angle TEXT NOT NULL DEFAULT '';
ALTER TABLE people_tracker_posts
  ADD COLUMN IF NOT EXISTS approach_reason TEXT NOT NULL DEFAULT '';
ALTER TABLE people_tracker_posts
  ADD COLUMN IF NOT EXISTS approach_scored_at TIMESTAMPTZ;
