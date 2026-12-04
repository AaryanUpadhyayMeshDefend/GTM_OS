"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  Activity,
  Ban,
  Check,
  CheckCircle2,
  Clock,
  KeyRound,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
  UserCheck,
  Users,
} from "lucide-react";
import { MeshDefendLoader } from "@/components/meshdefend-loader";
import { TeamsPageHeader } from "@/components/teams-subnav";
import type { AppRole } from "@/lib/types";

type AdminUserRow = {
  oid: string;
  displayName: string;
  email: string;
  department: string;
  active: boolean;
  emailVerifiedAt: string | null;
  sessionVersion: number;
  lastLoginAt: string | null;
  createdAt: string;
  roles: AppRole[];
};

type AllowlistRow = {
  email: string;
  defaultRole: AppRole;
  department: string;
  invitedBy: string;
  note: string;
  createdAt: string;
};

type UsageRow = {
  actorOid: string;
  displayName: string;
  email: string;
  department: string;
  actionType: string;
  count: number;
  hourlyLimit?: number | null;
  lastUsedAt: string;
};

type DeletedPostRow = {
  postId: string;
  author: string;
  excerpt: string;
  publishedAt: string | null;
  deletedAt: string;
  deletedByName: string;
  reason: string;
};

const ALL_ROLES: Array<{ role: AppRole; label: string; hint: string }> = [
  { role: "admin", label: "Admin", hint: "Full console, access & role control" },
  { role: "approver", label: "Approver", hint: "Approve drafts, manage sources & Brand Brain" },
  { role: "member", label: "Member", hint: "Create, save & collaborate across workspaces" },
  { role: "viewer", label: "Viewer", hint: "Read-only access" },
];

const DEPARTMENTS = ["GTM / Sales", "Security Intel", "Content", "Leadership"] as const;

const USAGE_ACTION_LABELS: Record<string, string> = {
  ai_generate: "AI Generations",
  cyber_sync: "Incident Syncs",
  blog_scrape: "Web Intel Crawls",
  rfp_ops: "RFP Radar Scans & Analyses",
  hiring_sync: "Hiring Radar Syncs",
  social_scan: "LinkedIn Scans",
};

function formatUsageLabel(actionType: string): string {
  if (USAGE_ACTION_LABELS[actionType]) return USAGE_ACTION_LABELS[actionType];
  return actionType
    .replace(/_/g, " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function TeamAdminClient({ currentOid }: { currentOid: string }) {
  const [tab, setTab] = useState<"members" | "access" | "usage" | "deleted">("members");
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [allowlist, setAllowlist] = useState<AllowlistRow[]>([]);
  const [usageRows, setUsageRows] = useState<UsageRow[]>([]);
  const [deletedPosts, setDeletedPosts] = useState<DeletedPostRow[]>([]);
  const [usageHours, setUsageHours] = useState<number>(24);
  const [usageLoading, setUsageLoading] = useState(false);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [runningDigest, setRunningDigest] = useState(false);

  // Confirmations
  const [confirmUserAction, setConfirmUserAction] = useState<{
    oid: string;
    kind: "revoke" | "deactivate";
  } | null>(null);
  const [confirmRemoveEmail, setConfirmRemoveEmail] = useState<string | null>(null);
  const [confirmPurgePostId, setConfirmPurgePostId] = useState<string | null>(null);

  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Pre-approved access form
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<AppRole>("member");
  const [inviteDept, setInviteDept] = useState<string>("GTM / Sales");
  const [inviteNote, setInviteNote] = useState("");

  const loadUsageOnly = useCallback(async (hours: number) => {
    setUsageLoading(true);
    try {
      const usageRes = await fetch(`/api/team/admin/usage?hours=${hours}`, { cache: "no-store" });
      if (usageRes.ok) {
        const usageJson = await usageRes.json().catch(() => ({}));
        setUsageRows(usageJson.rows ?? []);
      }
    } finally {
      setUsageLoading(false);
    }
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [usersRes, usageRes, delRes] = await Promise.all([
        fetch("/api/team/admin/users", { cache: "no-store" }),
        fetch(`/api/team/admin/usage?hours=${usageHours}`, { cache: "no-store" }),
        fetch("/api/team/admin/deleted-posts", { cache: "no-store" }),
      ]);
      const usersJson = await usersRes.json().catch(() => ({}));
      if (!usersRes.ok) {
        throw new Error(usersJson?.error || "Could not load team directory.");
      }
      setUsers(usersJson.users ?? []);
      setAllowlist(usersJson.allowlist ?? []);

      if (usageRes.ok) {
        const usageJson = await usageRes.json().catch(() => ({}));
        setUsageRows(usageJson.rows ?? []);
      }
      if (delRes.ok) {
        const delJson = await delRes.json().catch(() => ({}));
        setDeletedPosts(delJson.deletedPosts ?? []);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load Team Admin data.");
    } finally {
      setLoading(false);
    }
  }, [usageHours]);

  useEffect(() => {
    void loadData();
    // Initial mount load; time-range changes in Usage call loadUsageOnly directly
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function runDigestNow() {
    if (runningDigest) return;
    setRunningDigest(true);
    setError("");
    setNotice("");
    try {
      const res = await fetch("/api/team/admin/run-digest", { method: "POST" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || "Could not trigger digest.");
      setNotice(
        `Sent Morning Digest to ${json.digest?.recipientsNotified ?? 0} active member(s) & ${json.followUps?.remindersSent ?? 0} follow-up reminder(s).`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not trigger digest.");
    } finally {
      setRunningDigest(false);
    }
  }

  async function restorePost(postId: string) {
    setBusyId(`restore:${postId}`);
    setError("");
    setNotice("");
    try {
      const res = await fetch("/api/team/admin/deleted-posts/restore", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ postId }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || "Could not restore post.");
      setDeletedPosts((prev) => prev.filter((p) => p.postId !== postId));
      setNotice("Restored LinkedIn post back to Social Signals.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Restore failed.");
    } finally {
      setBusyId(null);
    }
  }

  async function purgePost(postId: string) {
    setBusyId(`purge:${postId}`);
    setError("");
    setNotice("");
    try {
      const res = await fetch(`/api/team/admin/deleted-posts?postId=${encodeURIComponent(postId)}`, {
        method: "DELETE",
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || "Could not purge post.");
      setDeletedPosts((prev) => prev.filter((p) => p.postId !== postId));
      setConfirmPurgePostId(null);
      setNotice("Permanently removed LinkedIn post.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Purge failed.");
    } finally {
      setBusyId(null);
    }
  }

  async function patchUser(
    targetOid: string,
    payload: { roles?: AppRole[]; active?: boolean; department?: string; revokeSession?: boolean },
    successMessage: string,
  ) {
    setBusyId(targetOid);
    setError("");
    setNotice("");
    try {
      const res = await fetch(`/api/team/admin/users/${encodeURIComponent(targetOid)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json?.error || "Failed to update team member.");
      }
      setUsers((prev) => prev.map((u) => (u.oid === targetOid ? { ...u, ...json.user } : u)));
      setConfirmUserAction(null);
      setNotice(successMessage);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update user.");
    } finally {
      setBusyId(null);
    }
  }

  function toggleRole(user: AdminUserRow, role: AppRole) {
    const has = user.roles.includes(role);
    let next: AppRole[];

    if (role === "viewer") {
      // Viewer is mutually exclusive with write/admin roles
      if (has) {
        next = ["member"];
      } else {
        if (user.oid === currentOid) {
          setError("You cannot downgrade your own account to read-only Viewer.");
          return;
        }
        next = ["viewer"];
      }
    } else {
      const withoutViewer = user.roles.filter((r) => r !== "viewer");
      next = has ? withoutViewer.filter((r) => r !== role) : [...withoutViewer, role];
    }

    if (next.length === 0) {
      setError("Each team member must keep at least one role.");
      return;
    }
    void patchUser(user.oid, { roles: next }, `Updated roles for ${user.displayName}.`);
  }

  async function addAllowlist(e: FormEvent) {
    e.preventDefault();
    setBusyId("allowlist-add");
    setError("");
    setNotice("");
    try {
      const res = await fetch("/api/team/admin/allowlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: inviteEmail.trim(),
          defaultRole: inviteRole,
          department: inviteDept,
          note: inviteNote.trim(),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || "Could not save access rule.");
      setInviteEmail("");
      setInviteNote("");
      setNotice(`Saved pre-approved access rule for ${json.entry.email} (${json.entry.defaultRole}).`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save access rule.");
    } finally {
      setBusyId(null);
    }
  }

  async function removeAllowlist(email: string) {
    setBusyId(`del:${email}`);
    setError("");
    setNotice("");
    try {
      const res = await fetch(`/api/team/admin/allowlist?email=${encodeURIComponent(email)}`, {
        method: "DELETE",
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || "Could not remove access rule.");
      setAllowlist((prev) => prev.filter((item) => item.email !== email));
      setConfirmRemoveEmail(null);
      setNotice(`Removed access rule for ${email}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove access rule.");
    } finally {
      setBusyId(null);
    }
  }

  const filteredUsers = users.filter((u) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      u.displayName.toLowerCase().includes(q) ||
      u.email.toLowerCase().includes(q) ||
      u.department.toLowerCase().includes(q)
    );
  });

  const activeCount = users.filter((u) => u.active).length;
  const adminCount = users.filter((u) => u.active && u.roles.includes("admin")).length;
  const approverCount = users.filter((u) => u.active && u.roles.includes("approver")).length;

  return (
    <div className="space-y-4 px-3 py-2.5 sm:px-5 sm:py-3">
      <TeamsPageHeader
        title="Team & Access Control"
        description="Manage workspace members, roles, pre-approved access, usage limits, and deleted social posts."
        isAdmin
        actions={
          <>
            <button
              type="button"
              onClick={() => void runDigestNow()}
              disabled={runningDigest}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 shadow-[0_1px_2px_rgba(15,23,42,0.02)] hover:border-slate-300 hover:bg-slate-50 disabled:opacity-60 dark:border-zinc-800 dark:bg-[#111114] dark:text-zinc-300 dark:hover:border-zinc-700 dark:hover:bg-zinc-900"
            >
              <Sparkles size={12.5} className="text-[#4F46E5] dark:text-indigo-300" />
              {runningDigest ? "Sending Digest…" : "Run Morning Digest Now"}
            </button>
            <button
              type="button"
              onClick={() => void loadData()}
              disabled={loading}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 shadow-[0_1px_2px_rgba(15,23,42,0.02)] hover:border-slate-300 hover:bg-slate-50 disabled:opacity-60 dark:border-zinc-800 dark:bg-[#111114] dark:text-zinc-300 dark:hover:border-zinc-700 dark:hover:bg-zinc-900"
            >
              <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
              Refresh
            </button>
          </>
        }
      />

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-slate-200/85 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-zinc-800 dark:bg-[#111114]">
          <div className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">Active Members</div>
          <div className="mt-1 text-2xl font-semibold tabular-nums text-slate-900 dark:text-zinc-100">
            {activeCount}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200/85 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-zinc-800 dark:bg-[#111114]">
          <div className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">Admins</div>
          <div className="mt-1 text-2xl font-semibold tabular-nums text-slate-900 dark:text-zinc-100">
            {adminCount}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200/85 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-zinc-800 dark:bg-[#111114]">
          <div className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">Approvers</div>
          <div className="mt-1 text-2xl font-semibold tabular-nums text-[#4F46E5] dark:text-indigo-300">
            {approverCount}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200/85 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-zinc-800 dark:bg-[#111114]">
          <div className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">Pre-Approved Rules</div>
          <div className="mt-1 text-2xl font-semibold tabular-nums text-slate-900 dark:text-zinc-100">
            {allowlist.length}
          </div>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700 dark:border-rose-500/25 dark:bg-rose-500/12 dark:text-rose-300"
        >
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-700 dark:border-emerald-500/25 dark:bg-emerald-500/12 dark:text-emerald-300">
          {notice}
        </div>
      )}

      {/* Admin Inner Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap rounded-xl border border-slate-200 bg-white p-1 text-xs font-medium shadow-[0_1px_2px_rgba(15,23,42,0.02)] dark:border-zinc-800 dark:bg-[#111114]">
          <button
            type="button"
            onClick={() => setTab("members")}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-1.5 transition ${
              tab === "members"
                ? "bg-[#EEF2FF] text-[#4F46E5] dark:bg-indigo-500/15 dark:text-indigo-300"
                : "text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-100"
            }`}
          >
            <Users size={14} />
            Members &amp; Roles ({users.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("access")}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-1.5 transition ${
              tab === "access"
                ? "bg-[#EEF2FF] text-[#4F46E5] dark:bg-indigo-500/15 dark:text-indigo-300"
                : "text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-100"
            }`}
          >
            <KeyRound size={14} />
            Access &amp; Invites ({allowlist.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("usage")}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-1.5 transition ${
              tab === "usage"
                ? "bg-[#EEF2FF] text-[#4F46E5] dark:bg-indigo-500/15 dark:text-indigo-300"
                : "text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-100"
            }`}
          >
            <Activity size={14} />
            Usage &amp; Rate Limits
          </button>
          <button
            type="button"
            onClick={() => setTab("deleted")}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-1.5 transition ${
              tab === "deleted"
                ? "bg-[#EEF2FF] text-[#4F46E5] dark:bg-indigo-500/15 dark:text-indigo-300"
                : "text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-100"
            }`}
          >
            <Trash2 size={14} />
            Deleted Social Posts ({deletedPosts.length})
          </button>
        </div>

        {tab === "members" && (
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by name, email, department..."
            className="h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 outline-none placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 dark:border-zinc-800 dark:bg-[#111114] dark:text-zinc-100 dark:placeholder:text-zinc-500 sm:w-64"
          />
        )}
      </div>

      {loading ? (
        <div className="flex min-h-[320px] items-center justify-center rounded-2xl border border-slate-200 bg-white p-8 dark:border-zinc-800 dark:bg-[#111114]">
          <MeshDefendLoader label="Loading team admin..." />
        </div>
      ) : tab === "members" ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-slate-200/80 bg-slate-50/80 px-4 py-2 text-[11px] text-slate-600 dark:border-zinc-800 dark:bg-[#17171B] dark:text-zinc-400">
            {ALL_ROLES.map((r) => (
              <span key={r.role}>
                <strong className="text-slate-800 dark:text-zinc-200">{r.label}:</strong> {r.hint}
              </span>
            ))}
          </div>

          {filteredUsers.map((u) => {
            const isSelf = u.oid === currentOid;
            const busy = busyId === u.oid;
            const pendingConfirm = confirmUserAction?.oid === u.oid ? confirmUserAction.kind : null;

            return (
              <div
                key={u.oid}
                className={`rounded-2xl border p-4 transition ${
                  u.active
                    ? "border-slate-200 bg-white dark:border-zinc-800 dark:bg-[#111114]"
                    : "border-slate-200/70 bg-slate-50 opacity-80 dark:border-zinc-800 dark:bg-[#17171B]"
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                        {u.displayName}
                      </span>
                      {isSelf && (
                        <span className="rounded-md bg-slate-900 px-1.5 py-0.5 text-[10px] font-semibold text-white dark:bg-white dark:text-zinc-950">
                          You
                        </span>
                      )}
                      {u.active ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:bg-emerald-500/12 dark:text-emerald-300">
                          <CheckCircle2 size={11} />
                          Active
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[10.5px] font-semibold text-rose-700 dark:bg-rose-500/12 dark:text-rose-300">
                          <Ban size={11} />
                          Deactivated
                        </span>
                      )}
                      {u.emailVerifiedAt ? (
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600 dark:bg-zinc-800 dark:text-zinc-300">
                          Verified
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-medium text-amber-700 dark:bg-amber-500/12 dark:text-amber-300">
                          <Clock size={10} /> Pending Email Check
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-600 dark:text-zinc-400">{u.email || u.oid}</div>
                    <div className="text-[11px] text-slate-400 dark:text-zinc-500">
                      Last active: {u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString() : "Never"}
                    </div>
                  </div>

                  {/* Department + Session & Status controls */}
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label={`Department for ${u.displayName}`}
                      value={u.department}
                      disabled={busy}
                      onChange={(e) =>
                        void patchUser(
                          u.oid,
                          { department: e.target.value },
                          `Updated department for ${u.displayName}.`,
                        )
                      }
                      className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-800 outline-none focus:border-indigo-500 dark:border-zinc-800 dark:bg-[#17171B] dark:text-zinc-200"
                    >
                      {DEPARTMENTS.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>

                    {pendingConfirm === "revoke" ? (
                      <div className="flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2 py-1 dark:border-amber-500/25 dark:bg-amber-500/12">
                        <span className="text-[11px] font-medium text-amber-800 dark:text-amber-300">
                          Sign out everywhere?
                        </span>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void patchUser(
                              u.oid,
                              { revokeSession: true },
                              `Signed out active sessions for ${u.displayName}.`,
                            )
                          }
                          className="cursor-pointer rounded bg-amber-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
                        >
                          Confirm
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmUserAction(null)}
                          className="cursor-pointer rounded border border-slate-200 bg-white px-2 py-0.5 text-[10px] text-slate-600 hover:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setConfirmUserAction({ oid: u.oid, kind: "revoke" })}
                        className="h-8 cursor-pointer rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-zinc-800 dark:bg-[#17171B] dark:text-zinc-300 dark:hover:bg-zinc-800"
                        title="Sign out all active sessions for this user"
                      >
                        Revoke Sessions
                      </button>
                    )}

                    {!isSelf &&
                      (u.active ? (
                        pendingConfirm === "deactivate" ? (
                          <div className="flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2 py-1 dark:border-rose-500/25 dark:bg-rose-500/12">
                            <span className="text-[11px] font-medium text-rose-700 dark:text-rose-300">
                              Deactivate access?
                            </span>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                void patchUser(u.oid, { active: false }, `Deactivated ${u.displayName}.`)
                              }
                              className="cursor-pointer rounded bg-rose-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                            >
                              Confirm
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmUserAction(null)}
                              className="cursor-pointer rounded border border-slate-200 bg-white px-2 py-0.5 text-[10px] text-slate-600 hover:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setConfirmUserAction({ oid: u.oid, kind: "deactivate" })}
                            className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50 dark:border-rose-500/25 dark:bg-rose-500/12 dark:text-rose-300 dark:hover:bg-rose-500/25"
                          >
                            <Ban size={12} />
                            Deactivate
                          </button>
                        )
                      ) : (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void patchUser(u.oid, { active: true }, `Re-activated ${u.displayName}.`)
                          }
                          className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100 disabled:opacity-50 dark:border-emerald-500/25 dark:bg-emerald-500/12 dark:text-emerald-300 dark:hover:bg-emerald-500/25"
                        >
                          <UserCheck size={12} />
                          Reactivate
                        </button>
                      ))}
                  </div>
                </div>

                {/* Role Chips */}
                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3 dark:border-zinc-800/70">
                  <span className="mr-1 text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                    Roles:
                  </span>
                  {ALL_ROLES.map(({ role, label, hint }) => {
                    const checked = u.roles.includes(role);
                    const disableSelfAdmin = isSelf && role === "admin" && checked;
                    const disableSelfViewer = isSelf && role === "viewer" && !checked;
                    return (
                      <button
                        key={role}
                        type="button"
                        disabled={busy || disableSelfAdmin || disableSelfViewer}
                        title={hint}
                        onClick={() => toggleRole(u, role)}
                        className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                          checked
                            ? role === "admin"
                              ? "border-slate-950 bg-slate-950 text-white dark:border-white dark:bg-white dark:text-zinc-950"
                              : role === "approver"
                                ? "border-indigo-300 bg-[#EEF2FF] text-[#4F46E5] dark:border-indigo-500/40 dark:bg-indigo-500/15 dark:text-indigo-300"
                                : "border-slate-300 bg-slate-100 text-slate-900 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                            : "border-slate-200 bg-white text-slate-500 hover:border-slate-300 hover:text-slate-800 dark:border-zinc-800 dark:bg-[#111114] dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:text-zinc-200"
                        } disabled:cursor-not-allowed disabled:opacity-60`}
                      >
                        {checked && <Check size={11} />}
                        <span>{label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      ) : tab === "access" ? (
        <div className="grid gap-6 lg:grid-cols-12">
          <form
            onSubmit={addAllowlist}
            className="space-y-3.5 rounded-xl border border-slate-200/85 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-zinc-800 dark:bg-[#111114] lg:col-span-5"
          >
            <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
              Pre-Approve Access &amp; Default Role
            </h2>
            <p className="text-xs text-slate-500 dark:text-zinc-400">
              Verified <code className="rounded bg-slate-100 px-1 dark:bg-zinc-800">@meshdefend.ai</code> teammates join automatically. Add rules below to pre-assign Admin/Approver roles or invite external collaborators.
            </p>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                Email
              </label>
              <input
                type="email"
                required
                placeholder="teammate@meshdefend.ai or advisor@partner.com"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 outline-none placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 dark:border-zinc-800 dark:bg-[#17171B] dark:text-zinc-100 dark:placeholder:text-zinc-500"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                  Default Role
                </label>
                <select
                  aria-label="Default role"
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value as AppRole)}
                  className="h-10 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-900 outline-none focus:border-indigo-500 dark:border-zinc-800 dark:bg-[#17171B] dark:text-zinc-100"
                >
                  {ALL_ROLES.map((r) => (
                    <option key={r.role} value={r.role}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                  Department
                </label>
                <select
                  aria-label="Default department"
                  value={inviteDept}
                  onChange={(e) => setInviteDept(e.target.value)}
                  className="h-10 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-900 outline-none focus:border-indigo-500 dark:border-zinc-800 dark:bg-[#17171B] dark:text-zinc-100"
                >
                  {DEPARTMENTS.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                Note (Optional)
              </label>
              <input
                type="text"
                placeholder="Reason or team role note"
                value={inviteNote}
                onChange={(e) => setInviteNote(e.target.value)}
                className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 outline-none placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 dark:border-zinc-800 dark:bg-[#17171B] dark:text-zinc-100 dark:placeholder:text-zinc-500"
              />
            </div>
            <button
              type="submit"
              disabled={busyId === "allowlist-add"}
              className="inline-flex h-10 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-slate-950 px-4 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200"
            >
              <Plus size={14} />
              Save Access Rule
            </button>
          </form>

          <div className="space-y-2.5 lg:col-span-7">
            {allowlist.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 bg-white py-12 text-center text-xs text-slate-500 dark:border-zinc-800 dark:bg-[#111114] dark:text-zinc-400">
                No pre-approved access rules configured yet.
              </div>
            ) : (
              allowlist.map((entry) => (
                <div
                  key={entry.email}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/85 bg-white px-4 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-zinc-800 dark:bg-[#111114]"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-xs font-semibold text-slate-900 dark:text-zinc-100">
                        {entry.email}
                      </span>
                      <span className="rounded-full bg-[#EEF2FF] px-2 py-0.5 text-[10.5px] font-semibold capitalize text-[#4F46E5] dark:bg-indigo-500/15 dark:text-indigo-300">
                        {entry.defaultRole}
                      </span>
                      <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10.5px] text-slate-600 dark:bg-zinc-800 dark:text-zinc-400">
                        {entry.department}
                      </span>
                    </div>
                    {entry.note && (
                      <div className="mt-0.5 text-[11px] text-slate-500 dark:text-zinc-400">{entry.note}</div>
                    )}
                  </div>

                  {confirmRemoveEmail === entry.email ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busyId === `del:${entry.email}`}
                        onClick={() => void removeAllowlist(entry.email)}
                        className="cursor-pointer rounded bg-rose-600 px-2 py-1 text-[10px] font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                      >
                        Remove
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmRemoveEmail(null)}
                        className="cursor-pointer rounded border border-slate-200 px-2 py-1 text-[10px] text-slate-600 hover:bg-slate-50 dark:border-zinc-800 dark:text-zinc-300"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmRemoveEmail(entry.email)}
                      className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:text-zinc-500 dark:hover:bg-rose-500/15 dark:hover:text-rose-400"
                      title="Remove access rule"
                      aria-label={`Remove ${entry.email}`}
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      ) : tab === "usage" ? (
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 dark:border-zinc-800 dark:bg-[#111114]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                AI &amp; Sync Usage Guardrails
              </h2>
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                Per-member request totals compared against hourly workspace rate limits.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {usageLoading && (
                <span className="text-[11px] text-slate-400 dark:text-zinc-500">Updating…</span>
              )}
              <select
                aria-label="Usage time range"
                value={usageHours}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  setUsageHours(next);
                  void loadUsageOnly(next);
                }}
                className="h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-800 outline-none focus:border-indigo-500 dark:border-zinc-800 dark:bg-[#17171B] dark:text-zinc-200"
              >
                <option value={24}>Last 24 hours</option>
                <option value={168}>Last 7 days</option>
                <option value={720}>Last 30 days</option>
              </select>
            </div>
          </div>

          {usageRows.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500 dark:text-zinc-400">
              No metered AI or sync actions recorded in this window yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-400 dark:border-zinc-800 dark:text-zinc-500">
                    <th className="py-2 pr-4 font-semibold">Member</th>
                    <th className="py-2 pr-4 font-semibold">Department</th>
                    <th className="py-2 pr-4 font-semibold">Operation</th>
                    <th className="py-2 pr-4 text-right font-semibold">Requests</th>
                    <th className="py-2 pr-4 text-right font-semibold">Hourly Limit</th>
                    <th className="py-2 text-right font-semibold">Last Used</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/80">
                  {usageRows.map((row, idx) => (
                    <tr key={`${row.actorOid}-${row.actionType}-${idx}`}>
                      <td className="py-2.5 pr-4 font-medium text-slate-900 dark:text-zinc-100">
                        <div>{row.displayName}</div>
                        <div className="text-[11px] font-normal text-slate-400 dark:text-zinc-500">
                          {row.email}
                        </div>
                      </td>
                      <td className="py-2.5 pr-4 text-slate-600 dark:text-zinc-400">
                        {row.department || "—"}
                      </td>
                      <td className="py-2.5 pr-4 text-slate-700 dark:text-zinc-200">
                        {formatUsageLabel(row.actionType)}
                      </td>
                      <td className="py-2.5 pr-4 text-right font-semibold tabular-nums text-slate-900 dark:text-zinc-100">
                        {row.count}
                      </td>
                      <td className="py-2.5 pr-4 text-right font-mono text-[11px] text-slate-500 dark:text-zinc-400">
                        {row.hourlyLimit != null ? `${row.hourlyLimit}/hr` : "—"}
                      </td>
                      <td className="py-2.5 text-right text-slate-500 dark:text-zinc-400">
                        {new Date(row.lastUsedAt).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 dark:border-zinc-800 dark:bg-[#111114]">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
              Deleted Social Signals Posts
            </h2>
            <p className="text-xs text-slate-500 dark:text-zinc-400">
              LinkedIn posts removed by teammates can be restored here or permanently purged.
            </p>
          </div>
          {deletedPosts.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500 dark:text-zinc-400">
              No deleted LinkedIn posts waiting for review.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-zinc-800/80">
              {deletedPosts.map((p) => (
                <div key={p.postId} className="flex flex-wrap items-start justify-between gap-3 py-3.5">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-semibold text-slate-900 dark:text-zinc-100">{p.author}</span>
                      <span className="text-[11px] text-slate-400 dark:text-zinc-500">
                        Removed by {p.deletedByName} on {new Date(p.deletedAt).toLocaleString()}
                      </span>
                      {p.publishedAt && !Number.isNaN(Date.parse(p.publishedAt)) && (
                        <span className="text-[11px] text-slate-400 dark:text-zinc-500">
                          · Published {new Date(p.publishedAt).toLocaleDateString()}
                        </span>
                      )}
                    </div>
                    <p className="line-clamp-2 text-xs text-slate-600 dark:text-zinc-400">{p.excerpt}</p>
                    {p.reason && (
                      <div className="text-[11px] text-slate-500 dark:text-zinc-400">
                        Reason: <span className="italic">{p.reason}</span>
                      </div>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      disabled={busyId === `restore:${p.postId}`}
                      onClick={() => void restorePost(p.postId)}
                      className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-50 dark:border-emerald-500/25 dark:bg-emerald-500/12 dark:text-emerald-300 dark:hover:bg-emerald-500/25"
                    >
                      <RotateCcw size={12} />
                      Restore
                    </button>

                    {confirmPurgePostId === p.postId ? (
                      <div className="flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2 py-1 dark:border-rose-500/25 dark:bg-rose-500/12">
                        <span className="text-[11px] font-medium text-rose-700 dark:text-rose-300">
                          Purge forever?
                        </span>
                        <button
                          type="button"
                          disabled={busyId === `purge:${p.postId}`}
                          onClick={() => void purgePost(p.postId)}
                          className="cursor-pointer rounded bg-rose-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                        >
                          Confirm
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmPurgePostId(null)}
                          className="cursor-pointer rounded border border-slate-200 bg-white px-2 py-0.5 text-[10px] text-slate-600 hover:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmPurgePostId(p.postId)}
                        className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-500/25 dark:bg-rose-500/12 dark:text-rose-300 dark:hover:bg-rose-500/25"
                      >
                        <Trash2 size={12} />
                        Purge
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
