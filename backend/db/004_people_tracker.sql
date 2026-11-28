CREATE TABLE IF NOT EXISTS people_tracker_targets (
  profile_url text PRIMARY KEY,
  username text NOT NULL UNIQUE,
  display_name text NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_scraped_at timestamptz
);

CREATE TABLE IF NOT EXISTS people_tracker_posts (
  profile_url text NOT NULL REFERENCES people_tracker_targets(profile_url) ON DELETE CASCADE,
  post_id text NOT NULL,
  content_hash text NOT NULL,
  post_url text NOT NULL DEFAULT '',
  author_name text NOT NULL DEFAULT 'LinkedIn member',
  author_headline text NOT NULL DEFAULT '',
  author_profile_url text NOT NULL DEFAULT '',
  author_avatar_url text NOT NULL DEFAULT '',
  post_type text NOT NULL DEFAULT 'regular',
  posted_at timestamptz,
  text text NOT NULL DEFAULT '',
  stats jsonb NOT NULL DEFAULT '{}'::jsonb,
  media jsonb NOT NULL DEFAULT 'null'::jsonb,
  article jsonb NOT NULL DEFAULT 'null'::jsonb,
  document jsonb NOT NULL DEFAULT 'null'::jsonb,
  reshared_post jsonb NOT NULL DEFAULT 'null'::jsonb,
  matched_terms text[] NOT NULL DEFAULT '{}',
  topic text NOT NULL DEFAULT '',
  relevance_reason text NOT NULL DEFAULT '',
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (profile_url, post_id),
  UNIQUE (profile_url, content_hash)
);

CREATE TABLE IF NOT EXISTS people_tracker_seen_posts (
  profile_url text NOT NULL REFERENCES people_tracker_targets(profile_url) ON DELETE CASCADE,
  post_id text NOT NULL,
  posted_at timestamptz,
  seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (profile_url, post_id)
);

CREATE TABLE IF NOT EXISTS people_tracker_runs (
  id uuid PRIMARY KEY,
  run_type text NOT NULL CHECK (run_type IN ('backfill', 'daily')),
  run_date date,
  status text NOT NULL CHECK (status IN ('QUEUED', 'RUNNING', 'SUCCEEDED', 'CAP_REACHED', 'FAILED')),
  max_results integer NOT NULL,
  results_seen integer NOT NULL DEFAULT 0,
  posts_saved integer NOT NULL DEFAULT 0,
  posts_ignored integer NOT NULL DEFAULT 0,
  warning text NOT NULL DEFAULT '',
  error text,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS people_tracker_one_backfill_idx
  ON people_tracker_runs (run_type) WHERE run_type = 'backfill';
CREATE UNIQUE INDEX IF NOT EXISTS people_tracker_daily_run_date_idx
  ON people_tracker_runs (run_date) WHERE run_type = 'daily' AND run_date IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS people_tracker_active_run_idx
  ON people_tracker_runs (run_type) WHERE status IN ('QUEUED', 'RUNNING');
CREATE INDEX IF NOT EXISTS people_tracker_posts_feed_idx
  ON people_tracker_posts (posted_at DESC NULLS LAST, profile_url);
CREATE INDEX IF NOT EXISTS people_tracker_posts_target_idx
  ON people_tracker_posts (profile_url, posted_at DESC NULLS LAST);

INSERT INTO people_tracker_targets (profile_url, username, display_name) VALUES
  ('https://www.linkedin.com/in/wendynather', 'wendynather', 'Wendy Nather'),
  ('https://www.linkedin.com/in/jen-easterly', 'jen-easterly', 'Jen Easterly'),
  ('https://www.linkedin.com/in/danielmiessler', 'danielmiessler', 'Daniel Miessler'),
  ('https://www.linkedin.com/in/rickvanover', 'rickvanover', 'Rick Vanover'),
  ('https://www.linkedin.com/in/racheltobac', 'racheltobac', 'Rachel Tobac'),
  ('https://www.linkedin.com/in/helenpatton', 'helenpatton', 'Helen Patton'),
  ('https://www.linkedin.com/in/philvenables', 'philvenables', 'Phil Venables'),
  ('https://www.linkedin.com/in/bkrebs', 'bkrebs', 'Brian Krebs'),
  ('https://www.linkedin.com/in/malwaretech', 'malwaretech', 'MalwareTech'),
  ('https://www.linkedin.com/in/rinkisethi', 'rinkisethi', 'Rinki Sethi'),
  ('https://www.linkedin.com/in/aruneeshsalhotra', 'aruneeshsalhotra', 'Aruneesh Salhotra'),
  ('https://www.linkedin.com/in/yasminedouadi', 'yasminedouadi', 'Yasmine Douadi'),
  ('https://www.linkedin.com/in/marcelvelica', 'marcelvelica', 'Marcel Velica')
ON CONFLICT (profile_url) DO NOTHING;
