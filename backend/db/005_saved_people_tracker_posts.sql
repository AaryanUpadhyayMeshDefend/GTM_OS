ALTER TABLE social_linkedin_saved_posts
  DROP CONSTRAINT IF EXISTS social_linkedin_saved_posts_post_id_fkey;

ALTER TABLE social_linkedin_saved_posts
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'social-intelligence',
  ADD COLUMN IF NOT EXISTS source_profile_url text,
  ADD COLUMN IF NOT EXISTS source_post_id text;

CREATE INDEX IF NOT EXISTS social_linkedin_saved_posts_tracker_idx
  ON social_linkedin_saved_posts (owner_oid, source_profile_url, source_post_id)
  WHERE source = 'people-tracker';
