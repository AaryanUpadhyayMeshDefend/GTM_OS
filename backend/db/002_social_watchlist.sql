CREATE TABLE IF NOT EXISTS social_watchlist_groups (
  group_key text PRIMARY KEY,
  label text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS social_watchlist_terms (
  phrase text PRIMARY KEY,
  group_key text NOT NULL REFERENCES social_watchlist_groups(group_key),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO social_watchlist_groups (group_key, label) VALUES
  ('business-resilience', 'Business Resilience'),
  ('cyber-recovery', 'Cyber Recovery'),
  ('incidents-threats', 'Incidents & Threats'),
  ('testing-operations', 'Testing & Operations'),
  ('executive-risk', 'Executive Risk'),
  ('ai-governance', 'AI & Governance'),
  ('managed-services', 'Managed Services')
ON CONFLICT (group_key) DO NOTHING;

INSERT INTO social_watchlist_terms (phrase, group_key) VALUES
  ('business resilience', 'business-resilience'),
  ('operational resilience', 'business-resilience'),
  ('critical business services', 'business-resilience'),
  ('business interruption', 'business-resilience'),
  ('minimum viable business', 'business-resilience'),
  ('cyber recovery', 'cyber-recovery'),
  ('clean room recovery', 'cyber-recovery'),
  ('immutable backup', 'cyber-recovery'),
  ('recovery validation', 'cyber-recovery'),
  ('trusted recovery point', 'cyber-recovery'),
  ('ransomware recovery', 'incidents-threats'),
  ('incident response lessons', 'incidents-threats'),
  ('identity compromise', 'incidents-threats'),
  ('destructive attack', 'incidents-threats'),
  ('production outage', 'incidents-threats'),
  ('disaster recovery testing', 'testing-operations'),
  ('recovery drill', 'testing-operations'),
  ('runbook automation', 'testing-operations'),
  ('hybrid cloud recovery', 'testing-operations'),
  ('cross-team handoffs', 'testing-operations'),
  ('board cyber risk', 'executive-risk'),
  ('CISO priorities', 'executive-risk'),
  ('risk committee', 'executive-risk'),
  ('business impact analysis', 'executive-risk'),
  ('operational risk appetite', 'executive-risk'),
  ('agentic AI security', 'ai-governance'),
  ('autonomous recovery', 'ai-governance'),
  ('AI infrastructure operations', 'ai-governance'),
  ('human in the loop', 'ai-governance'),
  ('AI governance', 'ai-governance'),
  ('managed resilience', 'managed-services'),
  ('managed backup', 'managed-services'),
  ('DRaaS', 'managed-services'),
  ('MSP cybersecurity', 'managed-services'),
  ('resilience as a service', 'managed-services')
ON CONFLICT (phrase) DO NOTHING;

CREATE TABLE IF NOT EXISTS social_linkedin_posts (
  post_id text PRIMARY KEY,
  post_url text NOT NULL DEFAULT '',
  author text NOT NULL DEFAULT 'LinkedIn member',
  author_headline text NOT NULL DEFAULT '',
  author_company text NOT NULL DEFAULT '',
  author_profile_url text NOT NULL DEFAULT '',
  post_text text NOT NULL DEFAULT '',
  search_document tsvector GENERATED ALWAYS AS (
    to_tsvector('simple'::regconfig, coalesce(post_text, '') || ' ' || coalesce(hashtags::text, ''))
  ) STORED,
  published_at timestamptz,
  keyword text NOT NULL DEFAULT '',
  reactions integer,
  likes integer,
  comments integer,
  hashtags jsonb NOT NULL DEFAULT '[]'::jsonb,
  media_urls jsonb NOT NULL DEFAULT '[]'::jsonb,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE social_linkedin_posts
  ADD COLUMN IF NOT EXISTS search_document tsvector GENERATED ALWAYS AS (
    to_tsvector('simple'::regconfig, coalesce(post_text, '') || ' ' || coalesce(hashtags::text, ''))
  ) STORED;

CREATE TABLE IF NOT EXISTS social_linkedin_post_terms (
  post_id text NOT NULL REFERENCES social_linkedin_posts(post_id) ON DELETE CASCADE,
  phrase text NOT NULL REFERENCES social_watchlist_terms(phrase),
  first_matched_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, phrase)
);

CREATE TABLE IF NOT EXISTS social_scan_runs (
  run_date date PRIMARY KEY,
  status text NOT NULL,
  actor_run_id text UNIQUE,
  dataset_id text,
  window_start date NOT NULL,
  window_end date NOT NULL,
  requested_count integer NOT NULL,
  total_posts integer NOT NULL DEFAULT 0,
  new_posts integer NOT NULL DEFAULT 0,
  error text,
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz
);

CREATE INDEX IF NOT EXISTS social_linkedin_posts_published_idx
  ON social_linkedin_posts (published_at DESC NULLS LAST);
CREATE INDEX IF NOT EXISTS social_linkedin_posts_likes_idx
  ON social_linkedin_posts (likes DESC NULLS LAST);
CREATE INDEX IF NOT EXISTS social_linkedin_posts_comments_idx
  ON social_linkedin_posts (comments DESC NULLS LAST);
CREATE INDEX IF NOT EXISTS social_linkedin_posts_search_idx
  ON social_linkedin_posts USING gin (search_document);
CREATE INDEX IF NOT EXISTS social_linkedin_post_terms_phrase_idx
  ON social_linkedin_post_terms (phrase, post_id);

-- Keep posts from older per-search sessions when moving the dashboard to the shared feed.
INSERT INTO social_linkedin_posts (
  post_id, post_url, author, author_headline, author_company, author_profile_url,
  post_text, published_at, keyword, reactions, likes, comments, hashtags, media_urls, payload
)
SELECT
  COALESCE(NULLIF(item.post->>'id', ''), NULLIF(item.post->>'postUrl', '')),
  COALESCE(item.post->>'postUrl', ''),
  COALESCE(item.post->>'author', 'LinkedIn member'),
  COALESCE(item.post->>'authorHeadline', ''),
  COALESCE(item.post->>'authorCompany', ''),
  COALESCE(item.post->>'authorProfileUrl', ''),
  COALESCE(item.post->>'text', ''),
  CASE WHEN item.post->>'publishedAt' ~ '^\d{4}-\d{2}-\d{2}T' THEN (item.post->>'publishedAt')::timestamptz ELSE NULL END,
  COALESCE(item.post->>'keyword', ''),
  CASE WHEN item.post->>'reactions' ~ '^\d+$' THEN (item.post->>'reactions')::integer ELSE NULL END,
  CASE WHEN item.post->>'likes' ~ '^\d+$' THEN (item.post->>'likes')::integer ELSE NULL END,
  CASE WHEN item.post->>'comments' ~ '^\d+$' THEN (item.post->>'comments')::integer ELSE NULL END,
  CASE WHEN jsonb_typeof(item.post->'hashtags') = 'array' THEN item.post->'hashtags' ELSE '[]'::jsonb END,
  CASE WHEN jsonb_typeof(item.post->'mediaUrls') = 'array' THEN item.post->'mediaUrls' ELSE '[]'::jsonb END,
  item.post
FROM linkedin_search_sessions AS session
CROSS JOIN LATERAL jsonb_array_elements(session.posts) AS item(post)
WHERE COALESCE(NULLIF(item.post->>'id', ''), NULLIF(item.post->>'postUrl', '')) IS NOT NULL
ON CONFLICT (post_id) DO NOTHING;

INSERT INTO social_linkedin_post_terms (post_id, phrase)
SELECT post.post_id, term.phrase
FROM social_linkedin_posts AS post
CROSS JOIN social_watchlist_terms AS term
WHERE position(
  ' ' || lower(regexp_replace(term.phrase, '[^[:alnum:]]+', ' ', 'g')) || ' '
  IN
  ' ' || lower(regexp_replace(concat_ws(' ', post.post_text, post.hashtags::text), '[^[:alnum:]]+', ' ', 'g')) || ' '
) > 0
ON CONFLICT DO NOTHING;
