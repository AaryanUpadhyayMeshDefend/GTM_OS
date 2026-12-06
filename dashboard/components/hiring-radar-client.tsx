"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  Bookmark,
  BriefcaseBusiness,
  ChevronLeft,
  ChevronRight,
  Check,
  Clock,
  Copy,
  ExternalLink,
  Eye,
  LoaderCircle,
  MapPin,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Tag,
  Trash2,
  UserCheck,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { MeshDefendLoader } from "@/components/meshdefend-loader";
import {
  CompactOutreachClaimButton,
  OutreachLockBadge,
  useOutreachLocksMap,
} from "@/components/outreach-lock-badge";
import { TeamCollabPanel } from "@/components/team-collab-panel";
import { PET_SPOTLIGHT_RING_CLASS, usePetUrlSync, useWorkspacePetOptional } from "@/components/workspace-pet-context";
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

function safeExternalUrl(rawUrl?: string | null): string | undefined {
  if (!rawUrl) return undefined;
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : undefined;
  } catch {
    return undefined;
  }
}

type HiringTab = "feed" | "saved" | "companies" | "sources";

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
  c_suite: "border-rose-200 dark:border-rose-500/25 bg-rose-50 dark:bg-rose-500/12 text-rose-800 dark:text-rose-300",
  vp_head: "border-amber-200 dark:border-amber-500/25 bg-amber-50 dark:bg-amber-500/12 text-amber-900 dark:text-amber-200",
  director_gm: "border-indigo-200 dark:border-indigo-500/30 bg-indigo-50 dark:bg-indigo-500/12 text-indigo-800 dark:text-indigo-200",
  manager_lead: "border-sky-200 dark:border-sky-500/25 bg-sky-50 dark:bg-sky-500/12 text-sky-800 dark:text-sky-300",
  architect_specialist: "border-slate-200 dark:border-zinc-800 bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300",
};

const SIGNAL_KIND_CLASS: Record<string, string> = {
  job_listing: "border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] text-slate-700 dark:text-zinc-300",
  linkedin_hiring_post: "border-indigo-200 dark:border-indigo-500/30 bg-indigo-50 dark:bg-indigo-500/12 text-indigo-800 dark:text-indigo-200",
  x_hiring_post: "border-slate-300 dark:border-zinc-700 bg-slate-100 dark:bg-zinc-800 text-slate-800 dark:text-zinc-200",
  career_page_job: "border-emerald-200 dark:border-emerald-500/25 bg-emerald-50 dark:bg-emerald-500/12 text-emerald-800 dark:text-emerald-300",
  exec_hire_news: "border-violet-200 dark:border-violet-500/25 bg-violet-50 dark:bg-violet-500/12 text-violet-800 dark:text-violet-300",
};

const PLATFORM_OPTIONS: Array<[string, string]> = [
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
  ["smartrecruiters", "SmartRecruiters"],
  ["workable", "Workable"],
  ["workday", "Workday"],
  ["usajobs", "USAJOBS"],
  ["arbeitnow", "Arbeitnow"],
  ["remotive", "Remotive"],
  ["jobicy", "Jobicy"],
  ["hacker_news", "Hacker News"],
  ["wellfound", "Wellfound"],
  ["google_news", "Exec News"],
  ["x_twitter", "X / Twitter"],
  ["web_search", "Web / ATS"],
];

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
    throw new Error(
      res.status >= 500
        ? "Backend unavailable. Check server & database connection."
        : `Unexpected response (HTTP ${res.status}).`,
    );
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
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(d);
}

function stripHtmlClean(raw?: string | null): string {
  if (!raw) return "";
  return raw
    .replace(/<[^>]+>/g, " ")
    .replace(/https?:\/\/news\.google\.com\/rss\/articles\/\S+/gi, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanHiringLocation(raw?: string | null): string {
  const cleaned = stripHtmlClean(raw);
  if (!cleaned) return "";
  if (
    cleaned.length > 60 ||
    /(?:\.\.\.|…)\s*$/.test(cleaned) ||
    /\b(?:we are seeking|looking for|responsibilities|support senior-level|apply now|join our|the candidate|experience in)\b/i.test(
      cleaned,
    )
  ) {
    return "";
  }
  return cleaned;
}

function cleanSignalBody(signal: HiringSignal): string {
  const cleaned = stripHtmlClean(signal.body_text);
  if (!cleaned) return "";
  const titleNorm = stripHtmlClean(signal.raw_title).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const bodyNorm = cleaned.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  if (titleNorm.length >= 16 && (bodyNorm === titleNorm || bodyNorm.startsWith(titleNorm.slice(0, 32)))) {
    return "";
  }
  return cleaned;
}

function HighlightSnippet({ text, needle }: { text: string; needle: string }) {
  const clean = stripHtmlClean(text);
  const q = needle.trim();
  if (!q) return <>{clean}</>;
  const idx = clean.toLowerCase().indexOf(q.toLowerCase());
  if (idx < 0) return <>{clean}</>;
  return (
    <>
      {clean.slice(0, idx)}
      <mark className="rounded-[2px] bg-yellow-100 dark:bg-amber-500/18 px-0.5 text-inherit">{clean.slice(idx, idx + q.length)}</mark>
      {clean.slice(idx + q.length)}
    </>
  );
}

function formatHiringMarkdown(signal: HiringSignal): string {
  const lines: string[] = [];
  const primaryUrl = signal.direct_apply_url || signal.canonical_url;
  lines.push(`# Hiring Signal: ${stripHtmlClean(signal.raw_title)}`);
  lines.push("");
  lines.push(`- **Company**: ${signal.company_name}`);
  lines.push(`- **Role Family / Seniority**: ${ROLE_FAMILY_LABELS[signal.role_family] || signal.role_family} · ${SENIORITY_LABELS[signal.seniority_tier] || signal.seniority_tier}`);
  lines.push(`- **Signal Type**: ${SIGNAL_KIND_LABELS[signal.signal_kind] || signal.signal_kind}`);
  lines.push(`- **Location / Work Mode**: ${signal.location_raw || signal.country_code || "Unspecified"} · ${signal.work_mode}`);
  lines.push(`- **Posted**: ${formatDate(signal.posted_at || signal.first_seen_at)}`);
  if (primaryUrl) lines.push(`- **Source**: ${primaryUrl}`);
  lines.push("");
  if (signal.gtm_fit_angle) {
    lines.push("## MeshDefend Signal");
    lines.push(stripHtmlClean(signal.gtm_fit_angle));
    lines.push("");
  }
  if (signal.body_text) {
    lines.push("## Description");
    lines.push(stripHtmlClean(signal.body_text));
    lines.push("");
  }
  return lines.join("\n").trim();
}

export function HiringRadarClient({ canEdit, canDelete, isPreview }: HiringRadarClientProps) {
  const locksMap = useOutreachLocksMap();
  const [activeTab, setActiveTab] = useState<HiringTab>("feed");
  const [signals, setSignals] = useState<HiringSignal[]>([]);
  const [companies, setCompanies] = useState<HiringCompanyRow[]>([]);
  const [kpis, setKpis] = useState<HiringKpis>(EMPTY_KPIS);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [filtering, setFiltering] = useState(false);
  const [notice, setNotice] = useState<{ kind: "error" | "info"; text: string } | null>(null);

  // Filters
  const [q, setQ] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [platform, setPlatform] = useState("all");
  const [signalKind, setSignalKind] = useState("all");
  const [roleFamily, setRoleFamily] = useState("all");
  const [seniority, setSeniority] = useState("all");
  const [country, setCountry] = useState("ALL");
  const [workMode, setWorkMode] = useState("all");
  const [windowDays, setWindowDays] = useState("365");
  const [sort, setSort] = useState("newest");
  const [companyKeyFilter, setCompanyKeyFilter] = useState("");
  const [offset, setOffset] = useState(0);
  const limit = 40;

  // Drawer & Modals
  const [selectedSignal, setSelectedSignal] = useState<HiringSignal | null>(null);
  const [copiedMd, setCopiedMd] = useState(false);
  const [watchModalOpen, setWatchModalOpen] = useState(false);
  const [apifyModalOpen, setApifyModalOpen] = useState(false);
  const [sources, setSources] = useState<HiringSourceRow[]>([]);
  const [runs, setRuns] = useState<HiringRunRow[]>([]);
  const [schedule, setSchedule] = useState<HiringScheduleInfo | null>(null);
  const [baselineRun, setBaselineRun] = useState<Partial<HiringRunRow> | null>(null);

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

  const petCtx = useWorkspacePetOptional();
  const hasLoadedOnceRef = useRef(false);
  const feedSeqRef = useRef(0);
  const rowRefs = useRef<Map<string, HTMLButtonElement | null>>(new Map());
  const [pendingSelectId, setPendingSelectId] = useState<string | null>(null);

  usePetUrlSync((sp) => {
    const qParam = sp.get("q");
    const countryParam = sp.get("country");
    const sortParam = sp.get("sort");
    const tabParam = sp.get("tab") as HiringTab | null;
    const idParam = sp.get("id");
    const hlParam = sp.get("highlight");
    const hasSpotlight = Boolean(idParam || hlParam);
    if (qParam !== null) {
      setQ(qParam);
      setDebouncedQ(qParam.trim());
    } else if (hasSpotlight) {
      setQ("");
      setDebouncedQ("");
    }
    if (countryParam) setCountry(countryParam);
    else if (hasSpotlight) setCountry("ALL");

    if (sortParam && ["newest", "relevance", "seniority", "multi_platform", "company"].includes(sortParam)) {
      setSort(sortParam);
    }
    if (hasSpotlight) {
      setPlatform("all");
      setSignalKind("all");
      setRoleFamily("all");
      setSeniority("all");
      setWorkMode("all");
      setWindowDays("365");
      setCompanyKeyFilter("");
      setOffset(0);
    }
    if (tabParam && ["feed", "companies", "saved"].includes(tabParam)) {
      setActiveTab(tabParam);
    } else if (hasSpotlight && !tabParam) {
      setActiveTab("feed");
    }
    if (idParam) {
      setPendingSelectId(idParam);
    }
  });

  useEffect(() => {
    if (!pendingSelectId) return;
    const found = signals.find((s) => s.id === pendingSelectId);
    if (found) {
      setSelectedSignal(found);
      setPendingSelectId(null);
      return;
    }
    if (loading) return;
    let cancelled = false;
    void apiJson<{ signal: HiringSignal }>(`/api/hiring-radar/${encodeURIComponent(pendingSelectId)}`)
      .then((res) => {
        if (cancelled || !res?.signal) return;
        setSignals((prev) => (prev.some((s) => s.id === res.signal.id) ? prev : [res.signal, ...prev]));
        setSelectedSignal(res.signal);
        setPendingSelectId(null);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [pendingSelectId, signals, loading]);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedQ(q.trim());
      setOffset(0);
    }, 260);
    return () => clearTimeout(t);
  }, [q]);

  const loadFeed = useCallback(
    async (opts?: { silent?: boolean }) => {
      const seq = ++feedSeqRef.current;
      if (!opts?.silent) {
        if (!hasLoadedOnceRef.current) setLoading(true);
        else setFiltering(true);
      }
      try {
        const sp = new URLSearchParams();
        if (debouncedQ) sp.set("q", debouncedQ);
        if (platform !== "all") sp.set("platform", platform);
        if (signalKind !== "all") sp.set("signalKind", signalKind);
        if (roleFamily !== "all") sp.set("roleFamily", roleFamily);
        if (seniority !== "all") sp.set("seniority", seniority);
        if (country !== "ALL") sp.set("country", country);
        if (workMode !== "all") sp.set("workMode", workMode);
        sp.set("windowDays", windowDays);
        if (sort !== "newest") sp.set("sort", sort);
        if (activeTab === "saved") sp.set("savedOnly", "true");
        if (companyKeyFilter) sp.set("companyKey", companyKeyFilter);
        if (offset === 0 && typeof window !== "undefined") {
          const urlSp = new URLSearchParams(window.location.search);
          const pinIds = Array.from(
            new Set(
              [urlSp.get("id") || "", ...(urlSp.get("highlight") || "").split(",")]
                .map((s) => s.trim())
                .filter(Boolean),
            ),
          ).slice(0, 12);
          if (pinIds.length > 0) sp.set("pin_ids", pinIds.join(","));
        }
        sp.set("limit", String(limit));
        sp.set("offset", String(offset));

        const data = await apiJson<{ signals: HiringSignal[]; total: number; kpis: HiringKpis }>(
          `/api/hiring-radar?${sp.toString()}`,
        );
        if (seq !== feedSeqRef.current) return;
        setSignals(data.signals ?? []);
        setTotal(data.total ?? 0);
        setKpis(data.kpis ?? EMPTY_KPIS);
        hasLoadedOnceRef.current = true;
      } catch (err) {
        if (seq !== feedSeqRef.current) return;
        if (!opts?.silent) {
          setNotice({
            kind: "error",
            text: err instanceof Error ? err.message : "Could not load Hiring Radar feed.",
          });
        }
      } finally {
        if (seq === feedSeqRef.current) {
          setLoading(false);
          setFiltering(false);
        }
      }
    },
    [
      debouncedQ,
      platform,
      signalKind,
      roleFamily,
      seniority,
      country,
      workMode,
      windowDays,
      sort,
      activeTab,
      companyKeyFilter,
      offset,
    ],
  );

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
      const [srcData, runsData] = await Promise.all([
        apiJson<{ sources: HiringSourceRow[] }>("/api/hiring-radar/sources"),
        apiJson<{ runs: HiringRunRow[]; schedule?: HiringScheduleInfo; backfillRun?: Partial<HiringRunRow> | null }>("/api/hiring-radar/runs"),
      ]);
      setSources(srcData.sources ?? []);
      setRuns(runsData.runs ?? []);
      setSchedule(runsData.schedule ?? null);
      setBaselineRun(runsData.backfillRun ?? null);
    } catch {
      // non-fatal
    }
  }, []);

  useEffect(() => {
    if (activeTab === "companies") {
      void loadCompanies();
      return;
    }
    if (activeTab === "sources") {
      void loadMeta();
      return;
    }
    void loadFeed();
  }, [activeTab, loadFeed, loadCompanies, loadMeta]);

  useEffect(() => {
    void loadMeta();
  }, [loadMeta]);

  useEffect(() => {
    if (!selectedSignal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSelectedSignal(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedSignal]);

  const activeRun = runs.find((r) => r.status === "QUEUED" || r.status === "RUNNING");
  useEffect(() => {
    if (!activeRun) return;
    const timer = setInterval(() => {
      void loadMeta();
      void loadFeed({ silent: true });
    }, 4000);
    return () => clearInterval(timer);
  }, [activeRun, loadMeta, loadFeed]);

  async function runFreeSync() {
    setSyncingFree(true);
    setNotice(null);
    try {
      const res = await apiJson<{ saved: number; deduped?: number; errors?: string[] }>("/api/hiring-radar/sync", {
        method: "POST",
        body: JSON.stringify({ mode: "free_all" }),
      });
      if (res.errors?.length) {
        setNotice({ kind: "error", text: `Free sync finished with warnings (${res.saved} saved): ${res.errors[0]}` });
      } else {
        setNotice({ kind: "info", text: `Free sync complete: ${res.saved} new, ${res.deduped ?? 0} merged.` });
      }
      await Promise.all([loadFeed({ silent: true }), loadMeta(), activeTab === "companies" ? loadCompanies() : Promise.resolve()]);
    } catch (err) {
      setNotice({ kind: "error", text: err instanceof Error ? err.message : "Sync failed." });
    } finally {
      setSyncingFree(false);
    }
  }

  async function runOneTimeYearBaseline() {
    setSyncingApify(true);
    setNotice(null);
    try {
      const res = await apiJson<{ status: string; saved?: number }>("/api/hiring-radar/sync", {
        method: "POST",
        body: JSON.stringify({ mode: "one_time_backfill" }),
      });
      setNotice({
        kind: "info",
        text:
          res.status === "QUEUED"
            ? "One-time 1-Year History + Active Hiring scrape started; daily auto-sync handles new hiring afterward."
            : `1-Year Baseline ${res.status}: ${res.saved ?? 0} saved.`,
      });
      await Promise.all([loadMeta(), loadFeed({ silent: true })]);
    } catch (err) {
      setNotice({ kind: "error", text: err instanceof Error ? err.message : "Could not start 1-year baseline." });
    } finally {
      setSyncingApify(false);
    }
  }

  async function runApifySync(e: FormEvent) {
    e.preventDefault();
    setSyncingApify(true);
    setNotice(null);
    try {
      await apiJson<{ status: string }>("/api/hiring-radar/sync", {
        method: "POST",
        body: JSON.stringify({
          mode: apifyMode,
          hoursOld: apifyHoursOld,
          maxResults: apifyMaxResults,
          includeExecBatches: apifyExecBatches,
        }),
      });
      setApifyModalOpen(false);
      await Promise.all([loadMeta(), loadFeed({ silent: true })]);
    } catch (err) {
      setNotice({ kind: "error", text: err instanceof Error ? err.message : "Scan failed." });
    } finally {
      setSyncingApify(false);
    }
  }

  async function handleToggleSave(signal: HiringSignal) {
    if (!canEdit) return;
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
      void loadFeed({ silent: true });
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
      const remainingCount = signals.length - 1;
      setSignals((prev) =>
        triageStatus === "dismissed"
          ? prev.filter((s) => s.id !== signalId)
          : prev.map((s) => (s.id === signalId ? { ...s, triage_status: triageStatus } : s)),
      );
      if (selectedSignal?.id === signalId) {
        if (triageStatus === "dismissed") setSelectedSignal(null);
        else setSelectedSignal({ ...selectedSignal, triage_status: triageStatus });
      }
      if (triageStatus === "dismissed") {
        if (remainingCount <= 0 && offset > 0) {
          setOffset(Math.max(0, offset - limit));
        } else {
          void loadFeed({ silent: true });
        }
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
      await apiJson("/api/hiring-radar/companies/watch", {
        method: "POST",
        body: JSON.stringify({
          companyName: watchName.trim(),
          atsUrlOrDomain: watchUrl.trim(),
          hqCountry: watchCountry,
          isWatched: true,
        }),
      });
      setWatchName("");
      setWatchUrl("");
      setWatchModalOpen(false);
      await Promise.all([loadFeed({ silent: true }), loadCompanies()]);
    } catch (err) {
      setNotice({ kind: "error", text: err instanceof Error ? err.message : "Failed to watch company." });
    } finally {
      setWatchBusy(false);
    }
  }

  async function handleQuickWatchCompany(signal: HiringSignal) {
    try {
      const candidateUrl = signal.direct_apply_url || signal.canonical_url || "";
      const isDirectAtsBoard =
        /(?:greenhouse\.io|lever\.co|ashbyhq\.com|smartrecruiters\.com|workable\.com|myworkdayjobs\.com|myworkdaysite\.com)/i.test(
          candidateUrl,
        );
      await apiJson("/api/hiring-radar/companies/watch", {
        method: "POST",
        body: JSON.stringify({
          companyName: signal.company_name,
          atsUrlOrDomain: !signal.company_watched && isDirectAtsBoard ? candidateUrl : "",
          hqCountry: signal.country_code,
          isWatched: !signal.company_watched,
        }),
      });
      setSignals((prev) =>
        prev.map((s) =>
          s.company_key === signal.company_key ? { ...s, company_watched: !signal.company_watched } : s,
        ),
      );
      if (selectedSignal?.id === signal.id) {
        setSelectedSignal({ ...selectedSignal, company_watched: !signal.company_watched });
      }
    } catch (err) {
      setNotice({ kind: "error", text: err instanceof Error ? err.message : "Could not toggle watchlist." });
    }
  }

  async function handleDeleteSignal(signalId: string) {
    try {
      await apiJson(`/api/hiring-radar/${signalId}`, { method: "DELETE" });
      const remainingCount = signals.length - 1;
      setSignals((prev) => prev.filter((s) => s.id !== signalId));
      if (selectedSignal?.id === signalId) setSelectedSignal(null);
      if (remainingCount <= 0 && offset > 0) {
        setOffset(Math.max(0, offset - limit));
      } else {
        void loadFeed({ silent: true });
      }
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

  async function handleCopySignalMarkdown(signal: HiringSignal) {
    const md = formatHiringMarkdown(signal);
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
      setTimeout(() => setCopiedMd(false), 2000);
    } catch {
      setNotice({ kind: "error", text: "Clipboard copy failed — browser denied permission." });
    }
  }

  const hasActiveFilters = useMemo(
    () =>
      Boolean(
        debouncedQ ||
          platform !== "all" ||
          signalKind !== "all" ||
          roleFamily !== "all" ||
          seniority !== "all" ||
          country !== "ALL" ||
          workMode !== "all" ||
          windowDays !== "365" ||
          sort !== "newest" ||
          companyKeyFilter,
      ),
    [debouncedQ, platform, signalKind, roleFamily, seniority, country, workMode, windowDays, sort, companyKeyFilter],
  );

  const resetFilters = () => {
    setQ("");
    setDebouncedQ("");
    setPlatform("all");
    setSignalKind("all");
    setRoleFamily("all");
    setSeniority("all");
    setCountry("ALL");
    setWorkMode("all");
    setWindowDays("365");
    setSort("newest");
    setCompanyKeyFilter("");
    setOffset(0);
  };

  const activeSourcesCount = useMemo(() => sources.filter((s) => s.is_active).length, [sources]);

  return (
    <div className="flex flex-col bg-[#F9FAFB] dark:bg-[#09090B] px-3 py-2.5 sm:px-5 sm:py-3 lg:h-screen lg:overflow-hidden">
      <div className="mx-auto flex w-full max-w-[1620px] min-h-0 flex-1 flex-col gap-2.5">
        {/* COMPACT SINGLE-ROW EXECUTIVE HEADER (Mirrors Teams & Ask AI — main card covers 80%+) */}
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 dark:border-zinc-800 pb-2.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1
              title="Cyber resilience & executive security hiring signals across job boards, social posts, and company ATS."
              className="text-[15px] font-semibold tracking-tight text-slate-900 dark:text-zinc-100"
            >
              Hiring Radar
            </h1>

            <span aria-hidden="true" className="hidden h-4 w-px bg-slate-200 dark:bg-zinc-800 sm:block" />

            <nav aria-label="Hiring Radar Views" className="flex flex-wrap items-center gap-1 text-xs">
              {[
                { id: "feed" as const, label: "Live Signals" },
                { id: "saved" as const, label: `Saved (${kpis.savedCount})` },
                { id: "companies" as const, label: `Companies (${kpis.activeCompanies})` },
                {
                  id: "sources" as const,
                  label: sources.length > 0 ? `Sources (${activeSourcesCount}/${sources.length})` : "Sources",
                },
              ].map((t) => {
                const active = activeTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(t.id);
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

            <span
              title="New hiring signals auto-sync daily"
              className="hidden 2xl:inline-flex items-center gap-1.5 rounded-full border border-slate-200/80 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 py-0.5 text-[11px] text-slate-500 dark:text-zinc-400"
            >
              <span
                className={`size-1.5 rounded-full ${
                  schedule?.freeAutoEnabled !== false ? "bg-emerald-500" : "bg-slate-300 dark:bg-zinc-700"
                }`}
              />
              <span>Auto-Sync {schedule?.freeDailyAt || "06:30 IST"}</span>
            </span>

            {companyKeyFilter && (
              <button
                type="button"
                onClick={() => {
                  setCompanyKeyFilter("");
                  setOffset(0);
                }}
                className="inline-flex h-7 items-center gap-1 rounded-full border border-indigo-200 dark:border-indigo-500/30 bg-indigo-50 dark:bg-indigo-500/12 px-2.5 text-[11px] font-medium text-indigo-800 dark:text-indigo-200"
              >
                Company filtered <X size={11} />
              </button>
            )}
          </div>

          {canEdit && (
            <div className="flex flex-wrap items-center gap-1.5">
              {(!baselineRun || baselineRun.status === "FAILED") && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void runOneTimeYearBaseline()}
                  disabled={syncingApify || Boolean(activeRun)}
                  className="h-8 gap-1 border-indigo-200 dark:border-indigo-500/30 bg-indigo-50/70 dark:bg-indigo-500/12 px-2.5 text-xs font-medium text-indigo-800 dark:text-indigo-200 hover:bg-indigo-100 dark:hover:bg-indigo-500/25"
                >
                  <Sparkles size={12} />
                  1Y Sync
                </Button>
              )}
              <Button
                variant="outline"
                size="sm"
                onClick={() => setWatchModalOpen(true)}
                className="h-8 gap-1.5 bg-white dark:bg-[#111114] px-2.5 text-xs"
              >
                <Plus size={13} /> Watch ATS
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void runFreeSync()}
                disabled={syncingFree}
                className="h-8 gap-1.5 bg-white dark:bg-[#111114] px-2.5 text-xs"
              >
                {syncingFree ? <LoaderCircle size={13} className="animate-spin" /> : <RefreshCw size={13} />}
                Sync Free
              </Button>
              <Button
                size="sm"
                onClick={() => setApifyModalOpen(true)}
                disabled={syncingApify || Boolean(activeRun)}
                className="h-8 gap-1.5 bg-slate-950 dark:bg-white px-3 text-xs text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200"
              >
                {activeRun ? <LoaderCircle size={13} className="animate-spin" /> : <Sparkles size={13} />}
                {activeRun ? `Scanning (${activeRun.status})…` : "Scan Job Boards"}
              </Button>
            </div>
          )}
        </header>

        {isPreview && (
          <div className="shrink-0 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-3 py-1.5 text-xs text-slate-600 dark:text-zinc-400">
            Preview mode — sign in to save signals or run scans.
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

        {/* COMPACT 1-LINE KPI STRIP (Maximizes Main Table Space) */}
        <section aria-label="Hiring Summary Counters" className="grid shrink-0 grid-cols-2 gap-2 lg:grid-cols-4">
          <button
            type="button"
            onClick={() => {
              setActiveTab("feed");
              setSeniority(seniority === "c_suite,vp_head" ? "all" : "c_suite,vp_head");
              setOffset(0);
            }}
            className={`flex items-center justify-between gap-2 rounded-lg border bg-white dark:bg-[#111114] px-3 py-1.5 text-left transition-all hover:border-indigo-400 ${
              activeTab === "feed" && (seniority === "c_suite,vp_head" || seniority === "c_suite")
                ? "border-indigo-600 ring-1 ring-indigo-500/30"
                : "border-slate-200/85 dark:border-zinc-800"
            }`}
          >
            <span className="truncate text-[11px] font-medium text-slate-500 dark:text-zinc-400">Executive &amp; VP</span>
            <span className="flex items-baseline gap-1.5 shrink-0">
              <span className="text-sm font-semibold tabular-nums text-indigo-900 dark:text-indigo-200">
                {kpis.cSuiteAndVp.toLocaleString()}
              </span>
              <span className="hidden xl:inline text-[10px] text-slate-400 dark:text-zinc-500">C-Suite/VP</span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab("feed");
              setSeniority("all");
              setOffset(0);
            }}
            className={`flex items-center justify-between gap-2 rounded-lg border bg-white dark:bg-[#111114] px-3 py-1.5 text-left transition-all hover:border-slate-400 dark:hover:border-zinc-600 ${
              activeTab === "feed" && seniority === "all"
                ? "border-slate-900 ring-1 ring-slate-900/20 dark:border-zinc-600"
                : "border-slate-200/85 dark:border-zinc-800"
            }`}
          >
            <span className="truncate text-[11px] font-medium text-slate-500 dark:text-zinc-400">Active openings</span>
            <span className="flex items-baseline gap-1.5 shrink-0">
              <span className="text-sm font-semibold tabular-nums text-slate-900 dark:text-zinc-100">
                {kpis.totalActive.toLocaleString()}
              </span>
              <span className="hidden xl:inline text-[10px] text-slate-400 dark:text-zinc-500">{kpis.new24h} new</span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("companies")}
            className={`flex items-center justify-between gap-2 rounded-lg border bg-white dark:bg-[#111114] px-3 py-1.5 text-left transition-all hover:border-emerald-400 ${
              activeTab === "companies"
                ? "border-emerald-600 ring-1 ring-emerald-500/30"
                : "border-slate-200/85 dark:border-zinc-800"
            }`}
          >
            <span className="truncate text-[11px] font-medium text-slate-500 dark:text-zinc-400">Hiring companies</span>
            <span className="flex items-baseline gap-1.5 shrink-0">
              <span className="text-sm font-semibold tabular-nums text-emerald-800 dark:text-emerald-300">
                {kpis.activeCompanies.toLocaleString()}
              </span>
              <span className="hidden xl:inline text-[10px] text-slate-400 dark:text-zinc-500">{kpis.hiringPosts} posts</span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab("saved");
              setOffset(0);
            }}
            className={`flex items-center justify-between gap-2 rounded-lg border bg-white dark:bg-[#111114] px-3 py-1.5 text-left transition-all hover:border-amber-400 ${
              activeTab === "saved"
                ? "border-amber-600 ring-1 ring-amber-500/30"
                : "border-slate-200/85 dark:border-zinc-800"
            }`}
          >
            <span className="truncate text-[11px] font-medium text-slate-500 dark:text-zinc-400">Saved &amp; watched</span>
            <span className="flex items-baseline gap-1.5 shrink-0">
              <span className="text-sm font-semibold tabular-nums text-amber-800 dark:text-amber-300">
                {kpis.savedCount.toLocaleString()}
              </span>
              <span className="hidden xl:inline text-[10px] text-slate-400 dark:text-zinc-500">{kpis.watchedCompanies} ATS</span>
            </span>
          </button>
        </section>

        {/* MAIN CARD CONTAINER (80%+ Viewport Coverage with Internal Scroll) */}
        {activeTab === "feed" || activeTab === "saved" ? (
          <section
            aria-label="Hiring signals table"
            className="flex min-h-[460px] flex-1 flex-col overflow-hidden rounded-xl border border-slate-200/85 dark:border-zinc-800 bg-white dark:bg-[#111114] shadow-[0_1px_2px_rgba(15,23,42,0.03)] lg:min-h-0"
          >
            {/* Unified Compact Filter Bar inside Top of Main Card */}
            <div className="shrink-0 space-y-2 border-b border-slate-100 dark:border-zinc-800/80 px-3 py-2">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setSignalKind("all");
                      setWindowDays("365");
                      setOffset(0);
                    }}
                    className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                      signalKind === "all" && windowDays === "365"
                        ? "border-slate-900 dark:border-white bg-slate-900 dark:bg-white text-white dark:text-zinc-950"
                        : "border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800"
                    }`}
                  >
                    Active + 1Y History
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSignalKind("active_openings");
                      setWindowDays("14");
                      setOffset(0);
                    }}
                    className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                      signalKind === "active_openings"
                        ? "border-emerald-700 bg-emerald-700 text-white"
                        : "border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800"
                    }`}
                  >
                    Active Openings Only
                  </button>
                </div>

                <div className="relative min-w-[200px] flex-1">
                  <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-zinc-500" />
                  <input
                    type="text"
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                    placeholder="Search company, role, tech stack..."
                    className="h-8 w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-[#17171B] pl-8 pr-2.5 text-xs focus:border-indigo-500 focus:bg-white dark:focus:bg-[#111114] focus:outline-none"
                  />
                </div>

                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] text-slate-500 dark:text-zinc-400 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                  >
                    <RotateCcw size={11} /> Clear
                  </button>
                )}

                {total > 0 && (
                  <div className="ml-auto flex items-center gap-2 text-[11px] text-slate-500 dark:text-zinc-400">
                    <span>
                      <strong className="font-semibold text-slate-900 dark:text-zinc-100">
                        {(offset + 1).toLocaleString()}–{Math.min(total, offset + signals.length).toLocaleString()}
                      </strong>{" "}
                      / {total.toLocaleString()}
                    </span>
                    {total > limit && (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={offset === 0}
                          onClick={() => setOffset(Math.max(0, offset - limit))}
                          aria-label="Previous page"
                          className="grid size-6.5 place-items-center rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] disabled:opacity-40"
                        >
                          <ChevronLeft size={12} />
                        </button>
                        <button
                          type="button"
                          disabled={offset + limit >= total}
                          onClick={() => setOffset(offset + limit)}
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
                <select
                  aria-label="Filter by role family"
                  value={roleFamily}
                  onChange={(e) => {
                    setRoleFamily(e.target.value);
                    setOffset(0);
                  }}
                  className="h-7.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 text-[11.5px]"
                >
                  <option value="all">All Role Families</option>
                  {Object.entries(ROLE_FAMILY_LABELS).map(([k, lbl]) => (
                    <option key={k} value={k}>
                      {lbl}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter by seniority"
                  value={seniority}
                  onChange={(e) => {
                    setSeniority(e.target.value);
                    setOffset(0);
                  }}
                  className="h-7.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 text-[11.5px]"
                >
                  <option value="all">All Seniority</option>
                  <option value="c_suite,vp_head">Executive &amp; VP</option>
                  {Object.entries(SENIORITY_LABELS).map(([k, lbl]) => (
                    <option key={k} value={k}>
                      {lbl}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter by platform"
                  value={platform}
                  onChange={(e) => {
                    setPlatform(e.target.value);
                    setOffset(0);
                  }}
                  className="h-7.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 text-[11.5px]"
                >
                  {PLATFORM_OPTIONS.map(([id, label]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter by signal type"
                  value={signalKind}
                  onChange={(e) => {
                    setSignalKind(e.target.value);
                    setOffset(0);
                  }}
                  className="h-7.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 text-[11.5px]"
                >
                  <option value="active_openings">Active Hiring Only</option>
                  <option value="all">All (incl. Exec News)</option>
                  <option value="job_listing">Job Listings</option>
                  <option value="linkedin_hiring_post">LinkedIn Posts</option>
                  <option value="career_page_job">Company ATS</option>
                  <option value="x_hiring_post">X Posts</option>
                  <option value="exec_hire_news">Exec Hire News</option>
                </select>

                <select
                  aria-label="Filter by country"
                  value={country}
                  onChange={(e) => {
                    setCountry(e.target.value);
                    setOffset(0);
                  }}
                  className="h-7.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 text-[11.5px]"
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
                  aria-label="Filter by work mode"
                  value={workMode}
                  onChange={(e) => {
                    setWorkMode(e.target.value);
                    setOffset(0);
                  }}
                  className="h-7.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 text-[11.5px]"
                >
                  <option value="all">Any Work Mode</option>
                  <option value="remote">Remote</option>
                  <option value="hybrid">Hybrid</option>
                  <option value="onsite">On-site</option>
                </select>

                <select
                  aria-label="Filter by time window"
                  value={windowDays}
                  onChange={(e) => {
                    setWindowDays(e.target.value);
                    setOffset(0);
                  }}
                  className="h-7.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 text-[11.5px]"
                >
                  <option value="1">Last 24h</option>
                  <option value="7">Last 7d</option>
                  <option value="14">Last 14d</option>
                  <option value="30">Last 30d</option>
                  <option value="90">Last 90d</option>
                  <option value="365">Last 1 Year</option>
                  <option value="0">All Time</option>
                </select>

                <select
                  aria-label="Sort order"
                  value={sort}
                  onChange={(e) => {
                    setSort(e.target.value);
                    setOffset(0);
                  }}
                  className="h-7.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 text-[11.5px]"
                >
                  <option value="newest">Sort: Newest</option>
                  <option value="relevance">Sort: Relevance</option>
                  <option value="seniority">Sort: Seniority</option>
                  <option value="multi_platform">Sort: Multi-Platform</option>
                  <option value="company">Sort: Company A–Z</option>
                </select>
              </div>
            </div>

            {/* SCROLLABLE SIGNALS TABLE FILLING REMAINING CARD HEIGHT */}
            {loading && signals.length === 0 ? (
              <div className="flex flex-1 items-center justify-center p-8">
                <MeshDefendLoader label="Loading hiring signals..." />
              </div>
            ) : signals.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center p-10 text-center text-xs">
                <BriefcaseBusiness size={28} className="mx-auto text-slate-300 dark:text-zinc-600" />
                <p className="mt-2 text-sm font-semibold text-slate-800 dark:text-zinc-200">No hiring signals match these filters</p>
                <p className="mx-auto mt-1 max-w-md text-slate-500 dark:text-zinc-400">
                  Clear filters or run a free ATS/news sync to pull recent openings.
                </p>
                {hasActiveFilters && (
                  <Button size="sm" variant="outline" onClick={resetFilters} className="mt-4">
                    Clear Filters
                  </Button>
                )}
              </div>
            ) : (
              <div className={`min-h-0 flex-1 overflow-auto feed-scrollbar transition-opacity ${filtering ? "opacity-65" : ""}`}>
                <table className="w-full min-w-[920px] table-fixed border-collapse text-left text-xs">
                  <thead className="sticky top-0 z-10 border-b border-slate-100 dark:border-zinc-800/70 bg-[#FAFAFB] dark:bg-[#17171B] text-[10.5px] font-semibold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
                      <tr>
                        <th className="w-[42px] px-2 py-2.5 text-center">Save</th>
                        <th className="w-[175px] xl:w-[195px] px-2.5 py-2.5">Company</th>
                        <th className="w-auto px-3 py-2.5">Role &amp; Hiring Context</th>
                        <th className="w-[126px] px-2.5 py-2.5">Seniority &amp; Family</th>
                        <th className="w-[110px] px-2.5 py-2.5">Source</th>
                        <th className="w-[128px] px-2 py-2.5 whitespace-nowrap">Claim</th>
                        <th className="w-[82px] px-2.5 py-2.5 text-right">Posted</th>
                        <th className="w-[52px] px-2 py-2.5 pr-3 text-center whitespace-nowrap">Link</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/80">
                      {(() => {
                        const hlSet = petCtx?.highlightedIds;
                        const orderedSignals =
                          hlSet && hlSet.size > 0
                            ? [
                                ...signals.filter((s) => hlSet.has(s.id)),
                                ...signals.filter((s) => !hlSet.has(s.id)),
                              ]
                            : signals;
                        return orderedSignals.map((signal, idx) => {
                        const isSelected = selectedSignal?.id === signal.id;
                        const platforms = signal.platforms_seen.length
                          ? signal.platforms_seen
                          : [signal.primary_platform];
                        const cleanSummary =
                          stripHtmlClean(signal.gtm_fit_angle) || cleanSignalBody(signal);
                        const cleanLocation = cleanHiringLocation(signal.location_raw);
                        const metaSubtitle = [
                          signal.country_code,
                          signal.company_industry,
                          cleanLocation,
                        ]
                          .filter(Boolean)
                          .join(" · ");

                        const isSpotlighted = Boolean(petCtx?.highlightedIds.has(signal.id));
                        return (
                          <tr
                            key={signal.id}
                            data-pet-entity-id={signal.id}
                            onClick={(e) => {
                              const target = e.target as HTMLElement | null;
                              if (target?.closest("button,a,input,select")) return;
                              setSelectedSignal(signal);
                            }}
                            className={`cursor-pointer transition-colors duration-150 ${
                              isSpotlighted
                                ? `bg-orange-50/60 dark:bg-orange-950/25 ${PET_SPOTLIGHT_RING_CLASS}`
                                : isSelected
                                  ? "bg-indigo-50/55 dark:bg-indigo-500/12 shadow-[inset_3px_0_0_0_#4f46e5]"
                                  : "bg-white dark:bg-[#111114] hover:bg-slate-50/85 dark:hover:bg-zinc-900/70"
                            }`}
                          >
                            <td className="px-2.5 py-3 align-top text-center">
                              <button
                                type="button"
                                disabled={!canEdit}
                                title={!canEdit ? "Sign in to bookmark signals" : signal.is_saved ? "Unsave signal" : "Save signal"}
                                onClick={() => void handleToggleSave(signal)}
                                aria-label={signal.is_saved ? `Unsave ${signal.company_name}` : `Save ${signal.company_name}`}
                                className="mt-0.5 text-slate-400 dark:text-zinc-500 transition-colors hover:text-amber-500 disabled:cursor-not-allowed disabled:opacity-45"
                              >
                                <Bookmark
                                  size={14}
                                  className={signal.is_saved ? "fill-amber-500 text-amber-500" : ""}
                                />
                              </button>
                            </td>

                            <td className="px-3 py-3 align-top">
                              <button
                                ref={(el) => {
                                  rowRefs.current.set(signal.id, el);
                                }}
                                type="button"
                                onClick={() => setSelectedSignal(signal)}
                                onKeyDown={(e) => {
                                  if (e.key === "ArrowDown" && orderedSignals[idx + 1]) {
                                    e.preventDefault();
                                    rowRefs.current.get(orderedSignals[idx + 1].id)?.focus();
                                  } else if (e.key === "ArrowUp" && orderedSignals[idx - 1]) {
                                    e.preventDefault();
                                    rowRefs.current.get(orderedSignals[idx - 1].id)?.focus();
                                  }
                                }}
                                className="group block w-full rounded text-left outline-none focus:outline-none focus-visible:outline-none"
                              >
                                <div className="flex items-center gap-2">
                                  <div className="grid size-6 shrink-0 place-items-center overflow-hidden rounded border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] text-[10px] font-semibold text-slate-700 dark:text-zinc-300">
                                    {signal.company_logo ? (
                                      <img src={signal.company_logo} alt="" className="size-full object-contain" />
                                    ) : (
                                      signal.company_name.slice(0, 2).toUpperCase()
                                    )}
                                  </div>
                                  <span className="whitespace-normal break-words [overflow-wrap:anywhere] text-[13px] font-semibold leading-[1.35] text-slate-900 dark:text-zinc-100 group-hover:text-indigo-700 dark:group-hover:text-indigo-300 group-hover:underline">
                                    {signal.company_name}
                                  </span>
                                  {signal.company_watched && (
                                    <span className="shrink-0 rounded bg-emerald-50 dark:bg-emerald-500/12 px-1.5 py-0.5 text-[9.5px] font-medium text-emerald-700 dark:text-emerald-300">
                                      Watched
                                    </span>
                                  )}
                                </div>
                                <div className="mt-1 whitespace-normal break-words [overflow-wrap:anywhere] text-[11px] leading-[1.35] text-slate-500 dark:text-zinc-400" title={metaSubtitle}>
                                  {metaSubtitle || "Target Account"}
                                </div>
                              </button>
                            </td>

                            <td className="px-3 py-3 align-top">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-[13px] font-medium leading-snug text-slate-900 dark:text-zinc-100">
                                  <HighlightSnippet text={signal.raw_title} needle={debouncedQ} />
                                </span>
                                {signal.salary_text && (
                                  <span className="rounded bg-emerald-50 dark:bg-emerald-500/12 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800 dark:text-emerald-300">
                                    {signal.salary_text}
                                  </span>
                                )}
                                {signal.work_mode !== "unknown" && (
                                  <span className="rounded bg-slate-100 dark:bg-zinc-800 px-1.5 py-0.5 text-[10px] capitalize text-slate-600 dark:text-zinc-400">
                                    {signal.work_mode}
                                  </span>
                                )}
                              </div>

                              {signal.hiring_manager_name && (
                                <div className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-indigo-800 dark:text-indigo-200">
                                  <UserCheck size={11} />
                                  <span>{signal.hiring_manager_name}</span>
                                </div>
                              )}

                              {cleanSummary && (
                                <p className="mt-1 whitespace-normal break-words [overflow-wrap:anywhere] text-[12px] leading-[1.45] text-slate-600 dark:text-zinc-400">
                                  <HighlightSnippet text={cleanSummary} needle={debouncedQ} />
                                </p>
                              )}

                              {signal.tech_stack_tags.length > 0 && (
                                <div className="mt-1.5 flex flex-wrap gap-1">
                                  {signal.tech_stack_tags.slice(0, 3).map((tag) => (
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

                            <td className="px-2.5 py-3 align-top">
                              <span
                                className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-semibold whitespace-nowrap ${
                                  SENIORITY_BADGE_CLASS[signal.seniority_tier] || "border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] text-slate-700 dark:text-zinc-300"
                                }`}
                              >
                                {SENIORITY_LABELS[signal.seniority_tier] || signal.seniority_tier}
                              </span>
                              <div className="mt-1 whitespace-normal break-words text-[11px] leading-[1.35] text-slate-500 dark:text-zinc-400">
                                {ROLE_FAMILY_LABELS[signal.role_family] || signal.role_family}
                              </div>
                            </td>

                            <td className="px-2.5 py-3 align-top">
                              <span
                                className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap ${
                                  SIGNAL_KIND_CLASS[signal.signal_kind] || "border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] text-slate-700 dark:text-zinc-300"
                                }`}
                              >
                                {SIGNAL_KIND_LABELS[signal.signal_kind] || signal.signal_kind}
                              </span>
                              <div className="mt-1 whitespace-normal break-words text-[11px] leading-[1.35] text-slate-500 dark:text-zinc-400">
                                {platforms.map((p) => PLATFORM_LABELS[p] || p).slice(0, 2).join(", ")}
                              </div>
                            </td>

                            <td className="px-2 py-3 align-top">
                              <CompactOutreachClaimButton
                                company={signal.company_name}
                                sourceEntityType="hiring_signal"
                                sourceEntityId={signal.id}
                                locksMap={locksMap}
                              />
                            </td>

                            <td className="px-2.5 py-3 align-top text-right whitespace-nowrap text-[11px] tabular-nums text-slate-500 dark:text-zinc-400">
                              {formatDate(signal.posted_at || signal.first_seen_at)}
                            </td>

                            <td className="px-2 py-3 pr-3 align-top text-center">
                              {(() => {
                                const postingUrl = safeExternalUrl(signal.direct_apply_url || signal.canonical_url);
                                return postingUrl ? (
                                  <a
                                    href={postingUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="inline-flex rounded p-1.5 text-slate-400 dark:text-zinc-500 hover:bg-slate-100 dark:hover:bg-zinc-800 hover:text-indigo-700 dark:hover:text-indigo-200"
                                    title="Open posting"
                                  >
                                    <ExternalLink size={13} />
                                  </a>
                                ) : (
                                  <span
                                    className="inline-flex rounded p-1.5 text-slate-300 dark:text-zinc-700"
                                    title="No safe external URL"
                                  >
                                    <ExternalLink size={13} />
                                  </span>
                                );
                              })()}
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
        ) : activeTab === "companies" ? (
          /* HIRING COMPANIES TAB (80%+ Viewport Main Card) */
          <section
            aria-label="Hiring companies directory"
            className="flex min-h-[460px] flex-1 flex-col overflow-hidden rounded-xl border border-slate-200/85 dark:border-zinc-800 bg-white dark:bg-[#111114] shadow-[0_1px_2px_rgba(15,23,42,0.03)] lg:min-h-0"
          >
            {companies.length === 0 ? (
              <div className="flex flex-1 items-center justify-center py-12 text-center text-xs text-slate-500 dark:text-zinc-400">
                No hiring companies indexed yet. Run a sync or add a company ATS URL to watch.
              </div>
            ) : (
              <div className="min-h-0 flex-1 overflow-auto feed-scrollbar">
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="sticky top-0 z-10 border-b border-slate-200 dark:border-zinc-800 bg-[#FAFAFB] dark:bg-[#17171B] text-[10.5px] font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                    <tr>
                      <th className="px-4 py-2.5">Company</th>
                      <th className="px-3 py-2.5">Top Seniority</th>
                      <th className="px-3 py-2.5">Recent Roles</th>
                      <th className="px-3 py-2.5">ATS Provider</th>
                      <th className="px-3 py-2.5">Last Signal</th>
                      <th className="px-4 py-2.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/80">
                    {companies.map((c) => (
                      <tr key={c.id} className="bg-white dark:bg-[#111114] hover:bg-slate-50 dark:hover:bg-zinc-900">
                        <td className="px-4 py-3 align-top">
                          <div className="font-semibold text-slate-900 dark:text-zinc-100">{c.display_name}</div>
                          <div className="mt-0.5 text-[11px] text-slate-500 dark:text-zinc-400">
                            {[c.hq_country, c.industry, c.employee_range].filter(Boolean).join(" · ") || "Watched Account"}
                          </div>
                        </td>
                        <td className="px-3 py-3 align-top">
                          {c.highest_seniority ? (
                            <span
                              className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                                SENIORITY_BADGE_CLASS[c.highest_seniority] || ""
                              }`}
                            >
                              {SENIORITY_LABELS[c.highest_seniority] || c.highest_seniority}
                            </span>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="px-3 py-3 align-top text-slate-700 dark:text-zinc-300">
                          <div className="space-y-0.5">
                            {c.recent_roles.slice(0, 2).map((r) => (
                              <div key={r.id} className="max-w-md whitespace-normal break-words leading-[1.35]">
                                {r.title}
                              </div>
                            ))}
                          </div>
                        </td>
                        <td className="px-3 py-3 align-top text-slate-600 dark:text-zinc-400">
                          {c.ats_provider ? `${c.ats_provider} (${c.ats_slug})` : "—"}
                        </td>
                        <td className="px-3 py-3 align-top whitespace-nowrap text-slate-500 dark:text-zinc-400">
                          {formatDate(c.last_signal_at)}
                        </td>
                        <td className="px-4 py-3 align-top text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <CompactOutreachClaimButton
                              company={c.display_name}
                              sourceEntityType="hiring_signal"
                              sourceEntityId={c.id}
                              locksMap={locksMap}
                            />
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setCompanyKeyFilter(c.company_key);
                                setOffset(0);
                                setActiveTab("feed");
                              }}
                              className="h-7 text-[11px]"
                            >
                              View Roles ({c.active_signal_count})
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        ) : (
          /* SOURCES TAB (80%+ Viewport Main Card) */
          <section
            aria-label="Hiring radar sources"
            className="flex min-h-[460px] flex-1 flex-col overflow-hidden rounded-xl border border-slate-200/85 dark:border-zinc-800 bg-white dark:bg-[#111114] shadow-[0_1px_2px_rgba(15,23,42,0.03)] lg:min-h-0"
          >
            <div className="min-h-0 flex-1 overflow-auto feed-scrollbar">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="sticky top-0 z-10 border-b border-slate-200 dark:border-zinc-800 bg-[#FAFAFB] dark:bg-[#17171B] text-[10.5px] font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                  <tr>
                    <th className="px-4 py-2.5">Source</th>
                    <th className="px-3 py-2.5">Platform</th>
                    <th className="px-3 py-2.5">Region</th>
                    <th className="px-3 py-2.5">Cost</th>
                    <th className="px-3 py-2.5">Health</th>
                    <th className="px-4 py-2.5 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/80">
                  {sources.map((src) => (
                    <tr key={src.id} className="bg-white dark:bg-[#111114] hover:bg-slate-50 dark:hover:bg-zinc-900">
                      <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-zinc-100">{src.name}</td>
                      <td className="px-3 py-2.5 text-slate-600 dark:text-zinc-400">{src.platform_label}</td>
                      <td className="px-3 py-2.5 text-slate-600 dark:text-zinc-400">{src.country_focus}</td>
                      <td className="px-3 py-2.5">
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                            src.is_free_source ? "bg-emerald-50 dark:bg-emerald-500/12 text-emerald-700 dark:text-emerald-300" : "bg-indigo-50 dark:bg-indigo-500/12 text-indigo-700 dark:text-indigo-300"
                          }`}
                        >
                          {src.is_free_source ? "Free" : src.actor_id || "API"}
                        </span>
                      </td>
                      <td className="px-3 py-2.5">
                        {src.last_error ? (
                          <div className="max-w-md whitespace-normal break-words text-[11px] leading-[1.35] text-amber-700 dark:text-amber-300" title={src.last_error}>
                            Warning: {src.last_error}
                          </div>
                        ) : (
                          <span className="text-[11px] text-emerald-700 dark:text-emerald-300">
                            {src.last_ok_at ? `Healthy (${formatDate(src.last_ok_at)})` : "Healthy"}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        {canDelete ? (
                          <button
                            type="button"
                            onClick={() => void toggleSourceActive(src)}
                            className={`rounded-full px-2.5 py-1 text-[11px] font-medium ${
                              src.is_active ? "bg-emerald-50 dark:bg-emerald-500/12 text-emerald-700 dark:text-emerald-300" : "bg-slate-100 dark:bg-zinc-800 text-slate-500 dark:text-zinc-400"
                            }`}
                          >
                            {src.is_active ? "Active" : "Paused"}
                          </button>
                        ) : (
                          <span className="text-[11px] text-slate-500 dark:text-zinc-400">{src.is_active ? "Active" : "Paused"}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </div>

      {/* SLIDE-OVER DETAIL DRAWER (Matches Cyber Incidents Drawer) */}
      {selectedSignal && (
        <div
          className="fixed inset-0 z-40 flex justify-end bg-slate-900/35 dark:bg-black/70 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelectedSignal(null);
          }}
        >
          <div className="flex h-full w-full max-w-[780px] flex-col border-l border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] shadow-2xl">
            <div className="shrink-0 border-b border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-5 py-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span
                      className={`rounded border px-1.5 py-0.5 font-semibold ${
                        SENIORITY_BADGE_CLASS[selectedSignal.seniority_tier] || ""
                      }`}
                    >
                      {SENIORITY_LABELS[selectedSignal.seniority_tier] || selectedSignal.seniority_tier}
                    </span>
                    <span className="rounded border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] px-1.5 py-0.5 font-medium text-slate-700 dark:text-zinc-300">
                      {ROLE_FAMILY_LABELS[selectedSignal.role_family] || selectedSignal.role_family}
                    </span>
                    <span
                      className={`rounded border px-1.5 py-0.5 font-medium ${
                        SIGNAL_KIND_CLASS[selectedSignal.signal_kind] || ""
                      }`}
                    >
                      {SIGNAL_KIND_LABELS[selectedSignal.signal_kind] || selectedSignal.signal_kind}
                    </span>
                  </div>

                  <h2 className="mt-1.5 text-base font-semibold leading-snug text-slate-900 dark:text-zinc-100">
                    {stripHtmlClean(selectedSignal.raw_title)}
                  </h2>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-zinc-400">
                    <span className="font-medium text-slate-700 dark:text-zinc-300">{selectedSignal.company_name}</span>
                    {cleanHiringLocation(selectedSignal.location_raw) && (
                      <>
                        <span>·</span>
                        <span className="inline-flex items-center gap-1">
                          <MapPin size={10} /> {cleanHiringLocation(selectedSignal.location_raw)}
                        </span>
                      </>
                    )}
                    <span>·</span>
                    <span>Posted {formatDate(selectedSignal.posted_at || selectedSignal.first_seen_at)}</span>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!canEdit}
                    title={!canEdit ? "Sign in to bookmark signals" : undefined}
                    onClick={() => void handleToggleSave(selectedSignal)}
                    className={`h-8 gap-1 px-2.5 text-xs ${
                      selectedSignal.is_saved ? "border-amber-300 dark:border-amber-500/35 bg-amber-50 dark:bg-amber-500/12 text-amber-900 dark:text-amber-200" : ""
                    }`}
                  >
                    <Bookmark size={13} fill={selectedSignal.is_saved ? "currentColor" : "none"} />
                    {selectedSignal.is_saved ? "Saved" : "Save"}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void handleCopySignalMarkdown(selectedSignal)}
                    className={`h-8 gap-1 px-2.5 text-xs ${
                      copiedMd ? "border-emerald-300 dark:border-emerald-500/35 bg-emerald-50 dark:bg-emerald-500/12 text-emerald-900 dark:text-emerald-200" : ""
                    }`}
                  >
                    {copiedMd ? <Check size={13} /> : <Copy size={13} />}
                    {copiedMd ? "Copied" : "Copy MD"}
                  </Button>
                  {canEdit && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void handleQuickWatchCompany(selectedSignal)}
                      className="h-8 gap-1 px-2.5 text-xs"
                    >
                      <Eye size={13} />
                      {selectedSignal.company_watched ? "Watched" : "Watch ATS"}
                    </Button>
                  )}
                  {(() => {
                    const detailPostingUrl = safeExternalUrl(selectedSignal.direct_apply_url || selectedSignal.canonical_url);
                    return detailPostingUrl ? (
                      <a
                        href={detailPostingUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2.5 text-xs font-medium text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-900"
                      >
                        Open <ExternalLink size={12} />
                      </a>
                    ) : null;
                  })()}
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setSelectedSignal(null)}
                    aria-label="Close detail"
                    className="h-8 px-2"
                  >
                    <X size={15} />
                  </Button>
                </div>
              </div>

              <div className="mt-2.5">
                <OutreachLockBadge
                  company={selectedSignal.company_name}
                  sourceEntityType="hiring_signal"
                  sourceEntityId={selectedSignal.id}
                  onChanged={(lock) =>
                    lock
                      ? locksMap.upsertLock(lock)
                      : locksMap.removeLock(selectedSignal.company_name)
                  }
                />
              </div>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
              {selectedSignal.gtm_fit_angle && (
                <section className="rounded-lg border border-indigo-200/80 dark:border-indigo-500/30 bg-indigo-50/45 dark:bg-indigo-500/10 p-3">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-indigo-900 dark:text-indigo-200">
                    Why MeshDefend Signal
                  </div>
                  <p className="mt-1 leading-relaxed text-slate-800 dark:text-zinc-200">{stripHtmlClean(selectedSignal.gtm_fit_angle)}</p>
                </section>
              )}

              {canEdit && (
                <section className="flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-[#17171B] p-2.5">
                  <span className="mr-1 text-[11px] font-medium text-slate-600 dark:text-zinc-400">Triage:</span>
                  {(["new", "reviewing", "qualified", "outreach_planned", "archived", "dismissed"] as const).map(
                    (st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => void handleTriage(selectedSignal.id, st)}
                        className={`rounded-md border px-2 py-1 text-[11px] font-medium capitalize ${
                          selectedSignal.triage_status === st
                            ? "border-slate-900 dark:border-white bg-slate-900 dark:bg-white text-white dark:text-zinc-950"
                            : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800"
                        }`}
                      >
                        {st.replace("_", " ")}
                      </button>
                    ),
                  )}
                  {canDelete && (
                    <button
                      type="button"
                      onClick={() => void handleDeleteSignal(selectedSignal.id)}
                      className="ml-auto inline-flex items-center gap-1 rounded border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 py-1 text-[11px] text-rose-700 dark:text-rose-300 hover:border-rose-200 hover:bg-rose-50 dark:hover:bg-rose-500/15"
                    >
                      <Trash2 size={11} /> Remove
                    </button>
                  )}
                </section>
              )}

              {cleanSignalBody(selectedSignal) && (
                <section className="space-y-1.5">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                    Role Description &amp; Context
                  </h3>
                  <p className="whitespace-pre-line break-words [overflow-wrap:anywhere] rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50/60 dark:bg-[#17171B] p-3 leading-relaxed text-slate-700 dark:text-zinc-300">
                    {cleanSignalBody(selectedSignal)}
                  </p>
                </section>
              )}

              {selectedSignal.tech_stack_tags.length > 0 && (
                <section className="flex flex-wrap items-center gap-1.5">
                  <Tag size={12} className="text-slate-400 dark:text-zinc-500" />
                  {selectedSignal.tech_stack_tags.map((tag) => (
                    <span
                      key={tag}
                      className="rounded-full border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] px-2.5 py-0.5 text-[11px] text-slate-700 dark:text-zinc-300"
                    >
                      {tag}
                    </span>
                  ))}
                </section>
              )}

              <section className="space-y-2">
                <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                  Observed Sources ({selectedSignal.sources?.length || selectedSignal.platforms_seen.length})
                </h3>
                <div className="space-y-1.5">
                  {(selectedSignal.sources?.length
                    ? selectedSignal.sources
                    : [
                        {
                          platform: selectedSignal.primary_platform,
                          signalKind: selectedSignal.signal_kind,
                          url: selectedSignal.canonical_url,
                          discoveredAt: selectedSignal.first_seen_at,
                        },
                      ]
                  ).map((src, i) => {
                    const safeSrcUrl = safeExternalUrl(src.url);
                    return safeSrcUrl ? (
                      <a
                        key={`${src.url}-${i}`}
                        href={safeSrcUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center justify-between rounded-lg border border-slate-200 dark:border-zinc-800 px-3 py-2 text-xs hover:border-indigo-300 dark:hover:border-indigo-500/40 hover:bg-indigo-50/40"
                      >
                        <span className="font-medium text-slate-800 dark:text-zinc-200">{PLATFORM_LABELS[src.platform] || src.platform}</span>
                        <span className="inline-flex items-center gap-1 text-indigo-700 dark:text-indigo-300">
                          Open link <ExternalLink size={11} />
                        </span>
                      </a>
                    ) : (
                      <div
                        key={`${src.url}-${i}`}
                        className="flex items-center justify-between rounded-lg border border-slate-200 dark:border-zinc-800 px-3 py-2 text-xs text-slate-500 dark:text-zinc-400"
                      >
                        <span className="font-medium text-slate-800 dark:text-zinc-200">{PLATFORM_LABELS[src.platform] || src.platform}</span>
                        <span>No safe URL</span>
                      </div>
                    );
                  })}
                </div>
              </section>

              {selectedSignal.extracted_emails.length > 0 && (
                <div className="rounded-lg border border-amber-200 dark:border-amber-500/25 bg-amber-50/70 dark:bg-amber-500/12 p-3 text-xs text-amber-950 dark:text-amber-100">
                  <strong>Emails in listing:</strong> {selectedSignal.extracted_emails.join(", ")}
                </div>
              )}

              <div className="border-t border-slate-200 dark:border-zinc-800 pt-4">
                <TeamCollabPanel
                  entityType="hiring_signal"
                  entityId={selectedSignal.id}
                  linkUrl="/hiring-radar"
                  itemTitle={`${selectedSignal.company_name} — ${stripHtmlClean(selectedSignal.raw_title)}`}
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Scan Launcher Modal */}
      {apifyModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/35 dark:bg-black/70 p-4">
          <form
            onSubmit={(e) => void runApifySync(e)}
            className="w-full max-w-md space-y-4 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-5 shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-zinc-800/70 pb-3">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">Run Hiring Scan</h2>
              <button type="button" onClick={() => setApifyModalOpen(false)} className="text-slate-400 dark:text-zinc-500 hover:text-slate-800 dark:hover:text-zinc-200">
                <X size={16} />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="mb-1 block font-medium text-slate-700 dark:text-zinc-300">Scan Mode</label>
                <select
                  value={apifyMode}
                  onChange={(e) => setApifyMode(e.target.value as "apify_3day" | "apify_jobs" | "apify_posts" | "all")}
                  className="h-9 w-full rounded-lg border border-slate-200 dark:border-zinc-800 px-2.5"
                >
                  <option value="apify_3day">3-Day Sweep (All Role Batches + LinkedIn Posts)</option>
                  <option value="all">Full Hybrid (Free Sources + Job Boards + LinkedIn)</option>
                  <option value="apify_jobs">Job Boards Only</option>
                  <option value="apify_posts">LinkedIn Hiring Posts Only</option>
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block font-medium text-slate-700 dark:text-zinc-300">Window (Hours)</label>
                  <input
                    type="number"
                    min={1}
                    max={720}
                    value={apifyHoursOld}
                    onChange={(e) => setApifyHoursOld(Number(e.target.value) || 24)}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-zinc-800 px-2.5"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700 dark:text-zinc-300">Max Rows</label>
                  <input
                    type="number"
                    min={10}
                    max={1000}
                    value={apifyMaxResults}
                    onChange={(e) => setApifyMaxResults(Number(e.target.value) || 120)}
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-zinc-800 px-2.5"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] p-2.5">
                <input
                  type="checkbox"
                  checked={apifyExecBatches}
                  onChange={(e) => setApifyExecBatches(e.target.checked)}
                />
                <span>Include C-Suite &amp; IT/ERM Risk batches</span>
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setApifyModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={syncingApify} className="bg-slate-900 dark:bg-white text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200">
                {syncingApify ? "Starting…" : "Start Scan"}
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* Watch Company ATS Modal */}
      {watchModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/35 dark:bg-black/70 p-4">
          <form
            onSubmit={(e) => void handleWatchSubmit(e)}
            className="w-full max-w-md space-y-4 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-5 shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-zinc-800/70 pb-3">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">Watch Company Career Page / ATS</h2>
              <button type="button" onClick={() => setWatchModalOpen(false)} className="text-slate-400 dark:text-zinc-500 hover:text-slate-800 dark:hover:text-zinc-200">
                <X size={16} />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="mb-1 block font-medium text-slate-700 dark:text-zinc-300">Company Name</label>
                <input
                  type="text"
                  required
                  value={watchName}
                  onChange={(e) => setWatchName(e.target.value)}
                  placeholder="e.g. Cloudflare, CrowdStrike, HDFC Bank"
                  className="h-9 w-full rounded-lg border border-slate-200 dark:border-zinc-800 px-3"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700 dark:text-zinc-300">ATS Board URL or Career Page URL</label>
                <input
                  type="url"
                  required
                  value={watchUrl}
                  onChange={(e) => setWatchUrl(e.target.value)}
                  placeholder="https://boards.greenhouse.io/company"
                  className="h-9 w-full rounded-lg border border-slate-200 dark:border-zinc-800 px-3"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700 dark:text-zinc-300">Region</label>
                <select
                  value={watchCountry}
                  onChange={(e) => setWatchCountry(e.target.value)}
                  className="h-9 w-full rounded-lg border border-slate-200 dark:border-zinc-800 px-2.5"
                >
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
              <Button type="submit" size="sm" disabled={watchBusy} className="bg-slate-900 dark:bg-white text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200">
                {watchBusy ? "Saving…" : "Save to Watchlist"}
              </Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
