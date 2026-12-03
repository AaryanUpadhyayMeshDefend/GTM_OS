-- 025_company_careers_v2.sql
-- Dynamic managed Departments, extended Careers Job fields, slug uniqueness, and one-time seed flags

ALTER TABLE company_profile
  ADD COLUMN IF NOT EXISTS departments_seeded BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS company_departments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  slug TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT true,
  show_when_empty BOOLEAN NOT NULL DEFAULT false,
  sort_order INTEGER NOT NULL DEFAULT 100,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_company_departments_active_order
  ON company_departments(is_active, sort_order ASC, name ASC);

ALTER TABLE company_jobs ADD COLUMN IF NOT EXISTS slug TEXT;
ALTER TABLE company_jobs ADD COLUMN IF NOT EXISTS department_id UUID REFERENCES company_departments(id) ON DELETE SET NULL;
ALTER TABLE company_jobs ADD COLUMN IF NOT EXISTS work_mode TEXT NOT NULL DEFAULT 'on-site';
ALTER TABLE company_jobs ADD COLUMN IF NOT EXISTS experience_range TEXT NOT NULL DEFAULT '';
ALTER TABLE company_jobs ADD COLUMN IF NOT EXISTS compensation_text TEXT NOT NULL DEFAULT '';
ALTER TABLE company_jobs ADD COLUMN IF NOT EXISTS responsibilities JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE company_jobs ADD COLUMN IF NOT EXISTS requirements JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE company_jobs ADD COLUMN IF NOT EXISTS nice_to_have JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE company_jobs ADD COLUMN IF NOT EXISTS apply_mode TEXT NOT NULL DEFAULT 'email';
ALTER TABLE company_jobs ADD COLUMN IF NOT EXISTS application_deadline DATE;
ALTER TABLE company_jobs ADD COLUMN IF NOT EXISTS is_featured BOOLEAN NOT NULL DEFAULT false;

-- Normalize existing employment_type, work_mode, and apply_mode values before enforcing CHECK constraints
UPDATE company_jobs
   SET employment_type = CASE lower(trim(employment_type))
     WHEN 'full-time' THEN 'Full-time'
     WHEN 'full time' THEN 'Full-time'
     WHEN 'part-time' THEN 'Part-time'
     WHEN 'part time' THEN 'Part-time'
     WHEN 'contract' THEN 'Contract'
     WHEN 'internship' THEN 'Internship'
     ELSE 'Full-time'
   END
 WHERE employment_type NOT IN ('Full-time', 'Part-time', 'Contract', 'Internship');

UPDATE company_jobs
   SET work_mode = CASE lower(trim(work_mode))
     WHEN 'on-site' THEN 'on-site'
     WHEN 'onsite' THEN 'on-site'
     WHEN 'hybrid' THEN 'hybrid'
     WHEN 'remote' THEN 'remote'
     ELSE 'on-site'
   END
 WHERE work_mode NOT IN ('on-site', 'hybrid', 'remote');

UPDATE company_jobs
   SET apply_mode = CASE
     WHEN trim(apply_url) <> '' THEN 'external_url'
     ELSE 'email'
   END
 WHERE apply_mode NOT IN ('email', 'external_url')
    OR (apply_mode = 'email' AND trim(apply_url) <> '');

-- Backfill unique slugs for any existing jobs missing one
DO $$
BEGIN
  WITH base AS (
    SELECT
      id,
      COALESCE(
        NULLIF(trim(both '-' from regexp_replace(lower(title), '[^a-z0-9]+', '-', 'g')), ''),
        'role'
      ) AS base_slug,
      created_at
    FROM company_jobs
    WHERE slug IS NULL OR trim(slug) = ''
  ),
  ranked AS (
    SELECT
      id,
      base_slug,
      ROW_NUMBER() OVER (PARTITION BY base_slug ORDER BY created_at ASC, id ASC) AS rn
    FROM base
  )
  UPDATE company_jobs j
     SET slug = CASE
       WHEN r.rn = 1 AND NOT EXISTS (SELECT 1 FROM company_jobs existing WHERE existing.slug = r.base_slug AND existing.id <> r.id)
         THEN r.base_slug
       ELSE r.base_slug || '-' || left(r.id::text, 8)
     END
    FROM ranked r
   WHERE j.id = r.id;

  IF EXISTS (
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = current_schema()
       AND table_name = 'company_jobs'
       AND column_name = 'slug'
       AND is_nullable = 'YES'
  ) THEN
    ALTER TABLE company_jobs ALTER COLUMN slug SET NOT NULL;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_company_jobs_slug_unique
  ON company_jobs(slug);

CREATE INDEX IF NOT EXISTS idx_company_jobs_department_id
  ON company_jobs(department_id);

CREATE INDEX IF NOT EXISTS idx_company_jobs_public_order
  ON company_jobs(status, is_featured DESC, sort_order ASC, created_at ASC);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'company_jobs_work_mode_check') THEN
    ALTER TABLE company_jobs
      ADD CONSTRAINT company_jobs_work_mode_check
      CHECK (work_mode IN ('on-site', 'hybrid', 'remote'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'company_jobs_employment_type_check') THEN
    ALTER TABLE company_jobs
      ADD CONSTRAINT company_jobs_employment_type_check
      CHECK (employment_type IN ('Full-time', 'Part-time', 'Contract', 'Internship'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'company_jobs_apply_mode_check') THEN
    ALTER TABLE company_jobs
      ADD CONSTRAINT company_jobs_apply_mode_check
      CHECK (apply_mode IN ('email', 'external_url'));
  END IF;
END $$;
