"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Archive,
  Bookmark,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Filter,
  FlaskConical,
  History,
  LoaderCircle,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  UserCheck,
  Wand2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { PET_SPOTLIGHT_RING_CLASS, usePetUrlSync, useWorkspacePetOptional } from "@/components/workspace-pet-context";
import { ConfigRegistryModal } from "./cyber-incidents/config-registry-modal";
import { IncidentDetailDrawer } from "./cyber-incidents/incident-detail-drawer";
import {
  ACTION_META,
  formatRelativeTime,
  formatTimestampLocal,
  RECOVERY_META,
  RELEVANCE_META,
  type ActiveSubTab,
  type CyberIncident,
  type IncidentTelemetry,
  type QueueView,
} from "./cyber-incidents/types";

interface RegistrySource {
  id: string;
  name: string;
  source_type: string;
  url: string;
  layer: number;
  tier: number;
  country_focus: string;
  is_active: boolean;
  is_custom: boolean;
  fail_count: number;
  consecutive_zero_runs: number;
  last_ok_at: string | null;
  last_attempted_at?: string | null;
  last_succeeded_at?: string | null;
  last_item_count?: number | null;
  last_unique_count?: number | null;
  last_error: string | null;
}

interface PipelineRun {
  id: string;
  run_type: string;
  started_at: string;
  completed_at: string | null;
  items_fetched: number;
  items_new_raw: number;
  incidents_new: number;
  incidents_merged: number;
  status: string;
}

const COUNTRY_OPTIONS = [
  { value: "ALL", label: "All Countries" },
  { value: "US", label: "USA (US)" },
  { value: "IN", label: "India (IN)" },
  { value: "ID", label: "Indonesia (ID)" },
  { value: "UK", label: "United Kingdom (UK)" },
  { value: "AU", label: "Australia (AU)" },
  { value: "CA", label: "Canada (CA)" },
  { value: "DE", label: "Germany (DE)" },
  { value: "FR", label: "France (FR)" },
  { value: "JP", label: "Japan (JP)" },
  { value: "SG", label: "Singapore (SG)" },
  { value: "AE", label: "UAE (AE)" },
  { value: "GLOBAL", label: "Global" },
];

const PAGE_SIZE = 50;

async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { cache: "no-store", ...init });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error || `Request failed (${res.status})`);
  return body as T;
}

function buildPageNumbers(current: number, total: number): Array<number | "ellipsis"> {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const pages: Array<number | "ellipsis"> = [1];
  if (current > 3) pages.push("ellipsis");
  for (let p = Math.max(2, current - 1); p <= Math.min(total - 1, current + 1); p += 1) {
    pages.push(p);
  }
  if (current < total - 2) pages.push("ellipsis");
  pages.push(total);
  return pages;
}

export function CyberIncidentsClient() {
  const petCtx = useWorkspacePetOptional();
  const petUrlSkipFirstRef = useRef(true);
  // Navigation & queue state (initialized from URL on mount for sharing / back nav)
  const [subTab, setSubTab] = useState<ActiveSubTab>("incidents");
  const [queueView, setQueueView] = useState<QueueView>("qualified");
  const [savedScope, setSavedScope] = useState<"team" | "my">("team");

  // Filters
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [country, setCountry] = useState("ALL");
  const [relevanceFilter, setRelevanceFilter] = useState("ALL");
  const [recoveryFilter, setRecoveryFilter] = useState("ALL");
  const [industryFilter, setIndustryFilter] = useState("all");
  const [impactFilter, setImpactFilter] = useState("ALL");
  const [priorityFilter, setPriorityFilter] = useState("ALL");
  const [actionFilter, setActionFilter] = useState("ALL");
  const [ownerFilter, setOwnerFilter] = useState("ALL");
  const [eventFilter, setEventFilter] = useState("ALL");
  const [dateField, setDateField] = useState("material_update");
  const [timeMode, setTimeMode] = useState<"all" | "24h" | "7d" | "30d" | "30-90" | "90-180" | "180+" | "custom">("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [sortOrder, setSortOrder] = useState("priority");
  const [showMoreFilters, setShowMoreFilters] = useState(false);

  // Pagination & Selection
  const [currentPage, setCurrentPage] = useState(1);
  const [pageJumpInput, setPageJumpInput] = useState("1");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());
  const rowRefs = useRef<Map<string, HTMLButtonElement | null>>(new Map());
  const lastFocusedIdRef = useRef<string | null>(null);
  const initializedUrlRef = useRef(false);

  // Data
  const [incidents, setIncidents] = useState<CyberIncident[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [telemetry, setTelemetry] = useState<IncidentTelemetry>({
    total24h: 0,
    totalWindow: 0,
    criticalHigh: 0,
    indiaCount: 0,
    usaCount: 0,
    deepBriefsReady: 0,
    savedCount: 0,
    sourcesActive: 0,
    sourcesHealthy: 0,
    activeAlerts: 0,
  });
  const [sources, setSources] = useState<RegistrySource[]>([]);
  const [runs, setRuns] = useState<PipelineRun[]>([]);

  // Loading & Action state
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [refreshingFeed, setRefreshingFeed] = useState(false);
  const [syncing24h, setSyncing24h] = useState(false);
  const [bookmarkingId, setBookmarkingId] = useState<string | null>(null);
  const [enrichingId, setEnrichingId] = useState<string | null>(null);
  const [autoRefreshBrief, setAutoRefreshBrief] = useState(true);
  const [autoBriefReady, setAutoBriefReady] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkAction, setBulkAction] = useState<"save" | "archive" | "unarchive" | "assign" | "recompute" | "refresh_ai" | null>(null);
  const [bulkAiProgress, setBulkAiProgress] = useState<{ done: number; total: number; updated: number; failed: number } | null>(null);
  const bulkCancelRef = useRef(false);
  const [notice, setNotice] = useState<{ kind: "info" | "success" | "error"; text: string } | null>(null);

  // Modals / Popovers
  const [configModalOpen, setConfigModalOpen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [exportType, setExportType] = useState<"opportunities" | "updates" | "evidence" | "legacy">("opportunities");
  const [exportScope, setExportScope] = useState<"filtered" | "selected" | "all">("filtered");
  const [exporting, setExporting] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!exportMenuOpen) return;
    const handleOutside = (ev: MouseEvent) => {
      if (exportMenuRef.current && ev.target instanceof Node && !exportMenuRef.current.contains(ev.target)) {
        setExportMenuOpen(false);
      }
    };
    const handleEsc = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") setExportMenuOpen(false);
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleEsc);
    };
  }, [exportMenuOpen]);

  // Custom Source form
  const [showAddSource, setShowAddSource] = useState(false);
  const [newSrcName, setNewSrcName] = useState("");
  const [newSrcType, setNewSrcType] = useState("rss");
  const [newSrcUrl, setNewSrcUrl] = useState("");
  const [newSrcCountry, setNewSrcCountry] = useState("US");
  const [addingSource, setAddingSource] = useState(false);
  const [testingSourceId, setTestingSourceId] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<{ id: string; ok: boolean; text: string } | null>(null);

  // Read initial URL state once
  useEffect(() => {
    if (initializedUrlRef.current || typeof window === "undefined") return;
    initializedUrlRef.current = true;
    const sp = new URLSearchParams(window.location.search);
    const t = sp.get("tab") as ActiveSubTab | null;
    if (t && ["incidents", "saved", "vulns", "reports", "sources"].includes(t)) setSubTab(t);
    const v = sp.get("view") as QueueView | null;
    if (v && ["qualified", "outreach_ready", "research", "monitor_deferred", "recent_updates", "all", "archived"].includes(v)) {
      setQueueView(v);
    }
    if (sp.get("q")) {
      setSearchQuery(sp.get("q")!);
      setDebouncedSearch(sp.get("q")!);
    }
    if (sp.get("country")) setCountry(sp.get("country")!);
    if (sp.get("relevance")) setRelevanceFilter(sp.get("relevance")!);
    if (sp.get("recovery")) setRecoveryFilter(sp.get("recovery")!);
    if (sp.get("industry")) setIndustryFilter(sp.get("industry")!);
    if (sp.get("impact")) setImpactFilter(sp.get("impact")!);
    if (sp.get("priority")) setPriorityFilter(sp.get("priority")!);
    if (sp.get("action")) setActionFilter(sp.get("action")!);
    if (sp.get("owner")) setOwnerFilter(sp.get("owner")!);
    if (sp.get("sort")) setSortOrder(sp.get("sort")!);
    const tm = sp.get("time") as "all" | "24h" | "7d" | "30d" | "30-90" | "90-180" | "180+" | "custom" | null;
    if (tm && ["all", "24h", "7d", "30d", "30-90", "90-180", "180+", "custom"].includes(tm)) setTimeMode(tm);
    if (sp.get("from")) setFromDate(sp.get("from")!);
    if (sp.get("to")) setToDate(sp.get("to")!);
    if (sp.get("dateField")) setDateField(sp.get("dateField")!);
    if (sp.get("id")) setSelectedId(sp.get("id")!);
    const p = Number.parseInt(sp.get("page") || "1", 10);
    if (Number.isFinite(p) && p >= 1) {
      setCurrentPage(p);
      setPageJumpInput(String(p));
    }
    try {
      const savedAutoBrief = window.localStorage.getItem("cyber_incidents_auto_refresh_brief");
      if (savedAutoBrief === "false") setAutoRefreshBrief(false);
    } catch {}
    setAutoBriefReady(true);
  }, []);

  usePetUrlSync((sp) => {
    if (petUrlSkipFirstRef.current) {
      petUrlSkipFirstRef.current = false;
      if (!sp.get("highlight") && !sp.get("id")) return;
    }
    const hlParam = sp.get("highlight");
    const idParam = sp.get("id");
    const hasSpotlight = Boolean(hlParam || idParam);
    const t = sp.get("tab") as ActiveSubTab | null;
    if (t && ["incidents", "saved", "vulns", "reports", "sources"].includes(t)) {
      setSubTab(t);
    } else if (hasSpotlight && !t) {
      setSubTab("incidents");
    }
    const v = sp.get("view") as QueueView | null;
    if (v && ["qualified", "outreach_ready", "research", "monitor_deferred", "recent_updates", "all", "archived"].includes(v)) {
      setQueueView(v);
    }
    if (sp.get("q") !== null) {
      setSearchQuery(sp.get("q") || "");
      setDebouncedSearch(sp.get("q") || "");
    } else if (hasSpotlight) {
      setSearchQuery("");
      setDebouncedSearch("");
    }
    const cParam = sp.get("country");
    const relParam = sp.get("relevance");
    const recParam = sp.get("recovery");
    const indParam = sp.get("industry");
    const impParam = sp.get("impact");
    const prioParam = sp.get("priority");
    const actParam = sp.get("action");
    const ownParam = sp.get("owner");
    const tmParam = sp.get("time") as "all" | "24h" | "7d" | "30d" | "30-90" | "90-180" | "180+" | "custom" | null;
    const fromParam = sp.get("from");
    const toParam = sp.get("to");
    const sortParam = sp.get("sort");

    if (cParam) setCountry(cParam);
    else if (hasSpotlight) setCountry("ALL");

    if (relParam) setRelevanceFilter(relParam);
    else if (hasSpotlight) setRelevanceFilter("ALL");

    if (recParam) setRecoveryFilter(recParam);
    else if (hasSpotlight) setRecoveryFilter("ALL");

    if (indParam) setIndustryFilter(indParam);
    else if (hasSpotlight) setIndustryFilter("all");

    if (impParam) setImpactFilter(impParam);
    else if (hasSpotlight) setImpactFilter("ALL");

    if (prioParam) setPriorityFilter(prioParam);
    else if (hasSpotlight) setPriorityFilter("ALL");

    if (actParam) setActionFilter(actParam);
    else if (hasSpotlight) setActionFilter("ALL");

    if (ownParam) setOwnerFilter(ownParam);
    else if (hasSpotlight) setOwnerFilter("ALL");

    if (tmParam && ["all", "24h", "7d", "30d", "30-90", "90-180", "180+", "custom"].includes(tmParam)) {
      setTimeMode(tmParam);
    } else if (hasSpotlight) {
      setTimeMode("all");
    }

    if (fromParam !== null) setFromDate(fromParam);
    else if (hasSpotlight) setFromDate("");

    if (toParam !== null) setToDate(toParam);
    else if (hasSpotlight) setToDate("");

    if (sortParam) setSortOrder(sortParam);
    if (hasSpotlight) {
      setEventFilter("ALL");
      setCurrentPage(1);
      setPageJumpInput("1");
    }
    if (idParam) setSelectedId(idParam);
  });

  const toggleAutoRefreshBrief = useCallback(() => {
    setAutoRefreshBrief((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem("cyber_incidents_auto_refresh_brief", String(next));
      } catch {}
      return next;
    });
  }, []);

  // Debounce search input
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchQuery.trim());
    }, 280);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  // Sync active filters/view to URL cleanly
  useEffect(() => {
    if (typeof window === "undefined" || !initializedUrlRef.current) return;
    const sp = new URLSearchParams();
    if (subTab !== "incidents") sp.set("tab", subTab);
    if (subTab === "incidents" && queueView !== "qualified") sp.set("view", queueView);
    if (debouncedSearch) sp.set("q", debouncedSearch);
    if (country !== "ALL") sp.set("country", country);
    if (relevanceFilter !== "ALL") sp.set("relevance", relevanceFilter);
    if (recoveryFilter !== "ALL") sp.set("recovery", recoveryFilter);
    if (industryFilter !== "all") sp.set("industry", industryFilter);
    if (impactFilter !== "ALL") sp.set("impact", impactFilter);
    if (priorityFilter !== "ALL") sp.set("priority", priorityFilter);
    if (actionFilter !== "ALL") sp.set("action", actionFilter);
    if (ownerFilter !== "ALL") sp.set("owner", ownerFilter);
    if (timeMode !== "all") sp.set("time", timeMode);
    if (fromDate) sp.set("from", fromDate);
    if (toDate) sp.set("to", toDate);
    if (dateField !== "material_update") sp.set("dateField", dateField);
    if (sortOrder !== "priority") sp.set("sort", sortOrder);
    if (currentPage > 1) sp.set("page", String(currentPage));
    if (selectedId) sp.set("id", selectedId);
    const existingHighlight = new URLSearchParams(window.location.search).get("highlight");
    if (existingHighlight) sp.set("highlight", existingHighlight);
    const qs = sp.toString();
    const targetUrl = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
    window.history.replaceState(null, "", targetUrl);
  }, [
    subTab,
    queueView,
    debouncedSearch,
    country,
    relevanceFilter,
    recoveryFilter,
    industryFilter,
    impactFilter,
    priorityFilter,
    actionFilter,
    ownerFilter,
    timeMode,
    fromDate,
    toDate,
    dateField,
    sortOrder,
    currentPage,
    selectedId,
  ]);

  const activeFilterCount = useMemo(() => {
    let n = 0;
    if (country !== "ALL") n += 1;
    if (relevanceFilter !== "ALL") n += 1;
    if (recoveryFilter !== "ALL") n += 1;
    if (industryFilter !== "all") n += 1;
    if (impactFilter !== "ALL") n += 1;
    if (priorityFilter !== "ALL") n += 1;
    if (actionFilter !== "ALL") n += 1;
    if (ownerFilter !== "ALL") n += 1;
    if (eventFilter !== "ALL") n += 1;
    if (timeMode !== "all") n += 1;
    if (debouncedSearch) n += 1;
    return n;
  }, [
    country,
    relevanceFilter,
    recoveryFilter,
    industryFilter,
    impactFilter,
    priorityFilter,
    actionFilter,
    ownerFilter,
    eventFilter,
    timeMode,
    debouncedSearch,
  ]);

  const clearAllFilters = () => {
    setSearchQuery("");
    setDebouncedSearch("");
    setCountry("ALL");
    setRelevanceFilter("ALL");
    setRecoveryFilter("ALL");
    setIndustryFilter("all");
    setImpactFilter("ALL");
    setPriorityFilter("ALL");
    setActionFilter("ALL");
    setOwnerFilter("ALL");
    setEventFilter("ALL");
    setTimeMode("all");
    setFromDate("");
    setToDate("");
    setCurrentPage(1);
    setPageJumpInput("1");
  };

  const buildFeedParams = useCallback(() => {
    const qs = new URLSearchParams();
    qs.set("limit", String(PAGE_SIZE));
    qs.set("offset", String((currentPage - 1) * PAGE_SIZE));
    qs.set("sort", sortOrder);

    const timeModeToDaysParam = (mode: typeof timeMode) =>
      mode === "24h"
        ? "1"
        : mode === "7d"
          ? "7"
          : mode === "30d"
            ? "30"
            : mode === "30-90"
              ? "30-90"
              : mode === "90-180"
                ? "90-180"
                : mode === "180+"
                  ? "180+"
                  : "all";

    if (subTab === "saved") {
      qs.set("saved", "true");
      qs.set("savedScope", savedScope);
      qs.set("days", "all");
    } else if (subTab === "vulns") {
      qs.set("kind", "vulnerability,advisory");
      if (timeMode === "custom") {
        if (fromDate) qs.set("from", fromDate);
        if (toDate) qs.set("to", toDate);
      } else {
        qs.set("days", timeModeToDaysParam(timeMode));
      }
    } else if (subTab === "reports") {
      qs.set("kind", "threat_report");
      if (timeMode === "custom") {
        if (fromDate) qs.set("from", fromDate);
        if (toDate) qs.set("to", toDate);
      } else {
        qs.set("days", timeModeToDaysParam(timeMode));
      }
    } else {
      qs.set("kind", "incident");
      qs.set("view", queueView);
      if (queueView === "recent_updates" && timeMode === "all") {
        qs.set("days", "1");
        qs.set("dateField", "material_update");
      } else if (timeMode === "custom") {
        if (fromDate) qs.set("from", fromDate);
        if (toDate) qs.set("to", toDate);
        qs.set("dateField", dateField);
      } else {
        qs.set("days", timeModeToDaysParam(timeMode));
        qs.set("dateField", dateField);
      }
    }

    if (country !== "ALL") qs.set("country", country);
    if (relevanceFilter !== "ALL") qs.set("relevance", relevanceFilter);
    if (recoveryFilter !== "ALL") qs.set("recovery", recoveryFilter);
    if (industryFilter !== "all") qs.set("industry", industryFilter);
    if (impactFilter !== "ALL") qs.set("impact", impactFilter);
    if (priorityFilter !== "ALL") qs.set("priority", priorityFilter);
    if (actionFilter !== "ALL") qs.set("action", actionFilter);
    if (ownerFilter !== "ALL") qs.set("owner", ownerFilter);
    if (eventFilter !== "ALL") qs.set("event", eventFilter);
    if (debouncedSearch) qs.set("q", debouncedSearch);
    if (currentPage === 1 && typeof window !== "undefined") {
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
    return qs;
  }, [
    currentPage,
    sortOrder,
    subTab,
    savedScope,
    queueView,
    timeMode,
    fromDate,
    toDate,
    dateField,
    country,
    relevanceFilter,
    recoveryFilter,
    industryFilter,
    impactFilter,
    priorityFilter,
    actionFilter,
    ownerFilter,
    eventFilter,
    debouncedSearch,
  ]);

  const hasLoadedOnceRef = useRef(false);
  const loadSeqRef = useRef(0);
  const [filtering, setFiltering] = useState(false);

  const loadData = useCallback(async (opts?: { silent?: boolean }) => {
    const seq = ++loadSeqRef.current;
    if (!opts?.silent) {
      if (!hasLoadedOnceRef.current) setLoading(true);
      else setFiltering(true);
    }
    setLoadError("");
    try {
      if (subTab === "sources") {
        const [srcRes, runsRes] = await Promise.all([
          apiFetch<{ sources: RegistrySource[] }>("/api/cyber-incidents/sources"),
          apiFetch<{ runs: PipelineRun[] }>("/api/cyber-incidents/runs"),
        ]);
        if (seq !== loadSeqRef.current) return;
        setSources(srcRes.sources ?? []);
        setRuns(runsRes.runs ?? []);
        hasLoadedOnceRef.current = true;
        return;
      }

      const qs = buildFeedParams();
      const feedRes = await apiFetch<{
        incidents: CyberIncident[];
        totalCount: number;
        telemetry: IncidentTelemetry;
      }>(`/api/cyber-incidents?${qs.toString()}`);
      if (seq !== loadSeqRef.current) return;
      setIncidents(feedRes.incidents ?? []);
      setTotalCount(feedRes.totalCount ?? 0);
      setTelemetry(feedRes.telemetry);
      hasLoadedOnceRef.current = true;
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      if (!opts?.silent) {
        setLoadError(err instanceof Error ? err.message : "Failed to load Cyber Incidents.");
      }
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
        setFiltering(false);
      }
    }
  }, [subTab, buildFeedParams]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Reset page to 1 when filters or view change
  const switchQueueView = (next: QueueView) => {
    setSubTab("incidents");
    setQueueView(next);
    setCurrentPage(1);
    setPageJumpInput("1");
    setCheckedIds(new Set());
  };

  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
  const safePage = Math.max(1, Math.min(totalPages, currentPage));
  const pageStart = totalCount === 0 ? 0 : (safePage - 1) * PAGE_SIZE + 1;
  const pageEnd = Math.min(totalCount, safePage * PAGE_SIZE);

  const goToPage = (p: number) => {
    const target = Math.max(1, Math.min(totalPages, p));
    setCurrentPage(target);
    setPageJumpInput(String(target));
    setCheckedIds(new Set());
  };

  const [pinnedDrawerIncident, setPinnedDrawerIncident] = useState<CyberIncident | null>(null);
  const [deepLinkedIncident, setDeepLinkedIncident] = useState<CyberIncident | null>(null);

  const selectedListIncident = useMemo(
    () => (selectedId ? incidents.find((i) => i.id === selectedId) ?? null : null),
    [incidents, selectedId],
  );

  // Keep pinnedDrawerIncident synchronized with fresh list rows so background refreshes never close/remount the drawer
  useEffect(() => {
    if (!selectedId) {
      setPinnedDrawerIncident(null);
      return;
    }
    if (selectedListIncident) {
      setPinnedDrawerIncident(selectedListIncident);
    }
  }, [selectedId, selectedListIncident]);

  // Only fetch /dossier for direct deep links (?id=...) when neither the table nor pinned state already holds the row
  useEffect(() => {
    if (!selectedId) {
      setDeepLinkedIncident(null);
      return;
    }
    if (selectedListIncident || pinnedDrawerIncident?.id === selectedId) {
      return;
    }
    let cancelled = false;
    void apiFetch<{ incident: CyberIncident }>(`/api/cyber-incidents/${encodeURIComponent(selectedId)}/dossier`)
      .then((res) => {
        if (!cancelled) {
          setDeepLinkedIncident(res.incident);
          setPinnedDrawerIncident(res.incident);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [selectedId, selectedListIncident, pinnedDrawerIncident]);

  const activeDrawerIncident = useMemo(() => {
    if (!selectedId) return null;
    if (selectedListIncident) return selectedListIncident;
    if (pinnedDrawerIncident?.id === selectedId) return pinnedDrawerIncident;
    if (deepLinkedIncident?.id === selectedId) return deepLinkedIncident;
    return null;
  }, [selectedId, selectedListIncident, pinnedDrawerIncident, deepLinkedIncident]);

  const openIncident = (id: string) => {
    lastFocusedIdRef.current = id;
    const match = incidents.find((i) => i.id === id);
    if (match) {
      setPinnedDrawerIncident(match);
    }
    setSelectedId(id);
  };

  const closeIncident = useCallback(() => {
    const restoreId = lastFocusedIdRef.current;
    setSelectedId(null);
    setPinnedDrawerIncident(null);
    setDeepLinkedIncident(null);
    if (restoreId) {
      requestAnimationFrame(() => {
        rowRefs.current.get(restoreId)?.focus();
      });
    }
  }, []);

  const handleRefreshFeed = async () => {
    setRefreshingFeed(true);
    try {
      await loadData({ silent: true });
    } finally {
      setRefreshingFeed(false);
    }
  };

  const handleSyncLast24h = async () => {
    setSyncing24h(true);
    setNotice({ kind: "info", text: "Started non-blocking Last 24h source sync..." });
    try {
      await apiFetch("/api/cyber-incidents/sync-24h", { method: "POST" });
      setNotice({ kind: "success", text: "24h sync running in background; refresh shortly for latest disclosures." });
      await loadData({ silent: true });
    } catch (err) {
      setNotice({ kind: "error", text: err instanceof Error ? err.message : "Sync failed." });
    } finally {
      setSyncing24h(false);
    }
  };

  const handleToggleSaveIncident = async (
    inc: CyberIncident,
    visibility: "team" | "private" = "team",
    followUpDays = "",
  ) => {
    setBookmarkingId(inc.id);
    try {
      const nextSaved = !inc.is_saved || Boolean(followUpDays);
      if (!nextSaved) {
        await apiFetch(`/api/cyber-incidents/${encodeURIComponent(inc.id)}/save`, { method: "DELETE" });
      } else {
        const followUpAt =
          followUpDays && Number.isFinite(Number(followUpDays))
            ? new Date(Date.now() + Number(followUpDays) * 86_400_000).toISOString()
            : undefined;
        await apiFetch(`/api/cyber-incidents/${encodeURIComponent(inc.id)}/save`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ visibility, followUpAt }),
        });
      }
      setPinnedDrawerIncident((prev) =>
        prev && prev.id === inc.id ? { ...prev, is_saved: nextSaved } : prev,
      );
      await loadData({ silent: true });
    } catch (err) {
      setNotice({ kind: "error", text: err instanceof Error ? err.message : "Bookmark failed." });
    } finally {
      setBookmarkingId(null);
    }
  };

  const handleRunDeepBrief = async (inc: CyberIncident) => {
    setEnrichingId(inc.id);
    try {
      const res = await apiFetch<{ incident?: CyberIncident }>(
        `/api/cyber-incidents/${encodeURIComponent(inc.id)}/deep-brief`,
        { method: "POST" },
      );
      if (res?.incident) {
        setPinnedDrawerIncident((prev) =>
          prev && prev.id === inc.id ? { ...prev, ...res.incident } : res.incident ?? prev,
        );
        setIncidents((prev) =>
          prev.map((row) => (row.id === inc.id ? { ...row, ...res.incident } : row)),
        );
      }
      await loadData({ silent: true });
    } catch (err) {
      setNotice({ kind: "error", text: err instanceof Error ? err.message : "Source analysis failed." });
      throw err;
    } finally {
      setEnrichingId(null);
    }
  };

  const handleExportCsv = async () => {
    setExporting(true);
    try {
      const qs = buildFeedParams();
      qs.delete("limit");
      qs.delete("offset");
      if (subTab === "sources") {
        qs.set("view", "sources");
      } else {
        qs.set("type", exportType);
        qs.set("scope", exportScope);
        if (exportScope === "selected") {
          if (checkedIds.size === 0) throw new Error("Check at least one row before exporting Selected.");
          qs.set("ids", [...checkedIds].join(","));
        }
      }
      const res = await fetch(`/api/cyber-incidents/export.csv?${qs.toString()}`, { cache: "no-store" });
      const contentType = res.headers.get("content-type") || "";
      if (!res.ok || contentType.includes("application/json")) {
        const rawText = await res.text().catch(() => "");
        let errMsg = `Export failed (${res.status})`;
        try {
          const parsed = JSON.parse(rawText);
          if (parsed?.error) errMsg = parsed.error;
        } catch {
          if (rawText && !rawText.trim().startsWith("<")) errMsg = rawText.slice(0, 180);
        }
        throw new Error(errMsg);
      }
      const blob = await res.blob();
      const disposition = res.headers.get("content-disposition") || "";
      const filenameMatch = disposition.match(/filename="([^"]+)"/i);
      const filename =
        filenameMatch?.[1] ||
        `meshdefend-cyber-${subTab === "sources" ? "sources" : exportType}-${new Date().toISOString().slice(0, 10)}.csv`;
      const rowCountHeader = res.headers.get("x-export-row-count");
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = objUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(objUrl), 15_000);
      setExportMenuOpen(false);
      setNotice({
        kind: "success",
        text: rowCountHeader !== null
          ? `Exported ${Number(rowCountHeader).toLocaleString()} row(s) to ${filename}.`
          : `Downloaded ${filename}.`,
      });
    } catch (err) {
      setNotice({ kind: "error", text: err instanceof Error ? err.message : "Export failed." });
    } finally {
      setExporting(false);
    }
  };

  const handleBulkRefreshAi = async () => {
    const ids = [...checkedIds];
    if (ids.length === 0) return;
    bulkCancelRef.current = false;
    setBulkBusy(true);
    setBulkAction("refresh_ai");
    setBulkAiProgress({ done: 0, total: ids.length, updated: 0, failed: 0 });
    setNotice({ kind: "info", text: `Refreshing ${ids.length} incident(s) with AI (0/${ids.length})...` });

    const CHUNK_SIZE = 3;
    let updatedTotal = 0;
    let failedTotal = 0;
    let processedTotal = 0;
    let lastErrorText = "";
    let quotaStopped = false;

    try {
      for (let i = 0; i < ids.length; i += CHUNK_SIZE) {
        if (bulkCancelRef.current) break;
        const chunk = ids.slice(i, i + CHUNK_SIZE);
        try {
          const res = await apiFetch<{ updatedCount?: number; failedCount?: number; errors?: string[] }>(
            "/api/cyber-incidents/bulk",
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ incidentIds: chunk, action: "refresh_ai" }),
            },
          );
          const okCnt = Number(res?.updatedCount ?? chunk.length);
          const failCnt = Number(res?.failedCount ?? 0);
          updatedTotal += okCnt;
          failedTotal += failCnt;
          if (res?.errors?.[0]) lastErrorText = res.errors[0];
          if (failCnt === chunk.length && /TPD|RPD|tokens per day|requests per day/i.test(lastErrorText)) {
            quotaStopped = true;
          }
        } catch (err) {
          failedTotal += chunk.length;
          lastErrorText = err instanceof Error ? err.message : "AI refresh batch failed.";
          if (/TPD|RPD|tokens per day|requests per day/i.test(lastErrorText)) {
            quotaStopped = true;
          }
        }
        processedTotal += chunk.length;
        setBulkAiProgress({ done: processedTotal, total: ids.length, updated: updatedTotal, failed: failedTotal });
        setNotice({
          kind: "info",
          text: `Refreshing with AI: ${processedTotal}/${ids.length} processed (${updatedTotal} updated${failedTotal > 0 ? `, ${failedTotal} failed` : ""})...`,
        });
        await loadData({ silent: true });
        if (quotaStopped) break;
      }

      if (bulkCancelRef.current) {
        setNotice({
          kind: "info",
          text: `Stopped AI refresh after ${processedTotal}/${ids.length} (${updatedTotal} updated${failedTotal > 0 ? `, ${failedTotal} failed` : ""}).`,
        });
      } else if (quotaStopped) {
        setNotice({
          kind: "error",
          text: `AI refresh updated ${updatedTotal} incident(s) and paused at ${processedTotal}/${ids.length} because Groq daily quota (TPD/RPD) was reached on active keys.`,
        });
      } else if (failedTotal > 0 && updatedTotal === 0) {
        setNotice({
          kind: "error",
          text: `AI refresh failed for all ${ids.length} selected incident(s)${lastErrorText ? `: ${lastErrorText}` : "."}`,
        });
      } else if (failedTotal > 0) {
        setNotice({
          kind: "info",
          text: `AI refresh updated ${updatedTotal} incident(s); ${failedTotal} could not refresh${lastErrorText ? ` (${lastErrorText})` : "."}`,
        });
        setCheckedIds(new Set());
      } else {
        setNotice({
          kind: "success",
          text: `Refreshed ${updatedTotal} incident(s) with latest AI brief & qualification scores.`,
        });
        setCheckedIds(new Set());
      }
    } finally {
      setBulkBusy(false);
      setBulkAction(null);
      setBulkAiProgress(null);
    }
  };

  const handleBulkAction = async (action: "save" | "archive" | "unarchive" | "assign" | "recompute") => {
    const ids = [...checkedIds];
    if (ids.length === 0) return;
    setBulkBusy(true);
    setBulkAction(action);
    try {
      const res = await apiFetch<{ ok?: boolean; updatedCount?: number; failedCount?: number }>(
        "/api/cyber-incidents/bulk",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ incidentIds: ids, action }),
        },
      );
      const updatedCount = Number(res?.updatedCount ?? ids.length);
      const failedCount = Number(res?.failedCount ?? 0);
      if (failedCount > 0) {
        setNotice({
          kind: "info",
          text: `${action === "recompute" ? "Recomputed gates on" : `Completed ${action} on`} ${updatedCount} incident(s); ${failedCount} could not be updated.`,
        });
      } else {
        setNotice({
          kind: "success",
          text:
            action === "recompute"
              ? `Recomputed qualification gates on ${updatedCount} incident(s).`
              : `Completed bulk ${action} on ${updatedCount} incident(s).`,
        });
      }
      setCheckedIds(new Set());
      await loadData({ silent: true });
    } catch (err) {
      setNotice({ kind: "error", text: err instanceof Error ? err.message : "Bulk action failed." });
    } finally {
      setBulkBusy(false);
      setBulkAction(null);
    }
  };

  const handleTestSource = async (s: RegistrySource) => {
    setTestingSourceId(s.id);
    setTestResult(null);
    try {
      const out = await apiFetch<{ ok: boolean; itemCount: number; sampleTitles: string[]; error?: string }>(
        `/api/cyber-incidents/sources/${encodeURIComponent(s.id)}/test`,
        { method: "POST" },
      );
      setTestResult({
        id: s.id,
        ok: out.ok,
        text: out.ok ? `OK (${out.itemCount} items: ${out.sampleTitles?.[0] || ""})` : out.error || "Test failed",
      });
    } catch (err) {
      setTestResult({ id: s.id, ok: false, text: err instanceof Error ? err.message : "Test failed" });
    } finally {
      setTestingSourceId(null);
    }
  };

  const handleToggleSource = async (s: RegistrySource) => {
    try {
      await apiFetch(`/api/cyber-incidents/sources/${encodeURIComponent(s.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ is_active: !s.is_active }),
      });
      await loadData({ silent: true });
    } catch (err) {
      setNotice({ kind: "error", text: err instanceof Error ? err.message : "Could not update source." });
    }
  };

  const handleAddSource = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddingSource(true);
    try {
      await apiFetch("/api/cyber-incidents/sources", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newSrcName,
          source_type: newSrcType,
          url: newSrcUrl,
          country_focus: newSrcCountry,
        }),
      });
      setNewSrcName("");
      setNewSrcUrl("");
      setShowAddSource(false);
      await loadData({ silent: true });
    } catch (err) {
      setNotice({ kind: "error", text: err instanceof Error ? err.message : "Could not add feed." });
    } finally {
      setAddingSource(false);
    }
  };

  const handleDeleteSource = async (s: RegistrySource) => {
    try {
      await apiFetch(`/api/cyber-incidents/sources/${encodeURIComponent(s.id)}`, { method: "DELETE" });
      await loadData({ silent: true });
    } catch (err) {
      setNotice({ kind: "error", text: err instanceof Error ? err.message : "Could not delete custom source." });
    }
  };

  return (
    <div className="flex flex-col bg-[#F9FAFB] dark:bg-[#09090B] px-3 py-2.5 sm:px-5 sm:py-3 lg:h-screen lg:overflow-hidden">
      <div className="mx-auto flex w-full max-w-[1620px] min-h-0 flex-1 flex-col gap-2.5">
        {/* COMPACT SINGLE-ROW EXECUTIVE HEADER (Main Card covers 80%+) */}
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 dark:border-zinc-800 pb-2.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1
              title="Evidence-backed cyber disruption & resilience GTM work queue."
              className="text-[15px] font-semibold tracking-tight text-slate-900 dark:text-zinc-100"
            >
              Incidents
            </h1>

            <span aria-hidden="true" className="hidden h-4 w-px bg-slate-200 dark:bg-zinc-800 sm:block" />

            <nav className="flex flex-wrap items-center gap-1 text-xs" aria-label="Cyber Incidents Sections">
              {[
                { id: "incidents", label: "Incidents" },
                { id: "saved", label: `Saved (${telemetry.savedCount})` },
                { id: "vulns", label: "Vulns & Advisories", title: "Vulnerabilities & Advisories" },
                { id: "reports", label: "Threat Reports" },
                { id: "sources", label: `Sources (${telemetry.sourcesHealthy}/${telemetry.sourcesActive})` },
              ].map((t) => {
                const active = subTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    title={t.title}
                    onClick={() => {
                      setSubTab(t.id as ActiveSubTab);
                      setCurrentPage(1);
                      setCheckedIds(new Set());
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
            <button
              type="button"
              role="switch"
              aria-checked={autoRefreshBrief}
              onClick={toggleAutoRefreshBrief}
              title="Automatically analyze sources and refresh brief whenever an incident is opened"
              className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-2 text-xs font-medium transition-colors ${
                autoRefreshBrief
                  ? "border-indigo-200 dark:border-indigo-500/30 bg-indigo-50/80 dark:bg-indigo-500/15 text-indigo-900 dark:text-indigo-200 hover:bg-indigo-100/80 dark:hover:bg-indigo-500/25"
                  : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-slate-600 dark:text-zinc-400 hover:bg-slate-50 dark:hover:bg-zinc-900"
              }`}
            >
              <span className="hidden xl:inline">Auto Brief</span>
              <span className="xl:hidden">Auto</span>
              <span
                className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors ${
                  autoRefreshBrief ? "bg-indigo-600" : "bg-slate-300 dark:bg-zinc-700"
                }`}
              >
                <span
                  className={`inline-block size-3 rounded-full bg-white dark:bg-[#111114] shadow transition-transform ${
                    autoRefreshBrief ? "translate-x-3.5" : "translate-x-0.5"
                  }`}
                />
              </span>
            </button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setConfigModalOpen(true)}
              className="h-8 gap-1.5 bg-white dark:bg-[#111114] px-2.5 text-xs"
            >
              <Settings2 size={13} /> Config
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={handleRefreshFeed}
              disabled={refreshingFeed}
              className="h-8 gap-1.5 bg-white dark:bg-[#111114] px-2.5 text-xs"
            >
              {refreshingFeed ? <LoaderCircle size={13} className="animate-spin" /> : <RefreshCw size={13} />}
              Refresh
            </Button>

            {/* Export CSV Type & Scope Selector */}
            <div ref={exportMenuRef} className="relative">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setExportMenuOpen((v) => !v)}
                disabled={exporting}
                className="h-8 gap-1.5 bg-white dark:bg-[#111114] px-2.5 text-xs"
              >
                {exporting ? <LoaderCircle size={13} className="animate-spin" /> : <Download size={13} />}
                Export CSV
                <ChevronDown size={12} />
              </Button>
              {exportMenuOpen && (
                <div className="absolute right-0 z-30 mt-1.5 w-72 max-w-[calc(100vw-1.5rem)] rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-3.5 text-xs shadow-lg">
                  <div className="font-semibold text-slate-900 dark:text-zinc-100">
                    {subTab === "sources" ? "Export Sources Registry (UTF-8 CSV)" : "Export Dataset (UTF-8 CSV)"}
                  </div>
                  <div className="mt-2 space-y-2">
                    {subTab === "sources" ? (
                      <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                        Downloads all active and paused intelligence feeds with health, fail count, and last success time.
                      </p>
                    ) : (
                      <>
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-zinc-400">Export Type</label>
                          <select
                            aria-label="Export CSV Type"
                            value={exportType}
                            onChange={(e) => setExportType(e.target.value as any)}
                            className="h-8 w-full rounded border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 text-xs"
                          >
                            <option value="opportunities">GTM Opportunities (Structured)</option>
                            <option value="updates">Incident Timeline Updates</option>
                            <option value="evidence">Claim &amp; Evidence Citations</option>
                            <option value="legacy">Legacy 18-Column Intelligence Sheet</option>
                          </select>
                        </div>
                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-zinc-400">Scope</label>
                          <select
                            aria-label="Export CSV Scope"
                            value={exportScope}
                            onChange={(e) => setExportScope(e.target.value as any)}
                            className="h-8 w-full rounded border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 text-xs"
                          >
                            <option value="filtered">Current Filtered View</option>
                            <option value="selected">Selected Rows ({checkedIds.size})</option>
                            <option value="all">All Authorized Incidents</option>
                          </select>
                        </div>
                        {exportScope === "selected" && checkedIds.size === 0 ? (
                          <p className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
                            Check at least one row in the table before downloading Selected Rows.
                          </p>
                        ) : (
                          <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                            Private notes, team comments, and private bookmarks are excluded by default.
                          </p>
                        )}
                      </>
                    )}
                    <div className="flex justify-end gap-2 pt-1">
                      <Button size="sm" variant="outline" onClick={() => setExportMenuOpen(false)} className="h-7 text-[11px]">
                        Cancel
                      </Button>
                      <Button
                        size="sm"
                        onClick={() => void handleExportCsv()}
                        disabled={exporting || (subTab !== "sources" && exportScope === "selected" && checkedIds.size === 0)}
                        className="h-7 text-[11px]"
                      >
                        {exporting ? "Downloading..." : "Download CSV"}
                      </Button>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <Button
              size="sm"
              onClick={handleSyncLast24h}
              disabled={syncing24h}
              className="h-8 gap-1.5 bg-slate-950 dark:bg-white px-3 text-xs text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200"
            >
              {syncing24h ? <LoaderCircle size={13} className="animate-spin" /> : <Clock size={13} />}
              24h Sync
            </Button>
          </div>
        </header>

        {/* COMPACT 1-LINE WORK QUEUE COUNTERS */}
        <section
          aria-label="Work Queue Summary Counters"
          className="grid shrink-0 grid-cols-2 gap-2 lg:grid-cols-4"
        >
          <button
            type="button"
            onClick={() => switchQueueView("outreach_ready")}
            className={`flex items-center justify-between gap-2 rounded-lg border bg-white dark:bg-[#111114] px-3 py-1.5 text-left transition-all hover:border-emerald-400 ${
              subTab === "incidents" && queueView === "outreach_ready"
                ? "border-emerald-600 ring-1 ring-emerald-500/30"
                : "border-slate-200/85 dark:border-zinc-800"
            }`}
          >
            <span className="truncate text-[11px] font-medium text-slate-500 dark:text-zinc-400">Outreach ready</span>
            <span className="flex shrink-0 items-baseline gap-1.5">
              <span className="text-sm font-semibold tabular-nums text-emerald-800 dark:text-emerald-300">
                {(telemetry.outreachReadyDistinctAccounts ?? 0).toLocaleString()}
              </span>
              <span className="hidden xl:inline text-[10px] text-slate-400 dark:text-zinc-500">
                {telemetry.outreachReadyIncidents ?? 0} inc
              </span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => switchQueueView("research")}
            className={`flex items-center justify-between gap-2 rounded-lg border bg-white dark:bg-[#111114] px-3 py-1.5 text-left transition-all hover:border-amber-400 ${
              subTab === "incidents" && queueView === "research"
                ? "border-amber-600 ring-1 ring-amber-500/30"
                : "border-slate-200/85 dark:border-zinc-800"
            }`}
          >
            <span className="truncate text-[11px] font-medium text-slate-500 dark:text-zinc-400">Research needed</span>
            <span className="flex shrink-0 items-baseline gap-1.5">
              <span className="text-sm font-semibold tabular-nums text-amber-800 dark:text-amber-300">
                {(telemetry.researchNeededCount ?? 0).toLocaleString()}
              </span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => switchQueueView("monitor_deferred")}
            className={`flex items-center justify-between gap-2 rounded-lg border bg-white dark:bg-[#111114] px-3 py-1.5 text-left transition-all hover:border-sky-400 ${
              subTab === "incidents" && queueView === "monitor_deferred"
                ? "border-sky-600 ring-1 ring-sky-500/30"
                : "border-slate-200/85 dark:border-zinc-800"
            }`}
          >
            <span className="truncate text-[11px] font-medium text-slate-500 dark:text-zinc-400">Monitor &amp; defer</span>
            <span className="flex shrink-0 items-baseline gap-1.5">
              <span className="text-sm font-semibold tabular-nums text-slate-900 dark:text-zinc-100">
                {((telemetry.monitoringCount ?? 0) + (telemetry.deferredCount ?? 0)).toLocaleString()}
              </span>
              <span className="hidden xl:inline text-[10px] text-slate-400 dark:text-zinc-500">
                {telemetry.monitoringCount ?? 0}m · {telemetry.deferredCount ?? 0}d
              </span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => switchQueueView("recent_updates")}
            className={`flex items-center justify-between gap-2 rounded-lg border bg-white dark:bg-[#111114] px-3 py-1.5 text-left transition-all hover:border-indigo-400 ${
              subTab === "incidents" && queueView === "recent_updates"
                ? "border-indigo-600 ring-1 ring-indigo-500/30"
                : "border-slate-200/85 dark:border-zinc-800"
            }`}
          >
            <span className="truncate text-[11px] font-medium text-slate-500 dark:text-zinc-400">
              Updates (
              {timeMode === "all" || timeMode === "24h"
                ? "24h"
                : timeMode === "7d"
                  ? "7d"
                  : timeMode === "30d"
                    ? "30d"
                    : timeMode === "30-90"
                      ? "30–90d"
                      : timeMode === "90-180"
                        ? "90–180d"
                        : timeMode === "180+"
                          ? "180+d"
                          : "range"}
              )
            </span>
            <span className="flex shrink-0 items-baseline gap-1.5">
              <span className="text-sm font-semibold tabular-nums text-indigo-900 dark:text-indigo-200">
                {(telemetry.materialUpdates24h ?? 0).toLocaleString()}
              </span>
              <span className="hidden xl:inline text-[10px] text-slate-400 dark:text-zinc-500">
                {telemetry.unreadMaterialUpdatesTotal ?? 0} unread
              </span>
            </span>
          </button>
        </section>

        {notice && (
          <div
            role="status"
            className={`flex shrink-0 items-center justify-between rounded-lg border px-3 py-1.5 text-xs ${
              notice.kind === "error"
                ? "border-rose-200 dark:border-rose-500/25 bg-rose-50 dark:bg-rose-500/12 text-rose-800 dark:text-rose-300"
                : notice.kind === "success"
                  ? "border-emerald-200 dark:border-emerald-500/25 bg-emerald-50 dark:bg-emerald-500/12 text-emerald-800 dark:text-emerald-300"
                  : "border-indigo-200 dark:border-indigo-500/25 bg-indigo-50 dark:bg-indigo-500/12 text-indigo-800 dark:text-indigo-200"
            }`}
          >
            <span>{notice.text}</span>
            <button type="button" onClick={() => setNotice(null)} className="ml-3 font-semibold" aria-label="Dismiss notice">
              ×
            </button>
          </div>
        )}

        {/* MAIN WORKSPACE CARD (80%+ Viewport Coverage with Internal Scroll) */}
        {subTab !== "sources" ? (
          <section
            aria-label="Cyber incidents work queue"
            className="flex min-h-[460px] flex-1 flex-col overflow-hidden rounded-xl border border-slate-200/85 dark:border-zinc-800 bg-white dark:bg-[#111114] shadow-[0_1px_2px_rgba(15,23,42,0.03)] lg:min-h-0"
          >
            {/* Unified Compact Filter + Queue Strip inside Main Card */}
            <div className="shrink-0 space-y-2 border-b border-slate-100 dark:border-zinc-800/80 px-3 py-2">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {subTab === "incidents" && (
                  <div className="flex flex-wrap items-center gap-1">
                    {[
                      { id: "qualified", label: "Qualified" },
                      { id: "outreach_ready", label: "Outreach ready" },
                      { id: "research", label: "Research" },
                      { id: "monitor_deferred", label: "Monitor & deferred" },
                      { id: "recent_updates", label: "Recent updates" },
                      { id: "all", label: "All" },
                      { id: "archived", label: "Archived" },
                    ].map((v) => (
                      <button
                        key={v.id}
                        type="button"
                        onClick={() => switchQueueView(v.id as QueueView)}
                        className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                          queueView === v.id
                            ? "border-slate-900 dark:border-white bg-slate-900 dark:bg-white text-white dark:text-zinc-950"
                            : "border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800"
                        }`}
                      >
                        {v.label}
                      </button>
                    ))}
                  </div>
                )}

                {subTab === "saved" && (
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">Scope:</span>
                    {(["team", "my"] as const).map((sc) => (
                      <button
                        key={sc}
                        type="button"
                        onClick={() => {
                          setSavedScope(sc);
                          setCurrentPage(1);
                        }}
                        className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                          savedScope === sc
                            ? "border-slate-900 dark:border-white bg-slate-900 dark:bg-white text-white dark:text-zinc-950"
                            : "border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] text-slate-700 dark:text-zinc-300"
                        }`}
                      >
                        {sc === "team" ? "Team Shared + Mine" : "My Bookmarks Only"}
                      </button>
                    ))}
                  </div>
                )}

                {incidents.length > 0 && (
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
                          onClick={() => goToPage(safePage - 1)}
                          disabled={safePage <= 1}
                          aria-label="Previous page"
                          className="grid size-6.5 place-items-center rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] disabled:opacity-40"
                        >
                          <ChevronLeft size={12} />
                        </button>
                        {buildPageNumbers(safePage, totalPages).map((item, i) =>
                          item === "ellipsis" ? (
                            <span key={`el-${i}`} className="px-0.5 text-slate-400 dark:text-zinc-500">…</span>
                          ) : (
                            <button
                              key={item}
                              type="button"
                              onClick={() => goToPage(item)}
                              className={`grid h-6.5 min-w-6.5 place-items-center rounded-md px-1 text-[11px] font-medium ${
                                item === safePage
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
                          onClick={() => goToPage(safePage + 1)}
                          disabled={safePage >= totalPages}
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
                  <Search size={13} className="absolute left-2.5 top-2 text-slate-400 dark:text-zinc-500" />
                  <input
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setCurrentPage(1);
                    }}
                    placeholder="Search company, alias, affected service, or summary..."
                    aria-label="Search cyber incidents"
                    className="h-7.5 w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-[#17171B] pl-8 pr-2.5 text-xs focus:border-indigo-500 focus:bg-white dark:focus:bg-[#111114] focus:outline-none"
                  />
                </div>

                <select
                  aria-label="Date range filter"
                  value={timeMode}
                  onChange={(e) => {
                    setTimeMode(e.target.value as any);
                    setCurrentPage(1);
                  }}
                  className="h-7.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 text-[11.5px] text-slate-800 dark:text-zinc-200"
                >
                  <option value="all">Date: All Time</option>
                  <option value="24h">Last 24 Hours</option>
                  <option value="7d">Last 7 Days</option>
                  <option value="30d">Last 30 Days</option>
                  <option value="30-90">30–90 Days</option>
                  <option value="90-180">90–180 Days</option>
                  <option value="180+">180+ Days</option>
                  <option value="custom">Custom Date Range...</option>
                </select>

                <select
                  aria-label="Country filter"
                  value={country}
                  onChange={(e) => {
                    setCountry(e.target.value);
                    setCurrentPage(1);
                  }}
                  className="h-7.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 text-[11.5px] text-slate-800 dark:text-zinc-200"
                >
                  {COUNTRY_OPTIONS.map((c) => (
                    <option key={c.value} value={c.value}>{c.label}</option>
                  ))}
                </select>

                <select
                  aria-label="Relevance filter"
                  value={relevanceFilter}
                  onChange={(e) => {
                    setRelevanceFilter(e.target.value);
                    setCurrentPage(1);
                  }}
                  className="h-7.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 text-[11.5px] text-slate-800 dark:text-zinc-200"
                >
                  <option value="ALL">All Relevance</option>
                  <option value="HIGH">High Current Fit</option>
                  <option value="POTENTIAL">Potential Fit</option>
                  <option value="NONE">No Current Fit</option>
                  <option value="UNKNOWN">Unknown Fit</option>
                </select>

                <select
                  aria-label="Recovery filter"
                  value={recoveryFilter}
                  onChange={(e) => {
                    setRecoveryFilter(e.target.value);
                    setCurrentPage(1);
                  }}
                  className="h-7.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 text-[11.5px] text-slate-800 dark:text-zinc-200"
                >
                  <option value="ALL">All Recovery States</option>
                  <option value="ACTIVE_DISRUPTION">Active Disruption</option>
                  <option value="RECOVERING">Recovering</option>
                  <option value="PARTIALLY_RESTORED">Partially Restored</option>
                  <option value="RESTORED">Restored</option>
                  <option value="NO_DISRUPTION_CONFIRMED">No Disruption Confirmed</option>
                  <option value="UNKNOWN">Recovery Unknown</option>
                </select>

                <select
                  aria-label="Sort order"
                  value={sortOrder}
                  onChange={(e) => {
                    setSortOrder(e.target.value);
                    setCurrentPage(1);
                  }}
                  className="h-7.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 text-[11.5px] text-slate-800 dark:text-zinc-200"
                >
                  <option value="priority">Sort: Priority Queue</option>
                  <option value="material_update">Sort: Latest Material Update</option>
                  <option value="newest">Sort: Disclosure Date (Newest)</option>
                  <option value="company">Sort: Company Name</option>
                  <option value="severity">Sort: Severity</option>
                  <option value="oldest">Sort: Oldest First</option>
                </select>

                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setShowMoreFilters((v) => !v)}
                  className="h-7.5 gap-1 px-2 text-[11.5px]"
                >
                  <SlidersHorizontal size={12} />
                  More
                  {activeFilterCount > 0 && (
                    <span className="rounded-full bg-slate-900 dark:bg-white px-1.5 py-0.2 text-[10px] font-semibold text-white dark:text-zinc-950">
                      {activeFilterCount}
                    </span>
                  )}
                </Button>

                {activeFilterCount > 0 && (
                  <button
                    type="button"
                    onClick={clearAllFilters}
                    className="text-[11px] font-medium text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100 hover:underline"
                  >
                    Clear
                  </button>
                )}
              </div>

              {timeMode === "custom" && (
                <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 dark:border-zinc-800/70 pt-2 text-xs">
                  <span className="font-medium text-slate-600 dark:text-zinc-400">Date range:</span>
                  <input
                    type="date"
                    aria-label="From date"
                    value={fromDate}
                    onChange={(e) => {
                      setFromDate(e.target.value);
                      setCurrentPage(1);
                    }}
                    className="h-7.5 rounded-lg border border-slate-200 dark:border-zinc-800 px-2.5 text-xs"
                  />
                  <span className="text-slate-400 dark:text-zinc-500">to</span>
                  <input
                    type="date"
                    aria-label="To date"
                    value={toDate}
                    onChange={(e) => {
                      setToDate(e.target.value);
                      setCurrentPage(1);
                    }}
                    className="h-7.5 rounded-lg border border-slate-200 dark:border-zinc-800 px-2.5 text-xs"
                  />
                  <select
                    aria-label="Custom date field selector"
                    value={dateField}
                    onChange={(e) => {
                      setDateField(e.target.value);
                      setCurrentPage(1);
                    }}
                    className="h-7.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 text-xs"
                  >
                    <option value="material_update">By Material Update</option>
                    <option value="disclosure">By First Disclosure</option>
                    <option value="event_date">By Event Date</option>
                    <option value="reported">By Reported Date</option>
                  </select>
                </div>
              )}

              {showMoreFilters && (
                <div className="grid gap-2 border-t border-slate-100 dark:border-zinc-800/70 pt-2 sm:grid-cols-4">
                  <select
                    aria-label="Priority filter"
                    value={priorityFilter}
                    onChange={(e) => {
                      setPriorityFilter(e.target.value);
                      setCurrentPage(1);
                    }}
                    className="h-7.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 text-xs"
                  >
                    <option value="ALL">All Priorities</option>
                    <option value="P1">P1</option>
                    <option value="P2">P2</option>
                    <option value="P3">P3</option>
                    <option value="UNRATED">Unrated</option>
                    <option value="EXCLUDED">Excluded</option>
                  </select>

                  <select
                    aria-label="Next action filter"
                    value={actionFilter}
                    onChange={(e) => {
                      setActionFilter(e.target.value);
                      setCurrentPage(1);
                    }}
                    className="h-7.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 text-xs"
                  >
                    <option value="ALL">All Next Actions</option>
                    <option value="OUTREACH_READY">Outreach ready</option>
                    <option value="INVESTIGATE">Research needed</option>
                    <option value="MONITOR">Monitor</option>
                    <option value="DEFER">Defer</option>
                    <option value="UNCLASSIFIED">Processing</option>
                    <option value="ARCHIVE">Archived</option>
                  </select>

                  <select
                    aria-label="Owner filter"
                    value={ownerFilter}
                    onChange={(e) => {
                      setOwnerFilter(e.target.value);
                      setCurrentPage(1);
                    }}
                    className="h-7.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 text-xs"
                  >
                    <option value="ALL">Any Owner</option>
                    <option value="UNCLAIMED">Unclaimed Only</option>
                    <option value="MINE">Owned / Claimed by Me</option>
                    <option value="CLAIMED_OTHER">Claimed by Teammate</option>
                  </select>

                  <select
                    aria-label="Date field selector"
                    value={dateField}
                    onChange={(e) => {
                      setDateField(e.target.value);
                      setCurrentPage(1);
                    }}
                    className="h-7.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 text-xs"
                  >
                    <option value="material_update">Date: Material Update</option>
                    <option value="disclosure">Date: First Disclosure</option>
                    <option value="event_date">Date: Event Date</option>
                    <option value="reported">Date: Reported</option>
                  </select>
                </div>
              )}

              {/* BULK OPERATIONS BAR (Permitted actions only) */}
              {checkedIds.size > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-900 dark:border-zinc-700 bg-slate-900 dark:bg-zinc-800 px-3 py-1.5 text-xs text-white">
                  <span className="font-medium">{checkedIds.size} selected</span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={bulkBusy}
                      onClick={() => void handleBulkAction("save")}
                      className="h-7 text-[11px]"
                    >
                      Save to Team
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={bulkBusy}
                      onClick={() => void handleBulkAction("assign")}
                      className="h-7 text-[11px]"
                    >
                      Assign to Me
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={bulkBusy}
                      onClick={() => void handleBulkRefreshAi()}
                      className="h-7 gap-1 text-[11px]"
                    >
                      {bulkBusy && bulkAction === "refresh_ai" ? (
                        <LoaderCircle size={12} className="animate-spin" />
                      ) : (
                        <Wand2 size={12} />
                      )}
                      {bulkBusy && bulkAction === "refresh_ai"
                        ? `Refreshing AI (${bulkAiProgress?.done ?? 0}/${bulkAiProgress?.total ?? checkedIds.size})...`
                        : "Refresh with AI"}
                    </Button>
                    {bulkBusy && bulkAction === "refresh_ai" && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          bulkCancelRef.current = true;
                        }}
                        className="h-7 border-slate-600 bg-slate-800 text-[11px] text-white hover:bg-slate-700"
                      >
                        Stop
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={bulkBusy}
                      onClick={() => void handleBulkAction(queueView === "archived" ? "unarchive" : "archive")}
                      className="h-7 text-[11px]"
                    >
                      {queueView === "archived" ? "Restore" : "Archive"}
                    </Button>
                    <button
                      type="button"
                      onClick={() => setCheckedIds(new Set())}
                      className="ml-1 text-slate-300 dark:text-zinc-400 hover:text-white"
                    >
                      Clear
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* WORK QUEUE TABLE FILLING REMAINING CARD HEIGHT */}
            {loading && incidents.length === 0 ? (
              <div className="space-y-2 p-4">
                {Array.from({ length: 6 }).map((_, idx) => (
                  <div key={idx} className="h-12 animate-pulse rounded-lg bg-slate-100 dark:bg-zinc-800" />
                ))}
              </div>
            ) : loadError ? (
              <div className="flex flex-1 flex-col items-center justify-center p-8 text-center text-xs text-rose-900 dark:text-rose-200">
                <AlertCircle size={22} className="mb-2 text-rose-600 dark:text-rose-400" />
                <div className="font-semibold">{loadError}</div>
                <Button size="sm" variant="outline" onClick={() => void loadData()} className="mt-3 bg-white dark:bg-[#111114]">
                  Retry
                </Button>
              </div>
            ) : incidents.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center p-10 text-center text-xs">
                <ShieldAlert size={28} className="mx-auto text-slate-300 dark:text-zinc-600" />
                <p className="mt-2 text-sm font-semibold text-slate-800 dark:text-zinc-200">
                  No incidents in this view ({subTab === "incidents" ? queueView.replace(/_/g, " ") : subTab})
                </p>
                <p className="mx-auto mt-1 max-w-md text-slate-500 dark:text-zinc-400">
                  {queueView === "qualified" && (telemetry.unclassifiedCount ?? 0) > 0
                    ? "Historical incidents are awaiting qualification backfill, or try switching to 'All' or opening Config to classify a batch."
                    : "Try clearing filters or switching to 'All' to inspect unclassified, monitoring, or low-fit records."}
                </p>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  {subTab === "incidents" && queueView !== "all" && (
                    <Button size="sm" variant="outline" onClick={() => switchQueueView("all")}>
                      View All Incidents
                    </Button>
                  )}
                  {activeFilterCount > 0 && (
                    <Button size="sm" variant="outline" onClick={clearAllFilters}>
                      Clear Filters
                    </Button>
                  )}
                  <Button size="sm" onClick={() => setConfigModalOpen(true)}>
                    Open Registry &amp; Backfill
                  </Button>
                </div>
              </div>
            ) : (
              <div className={`min-h-0 flex-1 overflow-auto feed-scrollbar transition-opacity ${filtering ? "opacity-65" : ""}`}>
                <table className="w-full min-w-[1040px] table-fixed border-collapse text-left text-xs">
                  <thead className="sticky top-0 z-10 border-b border-slate-100 dark:border-zinc-800/70 bg-[#FAFAFB] dark:bg-[#17171B] text-[10.5px] font-semibold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
                      <tr>
                        <th className="w-[54px] px-2.5 py-2.5 text-center">
                          <input
                            type="checkbox"
                            aria-label="Select all incidents on page"
                            checked={incidents.length > 0 && incidents.every((i) => checkedIds.has(i.id))}
                            onChange={(e) => {
                              if (e.target.checked) setCheckedIds(new Set(incidents.map((i) => i.id)));
                              else setCheckedIds(new Set());
                            }}
                            className="rounded border-slate-300 dark:border-zinc-700 text-indigo-600 dark:text-indigo-300 focus:ring-indigo-500"
                          />
                        </th>
                        <th className="w-[220px] xl:w-[248px] px-3 py-2.5">Company</th>
                        <th className="w-auto px-3 py-2.5">Business impact</th>
                        <th className="w-[132px] px-2.5 py-2.5">Product fit</th>
                        <th className="w-[96px] px-2.5 py-2.5">Recovery</th>
                        <th className="w-[146px] px-2.5 py-2.5">Next action</th>
                        <th className="w-[74px] px-2.5 py-2.5 text-right">Updated</th>
                        <th className="w-[88px] px-2.5 py-2.5 pr-4">Owner</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/80">
                      {(() => {
                        const hlSet = petCtx?.highlightedIds;
                        const orderedIncidents =
                          hlSet && hlSet.size > 0
                            ? [
                                ...incidents.filter((i) => hlSet.has(i.id)),
                                ...incidents.filter((i) => !hlSet.has(i.id)),
                              ]
                            : incidents;
                        return orderedIncidents.map((inc, idx) => {
                        const isSelected = selectedId === inc.id;
                        const actionKey = (inc.recommended_next_action || "UNCLASSIFIED") as keyof typeof ACTION_META;
                        const actionMeta = ACTION_META[actionKey] ?? ACTION_META.INVESTIGATE;
                        const relKey = (inc.current_relevance || "UNKNOWN") as keyof typeof RELEVANCE_META;
                        const relMeta = RELEVANCE_META[relKey] ?? RELEVANCE_META.UNKNOWN;
                        const recKey = (inc.recovery_status_enum || "UNKNOWN") as keyof typeof RECOVERY_META;
                        const recMeta = RECOVERY_META[recKey] ?? RECOVERY_META.UNKNOWN;

                        const topCapabilityHint = inc.capability_matches?.[0]
                          ? `${inc.capability_matches[0].label}`
                          : inc.strategic_relevance && inc.strategic_relevance !== "NONE" && inc.strategic_relevance !== "UNKNOWN"
                            ? "Strategic (roadmap)"
                            : "No active match";

                        const rawImpact =
                          inc.business_impact_status === "CONFIRMED" || inc.business_impact_status === "POSSIBLE"
                            ? inc.business_impact_short || inc.disruption_downtime || "Operational disruption reported."
                            : inc.business_impact_status === "EXPLICITLY_NONE"
                              ? inc.disruption_downtime || "Operations reported continuing normally with no outage."
                              : "Operational impact not yet confirmed in public disclosures.";
                        const cleanImpactText = rawImpact
                          .replace(/^(?:CONFIRMED|REPORTED|CLAIMED|VERIFIED|NOT\s+CONFIRMED)\s*:\s*/i, "")
                          .trim();

                        const impactTone =
                          inc.business_impact_status === "CONFIRMED"
                            ? { dot: "bg-emerald-500", label: "Confirmed", textCls: "text-emerald-700 dark:text-emerald-300" }
                            : inc.business_impact_status === "POSSIBLE"
                              ? { dot: "bg-amber-500", label: "Reported", textCls: "text-amber-700 dark:text-amber-300" }
                              : inc.business_impact_status === "EXPLICITLY_NONE"
                                ? { dot: "bg-slate-400", label: "No outage", textCls: "text-slate-600 dark:text-zinc-400" }
                                : { dot: "bg-slate-300 dark:bg-zinc-700", label: "Unconfirmed", textCls: "text-slate-500 dark:text-zinc-400" };

                        const isNew24h = Date.now() - Date.parse(inc.first_seen_at) <= 24 * 3600_000;
                        const hasMaterialUpdate = (inc.material_update_count ?? 0) > 0;

                        const isSpotlighted = Boolean(petCtx?.highlightedIds.has(inc.id));
                        return (
                          <tr
                            key={inc.id}
                            data-pet-entity-id={inc.id}
                            onClick={(e) => {
                              const target = e.target as HTMLElement | null;
                              if (target?.closest("input,button,a,select")) return;
                              openIncident(inc.id);
                            }}
                            className={`cursor-pointer transition-colors duration-150 ${
                              isSpotlighted
                                ? `bg-orange-50/60 dark:bg-orange-950/25 ${PET_SPOTLIGHT_RING_CLASS}`
                                : isSelected
                                  ? "bg-indigo-50/55 dark:bg-indigo-500/12 shadow-[inset_3px_0_0_0_#4f46e5]"
                                  : "bg-white dark:bg-[#111114] hover:bg-slate-50/85 dark:hover:bg-zinc-900/70"
                            }`}
                          >
                            <td className="px-2.5 py-3 align-top">
                              <div className="flex items-center justify-center gap-1.5 pt-0.5">
                                <input
                                  type="checkbox"
                                  aria-label={`Select ${inc.victim}`}
                                  checked={checkedIds.has(inc.id)}
                                  onChange={(e) => {
                                    const next = new Set(checkedIds);
                                    if (e.target.checked) next.add(inc.id);
                                    else next.delete(inc.id);
                                    setCheckedIds(next);
                                  }}
                                  className="rounded border-slate-300 dark:border-zinc-700 text-indigo-600 dark:text-indigo-300 focus:ring-indigo-500"
                                />
                                <button
                                  type="button"
                                  onClick={() => void handleToggleSaveIncident(inc)}
                                  disabled={bookmarkingId === inc.id}
                                  aria-label={inc.is_saved ? `Unsave ${inc.victim}` : `Save ${inc.victim}`}
                                  className="text-slate-400 dark:text-zinc-500 transition-colors hover:text-amber-500"
                                >
                                  <Bookmark
                                    size={13}
                                    className={inc.is_saved ? "fill-amber-500 text-amber-500" : ""}
                                  />
                                </button>
                              </div>
                            </td>

                            <td className="px-3 py-3 align-top">
                              <button
                                ref={(el) => {
                                  rowRefs.current.set(inc.id, el);
                                }}
                                type="button"
                                onClick={() => openIncident(inc.id)}
                                onKeyDown={(e) => {
                                  if (e.key === "ArrowDown" && orderedIncidents[idx + 1]) {
                                    e.preventDefault();
                                    rowRefs.current.get(orderedIncidents[idx + 1].id)?.focus();
                                  } else if (e.key === "ArrowUp" && orderedIncidents[idx - 1]) {
                                    e.preventDefault();
                                    rowRefs.current.get(orderedIncidents[idx - 1].id)?.focus();
                                  }
                                }}
                                className="group block w-full rounded text-left outline-none focus:outline-none focus-visible:outline-none"
                              >
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="truncate text-[13px] font-semibold text-slate-900 dark:text-zinc-100 group-hover:text-indigo-700 dark:group-hover:text-indigo-300 group-hover:underline">
                                    {inc.victim}
                                  </span>
                                  {inc.commercial_priority && inc.commercial_priority !== "UNRATED" && inc.commercial_priority !== "EXCLUDED" && (
                                    <span className="shrink-0 rounded bg-slate-100 dark:bg-zinc-800 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 dark:text-zinc-300">
                                      {inc.commercial_priority}
                                    </span>
                                  )}
                                  {hasMaterialUpdate ? (
                                    <span className="shrink-0 rounded bg-amber-100 dark:bg-amber-500/18 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900 dark:text-amber-200">
                                      UPDATED
                                    </span>
                                  ) : isNew24h ? (
                                    <span className="shrink-0 rounded bg-emerald-100 dark:bg-emerald-500/18 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-900 dark:text-emerald-200">
                                      NEW
                                    </span>
                                  ) : null}
                                </div>
                                <div className="mt-1 truncate text-[11px] text-slate-500 dark:text-zinc-400" title={`${inc.country} · ${inc.company?.industry || inc.sector} · ${(inc.incident_type_v2 || inc.attack_type).replace(/_/g, " ")}`}>
                                  {inc.country} · {inc.company?.industry || inc.sector} ·{" "}
                                  <span className="capitalize">
                                    {(inc.incident_type_v2 || inc.attack_type).replace(/_/g, " ")}
                                  </span>
                                </div>
                              </button>
                            </td>

                            <td className="px-3 py-3 align-top">
                              <div className="mb-1 flex flex-wrap items-center gap-1.5">
                                <span className={`inline-flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-wide ${impactTone.textCls}`}>
                                  <span className={`h-1.5 w-1.5 rounded-full ${impactTone.dot}`} />
                                  {impactTone.label}
                                </span>
                                {inc.downtime_text && (
                                  <span className="rounded bg-slate-100 dark:bg-zinc-800 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:text-zinc-400">
                                    {inc.downtime_text}
                                  </span>
                                )}
                              </div>
                              <p className="line-clamp-3 text-[12.5px] leading-[1.45] text-slate-700 dark:text-zinc-300">
                                {cleanImpactText}
                              </p>
                            </td>

                            <td className="px-2.5 py-3 align-top">
                              <span className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-semibold whitespace-nowrap ${relMeta.style}`}>
                                {relMeta.label}
                              </span>
                              <div className="mt-1 truncate text-[11px] text-slate-500 dark:text-zinc-400" title={topCapabilityHint}>
                                {topCapabilityHint}
                              </div>
                            </td>

                            <td className="px-2.5 py-3 align-top">
                              <span className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap ${recMeta.style}`}>
                                {recMeta.label}
                              </span>
                            </td>

                            <td className="px-2.5 py-3 align-top">
                              <span className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-semibold whitespace-nowrap ${actionMeta.style}`}>
                                {actionMeta.label}
                              </span>
                              <div className="mt-1 truncate text-[11px] text-slate-500 dark:text-zinc-400" title={inc.action_blocker_reasons?.[0] || ""}>
                                {inc.action_blocker_reasons?.[0] || (inc.recommended_next_action === "OUTREACH_READY" ? "9 gates passed" : "View detail")}
                              </div>
                            </td>

                            <td
                              className="px-2.5 py-3 align-top text-right whitespace-nowrap text-[11px] tabular-nums text-slate-500 dark:text-zinc-400"
                              title={formatTimestampLocal(inc.last_material_update_at || inc.reported_date)}
                            >
                              <div className="inline-flex items-center justify-end gap-1">
                                <span>{formatRelativeTime(inc.last_material_update_at || inc.reported_date)}</span>
                                {(inc.unread_updates_count ?? 0) > 0 && (
                                  <span
                                    className="rounded-full bg-indigo-600 px-1.5 py-0.5 text-[9.5px] font-semibold text-white"
                                    title="Unread material update"
                                  >
                                    {inc.unread_updates_count}
                                  </span>
                                )}
                              </div>
                            </td>

                            <td className="px-2.5 py-3 pr-4 align-top text-[11px] text-slate-600 dark:text-zinc-400">
                              {inc.active_claim?.active ? (
                                <span className="inline-flex max-w-full items-center gap-1 truncate font-medium text-slate-800 dark:text-zinc-200" title={inc.active_claim.claimed_by_name}>
                                  <UserCheck size={11} className="shrink-0" />
                                  <span className="truncate">{inc.active_claim.claimed_by_name}</span>
                                </span>
                              ) : inc.outreach_workflow?.owner_name ? (
                                <span className="block truncate" title={inc.outreach_workflow.owner_name}>
                                  {inc.outreach_workflow.owner_name}
                                </span>
                              ) : (
                                <span className="text-slate-400 dark:text-zinc-500">Unclaimed</span>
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
          /* SOURCES & SYNC HEALTH TAB (80%+ Viewport Main Card) */
          <section
            aria-label="Cyber incidents sources and sync health"
            className="flex min-h-[460px] flex-1 flex-col overflow-hidden rounded-xl border border-slate-200/85 dark:border-zinc-800 bg-white dark:bg-[#111114] shadow-[0_1px_2px_rgba(15,23,42,0.03)] lg:min-h-0"
          >
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-zinc-800/80 px-3.5 py-2">
              <div className="text-xs text-slate-600 dark:text-zinc-400">
                {telemetry.sourcesHealthy} of {telemetry.sourcesActive} active feeds healthy · Checkpoints never advance on failed scrapes
              </div>
              <Button size="sm" variant="outline" onClick={() => setShowAddSource((v) => !v)} className="h-7.5 gap-1.5 bg-white dark:bg-[#111114] text-xs">
                <Plus size={13} /> Add Custom Feed
              </Button>
            </div>

            {showAddSource && (
              <form
                onSubmit={handleAddSource}
                className="grid shrink-0 gap-2.5 border-b border-slate-100 dark:border-zinc-800/80 bg-slate-50/70 dark:bg-[#17171B] px-3.5 py-3 sm:grid-cols-6"
              >
                <input
                  required
                  value={newSrcName}
                  onChange={(e) => setNewSrcName(e.target.value)}
                  placeholder="Feed name"
                  className="h-8 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2.5 text-xs sm:col-span-2"
                />
                <select
                  value={newSrcType}
                  onChange={(e) => setNewSrcType(e.target.value)}
                  className="h-8 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 text-xs"
                >
                  <option value="rss">RSS / Atom</option>
                  <option value="rss_query">News Query</option>
                  <option value="json_api">JSON API</option>
                  <option value="html_list">Web List</option>
                </select>
                <input
                  required
                  value={newSrcUrl}
                  onChange={(e) => setNewSrcUrl(e.target.value)}
                  placeholder="https://example.com/feed.xml"
                  className="h-8 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2.5 text-xs sm:col-span-2"
                />
                <div className="flex items-center gap-2">
                  <input
                    value={newSrcCountry}
                    onChange={(e) => setNewSrcCountry(e.target.value)}
                    placeholder="US/IN"
                    className="h-8 w-16 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 text-xs uppercase"
                  />
                  <Button type="submit" size="sm" disabled={addingSource} className="bg-slate-900 dark:bg-white text-xs text-white dark:text-zinc-950">
                    {addingSource ? "..." : "Save"}
                  </Button>
                </div>
              </form>
            )}

            <div className="min-h-0 flex-1 overflow-auto feed-scrollbar">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 z-10 border-b border-slate-200 dark:border-zinc-800 bg-[#FAFAFB] dark:bg-[#17171B] text-[10.5px] font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                  <tr>
                    <th className="px-4 py-2.5">Source</th>
                    <th className="px-3 py-2.5">Region</th>
                    <th className="px-3 py-2.5">Last Attempt / Success</th>
                    <th className="px-3 py-2.5">Fetched / Unique</th>
                    <th className="px-3 py-2.5">Health</th>
                    <th className="px-4 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/80">
                  {sources.map((s) => (
                    <tr key={s.id} className={!s.is_active ? "opacity-55" : ""}>
                      <td className="px-4 py-2.5">
                        <div className="font-medium text-slate-900 dark:text-zinc-100">{s.name}</div>
                        <div className="max-w-md truncate text-[11px] text-slate-400 dark:text-zinc-500">{s.url}</div>
                        {s.last_error && (
                          <div className="mt-0.5 max-w-md truncate text-[11px] text-rose-700 dark:text-rose-300">{s.last_error}</div>
                        )}
                        {testResult?.id === s.id && (
                          <div className={`mt-1 text-[11px] ${testResult.ok ? "text-emerald-700 dark:text-emerald-300" : "text-rose-600 dark:text-rose-400"}`}>
                            {testResult.text}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-slate-600 dark:text-zinc-400">{s.country_focus}</td>
                      <td className="px-3 py-2.5 text-[11px] text-slate-600 dark:text-zinc-400">
                        <div>Attempt: {s.last_attempted_at ? formatRelativeTime(s.last_attempted_at) : "—"}</div>
                        <div>OK: {s.last_succeeded_at || s.last_ok_at ? formatRelativeTime(s.last_succeeded_at || s.last_ok_at) : "—"}</div>
                      </td>
                      <td className="px-3 py-2.5 text-[11px] text-slate-600 dark:text-zinc-400">
                        {s.last_item_count ?? "—"} / {s.last_unique_count ?? "—"}
                      </td>
                      <td className="px-3 py-2.5">
                        {!s.is_active ? (
                          <span className="text-slate-400 dark:text-zinc-500">Disabled</span>
                        ) : s.fail_count >= 1 ? (
                          <span className="inline-flex items-center gap-1 text-amber-800 dark:text-amber-300">
                            <AlertCircle size={12} /> Failures: {s.fail_count}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300">
                            <CheckCircle2 size={12} /> Active
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => void handleTestSource(s)}
                            disabled={testingSourceId === s.id}
                            className="h-7 gap-1 px-2 text-[11px]"
                          >
                            <FlaskConical size={11} />
                            {testingSourceId === s.id ? "..." : "Test"}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => void handleToggleSource(s)}
                            className="h-7 px-2 text-[11px]"
                          >
                            {s.is_active ? "Disable" : "Enable"}
                          </Button>
                          {s.is_custom && (
                            <button
                              onClick={() => void handleDeleteSource(s)}
                              aria-label={`Delete ${s.name}`}
                              className="rounded p-1 text-slate-400 dark:text-zinc-500 hover:text-rose-600 dark:hover:text-rose-400"
                            >
                              <Trash2 size={13} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {runs.length > 0 && (
              <details className="shrink-0 border-t border-slate-100 dark:border-zinc-800/80 bg-[#FAFAFB] dark:bg-[#17171B] px-3.5 py-2 text-xs">
                <summary className="cursor-pointer font-semibold text-slate-700 dark:text-zinc-300">
                  Recent Sync Log ({runs.slice(0, 8).length})
                </summary>
                <div className="mt-2 max-h-36 space-y-1.5 overflow-y-auto text-xs text-slate-600 dark:text-zinc-400">
                  {runs.slice(0, 8).map((r) => (
                    <div key={r.id} className="flex items-center justify-between border-b border-slate-200/60 dark:border-zinc-800/70 pb-1 last:border-0">
                      <span>
                        <strong className="uppercase text-slate-800 dark:text-zinc-200">{r.run_type}</strong> · {formatRelativeTime(r.started_at)} ({r.status})
                      </span>
                      <span>
                        {r.run_type === "collect"
                          ? `${r.items_fetched} fetched (${r.items_new_raw} new)`
                          : `${r.incidents_new} new · ${r.incidents_merged} updated`}
                      </span>
                    </div>
                  ))}
                </div>
              </details>
            )}
          </section>
        )}
      </div>

      {/* SLIDE-OVER 6-SECTION INSPECTOR DRAWER */}
      {activeDrawerIncident && (
        <IncidentDetailDrawer
          incident={activeDrawerIncident}
          onClose={closeIncident}
          onSelectIncident={(id) => openIncident(id)}
          onRefreshQueue={() => void loadData({ silent: true })}
          onToggleSave={handleToggleSaveIncident}
          onRunDeepBrief={handleRunDeepBrief}
          autoRefreshBrief={autoRefreshBrief}
          autoRefreshReady={autoBriefReady}
          onToggleAutoRefreshBrief={toggleAutoRefreshBrief}
          bookmarkingId={bookmarkingId}
          enrichingId={enrichingId}
        />
      )}

      {/* VERSIONED CAPABILITY REGISTRY, GTM CONFIG & BACKFILL MODAL */}
      <ConfigRegistryModal
        open={configModalOpen}
        onClose={() => setConfigModalOpen(false)}
        onUpdated={() => void loadData()}
      />
    </div>
  );
}
