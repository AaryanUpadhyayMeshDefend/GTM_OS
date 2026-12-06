"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  tableFeatures,
  useTable,
  type ColumnDef,
} from "@tanstack/react-table";
import {
  Search,
  Bookmark,
  BookOpen,
  PenSquare,
  ChevronLeft,
  ChevronRight,
  Clock,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { PET_SPOTLIGHT_RING_CLASS, useWorkspacePetOptional } from "@/components/workspace-pet-context";
import type { BlogArticle } from "@/lib/blog-types";

type BlogArticlesTableProps = {
  articles: BlogArticle[];
  onSelectArticle: (article: BlogArticle) => void;
  onToggleSave: (articleId: string) => void;
  selectedIds: Set<string>;
  onSelectionChange: (selected: Set<string>) => void;
};

const features = tableFeatures({});

type SortField = "date" | "title" | "source" | "reading_time";
type SortOrder = "asc" | "desc";

export function BlogArticlesTable({
  articles,
  onSelectArticle,
  onToggleSave,
  selectedIds,
  onSelectionChange,
}: BlogArticlesTableProps) {
  const petCtx = useWorkspacePetOptional();
  const [searchTerm, setSearchTerm] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [dateFilter, setDateFilter] = useState<"all" | "past-month" | "past-week" | "today">("all");
  const [sortField, setSortField] = useState<SortField>("date");
  const [sortOrder, setSortOrder] = useState<SortOrder>("desc");
  const [pageIndex, setPageIndex] = useState(0);
  const [pageSize, setPageSize] = useState(25);
  const highlightedIdsSet = petCtx?.highlightedIds;

  useEffect(() => {
    if (!highlightedIdsSet || highlightedIdsSet.size === 0) return;
    setSearchTerm("");
    setCategoryFilter("all");
    setDateFilter("all");
    setPageIndex(0);
  }, [highlightedIdsSet]);

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortOrder((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortField(field);
      setSortOrder(field === "date" ? "desc" : "asc");
    }
    setPageIndex(0);
  };

  const filteredData = useMemo(() => {
    let result = articles;
    if (categoryFilter !== "all") {
      if (categoryFilter === "saved") {
        result = result.filter((a) => a.is_saved);
      } else if (categoryFilter === "saved-my") {
        result = result.filter((a) => a.is_saved_by_me ?? a.is_saved);
      } else if (categoryFilter === "competitor") {
        result = result.filter((a) => a.domain !== "meshdefend.com" && a.domain !== "meshdefend.ai");
      }
    }
    if (dateFilter !== "all") {
      const now = Date.now();
      const cutoffDays = dateFilter === "today" ? 1 : dateFilter === "past-week" ? 7 : 30;
      const cutoffMs = now - cutoffDays * 24 * 60 * 60 * 1000;
      result = result.filter((a) => {
        const time = new Date(a.published_at).getTime();
        return !Number.isNaN(time) && time >= cutoffMs;
      });
    }
    if (searchTerm.trim()) {
      const q = searchTerm.toLowerCase();
      result = result.filter(
        (a) =>
          a.title.toLowerCase().includes(q) ||
          a.author.toLowerCase().includes(q) ||
          a.domain.toLowerCase().includes(q) ||
          (a.summary && a.summary.toLowerCase().includes(q)) ||
          (Array.isArray(a.tags) && a.tags.some((t) => t.toLowerCase().includes(q)))
      );
    }

    // Apply Sorting
    result = [...result].sort((a, b) => {
      if (sortField === "date") {
        const timeA = new Date(a.published_at).getTime() || 0;
        const timeB = new Date(b.published_at).getTime() || 0;
        return sortOrder === "asc" ? timeA - timeB : timeB - timeA;
      }
      if (sortField === "title") {
        return sortOrder === "asc"
          ? a.title.localeCompare(b.title)
          : b.title.localeCompare(a.title);
      }
      if (sortField === "source") {
        return sortOrder === "asc"
          ? a.domain.localeCompare(b.domain)
          : b.domain.localeCompare(a.domain);
      }
      if (sortField === "reading_time") {
        const rA = a.reading_time_minutes || 0;
        const rB = b.reading_time_minutes || 0;
        return sortOrder === "asc" ? rA - rB : rB - rA;
      }
      return 0;
    });

    if (!highlightedIdsSet || highlightedIdsSet.size === 0) return result;
    return [
      ...result.filter((a) => highlightedIdsSet.has(a.id)),
      ...result.filter((a) => !highlightedIdsSet.has(a.id)),
    ];
  }, [articles, categoryFilter, dateFilter, searchTerm, sortField, sortOrder, highlightedIdsSet]);

  const filteredLength = filteredData.length;
  const totalPages = Math.max(1, Math.ceil(filteredLength / pageSize));
  const safePageIndex = Math.min(pageIndex, totalPages - 1);

  const pagedData = useMemo(() => {
    const start = safePageIndex * pageSize;
    return filteredData.slice(start, start + pageSize);
  }, [filteredData, safePageIndex, pageSize]);

  const toggleSelectAll = (checked: boolean) => {
    if (checked) {
      onSelectionChange(new Set(filteredData.map((a) => a.id)));
    } else {
      onSelectionChange(new Set());
    }
  };

  const toggleSelectOne = (id: string) => {
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onSelectionChange(next);
  };

  const columns = useMemo<ColumnDef<typeof features, BlogArticle>[]>(
    () => [
      {
        id: "select",
        header: () => (
          <input
            type="checkbox"
            checked={
              filteredData.length > 0 &&
              filteredData.every((item) => selectedIds.has(item.id))
            }
            onChange={(e) => toggleSelectAll(e.target.checked)}
            aria-label="Select all articles"
            className="size-3.5 rounded border-slate-300 dark:border-zinc-700 accent-slate-900 cursor-pointer"
          />
        ),
        cell: ({ row }) => (
          <input
            type="checkbox"
            checked={selectedIds.has(row.original.id)}
            onChange={(e) => {
              e.stopPropagation();
              toggleSelectOne(row.original.id);
            }}
            aria-label={`Select ${row.original.title}`}
            className="size-3.5 rounded border-slate-300 dark:border-zinc-700 accent-slate-900 cursor-pointer"
          />
        ),
      },
      {
        accessorKey: "published_at",
        header: () => (
          <button
            type="button"
            onClick={() => handleSort("date")}
            className="flex items-center gap-1 hover:text-slate-900 dark:hover:text-zinc-100 transition-colors cursor-pointer group"
          >
            <span>Published</span>
            {sortField === "date" ? (
              sortOrder === "asc" ? (
                <ArrowUp size={11} className="text-slate-900 dark:text-zinc-100" />
              ) : (
                <ArrowDown size={11} className="text-slate-900 dark:text-zinc-100" />
              )
            ) : (
              <ArrowUpDown size={10} className="text-slate-300 dark:text-zinc-600 group-hover:text-slate-500 dark:group-hover:text-zinc-300 opacity-60" />
            )}
          </button>
        ),
        cell: ({ row }) => {
          const date = new Date(row.original.published_at);
          return (
            <span className="text-slate-400 dark:text-zinc-500 whitespace-nowrap text-[11px] font-mono">
              {Number.isNaN(date.getTime())
                ? "—"
                : date.toLocaleDateString("en-IN", { month: "short", day: "2-digit" })}
            </span>
          );
        },
      },
      {
        accessorKey: "domain",
        header: () => (
          <button
            type="button"
            onClick={() => handleSort("source")}
            className="flex items-center gap-1 hover:text-slate-900 dark:hover:text-zinc-100 transition-colors cursor-pointer group"
          >
            <span>Source</span>
            {sortField === "source" ? (
              sortOrder === "asc" ? (
                <ArrowUp size={11} className="text-slate-900 dark:text-zinc-100" />
              ) : (
                <ArrowDown size={11} className="text-slate-900 dark:text-zinc-100" />
              )
            ) : (
              <ArrowUpDown size={10} className="text-slate-300 dark:text-zinc-600 group-hover:text-slate-500 dark:group-hover:text-zinc-300 opacity-60" />
            )}
          </button>
        ),
        cell: ({ row }) => (
          <span className="inline-flex items-center rounded border border-slate-200/70 dark:border-zinc-800 bg-slate-100/70 dark:bg-zinc-800/70 px-1.5 py-0.5 font-mono text-[11px] font-medium text-slate-700 dark:text-zinc-300">
            {row.original.domain}
          </span>
        ),
      },
      {
        accessorKey: "title",
        header: () => (
          <button
            type="button"
            onClick={() => handleSort("title")}
            className="flex items-center gap-1 hover:text-slate-900 dark:hover:text-zinc-100 transition-colors cursor-pointer group"
          >
            <span>Article Title & Synthesis</span>
            {sortField === "title" ? (
              sortOrder === "asc" ? (
                <ArrowUp size={11} className="text-slate-900 dark:text-zinc-100" />
              ) : (
                <ArrowDown size={11} className="text-slate-900 dark:text-zinc-100" />
              )
            ) : (
              <ArrowUpDown size={10} className="text-slate-300 dark:text-zinc-600 group-hover:text-slate-500 dark:group-hover:text-zinc-300 opacity-60" />
            )}
          </button>
        ),
        cell: ({ row }) => {
          const item = row.original;
          return (
            <div
              className="cursor-pointer group min-w-[320px] py-1"
              onClick={() => onSelectArticle(item)}
            >
              <div className="flex items-center gap-2">
                <span className="truncate text-xs font-medium text-slate-900 dark:text-zinc-100 group-hover:text-blue-600 transition-colors">
                  {item.title}
                </span>
                {item.is_saved && (
                  <span className="shrink-0 rounded bg-slate-100 dark:bg-zinc-800 px-1.5 py-0.2 text-[9px] font-medium text-slate-700 dark:text-zinc-300 border border-slate-200 dark:border-zinc-800">
                    Saved
                  </span>
                )}
              </div>
              {item.summary && (
                <p className="line-clamp-1 text-[11px] text-slate-500 dark:text-zinc-400 mt-0.5">
                  {item.summary}
                </p>
              )}
            </div>
          );
        },
      },
      {
        accessorKey: "author",
        header: "Author",
        cell: ({ row }) => (
          <span className="truncate block max-w-[130px] text-slate-500 dark:text-zinc-400 text-[11px]">
            {row.original.author}
          </span>
        ),
      },
      {
        accessorKey: "reading_time_minutes",
        header: () => (
          <button
            type="button"
            onClick={() => handleSort("reading_time")}
            className="flex items-center gap-1 hover:text-slate-900 dark:hover:text-zinc-100 transition-colors cursor-pointer group"
          >
            <span>Read</span>
            {sortField === "reading_time" ? (
              sortOrder === "asc" ? (
                <ArrowUp size={11} className="text-slate-900 dark:text-zinc-100" />
              ) : (
                <ArrowDown size={11} className="text-slate-900 dark:text-zinc-100" />
              )
            ) : (
              <ArrowUpDown size={10} className="text-slate-300 dark:text-zinc-600 group-hover:text-slate-500 dark:group-hover:text-zinc-300 opacity-60" />
            )}
          </button>
        ),
        cell: ({ row }) => (
          <span className="inline-flex items-center gap-1 text-[11px] text-slate-400 dark:text-zinc-500 font-mono">
            <Clock size={11} /> {row.original.reading_time_minutes}m
          </span>
        ),
      },
      {
        id: "actions",
        header: () => <span className="block text-right">Actions</span>,
        cell: ({ row }) => {
          const item = row.original;
          return (
            <div className="flex items-center justify-end gap-1">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleSave(item.id);
                }}
                className={`grid size-7 place-items-center rounded-md transition-colors ${
                  item.is_saved
                    ? "text-slate-900 dark:text-zinc-100 hover:bg-slate-100 dark:hover:bg-zinc-800"
                    : "text-slate-400 dark:text-zinc-500 hover:bg-slate-100 dark:hover:bg-zinc-800 hover:text-slate-700 dark:hover:text-zinc-200"
                }`}
                title={item.is_saved ? "Remove bookmark" : "Save to library"}
              >
                <Bookmark size={13} className={item.is_saved ? "fill-slate-900 dark:fill-zinc-100" : ""} />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectArticle(item);
                }}
                className="grid size-7 place-items-center rounded-md text-slate-400 dark:text-zinc-500 hover:bg-slate-100 dark:hover:bg-zinc-800 hover:text-slate-700 dark:hover:text-zinc-200"
                title="Read article drawer"
              >
                <BookOpen size={13} />
              </button>
            </div>
          );
        },
      },
    ],
    [filteredData, selectedIds, onSelectArticle, onToggleSave, sortField, sortOrder]
  );

  const table = useTable({
    features,
    data: pagedData,
    columns,
  });

  const selectedRefParams = Array.from(selectedIds).join(",");

  return (
    <section
      aria-label="Web intelligence articles"
      className="relative flex min-h-[460px] flex-1 flex-col overflow-hidden rounded-xl border border-slate-200/85 dark:border-zinc-800 bg-white dark:bg-[#111114] shadow-[0_1px_2px_rgba(15,23,42,0.03)] lg:min-h-0"
    >
      {/* Unified Compact Toolbar inside Main Card */}
      <div className="shrink-0 space-y-2 border-b border-slate-100 dark:border-zinc-800/80 px-3 py-2">
        <div className="flex flex-wrap items-center gap-2">
          {/* Search */}
          <div className="relative min-w-[200px] flex-1">
            <Search
              size={13}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-zinc-500"
            />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                setPageIndex(0);
              }}
              placeholder="Search titles, authors, keywords..."
              className="h-8 w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-[#17171B] pl-8 pr-10 text-xs text-slate-900 dark:text-zinc-100 outline-none placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:border-indigo-500 focus:bg-white dark:focus:bg-[#111114]"
            />
            <kbd className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] px-1.5 py-0.5 text-[9px] font-mono text-slate-400 dark:text-zinc-500">
              ⌘K
            </kbd>
          </div>

          {/* Sorting Dropdown */}
          <div className="flex h-8 items-center gap-1.5 rounded-lg border border-slate-200/80 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 text-xs text-slate-700 dark:text-zinc-300">
            <ArrowUpDown size={12} className="text-slate-400 dark:text-zinc-500 shrink-0" />
            <select
              value={`${sortField}-${sortOrder}`}
              onChange={(e) => {
                const [f, o] = e.target.value.split("-") as [SortField, SortOrder];
                setSortField(f);
                setSortOrder(o);
                setPageIndex(0);
              }}
              aria-label="Sort articles"
              className="bg-transparent text-xs font-medium text-slate-800 dark:text-zinc-200 outline-none cursor-pointer pr-1"
            >
              <option value="date-desc">Newest First</option>
              <option value="date-asc">Oldest First</option>
              <option value="title-asc">Title (A–Z)</option>
              <option value="title-desc">Title (Z–A)</option>
              <option value="source-asc">Source (A–Z)</option>
              <option value="source-desc">Source (Z–A)</option>
              <option value="reading_time-asc">Read Time (Shortest)</option>
              <option value="reading_time-desc">Read Time (Longest)</option>
            </select>
          </div>

          {/* Inline Pagination Summary */}
          <div className="ml-auto flex items-center gap-2 text-[11px] text-slate-500 dark:text-zinc-400">
            <span>
              <strong className="font-semibold text-slate-800 dark:text-zinc-200">{pagedData.length}</strong> /{" "}
              {filteredData.length}
            </span>
            <select
              aria-label="Rows per page"
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                setPageIndex(0);
              }}
              className="h-7 rounded border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-1.5 text-[11px] text-slate-700 dark:text-zinc-300 outline-none"
            >
              <option value={15}>15/pg</option>
              <option value={25}>25/pg</option>
              <option value={50}>50/pg</option>
              <option value={100}>100/pg</option>
            </select>
            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                size="sm"
                disabled={safePageIndex <= 0}
                onClick={() => setPageIndex(Math.max(0, safePageIndex - 1))}
                className="h-6.5 w-6.5 p-0 border-slate-200 dark:border-zinc-800"
                aria-label="Previous page"
              >
                <ChevronLeft size={12} />
              </Button>
              <span className="min-w-[34px] text-center font-mono text-[10.5px]">
                {safePageIndex + 1}/{totalPages}
              </span>
              <Button
                variant="outline"
                size="sm"
                disabled={safePageIndex >= totalPages - 1}
                onClick={() => setPageIndex(Math.min(totalPages - 1, safePageIndex + 1))}
                className="h-6.5 w-6.5 p-0 border-slate-200 dark:border-zinc-800"
                aria-label="Next page"
              >
                <ChevronRight size={12} />
              </Button>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* Date Range Filter */}
          <div className="flex flex-wrap items-center gap-0.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-[#FAFAFB] dark:bg-[#17171B] p-0.5">
            {[
              { id: "all", label: "Last 3 Months" },
              { id: "past-month", label: "30d" },
              { id: "past-week", label: "7d" },
              { id: "today", label: "Today / 24h" },
            ].map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => {
                  setDateFilter(pill.id as any);
                  setPageIndex(0);
                }}
                className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition-all ${
                  dateFilter === pill.id
                    ? "bg-[#EEF2FF] dark:bg-indigo-500/15 text-[#4F46E5] dark:text-indigo-300 font-semibold"
                    : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>

          {/* Filter Segmented Control */}
          <div className="flex flex-wrap items-center gap-0.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-[#FAFAFB] dark:bg-[#17171B] p-0.5">
            {[
              { id: "all", label: `All Feeds (${articles.length})` },
              { id: "competitor", label: "Competitors" },
              { id: "saved", label: `Team Saved (${articles.filter((a) => a.is_saved).length})` },
              { id: "saved-my", label: `My Saved (${articles.filter((a) => a.is_saved_by_me ?? a.is_saved).length})` },
            ].map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => {
                  setCategoryFilter(pill.id);
                  setPageIndex(0);
                }}
                className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition-all ${
                  categoryFilter === pill.id
                    ? "bg-white dark:bg-[#111114] text-slate-900 dark:text-zinc-100 shadow-[0_1px_2px_rgba(15,23,42,0.04)] font-semibold"
                    : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* High-Density Scrollable Data Table */}
      <div className="min-h-0 flex-1 overflow-auto feed-scrollbar">
        <table className="w-full text-left border-collapse text-xs">
          <thead className="sticky top-0 z-10">
            {table.getHeaderGroups().map((headerGroup) => (
              <tr
                key={headerGroup.id}
                className="border-b border-slate-100 dark:border-zinc-800/70 bg-[#FAFAFB] dark:bg-[#17171B] text-[10.5px] font-semibold text-slate-400 dark:text-zinc-500 uppercase tracking-wider"
              >
                {headerGroup.headers.map((header) => (
                  <th
                    key={header.id}
                    className="px-3.5 py-2.5 first:pl-4 last:pr-4 select-none"
                  >
                    <table.FlexRender header={header} />
                  </th>
                ))}
              </tr>
            ))}
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-zinc-800/80">
            {table.getRowModel().rows.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="px-4 py-8 text-center text-xs text-slate-400 dark:text-zinc-500">
                  No articles found matching your query.
                </td>
              </tr>
            ) : (
              table.getRowModel().rows.map((row) => {
                const isSpotlighted = Boolean(petCtx?.highlightedIds.has(row.original.id));
                return (
                <tr
                  key={row.id}
                  data-pet-entity-id={row.original.id}
                  className={`hover:bg-slate-50/70 dark:hover:bg-zinc-900/70 transition-colors ${
                    selectedIds.has(row.original.id) ? "bg-[#EEF2FF]/60 dark:bg-indigo-500/15" : ""
                  } ${isSpotlighted ? PET_SPOTLIGHT_RING_CLASS : ""}`}
                >
                  {row.getAllCells().map((cell) => (
                    <td
                      key={cell.id}
                      className="px-3.5 py-2.5 first:pl-4 last:pr-4 align-middle"
                    >
                      <table.FlexRender cell={cell} />
                    </td>
                  ))}
                </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Floating Multi-Select Bottom Action Dock */}
      {selectedIds.size > 0 && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-30 flex items-center gap-3.5 rounded-full border border-slate-800 dark:border-zinc-700 bg-slate-900/95 dark:bg-zinc-900/95 px-4.5 py-2 text-white shadow-2xl backdrop-blur-md animate-in fade-in slide-in-from-bottom-3 duration-150">
          <div className="flex items-center gap-2 pr-2 border-r border-slate-700 dark:border-zinc-700">
            <span className="size-2 rounded-full bg-emerald-400"></span>
            <span className="text-xs font-medium text-slate-200">
              <strong className="text-white font-semibold">{selectedIds.size}</strong> selected
            </span>
          </div>

          <div className="flex items-center gap-2">
            <Link
              href={`/blog-intelligence/create-blog?ref=${selectedRefParams}`}
              className="inline-flex items-center gap-1.5 rounded-full bg-white dark:bg-[#111114] px-4 py-1 text-xs font-semibold text-slate-950 dark:text-zinc-100 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors shadow-2xs"
            >
              <PenSquare size={13} />
              Draft Selected
            </Link>

            <button
              type="button"
              onClick={() => onSelectionChange(new Set())}
              className="text-xs text-slate-400 dark:text-zinc-500 hover:text-white px-2 py-1 transition-colors"
            >
              Clear
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
