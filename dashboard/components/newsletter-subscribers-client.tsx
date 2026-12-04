"use client";

import { useCallback, useEffect, useState } from "react";
import { CreatePublishBackLink } from "@/components/create-publish-back-link";
import {
  CheckCircle2,
  Download,
  LoaderCircle,
  Mail,
  RefreshCw,
  Search,
  Trash2,
  UserCheck,
  UserX,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { NewsletterSubscriberRow, NewsletterSummary } from "@/lib/newsletter";

type StatusFilter = "all" | "active" | "unsubscribed";

type Props = {
  initialCanEdit: boolean;
  initialCanDelete: boolean;
  isPreview: boolean;
};

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "—";
  return parsed.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function NewsletterSubscribersClient({
  initialCanEdit,
  initialCanDelete,
  isPreview,
}: Props) {
  const [subscribers, setSubscribers] = useState<NewsletterSubscriberRow[]>([]);
  const [summary, setSummary] = useState<NewsletterSummary>({
    total: 0,
    active: 0,
    unsubscribed: 0,
    last7Days: 0,
  });
  const [canEdit, setCanEdit] = useState(initialCanEdit);
  const [canDelete, setCanDelete] = useState(initialCanDelete);
  const [previewMode, setPreviewMode] = useState(isPreview);

  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState("");
  const [noticeMsg, setNoticeMsg] = useState("");

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 220);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const loadSubscribers = useCallback(async () => {
    setLoading(true);
    setErrorMsg("");
    try {
      const qs = new URLSearchParams();
      if (debouncedSearch) qs.set("q", debouncedSearch);
      if (statusFilter !== "all") qs.set("status", statusFilter);

      const res = await fetch(`/api/newsletter/subscribers?${qs.toString()}`, {
        cache: "no-store",
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(json?.error || "Could not load subscribers.");
        return;
      }

      setSubscribers(Array.isArray(json.subscribers) ? json.subscribers : []);
      if (json.summary) {
        setSummary({
          total: Number(json.summary.total ?? 0),
          active: Number(json.summary.active ?? 0),
          unsubscribed: Number(json.summary.unsubscribed ?? 0),
          last7Days: Number(json.summary.last7Days ?? 0),
        });
      }
      if (json.permissions) {
        setCanEdit(Boolean(json.permissions.canEdit));
        setCanDelete(Boolean(json.permissions.canDelete));
        setPreviewMode(Boolean(json.permissions.isPreview));
      }
    } catch {
      setErrorMsg("Unable to reach the dashboard server.");
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, statusFilter]);

  useEffect(() => {
    void loadSubscribers();
  }, [loadSubscribers]);

  async function handleExportCsv() {
    setExporting(true);
    setErrorMsg("");
    try {
      const qs = new URLSearchParams({ format: "csv" });
      if (debouncedSearch) qs.set("q", debouncedSearch);
      if (statusFilter !== "all") qs.set("status", statusFilter);

      const res = await fetch(`/api/newsletter/subscribers?${qs.toString()}`, {
        cache: "no-store",
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setErrorMsg(err?.error || "CSV export failed.");
        return;
      }

      const blob = await res.blob();
      const disposition = res.headers.get("content-disposition") ?? "";
      const match = disposition.match(/filename="([^"]+)"/i);
      const filename =
        match?.[1] || `wtr-newsletter-subscribers-${new Date().toISOString().slice(0, 10)}.csv`;

      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(objectUrl);
      setNoticeMsg(`Exported ${subscribers.length} subscriber(s) to ${filename}.`);
    } catch {
      setErrorMsg("Could not export CSV file.");
    } finally {
      setExporting(false);
    }
  }

  async function handleToggleStatus(row: NewsletterSubscriberRow) {
    if (!canEdit || busyId) return;
    const nextStatus = row.status === "active" ? "unsubscribed" : "active";
    setBusyId(row.id);
    setErrorMsg("");
    setNoticeMsg("");
    try {
      const res = await fetch("/api/newsletter/subscribers", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: row.id, status: nextStatus }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(json?.error || "Could not update subscriber status.");
        return;
      }
      setNoticeMsg(
        nextStatus === "unsubscribed"
          ? `Unsubscribed ${row.email}.`
          : `Reactivated ${row.email}.`,
      );
      await loadSubscribers();
    } catch {
      setErrorMsg("Network error while updating subscriber.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(row: NewsletterSubscriberRow) {
    if (!canDelete || busyId) return;
    setBusyId(row.id);
    setErrorMsg("");
    setNoticeMsg("");
    try {
      const res = await fetch(`/api/newsletter/subscribers?id=${encodeURIComponent(row.id)}`, {
        method: "DELETE",
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrorMsg(json?.error || "Could not delete subscriber.");
        return;
      }
      setConfirmDeleteId(null);
      setNoticeMsg(`Removed ${row.email} from the registry.`);
      await loadSubscribers();
    } catch {
      setErrorMsg("Network error while deleting subscriber.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-5 px-4 py-6 sm:px-6 lg:px-8">
      {/* Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200/80 dark:border-zinc-800 pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <CreatePublishBackLink />
            <div className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200/80 dark:border-indigo-500/30 bg-[#EEF2FF] dark:bg-indigo-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-[#4F46E5] dark:text-indigo-300">
              <Mail size={12} />
              What The Resilience (WTR)
            </div>
          </div>
          <h1 className="mt-2 text-[22px] font-semibold tracking-tight text-slate-900 dark:text-zinc-100">
            Newsletter Subscribers
          </h1>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-zinc-400">
            Manage signups collected from the public MeshDefend marketing website and export active mailing lists.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void loadSubscribers()}
            disabled={loading}
          >
            <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
            Refresh
          </Button>
          <Button
            size="sm"
            onClick={() => void handleExportCsv()}
            disabled={exporting || loading}
            className="bg-slate-950 dark:bg-white text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200"
          >
            {exporting ? <LoaderCircle size={13} className="animate-spin" /> : <Download size={13} />}
            Export CSV
          </Button>
        </div>
      </div>

      {/* Preview Mode Notice */}
      {previewMode && (
        <div className="rounded-xl border border-amber-200/80 dark:border-amber-500/25 bg-amber-50 dark:bg-amber-500/12 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300">
          Preview mode is read-only. Sign in with a workspace account to change subscriber status or delete records.
        </div>
      )}

      {/* Alerts */}
      {errorMsg && (
        <div role="alert" className="rounded-xl border border-rose-200/80 dark:border-rose-500/25 bg-rose-50 dark:bg-rose-500/12 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
          {errorMsg}
        </div>
      )}
      {noticeMsg && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200/80 dark:border-emerald-500/25 bg-emerald-50 dark:bg-emerald-500/12 px-3.5 py-2.5 text-xs text-emerald-800 dark:text-emerald-300">
          <CheckCircle2 size={14} className="shrink-0" />
          <span>{noticeMsg}</span>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card className="p-4">
          <div className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">Total Subscribers</div>
          <div className="mt-1 text-2xl font-semibold text-slate-900 dark:text-zinc-100">
            {summary.total.toLocaleString()}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">Active</div>
          <div className="mt-1 text-2xl font-semibold text-emerald-600 dark:text-emerald-400">
            {summary.active.toLocaleString()}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">Unsubscribed</div>
          <div className="mt-1 text-2xl font-semibold text-slate-700 dark:text-zinc-300">
            {summary.unsubscribed.toLocaleString()}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">New in Last 7 Days</div>
          <div className="mt-1 text-2xl font-semibold text-[#4F46E5] dark:text-indigo-300">
            {summary.last7Days.toLocaleString()}
          </div>
        </Card>
      </div>

      {/* Filters & Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative min-w-[240px] flex-1 sm:max-w-sm">
          <Search
            size={14}
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-zinc-500"
          />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search by email or source page..."
            className="h-9 w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] pl-8 pr-3 text-xs text-slate-900 dark:text-zinc-100 shadow-[0_1px_2px_rgba(15,23,42,0.02)] placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 focus:outline-none"
          />
        </div>

        <div className="inline-flex rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-0.5 shadow-[0_1px_2px_rgba(15,23,42,0.02)]">
          {(
            [
              { id: "all", label: "All" },
              { id: "active", label: "Active" },
              { id: "unsubscribed", label: "Unsubscribed" },
            ] as const
          ).map((tab) => {
            const active = statusFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                  active
                    ? "bg-[#EEF2FF] dark:bg-indigo-500/15 text-[#4F46E5] dark:text-indigo-300"
                    : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Subscribers Table */}
      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-100 dark:border-zinc-800/70 bg-[#FAFAFB] dark:bg-[#17171B] text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
                <th className="px-4 py-3">Email</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Source Page</th>
                <th className="px-4 py-3 text-right">Submissions</th>
                <th className="px-4 py-3">Subscribed At</th>
                <th className="px-4 py-3">Last Activity</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-xs text-slate-500 dark:text-zinc-400">
                    <span className="inline-flex items-center gap-2">
                      <LoaderCircle size={14} className="animate-spin text-[#4F46E5] dark:text-indigo-300" />
                      Loading subscribers...
                    </span>
                  </td>
                </tr>
              ) : subscribers.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-xs text-slate-500 dark:text-zinc-400">
                    {debouncedSearch || statusFilter !== "all"
                      ? "No subscribers match your search or status filter."
                      : "No newsletter subscribers yet."}
                  </td>
                </tr>
              ) : (
                subscribers.map((row) => {
                  const isBusy = busyId === row.id;
                  const confirming = confirmDeleteId === row.id;
                  return (
                    <tr
                      key={row.id}
                      className="border-b border-slate-100 dark:border-zinc-800/70 last:border-b-0 hover:bg-slate-50/70 dark:hover:bg-zinc-900/65 dark:hover:bg-zinc-900/70"
                    >
                      <td className="px-4 py-3 font-medium text-slate-900 dark:text-zinc-100">{row.email}</td>
                      <td className="px-4 py-3">
                        {row.status === "active" ? (
                          <Badge variant="success">
                            <span className="size-1.5 rounded-full bg-emerald-500" />
                            Active
                          </Badge>
                        ) : (
                          <Badge variant="secondary">
                            <span className="size-1.5 rounded-full bg-slate-400" />
                            Unsubscribed
                          </Badge>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-slate-600 dark:text-zinc-400">
                        {row.source_page || "/"}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-slate-700 dark:text-zinc-300">
                        {row.submission_count}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-slate-500 dark:text-zinc-400">
                        {formatDateTime(row.subscribed_at)}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-slate-500 dark:text-zinc-400">
                        {formatDateTime(row.last_subscribed_at)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {canEdit && (
                            <Button
                              variant="outline"
                              size="xs"
                              disabled={isBusy}
                              onClick={() => void handleToggleStatus(row)}
                            >
                              {isBusy ? (
                                <LoaderCircle size={11} className="animate-spin" />
                              ) : row.status === "active" ? (
                                <UserX size={11} />
                              ) : (
                                <UserCheck size={11} />
                              )}
                              {row.status === "active" ? "Unsubscribe" : "Reactivate"}
                            </Button>
                          )}

                          {canDelete && !confirming && (
                            <Button
                              variant="ghost"
                              size="xs"
                              disabled={isBusy}
                              onClick={() => setConfirmDeleteId(row.id)}
                              className="text-red-600 dark:text-rose-400 hover:bg-red-50 dark:hover:bg-rose-500/15 hover:text-red-700 dark:hover:text-rose-300"
                              aria-label={`Delete ${row.email}`}
                            >
                              <Trash2 size={12} />
                            </Button>
                          )}

                          {canDelete && confirming && (
                            <div className="inline-flex items-center gap-1 rounded border border-red-200 dark:border-rose-500/25 bg-red-50 dark:bg-rose-500/12 px-1.5 py-0.5">
                              <span className="text-[11px] font-medium text-red-700 dark:text-rose-300">Delete?</span>
                              <Button
                                variant="destructive"
                                size="xs"
                                disabled={isBusy}
                                onClick={() => void handleDelete(row)}
                              >
                                {isBusy ? <LoaderCircle size={11} className="animate-spin" /> : "Yes"}
                              </Button>
                              <Button
                                variant="ghost"
                                size="xs"
                                disabled={isBusy}
                                onClick={() => setConfirmDeleteId(null)}
                              >
                                No
                              </Button>
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
