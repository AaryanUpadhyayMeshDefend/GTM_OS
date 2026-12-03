"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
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
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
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
  const [timeMode, setTimeMode] = useState<"all" | "24h" | "7d" | "30d" | "custom">("all");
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
  const [syncMeta, setSyncMeta] = useState<{
    lastAutoSyncAt: string | null;
    autoSchedule: string;
    lastError: string | null;
  }>({
    lastAutoSyncAt: null,
    autoSchedule: "Every 2h & Daily 08:00 IST",
    lastError: null,
  });

  // Loading & Action state
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [refreshingFeed, setRefreshingFeed] = useState(false);
  const [syncing24h, setSyncing24h] = useState(false);
  const [bookmarkingId, setBookmarkingId] = useState<string | null>(null);
  const [enrichingId, setEnrichingId] = useState<string | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: "info" | "success" | "error"; text: string } | null>(null);

  // Modals / Popovers
  const [configModalOpen, setConfigModalOpen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [exportType, setExportType] = useState<"opportunities" | "updates" | "evidence" | "legacy">("opportunities");
  const [exportScope, setExportScope] = useState<"filtered" | "selected" | "all">("filtered");
  const [exporting, setExporting] = useState(false);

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
    const tm = sp.get("time") as "all" | "24h" | "7d" | "30d" | "custom" | null;
    if (tm && ["all", "24h", "7d", "30d", "custom"].includes(tm)) setTimeMode(tm);
    if (sp.get("from")) setFromDate(sp.get("from")!);
    if (sp.get("to")) setToDate(sp.get("to")!);
    if (sp.get("dateField")) setDateField(sp.get("dateField")!);
    if (sp.get("id")) setSelectedId(sp.get("id")!);
    const p = Number.parseInt(sp.get("page") || "1", 10);
    if (Number.isFinite(p) && p >= 1) {
      setCurrentPage(p);
      setPageJumpInput(String(p));
    }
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
        qs.set("days", timeMode === "24h" ? "1" : timeMode === "7d" ? "7" : timeMode === "30d" ? "30" : "all");
      }
    } else if (subTab === "reports") {
      qs.set("kind", "threat_report");
      if (timeMode === "custom") {
        if (fromDate) qs.set("from", fromDate);
        if (toDate) qs.set("to", toDate);
      } else {
        qs.set("days", timeMode === "24h" ? "1" : timeMode === "7d" ? "7" : timeMode === "30d" ? "30" : "all");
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
        qs.set(
          "days",
          timeMode === "24h" ? "1" : timeMode === "7d" ? "7" : timeMode === "30d" ? "30" : "all",
        );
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

  const loadData = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      if (subTab === "sources") {
        const [srcRes, runsRes] = await Promise.all([
          apiFetch<{ sources: RegistrySource[] }>("/api/cyber-incidents/sources"),
          apiFetch<{ runs: PipelineRun[] }>("/api/cyber-incidents/runs"),
        ]);
        setSources(srcRes.sources ?? []);
        setRuns(runsRes.runs ?? []);
        return;
      }

      const qs = buildFeedParams();
      const [feedRes, syncRes] = await Promise.all([
        apiFetch<{
          incidents: CyberIncident[];
          totalCount: number;
          telemetry: IncidentTelemetry;
        }>(`/api/cyber-incidents?${qs.toString()}`),
        apiFetch<{
          lastAutoSyncAt: string | null;
          autoSchedule: string;
          lastError: string | null;
        }>("/api/cyber-incidents/sync/status").catch(() => null),
      ]);
      setIncidents(feedRes.incidents ?? []);
      setTotalCount(feedRes.totalCount ?? 0);
      setTelemetry(feedRes.telemetry);
      if (syncRes) {
        setSyncMeta({
          lastAutoSyncAt: syncRes.lastAutoSyncAt,
          autoSchedule: syncRes.autoSchedule || "Every 2h & Daily 08:00 IST",
          lastError: syncRes.lastError,
        });
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Failed to load Cyber Incidents.");
    } finally {
      setLoading(false);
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
  const safePage = Math.min(currentPage, totalPages);
  const pageStart = totalCount === 0 ? 0 : (safePage - 1) * PAGE_SIZE + 1;
  const pageEnd = Math.min(totalCount, safePage * PAGE_SIZE);

  const goToPage = (p: number) => {
    const target = Math.max(1, Math.min(totalPages, p));
    setCurrentPage(target);
    setPageJumpInput(String(target));
  };

  const selectedIncident = useMemo(
    () => (selectedId ? incidents.find((i) => i.id === selectedId) ?? incidents[0] ?? null : null),
    [incidents, selectedId],
  );

  // When selectedId isn't on current page (e.g. direct deep link `?id=...`), fetch it minimally
  const [deepLinkedIncident, setDeepLinkedIncident] = useState<CyberIncident | null>(null);
  useEffect(() => {
    if (!selectedId) {
      setDeepLinkedIncident(null);
      return;
    }
    if (incidents.some((i) => i.id === selectedId)) {
      setDeepLinkedIncident(null);
      return;
    }
    void apiFetch<{ incident: CyberIncident }>(`/api/cyber-incidents/${encodeURIComponent(selectedId)}/dossier`)
      .then((res) => setDeepLinkedIncident(res.incident))
      .catch(() => {});
  }, [selectedId, incidents]);

  const activeDrawerIncident =
    selectedId && (incidents.find((i) => i.id === selectedId) || deepLinkedIncident) || null;

  const openIncident = (id: string) => {
    lastFocusedIdRef.current = id;
    setSelectedId(id);
  };

  const closeIncident = useCallback(() => {
    const restoreId = lastFocusedIdRef.current;
    setSelectedId(null);
    if (restoreId) {
      requestAnimationFrame(() => {
        rowRefs.current.get(restoreId)?.focus();
      });
    }
  }, []);

  const handleRefreshFeed = async () => {
    setRefreshingFeed(true);
    try {
      await loadData();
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
      await loadData();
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
      await loadData();
    } catch (err) {
      setNotice({ kind: "error", text: err instanceof Error ? err.message : "Bookmark failed." });
    } finally {
      setBookmarkingId(null);
    }
  };

  const handleRunDeepBrief = async (inc: CyberIncident) => {
    setEnrichingId(inc.id);
    try {
      await apiFetch(`/api/cyber-incidents/${encodeURIComponent(inc.id)}/deep-brief`, { method: "POST" });
      setNotice({ kind: "success", text: `Updated structured dossier & qualification for ${inc.victim}.` });
      await loadData();
    } catch (err) {
      setNotice({ kind: "error", text: err instanceof Error ? err.message : "Source analysis failed." });
    } finally {
      setEnrichingId(null);
    }
  };

  const handleExportCsv = async () => {
    setExporting(true);
    try {
      const qs = buildFeedParams();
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
      if (!res.ok) {
        const b = await res.json().catch(() => ({}));
        throw new Error(b?.error || `Export failed (${res.status})`);
      }
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = objUrl;
      a.download = `meshdefend-cyber-${subTab === "sources" ? "sources" : exportType}-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(objUrl);
      setExportMenuOpen(false);
    } catch (err) {
      setNotice({ kind: "error", text: err instanceof Error ? err.message : "Export failed." });
    } finally {
      setExporting(false);
    }
  };

  const handleBulkAction = async (action: "save" | "archive" | "unarchive" | "assign" | "recompute") => {
    const ids = [...checkedIds];
    if (ids.length === 0) return;
    setBulkBusy(true);
    try {
      await apiFetch("/api/cyber-incidents/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ incidentIds: ids, action }),
      });
      setNotice({ kind: "success", text: `Completed bulk ${action} on ${ids.length} incident(s).` });
      setCheckedIds(new Set());
      await loadData();
    } catch (err) {
      setNotice({ kind: "error", text: err instanceof Error ? err.message : "Bulk action failed." });
    } finally {
      setBulkBusy(false);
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
      await loadData();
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
      await loadData();
    } catch (err) {
      setNotice({ kind: "error", text: err instanceof Error ? err.message : "Could not add feed." });
    } finally {
      setAddingSource(false);
    }
  };

  const handleDeleteSource = async (s: RegistrySource) => {
    try {
      await apiFetch(`/api/cyber-incidents/sources/${encodeURIComponent(s.id)}`, { method: "DELETE" });
      await loadData();
    } catch (err) {
      setNotice({ kind: "error", text: err instanceof Error ? err.message : "Could not delete custom source." });
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-4 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-[1600px] space-y-4">
        {/* EXECUTIVE HEADER (Preserves Cyber Incidents name, sync telemetry, Export, Refresh & Config) */}
        <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900">Cyber Incidents</h1>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-600">
              <span>Evidence-backed cyber disruption &amp; resilience GTM work queue.</span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-900">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
                {syncMeta.autoSchedule}
                {syncMeta.lastAutoSyncAt
                  ? ` · Last successful sync ${formatRelativeTime(syncMeta.lastAutoSyncAt)}`
                  : ""}
              </span>
              {telemetry.activeAlerts > 0 && (
                <button
                  type="button"
                  onClick={() => setSubTab("sources")}
                  className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-900 hover:bg-amber-100"
                >
                  <AlertTriangle size={11} />
                  Partial sync warning: {telemetry.activeAlerts} failing feed{telemetry.activeAlerts === 1 ? "" : "s"}
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setConfigModalOpen(true)}
              className="gap-1.5 bg-white text-xs"
            >
              <Settings2 size={14} /> Registry &amp; Config
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={handleRefreshFeed}
              disabled={refreshingFeed}
              className="gap-1.5 bg-white text-xs"
            >
              {refreshingFeed ? <LoaderCircle size={14} className="animate-spin" /> : <RefreshCw size={14} />}
              Refresh Feed
            </Button>

            {/* Export CSV Type & Scope Selector */}
            <div className="relative">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setExportMenuOpen((v) => !v)}
                disabled={exporting}
                className="gap-1.5 bg-white text-xs"
              >
                {exporting ? <LoaderCircle size={14} className="animate-spin" /> : <Download size={14} />}
                Export CSV
                <ChevronDown size={12} />
              </Button>
              {exportMenuOpen && (
                <div className="absolute right-0 z-30 mt-1.5 w-72 rounded-xl border border-slate-200 bg-white p-3.5 text-xs shadow-lg">
                  <div className="font-semibold text-slate-900">Export Dataset (UTF-8 CSV)</div>
                  <div className="mt-2 space-y-2">
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-slate-600">Export Type</label>
                      <select
                        aria-label="Export CSV Type"
                        value={exportType}
                        onChange={(e) => setExportType(e.target.value as any)}
                        className="h-8 w-full rounded border border-slate-200 bg-white px-2 text-xs"
                      >
                        <option value="opportunities">GTM Opportunities (Structured)</option>
                        <option value="updates">Incident Timeline Updates</option>
                        <option value="evidence">Claim &amp; Evidence Citations</option>
                        <option value="legacy">Legacy 18-Column Intelligence Sheet</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-medium text-slate-600">Scope</label>
                      <select
                        aria-label="Export CSV Scope"
                        value={exportScope}
                        onChange={(e) => setExportScope(e.target.value as any)}
                        className="h-8 w-full rounded border border-slate-200 bg-white px-2 text-xs"
                      >
                        <option value="filtered">Current Filtered View</option>
                        <option value="selected">Selected Rows ({checkedIds.size})</option>
                        <option value="all">All Authorized Incidents</option>
                      </select>
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Private notes, team comments, and private bookmarks are excluded by default.
                    </p>
                    <div className="flex justify-end gap-2 pt-1">
                      <Button size="sm" variant="outline" onClick={() => setExportMenuOpen(false)} className="h-7 text-[11px]">
                        Cancel
                      </Button>
                      <Button size="sm" onClick={() => void handleExportCsv()} disabled={exporting} className="h-7 text-[11px]">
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
              className="gap-1.5 bg-slate-900 text-xs text-white hover:bg-slate-800"
            >
              {syncing24h ? <LoaderCircle size={14} className="animate-spin" /> : <Clock size={14} />}
              Last 24h Sync
            </Button>
          </div>
        </header>

        {/* CLICKABLE CANONICAL WORKSPACE COUNTERS */}
        <section
          aria-label="Work Queue Summary Counters"
          className="grid grid-cols-2 gap-2.5 lg:grid-cols-4"
        >
          <button
            type="button"
            onClick={() => switchQueueView("outreach_ready")}
            className={`rounded-xl border bg-white p-3 text-left transition-all hover:border-emerald-400 ${
              subTab === "incidents" && queueView === "outreach_ready" ? "border-emerald-600 ring-1 ring-emerald-500/30" : "border-slate-200"
            }`}
          >
            <div className="text-[11px] font-medium text-slate-500">Outreach ready (distinct accounts)</div>
            <div className="mt-1 flex items-baseline justify-between">
              <span className="text-xl font-semibold text-emerald-800">
                {(telemetry.outreachReadyDistinctAccounts ?? 0).toLocaleString()}
              </span>
              <span className="text-[11px] text-slate-500">
                {telemetry.outreachReadyIncidents ?? 0} incidents
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => switchQueueView("research")}
            className={`rounded-xl border bg-white p-3 text-left transition-all hover:border-amber-400 ${
              subTab === "incidents" && queueView === "research" ? "border-amber-600 ring-1 ring-amber-500/30" : "border-slate-200"
            }`}
          >
            <div className="text-[11px] font-medium text-slate-500">Research needed</div>
            <div className="mt-1 flex items-baseline justify-between">
              <span className="text-xl font-semibold text-amber-800">
                {(telemetry.researchNeededCount ?? 0).toLocaleString()}
              </span>
              <span className="text-[11px] text-slate-500">Verify entity/route/impact</span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => switchQueueView("monitor_deferred")}
            className={`rounded-xl border bg-white p-3 text-left transition-all hover:border-sky-400 ${
              subTab === "incidents" && queueView === "monitor_deferred" ? "border-sky-600 ring-1 ring-sky-500/30" : "border-slate-200"
            }`}
          >
            <div className="text-[11px] font-medium text-slate-500">Monitoring &amp; deferred</div>
            <div className="mt-1 flex items-baseline justify-between">
              <span className="text-xl font-semibold text-slate-900">
                {((telemetry.monitoringCount ?? 0) + (telemetry.deferredCount ?? 0)).toLocaleString()}
              </span>
              <span className="text-[11px] text-slate-500">
                {telemetry.monitoringCount ?? 0} monitor · {telemetry.deferredCount ?? 0} defer
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => switchQueueView("recent_updates")}
            className={`rounded-xl border bg-white p-3 text-left transition-all hover:border-indigo-400 ${
              subTab === "incidents" && queueView === "recent_updates" ? "border-indigo-600 ring-1 ring-indigo-500/30" : "border-slate-200"
            }`}
          >
            <div className="text-[11px] font-medium text-slate-500">Material updates (24h)</div>
            <div className="mt-1 flex items-baseline justify-between">
              <span className="text-xl font-semibold text-indigo-900">
                {(telemetry.materialUpdates24h ?? 0).toLocaleString()}
              </span>
              <span className="text-[11px] text-slate-500">
                {telemetry.unreadMaterialUpdatesTotal ?? 0} unread for me
              </span>
            </div>
          </button>
        </section>

        {/* SECONDARY CONTEXT LINE + TABS */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-0">
          <nav className="flex flex-wrap gap-1 text-xs" aria-label="Cyber Incidents Sections">
            {[
              { id: "incidents", label: "Incidents" },
              { id: "saved", label: `Saved (${telemetry.savedCount})` },
              { id: "vulns", label: "Vulnerabilities & Advisories" },
              { id: "reports", label: "Threat Reports" },
              { id: "sources", label: `Sources (${telemetry.sourcesHealthy}/${telemetry.sourcesActive})` },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setSubTab(t.id as ActiveSubTab);
                  setCurrentPage(1);
                  setCheckedIds(new Set());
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
          <div className="pb-2 text-[11px] text-slate-500">
            Indexed corpus: {(telemetry.totalWindow ?? 0).toLocaleString()} active · Unclassified:{" "}
            {(telemetry.unclassifiedCount ?? 0).toLocaleString()}
          </div>
        </div>

        {notice && (
          <div
            role="status"
            className={`flex items-center justify-between rounded-lg border px-3.5 py-2 text-xs ${
              notice.kind === "error"
                ? "border-rose-200 bg-rose-50 text-rose-800"
                : notice.kind === "success"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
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
            {/* QUEUE VIEW SHORTCUTS (within Incidents tab) */}
            {subTab === "incidents" && (
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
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
                    className={`rounded-full border px-3 py-1 font-medium transition-colors ${
                      queueView === v.id
                        ? "border-slate-900 bg-slate-900 text-white"
                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    {v.label}
                  </button>
                ))}
              </div>
            )}

            {subTab === "saved" && (
              <div className="flex items-center gap-2 text-xs">
                <span className="font-medium text-slate-600">Bookmark scope:</span>
                {(["team", "my"] as const).map((sc) => (
                  <button
                    key={sc}
                    type="button"
                    onClick={() => {
                      setSavedScope(sc);
                      setCurrentPage(1);
                    }}
                    className={`rounded-full border px-3 py-1 font-medium ${
                      savedScope === sc
                        ? "border-slate-900 bg-slate-900 text-white"
                        : "border-slate-200 bg-white text-slate-700"
                    }`}
                  >
                    {sc === "team" ? "Team Shared + Mine" : "My Bookmarks Only"}
                  </button>
                ))}
              </div>
            )}

            {/* FILTER BAR */}
            <div className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[220px] flex-1">
                  <Search size={14} className="absolute left-2.5 top-2.5 text-slate-400" />
                  <input
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setCurrentPage(1);
                    }}
                    placeholder="Search company, domain/alias, affected service, or summary..."
                    aria-label="Search cyber incidents"
                    className="h-8 w-full rounded-lg border border-slate-200 pl-8 pr-3 text-xs focus:border-slate-900 focus:outline-none"
                  />
                </div>

                <select
                  aria-label="Date range filter"
                  value={timeMode}
                  onChange={(e) => {
                    setTimeMode(e.target.value as any);
                    setCurrentPage(1);
                  }}
                  className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-800"
                >
                  <option value="all">Date: All Time</option>
                  <option value="24h">Last 24 Hours</option>
                  <option value="7d">Last 7 Days</option>
                  <option value="30d">Last 30 Days</option>
                  <option value="custom">Custom Date Range...</option>
                </select>

                <select
                  aria-label="Country filter"
                  value={country}
                  onChange={(e) => {
                    setCountry(e.target.value);
                    setCurrentPage(1);
                  }}
                  className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-800"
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
                  className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-800"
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
                  className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-800"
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
                  className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-800"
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
                  className="h-8 gap-1.5 text-xs"
                >
                  <SlidersHorizontal size={13} />
                  More filters
                  {activeFilterCount > 0 && (
                    <span className="rounded-full bg-slate-900 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                      {activeFilterCount}
                    </span>
                  )}
                </Button>

                {activeFilterCount > 0 && (
                  <button
                    type="button"
                    onClick={clearAllFilters}
                    className="text-xs font-medium text-slate-600 hover:text-slate-900 hover:underline"
                  >
                    Clear all
                  </button>
                )}
              </div>

              {timeMode === "custom" && (
                <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2 text-xs">
                  <span className="font-medium text-slate-600">Date range:</span>
                  <input
                    type="date"
                    aria-label="From date"
                    value={fromDate}
                    onChange={(e) => {
                      setFromDate(e.target.value);
                      setCurrentPage(1);
                    }}
                    className="h-8 rounded-lg border border-slate-200 px-2.5 text-xs"
                  />
                  <span className="text-slate-400">to</span>
                  <input
                    type="date"
                    aria-label="To date"
                    value={toDate}
                    onChange={(e) => {
                      setToDate(e.target.value);
                      setCurrentPage(1);
                    }}
                    className="h-8 rounded-lg border border-slate-200 px-2.5 text-xs"
                  />
                  <select
                    aria-label="Custom date field selector"
                    value={dateField}
                    onChange={(e) => {
                      setDateField(e.target.value);
                      setCurrentPage(1);
                    }}
                    className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs"
                  >
                    <option value="material_update">By Material Update</option>
                    <option value="disclosure">By First Disclosure</option>
                    <option value="event_date">By Event Date</option>
                    <option value="reported">By Reported Date</option>
                  </select>
                </div>
              )}

              {showMoreFilters && (
                <div className="grid gap-2 border-t border-slate-100 pt-2.5 sm:grid-cols-4 lg:grid-cols-5">
                  <select
                    aria-label="Priority filter"
                    value={priorityFilter}
                    onChange={(e) => {
                      setPriorityFilter(e.target.value);
                      setCurrentPage(1);
                    }}
                    className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs"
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
                    className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs"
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
                    className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs"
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
                    className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs"
                  >
                    <option value="material_update">Date: Material Update</option>
                    <option value="disclosure">Date: First Disclosure</option>
                    <option value="event_date">Date: Event Date</option>
                    <option value="reported">Date: Reported</option>
                  </select>
                </div>
              )}
            </div>

            {/* BULK OPERATIONS BAR (Permitted actions only: never bulk approve/send) */}
            {checkedIds.size > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-900 bg-slate-900 px-4 py-2 text-xs text-white">
                <span className="font-medium">{checkedIds.size} selected</span>
                <div className="flex flex-wrap items-center gap-2">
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
                    onClick={() => void handleBulkAction("recompute")}
                    className="h-7 text-[11px]"
                  >
                    Recompute Gates
                  </Button>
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
                    className="ml-2 text-slate-300 hover:text-white"
                  >
                    Clear
                  </button>
                </div>
              </div>
            )}

            {/* WORK QUEUE TABLE (Bounded responsive container; opens Slide-Over Drawer so 7 columns never crush at 1366x768) */}
            {loading ? (
              <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-4">
                {Array.from({ length: 6 }).map((_, idx) => (
                  <div key={idx} className="h-12 animate-pulse rounded-lg bg-slate-100" />
                ))}
              </div>
            ) : loadError ? (
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-center text-xs text-rose-900">
                <AlertCircle size={22} className="mx-auto mb-2 text-rose-600" />
                <div className="font-semibold">{loadError}</div>
                <Button size="sm" variant="outline" onClick={() => void loadData()} className="mt-3 bg-white">
                  Retry
                </Button>
              </div>
            ) : incidents.length === 0 ? (
              <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-xs">
                <ShieldAlert size={28} className="mx-auto text-slate-300" />
                <p className="mt-2 text-sm font-semibold text-slate-800">
                  No incidents in this view ({subTab === "incidents" ? queueView.replace(/_/g, " ") : subTab})
                </p>
                <p className="mx-auto mt-1 max-w-md text-slate-500">
                  {queueView === "qualified" && (telemetry.unclassifiedCount ?? 0) > 0
                    ? "Historical incidents are awaiting qualification backfill, or try switching to 'All' or opening Registry & Config to classify a batch."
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
              <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
                {/* Pagination Header */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/70 px-4 py-2 text-xs text-slate-600">
                  <div>
                    Showing <strong className="text-slate-900">{pageStart.toLocaleString()}–{pageEnd.toLocaleString()}</strong> of{" "}
                    <strong className="text-slate-900">{totalCount.toLocaleString()}</strong>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => goToPage(safePage - 1)}
                      disabled={safePage <= 1}
                      aria-label="Previous page"
                      className="grid size-7 place-items-center rounded border border-slate-200 bg-white disabled:opacity-40"
                    >
                      <ChevronLeft size={13} />
                    </button>
                    {buildPageNumbers(safePage, totalPages).map((item, i) =>
                      item === "ellipsis" ? (
                        <span key={`el-${i}`} className="px-1 text-slate-400">…</span>
                      ) : (
                        <button
                          key={item}
                          type="button"
                          onClick={() => goToPage(item)}
                          className={`grid h-7 min-w-7 place-items-center rounded px-1.5 text-[11px] font-medium ${
                            item === safePage
                              ? "bg-slate-900 text-white"
                              : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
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
                      className="grid size-7 place-items-center rounded border border-slate-200 bg-white disabled:opacity-40"
                    >
                      <ChevronRight size={13} />
                    </button>
                  </div>
                </div>

                {/* Bounded Horizontal Scroll Table */}
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[960px] border-collapse text-left text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      <tr>
                        <th className="w-16 px-3 py-2.5">
                          <input
                            type="checkbox"
                            aria-label="Select all incidents on page"
                            checked={incidents.length > 0 && checkedIds.size === incidents.length}
                            onChange={(e) => {
                              if (e.target.checked) setCheckedIds(new Set(incidents.map((i) => i.id)));
                              else setCheckedIds(new Set());
                            }}
                          />
                        </th>
                        <th className="min-w-[210px] px-3 py-2.5">Company</th>
                        <th className="min-w-[200px] px-3 py-2.5">Business impact</th>
                        <th className="min-w-[160px] px-3 py-2.5">Product fit</th>
                        <th className="min-w-[120px] px-3 py-2.5">Recovery</th>
                        <th className="min-w-[180px] px-3 py-2.5">Next action</th>
                        <th className="min-w-[115px] px-3 py-2.5">Last update</th>
                        <th className="min-w-[120px] px-3 py-2.5">Owner</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {incidents.map((inc, idx) => {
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
                            ? "Strategic only (roadmap)"
                            : "No active match";

                        const impactText =
                          inc.business_impact_status === "CONFIRMED" || inc.business_impact_status === "POSSIBLE"
                            ? inc.business_impact_short || inc.disruption_downtime || "Operational disruption reported"
                            : inc.business_impact_status === "EXPLICITLY_NONE"
                              ? "No disruption confirmed"
                              : "Not confirmed";

                        const isNew24h = Date.now() - Date.parse(inc.first_seen_at) <= 24 * 3600_000;
                        const hasMaterialUpdate = (inc.material_update_count ?? 0) > 0;

                        return (
                          <tr
                            key={inc.id}
                            className={`transition-colors hover:bg-slate-50 ${
                              isSelected ? "bg-indigo-50/50" : "bg-white"
                            }`}
                          >
                            <td className="px-3 py-2.5 align-top">
                              <div className="flex items-center gap-2">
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
                                />
                                <button
                                  type="button"
                                  onClick={() => void handleToggleSaveIncident(inc)}
                                  disabled={bookmarkingId === inc.id}
                                  aria-label={inc.is_saved ? `Unsave ${inc.victim}` : `Save ${inc.victim}`}
                                  className="text-slate-400 hover:text-amber-600"
                                >
                                  <Bookmark
                                    size={14}
                                    className={inc.is_saved ? "fill-amber-500 text-amber-500" : ""}
                                  />
                                </button>
                              </div>
                            </td>

                            <td className="px-3 py-2.5 align-top">
                              <button
                                ref={(el) => {
                                  rowRefs.current.set(inc.id, el);
                                }}
                                type="button"
                                onClick={() => openIncident(inc.id)}
                                onKeyDown={(e) => {
                                  if (e.key === "ArrowDown" && incidents[idx + 1]) {
                                    e.preventDefault();
                                    rowRefs.current.get(incidents[idx + 1].id)?.focus();
                                  } else if (e.key === "ArrowUp" && incidents[idx - 1]) {
                                    e.preventDefault();
                                    rowRefs.current.get(incidents[idx - 1].id)?.focus();
                                  }
                                }}
                                className="group block w-full text-left focus:outline-none focus:ring-2 focus:ring-slate-900 rounded"
                              >
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-semibold text-slate-900 group-hover:text-indigo-700 group-hover:underline">
                                    {inc.victim}
                                  </span>
                                  {inc.commercial_priority && inc.commercial_priority !== "UNRATED" && inc.commercial_priority !== "EXCLUDED" && (
                                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-800">
                                      {inc.commercial_priority}
                                    </span>
                                  )}
                                  {hasMaterialUpdate ? (
                                    <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">
                                      UPDATED
                                    </span>
                                  ) : isNew24h ? (
                                    <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-900">
                                      NEW
                                    </span>
                                  ) : null}
                                </div>
                                <div className="mt-0.5 text-[11px] text-slate-500">
                                  {inc.country} · {inc.company?.industry || inc.sector} ·{" "}
                                  <span className="capitalize">
                                    {(inc.incident_type_v2 || inc.attack_type).replace(/_/g, " ")}
                                  </span>
                                </div>
                              </button>
                            </td>

                            <td className="max-w-[260px] px-3 py-2.5 align-top text-slate-700">
                              <p className="line-clamp-2 leading-snug">{impactText}</p>
                            </td>

                            <td className="px-3 py-2.5 align-top">
                              <span className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-semibold ${relMeta.style}`}>
                                {relMeta.label}
                              </span>
                              <div className="mt-1 truncate max-w-[160px] text-[11px] text-slate-500" title={topCapabilityHint}>
                                {topCapabilityHint}
                              </div>
                            </td>

                            <td className="px-3 py-2.5 align-top">
                              <span className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-medium ${recMeta.style}`}>
                                {recMeta.label}
                              </span>
                            </td>

                            <td className="max-w-[230px] px-3 py-2.5 align-top">
                              <span className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-semibold ${actionMeta.style}`}>
                                {actionMeta.label}
                              </span>
                              <div className="mt-1 line-clamp-1 text-[11px] text-slate-600" title={inc.action_blocker_reasons?.[0] || ""}>
                                {inc.action_blocker_reasons?.[0] || (inc.recommended_next_action === "OUTREACH_READY" ? "9 gates passed" : "View detail")}
                              </div>
                            </td>

                            <td
                              className="px-3 py-2.5 align-top whitespace-nowrap text-slate-600"
                              title={formatTimestampLocal(inc.last_material_update_at || inc.reported_date)}
                            >
                              <div className="flex items-center gap-1.5">
                                <span>{formatRelativeTime(inc.last_material_update_at || inc.reported_date)}</span>
                                {(inc.unread_updates_count ?? 0) > 0 && (
                                  <span
                                    className="rounded-full bg-indigo-600 px-1.5 py-0.5 text-[10px] font-semibold text-white"
                                    title="Unread material update"
                                  >
                                    {inc.unread_updates_count}
                                  </span>
                                )}
                              </div>
                            </td>

                            <td className="px-3 py-2.5 align-top text-slate-600">
                              {inc.active_claim?.active ? (
                                <span className="inline-flex items-center gap-1 font-medium text-slate-800">
                                  <UserCheck size={12} /> {inc.active_claim.claimed_by_name}
                                </span>
                              ) : inc.outreach_workflow?.owner_name ? (
                                <span>{inc.outreach_workflow.owner_name}</span>
                              ) : (
                                <span className="text-slate-400">Unclaimed</span>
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
          /* SOURCES & SYNC HEALTH TAB (Preserves registry + adds checkpoint attempt/success/counts) */
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs text-slate-600">
                {telemetry.sourcesHealthy} of {telemetry.sourcesActive} active feeds healthy · Checkpoints never advance on failed scrapes
              </div>
              <Button size="sm" variant="outline" onClick={() => setShowAddSource((v) => !v)} className="gap-1.5 bg-white text-xs">
                <Plus size={14} /> Add Custom Feed
              </Button>
            </div>

            {showAddSource && (
              <form
                onSubmit={handleAddSource}
                className="grid gap-2.5 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-6"
              >
                <input
                  required
                  value={newSrcName}
                  onChange={(e) => setNewSrcName(e.target.value)}
                  placeholder="Feed name"
                  className="h-8 rounded-lg border border-slate-200 px-2.5 text-xs sm:col-span-2"
                />
                <select
                  value={newSrcType}
                  onChange={(e) => setNewSrcType(e.target.value)}
                  className="h-8 rounded-lg border border-slate-200 px-2 text-xs"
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
                  className="h-8 rounded-lg border border-slate-200 px-2.5 text-xs sm:col-span-2"
                />
                <div className="flex items-center gap-2">
                  <input
                    value={newSrcCountry}
                    onChange={(e) => setNewSrcCountry(e.target.value)}
                    placeholder="US/IN"
                    className="h-8 w-16 rounded-lg border border-slate-200 px-2 text-xs uppercase"
                  />
                  <Button type="submit" size="sm" disabled={addingSource} className="bg-slate-900 text-xs text-white">
                    {addingSource ? "..." : "Save"}
                  </Button>
                </div>
              </form>
            )}

            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-[11px] text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5">Source</th>
                      <th className="px-3 py-2.5">Region</th>
                      <th className="px-3 py-2.5">Last Attempt / Success</th>
                      <th className="px-3 py-2.5">Fetched / Unique</th>
                      <th className="px-3 py-2.5">Health</th>
                      <th className="px-4 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {sources.map((s) => (
                      <tr key={s.id} className={!s.is_active ? "opacity-55" : ""}>
                        <td className="px-4 py-2.5">
                          <div className="font-medium text-slate-900">{s.name}</div>
                          <div className="max-w-md truncate text-[11px] text-slate-400">{s.url}</div>
                          {s.last_error && (
                            <div className="mt-0.5 max-w-md truncate text-[11px] text-rose-700">{s.last_error}</div>
                          )}
                          {testResult?.id === s.id && (
                            <div className={`mt-1 text-[11px] ${testResult.ok ? "text-emerald-700" : "text-rose-600"}`}>
                              {testResult.text}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-slate-600">{s.country_focus}</td>
                        <td className="px-3 py-2.5 text-[11px] text-slate-600">
                          <div>Attempt: {s.last_attempted_at ? formatRelativeTime(s.last_attempted_at) : "—"}</div>
                          <div>OK: {s.last_succeeded_at || s.last_ok_at ? formatRelativeTime(s.last_succeeded_at || s.last_ok_at) : "—"}</div>
                        </td>
                        <td className="px-3 py-2.5 text-[11px] text-slate-600">
                          {s.last_item_count ?? "—"} / {s.last_unique_count ?? "—"}
                        </td>
                        <td className="px-3 py-2.5">
                          {!s.is_active ? (
                            <span className="text-slate-400">Disabled</span>
                          ) : s.fail_count >= 1 ? (
                            <span className="inline-flex items-center gap-1 text-amber-800">
                              <AlertCircle size={12} /> Failures: {s.fail_count}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-emerald-700">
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
                                className="rounded p-1 text-slate-400 hover:text-rose-600"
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
            </div>

            {runs.length > 0 && (
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="mb-2 text-xs font-semibold text-slate-800">Recent Sync Log</div>
                <div className="space-y-1.5 text-xs text-slate-600">
                  {runs.slice(0, 8).map((r) => (
                    <div key={r.id} className="flex items-center justify-between border-b border-slate-100 pb-1 last:border-0">
                      <span>
                        <strong className="uppercase text-slate-800">{r.run_type}</strong> · {formatRelativeTime(r.started_at)} ({r.status})
                      </span>
                      <span>
                        {r.run_type === "collect"
                          ? `${r.items_fetched} fetched (${r.items_new_raw} new)`
                          : `${r.incidents_new} new · ${r.incidents_merged} updated`}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* SLIDE-OVER 6-SECTION INSPECTOR DRAWER */}
      {activeDrawerIncident && (
        <IncidentDetailDrawer
          incident={activeDrawerIncident}
          onClose={closeIncident}
          onSelectIncident={(id) => openIncident(id)}
          onRefreshQueue={() => void loadData()}
          onToggleSave={handleToggleSaveIncident}
          onRunDeepBrief={handleRunDeepBrief}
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
