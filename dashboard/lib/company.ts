import { z } from "zod";
import type { QueryResult, QueryResultRow } from "pg";
import { isLoopbackDevOrigin } from "./newsletter";
import type { CurrentUser } from "./types";

export type QueryFn = <T extends QueryResultRow>(
  text: string,
  values?: readonly unknown[],
) => Promise<QueryResult<T>>;

export type ServiceResponse<T = unknown> = {
  status: number;
  body: T;
};

export const JOB_STATUSES = ["active", "draft", "paused", "closed"] as const;
export type CompanyJobStatus = (typeof JOB_STATUSES)[number];

export const WORK_MODES = ["on-site", "hybrid", "remote"] as const;
export type CompanyWorkMode = (typeof WORK_MODES)[number];

export const EMPLOYMENT_TYPES = ["Full-time", "Part-time", "Contract", "Internship"] as const;
export type CompanyEmploymentType = (typeof EMPLOYMENT_TYPES)[number];

export const APPLY_MODES = ["email", "external_url"] as const;
export type CompanyApplyMode = (typeof APPLY_MODES)[number];

export type CompanyProfileRow = {
  id: string;
  about_hero_title: string;
  about_hero_subtitle: string;
  mission_text: string;
  vision_text: string;
  story_heading: string;
  story_lead: string;
  story_paragraphs: string[];
  why_name_title: string;
  why_name_body: string;
  careers_heading: string;
  careers_subtitle: string;
  careers_empty_message: string;
  linkedin_company_url: string;
  linkedin_jobs_url: string;
  recruiting_email: string;
  careers_note: string;
  updated_at: string;
};

export type CompanyDepartmentRow = {
  id: string;
  name: string;
  slug: string;
  description: string;
  is_active: boolean;
  show_when_empty: boolean;
  sort_order: number;
  active_job_count: number;
  total_job_count: number;
  active_count: number;
  total_count: number;
  created_at: string;
  updated_at: string;
};

export type CompanyPublicDepartmentRow = {
  id: string;
  name: string;
  slug: string;
  description: string;
  is_active: boolean;
  show_when_empty: boolean;
  sort_order: number;
  active_job_count: number;
  created_at: string;
  updated_at: string;
};

export type CompanyJobRow = {
  id: string;
  slug: string;
  title: string;
  department_id: string | null;
  department: string;
  department_slug: string;
  location: string;
  work_mode: CompanyWorkMode;
  employment_type: CompanyEmploymentType;
  experience_range: string;
  compensation_text: string;
  summary: string;
  responsibilities: string[];
  requirements: string[];
  nice_to_have: string[];
  apply_mode: CompanyApplyMode;
  apply_url: string;
  apply_email: string;
  application_deadline: string | null;
  is_featured: boolean;
  status: CompanyJobStatus;
  sort_order: number;
  created_at: string;
  updated_at: string;
};

export type CompanyMilestoneRow = {
  id: string;
  chapter_label: string;
  date_label: string;
  title: string;
  description: string;
  is_highlight: boolean;
  is_published: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
};

export const DEFAULT_COMPANY_PROFILE: Omit<CompanyProfileRow, "id" | "updated_at"> = {
  about_hero_title: "Building a world where businesses are always recovery-ready.",
  about_hero_subtitle:
    "Enterprises have spent decades investing in protecting their data. We're building the technology that helps them translate those investments into business resilience.",
  mission_text:
    "Empower enterprises to continuously improve their resilience posture and recover critical business operations with confidence.",
  vision_text:
    "A world where every enterprise is prepared to recover from any disruption.",
  story_heading: "We helped build data protection. Now we're reimagining business recovery.",
  story_lead:
    "After decades of building enterprise data protection and cyber recovery technologies, our founders, Tejas Pandit and Ravi Chitloor, saw an opportunity to solve a challenge that extended far beyond individual technologies.",
  story_paragraphs: [
    "Enterprises had invested in sophisticated tools, skilled teams and established processes. Yet the responsibility for resilience remained fragmented across organizational and technological boundaries.",
    "Resilience is a shared business responsibility, but it has traditionally been managed in silos.",
    "MeshDefend was founded in 2025 to change that. By combining deep enterprise technology expertise with agentic AI, we are building a unified operational layer that connects Business, IT and Security.",
  ],
  why_name_title: "Why the name MeshDefend?",
  why_name_body:
    "MeshDefend represents our vision of intelligent agents across different technologies and vendors working together as a coordinated mesh to strengthen enterprise resilience.",
  careers_heading: "Shape the Future of Business Resilience.",
  careers_subtitle:
    "We're bringing together ambitious engineers, problem solvers and business builders to shape the future of enterprise resilience.",
  careers_empty_message: "No open roles right now. Check LinkedIn for future openings.",
  linkedin_company_url: "https://www.linkedin.com/company/meshdefend/",
  linkedin_jobs_url: "https://www.linkedin.com/company/meshdefend/jobs/",
  recruiting_email: "careers@meshdefend.ai",
  careers_note: "",
};

export const DEFAULT_SEED_DEPARTMENTS: Array<{
  name: string;
  slug: string;
  description: string;
  is_active: boolean;
  show_when_empty: boolean;
  sort_order: number;
}> = [
  {
    name: "Engineering",
    slug: "engineering",
    description: "",
    is_active: true,
    show_when_empty: false,
    sort_order: 10,
  },
  {
    name: "Go-To-Market",
    slug: "go-to-market",
    description: "",
    is_active: true,
    show_when_empty: false,
    sort_order: 20,
  },
];

export const DEFAULT_SEED_JOBS: Array<{
  slug: string;
  title: string;
  department: string;
  department_slug: string;
  location: string;
  work_mode: CompanyWorkMode;
  employment_type: CompanyEmploymentType;
  experience_range: string;
  compensation_text: string;
  summary: string;
  responsibilities: string[];
  requirements: string[];
  nice_to_have: string[];
  apply_mode: CompanyApplyMode;
  apply_url: string;
  apply_email: string;
  application_deadline: string | null;
  is_featured: boolean;
  status: CompanyJobStatus;
  sort_order: number;
}> = [
  {
    slug: "ai-engineer",
    title: "AI Engineer",
    department: "Engineering",
    department_slug: "engineering",
    location: "Bengaluru",
    work_mode: "on-site",
    employment_type: "Full-time",
    experience_range: "",
    compensation_text: "",
    summary: "",
    responsibilities: [],
    requirements: [],
    nice_to_have: [],
    apply_mode: "email",
    apply_url: "",
    apply_email: "careers@meshdefend.ai",
    application_deadline: null,
    is_featured: false,
    status: "active",
    sort_order: 10,
  },
  {
    slug: "platform-backend-engineer",
    title: "Platform & Backend Engineer",
    department: "Engineering",
    department_slug: "engineering",
    location: "Bengaluru",
    work_mode: "on-site",
    employment_type: "Full-time",
    experience_range: "",
    compensation_text: "",
    summary: "",
    responsibilities: [],
    requirements: [],
    nice_to_have: [],
    apply_mode: "email",
    apply_url: "",
    apply_email: "careers@meshdefend.ai",
    application_deadline: null,
    is_featured: false,
    status: "active",
    sort_order: 20,
  },
  {
    slug: "sales-development-representative-usa-market",
    title: "Sales Development Representative – USA Market",
    department: "Go-To-Market",
    department_slug: "go-to-market",
    location: "Bengaluru",
    work_mode: "on-site",
    employment_type: "Full-time",
    experience_range: "",
    compensation_text: "",
    summary: "",
    responsibilities: [],
    requirements: [],
    nice_to_have: [],
    apply_mode: "email",
    apply_url: "",
    apply_email: "careers@meshdefend.ai",
    application_deadline: null,
    is_featured: false,
    status: "active",
    sort_order: 30,
  },
];

export const DEFAULT_SEED_MILESTONES: Array<{
  chapter_label: string;
  date_label: string;
  title: string;
  description: string;
  is_highlight: boolean;
  is_published: boolean;
  sort_order: number;
}> = [
  {
    chapter_label: "",
    date_label: "Before 2025",
    title: "Decades in enterprise technology",
    description: "Building and scaling enterprise technologies across Data Domain, EMC and Dell Technologies.",
    is_highlight: false,
    is_published: true,
    sort_order: 10,
  },
  {
    chapter_label: "",
    date_label: "January 2025",
    title: "The beginning of MeshDefend",
    description: "Turning a shared conviction into a company.",
    is_highlight: false,
    is_published: true,
    sort_order: 20,
  },
  {
    chapter_label: "",
    date_label: "November 2025",
    title: "Institutional backing",
    description: "Announced $2.3 million in funding in a round led by Kalaari Capital.",
    is_highlight: false,
    is_published: true,
    sort_order: 30,
  },
  {
    chapter_label: "",
    date_label: "2026",
    title: "From vision to platform",
    description: "Introducing Agent Mesh™ and bringing agentic AI into enterprise resilience operations.",
    is_highlight: false,
    is_published: true,
    sort_order: 40,
  },
  {
    chapter_label: "",
    date_label: "Today and beyond",
    title: "Building a new category",
    description: "Establishing resilience operations as a distinct enterprise discipline.",
    is_highlight: true,
    is_published: true,
    sort_order: 50,
  },
];

const CREATE_COMPANY_DDL = `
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
  departments_seeded BOOLEAN NOT NULL DEFAULT false,
  jobs_seeded BOOLEAN NOT NULL DEFAULT false,
  milestones_seeded BOOLEAN NOT NULL DEFAULT false,
  updated_by_oid TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE company_profile ADD COLUMN IF NOT EXISTS departments_seeded BOOLEAN NOT NULL DEFAULT false;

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

CREATE TABLE IF NOT EXISTS company_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  department_id UUID REFERENCES company_departments(id) ON DELETE SET NULL,
  department TEXT NOT NULL DEFAULT 'Engineering',
  location TEXT NOT NULL DEFAULT 'Bengaluru',
  work_mode TEXT NOT NULL DEFAULT 'on-site'
    CHECK (work_mode IN ('on-site', 'hybrid', 'remote')),
  employment_type TEXT NOT NULL DEFAULT 'Full-time'
    CHECK (employment_type IN ('Full-time', 'Part-time', 'Contract', 'Internship')),
  experience_range TEXT NOT NULL DEFAULT '',
  compensation_text TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  responsibilities JSONB NOT NULL DEFAULT '[]'::jsonb,
  requirements JSONB NOT NULL DEFAULT '[]'::jsonb,
  nice_to_have JSONB NOT NULL DEFAULT '[]'::jsonb,
  apply_mode TEXT NOT NULL DEFAULT 'email'
    CHECK (apply_mode IN ('email', 'external_url')),
  apply_url TEXT NOT NULL DEFAULT '',
  apply_email TEXT NOT NULL DEFAULT 'careers@meshdefend.ai',
  application_deadline DATE,
  is_featured BOOLEAN NOT NULL DEFAULT false,
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'draft', 'paused', 'closed')),
  sort_order INTEGER NOT NULL DEFAULT 100,
  created_by_oid TEXT NOT NULL DEFAULT '',
  updated_by_oid TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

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

CREATE UNIQUE INDEX IF NOT EXISTS idx_company_jobs_slug_unique
  ON company_jobs(slug);
CREATE INDEX IF NOT EXISTS idx_company_jobs_department_id
  ON company_jobs(department_id);
CREATE INDEX IF NOT EXISTS idx_company_jobs_status_order
  ON company_jobs(status, sort_order ASC, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_company_jobs_public_order
  ON company_jobs(status, is_featured DESC, sort_order ASC, created_at ASC);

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
`;

export function slugifyCompanyValue(input: string, fallback = "item", maxLen = 100): string {
  const cleaned = input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, maxLen)
    .replace(/-+$/g, "");
  return cleaned || fallback;
}

export function isValidOptionalHttpUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export function isValidIsoDateString(raw: string): boolean {
  const trimmed = raw.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return false;
  const [y, m, d] = trimmed.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

const optionalSafeUrlSchema = z
  .string()
  .trim()
  .max(500, "URL must be 500 characters or fewer.")
  .refine(isValidOptionalHttpUrl, "URL must use https:// or http://");

const requiredSafeUrlSchema = z
  .string()
  .trim()
  .min(1, "URL is required.")
  .max(500, "URL must be 500 characters or fewer.")
  .refine(isValidOptionalHttpUrl, "URL must use https:// or http://");

const stringListSchema = z
  .array(z.string().trim().min(1).max(500))
  .max(30, "Maximum of 30 bullet items allowed.");

const optionalDeadlineSchema = z
  .union([z.null(), z.string().trim()])
  .transform((val) => (val && val.length > 0 ? val : null))
  .refine(
    (val) => val === null || isValidIsoDateString(val),
    "Application deadline must be a valid YYYY-MM-DD date.",
  )
  .optional();

export const companyDepartmentCreateSchema = z.object({
  name: z.string().trim().min(2, "Department name must be at least 2 characters.").max(80),
  slug: z.string().trim().max(100).optional(),
  description: z.string().trim().max(400).default(""),
  is_active: z.boolean().default(true),
  show_when_empty: z.boolean().default(false),
  sort_order: z.coerce.number().int().min(0).max(99999).default(100),
});

export const companyDepartmentUpdateSchema = z.object({
  id: z.string().uuid("Invalid department ID."),
  name: z.string().trim().min(2, "Department name must be at least 2 characters.").max(80).optional(),
  slug: z.string().trim().min(1, "Department slug cannot be empty.").max(100).optional(),
  description: z.string().trim().max(400).optional(),
  is_active: z.boolean().optional(),
  show_when_empty: z.boolean().optional(),
  sort_order: z.coerce.number().int().min(0).max(99999).optional(),
});

export const companyJobCreateSchema = z
  .object({
    title: z.string().trim().min(2, "Job title must be at least 2 characters.").max(160),
    slug: z.string().trim().max(140).optional(),
    department_id: z.string().uuid("Invalid department ID.").optional(),
    department: z.string().trim().min(2, "Department is required.").max(80).optional(),
    location: z.string().trim().min(1, "Location is required.").max(120),
    work_mode: z.enum(WORK_MODES).default("on-site"),
    employment_type: z.enum(EMPLOYMENT_TYPES).default("Full-time"),
    experience_range: z.string().trim().max(80).default(""),
    compensation_text: z.string().trim().max(120).default(""),
    summary: z.string().trim().max(2000).default(""),
    responsibilities: stringListSchema.default([]),
    requirements: stringListSchema.default([]),
    nice_to_have: stringListSchema.default([]),
    apply_mode: z.enum(APPLY_MODES).optional(),
    apply_url: optionalSafeUrlSchema.default(""),
    apply_email: z.string().trim().max(254).optional(),
    application_deadline: optionalDeadlineSchema.default(null),
    is_featured: z.boolean().default(false),
    status: z.enum(JOB_STATUSES).default("active"),
    sort_order: z.coerce.number().int().min(0).max(99999).default(100),
  })
  .superRefine((data, ctx) => {
    if (!data.department_id && !data.department) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["department_id"],
        message: "Select a department for this role.",
      });
    }
    const mode = data.apply_mode ?? (data.apply_url.trim() ? "external_url" : "email");
    if (mode === "external_url" && !data.apply_url.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["apply_url"],
        message: "External apply URL is required when apply mode is External URL.",
      });
    }
    const emailCandidate = data.apply_email === undefined ? "careers@meshdefend.ai" : data.apply_email.trim();
    if (mode === "email" && !emailCandidate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["apply_email"],
        message: "Recruiting email is required when apply mode is Email.",
      });
    } else if (emailCandidate && !z.string().email().safeParse(emailCandidate).success) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["apply_email"],
        message: "Enter a valid recruiting email.",
      });
    }
  });

export const companyJobUpdateSchema = z
  .object({
    id: z.string().uuid("Invalid job ID."),
    title: z.string().trim().min(2, "Job title must be at least 2 characters.").max(160).optional(),
    slug: z.string().trim().min(1, "URL slug cannot be empty.").max(140).optional(),
    department_id: z.string().uuid("Invalid department ID.").optional(),
    department: z.string().trim().min(2).max(80).optional(),
    location: z.string().trim().min(1).max(120).optional(),
    work_mode: z.enum(WORK_MODES).optional(),
    employment_type: z.enum(EMPLOYMENT_TYPES).optional(),
    experience_range: z.string().trim().max(80).optional(),
    compensation_text: z.string().trim().max(120).optional(),
    summary: z.string().trim().max(2000).optional(),
    responsibilities: stringListSchema.optional(),
    requirements: stringListSchema.optional(),
    nice_to_have: stringListSchema.optional(),
    apply_mode: z.enum(APPLY_MODES).optional(),
    apply_url: optionalSafeUrlSchema.optional(),
    apply_email: z.string().trim().max(254).optional(),
    application_deadline: optionalDeadlineSchema,
    is_featured: z.boolean().optional(),
    status: z.enum(JOB_STATUSES).optional(),
    sort_order: z.coerce.number().int().min(0).max(99999).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.apply_mode === "external_url" && data.apply_url !== undefined && !data.apply_url.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["apply_url"],
        message: "External apply URL is required when apply mode is External URL.",
      });
    }
    if (data.apply_email !== undefined) {
      const email = data.apply_email.trim();
      if (data.apply_mode === "email" && !email) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["apply_email"],
          message: "Recruiting email is required when apply mode is Email.",
        });
      } else if (email && !z.string().email().safeParse(email).success) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["apply_email"],
          message: "Enter a valid recruiting email.",
        });
      }
    }
  });

export const companyProfilePatchSchema = z.object({
  about_hero_title: z.string().trim().min(3).max(300).optional(),
  about_hero_subtitle: z.string().trim().min(3).max(600).optional(),
  mission_text: z.string().trim().min(3).max(600).optional(),
  vision_text: z.string().trim().min(3).max(600).optional(),
  story_heading: z.string().trim().min(3).max(300).optional(),
  story_lead: z.string().trim().min(3).max(800).optional(),
  story_paragraphs: z.array(z.string().trim().min(1).max(1200)).min(1).max(12).optional(),
  why_name_title: z.string().trim().min(2).max(200).optional(),
  why_name_body: z.string().trim().min(3).max(1000).optional(),
  careers_heading: z.string().trim().min(3).max(240).optional(),
  careers_subtitle: z.string().trim().min(3).max(600).optional(),
  careers_empty_message: z.string().trim().min(3).max(500).optional(),
  linkedin_company_url: requiredSafeUrlSchema.optional(),
  linkedin_jobs_url: requiredSafeUrlSchema.optional(),
  recruiting_email: z.string().trim().email("Enter a valid recruiting email.").max(254).optional(),
  careers_note: z.string().trim().max(400).optional(),
});

export const companyMilestoneCreateSchema = z.object({
  chapter_label: z.string().trim().max(40).default(""),
  date_label: z.string().trim().min(1, "Date or era label is required.").max(80),
  title: z.string().trim().min(2, "Chapter title is required.").max(200),
  description: z.string().trim().min(2, "Chapter description is required.").max(800),
  is_highlight: z.boolean().default(false),
  is_published: z.boolean().default(true),
  sort_order: z.coerce.number().int().min(0).max(99999).default(100),
});

export const companyMilestoneUpdateSchema = z.object({
  id: z.string().uuid("Invalid chapter ID."),
  chapter_label: z.string().trim().max(40).optional(),
  date_label: z.string().trim().min(1).max(80).optional(),
  title: z.string().trim().min(2).max(200).optional(),
  description: z.string().trim().min(2).max(800).optional(),
  is_highlight: z.boolean().optional(),
  is_published: z.boolean().optional(),
  sort_order: z.coerce.number().int().min(0).max(99999).optional(),
});

export const companyUuidSchema = z.string().uuid("Invalid record ID.");

export function buildCompanyPublicCorsHeaders(
  origin: string | null | undefined,
  rawEnv: string | null | undefined = process.env.COMPANY_ALLOWED_ORIGINS,
): Record<string, string> {
  const configured = (rawEnv ?? "*").trim();
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };

  if (!configured || configured === "*") {
    headers["Access-Control-Allow-Origin"] = "*";
    return headers;
  }

  const allowed = configured
    .split(",")
    .map((item) => item.trim().replace(/\/+$/, ""))
    .filter(Boolean);
  if (allowed.includes("*")) {
    headers["Access-Control-Allow-Origin"] = "*";
    return headers;
  }

  const normalizedOrigin = (origin ?? "").trim().replace(/\/+$/, "");
  if (normalizedOrigin) {
    const matched =
      isLoopbackDevOrigin(normalizedOrigin) ||
      allowed.some((c) => c.toLowerCase() === normalizedOrigin.toLowerCase());
    if (matched) {
      headers["Access-Control-Allow-Origin"] = origin!.trim();
    }
  }
  return headers;
}

export function canUserEditCompany(user: CurrentUser): boolean {
  return (
    !user.preview &&
    (user.roles.includes("admin") ||
      user.roles.includes("approver") ||
      user.roles.includes("member"))
  );
}

export function canUserDeleteCompany(user: CurrentUser): boolean {
  return !user.preview && (user.roles.includes("admin") || user.roles.includes("approver"));
}

function getPgErrorCode(err: unknown): string | undefined {
  if (!err || typeof err !== "object" || !("code" in err)) return undefined;
  const code = (err as { code?: unknown }).code;
  return typeof code === "string" ? code : undefined;
}

function isSchemaUpgradeError(err: unknown): boolean {
  const code = getPgErrorCode(err);
  return code === "42P01" || code === "42703";
}

function isUniqueViolationError(err: unknown): boolean {
  return getPgErrorCode(err) === "23505";
}

let seededInProcess = false;

export async function ensureCompanyInitialized(
  runQuery: QueryFn,
  didRunDdl = false,
): Promise<void> {
  if (seededInProcess) return;
  try {
    await runQuery(
      `INSERT INTO company_profile (
         id, about_hero_title, about_hero_subtitle, mission_text, vision_text,
         story_heading, story_lead, story_paragraphs, why_name_title, why_name_body,
         careers_heading, careers_subtitle, careers_empty_message,
         linkedin_company_url, linkedin_jobs_url, recruiting_email, careers_note
       )
       VALUES ('default', $1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11, $12, $13, $14, $15, $16)
       ON CONFLICT (id) DO NOTHING`,
      [
        DEFAULT_COMPANY_PROFILE.about_hero_title,
        DEFAULT_COMPANY_PROFILE.about_hero_subtitle,
        DEFAULT_COMPANY_PROFILE.mission_text,
        DEFAULT_COMPANY_PROFILE.vision_text,
        DEFAULT_COMPANY_PROFILE.story_heading,
        DEFAULT_COMPANY_PROFILE.story_lead,
        JSON.stringify(DEFAULT_COMPANY_PROFILE.story_paragraphs),
        DEFAULT_COMPANY_PROFILE.why_name_title,
        DEFAULT_COMPANY_PROFILE.why_name_body,
        DEFAULT_COMPANY_PROFILE.careers_heading,
        DEFAULT_COMPANY_PROFILE.careers_subtitle,
        DEFAULT_COMPANY_PROFILE.careers_empty_message,
        DEFAULT_COMPANY_PROFILE.linkedin_company_url,
        DEFAULT_COMPANY_PROFILE.linkedin_jobs_url,
        DEFAULT_COMPANY_PROFILE.recruiting_email,
        DEFAULT_COMPANY_PROFILE.careers_note,
      ],
    );

    const claimDepartmentsSeed = await runQuery<{ id: string }>(
      `UPDATE company_profile
          SET departments_seeded = true
        WHERE id = 'default' AND departments_seeded = false
        RETURNING id`,
    );
    if ((claimDepartmentsSeed.rowCount ?? claimDepartmentsSeed.rows.length) > 0) {
      for (const dept of DEFAULT_SEED_DEPARTMENTS) {
        await runQuery(
          `INSERT INTO company_departments (
             name, slug, description, is_active, show_when_empty, sort_order
           ) VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT DO NOTHING`,
          [
            dept.name,
            dept.slug,
            dept.description,
            dept.is_active,
            dept.show_when_empty,
            dept.sort_order,
          ],
        );
      }

      const legacyDeptRes = await runQuery<{ name: string }>(
        `SELECT DISTINCT trim(department) AS name
           FROM company_jobs
          WHERE department_id IS NULL
            AND trim(department) <> ''`,
      );
      let nextOrder = 30;
      for (const row of legacyDeptRes.rows) {
        const deptName = row.name?.trim();
        if (!deptName) continue;
        const baseSlug = slugifyCompanyValue(deptName, "department", 80);
        const alreadyDefault = DEFAULT_SEED_DEPARTMENTS.some(
          (d) => d.name.toLowerCase() === deptName.toLowerCase() || d.slug === baseSlug,
        );
        if (alreadyDefault) continue;
        await runQuery(
          `INSERT INTO company_departments (name, slug, description, is_active, show_when_empty, sort_order)
           VALUES ($1, $2, '', true, false, $3)
           ON CONFLICT DO NOTHING`,
          [deptName, baseSlug, nextOrder],
        );
        nextOrder += 10;
      }

      await runQuery(
        `UPDATE company_jobs j
            SET department_id = d.id,
                department = d.name
           FROM company_departments d
          WHERE j.department_id IS NULL
            AND lower(trim(j.department)) = lower(trim(d.name))`,
      );
    }

    const claimJobsSeed = await runQuery<{ id: string }>(
      `UPDATE company_profile
          SET jobs_seeded = true
        WHERE id = 'default' AND jobs_seeded = false
        RETURNING id`,
    );
    if ((claimJobsSeed.rowCount ?? claimJobsSeed.rows.length) > 0) {
      const existingJobs = await runQuery<{ cnt: number }>(
        `SELECT count(*)::int AS cnt FROM company_jobs`,
      );
      if ((existingJobs.rows[0]?.cnt ?? 0) === 0) {
        for (const job of DEFAULT_SEED_JOBS) {
          await runQuery(
            `INSERT INTO company_jobs (
               slug, title, department_id, department, location, work_mode, employment_type,
               experience_range, compensation_text, summary, responsibilities, requirements, nice_to_have,
               apply_mode, apply_url, apply_email, application_deadline, is_featured, status, sort_order
             ) VALUES (
               $1, $2,
               (SELECT id FROM company_departments WHERE slug = $3 OR lower(name) = lower($4) LIMIT 1),
               $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12::jsonb, $13::jsonb,
               $14, $15, $16, $17::date, $18, $19, $20
             )
             ON CONFLICT (slug) DO NOTHING`,
            [
              job.slug,
              job.title,
              job.department_slug,
              job.department,
              job.location,
              job.work_mode,
              job.employment_type,
              job.experience_range,
              job.compensation_text,
              job.summary,
              JSON.stringify(job.responsibilities),
              JSON.stringify(job.requirements),
              JSON.stringify(job.nice_to_have),
              job.apply_mode,
              job.apply_url,
              job.apply_email,
              job.application_deadline,
              job.is_featured,
              job.status,
              job.sort_order,
            ],
          );
        }
      }
    }

    const claimMilestonesSeed = await runQuery<{ id: string }>(
      `UPDATE company_profile
          SET milestones_seeded = true
        WHERE id = 'default' AND milestones_seeded = false
        RETURNING id`,
    );
    if ((claimMilestonesSeed.rowCount ?? claimMilestonesSeed.rows.length) > 0) {
      const existingMilestones = await runQuery<{ cnt: number }>(
        `SELECT count(*)::int AS cnt FROM company_milestones`,
      );
      if ((existingMilestones.rows[0]?.cnt ?? 0) === 0) {
        for (const item of DEFAULT_SEED_MILESTONES) {
          await runQuery(
            `INSERT INTO company_milestones (
               chapter_label, date_label, title, description, is_highlight, is_published, sort_order
             ) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [
              item.chapter_label,
              item.date_label,
              item.title,
              item.description,
              item.is_highlight,
              item.is_published,
              item.sort_order,
            ],
          );
        }
      }
    }

    seededInProcess = true;
  } catch (err) {
    if (didRunDdl || !isSchemaUpgradeError(err)) throw err;
    await runQuery(CREATE_COMPANY_DDL);
    seededInProcess = false;
    await ensureCompanyInitialized(runQuery, true);
  }
}

export function resetCompanySeedCacheForTest() {
  seededInProcess = false;
}

export async function withCompanySchema<T>(
  fn: () => Promise<T>,
  runQuery: QueryFn,
): Promise<T> {
  try {
    await ensureCompanyInitialized(runQuery);
    return await fn();
  } catch (err) {
    if (!isSchemaUpgradeError(err)) throw err;
    await runQuery(CREATE_COMPANY_DDL);
    seededInProcess = false;
    await ensureCompanyInitialized(runQuery, true);
    return fn();
  }
}

function normalizeStringList(raw: unknown): string[] {
  let list: unknown = raw;
  if (typeof raw === "string") {
    try {
      list = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(list)) return [];
  return list.map((item) => String(item).trim()).filter(Boolean);
}

function normalizeProfileRow(row: Record<string, unknown> | undefined): CompanyProfileRow {
  const paragraphsRaw = row?.story_paragraphs;
  const paragraphs = Array.isArray(paragraphsRaw)
    ? paragraphsRaw.map((p) => String(p)).filter(Boolean)
    : DEFAULT_COMPANY_PROFILE.story_paragraphs;

  return {
    id: String(row?.id ?? "default"),
    about_hero_title: String(row?.about_hero_title ?? DEFAULT_COMPANY_PROFILE.about_hero_title),
    about_hero_subtitle: String(
      row?.about_hero_subtitle ?? DEFAULT_COMPANY_PROFILE.about_hero_subtitle,
    ),
    mission_text: String(row?.mission_text ?? DEFAULT_COMPANY_PROFILE.mission_text),
    vision_text: String(row?.vision_text ?? DEFAULT_COMPANY_PROFILE.vision_text),
    story_heading: String(row?.story_heading ?? DEFAULT_COMPANY_PROFILE.story_heading),
    story_lead: String(row?.story_lead ?? DEFAULT_COMPANY_PROFILE.story_lead),
    story_paragraphs: paragraphs,
    why_name_title: String(row?.why_name_title ?? DEFAULT_COMPANY_PROFILE.why_name_title),
    why_name_body: String(row?.why_name_body ?? DEFAULT_COMPANY_PROFILE.why_name_body),
    careers_heading: String(row?.careers_heading ?? DEFAULT_COMPANY_PROFILE.careers_heading),
    careers_subtitle: String(row?.careers_subtitle ?? DEFAULT_COMPANY_PROFILE.careers_subtitle),
    careers_empty_message: String(
      row?.careers_empty_message ?? DEFAULT_COMPANY_PROFILE.careers_empty_message,
    ),
    linkedin_company_url: String(
      row?.linkedin_company_url ?? DEFAULT_COMPANY_PROFILE.linkedin_company_url,
    ),
    linkedin_jobs_url: String(row?.linkedin_jobs_url ?? DEFAULT_COMPANY_PROFILE.linkedin_jobs_url),
    recruiting_email: String(row?.recruiting_email ?? DEFAULT_COMPANY_PROFILE.recruiting_email),
    careers_note: String(row?.careers_note ?? DEFAULT_COMPANY_PROFILE.careers_note),
    updated_at: row?.updated_at ? String(row.updated_at) : new Date().toISOString(),
  };
}

function normalizeDepartmentRow(row: Record<string, unknown>): CompanyDepartmentRow {
  const activeCount = Number(row.active_job_count ?? row.active_count ?? 0) || 0;
  const totalCount = Number(row.total_job_count ?? row.total_count ?? activeCount) || 0;
  return {
    id: String(row.id),
    name: String(row.name ?? ""),
    slug: String(row.slug ?? ""),
    description: String(row.description ?? ""),
    is_active: row.is_active === undefined ? true : Boolean(row.is_active),
    show_when_empty: Boolean(row.show_when_empty),
    sort_order: Number(row.sort_order ?? 100) || 0,
    active_job_count: activeCount,
    total_job_count: totalCount,
    active_count: activeCount,
    total_count: totalCount,
    created_at: row.created_at ? String(row.created_at) : new Date().toISOString(),
    updated_at: row.updated_at ? String(row.updated_at) : new Date().toISOString(),
  };
}

function toPublicDepartment(row: CompanyDepartmentRow): CompanyPublicDepartmentRow {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description,
    is_active: row.is_active,
    show_when_empty: row.show_when_empty,
    sort_order: row.sort_order,
    active_job_count: row.active_job_count,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function normalizeJobRow(row: Record<string, unknown>): CompanyJobRow {
  const workModeRaw = String(row.work_mode ?? "on-site").toLowerCase();
  const workMode: CompanyWorkMode = (WORK_MODES as readonly string[]).includes(workModeRaw)
    ? (workModeRaw as CompanyWorkMode)
    : "on-site";

  const empTypeRaw = String(row.employment_type ?? "Full-time");
  const employmentType: CompanyEmploymentType = (EMPLOYMENT_TYPES as readonly string[]).includes(
    empTypeRaw,
  )
    ? (empTypeRaw as CompanyEmploymentType)
    : "Full-time";

  const applyUrl = String(row.apply_url ?? "");
  const applyModeRaw = String(row.apply_mode ?? "");
  const applyMode: CompanyApplyMode =
    applyModeRaw === "external_url" || (!applyModeRaw && applyUrl.trim().length > 0)
      ? "external_url"
      : "email";

  const statusRaw = String(row.status ?? "active");
  const status: CompanyJobStatus = (JOB_STATUSES as readonly string[]).includes(statusRaw)
    ? (statusRaw as CompanyJobStatus)
    : "active";

  const title = String(row.title ?? "");
  const department = String(row.department ?? "Engineering");
  const deadlineRaw = row.application_deadline;
  let deadline: string | null = null;
  if (deadlineRaw instanceof Date && !Number.isNaN(deadlineRaw.getTime())) {
    deadline = deadlineRaw.toISOString().slice(0, 10);
  } else if (typeof deadlineRaw === "string" && deadlineRaw.trim()) {
    deadline = deadlineRaw.trim().slice(0, 10);
  }

  return {
    id: String(row.id),
    slug: String(row.slug || slugifyCompanyValue(title, "role", 120)),
    title,
    department_id: row.department_id ? String(row.department_id) : null,
    department,
    department_slug: String(
      row.department_slug || slugifyCompanyValue(department, "department", 80),
    ),
    location: String(row.location ?? "Bengaluru"),
    work_mode: workMode,
    employment_type: employmentType,
    experience_range: String(row.experience_range ?? ""),
    compensation_text: String(row.compensation_text ?? ""),
    summary: String(row.summary ?? ""),
    responsibilities: normalizeStringList(row.responsibilities),
    requirements: normalizeStringList(row.requirements),
    nice_to_have: normalizeStringList(row.nice_to_have),
    apply_mode: applyMode,
    apply_url: applyUrl,
    apply_email: String(row.apply_email ?? "careers@meshdefend.ai"),
    application_deadline: deadline,
    is_featured: Boolean(row.is_featured),
    status,
    sort_order: Number(row.sort_order ?? 100) || 0,
    created_at: row.created_at ? String(row.created_at) : new Date().toISOString(),
    updated_at: row.updated_at ? String(row.updated_at) : new Date().toISOString(),
  };
}

const JOB_SELECT_SQL = `
  SELECT j.id, j.slug, j.title, j.department_id,
         COALESCE(d.name, j.department) AS department,
         COALESCE(d.slug, '') AS department_slug,
         j.location, j.work_mode, j.employment_type, j.experience_range, j.compensation_text,
         j.summary, j.responsibilities, j.requirements, j.nice_to_have,
         j.apply_mode, j.apply_url, j.apply_email,
         to_char(j.application_deadline, 'YYYY-MM-DD') AS application_deadline,
         j.is_featured, j.status, j.sort_order, j.created_at, j.updated_at
    FROM company_jobs j
    LEFT JOIN company_departments d ON d.id = j.department_id
`;

const DEPARTMENT_SELECT_SQL = `
  SELECT d.id, d.name, d.slug, d.description, d.is_active, d.show_when_empty, d.sort_order,
         d.created_at, d.updated_at,
         count(j.id)::int AS total_job_count,
         count(j.id) FILTER (
           WHERE j.status = 'active'
             AND (j.application_deadline IS NULL OR j.application_deadline >= CURRENT_DATE)
         )::int AS active_job_count
    FROM company_departments d
    LEFT JOIN company_jobs j ON j.department_id = d.id
`;

export async function getPublicCompanyData(runQuery: QueryFn): Promise<ServiceResponse> {
  return withCompanySchema(async () => {
    const [profileRes, departmentsRes, jobsRes, milestonesRes] = await Promise.all([
      runQuery<Record<string, unknown>>(
        `SELECT id, about_hero_title, about_hero_subtitle, mission_text, vision_text,
                story_heading, story_lead, story_paragraphs, why_name_title, why_name_body,
                careers_heading, careers_subtitle, careers_empty_message,
                linkedin_company_url, linkedin_jobs_url, recruiting_email, careers_note, updated_at
           FROM company_profile
          WHERE id = 'default'
          LIMIT 1`,
      ),
      runQuery<Record<string, unknown>>(
        `SELECT d.id, d.name, d.slug, d.description, d.is_active, d.show_when_empty, d.sort_order,
                d.created_at, d.updated_at,
                count(j.id) FILTER (
                  WHERE j.status = 'active'
                    AND (j.application_deadline IS NULL OR j.application_deadline >= CURRENT_DATE)
                )::int AS active_job_count
           FROM company_departments d
           LEFT JOIN company_jobs j ON j.department_id = d.id
          WHERE d.is_active = true
          GROUP BY d.id
         HAVING d.show_when_empty = true
             OR count(j.id) FILTER (
                  WHERE j.status = 'active'
                    AND (j.application_deadline IS NULL OR j.application_deadline >= CURRENT_DATE)
                ) > 0
          ORDER BY d.sort_order ASC, d.name ASC`,
      ),
      runQuery<Record<string, unknown>>(
        `${JOB_SELECT_SQL}
          WHERE j.status = 'active'
            AND (j.application_deadline IS NULL OR j.application_deadline >= CURRENT_DATE)
            AND (j.department_id IS NULL OR d.is_active = true)
          ORDER BY j.is_featured DESC, j.sort_order ASC, j.created_at ASC`,
      ),
      runQuery<CompanyMilestoneRow>(
        `SELECT id, chapter_label, date_label, title, description, is_highlight, is_published,
                sort_order, created_at, updated_at
           FROM company_milestones
          WHERE is_published = true
          ORDER BY sort_order ASC, created_at ASC`,
      ),
    ]);

    const todayIso = new Date().toISOString().slice(0, 10);
    const normalizedDepartments = departmentsRes.rows
      .map(normalizeDepartmentRow)
      .filter((d) => d.is_active && (d.show_when_empty || d.active_job_count > 0))
      .map(toPublicDepartment);

    const normalizedJobs = jobsRes.rows
      .map(normalizeJobRow)
      .filter(
        (j) =>
          j.status === "active" &&
          (!j.application_deadline || j.application_deadline >= todayIso),
      );

    return {
      status: 200,
      body: {
        ok: true,
        profile: normalizeProfileRow(profileRes.rows[0]),
        departments: normalizedDepartments,
        jobs: normalizedJobs,
        milestones: milestonesRes.rows,
      },
    };
  }, runQuery);
}

export async function getAdminCompanyData(
  user: CurrentUser | null,
  runQuery: QueryFn,
): Promise<ServiceResponse> {
  if (!user) {
    return { status: 401, body: { error: "Unauthorized. Sign in to manage Company & Careers." } };
  }

  return withCompanySchema(async () => {
    const [profileRes, departmentsRes, jobsRes, milestonesRes] = await Promise.all([
      runQuery<Record<string, unknown>>(
        `SELECT id, about_hero_title, about_hero_subtitle, mission_text, vision_text,
                story_heading, story_lead, story_paragraphs, why_name_title, why_name_body,
                careers_heading, careers_subtitle, careers_empty_message,
                linkedin_company_url, linkedin_jobs_url, recruiting_email, careers_note, updated_at
           FROM company_profile
          WHERE id = 'default'
          LIMIT 1`,
      ),
      runQuery<Record<string, unknown>>(
        `${DEPARTMENT_SELECT_SQL}
          GROUP BY d.id
          ORDER BY d.sort_order ASC, d.name ASC`,
      ),
      runQuery<Record<string, unknown>>(
        `${JOB_SELECT_SQL}
          ORDER BY j.sort_order ASC, j.created_at ASC`,
      ),
      runQuery<CompanyMilestoneRow>(
        `SELECT id, chapter_label, date_label, title, description, is_highlight, is_published,
                sort_order, created_at, updated_at
           FROM company_milestones
          ORDER BY sort_order ASC, created_at ASC`,
      ),
    ]);

    const departments = departmentsRes.rows.map(normalizeDepartmentRow);
    const jobs = jobsRes.rows.map(normalizeJobRow);
    const milestones = milestonesRes.rows;
    const activeJobs = jobs.filter((j) => j.status === "active");
    const activeDepartmentCount = departments.filter((d) => d.is_active).length;

    return {
      status: 200,
      body: {
        ok: true,
        profile: normalizeProfileRow(profileRes.rows[0]),
        departments,
        jobs,
        milestones,
        summary: {
          activeJobs: activeJobs.length,
          inactiveJobs: jobs.length - activeJobs.length,
          departments: activeDepartmentCount,
          activeDepartments: activeDepartmentCount,
          totalDepartments: departments.length,
          publishedMilestones: milestones.filter((m) => m.is_published).length,
        },
        permissions: {
          canEdit: canUserEditCompany(user),
          canDelete: canUserDeleteCompany(user),
          isPreview: Boolean(user.preview),
        },
      },
    };
  }, runQuery);
}

export async function listCompanyDepartments(
  user: CurrentUser | null,
  runQuery: QueryFn,
): Promise<ServiceResponse> {
  if (!user) {
    return { status: 401, body: { error: "Unauthorized. Sign in to view departments." } };
  }

  return withCompanySchema(async () => {
    const res = await runQuery<Record<string, unknown>>(
      `${DEPARTMENT_SELECT_SQL}
        GROUP BY d.id
        ORDER BY d.sort_order ASC, d.name ASC`,
    );
    return {
      status: 200,
      body: {
        ok: true,
        departments: res.rows.map(normalizeDepartmentRow),
      },
    };
  }, runQuery);
}

function assertWritable(
  user: CurrentUser | null,
  requireDelete = false,
): ServiceResponse | null {
  if (!user) {
    return { status: 401, body: { error: "Unauthorized. Sign in to modify company records." } };
  }
  if (user.preview) {
    return {
      status: 403,
      body: { error: "Preview mode is read-only. Sign in with a workspace account to save changes." },
    };
  }
  if (requireDelete && !canUserDeleteCompany(user)) {
    return {
      status: 403,
      body: { error: "Admin or approver role is required to delete company records." },
    };
  }
  if (!requireDelete && !canUserEditCompany(user)) {
    return {
      status: 403,
      body: { error: "Your role does not allow editing company records." },
    };
  }
  return null;
}

async function logCompanyAudit(
  runQuery: QueryFn,
  actorOid: string,
  action: string,
  entityType: string,
  entityId: string,
  details: Record<string, unknown>,
) {
  await runQuery(
    `INSERT INTO audit_events (actor_oid, action, entity_type, entity_id, details)
     VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [actorOid, action, entityType, entityId, JSON.stringify(details)],
  ).catch(() => {});
}

async function resolveUniqueSlug(
  runQuery: QueryFn,
  table: "company_departments" | "company_jobs",
  baseInput: string,
  fallback: string,
  excludeId?: string,
): Promise<string> {
  const maxLen = table === "company_departments" ? 80 : 120;
  const base = slugifyCompanyValue(baseInput, fallback, maxLen);
  const res = await runQuery<{ slug: string }>(
    excludeId
      ? `SELECT slug FROM ${table} WHERE (slug = $1 OR slug LIKE $2) AND id <> $3`
      : `SELECT slug FROM ${table} WHERE slug = $1 OR slug LIKE $2`,
    excludeId ? [base, `${base}-%`, excludeId] : [base, `${base}-%`],
  );
  const used = new Set(res.rows.map((r) => r.slug));
  if (!used.has(base)) return base;
  let counter = 2;
  while (used.has(`${base}-${counter}`)) {
    counter += 1;
  }
  return `${base}-${counter}`;
}

async function resolveManagedDepartment(
  runQuery: QueryFn,
  departmentId?: string,
  departmentName?: string,
): Promise<{ id: string; name: string; slug: string } | null> {
  if (departmentId) {
    const res = await runQuery<{ id: string; name: string; slug: string }>(
      `SELECT id, name, slug FROM company_departments WHERE id = $1 LIMIT 1`,
      [departmentId],
    );
    return res.rows[0] ?? null;
  }
  if (departmentName) {
    const res = await runQuery<{ id: string; name: string; slug: string }>(
      `SELECT id, name, slug
         FROM company_departments
        WHERE lower(trim(name)) = lower(trim($1))
           OR lower(slug) = lower(trim($1))
        LIMIT 1`,
      [departmentName],
    );
    return res.rows[0] ?? null;
  }
  return null;
}

export async function createCompanyDepartment(
  user: CurrentUser | null,
  body: unknown,
  runQuery: QueryFn,
): Promise<ServiceResponse> {
  const denied = assertWritable(user);
  if (denied) return denied;

  const parsed = companyDepartmentCreateSchema.safeParse(body);
  if (!parsed.success) {
    return {
      status: 400,
      body: { error: parsed.error.issues[0]?.message ?? "Invalid department data." },
    };
  }

  const d = parsed.data;
  const explicitSlug = d.slug ? slugifyCompanyValue(d.slug, "", 80) : "";

  try {
    const created = await withCompanySchema(async () => {
      const nameDup = await runQuery<{ id: string }>(
        `SELECT id FROM company_departments WHERE lower(trim(name)) = lower(trim($1)) LIMIT 1`,
        [d.name],
      );
      if (nameDup.rows.length > 0) {
        return { conflict: `Department "${d.name}" already exists.` } as const;
      }

      let slug: string;
      if (explicitSlug) {
        const slugDup = await runQuery<{ id: string }>(
          `SELECT id FROM company_departments WHERE slug = $1 LIMIT 1`,
          [explicitSlug],
        );
        if (slugDup.rows.length > 0) {
          return { conflict: `Department slug "${explicitSlug}" is already in use.` } as const;
        }
        slug = explicitSlug;
      } else {
        slug = await resolveUniqueSlug(runQuery, "company_departments", d.name, "department");
      }

      const res = await runQuery<Record<string, unknown>>(
        `INSERT INTO company_departments (
           name, slug, description, is_active, show_when_empty, sort_order
         )
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, name, slug, description, is_active, show_when_empty, sort_order,
                   created_at, updated_at`,
        [d.name, slug, d.description, d.is_active, d.show_when_empty, d.sort_order],
      );
      return { row: res.rows[0] } as const;
    }, runQuery);

    if ("conflict" in created) {
      return { status: 409, body: { error: created.conflict } };
    }

    const department = normalizeDepartmentRow(created.row);
    await logCompanyAudit(
      runQuery,
      user!.oid,
      "company.department_created",
      "company_departments",
      department.id,
      { name: department.name, slug: department.slug, is_active: department.is_active },
    );

    return { status: 201, body: { ok: true, department } };
  } catch (err) {
    if (isUniqueViolationError(err)) {
      return { status: 409, body: { error: `Department "${d.name}" or its slug already exists.` } };
    }
    throw err;
  }
}

export async function updateCompanyDepartment(
  user: CurrentUser | null,
  body: unknown,
  runQuery: QueryFn,
): Promise<ServiceResponse> {
  const denied = assertWritable(user);
  if (denied) return denied;

  const parsed = companyDepartmentUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return {
      status: 400,
      body: { error: parsed.error.issues[0]?.message ?? "Invalid department update." },
    };
  }

  const d = parsed.data;
  const sets: string[] = [];
  const params: unknown[] = [d.id];

  let normalizedSlug: string | undefined;
  if (d.slug !== undefined) {
    normalizedSlug = slugifyCompanyValue(d.slug, "", 80);
    if (!normalizedSlug) {
      return { status: 400, body: { error: "Department slug must contain letters or numbers." } };
    }
  }

  try {
    const updated = await withCompanySchema(async () => {
      if (d.name !== undefined) {
        const nameDup = await runQuery<{ id: string }>(
          `SELECT id
             FROM company_departments
            WHERE lower(trim(name)) = lower(trim($1)) AND id <> $2
            LIMIT 1`,
          [d.name, d.id],
        );
        if (nameDup.rows.length > 0) {
          return { conflict: `Department "${d.name}" already exists.` } as const;
        }
        params.push(d.name);
        sets.push(`name = $${params.length}`);
      }

      if (normalizedSlug !== undefined) {
        const slugDup = await runQuery<{ id: string }>(
          `SELECT id FROM company_departments WHERE slug = $1 AND id <> $2 LIMIT 1`,
          [normalizedSlug, d.id],
        );
        if (slugDup.rows.length > 0) {
          return { conflict: `Department slug "${normalizedSlug}" is already in use.` } as const;
        }
        params.push(normalizedSlug);
        sets.push(`slug = $${params.length}`);
      }

      const scalarFields: Array<[keyof typeof d, string]> = [
        ["description", "description"],
        ["is_active", "is_active"],
        ["show_when_empty", "show_when_empty"],
        ["sort_order", "sort_order"],
      ];
      for (const [key, column] of scalarFields) {
        if (d[key] !== undefined) {
          params.push(d[key]);
          sets.push(`${column} = $${params.length}`);
        }
      }

      if (sets.length === 0) {
        return { badRequest: "No department fields provided to update." } as const;
      }

      sets.push(`updated_at = now()`);

      if (d.name !== undefined) {
        params.push(user!.oid);
        const oidParam = `$${params.length}`;
        const res = await runQuery<Record<string, unknown>>(
          `WITH updated_dept AS (
             UPDATE company_departments
                SET ${sets.join(", ")}
              WHERE id = $1
             RETURNING id, name, slug, description, is_active, show_when_empty, sort_order,
                       created_at, updated_at
           ),
           sync_jobs AS (
             UPDATE company_jobs
                SET department = (SELECT name FROM updated_dept),
                    updated_by_oid = ${oidParam},
                    updated_at = now()
              WHERE department_id = $1
                AND EXISTS (SELECT 1 FROM updated_dept)
           )
           SELECT ud.*,
                  (SELECT count(*)::int FROM company_jobs j WHERE j.department_id = ud.id) AS total_job_count,
                  (SELECT count(*)::int
                     FROM company_jobs j
                    WHERE j.department_id = ud.id
                      AND j.status = 'active'
                      AND (j.application_deadline IS NULL OR j.application_deadline >= CURRENT_DATE)
                  ) AS active_job_count
             FROM updated_dept ud`,
          params,
        );
        return { row: res.rows[0] } as const;
      }

      const res = await runQuery<Record<string, unknown>>(
        `WITH updated_dept AS (
           UPDATE company_departments
              SET ${sets.join(", ")}
            WHERE id = $1
           RETURNING id, name, slug, description, is_active, show_when_empty, sort_order,
                     created_at, updated_at
         )
         SELECT ud.*,
                (SELECT count(*)::int FROM company_jobs j WHERE j.department_id = ud.id) AS total_job_count,
                (SELECT count(*)::int
                   FROM company_jobs j
                  WHERE j.department_id = ud.id
                    AND j.status = 'active'
                    AND (j.application_deadline IS NULL OR j.application_deadline >= CURRENT_DATE)
                ) AS active_job_count
           FROM updated_dept ud`,
        params,
      );
      return { row: res.rows[0] } as const;
    }, runQuery);

    if ("conflict" in updated) {
      return { status: 409, body: { error: updated.conflict } };
    }
    if ("badRequest" in updated) {
      return { status: 400, body: { error: updated.badRequest } };
    }
    if (!updated.row) {
      return { status: 404, body: { error: "Department not found." } };
    }

    const department = normalizeDepartmentRow(updated.row);
    await logCompanyAudit(
      runQuery,
      user!.oid,
      "company.department_updated",
      "company_departments",
      department.id,
      {
        name: department.name,
        is_active: department.is_active,
        show_when_empty: department.show_when_empty,
      },
    );

    return { status: 200, body: { ok: true, department } };
  } catch (err) {
    if (isUniqueViolationError(err)) {
      return { status: 409, body: { error: "Department name or slug is already in use." } };
    }
    throw err;
  }
}

export async function deleteCompanyDepartment(
  user: CurrentUser | null,
  candidateId: unknown,
  reassignToDepartmentId: unknown,
  runQuery: QueryFn,
): Promise<ServiceResponse> {
  const denied = assertWritable(user, true);
  if (denied) return denied;

  const parsedId = companyUuidSchema.safeParse(candidateId);
  if (!parsedId.success) {
    return {
      status: 400,
      body: { error: parsedId.error.issues[0]?.message ?? "Invalid department ID." },
    };
  }

  let parsedTargetId: string | null = null;
  if (
    reassignToDepartmentId !== undefined &&
    reassignToDepartmentId !== null &&
    String(reassignToDepartmentId).trim() !== ""
  ) {
    const checkTarget = companyUuidSchema.safeParse(reassignToDepartmentId);
    if (!checkTarget.success) {
      return { status: 400, body: { error: "Invalid target reassignment department ID." } };
    }
    if (checkTarget.data === parsedId.data) {
      return {
        status: 400,
        body: { error: "Cannot reassign roles to the department being deleted." },
      };
    }
    parsedTargetId = checkTarget.data;
  }

  const outcome = await withCompanySchema(async () => {
    const deptRes = await runQuery<{ id: string; name: string }>(
      `SELECT id, name FROM company_departments WHERE id = $1 LIMIT 1`,
      [parsedId.data],
    );
    const dept = deptRes.rows[0];
    if (!dept) {
      return { status: 404 as const, error: "Department not found." };
    }

    const countRes = await runQuery<{ cnt: number }>(
      `SELECT count(*)::int AS cnt FROM company_jobs WHERE department_id = $1`,
      [dept.id],
    );
    const jobCount = countRes.rows[0]?.cnt ?? 0;

    if (jobCount > 0 && !parsedTargetId) {
      return {
        status: 409 as const,
        error: `Cannot delete "${dept.name}" while ${jobCount} role(s) are assigned to it. Reassign or delete those roles first.`,
        jobCount,
        departmentName: dept.name,
      };
    }

    if (parsedTargetId) {
      const targetRes = await runQuery<{ id: string; name: string }>(
        `SELECT id, name FROM company_departments WHERE id = $1 LIMIT 1`,
        [parsedTargetId],
      );
      const target = targetRes.rows[0];
      if (!target) {
        return { status: 404 as const, error: "Target reassignment department not found." };
      }

      const deletedRes = await runQuery<{ id: string; name: string; moved_count: number }>(
        `WITH moved AS (
           UPDATE company_jobs
              SET department_id = $2,
                  department = $3,
                  updated_by_oid = $4,
                  updated_at = now()
            WHERE department_id = $1
           RETURNING id
         ),
         removed AS (
           DELETE FROM company_departments
            WHERE id = $1
           RETURNING id, name
         )
         SELECT r.id, r.name, (SELECT count(*)::int FROM moved) AS moved_count
           FROM removed r`,
        [dept.id, target.id, target.name, user!.oid],
      );
      const removed = deletedRes.rows[0];
      return {
        status: 200 as const,
        deletedId: removed?.id ?? dept.id,
        name: removed?.name ?? dept.name,
        reassignedJobCount: removed?.moved_count ?? jobCount,
        reassignedTo: target,
      };
    }

    const deletedRes = await runQuery<{ id: string; name: string }>(
      `DELETE FROM company_departments WHERE id = $1 RETURNING id, name`,
      [dept.id],
    );
    const removed = deletedRes.rows[0];
    return {
      status: 200 as const,
      deletedId: removed?.id ?? dept.id,
      name: removed?.name ?? dept.name,
      reassignedJobCount: 0,
      reassignedTo: null,
    };
  }, runQuery);

  if (outcome.status !== 200) {
    return {
      status: outcome.status,
      body: {
        error: outcome.error,
        ...("jobCount" in outcome
          ? { jobCount: outcome.jobCount, departmentName: outcome.departmentName }
          : {}),
      },
    };
  }

  await logCompanyAudit(
    runQuery,
    user!.oid,
    "company.department_deleted",
    "company_departments",
    outcome.deletedId,
    {
      name: outcome.name,
      reassignedJobCount: outcome.reassignedJobCount,
      ...(outcome.reassignedTo
        ? {
            reassignedToDepartmentId: outcome.reassignedTo.id,
            reassignedToDepartmentName: outcome.reassignedTo.name,
          }
        : {}),
    },
  );

  return {
    status: 200,
    body: {
      ok: true,
      deletedId: outcome.deletedId,
      reassignedJobCount: outcome.reassignedJobCount,
    },
  };
}

export async function updateCompanyProfile(
  user: CurrentUser | null,
  body: unknown,
  runQuery: QueryFn,
): Promise<ServiceResponse> {
  const denied = assertWritable(user);
  if (denied) return denied;

  const parsed = companyProfilePatchSchema.safeParse(body);
  if (!parsed.success) {
    return {
      status: 400,
      body: { error: parsed.error.issues[0]?.message ?? "Invalid company profile data." },
    };
  }

  const data = parsed.data;
  const sets: string[] = [];
  const params: unknown[] = [];

  const scalarFields: Array<[keyof typeof data, string]> = [
    ["about_hero_title", "about_hero_title"],
    ["about_hero_subtitle", "about_hero_subtitle"],
    ["mission_text", "mission_text"],
    ["vision_text", "vision_text"],
    ["story_heading", "story_heading"],
    ["story_lead", "story_lead"],
    ["why_name_title", "why_name_title"],
    ["why_name_body", "why_name_body"],
    ["careers_heading", "careers_heading"],
    ["careers_subtitle", "careers_subtitle"],
    ["careers_empty_message", "careers_empty_message"],
    ["linkedin_company_url", "linkedin_company_url"],
    ["linkedin_jobs_url", "linkedin_jobs_url"],
    ["recruiting_email", "recruiting_email"],
    ["careers_note", "careers_note"],
  ];

  for (const [key, column] of scalarFields) {
    if (data[key] !== undefined) {
      params.push(data[key]);
      sets.push(`${column} = $${params.length}`);
    }
  }

  if (data.story_paragraphs !== undefined) {
    params.push(JSON.stringify(data.story_paragraphs));
    sets.push(`story_paragraphs = $${params.length}::jsonb`);
  }

  if (sets.length === 0) {
    return { status: 400, body: { error: "No profile fields provided to update." } };
  }

  params.push(user!.oid);
  sets.push(`updated_by_oid = $${params.length}`, `updated_at = now()`);

  const updated = await withCompanySchema(
    () =>
      runQuery<Record<string, unknown>>(
        `UPDATE company_profile
            SET ${sets.join(", ")}
          WHERE id = 'default'
          RETURNING id, about_hero_title, about_hero_subtitle, mission_text, vision_text,
                    story_heading, story_lead, story_paragraphs, why_name_title, why_name_body,
                    careers_heading, careers_subtitle, careers_empty_message,
                    linkedin_company_url, linkedin_jobs_url, recruiting_email, careers_note, updated_at`,
        params,
      ),
    runQuery,
  );

  await logCompanyAudit(runQuery, user!.oid, "company.profile_updated", "company_profile", "default", {
    fields: Object.keys(data),
  });

  return { status: 200, body: { ok: true, profile: normalizeProfileRow(updated.rows[0]) } };
}

export async function createCompanyJob(
  user: CurrentUser | null,
  body: unknown,
  runQuery: QueryFn,
): Promise<ServiceResponse> {
  const denied = assertWritable(user);
  if (denied) return denied;

  const parsed = companyJobCreateSchema.safeParse(body);
  if (!parsed.success) {
    return {
      status: 400,
      body: { error: parsed.error.issues[0]?.message ?? "Invalid job listing." },
    };
  }

  const d = parsed.data;
  const applyMode: CompanyApplyMode =
    d.apply_mode ?? (d.apply_url.trim() ? "external_url" : "email");
  const applyEmail =
    d.apply_email && d.apply_email.trim().length > 0
      ? d.apply_email.trim()
      : "careers@meshdefend.ai";

  try {
    const outcome = await withCompanySchema(async () => {
      const dept = await resolveManagedDepartment(runQuery, d.department_id, d.department);
      if (!dept) {
        return {
          status: 400 as const,
          error: d.department
            ? `Department "${d.department}" does not exist. Create it in Departments first.`
            : "Selected department does not exist.",
        };
      }

      const explicitSlug = d.slug ? slugifyCompanyValue(d.slug, "", 120) : "";
      let slug: string;
      if (explicitSlug) {
        const dup = await runQuery<{ id: string }>(
          `SELECT id FROM company_jobs WHERE slug = $1 LIMIT 1`,
          [explicitSlug],
        );
        if (dup.rows.length > 0) {
          return {
            status: 409 as const,
            error: `URL slug "${explicitSlug}" is already used by another role.`,
          };
        }
        slug = explicitSlug;
      } else {
        slug = await resolveUniqueSlug(runQuery, "company_jobs", d.title, "role");
      }

      const res = await runQuery<Record<string, unknown>>(
        `INSERT INTO company_jobs (
           slug, title, department_id, department, location, work_mode, employment_type,
           experience_range, compensation_text, summary, responsibilities, requirements, nice_to_have,
           apply_mode, apply_url, apply_email, application_deadline, is_featured, status, sort_order,
           created_by_oid, updated_by_oid
         )
         VALUES (
           $1, $2, $3, $4, $5, $6, $7,
           $8, $9, $10, $11::jsonb, $12::jsonb, $13::jsonb,
           $14, $15, $16, $17::date, $18, $19, $20, $21, $21
         )
         RETURNING id, slug, title, department_id, department, location, work_mode, employment_type,
                   experience_range, compensation_text, summary, responsibilities, requirements, nice_to_have,
                   apply_mode, apply_url, apply_email,
                   to_char(application_deadline, 'YYYY-MM-DD') AS application_deadline,
                   is_featured, status, sort_order, created_at, updated_at`,
        [
          slug,
          d.title,
          dept.id,
          dept.name,
          d.location,
          d.work_mode,
          d.employment_type,
          d.experience_range,
          d.compensation_text,
          d.summary,
          JSON.stringify(d.responsibilities),
          JSON.stringify(d.requirements),
          JSON.stringify(d.nice_to_have),
          applyMode,
          d.apply_url,
          applyEmail,
          d.application_deadline,
          d.is_featured,
          d.status,
          d.sort_order,
          user!.oid,
        ],
      );

      const job = normalizeJobRow({ ...res.rows[0], department_slug: dept.slug });
      return { status: 201 as const, job };
    }, runQuery);

    if (outcome.status !== 201) {
      return { status: outcome.status, body: { error: outcome.error } };
    }

    await logCompanyAudit(runQuery, user!.oid, "company.job_created", "company_jobs", outcome.job.id, {
      title: outcome.job.title,
      slug: outcome.job.slug,
      department: outcome.job.department,
      department_id: outcome.job.department_id,
      status: outcome.job.status,
    });

    return { status: 201, body: { ok: true, job: outcome.job } };
  } catch (err) {
    if (isUniqueViolationError(err)) {
      return { status: 409, body: { error: "A role with this URL slug already exists." } };
    }
    throw err;
  }
}

export async function updateCompanyJob(
  user: CurrentUser | null,
  body: unknown,
  runQuery: QueryFn,
): Promise<ServiceResponse> {
  const denied = assertWritable(user);
  if (denied) return denied;

  const parsed = companyJobUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return {
      status: 400,
      body: { error: parsed.error.issues[0]?.message ?? "Invalid job update." },
    };
  }

  const d = parsed.data;
  let normalizedSlug: string | undefined;
  if (d.slug !== undefined) {
    normalizedSlug = slugifyCompanyValue(d.slug, "", 120);
    if (!normalizedSlug) {
      return { status: 400, body: { error: "URL slug must contain letters or numbers." } };
    }
  }

  try {
    const outcome = await withCompanySchema(async () => {
      const sets: string[] = [];
      const params: unknown[] = [d.id];
      let resolvedDeptSlug: string | undefined;

      if (d.department_id !== undefined || d.department !== undefined) {
        const dept = await resolveManagedDepartment(runQuery, d.department_id, d.department);
        if (!dept) {
          return {
            status: 400 as const,
            error: d.department
              ? `Department "${d.department}" does not exist. Create it in Departments first.`
              : "Selected department does not exist.",
          };
        }
        resolvedDeptSlug = dept.slug;
        params.push(dept.id);
        sets.push(`department_id = $${params.length}`);
        params.push(dept.name);
        sets.push(`department = $${params.length}`);
      }

      if (normalizedSlug !== undefined) {
        const dup = await runQuery<{ id: string }>(
          `SELECT id FROM company_jobs WHERE slug = $1 AND id <> $2 LIMIT 1`,
          [normalizedSlug, d.id],
        );
        if (dup.rows.length > 0) {
          return {
            status: 409 as const,
            error: `URL slug "${normalizedSlug}" is already used by another role.`,
          };
        }
        params.push(normalizedSlug);
        sets.push(`slug = $${params.length}`);
      }

      if (
        d.apply_mode !== undefined ||
        d.apply_url !== undefined ||
        d.apply_email !== undefined
      ) {
        const existingRes = await runQuery<{
          apply_mode: string;
          apply_url: string;
          apply_email: string;
        }>(
          `SELECT apply_mode, apply_url, apply_email FROM company_jobs WHERE id = $1 LIMIT 1`,
          [d.id],
        );
        const existing = existingRes.rows[0];
        if (!existing) {
          return { status: 404 as const, error: "Job listing not found." };
        }
        const nextMode =
          d.apply_mode ?? (existing.apply_mode === "external_url" ? "external_url" : "email");
        const nextUrl = d.apply_url !== undefined ? d.apply_url : existing.apply_url;
        const nextEmail = d.apply_email !== undefined ? d.apply_email : existing.apply_email;
        if (nextMode === "external_url" && !nextUrl.trim()) {
          return {
            status: 400 as const,
            error: "External apply URL is required when apply mode is External URL.",
          };
        }
        if (nextMode === "email" && !nextEmail.trim()) {
          return {
            status: 400 as const,
            error: "Recruiting email is required when apply mode is Email.",
          };
        }
      }

      const scalarFields: Array<[keyof typeof d, string]> = [
        ["title", "title"],
        ["location", "location"],
        ["work_mode", "work_mode"],
        ["employment_type", "employment_type"],
        ["experience_range", "experience_range"],
        ["compensation_text", "compensation_text"],
        ["summary", "summary"],
        ["apply_mode", "apply_mode"],
        ["apply_url", "apply_url"],
        ["is_featured", "is_featured"],
        ["status", "status"],
        ["sort_order", "sort_order"],
      ];

      for (const [key, column] of scalarFields) {
        if (d[key] !== undefined) {
          params.push(d[key]);
          sets.push(`${column} = $${params.length}`);
        }
      }

      if (d.apply_email !== undefined) {
        const safeEmail = d.apply_email.trim() || "careers@meshdefend.ai";
        params.push(safeEmail);
        sets.push(`apply_email = $${params.length}`);
      }

      if (d.application_deadline !== undefined) {
        params.push(d.application_deadline);
        sets.push(`application_deadline = $${params.length}::date`);
      }

      const listFields: Array<["responsibilities" | "requirements" | "nice_to_have", string]> = [
        ["responsibilities", "responsibilities"],
        ["requirements", "requirements"],
        ["nice_to_have", "nice_to_have"],
      ];
      for (const [key, column] of listFields) {
        if (d[key] !== undefined) {
          params.push(JSON.stringify(d[key]));
          sets.push(`${column} = $${params.length}::jsonb`);
        }
      }

      if (sets.length === 0) {
        return { status: 400 as const, error: "No job fields provided to update." };
      }

      params.push(user!.oid);
      sets.push(`updated_by_oid = $${params.length}`, `updated_at = now()`);

      const updated = await runQuery<Record<string, unknown>>(
        `WITH updated_job AS (
           UPDATE company_jobs
              SET ${sets.join(", ")}
            WHERE id = $1
           RETURNING id, slug, title, department_id, department, location, work_mode, employment_type,
                     experience_range, compensation_text, summary, responsibilities, requirements, nice_to_have,
                     apply_mode, apply_url, apply_email,
                     to_char(application_deadline, 'YYYY-MM-DD') AS application_deadline,
                     is_featured, status, sort_order, created_at, updated_at
         )
         SELECT uj.*, COALESCE(d.slug, '') AS department_slug
           FROM updated_job uj
           LEFT JOIN company_departments d ON d.id = uj.department_id`,
        params,
      );

      const row = updated.rows[0];
      if (!row) {
        return { status: 404 as const, error: "Job listing not found." };
      }

      const job = normalizeJobRow({
        ...row,
        department_slug: row.department_slug || resolvedDeptSlug || "",
      });
      return { status: 200 as const, job };
    }, runQuery);

    if (outcome.status !== 200) {
      return { status: outcome.status, body: { error: outcome.error } };
    }

    await logCompanyAudit(runQuery, user!.oid, "company.job_updated", "company_jobs", outcome.job.id, {
      title: outcome.job.title,
      slug: outcome.job.slug,
      status: outcome.job.status,
    });

    return { status: 200, body: { ok: true, job: outcome.job } };
  } catch (err) {
    if (isUniqueViolationError(err)) {
      return { status: 409, body: { error: "URL slug is already used by another role." } };
    }
    throw err;
  }
}

export async function deleteCompanyJob(
  user: CurrentUser | null,
  candidateId: unknown,
  runQuery: QueryFn,
): Promise<ServiceResponse> {
  const denied = assertWritable(user, true);
  if (denied) return denied;

  const parsedId = companyUuidSchema.safeParse(candidateId);
  if (!parsedId.success) {
    return {
      status: 400,
      body: { error: parsedId.error.issues[0]?.message ?? "Invalid job ID." },
    };
  }

  const deleted = await withCompanySchema(
    () =>
      runQuery<{ id: string; title: string }>(
        `DELETE FROM company_jobs
          WHERE id = $1
          RETURNING id, title`,
        [parsedId.data],
      ),
    runQuery,
  );

  const removed = deleted.rows[0];
  if (!removed) {
    return { status: 404, body: { error: "Job listing not found." } };
  }

  await logCompanyAudit(runQuery, user!.oid, "company.job_deleted", "company_jobs", removed.id, {
    title: removed.title,
  });

  return { status: 200, body: { ok: true, deletedId: removed.id } };
}

export async function createCompanyMilestone(
  user: CurrentUser | null,
  body: unknown,
  runQuery: QueryFn,
): Promise<ServiceResponse> {
  const denied = assertWritable(user);
  if (denied) return denied;

  const parsed = companyMilestoneCreateSchema.safeParse(body);
  if (!parsed.success) {
    return {
      status: 400,
      body: { error: parsed.error.issues[0]?.message ?? "Invalid story chapter data." },
    };
  }

  const d = parsed.data;
  const created = await withCompanySchema(
    () =>
      runQuery<CompanyMilestoneRow>(
        `INSERT INTO company_milestones (
           chapter_label, date_label, title, description, is_highlight, is_published, sort_order
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id, chapter_label, date_label, title, description, is_highlight, is_published,
                   sort_order, created_at, updated_at`,
        [
          d.chapter_label,
          d.date_label,
          d.title,
          d.description,
          d.is_highlight,
          d.is_published,
          d.sort_order,
        ],
      ),
    runQuery,
  );

  const milestone = created.rows[0];
  await logCompanyAudit(
    runQuery,
    user!.oid,
    "company.milestone_created",
    "company_milestones",
    milestone.id,
    { date_label: milestone.date_label, title: milestone.title },
  );

  return { status: 201, body: { ok: true, milestone } };
}

export async function updateCompanyMilestone(
  user: CurrentUser | null,
  body: unknown,
  runQuery: QueryFn,
): Promise<ServiceResponse> {
  const denied = assertWritable(user);
  if (denied) return denied;

  const parsed = companyMilestoneUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return {
      status: 400,
      body: { error: parsed.error.issues[0]?.message ?? "Invalid story chapter update." },
    };
  }

  const d = parsed.data;
  const sets: string[] = [];
  const params: unknown[] = [d.id];

  const fields: Array<[keyof typeof d, string]> = [
    ["chapter_label", "chapter_label"],
    ["date_label", "date_label"],
    ["title", "title"],
    ["description", "description"],
    ["is_highlight", "is_highlight"],
    ["is_published", "is_published"],
    ["sort_order", "sort_order"],
  ];

  for (const [key, column] of fields) {
    if (d[key] !== undefined) {
      params.push(d[key]);
      sets.push(`${column} = $${params.length}`);
    }
  }

  if (sets.length === 0) {
    return { status: 400, body: { error: "No story chapter fields provided to update." } };
  }

  sets.push(`updated_at = now()`);

  const updated = await withCompanySchema(
    () =>
      runQuery<CompanyMilestoneRow>(
        `UPDATE company_milestones
            SET ${sets.join(", ")}
          WHERE id = $1
          RETURNING id, chapter_label, date_label, title, description, is_highlight, is_published,
                    sort_order, created_at, updated_at`,
        params,
      ),
    runQuery,
  );

  const milestone = updated.rows[0];
  if (!milestone) {
    return { status: 404, body: { error: "Story chapter not found." } };
  }

  await logCompanyAudit(
    runQuery,
    user!.oid,
    "company.milestone_updated",
    "company_milestones",
    milestone.id,
    { title: milestone.title, is_published: milestone.is_published },
  );

  return { status: 200, body: { ok: true, milestone } };
}

export async function deleteCompanyMilestone(
  user: CurrentUser | null,
  candidateId: unknown,
  runQuery: QueryFn,
): Promise<ServiceResponse> {
  const denied = assertWritable(user, true);
  if (denied) return denied;

  const parsedId = companyUuidSchema.safeParse(candidateId);
  if (!parsedId.success) {
    return {
      status: 400,
      body: { error: parsedId.error.issues[0]?.message ?? "Invalid chapter ID." },
    };
  }

  const deleted = await withCompanySchema(
    () =>
      runQuery<{ id: string; title: string }>(
        `DELETE FROM company_milestones
          WHERE id = $1
          RETURNING id, title`,
        [parsedId.data],
      ),
    runQuery,
  );

  const removed = deleted.rows[0];
  if (!removed) {
    return { status: 404, body: { error: "Story chapter not found." } };
  }

  await logCompanyAudit(
    runQuery,
    user!.oid,
    "company.milestone_deleted",
    "company_milestones",
    removed.id,
    { title: removed.title },
  );

  return { status: 200, body: { ok: true, deletedId: removed.id } };
}
