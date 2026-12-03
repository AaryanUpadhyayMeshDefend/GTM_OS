-- 024_company_management.sql
-- MeshDefend Public Website Company Story, About Us Milestones, and Dynamic Careers Open Positions

CREATE TABLE IF NOT EXISTS company_profile (
  id TEXT PRIMARY KEY DEFAULT 'default',
  about_hero_title TEXT NOT NULL,
  about_hero_subtitle TEXT NOT NULL,
  mission_text TEXT NOT NULL,
  vision_text TEXT NOT NULL,
  story_heading TEXT NOT NULL,
  story_lead TEXT NOT NULL,
  story_paragraphs JSONB NOT NULL DEFAULT '[]'::jsonb,
  why_name_title TEXT NOT NULL,
  why_name_body TEXT NOT NULL,
  careers_heading TEXT NOT NULL,
  careers_subtitle TEXT NOT NULL,
  careers_empty_message TEXT NOT NULL,
  linkedin_company_url TEXT NOT NULL,
  linkedin_jobs_url TEXT NOT NULL,
  recruiting_email TEXT NOT NULL,
  careers_note TEXT NOT NULL,
  jobs_seeded BOOLEAN NOT NULL DEFAULT false,
  milestones_seeded BOOLEAN NOT NULL DEFAULT false,
  updated_by_oid TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS company_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  department TEXT NOT NULL DEFAULT 'Engineering',
  location TEXT NOT NULL DEFAULT 'Bengaluru',
  employment_type TEXT NOT NULL DEFAULT 'Full-time',
  summary TEXT NOT NULL DEFAULT '',
  apply_url TEXT NOT NULL DEFAULT '',
  apply_email TEXT NOT NULL DEFAULT 'careers@meshdefend.ai',
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'draft', 'paused', 'closed')),
  sort_order INTEGER NOT NULL DEFAULT 100,
  created_by_oid TEXT NOT NULL DEFAULT '',
  updated_by_oid TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_company_jobs_status_order
  ON company_jobs(status, sort_order ASC, created_at ASC);

CREATE TABLE IF NOT EXISTS company_milestones (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  chapter_label TEXT NOT NULL DEFAULT '',
  date_label TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  is_highlight BOOLEAN NOT NULL DEFAULT false,
  is_published BOOLEAN NOT NULL DEFAULT true,
  sort_order INTEGER NOT NULL DEFAULT 100,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_company_milestones_pub_order
  ON company_milestones(is_published, sort_order ASC, created_at ASC);
