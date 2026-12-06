"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  CalendarClock,
  Check,
  Clock,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { MeshDefendLoader } from "@/components/meshdefend-loader";
import { triggerNotificationRefresh } from "@/components/notification-bell";
import { PersonalPageHeader } from "@/components/personal-subnav";

type FollowUpSourceKind = "outreach_lock" | "manual";

type FollowUpBucket = "all" | "overdue" | "today" | "upcoming";
type FollowUpSourceGroup = "all" | "claims" | "manual";
type OutreachStage = "claimed" | "contacted" | "replied" | "won" | "closed";

type FollowUpSourceLabel = "Claim" | "Manual";

type ClaimSourceLabel = "Incident" | "RFP" | "Hiring" | "LinkedIn" | "People" | "Web Intel";

type FollowUpBadgeLabel = FollowUpSourceLabel | ClaimSourceLabel;

type FollowUpItem = {
  key: string;
  id: string;
  sourceKind: FollowUpSourceKind;
  sourceLabel: FollowUpSourceLabel;
  claimSourceLabel: ClaimSourceLabel | null;
  sourceGroup: Exclude<FollowUpSourceGroup, "all">;
  title: string;
  company: string;
  note: string;
  dueAt: string;
  bucket: Exclude<FollowUpBucket, "all">;
  linkUrl: string | null;
  claimStatus: "claimed" | "contacted" | "replied" | null;
  createdAt: string;
};

type Counts = {
  all: number;
  overdue: number;
  today: number;
  upcoming: number;
};

type SourceCounts = {
  all: number;
  claims: number;
  manual: number;
};

const SOURCE_BADGE_CLASS: Record<FollowUpBadgeLabel, string> = {
  Incident:
    "border-rose-200/80 bg-rose-50 text-rose-700 dark:border-rose-500/25 dark:bg-rose-500/12 dark:text-rose-300",
  LinkedIn:
    "border-indigo-200/80 bg-[#EEF2FF] text-[#4F46E5] dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300",
  People:
    "border-cyan-200/80 bg-cyan-50 text-cyan-700 dark:border-cyan-500/25 dark:bg-cyan-500/12 dark:text-cyan-300",
  "Web Intel":
    "border-sky-200/80 bg-sky-50 text-sky-700 dark:border-sky-500/25 dark:bg-sky-500/12 dark:text-sky-300",
  Hiring:
    "border-emerald-200/80 bg-emerald-50 text-emerald-700 dark:border-emerald-500/25 dark:bg-emerald-500/12 dark:text-emerald-300",
  RFP:
    "border-orange-200/80 bg-orange-50 text-orange-700 dark:border-orange-500/25 dark:bg-orange-500/12 dark:text-orange-300",
  Claim:
    "border-amber-200/80 bg-amber-50 text-amber-800 dark:border-amber-500/25 dark:bg-amber-500/12 dark:text-amber-300",
  Manual:
    "border-violet-200/80 bg-violet-50 text-violet-700 dark:border-violet-500/30 dark:bg-violet-500/15 dark:text-violet-300",
};

function toLocalDateInput(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function addLocalDays(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return toLocalDateInput(d);
}

function localDateInputToIso(dateStr: string): string {
  const parts = dateStr.split("-").map((v) => Number(v));
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    return new Date(Date.now() + 86_400_000).toISOString();
  }
  const [y, m, d] = parts;
  return new Date(y!, m! - 1, d!, 10, 0, 0, 0).toISOString();
}

function formatDueBadge(dueAtIso: string, bucket: FollowUpItem["bucket"]): {
  label: string;
  className: string;
} {
  const due = new Date(dueAtIso);
  if (Number.isNaN(due.getTime())) {
    return {
      label: "Scheduled",
      className:
        "border-slate-200 bg-slate-50 text-slate-600 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300",
    };
  }

  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startDue = new Date(due.getFullYear(), due.getMonth(), due.getDate()).getTime();
  const diffDays = Math.round((startDue - startToday) / 86_400_000);

  if (bucket === "overdue") {
    const lateDays = Math.max(1, Math.abs(diffDays));
    return {
      label: `${lateDays}d late`,
      className:
        "border-rose-200/80 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300",
    };
  }

  if (bucket === "today") {
    return {
      label: "Today",
      className:
        "border-amber-200/80 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300",
    };
  }

  const label =
    diffDays === 1
      ? "Tomorrow"
      : due.toLocaleDateString("en-US", { month: "short", day: "numeric" });

  return {
    label,
    className:
      "border-slate-200/90 bg-slate-50 text-slate-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300",
  };
}

export function PersonalFollowUpsClient() {
  const [items, setItems] = useState<FollowUpItem[]>([]);
  const [counts, setCounts] = useState<Counts>({ all: 0, overdue: 0, today: 0, upcoming: 0 });
  const [sourceCounts, setSourceCounts] = useState<SourceCounts>({
    all: 0,
    claims: 0,
    manual: 0,
  });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  const [bucket, setBucket] = useState<FollowUpBucket>("all");
  const [sourceGroup, setSourceGroup] = useState<FollowUpSourceGroup>("all");
  const [search, setSearch] = useState("");
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [snoozeKey, setSnoozeKey] = useState<string | null>(null);

  const [addModalOpen, setAddModalOpen] = useState(false);
  const [formTitle, setFormTitle] = useState("");
  const [formCompany, setFormCompany] = useState("");
  const [formNote, setFormNote] = useState("");
  const [formDate, setFormDate] = useState(() => addLocalDays(1));
  const [submitting, setSubmitting] = useState(false);

  const abortRef = useRef<AbortController | null>(null);

  const loadFollowUps = useCallback(async (opts?: { silent?: boolean }) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    if (opts?.silent) setRefreshing(true);
    else setLoading(true);
    setError("");

    try {
      const tzOffset = new Date().getTimezoneOffset();
      const res = await fetch(
        `/api/personal/follow-ups?tzOffsetMinutes=${encodeURIComponent(String(tzOffset))}`,
        { cache: "no-store", signal: controller.signal },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || "Could not load follow-ups.");

      if (!controller.signal.aborted) {
        setItems(json.items ?? []);
        setCounts(json.counts ?? { all: 0, overdue: 0, today: 0, upcoming: 0 });
        setSourceCounts(json.sourceCounts ?? { all: 0, claims: 0, manual: 0 });
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setError(err instanceof Error ? err.message : "Failed to load follow-ups.");
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadFollowUps();
    const onPetRefresh = () => {
      void loadFollowUps({ silent: true });
    };
    window.addEventListener("meshdefend:personal-followups-refresh", onPetRefresh);
    return () => {
      window.removeEventListener("meshdefend:personal-followups-refresh", onPetRefresh);
      abortRef.current?.abort();
    };
  }, [loadFollowUps]);

  useEffect(() => {
    if (!addModalOpen && !snoozeKey) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (!submitting) setAddModalOpen(false);
        setSnoozeKey(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [addModalOpen, snoozeKey, submitting]);

  const queryMatchedItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.company.toLowerCase().includes(q) ||
        item.note.toLowerCase().includes(q) ||
        item.sourceLabel.toLowerCase().includes(q) ||
        Boolean(item.claimSourceLabel?.toLowerCase().includes(q)),
    );
  }, [items, search]);

  const liveCounts = useMemo<Counts>(() => {
    const scoped =
      sourceGroup === "all"
        ? queryMatchedItems
        : queryMatchedItems.filter((i) => i.sourceGroup === sourceGroup);
    return {
      all: scoped.length,
      overdue: scoped.filter((i) => i.bucket === "overdue").length,
      today: scoped.filter((i) => i.bucket === "today").length,
      upcoming: scoped.filter((i) => i.bucket === "upcoming").length,
    };
  }, [queryMatchedItems, sourceGroup]);

  const liveSourceCounts = useMemo<SourceCounts>(() => {
    const scoped =
      bucket === "all"
        ? queryMatchedItems
        : queryMatchedItems.filter((i) => i.bucket === bucket);
    return {
      all: scoped.length,
      claims: scoped.filter((i) => i.sourceGroup === "claims").length,
      manual: scoped.filter((i) => i.sourceGroup === "manual").length,
    };
  }, [queryMatchedItems, bucket]);

  const visibleItems = useMemo(() => {
    return queryMatchedItems.filter((item) => {
      if (bucket !== "all" && item.bucket !== bucket) return false;
      if (sourceGroup !== "all" && item.sourceGroup !== sourceGroup) return false;
      return true;
    });
  }, [queryMatchedItems, bucket, sourceGroup]);

  const mutateItem = async (
    item: FollowUpItem,
    payload: {
      action: "done" | "snooze" | "update_stage";
      dueAt?: string;
      snoozeDays?: number;
      claimStatus?: OutreachStage;
    },
  ) => {
    setBusyKey(item.key);
    setSnoozeKey(null);
    setError("");
    try {
      const res = await fetch(
        `/api/personal/follow-ups/${encodeURIComponent(item.sourceKind)}/${encodeURIComponent(item.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || "Could not update follow-up.");
      await loadFollowUps({ silent: true });
      triggerNotificationRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update follow-up.");
    } finally {
      setBusyKey(null);
    }
  };

  const deleteManualItem = async (item: FollowUpItem) => {
    setBusyKey(item.key);
    setError("");
    try {
      const res = await fetch(
        `/api/personal/follow-ups/manual/${encodeURIComponent(item.id)}`,
        { method: "DELETE" },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || "Could not delete follow-up.");
      await loadFollowUps({ silent: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete follow-up.");
    } finally {
      setBusyKey(null);
    }
  };

  const handleCreateSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!formTitle.trim() || submitting) return;
    setSubmitting(true);
    setError("");
    try {
      const tzOffset = new Date().getTimezoneOffset();
      const res = await fetch(
        `/api/personal/follow-ups?tzOffsetMinutes=${encodeURIComponent(String(tzOffset))}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: formTitle.trim(),
            company: formCompany.trim(),
            note: formNote.trim(),
            dueAt: localDateInputToIso(formDate),
          }),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || "Could not create follow-up.");
      setAddModalOpen(false);
      setFormTitle("");
      setFormCompany("");
      setFormNote("");
      setFormDate(addLocalDays(1));
      await loadFollowUps({ silent: true });
      triggerNotificationRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create follow-up.");
    } finally {
      setSubmitting(false);
    }
  };

  const displayedCounts = search.trim() || sourceGroup !== "all" ? liveCounts : counts;
  const displayedSourceCounts = search.trim() || bucket !== "all" ? liveSourceCounts : sourceCounts;

  return (
    <div className="flex flex-col space-y-2.5 bg-[#F9FAFB] px-3 py-2.5 dark:bg-[#09090B] sm:px-5 sm:py-3 lg:h-screen lg:overflow-hidden">
      <PersonalPageHeader
        title="Follow-Ups"
        tabs={
          <div className="flex flex-wrap items-center gap-1 text-xs">
            {(
              [
                { id: "all", label: "All", count: displayedCounts.all },
                { id: "overdue", label: "Overdue", count: displayedCounts.overdue, tone: "rose" },
                { id: "today", label: "Today", count: displayedCounts.today, tone: "amber" },
                { id: "upcoming", label: "Upcoming", count: displayedCounts.upcoming },
              ] as Array<{ id: FollowUpBucket; label: string; count: number; tone?: "rose" | "amber" }>
            ).map((tab) => {
              const active = bucket === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setBucket(tab.id)}
                  className={`inline-flex h-7.5 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 font-medium transition-colors ${
                    active
                      ? "border-indigo-200/90 bg-[#EEF2FF] text-[#4F46E5] dark:border-indigo-500/35 dark:bg-indigo-500/15 dark:text-indigo-300"
                      : "border-transparent text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-zinc-400 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-100"
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`rounded-full px-1.5 py-0.2 text-[10px] font-semibold ${
                      tab.tone === "rose" && tab.count > 0
                        ? "bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300"
                        : tab.tone === "amber" && tab.count > 0
                          ? "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300"
                          : "bg-slate-100 text-slate-600 dark:bg-zinc-800 dark:text-zinc-300"
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>
        }
        actions={
          <>
            <button
              type="button"
              onClick={() => void loadFollowUps({ silent: true })}
              disabled={loading || refreshing}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:border-slate-300 hover:bg-slate-50 disabled:opacity-60 dark:border-zinc-800 dark:bg-[#111114] dark:text-zinc-300 dark:hover:border-zinc-700 dark:hover:bg-zinc-900"
            >
              <RefreshCw size={13} className={loading || refreshing ? "animate-spin" : ""} />
              Refresh
            </button>
            <button
              type="button"
              onClick={() => {
                setFormTitle("");
                setFormCompany("");
                setFormNote("");
                setFormDate(addLocalDays(1));
                setAddModalOpen(true);
              }}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-slate-950 px-3 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200"
            >
              <Plus size={13} />
              Add
            </button>
          </>
        }
      />

      {error && (
        <div
          role="alert"
          className="flex shrink-0 items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/12 dark:text-rose-300"
        >
          <span>{error}</span>
          <button type="button" onClick={() => setError("")} aria-label="Dismiss error">
            <X size={13} />
          </button>
        </div>
      )}

      {/* Main 90% Queue Workbench */}
      <section className="flex min-h-[460px] flex-1 flex-col overflow-hidden rounded-xl border border-slate-200/85 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-zinc-800 dark:bg-[#111114] lg:min-h-0">
        {/* Compact Filter Strip */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-2 dark:border-zinc-800/80">
          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                { id: "all", label: `All (${displayedSourceCounts.all})` },
                { id: "claims", label: `My Claims (${displayedSourceCounts.claims})` },
                { id: "manual", label: `Manual (${displayedSourceCounts.manual})` },
              ] as const
            ).map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => setSourceGroup(pill.id)}
                className={`cursor-pointer rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                  sourceGroup === pill.id
                    ? "bg-[#EEF2FF] text-[#4F46E5] dark:bg-indigo-500/20 dark:text-indigo-300"
                    : "text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>

          <div className="relative">
            <Search
              size={12}
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-zinc-500"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search company, title, or note..."
              className="h-7.5 w-56 rounded-md border border-slate-200 bg-slate-50/70 pl-7 pr-2.5 text-[11px] text-slate-900 outline-none placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white dark:border-zinc-800 dark:bg-[#17171B] dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:bg-[#1B1C21]"
            />
          </div>
        </div>

        {/* Scrollable List Body */}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {loading ? (
            <div className="flex h-full min-h-[280px] items-center justify-center">
              <MeshDefendLoader label="Loading follow-ups..." />
            </div>
          ) : visibleItems.length === 0 ? (
            <div className="flex h-full min-h-[280px] flex-col items-center justify-center px-6 py-10 text-center">
              <div className="grid size-10 place-items-center rounded-xl border border-slate-200/80 bg-[#FAFAFB] text-slate-400 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-500">
                <CalendarClock size={18} />
              </div>
              <p className="mt-3 text-xs font-semibold text-slate-800 dark:text-zinc-200">
                {items.length === 0 ? "No pending follow-ups" : "Nothing matches this filter"}
              </p>
              <button
                type="button"
                onClick={() => setAddModalOpen(true)}
                className="mt-3 inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-slate-950 px-3 text-xs font-medium text-white hover:bg-slate-800 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200"
              >
                <Plus size={13} />
                Add Follow-Up
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-zinc-800/80">
              {visibleItems.map((item) => {
                const dueMeta = formatDueBadge(item.dueAt, item.bucket);
                const busy = busyKey === item.key;
                const snoozing = snoozeKey === item.key;
                const showCompanySuffix =
                  item.company &&
                  item.company.toLowerCase() !== item.title.toLowerCase();

                return (
                  <div
                    key={item.key}
                    className="group relative flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 transition-colors hover:bg-slate-50/75 dark:hover:bg-zinc-900/45 sm:flex-nowrap"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      <div className="flex shrink-0 items-center gap-1">
                        <span
                          className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold ${SOURCE_BADGE_CLASS[item.sourceLabel]}`}
                        >
                          {item.sourceLabel}
                        </span>
                        {item.claimSourceLabel && (
                          <span
                            className={`rounded-md border px-1.5 py-0.5 text-[10px] font-medium ${SOURCE_BADGE_CLASS[item.claimSourceLabel]}`}
                          >
                            {item.claimSourceLabel}
                          </span>
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[13px] font-medium text-slate-900 dark:text-zinc-100">
                            {item.title}
                          </span>
                          {showCompanySuffix && (
                            <span className="hidden shrink-0 text-[11px] text-slate-400 dark:text-zinc-500 md:inline">
                              · {item.company}
                            </span>
                          )}
                        </div>
                        {item.note && (
                          <p className="truncate text-[11px] text-slate-500 dark:text-zinc-400">
                            {item.note}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      {item.sourceKind === "outreach_lock" && item.claimStatus && (
                        <select
                          aria-label={`Update outreach stage for ${item.title}`}
                          value={item.claimStatus}
                          disabled={busy}
                          onChange={(e) =>
                            void mutateItem(item, {
                              action: "update_stage",
                              claimStatus: e.target.value as OutreachStage,
                            })
                          }
                          className="h-7 cursor-pointer rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                        >
                          <option value="claimed">Claimed</option>
                          <option value="contacted">Contacted</option>
                          <option value="replied">Replied</option>
                          <option value="won">Won</option>
                          <option value="closed">Closed</option>
                        </select>
                      )}

                      <span
                        className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${dueMeta.className}`}
                        title={new Date(item.dueAt).toLocaleString()}
                      >
                        {dueMeta.label}
                      </span>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void mutateItem(item, { action: "done" })}
                        title={
                          item.sourceKind === "outreach_lock"
                            ? "Close claim and clear from queue"
                            : "Mark follow-up done"
                        }
                        className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700 disabled:opacity-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:border-emerald-500/40 dark:hover:bg-emerald-500/15 dark:hover:text-emerald-300"
                      >
                        <Check size={12} />
                        <span className="hidden sm:inline">Done</span>
                      </button>

                      <div className="relative">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setSnoozeKey(snoozing ? null : item.key)}
                          title="Snooze follow-up"
                          aria-expanded={snoozing}
                          className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-600 hover:border-slate-300 hover:text-slate-900 disabled:opacity-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:text-zinc-100"
                        >
                          <Clock size={12} />
                          <span className="hidden sm:inline">Snooze</span>
                        </button>

                        {snoozing && (
                          <>
                            <div
                              aria-hidden="true"
                              className="fixed inset-0 z-20"
                              onClick={() => setSnoozeKey(null)}
                            />
                            <div className="absolute right-0 top-8 z-30 w-44 rounded-lg border border-slate-200 bg-white p-1.5 shadow-lg dark:border-zinc-700 dark:bg-[#17171B]">
                              <div className="grid grid-cols-3 gap-1">
                                {[
                                  { label: "+1d", days: 1 },
                                  { label: "+3d", days: 3 },
                                  { label: "+1w", days: 7 },
                                ].map((opt) => (
                                  <button
                                    key={opt.days}
                                    type="button"
                                    onClick={() =>
                                      void mutateItem(item, {
                                        action: "snooze",
                                        dueAt: localDateInputToIso(addLocalDays(opt.days)),
                                      })
                                    }
                                    className="cursor-pointer rounded bg-slate-100 py-1 text-[11px] font-medium text-slate-700 hover:bg-[#EEF2FF] hover:text-[#4F46E5] dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-indigo-500/20 dark:hover:text-indigo-300"
                                  >
                                    {opt.label}
                                  </button>
                                ))}
                              </div>
                              <input
                                type="date"
                                aria-label="Pick snooze date"
                                defaultValue={toLocalDateInput(new Date(item.dueAt))}
                                onChange={(e) => {
                                  if (!e.target.value) return;
                                  void mutateItem(item, {
                                    action: "snooze",
                                    dueAt: localDateInputToIso(e.target.value),
                                  });
                                }}
                                className="mt-1.5 h-7 w-full rounded border border-slate-200 bg-slate-50 px-1.5 text-[11px] text-slate-800 outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200"
                              />
                            </div>
                          </>
                        )}
                      </div>

                      {item.linkUrl ? (
                        <Link
                          href={item.linkUrl}
                          title="Open source item"
                          className="grid size-7 place-items-center rounded-md border border-slate-200 bg-white text-slate-500 hover:border-slate-300 hover:text-slate-900 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:text-zinc-100"
                        >
                          <ArrowUpRight size={13} />
                        </Link>
                      ) : item.sourceKind === "manual" ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void deleteManualItem(item)}
                          title="Delete reminder"
                          aria-label={`Delete ${item.title}`}
                          className="grid size-7 cursor-pointer place-items-center rounded-md border border-slate-200 bg-white text-slate-400 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-500 dark:hover:border-rose-500/30 dark:hover:bg-rose-500/15 dark:hover:text-rose-300"
                        >
                          <Trash2 size={12.5} />
                        </button>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Compact Add Modal */}
      {addModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-xs dark:bg-black/70"
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-followup-title"
          onClick={() => !submitting && setAddModalOpen(false)}
        >
          <form
            onSubmit={handleCreateSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-3.5 rounded-xl border border-slate-200/90 bg-white p-5 shadow-xl dark:border-zinc-800 dark:bg-[#111114]"
          >
            <div className="flex items-center justify-between">
              <h2
                id="add-followup-title"
                className="text-sm font-semibold tracking-tight text-slate-900 dark:text-zinc-100"
              >
                Add Follow-Up
              </h2>
              <button
                type="button"
                onClick={() => !submitting && setAddModalOpen(false)}
                aria-label="Close modal"
                className="grid size-7 cursor-pointer place-items-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
              >
                <X size={15} />
              </button>
            </div>

            <div className="space-y-2.5">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-zinc-400">
                  Action / Title
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  placeholder="e.g. Ping CISO on LinkedIn"
                  className="h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 outline-none focus:border-indigo-500 dark:border-zinc-800 dark:bg-[#17171B] dark:text-zinc-100"
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-zinc-400">
                  Company (optional)
                </label>
                <input
                  type="text"
                  value={formCompany}
                  onChange={(e) => setFormCompany(e.target.value)}
                  placeholder="e.g. Acme Bank"
                  className="h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 outline-none focus:border-indigo-500 dark:border-zinc-800 dark:bg-[#17171B] dark:text-zinc-100"
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-zinc-400">
                  Due Date
                </label>
                <div className="flex items-center gap-2">
                  <div className="flex shrink-0 gap-1">
                    {[
                      { label: "Tomorrow", days: 1 },
                      { label: "+3d", days: 3 },
                      { label: "+1w", days: 7 },
                    ].map((opt) => {
                      const val = addLocalDays(opt.days);
                      return (
                        <button
                          key={opt.days}
                          type="button"
                          onClick={() => setFormDate(val)}
                          className={`cursor-pointer rounded-md border px-2 py-1 text-[11px] font-medium ${
                            formDate === val
                              ? "border-indigo-200 bg-[#EEF2FF] text-[#4F46E5] dark:border-indigo-500/35 dark:bg-indigo-500/20 dark:text-indigo-300"
                              : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-zinc-800 dark:bg-[#17171B] dark:text-zinc-300"
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                  <input
                    type="date"
                    required
                    value={formDate}
                    onChange={(e) => setFormDate(e.target.value)}
                    className="h-8 min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-2 text-xs text-slate-900 outline-none focus:border-indigo-500 dark:border-zinc-800 dark:bg-[#17171B] dark:text-zinc-100"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-zinc-400">
                  Short Note (optional)
                </label>
                <input
                  type="text"
                  value={formNote}
                  onChange={(e) => setFormNote(e.target.value)}
                  placeholder="e.g. Share Q4 SOC brief"
                  className="h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 outline-none focus:border-indigo-500 dark:border-zinc-800 dark:bg-[#17171B] dark:text-zinc-100"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => !submitting && setAddModalOpen(false)}
                className="h-8 cursor-pointer rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting || !formTitle.trim()}
                className="h-8 cursor-pointer rounded-lg bg-slate-950 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200"
              >
                {submitting ? "Saving..." : "Save Follow-Up"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
