export type BlogSource = {
  id: string;
  created_by_oid: string;
  name: string;
  website_url: string;
  feed_url: string | null;
  feed_type: "rss" | "atom" | "sitemap" | "html_crawl";
  category: "competitor" | "industry_analyst" | "threat_intel" | "ciso_media";
  favicon_url: string | null;
  is_active: boolean;
  scrape_cadence_hours: number;
  store_full_text: boolean;
  access_policy: "public_fair_use" | "synopsis_only" | "licensed";
  last_synced_at: string | null;
  last_status: "pending" | "success" | "failed";
  last_error: string | null;
  article_count: number;
  created_at: string;
  updated_at: string;
};

export type BlogArticle = {
  id: string;
  source_id: string;
  title: string;
  canonical_url: string;
  domain: string;
  author: string;
  published_at: string;
  summary: string | null;
  content_markdown: string;
  reading_time_minutes: number;
  lead_image_url: string | null;
  tags: string[];
  is_saved?: boolean;
  is_saved_by_me?: boolean;
  save_visibility?: "team" | "private";
  follow_up_at?: string | null;
  saved_by_name?: string | null;
  saved_notes?: string;
  saved_tags?: string[];
  created_at: string;
};

export type BlogSavedArticle = {
  id: string;
  owner_oid: string;
  article_id: string;
  notes: string;
  tags: string[];
  saved_at: string;
  article: BlogArticle;
};

export type BlogOutlineSection = {
  h2: string;
  h3s?: string[];
  purpose: string;
  key_points: string[];
};

export type BlogDraft = {
  id: string;
  run_id: string;
  author_oid: string;
  version: number;
  payload_hash: string;
  title: string;
  slug: string;
  target_persona: string;
  primary_keyword: string | null;
  outline: BlogOutlineSection[];
  markdown_content: string;
  meta_description: string | null;
  evidence_score: number;
  grounded_evidence: Array<{
    claim: string;
    source: string;
    url?: string;
    verification: "VERIFIED_INTERNAL" | "VERIFIED_EXTERNAL";
  }>;
  reference_article_ids: string[];
  internal_overlap_check: {
    passed: boolean;
    overlap_score: number;
    competing_posts?: Array<{ title: string; similarity: number }>;
  } | null;
  audit_feedback: string | null;
  status: "pending_approval" | "approved" | "rejected" | "superseded";
  approver_oid: string | null;
  approved_at: string | null;
  cms_destination?: string;
  created_at: string;
  updated_at: string;
};

export type WTRNewsletter = {
  id: string;
  run_id: string;
  author_oid: string;
  version: number;
  payload_hash: string;
  edition_title: string;
  issue_number: number;
  subject_lines: string[];
  preview_text: string;
  executive_takeaway: string;
  podcast_insight: string;
  core_deep_dive: string;
  market_signals: Array<{
    headline: string;
    source_domain: string;
    source_url: string;
    why_it_matters: string;
  }>;
  reader_qa: {
    question: string;
    asked_by: string;
    response: string;
  } | null;
  actionable_checklist: string[];
  full_markdown: string;
  rendered_html: string;
  based_on_blog_id: string | null;
  reference_article_ids: string[];
  status: "pending_approval" | "approved" | "rejected";
  approver_oid: string | null;
  approved_at: string | null;
  esp_destination?: string;
  created_at: string;
  updated_at: string;
};
