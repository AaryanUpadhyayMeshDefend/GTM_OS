export type RfpCountry = "US" | "IN" | "ID";

export type VerificationTier =
  | "PRIMARY_VERIFIED"
  | "BUYER_ATTRIBUTED"
  | "AGGREGATOR_ONLY";

export type FitRoute =
  | "DIRECT_BID"
  | "MSP_PARTNER_COSELL"
  | "RESELLER_ADJACENCY"
  | "ARCHIVED_NO_FIT";

export type PortalStatus =
  | "open"
  | "deadline_passed"
  | "unverified_timeout"
  | "cancelled"
  | "unknown";

export type NoticeStage = "ACTIVE_TENDER" | "RFI" | "PLAN_RUP";

export type VerifiedRfpContact = {
  kind: "verified_rfp_contact";
  name: string;
  role: string;
  email?: string;
  phone?: string;
  source_url: string;
  portal_verified: boolean;
  notes: string;
};

export type CorporateDirectoryContact = {
  kind: "corporate_directory_only";
  name: string;
  role: string;
  email?: string;
  phone?: string;
  source_url: string;
  do_not_bypass_procurement: true;
  notes: string;
};

export type UnverifiedRoleTargetContact = {
  kind: "unverified_role_target";
  role: string;
  department: string;
  name?: string;
  notes: string;
};

export type RfpContactEntry =
  | VerifiedRfpContact
  | CorporateDirectoryContact
  | UnverifiedRoleTargetContact;

export type RfpCitationSpan = {
  source_url: string;
  source_label: string;
  page_or_section: string;
  quote: string;
  captured_at?: string;
  field?: string;
  page?: string | number;
};

export type RfpFieldCitation = {
  field?: string;
  source_url?: string;
  source_label?: string;
  page_or_section?: string;
  page?: string | number;
  quote: string;
  captured_at?: string;
};

export type ClauseFitStatus =
  | "direct_fit"
  | "partial_cosell"
  | "adjacent_discovery"
  | "out_of_scope"
  | "unassessed";

export type ClauseConfidence = "high" | "medium" | "low";

export type RfpRequirementClause = {
  clause_id: string;
  category: string;
  requirement: string;
  mandatory: boolean;
  raw_language: string;
  citations: RfpCitationSpan[];
  section_ref?: string;
  doc_name?: string;
  page_number?: number | null;
  fit_status?: ClauseFitStatus;
  matched_capabilities?: string[];
  how_meshdefend_fits?: string;
  gap_or_boundary?: string;
  confidence?: ClauseConfidence;
  quote_verified?: boolean;
};

export type RfpDeepAnalysisStatus =
  | "not_started"
  | "queued"
  | "running"
  | "completed"
  | "ocr_needed"
  | "blocked"
  | "failed";

export type RfpDeepAnalysisSummary = {
  docs_read?: number;
  docs_total?: number;
  pages_read?: number;
  sections_parsed?: number;
  total_clauses?: number;
  direct_fit_count?: number;
  partial_cosell_count?: number;
  adjacent_count?: number;
  out_of_scope_count?: number;
  blockers_count?: number;
  ocr_needed_docs?: number;
  blocked_docs?: number;
  capabilities_version?: string;
  doc_sha256_bundle?: string;
  corrigendum_diff_notes?: string[];
  score_breakdown?: Record<string, unknown>;
  error?: string;
  analyzed_at?: string;
};

export type RfpDocumentRecord = {
  id: string;
  opportunity_id: string;
  source_url: string;
  filename: string;
  doc_role: "notice" | "sow_pws" | "corrigendum" | "boq" | "uploaded" | "solicitation";
  mime_type: string;
  doc_sha256: string;
  page_count: number;
  ocr_needed: boolean;
  fetch_status: "fetched" | "pending" | "skipped_auth" | "blocked_captcha" | "ocr_needed" | "unsupported" | "failed";
  fetch_error: string;
  analyzed_at: string | null;
  created_at?: string;
  updated_at?: string;
};

export type RfpDeadlineHistoryEntry = {
  recorded_at: string;
  bid_deadline_utc: string | null;
  bid_deadline_display: string;
  bid_deadline_tz: string;
  is_verified: boolean;
  source_url: string;
  reason: string;
};

export type RfpSubmissionChannelMethod =
  | "electronic_portal"
  | "email"
  | "sealed_physical"
  | "hybrid"
  | "partner_registered"
  | "unknown";

export type RfpSubmissionChannel = {
  portal_name: string;
  portal_url: string;
  method: RfpSubmissionChannelMethod;
  registration_required: boolean;
  local_entity_required: boolean;
  notes: string;
};

export type RfpOpportunity = {
  id: string;
  buyer_org: string;
  country: RfpCountry;
  opportunity_title: string;
  original_title: string;
  stable_notice_id: string;
  normalized_notice_key: string;
  is_internal_key: boolean;
  issue_date_text: string;
  issue_date_utc: string | null;
  first_seen_at: string;
  is_late_discovery: boolean;
  bid_deadline_utc: string | null;
  bid_deadline_display: string;
  bid_deadline_tz: string;
  deadline_is_verified: boolean;
  deadline_history: RfpDeadlineHistoryEntry[];
  budget_emd_text: string;
  budget_verified: boolean;
  verified_status_summary: string;
  last_checked_at: string | null;
  portal_status: PortalStatus;
  notice_stage: NoticeStage;
  official_source_url: string;
  canonical_url_hash: string;
  aggregator_url: string;
  verification_tier: VerificationTier;
  verification_flag_notes: string;
  requirements_verified: string;
  buyer_need_summary?: string;
  fit_summary_plain?: string;
  matched_capabilities?: string[];
  requirement_clauses_json: RfpRequirementClause[];
  raw_language: string;
  stated_tech_incumbent: string;
  tech_tags: string[];
  incumbent_name: string;
  estate_summary: string;
  buyer_team: string;
  contacts_json: RfpContactEntry[];
  contacts_display: string;
  meshdefend_fit_analysis: string;
  fit_route: FitRoute;
  fit_score: number;
  technical_eligibility_risks: string;
  eligibility_flags: string[];
  outreach_rationale: string;
  procurement_route: string;
  submission_channel_json: RfpSubmissionChannel;
  duplicate_candidate_of: string | null;
  is_bookmarked: boolean;
  archived_at: string | null;
  campaign_collection_id: string | null;
  version: number;
  notes: string;
  raw_import_row?: Record<string, unknown> | null;
  deep_analysis_status?: RfpDeepAnalysisStatus;
  deep_analysis_summary_json?: RfpDeepAnalysisSummary | null;
  deep_analysis_at?: string | null;
  attachment_urls?: string[];
  created_at?: string;
  updated_at?: string;
};

export type RfpSource = {
  id: string;
  opportunity_id: string;
  registry_source_id: string | null;
  source_name: string;
  source_kind: string;
  source_url: string;
  canonical_url: string;
  url_hash: string;
  verification_tier: VerificationTier;
  http_status: number | null;
  raw_excerpt: string;
  field_citations_json?: RfpFieldCitation[] | Record<string, RfpFieldCitation[]> | null;
  raw_meta?: Record<string, unknown>;
  fetched_at: string;
  created_at?: string;
};

export type RfpRegistrySource = {
  id: string;
  name: string;
  source_type: string;
  record_kind: NoticeStage;
  country: RfpCountry | "GLOBAL";
  url: string;
  portal_domain: string;
  tier: number;
  lang: string;
  seed_version: number;
  user_overridden: boolean;
  is_active: boolean;
  is_custom: boolean;
  fail_count: number;
  consecutive_zero_runs: number;
  last_ok_at: string | null;
  last_item_at: string | null;
  last_error: string | null;
  config_json?: Record<string, unknown>;
  created_at?: string;
  updated_at?: string;
};

export type RfpPipelineRun = {
  id: string;
  run_type: string;
  status: "running" | "completed" | "partial" | "failed";
  country_filter: string | null;
  triggered_by_oid: string | null;
  started_at: string;
  completed_at: string | null;
  sources_checked: number;
  items_fetched: number;
  items_inserted: number;
  items_updated: number;
  items_deduped: number;
  items_flagged_late: number;
  errors: Array<{ source?: string; stage?: string; error?: string } | string>;
  summary_json?: Record<string, unknown>;
};

export type RfpBriefChecklistItem =
  | string
  | {
      item?: string;
      label?: string;
      title?: string;
      met?: boolean;
      status?: string;
      note?: string;
    };

export type RfpOutreachBrief = {
  id: string;
  opportunity_id: string;
  brief_type: string;
  target_route: FitRoute;
  title: string;
  executive_summary: string;
  draft_body: string;
  eligibility_checklist: RfpBriefChecklistItem[];
  citations_json: RfpCitationSpan[];
  status: "draft" | "reviewed" | "approved" | "archived";
  created_by_oid: string | null;
  approved_by_oid: string | null;
  approved_at: string | null;
  model_used: string;
  created_at: string;
  updated_at: string;
};

export type RfpKpis = {
  activeOpen: number;
  closingSoon7d: number;
  lateDiscoveryClosingSoon: number;
  primaryVerified: number;
  partnerAndHighFit: number;
};

export type RfpListResponse = {
  opportunities: RfpOpportunity[];
  totalCount: number;
  kpis: RfpKpis;
};

export type RfpDetailResponse = {
  opportunity: RfpOpportunity;
  sources: RfpSource[];
  runs: RfpPipelineRun[];
  briefs: RfpOutreachBrief[];
  documents?: RfpDocumentRecord[];
};

export type RfpAnalyzeProposalResponse = {
  ok: boolean;
  reusedCache: boolean;
  status: RfpDeepAnalysisStatus;
  summary: RfpDeepAnalysisSummary;
  opportunity: RfpOpportunity;
  documents: RfpDocumentRecord[];
  warnings?: string[];
};

export type RfpTrackUrlResponse = {
  opportunity: RfpOpportunity;
};

export type RfpUploadUrlResponse = {
  mode: "supabase" | "local";
  storageKey: string;
  signedUrl: string;
  token: string;
  maxBytes: number;
};

export type RfpUploadPdfResponse = {
  ok: boolean;
  opportunity: RfpOpportunity;
  ocrNeeded: boolean;
};

export type RfpReverifyResponse = {
  ok: boolean;
  opportunity: RfpOpportunity;
  deadlineChanged: boolean;
};

export type RfpImportXlsxResponse = {
  ok: boolean;
  importedCount: number;
  updatedCount: number;
  opportunities: RfpOpportunity[];
};

export type RfpDraftBriefResponse = {
  ok: boolean;
  brief: RfpOutreachBrief;
  collectionId?: string | null;
};

export type RfpSourcesResponse = {
  sources: RfpRegistrySource[];
  runs?: RfpPipelineRun[];
};

export type RfpHarvestResponse = {
  ok?: boolean;
  run?: RfpPipelineRun;
  insertedCount?: number;
  updatedCount?: number;
  message?: string;
};

export type RfpReReadJobState = {
  running: boolean;
  startedAt: string | null;
  finishedAt: string | null;
  scope: "all_open" | "incomplete";
  country: "ALL" | "US" | "IN" | "ID";
  total: number;
  processed: number;
  succeeded: number;
  failed: number;
  currentTitle: string | null;
  lastError: string | null;
};

export type RfpReReadJobResponse = {
  ok?: boolean;
  started?: boolean;
  alreadyRunning?: boolean;
  job: RfpReReadJobState;
};

export type RfpTeamComment = {
  id: string;
  authorName: string;
  authorDepartment?: string;
  body: string;
  createdAt: string;
  isMine?: boolean;
};

export type RfpFiltersState = {
  country: "ALL" | RfpCountry;
  stage: NoticeStage | "all";
  tier: "all" | VerificationTier;
  route: "all" | FitRoute;
  tech: string;
  q: string;
  hideExpired: boolean;
  hideNoFit: boolean;
  bookmarked: boolean;
};

export const RFP_COUNTRY_LABELS: Record<RfpCountry, string> = {
  US: "United States",
  IN: "India",
  ID: "Indonesia",
};

export const RFP_STAGE_LABELS: Record<NoticeStage, string> = {
  ACTIVE_TENDER: "ACTIVE",
  RFI: "RFI",
  PLAN_RUP: "PLAN RUP",
};

export const RFP_TIER_LABELS: Record<VerificationTier, string> = {
  PRIMARY_VERIFIED: "Primary Verified",
  BUYER_ATTRIBUTED: "Buyer Attributed",
  AGGREGATOR_ONLY: "Aggregator Only",
};

export const RFP_ROUTE_LABELS: Record<FitRoute, string> = {
  DIRECT_BID: "Direct Bid",
  MSP_PARTNER_COSELL: "MSP Partner Co-Sell",
  RESELLER_ADJACENCY: "Reseller Adjacency",
  ARCHIVED_NO_FIT: "Archived No Fit",
};

export const RFP_PORTAL_STATUS_LABELS: Record<PortalStatus, string> = {
  open: "Open",
  deadline_passed: "Deadline Passed",
  unverified_timeout: "Unverified / Timeout",
  cancelled: "Cancelled",
  unknown: "Unknown",
};

export const RFP_SUBMISSION_METHOD_LABELS: Record<RfpSubmissionChannelMethod, string> = {
  electronic_portal: "Electronic Portal",
  email: "Email Submission",
  sealed_physical: "Sealed Physical Bid",
  hybrid: "Hybrid (Portal + Physical)",
  partner_registered: "Partner-Registered Portal",
  unknown: "Unspecified Channel",
};
