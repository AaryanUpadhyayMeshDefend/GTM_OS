export type VerificationStatus =
  | "CONFIRMED"
  | "REPORTED"
  | "CLAIMED"
  | "SUSPECTED"
  | "CONTESTED"
  | "UNKNOWN";

export type RelevanceLevel = "HIGH" | "POTENTIAL" | "NONE" | "UNKNOWN";

export type IcpFitLevel = "STRONG" | "MODERATE" | "POOR" | "UNKNOWN";

export type BusinessImpactStatus = "CONFIRMED" | "POSSIBLE" | "EXPLICITLY_NONE" | "UNKNOWN";

export type RecoveryStatusEnum =
  | "ACTIVE_DISRUPTION"
  | "RECOVERING"
  | "PARTIALLY_RESTORED"
  | "RESTORED"
  | "NO_DISRUPTION_CONFIRMED"
  | "UNKNOWN";

export type RecommendedNextAction =
  | "UNCLASSIFIED"
  | "INVESTIGATE"
  | "MONITOR"
  | "DEFER"
  | "OUTREACH_READY"
  | "ARCHIVE";

export type CommercialPriority = "P1" | "P2" | "P3" | "EXCLUDED" | "UNRATED";

export type EngagementStatus =
  | "UNCLAIMED"
  | "CLAIMED"
  | "DRAFT_PENDING_REVIEW"
  | "APPROVED_FOR_OUTREACH"
  | "CONTACTED"
  | "RESPONDED"
  | "MEETING_BOOKED"
  | "NURTURE"
  | "CLOSED"
  | "DO_NOT_CONTACT";

export type CapabilityAvailability = "current" | "scoped" | "roadmap";

export interface CapabilityMatch {
  capability_id: string;
  label: string;
  availability: CapabilityAvailability;
  observed_consequence: string;
  evidence_ids: string[];
  assessment_use_case: string;
  prerequisites_limitations: string;
  support_status: "supported" | "hypothetical";
}

export interface GateCheckResult {
  gate: string;
  label: string;
  passed: boolean;
  code: string;
  reason: string;
}

export interface CapabilityDefinition {
  id: string;
  label: string;
  availability: CapabilityAvailability;
  description: string;
  addressable_signals: string[];
  boundaries: string;
  supported_integrations: string[];
  prerequisites: string;
  active: boolean;
  registry_version: number;
}

export interface WorkspaceConfig {
  id: string;
  priority_regions: string[];
  preferred_employee_min: number;
  priority_sectors: string[];
  cooling_off_days: number;
  freshness_horizon_days: number;
  followup_daily_days: number;
  followup_3d_until_days: number;
  followup_weekly_until_days: number;
  enable_sales_queue_default: boolean;
  disable_auto_outreach_readiness: boolean;
  approved_outreach_sequence: Array<{ day: number; channel: string; label: string }>;
  config_version: number;
}

export interface IncidentSourceLink {
  id: string;
  incident_id: string;
  source_name: string;
  title: string;
  canonical_url: string;
  published_at_utc: string;
  attribution_label: string | null;
}

export interface CompanyRecord {
  id: string;
  legal_name: string;
  display_name: string;
  verified_domain: string | null;
  industry: string;
  hq_country: string;
  employee_band: string | null;
  icp_fit: IcpFitLevel;
  icp_reasons: string[];
  icp_exception_approved: boolean;
  crm_status: "clear" | "existing_owner" | "active_deal" | "partner_managed" | "unknown";
  crm_owner_name: string | null;
  suppression_status: "none" | "opt_out" | "legal_block" | "crm_block" | "manual_dnc";
  suppression_reason: string | null;
  warm_intro_route: string | null;
  partner_route: string | null;
}

export interface CyberIncident {
  id: string;
  group_key: string;
  victim: string;
  victim_normalized: string;
  title: string;
  kind: "incident" | "vulnerability" | "threat_report" | "advisory";
  attack_type: string;
  incident_type_v2?: string | null;
  routing_category?: string;
  country: string;
  sector: string;
  severity: "low" | "medium" | "high" | "critical";
  incident_date: string | null;
  event_date_start?: string | null;
  reported_date: string;
  first_seen_at: string;
  last_seen_at: string;
  first_disclosure_at?: string | null;
  last_material_update_at?: string | null;
  stabilized_at?: string | null;
  summary: string;
  factual_summary_short?: string | null;
  confidence: number;
  source_count: number;
  independent_source_count?: number;
  article_count?: number;
  triage_status: string;
  notes: string | null;
  event_type: "NEW" | "UPDATE";
  first_public_disclosure: string | null;
  material_update_date: string | null;
  verified_attack_facts: string;
  extra_info?: string;
  updates_detail: string;
  disruption_downtime: string;
  recovery_status: string;
  not_confirmed: string;
  official_source_url: string | null;
  additional_source_urls: string;
  resoc_operational_fit: string;
  buyer_role_suggested: string;
  people_to_contact: string;
  outreach_sensitivity: "HIGH" | "MODERATE" | "LOW";
  outreach_sensitivity_v2?: "HIGH" | "MODERATE" | "LOW" | null;
  outreach_sensitivity_reason: string;
  next_action: string;
  is_material: boolean;
  deep_brief_status: "none" | "ready" | "failed";
  version?: number;
  is_saved?: boolean;
  team_saved?: boolean;
  follow_up_at?: string | null;
  sources: IncidentSourceLink[];
  // V2 Sales Queue fields
  company_id?: string | null;
  company?: CompanyRecord | null;
  entity_resolution_status?: "resolved" | "unresolved" | "ambiguous";
  verification_status?: VerificationStatus;
  business_impact_status?: BusinessImpactStatus;
  business_impact_short?: string | null;
  affected_services?: string[];
  affected_systems?: string[];
  downtime_minutes?: number | null;
  downtime_text?: string | null;
  recovery_status_enum?: RecoveryStatusEnum;
  recovery_as_of?: string | null;
  evidence_confidence?: "HIGH" | "MEDIUM" | "LOW";
  current_relevance?: RelevanceLevel;
  strategic_relevance?: RelevanceLevel;
  icp_fit?: IcpFitLevel;
  commercial_priority?: CommercialPriority;
  recommended_next_action?: RecommendedNextAction;
  engagement_status?: EngagementStatus;
  why_meshdefend?: string | null;
  action_blocker_reasons?: string[];
  missing_gates?: string[];
  research_checklist?: string[];
  approved_outreach_angle?: string | null;
  unknowns_json?: string[];
  review_reasons_json?: string[];
  capability_matches?: CapabilityMatch[];
  roadmap_matches?: CapabilityMatch[];
  outreach_route?: string;
  other_company_incidents_count?: number;
  unread_updates_count?: number;
  material_update_version?: number;
  material_update_count?: number;
  manual_archived?: boolean;
  manual_archive_reason?: string | null;
  backfill_status?: string;
  active_claim?: {
    claimed_by_oid: string;
    claimed_by_name: string;
    claim_status: string;
    cooldown_until: string;
    active: boolean;
    is_mine: boolean;
  } | null;
  outreach_workflow?: any | null;
  followup_job?: any | null;
  evidence_preview?: any[];
}

export interface IncidentTelemetry {
  total24h: number;
  totalWindow: number;
  criticalHigh: number;
  indiaCount: number;
  usaCount: number;
  deepBriefsReady: number;
  savedCount: number;
  sourcesActive: number;
  sourcesHealthy: number;
  activeAlerts: number;
  outreachReadyDistinctAccounts?: number;
  outreachReadyIncidents?: number;
  researchNeededCount?: number;
  monitoringCount?: number;
  deferredCount?: number;
  unclassifiedCount?: number;
  materialUpdates24h?: number;
  qualifiedCount?: number;
  unreadMaterialUpdatesTotal?: number;
}

export type ActiveSubTab = "incidents" | "saved" | "vulns" | "reports" | "sources";
export type QueueView =
  | "qualified"
  | "outreach_ready"
  | "research"
  | "monitor_deferred"
  | "recent_updates"
  | "all"
  | "archived";

export const ACTION_META: Record<
  RecommendedNextAction,
  { label: string; style: string }
> = {
  OUTREACH_READY: {
    label: "Outreach ready",
    style: "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/12 dark:text-emerald-300",
  },
  INVESTIGATE: {
    label: "Research needed",
    style: "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/12 dark:text-amber-300",
  },
  MONITOR: {
    label: "Monitor",
    style: "border-sky-300 bg-sky-50 text-sky-900 dark:border-sky-500/30 dark:bg-sky-500/12 dark:text-sky-300",
  },
  DEFER: {
    label: "Defer",
    style: "border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-500/30 dark:bg-rose-500/12 dark:text-rose-300",
  },
  ARCHIVE: {
    label: "Not relevant",
    style: "border-slate-300 bg-slate-100 text-slate-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
  },
  UNCLASSIFIED: {
    label: "Processing",
    style: "border-violet-300 bg-violet-50 text-violet-900 dark:border-violet-500/30 dark:bg-violet-500/12 dark:text-violet-300",
  },
};

export const RELEVANCE_META: Record<
  RelevanceLevel,
  { label: string; style: string }
> = {
  HIGH: {
    label: "High fit",
    style: "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/12 dark:text-emerald-300",
  },
  POTENTIAL: {
    label: "Potential fit",
    style: "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/12 dark:text-amber-300",
  },
  NONE: {
    label: "No fit",
    style: "border-slate-200 bg-slate-100 text-slate-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
  },
  UNKNOWN: {
    label: "Unknown fit",
    style: "border-slate-200 bg-white text-slate-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300",
  },
};

export const RECOVERY_META: Record<
  RecoveryStatusEnum,
  { label: string; style: string }
> = {
  ACTIVE_DISRUPTION: {
    label: "Active disruption",
    style: "border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-500/30 dark:bg-rose-500/12 dark:text-rose-300",
  },
  RECOVERING: {
    label: "Recovering",
    style: "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/12 dark:text-amber-300",
  },
  PARTIALLY_RESTORED: {
    label: "Partial restore",
    style: "border-yellow-300 bg-yellow-50 text-yellow-900 dark:border-amber-500/30 dark:bg-amber-500/12 dark:text-amber-300",
  },
  RESTORED: {
    label: "Restored",
    style: "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/12 dark:text-emerald-300",
  },
  NO_DISRUPTION_CONFIRMED: {
    label: "No disruption",
    style: "border-slate-300 bg-slate-50 text-slate-800 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300",
  },
  UNKNOWN: {
    label: "Unknown",
    style: "border-slate-200 bg-white text-slate-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300",
  },
};

export const VERIFICATION_META: Record<
  VerificationStatus,
  { label: string; style: string }
> = {
  CONFIRMED: {
    label: "Confirmed",
    style: "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/12 dark:text-emerald-300",
  },
  REPORTED: {
    label: "Reported",
    style: "border-sky-300 bg-sky-50 text-sky-900 dark:border-sky-500/30 dark:bg-sky-500/12 dark:text-sky-300",
  },
  CLAIMED: {
    label: "Attacker claim",
    style: "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/12 dark:text-amber-300",
  },
  SUSPECTED: {
    label: "Suspected",
    style: "border-slate-300 bg-slate-100 text-slate-800 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
  },
  CONTESTED: {
    label: "Contested",
    style: "border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-500/30 dark:bg-rose-500/12 dark:text-rose-300",
  },
  UNKNOWN: {
    label: "Unverified",
    style: "border-slate-200 bg-white text-slate-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300",
  },
};

export function formatRelativeTime(iso?: string | null): string {
  if (!iso) return "—";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  const diffSec = Math.floor((Date.now() - ms) / 1000);
  if (diffSec < 60) return "just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 48) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 60) return `${days}d ago`;
  return new Date(ms).toLocaleDateString();
}

export function formatTimestampLocal(iso?: string | null): string {
  if (!iso) return "Unknown";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  return `${new Date(ms).toLocaleString()} (${new Date(ms).toISOString().slice(0, 16).replace("T", " ")} UTC)`;
}
