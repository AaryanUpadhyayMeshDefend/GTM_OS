"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import Link from "next/link";
import { Rss, PenSquare, Plus, Database, Zap, Clock, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BlogArticlesTable } from "@/components/blog-intelligence/blog-articles-table";
import { ArticleReaderSheet } from "@/components/blog-intelligence/article-reader-sheet";
import { SourceRegistryDialog } from "@/components/blog-intelligence/source-registry-dialog";
import type { BlogArticle, BlogSource } from "@/lib/blog-types";
import { useRouter } from "next/navigation";

export default function BlogIntelligencePage() {
  const router = useRouter();
  const [articles, setArticles] = useState<BlogArticle[]>([]);
  const [sources, setSources] = useState<BlogSource[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [activeArticle, setActiveArticle] = useState<BlogArticle | null>(null);
  const [sourceDialogOpen, setSourceDialogOpen] = useState(false);
  const [dialogTab, setDialogTab] = useState<"sources" | "add">("sources");
  const [isSyncingAll, setIsSyncingAll] = useState(false);
  const [syncNotice, setSyncNotice] = useState<{ type: "info" | "success" | "error"; text: string } | null>(null);
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const refreshFeeds = useCallback(async () => {
    const [sourcesRes, articlesRes] = await Promise.all([
      fetch("/api/blog-intelligence/sources"),
      fetch("/api/blog-intelligence/articles"),
    ]);
    if (sourcesRes.ok) {
      const sData = await sourcesRes.json();
      if (Array.isArray(sData?.sources)) setSources(sData.sources);
    }
    if (articlesRes.ok) {
      const aData = await articlesRes.json();
      if (Array.isArray(aData?.articles)) setArticles(aData.articles);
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
        const schedRes = await fetch("/api/blog-intelligence/schedule");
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

    const syncLiveFeeds = () => {
      fetch("/api/blog-intelligence/articles")
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (active && Array.isArray(data?.articles)) {
            setArticles(data.articles);
          }
        })
        .catch(() => {});

      fetch("/api/blog-intelligence/sources")
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (active && Array.isArray(data?.sources)) {
            setSources(data.sources);
          }
        })
        .catch(() => {});
    };

    syncLiveFeeds();
    fetch("/api/blog-intelligence/schedule")
      .then((r) => (r.ok ? r.json() : null))
      .then((sched) => {
        if (active && sched?.isSyncing) {
          setIsSyncingAll(true);
          setSyncNotice({ type: "info", text: "Syncing all active blogs in background..." });
          startSyncPolling();
        }
      })
      .catch(() => {});

    const interval = setInterval(syncLiveFeeds, 45000); // Continuous live sync

    return () => {
      active = false;
      clearInterval(interval);
      stopSyncPolling();
    };
  }, [startSyncPolling, stopSyncPolling]);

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
    try {
      const res = await fetch("/api/blog-intelligence/sources", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          website_url: newSource.website_url,
          name: newSource.name,
        }),
      });

      if (res.ok) {
        const data = await res.json();
        if (data.source) {
          setSources((current) => [
            data.source,
            ...current.filter((s) => s.id !== data.source.id && s.website_url !== data.source.website_url),
          ]);
          // Refresh articles to reflect freshly extracted content
          const artRes = await fetch("/api/blog-intelligence/articles");
          if (artRes.ok) {
            const artData = await artRes.json();
            if (Array.isArray(artData?.articles) && artData.articles.length > 0) {
              setArticles(artData.articles);
            }
          }
          return;
        }
      }
    } catch {}

    // Fallback if backend offline
    const fullSource: BlogSource = {
      id: `src-${Date.now()}`,
      created_by_oid: "admin",
      name: newSource.name || "Custom Blog",
      website_url: newSource.website_url || "https://example.com/blog",
      feed_url: newSource.feed_url || null,
      feed_type: newSource.feed_type || "rss",
      category: newSource.category || "competitor",
      favicon_url: newSource.favicon_url || null,
      is_active: true,
      scrape_cadence_hours: 12,
      store_full_text: newSource.store_full_text ?? true,
      access_policy: newSource.access_policy || "public_fair_use",
      last_synced_at: new Date().toISOString(),
      last_status: "pending",
      last_error: null,
      article_count: 0,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    setSources((current) => [fullSource, ...current]);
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
    <div className="min-h-screen bg-slate-50 px-4 py-5 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-[1440px] space-y-4">
        {/* Header */}
        <header className="flex flex-wrap items-end justify-between gap-3 border-b border-slate-200/80 pb-4">
          <div>
            <div className="flex items-center gap-1.5 text-[11px] text-slate-400 font-medium">
              <span>Intelligence</span>
              <span>/</span>
              <span className="text-slate-600">Feeds & Disclosures</span>
              <span>·</span>
              <span className="font-mono text-[10px] text-slate-400">{sources.length} Monitored</span>
            </div>
            <h1 className="mt-1 text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
              Blog & Web Intelligence
            </h1>
            <p className="mt-0.5 text-xs text-slate-500 max-w-2xl">
              Continuous intelligence extraction from competitor engineering blogs, cyber threat disclosures, and vendor research.
            </p>
          </div>

          {/* Quick Actions */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Scheduled Daily Scraping Badge */}
            <div className="flex items-center gap-2 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-700 shadow-2xs">
              <span className="flex items-center gap-1.5 text-slate-600 font-medium text-[11px]">
                <Clock size={12} className="text-slate-400" />
                <span>Daily Sync: <strong>09:00 AM IST</strong></span>
              </span>
              <button
                type="button"
                onClick={handleSyncAllNow}
                disabled={isSyncingAll}
                title="Trigger full sync across all active competitor blogs now"
                className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-200 transition-colors disabled:opacity-50 cursor-pointer"
              >
                <RotateCw size={11} className={isSyncingAll ? "animate-spin text-slate-900" : ""} />
                {isSyncingAll ? "Syncing..." : "Sync All Now"}
              </button>
            </div>

            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setDialogTab("sources");
                setSourceDialogOpen(true);
              }}
              className="h-8 text-xs gap-1.5 bg-white border-slate-200 text-slate-700 hover:bg-slate-50 hover:text-slate-900 shadow-2xs"
            >
              <Rss size={13} className="text-slate-500" />
              Sources Registry ({sources.length})
            </Button>

            <Link
              href="/blog-intelligence/draft"
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-slate-900 px-3.5 text-xs font-medium text-white hover:bg-slate-800 transition-colors shadow-2xs"
            >
              <PenSquare size={13} />
              Draft
            </Link>
          </div>
        </header>

        {syncNotice && (
          <div
            className={`flex items-center justify-between rounded-md border px-3 py-2 text-xs ${
              syncNotice.type === "error"
                ? "border-rose-200 bg-rose-50 text-rose-800"
                : syncNotice.type === "success"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : "border-slate-200 bg-white text-slate-700"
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

        {/* Intelligence Table or Empty State */}
        {sources.length === 0 && articles.length === 0 ? (
          <div className="rounded-lg border border-slate-200 bg-white p-12 text-center shadow-2xs">
            <div className="mx-auto flex size-10 items-center justify-center rounded-md bg-slate-100 text-slate-700">
              <Rss size={18} />
            </div>
            <h2 className="mt-3 text-sm font-semibold text-slate-900">No Intelligence Sources Added</h2>
            <p className="mt-1 text-xs text-slate-500 max-w-md mx-auto">
              Add competitor websites, engineering blogs, or security publication URLs to begin extracting live intelligence feeds.
            </p>
            <div className="mt-4 flex items-center justify-center gap-2">
              <Button
                size="sm"
                onClick={() => {
                  setDialogTab("add");
                  setSourceDialogOpen(true);
                }}
                className="bg-slate-900 text-white hover:bg-slate-800 text-xs h-8 px-3.5 gap-1.5"
              >
                <Plus size={13} /> Add Website URL
              </Button>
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
