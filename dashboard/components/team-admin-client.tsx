"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  Activity,
  Ban,
  CheckCircle2,
  KeyRound,
  LoaderCircle,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
  UserCheck,
  Users,
} from "lucide-react";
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
  lastUsedAt: string;
};

const ALL_ROLES: Array<{ role: AppRole; label: string; hint: string }> = [
  { role: "admin", label: "Admin", hint: "Full console, RBAC & workspace control" },
  { role: "approver", label: "Approver", hint: "Approve drafts, manage sources & Brand Brain" },
  { role: "member", label: "Member", hint: "Standard team workspace & collaboration" },
  { role: "viewer", label: "Viewer", hint: "Read-only observer" },
];

const DEPARTMENTS = ["GTM / Sales", "Security Intel", "Content", "Leadership"] as const;

type DeletedPostRow = {
  postId: string;
  author: string;
  excerpt: string;
  publishedAt: string | null;
  deletedAt: string;
  deletedByName: string;
  reason: string;
};

export function TeamAdminClient({ currentOid }: { currentOid: string }) {
  const [tab, setTab] = useState<"members" | "allowlist" | "usage" | "deleted">("members");
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [allowlist, setAllowlist] = useState<AllowlistRow[]>([]);
  const [usageRows, setUsageRows] = useState<UsageRow[]>([]);
  const [deletedPosts, setDeletedPosts] = useState<DeletedPostRow[]>([]);
  const [usageHours, setUsageHours] = useState<number>(24);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Allowlist form
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<AppRole>("member");
  const [inviteDept, setInviteDept] = useState<string>("GTM / Sales");
  const [inviteNote, setInviteNote] = useState("");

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
      setNotice("Restored LinkedIn post back to the active team feed.");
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
      setNotice("Permanently removed LinkedIn post.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Purge failed.");
    } finally {
      setBusyId(null);
    }
  }

  useEffect(() => {
    void loadData();
  }, [loadData]);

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
      setUsers((prev) =>
        prev.map((u) => (u.oid === targetOid ? { ...u, ...json.user } : u)),
      );
      setNotice(successMessage);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update user.");
    } finally {
      setBusyId(null);
    }
  }

  function toggleRole(user: AdminUserRow, role: AppRole) {
    const has = user.roles.includes(role);
    const next = has ? user.roles.filter((r) => r !== role) : [...user.roles, role];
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
      if (!res.ok) throw new Error(json?.error || "Could not add email to allowlist.");
      setInviteEmail("");
      setInviteNote("");
      setNotice(`Added ${json.entry.email} to allowlist (${json.entry.defaultRole}).`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save allowlist entry.");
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
      if (!res.ok) throw new Error(json?.error || "Could not remove allowlist entry.");
      setAllowlist((prev) => prev.filter((item) => item.email !== email));
      setNotice(`Removed ${email} from allowlist.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove allowlist entry.");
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
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200/80 pb-5">
        <div>
          <div className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200/80 bg-[#EEF2FF] px-2.5 py-0.5 text-[11px] font-semibold text-[#4F46E5]">
            <ShieldCheck size={12} />
            Admin Console
          </div>
          <h1 className="mt-1.5 text-[22px] font-semibold tracking-tight text-slate-900">
            MeshDefend Team & Access Control
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Manage verified <code className="rounded bg-slate-100 px-1 py-0.5 text-slate-800">@meshdefend.ai</code> employees, multi-approver roles, session revocations, and hourly AI cost quotas.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadData()}
          disabled={loading}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 shadow-[0_1px_2px_rgba(15,23,42,0.02)] hover:border-slate-300 hover:bg-slate-50 disabled:opacity-60"
        >
          <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
          Refresh
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-slate-200/85 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="text-[11px] font-medium text-slate-500">Active Members</div>
          <div className="mt-1 text-2xl font-semibold text-slate-900">{activeCount}</div>
        </div>
        <div className="rounded-xl border border-slate-200/85 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="text-[11px] font-medium text-slate-500">Workspace Admins</div>
          <div className="mt-1 text-2xl font-semibold text-slate-900">{adminCount}</div>
        </div>
        <div className="rounded-xl border border-slate-200/85 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="text-[11px] font-medium text-slate-500">Active Approvers</div>
          <div className="mt-1 text-2xl font-semibold text-[#4F46E5]">{approverCount}</div>
        </div>
        <div className="rounded-xl border border-slate-200/85 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="text-[11px] font-medium text-slate-500">Allowlist Rules</div>
          <div className="mt-1 text-2xl font-semibold text-slate-900">{allowlist.length}</div>
        </div>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-700">
          {notice}
        </div>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 text-xs font-medium shadow-[0_1px_2px_rgba(15,23,42,0.02)]">
          <button
            type="button"
            onClick={() => setTab("members")}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-1.5 transition ${
              tab === "members" ? "bg-[#EEF2FF] text-[#4F46E5]" : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <Users size={14} />
            Members & Roles ({users.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("allowlist")}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-1.5 transition ${
              tab === "allowlist" ? "bg-[#EEF2FF] text-[#4F46E5]" : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <KeyRound size={14} />
            Allowlist & External ({allowlist.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("usage")}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-1.5 transition ${
              tab === "usage" ? "bg-[#EEF2FF] text-[#4F46E5]" : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <Activity size={14} />
            Quota & AI Usage
          </button>
          <button
            type="button"
            onClick={() => setTab("deleted")}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-1.5 transition ${
              tab === "deleted" ? "bg-[#EEF2FF] text-[#4F46E5]" : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <Trash2 size={14} />
            Recycle Bin ({deletedPosts.length})
          </button>
        </div>

        {tab === "members" && (
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by name, email, department..."
            className="h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 sm:w-64"
          />
        )}
      </div>

      {loading ? (
        <div className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200 bg-white py-16 text-xs text-slate-500">
          <LoaderCircle size={16} className="animate-spin" />
          Loading team directory…
        </div>
      ) : tab === "members" ? (
        <div className="space-y-3">
          {filteredUsers.map((u) => {
            const isSelf = u.oid === currentOid;
            const busy = busyId === u.oid;
            return (
              <div
                key={u.oid}
                className={`rounded-2xl border p-4 transition ${
                  u.active ? "border-slate-200 bg-white" : "border-slate-200/70 bg-slate-50 opacity-75"
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900">{u.displayName}</span>
                      {isSelf && (
                        <span className="rounded-md bg-slate-900 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                          You
                        </span>
                      )}
                      {u.active ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700">
                          <CheckCircle2 size={11} />
                          Active
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 text-[10.5px] font-semibold text-rose-700">
                          <Ban size={11} />
                          Deactivated
                        </span>
                      )}
                      <span className="font-mono text-[10px] text-slate-400">v{u.sessionVersion}</span>
                    </div>
                    <div className="text-xs text-slate-600">{u.email || u.oid}</div>
                    <div className="text-[11px] text-slate-400">
                      Last active:{" "}
                      {u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString() : "Never"}
                    </div>
                  </div>

                  {/* Department + Session & Status controls */}
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label={`Department for ${u.displayName}`}
                      value={u.department}
                      disabled={busy}
                      onChange={(e) =>
                        void patchUser(u.oid, { department: e.target.value }, `Updated department for ${u.displayName}.`)
                      }
                      className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-800 outline-none focus:border-indigo-500"
                    >
                      {DEPARTMENTS.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void patchUser(u.oid, { revokeSession: true }, `Signed out active sessions for ${u.displayName}.`)
                      }
                      className="h-8 cursor-pointer rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                      title="Invalidate all active JWT cookies for this user immediately"
                    >
                      Force Logout
                    </button>

                    {!isSelf && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void patchUser(
                            u.oid,
                            { active: !u.active },
                            u.active ? `Deactivated ${u.displayName}.` : `Re-activated ${u.displayName}.`,
                          )
                        }
                        className={`inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg px-2.5 text-xs font-semibold transition disabled:opacity-50 ${
                          u.active
                            ? "border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                            : "border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                        }`}
                      >
                        {u.active ? <Ban size={12} /> : <UserCheck size={12} />}
                        {u.active ? "Deactivate" : "Reactivate"}
                      </button>
                    )}
                  </div>
                </div>

                {/* Role Checkboxes */}
                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                  <span className="text-[11px] font-medium text-slate-500 mr-1">Roles:</span>
                  {ALL_ROLES.map(({ role, label, hint }) => {
                    const checked = u.roles.includes(role);
                    const disableSelfAdmin = isSelf && role === "admin" && checked;
                    return (
                      <button
                        key={role}
                        type="button"
                        disabled={busy || disableSelfAdmin}
                        title={hint}
                        onClick={() => toggleRole(u, role)}
                        className={`cursor-pointer rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                          checked
                            ? role === "admin"
                              ? "border-slate-950 bg-slate-950 text-white"
                              : role === "approver"
                                ? "border-indigo-300 bg-[#EEF2FF] text-[#4F46E5]"
                                : "border-slate-300 bg-slate-100 text-slate-900"
                            : "border-slate-200 bg-white text-slate-500 hover:border-slate-300 hover:text-slate-800"
                        } disabled:cursor-not-allowed disabled:opacity-60`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      ) : tab === "allowlist" ? (
        <div className="grid gap-6 lg:grid-cols-12">
          <form
            onSubmit={addAllowlist}
            className="space-y-3.5 rounded-xl border border-slate-200/85 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] lg:col-span-5"
          >
            <h2 className="text-sm font-semibold text-slate-900">
              Pre-Assign Role or Allow External Email
            </h2>
            <p className="text-xs text-slate-500">
              All <code className="rounded bg-slate-100 px-1">@meshdefend.ai</code> users join automatically after email verification. Use this list to pre-grant Admin/Approver/Viewer roles or invite trusted external advisors.
            </p>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Email</label>
              <input
                type="email"
                required
                placeholder="teammate@meshdefend.ai or advisor@partner.com"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                className="h-10 w-full rounded-lg border border-slate-200 px-3 text-xs outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Default Role</label>
                <select
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value as AppRole)}
                  className="h-10 w-full rounded-lg border border-slate-200 px-2.5 text-xs outline-none focus:border-indigo-500"
                >
                  {ALL_ROLES.map((r) => (
                    <option key={r.role} value={r.role}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700">Department</label>
                <select
                  value={inviteDept}
                  onChange={(e) => setInviteDept(e.target.value)}
                  className="h-10 w-full rounded-lg border border-slate-200 px-2.5 text-xs outline-none focus:border-indigo-500"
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
              <label className="mb-1 block text-xs font-medium text-slate-700">Note</label>
              <input
                type="text"
                placeholder="Reason / team role note"
                value={inviteNote}
                onChange={(e) => setInviteNote(e.target.value)}
                className="h-10 w-full rounded-lg border border-slate-200 px-3 text-xs outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15"
              />
            </div>
            <button
              type="submit"
              disabled={busyId === "allowlist-add"}
              className="inline-flex h-10 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-slate-950 px-4 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
            >
              <Plus size={14} />
              Save Allowlist Entry
            </button>
          </form>

          <div className="space-y-2.5 lg:col-span-7">
            {allowlist.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 bg-white py-12 text-center text-xs text-slate-500">
                No pre-assigned allowlist rules yet.
              </div>
            ) : (
              allowlist.map((entry) => (
                <div
                  key={entry.email}
                  className="flex items-center justify-between gap-3 rounded-xl border border-slate-200/85 bg-white px-4 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-xs font-semibold text-slate-900">{entry.email}</span>
                      <span className="rounded-full bg-[#EEF2FF] px-2 py-0.5 text-[10.5px] font-semibold text-[#4F46E5]">
                        {entry.defaultRole}
                      </span>
                      <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[10.5px] text-slate-600">
                        {entry.department}
                      </span>
                    </div>
                    {entry.note && <div className="mt-0.5 text-[11px] text-slate-500">{entry.note}</div>}
                  </div>
                  <button
                    type="button"
                    onClick={() => void removeAllowlist(entry.email)}
                    disabled={busyId === `del:${entry.email}`}
                    className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                    title="Remove allowlist rule"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      ) : tab === "usage" ? (
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">AI & Scraping Quota Guardrails</h2>
              <p className="text-xs text-slate-500">Tracks per-user LLM generations, Apify scans, blog scrapes, and incident syncs.</p>
            </div>
            <select
              value={usageHours}
              onChange={(e) => setUsageHours(Number(e.target.value))}
              className="h-9 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-800"
            >
              <option value={24}>Last 24 hours</option>
              <option value={168}>Last 7 days</option>
              <option value={720}>Last 30 days</option>
            </select>
          </div>

          {usageRows.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">
              No metered AI or sync actions recorded in this window yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-400">
                    <th className="py-2 pr-4 font-semibold">Member</th>
                    <th className="py-2 pr-4 font-semibold">Department</th>
                    <th className="py-2 pr-4 font-semibold">Action Type</th>
                    <th className="py-2 pr-4 font-semibold text-right">Requests</th>
                    <th className="py-2 font-semibold text-right">Last Triggered</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {usageRows.map((row, idx) => (
                    <tr key={`${row.actorOid}-${row.actionType}-${idx}`}>
                      <td className="py-2.5 pr-4 font-medium text-slate-900">
                        <div>{row.displayName}</div>
                        <div className="text-[11px] font-normal text-slate-400">{row.email}</div>
                      </td>
                      <td className="py-2.5 pr-4 text-slate-600">{row.department || "—"}</td>
                      <td className="py-2.5 pr-4 font-mono text-[11px] text-slate-700">{row.actionType}</td>
                      <td className="py-2.5 pr-4 text-right font-semibold text-slate-900">{row.count}</td>
                      <td className="py-2.5 text-right text-slate-500">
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
        <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Soft-Deleted Social Posts (Recycle Bin)</h2>
            <p className="text-xs text-slate-500">Posts removed from Social Intelligence can be restored or permanently purged here.</p>
          </div>
          {deletedPosts.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">Recycle bin is empty.</div>
          ) : (
            <div className="divide-y divide-slate-100">
              {deletedPosts.map((p) => (
                <div key={p.postId} className="flex flex-wrap items-start justify-between gap-3 py-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-semibold text-slate-900">{p.author}</span>
                      <span className="text-[11px] text-slate-400">
                        Removed by {p.deletedByName} on {new Date(p.deletedAt).toLocaleString()}
                      </span>
                    </div>
                    <p className="line-clamp-2 text-xs text-slate-600">{p.excerpt}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busyId === `restore:${p.postId}`}
                      onClick={() => void restorePost(p.postId)}
                      className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100"
                    >
                      <RotateCcw size={12} />
                      Restore
                    </button>
                    <button
                      type="button"
                      disabled={busyId === `purge:${p.postId}`}
                      onClick={() => void purgePost(p.postId)}
                      className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                    >
                      <Trash2 size={12} />
                      Purge
                    </button>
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
