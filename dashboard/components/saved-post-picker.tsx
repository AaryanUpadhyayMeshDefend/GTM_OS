"use client";

import { useDeferredValue, useMemo, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { ArrowLeft, ArrowUpRight, Bookmark, Check, ChevronLeft, ChevronRight, Eye, FolderOpen, Heart, LoaderCircle, RefreshCw, Search, SlidersHorizontal, StickyNote, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { addReferenceSelection, emptyLibraryFilters, filterSavedPosts, referenceLimit, savedKeywords, savedSource, type LibraryFilters, type SavedPost } from "@/lib/saved-post-library";

const control = "h-9 min-w-0 rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2.5 text-xs text-slate-700 dark:text-zinc-300 outline-none focus-visible:ring-2 focus-visible:ring-blue-600";
const focus = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2";
const title = (item: SavedPost) => item.post.text.trim().split(/\r?\n/).find(Boolean)?.slice(0, 160) || "Saved LinkedIn post";
const sourceName = (item: SavedPost) => savedSource(item) === "people-tracker" ? "People Tracker" : "Social Intelligence";
const dateLabel = (value: string) => Number.isNaN(Date.parse(value)) ? "Date unavailable" : new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric" }).format(new Date(value));

function Avatar({ item }: { item: SavedPost }) {
  const [failed, setFailed] = useState(false);
  return <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center overflow-hidden rounded-full border border-slate-200 dark:border-zinc-800 bg-slate-100 dark:bg-zinc-800 text-[10px] font-semibold text-slate-600 dark:text-zinc-400">
    {item.post.authorAvatarUrl && !failed ? <img src={`/api/social-intelligence/linkedin/avatar?url=${encodeURIComponent(item.post.authorAvatarUrl)}`} alt="" loading="lazy" onError={() => setFailed(true)} className="size-full object-cover" /> : item.post.author.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase()}
  </span>;
}

export function SavedPostPicker({ items, selectedIds, onSelectionChange, loading, error, disabled, onRefresh, compact=false }: {
  compact?:boolean;
  items: SavedPost[];
  selectedIds: Set<string>;
  onSelectionChange: (ids: Set<string>) => void;
  loading: boolean;
  error: string;
  disabled: boolean;
  onRefresh: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [filters, setFilters] = useState<LibraryFilters>(emptyLibraryFilters);
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [previewId, setPreviewId] = useState("");
  const [mobilePreview, setMobilePreview] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const deferredSearch = useDeferredValue(filters.search);
  const selected = useMemo(() => items.filter(({ post }) => selectedIds.has(post.id)), [items, selectedIds]);
  const authors = useMemo(() => [...new Set(items.map(({ post }) => post.author))].sort((a, b) => a.localeCompare(b)), [items]);
  const keywords = useMemo(() => [...new Set(items.flatMap(savedKeywords))].sort((a, b) => a.localeCompare(b)), [items]);
  const filtered = useMemo(() => filterSavedPosts(selectedOnly ? selected : items, { ...filters, search: deferredSearch }), [items, selected, selectedOnly, filters, deferredSearch]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const offset = (currentPage - 1) * pageSize;
  const pageItems = filtered.slice(offset, offset + pageSize);
  const preview = items.find(({ post }) => post.id === previewId) ?? pageItems[0] ?? null;
  const remaining = Math.max(0, referenceLimit - selectedIds.size);
  const additions = pageItems.filter(({ post }) => !selectedIds.has(post.id)).slice(0, remaining);
  const filterCount = Number(filters.source !== "all") + Number(filters.author !== "all") + Number(filters.keyword !== "all") + Number(filters.withNotes);
  const hasFilters = filterCount > 0 || Boolean(filters.search.trim());

  function change<K extends keyof LibraryFilters>(key: K, value: LibraryFilters[K]) {
    setFilters((current) => ({ ...current, [key]: value })); setPage(1);
  }
  function clearFilters() { setFilters(emptyLibraryFilters); setPage(1); }
  function toggle(id: string) {
    if (disabled) return;
    if (selectedIds.has(id)) { const next = new Set(selectedIds); next.delete(id); onSelectionChange(next); }
    else onSelectionChange(addReferenceSelection(selectedIds, [id]));
  }
  function showPreview(id: string) { setPreviewId(id); setMobilePreview(true); }

  return <>
    <section className="min-w-0 overflow-hidden rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114]">
      <header className="flex items-center justify-between gap-3 border-b border-slate-100 dark:border-zinc-800/70 px-4 py-3">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-zinc-100"><Bookmark size={15} className="text-slate-500 dark:text-zinc-400" aria-hidden="true" />1. Reference library</h2>
        <span className="rounded-full bg-slate-100 dark:bg-zinc-800 px-2 py-0.5 text-[11px] font-medium tabular-nums text-slate-600 dark:text-zinc-400">{items.length.toLocaleString()} saved</span>
      </header>
      <div className={compact?"p-3":"p-4"}>
        {!compact&&<p className="mb-3 text-xs leading-5 text-slate-500 dark:text-zinc-400">Find the right posts, then add up to {referenceLimit} references to your brief.</p>}
        <Button variant="outline" disabled={disabled} onClick={() => { setOpen(true); setMobilePreview(false); }} className="h-10 w-full justify-between border-slate-300 dark:border-zinc-700 bg-white dark:bg-[#111114] px-3 text-xs text-slate-800 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-900"><span className="inline-flex items-center gap-2"><FolderOpen size={15} aria-hidden="true" />Browse saved posts</span><span className="text-[11px] text-slate-400 dark:text-zinc-500">Search & filter <ChevronRight size={13} className="ml-1 inline" aria-hidden="true" /></span></Button>
        {error && <p role="alert" className="mt-2 text-xs text-red-700 dark:text-rose-300">{error} <button type="button" onClick={onRefresh} disabled={loading} className="underline">Retry</button></p>}
        <div className={`${compact?"mt-2":"mt-4"} flex items-center justify-between text-[11px]`}><span className="font-medium text-slate-600 dark:text-zinc-400">Selected references <span className="ml-1 rounded bg-blue-50 dark:bg-sky-500/12 px-1.5 py-0.5 text-blue-800 dark:text-sky-300">{selectedIds.size}/{referenceLimit}</span></span>{selectedIds.size > 0 && <button type="button" disabled={disabled} onClick={() => onSelectionChange(new Set())} className={`rounded text-slate-500 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100 disabled:opacity-50 ${focus}`}>Clear all</button>}</div>
        {selected.length ? <div className={`mt-2 ${compact?"max-h-40":"max-h-60"} space-y-2 overflow-y-auto`}>{selected.map((item) => <div key={item.post.id} className="flex items-center gap-2 rounded-md border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] p-2.5"><Check size={13} className="shrink-0 text-emerald-700 dark:text-emerald-300" aria-hidden="true" /><button type="button" onClick={() => { setPreviewId(item.post.id); setMobilePreview(true); setOpen(true); }} className={`min-w-0 flex-1 rounded text-left ${focus}`}><span className="block truncate text-xs font-medium text-slate-800 dark:text-zinc-200">{item.post.author}</span><span className="mt-0.5 block truncate text-[11px] text-slate-500 dark:text-zinc-400">{title(item)}</span></button><button type="button" disabled={disabled} aria-label={`Remove reference by ${item.post.author}`} onClick={() => toggle(item.post.id)} className={`grid size-7 shrink-0 place-items-center rounded text-slate-400 dark:text-zinc-500 hover:bg-white dark:hover:bg-zinc-900 hover:text-red-700 dark:hover:text-rose-300 disabled:opacity-40 ${focus}`}><X size={13} /></button></div>)}</div> : <div className="mt-2 rounded-md border border-dashed border-slate-200 dark:border-zinc-800 px-3 py-4 text-center text-xs leading-5 text-slate-400 dark:text-zinc-500">No references selected.<br />Browse your library or start with a writing prompt.</div>}
      </div>
    </section>

    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[80] bg-slate-950/40 dark:bg-black/70" />
        <Dialog.Content onOpenAutoFocus={(event) => { event.preventDefault(); searchRef.current?.focus(); }} className="fixed inset-x-3 top-[4dvh] z-[90] mx-auto flex h-[92dvh] max-h-[900px] max-w-[1280px] flex-col overflow-hidden rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-[13px] text-slate-900 dark:text-zinc-100 shadow-2xl outline-none sm:inset-x-6">
          <header className="flex shrink-0 items-start justify-between gap-4 border-b border-slate-200 dark:border-zinc-800 px-4 py-4 sm:px-6">
            <div className="flex items-start gap-3"><span className="hidden size-10 place-items-center rounded-lg border border-blue-100 dark:border-sky-500/20 bg-blue-50 dark:bg-sky-500/12 text-blue-700 dark:text-sky-300 sm:grid"><FolderOpen size={20} aria-hidden="true" /></span><div><Dialog.Title className="text-base font-semibold tracking-tight">Saved post library</Dialog.Title><Dialog.Description className="mt-1 text-xs text-slate-500 dark:text-zinc-400">{items.length.toLocaleString()} saved posts · Select references for your next LinkedIn post.</Dialog.Description></div></div>
            <div className="flex items-center gap-2"><span className="hidden rounded-md border border-blue-200 dark:border-sky-500/25 bg-blue-50 dark:bg-sky-500/12 px-2.5 py-1.5 text-xs font-medium text-blue-800 dark:text-sky-300 sm:block">{selectedIds.size} of {referenceLimit} selected</span><Dialog.Close asChild><button aria-label="Close saved post library" className={`grid size-8 place-items-center rounded-md text-slate-400 dark:text-zinc-500 hover:bg-slate-100 dark:hover:bg-zinc-800 hover:text-slate-800 dark:hover:text-zinc-200 ${focus}`}><X size={18} /></button></Dialog.Close></div>
          </header>

          <div className="shrink-0 space-y-2.5 border-b border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-[#17171B] px-4 py-3 sm:px-6">
            <div className="flex flex-wrap gap-2">
              <label className="relative min-w-48 flex-1"><span className="sr-only">Search saved post library</span><Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-zinc-500" aria-hidden="true" /><input ref={searchRef} value={filters.search} onChange={(event) => change("search", event.target.value)} placeholder="Search content, people, topics or your notes…" className={`${control} w-full pl-9 pr-8`} />{filters.search && <button type="button" aria-label="Clear library search" onClick={() => change("search", "")} className={`absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 dark:text-zinc-500 hover:text-slate-800 dark:hover:text-zinc-200 ${focus}`}><X size={12} /></button>}</label>
              <label className="flex items-center gap-2"><span className="sr-only">Sort saved posts</span><select value={filters.sort} onChange={(event) => change("sort", event.target.value as LibraryFilters["sort"])} className={`${control} w-40`}><option value="saved_desc">Recently saved</option><option value="saved_asc">Oldest saved</option><option value="likes_desc">Most liked</option><option value="published_desc">Newest published</option></select></label>
              <Button variant="outline" disabled={loading} onClick={onRefresh} aria-label="Refresh saved post library" className="h-9 px-2.5">{loading ? <LoaderCircle size={15} className="animate-spin" /> : <RefreshCw size={15} />}</Button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="hidden text-slate-400 dark:text-zinc-500 sm:block"><SlidersHorizontal size={14} aria-label="Filters" /></span>
              <label className="min-w-0 flex-1 sm:flex-none"><span className="sr-only">Filter by source</span><select value={filters.source} onChange={(event) => change("source", event.target.value)} className={`${control} w-full sm:w-40`}><option value="all">All sources</option><option value="social-intelligence">Social Intelligence</option><option value="people-tracker">People Tracker</option></select></label>
              <label className="min-w-0 flex-1 sm:flex-none"><span className="sr-only">Filter by author</span><select value={filters.author} onChange={(event) => change("author", event.target.value)} className={`${control} w-full sm:w-40`}><option value="all">All authors</option>{authors.map((author) => <option key={author} value={author}>{author}</option>)}</select></label>
              <label className="min-w-0 flex-1 sm:flex-none"><span className="sr-only">Filter by keyword or topic</span><select value={filters.keyword} onChange={(event) => change("keyword", event.target.value)} className={`${control} w-full sm:w-44`}><option value="all">All keywords / topics</option>{keywords.map((keyword) => <option key={keyword} value={keyword}>{keyword}</option>)}</select></label>
              <label className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap px-1 text-xs text-slate-600 dark:text-zinc-400"><input type="checkbox" checked={filters.withNotes} onChange={(event) => change("withNotes", event.target.checked)} className="size-3.5 accent-blue-700" /><StickyNote size={13} aria-hidden="true" />With notes</label>
              {hasFilters && <button type="button" onClick={clearFilters} className={`rounded px-1 text-xs text-blue-700 dark:text-sky-300 hover:underline ${focus}`}>Reset{filterCount > 0 ? ` (${filterCount})` : ""}</button>}
            </div>
          </div>

          {error && <p role="alert" className="shrink-0 border-b border-red-200 dark:border-rose-500/25 bg-red-50 dark:bg-rose-500/12 px-6 py-2 text-xs text-red-700 dark:text-rose-300">{error}</p>}
          <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px]">
            <div className={`${mobilePreview ? "hidden lg:flex" : "flex"} min-h-0 min-w-0 flex-col`}>
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-zinc-800/70 px-4 py-2.5 sm:px-6">
                <div className="flex gap-1 rounded-md bg-slate-100 dark:bg-zinc-800 p-0.5" role="group" aria-label="Library view">{[false, true].map((only) => <button key={String(only)} type="button" aria-pressed={selectedOnly === only} onClick={() => { setSelectedOnly(only); setPage(1); }} className={`rounded px-2.5 py-1.5 text-xs font-medium ${selectedOnly === only ? "bg-white dark:bg-[#111114] text-slate-900 dark:text-zinc-100 shadow-sm" : "text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-200"} ${focus}`}>{only ? `Selected (${selectedIds.size})` : "All saved posts"}</button>)}</div>
                <Button size="sm" variant="ghost" disabled={disabled || !additions.length} onClick={() => onSelectionChange(addReferenceSelection(selectedIds, additions.map(({ post }) => post.id)))} className="text-xs text-blue-700 dark:text-sky-300">Add {additions.length || "posts"} on this page</Button>
              </div>
              <div className="min-h-0 flex-1 overflow-auto">
                <table className="w-full table-fixed border-collapse text-left text-xs">
                  <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-[#17171B] text-[10px] font-medium uppercase tracking-wide text-slate-400 dark:text-zinc-500"><tr><th className="w-10 py-2 pl-4"><span className="sr-only">Select</span></th><th className="py-2 pr-3">Post & author</th><th className="hidden w-24 py-2 sm:table-cell">Saved</th><th className="w-14 py-2 text-right">Likes</th><th className="w-10 py-2 pr-4"><span className="sr-only">Preview</span></th></tr></thead>
                  <tbody>{loading && !items.length ? <tr><td colSpan={5} className="p-10 text-center text-slate-400 dark:text-zinc-500"><LoaderCircle size={18} className="mx-auto mb-2 animate-spin" />Loading saved posts…</td></tr> : pageItems.map((item) => {
                    const checked = selectedIds.has(item.post.id);
                    const active = preview?.post.id === item.post.id;
                    return <tr key={item.post.id} className={`border-t border-slate-100 dark:border-zinc-800/70 transition-colors ${checked ? "bg-blue-50/60 dark:bg-sky-500/12" : active ? "bg-slate-50 dark:bg-[#17171B]" : "hover:bg-slate-50/70 dark:hover:bg-zinc-900/65 dark:hover:bg-zinc-900/70"}`}>
                      <td className="py-3 pl-4 align-top"><input type="checkbox" checked={checked} disabled={disabled || (!checked && !remaining)} onChange={() => { toggle(item.post.id); setPreviewId(item.post.id); }} aria-label={`Select saved post by ${item.post.author}: ${title(item).slice(0, 65)}`} className="mt-2 size-4 accent-blue-700 disabled:cursor-not-allowed" /></td>
                      <td className="py-3 pr-3"><button type="button" onClick={() => showPreview(item.post.id)} className={`flex w-full items-start gap-2.5 rounded text-left ${focus}`}><Avatar key={item.post.authorAvatarUrl} item={item} /><span className="min-w-0 flex-1"><span className="block truncate text-[11px] font-semibold text-slate-900 dark:text-zinc-100">{item.post.author}</span><span className="mt-1 block line-clamp-2 break-words text-xs leading-5 text-slate-600 dark:text-zinc-400">{title(item)}</span><span className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px] text-slate-400 dark:text-zinc-500"><span className={`rounded px-1.5 py-0.5 ${savedSource(item) === "people-tracker" ? "bg-rose-50 dark:bg-rose-500/12 text-rose-700 dark:text-rose-300" : "bg-slate-100 dark:bg-zinc-800 text-slate-500 dark:text-zinc-400"}`}>{sourceName(item)}</span>{savedKeywords(item)[0] && <span className="max-w-40 truncate">{savedKeywords(item)[0]}</span>}{item.note.trim() && <span title="Has a note" className="text-amber-600 dark:text-amber-400"><StickyNote size={11} aria-label="Has a note" /></span>}</span></span></button></td>
                      <td className="hidden py-4 align-top text-[11px] tabular-nums text-slate-400 dark:text-zinc-500 sm:table-cell">{dateLabel(item.savedAt)}</td>
                      <td className="py-4 text-right align-top text-[11px] tabular-nums text-slate-500 dark:text-zinc-400">{(item.post.likes ?? item.post.reactions ?? 0).toLocaleString()}</td>
                      <td className="py-3 pr-2 align-top"><button type="button" aria-label={`Preview post by ${item.post.author}`} onClick={() => showPreview(item.post.id)} className={`grid size-7 place-items-center rounded text-slate-400 dark:text-zinc-500 hover:bg-white dark:hover:bg-zinc-900 hover:text-blue-700 ${focus}`}><Eye size={14} /></button></td>
                    </tr>;
                  })}</tbody>
                </table>
                {!loading && !filtered.length && <div className="flex min-h-60 flex-col items-center justify-center p-6 text-center"><Search size={24} className="text-slate-300 dark:text-zinc-600" /><h3 className="mt-3 text-sm font-medium text-slate-800 dark:text-zinc-200">{selectedOnly ? "No selected posts in this view" : items.length ? "No posts match your filters" : "Your saved library is empty"}</h3><p className="mt-2 max-w-xs text-xs leading-5 text-slate-500 dark:text-zinc-400">{selectedOnly ? "Choose references from All saved posts, or reset your filters." : items.length ? "Try another author, keyword or search term." : "Bookmark posts in Social Intelligence or People Tracker to add them here."}</p>{hasFilters && <Button size="sm" variant="outline" onClick={clearFilters} className="mt-3">Reset filters</Button>}</div>}
              </div>
              <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-slate-200 dark:border-zinc-800 px-4 py-2.5 text-[11px] text-slate-500 dark:text-zinc-400 sm:px-6">
                <span role="status">{filtered.length ? `${offset + 1}–${Math.min(offset + pageSize, filtered.length)} of ${filtered.length.toLocaleString()}` : "0 posts"}</span>
                <div className="flex items-center gap-2"><select aria-label="Posts per library page" value={pageSize} onChange={(event) => { setPageSize(Number(event.target.value)); setPage(1); }} className="h-7 rounded border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-1.5 text-[11px]"><option value={20}>20 / page</option><option value={50}>50 / page</option></select><button type="button" aria-label="Previous library page" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)} className={`grid size-7 place-items-center rounded border border-slate-200 dark:border-zinc-800 disabled:opacity-35 ${focus}`}><ChevronLeft size={13} /></button><span className="tabular-nums">{currentPage} / {pageCount}</span><button type="button" aria-label="Next library page" disabled={currentPage >= pageCount} onClick={() => setPage(currentPage + 1)} className={`grid size-7 place-items-center rounded border border-slate-200 dark:border-zinc-800 disabled:opacity-35 ${focus}`}><ChevronRight size={13} /></button></div>
              </footer>
            </div>

            <aside aria-label="Saved post preview" className={`${mobilePreview ? "flex" : "hidden lg:flex"} min-h-0 min-w-0 flex-col border-l border-slate-200 dark:border-zinc-800 bg-slate-50/60 dark:bg-[#17171B]`}>
              <div className="flex shrink-0 items-center gap-2 border-b border-slate-200 dark:border-zinc-800 px-5 py-3"><button type="button" onClick={() => setMobilePreview(false)} className={`rounded text-slate-500 dark:text-zinc-400 lg:hidden ${focus}`} aria-label="Back to library results"><ArrowLeft size={15} /></button><span className="text-[11px] font-semibold uppercase tracking-wide text-slate-400 dark:text-zinc-500">Post preview</span></div>
              {preview ? <>
                <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4"><div className="flex items-start gap-2.5"><Avatar key={preview.post.authorAvatarUrl} item={preview} /><div className="min-w-0"><h3 className="break-words text-sm font-semibold">{preview.post.author}</h3><p className="mt-1 break-words text-[11px] leading-5 text-slate-500 dark:text-zinc-400">{preview.post.authorHeadline || sourceName(preview)}</p></div></div><div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 border-y border-slate-200 dark:border-zinc-800 py-2 text-[11px] text-slate-500 dark:text-zinc-400"><span className="inline-flex items-center gap-1"><Heart size={12} />{(preview.post.likes ?? preview.post.reactions ?? 0).toLocaleString()} likes</span><span>Saved {dateLabel(preview.savedAt)}</span></div><p className="mt-4 whitespace-pre-wrap break-words text-[13px] leading-6 text-slate-700 dark:text-zinc-300">{preview.post.text || "No post text available."}</p>{preview.note.trim() && <div className="mt-5 rounded-md border border-amber-200 dark:border-amber-500/25 bg-amber-50 dark:bg-amber-500/12 p-3"><h4 className="flex items-center gap-1.5 text-xs font-medium text-amber-900 dark:text-amber-200"><StickyNote size={13} />Your note</h4><p className="mt-2 whitespace-pre-wrap break-words text-xs leading-5 text-amber-900 dark:text-amber-200">{preview.note}</p></div>}{savedKeywords(preview).length > 0 && <div className="mt-4 flex flex-wrap gap-1.5">{savedKeywords(preview).map((keyword) => <span key={keyword} className="rounded border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 py-1 text-[10px] text-slate-500 dark:text-zinc-400">{keyword}</span>)}</div>}{/^https:\/\//i.test(preview.post.postUrl) && <a href={preview.post.postUrl} target="_blank" rel="noopener noreferrer" className={`mt-5 inline-flex items-center gap-1 text-xs font-medium text-blue-700 dark:text-sky-300 hover:underline ${focus}`}>View LinkedIn post <ArrowUpRight size={13} /></a>}</div>
                <div className="shrink-0 border-t border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-4"><Button disabled={disabled || (!selectedIds.has(preview.post.id) && !remaining)} onClick={() => toggle(preview.post.id)} variant={selectedIds.has(preview.post.id) ? "outline" : "default"} className={`h-9 w-full text-xs ${selectedIds.has(preview.post.id) ? "border-blue-200 dark:border-sky-500/25 bg-blue-50 dark:bg-sky-500/12 text-blue-800 dark:text-sky-300 hover:bg-blue-100 dark:hover:bg-sky-500/25" : "bg-blue-700 text-white hover:bg-blue-800"}`}>{selectedIds.has(preview.post.id) ? <Check size={14} /> : <Bookmark size={14} />}{selectedIds.has(preview.post.id) ? "Selected · click to remove" : !remaining ? "Reference limit reached" : "Add to references"}</Button></div>
              </> : <div className="flex flex-1 items-center justify-center p-6 text-center text-xs leading-5 text-slate-400 dark:text-zinc-500">Choose a post to read its content and notes.</div>}
            </aside>
          </div>

          <footer className="shrink-0 border-t border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-4 py-3 sm:px-6">
            <div className="flex items-center justify-between gap-3"><div className="min-w-0"><span className="text-xs font-semibold text-slate-800 dark:text-zinc-200">{selectedIds.size}/{referenceLimit} references selected</span><span className="ml-2 hidden text-[11px] text-slate-400 dark:text-zinc-500 sm:inline">{remaining ? `${remaining} more can be added` : "Remove a reference to add another"}</span></div><div className="flex shrink-0 items-center gap-2"><Button variant="ghost" size="sm" disabled={disabled || !selectedIds.size} onClick={() => onSelectionChange(new Set())} className="text-xs">Clear selection</Button><Dialog.Close asChild><Button size="sm" className="h-9 bg-slate-900 dark:bg-white px-4 text-xs text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200"><Check size={14} />Done{selectedIds.size ? ` · ${selectedIds.size} selected` : ""}</Button></Dialog.Close></div></div>
            {selected.length > 0 && <div className="mt-2 flex max-h-16 flex-wrap gap-1.5 overflow-y-auto" aria-label="Selected references">{selected.map((item) => <span key={item.post.id} className="inline-flex max-w-56 items-center rounded-md border border-blue-100 dark:border-sky-500/20 bg-blue-50 dark:bg-sky-500/12 py-1 pl-2 text-[10px] text-blue-800 dark:text-sky-300"><button type="button" onClick={() => showPreview(item.post.id)} title={title(item)} className={`min-w-0 truncate rounded text-left ${focus}`}>{item.post.author}: {title(item).slice(0, 38)}</button><button type="button" aria-label={`Remove selected post by ${item.post.author}: ${title(item).slice(0, 45)}`} disabled={disabled} onClick={() => toggle(item.post.id)} className={`ml-1 rounded px-1.5 text-blue-400 hover:text-blue-900 disabled:opacity-40 ${focus}`}><X size={11} /></button></span>)}</div>}
          </footer>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  </>;
}
