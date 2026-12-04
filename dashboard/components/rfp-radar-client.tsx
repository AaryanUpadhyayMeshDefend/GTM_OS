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

type FiltersState = {
  country: "ALL" | RfpCountry;
  route:
    | "ALL"
    | "DIRECT_BID"
    | "MSP_PARTNER_COSELL"
    | "RESELLER_ADJACENCY"
    | "ARCHIVED_NO_FIT";
  q: string;
  openOnly: boolean;
  goodFitsOnly: boolean;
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
  q: "",
  openOnly: true,
  goodFitsOnly: false,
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
    return { label: `${opp.fit_score} · Low`, style: "border-slate-200 bg-slate-100 text-slate-600" };
  }
  if (opp.fit_score >= 70) {
    return { label: `${opp.fit_score} · Strong`, style: "border-emerald-300 bg-emerald-50 text-emerald-900" };
  }
  return { label: `${opp.fit_score} · Potential`, style: "border-amber-300 bg-amber-50 text-amber-900" };
}

function deadlineBadgeClass(tone: "expired" | "urgent" | "warning" | "open" | "neutral"): string {
  if (tone === "expired") return "border-rose-200 bg-rose-50 text-rose-700";
  if (tone === "urgent") return "border-rose-300 bg-rose-50 text-rose-800";
  if (tone === "warning") return "border-amber-300 bg-amber-50 text-amber-900";
  if (tone === "open") return "border-emerald-200 bg-emerald-50 text-emerald-800";
  return "border-slate-200 bg-slate-50 text-slate-600";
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
  const xlsxInputRef = useRef<HTMLInputElement | null>(null);
  const proposalFileInputRef = useRef<HTMLInputElement | null>(null);
  const rowRefs = useRef<Map<string, HTMLButtonElement | null>>(new Map());
  const lastFocusedIdRef = useRef<string | null>(null);

  useEffect(() => {
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const idParam = params.get("id");
    if (idParam) {
      setSelectedId(idParam);
      setDrawerOpen(true);
    }
  }, []);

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
      if (debouncedQ) qs.set("q", debouncedQ);
      if (filters.openOnly) qs.set("hideExpired", "true");
      if (filters.goodFitsOnly) qs.set("hideNoFit", "true");
      if (subTab === "saved") qs.set("bookmarked", "true");
      if (includePaging) {
        qs.set("limit", String(PAGE_LIMIT));
        qs.set("offset", String(pageOffset));
      }
      return qs;
    },
    [filters, debouncedQ, offset, subTab],
  );

  const loadOpportunities = useCallback(
    async (pageOffset = offset, opts?: { silent?: boolean }) => {
      if (!opts?.silent) {
        if (!hasLoadedOnceRef.current) setLoading(true);
        else setFiltering(true);
      }
      try {
        const qs = buildFilterParams(true, pageOffset);
        const data = await apiFetch<RfpListResponse>(`/api/rfps?${qs.toString()}`);
        setOpportunities(data.opportunities ?? []);
        setTotalCount(data.totalCount ?? 0);
        if (data.kpis) setKpis(data.kpis);
        hasLoadedOnceRef.current = true;
      } catch (err) {
        if (!opts?.silent) {
          setNotice({
            kind: "error",
            text: err instanceof Error ? err.message : "Could not load opportunities.",
          });
        }
      } finally {
        setLoading(false);
        setFiltering(false);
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
      filters.q.trim() !== "" ||
      filters.openOnly !== DEFAULT_FILTERS.openOnly ||
      filters.goodFitsOnly !== DEFAULT_FILTERS.goodFitsOnly
    );
  }, [filters]);

  const updateFilter = <K extends keyof FiltersState>(key: K, value: FiltersState[K]) => {
    setFilters((prev) => ({ ...prev, [key]: value }));
    if (key !== "q") setOffset(0);
  };

  const applyQueueShortcut = (view: RfpQueueView) => {
    setSubTab("opportunities");
    setQueueView(view);
    setOffset(0);
    if (view === "all_open") {
      setFilters((prev) => ({ ...prev, openOnly: true, goodFitsOnly: false, route: "ALL" }));
    } else if (view === "good_fits") {
      setFilters((prev) => ({ ...prev, openOnly: true, goodFitsOnly: true, route: "ALL" }));
    } else if (view === "direct_bid") {
      setFilters((prev) => ({ ...prev, openOnly: true, goodFitsOnly: false, route: "DIRECT_BID" }));
    } else if (view === "msp_partner") {
      setFilters((prev) => ({ ...prev, openOnly: true, goodFitsOnly: false, route: "MSP_PARTNER_COSELL" }));
    } else {
      setFilters((prev) => ({ ...prev, openOnly: false, goodFitsOnly: false, route: "ALL" }));
    }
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
  }, [rereadJob?.running, loadOpportunities, offset]);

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
      await loadOpportunities(offset, { silent: true });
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
      await loadOpportunities(offset, { silent: true });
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
    if (!filters.openOnly) n += 1;
    if (filters.goodFitsOnly) n += 1;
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
        className="fixed inset-0 z-40 flex justify-end bg-slate-900/35 backdrop-blur-[1px]"
        role="dialog"
        aria-modal="true"
        aria-label={`RFP detail for ${opp.buyer_org}`}
        onClick={(e) => {
          if (e.target === e.currentTarget) closeDrawer();
        }}
      >
        <div className="flex h-full w-full max-w-[820px] flex-col border-l border-slate-200 bg-white shadow-2xl">
          {/* TOP ABOVE-THE-FOLD HEADER */}
          <div className="shrink-0 border-b border-slate-200 bg-white px-5 py-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 font-semibold text-slate-700">
                    {RFP_COUNTRY_LABELS[opp.country] ?? opp.country}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-semibold ${
                      portalStatus.isOpen
                        ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                        : "border-rose-200 bg-rose-50 text-rose-700"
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
                  <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-medium text-slate-700">
                    {routeLabel(opp.fit_route)}
                  </span>
                  <span className="text-slate-400">·</span>
                  <span className="text-slate-500">{friendlySourceTrust(opp.verification_tier)}</span>
                  {opp.archived_at && (
                    <span className="rounded bg-amber-100 px-1.5 py-0.5 font-semibold text-amber-900">
                      Archived
                    </span>
                  )}
                </div>

                <h2 className="mt-1.5 text-base font-semibold leading-snug text-slate-900">
                  {opp.opportunity_title}
                </h2>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                  <span className="font-medium text-slate-700">{opp.buyer_org}</span>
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
                    opp.is_bookmarked ? "border-amber-300 bg-amber-50 text-amber-900" : ""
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
                    copiedMd ? "border-emerald-300 bg-emerald-50 text-emerald-900" : ""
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
                    className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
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
              <div className="rounded-lg border border-indigo-200/80 bg-indigo-50/45 px-3 py-2 text-xs">
                <div className="flex items-center justify-between gap-2 text-[10px] font-semibold uppercase tracking-wide text-indigo-900">
                  <span>Why MeshDefend Fit ({opp.fit_score}/100)</span>
                  {primaryUrl && (
                    <a
                      href={primaryUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-medium normal-case text-indigo-700 hover:underline"
                    >
                      Source <ExternalLink size={10} />
                    </a>
                  )}
                </div>
                <p className="mt-1 line-clamp-3 leading-snug text-slate-800">
                  {cleanRfpFitText(opp.meshdefend_fit_analysis) ||
                    "Pending fit analysis against MeshDefend capabilities."}
                </p>
              </div>

              <div
                className={`rounded-lg border px-3 py-2 text-xs ${
                  opp.fit_score >= 70
                    ? "border-emerald-200 bg-emerald-50/60 text-emerald-950"
                    : "border-amber-200 bg-amber-50/60 text-amber-950"
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-[10px] font-semibold uppercase tracking-wide">
                  <span>Route: {routeLabel(opp.fit_route)}</span>
                  <span className="rounded bg-white/80 px-1.5 py-0.5 text-[10px] font-medium text-slate-800">
                    {deadlineBadge.label}
                  </span>
                </div>
                <p className="mt-1 line-clamp-2 leading-snug">
                  {opp.outreach_rationale ||
                    `Budget/EMD: ${opp.budget_emd_text || "Not disclosed"}. Follow official portal instructions.`}
                </p>
              </div>
            </div>

            {drawerActionMsg && (
              <div
                className={`mt-2 flex items-center justify-between rounded-md border px-2.5 py-1.5 text-xs ${
                  drawerActionMsg.kind === "err"
                    ? "border-rose-200 bg-rose-50 text-rose-800"
                    : "border-emerald-200 bg-emerald-50 text-emerald-800"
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
            <div className="mt-3 -mb-4 flex gap-1 overflow-x-auto border-t border-slate-100 pt-2 text-xs">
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
                      ? "border-slate-900 text-slate-900"
                      : "border-transparent text-slate-500 hover:text-slate-800"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* DRAWER BODY */}
          <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
            {detailLoading && !detail && inspectorTab !== "overview" ? (
              <div className="flex items-center justify-center py-12 text-slate-500">
                <Loader2 size={16} className="mr-2 animate-spin" /> Loading full opportunity details...
              </div>
            ) : inspectorTab === "overview" ? (
              <div className="space-y-4">
                <section className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      Scope &amp; Requirements
                    </h3>
                    <div className="flex flex-wrap items-center gap-2">
                      {(opp.requirement_clauses_json?.length ?? 0) > 0 && opp.deep_analysis_status === "completed" ? (
                        <button
                          type="button"
                          onClick={() => setInspectorTab("fit")}
                          className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100"
                        >
                          <Sparkles size={10} />
                          Point-by-point fit ({opp.requirement_clauses_json.length})
                        </button>
                      ) : canEdit ? (
                        <button
                          type="button"
                          disabled={analyzingProposalId === opp.id}
                          onClick={() => void handleAnalyzeProposal(opp, true)}
                          className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-800 hover:bg-indigo-100 disabled:opacity-60"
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
                          className="inline-flex items-center gap-1 text-[11px] text-indigo-700 hover:underline"
                        >
                          Verify official notice <ExternalLink size={11} />
                        </a>
                      )}
                    </div>
                  </div>
                  <p className="whitespace-pre-line leading-relaxed text-slate-800">
                    {opp.requirements_verified ||
                      "Full scope details are available on the original procurement notice linked above."}
                  </p>
                </section>

                <section className="grid gap-3 rounded-lg border border-slate-200 bg-slate-50/60 p-3.5 sm:grid-cols-2">
                  <div>
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                      Submission Deadline
                    </div>
                    <div className="mt-1 font-medium text-slate-900">
                      {opp.bid_deadline_display || deadlineBadge.label}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                      Estimated Value / EMD
                    </div>
                    <div className="mt-1 font-medium text-slate-900">
                      {opp.budget_emd_text || "Not disclosed"}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                      How to Submit
                    </div>
                    <div className="mt-1 text-slate-800">
                      {submissionUrl ? (
                        <a
                          href={submissionUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-medium text-indigo-700 hover:underline"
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
                    <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                      Notice ID
                    </div>
                    <div className="mt-1 truncate font-mono text-[11px] text-slate-800">
                      {opp.stable_notice_id}
                    </div>
                  </div>
                  {opp.buyer_team && (
                    <div className="border-t border-slate-200/70 pt-2 sm:col-span-2">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                        Department / Buyer Team
                      </div>
                      <div className="mt-1 text-slate-800">{opp.buyer_team}</div>
                    </div>
                  )}
                </section>

                {(opp.stated_tech_incumbent || (opp.tech_tags && opp.tech_tags.length > 0)) && (
                  <section className="space-y-2 rounded-lg border border-slate-200 p-3.5">
                    <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      Mentioned Systems &amp; Tech Stack
                    </h3>
                    {opp.stated_tech_incumbent && (
                      <p className="leading-relaxed text-slate-700">{opp.stated_tech_incumbent}</p>
                    )}
                    {opp.tech_tags && opp.tech_tags.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {opp.tech_tags.map((tag) => (
                          <span
                            key={tag}
                            className="rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-[11px] font-medium text-indigo-900"
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                    )}
                  </section>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                    {officialUrl && (
                      <a
                        href={officialUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-indigo-700 hover:underline"
                      >
                        Official Portal <ExternalLink size={11} />
                      </a>
                    )}
                    {aggregatorUrl && aggregatorUrl !== officialUrl && (
                      <a
                        href={aggregatorUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-slate-600 hover:text-indigo-700 hover:underline"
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
                          className="h-7 gap-1 px-2.5 text-[11px] text-rose-700 hover:border-rose-200 hover:bg-rose-50"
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
                        badge: "border-emerald-200 bg-emerald-50 text-emerald-800",
                        box: "border-emerald-200/80 bg-emerald-50/40",
                      };
                    case "partial_cosell":
                      return {
                        label: "Partial / Co-Sell",
                        badge: "border-amber-200 bg-amber-50 text-amber-800",
                        box: "border-amber-200/80 bg-amber-50/40",
                      };
                    case "adjacent_discovery":
                      return {
                        label: "Adjacent",
                        badge: "border-indigo-200 bg-indigo-50 text-indigo-800",
                        box: "border-indigo-200/80 bg-indigo-50/40",
                      };
                    case "out_of_scope":
                      return {
                        label: "Out of Scope",
                        badge: "border-slate-200 bg-slate-100 text-slate-600",
                        box: "border-slate-200 bg-slate-50/70",
                      };
                    default:
                      return {
                        label: "Requirement",
                        badge: "border-slate-200 bg-slate-50 text-slate-700",
                        box: "border-slate-200 bg-slate-50/50",
                      };
                  }
                };

                return (
              <div className="space-y-4">
                <section className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      MeshDefend Fit Verdict
                    </span>
                    <span
                      className={`text-sm font-semibold tabular-nums ${
                        opp.fit_score >= 70 ? "text-emerald-700" : "text-slate-900"
                      }`}
                    >
                      {opp.fit_score} / 100
                    </span>
                  </div>
                  <p className="leading-relaxed text-slate-800">
                    {cleanRfpFitText(opp.meshdefend_fit_analysis) || "Automated fit analysis unavailable."}
                  </p>
                </section>

                {/* Proposal Reader Controls & Document Coverage */}
                <section className="space-y-2.5 rounded-lg border border-slate-200 bg-white p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        <FileText size={12} />
                        Proposal Reader &amp; Point-by-Point Fit
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500">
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
                        className="h-7 gap-1 bg-slate-900 px-2.5 text-[11px] text-white hover:bg-slate-800"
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
                      <div className="flex flex-wrap gap-1.5 border-t border-slate-100 pt-2">
                        {dlInfo.docTargets.map(({ doc, key, href, filename, canDownload }) => {
                          const isBusy = downloadingDocKey === key;
                          return (
                            <div
                              key={doc.id}
                              className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-medium ${
                                doc.fetch_status === "fetched"
                                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                                  : doc.fetch_status === "ocr_needed" || doc.fetch_status === "blocked_captcha"
                                    ? "border-amber-200 bg-amber-50 text-amber-900"
                                    : "border-slate-200 bg-slate-50 text-slate-600"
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
                                  className="ml-0.5 inline-flex items-center gap-0.5 rounded border border-slate-200/80 bg-white px-1.5 py-0.5 font-medium text-slate-800 hover:bg-slate-50"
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
                              className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50/70 px-2 py-0.5 text-[10px] font-medium text-indigo-800 hover:bg-indigo-100/80"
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
                    <div className="space-y-2.5 border-t border-slate-100 pt-2.5">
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
                                  ? "border-slate-900 bg-slate-900 text-white"
                                  : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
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
                              className="space-y-2 rounded-md border border-slate-200 bg-white p-3"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-1.5">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${st.badge}`}>
                                    {st.label}
                                  </span>
                                  <span className="font-mono text-[10px] font-semibold text-slate-700">
                                    {cl.section_ref || cl.clause_id}
                                  </span>
                                  {cl.page_number ? (
                                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                                      p. {cl.page_number}
                                    </span>
                                  ) : null}
                                  {cl.mandatory && (
                                    <span className="text-[10px] font-medium text-rose-700">Mandatory</span>
                                  )}
                                </div>
                                {cl.quote_verified && (
                                  <span className="inline-flex items-center gap-0.5 text-[10px] text-emerald-700">
                                    <Check size={10} /> Verified quote
                                  </span>
                                )}
                              </div>

                              <div className="text-xs font-medium leading-relaxed text-slate-900">
                                {cl.requirement}
                              </div>

                              {(cl.how_meshdefend_fits || (cl.matched_capabilities?.length ?? 0) > 0) && (
                                <div className={`space-y-1.5 rounded border p-2.5 ${st.box}`}>
                                  <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-600">
                                    How MeshDefend Fits This Point
                                  </div>
                                  {cl.how_meshdefend_fits && (
                                    <p className="text-[11px] leading-relaxed text-slate-800">
                                      {cl.how_meshdefend_fits}
                                    </p>
                                  )}
                                  {(cl.matched_capabilities?.length ?? 0) > 0 && (
                                    <div className="flex flex-wrap gap-1 pt-0.5">
                                      {cl.matched_capabilities!.map((cap) => (
                                        <span
                                          key={cap}
                                          className="rounded-full border border-indigo-200 bg-white px-2 py-0.5 text-[10px] font-medium text-indigo-900"
                                        >
                                          {cap}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                  {cl.gap_or_boundary && (
                                    <div className="flex items-start gap-1 pt-0.5 text-[11px] text-amber-900">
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
                                    className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-500 hover:text-slate-800"
                                  >
                                    {quoteOpen ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
                                    {quoteOpen ? "Hide proposal excerpt" : "View proposal excerpt"}
                                    {firstCitation?.page_or_section ? ` (${firstCitation.page_or_section})` : ""}
                                  </button>
                                  {quoteOpen && (
                                    <blockquote className="mt-1.5 border-l-2 border-slate-300 bg-slate-50 px-2.5 py-1.5 text-[11px] italic leading-relaxed text-slate-700">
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
                    <div className="rounded-md border border-dashed border-slate-200 bg-slate-50/50 p-3 text-center text-[11px] text-slate-500">
                      No itemized clauses extracted yet. Click <strong>Deep Read Proposal</strong> above to fetch official pages/PDFs and map each point to MeshDefend.
                    </div>
                  )}
                </section>

                {opp.outreach_rationale && (
                  <section className="space-y-1 rounded-lg border border-slate-200 p-3.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      Recommended Approach
                    </div>
                    <p className="leading-relaxed text-slate-700">{opp.outreach_rationale}</p>
                  </section>
                )}

                {(opp.technical_eligibility_risks ||
                  (opp.eligibility_flags && opp.eligibility_flags.length > 0)) && (
                  <section className="space-y-2 rounded-lg border border-slate-200 p-3.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      Key Requirements &amp; Eligibility Risks
                    </div>
                    {opp.technical_eligibility_risks && (
                      <p className="leading-relaxed text-slate-700">{opp.technical_eligibility_risks}</p>
                    )}
                    {opp.eligibility_flags && opp.eligibility_flags.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {opp.eligibility_flags.map((flag) => (
                          <span
                            key={flag}
                            className="rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] text-amber-900"
                          >
                            {formatEligibilityFlag(flag)}
                          </span>
                        ))}
                      </div>
                    )}
                  </section>
                )}

                <section className="space-y-2 rounded-lg border border-slate-200 p-3.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    Buyer Contacts
                  </div>
                  {verifiedContacts.length > 0 ? (
                    <div className="space-y-2">
                      {verifiedContacts.map((c, idx) => (
                        <div
                          key={`v-${idx}`}
                          className="rounded-md border border-slate-200 bg-slate-50/70 px-3 py-2"
                        >
                          <div className="font-medium text-slate-900">{c.name}</div>
                          {c.role && <div className="text-[11px] text-slate-500">{c.role}</div>}
                          <div className="mt-1 flex flex-wrap gap-3 text-[11px]">
                            {c.email && (
                              <a href={`mailto:${c.email}`} className="text-indigo-700 hover:underline">
                                {c.email}
                              </a>
                            )}
                            {c.phone && <span className="text-slate-600">{c.phone}</span>}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-slate-500">
                      No direct procurement email listed. Submit clarifications through the official notice portal.
                    </p>
                  )}
                </section>

                <section className="space-y-2.5 rounded-lg border border-slate-200 p-3.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    Route Override &amp; Analyst Notes
                  </div>
                  <select
                    value={editFitRoute}
                    disabled={!canEdit}
                    onChange={(e) => setEditFitRoute(e.target.value)}
                    className="h-8 w-full rounded-md border border-slate-200 bg-white px-2.5 text-xs text-slate-800"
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
                    className="w-full rounded-md border border-slate-200 p-2.5 text-xs text-slate-800"
                  />
                  {metaDirty && (
                    <div className="flex justify-end">
                      <Button
                        size="sm"
                        disabled={!canEdit || savingMeta}
                        onClick={() => void handleSaveMeta(opp)}
                        className="h-7 bg-slate-900 px-3 text-xs text-white hover:bg-slate-800"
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
                <section className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      Outreach Brief Generator
                    </span>
                    <Link
                      href={`/super-intelligence?q=${encodeURIComponent(`${opp.buyer_org} ${opp.opportunity_title}`)}`}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-700 hover:underline"
                    >
                      <Sparkles size={11} /> Ask AI
                    </Link>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Generate a tailored executive summary and qualification brief for this opportunity.
                  </p>
                  <Button
                    size="sm"
                    disabled={!canEdit || draftingBriefId === opp.id}
                    onClick={() => void handleDraftBrief(opp)}
                    className="bg-slate-900 text-xs text-white hover:bg-slate-800"
                  >
                    {draftingBriefId === opp.id && <Loader2 size={12} className="mr-1 animate-spin" />}
                    Generate Outreach Brief
                  </Button>
                </section>

                {(detail?.briefs ?? []).length > 0 && (
                  <div className="space-y-3">
                    {detail!.briefs.map((brief) => (
                      <div key={brief.id} className="space-y-2 rounded-lg border border-slate-200 bg-white p-3.5">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="font-semibold text-slate-900">{brief.title}</div>
                            <div className="mt-0.5 text-[11px] text-slate-500">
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
                          <p className="text-[11px] leading-relaxed text-slate-700">{brief.executive_summary}</p>
                        )}

                        {brief.draft_body && (
                          <pre className="max-h-56 overflow-y-auto whitespace-pre-wrap rounded border border-slate-200 bg-slate-50 p-2.5 font-sans text-[11px] leading-relaxed text-slate-800">
                            {brief.draft_body}
                          </pre>
                        )}

                        {Array.isArray(brief.eligibility_checklist) && brief.eligibility_checklist.length > 0 && (
                          <ul className="space-y-1 pt-1">
                            {brief.eligibility_checklist.map((item, idx) => {
                              const parsed = renderChecklistText(item);
                              return (
                                <li key={idx} className="text-[11px] text-slate-600">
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
                                  className="inline-flex items-center gap-1 rounded border border-slate-200 px-1.5 py-0.5 text-[10px] text-indigo-700 hover:underline"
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

                <section className="space-y-2.5 border-t border-slate-100 pt-4">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    Team Comments ({comments.length})
                  </div>
                  {comments.length > 0 && (
                    <div className="space-y-2">
                      {comments.map((c) => (
                        <div key={c.id} className="rounded-md bg-slate-50 px-3 py-2">
                          <div className="flex items-center justify-between text-[11px] text-slate-500">
                            <span className="font-medium text-slate-700">{c.authorName}</span>
                            <span>{formatUtcDate(c.createdAt)}</span>
                          </div>
                          <p className="mt-1 whitespace-pre-line text-slate-800">{c.body}</p>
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
                        className="h-8 flex-1 rounded-md border border-slate-200 px-2.5 text-xs focus:border-slate-400 focus:outline-none"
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
    <div className="min-h-screen bg-[#F9FAFB] px-4 py-4 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-[1600px] space-y-4">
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

        {/* EXECUTIVE HEADER (Mirrors Cyber Incidents) */}
        <header className="flex flex-col gap-3 border-b border-slate-200/75 pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-[22px] font-semibold tracking-tight text-slate-900">RFP Radar</h1>
            <p className="mt-1 text-xs text-slate-500">
              Verified government &amp; enterprise IT opportunities across US, India &amp; Indonesia.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={handleRefreshFeed}
              disabled={refreshingFeed}
              className="gap-1.5 bg-white text-xs"
            >
              {refreshingFeed ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
              Refresh
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={!canEdit || importingXlsx}
              onClick={() => xlsxInputRef.current?.click()}
              className="gap-1.5 bg-white text-xs"
            >
              <FileUp size={14} />
              {importingXlsx ? "Importing..." : "Import Excel"}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={handleExportXlsx}
              className="gap-1.5 bg-white text-xs"
            >
              <Download size={14} />
              Export Excel
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={!canEdit}
              onClick={() => setTrackModalOpen(true)}
              className="gap-1.5 bg-white text-xs"
            >
              <Plus size={14} /> Track URL
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={!canEdit || startingReread || Boolean(rereadJob?.running)}
              onClick={() => void handleReReadAllProposals()}
              className="gap-1.5 bg-white text-xs"
              title="Re-read all open RFP proposals, attachments, and clause fit scores"
            >
              {startingReread || rereadJob?.running ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <Sparkles size={14} />
              )}
              {rereadJob?.running
                ? `Re-reading ${rereadJob.processed}/${rereadJob.total}`
                : "Re-read Proposals"}
            </Button>
            <Button
              size="sm"
              disabled={!canEdit || syncing}
              onClick={() => void handleSync()}
              className="gap-1.5 bg-slate-900 text-xs text-white hover:bg-slate-800"
            >
              {syncing ? <Loader2 size={14} className="animate-spin" /> : <Clock size={14} />}
              {syncing
                ? "Syncing..."
                : filters.country === "ALL"
                  ? "Sync Portals"
                  : `Sync ${filters.country}`}
            </Button>
          </div>
        </header>

        {isPreview && (
          <div className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs text-slate-600">
            Preview mode — sign in to sync portals, bookmark, or edit opportunities.
          </div>
        )}

        {rereadJob?.running && (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-indigo-200 bg-indigo-50 px-3.5 py-2 text-xs text-indigo-900">
            <div className="flex min-w-0 items-center gap-2">
              <Loader2 size={14} className="shrink-0 animate-spin text-indigo-600" />
              <span className="truncate">
                Re-reading open RFP proposals ({rereadJob.processed}/{rereadJob.total})
                {rereadJob.currentTitle ? ` · ${rereadJob.currentTitle}` : ""}
              </span>
            </div>
            <span className="shrink-0 font-medium text-indigo-700">
              {rereadJob.total > 0 ? `${Math.round((rereadJob.processed / rereadJob.total) * 100)}%` : "0%"}
            </span>
          </div>
        )}

        {/* CLICKABLE WORKSPACE COUNTERS (Mirrors Cyber Incidents KPI row) */}
        <section aria-label="RFP Summary Counters" className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
          <button
            type="button"
            onClick={() => applyQueueShortcut("good_fits")}
            className={`rounded-xl border bg-white p-3 text-left transition-all hover:border-emerald-400 ${
              subTab === "opportunities" && filters.goodFitsOnly
                ? "border-emerald-600 ring-1 ring-emerald-500/30"
                : "border-slate-200"
            }`}
          >
            <div className="text-[11px] font-medium text-slate-500">Strong fit &amp; partner</div>
            <div className="mt-1 flex items-baseline justify-between">
              <span className="text-xl font-semibold text-emerald-800">
                {(kpis.partnerAndHighFit ?? 0).toLocaleString()}
              </span>
              <span className="text-[11px] text-slate-500">Score 70+ / Co-sell</span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => applyQueueShortcut("all_open")}
            className={`rounded-xl border bg-white p-3 text-left transition-all hover:border-amber-400 ${
              subTab === "opportunities" && queueView === "all_open" && !filters.goodFitsOnly
                ? "border-slate-900 ring-1 ring-slate-900/20"
                : "border-slate-200"
            }`}
          >
            <div className="text-[11px] font-medium text-slate-500">Open RFPs</div>
            <div className="mt-1 flex items-baseline justify-between">
              <span className="text-xl font-semibold text-amber-800">
                {(kpis.activeOpen ?? 0).toLocaleString()}
              </span>
              <span className="text-[11px] text-slate-500">Active notices</span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => applyQueueShortcut("all_open")}
            className="rounded-xl border border-slate-200 bg-white p-3 text-left transition-all hover:border-indigo-400"
          >
            <div className="text-[11px] font-medium text-slate-500">Closing within 7 days</div>
            <div className="mt-1 flex items-baseline justify-between">
              <span className="text-xl font-semibold text-slate-900">
                {(kpis.closingSoon7d ?? 0).toLocaleString()}
              </span>
              <span className="text-[11px] text-slate-500">
                {kpis.lateDiscoveryClosingSoon ?? 0} urgent / late
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setSubTab("sources")}
            className={`rounded-xl border bg-white p-3 text-left transition-all hover:border-indigo-400 ${
              subTab === "sources" ? "border-indigo-600 ring-1 ring-indigo-500/30" : "border-slate-200"
            }`}
          >
            <div className="text-[11px] font-medium text-slate-500">Official portals</div>
            <div className="mt-1 flex items-baseline justify-between">
              <span className="text-xl font-semibold text-indigo-900">
                {(kpis.primaryVerified ?? 0).toLocaleString()}
              </span>
              <span className="text-[11px] text-slate-500">Primary verified</span>
            </div>
          </button>
        </section>

        {/* TOP SUB-TABS */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200">
          <nav aria-label="RFP Radar Views" className="flex flex-wrap gap-1 text-xs">
            {[
              { id: "opportunities" as const, label: "Opportunities" },
              { id: "saved" as const, label: "Saved" },
              {
                id: "sources" as const,
                label: sources.length > 0 ? `Sources (${activeSourcesCount}/${sources.length})` : "Sources",
              },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setSubTab(t.id);
                  setOffset(0);
                }}
                className={`border-b-2 px-3.5 py-2.5 font-medium transition-colors ${
                  subTab === t.id
                    ? "border-slate-900 text-slate-900"
                    : "border-transparent text-slate-500 hover:text-slate-900"
                }`}
              >
                {t.label}
              </button>
            ))}
          </nav>
        </div>

        {notice && (
          <div
            role="status"
            className={`flex items-center justify-between rounded-lg border px-3.5 py-2 text-xs ${
              notice.kind === "error"
                ? "border-rose-200 bg-rose-50 text-rose-800"
                : "border-slate-200 bg-white text-slate-700"
            }`}
          >
            <span>{notice.text}</span>
            <button type="button" onClick={() => setNotice(null)} className="ml-3 font-semibold">
              ×
            </button>
          </div>
        )}

        {subTab !== "sources" ? (
          <div className="space-y-3">
            {/* QUEUE VIEW SHORTCUTS */}
            {subTab === "opportunities" && (
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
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
                    className={`rounded-full px-3 py-1.5 font-medium transition-colors ${
                      queueView === q.id
                        ? "bg-slate-900 text-white"
                        : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
                    }`}
                  >
                    {q.label}
                  </button>
                ))}
              </div>
            )}

            {/* FILTER STRIP (Matches Cyber Incidents Clean Filter Bar) */}
            <div className="rounded-xl border border-slate-200 bg-white p-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[230px] flex-1">
                  <Search
                    size={14}
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                  />
                  <input
                    value={filters.q}
                    onChange={(e) => updateFilter("q", e.target.value)}
                    placeholder="Search buyer org, opportunity title, notice ID, or tech..."
                    className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50/70 pl-8 pr-3 text-xs focus:border-slate-400 focus:bg-white focus:outline-none"
                  />
                </div>

                <select
                  aria-label="Filter by Country"
                  value={filters.country}
                  onChange={(e) => updateFilter("country", e.target.value as FiltersState["country"])}
                  className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs"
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
                  className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs"
                >
                  <option value="ALL">All Routes</option>
                  <option value="DIRECT_BID">Direct Bid</option>
                  <option value="MSP_PARTNER_COSELL">MSP Partner Co-Sell</option>
                  <option value="RESELLER_ADJACENCY">Reseller Adjacency</option>
                  <option value="ARCHIVED_NO_FIT">Low Fit</option>
                </select>

                <button
                  type="button"
                  onClick={() => updateFilter("openOnly", !filters.openOnly)}
                  className={`h-9 rounded-lg border px-3 text-xs font-medium transition-colors ${
                    filters.openOnly
                      ? "border-slate-900 bg-slate-900 text-white"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  Open Only
                </button>

                <button
                  type="button"
                  onClick={() => updateFilter("goodFitsOnly", !filters.goodFitsOnly)}
                  className={`h-9 rounded-lg border px-3 text-xs font-medium transition-colors ${
                    filters.goodFitsOnly
                      ? "border-slate-900 bg-slate-900 text-white"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  Good Fits Only
                </button>

                {(hasNonDefaultFilters || activeFilterCount > 0) && (
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="inline-flex h-9 items-center gap-1 px-2 text-xs text-slate-500 hover:text-slate-900"
                  >
                    <RotateCcw size={12} /> Clear all
                  </button>
                )}
              </div>
            </div>

            {/* FULL-WIDTH WORK QUEUE TABLE (Mirrors Cyber Incidents Table Layout) */}
            {loading && opportunities.length === 0 ? (
              <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-4">
                {Array.from({ length: 6 }).map((_, idx) => (
                  <div key={idx} className="h-14 animate-pulse rounded-lg bg-slate-100" />
                ))}
              </div>
            ) : opportunities.length === 0 ? (
              <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-xs">
                <Globe size={28} className="mx-auto text-slate-300" />
                <p className="mt-2 text-sm font-semibold text-slate-800">No opportunities match these filters</p>
                <p className="mx-auto mt-1 max-w-md text-slate-500">
                  Try clearing filters or click Sync Portals to check US, India, and Indonesia feeds.
                </p>
                {hasNonDefaultFilters && (
                  <Button size="sm" variant="outline" onClick={resetFilters} className="mt-4">
                    Reset Filters
                  </Button>
                )}
              </div>
            ) : (
              <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
                {/* Pagination Header Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-white px-4 py-2.5 text-xs text-slate-600">
                  <div>
                    Showing{" "}
                    <span className="font-semibold text-slate-900">
                      {pageStart.toLocaleString()}–{pageEnd.toLocaleString()}
                    </span>{" "}
                    of <span className="font-semibold text-slate-900">{totalCount.toLocaleString()}</span>
                  </div>
                  {totalPages > 1 && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setOffset(Math.max(0, offset - PAGE_LIMIT))}
                        disabled={currentPage <= 1}
                        aria-label="Previous page"
                        className="grid size-7 place-items-center rounded-lg border border-slate-200 bg-white disabled:opacity-40"
                      >
                        <ChevronLeft size={13} />
                      </button>
                      {buildPageNumbers(currentPage, totalPages).map((item, i) =>
                        item === "ellipsis" ? (
                          <span key={`el-${i}`} className="px-1 text-slate-400">
                            …
                          </span>
                        ) : (
                          <button
                            key={item}
                            type="button"
                            onClick={() => setOffset((item - 1) * PAGE_LIMIT)}
                            className={`grid h-7 min-w-7 place-items-center rounded-lg px-1.5 text-[11px] font-medium ${
                              item === currentPage
                                ? "bg-[#EEF2FF] text-[#4F46E5] font-semibold"
                                : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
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
                        className="grid size-7 place-items-center rounded-lg border border-slate-200 bg-white disabled:opacity-40"
                      >
                        <ChevronRight size={13} />
                      </button>
                    </div>
                  )}
                </div>

                {/* Bounded Horizontal Scroll Table with Wide Opportunity & Scope Column */}
                <div className={`overflow-x-auto transition-opacity ${filtering ? "opacity-65" : ""}`}>
                  <table className="w-full min-w-[1040px] table-fixed border-collapse text-left text-xs">
                    <thead className="border-b border-slate-100 bg-[#FAFAFB] text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
                      <tr>
                        <th className="w-[46px] px-2.5 py-2.5 text-center">Save</th>
                        <th className="w-[230px] xl:w-[255px] px-3 py-2.5">Buyer &amp; Portal</th>
                        <th className="w-auto px-3 py-2.5">Opportunity &amp; Scope</th>
                        <th className="w-[138px] px-2.5 py-2.5">MeshDefend Fit</th>
                        <th className="w-[108px] px-2.5 py-2.5">Deadline</th>
                        <th className="w-[136px] px-2.5 py-2.5">Value / Method</th>
                        <th className="w-[50px] px-2.5 py-2.5 pr-4 text-right">Notice</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {opportunities.map((opp, idx) => {
                        const isSelected = drawerOpen && selectedId === opp.id;
                        const deadline = computeDeadlineBadge(opp, nowMs);
                        const fit = fitStyle(opp);
                        const primaryUrl =
                          safeExternalUrl(opp.official_source_url) ?? safeExternalUrl(opp.aggregator_url);
                        const tags = Array.isArray(opp.tech_tags) ? opp.tech_tags.slice(0, 3) : [];

                        return (
                          <tr
                            key={opp.id}
                            onClick={(e) => {
                              const target = e.target as HTMLElement | null;
                              if (target?.closest("button,a,input,select")) return;
                              openOpportunityDrawer(opp);
                            }}
                            className={`cursor-pointer transition-colors duration-150 ${
                              isSelected
                                ? "bg-indigo-50/55 shadow-[inset_3px_0_0_0_#4f46e5]"
                                : "bg-white hover:bg-slate-50/85"
                            }`}
                          >
                            <td className="px-2.5 py-3 align-top text-center">
                              <button
                                type="button"
                                disabled={!canEdit || bookmarkBusyId === opp.id}
                                onClick={() => void handleToggleBookmark(opp)}
                                aria-label={opp.is_bookmarked ? `Unsave ${opp.buyer_org}` : `Save ${opp.buyer_org}`}
                                className="mt-0.5 text-slate-400 transition-colors hover:text-amber-500"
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
                                  if (e.key === "ArrowDown" && opportunities[idx + 1]) {
                                    e.preventDefault();
                                    rowRefs.current.get(opportunities[idx + 1].id)?.focus();
                                  } else if (e.key === "ArrowUp" && opportunities[idx - 1]) {
                                    e.preventDefault();
                                    rowRefs.current.get(opportunities[idx - 1].id)?.focus();
                                  }
                                }}
                                className="group block w-full rounded text-left focus:outline-none focus:ring-2 focus:ring-slate-900"
                              >
                                <div className="flex items-center gap-1.5">
                                  <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700">
                                    {opp.country}
                                  </span>
                                  <span className="truncate text-[13px] font-semibold text-slate-900 group-hover:text-indigo-700 group-hover:underline">
                                    {opp.buyer_org}
                                  </span>
                                </div>
                                <div className="mt-1 truncate text-[11px] text-slate-500">
                                  {friendlySourceTrust(opp.verification_tier)} · {opp.stable_notice_id}
                                </div>
                              </button>
                            </td>

                            <td className="px-3 py-3 align-top">
                              <div className="text-[13px] font-medium leading-snug text-slate-900">
                                {opp.opportunity_title}
                              </div>
                              {opp.requirements_verified && (
                                <p className="mt-1 line-clamp-2 text-[12px] leading-[1.45] text-slate-600">
                                  {opp.requirements_verified}
                                </p>
                              )}
                              {tags.length > 0 && (
                                <div className="mt-1.5 flex flex-wrap gap-1">
                                  {tags.map((tag) => (
                                    <span
                                      key={tag}
                                      className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] text-slate-600"
                                    >
                                      {tag}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </td>

                            <td className="px-2.5 py-3 align-top">
                              <span
                                className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-semibold whitespace-nowrap ${fit.style}`}
                              >
                                {fit.label}
                              </span>
                              <div className="mt-1 truncate text-[11px] text-slate-500">
                                {routeLabel(opp.fit_route)}
                              </div>
                            </td>

                            <td className="px-2.5 py-3 align-top">
                              <span
                                className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-semibold whitespace-nowrap ${deadlineBadgeClass(deadline.tone)}`}
                              >
                                {deadline.label}
                              </span>
                              <div className="mt-1 truncate text-[11px] text-slate-500">
                                {formatUtcDate(opp.bid_deadline_utc)}
                              </div>
                            </td>

                            <td className="px-2.5 py-3 align-top">
                              <div
                                className="truncate text-[11.5px] font-medium text-slate-800"
                                title={opp.budget_emd_text || "Not disclosed"}
                              >
                                {opp.budget_emd_text || "Not disclosed"}
                              </div>
                              <div className="mt-1 truncate text-[11px] text-slate-500">
                                {RFP_SUBMISSION_METHOD_LABELS[opp.submission_channel_json?.method] ||
                                  opp.procurement_route ||
                                  "Official portal"}
                              </div>
                            </td>

                            <td className="px-2.5 py-3 pr-4 align-top text-right">
                              {primaryUrl && (
                                <a
                                  href={primaryUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-indigo-700"
                                  title="Open original procurement notice"
                                >
                                  <ExternalLink size={13} />
                                </a>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        ) : (
          /* SOURCES TAB (Mirrors Cyber Incidents Sources & Sync Health Tab) */
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
              <span>
                {activeSourcesCount} of {sources.length} procurement sources active across US, India, and Indonesia
              </span>
            </div>

            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
              {sourcesLoading ? (
                <div className="flex items-center justify-center gap-2 py-12 text-xs text-slate-500">
                  <Loader2 size={14} className="animate-spin" /> Loading procurement sources...
                </div>
              ) : (
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5">Source</th>
                      <th className="px-3 py-2.5">Country</th>
                      <th className="px-3 py-2.5">Type / Kind</th>
                      <th className="px-3 py-2.5">Last Synced</th>
                      <th className="px-3 py-2.5">Health</th>
                      <th className="px-4 py-2.5 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {sources.map((src) => (
                      <tr key={src.id} className="bg-white hover:bg-slate-50">
                        <td className="px-4 py-2.5">
                          <div className="font-medium text-slate-900">{src.name}</div>
                          <div className="mt-0.5 truncate text-[11px] text-slate-500 max-w-md">{src.url}</div>
                        </td>
                        <td className="px-3 py-2.5">
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700">
                            {src.country}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-slate-600">
                          {src.source_type} · {src.record_kind}
                        </td>
                        <td className="px-3 py-2.5 text-slate-600">
                          {src.last_ok_at ? formatUtcDate(src.last_ok_at) : "Not synced yet"}
                        </td>
                        <td className="px-3 py-2.5">
                          {src.fail_count > 0 ? (
                            <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                              {src.fail_count} failed
                            </span>
                          ) : (
                            <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800">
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
                                ? "bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                                : "bg-slate-100 text-slate-500 hover:bg-slate-200"
                            }`}
                          >
                            {src.is_active ? "Active" : "Paused"}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}
      </div>

      {/* SLIDE-OVER INSPECTOR DRAWER (Mirrors Cyber Incidents Drawer) */}
      {activeOpp && renderDrawer(activeOpp)}

      {/* Track URL Modal */}
      {trackModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4">
          <form
            onSubmit={(e) => void handleTrackUrlSubmit(e)}
            className="w-full max-w-md space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">Track Notice URL</h2>
              <button
                type="button"
                onClick={() => setTrackModalOpen(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X size={15} />
              </button>
            </div>

            <div className="space-y-3">
              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-700">Notice URL</label>
                <input
                  type="url"
                  required
                  value={trackUrl}
                  onChange={(e) => setTrackUrl(e.target.value)}
                  placeholder="https://sam.gov/opp/..."
                  className="h-9 w-full rounded-md border border-slate-200 px-3 text-xs focus:border-slate-400 focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-700">Country</label>
                <select
                  value={trackCountry}
                  onChange={(e) => setTrackCountry(e.target.value as "" | RfpCountry)}
                  className="h-9 w-full rounded-md border border-slate-200 bg-white px-2.5 text-xs text-slate-800"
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
                className="bg-slate-900 text-white hover:bg-slate-800"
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
