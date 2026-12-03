"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  Bookmark,
  BriefcaseBusiness,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  Eye,
  Filter,
  Globe,
  Layers,
  LoaderCircle,
  MapPin,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Tag,
  Trash2,
  UserCheck,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { OutreachLockBadge } from "@/components/outreach-lock-badge";
import { TeamCollabPanel } from "@/components/team-collab-panel";
import {
  PLATFORM_LABELS,
  ROLE_FAMILY_LABELS,
  SENIORITY_LABELS,
  SIGNAL_KIND_LABELS,
  type HiringCompanyRow,
  type HiringKpis,
  type HiringRunRow,
  type HiringScheduleInfo,
  type HiringSignal,
  type HiringSourceRow,
  type HiringTriageStatus,
} from "@/lib/hiring-types";

export type HiringRadarClientProps = {
  canEdit: boolean;
  canDelete: boolean;
  isPreview: boolean;
};

const EMPTY_KPIS: HiringKpis = {
  new24h: 0,
  totalActive: 0,
  activeCompanies: 0,
  cSuiteAndVp: 0,
  hiringPosts: 0,
  savedCount: 0,
  watchedCompanies: 0,
};

const SENIORITY_BADGE_CLASS: Record<string, string> = {
  c_suite: "border-rose-200 bg-rose-50 text-rose-800",
  vp_head: "border-orange-200 bg-orange-50 text-orange-800",
  director_gm: "border-amber-200 bg-amber-50 text-amber-800",
  manager_lead: "border-sky-200 bg-sky-50 text-sky-800",
  architect_specialist: "border-slate-200 bg-slate-100 text-slate-700",
};

const SIGNAL_KIND_CLASS: Record<string, string> = {
  job_listing: "border-blue-200 bg-blue-50 text-blue-800",
  linkedin_hiring_post: "border-indigo-200 bg-indigo-50 text-indigo-800",
  x_hiring_post: "border-slate-300 bg-slate-100 text-slate-800",
  career_page_job: "border-emerald-200 bg-emerald-50 text-emerald-800",
  exec_hire_news: "border-violet-200 bg-violet-50 text-violet-800",
};

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    cache: "no-store",
    ...init,
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });
  const text = await res.text();
  let payload: Record<string, unknown> = {};
  try {
    payload = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    throw new Error(res.status >= 500 ? "Backend unavailable. Check server & database connection." : `Unexpected response (HTTP ${res.status}).`);
  }
  if (!res.ok) {
    throw new Error(typeof payload.error === "string" ? payload.error : `Request failed (HTTP ${res.status}).`);
  }
  return payload as T;
}

function formatDate(value: string | null): string {
  if (!value) return "Recent";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "Recent";
  return new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" }).format(d);
}

function HighlightSnippet({ text, needle }: { text: string; needle: string }) {
  const q = needle.trim();
  if (!q) return <>{text}</>;
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, idx)}
      <mark className="rounded-[2px] bg-yellow-100 px-0.5 text-inherit">{text.slice(idx, idx + q.length)}</mark>
      {text.slice(idx + q.length)}
    </>
  );
}

export function HiringRadarClient({ canEdit, canDelete }: HiringRadarClientProps) {
  const [viewMode, setViewMode] = useState<"feed" | "companies">("feed");
  const [signals, setSignals] = useState<HiringSignal[]>([]);
  const [companies, setCompanies] = useState<HiringCompanyRow[]>([]);
  const [kpis, setKpis] = useState<HiringKpis>(EMPTY_KPIS);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ kind: "success" | "error" | "info"; text: string } | null>(null);

  // Filters (DB-only search)
  const [q, setQ] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [platform, setPlatform] = useState("all");
  const [signalKind, setSignalKind] = useState("all");
  const [roleFamily, setRoleFamily] = useState("all");
  const [seniority, setSeniority] = useState("all");
  const [country, setCountry] = useState("ALL");
  const [workMode, setWorkMode] = useState("all");
  const [windowDays, setWindowDays] = useState("30");
  const [sort, setSort] = useState("newest");
  const [savedOnly, setSavedOnly] = useState(false);
  const [companyKeyFilter, setCompanyKeyFilter] = useState("");
  const [offset, setOffset] = useState(0);
  const limit = 40;

  // Expansion, Drawer & Modals
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [selectedSignal, setSelectedSignal] = useState<HiringSignal | null>(null);
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [watchModalOpen, setWatchModalOpen] = useState(false);
  const [apifyModalOpen, setApifyModalOpen] = useState(false);
  const [sources, setSources] = useState<HiringSourceRow[]>([]);
  const [integrations, setIntegrations] = useState<Record<string, boolean>>({});
  const [runs, setRuns] = useState<HiringRunRow[]>([]);
  const [schedule, setSchedule] = useState<HiringScheduleInfo | null>(null);
  const [backfillRun, setBackfillRun] = useState<Partial<HiringRunRow> | null>(null);
  const [taxonomyMeta, setTaxonomyMeta] = useState<{ totalRoles: number; families: Array<{ key: string; label: string; count: number }> } | null>(null);

  // Sync states
  const [syncingFree, setSyncingFree] = useState(false);
  const [syncingApify, setSyncingApify] = useState(false);
  const [apifyMode, setApifyMode] = useState<"apify_3day" | "apify_jobs" | "apify_posts" | "all">("apify_3day");
  const [apifyExecBatches, setApifyExecBatches] = useState(true);
  const [apifyHoursOld, setApifyHoursOld] = useState(80);
  const [apifyMaxResults, setApifyMaxResults] = useState(350);

  // Watch company form
  const [watchName, setWatchName] = useState("");
  const [watchUrl, setWatchUrl] = useState("");
  const [watchCountry, setWatchCountry] = useState("US");
  const [watchBusy, setWatchBusy] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedQ(q);
      setOffset(0);
    }, 260);
    return () => clearTimeout(t);
  }, [q]);

  const loadFeed = useCallback(async () => {
    setLoading(true);
    try {
      const sp = new URLSearchParams();
      if (debouncedQ) sp.set("q", debouncedQ);
      if (platform !== "all") sp.set("platform", platform);
      if (signalKind !== "all") sp.set("signalKind", signalKind);
      if (roleFamily !== "all") sp.set("roleFamily", roleFamily);
      if (seniority !== "all") sp.set("seniority", seniority);
      if (country !== "ALL") sp.set("country", country);
      if (workMode !== "all") sp.set("workMode", workMode);
      if (windowDays !== "0") sp.set("windowDays", windowDays);
      if (sort !== "newest") sp.set("sort", sort);
      if (savedOnly) sp.set("savedOnly", "true");
      if (companyKeyFilter) sp.set("companyKey", companyKeyFilter);
      sp.set("limit", String(limit));
      sp.set("offset", String(offset));

      const data = await apiJson<{ signals: HiringSignal[]; total: number; kpis: HiringKpis }>(`/api/hiring-radar?${sp.toString()}`);
      setSignals(data.signals ?? []);
      setTotal(data.total ?? 0);
      setKpis(data.kpis ?? EMPTY_KPIS);
    } catch (err) {
      setNotice({ kind: "error", text: err instanceof Error ? err.message : "Could not load Hiring Radar feed." });
    } finally {
      setLoading(false);
    }
  }, [debouncedQ, platform, signalKind, roleFamily, seniority, country, workMode, windowDays, sort, savedOnly, companyKeyFilter, offset]);

  const loadCompanies = useCallback(async () => {
    try {
      const sp = new URLSearchParams();
      if (debouncedQ) sp.set("q", debouncedQ);
      const data = await apiJson<{ companies: HiringCompanyRow[] }>(`/api/hiring-radar/companies?${sp.toString()}`);
      setCompanies(data.companies ?? []);
    } catch {
      // ignore silent refresh errors
    }
  }, [debouncedQ]);

  const loadMeta = useCallback(async () => {
    try {
      const [srcData, runsData, taxData] = await Promise.all([
        apiJson<{ sources: HiringSourceRow[]; integrations: Record<string, boolean> }>("/api/hiring-radar/sources"),
        apiJson<{ runs: HiringRunRow[]; schedule?: HiringScheduleInfo; backfillRun?: Partial<HiringRunRow> | null }>("/api/hiring-radar/runs"),
        apiJson<{ totalRoles: number; families: Array<{ key: string; label: string; count: number }> }>("/api/hiring-radar/taxonomy"),
      ]);
      setSources(srcData.sources ?? []);
      setIntegrations(srcData.integrations ?? {});
      setRuns(runsData.runs ?? []);
      setSchedule(runsData.schedule ?? null);
      setBackfillRun(runsData.backfillRun ?? null);
      setTaxonomyMeta(taxData);
    } catch {
      // non-fatal
    }
  }, []);

  useEffect(() => {
    void loadFeed();
  }, [loadFeed]);

  useEffect(() => {
    if (viewMode === "companies") void loadCompanies();
  }, [viewMode, loadCompanies]);

  useEffect(() => {
    void loadMeta();
  }, [loadMeta]);

  const activeRun = runs.find((r) => r.status === "QUEUED" || r.status === "RUNNING");
  useEffect(() => {
    if (!activeRun) return;
    const timer = setInterval(() => {
      void loadMeta();
      void loadFeed();
    }, 4000);
    return () => clearInterval(timer);
  }, [activeRun, loadMeta, loadFeed]);

  async function runFreeSync() {
    setSyncingFree(true);
    setNotice({ kind: "info", text: "Scanning free ATS feeds, USAJOBS, Arbeitnow, Remotive, HN, Google News & Serper..." });
    try {
      const res = await apiJson<{ saved: number; deduped: number; ignored: number; resultsSeen: number }>(
        "/api/hiring-radar/sync",
        { method: "POST", body: JSON.stringify({ mode: "free_all" }) },
      );
      setNotice({
        kind: "success",
        text: `Free scan finished: ${res.saved} new signals, ${res.deduped} merged across platforms (${res.resultsSeen} checked).`,
      });
      await Promise.all([loadFeed(), loadMeta(), viewMode === "companies" ? loadCompanies() : Promise.resolve()]);
    } catch (err) {
      setNotice({ kind: "error", text: err instanceof Error ? err.message : "Free sync failed." });
    } finally {
      setSyncingFree(false);
    }
  }

  async function runOneTimeBackfill() {
    setSyncingApify(true);
    try {
      const res = await apiJson<{ status: string; runId: string; saved?: number; deduped?: number }>(
        "/api/hiring-radar/sync",
        { method: "POST", body: JSON.stringify({ mode: "one_time_backfill" }) },
      );
      setNotice({
        kind: "success",
        text:
          res.status === "QUEUED"
            ? "One-time 30-day full backfill queued across all free ATS/boards, Serper Workday/X, openclawai (4 batches) & LinkedIn posts."
            : `One-time full backfill finished: ${res.saved ?? 0} saved, ${res.deduped ?? 0} deduped.`,
      });
      await Promise.all([loadMeta(), loadFeed()]);
    } catch (err) {
      setNotice({ kind: "error", text: err instanceof Error ? err.message : "Could not start one-time backfill." });
    } finally {
      setSyncingApify(false);
    }
  }

  async function runApifySync(e: FormEvent) {
    e.preventDefault();
    setSyncingApify(true);
    try {
      const res = await apiJson<{ status: string; runId: string; saved?: number; deduped?: number }>(
        "/api/hiring-radar/sync",
        {
          method: "POST",
          body: JSON.stringify({
            mode: apifyMode,
            hoursOld: apifyHoursOld,
            maxResults: apifyMaxResults,
            includeExecBatches: apifyExecBatches,
          }),
        },
      );
      setApifyModalOpen(false);
      setNotice({
        kind: "success",
        text:
          res.status === "QUEUED"
            ? "Apify Hiring Radar scan queued in background. Feed will refresh automatically as results arrive."
            : `Apify scan complete: ${res.saved ?? 0} saved, ${res.deduped ?? 0} deduped.`,
      });
      await Promise.all([loadMeta(), loadFeed()]);
    } catch (err) {
      setNotice({ kind: "error", text: err instanceof Error ? err.message : "Apify sync failed." });
    } finally {
      setSyncingApify(false);
    }
  }

  async function handleToggleSave(signal: HiringSignal) {
    try {
      if (signal.is_saved) {
        await apiJson(`/api/hiring-radar/${signal.id}/save`, { method: "DELETE" });
      } else {
        await apiJson(`/api/hiring-radar/${signal.id}/save`, {
          method: "POST",
          body: JSON.stringify({ visibility: "team" }),
        });
      }
      setSignals((prev) => prev.map((s) => (s.id === signal.id ? { ...s, is_saved: !signal.is_saved } : s)));
      if (selectedSignal?.id === signal.id) {
        setSelectedSignal({ ...selectedSignal, is_saved: !signal.is_saved });
      }
      void loadFeed();
    } catch (err) {
      setNotice({ kind: "error", text: err instanceof Error ? err.message : "Could not update bookmark." });
    }
  }

  async function handleTriage(signalId: string, triageStatus: HiringTriageStatus) {
    try {
      await apiJson(`/api/hiring-radar/${signalId}/triage`, {
        method: "PATCH",
        body: JSON.stringify({ triageStatus }),
      });
      setSignals((prev) =>
        triageStatus === "dismissed"
          ? prev.filter((s) => s.id !== signalId)
          : prev.map((s) => (s.id === signalId ? { ...s, triage_status: triageStatus } : s)),
      );
      if (selectedSignal?.id === signalId) {
        if (triageStatus === "dismissed") setSelectedSignal(null);
        else setSelectedSignal({ ...selectedSignal, triage_status: triageStatus });
      }
    } catch (err) {
      setNotice({ kind: "error", text: err instanceof Error ? err.message : "Could not update triage status." });
    }
  }

  async function handleWatchSubmit(e: FormEvent) {
    e.preventDefault();
    if (!watchName.trim()) return;
    setWatchBusy(true);
    try {
      const res = await apiJson<{ company: { display_name: string; ats_provider: string; ats_slug: string } }>(
        "/api/hiring-radar/companies/watch",
        {
          method: "POST",
          body: JSON.stringify({
            companyName: watchName.trim(),
            atsUrlOrDomain: watchUrl.trim(),
            hqCountry: watchCountry,
            isWatched: true,
          }),
        },
      );
      setNotice({
        kind: "success",
        text: `Watching ${res.company.display_name}${res.company.ats_provider ? ` (${res.company.ats_provider} free ATS detected!)` : ""}.`,
      });
      setWatchName("");
      setWatchUrl("");
      setWatchModalOpen(false);
      await Promise.all([loadFeed(), loadCompanies()]);
    } catch (err) {
      setNotice({ kind: "error", text: err instanceof Error ? err.message : "Failed to watch company." });
    } finally {
      setWatchBusy(false);
    }
  }

  async function handleQuickWatchCompany(signal: HiringSignal) {
    try {
      await apiJson("/api/hiring-radar/companies/watch", {
        method: "POST",
        body: JSON.stringify({
          companyName: signal.company_name,
          atsUrlOrDomain: signal.direct_apply_url || signal.canonical_url,
          hqCountry: signal.country_code,
          isWatched: !signal.company_watched,
        }),
      });
      setSignals((prev) =>
        prev.map((s) => (s.company_key === signal.company_key ? { ...s, company_watched: !signal.company_watched } : s)),
      );
      setNotice({
        kind: "success",
        text: signal.company_watched ? `Unwatched ${signal.company_name}.` : `Watching ${signal.company_name} for future free career checks.`,
      });
    } catch (err) {
      setNotice({ kind: "error", text: err instanceof Error ? err.message : "Could not toggle watchlist." });
    }
  }

  async function handleDeleteSignal(signalId: string) {
    try {
      await apiJson(`/api/hiring-radar/${signalId}`, { method: "DELETE" });
      setSignals((prev) => prev.filter((s) => s.id !== signalId));
      if (selectedSignal?.id === signalId) setSelectedSignal(null);
    } catch (err) {
      setNotice({ kind: "error", text: err instanceof Error ? err.message : "Delete failed." });
    }
  }

  async function toggleSourceActive(src: HiringSourceRow) {
    try {
      await apiJson(`/api/hiring-radar/sources/${src.id}`, {
        method: "PATCH",
        body: JSON.stringify({ isActive: !src.is_active }),
      });
      setSources((prev) => prev.map((s) => (s.id === src.id ? { ...s, is_active: !src.is_active } : s)));
    } catch (err) {
      setNotice({ kind: "error", text: err instanceof Error ? err.message : "Could not update source." });
    }
  }

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="min-h-screen bg-slate-50/70">
      <div className="mx-auto max-w-[1460px] space-y-5 px-4 py-6 sm:px-6 lg:px-8">
        {/* Page Header */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              <BriefcaseBusiness size={13} className="text-blue-600" />
              <span>Multi-Platform Talent & Executive Intent Feed</span>
              {taxonomyMeta && (
                <span className="rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-blue-700">
                  {taxonomyMeta.totalRoles} Cyber Resilience Roles Tracked
                </span>
              )}
            </div>
            <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">Hiring Radar</h1>
            <p className="mt-0.5 text-xs text-slate-500">
              Live feed of companies hiring CISO, CRO, Resilience, Continuity & Risk roles across LinkedIn Jobs, LinkedIn Posts, Indeed, Glassdoor, Naukri, Company ATS, USAJOBS & Web. Searching only queries PostgreSQL.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setSourcesOpen(true)}
              className="h-9 gap-1.5 bg-white text-xs"
            >
              <Layers size={13} />
              Sources & Roles
            </Button>
            {canEdit && (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setWatchModalOpen(true)}
                  className="h-9 gap-1.5 bg-white text-xs"
                >
                  <Plus size={13} />
                  Watch Company ATS
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void runFreeSync()}
                  disabled={syncingFree}
                  className="h-9 gap-1.5 bg-white text-xs"
                >
                  {syncingFree ? <LoaderCircle size={13} className="animate-spin" /> : <RefreshCw size={13} />}
                  Sync Free ($0)
                </Button>
                <Button
                  size="sm"
                  onClick={() => setApifyModalOpen(true)}
                  disabled={syncingApify || Boolean(activeRun)}
                  className="h-9 gap-1.5 bg-slate-900 text-xs text-white hover:bg-slate-800"
                >
                  {activeRun ? <LoaderCircle size={13} className="animate-spin" /> : <Sparkles size={13} />}
                  {activeRun ? `Running (${activeRun.status})…` : "Scan Job Boards & LinkedIn"}
                </Button>
              </>
            )}
          </div>
        </div>

        {/* Status / Run Alert Banner */}
        {(notice || activeRun) && (
          <div
            className={`flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-xs ${
              notice?.kind === "error"
                ? "border-rose-200 bg-rose-50 text-rose-800"
                : notice?.kind === "success"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                  : "border-blue-200 bg-blue-50 text-blue-900"
            }`}
          >
            <div className="flex items-center gap-2">
              {activeRun && <LoaderCircle size={13} className="animate-spin" />}
              <span>
                {activeRun
                  ? `Background Apify collection (${activeRun.platforms.join(", ")}) is ${activeRun.status} — cap ${activeRun.max_results} results.`
                  : notice?.text}
              </span>
            </div>
            {notice && (
              <button onClick={() => setNotice(null)} className="opacity-60 hover:opacity-100">
                <X size={14} />
              </button>
            )}
          </div>
        )}

        {/* Cadence & One-Time Full Backfill Strip */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-3 text-slate-600">
            <span className="inline-flex items-center gap-1.5">
              <span className={`size-2 rounded-full ${schedule?.freeAutoEnabled !== false ? "bg-emerald-500" : "bg-slate-300"}`} />
              <strong>Free Daily ($0):</strong> {schedule?.freeDailyAt ?? "06:30 IST"}
            </span>
            <span className="text-slate-300">|</span>
            <span className="inline-flex items-center gap-1.5">
              <span className={`size-2 rounded-full ${schedule?.autoEnabled ? "bg-blue-500" : "bg-amber-400"}`} />
              <strong>Apify 3-Day:</strong>{" "}
              {!schedule?.autoEnabled
                ? "Auto-schedule off"
                : schedule.due
                  ? "Ready for next 07:30 IST cycle"
                  : schedule.nextRunAt
                    ? `Next on ${formatDate(schedule.nextRunAt)} (80h overlap)`
                    : "Active"}
            </span>
            {backfillRun?.status && (
              <>
                <span className="text-slate-300">|</span>
                <span className="text-slate-700">
                  <strong>30d Backfill:</strong> {backfillRun.status}
                  {typeof backfillRun.signals_saved === "number" ? ` (${backfillRun.signals_saved} new, ${backfillRun.signals_deduped ?? 0} merged)` : ""}
                </span>
              </>
            )}
          </div>

          {canEdit && (!backfillRun || backfillRun.status === "FAILED") && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => void runOneTimeBackfill()}
              disabled={syncingApify || Boolean(activeRun)}
              className="h-8 gap-1.5 border-blue-200 bg-blue-50/70 text-xs font-medium text-blue-800 hover:bg-blue-100"
            >
              <Sparkles size={12} />
              {backfillRun?.status === "FAILED" ? "Retry One-Time 30d Full Backfill" : "Run One-Time Full Backfill (30d, All Platforms)"}
            </Button>
          )}
        </div>

        {/* KPI Strip */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <div className="rounded-lg border border-slate-200 bg-white px-4 py-3">
            <div className="text-[11px] font-medium text-slate-500">New (24h)</div>
            <div className="mt-1 text-xl font-bold text-slate-900">{kpis.new24h}</div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white px-4 py-3">
            <div className="text-[11px] font-medium text-slate-500">Active Openings</div>
            <div className="mt-1 text-xl font-bold text-slate-900">{kpis.totalActive}</div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white px-4 py-3">
            <div className="text-[11px] font-medium text-slate-500">Hiring Companies</div>
            <div className="mt-1 text-xl font-bold text-slate-900">{kpis.activeCompanies}</div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white px-4 py-3">
            <div className="text-[11px] font-medium text-slate-500">C-Suite / VP Roles</div>
            <div className="mt-1 text-xl font-bold text-rose-700">{kpis.cSuiteAndVp}</div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white px-4 py-3">
            <div className="text-[11px] font-medium text-slate-500">Social Hiring Posts</div>
            <div className="mt-1 text-xl font-bold text-indigo-700">{kpis.hiringPosts}</div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white px-4 py-3">
            <div className="text-[11px] font-medium text-slate-500">Saved / Watched ATS</div>
            <div className="mt-1 text-xl font-bold text-emerald-700">
              {kpis.savedCount} <span className="text-xs font-normal text-slate-400">/ {kpis.watchedCompanies}</span>
            </div>
          </div>
        </div>

        {/* View Switcher + Filter Toolbar */}
        <Card className="border-slate-200 bg-white shadow-xs">
          <CardContent className="space-y-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => setViewMode("feed")}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                    viewMode === "feed" ? "bg-white text-slate-900 shadow-xs" : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  Live Signal Feed ({total})
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("companies")}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                    viewMode === "companies" ? "bg-white text-slate-900 shadow-xs" : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  Hiring Companies ({kpis.activeCompanies})
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {companyKeyFilter && (
                  <button
                    type="button"
                    onClick={() => setCompanyKeyFilter("")}
                    className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-medium text-blue-800"
                  >
                    Company filter active <X size={11} />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setSavedOnly((v) => !v);
                    setOffset(0);
                  }}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition ${
                    savedOnly ? "border-amber-300 bg-amber-50 text-amber-900" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <Bookmark size={12} className={savedOnly ? "fill-amber-500 text-amber-600" : ""} />
                  Saved ({kpis.savedCount})
                </button>
              </div>
            </div>

            {/* Search & Facet Row */}
            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-12">
              <div className="relative md:col-span-4">
                <Search size={14} className="pointer-events-none absolute left-3 top-2.5 text-slate-400" />
                <input
                  type="text"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder="Search company, role, Rubrik, DORA, hiring manager…"
                  className="h-9 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 text-xs text-slate-800 outline-none focus:border-blue-500"
                />
              </div>

              <select
                value={roleFamily}
                onChange={(e) => {
                  setRoleFamily(e.target.value);
                  setOffset(0);
                }}
                className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 md:col-span-2"
              >
                <option value="all">All 12 Role Families</option>
                {Object.entries(ROLE_FAMILY_LABELS).map(([k, lbl]) => (
                  <option key={k} value={k}>
                    {lbl}
                  </option>
                ))}
              </select>

              <select
                value={seniority}
                onChange={(e) => {
                  setSeniority(e.target.value);
                  setOffset(0);
                }}
                className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 md:col-span-2"
              >
                <option value="all">All Seniority Tiers</option>
                {Object.entries(SENIORITY_LABELS).map(([k, lbl]) => (
                  <option key={k} value={k}>
                    {lbl}
                  </option>
                ))}
              </select>

              <select
                value={signalKind}
                onChange={(e) => {
                  setSignalKind(e.target.value);
                  setOffset(0);
                }}
                className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 md:col-span-2"
              >
                <option value="all">Jobs + Posts + News</option>
                <option value="job_listing">Formal Job Listings</option>
                <option value="linkedin_hiring_post">LinkedIn Hiring Posts</option>
                <option value="career_page_job">Company ATS / Career Pages</option>
                <option value="x_hiring_post">X Hiring Posts</option>
                <option value="exec_hire_news">Exec Hire News</option>
              </select>

              <div className="flex gap-2 md:col-span-2">
                <select
                  value={country}
                  onChange={(e) => {
                    setCountry(e.target.value);
                    setOffset(0);
                  }}
                  className="h-9 flex-1 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700"
                >
                  <option value="ALL">All Countries</option>
                  <option value="US">United States</option>
                  <option value="IN">India</option>
                  <option value="UK">United Kingdom</option>
                  <option value="ID">Indonesia</option>
                  <option value="SG">Singapore</option>
                  <option value="AE">UAE / Middle East</option>
                  <option value="EU">Europe</option>
                  <option value="GLOBAL">Global</option>
                </select>
                <select
                  value={sort}
                  onChange={(e) => setSort(e.target.value)}
                  className="h-9 flex-1 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700"
                >
                  <option value="newest">Newest</option>
                  <option value="seniority">Highest Seniority</option>
                  <option value="multi_platform">Multi-Platform</option>
                  <option value="company">Company A–Z</option>
                </select>
              </div>
            </div>

            {/* Platform Pills Row */}
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <span className="mr-1 inline-flex items-center gap-1 text-[11px] font-medium text-slate-400">
                <Filter size={11} /> Platform:
              </span>
              {[
                ["all", "All Platforms"],
                ["linkedin", "LinkedIn Jobs"],
                ["linkedin_post", "LinkedIn Posts"],
                ["indeed", "Indeed"],
                ["glassdoor", "Glassdoor"],
                ["naukri", "Naukri"],
                ["ziprecruiter", "ZipRecruiter"],
                ["greenhouse", "Greenhouse"],
                ["lever", "Lever"],
                ["ashby", "Ashby"],
                ["workday", "Workday"],
                ["usajobs", "USAJOBS"],
                ["google_news", "Exec News"],
                ["x_twitter", "X"],
              ].map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setPlatform(id);
                    setOffset(0);
                  }}
                  className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                    platform === id
                      ? "border-slate-900 bg-slate-900 text-white"
                      : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  {label}
                </button>
              ))}

              <select
                value={workMode}
                onChange={(e) => {
                  setWorkMode(e.target.value);
                  setOffset(0);
                }}
                className="ml-auto h-7 rounded-full border border-slate-200 bg-white px-2.5 text-[11px] text-slate-600"
              >
                <option value="all">Work Mode: Any</option>
                <option value="remote">Remote Only</option>
                <option value="hybrid">Hybrid</option>
                <option value="onsite">On-site</option>
              </select>
              <select
                value={windowDays}
                onChange={(e) => {
                  setWindowDays(e.target.value);
                  setOffset(0);
                }}
                className="h-7 rounded-full border border-slate-200 bg-white px-2.5 text-[11px] text-slate-600"
              >
                <option value="1">Last 24h</option>
                <option value="7">Last 7d</option>
                <option value="30">Last 30d</option>
                <option value="90">Last 90d</option>
                <option value="0">All Time</option>
              </select>
            </div>
          </CardContent>
        </Card>

        {/* Main Content: Live Feed View or Hiring Companies View */}
        {viewMode === "feed" ? (
          loading ? (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="h-56 animate-pulse rounded-xl border border-slate-200 bg-white p-5" />
              ))}
            </div>
          ) : signals.length === 0 ? (
            <Card className="border-slate-200 bg-white">
              <CardContent className="flex flex-col items-center justify-center py-14 text-center">
                <BriefcaseBusiness size={34} className="text-slate-300" />
                <h3 className="mt-3 text-sm font-semibold text-slate-900">No hiring signals match these filters yet</h3>
                <p className="mt-1 max-w-md text-xs text-slate-500">
                  Run a free sync ($0 across USAJOBS, Remotive, Arbeitnow, Google News, Serper & watched company ATS) or trigger an Apify scan across LinkedIn, Indeed, Glassdoor & Naukri.
                </p>
                {canEdit && (
                  <div className="mt-4 flex gap-2">
                    <Button size="sm" variant="outline" onClick={() => void runFreeSync()} className="text-xs">
                      Run Free Sync ($0)
                    </Button>
                    <Button size="sm" onClick={() => setApifyModalOpen(true)} className="bg-slate-900 text-xs text-white">
                      Scan Job Boards & LinkedIn
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {signals.map((signal) => {
                  const isExpanded = expandedIds.has(signal.id);
                  const platforms = signal.platforms_seen.length ? signal.platforms_seen : [signal.primary_platform];
                  return (
                    <article
                      key={signal.id}
                      className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-2xs transition hover:border-slate-300 hover:shadow-md"
                    >
                      <div className="space-y-3">
                        {/* Top Header: Company + Badges */}
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex min-w-0 items-start gap-3">
                            <div className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-lg border border-slate-200 bg-slate-50 text-xs font-bold text-slate-700">
                              {signal.company_logo ? (
                                <img src={signal.company_logo} alt="" className="size-full object-contain p-1" />
                              ) : (
                                signal.company_name.slice(0, 2).toUpperCase()
                              )}
                            </div>
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setCompanyKeyFilter(signal.company_key)}
                                  className="truncate text-left text-sm font-semibold text-slate-900 hover:text-blue-700 hover:underline"
                                >
                                  {signal.company_name}
                                </button>
                                {signal.company_watched && (
                                  <span className="inline-flex items-center gap-0.5 rounded-full bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">
                                    <Eye size={10} /> Watched
                                  </span>
                                )}
                              </div>
                              <p className="mt-0.5 truncate text-[11px] text-slate-500">
                                {[
                                  signal.company_industry,
                                  signal.company_employees ? `${signal.company_employees} emp` : "",
                                  signal.company_revenue,
                                  signal.company_rating ? `★ ${signal.company_rating}` : "",
                                ]
                                  .filter(Boolean)
                                  .join(" · ") || "Target Account"}
                              </p>
                            </div>
                          </div>

                          <div className="flex shrink-0 flex-col items-end gap-1">
                            <span
                              className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                                SIGNAL_KIND_CLASS[signal.signal_kind] || "border-slate-200 bg-slate-100 text-slate-700"
                              }`}
                            >
                              {SIGNAL_KIND_LABELS[signal.signal_kind] || signal.signal_kind}
                            </span>
                            <span className="text-[11px] text-slate-400">{formatDate(signal.posted_at || signal.first_seen_at)}</span>
                          </div>
                        </div>

                        {/* Role Title & Taxonomy */}
                        <div>
                          <h2 className="text-base font-bold leading-snug text-slate-900">
                            <HighlightSnippet text={signal.raw_title} needle={debouncedQ} />
                          </h2>
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            <Badge className={`border text-[10px] ${SENIORITY_BADGE_CLASS[signal.seniority_tier] || ""}`}>
                              {SENIORITY_LABELS[signal.seniority_tier] || signal.seniority_tier}
                            </Badge>
                            <Badge variant="outline" className="text-[10px] text-slate-600">
                              {ROLE_FAMILY_LABELS[signal.role_family] || signal.role_family}
                            </Badge>
                            {signal.location_raw && (
                              <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                                <MapPin size={11} /> {signal.location_raw}
                              </span>
                            )}
                            {signal.work_mode !== "unknown" && (
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium capitalize text-slate-700">
                                {signal.work_mode}
                              </span>
                            )}
                            {signal.salary_text && (
                              <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                                {signal.salary_text}
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Platform Source Badges */}
                        <div className="flex flex-wrap items-center gap-1.5">
                          {platforms.map((p) => (
                            <span
                              key={p}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-medium text-slate-700"
                            >
                              <Globe size={10} className="text-slate-400" />
                              {PLATFORM_LABELS[p] || p}
                            </span>
                          ))}
                        </div>

                        {/* Hiring Manager / Poster Info (for Social Posts) */}
                        {signal.hiring_manager_name && (
                          <div className="flex items-center gap-2 rounded-lg border border-indigo-100 bg-indigo-50/50 px-3 py-2 text-xs">
                            <UserCheck size={14} className="shrink-0 text-indigo-600" />
                            <div className="min-w-0 flex-1">
                              <span className="font-semibold text-slate-900">{signal.hiring_manager_name}</span>
                              {signal.hiring_manager_headline && (
                                <span className="text-slate-600"> · {signal.hiring_manager_headline}</span>
                              )}
                            </div>
                            {signal.hiring_manager_profile_url && (
                              <a
                                href={signal.hiring_manager_profile_url}
                                target="_blank"
                                rel="noreferrer"
                                className="text-[11px] font-medium text-indigo-700 hover:underline"
                              >
                                Profile
                              </a>
                            )}
                          </div>
                        )}

                        {/* Body / Excerpt */}
                        {signal.body_text && (
                          <div className="text-xs leading-relaxed text-slate-600">
                            <p className={isExpanded ? "whitespace-pre-line" : "line-clamp-3"}>
                              <HighlightSnippet text={signal.body_text} needle={debouncedQ} />
                            </p>
                            {signal.body_text.length > 210 && (
                              <button
                                type="button"
                                onClick={() => toggleExpand(signal.id)}
                                className="mt-1 inline-flex items-center gap-0.5 text-[11px] font-medium text-blue-700 hover:underline"
                              >
                                {isExpanded ? "Show less" : "Read more"} <ChevronDown size={12} />
                              </button>
                            )}
                          </div>
                        )}

                        {/* Tech Tags & AI GTM Fit Angle */}
                        {(signal.tech_stack_tags.length > 0 || signal.gtm_fit_angle) && (
                          <div className="space-y-1.5 rounded-lg border border-slate-100 bg-slate-50/80 p-2.5 text-[11px]">
                            {signal.gtm_fit_angle && (
                              <div className="text-slate-700">
                                <span className="font-semibold text-slate-900">MeshDefend Signal: </span>
                                {signal.gtm_fit_angle}
                              </div>
                            )}
                            {signal.tech_stack_tags.length > 0 && (
                              <div className="flex flex-wrap items-center gap-1">
                                <Tag size={11} className="text-slate-400" />
                                {signal.tech_stack_tags.map((tag) => (
                                  <span key={tag} className="rounded bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-700 ring-1 ring-slate-200">
                                    {tag}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Footer Actions */}
                      <div className="mt-4 space-y-2.5 border-t border-slate-100 pt-3">
                        <OutreachLockBadge
                          company={signal.company_name}
                          sourceEntityType="hiring_signal"
                          sourceEntityId={signal.id}
                        />
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleToggleSave(signal)}
                              className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium transition ${
                                signal.is_saved
                                  ? "border-amber-300 bg-amber-50 text-amber-900"
                                  : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                              }`}
                            >
                              <Bookmark size={12} className={signal.is_saved ? "fill-amber-500 text-amber-600" : ""} />
                              {signal.is_saved ? "Saved" : "Save"}
                            </button>

                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => void handleQuickWatchCompany(signal)}
                                className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                              >
                                <Eye size={12} />
                                {signal.company_watched ? "Watched" : "Watch ATS"}
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => setSelectedSignal(signal)}
                              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              <MessageSquare size={12} />
                              Team & Details
                            </button>
                          </div>

                          <div className="flex items-center gap-1.5">
                            <a
                              href={signal.direct_apply_url || signal.canonical_url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex h-8 items-center gap-1 rounded-lg bg-slate-900 px-3 text-xs font-medium text-white hover:bg-slate-800"
                            >
                              Open <ExternalLink size={11} />
                            </a>
                            {canDelete && (
                              <button
                                type="button"
                                onClick={() => void handleDeleteSignal(signal.id)}
                                title="Remove signal"
                                className="grid size-8 place-items-center rounded-lg border border-slate-200 text-slate-400 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                              >
                                <Trash2 size={13} />
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>

              {/* Pagination */}
              {total > limit && (
                <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-600">
                  <span>
                    Showing {offset + 1}–{Math.min(total, offset + signals.length)} of {total}
                  </span>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={offset === 0}
                      onClick={() => setOffset(Math.max(0, offset - limit))}
                      className="h-8 text-xs"
                    >
                      <ChevronLeft size={13} /> Prev
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={offset + limit >= total}
                      onClick={() => setOffset(offset + limit)}
                      className="h-8 text-xs"
                    >
                      Next <ChevronRight size={13} />
                    </Button>
                  </div>
                </div>
              )}
            </>
          )
        ) : (
          /* Hiring Companies Rollup View */
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {companies.length === 0 ? (
              <Card className="col-span-full border-slate-200 bg-white">
                <CardContent className="py-12 text-center text-xs text-slate-500">
                  No hiring companies indexed yet. Run a sync or add a company ATS URL to watch.
                </CardContent>
              </Card>
            ) : (
              companies.map((c) => (
                <Card key={c.id} className="border-slate-200 bg-white">
                  <CardContent className="space-y-3 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <div className="grid size-9 shrink-0 place-items-center overflow-hidden rounded-lg border border-slate-200 bg-slate-50 text-xs font-bold text-slate-700">
                          {c.logo_url ? <img src={c.logo_url} alt="" className="size-full object-contain p-1" /> : c.display_name.slice(0, 2).toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <h3 className="truncate text-sm font-semibold text-slate-900">{c.display_name}</h3>
                          <p className="truncate text-[11px] text-slate-500">
                            {[c.industry, c.employee_range, c.hq_country].filter(Boolean).join(" · ") || "Watched Account"}
                          </p>
                        </div>
                      </div>
                      <Badge className="bg-blue-50 text-[10px] text-blue-800">{c.active_signal_count} active</Badge>
                    </div>

                    <div className="flex flex-wrap gap-1.5 text-[10px]">
                      {c.highest_seniority && (
                        <span className={`rounded-full border px-2 py-0.5 font-semibold ${SENIORITY_BADGE_CLASS[c.highest_seniority] || ""}`}>
                          Top: {SENIORITY_LABELS[c.highest_seniority] || c.highest_seniority}
                        </span>
                      )}
                      {c.ats_provider && (
                        <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 font-medium text-emerald-800">
                          ATS: {c.ats_provider} ({c.ats_slug})
                        </span>
                      )}
                    </div>

                    <div className="space-y-1 border-t border-slate-100 pt-2">
                      {c.recent_roles.slice(0, 3).map((r) => (
                        <div key={r.id} className="flex items-center justify-between gap-2 text-xs">
                          <span className="truncate text-slate-700">{r.title}</span>
                          <span className="shrink-0 text-[10px] text-slate-400">{r.platforms.slice(0, 2).join(", ")}</span>
                        </div>
                      ))}
                    </div>

                    <div className="flex items-center justify-between border-t border-slate-100 pt-2">
                      <span className="text-[11px] text-slate-400">
                        <Clock size={10} className="mr-1 inline" />
                        {formatDate(c.last_signal_at)}
                      </span>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setCompanyKeyFilter(c.company_key);
                          setViewMode("feed");
                        }}
                        className="h-7 text-[11px]"
                      >
                        View Roles
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))
            )}
          </div>
        )}
      </div>

      {/* Signal Detail & Team Collaboration Drawer */}
      {selectedSignal && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/35 backdrop-blur-xs">
          <div className="flex h-full w-full max-w-2xl flex-col overflow-y-auto bg-white shadow-2xl">
            <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-200 bg-white px-5 py-4">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-blue-700">{selectedSignal.company_name}</div>
                <h2 className="truncate text-base font-bold text-slate-900">{selectedSignal.raw_title}</h2>
              </div>
              <button
                type="button"
                onClick={() => setSelectedSignal(null)}
                className="grid size-8 place-items-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-900"
              >
                <X size={16} />
              </button>
            </div>

            <div className="space-y-5 p-5">
              <div className="flex flex-wrap items-center gap-2">
                <Badge className={`border text-xs ${SENIORITY_BADGE_CLASS[selectedSignal.seniority_tier] || ""}`}>
                  {SENIORITY_LABELS[selectedSignal.seniority_tier]}
                </Badge>
                <Badge variant="outline" className="text-xs">
                  {ROLE_FAMILY_LABELS[selectedSignal.role_family]}
                </Badge>
                <span className="text-xs text-slate-500">
                  Matched role: <strong>{selectedSignal.matched_role_title}</strong>
                </span>
              </div>

              {canEdit && (
                <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <span className="text-xs font-medium text-slate-700">Triage:</span>
                  {(["new", "reviewing", "qualified", "outreach_planned", "archived", "dismissed"] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => void handleTriage(selectedSignal.id, st)}
                      className={`rounded-md border px-2.5 py-1 text-[11px] font-medium capitalize ${
                        selectedSignal.triage_status === st
                          ? "border-slate-900 bg-slate-900 text-white"
                          : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                      }`}
                    >
                      {st.replace("_", " ")}
                    </button>
                  ))}
                </div>
              )}

              <OutreachLockBadge
                company={selectedSignal.company_name}
                sourceEntityType="hiring_signal"
                sourceEntityId={selectedSignal.id}
              />

              {/* Cross-Platform Sources List */}
              <div className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Observed Across Platforms ({selectedSignal.sources?.length || selectedSignal.platforms_seen.length})
                </h3>
                <div className="space-y-1.5">
                  {(selectedSignal.sources?.length
                    ? selectedSignal.sources
                    : [{ platform: selectedSignal.primary_platform, signalKind: selectedSignal.signal_kind, url: selectedSignal.canonical_url, discoveredAt: selectedSignal.first_seen_at }]
                  ).map((src, i) => (
                    <a
                      key={`${src.url}-${i}`}
                      href={src.url}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-xs hover:border-blue-300 hover:bg-blue-50/40"
                    >
                      <span className="font-medium text-slate-800">{PLATFORM_LABELS[src.platform] || src.platform}</span>
                      <span className="inline-flex items-center gap-1 text-blue-700">
                        Open link <ExternalLink size={11} />
                      </span>
                    </a>
                  ))}
                </div>
              </div>

              {selectedSignal.extracted_emails.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-950">
                  <strong>Emails in listing:</strong> {selectedSignal.extracted_emails.join(", ")}
                </div>
              )}

              {selectedSignal.body_text && (
                <div className="space-y-1.5">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">Full Post / Description</h3>
                  <div className="max-h-72 overflow-y-auto whitespace-pre-line rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs leading-relaxed text-slate-700">
                    {selectedSignal.body_text}
                  </div>
                </div>
              )}

              <div className="border-t border-slate-200 pt-4">
                <TeamCollabPanel
                  entityType="hiring_signal"
                  entityId={selectedSignal.id}
                  linkUrl="/hiring-radar"
                  itemTitle={`${selectedSignal.company_name} — ${selectedSignal.raw_title}`}
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Apify Scan Launcher Modal */}
      {apifyModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-xs">
          <form onSubmit={(e) => void runApifySync(e)} className="w-full max-w-md space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Run Apify Hiring Scan</h2>
                <p className="text-[11px] text-slate-500">Uses APIFY_API_TOKEN with strict result caps.</p>
              </div>
              <button type="button" onClick={() => setApifyModalOpen(false)} className="text-slate-400 hover:text-slate-800">
                <X size={16} />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="mb-1 block font-medium text-slate-700">Scan Mode</label>
                <select
                  value={apifyMode}
                  onChange={(e) => setApifyMode(e.target.value as "apify_3day" | "apify_jobs" | "apify_posts" | "all")}
                  className="h-9 w-full rounded-lg border border-slate-200 px-2.5"
                >
                  <option value="apify_3day">3-Day Apify Sweep (openclawai All 4 Batches + LinkedIn Posts, 80h overlap)</option>
                  <option value="all">Full Hybrid (Free Sources + openclawai Jobs + LinkedIn Posts)</option>
                  <option value="apify_jobs">Job Boards Only (openclawai: LinkedIn, Indeed, Glassdoor, Naukri, ZipRecruiter)</option>
                  <option value="apify_posts">LinkedIn Hiring Posts Only (automation-lab)</option>
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Freshness Window (Hours)</label>
                  <input
                    type="number"
                    min={1}
                    max={720}
                    value={apifyHoursOld}
                    onChange={(e) => setApifyHoursOld(Number(e.target.value) || 24)}
                    className="h-9 w-full rounded-lg border border-slate-200 px-2.5"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Hard Row Cap</label>
                  <input
                    type="number"
                    min={10}
                    max={1000}
                    value={apifyMaxResults}
                    onChange={(e) => setApifyMaxResults(Number(e.target.value) || 120)}
                    className="h-9 w-full rounded-lg border border-slate-200 px-2.5"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                <input
                  type="checkbox"
                  checked={apifyExecBatches}
                  onChange={(e) => setApifyExecBatches(e.target.checked)}
                />
                <span>Include extra C-Suite & IT/ERM Risk batches (adds 2×5 queries)</span>
              </label>

              <p className="rounded-lg bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
                Estimated worst-case Apify job fee at $0.005/row: <strong>${(apifyMaxResults * 0.005).toFixed(2)}</strong> (actual spend is only for rows returned).
              </p>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setApifyModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={syncingApify} className="bg-slate-900 text-white">
                {syncingApify ? "Starting…" : "Start Capped Scan"}
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* Watch Company ATS Modal */}
      {watchModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-xs">
          <form onSubmit={(e) => void handleWatchSubmit(e)} className="w-full max-w-md space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Watch Company Career Page / ATS ($0)</h2>
                <p className="text-[11px] text-slate-500">Auto-detects Greenhouse, Lever, Ashby, SmartRecruiters, Workable, or JSON-LD.</p>
              </div>
              <button type="button" onClick={() => setWatchModalOpen(false)} className="text-slate-400 hover:text-slate-800">
                <X size={16} />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="mb-1 block font-medium text-slate-700">Company Name</label>
                <input
                  type="text"
                  required
                  value={watchName}
                  onChange={(e) => setWatchName(e.target.value)}
                  placeholder="e.g. Cloudflare, CrowdStrike, HDFC Bank"
                  className="h-9 w-full rounded-lg border border-slate-200 px-3"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700">ATS Board URL or Career Page URL</label>
                <input
                  type="url"
                  required
                  value={watchUrl}
                  onChange={(e) => setWatchUrl(e.target.value)}
                  placeholder="https://boards.greenhouse.io/company or https://jobs.lever.co/company"
                  className="h-9 w-full rounded-lg border border-slate-200 px-3"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700">Primary Region</label>
                <select value={watchCountry} onChange={(e) => setWatchCountry(e.target.value)} className="h-9 w-full rounded-lg border border-slate-200 px-2.5">
                  <option value="US">United States</option>
                  <option value="IN">India</option>
                  <option value="UK">United Kingdom</option>
                  <option value="ID">Indonesia</option>
                  <option value="GLOBAL">Global</option>
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setWatchModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={watchBusy} className="bg-slate-900 text-white">
                {watchBusy ? "Saving…" : "Save to Free Watchlist"}
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* Sources & Role Taxonomy Modal */}
      {sourcesOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-xs">
          <div className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Hiring Radar Platforms, Keys & Role Coverage</h2>
                <p className="text-[11px] text-slate-500">
                  Integrations — Apify: {integrations.apify ? "Connected" : "Missing"} · Serper: {integrations.serper ? "Connected" : "Missing"} · USAJOBS: {integrations.usajobs ? "Connected" : "Missing"} · Groq LLM: {integrations.llm ? "Connected" : "Missing"}
                </p>
              </div>
              <button type="button" onClick={() => setSourcesOpen(false)} className="text-slate-400 hover:text-slate-800">
                <X size={16} />
              </button>
            </div>

            <div className="space-y-5 overflow-y-auto p-5 text-xs">
              {taxonomyMeta && (
                <div>
                  <h3 className="mb-2 font-semibold text-slate-800">12 Tracked Role Families ({taxonomyMeta.totalRoles} Titles)</h3>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {taxonomyMeta.families.map((f) => (
                      <div key={f.key} className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5">
                        <span className="truncate font-medium text-slate-700">{f.label}</span>
                        <span className="rounded bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">{f.count}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <h3 className="mb-2 font-semibold text-slate-800">Configured Collectors ({sources.length})</h3>
                <div className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                  {sources.map((src) => (
                    <div key={src.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-slate-900">{src.name}</span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                              src.is_free_source ? "bg-emerald-50 text-emerald-700" : "bg-blue-50 text-blue-700"
                            }`}
                          >
                            {src.is_free_source ? "Free ($0)" : src.actor_id || "API Key"}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500">
                          {src.platform_label} · {src.country_focus}
                          {src.last_error ? ` · Error: ${src.last_error}` : ""}
                        </p>
                      </div>
                      {canDelete ? (
                        <button
                          type="button"
                          onClick={() => void toggleSourceActive(src)}
                          className={`rounded-md border px-2.5 py-1 text-[11px] font-medium ${
                            src.is_active ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-slate-200 bg-slate-100 text-slate-500"
                          }`}
                        >
                          {src.is_active ? "Active" : "Paused"}
                        </button>
                      ) : (
                        <span className="text-[11px] text-slate-500">{src.is_active ? "Active" : "Paused"}</span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
