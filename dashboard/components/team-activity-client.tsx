"use client";

import { useCallback, useEffect, useState } from "react";
import { Activity, LoaderCircle, RefreshCw } from "lucide-react";

type AuditEventRow = {
  id: string;
  actorOid: string | null;
  actorName: string;
  actorEmail: string;
  actorDepartment: string;
  action: string;
  entityType: string;
  entityId: string;
  details: Record<string, unknown>;
  createdAt: string;
};

const ENTITY_FILTERS = [
  { id: "", label: "All Activity" },
  { id: "cyber_incidents", label: "Cyber Incidents" },
  { id: "generated_draft", label: "Draft Approvals" },
  { id: "knowledge_brain", label: "Brand Brain" },
  { id: "blog_content", label: "Blogs & Newsletters" },
  { id: "app_user", label: "Team Access" },
] as const;

export function TeamActivityClient() {
  const [events, setEvents] = useState<AuditEventRow[]>([]);
  const [entityType, setEntityType] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ limit: "80" });
      if (entityType) params.set("entityType", entityType);
      const res = await fetch(`/api/team/activity?${params.toString()}`, { cache: "no-store" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || "Could not load team activity.");
      setEvents(json.events ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load activity feed.");
    } finally {
      setLoading(false);
    }
  }, [entityType]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="mx-auto max-w-5xl px-4 py-6 sm:px-6 lg:px-8 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200/80 pb-4">
        <div>
          <div className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200/80 bg-[#EEF2FF] px-2.5 py-0.5 text-[11px] font-semibold text-[#4F46E5]">
            <Activity size={12} />
            Live Audit Trail
          </div>
          <h1 className="mt-1.5 text-[22px] font-semibold tracking-tight text-slate-900">
            Team Activity Feed
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Real-time log of saves, outreach claims, comments, Brand Brain edits, approvals, and team changes across MeshDefend.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 shadow-[0_1px_2px_rgba(15,23,42,0.02)] hover:border-slate-300 hover:bg-slate-50"
        >
          <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
          Refresh
        </button>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {ENTITY_FILTERS.map((f) => (
          <button
            key={f.id || "all"}
            type="button"
            onClick={() => setEntityType(f.id)}
            className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              entityType === f.id
                ? "border border-indigo-200/80 bg-[#EEF2FF] text-[#4F46E5]"
                : "border border-slate-200 bg-white text-slate-600 hover:text-slate-900"
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700">
          {error}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-slate-200/85 bg-white py-16 text-xs text-slate-500 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <LoaderCircle size={16} className="animate-spin text-[#4F46E5]" />
          Loading team feed…
        </div>
      ) : events.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 bg-white py-14 text-center text-xs text-slate-500">
          No team events recorded for this filter yet.
        </div>
      ) : (
        <div className="divide-y divide-slate-100 rounded-xl border border-slate-200/85 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          {events.map((ev) => (
            <div key={ev.id} className="flex flex-wrap items-start justify-between gap-3 px-4 py-3.5">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-semibold text-slate-900">{ev.actorName}</span>
                  {ev.actorDepartment && (
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                      {ev.actorDepartment}
                    </span>
                  )}
                  <span className="rounded-full bg-[#EEF2FF] px-2 py-0.5 font-mono text-[10.5px] font-semibold text-[#4F46E5]">
                    {ev.action}
                  </span>
                </div>
                <div className="truncate text-[11px] text-slate-500">
                  Target: <span className="font-mono text-slate-700">{ev.entityId}</span>
                </div>
              </div>
              <div className="text-[11px] text-slate-400">
                {new Date(ev.createdAt).toLocaleString()}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
