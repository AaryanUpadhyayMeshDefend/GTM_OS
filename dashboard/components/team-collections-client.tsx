"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  Check,
  ExternalLink,
  Folder,
  FolderOpen,
  FolderPlus,
  Globe,
  LoaderCircle,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { MeshDefendLoader } from "@/components/meshdefend-loader";
import { TeamsPageHeader } from "@/components/teams-subnav";

type CollectionSummary = {
  id: string;
  name: string;
  description: string;
  ownerName: string;
  visibility: "team" | "private" | string;
  itemCount: number;
  isMine: boolean;
  updatedAt: string;
};

type CollectionItem = {
  id: string;
  entityType: string;
  entityId: string;
  title: string;
  subtitle: string;
  addedByName: string;
  note: string;
  addedAt: string;
};

type VisibilityFilter = "all" | "team" | "private";
type ModuleCategory = "all" | "incident" | "rfp" | "hiring" | "blog" | "linkedin";

function entityRoute(entityType: string, entityId: string): string {
  const t = entityType.toLowerCase();
  const hl = entityId ? `&highlight=${encodeURIComponent(entityId)}` : "";
  if (t.includes("cyber") || t === "incident") {
    return entityId
      ? `/cyber-incidents?id=${encodeURIComponent(entityId)}${hl}`
      : "/cyber-incidents";
  }
  if (t.includes("rfp")) {
    return entityId ? `/rfp-radar?id=${encodeURIComponent(entityId)}${hl}` : "/rfp-radar";
  }
  if (t.includes("hiring")) {
    return entityId ? `/hiring-radar?id=${encodeURIComponent(entityId)}${hl}` : "/hiring-radar";
  }
  if (t.includes("blog")) {
    return entityId ? `/blog-intelligence?articleId=${encodeURIComponent(entityId)}${hl}` : "/blog-intelligence";
  }
  if (t.includes("people")) {
    return entityId
      ? `/social-intelligence/people-tracker?postId=${encodeURIComponent(entityId)}${hl}`
      : "/social-intelligence/people-tracker";
  }
  if (t.includes("linkedin")) {
    return entityId ? `/social-intelligence?postId=${encodeURIComponent(entityId)}${hl}` : "/social-intelligence";
  }
  return "/teams";
}

function getModuleCategory(entityType: string): Exclude<ModuleCategory, "all"> | "other" {
  const t = entityType.toLowerCase();
  if (t.includes("cyber")) return "incident";
  if (t.includes("rfp")) return "rfp";
  if (t.includes("hiring")) return "hiring";
  if (t.includes("blog")) return "blog";
  if (t.includes("linkedin")) return "linkedin";
  return "other";
}

function getModuleMeta(entityType: string): { label: string; badgeClass: string } {
  const cat = getModuleCategory(entityType);
  if (cat === "incident") {
    return {
      label: "Incident",
      badgeClass:
        "bg-rose-50 text-rose-700 border-rose-200/70 dark:bg-rose-500/12 dark:text-rose-300 dark:border-rose-500/25",
    };
  }
  if (cat === "rfp") {
    return {
      label: "RFP",
      badgeClass:
        "bg-amber-50 text-amber-800 border-amber-200/70 dark:bg-amber-500/12 dark:text-amber-300 dark:border-amber-500/25",
    };
  }
  if (cat === "hiring") {
    return {
      label: "Hiring",
      badgeClass:
        "bg-emerald-50 text-emerald-700 border-emerald-200/70 dark:bg-emerald-500/12 dark:text-emerald-300 dark:border-emerald-500/25",
    };
  }
  if (cat === "blog") {
    return {
      label: "Web Intel",
      badgeClass:
        "bg-sky-50 text-sky-700 border-sky-200/70 dark:bg-sky-500/12 dark:text-sky-300 dark:border-sky-500/25",
    };
  }
  if (cat === "linkedin") {
    return {
      label: "LinkedIn",
      badgeClass:
        "bg-[#EEF2FF] text-[#4F46E5] border-indigo-200/70 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/30",
    };
  }
  return {
    label: entityType.replace(/_/g, " "),
    badgeClass:
      "bg-slate-100 text-slate-700 border-slate-200 dark:bg-zinc-800 dark:text-zinc-300 dark:border-zinc-700",
  };
}

function formatShortDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export function TeamCollectionsClient({ isAdmin = false }: { isAdmin?: boolean }) {
  const [collections, setCollections] = useState<CollectionSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [items, setItems] = useState<CollectionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // List & Item Filters
  const [search, setSearch] = useState("");
  const [visibilityFilter, setVisibilityFilter] = useState<VisibilityFilter>("all");
  const [itemSearch, setItemSearch] = useState("");
  const [itemModuleFilter, setItemModuleFilter] = useState<ModuleCategory>("all");

  // Modal state for Create / Edit Collection
  const [modalMode, setModalMode] = useState<"create" | "edit" | null>(null);
  const [formName, setFormName] = useState("");
  const [formDescription, setFormDescription] = useState("");
  const [formVisibility, setFormVisibility] = useState<"team" | "private">("team");
  const [submittingModal, setSubmittingModal] = useState(false);

  // Inline Delete Confirmations
  const [confirmDeleteColId, setConfirmDeleteColId] = useState<string | null>(null);
  const [deletingCol, setDeletingCol] = useState(false);
  const [confirmRemoveItemId, setConfirmRemoveItemId] = useState<string | null>(null);

  const [error, setError] = useState("");
  const detailAbortRef = useRef<AbortController | null>(null);

  const loadCollections = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/team/collections", { cache: "no-store" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || "Could not load collections.");
      const list: CollectionSummary[] = json.collections ?? [];
      setCollections(list);
      setSelectedId((prev) => (prev && list.some((c) => c.id === prev) ? prev : list[0]?.id ?? null));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load collections.");
    } finally {
      setLoading(false);
    }
  }, []);

  const loadItems = useCallback(async (colId: string) => {
    detailAbortRef.current?.abort();
    const controller = new AbortController();
    detailAbortRef.current = controller;
    setLoadingDetail(true);
    try {
      const res = await fetch(`/api/team/collections/${encodeURIComponent(colId)}`, {
        cache: "no-store",
        signal: controller.signal,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || "Could not load collection items.");
      if (!controller.signal.aborted) {
        setItems(json.items ?? []);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setError(err instanceof Error ? err.message : "Failed to load collection items.");
    } finally {
      if (!controller.signal.aborted) {
        setLoadingDetail(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadCollections();
    return () => detailAbortRef.current?.abort();
  }, [loadCollections]);

  useEffect(() => {
    setConfirmDeleteColId(null);
    setConfirmRemoveItemId(null);
    setItemSearch("");
    setItemModuleFilter("all");
    if (selectedId) void loadItems(selectedId);
    else setItems([]);
  }, [selectedId, loadItems]);

  useEffect(() => {
    if (!modalMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !submittingModal) setModalMode(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [modalMode, submittingModal]);

  const openCreateModal = () => {
    setFormName("");
    setFormDescription("");
    setFormVisibility("team");
    setError("");
    setModalMode("create");
  };

  const openEditModal = (col: CollectionSummary) => {
    setFormName(col.name);
    setFormDescription(col.description);
    setFormVisibility(col.visibility === "private" ? "private" : "team");
    setError("");
    setModalMode("edit");
  };

  async function handleModalSubmit(e: FormEvent) {
    e.preventDefault();
    if (!formName.trim() || submittingModal) return;
    setSubmittingModal(true);
    setError("");

    try {
      if (modalMode === "create") {
        const res = await fetch("/api/team/collections", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: formName.trim(),
            description: formDescription.trim(),
            visibility: formVisibility,
          }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json?.error || "Could not create collection.");
        setCollections((prev) => [json.collection, ...prev]);
        setSelectedId(json.collection.id);
        setModalMode(null);
      } else if (modalMode === "edit" && selectedId) {
        const res = await fetch(`/api/team/collections/${encodeURIComponent(selectedId)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: formName.trim(),
            description: formDescription.trim(),
            visibility: formVisibility,
          }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json?.error || "Could not update collection.");
        if (json.collection) {
          setCollections((prev) =>
            prev.map((c) => (c.id === selectedId ? { ...c, ...json.collection } : c)),
          );
        }
        setModalMode(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save collection.");
    } finally {
      setSubmittingModal(false);
    }
  }

  async function removeItem(itemId: string) {
    if (!selectedId) return;
    setError("");
    try {
      const res = await fetch(
        `/api/team/collections/${encodeURIComponent(selectedId)}/items/${encodeURIComponent(itemId)}`,
        { method: "DELETE" },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || "Could not remove item.");
      setItems((prev) => prev.filter((i) => i.id !== itemId));
      setCollections((prev) =>
        prev.map((c) => (c.id === selectedId ? { ...c, itemCount: Math.max(0, c.itemCount - 1) } : c)),
      );
      setConfirmRemoveItemId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove item.");
    }
  }

  async function deleteCollection(id: string) {
    setDeletingCol(true);
    setError("");
    try {
      const res = await fetch(`/api/team/collections/${encodeURIComponent(id)}`, { method: "DELETE" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || "Could not delete collection.");
      const remaining = collections.filter((c) => c.id !== id);
      setCollections(remaining);
      setSelectedId(remaining[0]?.id ?? null);
      setConfirmDeleteColId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed.");
    } finally {
      setDeletingCol(false);
    }
  }

  const filteredCollections = useMemo(() => {
    const q = search.trim().toLowerCase();
    return collections.filter((c) => {
      if (visibilityFilter === "team" && c.visibility === "private") return false;
      if (visibilityFilter === "private" && c.visibility !== "private") return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q) ||
        c.ownerName.toLowerCase().includes(q)
      );
    });
  }, [collections, search, visibilityFilter]);

  const activeCol = collections.find((c) => c.id === selectedId) ?? null;

  const moduleCounts = useMemo(() => {
    const counts: Record<ModuleCategory, number> = {
      all: items.length,
      incident: 0,
      rfp: 0,
      hiring: 0,
      blog: 0,
      linkedin: 0,
    };
    for (const item of items) {
      const cat = getModuleCategory(item.entityType);
      if (cat !== "other") counts[cat] += 1;
    }
    return counts;
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = itemSearch.trim().toLowerCase();
    return items.filter((item) => {
      if (itemModuleFilter !== "all" && getModuleCategory(item.entityType) !== itemModuleFilter) {
        return false;
      }
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.subtitle.toLowerCase().includes(q) ||
        item.note.toLowerCase().includes(q) ||
        item.addedByName.toLowerCase().includes(q)
      );
    });
  }, [items, itemSearch, itemModuleFilter]);

  return (
    <div className="flex flex-col space-y-2.5 px-3 py-2.5 sm:px-5 sm:py-3 lg:h-screen lg:overflow-hidden">
      <TeamsPageHeader
        title="Collections"
        description="Curate cyber incidents, RFPs, hiring signals, web intel, and LinkedIn posts into shared or private folders."
        isAdmin={isAdmin}
        actions={
          <>
            <button
              type="button"
              onClick={() => void loadCollections()}
              disabled={loading}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 shadow-[0_1px_2px_rgba(15,23,42,0.02)] hover:border-slate-300 hover:bg-slate-50 disabled:opacity-60 dark:border-zinc-800 dark:bg-[#111114] dark:text-zinc-300 dark:hover:border-zinc-700 dark:hover:bg-zinc-900"
            >
              <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
              Refresh
            </button>
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-slate-950 px-3 text-xs font-semibold text-white shadow-[0_1px_2px_rgba(15,23,42,0.06)] hover:bg-slate-800 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200"
            >
              <Plus size={13} />
              New Collection
            </button>
          </>
        }
      />

      {error && (
        <div
          role="alert"
          className="shrink-0 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-700 dark:border-rose-500/25 dark:bg-rose-500/12 dark:text-rose-300"
        >
          {error}
        </div>
      )}

      {loading ? (
        <div className="flex min-h-[420px] flex-1 items-center justify-center rounded-xl border border-slate-200/85 bg-white p-8 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-zinc-800 dark:bg-[#111114]">
          <MeshDefendLoader label="Loading collections..." />
        </div>
      ) : collections.length === 0 ? (
        <div className="flex min-h-[420px] flex-1 flex-col items-center justify-center rounded-xl border border-slate-200/85 bg-white p-10 text-center shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-zinc-800 dark:bg-[#111114]">
          <div className="grid size-11 place-items-center rounded-xl border border-indigo-200/80 bg-[#EEF2FF] text-[#4F46E5] dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300">
            <FolderPlus size={20} />
          </div>
          <h2 className="mt-4 text-sm font-semibold text-slate-900 dark:text-zinc-100">
            No collections yet
          </h2>
          <p className="mt-1 max-w-md text-xs leading-relaxed text-slate-500 dark:text-zinc-400">
            Create your first collection to group cyber incidents, RFPs, hiring signals, web intel articles, and LinkedIn posts in one place.
          </p>
          <button
            type="button"
            onClick={openCreateModal}
            className="mt-5 inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg bg-slate-950 px-4 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200"
          >
            <Plus size={14} />
            Create Collection
          </button>
        </div>
      ) : (
        <div className="flex min-h-[460px] flex-1 flex-col overflow-hidden rounded-xl border border-slate-200/85 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-zinc-800 dark:bg-[#111114] lg:min-h-0 lg:flex-row">
          {/* Left Rail: Scalable Searchable Scrollable Folder List */}
          <aside className="flex w-full shrink-0 flex-col border-b border-slate-200/80 bg-[#FAFAFB] dark:border-zinc-800 dark:bg-[#141418] lg:w-[310px] lg:border-b-0 lg:border-r">
            <div className="space-y-2.5 border-b border-slate-200/80 p-3 dark:border-zinc-800">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
                  Folders ({collections.length})
                </span>
                <button
                  type="button"
                  onClick={openCreateModal}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-[#4F46E5] hover:bg-[#EEF2FF] dark:text-indigo-300 dark:hover:bg-indigo-500/15"
                >
                  <Plus size={12} /> New
                </button>
              </div>

              <div className="relative">
                <Search
                  size={13}
                  className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-zinc-500"
                />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search folders or owners..."
                  className="h-8.5 w-full rounded-lg border border-slate-200 bg-white pl-8 pr-2.5 text-xs text-slate-900 outline-none placeholder:text-slate-400 focus:border-indigo-500 dark:border-zinc-800 dark:bg-[#1B1C21] dark:text-zinc-100 dark:placeholder:text-zinc-500"
                />
              </div>

              <div className="grid grid-cols-3 gap-1 rounded-lg border border-slate-200/80 bg-white p-0.5 text-[11px] font-medium dark:border-zinc-800 dark:bg-[#1B1C21]">
                {(
                  [
                    { id: "all", label: "All" },
                    { id: "team", label: "Shared" },
                    { id: "private", label: "Private" },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setVisibilityFilter(tab.id)}
                    className={`cursor-pointer rounded-md py-1 text-center transition ${
                      visibilityFilter === tab.id
                        ? "bg-[#EEF2FF] text-[#4F46E5] dark:bg-indigo-500/20 dark:text-indigo-300"
                        : "text-slate-500 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-200"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
              {filteredCollections.length === 0 ? (
                <div className="px-3 py-8 text-center text-xs text-slate-500 dark:text-zinc-400">
                  No collections match your filter.
                </div>
              ) : (
                filteredCollections.map((c) => {
                  const active = c.id === selectedId;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setSelectedId(c.id)}
                      className={`group flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition ${
                        active
                          ? "bg-[#EEF2FF] text-[#4F46E5] dark:bg-indigo-500/15 dark:text-indigo-300"
                          : "text-slate-700 hover:bg-slate-200/60 dark:text-zinc-300 dark:hover:bg-zinc-800/70"
                      }`}
                    >
                      {active ? (
                        <FolderOpen size={15} className="shrink-0 text-[#4F46E5] dark:text-indigo-300" />
                      ) : (
                        <Folder size={15} className="shrink-0 text-slate-400 dark:text-zinc-500" />
                      )}

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate text-xs font-semibold">{c.name}</span>
                          <span
                            className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                              active
                                ? "bg-white text-[#4F46E5] dark:bg-[#111114] dark:text-indigo-300"
                                : "bg-slate-200/70 text-slate-600 dark:bg-zinc-800 dark:text-zinc-400"
                            }`}
                          >
                            {c.itemCount}
                          </span>
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5 truncate text-[10.5px] opacity-75">
                          {c.visibility === "private" ? (
                            <Lock size={9} className="shrink-0" />
                          ) : (
                            <Globe size={9} className="shrink-0" />
                          )}
                          <span className="truncate">{c.ownerName}</span>
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </aside>

          {/* Right Workspace: Selected Collection Header + Filterable Saved Items */}
          <section className="flex min-h-0 flex-1 flex-col bg-white dark:bg-[#111114]">
            {!activeCol ? (
              <div className="flex flex-1 items-center justify-center p-10 text-xs text-slate-500 dark:text-zinc-400">
                Select a collection from the list to view saved items.
              </div>
            ) : (
              <>
                <div className="border-b border-slate-200/80 px-5 py-4 dark:border-zinc-800">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-base font-semibold tracking-tight text-slate-900 dark:text-zinc-100">
                          {activeCol.name}
                        </h2>
                        <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[10.5px] font-medium text-slate-600 dark:bg-zinc-800 dark:text-zinc-300">
                          {activeCol.visibility === "private" ? (
                            <>
                              <Lock size={10} /> Private
                            </>
                          ) : (
                            <>
                              <Globe size={10} /> Team Shared
                            </>
                          )}
                        </span>
                        <span className="text-[11px] text-slate-400 dark:text-zinc-500">
                          · {activeCol.itemCount} {activeCol.itemCount === 1 ? "item" : "items"}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 dark:text-zinc-400">
                        {activeCol.description || "Curated intelligence folder"} · Owner:{" "}
                        <span className="text-slate-700 dark:text-zinc-300">{activeCol.ownerName}</span>
                      </p>
                    </div>

                    {(activeCol.isMine || isAdmin) && (
                      <div className="flex shrink-0 flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openEditModal(activeCol)}
                          className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-zinc-800 dark:bg-[#17171B] dark:text-zinc-300 dark:hover:bg-zinc-800"
                        >
                          <Pencil size={12} /> Edit
                        </button>

                        {confirmDeleteColId === activeCol.id ? (
                          <div className="flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2 py-1 dark:border-rose-500/25 dark:bg-rose-500/12">
                            <span className="text-[11px] font-medium text-rose-700 dark:text-rose-300">
                              Delete folder?
                            </span>
                            <button
                              type="button"
                              disabled={deletingCol}
                              onClick={() => void deleteCollection(activeCol.id)}
                              className="cursor-pointer rounded bg-rose-600 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
                            >
                              {deletingCol ? "Deleting..." : "Confirm"}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteColId(null)}
                              className="cursor-pointer rounded border border-slate-200 bg-white px-2 py-0.5 text-[10px] text-slate-600 hover:bg-slate-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteColId(activeCol.id)}
                            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-xs font-medium text-rose-700 hover:bg-rose-100 dark:border-rose-500/25 dark:bg-rose-500/12 dark:text-rose-300 dark:hover:bg-rose-500/25"
                          >
                            <Trash2 size={12} /> Delete
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Inside-Collection Search & Module Filter Pills */}
                  {items.length > 0 && (
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div className="flex flex-wrap items-center gap-1">
                        {(
                          [
                            { id: "all", label: `All (${moduleCounts.all})` },
                            { id: "incident", label: `Incidents (${moduleCounts.incident})` },
                            { id: "rfp", label: `RFPs (${moduleCounts.rfp})` },
                            { id: "hiring", label: `Hiring (${moduleCounts.hiring})` },
                            { id: "blog", label: `Web Intel (${moduleCounts.blog})` },
                            { id: "linkedin", label: `LinkedIn (${moduleCounts.linkedin})` },
                          ] as const
                        )
                          .filter((pill) => pill.id === "all" || moduleCounts[pill.id] > 0)
                          .map((pill) => (
                            <button
                              key={pill.id}
                              type="button"
                              onClick={() => setItemModuleFilter(pill.id)}
                              className={`cursor-pointer rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                                itemModuleFilter === pill.id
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
                          value={itemSearch}
                          onChange={(e) => setItemSearch(e.target.value)}
                          placeholder="Search items..."
                          className="h-7.5 w-48 rounded-md border border-slate-200 bg-slate-50/70 pl-7 pr-2.5 text-[11px] text-slate-900 outline-none placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white dark:border-zinc-800 dark:bg-[#17171B] dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:bg-[#1B1C21]"
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* Items List */}
                <div className="min-h-0 flex-1 overflow-y-auto px-5 py-2">
                  {loadingDetail ? (
                    <div className="flex h-full min-h-[260px] items-center justify-center">
                      <MeshDefendLoader compact label="Loading items..." />
                    </div>
                  ) : items.length === 0 ? (
                    <div className="flex h-full min-h-[260px] flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 p-8 text-center text-xs text-slate-500 dark:border-zinc-800 dark:text-zinc-400">
                      <p className="font-medium text-slate-700 dark:text-zinc-300">
                        Nothing saved in this collection yet
                      </p>
                      <p className="mt-1 max-w-md text-[11px]">
                        Open any Incident, RFP, Hiring Signal, Web Intel article, or LinkedIn post and select{" "}
                        <strong>Save to Collection</strong> under Team Notes.
                      </p>
                    </div>
                  ) : filteredItems.length === 0 ? (
                    <div className="py-16 text-center text-xs text-slate-500 dark:text-zinc-400">
                      No saved items match your current filter.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 dark:divide-zinc-800/80">
                      {filteredItems.map((item) => {
                        const mod = getModuleMeta(item.entityType);
                        return (
                          <div
                            key={item.id}
                            className="flex items-start justify-between gap-4 py-3.5 transition-colors"
                          >
                            <div className="min-w-0 flex-1 space-y-1.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${mod.badgeClass}`}
                                >
                                  {mod.label}
                                </span>
                                <span className="text-[11px] text-slate-400 dark:text-zinc-500">
                                  Saved by {item.addedByName}
                                  {formatShortDate(item.addedAt) ? ` · ${formatShortDate(item.addedAt)}` : ""}
                                </span>
                              </div>
                              <p className="line-clamp-2 text-[13px] font-medium leading-snug text-slate-900 dark:text-zinc-100">
                                {item.title}
                              </p>
                              {item.subtitle && (
                                <p className="line-clamp-1 text-xs text-slate-500 dark:text-zinc-400">
                                  {item.subtitle}
                                </p>
                              )}
                              {item.note && (
                                <p className="rounded-md border border-slate-200/70 bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-600 dark:border-zinc-800 dark:bg-[#17171B] dark:text-zinc-300">
                                  {item.note}
                                </p>
                              )}
                            </div>

                            <div className="flex shrink-0 items-center gap-1.5 pt-0.5">
                              <Link
                                href={entityRoute(item.entityType, item.entityId)}
                                className="inline-flex h-7.5 items-center gap-1 rounded-md border border-slate-200 px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900"
                              >
                                Open <ExternalLink size={11} />
                              </Link>

                              {confirmRemoveItemId === item.id ? (
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => void removeItem(item.id)}
                                    className="cursor-pointer rounded bg-rose-600 px-2 py-1 text-[10px] font-semibold text-white hover:bg-rose-700"
                                  >
                                    Remove
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmRemoveItemId(null)}
                                    className="cursor-pointer rounded border border-slate-200 px-1.5 py-1 text-[10px] text-slate-600 hover:bg-slate-50 dark:border-zinc-800 dark:text-zinc-300"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmRemoveItemId(item.id)}
                                  className="grid size-7.5 cursor-pointer place-items-center rounded-md text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:text-zinc-500 dark:hover:bg-rose-500/15 dark:hover:text-rose-400"
                                  title="Remove from collection"
                                  aria-label="Remove from collection"
                                >
                                  <Trash2 size={13} />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </>
            )}
          </section>
        </div>
      )}

      {/* Create / Edit Collection Modal */}
      {modalMode && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-xs dark:bg-black/75"
          role="dialog"
          aria-modal="true"
          aria-label={modalMode === "create" ? "Create Collection" : "Edit Collection"}
          onClick={() => {
            if (!submittingModal) setModalMode(null);
          }}
        >
          <form
            onSubmit={handleModalSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-zinc-800 dark:bg-[#111114]"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FolderPlus size={16} className="text-[#4F46E5] dark:text-indigo-300" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                  {modalMode === "create" ? "Create Collection" : "Edit Collection"}
                </h2>
              </div>
              <button
                type="button"
                disabled={submittingModal}
                onClick={() => setModalMode(null)}
                aria-label="Close dialog"
                className="grid size-7 cursor-pointer place-items-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
              >
                <X size={15} />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                  Collection Name
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  autoFocus
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder="e.g. BFSI Ransomware Prospects"
                  className="h-9.5 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 outline-none placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 dark:border-zinc-800 dark:bg-[#17171B] dark:text-zinc-100 dark:placeholder:text-zinc-500"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                  Description (Optional)
                </label>
                <input
                  type="text"
                  value={formDescription}
                  onChange={(e) => setFormDescription(e.target.value)}
                  placeholder="What signals belong in this folder?"
                  className="h-9.5 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 outline-none placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 dark:border-zinc-800 dark:bg-[#17171B] dark:text-zinc-100 dark:placeholder:text-zinc-500"
                />
              </div>

              <div>
                <span className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-zinc-300">
                  Visibility
                </span>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { id: "team" as const, label: "Team Shared", hint: "Visible to workspace", icon: Globe },
                    { id: "private" as const, label: "Private", hint: "Only visible to you", icon: Lock },
                  ].map((opt) => {
                    const Icon = opt.icon;
                    const active = formVisibility === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setFormVisibility(opt.id)}
                        className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-left transition ${
                          active
                            ? "border-indigo-300 bg-[#EEF2FF] text-[#4F46E5] dark:border-indigo-500/40 dark:bg-indigo-500/15 dark:text-indigo-300"
                            : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 dark:border-zinc-800 dark:bg-[#17171B] dark:text-zinc-300 dark:hover:border-zinc-700"
                        }`}
                      >
                        <Icon size={14} className="shrink-0" />
                        <div className="min-w-0">
                          <div className="text-xs font-semibold">{opt.label}</div>
                          <div className="text-[10px] opacity-75">{opt.hint}</div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-100 pt-3 dark:border-zinc-800">
              <button
                type="button"
                disabled={submittingModal}
                onClick={() => setModalMode(null)}
                className="h-9 cursor-pointer rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingModal || formName.trim().length < 2}
                className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg bg-slate-950 px-4 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200"
              >
                {submittingModal ? (
                  <LoaderCircle size={13} className="animate-spin" />
                ) : modalMode === "create" ? (
                  <FolderPlus size={13} />
                ) : (
                  <Check size={13} />
                )}
                {modalMode === "create" ? "Create Collection" : "Save Changes"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
