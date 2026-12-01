-- 020_newsletter_subscribers.sql
-- What The Resilience (WTR) Newsletter Subscribers registry for public site signups & dashboard management

CREATE TABLE IF NOT EXISTS newsletter_subscribers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  source_page TEXT NOT NULL DEFAULT '/',
  referrer TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'unsubscribed')),
  submission_count INTEGER NOT NULL DEFAULT 1,
  subscribed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_subscribed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_newsletter_subscribers_status_subscribed
  ON newsletter_subscribers(status, subscribed_at DESC);

CREATE INDEX IF NOT EXISTS idx_newsletter_subscribers_last_subscribed
  ON newsletter_subscribers(last_subscribed_at DESC);
