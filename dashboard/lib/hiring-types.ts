export type HiringSignalKind =
  | "job_listing"
  | "linkedin_hiring_post"
  | "x_hiring_post"
  | "career_page_job"
  | "exec_hire_news";

export type HiringSeniorityTier =
  | "c_suite"
  | "vp_head"
  | "director_gm"
  | "manager_lead"
  | "architect_specialist";

export type HiringTriageStatus =
  | "new"
  | "reviewing"
  | "qualified"
  | "outreach_planned"
  | "archived"
  | "dismissed";

export type HiringSignalSourceLink = {
  platform: string;
  signalKind: string;
  url: string;
  discoveredAt: string;
};

export type HiringSignal = {
  id: string;
  company_id: string | null;
  company_name: string;
  company_key: string;
  signal_kind: HiringSignalKind;
  primary_platform: string;
  platforms_seen: string[];
  canonical_url: string;
  direct_apply_url: string;
  raw_title: string;
  matched_role_title: string;
  role_family: string;
  seniority_tier: HiringSeniorityTier;
  location_raw: string;
  country_code: string;
  work_mode: "remote" | "hybrid" | "onsite" | "unknown";
  salary_min: number | null;
  salary_max: number | null;
  salary_currency: string;
  salary_interval: string;
  salary_text: string;
  job_type: string;
  experience_range: string;
  vacancy_count: number | null;
  body_text: string;
  matched_search_term: string;
  extracted_emails: string[];
  tech_stack_tags: string[];
  gtm_fit_angle: string;
  relevance_score: number;
  classification_source: string;
  hiring_manager_name: string;
  hiring_manager_headline: string;
  hiring_manager_profile_url: string;
  hiring_manager_avatar_url: string;
  triage_status: HiringTriageStatus;
  notes: string;
  posted_at: string | null;
  first_seen_at: string;
  last_seen_at: string;
  company_industry: string | null;
  company_employees: string | null;
  company_revenue: string | null;
  company_rating: number | null;
  company_logo: string | null;
  company_ats_provider: string | null;
  company_watched: boolean | null;
  is_saved: boolean;
  saved_note: string | null;
  saved_visibility: "team" | "private" | null;
  follow_up_at: string | null;
  sources: HiringSignalSourceLink[];
};

export type HiringKpis = {
  new24h: number;
  totalActive: number;
  activeCompanies: number;
  cSuiteAndVp: number;
  hiringPosts: number;
  savedCount: number;
  watchedCompanies: number;
};

export type HiringCompanyRow = {
  id: string;
  company_key: string;
  display_name: string;
  domain: string;
  ats_provider: string;
  ats_slug: string;
  career_url: string;
  industry: string;
  employee_range: string;
  revenue_label: string;
  company_rating: number | null;
  logo_url: string;
  hq_country: string;
  is_watched: boolean;
  active_signal_count: number;
  highest_seniority: string;
  last_signal_at: string | null;
  recent_roles: Array<{
    id: string;
    title: string;
    matchedRole: string;
    seniority: string;
    signalKind: string;
    platforms: string[];
    postedAt: string | null;
  }>;
};

export type HiringSourceRow = {
  id: string;
  name: string;
  source_type: string;
  platform_label: string;
  is_free_source: boolean;
  actor_id: string;
  url: string;
  country_focus: string;
  is_active: boolean;
  fail_count: number;
  last_ok_at: string | null;
  last_item_at: string | null;
  last_error: string | null;
};

export type HiringRunRow = {
  id: string;
  run_type: string;
  status: "QUEUED" | "RUNNING" | "SUCCEEDED" | "CAP_REACHED" | "FAILED";
  platforms: string[];
  max_results: number;
  results_seen: number;
  signals_saved: number;
  signals_deduped: number;
  signals_ignored: number;
  estimated_cost_usd: number;
  warning: string;
  error: string | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
};

export type HiringScheduleInfo = {
  freeDailyAt: string;
  freeAutoEnabled: boolean;
  apifyEveryDays: number;
  due: boolean;
  lastRunAt: string | null;
  nextRunAt: string | null;
  hoursSinceLast: number | null;
  autoEnabled: boolean;
};

export const ROLE_FAMILY_LABELS: Record<string, string> = {
  c_suite_executive: "C-Suite & Deputy",
  cyber_resilience: "Cyber Resilience",
  business_resilience: "Business Resilience",
  technology_resilience: "Technology Resilience",
  it_resilience: "IT Resilience",
  enterprise_resilience: "Enterprise Resilience",
  business_continuity: "Business Continuity",
  it_service_continuity: "IT Service Continuity",
  enterprise_risk_management: "Enterprise Risk Mgmt",
  technology_risk: "Technology Risk",
  it_risk: "IT Risk",
  cyber_risk: "Cyber Risk",
};

export const SENIORITY_LABELS: Record<string, string> = {
  c_suite: "C-Suite / Deputy",
  vp_head: "VP / Head / EVP / SVP",
  director_gm: "Director / GM",
  manager_lead: "Manager / Lead",
  architect_specialist: "Architect / Engineer / Specialist",
};

export const PLATFORM_LABELS: Record<string, string> = {
  linkedin: "LinkedIn Jobs",
  linkedin_post: "LinkedIn Post",
  indeed: "Indeed",
  glassdoor: "Glassdoor",
  naukri: "Naukri",
  ziprecruiter: "ZipRecruiter",
  bayt: "Bayt",
  greenhouse: "Greenhouse",
  lever: "Lever",
  ashby: "Ashby",
  smartrecruiters: "SmartRecruiters",
  workable: "Workable",
  workday: "Workday",
  career_site: "Career Page",
  usajobs: "USAJOBS",
  arbeitnow: "Arbeitnow",
  remotive: "Remotive",
  jobicy: "Jobicy",
  hacker_news: "Hacker News",
  google_news: "Google News",
  x_twitter: "X / Twitter",
  wellfound: "Wellfound",
  web_search: "Web / ATS",
};

export const SIGNAL_KIND_LABELS: Record<HiringSignalKind, string> = {
  job_listing: "Job Listing",
  linkedin_hiring_post: "LinkedIn Post",
  x_hiring_post: "X Hiring Post",
  career_page_job: "Career Site / ATS",
  exec_hire_news: "Exec Hire News",
};
