"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import Link from "next/link";
import {
  tableFeatures,
  useTable,
  type ColumnDef,
} from "@tanstack/react-table";
import {
  Archive,
  Bookmark,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileUp,
  Globe,
  Loader2,
  MoreHorizontal,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Settings2,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  RFP_COUNTRY_LABELS,
  RFP_ROUTE_LABELS,
  RFP_SUBMISSION_METHOD_LABELS,
  type CorporateDirectoryContact,
  type RfpCitationSpan,
  type RfpCountry,
  type RfpDetailResponse,
  type RfpDraftBriefResponse,
  type RfpHarvestResponse,
  type RfpImportXlsxResponse,
  type RfpKpis,
  type RfpListResponse,
  type RfpOpportunity,
  type RfpRegistrySource,
  type RfpTrackUrlResponse,
  type UnverifiedRoleTargetContact,
  type VerifiedRfpContact,
} from "@/lib/rfp-types";

interface RfpRadarClientProps {
  canEdit: boolean;
  canDelete: boolean;
  isPreview: boolean;
}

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
  bookmarked: boolean;
};

type InspectorTab = "overview" | "fit" | "brief";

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
  bookmarked: false,
};

const PAGE_LIMIT = 150;
const tablePlugins = tableFeatures({});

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
  const [nowMs, setNowMs] = useState<number>(0);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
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

  // Header Menus & Modals
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [importingXlsx, setImportingXlsx] = useState(false);
  const [trackModalOpen, setTrackModalOpen] = useState(false);
  const [sourcesModalOpen, setSourcesModalOpen] = useState(false);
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

  const moreMenuRef = useRef<HTMLDivElement | null>(null);
  const xlsxInputRef = useRef<HTMLInputElement | null>(null);
  const rowRefs = useRef<Record<string, HTMLTableRowElement | null>>({});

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
      setMobileDrawerOpen(true);
    }
  }, []);

  useEffect(() => {
    const handle = window.setTimeout(() => {
      setDebouncedQ(filters.q.trim());
      setOffset(0);
    }, 250);
    return () => window.clearTimeout(handle);
  }, [filters.q]);

  useEffect(() => {
    if (!moreMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) {
        setMoreMenuOpen(false);
      }
    };
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") setMoreMenuOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [moreMenuOpen]);

  const buildFilterParams = useCallback(
    (includePaging: boolean, pageOffset = offset) => {
      const qs = new URLSearchParams();
      if (filters.country !== "ALL") qs.set("country", filters.country);
      qs.set("stage", "all");
      if (filters.route !== "ALL") qs.set("route", filters.route);
      if (debouncedQ) qs.set("q", debouncedQ);
      if (filters.openOnly) qs.set("hideExpired", "true");
      if (filters.goodFitsOnly) qs.set("hideNoFit", "true");
      if (filters.bookmarked) qs.set("bookmarked", "true");
      if (includePaging) {
        qs.set("limit", String(PAGE_LIMIT));
        qs.set("offset", String(pageOffset));
      }
      return qs;
    },
    [filters, debouncedQ, offset],
  );

  const loadOpportunities = useCallback(
    async (pageOffset = offset) => {
      setLoading(true);
      try {
        const qs = buildFilterParams(true, pageOffset);
        const data = await apiFetch<RfpListResponse>(`/api/rfps?${qs.toString()}`);
        setOpportunities(data.opportunities ?? []);
        setTotalCount(data.totalCount ?? 0);
        if (data.kpis) setKpis(data.kpis);
        setSelectedId((prev) => {
          if (prev && (data.opportunities ?? []).some((item) => item.id === prev)) return prev;
          return data.opportunities?.[0]?.id ?? null;
        });
      } catch (err) {
        setNotice({
          kind: "error",
          text: err instanceof Error ? err.message : "Could not load opportunities.",
        });
      } finally {
        setLoading(false);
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

  const loadDetail = useCallback(async (id: string) => {
    setDetailLoading(true);
    try {
      const data = await apiFetch<RfpDetailResponse>(`/api/rfps/${encodeURIComponent(id)}`);
      setDetail(data);
      if (data.opportunity) {
        setEditFitRoute(data.opportunity.fit_route);
        setEditNotes(data.opportunity.notes ?? "");
        setOpportunities((prev) =>
          prev.map((item) => (item.id === data.opportunity.id ? { ...item, ...data.opportunity } : item)),
        );
      }
    } catch (err) {
      setNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not load opportunity details.",
      });
    } finally {
      setDetailLoading(false);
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

  useEffect(() => {
    void loadOpportunities(offset);
  }, [loadOpportunities, offset]);

  useEffect(() => {
    void loadSources(true);
  }, [loadSources]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      setComments([]);
      return;
    }
    setConfirmDeleteId(null);
    const listRow = opportunities.find((item) => item.id === selectedId);
    if (listRow) {
      setEditFitRoute(listRow.fit_route);
      setEditNotes(listRow.notes ?? "");
    }
    void loadDetail(selectedId);
    void loadComments(selectedId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, loadDetail, loadComments]);

  const activeOpp: RfpOpportunity | null = useMemo(() => {
    if (!selectedId) return null;
    if (detail?.opportunity?.id === selectedId) return detail.opportunity;
    return opportunities.find((item) => item.id === selectedId) ?? null;
  }, [selectedId, detail, opportunities]);

  const hasNonDefaultFilters = useMemo(() => {
    return (
      filters.country !== DEFAULT_FILTERS.country ||
      filters.route !== DEFAULT_FILTERS.route ||
      filters.q.trim() !== "" ||
      filters.openOnly !== DEFAULT_FILTERS.openOnly ||
      filters.goodFitsOnly !== DEFAULT_FILTERS.goodFitsOnly ||
      filters.bookmarked !== DEFAULT_FILTERS.bookmarked
    );
  }, [filters]);

  const updateFilter = <K extends keyof FiltersState>(key: K, value: FiltersState[K]) => {
    setFilters((prev) => ({ ...prev, [key]: value }));
    if (key !== "q") setOffset(0);
  };

  const resetFilters = () => {
    setFilters(DEFAULT_FILTERS);
    setDebouncedQ("");
    setOffset(0);
  };

  const handleSelectOpportunity = useCallback((opp: RfpOpportunity) => {
    setSelectedId(opp.id);
    setMobileDrawerOpen(true);
  }, []);

  const handleTableKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "BUTTON") return;
    if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || opportunities.length === 0) return;
    e.preventDefault();
    const currentIndex = selectedId ? opportunities.findIndex((o) => o.id === selectedId) : -1;
    const nextIndex =
      e.key === "ArrowDown"
        ? Math.min(opportunities.length - 1, currentIndex + 1)
        : Math.max(0, currentIndex <= 0 ? 0 : currentIndex - 1);
    const target = opportunities[nextIndex];
    if (target) {
      setSelectedId(target.id);
      rowRefs.current[target.id]?.scrollIntoView({ block: "nearest" });
    }
  };

  const handleSync = async () => {
    if (!canEdit || syncing) return;
    setSyncing(true);
    setNotice(null);
    try {
      const res = await apiFetch<RfpHarvestResponse>("/api/rfps/harvest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ country: filters.country }),
      });
      await Promise.all([loadOpportunities(0), loadSources(true)]);
      const scopeLabel =
        filters.country === "ALL" ? "all countries" : RFP_COUNTRY_LABELS[filters.country];
      const added = res.insertedCount ?? res.run?.items_inserted ?? 0;
      const updated = res.updatedCount ?? res.run?.items_updated ?? 0;
      setNotice({
        kind: "success",
        text: res.message || `Synced ${scopeLabel}: ${added} new, ${updated} updated.`,
      });
    } catch (err) {
      setNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not sync procurement portals.",
      });
    } finally {
      setSyncing(false);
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
      await loadOpportunities(0);
      if (res.opportunity?.id) {
        setSelectedId(res.opportunity.id);
        setMobileDrawerOpen(true);
      }
      setNotice({
        kind: "success",
        text: `Added ${res.opportunity?.buyer_org || "opportunity"} to RFP Radar.`,
      });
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
      await loadOpportunities(0);
      setNotice({
        kind: "success",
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
    setMoreMenuOpen(false);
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
        if (filters.bookmarked && !updated.is_bookmarked) {
          setOpportunities((prev) => prev.filter((item) => item.id !== opp.id));
        } else {
          setOpportunities((prev) => prev.map((item) => (item.id === opp.id ? updated : item)));
        }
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
    [canEdit, filters.bookmarked],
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
      setDetail((prev) =>
        prev && prev.opportunity?.id === opp.id ? { ...prev, opportunity: res.opportunity } : prev,
      );
      await loadOpportunities(offset);
    } catch (err) {
      setNotice({
        kind: "error",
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
      setSelectedId(null);
      setDetail(null);
      setMobileDrawerOpen(false);
      await loadOpportunities(offset);
      setNotice({ kind: "info", text: `Removed ${opp.buyer_org} opportunity.` });
    } catch (err) {
      setNotice({
        kind: "error",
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
      setDetail((prev) =>
        prev && prev.opportunity?.id === opp.id ? { ...prev, opportunity: res.opportunity } : prev,
      );
      setOpportunities((prev) =>
        prev.map((item) => (item.id === opp.id ? res.opportunity : item)),
      );
      setNotice({ kind: "success", text: "Changes saved." });
    } catch (err) {
      setNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not save changes.",
      });
    } finally {
      setSavingMeta(false);
    }
  };

  const handleDraftBrief = async (opp: RfpOpportunity) => {
    if (!canEdit) return;
    setDraftingBriefId(opp.id);
    setNotice(null);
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
      await loadDetail(opp.id);
      setInspectorTab("brief");
      setNotice({ kind: "success", text: "Outreach brief created." });
    } catch (err) {
      setNotice({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not generate brief.",
      });
    } finally {
      setDraftingBriefId(null);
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
      setNotice({
        kind: "error",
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

  const columns = useMemo<ColumnDef<typeof tablePlugins, RfpOpportunity>[]>(
    () => [
      {
        id: "opportunity",
        header: () => <span>Opportunity</span>,
        cell: ({ row }) => {
          const opp = row.original;
          const tags = Array.isArray(opp.tech_tags) ? opp.tech_tags.slice(0, 2) : [];
          return (
            <div className="min-w-[230px] max-w-[440px] space-y-1">
              <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-700">
                  {opp.country}
                </span>
                <span className="truncate font-medium">{opp.buyer_org}</span>
              </div>
              <div className="line-clamp-2 text-[13px] font-medium leading-snug text-slate-900">
                {opp.opportunity_title}
              </div>
              {tags.length > 0 && (
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {tags.map((tag) => (
                    <span
                      key={tag}
                      className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              )}
            </div>
          );
        },
      },
      {
        id: "deadline",
        header: () => <span>Deadline</span>,
        cell: ({ row }) => {
          const opp = row.original;
          const badge = computeDeadlineBadge(opp, nowMs);
          return (
            <span
              title={opp.bid_deadline_display || badge.label}
              className={`inline-flex items-center whitespace-nowrap rounded border px-2 py-0.5 text-[11px] font-medium ${
                badge.tone === "expired"
                  ? "border-red-200 bg-red-50 text-red-700"
                  : badge.tone === "urgent"
                    ? "border-amber-300 bg-amber-50 text-amber-900"
                    : badge.tone === "warning"
                      ? "border-amber-200 bg-amber-50 text-amber-800"
                      : badge.tone === "open"
                        ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                        : "border-slate-200 bg-slate-50 text-slate-600"
              }`}
            >
              {badge.label}
            </span>
          );
        },
      },
      {
        id: "fit",
        header: () => <span>Fit</span>,
        cell: ({ row }) => {
          const opp = row.original;
          const strong = opp.fit_score >= 70;
          const low = opp.fit_route === "ARCHIVED_NO_FIT";
          return (
            <div className="whitespace-nowrap text-xs">
              <span
                className={`font-semibold tabular-nums ${
                  strong ? "text-emerald-700" : low ? "text-slate-400" : "text-slate-900"
                }`}
              >
                {opp.fit_score}
              </span>
              <span className="ml-1.5 text-slate-500">· {routeLabel(opp.fit_route)}</span>
            </div>
          );
        },
      },
      {
        id: "actions",
        header: () => <span className="sr-only">Actions</span>,
        cell: ({ row }) => {
          const opp = row.original;
          const link = safeExternalUrl(opp.official_source_url) ?? safeExternalUrl(opp.aggregator_url);
          return (
            <div className="flex items-center justify-end gap-1 whitespace-nowrap">
              {link && (
                <a
                  href={link}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-orange-600"
                  title="Open original notice"
                >
                  <ExternalLink size={13} />
                </a>
              )}
              <button
                type="button"
                disabled={!canEdit || bookmarkBusyId === opp.id}
                onClick={(e) => {
                  e.stopPropagation();
                  void handleToggleBookmark(opp);
                }}
                title={opp.is_bookmarked ? "Saved" : "Save"}
                className={`rounded p-1.5 transition-colors ${
                  opp.is_bookmarked
                    ? "text-orange-600 hover:bg-orange-50"
                    : "text-slate-300 hover:bg-slate-100 hover:text-slate-600"
                }`}
              >
                <Bookmark size={13} fill={opp.is_bookmarked ? "currentColor" : "none"} />
              </button>
            </div>
          );
        },
      },
    ],
    [nowMs, canEdit, bookmarkBusyId, handleToggleBookmark],
  );

  const table = useTable({
    features: tablePlugins,
    data: opportunities,
    columns,
  });

  const currentPage = Math.floor(offset / PAGE_LIMIT) + 1;
  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_LIMIT));

  const renderInspector = (opp: RfpOpportunity) => {
    const deadlineBadge = computeDeadlineBadge(opp, nowMs);
    const portalStatus = friendlyPortalStatus(opp, nowMs);
    const officialUrl = safeExternalUrl(opp.official_source_url);
    const aggregatorUrl = safeExternalUrl(opp.aggregator_url);
    const primaryUrl = officialUrl ?? aggregatorUrl;
    const submissionUrl = safeExternalUrl(opp.submission_channel_json?.portal_url);

    const contacts = Array.isArray(opp.contacts_json) ? opp.contacts_json : [];
    const verifiedContacts = contacts.filter(
      (c): c is VerifiedRfpContact => c.kind === "verified_rfp_contact",
    );
    const metaDirty = editFitRoute !== opp.fit_route || editNotes !== (opp.notes ?? "");

    return (
      <div className="flex h-full flex-col bg-white">
        {/* Clean Header */}
        <div className="border-b border-slate-200 px-5 py-4">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="rounded bg-slate-100 px-2 py-0.5 font-medium text-slate-700">
                  {RFP_COUNTRY_LABELS[opp.country] ?? opp.country}
                </span>
                <span
                  className={`inline-flex items-center gap-1 font-medium ${
                    portalStatus.isOpen ? "text-emerald-700" : "text-red-600"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      portalStatus.isOpen ? "bg-emerald-500" : "bg-red-500"
                    }`}
                  />
                  {portalStatus.label}
                </span>
                <span className="text-slate-400">·</span>
                <span className="text-slate-500">{friendlySourceTrust(opp.verification_tier)}</span>
                {opp.archived_at && (
                  <Badge variant="secondary" className="text-[10px]">
                    Archived
                  </Badge>
                )}
              </div>

              <h2 className="text-sm font-semibold leading-snug text-slate-900">
                {opp.opportunity_title}
              </h2>
              <p className="text-xs text-slate-600">{opp.buyer_org}</p>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                disabled={!canEdit || bookmarkBusyId === opp.id}
                onClick={() => void handleToggleBookmark(opp)}
                title={opp.is_bookmarked ? "Saved" : "Save"}
                className={`rounded-md border p-1.5 transition-colors ${
                  opp.is_bookmarked
                    ? "border-orange-200 bg-orange-50 text-orange-600"
                    : "border-slate-200 text-slate-500 hover:bg-slate-50"
                }`}
              >
                <Bookmark size={14} fill={opp.is_bookmarked ? "currentColor" : "none"} />
              </button>
              <button
                type="button"
                disabled={!canEdit || archivingId === opp.id}
                onClick={() => void handleToggleArchive(opp)}
                title={opp.archived_at ? "Restore from archive" : "Archive"}
                className="rounded-md border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-50"
              >
                <Archive size={14} />
              </button>
              {canDelete &&
                (confirmDeleteId === opp.id ? (
                  <div className="flex items-center gap-1">
                    <Button
                      variant="destructive"
                      size="xs"
                      disabled={deletingId === opp.id}
                      onClick={() => void handleDelete(opp)}
                    >
                      Delete
                    </Button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="rounded p-1 text-slate-400 hover:text-slate-600"
                    >
                      <X size={13} />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(opp.id)}
                    title="Delete"
                    className="rounded-md border border-slate-200 p-1.5 text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-600"
                  >
                    <Trash2 size={14} />
                  </button>
                ))}
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(false)}
                className="rounded-md border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-50 xl:hidden"
                aria-label="Close"
              >
                <X size={14} />
              </button>
            </div>
          </div>

          {primaryUrl && (
            <div className="mt-3">
              <a
                href={primaryUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-800 transition-colors hover:border-orange-300 hover:bg-orange-50 hover:text-orange-700"
              >
                {officialUrl ? "Open Official Notice" : "View Portal Listing"}
                <ExternalLink size={12} />
              </a>
            </div>
          )}
        </div>

        {/* 3 Clean Tabs */}
        <div className="flex border-b border-slate-200 px-5">
          {(
            [
              { id: "overview", label: "Overview" },
              { id: "fit", label: "Fit & Contacts" },
              { id: "brief", label: "Brief & Team" },
            ] as const
          ).map((tab) => {
            const active = inspectorTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setInspectorTab(tab.id)}
                className={`border-b-2 px-3 py-2.5 text-xs font-medium transition-colors ${
                  active
                    ? "border-orange-600 text-orange-600"
                    : "border-transparent text-slate-500 hover:text-slate-900"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Tab Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {detailLoading && !detail ? (
            <div className="flex items-center gap-2 py-8 text-xs text-slate-500">
              <Loader2 size={14} className="animate-spin" /> Loading details...
            </div>
          ) : inspectorTab === "overview" ? (
            <div className="space-y-5">
              {/* Summary Grid */}
              <div className="grid grid-cols-2 gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 text-xs">
                <div>
                  <div className="text-[11px] text-slate-500">Deadline</div>
                  <div className="mt-0.5 font-medium text-slate-900">
                    {opp.bid_deadline_display || deadlineBadge.label}
                  </div>
                </div>

                <div>
                  <div className="text-[11px] text-slate-500">Estimated Value / EMD</div>
                  <div className="mt-0.5 font-medium text-slate-900">
                    {opp.budget_emd_text || "Not disclosed"}
                  </div>
                </div>

                <div>
                  <div className="text-[11px] text-slate-500">How to Submit</div>
                  <div className="mt-0.5 text-slate-800">
                    {submissionUrl ? (
                      <a
                        href={submissionUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-medium text-orange-600 hover:underline"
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
                  <div className="text-[11px] text-slate-500">Notice ID</div>
                  <div className="mt-0.5 truncate font-mono text-[11px] text-slate-800">
                    {opp.stable_notice_id}
                  </div>
                </div>

                {opp.buyer_team && (
                  <div className="col-span-2 border-t border-slate-200/70 pt-2">
                    <div className="text-[11px] text-slate-500">Department / Buyer Team</div>
                    <div className="mt-0.5 text-slate-800">{opp.buyer_team}</div>
                  </div>
                )}
              </div>

              {/* Requirements */}
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-slate-900">Scope & Requirements</div>
                <p className="whitespace-pre-line text-xs leading-relaxed text-slate-700">
                  {opp.requirements_verified ||
                    "Full details are available on the original procurement notice linked above."}
                </p>
              </div>

              {/* Tech Stack */}
              {(opp.stated_tech_incumbent || (opp.tech_tags && opp.tech_tags.length > 0)) && (
                <div className="space-y-2 border-t border-slate-100 pt-4">
                  <div className="text-xs font-semibold text-slate-900">Mentioned Systems & Tech</div>
                  {opp.stated_tech_incumbent && (
                    <p className="text-xs text-slate-700">{opp.stated_tech_incumbent}</p>
                  )}
                  {opp.tech_tags && opp.tech_tags.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {opp.tech_tags.map((tag) => (
                        <span
                          key={tag}
                          className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-700"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Clean Links */}
              {(officialUrl || (aggregatorUrl && aggregatorUrl !== officialUrl)) && (
                <div className="space-y-1.5 border-t border-slate-100 pt-4 text-xs">
                  <div className="font-semibold text-slate-900">Links</div>
                  <div className="flex flex-wrap gap-3">
                    {officialUrl && (
                      <a
                        href={officialUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-orange-600 hover:underline"
                      >
                        Official Portal <ExternalLink size={11} />
                      </a>
                    )}
                    {aggregatorUrl && aggregatorUrl !== officialUrl && (
                      <a
                        href={aggregatorUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-slate-600 hover:text-orange-600 hover:underline"
                      >
                        Aggregator Listing <ExternalLink size={11} />
                      </a>
                    )}
                  </div>
                </div>
              )}
            </div>
          ) : inspectorTab === "fit" ? (
            <div className="space-y-5">
              {/* Fit Card */}
              <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/50 p-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-900">MeshDefend Fit</span>
                  <span
                    className={`text-sm font-semibold tabular-nums ${
                      opp.fit_score >= 70 ? "text-emerald-700" : "text-slate-900"
                    }`}
                  >
                    {opp.fit_score} / 100
                  </span>
                </div>
                <p className="text-xs leading-relaxed text-slate-700">
                  {opp.meshdefend_fit_analysis || "Automated fit analysis unavailable."}
                </p>
              </div>

              {opp.outreach_rationale && (
                <div className="space-y-1">
                  <div className="text-xs font-semibold text-slate-900">Recommended Approach</div>
                  <p className="text-xs leading-relaxed text-slate-700">{opp.outreach_rationale}</p>
                </div>
              )}

              {(opp.technical_eligibility_risks ||
                (opp.eligibility_flags && opp.eligibility_flags.length > 0)) && (
                <div className="space-y-2 border-t border-slate-100 pt-4">
                  <div className="text-xs font-semibold text-slate-900">Key Requirements & Risks</div>
                  {opp.technical_eligibility_risks && (
                    <p className="text-xs leading-relaxed text-slate-700">
                      {opp.technical_eligibility_risks}
                    </p>
                  )}
                  {opp.eligibility_flags && opp.eligibility_flags.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {opp.eligibility_flags.map((flag) => (
                        <span
                          key={flag}
                          className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-slate-600"
                        >
                          {formatEligibilityFlag(flag)}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Buyer Contacts */}
              <div className="space-y-2 border-t border-slate-100 pt-4">
                <div className="text-xs font-semibold text-slate-900">Buyer Contacts</div>
                {verifiedContacts.length > 0 ? (
                  <div className="space-y-2">
                    {verifiedContacts.map((c, idx) => (
                      <div
                        key={`v-${idx}`}
                        className="rounded-md border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs"
                      >
                        <div className="font-medium text-slate-900">{c.name}</div>
                        {c.role && <div className="text-[11px] text-slate-500">{c.role}</div>}
                        <div className="mt-1 flex flex-wrap gap-3 text-[11px]">
                          {c.email && (
                            <a href={`mailto:${c.email}`} className="text-orange-600 hover:underline">
                              {c.email}
                            </a>
                          )}
                          {c.phone && <span className="text-slate-600">{c.phone}</span>}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">
                    No direct procurement email listed. Submit questions through the official notice portal.
                  </p>
                )}
              </div>

              {/* Route Override & Notes */}
              <div className="space-y-2.5 border-t border-slate-100 pt-4">
                <div className="text-xs font-semibold text-slate-900">Route & Notes</div>
                <select
                  value={editFitRoute}
                  disabled={!canEdit}
                  onChange={(e) => setEditFitRoute(e.target.value)}
                  className="h-8 w-full rounded-md border border-slate-200 bg-white px-2.5 text-xs text-slate-800 focus:border-orange-500 focus:outline-none"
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
                  className="w-full rounded-md border border-slate-200 p-2.5 text-xs text-slate-800 focus:border-orange-500 focus:outline-none"
                />
                {metaDirty && (
                  <div className="flex justify-end">
                    <Button
                      size="xs"
                      disabled={!canEdit || savingMeta}
                      onClick={() => void handleSaveMeta(opp)}
                      className="bg-orange-600 text-white hover:bg-orange-700"
                    >
                      {savingMeta && <Loader2 size={11} className="animate-spin" />}
                      Save Changes
                    </Button>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              {/* Generate Outreach Brief */}
              <div className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900">Outreach Brief</span>
                  <Link
                    href={`/super-intelligence?q=${encodeURIComponent(`${opp.buyer_org} ${opp.opportunity_title}`)}`}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-orange-600 hover:underline"
                  >
                    <Sparkles size={11} /> Ask AI
                  </Link>
                </div>
                <p className="text-[11px] text-slate-500">
                  Generate a tailored summary and qualification brief for this opportunity.
                </p>
                <Button
                  size="sm"
                  disabled={!canEdit || draftingBriefId === opp.id}
                  onClick={() => void handleDraftBrief(opp)}
                  className="bg-orange-600 text-white hover:bg-orange-700"
                >
                  {draftingBriefId === opp.id && <Loader2 size={12} className="animate-spin" />}
                  Generate Outreach Brief
                </Button>
              </div>

              {(detail?.briefs ?? []).length > 0 && (
                <div className="space-y-3">
                  {detail!.briefs.map((brief) => (
                    <div
                      key={brief.id}
                      className="space-y-2 rounded-lg border border-slate-200 bg-white p-3.5 text-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-semibold text-slate-900">{brief.title}</div>
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            {routeLabel(brief.target_route)} · {brief.status}
                          </div>
                        </div>
                        <Button
                          variant="outline"
                          size="xs"
                          onClick={() => {
                            void navigator.clipboard?.writeText(
                              brief.draft_body || brief.executive_summary,
                            );
                            setCopiedBriefId(brief.id);
                            window.setTimeout(() => setCopiedBriefId(null), 2000);
                          }}
                        >
                          {copiedBriefId === brief.id ? <Check size={11} /> : <Copy size={11} />}
                          {copiedBriefId === brief.id ? "Copied" : "Copy"}
                        </Button>
                      </div>

                      {brief.executive_summary && (
                        <p className="text-[11px] leading-relaxed text-slate-700">
                          {brief.executive_summary}
                        </p>
                      )}

                      {brief.draft_body && (
                        <pre className="max-h-56 overflow-y-auto whitespace-pre-wrap rounded border border-slate-200 bg-slate-50 p-2.5 font-sans text-[11px] leading-relaxed text-slate-800">
                          {brief.draft_body}
                        </pre>
                      )}

                      {Array.isArray(brief.eligibility_checklist) &&
                        brief.eligibility_checklist.length > 0 && (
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
                                className="inline-flex items-center gap-1 rounded border border-slate-200 px-1.5 py-0.5 text-[10px] text-orange-600 hover:underline"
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

              {/* Team Comments */}
              <div className="space-y-2.5 border-t border-slate-100 pt-4">
                <div className="text-xs font-semibold text-slate-900">
                  Team Comments ({comments.length})
                </div>
                {comments.length > 0 && (
                  <div className="space-y-2">
                    {comments.map((c) => (
                      <div key={c.id} className="rounded-md bg-slate-50 px-3 py-2 text-xs">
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
                      className="h-8 flex-1 rounded-md border border-slate-200 px-2.5 text-xs focus:border-orange-500 focus:outline-none"
                    />
                    <Button
                      type="submit"
                      size="sm"
                      variant="outline"
                      disabled={postingComment || !commentDraft.trim()}
                    >
                      {postingComment ? (
                        <Loader2 size={12} className="animate-spin" />
                      ) : (
                        <Send size={12} />
                      )}
                    </Button>
                  </form>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="mx-auto max-w-[1600px] space-y-4 p-4 sm:p-6">
      <input
        ref={xlsxInputRef}
        type="file"
        accept=".xlsx,.xls"
        className="hidden"
        onChange={(e) => void handleXlsxUpload(e)}
      />

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">RFP Radar</h1>
          <p className="text-xs text-slate-500">
            Verified government & enterprise IT opportunities across US, India & Indonesia.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            size="sm"
            disabled={!canEdit || syncing}
            onClick={() => void handleSync()}
            className="bg-orange-600 text-white hover:bg-orange-700"
          >
            {syncing ? (
              <Loader2 size={13} className="animate-spin" />
            ) : (
              <RefreshCw size={13} />
            )}
            {syncing
              ? "Syncing..."
              : filters.country === "ALL"
                ? "Sync"
                : `Sync ${filters.country}`}
          </Button>

          <Button
            variant="outline"
            size="sm"
            disabled={!canEdit}
            onClick={() => setTrackModalOpen(true)}
          >
            <Plus size={13} /> Track URL
          </Button>

          <div ref={moreMenuRef} className="relative">
            <Button
              variant="outline"
              size="sm"
              aria-label="More options"
              onClick={() => setMoreMenuOpen((prev) => !prev)}
            >
              <MoreHorizontal size={14} />
            </Button>

            {moreMenuOpen && (
              <div className="absolute right-0 z-30 mt-1.5 w-48 rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    setSourcesModalOpen(true);
                    void loadSources(false);
                  }}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-slate-700 hover:bg-slate-50"
                >
                  <Settings2 size={13} className="text-slate-400" />
                  Sources ({sources.filter((s) => s.is_active).length})
                </button>
                <button
                  type="button"
                  disabled={!canEdit || importingXlsx}
                  onClick={() => {
                    setMoreMenuOpen(false);
                    xlsxInputRef.current?.click();
                  }}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  <FileUp size={13} className="text-slate-400" />
                  {importingXlsx ? "Importing..." : "Import Excel (.xlsx)"}
                </button>
                <button
                  type="button"
                  onClick={handleExportXlsx}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-slate-700 hover:bg-slate-50"
                >
                  <Download size={13} className="text-slate-400" />
                  Export Excel (.xlsx)
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Preview / Feedback */}
      {isPreview && (
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
          Preview mode — sign in to sync portals or edit opportunities.
        </div>
      )}

      {notice && (
        <div
          className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
            notice.kind === "error"
              ? "border-red-200 bg-red-50 text-red-700"
              : notice.kind === "success"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : "border-slate-200 bg-slate-50 text-slate-700"
          }`}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-current opacity-60 hover:opacity-100"
          >
            <X size={13} />
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: "Open RFPs", value: kpis.activeOpen },
          { label: "Closing Within 7d", value: kpis.closingSoon7d },
          { label: "Official Portals", value: kpis.primaryVerified },
          { label: "Strong Fit", value: kpis.partnerAndHighFit },
        ].map((stat) => (
          <div key={stat.label} className="rounded-lg border border-slate-200 bg-white px-4 py-3">
            <div className="text-xs font-medium text-slate-500">{stat.label}</div>
            <div className="mt-1 text-xl font-semibold tabular-nums text-slate-900">
              {stat.value}
            </div>
          </div>
        ))}
      </div>

      {/* Single Clean Filter Row */}
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2.5">
        <div className="inline-flex rounded-md border border-slate-200 bg-slate-50 p-0.5">
          {(
            [
              { id: "ALL", label: "All" },
              { id: "US", label: "US" },
              { id: "IN", label: "India" },
              { id: "ID", label: "Indonesia" },
            ] as const
          ).map((c) => {
            const active = filters.country === c.id;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => updateFilter("country", c.id)}
                className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                  active
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {c.label}
              </button>
            );
          })}
        </div>

        <div className="relative min-w-[200px] flex-1">
          <Search
            size={13}
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400"
          />
          <input
            type="text"
            value={filters.q}
            onChange={(e) => updateFilter("q", e.target.value)}
            placeholder="Search company, title, or tech..."
            className="h-8 w-full rounded-md border border-slate-200 bg-white pl-8 pr-3 text-xs text-slate-800 placeholder:text-slate-400 focus:border-orange-500 focus:outline-none"
          />
        </div>

        <select
          value={filters.route}
          onChange={(e) => updateFilter("route", e.target.value as FiltersState["route"])}
          className="h-8 rounded-md border border-slate-200 bg-white px-2.5 text-xs text-slate-700"
        >
          <option value="ALL">All Routes</option>
          <option value="DIRECT_BID">Direct Bid</option>
          <option value="MSP_PARTNER_COSELL">MSP Partner</option>
          <option value="RESELLER_ADJACENCY">Reseller</option>
          <option value="ARCHIVED_NO_FIT">Low Fit</option>
        </select>

        <button
          type="button"
          onClick={() => updateFilter("openOnly", !filters.openOnly)}
          className={`h-8 rounded-md border px-2.5 text-xs font-medium transition-colors ${
            filters.openOnly
              ? "border-slate-800 bg-slate-900 text-white"
              : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
          }`}
        >
          Open Only
        </button>

        <button
          type="button"
          onClick={() => updateFilter("goodFitsOnly", !filters.goodFitsOnly)}
          className={`h-8 rounded-md border px-2.5 text-xs font-medium transition-colors ${
            filters.goodFitsOnly
              ? "border-slate-800 bg-slate-900 text-white"
              : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
          }`}
        >
          Good Fits Only
        </button>

        <button
          type="button"
          onClick={() => updateFilter("bookmarked", !filters.bookmarked)}
          className={`inline-flex h-8 items-center gap-1 rounded-md border px-2.5 text-xs font-medium transition-colors ${
            filters.bookmarked
              ? "border-orange-300 bg-orange-50 text-orange-700"
              : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
          }`}
        >
          <Bookmark size={12} fill={filters.bookmarked ? "currentColor" : "none"} />
          Saved
        </button>

        {hasNonDefaultFilters && (
          <button
            type="button"
            onClick={resetFilters}
            className="inline-flex h-8 items-center gap-1 px-2 text-xs font-medium text-slate-500 hover:text-slate-900"
          >
            <RotateCcw size={12} /> Reset
          </button>
        )}
      </div>

      {/* Main Workspace */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Table */}
        <div
          tabIndex={0}
          onKeyDown={handleTableKeyDown}
          className="overflow-hidden rounded-lg border border-slate-200 bg-white focus:outline-none xl:col-span-7"
        >
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-16 text-xs text-slate-500">
              <Loader2 size={14} className="animate-spin" /> Loading opportunities...
            </div>
          ) : opportunities.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 px-6 py-16 text-center">
              <p className="text-sm font-medium text-slate-800">No opportunities match these filters</p>
              <p className="text-xs text-slate-500">
                Try clearing filters or click Sync to check procurement portals.
              </p>
              {hasNonDefaultFilters && (
                <Button variant="outline" size="xs" onClick={resetFilters} className="mt-1">
                  Reset filters
                </Button>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left">
                <thead>
                  {table.getHeaderGroups().map((headerGroup) => (
                    <tr
                      key={headerGroup.id}
                      className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-semibold uppercase tracking-wide text-slate-500"
                    >
                      {headerGroup.headers.map((header) => (
                        <th key={header.id} className="px-3.5 py-2.5">
                          <table.FlexRender header={header} />
                        </th>
                      ))}
                    </tr>
                  ))}
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {table.getRowModel().rows.map((row) => {
                    const opp = row.original;
                    const isSelected = opp.id === selectedId;
                    return (
                      <tr
                        key={row.id}
                        ref={(el) => {
                          rowRefs.current[opp.id] = el;
                        }}
                        onClick={() => handleSelectOpportunity(opp)}
                        className={`cursor-pointer transition-colors ${
                          isSelected
                            ? "bg-orange-50/50 hover:bg-orange-50/70"
                            : "bg-white hover:bg-slate-50"
                        }`}
                      >
                        {row.getAllCells().map((cell) => (
                          <td
                            key={cell.id}
                            className={`px-3.5 py-3 align-middle ${
                              isSelected ? "first:border-l-2 first:border-l-orange-600" : ""
                            }`}
                          >
                            <table.FlexRender cell={cell} />
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {totalCount > PAGE_LIMIT && (
            <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-600">
              <span>
                Page {currentPage} of {totalPages} ({totalCount} total)
              </span>
              <div className="flex items-center gap-1.5">
                <Button
                  variant="outline"
                  size="xs"
                  disabled={offset <= 0}
                  onClick={() => setOffset((prev) => Math.max(0, prev - PAGE_LIMIT))}
                >
                  <ChevronLeft size={12} /> Prev
                </Button>
                <Button
                  variant="outline"
                  size="xs"
                  disabled={offset + PAGE_LIMIT >= totalCount}
                  onClick={() => setOffset((prev) => prev + PAGE_LIMIT)}
                >
                  Next <ChevronRight size={12} />
                </Button>
              </div>
            </div>
          )}
        </div>

        {/* Desktop Inspector */}
        <div className="hidden overflow-hidden rounded-lg border border-slate-200 bg-white xl:col-span-5 xl:block xl:h-[calc(100vh-265px)] xl:min-h-[540px]">
          {activeOpp ? (
            renderInspector(activeOpp)
          ) : (
            <div className="flex h-full items-center justify-center p-6 text-xs text-slate-400">
              Select an opportunity to inspect details.
            </div>
          )}
        </div>
      </div>

      {/* Mobile Drawer */}
      {mobileDrawerOpen && activeOpp && (
        <div className="fixed inset-0 z-40 flex justify-end bg-slate-900/30 xl:hidden">
          <div className="h-full w-full max-w-md overflow-hidden bg-white shadow-xl">
            {renderInspector(activeOpp)}
          </div>
        </div>
      )}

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
                  className="h-9 w-full rounded-md border border-slate-200 px-3 text-xs focus:border-orange-500 focus:outline-none"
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
                className="bg-orange-600 text-white hover:bg-orange-700"
              >
                {trackingUrl && <Loader2 size={12} className="animate-spin" />}
                Add Opportunity
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* Sources Modal */}
      {sourcesModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4">
          <div className="flex max-h-[80vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
              <div className="flex items-center gap-2">
                <Globe size={15} className="text-slate-500" />
                <h2 className="text-sm font-semibold text-slate-900">Procurement Sources</h2>
              </div>
              <button
                type="button"
                onClick={() => setSourcesModalOpen(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X size={15} />
              </button>
            </div>

            <div className="flex-1 divide-y divide-slate-100 overflow-y-auto px-5 py-2">
              {sourcesLoading ? (
                <div className="flex items-center gap-2 py-8 text-xs text-slate-500">
                  <Loader2 size={13} className="animate-spin" /> Loading sources...
                </div>
              ) : (
                sources.map((src) => (
                  <div key={src.id} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-700">
                          {src.country}
                        </span>
                        <span className="truncate font-medium text-slate-900">{src.name}</span>
                      </div>
                      <div className="mt-0.5 truncate text-[11px] text-slate-500">
                        {src.last_ok_at
                          ? `Last synced ${formatUtcDate(src.last_ok_at)}`
                          : "Not synced yet"}
                        {src.fail_count > 0 && ` · ${src.fail_count} failed`}
                      </div>
                    </div>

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
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
