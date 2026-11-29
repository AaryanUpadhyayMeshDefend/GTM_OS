-- 015_team_auth_rbac.sql
-- Multi-user @meshdefend.ai onboarding, Email OTP verification, multi-approver RBAC,
-- instant session_version revocation, and shared 'workspace' Brand Brain consolidation.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Ensure auth & audit core tables exist cleanly in all environments
CREATE TABLE IF NOT EXISTS app_users (
  entra_oid TEXT PRIMARY KEY,
  display_name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE app_users ADD COLUMN IF NOT EXISTS password_hash TEXT;
ALTER TABLE app_users ADD COLUMN IF NOT EXISTS department TEXT NOT NULL DEFAULT 'GTM / Sales';
ALTER TABLE app_users ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ;
ALTER TABLE app_users ADD COLUMN IF NOT EXISTS session_version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE app_users ADD COLUMN IF NOT EXISTS invited_by TEXT;
ALTER TABLE app_users ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ;

-- Deduplicate any legacy case-insensitive duplicate emails before creating unique index
DO $$
BEGIN
  WITH ranked AS (
    SELECT entra_oid,
           ROW_NUMBER() OVER (PARTITION BY lower(trim(email)) ORDER BY updated_at DESC NULLS LAST, created_at ASC) AS rn
      FROM app_users
     WHERE nullif(trim(email), '') IS NOT NULL
  )
  UPDATE app_users u
     SET email = '', active = false
    FROM ranked r
   WHERE u.entra_oid = r.entra_oid AND r.rn > 1;
END $$;

UPDATE app_users
   SET email = lower(trim(email))
 WHERE email <> lower(trim(email));

CREATE UNIQUE INDEX IF NOT EXISTS idx_app_users_email_lower
  ON app_users (lower(email))
  WHERE nullif(trim(email), '') IS NOT NULL;

CREATE TABLE IF NOT EXISTS app_user_roles (
  entra_oid TEXT NOT NULL REFERENCES app_users(entra_oid) ON DELETE CASCADE,
  role TEXT NOT NULL,
  granted_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (entra_oid, role)
);

-- Relax single-approver limit and support 'viewer' read-only role
DROP INDEX IF EXISTS one_active_approver;

DO $$
DECLARE c RECORD;
BEGIN
  FOR c IN
    SELECT conname
      FROM pg_constraint
     WHERE conrelid = 'app_user_roles'::regclass
       AND contype = 'c'
       AND pg_get_constraintdef(oid) ILIKE '%role%'
  LOOP
    EXECUTE format('ALTER TABLE app_user_roles DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

ALTER TABLE app_user_roles
  DROP CONSTRAINT IF EXISTS app_user_roles_role_check;
ALTER TABLE app_user_roles
  ADD CONSTRAINT app_user_roles_role_check
  CHECK (role IN ('admin', 'approver', 'member', 'viewer'));

CREATE TABLE IF NOT EXISTS audit_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_oid TEXT,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_events_created_at
  ON audit_events (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_events_actor
  ON audit_events (actor_oid, created_at DESC);

-- 2. Email OTP Verification & Password Reset Tokens (SHA-256 hashed 6-digit OTPs)
CREATE TABLE IF NOT EXISTS auth_otp_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK (purpose IN ('signup', 'password_reset')),
  code_hash TEXT NOT NULL,
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_auth_otp_lookup
  ON auth_otp_tokens (lower(email), purpose, created_at DESC);

-- 3. Admin Allowlist for Pre-Assigned Roles & Approved Non-Domain Exceptions
CREATE TABLE IF NOT EXISTS team_email_allowlist (
  email TEXT PRIMARY KEY,
  default_role TEXT NOT NULL DEFAULT 'member' CHECK (default_role IN ('admin', 'approver', 'member', 'viewer')),
  department TEXT NOT NULL DEFAULT 'GTM / Sales',
  invited_by TEXT NOT NULL DEFAULT 'system',
  note TEXT NOT NULL DEFAULT '',
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 4. Shared Per-User AI / Apify Rate Quota Counter
CREATE TABLE IF NOT EXISTS user_quota_usage (
  actor_oid TEXT NOT NULL,
  bucket_hour TIMESTAMPTZ NOT NULL,
  action_type TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (actor_oid, bucket_hour, action_type)
);

-- 5. Consolidate Legacy 'local-preview' Knowledge Brain into Shared 'workspace' Scope
INSERT INTO workspace_brand_config (
  owner_oid, company_name, owned_domains, competitor_domains, positioning_summary,
  target_audiences, newsletter_name, newsletter_tagline, newsletter_footer,
  newsletter_accent_hex, timezone, blog_sync_cron, people_sync_cron, social_sync_cron,
  blog_lookback_days, updated_at
)
SELECT
  'workspace', company_name,
  CASE WHEN NOT ('meshdefend.ai' = ANY(owned_domains)) THEN array_append(owned_domains, 'meshdefend.ai') ELSE owned_domains END,
  competitor_domains, positioning_summary, target_audiences, newsletter_name,
  newsletter_tagline, newsletter_footer, newsletter_accent_hex, timezone,
  blog_sync_cron, people_sync_cron, social_sync_cron, blog_lookback_days, updated_at
FROM workspace_brand_config
WHERE owner_oid = 'local-preview'
ON CONFLICT (owner_oid) DO NOTHING;

UPDATE workspace_brand_config
   SET owned_domains = array_append(owned_domains, 'meshdefend.ai')
 WHERE owner_oid = 'workspace'
   AND NOT ('meshdefend.ai' = ANY(owned_domains));

INSERT INTO workspace_writing_rules (
  owner_oid, banned_phrases, preferred_terms, editorial_standards_prompt,
  blog_system_prompt, newsletter_system_prompt, require_closing_question,
  allow_question_hooks, max_post_chars, length_presets, post_types, updated_at
)
SELECT
  'workspace', banned_phrases, preferred_terms, editorial_standards_prompt,
  blog_system_prompt, newsletter_system_prompt, require_closing_question,
  allow_question_hooks, max_post_chars, length_presets, post_types, updated_at
FROM workspace_writing_rules
WHERE owner_oid = 'local-preview'
ON CONFLICT (owner_oid) DO NOTHING;

INSERT INTO workspace_author_profiles (
  owner_oid, slug, display_name, role_title, linkedin_profile_url,
  voice_summary, style_post_urns, is_default, active, created_at, updated_at
)
SELECT
  'workspace', slug, display_name, role_title, linkedin_profile_url,
  voice_summary, style_post_urns, is_default, active, created_at, updated_at
FROM workspace_author_profiles
WHERE owner_oid = 'local-preview'
ON CONFLICT (owner_oid, slug) DO NOTHING;

INSERT INTO workspace_knowledge_docs (
  owner_oid, slug, title, category, trust_tier, author_profile_id,
  inject_mode, is_active, content_markdown, legacy_path, version, created_at, updated_at
)
SELECT
  'workspace', d.slug, d.title, d.category, d.trust_tier,
  (SELECT w.id FROM workspace_author_profiles w
     JOIN workspace_author_profiles src ON src.id = d.author_profile_id AND w.slug = src.slug AND w.owner_oid = 'workspace'
    LIMIT 1),
  d.inject_mode, d.is_active, d.content_markdown, d.legacy_path, d.version, d.created_at, d.updated_at
FROM workspace_knowledge_docs d
WHERE d.owner_oid = 'local-preview'
ON CONFLICT (owner_oid, slug) DO NOTHING;

INSERT INTO workspace_frameworks (
  owner_oid, code, kind, name, summary, skeleton, metadata, is_active, sort_order, created_at, updated_at
)
SELECT
  'workspace', code, kind, name, summary, skeleton, metadata, is_active, sort_order, created_at, updated_at
FROM workspace_frameworks
WHERE owner_oid = 'local-preview'
ON CONFLICT (owner_oid, kind, code) DO NOTHING;

INSERT INTO linkedin_skill_memory (
  owner_oid, path, content, version, updated_at
)
SELECT
  'workspace', path, content, version, updated_at
FROM linkedin_skill_memory
WHERE owner_oid = 'local-preview'
ON CONFLICT (owner_oid, path) DO NOTHING;
