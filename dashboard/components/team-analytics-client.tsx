"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Briefcase,
  FileText,
  Flame,
  FolderKanban,
  Globe,
  Mail,
  PenLine,
  Radio,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Target,
  Trophy,
  Users,
  Zap,
} from "lucide-react";
import { MeshDefendLoader } from "@/components/meshdefend-loader";
import { TeamsPageHeader } from "@/components/teams-subnav";

type AnalyticsFunnel = {
  incidentsDetected: number;
  incidentsSaved: number;
  rfpsDetected: number;
  rfpsGoodFit: number;
  rfpsBookmarked: number;
  rfpsBriefs: number;
  hiringSignals: number;
  hiringQualified: number;
  hiringSaved: number;
  blogsIngested: number;
  blogsSaved: number;
  blogsCreated: number;
  newslettersCreated: number;
  socialPostsScanned: number;
  socialPostsSaved: number;
  draftsPending: number;
  draftsApproved: number;
  outreachClaimed: number;
  outreachContacted: number;
  outreachReplied: number;
  outreachWon: number;
  outreachClosed: number;
  repliedOrWon: number;
  subscribersActive: number;
  subscribersNew: number;
  inquiriesTotal: number;
  inquiriesOpen: number;
  aiSessions: number;
  aiActions: number;
  collectionsActive: number;
  collectionItemsAdded: number;
};

type AnalyticsPayload = {
  days: number;
  funnel: AnalyticsFunnel;
  outreachBySource?: Record<string, number>;
  signalMix: Record<string, number>;
  reactionsByModule?: Record<string, number>;
  leaderboard: Array<{
    oid: string;
    displayName: string;
    department: string;
    saves: number;
    created?: number;
    comments: number;
    claims: number;
    wins?: number;
    total: number;
  }>;
};

const REACTION_META: Array<{
  key: "useful" | "outreach" | "content" | "urgent";
  label: string;
  description: string;
  icon: typeof Flame;
}> = [
  { key: "useful", label: "Useful", description: "Relevant intel", icon: Flame },
  { key: "outreach", label: "Outreach", description: "Sales candidate", icon: Target },
  { key: "content", label: "Content", description: "Publishing angle", icon: PenLine },
  { key: "urgent", label: "Urgent", description: "Priority follow-up", icon: Zap },
];

const MODULE_TAG_LABELS: Array<{ key: string; label: string; colorClass: string }> = [
  { key: "incident", label: "Incidents", colorClass: "bg-rose-500" },
  { key: "rfp", label: "RFP Radar", colorClass: "bg-amber-500" },
  { key: "hiring", label: "Hiring Radar", colorClass: "bg-emerald-500" },
  { key: "blog", label: "Web Intel", colorClass: "bg-sky-500" },
  { key: "linkedin", label: "Social Signals", colorClass: "bg-indigo-500" },
];

export function TeamAnalyticsClient({ isAdmin }: { isAdmin: boolean }) {
  const [days, setDays] = useState(30);
  const [data, setData] = useState<AnalyticsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState("");
  const abortRef = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setErrorMsg("");
    try {
      const anRes = await fetch(`/api/team/analytics?days=${days}`, {
        cache: "no-store",
        signal: controller.signal,
      });
      if (!anRes.ok) {
        const errJson = await anRes.json().catch(() => ({}));
        throw new Error(errJson?.error || "Could not load analytics.");
      }
      const json = (await anRes.json()) as AnalyticsPayload;
      if (!controller.signal.aborted) {
        setData(json);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setErrorMsg(err instanceof Error ? err.message : "Failed to connect to analytics service.");
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, [days]);

  useEffect(() => {
    void load();
    return () => abortRef.current?.abort();
  }, [load]);

  const f = data?.funnel;

  const totalSignalsCaptured =
    (f?.incidentsDetected ?? 0) +
    (f?.rfpsDetected ?? 0) +
    (f?.hiringSignals ?? 0) +
    (f?.blogsIngested ?? 0) +
    (f?.socialPostsScanned ?? 0);

  const totalSavedOrQualified =
    (f?.incidentsSaved ?? 0) +
    (f?.rfpsBookmarked ?? 0) +
    (f?.hiringSaved ?? 0) +
    (f?.blogsSaved ?? 0) +
    (f?.socialPostsSaved ?? 0) +
    (f?.collectionItemsAdded ?? 0);

  const totalOutreach = f?.outreachClaimed ?? 0;
  const outreachWinRate =
    totalOutreach > 0 ? Math.round(((f?.repliedOrWon ?? 0) / totalOutreach) * 100) : 0;

  const totalStudioAssets =
    (f?.draftsApproved ?? 0) + (f?.blogsCreated ?? 0) + (f?.newslettersCreated ?? 0);

  const modulePillars = [
    {
      name: "Social Signals",
      href: "/social-intelligence",
      icon: Radio,
      color: "text-indigo-600 dark:text-indigo-400",
      barColor: "bg-indigo-500",
      captured: f?.socialPostsScanned ?? 0,
      capturedLabel: "posts scanned",
      saved: f?.socialPostsSaved ?? 0,
      savedLabel: "saved",
      acted: f?.draftsApproved ?? 0,
      actedLabel: "drafts approved",
    },
    {
      name: "Web Intel",
      href: "/blog-intelligence",
      icon: Globe,
      color: "text-sky-600 dark:text-sky-400",
      barColor: "bg-sky-500",
      captured: f?.blogsIngested ?? 0,
      capturedLabel: "articles ingested",
      saved: f?.blogsSaved ?? 0,
      savedLabel: "bookmarked",
      acted: (f?.blogsCreated ?? 0) + (f?.newslettersCreated ?? 0),
      actedLabel: "blogs & issues",
    },
    {
      name: "Incidents",
      href: "/cyber-incidents",
      icon: ShieldAlert,
      color: "text-rose-600 dark:text-rose-400",
      barColor: "bg-rose-500",
      captured: f?.incidentsDetected ?? 0,
      capturedLabel: "detected",
      saved: f?.incidentsSaved ?? 0,
      savedLabel: "saved",
      acted: data?.outreachBySource?.incident ?? 0,
      actedLabel: "outreach locks",
    },
    {
      name: "RFP Radar",
      href: "/rfp-radar",
      icon: FileText,
      color: "text-amber-600 dark:text-amber-400",
      barColor: "bg-amber-500",
      captured: f?.rfpsDetected ?? 0,
      capturedLabel: "tenders tracked",
      saved: f?.rfpsGoodFit ?? 0,
      savedLabel: "strong fit open",
      acted: f?.rfpsBriefs ?? 0,
      actedLabel: "outreach briefs",
    },
    {
      name: "Hiring Radar",
      href: "/hiring-radar",
      icon: Briefcase,
      color: "text-emerald-600 dark:text-emerald-400",
      barColor: "bg-emerald-500",
      captured: f?.hiringSignals ?? 0,
      capturedLabel: "roles detected",
      saved: f?.hiringQualified ?? 0,
      savedLabel: "qualified",
      acted: f?.hiringSaved ?? 0,
      actedLabel: "saved",
    },
  ];

  const outreachStages = [
    { label: "Claimed", val: f?.outreachClaimed ?? 0, tone: "bg-slate-600 dark:bg-zinc-500" },
    { label: "Contacted", val: f?.outreachContacted ?? 0, tone: "bg-sky-500" },
    { label: "Replied", val: f?.outreachReplied ?? 0, tone: "bg-indigo-500" },
    { label: "Won", val: f?.outreachWon ?? 0, tone: "bg-emerald-500" },
  ];

  const totalReactions = REACTION_META.reduce(
    (sum, item) => sum + Number(data?.signalMix?.[item.key] ?? 0),
    0,
  );
  const totalOutreachAttributed = Object.values(data?.outreachBySource ?? {}).reduce(
    (sum, v) => sum + v,
    0,
  );
  const totalModuleReactions = Object.values(data?.reactionsByModule ?? {}).reduce(
    (sum, v) => sum + v,
    0,
  );

  return (
    <div className="space-y-4 px-3 py-2.5 sm:px-5 sm:py-3">
      <TeamsPageHeader
        title="GTM Analytics"
        description="Cross-workspace metrics across all intelligence feeds, outreach stages, Studio content, audience growth, and team activity."
        isAdmin={isAdmin}
        actions={
          <>
            <select
              aria-label="Analytics time range"
              value={days}
              onChange={(e) => setDays(Number(e.target.value))}
              className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-800 shadow-[0_1px_2px_rgba(15,23,42,0.02)] outline-none focus:border-indigo-500 dark:border-zinc-800 dark:bg-[#111114] dark:text-zinc-200"
            >
              <option value={7}>Last 7 days</option>
              <option value={30}>Last 30 days</option>
              <option value={90}>Last 90 days</option>
            </select>
            <button
              type="button"
              onClick={() => void load()}
              disabled={loading}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 shadow-[0_1px_2px_rgba(15,23,42,0.02)] hover:border-slate-300 hover:bg-slate-50 disabled:opacity-60 dark:border-zinc-800 dark:bg-[#111114] dark:text-zinc-300 dark:hover:border-zinc-700 dark:hover:bg-zinc-900"
            >
              <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
              Refresh
            </button>
          </>
        }
      />

      {errorMsg && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700 dark:border-rose-500/25 dark:bg-rose-500/12 dark:text-rose-300"
        >
          {errorMsg}
        </div>
      )}

      {loading && !data ? (
        <div className="flex min-h-[380px] items-center justify-center rounded-xl border border-slate-200/85 bg-white p-8 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-zinc-800 dark:bg-[#111114]">
          <MeshDefendLoader label="Loading GTM analytics..." />
        </div>
      ) : (
        <div className="space-y-4">
          {/* 1. Cross-Module Executive Summary Strip */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="rounded-xl border border-slate-200/85 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-zinc-800 dark:bg-[#111114]">
              <div className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                Signals Captured ({days}d)
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums text-slate-900 dark:text-zinc-100">
                {totalSignalsCaptured.toLocaleString()}
              </div>
              <div className="mt-1 text-[11px] text-slate-400 dark:text-zinc-500">
                Across Social, Web, Incidents, RFPs &amp; Hiring
              </div>
            </div>

            <div className="rounded-xl border border-slate-200/85 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-zinc-800 dark:bg-[#111114]">
              <div className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                Curated &amp; Saved ({days}d)
              </div>
              <div className="mt-1 text-2xl font-semibold tabular-nums text-slate-900 dark:text-zinc-100">
                {totalSavedOrQualified.toLocaleString()}
              </div>
              <div className="mt-1 text-[11px] text-slate-400 dark:text-zinc-500">
                Bookmarks, briefs &amp; {f?.collectionsActive ?? 0} active collections
              </div>
            </div>

            <div className="rounded-xl border border-slate-200/85 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-zinc-800 dark:bg-[#111114]">
              <div className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                Outreach Pipeline ({days}d)
              </div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-2xl font-semibold tabular-nums text-emerald-600 dark:text-emerald-400">
                  {(f?.repliedOrWon ?? 0).toLocaleString()}
                </span>
                <span className="text-xs font-medium text-slate-500 dark:text-zinc-400">
                  replied/won of {totalOutreach.toLocaleString()} ({outreachWinRate}%)
                </span>
              </div>
              <div className="mt-1 text-[11px] text-slate-400 dark:text-zinc-500">
                14-day cross-workspace account locks
              </div>
            </div>

            <div className="rounded-xl border border-slate-200/85 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-zinc-800 dark:bg-[#111114]">
              <div className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                Studio &amp; Audience ({days}d)
              </div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-2xl font-semibold tabular-nums text-[#4F46E5] dark:text-indigo-300">
                  {totalStudioAssets.toLocaleString()}
                </span>
                <span className="text-xs font-medium text-slate-500 dark:text-zinc-400">
                  assets · {(f?.subscribersActive ?? 0).toLocaleString()} WTR subscribers
                </span>
              </div>
              <div className="mt-1 text-[11px] text-slate-400 dark:text-zinc-500">
                LinkedIn drafts, blogs, newsletters &amp; leads
              </div>
            </div>
          </div>

          {/* 2. All 5 Intelligence Modules Equal Matrix */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                Intelligence by Module ({days}d)
              </h2>
              {loading && (
                <span className="text-[11px] text-slate-400 dark:text-zinc-500">Updating…</span>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
              {modulePillars.map((mod) => {
                const Icon = mod.icon;
                const share =
                  totalSignalsCaptured > 0
                    ? Math.round((mod.captured / totalSignalsCaptured) * 100)
                    : 0;
                return (
                  <Link
                    key={mod.name}
                    href={mod.href}
                    className="group flex flex-col justify-between rounded-xl border border-slate-200/85 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition hover:border-slate-300 dark:border-zinc-800 dark:bg-[#111114] dark:hover:border-zinc-700"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-zinc-100">
                          <Icon size={14} className={mod.color} />
                          {mod.name}
                        </span>
                        <span className="font-mono text-[10.5px] text-slate-400 dark:text-zinc-500">
                          {share}%
                        </span>
                      </div>

                      <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-zinc-800">
                        <div
                          className={`h-full rounded-full ${mod.barColor}`}
                          style={{ width: `${Math.max(mod.captured > 0 ? 4 : 0, share)}%` }}
                        />
                      </div>
                    </div>

                    <div className="mt-3 space-y-1.5 border-t border-slate-100 pt-2.5 text-[11px] dark:border-zinc-800/80">
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500 dark:text-zinc-400">{mod.capturedLabel}</span>
                        <span className="font-semibold tabular-nums text-slate-900 dark:text-zinc-100">
                          {mod.captured.toLocaleString()}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500 dark:text-zinc-400">{mod.savedLabel}</span>
                        <span className="font-semibold tabular-nums text-slate-800 dark:text-zinc-200">
                          {mod.saved.toLocaleString()}
                        </span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-slate-500 dark:text-zinc-400">{mod.actedLabel}</span>
                        <span className="font-semibold tabular-nums text-[#4F46E5] dark:text-indigo-300">
                          {mod.acted.toLocaleString()}
                        </span>
                      </div>
                    </div>
                  </Link>
                );
              })}
            </div>
          </section>

          {/* 3. Cross-Module Outreach Funnel + Studio/Audience/AI Summary */}
          <div className="grid gap-4 lg:grid-cols-12">
            <div className="space-y-4 rounded-xl border border-slate-200/85 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-zinc-800 dark:bg-[#111114] lg:col-span-6">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-zinc-100">
                  <Target size={15} className="text-emerald-600 dark:text-emerald-400" />
                  <span>Outreach Pipeline &amp; Attribution</span>
                </div>
                <span className="text-[11px] text-slate-400 dark:text-zinc-500">
                  {totalOutreach} total locks
                </span>
              </div>

              <div className="grid grid-cols-4 gap-2">
                {outreachStages.map((st) => (
                  <div
                    key={st.label}
                    className="rounded-lg border border-slate-200/70 bg-[#FAFAFB] p-2.5 dark:border-zinc-800 dark:bg-[#17171B]"
                  >
                    <div className="text-[10.5px] font-medium text-slate-500 dark:text-zinc-400">
                      {st.label}
                    </div>
                    <div className="mt-0.5 text-lg font-semibold tabular-nums text-slate-900 dark:text-zinc-100">
                      {st.val}
                    </div>
                  </div>
                ))}
              </div>

              <div className="space-y-2 border-t border-slate-100 pt-3 dark:border-zinc-800/80">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
                  Outreach Sourced By Module
                </div>
                {MODULE_TAG_LABELS.map((m) => {
                  const val = data?.outreachBySource?.[m.key] ?? 0;
                  const pct =
                    totalOutreachAttributed > 0 ? Math.round((val / totalOutreachAttributed) * 100) : 0;
                  return (
                    <div key={m.key} className="flex items-center gap-2 text-xs">
                      <span className="w-24 shrink-0 text-[11px] text-slate-600 dark:text-zinc-400">
                        {m.label}
                      </span>
                      <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100 dark:bg-zinc-800">
                        <div className={`h-full rounded-full ${m.colorClass}`} style={{ width: `${pct}%` }} />
                      </div>
                      <span className="w-16 shrink-0 text-right font-mono text-[11px] tabular-nums text-slate-700 dark:text-zinc-300">
                        {val} ({pct}%)
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="space-y-3 rounded-xl border border-slate-200/85 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-zinc-800 dark:bg-[#111114] lg:col-span-6">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-zinc-100">
                  <Sparkles size={15} className="text-[#4F46E5] dark:text-indigo-300" />
                  <span>Studio, Audience &amp; Ask AI</span>
                </div>
                <Link
                  href="/create-publish"
                  className="text-[11px] font-medium text-[#4F46E5] hover:underline dark:text-indigo-300"
                >
                  Open Studio →
                </Link>
              </div>

              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                {[
                  {
                    label: "LinkedIn Drafts Approved",
                    val: f?.draftsApproved ?? 0,
                    sub: `${f?.draftsPending ?? 0} pending review`,
                    href: "/social-intelligence/create-post",
                    icon: PenLine,
                  },
                  {
                    label: "Blogs Authored",
                    val: f?.blogsCreated ?? 0,
                    sub: "Created in Writing Pad",
                    href: "/blog-intelligence/create-blog",
                    icon: FileText,
                  },
                  {
                    label: "Newsletter Issues",
                    val: f?.newslettersCreated ?? 0,
                    sub: "WTR editions built",
                    href: "/blog-intelligence/create-newsletter",
                    icon: Mail,
                  },
                  {
                    label: "WTR Subscribers",
                    val: f?.subscribersActive ?? 0,
                    sub: `+${f?.subscribersNew ?? 0} new in ${days}d`,
                    href: "/subscribers",
                    icon: Users,
                  },
                  {
                    label: "Contact Inquiries",
                    val: f?.inquiriesTotal ?? 0,
                    sub: `${f?.inquiriesOpen ?? 0} open new leads`,
                    href: "/company",
                    icon: Mail,
                  },
                  {
                    label: "Ask AI & Collections",
                    val: f?.aiSessions ?? 0,
                    sub: `${f?.aiActions ?? 0} actions · ${f?.collectionItemsAdded ?? 0} pinned`,
                    href: "/collections",
                    icon: FolderKanban,
                  },
                ].map((box) => {
                  const Icon = box.icon;
                  return (
                    <Link
                      key={box.label}
                      href={box.href}
                      className="rounded-lg border border-slate-200/75 bg-[#FAFAFB] p-3 transition hover:border-slate-300 dark:border-zinc-800 dark:bg-[#17171B] dark:hover:border-zinc-700"
                    >
                      <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                        <Icon size={12} />
                        <span className="truncate">{box.label}</span>
                      </div>
                      <div className="mt-1 text-xl font-semibold tabular-nums text-slate-900 dark:text-zinc-100">
                        {box.val.toLocaleString()}
                      </div>
                      <div className="mt-0.5 truncate text-[10.5px] text-slate-400 dark:text-zinc-500">
                        {box.sub}
                      </div>
                    </Link>
                  );
                })}
              </div>
            </div>
          </div>

          {/* 4. Cross-Module Team Leaderboard & Signal Tag Mix */}
          <div className="grid gap-4 lg:grid-cols-12">
            <div className="space-y-3 rounded-xl border border-slate-200/85 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-zinc-800 dark:bg-[#111114] lg:col-span-7">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-zinc-100">
                  <Trophy size={15} className="text-[#4F46E5] dark:text-indigo-300" />
                  <span>Team Contributions ({days}d)</span>
                </div>
                <span className="text-[11px] text-slate-400 dark:text-zinc-500">
                  Across saves, collections, drafts, briefs, notes &amp; claims
                </span>
              </div>

              {(data?.leaderboard.length ?? 0) === 0 ? (
                <div className="py-10 text-center text-xs text-slate-400 dark:text-zinc-500">
                  No team activity recorded in the last {days} days.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-100 text-[11px] uppercase tracking-wider text-slate-400 dark:border-zinc-800/70 dark:text-zinc-500">
                        <th className="py-2 pr-3 font-semibold">Member</th>
                        <th className="py-2 pr-3 font-semibold">Dept</th>
                        <th className="py-2 pr-3 text-right font-semibold">Saved</th>
                        <th className="py-2 pr-3 text-right font-semibold">Created</th>
                        <th className="py-2 pr-3 text-right font-semibold">Notes</th>
                        <th className="py-2 pr-3 text-right font-semibold">Claims</th>
                        <th className="py-2 text-right font-semibold">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/80">
                      {data?.leaderboard.map((row) => (
                        <tr key={row.oid} className="hover:bg-slate-50/70 dark:hover:bg-zinc-900/70">
                          <td className="py-2.5 pr-3 font-semibold text-slate-900 dark:text-zinc-100">
                            <div className="flex items-center gap-1.5">
                              <span>{row.displayName}</span>
                              {(row.wins ?? 0) > 0 && (
                                <span className="rounded-full bg-emerald-50 px-1.5 py-0.2 text-[9.5px] font-semibold text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300">
                                  {row.wins} won/replied
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 pr-3 text-slate-500 dark:text-zinc-400">
                            {row.department}
                          </td>
                          <td className="py-2.5 pr-3 text-right tabular-nums">{row.saves}</td>
                          <td className="py-2.5 pr-3 text-right tabular-nums">{row.created ?? 0}</td>
                          <td className="py-2.5 pr-3 text-right tabular-nums">{row.comments}</td>
                          <td className="py-2.5 pr-3 text-right tabular-nums">{row.claims}</td>
                          <td className="py-2.5 text-right font-bold tabular-nums text-[#4F46E5] dark:text-indigo-300">
                            {row.total}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="space-y-4 rounded-xl border border-slate-200/85 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-zinc-800 dark:bg-[#111114] lg:col-span-5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-zinc-100">
                  <Flame size={15} className="text-[#4F46E5] dark:text-indigo-300" />
                  <span>Signal Tag Breakdown</span>
                </div>
                <span className="text-[11px] font-medium tabular-nums text-slate-400 dark:text-zinc-500">
                  {totalReactions} {totalReactions === 1 ? "tag" : "tags"}
                </span>
              </div>

              <div className="space-y-2.5">
                {REACTION_META.map(({ key, label, description, icon: Icon }) => {
                  const val = data?.signalMix?.[key] ?? 0;
                  const sharePct = totalReactions > 0 ? Math.round((val / totalReactions) * 100) : 0;
                  return (
                    <div key={key} className="space-y-1 text-xs">
                      <div className="flex items-center justify-between font-medium text-slate-700 dark:text-zinc-300">
                        <span className="flex items-center gap-1.5">
                          <Icon size={12} className="text-slate-400 dark:text-zinc-500" />
                          <span>{label}</span>
                          <span className="text-[11px] font-normal text-slate-400 dark:text-zinc-500">
                            · {description}
                          </span>
                        </span>
                        <span className="font-mono text-[11px] tabular-nums">
                          {val} ({sharePct}%)
                        </span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-zinc-800">
                        <div
                          className="h-full rounded-full bg-[#4F46E5] transition-all dark:bg-indigo-500"
                          style={{ width: `${sharePct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="space-y-2 border-t border-slate-100 pt-3 dark:border-zinc-800/80">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
                  Tags By Workspace
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {MODULE_TAG_LABELS.map((m) => {
                    const count = data?.reactionsByModule?.[m.key] ?? 0;
                    const pct = totalModuleReactions > 0 ? Math.round((count / totalModuleReactions) * 100) : 0;
                    return (
                      <div
                        key={m.key}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200/80 bg-[#FAFAFB] px-2.5 py-1 text-[11px] dark:border-zinc-800 dark:bg-[#17171B]"
                      >
                        <span className={`size-2 rounded-full ${m.colorClass}`} />
                        <span className="font-medium text-slate-700 dark:text-zinc-300">{m.label}</span>
                        <span className="font-mono text-slate-500 dark:text-zinc-400">
                          {count} ({pct}%)
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
