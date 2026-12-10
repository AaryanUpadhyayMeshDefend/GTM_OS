"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  ExternalLink,
  LoaderCircle,
  Megaphone,
  Newspaper,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import { CreatePublishBackLink } from "@/components/create-publish-back-link";
import type {
  WebsiteNewsroomItem,
  WebsiteNewsroomKind,
  WebsitePublishStatus,
} from "@/lib/website-cms-types";

type NewsroomStudioClientProps = {
  initialCanEdit: boolean;
  initialCanDelete: boolean;
};

type NewsroomFormState = {
  id?: string;
  kind: WebsiteNewsroomKind;
  title: string;
  dateLabel: string;
  publication: string;
  summary: string;
  ctaLabel: string;
  url: string;
  status: WebsitePublishStatus;
  sortOrder: number;
};

const DEFAULT_WEBSITE_ORIGIN = "https://www.meshdefend.ai";

function nextSortOrder(items: WebsiteNewsroomItem[], kind: WebsiteNewsroomKind): number {
  const maxOrder = items
    .filter((i) => i.kind === kind)
    .reduce((max, i) => (i.sortOrder > max ? i.sortOrder : max), 0);
  return maxOrder + 10;
}

function createEmptyForm(kind: WebsiteNewsroomKind, items: WebsiteNewsroomItem[]): NewsroomFormState {
  const todayLabel = new Date().toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
  return {
    kind,
    title: "",
    dateLabel: todayLabel,
    publication: kind === "announcement" ? "MeshDefend" : "",
    summary: "",
    ctaLabel: kind === "announcement" ? "Read announcement" : "Read coverage",
    url: "",
    status: "published",
    sortOrder: nextSortOrder(items, kind),
  };
}

function toEditForm(item: WebsiteNewsroomItem): NewsroomFormState {
  return {
    id: item.id,
    kind: item.kind,
    title: item.title,
    dateLabel: item.dateLabel,
    publication: item.publication,
    summary: item.summary,
    ctaLabel: item.ctaLabel || "Read announcement",
    url: item.url,
    status: item.status,
    sortOrder: item.sortOrder,
  };
}

export function NewsroomStudioClient({
  initialCanEdit,
  initialCanDelete,
}: NewsroomStudioClientProps) {
  const [items, setItems] = useState<WebsiteNewsroomItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [kindFilter, setKindFilter] = useState<"all" | WebsiteNewsroomKind>("all");
  const [editing, setEditing] = useState<NewsroomFormState | null>(null);
  const [notice, setNotice] = useState<{ type: "ok" | "error"; text: string } | null>(null);
  const [websiteOrigin, setWebsiteOrigin] = useState(DEFAULT_WEBSITE_ORIGIN);

  useEffect(() => {
    const h = window.location.hostname;
    if (h === "localhost" || h === "127.0.0.1") {
      setWebsiteOrigin("http://localhost:3001");
    }
  }, []);

  const loadItems = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/website/newsroom", { cache: "no-store" });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        items?: WebsiteNewsroomItem[];
      };
      if (!res.ok) throw new Error(json.error || `Failed (${res.status})`);
      setItems(Array.isArray(json.items) ? json.items : []);
    } catch (err) {
      setNotice({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to load newsroom items.",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadItems();
  }, [loadItems]);

  const counts = useMemo(() => {
    const live = items.filter((i) => i.status === "published").length;
    const announcements = items.filter((i) => i.kind === "announcement").length;
    const press = items.filter((i) => i.kind === "in_the_news").length;
    return { live, announcements, press };
  }, [items]);

  const filteredItems = useMemo(() => {
    if (kindFilter === "all") return items;
    return items.filter((i) => i.kind === kindFilter);
  }, [items, kindFilter]);

  async function saveItem(form: NewsroomFormState) {
    setSaving(true);
    setNotice(null);
    try {
      const res = await fetch("/api/website/newsroom", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: form.id,
          kind: form.kind,
          title: form.title.trim(),
          dateLabel: form.dateLabel.trim(),
          publication: form.publication.trim() || (form.kind === "announcement" ? "MeshDefend" : ""),
          summary: form.kind === "announcement" ? form.summary.trim() : "",
          ctaLabel: form.kind === "announcement" ? form.ctaLabel.trim() || "Read announcement" : "Read coverage",
          url: form.url.trim(),
          status: form.status,
          sortOrder: Number.isFinite(form.sortOrder) ? form.sortOrder : 100,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        item?: WebsiteNewsroomItem;
      };
      if (!res.ok || !json.item) throw new Error(json.error || `Failed (${res.status})`);
      setEditing(null);
      await loadItems();
      setNotice({ type: "ok", text: `Saved "${json.item.title}".` });
    } catch (err) {
      setNotice({
        type: "error",
        text: err instanceof Error ? err.message : "Could not save newsroom item.",
      });
    } finally {
      setSaving(false);
    }
  }

  async function togglePublishStatus(item: WebsiteNewsroomItem) {
    if (!initialCanEdit || busyId) return;
    const nextStatus: WebsitePublishStatus = item.status === "published" ? "draft" : "published";
    setBusyId(item.id);
    setNotice(null);
    try {
      const res = await fetch("/api/website/newsroom", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: item.id,
          kind: item.kind,
          title: item.title,
          dateLabel: item.dateLabel,
          publication: item.publication,
          summary: item.summary,
          ctaLabel: item.ctaLabel,
          url: item.url,
          status: nextStatus,
          sortOrder: item.sortOrder,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(json.error || `Failed (${res.status})`);
      await loadItems();
      setNotice({
        type: "ok",
        text: nextStatus === "published" ? `Published "${item.title}".` : `Moved "${item.title}" to Draft.`,
      });
    } catch (err) {
      setNotice({
        type: "error",
        text: err instanceof Error ? err.message : "Could not update status.",
      });
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(item: WebsiteNewsroomItem) {
    if (!initialCanDelete || busyId) return;
    if (!window.confirm(`Delete "${item.title}"?`)) return;
    setBusyId(item.id);
    setNotice(null);
    try {
      const res = await fetch(`/api/website/newsroom?id=${encodeURIComponent(item.id)}`, {
        method: "DELETE",
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(json.error || `Failed (${res.status})`);
      await loadItems();
      setNotice({ type: "ok", text: `Deleted "${item.title}".` });
    } catch (err) {
      setNotice({
        type: "error",
        text: err instanceof Error ? err.message : "Could not delete newsroom item.",
      });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50/70 dark:bg-[#09090B]">
      <div className="mx-auto w-full max-w-6xl space-y-4 px-4 py-5 sm:px-6">
        <header className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/85 dark:border-zinc-800 bg-white dark:bg-[#111114] px-4 py-3 shadow-2xs">
          <div className="flex flex-wrap items-center gap-2.5">
            <CreatePublishBackLink />
            <span className="text-slate-300 dark:text-zinc-700">/</span>
            <div className="flex items-center gap-2">
              <Newspaper size={16} className="text-violet-600 dark:text-violet-400" />
              <h1 className="text-[16px] font-semibold tracking-tight text-slate-900 dark:text-zinc-100">
                Newsroom
              </h1>
            </div>
            <span className="rounded-full border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900 px-2.5 py-0.5 text-[11px] font-medium text-slate-600 dark:text-zinc-300">
              {counts.live} live / {items.length} items
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <a
              href={`${websiteOrigin}/company/newsroom`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 text-xs font-medium text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800"
            >
              <ExternalLink size={13} />
              Open Live Newsroom
            </a>
            <button
              type="button"
              onClick={() => void loadItems()}
              disabled={loading}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 text-xs font-medium text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 disabled:opacity-50"
            >
              <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
              Refresh
            </button>
          </div>
        </header>

        {!initialCanEdit && (
          <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 px-4 py-2.5 text-xs text-amber-800 dark:text-amber-200">
            You have read-only access to Newsroom.
          </div>
        )}

        {notice && (
          <div
            className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-xs ${
              notice.type === "ok"
                ? "border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-200"
                : "border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300"
            }`}
          >
            <span>{notice.text}</span>
            <button type="button" onClick={() => setNotice(null)} className="text-[11px] font-semibold underline">
              Dismiss
            </button>
          </div>
        )}

        {/* Filter & Add Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: "all", label: `All (${items.length})` },
                { id: "announcement", label: `Announcements (${counts.announcements})` },
                { id: "in_the_news", label: `In the News (${counts.press})` },
              ] as const
            ).map((tab) => {
              const active = kindFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setKindFilter(tab.id)}
                  className={`h-8 cursor-pointer rounded-lg border px-3 text-xs font-medium transition-colors ${
                    active
                      ? "border-slate-900 dark:border-white bg-slate-900 dark:bg-white text-white dark:text-zinc-950"
                      : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-slate-600 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-800"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {initialCanEdit && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setEditing(createEmptyForm("announcement", items))}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-white px-3 text-xs font-medium text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200"
              >
                <Plus size={13} />
                Add Announcement
              </button>
              <button
                type="button"
                onClick={() => setEditing(createEmptyForm("in_the_news", items))}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 text-xs font-medium text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800"
              >
                <Plus size={13} />
                Add In the News
              </button>
            </div>
          )}
        </div>

        {/* Minimal Add / Edit Form */}
        {editing && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void saveItem(editing);
            }}
            className="space-y-3 rounded-xl border border-violet-200 dark:border-violet-800/60 bg-white dark:bg-[#111114] p-4 shadow-xs"
          >
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-zinc-800 pb-2.5">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                {editing.id ? "Edit Newsroom Item" : "New Newsroom Item"}
              </h2>
              <button
                type="button"
                onClick={() => setEditing(null)}
                aria-label="Close editor"
                className="rounded-md p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-zinc-800 hover:text-slate-700 dark:hover:text-zinc-200"
              >
                <X size={15} />
              </button>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-zinc-400">
                  Section
                </label>
                <select
                  aria-label="Newsroom section"
                  value={editing.kind}
                  onChange={(e) => {
                    const nextKind = e.target.value as WebsiteNewsroomKind;
                    setEditing((prev) =>
                      prev
                        ? {
                            ...prev,
                            kind: nextKind,
                            ctaLabel:
                              nextKind === "announcement"
                                ? prev.ctaLabel && prev.ctaLabel !== "Read coverage"
                                  ? prev.ctaLabel
                                  : "Read announcement"
                                : "Read coverage",
                          }
                        : null,
                    );
                  }}
                  className="h-9 w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-2.5 text-xs text-slate-900 dark:text-zinc-100"
                >
                  <option value="announcement">Company announcements</option>
                  <option value="in_the_news">In the news</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-zinc-400">
                  Date label
                </label>
                <input
                  type="text"
                  value={editing.dateLabel}
                  onChange={(e) => setEditing((prev) => (prev ? { ...prev, dateLabel: e.target.value } : null))}
                  placeholder="e.g. November 2025 or November 6, 2025"
                  className="h-9 w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-2.5 text-xs text-slate-900 dark:text-zinc-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-zinc-400">
                    Status
                  </label>
                  <select
                    aria-label="Publish status"
                    value={editing.status}
                    onChange={(e) =>
                      setEditing((prev) =>
                        prev ? { ...prev, status: e.target.value as WebsitePublishStatus } : null,
                      )
                    }
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-2 text-xs text-slate-900 dark:text-zinc-100"
                  >
                    <option value="published">Published</option>
                    <option value="draft">Draft</option>
                    <option value="archived">Archived</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-zinc-400">
                    Sort order
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={99999}
                    value={editing.sortOrder}
                    onChange={(e) =>
                      setEditing((prev) =>
                        prev ? { ...prev, sortOrder: Number.parseInt(e.target.value || "0", 10) || 0 } : null,
                      )
                    }
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-2.5 text-xs text-slate-900 dark:text-zinc-100"
                  />
                </div>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-zinc-400">
                  Headline / Title *
                </label>
                <input
                  type="text"
                  required
                  value={editing.title}
                  onChange={(e) => setEditing((prev) => (prev ? { ...prev, title: e.target.value } : null))}
                  placeholder="Headline shown on the Newsroom card"
                  className="h-9 w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-2.5 text-xs text-slate-900 dark:text-zinc-100"
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-zinc-400">
                  {editing.kind === "in_the_news" ? "Publication *" : "Source badge"}
                </label>
                <input
                  type="text"
                  required={editing.kind === "in_the_news"}
                  value={editing.publication}
                  onChange={(e) =>
                    setEditing((prev) => (prev ? { ...prev, publication: e.target.value } : null))
                  }
                  placeholder={
                    editing.kind === "in_the_news"
                      ? "e.g. The Economic Times"
                      : "e.g. MeshDefend or ResOC™ Platform"
                  }
                  className="h-9 w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-2.5 text-xs text-slate-900 dark:text-zinc-100"
                />
              </div>
            </div>

            {editing.kind === "announcement" && (
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-zinc-400">
                  Summary
                </label>
                <textarea
                  rows={2}
                  value={editing.summary}
                  onChange={(e) => setEditing((prev) => (prev ? { ...prev, summary: e.target.value } : null))}
                  placeholder="Short 1-2 sentence description under the headline"
                  className="w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-2.5 py-2 text-xs text-slate-900 dark:text-zinc-100"
                />
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <div className={editing.kind === "in_the_news" ? "sm:col-span-2" : ""}>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-zinc-400">
                  Destination URL *
                </label>
                <input
                  type="text"
                  required
                  value={editing.url}
                  onChange={(e) => setEditing((prev) => (prev ? { ...prev, url: e.target.value } : null))}
                  placeholder={
                    editing.kind === "announcement"
                      ? "https://... or /platform/cyber-resilience"
                      : "https://..."
                  }
                  className="h-9 w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-2.5 text-xs text-slate-900 dark:text-zinc-100"
                />
              </div>

              {editing.kind === "announcement" && (
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-zinc-400">
                    CTA label
                  </label>
                  <input
                    type="text"
                    value={editing.ctaLabel}
                    onChange={(e) => setEditing((prev) => (prev ? { ...prev, ctaLabel: e.target.value } : null))}
                    placeholder="Read announcement"
                    className="h-9 w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-2.5 text-xs text-slate-900 dark:text-zinc-100"
                  />
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="h-8 cursor-pointer rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 text-xs font-medium text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-white px-4 text-xs font-medium text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200 disabled:opacity-50"
              >
                {saving && <LoaderCircle size={13} className="animate-spin" />}
                {editing.id ? "Save Changes" : "Create Item"}
              </button>
            </div>
          </form>
        )}

        {/* Items List */}
        {loading && items.length === 0 ? (
          <div className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] py-16 text-xs text-slate-500 dark:text-zinc-400">
            <LoaderCircle size={15} className="animate-spin" />
            Loading newsroom items...
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] py-14 text-center text-xs text-slate-500 dark:text-zinc-400">
            No newsroom items in this filter yet.
          </div>
        ) : (
          <div className="space-y-2">
            {filteredItems.map((item) => {
              const isAnnouncement = item.kind === "announcement";
              const isBusy = busyId === item.id;
              return (
                <div
                  key={item.id}
                  className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-3.5"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium ${
                          isAnnouncement
                            ? "bg-violet-50 dark:bg-violet-500/15 text-violet-700 dark:text-violet-300"
                            : "bg-sky-50 dark:bg-sky-500/15 text-sky-700 dark:text-sky-300"
                        }`}
                      >
                        {isAnnouncement ? <Megaphone size={11} /> : <Newspaper size={11} />}
                        {isAnnouncement ? "Announcement" : "In the News"}
                      </span>

                      {item.publication && (
                        <span className="font-semibold text-slate-700 dark:text-zinc-200">{item.publication}</span>
                      )}

                      {item.dateLabel && (
                        <span className="text-slate-500 dark:text-zinc-400">{item.dateLabel}</span>
                      )}

                      <span
                        className={`rounded-full px-2 py-0.5 font-medium ${
                          item.status === "published"
                            ? "bg-emerald-50 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                            : item.status === "draft"
                              ? "bg-amber-50 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300"
                              : "bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-400"
                        }`}
                      >
                        {item.status}
                      </span>

                      <span className="text-slate-400 dark:text-zinc-500">#{item.sortOrder}</span>
                    </div>

                    <div className="text-sm font-semibold text-slate-900 dark:text-zinc-100">{item.title}</div>

                    {item.summary && (
                      <p className="text-xs leading-relaxed text-slate-600 dark:text-zinc-400">{item.summary}</p>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px] text-slate-500 dark:text-zinc-400">
                      <a
                        href={item.url.startsWith("/") ? `${websiteOrigin}${item.url}` : item.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex max-w-full items-center gap-1 truncate text-indigo-700 dark:text-indigo-300 hover:underline"
                      >
                        <span className="truncate">{item.url}</span>
                        <ExternalLink size={10} className="shrink-0" />
                      </a>
                      {isAnnouncement && item.ctaLabel && (
                        <span className="text-slate-400 dark:text-zinc-500">· CTA: {item.ctaLabel}</span>
                      )}
                    </div>
                  </div>

                  {initialCanEdit && (
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void togglePublishStatus(item)}
                        className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2.5 text-[11px] font-medium text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 disabled:opacity-50"
                      >
                        <CheckCircle2 size={12} />
                        {item.status === "published" ? "Unpublish" : "Publish"}
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setEditing(toEditForm(item))}
                        className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2.5 text-[11px] font-medium text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 disabled:opacity-50"
                      >
                        <Pencil size={12} />
                        Edit
                      </button>
                      {initialCanDelete && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDelete(item)}
                          aria-label={`Delete ${item.title}`}
                          className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-rose-200 dark:border-rose-900/50 bg-white dark:bg-zinc-900 px-2 text-[11px] font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40 disabled:opacity-50"
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
