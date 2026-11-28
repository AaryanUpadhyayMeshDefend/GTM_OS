CREATE TABLE IF NOT EXISTS social_linkedin_saved_posts (
  owner_oid text NOT NULL,
  post_id text NOT NULL REFERENCES social_linkedin_posts(post_id) ON DELETE CASCADE,
  post_payload jsonb NOT NULL,
  note text NOT NULL DEFAULT '',
  saved_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_oid, post_id)
);

ALTER TABLE social_linkedin_saved_posts
  DROP CONSTRAINT IF EXISTS social_linkedin_saved_posts_owner_oid_fkey;

CREATE INDEX IF NOT EXISTS social_linkedin_saved_posts_owner_saved_idx
  ON social_linkedin_saved_posts (owner_oid, saved_at DESC);
