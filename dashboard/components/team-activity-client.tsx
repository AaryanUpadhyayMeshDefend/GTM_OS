"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ExternalLink, RefreshCw, Search } from "lucide-react";
import { MeshDefendLoader } from "@/components/meshdefend-loader";
import { TeamsPageHeader } from "@/components/teams-subnav";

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

type TeamMemberOption = {
  oid: string;
  displayName: string;
  department: string;
};

const ACTIVITY_FILTERS = [
  { id: "", label: "All Activity" },
  { id: "incidents", label: "Incidents" },
  { id: "rfps", label: "RFP Radar" },
  { id: "hiring", label: "Hiring Radar" },
  { id: "blogs", label: "Web Intel" },
  { id: "social", label: "LinkedIn" },
  { id: "collections", label: "Collections & Locks" },
  { id: "brain", label: "Brand Brain" },
  { id: "access", label: "Team Access" },
] as const;

const ACTION_LABELS: Record<string, string> = {
  "collection.created": "Created collection",
  "collection.updated": "Updated collection",
  "card.commented": "Commented on item",
  "card.assigned": "Assigned owner",
  "outreach_lock.claimed": "Claimed account outreach",
  "outreach_lock.contacted": "Logged outreach contact",
  "outreach_lock.replied": "Marked outreach replied",
  "outreach_lock.won": "Marked outreach won",
  "outreach_lock.closed": "Closed outreach lock",
  "outreach_lock.released": "Released outreach lock",
  "social_post.restored": "Restored LinkedIn post",
  "social_post.purged": "Permanently removed post",
  "social_post.deleted": "Removed LinkedIn post",
  "founder_draft.reviewed": "Reviewed LinkedIn draft",
  "blog_intelligence.generated": "Generated blog or newsletter",
  "blog_source.deleted": "Removed Web Intel source",
  "cyber_incidents.sync_triggered": "Triggered incident sync",
  "cyber_incidents.config_updated": "Updated incident settings",
  "cyber_incidents.capability_created": "Added capability rule",
  "cyber_incidents.capability_updated": "Updated capability rule",
  "cyber_incidents.capability_deleted": "Removed capability rule",
  "cyber_incidents.merged": "Merged cyber incidents",
  "cyber_incident.reviewer_override": "Overrode incident review",
  "cyber_incident.split_article": "Split incident article",
  "cyber_incident.outreach_approved": "Approved incident outreach",
  "cyber_company.updated": "Updated tracked company",
  "cyber_source.deleted": "Removed incident source",
  "rfp_source.created": "Added RFP source",
  "rfp_source.updated": "Updated RFP source",
  "hiring_company.watch_updated": "Updated watched company",
  "hiring_radar.sync_queued": "Queued Hiring Radar sync",
  "hiring_radar.sync_triggered": "Triggered Hiring Radar sync",
  "super_intel.action_decided": "Reviewed Ask AI action",
  "knowledge_brain.put": "Updated Brand Brain",
  "knowledge_brain.post": "Updated Brand Brain",
  "team.user_updated": "Updated team member",
  "team.allowlist_added": "Added access rule",
  "team.allowlist_removed": "Removed access rule",
};

function formatActionLabel(action: string): string {
  if (ACTION_LABELS[action]) return ACTION_LABELS[action];
  return action
    .replace(/[._]+/g, " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function formatModuleBadge(entityType: string): { label: string; href: string | null } {
  const t = entityType.toLowerCase();
  if (t.includes("cyber")) return { label: "Incidents", href: "/cyber-incidents" };
  if (t.includes("rfp")) return { label: "RFP Radar", href: "/rfp-radar" };
  if (t.includes("hiring")) return { label: "Hiring Radar", href: "/hiring-radar" };
  if (t.includes("blog")) return { label: "Web Intel", href: "/blog-intelligence" };
  if (t.includes("linkedin") || t === "generated_draft") {
    return { label: "LinkedIn", href: "/social-intelligence" };
  }
  if (t === "team_collection") return { label: "Collections", href: "/collections" };
  if (t === "outreach_lock") return { label: "Outreach", href: "/cyber-incidents" };
  if (t === "knowledge_brain") return { label: "Brand Brain", href: "/writing-knowledge" };
  if (t === "super_intel_action") return { label: "Ask AI", href: "/" };
  if (t === "app_user" || t === "team_email_allowlist") return { label: "Team Access", href: "/team" };
  return { label: entityType.replace(/_/g, " "), href: null };
}

function formatTargetLabel(ev: AuditEventRow): string {
  const d = ev.details || {};
  const named =
    (typeof d.name === "string" && d.name.trim()) ||
    (typeof d.company === "string" && d.company.trim()) ||
    (typeof d.title === "string" && d.title.trim()) ||
    (typeof d.email === "string" && d.email.trim()) ||
    (typeof d.domain === "string" && d.domain.trim()) ||
    (typeof d.postId === "string" && d.postId.trim());
  if (named) return named;

  const id = (ev.entityId || "").trim();
  if (!id || id.startsWith("/api/")) {
    return formatModuleBadge(ev.entityType).label;
  }
  if (/^[0-9a-f-]{20,}$/i.test(id)) {
    return `${formatModuleBadge(ev.entityType).label} (${id.slice(0, 8)}…)`;
  }
  return id;
}

function formatRelativeTime(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  return new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function TeamActivityClient({ isAdmin = false }: { isAdmin?: boolean }) {
  const [events, setEvents] = useState<AuditEventRow[]>([]);
  const [members, setMembers] = useState<TeamMemberOption[]>([]);
  const [entityType, setEntityType] = useState("");
  const [actorOid, setActorOid] = useState("");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    fetch("/api/team/members/suggest", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (Array.isArray(d?.members)) setMembers(d.members);
      })
      .catch(() => {});
  }, []);

  const load = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ limit: "80" });
      if (entityType) params.set("entityType", entityType);
      if (actorOid) params.set("actorOid", actorOid);
      if (debouncedSearch) params.set("q", debouncedSearch);

      const res = await fetch(`/api/team/activity?${params.toString()}`, {
        cache: "no-store",
        signal: controller.signal,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || "Could not load team activity.");
      if (!controller.signal.aborted) {
        setEvents(json.events ?? []);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setError(err instanceof Error ? err.message : "Failed to load activity feed.");
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, [entityType, actorOid, debouncedSearch]);

  useEffect(() => {
    void load();
    return () => abortRef.current?.abort();
  }, [load]);

  return (
    <div className="space-y-3.5 px-3 py-2.5 sm:px-5 sm:py-3">
      <TeamsPageHeader
        title="Team Activity"
        description="Recent saves, outreach claims, approvals, collections, and access updates across your workspace."
        isAdmin={isAdmin}
        actions={
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 shadow-[0_1px_2px_rgba(15,23,42,0.02)] hover:border-slate-300 hover:bg-slate-50 disabled:opacity-60 dark:border-zinc-800 dark:bg-[#111114] dark:text-zinc-300 dark:hover:border-zinc-700 dark:hover:bg-zinc-900"
          >
            <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
            Refresh
          </button>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap gap-1.5">
          {ACTIVITY_FILTERS.map((f) => (
            <button
              key={f.id || "all"}
              type="button"
              onClick={() => setEntityType(f.id)}
              className={`cursor-pointer rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                entityType === f.id
                  ? "border-indigo-200/80 bg-[#EEF2FF] text-[#4F46E5] dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300"
                  : "border-slate-200 bg-white text-slate-600 hover:text-slate-900 dark:border-zinc-800 dark:bg-[#111114] dark:text-zinc-400 dark:hover:text-zinc-100"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search
              size={13}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-zinc-500"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search action, item, member..."
              className="h-9 w-56 rounded-lg border border-slate-200 bg-white pl-8 pr-3 text-xs text-slate-900 outline-none placeholder:text-slate-400 focus:border-indigo-500 dark:border-zinc-800 dark:bg-[#111114] dark:text-zinc-100 dark:placeholder:text-zinc-500"
            />
          </div>

          {members.length > 0 && (
            <select
              aria-label="Filter by teammate"
              value={actorOid}
              onChange={(e) => setActorOid(e.target.value)}
              className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 outline-none focus:border-indigo-500 dark:border-zinc-800 dark:bg-[#111114] dark:text-zinc-200"
            >
              <option value="">All Teammates</option>
              {members.map((m) => (
                <option key={m.oid} value={m.oid}>
                  {m.displayName}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700 dark:border-rose-500/25 dark:bg-rose-500/12 dark:text-rose-300"
        >
          {error}
        </div>
      )}

      {loading ? (
        <div className="flex min-h-[320px] items-center justify-center rounded-xl border border-slate-200/85 bg-white p-8 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-zinc-800 dark:bg-[#111114]">
          <MeshDefendLoader label="Loading team activity..." />
        </div>
      ) : events.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 bg-white py-14 text-center text-xs text-slate-500 dark:border-zinc-800 dark:bg-[#111114] dark:text-zinc-400">
          No team activity found matching the current filters.
        </div>
      ) : (
        <div className="divide-y divide-slate-100 rounded-xl border border-slate-200/85 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:divide-zinc-800/80 dark:border-zinc-800 dark:bg-[#111114]">
          {events.map((ev) => {
            const mod = formatModuleBadge(ev.entityType);
            const targetText = formatTargetLabel(ev);
            const rel = formatRelativeTime(ev.createdAt);
            const fullDate = Number.isNaN(Date.parse(ev.createdAt))
              ? ev.createdAt
              : new Date(ev.createdAt).toLocaleString();
            const deepLink =
              ev.entityType === "cyber_incident" && ev.entityId
                ? `/cyber-incidents?id=${encodeURIComponent(ev.entityId)}`
                : mod.href;

            return (
              <div
                key={ev.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 transition-colors hover:bg-slate-50/70 dark:hover:bg-zinc-900/60"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-semibold text-slate-900 dark:text-zinc-100">
                      {ev.actorName}
                    </span>
                    {ev.actorDepartment && (
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-zinc-800 dark:text-zinc-400">
                        {ev.actorDepartment}
                      </span>
                    )}
                    <span className="font-medium text-slate-700 dark:text-zinc-200">
                      {formatActionLabel(ev.action)}
                    </span>
                    <span className="rounded-full bg-[#EEF2FF] px-2 py-0.5 text-[10px] font-semibold text-[#4F46E5] dark:bg-indigo-500/15 dark:text-indigo-300">
                      {mod.label}
                    </span>
                  </div>
                  <div className="truncate text-[11px] text-slate-500 dark:text-zinc-400">
                    {targetText}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-3">
                  <span
                    title={fullDate}
                    className="text-[11px] text-slate-400 dark:text-zinc-500"
                  >
                    {rel || fullDate}
                  </span>
                  {deepLink && (
                    <Link
                      href={deepLink}
                      className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 px-2 text-[11px] font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                    >
                      Open <ExternalLink size={10} />
                    </Link>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
