"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import Link from "next/link";
import { Rss, PenSquare, Plus, Clock, RotateCw, AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MeshDefendLoader } from "@/components/meshdefend-loader";
import { BlogArticlesTable } from "@/components/blog-intelligence/blog-articles-table";
import { ArticleReaderSheet } from "@/components/blog-intelligence/article-reader-sheet";
import { SourceRegistryDialog } from "@/components/blog-intelligence/source-registry-dialog";
import { usePetUrlSync } from "@/components/workspace-pet-context";
import type { BlogArticle, BlogSource } from "@/lib/blog-types";
import { useRouter } from "next/navigation";

export default function BlogIntelligencePage() {
  const router = useRouter();
  const [articles, setArticles] = useState<BlogArticle[]>([]);
  const [sources, setSources] = useState<BlogSource[]>([]);
  const [initialLoading, setInitialLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [activeArticle, setActiveArticle] = useState<BlogArticle | null>(null);
  const [pendingArticleId, setPendingArticleId] = useState<string | null>(null);
  const [sourceDialogOpen, setSourceDialogOpen] = useState(false);

  usePetUrlSync((sp) => {
    const aid = sp.get("articleId")?.trim();
    if (aid) setPendingArticleId(aid);
  });

  useEffect(() => {
    if (!pendingArticleId) return;
    const found = articles.find((a) => a.id === pendingArticleId);
    if (found) {
      setActiveArticle(found);
      setPendingArticleId(null);
      return;
    }
    if (initialLoading) return;
    let cancelled = false;
    void fetch(`/api/blog-intelligence/articles/${encodeURIComponent(pendingArticleId)}`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data?.article) return;
        const fetched = data.article as BlogArticle;
        setArticles((prev) => (prev.some((a) => a.id === fetched.id) ? prev : [fetched, ...prev]));
        setActiveArticle(fetched);
        setPendingArticleId(null);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [pendingArticleId, articles, initialLoading]);
  const [dialogTab, setDialogTab] = useState<"sources" | "add">("sources");
  const [isSyncingAll, setIsSyncingAll] = useState(false);
  const [syncNotice, setSyncNotice] = useState<{ type: "info" | "success" | "error"; text: string } | null>(null);
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const refreshFeeds = useCallback(async () => {
    const pinIds =
      typeof window !== "undefined"
        ? (() => {
            const sp = new URLSearchParams(window.location.search);
            return Array.from(
              new Set(
                [sp.get("articleId") || "", ...(sp.get("highlight") || "").split(",")]
                  .map((s) => s.trim())
                  .filter(Boolean),
              ),
            ).slice(0, 12);
          })()
        : [];
    const articlesUrl =
      pinIds.length > 0
        ? `/api/blog-intelligence/articles?summaryOnly=1&pin_ids=${encodeURIComponent(pinIds.join(","))}`
        : "/api/blog-intelligence/articles?summaryOnly=1";
    const [sourcesRes, articlesRes] = await Promise.all([
      fetch("/api/blog-intelligence/sources", { cache: "no-store" }),
      fetch(articlesUrl, { cache: "no-store" }),
    ]);

    const errors: string[] = [];

    if (sourcesRes.ok) {
      const sData = await sourcesRes.json();
      if (Array.isArray(sData?.sources)) setSources(sData.sources);
    } else {
      const errBody = await sourcesRes.json().catch(() => null);
      errors.push(errBody?.error || `Failed to load sources (HTTP ${sourcesRes.status}).`);
    }

    if (articlesRes.ok) {
      const aData = await articlesRes.json();
      if (Array.isArray(aData?.articles)) setArticles(aData.articles);
    } else {
      const errBody = await articlesRes.json().catch(() => null);
      errors.push(errBody?.error || `Failed to load articles (HTTP ${articlesRes.status}).`);
    }

    if (errors.length > 0) {
      setLoadError(errors.join(" "));
    } else {
      setLoadError(null);
    }
  }, []);

  const stopSyncPolling = useCallback(() => {
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const startSyncPolling = useCallback(() => {
    stopSyncPolling();
    let ticks = 0;
    pollTimerRef.current = setInterval(async () => {
      ticks++;
      try {
        const schedRes = await fetch("/api/blog-intelligence/schedule", { cache: "no-store" });
        if (!schedRes.ok) return;
        const sched = await schedRes.json();
        await refreshFeeds();
        if (!sched.isSyncing || ticks >= 90) {
          stopSyncPolling();
          setIsSyncingAll(false);
          if (sched.lastError) {
            setSyncNotice({ type: "error", text: `Sync failed: ${sched.lastError}` });
          } else {
            const count = sched.lastResult?.syncedSources;
            setSyncNotice({
              type: "success",
              text: count != null ? `Synced ${count} source(s) across last 95 days.` : "Sync completed.",
            });
            setTimeout(() => setSyncNotice(null), 5000);
          }
        }
      } catch {
        // Keep polling on transient glitch
      }
    }, 2500);
  }, [refreshFeeds, stopSyncPolling]);

  useEffect(() => {
    let active = true;

    const loadFeeds = async (showLoader: boolean) => {
      if (showLoader) setInitialLoading(true);
      try {
        await refreshFeeds();
      } catch (err) {
        if (active) {
          setLoadError(
            err instanceof Error
              ? err.message
              : "Could not reach Web Intel backend service.",
          );
        }
      } finally {
        if (active && showLoader) {
          setInitialLoading(false);
        }
      }
    };

    void loadFeeds(true);
    fetch("/api/blog-intelligence/schedule", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((sched) => {
        if (active && sched?.isSyncing) {
          setIsSyncingAll(true);
          setSyncNotice({ type: "info", text: "Syncing all active blogs in background..." });
          startSyncPolling();
        }
      })
      .catch(() => {});

    const interval = setInterval(() => {
      void loadFeeds(false);
    }, 45000); // Quiet background live sync (never replaces rendered content with loader)

    return () => {
      active = false;
      clearInterval(interval);
      stopSyncPolling();
    };
  }, [refreshFeeds, startSyncPolling, stopSyncPolling]);

  const handleRetryInitialLoad = async () => {
    setLoadError(null);
    setInitialLoading(true);
    try {
      await refreshFeeds();
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : "Could not reach Web Intel backend service.",
      );
    } finally {
      setInitialLoading(false);
    }
  };

  const handleToggleSave = (articleId: string, notes?: string, tags?: string[]) => {
    setArticles((current) =>
      current.map((item) =>
        item.id === articleId
          ? {
              ...item,
              is_saved: !item.is_saved,
              saved_notes: notes !== undefined ? notes : item.saved_notes,
              saved_tags: tags !== undefined ? tags : item.saved_tags,
            }
          : item
      )
    );

    fetch(`/api/blog-intelligence/articles/${articleId}/save`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ notes }),
    }).catch(() => {});
  };

  const handleAddSource = async (newSource: Partial<BlogSource>) => {
    const res = await fetch("/api/blog-intelligence/sources", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      cache: "no-store",
      body: JSON.stringify({
        website_url: newSource.website_url,
        name: newSource.name,
      }),
    });

    if (!res.ok) {
      const errData = await res.json().catch(() => null);
      throw new Error(errData?.error || `Failed to add blog source (HTTP ${res.status}).`);
    }

    const data = await res.json();
    if (data?.source) {
      setSources((current) => [
        data.source,
        ...current.filter((s) => s.id !== data.source.id && s.website_url !== data.source.website_url),
      ]);
      const artRes = await fetch("/api/blog-intelligence/articles?summaryOnly=1", { cache: "no-store" });
      if (artRes.ok) {
        const artData = await artRes.json();
        if (Array.isArray(artData?.articles)) {
          setArticles(artData.articles);
          setLoadError(null);
        }
      }
    }
  };

  const handleToggleActiveSource = (sourceId: string, active: boolean) => {
    setSources((current) =>
      current.map((s) => (s.id === sourceId ? { ...s, is_active: active } : s))
    );

    fetch(`/api/blog-intelligence/sources/${sourceId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ is_active: active }),
    }).catch(() => {});
  };

  const handleDeleteSource = async (sourceId: string) => {
    // Optimistically remove source and all its associated articles
    setSources((current) => current.filter((s) => s.id !== sourceId));
    setArticles((current) => current.filter((a) => a.source_id !== sourceId));
    if (activeArticle?.source_id === sourceId) {
      setActiveArticle(null);
    }
    setSelectedIds((current) => {
      const next = new Set<string>();
      for (const id of current) {
        const art = articles.find((a) => a.id === id);
        if (art && art.source_id !== sourceId) {
          next.add(id);
        }
      }
      return next;
    });

    try {
      await fetch(`/api/blog-intelligence/sources/${sourceId}`, {
        method: "DELETE",
      });
    } catch (err) {
      console.error("Failed to delete source:", err);
    }
  };

  const handleScrapeSource = async (sourceId: string) => {
    try {
      const res = await fetch(`/api/blog-intelligence/sources/${sourceId}/scrape`, {
        method: "POST",
      });
      if (res.ok) {
        await refreshFeeds();
      }
    } catch (err) {
      console.error("Live scrape failed:", err);
    }
  };

  const handleSyncAllNow = async () => {
    setIsSyncingAll(true);
    setSyncNotice({ type: "info", text: "Starting full 95-day sync across all active sources..." });
    try {
      const res = await fetch("/api/blog-intelligence/schedule/trigger", {
        method: "POST",
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        setSyncNotice({
          type: "error",
          text: errData?.error || `Sync failed (HTTP ${res.status}). Check that backend is running.`,
        });
        setIsSyncingAll(false);
        return;
      }

      const data = await res.json().catch(() => ({}));
      if (res.status === 202 || data?.isSyncing) {
        setSyncNotice({ type: "info", text: "Syncing all blogs in background (updating live)..." });
        startSyncPolling();
        return;
      }

      await refreshFeeds();
      setIsSyncingAll(false);
      setSyncNotice({
        type: "success",
        text: data?.syncedSources != null ? `Synced ${data.syncedSources} source(s).` : "Sync completed.",
      });
      setTimeout(() => setSyncNotice(null), 5000);
    } catch (err) {
      console.error("Scheduled sync trigger failed:", err);
      setSyncNotice({
        type: "error",
        text: "Could not reach backend sync endpoint. Verify backend server is running.",
      });
      setIsSyncingAll(false);
    }
  };

  return (
    <div className="flex flex-col bg-[#F9FAFB] dark:bg-[#09090B] px-3 py-2.5 sm:px-5 sm:py-3 lg:h-screen lg:overflow-hidden">
      <div className="mx-auto flex w-full max-w-[1620px] min-h-0 flex-1 flex-col gap-2.5">
        {/* Compact Single-Row Executive Header */}
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 dark:border-zinc-800 pb-2.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1
              title="Continuous intelligence extraction from competitor engineering blogs, cyber threat disclosures, and vendor research."
              className="text-[15px] font-semibold tracking-tight text-slate-900 dark:text-zinc-100"
            >
              Web Intel
            </h1>
            <span aria-hidden="true" className="hidden h-4 w-px bg-slate-200 dark:bg-zinc-800 sm:block" />
            <span className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">
              {initialLoading ? "Loading…" : `${articles.length} Articles · ${sources.length} Sources`}
            </span>
          </div>

          {/* Quick Actions */}
          <div className="flex flex-wrap items-center gap-1.5">
            {/* Scheduled Daily Scraping Badge */}
            <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2.5 py-1 text-xs text-slate-700 dark:text-zinc-300 shadow-[0_1px_2px_rgba(15,23,42,0.02)]">
              <span className="hidden xl:flex items-center gap-1.5 text-slate-600 dark:text-zinc-400 font-medium text-[11px]">
                <Clock size={12} className="text-slate-400 dark:text-zinc-500" />
                <span>Daily: <strong>09:00 IST</strong></span>
              </span>
              <button
                type="button"
                onClick={handleSyncAllNow}
                disabled={isSyncingAll}
                title="Trigger full sync across all active competitor blogs now"
                className="inline-flex items-center gap-1 rounded-md bg-slate-100 dark:bg-zinc-800 px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:text-zinc-300 hover:bg-slate-200 dark:hover:bg-zinc-700 transition-colors disabled:opacity-50 cursor-pointer"
              >
                <RotateCw size={11} className={isSyncingAll ? "animate-spin text-[#4F46E5] dark:text-indigo-300" : ""} />
                {isSyncingAll ? "Syncing..." : "Sync All"}
              </button>
            </div>

            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setDialogTab("sources");
                setSourceDialogOpen(true);
              }}
              className="h-8 text-xs gap-1.5 bg-white dark:bg-[#111114] px-2.5"
            >
              <Rss size={13} className="text-slate-400 dark:text-zinc-500" />
              {initialLoading ? "Sources" : `Sources (${sources.length})`}
            </Button>

            <Link
              href="/teams"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-slate-950 dark:bg-white px-3 text-xs font-medium text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200 transition-colors shadow-[0_1px_2px_rgba(15,23,42,0.06)]"
            >
              <PenSquare size={13} />
              Draft
            </Link>
          </div>
        </header>

        {loadError && (
          <div className="flex shrink-0 items-center justify-between gap-3 rounded-md border border-rose-200 dark:border-rose-500/25 bg-rose-50 dark:bg-rose-500/12 px-3 py-1.5 text-xs text-rose-800 dark:text-rose-300">
            <span className="flex items-center gap-2">
              <AlertCircle size={14} className="shrink-0" />
              <span>{loadError}</span>
            </span>
            <button
              type="button"
              onClick={() => void handleRetryInitialLoad()}
              className="shrink-0 rounded-md border border-rose-300/80 dark:border-rose-500/35 bg-white/80 dark:bg-rose-950/40 px-2.5 py-1 text-[11px] font-medium hover:bg-white dark:hover:bg-rose-950/60 transition-colors cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        {syncNotice && (
          <div
            className={`flex shrink-0 items-center justify-between rounded-md border px-3 py-1.5 text-xs ${
              syncNotice.type === "error"
                ? "border-rose-200 dark:border-rose-500/25 bg-rose-50 dark:bg-rose-500/12 text-rose-800 dark:text-rose-300"
                : syncNotice.type === "success"
                ? "border-emerald-200 dark:border-emerald-500/25 bg-emerald-50 dark:bg-emerald-500/12 text-emerald-800 dark:text-emerald-300"
                : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-slate-700 dark:text-zinc-300"
            }`}
          >
            <span>{syncNotice.text}</span>
            <button
              type="button"
              onClick={() => setSyncNotice(null)}
              className="ml-3 text-[11px] font-medium opacity-70 hover:opacity-100 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Loading State (shown only while initial feeds are actively fetching) */}
        {initialLoading ? (
          <div
            className="flex min-h-[420px] flex-1 items-center justify-center rounded-xl border border-slate-200/85 dark:border-zinc-800 bg-white dark:bg-[#111114] p-8 shadow-[0_1px_2px_rgba(15,23,42,0.03)] lg:min-h-0"
            aria-busy="true"
            aria-label="Loading web intelligence"
          >
            <MeshDefendLoader label="Loading web intelligence..." />
          </div>
        ) : sources.length === 0 && articles.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-slate-200/85 dark:border-zinc-800 bg-white dark:bg-[#111114] p-12 text-center shadow-2xs">
            <div className="mx-auto flex size-10 items-center justify-center rounded-md bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300">
              <Rss size={18} />
            </div>
            <h2 className="mt-3 text-sm font-semibold text-slate-900 dark:text-zinc-100">
              {loadError ? "Unable to Load Web Intelligence" : "No Intelligence Sources Added"}
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-zinc-400 max-w-md mx-auto">
              {loadError
                ? "Verify the backend service is running, then retry loading your monitored feeds."
                : "Add competitor websites, engineering blogs, or security publication URLs to begin extracting live intelligence feeds."}
            </p>
            <div className="mt-4 flex items-center justify-center gap-2">
              {loadError ? (
                <Button
                  size="sm"
                  onClick={() => void handleRetryInitialLoad()}
                  className="bg-slate-900 dark:bg-white text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200 text-xs h-8 px-3.5 gap-1.5"
                >
                  <RotateCw size={13} /> Retry Load
                </Button>
              ) : (
                <Button
                  size="sm"
                  onClick={() => {
                    setDialogTab("add");
                    setSourceDialogOpen(true);
                  }}
                  className="bg-slate-900 dark:bg-white text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200 text-xs h-8 px-3.5 gap-1.5"
                >
                  <Plus size={13} /> Add Website URL
                </Button>
              )}
            </div>
          </div>
        ) : (
          <BlogArticlesTable
            articles={articles}
            onSelectArticle={(article) => setActiveArticle(article)}
            onToggleSave={handleToggleSave}
            selectedIds={selectedIds}
            onSelectionChange={setSelectedIds}
          />
        )}

        {/* Right-Hand Reader Sheet */}
        <ArticleReaderSheet
          article={activeArticle}
          onClose={() => setActiveArticle(null)}
          onToggleSave={handleToggleSave}
          onDraftBlog={(articleId) => router.push(`/blog-intelligence/create-blog?ref=${articleId}`)}
          onDraftNewsletter={(articleId) => router.push(`/blog-intelligence/create-newsletter?ref=${articleId}`)}
        />

        {/* Source Management Dialog */}
        <SourceRegistryDialog
          sources={sources}
          isOpen={sourceDialogOpen}
          initialTab={dialogTab}
          onClose={() => setSourceDialogOpen(false)}
          onAddSource={handleAddSource}
          onToggleActive={handleToggleActiveSource}
          onDeleteSource={handleDeleteSource}
          onScrapeSource={handleScrapeSource}
        />
      </div>
    </div>
  );
}
