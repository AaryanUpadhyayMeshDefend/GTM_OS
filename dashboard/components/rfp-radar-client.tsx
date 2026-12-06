"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Archive,
  Bookmark,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileText,
  FileUp,
  Globe,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  CompactOutreachClaimButton,
  OutreachLockBadge,
  useOutreachLocksMap,
} from "@/components/outreach-lock-badge";
import {
  PET_SPOTLIGHT_RING_CLASS,
  usePetUrlSync,
  useRegisterPetEntity,
  useWorkspacePetOptional,
} from "@/components/workspace-pet-context";
import { triggerNotificationRefresh } from "@/components/notification-bell";
import {
  RFP_COUNTRY_LABELS,
  RFP_ROUTE_LABELS,
  RFP_SUBMISSION_METHOD_LABELS,
  type ClauseFitStatus,
  type RfpAnalyzeProposalResponse,
  type RfpCitationSpan,
  type RfpCountry,
  type RfpDetailResponse,
  type RfpDocumentRecord,
  type RfpDraftBriefResponse,
  type RfpHarvestResponse,
  type RfpImportXlsxResponse,
  type RfpKpis,
  type RfpListResponse,
  type RfpOpportunity,
  type RfpReReadJobResponse,
  type RfpReReadJobState,
  type RfpRegistrySource,
  type RfpRequirementClause,
  type RfpTrackUrlResponse,
  type RfpUploadPdfResponse,
  type VerifiedRfpContact,
} from "@/lib/rfp-types";

interface RfpRadarClientProps {
  canEdit: boolean;
  canDelete: boolean;
  isPreview: boolean;
}

type RfpSubTab = "opportunities" | "saved" | "sources";
type RfpQueueView = "all_open" | "good_fits" | "direct_bid" | "msp_partner" | "all";
type InspectorTab = "overview" | "fit" | "brief";
type DeadlineFilter = "ALL" | "3D" | "7D" | "14D" | "30D" | "NO_DEADLINE" | "EXPIRED";

type FiltersState = {
  country: "ALL" | RfpCountry;
  route:
    | "ALL"
    | "DIRECT_BID"
    | "MSP_PARTNER_COSELL"
    | "RESELLER_ADJACENCY"
    | "ARCHIVED_NO_FIT";
  deadline: DeadlineFilter;
  q: string;
  openOnly: boolean;
  goodFitsOnly: boolean;
  strongFitOnly: boolean;
};

interface TeamComment {
  id: string;
  authorName: string;
  body: string;
  createdAt: string;
}

const DEFAULT_FILTERS: FiltersState = {
  country: "ALL",
  route: "ALL",
  deadline: "ALL",
  q: "",
  openOnly: true,
  goodFitsOnly: false,
  strongFitOnly: false,
};

const PAGE_LIMIT = 100;

function formatUtcDate(iso?: string | null): string {
  if (!iso) return "—";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(ms);
}

function computeDeadlineBadge(
  opp: RfpOpportunity,
  nowMs: number,
): { label: string; tone: "expired" | "urgent" | "warning" | "open" | "neutral" } {
  if (!opp.bid_deadline_utc) {
    if (opp.portal_status === "deadline_passed" || opp.portal_status === "cancelled") {
      return { label: "Closed", tone: "expired" };
    }
    return { label: "Open", tone: "open" };
  }
  const deadlineMs = Date.parse(opp.bid_deadline_utc);
  if (!Number.isFinite(deadlineMs)) {
    return { label: opp.bid_deadline_display || "Scheduled", tone: "neutral" };
  }
  if (nowMs <= 0) {
    return {
      label: formatUtcDate(opp.bid_deadline_utc),
      tone: opp.portal_status === "deadline_passed" ? "expired" : "neutral",
    };
  }
  const diffMs = deadlineMs - nowMs;
  if (diffMs <= 0 || opp.portal_status === "deadline_passed" || opp.portal_status === "cancelled") {
    return { label: "Closed", tone: "expired" };
  }
  const days = Math.floor(diffMs / 86_400_000);
  const hours = Math.max(1, Math.floor(diffMs / 3_600_000));
  if (days <= 2) {
    return { label: hours < 24 ? `${hours}h left` : `${days}d left`, tone: "urgent" };
  }
  if (days <= 7) {
    return { label: `${days}d left`, tone: "warning" };
  }
  return { label: `${days}d left`, tone: "open" };
}

function safeExternalUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== "string") return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function friendlySourceTrust(tier: string): string {
  if (tier === "PRIMARY_VERIFIED") return "Official Portal";
  if (tier === "BUYER_ATTRIBUTED") return "Buyer Site";
  return "Tender Aggregator";
}

function friendlyPortalStatus(opp: RfpOpportunity, nowMs: number): { label: string; isOpen: boolean } {
  const deadline = computeDeadlineBadge(opp, nowMs);
  if (opp.portal_status === "cancelled") return { label: "Cancelled", isOpen: false };
  if (deadline.tone === "expired") return { label: "Closed", isOpen: false };
  return { label: "Open", isOpen: true };
}

function routeLabel(route: string): string {
  if (route === "DIRECT_BID") return "Direct Bid";
  if (route === "MSP_PARTNER_COSELL") return "MSP Partner";
  if (route === "RESELLER_ADJACENCY") return "Reseller";
  if (route === "ARCHIVED_NO_FIT") return "Low Fit";
  return (RFP_ROUTE_LABELS as Record<string, string>)[route] ?? route;
}

function fitStyle(opp: RfpOpportunity): { label: string; style: string } {
  if (opp.fit_route === "ARCHIVED_NO_FIT" || opp.fit_score < 45) {
    return { label: `${opp.fit_score} · Low`, style: "border-slate-200 dark:border-zinc-800 bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-400" };
  }
  if (opp.fit_score >= 70) {
    return { label: `${opp.fit_score} · Strong`, style: "border-emerald-300 dark:border-emerald-500/35 bg-emerald-50 dark:bg-emerald-500/12 text-emerald-900 dark:text-emerald-200" };
  }
  return { label: `${opp.fit_score} · Potential`, style: "border-amber-300 dark:border-amber-500/35 bg-amber-50 dark:bg-amber-500/12 text-amber-900 dark:text-amber-200" };
}

function deadlineBadgeClass(tone: "expired" | "urgent" | "warning" | "open" | "neutral"): string {
  if (tone === "expired") return "border-rose-200 dark:border-rose-500/25 bg-rose-50 dark:bg-rose-500/12 text-rose-700 dark:text-rose-300";
  if (tone === "urgent") return "border-rose-300 dark:border-rose-500/35 bg-rose-50 dark:bg-rose-500/12 text-rose-800 dark:text-rose-300";
  if (tone === "warning") return "border-amber-300 dark:border-amber-500/35 bg-amber-50 dark:bg-amber-500/12 text-amber-900 dark:text-amber-200";
  if (tone === "open") return "border-emerald-200 dark:border-emerald-500/25 bg-emerald-50 dark:bg-emerald-500/12 text-emerald-800 dark:text-emerald-300";
  return "border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] text-slate-600 dark:text-zinc-400";
}

function formatEligibilityFlag(flag: string): string {
  return flag
    .replace(/_/g, " ")
    .toLowerCase()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function renderChecklistText(item: unknown): { text: string; met: boolean | null; note: string } {
  if (typeof item === "string") return { text: item, met: null, note: "" };
  if (item && typeof item === "object") {
    const rec = item as Record<string, unknown>;
    return {
      text: String(rec.criterion ?? rec.label ?? rec.item ?? rec.requirement ?? ""),
      met: typeof rec.met === "boolean" ? rec.met : null,
      note: rec.note ? String(rec.note) : "",
    };
  }
  return { text: String(item ?? ""), met: null, note: "" };
}

function cleanRfpFitText(raw?: string | null): string {
  if (!raw) return "";
  return raw
    .replace(/\s*Aligned with [^:]*:\s*---[\s\S]*$/i, "")
    .replace(/^\s*---[\s\S]*?---\s*/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanRfpScopeDisplay(raw?: string | null, title?: string, buyerOrg?: string): string {
  if (!raw) return "";
  // Preserve multi-line Deep Read clause bullet lists cleanly
  if (/^\s*•\s+\[/m.test(raw)) return raw.trim();
  let out = raw
    .replace(/\[Page\s+\d+\]\s*/gi, "")
    .replace(/\*THIS IS A SOURCES SOUGHT ONLY\.[^*]*\*/gi, "")
    .replace(/\|{2,}/g, " ")
    .replace(/\|[^|\n]{0,40}\|/g, " ");
  if (title) {
    const escapedTitle = title.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (escapedTitle) out = out.replace(new RegExp(`^\\s*${escapedTitle}\\s*`, "i"), "");
  }
  if (buyerOrg) {
    const escapedBuyer = buyerOrg.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (escapedBuyer) out = out.replace(new RegExp(`(?:Agency|Buyer)\\s*:\\s*${escapedBuyer}\\s*`, "gi"), "");
  }
  return out.replace(/\s+/g, " ").trim();
}

function getNoticeStageLabel(stage?: string): string {
  if (stage === "RFI") return "Early RFI / Sources Sought";
  if (stage === "PLAN_RUP") return "Planned Procurement";
  return "Active Solicitation";
}

function summarizeFitHook(opp: RfpOpportunity): string {
  const plain = cleanRfpFitText(opp.fit_summary_plain || opp.meshdefend_fit_analysis);
  if (plain) {
    return plain.replace(/^(?:Direct Bid|Partner Co-Sell|Reseller Adjacency|Low Fit|No Fit)\s*(?:\(\d+\/100\))?\s*[:\-—]\s*/i, "");
  }
  if (Array.isArray(opp.matched_capabilities) && opp.matched_capabilities.length > 0) {
    return opp.matched_capabilities.join(" · ");
  }
  return routeLabel(opp.fit_route);
}

function buildPageNumbers(current: number, total: number): Array<number | "ellipsis"> {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const pages: Array<number | "ellipsis"> = [1];
  if (current > 3) pages.push("ellipsis");
  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);
  for (let p = start; p <= end; p++) pages.push(p);
  if (current < total - 2) pages.push("ellipsis");
  pages.push(total);
  return pages;
}

function formatRfpMarkdown(opp: RfpOpportunity, detail: RfpDetailResponse | null): string {
  const lines: string[] = [];
  const primaryUrl = safeExternalUrl(opp.official_source_url) ?? safeExternalUrl(opp.aggregator_url);
  lines.push(`# RFP Dossier: ${opp.opportunity_title}`);
  lines.push("");
  lines.push(`- **Buyer Organization**: ${opp.buyer_org}`);
  lines.push(`- **Country / Portal Trust**: ${RFP_COUNTRY_LABELS[opp.country] ?? opp.country} · ${friendlySourceTrust(opp.verification_tier)}`);
  lines.push(`- **Notice ID**: \`${opp.stable_notice_id}\``);
  lines.push(`- **Deadline**: ${opp.bid_deadline_display || formatUtcDate(opp.bid_deadline_utc)}`);
  lines.push(`- **Estimated Value / EMD**: ${opp.budget_emd_text || "Not disclosed"}`);
  lines.push(`- **Fit Score / Route**: ${opp.fit_score}/100 · ${routeLabel(opp.fit_route)}`);
  if (primaryUrl) lines.push(`- **Source Notice**: ${primaryUrl}`);
  lines.push("");

  lines.push("## Scope & Requirements");
  lines.push(opp.requirements_verified || "See original notice link for full procurement scope.");
  lines.push("");

  if (opp.stated_tech_incumbent || (opp.tech_tags && opp.tech_tags.length > 0)) {
    lines.push("## Mentioned Systems & Tech");
    if (opp.stated_tech_incumbent) lines.push(opp.stated_tech_incumbent);
    if (opp.tech_tags?.length) lines.push(`- Tags: ${opp.tech_tags.join(", ")}`);
    lines.push("");
  }

  lines.push("## MeshDefend Fit & Route");
  lines.push(cleanRfpFitText(opp.meshdefend_fit_analysis) || "Automated fit analysis unavailable.");
  if (opp.outreach_rationale) lines.push(`\n- **Recommended Approach**: ${opp.outreach_rationale}`);
  if (opp.technical_eligibility_risks) lines.push(`- **Eligibility Risks**: ${opp.technical_eligibility_risks}`);
  lines.push("");

  const clauses = Array.isArray(opp.requirement_clauses_json) ? opp.requirement_clauses_json : [];
  if (clauses.length > 0) {
    lines.push(`## Proposal Clause-by-Clause Fit (${clauses.length} clauses)`);
    for (const c of clauses) {
      const ref = `${c.section_ref || c.clause_id}${c.page_number ? ` · p.${c.page_number}` : ""}`;
      const statusLbl =
        c.fit_status === "direct_fit"
          ? "Direct Fit"
          : c.fit_status === "partial_cosell"
            ? "Partial / Co-Sell"
            : c.fit_status === "adjacent_discovery"
              ? "Adjacent"
              : c.fit_status === "out_of_scope"
                ? "Out of Scope"
                : "Requirement";
      lines.push(`- **[${statusLbl} · ${ref}]** ${c.requirement}`);
      if (c.how_meshdefend_fits) lines.push(`  - MeshDefend Fit: ${c.how_meshdefend_fits}`);
      if (c.gap_or_boundary) lines.push(`  - Boundary / Gap: ${c.gap_or_boundary}`);
      if (c.citations?.[0]?.quote) lines.push(`  - Proposal Quote: "${c.citations[0].quote}"`);
    }
    lines.push("");
  }

  if (detail?.briefs?.length) {
    const b = detail.briefs[0];
    lines.push(`## Latest Outreach Brief: ${b.title}`);
    if (b.executive_summary) lines.push(b.executive_summary);
    if (b.draft_body) {
      lines.push("");
      lines.push(b.draft_body);
    }
    lines.push("");
  }

  return lines.join("\n").trim();
}

async function fileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { cache: "no-store", ...init });
  const text = await res.text();
  let json: Record<string, unknown> | null = null;
  if (text) {
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      json = null;
    }
  }
  if (!res.ok) {
    const message =
      (json &&
        (typeof json.error === "string"
          ? json.error
          : typeof json.message === "string"
            ? json.message
            : null)) ||
      `Request failed (${res.status})`;
    throw new Error(message);
  }
  return (json ?? {}) as T;
}

export function RfpRadarClient({ canEdit, canDelete, isPreview }: RfpRadarClientProps) {
  const locksMap = useOutreachLocksMap();
  const [subTab, setSubTab] = useState<RfpSubTab>("opportunities");
  const [queueView, setQueueView] = useState<RfpQueueView>("all_open");
  const [filters, setFilters] = useState<FiltersState>(DEFAULT_FILTERS);
  const [debouncedQ, setDebouncedQ] = useState("");
  const [offset, setOffset] = useState(0);

  const [opportunities, setOpportunities] = useState<RfpOpportunity[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [kpis, setKpis] = useState<RfpKpis>({
    activeOpen: 0,
    closingSoon7d: 0,
    lateDiscoveryClosingSoon: 0,
    primaryVerified: 0,
    partnerAndHighFit: 0,
  });
  const [loading, setLoading] = useState(true);
  const [filtering, setFiltering] = useState(false);
  const [refreshingFeed, setRefreshingFeed] = useState(false);
  const [nowMs, setNowMs] = useState<number>(0);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pinnedOpp, setPinnedOpp] = useState<RfpOpportunity | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("overview");
  const [detail, setDetail] = useState<RfpDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [sources, setSources] = useState<RfpRegistrySource[]>([]);
  const [sourcesLoading, setSourcesLoading] = useState(false);
  const [togglingSourceId, setTogglingSourceId] = useState<string | null>(null);

  const [comments, setComments] = useState<TeamComment[]>([]);
  const [commentDraft, setCommentDraft] = useState("");
  const [postingComment, setPostingComment] = useState(false);

  const [notice, setNotice] = useState<{ kind: "success" | "error" | "info"; text: string } | null>(
    null,
  );
  const [drawerActionMsg, setDrawerActionMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(
    null,
  );

  // Header & Modal controls
  const [syncing, setSyncing] = useState(false);
  const [rereadJob, setRereadJob] = useState<RfpReReadJobState | null>(null);
  const [startingReread, setStartingReread] = useState(false);
  const [importingXlsx, setImportingXlsx] = useState(false);
  const [trackModalOpen, setTrackModalOpen] = useState(false);
  const [trackUrl, setTrackUrl] = useState("");
  const [trackCountry, setTrackCountry] = useState<"" | RfpCountry>("");
  const [trackingUrl, setTrackingUrl] = useState(false);

  // Opportunity Actions
  const [bookmarkBusyId, setBookmarkBusyId] = useState<string | null>(null);
  const [archivingId, setArchivingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [savingMeta, setSavingMeta] = useState(false);
  const [editFitRoute, setEditFitRoute] = useState<string>("MSP_PARTNER_COSELL");
  const [editNotes, setEditNotes] = useState<string>("");
  const [draftingBriefId, setDraftingBriefId] = useState<string | null>(null);
  const [copiedBriefId, setCopiedBriefId] = useState<string | null>(null);
  const [copiedMd, setCopiedMd] = useState(false);
  const [analyzingProposalId, setAnalyzingProposalId] = useState<string | null>(null);
  const [uploadingProposalId, setUploadingProposalId] = useState<string | null>(null);
  const [downloadingDocKey, setDownloadingDocKey] = useState<string | null>(null);
  const [clauseFilter, setClauseFilter] = useState<"all" | Exclude<ClauseFitStatus, "unassessed">>("all");
  const [expandedQuotes, setExpandedQuotes] = useState<Record<string, boolean>>({});

  const hasLoadedOnceRef = useRef(false);
  const loadSeqRef = useRef(0);
  const xlsxInputRef = useRef<HTMLInputElement | null>(null);
  const proposalFileInputRef = useRef<HTMLInputElement | null>(null);
  const rowRefs = useRef<Map<string, HTMLButtonElement | null>>(new Map());
  const lastFocusedIdRef = useRef<string | null>(null);

  useEffect(() => {
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const petCtx = useWorkspacePetOptional();
  const activeDrawerOpp = useMemo(
    () => detail?.opportunity ?? pinnedOpp ?? opportunities.find((o) => o.id === selectedId) ?? null,
    [detail?.opportunity, pinnedOpp, opportunities, selectedId],
  );
  useRegisterPetEntity(
    drawerOpen && activeDrawerOpp
      ? {
          scope: "rfp",
          entityId: activeDrawerOpp.id,
          title: activeDrawerOpp.opportunity_title,
          subtitle: `${activeDrawerOpp.buyer_org} · ${activeDrawerOpp.stable_notice_id}`,
        }
      : null,
  );

  usePetUrlSync((params) => {
    const idParam = params.get("id");
    if (idParam) {
      setSelectedId(idParam);
      setDrawerOpen(true);
    }
    const qParam = params.get("q");
    const countryParam = params.get("country") as FiltersState["country"] | null;
    const routeParam = params.get("route") as FiltersState["route"] | null;
    const goodFitsParam = params.get("goodFitsOnly");
    const highlightParam = params.get("highlight");
    const tabParam = params.get("tab");
    if (tabParam === "saved" || tabParam === "opportunities") {
      setSubTab(tabParam);
    } else if (highlightParam && !tabParam) {
      setSubTab("opportunities");
    }
    if (qParam !== null || countryParam || routeParam || goodFitsParam !== null) {
      setOffset(0);
      setFilters((prev) => ({
        ...prev,
        ...(qParam !== null ? { q: qParam } : {}),
        ...(countryParam && ["ALL", "US", "IN", "ID"].includes(countryParam) ? { country: countryParam } : {}),
        ...(routeParam &&
        ["ALL", "DIRECT_BID", "MSP_PARTNER_COSELL", "RESELLER_ADJACENCY", "ARCHIVED_NO_FIT"].includes(routeParam)
          ? { route: routeParam }
          : {}),
        ...(goodFitsParam === "true" ? { goodFitsOnly: true } : goodFitsParam === "false" ? { goodFitsOnly: false } : {}),
      }));
    } else if (highlightParam) {
      setOffset(0);
      setFilters(DEFAULT_FILTERS);
      setDebouncedQ("");
    }
  });

  useEffect(() => {
    const handle = window.setTimeout(() => {
      setDebouncedQ(filters.q.trim());
      setOffset(0);
    }, 250);
    return () => window.clearTimeout(handle);
  }, [filters.q]);

  const buildFilterParams = useCallback(
    (includePaging: boolean, pageOffset = offset) => {
      const qs = new URLSearchParams();
      if (filters.country !== "ALL") qs.set("country", filters.country);
      qs.set("stage", "all");
      if (filters.route !== "ALL") qs.set("route", filters.route);
      if (filters.deadline !== "ALL") qs.set("deadline", filters.deadline);
      if (debouncedQ) qs.set("q", debouncedQ);
      if (filters.openOnly && filters.deadline !== "EXPIRED") qs.set("hideExpired", "true");
      if (filters.goodFitsOnly) qs.set("hideNoFit", "true");
      if (filters.strongFitOnly) qs.set("strongFit", "true");
      if (subTab === "saved") qs.set("bookmarked", "true");
      if (includePaging) {
        qs.set("limit", String(PAGE_LIMIT));
        qs.set("offset", String(pageOffset));
        if (pageOffset === 0 && typeof window !== "undefined") {
          const sp = new URLSearchParams(window.location.search);
          const pinIds = Array.from(
            new Set(
              [sp.get("id") || "", ...(sp.get("highlight") || "").split(",")]
                .map((s) => s.trim())
                .filter(Boolean),
            ),
          ).slice(0, 12);
          if (pinIds.length > 0) qs.set("pin_ids", pinIds.join(","));
        }
      }
      return qs;
    },
    [filters, debouncedQ, offset, subTab],
  );

  const loadOpportunities = useCallback(
    async (pageOffset = offset, opts?: { silent?: boolean }) => {
      const seq = ++loadSeqRef.current;
      if (!opts?.silent) {
        if (!hasLoadedOnceRef.current) setLoading(true);
        else setFiltering(true);
      }
      try {
        const qs = buildFilterParams(true, pageOffset);
        const data = await apiFetch<RfpListResponse>(`/api/rfps?${qs.toString()}`);
        if (seq !== loadSeqRef.current) return;
        setOpportunities(data.opportunities ?? []);
        setTotalCount(data.totalCount ?? 0);
        if (data.kpis) setKpis(data.kpis);
        hasLoadedOnceRef.current = true;
      } catch (err) {
        if (seq !== loadSeqRef.current) return;
        if (!opts?.silent) {
          setNotice({
            kind: "error",
            text: err instanceof Error ? err.message : "Could not load opportunities.",
          });
        }
      } finally {
        if (seq === loadSeqRef.current) {
          setLoading(false);
          setFiltering(false);
        }
      }
    },
    [buildFilterParams, offset],
  );

  const loadSources = useCallback(async (silent = false) => {
    if (!silent) setSourcesLoading(true);
    try {
      const data = await apiFetch<{ sources?: RfpRegistrySource[] }>("/api/rfps/sources");
      setSources(data.sources ?? []);
    } catch {
      // Fail quietly for background source count
    } finally {
      if (!silent) setSourcesLoading(false);
    }
  }, []);

  const loadDetail = useCallback(async (id: string, opts?: { silent?: boolean }) => {
    if (!opts?.silent) setDetailLoading(true);
    try {
      const data = await apiFetch<RfpDetailResponse>(`/api/rfps/${encodeURIComponent(id)}`);
      setDetail(data);
      if (data.opportunity) {
        setPinnedOpp((prev) => (prev?.id === data.opportunity.id ? { ...prev, ...data.opportunity } : data.opportunity));
        setEditFitRoute(data.opportunity.fit_route);
        setEditNotes(data.opportunity.notes ?? "");
        setOpportunities((prev) =>
          prev.map((item) => (item.id === data.opportunity.id ? { ...item, ...data.opportunity } : item)),
        );
      }
    } catch (err) {
      if (!opts?.silent) {
        setNotice({
          kind: "error",
          text: err instanceof Error ? err.message : "Could not load opportunity details.",
        });
      }
    } finally {
      if (!opts?.silent) setDetailLoading(false);
    }
  }, []);

  const loadComments = useCallback(async (id: string) => {
    setComments([]);
    try {
      const res = await fetch(`/api/team/cards/rfp_opportunity/${encodeURIComponent(id)}/collab`, {
        cache: "no-store",
      });
      if (!res.ok) return;
      const json = (await res.json()) as { comments?: Array<Record<string, unknown>> };
      setComments(
        (json.comments ?? []).map((c, idx) => ({
          id: String(c.id ?? idx),
          authorName: String(c.authorName ?? c.author_name ?? "Team Member"),
          body: String(c.body ?? ""),
          createdAt: String(c.createdAt ?? c.created_at ?? ""),
        })),
      );
    } catch {
      // Optional team comments
    }
  }, []);

  const getDownloadTargets = useCallback(
    (opp: RfpOpportunity, docs: NonNullable<RfpDetailResponse["documents"]>) => {
      const seenUrls = new Set<string>();
      const docTargets = docs.map((doc) => {
        if (doc.source_url) seenUrls.add(doc.source_url.trim());
        const isBinary =
          /\.(pdf|docx|xlsx)(?:$|[?#])/i.test(doc.filename || doc.source_url || "") ||
          /pdf|wordprocessingml|spreadsheetml/i.test(doc.mime_type || "") ||
          doc.source_url.startsWith("storage://") ||
          /\/resources\/files\//i.test(doc.source_url);
        const buttonLabel = /\.(docx)(?:$|[?#])/i.test(doc.filename || "")
          ? "Download DOCX"
          : /\.(xlsx)(?:$|[?#])/i.test(doc.filename || "")
            ? "Download XLSX"
            : isBinary
              ? "Download PDF"
              : "Download Notice";
        const canDownload = doc.fetch_status !== "blocked_captcha" && (Boolean(doc.source_url) || doc.page_count > 0);
        return {
          key: `doc:${doc.id}`,
          doc,
          href: `/api/rfps/${encodeURIComponent(opp.id)}/documents/${encodeURIComponent(doc.id)}/download`,
          filename: doc.filename || `${opp.stable_notice_id || "proposal"}${isBinary ? ".pdf" : ".txt"}`,
          buttonLabel,
          isBinary,
          canDownload,
        };
      });

      const candidateUrls = [
        ...(opp.attachment_urls ?? []),
        ...(/\.(pdf|docx|xlsx)(?:$|[?#])/i.test(opp.official_source_url || "") ||
        /\/resources\/files\//i.test(opp.official_source_url || "")
          ? [opp.official_source_url!]
          : []),
      ].filter((u): u is string => typeof u === "string" && u.trim().length > 0);

      const attachmentTargets: Array<{
        key: string;
        href: string;
        filename: string;
        buttonLabel: string;
        rawUrl: string;
      }> = [];

      for (const rawUrl of candidateUrls) {
        const trimmed = rawUrl.trim();
        if (seenUrls.has(trimmed)) continue;
        seenUrls.add(trimmed);
        let derivedName = "shared-proposal.pdf";
        try {
          const seg = new URL(trimmed).pathname.split("/").filter(Boolean).pop();
          if (seg && seg.toLowerCase() !== "download") derivedName = decodeURIComponent(seg);
        } catch {
          derivedName = "shared-proposal.pdf";
        }
        const buttonLabel = /\.docx(?:$|[?#])/i.test(trimmed + " " + derivedName)
          ? "Download DOCX"
          : /\.xlsx(?:$|[?#])/i.test(trimmed + " " + derivedName)
            ? "Download XLSX"
            : "Download PDF";
        attachmentTargets.push({
          key: `att:${trimmed}`,
          href: `/api/rfps/${encodeURIComponent(opp.id)}/download-attachment?url=${encodeURIComponent(trimmed)}`,
          filename: derivedName,
          buttonLabel,
          rawUrl: trimmed,
        });
      }

      const downloadableDoc =
        docTargets.find((d) => d.canDownload && d.isBinary) ??
        docTargets.find((d) => d.canDownload) ??
        null;
      const primary = downloadableDoc
        ? {
            key: downloadableDoc.key,
            href: downloadableDoc.href,
            filename: downloadableDoc.filename,
            buttonLabel: downloadableDoc.buttonLabel,
          }
        : attachmentTargets[0] ?? null;

      return { docTargets, attachmentTargets, primary };
    },
    [],
  );

  const handleDownloadDocument = useCallback(
    async (downloadUrl: string, fallbackFilename: string, busyKey: string) => {
      setDownloadingDocKey(busyKey);
      setDrawerActionMsg(null);
      try {
        const res = await fetch(downloadUrl, { credentials: "same-origin" });
        if (!res.ok) {
          const text = await res.text();
          let errMsg = `Download failed (HTTP ${res.status}).`;
          try {
            const parsed = JSON.parse(text) as { error?: string; message?: string };
            errMsg = parsed.error || parsed.message || errMsg;
          } catch {
            if (text.trim()) errMsg = text.trim().slice(0, 200);
          }
          setDrawerActionMsg({ kind: "err", text: errMsg });
          return;
        }

        const disp = res.headers.get("content-disposition") || "";
        const match = disp.match(/filename\*?=(?:UTF-8''|"?)([^";\r\n]+)"?/i);
        const targetName = match?.[1] ? decodeURIComponent(match[1].replace(/^"|"$/g, "")) : fallbackFilename;

        const blob = await res.blob();
        const objectUrl = window.URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = objectUrl;
        link.download = targetName || fallbackFilename || "rfp-document.pdf";
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.URL.revokeObjectURL(objectUrl);
      } catch (err) {
        setDrawerActionMsg({
          kind: "err",
          text: err instanceof Error ? err.message : "Could not download proposal document.",
        });
      } finally {
        setDownloadingDocKey((prev) => (prev === busyKey ? null : prev));
      }
    },
    [],
  );

  useEffect(() => {
    if (subTab === "sources") {
      void loadSources(false);
      return;
    }
    void loadOpportunities(offset);
  }, [subTab, loadOpportunities, loadSources, offset]);

  useEffect(() => {
    void loadSources(true);
  }, [loadSources]);

  useEffect(() => {
    if (!drawerOpen || !selectedId) return;
    setConfirmDeleteId(null);
    setDrawerActionMsg(null);
    const listRow = opportunities.find((item) => item.id === selectedId);
    if (listRow) {
      setPinnedOpp(listRow);
      setEditFitRoute(listRow.fit_route);
      setEditNotes(listRow.notes ?? "");
    }
    void loadDetail(selectedId);
    void loadComments(selectedId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawerOpen, selectedId]);

  const activeOpp: RfpOpportunity | null = useMemo(() => {
    if (!drawerOpen || !selectedId) return null;
    if (detail?.opportunity?.id === selectedId) return detail.opportunity;
    return opportunities.find((item) => item.id === selectedId) ?? (pinnedOpp?.id === selectedId ? pinnedOpp : null);
  }, [drawerOpen, selectedId, detail, opportunities, pinnedOpp]);

  const hasNonDefaultFilters = useMemo(() => {
    return (
      filters.country !== DEFAULT_FILTERS.country ||
      filters.route !== DEFAULT_FILTERS.route ||
      filters.deadline !== DEFAULT_FILTERS.deadline ||
      filters.q.trim() !== "" ||
      filters.openOnly !== DEFAULT_FILTERS.openOnly ||
      filters.goodFitsOnly !== DEFAULT_FILTERS.goodFitsOnly ||
      filters.strongFitOnly !== DEFAULT_FILTERS.strongFitOnly
    );
  }, [filters]);

  const updateFilter = <K extends keyof FiltersState>(key: K, value: FiltersState[K]) => {
    setFilters((prev) => {
      const next = { ...prev, [key]: value };
      if (key === "deadline") {
        if (value === "EXPIRED") {
          next.openOnly = false;
          next.strongFitOnly = false;
        } else if (value !== "ALL") {
          next.openOnly = true;
        }
      } else if (key === "openOnly" && value === true && prev.deadline === "EXPIRED") {
        next.deadline = "ALL";
      }
      if (key === "route" || (key === "openOnly" && value === false) || (key === "goodFitsOnly" && value === false)) {
        next.strongFitOnly = false;
      }
      return next;
    });
    if (key === "deadline" && value === "EXPIRED") {
      setQueueView("all");
    } else if (key === "openOnly" && value === true && queueView === "all") {
      setQueueView("all_open");
    }
    if (key !== "q") setOffset(0);
  };

  const applyQueueShortcut = (view: RfpQueueView) => {
    setSubTab("opportunities");
    setQueueView(view);
    setOffset(0);
    if (view === "all_open") {
      setFilters((prev) => ({
        ...prev,
        openOnly: true,
        goodFitsOnly: false,
        strongFitOnly: false,
        route: "ALL",
        deadline: "ALL",
      }));
    } else if (view === "good_fits") {
      setFilters((prev) => ({
        ...prev,
        openOnly: true,
        goodFitsOnly: true,
        strongFitOnly: false,
        route: "ALL",
        deadline: prev.deadline === "EXPIRED" ? "ALL" : prev.deadline,
      }));
    } else if (view === "direct_bid") {
      setFilters((prev) => ({
        ...prev,
        openOnly: true,
        goodFitsOnly: false,
        strongFitOnly: false,
        route: "DIRECT_BID",
        deadline: prev.deadline === "EXPIRED" ? "ALL" : prev.deadline,
      }));
    } else if (view === "msp_partner") {
      setFilters((prev) => ({
        ...prev,
        openOnly: true,
        goodFitsOnly: false,
        strongFitOnly: false,
        route: "MSP_PARTNER_COSELL",
        deadline: prev.deadline === "EXPIRED" ? "ALL" : prev.deadline,
      }));
    } else {
      setFilters((prev) => ({
        ...prev,
        openOnly: false,
        goodFitsOnly: false,
        strongFitOnly: false,
        route: "ALL",
        deadline: "ALL",
      }));
    }
  };

  const applyStrongFitShortcut = () => {
    setSubTab("opportunities");
    setQueueView("good_fits");
    setOffset(0);
    setFilters((prev) => ({
      ...prev,
      openOnly: true,
      goodFitsOnly: false,
      strongFitOnly: !prev.strongFitOnly || subTab !== "opportunities",
      route: "ALL",
      deadline: "ALL",
    }));
  };

  const applyClosingSoonShortcut = () => {
    setSubTab("opportunities");
    setQueueView("all_open");
    setOffset(0);
    setFilters((prev) => ({
      ...prev,
      openOnly: true,
      goodFitsOnly: false,
      strongFitOnly: false,
      route: "ALL",
      deadline:
        prev.deadline === "7D" && !prev.goodFitsOnly && !prev.strongFitOnly && prev.route === "ALL" && subTab === "opportunities"
          ? "ALL"
          : "7D",
    }));
  };

  const resetFilters = () => {
    setSubTab("opportunities");
    setQueueView("all_open");
    setFilters(DEFAULT_FILTERS);
    setDebouncedQ("");
    setOffset(0);
  };

  const openOpportunityDrawer = useCallback((opp: RfpOpportunity) => {
    lastFocusedIdRef.current = opp.id;
    setPinnedOpp(opp);
    setSelectedId(opp.id);
    setClauseFilter("all");
    setExpandedQuotes({});
    setInspectorTab("overview");
    setDrawerOpen(true);
  }, []);

  const closeDrawer = useCallback(() => {
    const restoreId = lastFocusedIdRef.current;
    setDrawerOpen(false);
    setSelectedId(null);
    setPinnedOpp(null);
    setDetail(null);
    if (restoreId) {
      requestAnimationFrame(() => {
        rowRefs.current.get(restoreId)?.focus();
      });
    }
  }, []);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") closeDrawer();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawerOpen, closeDrawer]);

  const handleRefreshFeed = async () => {
    setRefreshingFeed(true);
    try {
      if (subTab === "sources") {
        await loadSources(false);
      } else {
        await loadOpportunities(offset, { silent: true });
      }
    } finally {
      setRefreshingFeed(false);
    }
  };

  const handleSync = async () => {
    if (!canEdit || syncing) return;
    setSyncing(true);
    setNotice(null);
    setOffset(0);
    try {
      await apiFetch<RfpHarvestResponse>("/api/rfps/harvest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ country: filters.country }),
      });
      await Promise.all([loadOpportunities(0, { silent: true }), loadSources(true)]);
    } catch (err) {
      setNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not sync procurement portals.",
      });
    } finally {
      setSyncing(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    const checkStatus = async () => {
      try {
        const res = await apiFetch<RfpReReadJobResponse>("/api/rfps/re-read-status");
        if (!cancelled && res.job?.running) {
          setRereadJob(res.job);
        }
      } catch {
        // Silent background status check
      }
    };
    void checkStatus();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!rereadJob?.running) return;
    const timer = window.setInterval(async () => {
      try {
        const res = await apiFetch<RfpReReadJobResponse>("/api/rfps/re-read-status");
        setRereadJob(res.job);
        if (!res.job.running) {
          window.clearInterval(timer);
          await loadOpportunities(offset, { silent: true });
          if (selectedId && drawerOpen) {
            void loadDetail(selectedId, { silent: true });
          }
          setNotice({
            kind: res.job.failed > 0 && res.job.succeeded === 0 ? "error" : "success",
            text: `Re-read completed across ${res.job.processed} open RFP proposals (${res.job.succeeded} updated${res.job.failed > 0 ? `, ${res.job.failed} warnings` : ""}).`,
          });
        }
      } catch {
        // Keep polling while job may still be active
      }
    }, 2500);
    return () => window.clearInterval(timer);
  }, [rereadJob?.running, loadOpportunities, loadDetail, offset, selectedId, drawerOpen]);

  const handleReReadAllProposals = async () => {
    if (!canEdit || startingReread || rereadJob?.running) return;
    setStartingReread(true);
    setNotice(null);
    try {
      const res = await apiFetch<RfpReReadJobResponse>("/api/rfps/re-read-all", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scope: "all_open",
          country: filters.country,
          force: true,
        }),
      });
      setRereadJob(res.job);
      if (res.job.total === 0) {
        setNotice({ kind: "info", text: "No open RFP proposals matched the current country filter." });
      }
    } catch (err) {
      setNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not start bulk proposal re-read.",
      });
    } finally {
      setStartingReread(false);
    }
  };

  const handleTrackUrlSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!canEdit || trackingUrl || !trackUrl.trim()) return;
    setTrackingUrl(true);
    setNotice(null);
    try {
      const res = await apiFetch<RfpTrackUrlResponse>("/api/rfps/track-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: trackUrl.trim(),
          country: trackCountry || undefined,
          noticeStage: "ACTIVE_TENDER",
        }),
      });
      setTrackModalOpen(false);
      setTrackUrl("");
      setTrackCountry("");
      setOffset(0);
      await loadOpportunities(0, { silent: true });
      if (res.opportunity) {
        openOpportunityDrawer(res.opportunity);
      }
    } catch (err) {
      setNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not add URL.",
      });
    } finally {
      setTrackingUrl(false);
    }
  };

  const handleXlsxUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !canEdit) return;
    setImportingXlsx(true);
    setNotice(null);
    try {
      const contentBase64 = await fileToBase64(file);
      const res = await apiFetch<RfpImportXlsxResponse>("/api/rfps/import.xlsx", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: file.name, contentBase64 }),
      });
      setOffset(0);
      await loadOpportunities(0, { silent: true });
      setNotice({
        kind: "info",
        text: `Imported ${file.name}: ${res.importedCount} added, ${res.updatedCount} updated.`,
      });
    } catch (err) {
      setNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Spreadsheet import failed.",
      });
    } finally {
      setImportingXlsx(false);
    }
  };

  const handleExportXlsx = () => {
    const qs = buildFilterParams(false);
    window.location.href = `/api/rfps/export.xlsx?${qs.toString()}`;
  };

  const handleToggleBookmark = useCallback(
    async (opp: RfpOpportunity) => {
      if (!canEdit) return;
      setBookmarkBusyId(opp.id);
      try {
        const res = await apiFetch<{ ok: boolean; opportunity: RfpOpportunity }>(
          `/api/rfps/${encodeURIComponent(opp.id)}`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ is_bookmarked: !opp.is_bookmarked, version: opp.version }),
          },
        );
        const updated = res.opportunity;
        if (subTab === "saved" && !updated.is_bookmarked) {
          setOpportunities((prev) => prev.filter((item) => item.id !== opp.id));
        } else {
          setOpportunities((prev) => prev.map((item) => (item.id === opp.id ? updated : item)));
        }
        setPinnedOpp((prev) => (prev?.id === opp.id ? updated : prev));
        setDetail((prev) =>
          prev && prev.opportunity?.id === opp.id ? { ...prev, opportunity: updated } : prev,
        );
        if (updated.is_bookmarked) {
          triggerNotificationRefresh();
        }
      } catch (err) {
        setNotice({
          kind: "error",
          text: err instanceof Error ? err.message : "Could not update saved state.",
        });
      } finally {
        setBookmarkBusyId(null);
      }
    },
    [canEdit, subTab],
  );

  const handleToggleArchive = async (opp: RfpOpportunity) => {
    if (!canEdit) return;
    setArchivingId(opp.id);
    try {
      const res = await apiFetch<{ ok: boolean; opportunity: RfpOpportunity }>(
        `/api/rfps/${encodeURIComponent(opp.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ archived: !opp.archived_at, version: opp.version }),
        },
      );
      setPinnedOpp(res.opportunity);
      setDetail((prev) =>
        prev && prev.opportunity?.id === opp.id ? { ...prev, opportunity: res.opportunity } : prev,
      );
      setDrawerActionMsg({
        kind: "ok",
        text: res.opportunity.archived_at ? "Archived opportunity." : "Restored opportunity from archive.",
      });
      const nextOffset =
        res.opportunity.archived_at && opportunities.length <= 1 && offset > 0
          ? Math.max(0, offset - PAGE_LIMIT)
          : offset;
      if (nextOffset !== offset) setOffset(nextOffset);
      await loadOpportunities(nextOffset, { silent: true });
    } catch (err) {
      setDrawerActionMsg({
        kind: "err",
        text: err instanceof Error ? err.message : "Could not update archive status.",
      });
    } finally {
      setArchivingId(null);
    }
  };

  const handleDelete = async (opp: RfpOpportunity) => {
    if (!canDelete) return;
    setDeletingId(opp.id);
    try {
      await apiFetch(`/api/rfps/${encodeURIComponent(opp.id)}`, { method: "DELETE" });
      setConfirmDeleteId(null);
      closeDrawer();
      const nextOffset =
        opportunities.length <= 1 && offset > 0 ? Math.max(0, offset - PAGE_LIMIT) : offset;
      if (nextOffset !== offset) setOffset(nextOffset);
      await loadOpportunities(nextOffset, { silent: true });
    } catch (err) {
      setDrawerActionMsg({
        kind: "err",
        text: err instanceof Error ? err.message : "Could not delete opportunity.",
      });
    } finally {
      setDeletingId(null);
    }
  };

  const handleSaveMeta = async (opp: RfpOpportunity) => {
    if (!canEdit) return;
    setSavingMeta(true);
    try {
      const res = await apiFetch<{ ok: boolean; opportunity: RfpOpportunity }>(
        `/api/rfps/${encodeURIComponent(opp.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fit_route: editFitRoute,
            notes: editNotes,
            version: opp.version,
          }),
        },
      );
      setPinnedOpp(res.opportunity);
      setDetail((prev) =>
        prev && prev.opportunity?.id === opp.id ? { ...prev, opportunity: res.opportunity } : prev,
      );
      setOpportunities((prev) =>
        prev.map((item) => (item.id === opp.id ? res.opportunity : item)),
      );
      setDrawerActionMsg({ kind: "ok", text: "Saved route & analyst notes." });
    } catch (err) {
      setDrawerActionMsg({
        kind: "err",
        text: err instanceof Error ? err.message : "Could not save changes.",
      });
    } finally {
      setSavingMeta(false);
    }
  };

  const handleDraftBrief = async (opp: RfpOpportunity) => {
    if (!canEdit) return;
    setDraftingBriefId(opp.id);
    const status = friendlyPortalStatus(opp, nowMs);
    const needsClarificationMode =
      !status.isOpen ||
      (opp.verification_tier === "AGGREGATOR_ONLY" &&
        opp.fit_route !== "MSP_PARTNER_COSELL" &&
        opp.fit_route !== "RESELLER_ADJACENCY");

    try {
      await apiFetch<RfpDraftBriefResponse>(
        `/api/rfps/${encodeURIComponent(opp.id)}/draft-brief`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(needsClarificationMode ? { briefType: "clarification_prep" } : {}),
        },
      );
      await loadDetail(opp.id, { silent: true });
      setInspectorTab("brief");
      setDrawerActionMsg({ kind: "ok", text: "Generated tailored outreach brief." });
    } catch (err) {
      setDrawerActionMsg({
        kind: "err",
        text: err instanceof Error ? err.message : "Could not generate brief.",
      });
    } finally {
      setDraftingBriefId(null);
    }
  };

  const handleAnalyzeProposal = async (opp: RfpOpportunity, force = true) => {
    if (!canEdit || analyzingProposalId) return;
    setAnalyzingProposalId(opp.id);
    setDrawerActionMsg(null);
    try {
      const res = await apiFetch<RfpAnalyzeProposalResponse>(
        `/api/rfps/${encodeURIComponent(opp.id)}/analyze-proposal`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ force }),
        },
      );
      setPinnedOpp(res.opportunity);
      setOpportunities((prev) =>
        prev.map((item) => (item.id === opp.id ? res.opportunity : item)),
      );
      setDetail((prev) =>
        prev && prev.opportunity?.id === opp.id
          ? { ...prev, opportunity: res.opportunity, documents: res.documents }
          : { opportunity: res.opportunity, sources: [], runs: [], briefs: [], documents: res.documents },
      );
      setClauseFilter("all");
      setInspectorTab("fit");
      const s = res.summary;
      setDrawerActionMsg({
        kind: "ok",
        text: `Analyzed ${s?.docs_read || 1} doc${(s?.docs_read || 1) === 1 ? "" : "s"} (${s?.pages_read || 0} pages): ${s?.direct_fit_count || 0} Direct Fit · ${s?.partial_cosell_count || 0} Co-Sell · ${s?.out_of_scope_count || 0} Out of Scope.`,
      });
    } catch (err) {
      setDrawerActionMsg({
        kind: "err",
        text: err instanceof Error ? err.message : "Could not analyze full proposal document.",
      });
    } finally {
      setAnalyzingProposalId(null);
    }
  };

  const handleProposalFileUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !canEdit || !activeOpp) return;
    setUploadingProposalId(activeOpp.id);
    setDrawerActionMsg(null);
    try {
      const contentBase64 = await fileToBase64(file);
      const isPdf = /\.pdf$/i.test(file.name) || file.type === "application/pdf";
      if (isPdf) {
        const res = await apiFetch<RfpUploadPdfResponse & { documents?: RfpDocumentRecord[] }>(
          `/api/rfps/${encodeURIComponent(activeOpp.id)}/upload-pdf`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ filename: file.name, contentBase64 }),
          },
        );
        setPinnedOpp(res.opportunity);
        setOpportunities((prev) =>
          prev.map((item) => (item.id === activeOpp.id ? res.opportunity : item)),
        );
        await loadDetail(activeOpp.id, { silent: true });
        setInspectorTab("fit");
        setDrawerActionMsg({
          kind: res.ocrNeeded ? "err" : "ok",
          text: res.ocrNeeded
            ? `Uploaded ${file.name}, but PDF appears scanned (<40 visible chars/page). Upload an OCR-searchable PDF or DOCX.`
            : `Read ${file.name} and updated clause-by-clause MeshDefend fit.`,
        });
      } else {
        const res = await apiFetch<RfpAnalyzeProposalResponse>(
          `/api/rfps/${encodeURIComponent(activeOpp.id)}/analyze-proposal`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              force: true,
              filename: file.name,
              mimeType: file.type || undefined,
              contentBase64,
            }),
          },
        );
        setPinnedOpp(res.opportunity);
        setOpportunities((prev) =>
          prev.map((item) => (item.id === activeOpp.id ? res.opportunity : item)),
        );
        setDetail((prev) =>
          prev && prev.opportunity?.id === activeOpp.id
            ? { ...prev, opportunity: res.opportunity, documents: res.documents }
            : prev,
        );
        setInspectorTab("fit");
        setDrawerActionMsg({
          kind: "ok",
          text: `Read ${file.name} and mapped ${res.summary?.total_clauses ?? 0} proposal clauses.`,
        });
      }
    } catch (err) {
      setDrawerActionMsg({
        kind: "err",
        text: err instanceof Error ? err.message : "Could not upload proposal file.",
      });
    } finally {
      setUploadingProposalId(null);
    }
  };

  const handleCopyMarkdown = async (opp: RfpOpportunity) => {
    const md = formatRfpMarkdown(opp, detail);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(md);
      } else {
        const ta = document.createElement("textarea");
        ta.value = md;
        ta.style.position = "fixed";
        ta.style.left = "-9999px";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      setCopiedMd(true);
      setDrawerActionMsg({ kind: "ok", text: "Copied RFP dossier as Markdown (.md)." });
      window.setTimeout(() => setCopiedMd(false), 2000);
    } catch {
      setDrawerActionMsg({ kind: "err", text: "Clipboard copy failed — browser denied permission." });
    }
  };

  const handlePostComment = async (e: FormEvent) => {
    e.preventDefault();
    if (!canEdit || !activeOpp || !commentDraft.trim() || postingComment) return;
    setPostingComment(true);
    try {
      await apiFetch(
        `/api/team/cards/rfp_opportunity/${encodeURIComponent(activeOpp.id)}/comments`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ body: commentDraft.trim() }),
        },
      );
      setCommentDraft("");
      await loadComments(activeOpp.id);
    } catch (err) {
      setDrawerActionMsg({
        kind: "err",
        text: err instanceof Error ? err.message : "Could not post comment.",
      });
    } finally {
      setPostingComment(false);
    }
  };

  const handleToggleSource = async (src: RfpRegistrySource) => {
    if (!canEdit) return;
    setTogglingSourceId(src.id);
    try {
      const updated = await apiFetch<{ source: RfpRegistrySource }>(
        `/api/rfps/sources/${encodeURIComponent(src.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ is_active: !src.is_active }),
        },
      );
      setSources((prev) => prev.map((s) => (s.id === src.id ? updated.source : s)));
    } catch (err) {
      setNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not update source.",
      });
    } finally {
      setTogglingSourceId(null);
    }
  };

  const currentPage = Math.floor(offset / PAGE_LIMIT) + 1;
  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_LIMIT));
  const pageStart = totalCount === 0 ? 0 : offset + 1;
  const pageEnd = Math.min(totalCount, offset + PAGE_LIMIT);
  const activeFilterCount = useMemo(() => {
    let n = 0;
    if (filters.country !== "ALL") n += 1;
    if (filters.route !== "ALL") n += 1;
    if (filters.deadline !== "ALL") n += 1;
    if (!filters.openOnly) n += 1;
    if (filters.goodFitsOnly) n += 1;
    if (filters.strongFitOnly) n += 1;
    return n;
  }, [filters]);

  const activeSourcesCount = useMemo(
    () => sources.filter((s) => s.is_active).length,
    [sources],
  );

  const renderDrawer = (opp: RfpOpportunity) => {
    const deadlineBadge = computeDeadlineBadge(opp, nowMs);
    const portalStatus = friendlyPortalStatus(opp, nowMs);
    const officialUrl = safeExternalUrl(opp.official_source_url);
    const aggregatorUrl = safeExternalUrl(opp.aggregator_url);
    const primaryUrl = officialUrl ?? aggregatorUrl;
    const submissionUrl = safeExternalUrl(opp.submission_channel_json?.portal_url);
    const fitBadge = fitStyle(opp);

    const contacts = Array.isArray(opp.contacts_json) ? opp.contacts_json : [];
    const verifiedContacts = contacts.filter(
      (c): c is VerifiedRfpContact => c.kind === "verified_rfp_contact",
    );
    const metaDirty = editFitRoute !== opp.fit_route || editNotes !== (opp.notes ?? "");

    return (
      <div
        className="fixed inset-0 z-40 flex justify-end bg-slate-900/35 dark:bg-black/70 backdrop-blur-[1px]"
        role="dialog"
        aria-modal="true"
        aria-label={`RFP detail for ${opp.buyer_org}`}
        onClick={(e) => {
          if (e.target === e.currentTarget) closeDrawer();
        }}
      >
        <div className="flex h-full w-full max-w-[820px] flex-col border-l border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] shadow-2xl">
          {/* TOP ABOVE-THE-FOLD HEADER */}
          <div className="shrink-0 border-b border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-5 py-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="rounded border border-slate-200 dark:border-zinc-800 bg-slate-100 dark:bg-zinc-800 px-1.5 py-0.5 font-semibold text-slate-700 dark:text-zinc-300">
                    {RFP_COUNTRY_LABELS[opp.country] ?? opp.country}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-semibold ${
                      portalStatus.isOpen
                        ? "border-emerald-200 dark:border-emerald-500/25 bg-emerald-50 dark:bg-emerald-500/12 text-emerald-800 dark:text-emerald-300"
                        : "border-rose-200 dark:border-rose-500/25 bg-rose-50 dark:bg-rose-500/12 text-rose-700 dark:text-rose-300"
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        portalStatus.isOpen ? "bg-emerald-500" : "bg-rose-500"
                      }`}
                    />
                    {portalStatus.label}
                  </span>
                  <span className={`rounded border px-1.5 py-0.5 font-semibold ${fitBadge.style}`}>
                    {fitBadge.label}
                  </span>
                  <span className="rounded border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] px-1.5 py-0.5 font-medium text-slate-700 dark:text-zinc-300">
                    {routeLabel(opp.fit_route)}
                  </span>
                  <span className="text-slate-400 dark:text-zinc-500">·</span>
                  <span className="text-slate-500 dark:text-zinc-400">{friendlySourceTrust(opp.verification_tier)}</span>
                  {opp.archived_at && (
                    <span className="rounded bg-amber-100 dark:bg-amber-500/18 px-1.5 py-0.5 font-semibold text-amber-900 dark:text-amber-200">
                      Archived
                    </span>
                  )}
                </div>

                <h2 className="mt-1.5 text-base font-semibold leading-snug text-slate-900 dark:text-zinc-100">
                  {opp.opportunity_title}
                </h2>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-zinc-400">
                  <span className="font-medium text-slate-700 dark:text-zinc-300">{opp.buyer_org}</span>
                  <span>·</span>
                  <span className="font-mono">{opp.stable_notice_id}</span>
                  <span>·</span>
                  <span>Deadline {opp.bid_deadline_display || deadlineBadge.label}</span>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {(() => {
                  const activeDocs = detail?.opportunity?.id === opp.id ? detail.documents ?? [] : [];
                  const primaryDl = getDownloadTargets(opp, activeDocs).primary;
                  if (!primaryDl) return null;
                  const busy = downloadingDocKey === `header:${primaryDl.key}`;
                  return (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() =>
                        void handleDownloadDocument(primaryDl.href, primaryDl.filename, `header:${primaryDl.key}`)
                      }
                      className="h-8 gap-1 px-2.5 text-xs"
                      title={`Download ${primaryDl.filename}`}
                    >
                      {busy ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
                      {primaryDl.buttonLabel}
                    </Button>
                  );
                })()}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void handleToggleBookmark(opp)}
                  disabled={!canEdit || bookmarkBusyId === opp.id}
                  className={`h-8 gap-1 px-2.5 text-xs ${
                    opp.is_bookmarked ? "border-amber-300 dark:border-amber-500/35 bg-amber-50 dark:bg-amber-500/12 text-amber-900 dark:text-amber-200" : ""
                  }`}
                  aria-label={opp.is_bookmarked ? "Remove bookmark" : "Save opportunity"}
                >
                  <Bookmark size={13} fill={opp.is_bookmarked ? "currentColor" : "none"} />
                  {opp.is_bookmarked ? "Saved" : "Save"}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void handleCopyMarkdown(opp)}
                  className={`h-8 gap-1 px-2.5 text-xs ${
                    copiedMd ? "border-emerald-300 dark:border-emerald-500/35 bg-emerald-50 dark:bg-emerald-500/12 text-emerald-900 dark:text-emerald-200" : ""
                  }`}
                  title="Copy full RFP context & brief data as Markdown (.md)"
                >
                  {copiedMd ? <Check size={13} /> : <Copy size={13} />}
                  {copiedMd ? "Copied" : "Copy MD"}
                </Button>
                {primaryUrl && (
                  <a
                    href={primaryUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2.5 text-xs font-medium text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-900"
                  >
                    Notice <ExternalLink size={12} />
                  </a>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={closeDrawer}
                  aria-label="Close RFP detail"
                  className="h-8 px-2"
                >
                  <X size={15} />
                </Button>
              </div>
            </div>

            {/* Dual Hero Callout Cards (mirroring Cyber Incidents Why MeshDefend + Recommended Next Step) */}
            <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
              <div className="rounded-lg border border-indigo-200/80 dark:border-indigo-500/30 bg-indigo-50/45 dark:bg-indigo-500/10 px-3 py-2 text-xs">
                <div className="flex items-center justify-between gap-2 text-[10px] font-semibold uppercase tracking-wide text-indigo-900 dark:text-indigo-200">
                  <span>Why MeshDefend Fit ({opp.fit_score}/100)</span>
                  {primaryUrl && (
                    <a
                      href={primaryUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-medium normal-case text-indigo-700 dark:text-indigo-300 hover:underline"
                    >
                      Source <ExternalLink size={10} />
                    </a>
                  )}
                </div>
                <p className="mt-1 whitespace-normal break-words leading-relaxed text-slate-800 dark:text-zinc-200">
                  {cleanRfpFitText(opp.fit_summary_plain || opp.meshdefend_fit_analysis) ||
                    "Pending fit analysis against MeshDefend capabilities."}
                </p>
              </div>

              <div
                className={`rounded-lg border px-3 py-2 text-xs ${
                  opp.fit_score >= 70
                    ? "border-emerald-200 dark:border-emerald-500/25 bg-emerald-50/60 dark:bg-emerald-500/12 text-emerald-950 dark:text-emerald-100"
                    : "border-amber-200 dark:border-amber-500/25 bg-amber-50/60 dark:bg-amber-500/12 text-amber-950 dark:text-amber-100"
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-[10px] font-semibold uppercase tracking-wide">
                  <span>Route: {routeLabel(opp.fit_route)}</span>
                  <span className="rounded bg-white/80 dark:bg-[#111114]/80 px-1.5 py-0.5 text-[10px] font-medium text-slate-800 dark:text-zinc-200">
                    {deadlineBadge.label}
                  </span>
                </div>
                <p className="mt-1 whitespace-normal break-words leading-relaxed">
                  {opp.outreach_rationale ||
                    `Budget/EMD: ${opp.budget_emd_text || "Not disclosed"}. Follow official portal instructions.`}
                </p>
              </div>
            </div>

            <div className="mt-2.5">
              <OutreachLockBadge
                company={opp.buyer_org}
                sourceEntityType="rfp_opportunity"
                sourceEntityId={opp.id}
                onChanged={(lock) =>
                  lock ? locksMap.upsertLock(lock) : locksMap.removeLock(opp.buyer_org)
                }
              />
            </div>

            {drawerActionMsg && (
              <div
                className={`mt-2 flex items-center justify-between rounded-md border px-2.5 py-1.5 text-xs ${
                  drawerActionMsg.kind === "err"
                    ? "border-rose-200 dark:border-rose-500/25 bg-rose-50 dark:bg-rose-500/12 text-rose-800 dark:text-rose-300"
                    : "border-emerald-200 dark:border-emerald-500/25 bg-emerald-50 dark:bg-emerald-500/12 text-emerald-800 dark:text-emerald-300"
                }`}
              >
                <span>{drawerActionMsg.text}</span>
                <button
                  type="button"
                  onClick={() => setDrawerActionMsg(null)}
                  className="ml-2 font-semibold"
                >
                  ×
                </button>
              </div>
            )}

            {/* Drawer Section Tabs */}
            <div className="mt-3 -mb-4 flex gap-1 overflow-x-auto border-t border-slate-100 dark:border-zinc-800/70 pt-2 text-xs">
              {(
                [
                  { id: "overview", label: "Overview & Scope" },
                  {
                    id: "fit",
                    label:
                      (opp.requirement_clauses_json?.length ?? 0) > 0
                        ? `Fit & Clauses (${opp.requirement_clauses_json.length})`
                        : "Fit, Risks & Contacts",
                  },
                  { id: "brief", label: `Brief & Team (${comments.length})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setInspectorTab(tab.id)}
                  className={`whitespace-nowrap rounded-t-md border-b-2 px-3 py-2 font-medium transition-colors ${
                    inspectorTab === tab.id
                      ? "border-slate-900 text-slate-900 dark:text-zinc-100"
                      : "border-transparent text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-200"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* DRAWER BODY */}
          <div className="flex-1 space-y-4 overflow-y-auto p-5 pb-24 text-xs">
            {detailLoading && !detail && inspectorTab !== "overview" ? (
              <div className="flex items-center justify-center py-12 text-slate-500 dark:text-zinc-400">
                <Loader2 size={16} className="mr-2 animate-spin" /> Loading full opportunity details...
              </div>
            ) : inspectorTab === "overview" ? (
              <div className="space-y-4">
                <section className="grid gap-3 rounded-lg border border-indigo-200/80 dark:border-indigo-500/30 bg-indigo-50/40 dark:bg-indigo-500/10 p-3.5 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="text-[10px] font-semibold uppercase tracking-wide text-indigo-800 dark:text-indigo-300">
                        What Buyer Needs
                      </span>
                      <span className="rounded border border-indigo-200/80 dark:border-indigo-500/30 bg-white/80 dark:bg-[#111114] px-1.5 py-0.5 text-[10px] font-medium text-indigo-800 dark:text-indigo-200">
                        {getNoticeStageLabel(opp.notice_stage)}
                      </span>
                    </div>
                    <p className="text-[12px] leading-relaxed text-slate-800 dark:text-zinc-200">
                      {opp.buyer_need_summary ||
                        cleanRfpScopeDisplay(opp.requirements_verified, opp.opportunity_title, opp.buyer_org) ||
                        opp.opportunity_title}
                    </p>
                  </div>
                  <div className="space-y-1.5 border-t border-indigo-200/60 dark:border-indigo-500/20 pt-2.5 sm:border-l sm:border-t-0 sm:pl-3.5 sm:pt-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-semibold uppercase tracking-wide text-indigo-800 dark:text-indigo-300">
                        How MeshDefend Fits
                      </span>
                      <button
                        type="button"
                        onClick={() => setInspectorTab("fit")}
                        className="text-[10px] font-medium text-indigo-700 dark:text-indigo-300 hover:underline"
                      >
                        Fit details →
                      </button>
                    </div>
                    <p className="text-[12px] leading-relaxed text-slate-800 dark:text-zinc-200">
                      {cleanRfpFitText(opp.fit_summary_plain || opp.meshdefend_fit_analysis) ||
                        "Run Deep Read to inspect clause-level MeshDefend fit."}
                    </p>
                    {Array.isArray(opp.matched_capabilities) && opp.matched_capabilities.length > 0 && (
                      <div className="flex flex-wrap gap-1 pt-0.5">
                        {opp.matched_capabilities.map((cap) => (
                          <span
                            key={cap}
                            className="rounded-full border border-indigo-200 dark:border-indigo-500/30 bg-white dark:bg-[#111114] px-2 py-0.5 text-[10px] font-medium text-indigo-900 dark:text-indigo-200"
                          >
                            {cap}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </section>

                <section className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                      Scope &amp; Requirements
                    </h3>
                    <div className="flex flex-wrap items-center gap-2">
                      {(opp.requirement_clauses_json?.length ?? 0) > 0 && opp.deep_analysis_status === "completed" ? (
                        <button
                          type="button"
                          onClick={() => setInspectorTab("fit")}
                          className="inline-flex items-center gap-1 rounded border border-emerald-200 dark:border-emerald-500/25 bg-emerald-50 dark:bg-emerald-500/12 px-2 py-0.5 text-[11px] font-medium text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-500/25"
                        >
                          <Sparkles size={10} />
                          Point-by-point fit ({opp.requirement_clauses_json.length})
                        </button>
                      ) : canEdit ? (
                        <button
                          type="button"
                          disabled={analyzingProposalId === opp.id}
                          onClick={() => void handleAnalyzeProposal(opp, true)}
                          className="inline-flex items-center gap-1 rounded border border-indigo-200 dark:border-indigo-500/30 bg-indigo-50 dark:bg-indigo-500/12 px-2 py-0.5 text-[11px] font-medium text-indigo-800 dark:text-indigo-200 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 disabled:opacity-60"
                        >
                          {analyzingProposalId === opp.id ? (
                            <Loader2 size={10} className="animate-spin" />
                          ) : (
                            <Sparkles size={10} />
                          )}
                          {analyzingProposalId === opp.id ? "Reading PDF..." : "Deep Read Proposal"}
                        </button>
                      ) : null}
                      {primaryUrl && (
                        <a
                          href={primaryUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] text-indigo-700 dark:text-indigo-300 hover:underline"
                        >
                          Verify official notice <ExternalLink size={11} />
                        </a>
                      )}
                    </div>
                  </div>
                  <p className="whitespace-pre-line leading-relaxed text-slate-800 dark:text-zinc-200">
                    {cleanRfpScopeDisplay(opp.requirements_verified, opp.opportunity_title, opp.buyer_org) ||
                      "Full scope details are available on the original procurement notice linked above."}
                  </p>
                </section>

                <section className="grid gap-3 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50/60 dark:bg-[#17171B] p-3.5 sm:grid-cols-2">
                  <div>
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                      Submission Deadline
                    </div>
                    <div className="mt-1 font-medium text-slate-900 dark:text-zinc-100">
                      {opp.bid_deadline_display || deadlineBadge.label}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                      Estimated Value / EMD
                    </div>
                    <div className="mt-1 font-medium text-slate-900 dark:text-zinc-100">
                      {opp.budget_emd_text || "Not disclosed"}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                      How to Submit
                    </div>
                    <div className="mt-1 text-slate-800 dark:text-zinc-200">
                      {submissionUrl ? (
                        <a
                          href={submissionUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-medium text-indigo-700 dark:text-indigo-300 hover:underline"
                        >
                          {opp.submission_channel_json?.portal_name || "Submission portal"}
                          <ExternalLink size={10} />
                        </a>
                      ) : (
                        opp.submission_channel_json?.portal_name ||
                        RFP_SUBMISSION_METHOD_LABELS[opp.submission_channel_json?.method] ||
                        opp.procurement_route ||
                        "Official procurement portal"
                      )}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                      Notice ID
                    </div>
                    <div className="mt-1 truncate font-mono text-[11px] text-slate-800 dark:text-zinc-200">
                      {opp.stable_notice_id}
                    </div>
                  </div>
                  {opp.buyer_team && (
                    <div className="border-t border-slate-200/70 dark:border-zinc-800 pt-2 sm:col-span-2">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                        Department / Buyer Team
                      </div>
                      <div className="mt-1 text-slate-800 dark:text-zinc-200">{opp.buyer_team}</div>
                    </div>
                  )}
                </section>

                {(opp.stated_tech_incumbent || (opp.tech_tags && opp.tech_tags.length > 0)) && (
                  <section className="space-y-2 rounded-lg border border-slate-200 dark:border-zinc-800 p-3.5">
                    <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                      Mentioned Systems &amp; Tech Stack
                    </h3>
                    {opp.stated_tech_incumbent && (
                      <p className="leading-relaxed text-slate-700 dark:text-zinc-300">{opp.stated_tech_incumbent}</p>
                    )}
                    {opp.tech_tags && opp.tech_tags.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {opp.tech_tags.map((tag) => (
                          <span
                            key={tag}
                            className="rounded-full border border-indigo-200 dark:border-indigo-500/30 bg-indigo-50 dark:bg-indigo-500/12 px-2.5 py-0.5 text-[11px] font-medium text-indigo-900 dark:text-indigo-200"
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                    )}
                  </section>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 dark:border-zinc-800/70 pt-3">
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500 dark:text-zinc-400">
                    {officialUrl && (
                      <a
                        href={officialUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-indigo-700 dark:text-indigo-300 hover:underline"
                      >
                        Official Portal <ExternalLink size={11} />
                      </a>
                    )}
                    {aggregatorUrl && aggregatorUrl !== officialUrl && (
                      <a
                        href={aggregatorUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-slate-600 dark:text-zinc-400 hover:text-indigo-700 dark:hover:text-indigo-200 hover:underline"
                      >
                        Aggregator Listing <ExternalLink size={11} />
                      </a>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!canEdit || archivingId === opp.id}
                      onClick={() => void handleToggleArchive(opp)}
                      className="h-7 gap-1 px-2.5 text-[11px]"
                    >
                      <Archive size={12} />
                      {opp.archived_at ? "Restore" : "Archive"}
                    </Button>
                    {canDelete &&
                      (confirmDeleteId === opp.id ? (
                        <div className="flex items-center gap-1">
                          <Button
                            variant="destructive"
                            size="sm"
                            disabled={deletingId === opp.id}
                            onClick={() => void handleDelete(opp)}
                            className="h-7 px-2.5 text-[11px]"
                          >
                            Confirm Delete
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setConfirmDeleteId(null)}
                            className="h-7 px-2 text-[11px]"
                          >
                            Cancel
                          </Button>
                        </div>
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setConfirmDeleteId(opp.id)}
                          className="h-7 gap-1 px-2.5 text-[11px] text-rose-700 dark:text-rose-300 hover:border-rose-200 hover:bg-rose-50 dark:hover:bg-rose-500/15"
                        >
                          <Trash2 size={12} />
                          Delete
                        </Button>
                      ))}
                  </div>
                </div>
              </div>
            ) : inspectorTab === "fit" ? (
              (() => {
                const allClauses: RfpRequirementClause[] = Array.isArray(opp.requirement_clauses_json)
                  ? opp.requirement_clauses_json
                  : [];
                const directClauses = allClauses.filter((c) => c.fit_status === "direct_fit");
                const partialClauses = allClauses.filter((c) => c.fit_status === "partial_cosell");
                const adjacentClauses = allClauses.filter((c) => c.fit_status === "adjacent_discovery");
                const outClauses = allClauses.filter((c) => c.fit_status === "out_of_scope");
                const visibleClauses =
                  clauseFilter === "all"
                    ? allClauses
                    : allClauses.filter((c) => c.fit_status === clauseFilter);
                const docsList = detail?.documents ?? [];
                const deepSummary = opp.deep_analysis_summary_json ?? {};
                const pagesRead = deepSummary.pages_read ?? docsList.reduce((acc, d) => acc + (d.page_count || 0), 0);
                const isAnalyzingThis = analyzingProposalId === opp.id;
                const isUploadingThis = uploadingProposalId === opp.id;

                const fitStatusStyle = (status?: ClauseFitStatus) => {
                  switch (status) {
                    case "direct_fit":
                      return {
                        label: "Direct Fit",
                        badge: "border-emerald-200 dark:border-emerald-500/25 bg-emerald-50 dark:bg-emerald-500/12 text-emerald-800 dark:text-emerald-300",
                        box: "border-emerald-200/80 dark:border-emerald-500/25 bg-emerald-50/40 dark:bg-emerald-500/10",
                      };
                    case "partial_cosell":
                      return {
                        label: "Partial / Co-Sell",
                        badge: "border-amber-200 dark:border-amber-500/25 bg-amber-50 dark:bg-amber-500/12 text-amber-800 dark:text-amber-300",
                        box: "border-amber-200/80 dark:border-amber-500/25 bg-amber-50/40 dark:bg-amber-500/10",
                      };
                    case "adjacent_discovery":
                      return {
                        label: "Adjacent",
                        badge: "border-indigo-200 dark:border-indigo-500/30 bg-indigo-50 dark:bg-indigo-500/12 text-indigo-800 dark:text-indigo-200",
                        box: "border-indigo-200/80 dark:border-indigo-500/30 bg-indigo-50/40 dark:bg-indigo-500/10",
                      };
                    case "out_of_scope":
                      return {
                        label: "Out of Scope",
                        badge: "border-slate-200 dark:border-zinc-800 bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-400",
                        box: "border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-[#17171B]",
                      };
                    default:
                      return {
                        label: "Requirement",
                        badge: "border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] text-slate-700 dark:text-zinc-300",
                        box: "border-slate-200 dark:border-zinc-800 bg-slate-50/50 dark:bg-[#17171B]/80",
                      };
                  }
                };

                return (
              <div className="space-y-4">
                <section className="space-y-2 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-[#17171B] p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                      MeshDefend Fit Verdict
                    </span>
                    <span
                      className={`text-sm font-semibold tabular-nums ${
                        opp.fit_score >= 70 ? "text-emerald-700 dark:text-emerald-300" : "text-slate-900 dark:text-zinc-100"
                      }`}
                    >
                      {opp.fit_score} / 100
                    </span>
                  </div>
                  <p className="leading-relaxed text-slate-800 dark:text-zinc-200">
                    {cleanRfpFitText(opp.meshdefend_fit_analysis) || "Automated fit analysis unavailable."}
                  </p>
                </section>

                {/* Proposal Reader Controls & Document Coverage */}
                <section className="space-y-2.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                        <FileText size={12} />
                        Proposal Reader &amp; Point-by-Point Fit
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500 dark:text-zinc-400">
                        {opp.deep_analysis_status === "completed"
                          ? `${deepSummary.docs_read || docsList.length || 1} doc(s) · ${pagesRead} pages read · ${allClauses.length} clauses mapped`
                          : opp.deep_analysis_status === "ocr_needed"
                            ? "Scanned PDF detected (<40 chars/page) — upload an OCR PDF or DOCX for full clause reading."
                            : opp.deep_analysis_status === "blocked"
                              ? "Portal CAPTCHA/Auth blocked automatic download — upload tender PDF directly to inspect clauses."
                              : "Run Deep Read to download official solicitation attachments and map each proposal point to MeshDefend."}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={!canEdit || isUploadingThis}
                        onClick={() => proposalFileInputRef.current?.click()}
                        className="h-7 gap-1 px-2.5 text-[11px]"
                      >
                        {isUploadingThis ? <Loader2 size={11} className="animate-spin" /> : <Upload size={11} />}
                        {isUploadingThis ? "Uploading..." : "Upload PDF/DOCX"}
                      </Button>
                      <Button
                        size="sm"
                        disabled={!canEdit || isAnalyzingThis}
                        onClick={() => void handleAnalyzeProposal(opp, true)}
                        className="h-7 gap-1 bg-slate-900 dark:bg-white px-2.5 text-[11px] text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200"
                      >
                        {isAnalyzingThis ? <Loader2 size={11} className="animate-spin" /> : <Sparkles size={11} />}
                        {isAnalyzingThis
                          ? "Reading Proposal..."
                          : opp.deep_analysis_status === "completed"
                            ? "Re-read Proposal"
                            : "Deep Read Proposal"}
                      </Button>
                    </div>
                  </div>

                  {(() => {
                    const dlInfo = getDownloadTargets(opp, docsList);
                    if (dlInfo.docTargets.length === 0 && dlInfo.attachmentTargets.length === 0) return null;
                    return (
                      <div className="flex flex-wrap gap-1.5 border-t border-slate-100 dark:border-zinc-800/70 pt-2">
                        {dlInfo.docTargets.map(({ doc, key, href, filename, canDownload }) => {
                          const isBusy = downloadingDocKey === key;
                          return (
                            <div
                              key={doc.id}
                              className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-medium ${
                                doc.fetch_status === "fetched"
                                  ? "border-emerald-200 dark:border-emerald-500/25 bg-emerald-50 dark:bg-emerald-500/12 text-emerald-800 dark:text-emerald-300"
                                  : doc.fetch_status === "ocr_needed" || doc.fetch_status === "blocked_captcha"
                                    ? "border-amber-200 dark:border-amber-500/25 bg-amber-50 dark:bg-amber-500/12 text-amber-900 dark:text-amber-200"
                                    : "border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] text-slate-600 dark:text-zinc-400"
                              }`}
                              title={doc.fetch_error || doc.source_url}
                            >
                              <FileText size={10} />
                              <span className="max-w-[180px] truncate">{doc.filename || doc.doc_role}</span>
                              {doc.page_count > 0 && <span>· {doc.page_count}p</span>}
                              {doc.fetch_status === "ocr_needed" && <span>(OCR needed)</span>}
                              {doc.fetch_status === "blocked_captcha" && <span>(CAPTCHA)</span>}
                              {doc.fetch_status === "skipped_auth" && <span>(Auth gated)</span>}
                              {doc.fetch_status === "failed" && (
                                <span>{/password/i.test(doc.fetch_error) ? "(Password PDF)" : "(Unavailable)"}</span>
                              )}
                              {canDownload && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleDownloadDocument(href, filename, key)}
                                  className="ml-0.5 inline-flex items-center gap-0.5 rounded border border-slate-200/80 dark:border-zinc-800 bg-white dark:bg-[#111114] px-1.5 py-0.5 font-medium text-slate-800 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-900"
                                  title={`Download ${filename}`}
                                >
                                  {isBusy ? (
                                    <Loader2 size={9} className="animate-spin" />
                                  ) : (
                                    <Download size={9} />
                                  )}
                                  Download
                                </button>
                              )}
                            </div>
                          );
                        })}
                        {dlInfo.attachmentTargets.map((att) => {
                          const isBusy = downloadingDocKey === att.key;
                          return (
                            <button
                              key={att.key}
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleDownloadDocument(att.href, att.filename, att.key)}
                              className="inline-flex items-center gap-1 rounded border border-indigo-200 dark:border-indigo-500/30 bg-indigo-50/70 dark:bg-indigo-500/12 px-2 py-0.5 text-[10px] font-medium text-indigo-800 dark:text-indigo-200 hover:bg-indigo-100/80 dark:hover:bg-indigo-500/25"
                              title={`Download shared file: ${att.filename}`}
                            >
                              {isBusy ? (
                                <Loader2 size={10} className="animate-spin" />
                              ) : (
                                <Download size={10} />
                              )}
                              <span className="max-w-[180px] truncate">{att.filename}</span>
                            </button>
                          );
                        })}
                      </div>
                    );
                  })()}

                  {allClauses.length > 0 ? (
                    <div className="space-y-2.5 border-t border-slate-100 dark:border-zinc-800/70 pt-2.5">
                      <div className="flex flex-wrap gap-1.5">
                        {(
                          [
                            { key: "all", label: `All (${allClauses.length})`, count: allClauses.length },
                            { key: "direct_fit", label: `Direct Fit (${directClauses.length})`, count: directClauses.length },
                            { key: "partial_cosell", label: `Partial / Co-Sell (${partialClauses.length})`, count: partialClauses.length },
                            { key: "adjacent_discovery", label: `Adjacent (${adjacentClauses.length})`, count: adjacentClauses.length },
                            { key: "out_of_scope", label: `Out of Scope (${outClauses.length})`, count: outClauses.length },
                          ] as const
                        )
                          .filter((f) => f.key === "all" || f.count > 0)
                          .map((f) => (
                            <button
                              key={f.key}
                              type="button"
                              onClick={() => setClauseFilter(f.key)}
                              className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                                clauseFilter === f.key
                                  ? "border-slate-900 dark:border-white bg-slate-900 dark:bg-white text-white dark:text-zinc-950"
                                  : "border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800"
                              }`}
                            >
                              {f.label}
                            </button>
                          ))}
                      </div>

                      <div className="space-y-2">
                        {visibleClauses.map((cl, idx) => {
                          const st = fitStatusStyle(cl.fit_status);
                          const qKey = `${cl.clause_id || idx}-${idx}`;
                          const quoteOpen = Boolean(expandedQuotes[qKey]);
                          const firstCitation = cl.citations?.[0];
                          const quoteText = firstCitation?.quote || "";

                          return (
                            <div
                              key={qKey}
                              className="space-y-2 rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-3"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-1.5">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${st.badge}`}>
                                    {st.label}
                                  </span>
                                  <span className="font-mono text-[10px] font-semibold text-slate-700 dark:text-zinc-300">
                                    {cl.section_ref || cl.clause_id}
                                  </span>
                                  {cl.page_number ? (
                                    <span className="rounded bg-slate-100 dark:bg-zinc-800 px-1.5 py-0.5 text-[10px] text-slate-600 dark:text-zinc-400">
                                      p. {cl.page_number}
                                    </span>
                                  ) : null}
                                  {cl.mandatory && (
                                    <span className="text-[10px] font-medium text-rose-700 dark:text-rose-300">Mandatory</span>
                                  )}
                                </div>
                                {cl.quote_verified && (
                                  <span className="inline-flex items-center gap-0.5 text-[10px] text-emerald-700 dark:text-emerald-300">
                                    <Check size={10} /> Verified quote
                                  </span>
                                )}
                              </div>

                              <div className="text-xs font-medium leading-relaxed text-slate-900 dark:text-zinc-100">
                                {cl.requirement}
                              </div>

                              {(cl.how_meshdefend_fits || (cl.matched_capabilities?.length ?? 0) > 0) && (
                                <div className={`space-y-1.5 rounded border p-2.5 ${st.box}`}>
                                  <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-600 dark:text-zinc-400">
                                    How MeshDefend Fits This Point
                                  </div>
                                  {cl.how_meshdefend_fits && (
                                    <p className="text-[11px] leading-relaxed text-slate-800 dark:text-zinc-200">
                                      {cl.how_meshdefend_fits}
                                    </p>
                                  )}
                                  {(cl.matched_capabilities?.length ?? 0) > 0 && (
                                    <div className="flex flex-wrap gap-1 pt-0.5">
                                      {cl.matched_capabilities!.map((cap) => (
                                        <span
                                          key={cap}
                                          className="rounded-full border border-indigo-200 dark:border-indigo-500/30 bg-white dark:bg-[#111114] px-2 py-0.5 text-[10px] font-medium text-indigo-900 dark:text-indigo-200"
                                        >
                                          {cap}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                  {cl.gap_or_boundary && (
                                    <div className="flex items-start gap-1 pt-0.5 text-[11px] text-amber-900 dark:text-amber-200">
                                      <AlertTriangle size={11} className="mt-0.5 shrink-0" />
                                      <span>Boundary / Gap: {cl.gap_or_boundary}</span>
                                    </div>
                                  )}
                                </div>
                              )}

                              {quoteText && (
                                <div>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setExpandedQuotes((prev) => ({ ...prev, [qKey]: !prev[qKey] }))
                                    }
                                    className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-200"
                                  >
                                    {quoteOpen ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
                                    {quoteOpen ? "Hide proposal excerpt" : "View proposal excerpt"}
                                    {firstCitation?.page_or_section ? ` (${firstCitation.page_or_section})` : ""}
                                  </button>
                                  {quoteOpen && (
                                    <blockquote className="mt-1.5 border-l-2 border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-[#17171B] px-2.5 py-1.5 text-[11px] italic leading-relaxed text-slate-700 dark:text-zinc-300">
                                      &ldquo;{quoteText}&rdquo;
                                    </blockquote>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-md border border-dashed border-slate-200 dark:border-zinc-800 bg-slate-50/50 dark:bg-[#17171B]/80 p-3 text-center text-[11px] text-slate-500 dark:text-zinc-400">
                      No itemized clauses extracted yet. Click <strong>Deep Read Proposal</strong> above to fetch official pages/PDFs and map each point to MeshDefend.
                    </div>
                  )}
                </section>

                {opp.outreach_rationale && (
                  <section className="space-y-1 rounded-lg border border-slate-200 dark:border-zinc-800 p-3.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                      Recommended Approach
                    </div>
                    <p className="leading-relaxed text-slate-700 dark:text-zinc-300">{opp.outreach_rationale}</p>
                  </section>
                )}

                {(opp.technical_eligibility_risks ||
                  (opp.eligibility_flags && opp.eligibility_flags.length > 0)) && (
                  <section className="space-y-2 rounded-lg border border-slate-200 dark:border-zinc-800 p-3.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                      Key Requirements &amp; Eligibility Risks
                    </div>
                    {opp.technical_eligibility_risks && (
                      <p className="leading-relaxed text-slate-700 dark:text-zinc-300">{opp.technical_eligibility_risks}</p>
                    )}
                    {opp.eligibility_flags && opp.eligibility_flags.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {opp.eligibility_flags.map((flag) => (
                          <span
                            key={flag}
                            className="rounded border border-amber-200 dark:border-amber-500/25 bg-amber-50 dark:bg-amber-500/12 px-2 py-0.5 text-[11px] text-amber-900 dark:text-amber-200"
                          >
                            {formatEligibilityFlag(flag)}
                          </span>
                        ))}
                      </div>
                    )}
                  </section>
                )}

                <section className="space-y-2 rounded-lg border border-slate-200 dark:border-zinc-800 p-3.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                    Buyer Contacts
                  </div>
                  {verifiedContacts.length > 0 ? (
                    <div className="space-y-2">
                      {verifiedContacts.map((c, idx) => (
                        <div
                          key={`v-${idx}`}
                          className="rounded-md border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-[#17171B] px-3 py-2"
                        >
                          <div className="font-medium text-slate-900 dark:text-zinc-100">{c.name}</div>
                          {c.role && <div className="text-[11px] text-slate-500 dark:text-zinc-400">{c.role}</div>}
                          <div className="mt-1 flex flex-wrap gap-3 text-[11px]">
                            {c.email && (
                              <a href={`mailto:${c.email}`} className="text-indigo-700 dark:text-indigo-300 hover:underline">
                                {c.email}
                              </a>
                            )}
                            {c.phone && <span className="text-slate-600 dark:text-zinc-400">{c.phone}</span>}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-slate-500 dark:text-zinc-400">
                      No direct procurement email listed. Submit clarifications through the official notice portal.
                    </p>
                  )}
                </section>

                <section className="space-y-2.5 rounded-lg border border-slate-200 dark:border-zinc-800 p-3.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                    Route Override &amp; Analyst Notes
                  </div>
                  <select
                    value={editFitRoute}
                    disabled={!canEdit}
                    onChange={(e) => setEditFitRoute(e.target.value)}
                    className="h-8 w-full rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2.5 text-xs text-slate-800 dark:text-zinc-200"
                  >
                    <option value="DIRECT_BID">Direct Bid</option>
                    <option value="MSP_PARTNER_COSELL">MSP Partner Co-Sell</option>
                    <option value="RESELLER_ADJACENCY">Reseller Adjacency</option>
                    <option value="ARCHIVED_NO_FIT">Low Fit</option>
                  </select>
                  <textarea
                    rows={3}
                    disabled={!canEdit}
                    value={editNotes}
                    onChange={(e) => setEditNotes(e.target.value)}
                    placeholder="Write your notes on this opportunity..."
                    className="w-full rounded-md border border-slate-200 dark:border-zinc-800 p-2.5 text-xs text-slate-800 dark:text-zinc-200"
                  />
                  {metaDirty && (
                    <div className="flex justify-end">
                      <Button
                        size="sm"
                        disabled={!canEdit || savingMeta}
                        onClick={() => void handleSaveMeta(opp)}
                        className="h-7 bg-slate-900 dark:bg-white px-3 text-xs text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200"
                      >
                        {savingMeta && <Loader2 size={11} className="mr-1 animate-spin" />}
                        Save Changes
                      </Button>
                    </div>
                  )}
                </section>
              </div>
              );
              })()
            ) : (
              <div className="space-y-4">
                <section className="space-y-2.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-[#17171B] p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                      Outreach Brief Generator
                    </span>
                    <Link
                      href={`/super-intelligence?q=${encodeURIComponent(`${opp.buyer_org} ${opp.opportunity_title}`)}`}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-700 dark:text-indigo-300 hover:underline"
                    >
                      <Sparkles size={11} /> Ask AI
                    </Link>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                    Generate a tailored executive summary and qualification brief for this opportunity.
                  </p>
                  <Button
                    size="sm"
                    disabled={!canEdit || draftingBriefId === opp.id}
                    onClick={() => void handleDraftBrief(opp)}
                    className="bg-slate-900 dark:bg-white text-xs text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200"
                  >
                    {draftingBriefId === opp.id && <Loader2 size={12} className="mr-1 animate-spin" />}
                    Generate Outreach Brief
                  </Button>
                </section>

                {(detail?.briefs ?? []).length > 0 && (
                  <div className="space-y-3">
                    {detail!.briefs.map((brief) => (
                      <div key={brief.id} className="space-y-2 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-3.5">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="font-semibold text-slate-900 dark:text-zinc-100">{brief.title}</div>
                            <div className="mt-0.5 text-[11px] text-slate-500 dark:text-zinc-400">
                              {routeLabel(brief.target_route)} · {brief.status}
                            </div>
                          </div>
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-7 gap-1 px-2 text-[11px]"
                            onClick={() => {
                              void navigator.clipboard?.writeText(brief.draft_body || brief.executive_summary);
                              setCopiedBriefId(brief.id);
                              window.setTimeout(() => setCopiedBriefId(null), 2000);
                            }}
                          >
                            {copiedBriefId === brief.id ? <Check size={11} /> : <Copy size={11} />}
                            {copiedBriefId === brief.id ? "Copied" : "Copy"}
                          </Button>
                        </div>

                        {brief.executive_summary && (
                          <p className="text-[11px] leading-relaxed text-slate-700 dark:text-zinc-300">{brief.executive_summary}</p>
                        )}

                        {brief.draft_body && (
                          <pre className="max-h-56 overflow-y-auto whitespace-pre-wrap rounded border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] p-2.5 font-sans text-[11px] leading-relaxed text-slate-800 dark:text-zinc-200">
                            {brief.draft_body}
                          </pre>
                        )}

                        {Array.isArray(brief.eligibility_checklist) && brief.eligibility_checklist.length > 0 && (
                          <ul className="space-y-1 pt-1">
                            {brief.eligibility_checklist.map((item, idx) => {
                              const parsed = renderChecklistText(item);
                              return (
                                <li key={idx} className="text-[11px] text-slate-600 dark:text-zinc-400">
                                  {parsed.met === true ? "✓ " : parsed.met === false ? "! " : "• "}
                                  {parsed.text}
                                  {parsed.note ? ` — ${parsed.note}` : ""}
                                </li>
                              );
                            })}
                          </ul>
                        )}

                        {Array.isArray(brief.citations_json) && brief.citations_json.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {brief.citations_json.map((cit: RfpCitationSpan, idx: number) => {
                              const u = safeExternalUrl(cit.source_url);
                              return u ? (
                                <a
                                  key={idx}
                                  href={u}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-zinc-800 px-1.5 py-0.5 text-[10px] text-indigo-700 dark:text-indigo-300 hover:underline"
                                >
                                  {cit.source_label || cit.page_or_section || "Source"}
                                  <ExternalLink size={9} />
                                </a>
                              ) : null;
                            })}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                <section className="space-y-2.5 border-t border-slate-100 dark:border-zinc-800/70 pt-4">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                    Team Comments ({comments.length})
                  </div>
                  {comments.length > 0 && (
                    <div className="space-y-2">
                      {comments.map((c) => (
                        <div key={c.id} className="rounded-md bg-slate-50 dark:bg-[#17171B] px-3 py-2">
                          <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-zinc-400">
                            <span className="font-medium text-slate-700 dark:text-zinc-300">{c.authorName}</span>
                            <span>{formatUtcDate(c.createdAt)}</span>
                          </div>
                          <p className="mt-1 whitespace-pre-line text-slate-800 dark:text-zinc-200">{c.body}</p>
                        </div>
                      ))}
                    </div>
                  )}
                  {canEdit && (
                    <form onSubmit={(e) => void handlePostComment(e)} className="flex gap-1.5">
                      <input
                        type="text"
                        value={commentDraft}
                        onChange={(e) => setCommentDraft(e.target.value)}
                        placeholder="Add a comment for your team..."
                        className="h-8 flex-1 rounded-md border border-slate-200 dark:border-zinc-800 px-2.5 text-xs focus:border-slate-400 dark:focus:border-zinc-600 focus:outline-none"
                      />
                      <Button
                        type="submit"
                        size="sm"
                        variant="outline"
                        disabled={postingComment || !commentDraft.trim()}
                      >
                        {postingComment ? <Loader2 size={12} className="animate-spin" /> : <Send size={12} />}
                      </Button>
                    </form>
                  )}
                </section>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="flex flex-col bg-[#F9FAFB] dark:bg-[#09090B] px-3 py-2.5 sm:px-5 sm:py-3 lg:h-screen lg:overflow-hidden">
      <div className="mx-auto flex w-full max-w-[1620px] min-h-0 flex-1 flex-col gap-2.5">
        <input
          ref={xlsxInputRef}
          type="file"
          accept=".xlsx,.xls"
          className="hidden"
          onChange={(e) => void handleXlsxUpload(e)}
        />
        <input
          ref={proposalFileInputRef}
          type="file"
          accept=".pdf,.docx,.xlsx,.txt"
          className="hidden"
          onChange={(e) => void handleProposalFileUpload(e)}
        />

        {/* COMPACT SINGLE-ROW EXECUTIVE HEADER (Main Card covers 80%+) */}
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 dark:border-zinc-800 pb-2.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1
              title="Verified government & enterprise IT opportunities across US, India & Indonesia."
              className="text-[15px] font-semibold tracking-tight text-slate-900 dark:text-zinc-100"
            >
              RFP Radar
            </h1>

            <span aria-hidden="true" className="hidden h-4 w-px bg-slate-200 dark:bg-zinc-800 sm:block" />

            <nav aria-label="RFP Radar Views" className="flex flex-wrap items-center gap-1 text-xs">
              {[
                { id: "opportunities" as const, label: "Opportunities" },
                { id: "saved" as const, label: "Saved" },
                {
                  id: "sources" as const,
                  label: sources.length > 0 ? `Sources (${activeSourcesCount}/${sources.length})` : "Sources",
                },
              ].map((t) => {
                const active = subTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      setSubTab(t.id);
                      setOffset(0);
                    }}
                    className={`inline-flex h-7.5 cursor-pointer items-center rounded-lg border px-2.5 text-xs font-medium transition-colors ${
                      active
                        ? "border-indigo-200/90 bg-[#EEF2FF] text-[#4F46E5] dark:border-indigo-500/35 dark:bg-indigo-500/15 dark:text-indigo-300"
                        : "border-transparent text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-zinc-400 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-100"
                    }`}
                  >
                    {t.label}
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              variant="outline"
              size="sm"
              onClick={handleRefreshFeed}
              disabled={refreshingFeed}
              className="h-8 gap-1.5 bg-white dark:bg-[#111114] px-2.5 text-xs"
            >
              {refreshingFeed ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
              Refresh
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={!canEdit || importingXlsx}
              onClick={() => xlsxInputRef.current?.click()}
              className="h-8 gap-1.5 bg-white dark:bg-[#111114] px-2.5 text-xs"
            >
              <FileUp size={13} />
              {importingXlsx ? "Importing..." : "Import"}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={handleExportXlsx}
              className="h-8 gap-1.5 bg-white dark:bg-[#111114] px-2.5 text-xs"
            >
              <Download size={13} />
              Export
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={!canEdit}
              onClick={() => setTrackModalOpen(true)}
              className="h-8 gap-1.5 bg-white dark:bg-[#111114] px-2.5 text-xs"
            >
              <Plus size={13} /> Track URL
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={!canEdit || startingReread || Boolean(rereadJob?.running)}
              onClick={() => void handleReReadAllProposals()}
              className="h-8 gap-1.5 bg-white dark:bg-[#111114] px-2.5 text-xs"
              title="Re-read all open RFP proposals, attachments, and clause fit scores"
            >
              {startingReread || rereadJob?.running ? (
                <Loader2 size={13} className="animate-spin" />
              ) : (
                <Sparkles size={13} />
              )}
              {rereadJob?.running
                ? `Re-reading ${rereadJob.processed}/${rereadJob.total}`
                : "Re-read"}
            </Button>
            <Button
              size="sm"
              disabled={!canEdit || syncing}
              onClick={() => void handleSync()}
              className="h-8 gap-1.5 bg-slate-900 dark:bg-white px-3 text-xs text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200"
            >
              {syncing ? <Loader2 size={13} className="animate-spin" /> : <Clock size={13} />}
              {syncing
                ? "Syncing..."
                : filters.country === "ALL"
                  ? "Sync Portals"
                  : `Sync ${filters.country}`}
            </Button>
          </div>
        </header>

        {isPreview && (
          <div className="shrink-0 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-3 py-1.5 text-xs text-slate-600 dark:text-zinc-400">
            Preview mode — sign in to sync portals, bookmark, or edit opportunities.
          </div>
        )}

        {rereadJob?.running && (
          <div className="flex shrink-0 items-center justify-between gap-3 rounded-lg border border-indigo-200 dark:border-indigo-500/30 bg-indigo-50 dark:bg-indigo-500/12 px-3 py-1.5 text-xs text-indigo-900 dark:text-indigo-200">
            <div className="flex min-w-0 items-center gap-2">
              <Loader2 size={13} className="shrink-0 animate-spin text-indigo-600 dark:text-indigo-300" />
              <span className="truncate">
                Re-reading open RFP proposals ({rereadJob.processed}/{rereadJob.total})
                {rereadJob.currentTitle ? ` · ${rereadJob.currentTitle}` : ""}
              </span>
            </div>
            <span className="shrink-0 font-medium text-indigo-700 dark:text-indigo-300">
              {rereadJob.total > 0 ? `${Math.round((rereadJob.processed / rereadJob.total) * 100)}%` : "0%"}
            </span>
          </div>
        )}

        {notice && (
          <div
            role="status"
            className={`flex shrink-0 items-center justify-between rounded-lg border px-3 py-1.5 text-xs ${
              notice.kind === "error"
                ? "border-rose-200 dark:border-rose-500/25 bg-rose-50 dark:bg-rose-500/12 text-rose-800 dark:text-rose-300"
                : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-slate-700 dark:text-zinc-300"
            }`}
          >
            <span>{notice.text}</span>
            <button type="button" onClick={() => setNotice(null)} className="ml-3 font-semibold">
              ×
            </button>
          </div>
        )}

        {/* COMPACT 1-LINE KPI STRIP */}
        <section aria-label="RFP Summary Counters" className="grid shrink-0 grid-cols-2 gap-2 lg:grid-cols-4">
          <button
            type="button"
            onClick={applyStrongFitShortcut}
            aria-pressed={subTab === "opportunities" && filters.strongFitOnly}
            className={`flex items-center justify-between gap-2 rounded-lg border bg-white dark:bg-[#111114] px-3 py-1.5 text-left transition-all hover:border-emerald-400 ${
              subTab === "opportunities" && filters.strongFitOnly
                ? "border-emerald-600 ring-1 ring-emerald-500/30"
                : "border-slate-200/85 dark:border-zinc-800"
            }`}
          >
            <span className="truncate text-[11px] font-medium text-slate-500 dark:text-zinc-400">Strong fit &amp; partner</span>
            <span className="flex shrink-0 items-baseline gap-1.5">
              <span className="text-sm font-semibold tabular-nums text-emerald-800 dark:text-emerald-300">
                {(kpis.partnerAndHighFit ?? 0).toLocaleString()}
              </span>
              <span className="hidden xl:inline text-[10px] text-slate-400 dark:text-zinc-500">70+</span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => applyQueueShortcut("all_open")}
            className={`flex items-center justify-between gap-2 rounded-lg border bg-white dark:bg-[#111114] px-3 py-1.5 text-left transition-all hover:border-amber-400 ${
              subTab === "opportunities" &&
              queueView === "all_open" &&
              !filters.goodFitsOnly &&
              !filters.strongFitOnly &&
              filters.deadline === "ALL"
                ? "border-slate-900 dark:border-zinc-500 ring-1 ring-slate-900/20 dark:ring-zinc-500/30"
                : "border-slate-200/85 dark:border-zinc-800"
            }`}
          >
            <span className="truncate text-[11px] font-medium text-slate-500 dark:text-zinc-400">Open RFPs</span>
            <span className="text-sm font-semibold tabular-nums text-amber-800 dark:text-amber-300">
              {(kpis.activeOpen ?? 0).toLocaleString()}
            </span>
          </button>

          <button
            type="button"
            onClick={applyClosingSoonShortcut}
            aria-pressed={subTab === "opportunities" && filters.deadline === "7D"}
            className={`flex items-center justify-between gap-2 rounded-lg border bg-white dark:bg-[#111114] px-3 py-1.5 text-left transition-all hover:border-indigo-400 ${
              subTab === "opportunities" && filters.deadline === "7D"
                ? "border-indigo-600 ring-1 ring-indigo-500/30 dark:border-indigo-400 dark:ring-indigo-400/30"
                : "border-slate-200/85 dark:border-zinc-800"
            }`}
          >
            <span className="truncate text-[11px] font-medium text-slate-500 dark:text-zinc-400">Closing ≤ 7d</span>
            <span className="flex shrink-0 items-baseline gap-1.5">
              <span className="text-sm font-semibold tabular-nums text-slate-900 dark:text-zinc-100">
                {(kpis.closingSoon7d ?? 0).toLocaleString()}
              </span>
              <span className="hidden xl:inline text-[10px] text-slate-400 dark:text-zinc-500">
                {kpis.lateDiscoveryClosingSoon ?? 0} urgent
              </span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => setSubTab("sources")}
            className={`flex items-center justify-between gap-2 rounded-lg border bg-white dark:bg-[#111114] px-3 py-1.5 text-left transition-all hover:border-indigo-400 ${
              subTab === "sources" ? "border-indigo-600 ring-1 ring-indigo-500/30" : "border-slate-200/85 dark:border-zinc-800"
            }`}
          >
            <span className="truncate text-[11px] font-medium text-slate-500 dark:text-zinc-400">Official portals</span>
            <span className="flex shrink-0 items-baseline gap-1.5">
              <span className="text-sm font-semibold tabular-nums text-indigo-900 dark:text-indigo-200">
                {(kpis.primaryVerified ?? 0).toLocaleString()}
              </span>
              <span className="hidden xl:inline text-[10px] text-slate-400 dark:text-zinc-500">verified</span>
            </span>
          </button>
        </section>

        {/* UNIFIED MAIN CARD CONTAINER (80%+ Viewport Coverage with Internal Scroll) */}
        {subTab !== "sources" ? (
          <section
            aria-label="RFP opportunities table"
            className="flex min-h-[460px] flex-1 flex-col overflow-hidden rounded-xl border border-slate-200/85 dark:border-zinc-800 bg-white dark:bg-[#111114] shadow-[0_1px_2px_rgba(15,23,42,0.03)] lg:min-h-0"
          >
            {/* Unified Compact Filter + Queue Strip inside Main Card */}
            <div className="shrink-0 space-y-2 border-b border-slate-100 dark:border-zinc-800/80 px-3 py-2">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {subTab === "opportunities" && (
                  <div className="flex flex-wrap items-center gap-1">
                    {[
                      { id: "all_open" as const, label: "All Open" },
                      { id: "good_fits" as const, label: "Good Fits" },
                      { id: "direct_bid" as const, label: "Direct Bid" },
                      { id: "msp_partner" as const, label: "MSP Partner" },
                      { id: "all" as const, label: "Include Closed" },
                    ].map((q) => (
                      <button
                        key={q.id}
                        type="button"
                        onClick={() => applyQueueShortcut(q.id)}
                        className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                          queueView === q.id
                            ? "border-slate-900 dark:border-white bg-slate-900 dark:bg-white text-white dark:text-zinc-950"
                            : "border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] text-slate-600 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800"
                        }`}
                      >
                        {q.label}
                      </button>
                    ))}
                  </div>
                )}

                {opportunities.length > 0 && (
                  <div className="ml-auto flex items-center gap-2 text-[11px] text-slate-500 dark:text-zinc-400">
                    <span>
                      <strong className="font-semibold text-slate-900 dark:text-zinc-100">
                        {pageStart.toLocaleString()}–{pageEnd.toLocaleString()}
                      </strong>{" "}
                      / {totalCount.toLocaleString()}
                    </span>
                    {totalPages > 1 && (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setOffset(Math.max(0, offset - PAGE_LIMIT))}
                          disabled={currentPage <= 1}
                          aria-label="Previous page"
                          className="grid size-6.5 place-items-center rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] disabled:opacity-40"
                        >
                          <ChevronLeft size={12} />
                        </button>
                        {buildPageNumbers(currentPage, totalPages).map((item, i) =>
                          item === "ellipsis" ? (
                            <span key={`el-${i}`} className="px-0.5 text-slate-400 dark:text-zinc-500">
                              …
                            </span>
                          ) : (
                            <button
                              key={item}
                              type="button"
                              onClick={() => setOffset((item - 1) * PAGE_LIMIT)}
                              className={`grid h-6.5 min-w-6.5 place-items-center rounded-md px-1 text-[11px] font-medium ${
                                item === currentPage
                                  ? "bg-[#EEF2FF] dark:bg-indigo-500/15 text-[#4F46E5] dark:text-indigo-300 font-semibold"
                                  : "border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-900"
                              }`}
                            >
                              {item}
                            </button>
                          ),
                        )}
                        <button
                          type="button"
                          onClick={() => setOffset(offset + PAGE_LIMIT)}
                          disabled={currentPage >= totalPages}
                          aria-label="Next page"
                          className="grid size-6.5 place-items-center rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] disabled:opacity-40"
                        >
                          <ChevronRight size={12} />
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <div className="relative min-w-[200px] flex-1">
                  <Search
                    size={13}
                    className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-zinc-500"
                  />
                  <input
                    value={filters.q}
                    onChange={(e) => updateFilter("q", e.target.value)}
                    placeholder="Search buyer org, opportunity title, notice ID, or tech..."
                    className="h-7.5 w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-[#17171B] pl-8 pr-2.5 text-xs focus:border-indigo-500 focus:bg-white dark:focus:bg-[#111114] focus:outline-none"
                  />
                </div>

                <select
                  aria-label="Filter by Country"
                  value={filters.country}
                  onChange={(e) => updateFilter("country", e.target.value as FiltersState["country"])}
                  className="h-7.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 text-[11.5px]"
                >
                  <option value="ALL">All Countries</option>
                  <option value="US">United States</option>
                  <option value="IN">India</option>
                  <option value="ID">Indonesia</option>
                </select>

                <select
                  aria-label="Filter by Procurement Route"
                  value={filters.route}
                  onChange={(e) => updateFilter("route", e.target.value as FiltersState["route"])}
                  className="h-7.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 text-[11.5px]"
                >
                  <option value="ALL">All Routes</option>
                  <option value="DIRECT_BID">Direct Bid</option>
                  <option value="MSP_PARTNER_COSELL">MSP Partner Co-Sell</option>
                  <option value="RESELLER_ADJACENCY">Reseller Adjacency</option>
                  <option value="ARCHIVED_NO_FIT">Low Fit</option>
                </select>

                <select
                  aria-label="Filter by Deadline"
                  value={filters.deadline}
                  onChange={(e) => updateFilter("deadline", e.target.value as DeadlineFilter)}
                  className="h-7.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 text-[11.5px]"
                >
                  <option value="ALL">All Deadlines</option>
                  <option value="3D">Urgent (≤ 3 days)</option>
                  <option value="7D">Closing within 7 days</option>
                  <option value="14D">Closing within 14 days</option>
                  <option value="30D">Closing within 30 days</option>
                  <option value="NO_DEADLINE">Open / No Deadline</option>
                  <option value="EXPIRED">Closed / Passed</option>
                </select>

                <button
                  type="button"
                  onClick={() => updateFilter("openOnly", !filters.openOnly)}
                  className={`h-7.5 rounded-lg border px-2.5 text-[11.5px] font-medium transition-colors ${
                    filters.openOnly
                      ? "border-slate-900 dark:border-white bg-slate-900 dark:bg-white text-white dark:text-zinc-950"
                      : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-slate-600 dark:text-zinc-400 hover:bg-slate-50 dark:hover:bg-zinc-900"
                  }`}
                >
                  Open Only
                </button>

                <button
                  type="button"
                  onClick={() => updateFilter("goodFitsOnly", !filters.goodFitsOnly)}
                  className={`h-7.5 rounded-lg border px-2.5 text-[11.5px] font-medium transition-colors ${
                    filters.goodFitsOnly
                      ? "border-slate-900 dark:border-white bg-slate-900 dark:bg-white text-white dark:text-zinc-950"
                      : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-slate-600 dark:text-zinc-400 hover:bg-slate-50 dark:hover:bg-zinc-900"
                  }`}
                >
                  Good Fits Only
                </button>

                {(hasNonDefaultFilters || activeFilterCount > 0) && (
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="inline-flex h-7.5 items-center gap-1 px-2 text-[11px] text-slate-500 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                  >
                    <RotateCcw size={11} /> Clear
                  </button>
                )}
              </div>
            </div>

            {/* FULL-WIDTH SCROLLABLE WORK QUEUE TABLE FILLING MAIN CARD */}
            {loading && opportunities.length === 0 ? (
              <div className="space-y-2 p-4">
                {Array.from({ length: 6 }).map((_, idx) => (
                  <div key={idx} className="h-14 animate-pulse rounded-lg bg-slate-100 dark:bg-zinc-800" />
                ))}
              </div>
            ) : opportunities.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center p-10 text-center text-xs">
                <Globe size={28} className="mx-auto text-slate-300 dark:text-zinc-600" />
                <p className="mt-2 text-sm font-semibold text-slate-800 dark:text-zinc-200">No opportunities match these filters</p>
                <p className="mx-auto mt-1 max-w-md text-slate-500 dark:text-zinc-400">
                  Try clearing filters or click Sync Portals to check US, India, and Indonesia feeds.
                </p>
                {hasNonDefaultFilters && (
                  <Button size="sm" variant="outline" onClick={resetFilters} className="mt-4">
                    Reset Filters
                  </Button>
                )}
              </div>
            ) : (
              <div className={`min-h-0 flex-1 overflow-auto feed-scrollbar transition-opacity ${filtering ? "opacity-65" : ""}`}>
                <table className="w-full min-w-[900px] table-fixed border-collapse text-left text-xs">
                  <thead className="sticky top-0 z-10 border-b border-slate-100 dark:border-zinc-800/70 bg-[#FAFAFB] dark:bg-[#17171B] text-[10.5px] font-semibold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
                      <tr>
                        <th className="w-[42px] px-1.5 py-2.5 text-center">Save</th>
                        <th className="w-[175px] xl:w-[200px] px-2.5 py-2.5">Buyer &amp; Portal</th>
                        <th className="w-auto px-3 py-2.5">Opportunity &amp; Scope</th>
                        <th className="w-[195px] xl:w-[225px] px-3 py-2.5">MeshDefend Fit</th>
                        <th className="w-[84px] px-2 py-2.5">Deadline</th>
                        <th className="w-[108px] px-2 py-2.5">Value / Method</th>
                        <th className="w-[136px] px-2 py-2.5 whitespace-nowrap">Claim</th>
                        <th className="w-[66px] px-2 py-2.5 text-center whitespace-nowrap">Notice</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/80">
                      {(() => {
                        const hlSet = petCtx?.highlightedIds;
                        const orderedOpps =
                          hlSet && hlSet.size > 0
                            ? [
                                ...opportunities.filter((o) => hlSet.has(o.id)),
                                ...opportunities.filter((o) => !hlSet.has(o.id)),
                              ]
                            : opportunities;
                        return orderedOpps.map((opp, idx) => {
                        const isSelected = drawerOpen && selectedId === opp.id;
                        const deadline = computeDeadlineBadge(opp, nowMs);
                        const fit = fitStyle(opp);
                        const primaryUrl =
                          safeExternalUrl(opp.official_source_url) ?? safeExternalUrl(opp.aggregator_url);
                        const tags = Array.isArray(opp.tech_tags) ? opp.tech_tags.slice(0, 3) : [];

                        const isSpotlighted = Boolean(petCtx?.highlightedIds.has(opp.id));
                        return (
                          <tr
                            key={opp.id}
                            data-pet-entity-id={opp.id}
                            onClick={(e) => {
                              const target = e.target as HTMLElement | null;
                              if (target?.closest("button,a,input,select")) return;
                              openOpportunityDrawer(opp);
                            }}
                            className={`cursor-pointer transition-colors duration-150 ${
                              isSpotlighted
                                ? `bg-orange-50/60 dark:bg-orange-950/25 ${PET_SPOTLIGHT_RING_CLASS}`
                                : isSelected
                                  ? "bg-indigo-50/55 dark:bg-indigo-500/12 shadow-[inset_3px_0_0_0_#4f46e5]"
                                  : "bg-white dark:bg-[#111114] hover:bg-slate-50/85 dark:hover:bg-zinc-900/70"
                            }`}
                          >
                            <td className="px-1.5 py-3 align-top text-center">
                              <button
                                type="button"
                                disabled={!canEdit || bookmarkBusyId === opp.id}
                                onClick={() => void handleToggleBookmark(opp)}
                                aria-label={opp.is_bookmarked ? `Unsave ${opp.buyer_org}` : `Save ${opp.buyer_org}`}
                                className="mt-0.5 text-slate-400 dark:text-zinc-500 transition-colors hover:text-amber-500"
                              >
                                <Bookmark
                                  size={14}
                                  className={opp.is_bookmarked ? "fill-amber-500 text-amber-500" : ""}
                                />
                              </button>
                            </td>

                            <td className="px-3 py-3 align-top">
                              <button
                                ref={(el) => {
                                  rowRefs.current.set(opp.id, el);
                                }}
                                type="button"
                                onClick={() => openOpportunityDrawer(opp)}
                                onKeyDown={(e) => {
                                  if (e.key === "ArrowDown" && orderedOpps[idx + 1]) {
                                    e.preventDefault();
                                    rowRefs.current.get(orderedOpps[idx + 1].id)?.focus();
                                  } else if (e.key === "ArrowUp" && orderedOpps[idx - 1]) {
                                    e.preventDefault();
                                    rowRefs.current.get(orderedOpps[idx - 1].id)?.focus();
                                  }
                                }}
                                className="group block w-full rounded text-left outline-none focus:outline-none focus-visible:outline-none"
                              >
                                <div className="flex items-center gap-1.5">
                                  <span className="shrink-0 rounded bg-slate-100 dark:bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700 dark:text-zinc-300">
                                    {opp.country}
                                  </span>
                                  <span className="truncate text-[13px] font-semibold text-slate-900 dark:text-zinc-100 group-hover:text-indigo-700 dark:group-hover:text-indigo-300 group-hover:underline">
                                    {opp.buyer_org}
                                  </span>
                                </div>
                                <div className="mt-1 truncate text-[11px] text-slate-500 dark:text-zinc-400">
                                  {friendlySourceTrust(opp.verification_tier)} · {opp.stable_notice_id}
                                </div>
                              </button>
                            </td>

                            <td className="px-3 py-3 align-top">
                              <div className="text-[13px] font-medium leading-snug text-slate-900 dark:text-zinc-100">
                                {opp.opportunity_title}
                              </div>
                              {(opp.buyer_need_summary || opp.requirements_verified) && (
                                <p className="mt-1 text-[12px] leading-[1.45] text-slate-600 dark:text-zinc-400 whitespace-normal break-words">
                                  {opp.buyer_need_summary ||
                                    cleanRfpScopeDisplay(opp.requirements_verified, opp.opportunity_title, opp.buyer_org)}
                                </p>
                              )}
                              {tags.length > 0 && (
                                <div className="mt-1.5 flex flex-wrap gap-1">
                                  {tags.map((tag) => (
                                    <span
                                      key={tag}
                                      className="rounded border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] px-1.5 py-0.5 text-[10px] text-slate-600 dark:text-zinc-400"
                                    >
                                      {tag}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </td>

                            <td className="px-3 py-3 align-top">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-semibold whitespace-nowrap ${fit.style}`}
                                >
                                  {fit.label}
                                </span>
                                <span className="text-[10.5px] font-medium text-slate-500 dark:text-zinc-400">
                                  {routeLabel(opp.fit_route)}
                                </span>
                              </div>
                              <p className="mt-1.5 text-[11.5px] leading-[1.45] text-slate-600 dark:text-zinc-400 whitespace-normal break-words">
                                {summarizeFitHook(opp)}
                              </p>
                              {Array.isArray(opp.matched_capabilities) && opp.matched_capabilities.length > 0 && (
                                <div className="mt-1.5 flex flex-wrap gap-1">
                                  {opp.matched_capabilities.slice(0, 2).map((cap) => (
                                    <span
                                      key={cap}
                                      className="rounded border border-indigo-200/80 dark:border-indigo-500/30 bg-indigo-50/70 dark:bg-indigo-500/12 px-1.5 py-0.5 text-[9.5px] font-medium text-indigo-800 dark:text-indigo-200"
                                    >
                                      {cap}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </td>

                            <td className="px-2 py-3 align-top">
                              <span
                                className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-semibold whitespace-nowrap ${deadlineBadgeClass(deadline.tone)}`}
                              >
                                {deadline.label}
                              </span>
                              <div className="mt-1 truncate text-[11px] text-slate-500 dark:text-zinc-400">
                                {formatUtcDate(opp.bid_deadline_utc)}
                              </div>
                            </td>

                            <td className="px-2 py-3 align-top">
                              <div
                                className="truncate text-[11.5px] font-medium text-slate-800 dark:text-zinc-200"
                                title={opp.budget_emd_text || "Not disclosed"}
                              >
                                {opp.budget_emd_text || "Not disclosed"}
                              </div>
                              <div className="mt-1 truncate text-[11px] text-slate-500 dark:text-zinc-400">
                                {RFP_SUBMISSION_METHOD_LABELS[opp.submission_channel_json?.method] ||
                                  opp.procurement_route ||
                                  "Official portal"}
                              </div>
                            </td>

                            <td className="px-2 py-3 align-top">
                              <CompactOutreachClaimButton
                                company={opp.buyer_org}
                                sourceEntityType="rfp_opportunity"
                                sourceEntityId={opp.id}
                                locksMap={locksMap}
                              />
                            </td>

                            <td className="px-2 py-3 align-top text-center">
                              {primaryUrl && (
                                <a
                                  href={primaryUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex rounded p-1.5 text-slate-400 dark:text-zinc-500 hover:bg-slate-100 dark:hover:bg-zinc-800 hover:text-indigo-700 dark:hover:text-indigo-200"
                                  title="Open original procurement notice"
                                >
                                  <ExternalLink size={13} />
                                </a>
                              )}
                            </td>
                          </tr>
                        );
                      });
                      })()}
                    </tbody>
                  </table>
              </div>
            )}
          </section>
        ) : (
          /* SOURCES TAB (80%+ Viewport Main Card) */
          <section
            aria-label="RFP procurement sources"
            className="flex min-h-[460px] flex-1 flex-col overflow-hidden rounded-xl border border-slate-200/85 dark:border-zinc-800 bg-white dark:bg-[#111114] shadow-[0_1px_2px_rgba(15,23,42,0.03)] lg:min-h-0"
          >
            <div className="shrink-0 border-b border-slate-100 dark:border-zinc-800/80 px-3.5 py-2 text-xs text-slate-600 dark:text-zinc-400">
              {activeSourcesCount} of {sources.length} procurement sources active across US, India, and Indonesia
            </div>

            {sourcesLoading ? (
              <div className="flex flex-1 items-center justify-center gap-2 py-12 text-xs text-slate-500 dark:text-zinc-400">
                <Loader2 size={14} className="animate-spin" /> Loading procurement sources...
              </div>
            ) : (
              <div className="min-h-0 flex-1 overflow-auto feed-scrollbar">
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="sticky top-0 z-10 border-b border-slate-200 dark:border-zinc-800 bg-[#FAFAFB] dark:bg-[#17171B] text-[10.5px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                    <tr>
                      <th className="px-4 py-2.5">Source</th>
                      <th className="px-3 py-2.5">Country</th>
                      <th className="px-3 py-2.5">Type / Kind</th>
                      <th className="px-3 py-2.5">Last Synced</th>
                      <th className="px-3 py-2.5">Health</th>
                      <th className="px-4 py-2.5 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/80">
                    {sources.map((src) => (
                      <tr key={src.id} className="bg-white dark:bg-[#111114] hover:bg-slate-50 dark:hover:bg-zinc-900">
                        <td className="px-4 py-2.5">
                          <div className="font-medium text-slate-900 dark:text-zinc-100">{src.name}</div>
                          <div className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-zinc-400 max-w-md">{src.url}</div>
                        </td>
                        <td className="px-3 py-2.5">
                          <span className="rounded bg-slate-100 dark:bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700 dark:text-zinc-300">
                            {src.country}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-slate-600 dark:text-zinc-400">
                          {src.source_type} · {src.record_kind}
                        </td>
                        <td className="px-3 py-2.5 text-slate-600 dark:text-zinc-400">
                          {src.last_ok_at ? formatUtcDate(src.last_ok_at) : "Not synced yet"}
                        </td>
                        <td className="px-3 py-2.5">
                          {src.fail_count > 0 ? (
                            <span className="rounded border border-amber-200 dark:border-amber-500/25 bg-amber-50 dark:bg-amber-500/12 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:text-amber-300">
                              {src.fail_count} failed
                            </span>
                          ) : (
                            <span className="rounded border border-emerald-200 dark:border-emerald-500/25 bg-emerald-50 dark:bg-emerald-500/12 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800 dark:text-emerald-300">
                              Healthy
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            disabled={!canEdit || togglingSourceId === src.id}
                            onClick={() => void handleToggleSource(src)}
                            className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                              src.is_active
                                ? "bg-emerald-50 dark:bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-500/25"
                                : "bg-slate-100 dark:bg-zinc-800 text-slate-500 dark:text-zinc-400 hover:bg-slate-200 dark:hover:bg-zinc-700"
                            }`}
                          >
                            {src.is_active ? "Active" : "Paused"}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}
      </div>

      {/* SLIDE-OVER INSPECTOR DRAWER (Mirrors Cyber Incidents Drawer) */}
      {activeOpp && renderDrawer(activeOpp)}

      {/* Track URL Modal */}
      {trackModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 dark:bg-black/70 p-4">
          <form
            onSubmit={(e) => void handleTrackUrlSubmit(e)}
            className="w-full max-w-md space-y-4 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-5 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">Track Notice URL</h2>
              <button
                type="button"
                onClick={() => setTrackModalOpen(false)}
                className="text-slate-400 dark:text-zinc-500 hover:text-slate-600"
              >
                <X size={15} />
              </button>
            </div>

            <div className="space-y-3">
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-700 dark:text-zinc-300">Notice URL</label>
                <input
                  type="url"
                  required
                  value={trackUrl}
                  onChange={(e) => setTrackUrl(e.target.value)}
                  placeholder="https://sam.gov/opp/..."
                  className="h-9 w-full rounded-md border border-slate-200 dark:border-zinc-800 px-3 text-xs focus:border-slate-400 dark:focus:border-zinc-600 focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-700 dark:text-zinc-300">Country</label>
                <select
                  value={trackCountry}
                  onChange={(e) => setTrackCountry(e.target.value as "" | RfpCountry)}
                  className="h-9 w-full rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2.5 text-xs text-slate-800 dark:text-zinc-200"
                >
                  <option value="">Auto-detect</option>
                  <option value="US">United States</option>
                  <option value="IN">India</option>
                  <option value="ID">Indonesia</option>
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="outline" size="sm" onClick={() => setTrackModalOpen(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={trackingUrl || !trackUrl.trim()}
                className="bg-slate-900 dark:bg-white text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200"
              >
                {trackingUrl && <Loader2 size={12} className="mr-1 animate-spin" />}
                Add Opportunity
              </Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
