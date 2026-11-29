"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowUp,
  Bookmark,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Clock,
  Download,
  ExternalLink,
  FlaskConical,
  History,
  LoaderCircle,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { OutreachLockBadge } from "@/components/outreach-lock-badge";
import { TeamCollabPanel } from "@/components/team-collab-panel";

type IncidentSourceLink = {
  id: string;
  incident_id: string;
  source_name: string;
  title: string;
  canonical_url: string;
  published_at_utc: string;
  attribution_label: string | null;
};

type CyberIncident = {
  id: string;
  group_key: string;
  victim: string;
  victim_normalized: string;
  title: string;
  kind: "incident" | "vulnerability" | "threat_report" | "advisory";
  attack_type: string;
  country: string;
  sector: string;
  severity: "critical" | "high" | "medium" | "low";
  incident_date: string | null;
  reported_date: string;
  first_seen_at: string;
  last_seen_at: string;
  summary: string;
  confidence: number;
  source_count: number;
  triage_status: "new" | "reviewing" | "relevant" | "monitoring" | "used_in_content" | "drafted" | "dismissed" | "archived";
  notes: string | null;
  event_type: "NEW" | "UPDATE";
  first_public_disclosure: string | null;
  material_update_date: string | null;
  verified_attack_facts: string;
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
  outreach_sensitivity_reason: string;
  next_action: "DEFER UNTIL RECOVERY" | "INVESTIGATE" | "MONITOR" | "OUTREACH READY" | "DISMISS";
  is_material: boolean;
  is_saved?: boolean;
  team_saved?: boolean;
  save_visibility?: "team" | "private" | null;
  follow_up_at?: string | null;
  version?: number;
  saved_at?: string | null;
  deep_brief_status: "none" | "pending" | "ready" | "failed";
  deep_brief_updated_at: string | null;
  sources: IncidentSourceLink[];
};

type IncidentTelemetry = {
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
};

type RegistrySource = {
  id: string;
  name: string;
  source_type: "rss" | "json_api" | "rss_query" | "html_list";
  url: string;
  layer: number;
  tier: number;
  country_focus: string;
  lang: string;
  is_active: boolean;
  requires_attribution: string | null;
  commercial_restricted: boolean;
  is_custom: boolean;
  last_ok_at: string | null;
  fail_count: number;
  consecutive_zero_runs: number;
  last_error: string | null;
};

type PipelineRun = {
  id: string;
  run_type: "collect" | "digest";
  started_at: string;
  completed_at: string | null;
  sources_checked: number;
  items_fetched: number;
  items_new_raw: number;
  items_deduped: number;
  items_passed_filter: number;
  incidents_new: number;
  incidents_merged: number;
  errors: Array<{ source?: string; stage?: string; error: string }>;
  status: "running" | "completed" | "failed";
};

type ActiveSubTab = "incidents" | "saved" | "vulns" | "reports" | "sources";

const SENSITIVITY_STYLE: Record<string, string> = {
  HIGH: "border-rose-200 bg-rose-50 text-rose-700",
  MODERATE: "border-amber-200 bg-amber-50 text-amber-800",
  LOW: "border-emerald-200 bg-emerald-50 text-emerald-700",
};

const ACTION_STYLE: Record<string, string> = {
  "DEFER UNTIL RECOVERY": "border-rose-200 bg-rose-50 text-rose-800",
  INVESTIGATE: "border-sky-200 bg-sky-50 text-sky-800",
  MONITOR: "border-slate-200 bg-slate-100 text-slate-700",
  "OUTREACH READY": "border-emerald-200 bg-emerald-50 text-emerald-800",
  DISMISS: "border-slate-200 bg-slate-50 text-slate-400",
};

const COUNTRY_OPTIONS = [
  { id: "ALL", label: "All Regions" },
  { id: "IN", label: "India" },
  { id: "US", label: "United States" },
  { id: "GLOBAL", label: "Global" },
  { id: "JP", label: "Japan" },
  { id: "UK", label: "United Kingdom" },
  { id: "EU", label: "Europe" },
  { id: "AU", label: "Australia" },
];

async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { cache: "no-store", ...init });
  const text = await res.text();
  let parsed: any = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  if (!res.ok) {
    throw new Error(parsed?.error || parsed?.message || `HTTP ${res.status}`);
  }
  return parsed as T;
}

function formatShortDate(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function splitUrlList(raw?: string | null): string[] {
  if (!raw) return [];
  return raw
    .split(/[\s,|]+/)
    .map((u) => u.trim())
    .filter((u) => /^https?:\/\//i.test(u));
}

function hostnameLabel(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

const COUNTRY_NAME_BY_CODE: Record<string, string> = {
  US: "United States (US)",
  IN: "India (IN)",
  UK: "United Kingdom (UK)",
  NO: "Norway (NO)",
  EU: "Europe (EU)",
  AU: "Australia (AU)",
  CA: "Canada (CA)",
  DE: "Germany (DE)",
  FR: "France (FR)",
  JP: "Japan (JP)",
  SG: "Singapore (SG)",
  KR: "South Korea (KR)",
  NL: "Netherlands (NL)",
  IT: "Italy (IT)",
  ES: "Spain (ES)",
  BR: "Brazil (BR)",
  AE: "UAE (AE)",
  IL: "Israel (IL)",
  SI: "Slovenia (SI)",
  GLOBAL: "Global",
};

const PAGE_SIZE = 120;

function buildPageNumbers(current: number, total: number): Array<number | "ellipsis"> {
  if (total <= 7) {
    return Array.from({ length: total }, (_, idx) => idx + 1);
  }
  const pages = new Set<number>([1, total, current - 1, current, current + 1]);
  const sorted = Array.from(pages)
    .filter((p) => p >= 1 && p <= total)
    .sort((a, b) => a - b);
  const out: Array<number | "ellipsis"> = [];
  for (let i = 0; i < sorted.length; i++) {
    const p = sorted[i]!;
    const prev = sorted[i - 1];
    if (prev !== undefined && p - prev > 1) {
      out.push("ellipsis");
    }
    out.push(p);
  }
  return out;
}

function formatCountryDisplay(code?: string | null): string {
  const clean = (code || "").trim();
  if (!clean) return "Unknown";
  return COUNTRY_NAME_BY_CODE[clean.toUpperCase()] ?? clean;
}

export function CyberIncidentsClient() {
  const [subTab, setSubTab] = useState<ActiveSubTab>("incidents");
  const [savedScope, setSavedScope] = useState<"team" | "my">("team");
  const [saveVisibility, setSaveVisibility] = useState<"team" | "private">("team");
  const [saveFollowUpDays, setSaveFollowUpDays] = useState<string>("");

  // Filters
  const [timeMode, setTimeMode] = useState<"24h" | "all" | "custom">("all");
  const [fromDate, setFromDate] = useState<string>("");
  const [toDate, setToDate] = useState<string>("");
  const [sortOrder, setSortOrder] = useState<"newest" | "oldest" | "severity">("newest");
  const [country, setCountry] = useState<string>("ALL");
  const [eventFilter, setEventFilter] = useState<string>("ALL");
  const [nextActionFilter, setNextActionFilter] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState<string>("");

  // Data
  const [incidents, setIncidents] = useState<CyberIncident[]>([]);
  const [totalCount, setTotalCount] = useState<number>(0);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageJumpInput, setPageJumpInput] = useState<string>("1");
  const [showScrollTop, setShowScrollTop] = useState<boolean>(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const listScrollRef = useRef<HTMLDivElement | null>(null);
  const detailScrollRef = useRef<HTMLDivElement | null>(null);
  const prevFilterRef = useRef<string>("");
  const hasAutoSelectedRef = useRef<boolean>(false);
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

  // Action states
  const [loading, setLoading] = useState<boolean>(true);
  const [syncing24h, setSyncing24h] = useState<boolean>(false);
  const [refreshingFeed, setRefreshingFeed] = useState<boolean>(false);
  const [syncMeta, setSyncMeta] = useState<{
    lastAutoSyncAt: string | null;
    autoSchedule: string;
  }>({
    lastAutoSyncAt: null,
    autoSchedule: "Every 2h & Daily 08:00 IST (Last 24h window)",
  });
  const [backfilling, setBackfilling] = useState<boolean>(false);
  const [checkingProgress, setCheckingProgress] = useState<boolean>(false);
  const [lastStatusCheckAt, setLastStatusCheckAt] = useState<string | null>(null);
  const [backfillInfo, setBackfillInfo] = useState<{
    running: boolean;
    phase: string;
    newsProcessed?: number;
    newsNew?: number;
    newsMerged?: number;
    pendingStructured: number;
    pendingUnstructured: number;
    totalIncidents: number;
    estimatedMinutesRemaining: number;
    lastError: string | null;
    groqKeyCount?: number;
    newsCompletedCount?: number;
    newsTotalCount?: number;
  } | null>(null);
  const [exporting, setExporting] = useState<boolean>(false);
  const [enrichingId, setEnrichingId] = useState<string | null>(null);
  const [saving, setSaving] = useState<boolean>(false);
  const [bookmarkingId, setBookmarkingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "info" | "success" | "error"; text: string } | null>(null);

  // Brief editor state synced to selected incident
  const [editNextAction, setEditNextAction] = useState<CyberIncident["next_action"]>("INVESTIGATE");
  const [editSensitivity, setEditSensitivity] = useState<CyberIncident["outreach_sensitivity"]>("MODERATE");
  const [editNotes, setEditNotes] = useState<string>("");

  // Source management
  const [showAddSource, setShowAddSource] = useState<boolean>(false);
  const [newSrcName, setNewSrcName] = useState<string>("");
  const [newSrcType, setNewSrcType] = useState<RegistrySource["source_type"]>("rss");
  const [newSrcUrl, setNewSrcUrl] = useState<string>("");
  const [newSrcCountry, setNewSrcCountry] = useState<string>("IN");
  const [addingSource, setAddingSource] = useState<boolean>(false);
  const [testingSourceId, setTestingSourceId] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<{ id: string; ok: boolean; text: string } | null>(null);

  const kindParamForTab = useCallback((tab: ActiveSubTab): string => {
    if (tab === "incidents") return "incident";
    if (tab === "vulns") return "vulnerability,advisory";
    if (tab === "reports") return "threat_report";
    return "all";
  }, []);

  const buildFilterQs = useCallback(() => {
    const qs = new URLSearchParams({
      days: subTab === "saved" ? "all" : timeMode === "24h" ? "1" : "all",
      sort: sortOrder,
      kind: kindParamForTab(subTab),
      country,
      event: eventFilter,
      next_action: nextActionFilter,
      material: "all",
      q: searchQuery.trim(),
    });
    if (subTab !== "saved" && timeMode === "custom") {
      if (fromDate) qs.set("from", fromDate);
      if (toDate) qs.set("to", toDate);
    }
    if (subTab === "saved") {
      qs.set("saved", "true");
      qs.set("savedScope", savedScope);
    }
    return qs;
  }, [timeMode, fromDate, toDate, sortOrder, subTab, savedScope, kindParamForTab, country, eventFilter, nextActionFilter, searchQuery]);

  const selected = selectedId ? incidents.find((i) => i.id === selectedId) ?? null : null;

  useEffect(() => {
    if (selected) {
      setEditNextAction(selected.next_action || "INVESTIGATE");
      setEditSensitivity(selected.outreach_sensitivity || "MODERATE");
      setEditNotes(selected.notes ?? "");
    }
  }, [selected?.id, selected?.next_action, selected?.outreach_sensitivity, selected?.notes]);

  useEffect(() => {
    detailScrollRef.current?.scrollTo({ top: 0 });
  }, [selected?.id]);

  const loadIncidents = useCallback(async (pageToLoad = 1) => {
    const safeTargetPage = Math.max(1, Math.round(pageToLoad));
    setLoading(true);
    try {
      const qs = buildFilterQs();
      qs.set("limit", String(PAGE_SIZE));
      qs.set("offset", String((safeTargetPage - 1) * PAGE_SIZE));
      const data = await apiFetch<{ incidents: CyberIncident[]; totalCount?: number; telemetry: IncidentTelemetry }>(
        `/api/cyber-incidents?${qs.toString()}`,
      );
      if (data.incidents.length === 0 && safeTargetPage > 1) {
        setCurrentPage(1);
        setPageJumpInput("1");
        return;
      }
      setIncidents(data.incidents);
      setTotalCount(data.totalCount ?? data.incidents.length);
      setTelemetry(data.telemetry);
      setPageJumpInput(String(safeTargetPage));
      setSelectedId((prev) => {
        if (!hasAutoSelectedRef.current) {
          hasAutoSelectedRef.current = true;
          return data.incidents[0]?.id ?? null;
        }
        if (prev === null) return null;
        return data.incidents.some((i) => i.id === prev) ? prev : data.incidents[0]?.id ?? null;
      });
      listScrollRef.current?.scrollTo({ top: 0 });
      detailScrollRef.current?.scrollTo({ top: 0 });
      setShowScrollTop(false);
    } catch (err) {
      setNotice({ kind: "error", text: err instanceof Error ? err.message : "Could not load incidents." });
    } finally {
      setLoading(false);
    }
  }, [buildFilterQs]);

  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const pageStart = totalCount === 0 ? 0 : (safePage - 1) * PAGE_SIZE + 1;
  const pageEnd = totalCount === 0 ? 0 : Math.min(pageStart + incidents.length - 1, totalCount);
  const pageNumbers = buildPageNumbers(safePage, totalPages);

  const goToPage = useCallback(
    (nextPage: number) => {
      const clamped = Math.min(Math.max(1, Math.round(nextPage)), totalPages);
      setPageJumpInput(String(clamped));
      if (clamped !== currentPage) {
        setCurrentPage(clamped);
      } else {
        listScrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
      }
    },
    [currentPage, totalPages],
  );

  const scrollListToTop = () => {
    listScrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  };

  const refreshBackfillStatus = useCallback(async () => {
    try {
      const st = await apiFetch<{
        running: boolean;
        phase: string;
        newsProcessed?: number;
        newsNew?: number;
        newsMerged?: number;
        pendingStructured: number;
        pendingUnstructured: number;
        totalIncidents: number;
        estimatedMinutesRemaining: number;
        lastError: string | null;
        groqKeyCount?: number;
        newsCompletedCount?: number;
        newsTotalCount?: number;
      }>("/api/cyber-incidents/backfill-180d/status");
      setBackfillInfo(st);
      setBackfilling(st.running);
      setLastStatusCheckAt(new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }));
      return st;
    } catch {
      return null;
    }
  }, []);

  const handleCheckProgress = async () => {
    setCheckingProgress(true);
    try {
      const [st] = await Promise.all([refreshBackfillStatus(), loadIncidents()]);
      if (st) {
        const done = st.newsCompletedCount ?? 0;
        const total = st.newsTotalCount ?? 0;
        const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
        const runDelta =
          (st.newsNew ?? 0) > 0 || (st.newsMerged ?? 0) > 0
            ? ` · +${st.newsNew ?? 0} new, +${st.newsMerged ?? 0} merged this run`
            : "";
        setNotice({
          kind: "info",
          text:
            st.pendingUnstructured > 0
              ? `Archive synced: ${st.totalIncidents} total incidents · ${done}/${total} news done (${pct}%)${runDelta} · ${st.pendingUnstructured} remaining (~${st.estimatedMinutesRemaining}m left)`
              : `Archive synced: ${st.totalIncidents} total incidents — 180-day backfill is 100% up to date.`,
        });
      }
    } finally {
      setCheckingProgress(false);
    }
  };

  const loadSourcesAndRuns = useCallback(async () => {
    try {
      const [srcData, runData] = await Promise.all([
        apiFetch<{ sources: RegistrySource[] }>("/api/cyber-incidents/sources"),
        apiFetch<{ runs: PipelineRun[] }>("/api/cyber-incidents/runs"),
      ]);
      setSources(srcData.sources);
      setRuns(runData.runs);
    } catch {}
  }, []);

  useEffect(() => {
    const filterSig = buildFilterQs().toString();
    if (prevFilterRef.current !== filterSig) {
      prevFilterRef.current = filterSig;
      if (currentPage !== 1) {
        setCurrentPage(1);
        setPageJumpInput("1");
        return;
      }
    }
    void loadIncidents(currentPage);
  }, [buildFilterQs, currentPage, loadIncidents]);

  useEffect(() => {
    if (subTab === "sources") {
      void loadSourcesAndRuns();
    }
  }, [subTab, loadSourcesAndRuns]);

  const syncPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const stopSyncPolling = useCallback(() => {
    if (syncPollRef.current) {
      clearInterval(syncPollRef.current);
      syncPollRef.current = null;
    }
  }, []);

  const backfillPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const stopBackfillPolling = useCallback(() => {
    if (backfillPollRef.current) {
      clearInterval(backfillPollRef.current);
      backfillPollRef.current = null;
    }
  }, []);

  const startBackfillPolling = useCallback(() => {
    stopBackfillPolling();
    backfillPollRef.current = setInterval(async () => {
      const st = await refreshBackfillStatus();
      if (!st) {
        stopBackfillPolling();
        return;
      }
      if (!st.running) {
        stopBackfillPolling();
        setBackfilling(false);
        if (st.lastError) {
          setNotice({ kind: "error", text: `180-day backfill error: ${st.lastError}` });
        } else {
          setNotice({
            kind: "success",
            text:
              st.pendingUnstructured > 0
                ? `Structured 180-day sources synced (${st.totalIncidents} total incidents). ${st.pendingUnstructured} news reports queued for background AI classification.`
                : `180-day backfill completed (${st.totalIncidents} total incidents).`,
          });
          await loadIncidents(currentPage);
        }
      }
    }, 4000);
  }, [loadIncidents, refreshBackfillStatus, stopBackfillPolling]);

  const refreshSyncStatus = useCallback(async () => {
    try {
      const st = await apiFetch<{
        running: boolean;
        lastAutoSyncAt?: string | null;
        autoSchedule?: string;
      }>("/api/cyber-incidents/sync/status");
      setSyncMeta({
        lastAutoSyncAt: st.lastAutoSyncAt ?? null,
        autoSchedule: st.autoSchedule ?? "Every 2h & Daily 08:00 IST (Last 24h window)",
      });
      if (st.running) setSyncing24h(true);
      return st;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => {
    void refreshSyncStatus();
  }, [refreshSyncStatus]);

  useEffect(() => {
    void refreshBackfillStatus().then((st) => {
      if (st?.running) {
        startBackfillPolling();
      }
    });
  }, [refreshBackfillStatus, startBackfillPolling]);

  // Keep banner synchronized with external scheduler/backfill progress even when this tab didn't start the run
  useEffect(() => {
    if (!backfillInfo || backfilling) return;
    if (backfillInfo.pendingStructured === 0 && backfillInfo.pendingUnstructured === 0) return;
    const intervalMs = backfillInfo.pendingStructured > 0 ? 10_000 : 30_000;
    const timer = setInterval(() => {
      void refreshBackfillStatus().then((st) => {
        if (st?.running) {
          startBackfillPolling();
        }
      });
    }, intervalMs);
    return () => clearInterval(timer);
  }, [
    backfilling,
    backfillInfo?.pendingStructured,
    backfillInfo?.pendingUnstructured,
    refreshBackfillStatus,
    startBackfillPolling,
  ]);

  useEffect(() => {
    return () => {
      stopSyncPolling();
      stopBackfillPolling();
    };
  }, [stopSyncPolling, stopBackfillPolling]);

  const handleRefreshFeed = async () => {
    setRefreshingFeed(true);
    try {
      await Promise.all([loadIncidents(currentPage), refreshSyncStatus()]);
      setNotice({ kind: "success", text: "Feed refreshed with latest reports." });
    } finally {
      setRefreshingFeed(false);
    }
  };

  const handleSyncLast24h = async () => {
    setSyncing24h(true);
    setFromDate("");
    setToDate("");
    setTimeMode("24h");
    setNotice({ kind: "info", text: "Scraping last 24h disclosures & clustering new reports..." });
    try {
      await apiFetch("/api/cyber-incidents/sync-24h", { method: "POST" });
      stopSyncPolling();
      syncPollRef.current = setInterval(async () => {
        try {
          const st = await apiFetch<{
            running: boolean;
            lastError: string | null;
            lastAutoSyncAt?: string | null;
            autoSchedule?: string;
            lastSummary: { incidentsNew: number; incidentsMerged: number; itemsFetched: number } | null;
          }>("/api/cyber-incidents/sync/status");
          setSyncMeta({
            lastAutoSyncAt: st.lastAutoSyncAt ?? null,
            autoSchedule: st.autoSchedule ?? "Every 2h & Daily 08:00 IST (Last 24h window)",
          });
          if (!st.running) {
            stopSyncPolling();
            setSyncing24h(false);
            if (st.lastError) {
              setNotice({ kind: "error", text: st.lastError });
            } else {
              const s = st.lastSummary;
              setNotice({
                kind: "success",
                text: s
                  ? `Last 24h sync done: ${s.itemsFetched} items scanned, ${s.incidentsNew} new, ${s.incidentsMerged} updates.`
                  : "Last 24h sync completed.",
              });
              await loadIncidents(currentPage);
            }
          }
        } catch {
          stopSyncPolling();
          setSyncing24h(false);
        }
      }, 3000);
    } catch (err) {
      setSyncing24h(false);
      setNotice({ kind: "error", text: err instanceof Error ? err.message : "24h sync failed." });
    }
  };

  const handleEnrichBrief = async (inc: CyberIncident) => {
    setEnrichingId(inc.id);
    try {
      const res = await apiFetch<{ incident: CyberIncident }>(`/api/cyber-incidents/${inc.id}/deep-brief`, {
        method: "POST",
      });
      setIncidents((prev) => prev.map((it) => (it.id === inc.id ? res.incident : it)));
      setSelectedId(inc.id);
      setNotice({ kind: "success", text: `Updated full intelligence brief for ${res.incident.victim}.` });
    } catch (err) {
      setNotice({ kind: "error", text: err instanceof Error ? err.message : "Could not analyze source." });
    } finally {
      setEnrichingId(null);
    }
  };

  const handleSaveDecision = async () => {
    if (!selected) return;
    setSaving(true);
    try {
      const res = await apiFetch<{ incident: CyberIncident }>(`/api/cyber-incidents/${selected.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          next_action: editNextAction,
          outreach_sensitivity: editSensitivity,
          notes: editNotes,
          triage_status: editNextAction === "DISMISS" ? "dismissed" : "reviewing",
          ...(selected.version ? { expected_version: selected.version } : {}),
        }),
      });
      if (res.incident.next_action === "DISMISS") {
        setIncidents((prev) => {
          const next = prev.filter((it) => it.id !== selected.id);
          setSelectedId(next[0]?.id ?? null);
          return next;
        });
        setTotalCount((n) => Math.max(0, n - 1));
        setNotice({ kind: "success", text: `Removed "${selected.victim}" from feed.` });
      } else {
        setIncidents((prev) => prev.map((it) => (it.id === selected.id ? { ...it, ...res.incident } : it)));
        setNotice({ kind: "success", text: `Saved status for ${selected.victim}.` });
      }
    } catch (err) {
      setNotice({ kind: "error", text: err instanceof Error ? err.message : "Save failed." });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleSaveIncident = async (inc: CyberIncident) => {
    const nextSaved = !inc.is_saved;
    setBookmarkingId(inc.id);
    try {
      const followUpAt =
        saveFollowUpDays && Number.isFinite(Number(saveFollowUpDays))
          ? new Date(Date.now() + Number(saveFollowUpDays) * 86_400_000).toISOString()
          : null;
      await apiFetch(`/api/cyber-incidents/${inc.id}/save`, {
        method: nextSaved ? "POST" : "DELETE",
        ...(nextSaved
          ? {
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                visibility: saveVisibility,
                ...(followUpAt ? { followUpAt } : {}),
              }),
            }
          : {}),
      });
      setTelemetry((prev) => ({
        ...prev,
        savedCount: Math.max(0, prev.savedCount + (nextSaved ? 1 : -1)),
      }));
      if (subTab === "saved" && !nextSaved) {
        setIncidents((prev) => {
          const filtered = prev.filter((it) => it.id !== inc.id);
          if (selectedId === inc.id) {
            setSelectedId(filtered[0]?.id ?? null);
          }
          return filtered;
        });
        setTotalCount((n) => Math.max(0, n - 1));
      } else {
        setIncidents((prev) =>
          prev.map((it) => (it.id === inc.id ? { ...it, is_saved: nextSaved } : it)),
        );
      }
      setNotice({
        kind: "success",
        text: nextSaved ? `Saved "${inc.victim}" to Saved Incidents.` : `Removed "${inc.victim}" from Saved.`,
      });
    } catch (err) {
      setNotice({ kind: "error", text: err instanceof Error ? err.message : "Could not save incident." });
    } finally {
      setBookmarkingId(null);
    }
  };

  const handleExportCsv = async () => {
    setExporting(true);
    try {
      const qs = buildFilterQs();
      if (subTab === "sources") {
        qs.set("view", "sources");
      } else {
        qs.set("limit", "10000");
      }
      const res = await fetch(`/api/cyber-incidents/export.csv?${qs.toString()}`, {
        cache: "no-store",
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        let msg = `Export failed (HTTP ${res.status})`;
        try {
          const parsed = errText ? JSON.parse(errText) : null;
          if (parsed?.error || parsed?.message) msg = parsed.error || parsed.message;
        } catch {}
        throw new Error(msg);
      }
      const blob = await res.blob();
      if (!blob.size) {
        throw new Error("Export returned an empty CSV file.");
      }
      const disp = res.headers.get("content-disposition") || "";
      const fileMatch = /filename="?([^";]+)"?/i.exec(disp);
      const filename = fileMatch?.[1] || `meshdefend-cyber-incidents-${new Date().toISOString().slice(0, 10)}.csv`;
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      setNotice({ kind: "success", text: `Exported ${filename}` });
    } catch (err) {
      setNotice({ kind: "error", text: err instanceof Error ? err.message : "Could not export CSV." });
    } finally {
      setExporting(false);
    }
  };

  const handleToggleSource = async (src: RegistrySource) => {
    try {
      const res = await apiFetch<{ source: RegistrySource }>(`/api/cyber-incidents/sources/${src.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ is_active: !src.is_active }),
      });
      setSources((prev) => prev.map((s) => (s.id === src.id ? res.source : s)));
    } catch (err) {
      setNotice({ kind: "error", text: err instanceof Error ? err.message : "Could not update source." });
    }
  };

  const handleTestSource = async (src: RegistrySource) => {
    setTestingSourceId(src.id);
    setTestResult(null);
    try {
      const res = await apiFetch<{ ok: boolean; itemCount: number; sampleTitles: string[]; error?: string }>(
        `/api/cyber-incidents/sources/${src.id}/test`,
        { method: "POST" },
      );
      setTestResult({
        id: src.id,
        ok: res.ok,
        text: res.ok ? `${res.itemCount} items — "${res.sampleTitles[0] || "OK"}"` : res.error || "Failed",
      });
    } catch (err) {
      setTestResult({ id: src.id, ok: false, text: err instanceof Error ? err.message : "Test failed" });
    } finally {
      setTestingSourceId(null);
    }
  };

  const handleAddSource = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddingSource(true);
    try {
      const res = await apiFetch<{ source: RegistrySource }>("/api/cyber-incidents/sources", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newSrcName.trim(),
          source_type: newSrcType,
          url: newSrcUrl.trim(),
          country_focus: newSrcCountry.trim() || "GLOBAL",
          tier: 2,
        }),
      });
      setSources((prev) => [res.source, ...prev]);
      setNewSrcName("");
      setNewSrcUrl("");
      setShowAddSource(false);
    } catch (err) {
      setNotice({ kind: "error", text: err instanceof Error ? err.message : "Could not add source." });
    } finally {
      setAddingSource(false);
    }
  };

  const handleDeleteSource = async (src: RegistrySource) => {
    try {
      await apiFetch(`/api/cyber-incidents/sources/${src.id}`, { method: "DELETE" });
      setSources((prev) => prev.filter((s) => s.id !== src.id));
    } catch {}
  };

  return (
    <div className="min-h-screen bg-slate-50 px-5 py-4 sm:px-8">
      <div className="mx-auto max-w-[1440px] space-y-4">
        {/* Clean Executive Header */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900">Cyber Incidents</h1>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500">
              <span>Verified breach disclosures, operational disruption tracking, and outreach guidance.</span>
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200/80 bg-emerald-50/70 px-2 py-0.5 text-[11px] font-medium text-emerald-800">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                Auto 24h Sync: {syncMeta.autoSchedule}
                {syncMeta.lastAutoSyncAt
                  ? ` · Last sync ${new Date(syncMeta.lastAutoSyncAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
                  : ""}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={handleRefreshFeed}
              disabled={refreshingFeed}
              className="gap-1.5 bg-white text-xs"
              title="Reload latest reports from the database"
            >
              {refreshingFeed ? <LoaderCircle size={14} className="animate-spin" /> : <RefreshCw size={14} />}
              Refresh Feed
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={handleExportCsv}
              disabled={exporting}
              className="gap-1.5 bg-white text-xs"
            >
              {exporting ? <LoaderCircle size={14} className="animate-spin" /> : <Download size={14} />}
              Export CSV
            </Button>
            <Button
              size="sm"
              onClick={handleSyncLast24h}
              disabled={syncing24h}
              className="gap-1.5 bg-slate-900 text-xs text-white hover:bg-slate-800"
              title="Scrape and classify the last 24 hours of disclosures across all active sources"
            >
              {syncing24h ? <LoaderCircle size={14} className="animate-spin" /> : <Clock size={14} />}
              Last 24h Sync
            </Button>
          </div>
        </div>

        {backfillInfo &&
          (backfilling || backfillInfo.pendingStructured > 0 || backfillInfo.pendingUnstructured > 0) && (() => {
            const done = backfillInfo.newsCompletedCount ?? 0;
            const total = backfillInfo.newsTotalCount ?? 0;
            const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
            return (
              <div className="space-y-1.5 rounded-lg border border-indigo-200/80 bg-indigo-50/70 px-3.5 py-2 text-xs text-indigo-950">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {backfilling ? (
                      <LoaderCircle size={14} className="shrink-0 animate-spin text-indigo-600" />
                    ) : (
                      <History size={14} className="shrink-0 text-indigo-600" />
                    )}
                    <span>
                      <span className="font-medium">180d Archive:</span>{" "}
                      {backfilling
                        ? `Running (${backfillInfo.phase || "collecting"})`
                        : "Structured sources up to date; background queue active"}{" "}
                      · <span className="font-medium">{backfillInfo.totalIncidents}</span> total incidents
                      {backfillInfo.pendingStructured > 0
                        ? ` · ${backfillInfo.pendingStructured} structured pending`
                        : ""}
                      {backfillInfo.pendingUnstructured > 0
                        ? ` · ${backfillInfo.pendingUnstructured} news queued (~${backfillInfo.estimatedMinutesRemaining}m${(backfillInfo.groqKeyCount ?? 1) >= 2 ? ` across ${backfillInfo.groqKeyCount} Groq keys` : " at Groq rate limit"})`
                        : ""}
                      {(backfillInfo.newsNew ?? 0) > 0 || (backfillInfo.newsMerged ?? 0) > 0
                        ? ` · +${backfillInfo.newsNew ?? 0} new / +${backfillInfo.newsMerged ?? 0} merged this run`
                        : ""}
                    </span>
                  </div>
                  <div className="flex items-center gap-2.5">
                    {total > 0 && (
                      <span className="text-[11px] text-indigo-700/90">
                        {done}/{total} news ({pct}%)
                        {lastStatusCheckAt ? ` · ${lastStatusCheckAt}` : ""}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleCheckProgress()}
                      disabled={checkingProgress}
                      className="inline-flex items-center gap-1 font-medium text-indigo-700 underline-offset-2 hover:underline disabled:opacity-60"
                    >
                      {checkingProgress && <LoaderCircle size={12} className="animate-spin" />}
                      {checkingProgress ? "Checking..." : "Check progress"}
                    </button>
                  </div>
                </div>
                {total > 0 && (
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-indigo-200/70">
                    <div
                      className="h-full rounded-full bg-indigo-600 transition-all duration-500"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                )}
              </div>
            );
          })()}

        {notice && (
          <div
            className={`flex items-center justify-between rounded-lg border px-3.5 py-2 text-xs ${
              notice.kind === "error"
                ? "border-rose-200 bg-rose-50 text-rose-800"
                : notice.kind === "success"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                  : "border-slate-200 bg-white text-slate-700"
            }`}
          >
            <span>{notice.text}</span>
            <button onClick={() => setNotice(null)} className="opacity-60 hover:opacity-100">
              <X size={14} />
            </button>
          </div>
        )}

        {/* Calm Metrics Row */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-lg border border-slate-200/80 bg-white px-4 py-3">
            <div className="text-xs text-slate-500">Last 24 Hours</div>
            <div className="mt-1 text-xl font-semibold text-slate-900">{telemetry.total24h}</div>
          </div>
          <div className="rounded-lg border border-slate-200/80 bg-white px-4 py-3">
            <div className="text-xs text-slate-500">
              {timeMode === "24h"
                ? "Critical / High (24h)"
                : timeMode === "custom" && (fromDate || toDate)
                  ? `Range (${fromDate || "..."} → ${toDate || "Today"})`
                  : "All Time Total"}
            </div>
            <div className="mt-1 text-xl font-semibold text-slate-900">
              {timeMode === "24h" ? telemetry.criticalHigh : telemetry.totalWindow}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200/80 bg-white px-4 py-3">
            <div className="text-xs text-slate-500">India</div>
            <div className="mt-1 text-xl font-semibold text-slate-900">{telemetry.indiaCount}</div>
          </div>
          <div className="rounded-lg border border-slate-200/80 bg-white px-4 py-3">
            <div className="text-xs text-slate-500">United States</div>
            <div className="mt-1 text-xl font-semibold text-slate-900">{telemetry.usaCount}</div>
          </div>
        </div>

        {/* Navigation Sub-tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200">
          <div className="flex items-center gap-6">
            {(
              [
                { id: "incidents", label: "Incidents" },
                { id: "saved", label: `Saved (${telemetry.savedCount})` },
                { id: "vulns", label: "Vulnerabilities & Advisories" },
                { id: "reports", label: "Threat Reports" },
                { id: "sources", label: `Sources (${telemetry.sourcesHealthy}/${telemetry.sourcesActive})` },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                onClick={() => setSubTab(t.id)}
                className={`border-b-2 pb-2.5 text-xs font-medium transition-colors ${
                  subTab === t.id
                    ? "border-slate-900 text-slate-900"
                    : "border-transparent text-slate-500 hover:text-slate-800"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {subTab === "saved" && (
            <div className="mb-1.5 inline-flex rounded-lg border border-slate-200 bg-slate-100/80 p-0.5 text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => setSavedScope("team")}
                className={`cursor-pointer rounded-md px-2.5 py-1 transition ${
                  savedScope === "team" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-500 hover:text-slate-800"
                }`}
              >
                Team Saved
              </button>
              <button
                type="button"
                onClick={() => setSavedScope("my")}
                className={`cursor-pointer rounded-md px-2.5 py-1 transition ${
                  savedScope === "my" ? "bg-white text-slate-900 shadow-2xs" : "text-slate-500 hover:text-slate-800"
                }`}
              >
                My Saved
              </button>
            </div>
          )}
        </div>

        {/* Main Workspace */}
        {subTab !== "sources" ? (
          <>
            {/* Single Clean Filter Row */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center rounded-lg border border-slate-200 bg-white p-0.5">
                {[
                  { id: "24h" as const, label: "24h" },
                  { id: "all" as const, label: "All" },
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setFromDate("");
                      setToDate("");
                      setTimeMode(opt.id);
                    }}
                    disabled={subTab === "saved"}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                      subTab === "saved"
                        ? "cursor-not-allowed text-slate-300"
                        : timeMode === opt.id
                          ? "bg-slate-900 text-white"
                          : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <div
                className={`flex h-8 items-center gap-1.5 rounded-lg border bg-white px-2.5 text-xs ${
                  subTab === "saved"
                    ? "cursor-not-allowed border-slate-200 text-slate-300"
                    : timeMode === "custom"
                      ? "border-slate-900 text-slate-800 ring-1 ring-slate-900/10"
                      : "border-slate-200 text-slate-700"
                }`}
              >
                <Calendar size={13} className="shrink-0 text-slate-400" />
                <input
                  type="date"
                  aria-label="From date"
                  value={fromDate}
                  max={toDate || undefined}
                  disabled={subTab === "saved"}
                  onChange={(e) => {
                    const v = e.target.value;
                    setFromDate(v);
                    setTimeMode(v || toDate ? "custom" : "all");
                  }}
                  className="w-[118px] bg-transparent text-xs text-slate-700 focus:outline-none disabled:cursor-not-allowed disabled:text-slate-300"
                />
                <span className="text-slate-400">to</span>
                <input
                  type="date"
                  aria-label="To date"
                  value={toDate}
                  min={fromDate || undefined}
                  disabled={subTab === "saved"}
                  onChange={(e) => {
                    const v = e.target.value;
                    setToDate(v);
                    setTimeMode(fromDate || v ? "custom" : "all");
                  }}
                  className="w-[118px] bg-transparent text-xs text-slate-700 focus:outline-none disabled:cursor-not-allowed disabled:text-slate-300"
                />
                {(fromDate || toDate) && subTab !== "saved" && (
                  <button
                    type="button"
                    aria-label="Clear custom date range"
                    onClick={() => {
                      setFromDate("");
                      setToDate("");
                      setTimeMode("all");
                    }}
                    className="ml-0.5 text-slate-400 hover:text-slate-700"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>

              <select
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value as "newest" | "oldest" | "severity")}
                aria-label="Sort by date"
                className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700"
              >
                <option value="newest">Date: Newest First</option>
                <option value="oldest">Date: Oldest First</option>
                <option value="severity">Priority: Severity High-Low</option>
              </select>

              <select
                value={eventFilter}
                onChange={(e) => setEventFilter(e.target.value)}
                aria-label="Filter by event"
                className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700"
              >
                <option value="ALL">All Events</option>
                <option value="NEW">NEW</option>
                <option value="UPDATE">UPDATE</option>
              </select>

              <select
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                aria-label="Filter by region"
                className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700"
              >
                {COUNTRY_OPTIONS.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>

              <select
                value={nextActionFilter}
                onChange={(e) => setNextActionFilter(e.target.value)}
                aria-label="Filter by next action"
                className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700"
              >
                <option value="ALL">All Next Actions</option>
                <option value="DEFER UNTIL RECOVERY">DEFER UNTIL RECOVERY</option>
                <option value="INVESTIGATE">INVESTIGATE</option>
                <option value="MONITOR">MONITOR</option>
                <option value="OUTREACH READY">OUTREACH READY</option>
              </select>

              <div className="relative min-w-[200px] flex-1">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search organization, sector, or summary..."
                  className="h-8 w-full rounded-lg border border-slate-200 bg-white pl-8 pr-3 text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-slate-900"
                />
              </div>

              {(timeMode !== "all" ||
                fromDate ||
                toDate ||
                sortOrder !== "newest" ||
                country !== "ALL" ||
                eventFilter !== "ALL" ||
                nextActionFilter !== "ALL" ||
                searchQuery) && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setTimeMode("all");
                    setFromDate("");
                    setToDate("");
                    setSortOrder("newest");
                    setCountry("ALL");
                    setEventFilter("ALL");
                    setNextActionFilter("ALL");
                    setSearchQuery("");
                  }}
                  className="h-8 px-2.5 text-xs text-slate-500 hover:text-slate-900"
                >
                  Reset
                </Button>
              )}
            </div>

            {loading ? (
              <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white py-20 text-xs text-slate-500">
                <LoaderCircle size={16} className="animate-spin" /> Loading incidents...
              </div>
            ) : incidents.length === 0 ? (
              <div className="rounded-xl border border-slate-200 bg-white py-16 text-center">
                <ShieldAlert size={26} className="mx-auto text-slate-300" />
                <p className="mt-2 text-sm font-medium text-slate-700">No matching reports found</p>
                <p className="mt-1 text-xs text-slate-500">
                  Adjust the time window or click Last 24h Sync to pull recent disclosures.
                </p>
              </div>
            ) : (
              /* Master-Detail Independent Dual-Scroll Intelligence Workspace */
              <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-12">
                {/* Left Column: Framed 120-per-Page Scrollable List with Pinned Pagination */}
                <div
                  className={`flex flex-col rounded-xl border border-slate-200/90 bg-slate-50/50 shadow-xs lg:h-[calc(100vh-11.5rem)] lg:min-h-[480px] lg:max-h-[840px] ${
                    selected ? "lg:col-span-5" : "lg:col-span-12"
                  }`}
                >
                  {/* Top Range & Quick Page Header */}
                  <div className="flex shrink-0 items-center justify-between gap-2 rounded-t-xl border-b border-slate-200/80 bg-white px-3 py-2 text-xs text-slate-600">
                    <div className="min-w-0 truncate">
                      <span className="font-semibold text-slate-900">
                        {pageStart.toLocaleString()}–{pageEnd.toLocaleString()}
                      </span>{" "}
                      of <span className="font-semibold text-slate-900">{totalCount.toLocaleString()}</span>
                      <span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                        {PAGE_SIZE}/pg
                      </span>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() => goToPage(safePage - 1)}
                        disabled={safePage <= 1}
                        aria-label="Previous page"
                        title="Previous page"
                        className="grid size-6.5 place-items-center rounded-md border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <ChevronLeft size={13} />
                      </button>
                      <span className="min-w-[4.5rem] text-center text-[11px] font-medium text-slate-700">
                        Page {safePage} / {totalPages}
                      </span>
                      <button
                        type="button"
                        onClick={() => goToPage(safePage + 1)}
                        disabled={safePage >= totalPages}
                        aria-label="Next page"
                        title="Next page"
                        className="grid size-6.5 place-items-center rounded-md border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <ChevronRight size={13} />
                      </button>
                    </div>
                  </div>

                  {/* Scrollable Feed Items */}
                  <div className="relative min-h-0 lg:flex-1">
                    <div
                      ref={listScrollRef}
                      onScroll={(e) => setShowScrollTop(e.currentTarget.scrollTop > 200)}
                      className={`feed-scrollbar h-full p-2.5 lg:overflow-y-auto lg:overscroll-contain ${
                        selected ? "space-y-2" : "grid grid-cols-1 content-start gap-2.5 md:grid-cols-2"
                      }`}
                    >
                      {incidents.map((inc) => {
                        const isSelected = selected?.id === inc.id;
                        return (
                          <div key={inc.id} className={selected ? "relative" : "relative h-full"}>
                            <button
                              type="button"
                              onClick={() => setSelectedId(inc.id)}
                              className={`w-full rounded-xl border p-3.5 text-left transition-all ${
                                !selected ? "flex h-full flex-col justify-between" : ""
                              } ${
                                isSelected
                                  ? "border-slate-900 bg-white shadow-sm ring-1 ring-slate-900/10"
                                  : "border-slate-200/80 bg-white hover:border-slate-300"
                              }`}
                            >
                              <div className="w-full">
                                <div className="flex items-start justify-between gap-2 pr-8">
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-2">
                                      <span className="truncate text-sm font-semibold text-slate-900">{inc.victim}</span>
                                      {inc.event_type === "UPDATE" && (
                                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                          UPDATE
                                        </span>
                                      )}
                                    </div>
                                    <div className="mt-0.5 text-xs text-slate-500">
                                      {inc.country} · {inc.sector} · {inc.reported_date}
                                    </div>
                                  </div>
                                  <span className="shrink-0 text-[11px] text-slate-400">
                                    {inc.source_count} {inc.source_count === 1 ? "source" : "sources"}
                                  </span>
                                </div>

                                <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-slate-600">
                                  {inc.verified_attack_facts || inc.summary}
                                </p>
                              </div>

                              <div className="mt-2.5 flex w-full flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-1.5">
                                  <span
                                    className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                                      ACTION_STYLE[inc.next_action] ?? ACTION_STYLE.INVESTIGATE
                                    }`}
                                  >
                                    {inc.next_action}
                                  </span>
                                  <span
                                    className={`rounded border px-1.5 py-0.5 text-[10px] ${
                                      SENSITIVITY_STYLE[inc.outreach_sensitivity] ?? SENSITIVITY_STYLE.MODERATE
                                    }`}
                                  >
                                    {inc.outreach_sensitivity} Sensitivity
                                  </span>
                                </div>
                                {inc.deep_brief_status === "ready" && (
                                  <span className="text-[10px] font-medium text-emerald-700">Full Brief Ready</span>
                                )}
                              </div>
                            </button>

                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleToggleSaveIncident(inc);
                              }}
                              disabled={bookmarkingId === inc.id}
                              aria-label={inc.is_saved ? `Unsave ${inc.victim}` : `Save ${inc.victim}`}
                              title={inc.is_saved ? "Remove from Saved" : "Save incident"}
                              className={`absolute right-3 top-3 rounded-md p-1.5 transition-colors ${
                                inc.is_saved
                                  ? "bg-amber-50 text-amber-600 hover:bg-amber-100"
                                  : "text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                              }`}
                            >
                              <Bookmark size={14} fill={inc.is_saved ? "currentColor" : "none"} />
                            </button>
                          </div>
                        );
                      })}
                    </div>

                    {showScrollTop && (
                      <button
                        type="button"
                        onClick={scrollListToTop}
                        aria-label="Scroll list to top"
                        title="Back to top of page"
                        className="absolute bottom-3 right-4 z-10 inline-flex items-center gap-1 rounded-full border border-slate-300 bg-white/95 px-2.5 py-1 text-[11px] font-medium text-slate-700 shadow-sm backdrop-blur-xs transition-all hover:bg-slate-900 hover:text-white"
                      >
                        <ArrowUp size={12} />
                        Top
                      </button>
                    )}
                  </div>

                  {/* Pinned Bottom Pagination Controls (120 per page) */}
                  {totalCount > 0 && (
                    <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-b-xl border-t border-slate-200/80 bg-white px-2.5 py-2 text-xs">
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => goToPage(1)}
                          disabled={safePage <= 1}
                          aria-label="First page"
                          title="First page"
                          className="grid size-6.5 place-items-center rounded-md border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <ChevronsLeft size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={() => goToPage(safePage - 1)}
                          disabled={safePage <= 1}
                          aria-label="Previous page"
                          className="grid size-6.5 place-items-center rounded-md border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <ChevronLeft size={13} />
                        </button>

                        {pageNumbers.map((item, idx) =>
                          item === "ellipsis" ? (
                            <span key={`el-${idx}`} className="px-1 text-[11px] text-slate-400">
                              …
                            </span>
                          ) : (
                            <button
                              key={item}
                              type="button"
                              onClick={() => goToPage(item)}
                              aria-current={item === safePage ? "page" : undefined}
                              className={`grid h-6.5 min-w-6.5 place-items-center rounded-md px-1.5 text-[11px] font-medium transition-colors ${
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
                          className="grid size-6.5 place-items-center rounded-md border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <ChevronRight size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={() => goToPage(totalPages)}
                          disabled={safePage >= totalPages}
                          aria-label="Last page"
                          title="Last page"
                          className="grid size-6.5 place-items-center rounded-md border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <ChevronsRight size={13} />
                        </button>
                      </div>

                      {totalPages > 1 && (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            const n = Number.parseInt(pageJumpInput, 10);
                            if (Number.isFinite(n)) goToPage(n);
                          }}
                          className="flex items-center gap-1"
                        >
                          <label htmlFor="incident-page-jump" className="text-[11px] text-slate-500">
                            Go
                          </label>
                          <input
                            id="incident-page-jump"
                            type="number"
                            min={1}
                            max={totalPages}
                            value={pageJumpInput}
                            onChange={(e) => setPageJumpInput(e.target.value)}
                            className="h-6.5 w-12 rounded-md border border-slate-200 bg-slate-50 px-1.5 text-center text-[11px] text-slate-800 focus:border-slate-900 focus:bg-white focus:outline-none"
                          />
                          <Button type="submit" variant="outline" size="sm" className="h-6.5 px-2 text-[11px]">
                            Go
                          </Button>
                        </form>
                      )}
                    </div>
                  )}
                </div>

                {/* Right Column: Independent Scrollable Full Intelligence Brief */}
                {selected && (
                  <div
                    ref={detailScrollRef}
                    className="feed-scrollbar rounded-xl border border-slate-200 bg-white shadow-xs lg:col-span-7 lg:h-[calc(100vh-11.5rem)] lg:min-h-[480px] lg:max-h-[840px] lg:overflow-y-auto lg:overscroll-contain"
                  >
                    {/* Report Header */}
                    <div className="border-b border-slate-100 p-5">
                      <div className="flex items-start justify-between gap-4">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`rounded px-2 py-0.5 text-[10px] font-semibold uppercase ${
                                selected.event_type === "UPDATE"
                                  ? "bg-amber-100 text-amber-800"
                                  : "bg-emerald-100 text-emerald-800"
                              }`}
                            >
                              {selected.event_type || "NEW"}
                            </span>
                            {" "}
                            <span className="text-xs font-medium text-slate-500">
                              {formatCountryDisplay(selected.country)} · {selected.sector}
                            </span>
                            <span className="text-xs text-slate-400">·</span>
                            <span className="text-xs capitalize text-slate-500">
                              {selected.attack_type.replace("_", " ")}
                            </span>
                            {selected.deep_brief_status === "ready" && (
                              <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">
                                Deep Brief Ready
                              </span>
                            )}
                          </div>
                          <h2 className="text-lg font-semibold text-slate-900">{selected.victim}</h2>
                          <p className="text-xs text-slate-600">{selected.title}</p>
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleToggleSaveIncident(selected)}
                            disabled={bookmarkingId === selected.id}
                            className={`gap-1.5 text-xs ${
                              selected.is_saved
                                ? "border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100"
                                : ""
                            }`}
                          >
                            <Bookmark size={13} fill={selected.is_saved ? "currentColor" : "none"} />
                            {selected.is_saved ? "Saved" : "Save"}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => handleEnrichBrief(selected)}
                            disabled={enrichingId === selected.id}
                            className="gap-1.5 text-xs"
                          >
                            {enrichingId === selected.id ? (
                              <LoaderCircle size={13} className="animate-spin" />
                            ) : (
                              <Wand2 size={13} />
                            )}
                            {selected.deep_brief_status === "ready" ? "Refresh Brief" : "Build Full Brief"}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setSelectedId(null)}
                            aria-label="Close detail card"
                            title="Close detail view"
                            className="gap-1.5 text-xs text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                          >
                            <X size={13} />
                            Close
                          </Button>
                        </div>
                      </div>

                      {/* Key Dates Row */}
                      <div className="mt-4 grid grid-cols-3 gap-3 rounded-lg bg-slate-50 px-3.5 py-2.5 text-xs">
                        <div>
                          <div className="text-[11px] text-slate-500">Date</div>
                          <div className="font-medium text-slate-900">{selected.reported_date}</div>
                        </div>
                        <div>
                          <div className="text-[11px] text-slate-500">First Public Disclosure</div>
                          <div className="font-medium text-slate-900">
                            {selected.first_public_disclosure || selected.incident_date || selected.reported_date}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-slate-500">Material Update Date</div>
                          <div className="font-medium text-slate-900">{selected.material_update_date || "—"}</div>
                        </div>
                      </div>

                      {/* Cross-Module 14-day Outreach Cooldown + Save Visibility & Snooze */}
                      <div className="mt-3 space-y-2">
                        <OutreachLockBadge
                          company={selected.victim}
                          sourceEntityType="cyber_incident"
                          sourceEntityId={selected.id}
                        />
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
                          <span className="font-medium text-slate-500">Bookmark scope:</span>
                          <select
                            aria-label="Bookmark visibility"
                            value={saveVisibility}
                            onChange={(e) => setSaveVisibility(e.target.value as "team" | "private")}
                            className="h-7 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-800"
                          >
                            <option value="team">Team Saved (Shared)</option>
                            <option value="private">Private (Only Me)</option>
                          </select>
                          <select
                            aria-label="Follow-up snooze"
                            value={saveFollowUpDays}
                            onChange={(e) => setSaveFollowUpDays(e.target.value)}
                            className="h-7 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-800"
                          >
                            <option value="">No snooze</option>
                            <option value="3">Follow up in 3 days</option>
                            <option value="7">Follow up in 7 days</option>
                            <option value="14">Follow up in 14 days</option>
                          </select>
                          {selected.follow_up_at && (
                            <span className="rounded-full bg-orange-50 px-2 py-0.5 font-medium text-orange-700">
                              Snoozed until {new Date(selected.follow_up_at).toLocaleDateString()}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Structured Dossier Body */}
                    <div className="space-y-4 p-5 text-xs">
                      {/* What Happened */}
                      <section className="space-y-1">
                        <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                          {selected.kind === "incident"
                            ? "What Happened / Verified Attack Facts"
                            : "Advisory / Vulnerability Summary"}
                        </h3>
                        <p className="leading-relaxed text-slate-800">
                          {selected.verified_attack_facts || selected.summary}
                        </p>
                      </section>

                      {/* Material Updates (if any) */}
                      {selected.updates_detail && (
                        <section className="space-y-1 border-t border-slate-100 pt-3">
                          <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                            Updates
                          </h3>
                          <p className="leading-relaxed text-slate-700">{selected.updates_detail}</p>
                        </section>
                      )}

                      {/* Disruption & Recovery */}
                      {(selected.disruption_downtime || selected.recovery_status) && (
                        <section className="grid gap-3 border-t border-slate-100 pt-3 sm:grid-cols-2">
                          <div className="rounded-lg border border-slate-200/80 p-3">
                            <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                              Disruption / Downtime
                            </h3>
                            <p className="leading-relaxed text-slate-800">
                              {selected.disruption_downtime || "Not disclosed"}
                            </p>
                          </div>
                          <div className="rounded-lg border border-slate-200/80 p-3">
                            <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                              Recovery Status
                            </h3>
                            <p className="leading-relaxed text-slate-800">
                              {selected.recovery_status || "Not disclosed"}
                            </p>
                          </div>
                        </section>
                      )}

                      {/* NOT CONFIRMED */}
                      {selected.not_confirmed && (
                        <section className="rounded-lg border-l-4 border-amber-400 bg-amber-50/60 px-3.5 py-2.5">
                          <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-amber-900">
                            Not Confirmed — Do Not Infer
                          </h3>
                          <p className="leading-relaxed text-amber-950">{selected.not_confirmed}</p>
                        </section>
                      )}

                      {/* ResOC / Operational Fit Hypothesis */}
                      {selected.resoc_operational_fit && (
                        <section className="rounded-lg border border-indigo-200/80 bg-indigo-50/40 px-3.5 py-2.5">
                          <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-indigo-900">
                            ResOC / Operational Fit Hypothesis
                          </h3>
                          <p className="leading-relaxed text-indigo-950">{selected.resoc_operational_fit}</p>
                        </section>
                      )}

                      {/* GTM Buying Roles & Outreach Guidance */}
                      <section className="grid gap-3 border-t border-slate-100 pt-3 sm:grid-cols-2">
                        <div>
                          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                            Buyer Role (Suggested)
                          </div>
                          <p className="mt-1 text-slate-800">{selected.buyer_role_suggested || "CIO / CISO / IT Lead"}</p>
                        </div>
                        <div>
                          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                            People to Contact
                          </div>
                          <p className="mt-1 text-slate-800">{selected.people_to_contact}</p>
                        </div>
                      </section>

                      <section className="rounded-lg border border-slate-200/80 px-3.5 py-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                            Outreach Sensitivity
                          </span>
                          <span
                            className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${
                              SENSITIVITY_STYLE[selected.outreach_sensitivity] ?? SENSITIVITY_STYLE.MODERATE
                            }`}
                          >
                            {selected.outreach_sensitivity}
                          </span>
                        </div>
                        <p className="mt-1 text-slate-700">{selected.outreach_sensitivity_reason}</p>
                      </section>

                      {/* Official & Credible Sources */}
                      <section className="space-y-2 border-t border-slate-100 pt-3">
                        <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                          Sources &amp; Verification
                        </h3>
                        <div className="space-y-1.5">
                          {selected.official_source_url && (
                            <a
                              href={selected.official_source_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50/40 px-3 py-2 text-emerald-950 hover:bg-emerald-50"
                            >
                              <div className="min-w-0">
                                <span className="mr-2 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                                  Official Source
                                </span>
                                <span className="truncate">{hostnameLabel(selected.official_source_url)}</span>
                              </div>
                              <ExternalLink size={13} className="shrink-0" />
                            </a>
                          )}

                          {splitUrlList(selected.additional_source_urls)
                            .filter(
                              (u) =>
                                u !== selected.official_source_url &&
                                !selected.sources.some((s) => s.canonical_url === u),
                            )
                            .map((u) => (
                              <a
                                key={`add-${u}`}
                                href={u}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50/50 px-3 py-2 hover:bg-slate-50"
                              >
                                <div className="min-w-0 leading-relaxed">
                                  <span className="mr-2 rounded bg-slate-200/70 px-1.5 py-0.5 text-[10px] font-medium text-slate-700">
                                    Direct Article
                                  </span>
                                  <span className="truncate text-slate-700">{hostnameLabel(u)}</span>
                                </div>
                                <ExternalLink size={13} className="shrink-0 text-slate-400" />
                              </a>
                            ))}

                          {selected.sources
                            .filter((s) => s.canonical_url !== selected.official_source_url)
                            .map((src) => (
                              <a
                                key={src.id}
                                href={src.canonical_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2 hover:bg-slate-50"
                              >
                                <div className="min-w-0 leading-relaxed">
                                  <span className="font-medium text-slate-800">{src.source_name}</span>
                                  <span className="mx-1.5 text-slate-300">·</span>
                                  <span className="text-slate-600">{src.title}</span>
                                  {src.attribution_label && (
                                    <span className="ml-2 text-[10px] text-slate-400">
                                      ({src.attribution_label})
                                    </span>
                                  )}
                                </div>
                                <ExternalLink size={13} className="shrink-0 text-slate-400" />
                              </a>
                            ))}
                        </div>
                      </section>

                      {/* Team Comments, @Mentions, Signals & Owner Assignment */}
                      <section className="border-t border-slate-100 pt-3">
                        <TeamCollabPanel
                          entityType="cyber_incident"
                          entityId={selected.id}
                          itemTitle={`${selected.victim} — ${selected.title}`}
                          linkUrl={`/cyber-incidents?id=${encodeURIComponent(selected.id)}`}
                        />
                      </section>

                      {/* Next Action & Notes */}
                      <section className="space-y-2.5 border-t border-slate-100 pt-3">
                        <div className="grid gap-2.5 sm:grid-cols-2">
                          <div>
                            <label className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-slate-500">NEXT ACTION</label>
                            <select
                              value={editNextAction}
                              onChange={(e) => setEditNextAction(e.target.value as CyberIncident["next_action"])}
                              className="h-8 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-800"
                            >
                              <option value="DEFER UNTIL RECOVERY">DEFER UNTIL RECOVERY</option>
                              <option value="INVESTIGATE">INVESTIGATE</option>
                              <option value="MONITOR">MONITOR</option>
                              <option value="OUTREACH READY">OUTREACH READY</option>
                            </select>
                          </div>
                          <div>
                            <label className="mb-1 block text-[11px] font-medium uppercase tracking-wide text-slate-500">OUTREACH SENSITIVITY</label>
                            <select
                              value={editSensitivity}
                              onChange={(e) => setEditSensitivity(e.target.value as CyberIncident["outreach_sensitivity"])}
                              className="h-8 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-800"
                            >
                              <option value="HIGH">HIGH</option>
                              <option value="MODERATE">MODERATE</option>
                              <option value="LOW">LOW</option>
                            </select>
                          </div>
                        </div>

                        <textarea
                          rows={2}
                          value={editNotes}
                          onChange={(e) => setEditNotes(e.target.value)}
                          placeholder="Internal notes..."
                          className="w-full rounded-lg border border-slate-200 p-2.5 text-xs text-slate-800 placeholder:text-slate-400"
                        />

                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <Button
                            size="sm"
                            onClick={() => void handleSaveDecision()}
                            disabled={saving}
                            className="bg-slate-900 text-xs text-white hover:bg-slate-800"
                          >
                            {saving ? "Saving..." : "Save Changes"}
                          </Button>
                          <Link
                            href={`/super-intelligence?q=${encodeURIComponent(`Review ${selected.victim} cyber incident and suggest positioning without unverified claims`)}`}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <Sparkles size={13} />
                            Open in Super Intelligence
                          </Link>
                        </div>
                      </section>
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        ) : (
          /* Sources & Sync History Tab */
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="text-xs text-slate-600">
                {telemetry.sourcesHealthy} of {telemetry.sourcesActive} active feeds healthy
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
                  onChange={(e) => setNewSrcType(e.target.value as RegistrySource["source_type"])}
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
                    placeholder="IN/US"
                    className="h-8 w-16 rounded-lg border border-slate-200 px-2 text-xs uppercase"
                  />
                  <Button type="submit" size="sm" disabled={addingSource} className="bg-slate-900 text-xs text-white">
                    {addingSource ? "..." : "Save"}
                  </Button>
                </div>
              </form>
            )}

            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
              <div className="no-scrollbar overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-[11px] text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5">Source</th>
                      <th className="px-3 py-2.5">Region</th>
                      <th className="px-3 py-2.5">Status</th>
                      <th className="px-4 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {sources.map((s) => (
                      <tr key={s.id} className={!s.is_active ? "opacity-55" : ""}>
                        <td className="px-4 py-2.5">
                          <div className="font-medium text-slate-900">{s.name}</div>
                          <div className="max-w-md truncate text-[11px] text-slate-400">{s.url}</div>
                          {testResult?.id === s.id && (
                            <div className={`mt-1 text-[11px] ${testResult.ok ? "text-emerald-700" : "text-rose-600"}`}>
                              {testResult.text}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-slate-600">{s.country_focus}</td>
                        <td className="px-3 py-2.5">
                          {!s.is_active ? (
                            <span className="text-slate-400">Disabled</span>
                          ) : s.fail_count >= 3 ? (
                            <span className="inline-flex items-center gap-1 text-amber-700">
                              <AlertCircle size={12} /> Failing ({s.fail_count})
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
                              onClick={() => handleTestSource(s)}
                              disabled={testingSourceId === s.id}
                              className="h-7 gap-1 px-2 text-[11px]"
                            >
                              <FlaskConical size={11} />
                              {testingSourceId === s.id ? "..." : "Test"}
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => handleToggleSource(s)}
                              className="h-7 px-2 text-[11px]"
                            >
                              {s.is_active ? "Disable" : "Enable"}
                            </Button>
                            {s.is_custom && (
                              <button
                                onClick={() => handleDeleteSource(s)}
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
                  {runs.slice(0, 6).map((r) => (
                    <div key={r.id} className="flex items-center justify-between border-b border-slate-100 pb-1 last:border-0">
                      <span>
                        <strong className="uppercase text-slate-800">{r.run_type}</strong> · {formatShortDate(r.started_at)}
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
    </div>
  );
}
