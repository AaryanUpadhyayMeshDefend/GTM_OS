"use client";

import { useCallback, useEffect, useState } from "react";
import { BarChart3, BellRing, Flame, LoaderCircle, RefreshCw, Sparkles, Trophy } from "lucide-react";

type AnalyticsPayload = {
  days: number;
  funnel: {
    incidentsDetected: number;
    incidentsSaved: number;
    outreachClaimed: number;
    repliedOrWon: number;
    blogsSaved: number;
    draftsApproved: number;
  };
  signalMix: Record<string, number>;
  leaderboard: Array<{
    oid: string;
    displayName: string;
    department: string;
    saves: number;
    comments: number;
    claims: number;
    total: number;
  }>;
};

type NotificationPrefs = {
  morningDigestEnabled: boolean;
  digestEmail: boolean;
  mentionRealtime: boolean;
  followUpReminders: boolean;
};

export function TeamAnalyticsClient({ isAdmin }: { isAdmin: boolean }) {
  const [days, setDays] = useState(30);
  const [data, setData] = useState<AnalyticsPayload | null>(null);
  const [prefs, setPrefs] = useState<NotificationPrefs>({
    morningDigestEnabled: true,
    digestEmail: false,
    mentionRealtime: true,
    followUpReminders: true,
  });
  const [loading, setLoading] = useState(true);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [digestMsg, setDigestMsg] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setErrorMsg("");
    try {
      const [anRes, prefRes] = await Promise.all([
        fetch(`/api/team/analytics?days=${days}`, { cache: "no-store" }),
        fetch("/api/team/preferences", { cache: "no-store" }),
      ]);
      if (anRes.ok) {
        setData(await anRes.json());
      } else {
        const errJson = await anRes.json().catch(() => ({}));
        setErrorMsg(errJson?.error || "Could not load analytics.");
      }
      if (prefRes.ok) {
        const p = await prefRes.json();
        if (p?.prefs) setPrefs(p.prefs);
      }
    } catch {
      setErrorMsg("Failed to connect to analytics service.");
    } finally {
      setLoading(false);
    }
  }, [days]);

  useEffect(() => {
    void load();
  }, [load]);

  async function togglePref(key: keyof NotificationPrefs) {
    const next = { ...prefs, [key]: !prefs[key] };
    setPrefs(next);
    setSavingPrefs(true);
    try {
      await fetch("/api/team/preferences", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(next),
      });
    } finally {
      setSavingPrefs(false);
    }
  }

  async function runDigestNow() {
    setDigestMsg("");
    const res = await fetch("/api/team/admin/run-digest", { method: "POST" });
    const json = await res.json().catch(() => ({}));
    if (res.ok) {
      setDigestMsg(
        `Sent Morning Digest to ${json.digest?.recipientsNotified ?? 0} active member(s) & ${json.followUps?.remindersSent ?? 0} follow-up reminder(s).`,
      );
    } else {
      setDigestMsg(json?.error || "Could not trigger digest.");
    }
  }

  const funnel = data?.funnel;
  const maxSignal = Math.max(1, ...Object.values(data?.signalMix ?? { a: 1 }));

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200/80 pb-4">
        <div>
          <div className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200/80 bg-[#EEF2FF] px-2.5 py-0.5 text-[11px] font-semibold text-[#4F46E5]">
            <BarChart3 size={12} />
            Team Intelligence Metrics
          </div>
          <h1 className="mt-1.5 text-[22px] font-semibold tracking-tight text-slate-900">
            GTM Throughput & Digests
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Track intelligence conversion from detected breaches & competitor blogs to outreach wins and approved LinkedIn drafts.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <select
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
            className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-800 shadow-[0_1px_2px_rgba(15,23,42,0.02)] outline-none focus:border-indigo-500"
          >
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
          </select>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 shadow-[0_1px_2px_rgba(15,23,42,0.02)] hover:border-slate-300 hover:bg-slate-50"
          >
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
            Refresh
          </button>
        </div>
      </div>

      {/* Funnel Strip */}
      {errorMsg && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700">
          {errorMsg}
        </div>
      )}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {[
          { label: "Incidents Detected", val: funnel?.incidentsDetected ?? 0 },
          { label: "Saved Incidents", val: funnel?.incidentsSaved ?? 0 },
          { label: "14d Outreach Claimed", val: funnel?.outreachClaimed ?? 0 },
          { label: "Replied / Won", val: funnel?.repliedOrWon ?? 0, accent: "text-emerald-600" },
          { label: "Blogs Saved", val: funnel?.blogsSaved ?? 0 },
          { label: "Drafts Approved", val: funnel?.draftsApproved ?? 0, accent: "text-[#4F46E5]" },
        ].map((card) => (
          <div key={card.label} className="rounded-xl border border-slate-200/85 bg-white p-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            <div className="text-[11px] font-medium text-slate-500">{card.label}</div>
            <div className={`mt-1 text-2xl font-semibold ${card.accent || "text-slate-900"}`}>{card.val}</div>
          </div>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Leaderboard */}
        <div className="rounded-xl border border-slate-200/85 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] lg:col-span-7 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Trophy size={15} className="text-[#4F46E5]" />
            Team Contribution Leaderboard ({days}d)
          </div>
          {loading ? (
            <div className="flex items-center gap-2 py-8 text-xs text-slate-400">
              <LoaderCircle size={14} className="animate-spin" /> Loading team metrics…
            </div>
          ) : (data?.leaderboard.length ?? 0) === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400">No activity recorded in this window.</div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-100 text-[11px] uppercase tracking-wider text-slate-400">
                  <th className="py-2 pr-3 font-semibold">Member</th>
                  <th className="py-2 pr-3 font-semibold">Dept</th>
                  <th className="py-2 pr-3 font-semibold text-right">Saves</th>
                  <th className="py-2 pr-3 font-semibold text-right">Comments</th>
                  <th className="py-2 pr-3 font-semibold text-right">Claims</th>
                  <th className="py-2 font-semibold text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data?.leaderboard.map((row) => (
                  <tr key={row.oid} className="hover:bg-slate-50/70">
                    <td className="py-2.5 pr-3 font-semibold text-slate-900">{row.displayName}</td>
                    <td className="py-2.5 pr-3 text-slate-500">{row.department}</td>
                    <td className="py-2.5 pr-3 text-right">{row.saves}</td>
                    <td className="py-2.5 pr-3 text-right">{row.comments}</td>
                    <td className="py-2.5 pr-3 text-right">{row.claims}</td>
                    <td className="py-2.5 text-right font-bold text-[#4F46E5]">{row.total}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Signal Mix + Digest Preferences */}
        <div className="space-y-4 lg:col-span-5">
          <div className="rounded-xl border border-slate-200/85 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] space-y-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Flame size={15} className="text-[#4F46E5]" />
              Team Signal Reactions
            </div>
            {(["useful", "outreach", "content", "urgent"] as const).map((key) => {
              const val = data?.signalMix?.[key] ?? 0;
              const pct = Math.round((val / maxSignal) * 100);
              return (
                <div key={key} className="space-y-1 text-xs">
                  <div className="flex justify-between font-medium text-slate-700">
                    <span className="capitalize">{key}</span>
                    <span className="font-mono">{val}</span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                    <div className="h-full rounded-full bg-[#4F46E5]" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>

          <div className="rounded-xl border border-slate-200/85 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <BellRing size={15} className="text-[#4F46E5]" />
                My Digest & Alert Preferences
              </div>
              {savingPrefs && <LoaderCircle size={13} className="animate-spin text-slate-400" />}
            </div>

            <div className="space-y-2 text-xs">
              {[
                { key: "morningDigestEnabled" as const, label: "Daily 09:30 IST Morning GTM Digest" },
                { key: "followUpReminders" as const, label: "Hourly Snoozed Follow-Up Reminders" },
                { key: "mentionRealtime" as const, label: "Real-Time @mention & Assignment Alerts" },
              ].map((item) => (
                <label
                  key={item.key}
                  className="flex cursor-pointer items-center justify-between rounded-xl border border-slate-200/80 px-3 py-2 hover:bg-slate-50"
                >
                  <span className="font-medium text-slate-800">{item.label}</span>
                  <input
                    type="checkbox"
                    checked={prefs[item.key]}
                    onChange={() => void togglePref(item.key)}
                    className="size-4 accent-[#4F46E5]"
                  />
                </label>
              ))}
            </div>

            {isAdmin && (
              <div className="border-t border-slate-100 pt-3">
                <button
                  type="button"
                  onClick={() => void runDigestNow()}
                  className="inline-flex h-8.5 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-slate-950 px-3 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  <Sparkles size={13} />
                  Trigger Morning Digest & Follow-Up Sweep Now
                </button>
                {digestMsg && (
                  <p className="mt-2 rounded-lg bg-emerald-50 px-2.5 py-1.5 text-[11px] font-medium text-emerald-700">
                    {digestMsg}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
