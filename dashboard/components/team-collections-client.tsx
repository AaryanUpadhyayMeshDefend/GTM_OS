"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { FolderKanban, FolderPlus, LoaderCircle, RefreshCw, Trash2, ExternalLink } from "lucide-react";

type CollectionSummary = {
  id: string;
  name: string;
  description: string;
  ownerName: string;
  visibility: string;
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

function entityRoute(entityType: string): string {
  if (entityType.includes("cyber")) return "/cyber-incidents";
  if (entityType.includes("blog")) return "/blog-intelligence";
  if (entityType.includes("linkedin")) return "/social-intelligence";
  return "/";
}

export function TeamCollectionsClient() {
  const [collections, setCollections] = useState<CollectionSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [items, setItems] = useState<CollectionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [visibility, setVisibility] = useState<"team" | "private">("team");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");

  const loadCollections = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/team/collections", { cache: "no-store" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || "Could not load campaigns.");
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
    setLoadingDetail(true);
    try {
      const res = await fetch(`/api/team/collections/${encodeURIComponent(colId)}`, { cache: "no-store" });
      if (res.ok) {
        const json = await res.json();
        setItems(json.items ?? []);
      }
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  useEffect(() => {
    void loadCollections();
  }, [loadCollections]);

  useEffect(() => {
    if (selectedId) void loadItems(selectedId);
    else setItems([]);
  }, [selectedId, loadItems]);

  async function createCollection(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setCreating(true);
    setError("");
    try {
      const res = await fetch("/api/team/collections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), description: description.trim(), visibility }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || "Could not create campaign board.");
      setName("");
      setDescription("");
      setCollections((prev) => [json.collection, ...prev]);
      setSelectedId(json.collection.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Create failed.");
    } finally {
      setCreating(false);
    }
  }

  async function removeItem(itemId: string) {
    if (!selectedId) return;
    const res = await fetch(
      `/api/team/collections/${encodeURIComponent(selectedId)}/items/${encodeURIComponent(itemId)}`,
      { method: "DELETE" },
    );
    if (res.ok) {
      setItems((prev) => prev.filter((i) => i.id !== itemId));
      setCollections((prev) =>
        prev.map((c) => (c.id === selectedId ? { ...c, itemCount: Math.max(0, c.itemCount - 1) } : c)),
      );
    }
  }

  async function deleteCollection(id: string) {
    const res = await fetch(`/api/team/collections/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (res.ok) {
      const remaining = collections.filter((c) => c.id !== id);
      setCollections(remaining);
      setSelectedId(remaining[0]?.id ?? null);
    }
  }

  const activeCol = collections.find((c) => c.id === selectedId) ?? null;

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200/80 pb-4">
        <div>
          <div className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200/80 bg-[#EEF2FF] px-2.5 py-0.5 text-[11px] font-semibold text-[#4F46E5]">
            <FolderKanban size={12} />
            Cross-Module Boards
          </div>
          <h1 className="mt-1.5 text-[22px] font-semibold tracking-tight text-slate-900">
            Team Campaigns & Collections
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Group cyber incidents, LinkedIn signals, and competitor blogs into shared GTM plays & QBR sprints.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadCollections()}
          disabled={loading}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 shadow-[0_1px_2px_rgba(15,23,42,0.02)] hover:border-slate-300 hover:bg-slate-50"
        >
          <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
          Refresh
        </button>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700">
          {error}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-4">
          <form onSubmit={createCollection} className="space-y-3 rounded-xl border border-slate-200/85 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              New Campaign Board
            </h2>
            <input
              type="text"
              required
              minLength={2}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. BFSI Recovery Readiness Q4"
              className="h-9.5 w-full rounded-lg border border-slate-200 px-3 text-xs outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15"
            />
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Target sector or campaign angle (optional)"
              className="h-9.5 w-full rounded-lg border border-slate-200 px-3 text-xs outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15"
            />
            <div className="flex items-center gap-2">
              <select
                value={visibility}
                onChange={(e) => setVisibility(e.target.value as "team" | "private")}
                className="h-9 rounded-lg border border-slate-200 px-2.5 text-xs text-slate-800 outline-none focus:border-indigo-500"
              >
                <option value="team">Team Shared</option>
                <option value="private">Private</option>
              </select>
              <button
                type="submit"
                disabled={creating}
                className="inline-flex h-9 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg bg-slate-950 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
              >
                {creating ? <LoaderCircle size={13} className="animate-spin" /> : <FolderPlus size={13} />}
                Create Board
              </button>
            </div>
          </form>

          <div className="space-y-2">
            {collections.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setSelectedId(c.id)}
                className={`w-full cursor-pointer rounded-xl border p-3.5 text-left transition ${
                  c.id === selectedId
                    ? "border-indigo-200 bg-[#EEF2FF] text-[#4F46E5]"
                    : "border-slate-200/85 bg-white text-slate-900 hover:border-slate-300"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-xs font-semibold">{c.name}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                      c.id === selectedId ? "bg-white text-[#4F46E5]" : "bg-slate-100 text-slate-700"
                    }`}
                  >
                    {c.itemCount} items
                  </span>
                </div>
                {c.description && (
                  <p className={`mt-1 line-clamp-1 text-[11px] ${c.id === selectedId ? "text-indigo-600/80" : "text-slate-500"}`}>
                    {c.description}
                  </p>
                )}
              </button>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200/85 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] lg:col-span-8">
          {!activeCol ? (
            <div className="py-16 text-center text-xs text-slate-500">
              Create a campaign board on the left, then pin incidents, LinkedIn posts, or competitor articles from any drawer.
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">{activeCol.name}</h2>
                  <p className="text-xs text-slate-500">
                    {activeCol.description || "Shared GTM intelligence campaign"} · Created by {activeCol.ownerName}
                  </p>
                </div>
                {activeCol.isMine && (
                  <button
                    type="button"
                    onClick={() => void deleteCollection(activeCol.id)}
                    className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-xs font-medium text-rose-700 hover:bg-rose-100"
                  >
                    <Trash2 size={12} /> Delete Board
                  </button>
                )}
              </div>

              {loadingDetail ? (
                <div className="flex items-center justify-center gap-2 py-12 text-xs text-slate-400">
                  <LoaderCircle size={14} className="animate-spin" /> Loading pinned items…
                </div>
              ) : items.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 py-12 text-center text-xs text-slate-500">
                  No cards pinned here yet. Open any Cyber Incident, LinkedIn Post, or Competitor Blog and click <strong>Pin to Campaign</strong> inside Team Collaboration.
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {items.map((item) => (
                    <div key={item.id} className="flex items-start justify-between gap-3 py-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="rounded-full bg-[#EEF2FF] px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-[#4F46E5]">
                            {item.entityType.replace(/_/g, " ")}
                          </span>
                          <span className="text-[11px] text-slate-400">
                            Pinned by {item.addedByName}
                          </span>
                        </div>
                        <div className="text-xs font-semibold text-slate-900">{item.title}</div>
                        {item.subtitle && <div className="text-[11px] text-slate-500">{item.subtitle}</div>}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Link
                          href={entityRoute(item.entityType)}
                          className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                        >
                          Open <ExternalLink size={11} />
                        </Link>
                        <button
                          type="button"
                          onClick={() => void removeItem(item.id)}
                          className="grid size-7 cursor-pointer place-items-center rounded-md text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          title="Remove from board"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
