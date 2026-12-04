"use client";

import { useEffect, useState } from "react";
import { X, ExternalLink, Bookmark, Clock, Calendar, User, Tag, Check, PenSquare } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MeshDefendLoader } from "@/components/meshdefend-loader";
import { OutreachLockBadge } from "@/components/outreach-lock-badge";
import { TeamCollabPanel } from "@/components/team-collab-panel";
import type { BlogArticle } from "@/lib/blog-types";

type ArticleReaderSheetProps = {
  article: BlogArticle | null;
  onClose: () => void;
  onToggleSave: (articleId: string, notes?: string, tags?: string[]) => void;
  onDraftBlog: (articleId: string) => void;
  onDraftNewsletter: (articleId: string) => void;
};

export function ArticleReaderSheet({
  article,
  onClose,
  onToggleSave,
  onDraftBlog,
  onDraftNewsletter,
}: ArticleReaderSheetProps) {
  const [notes, setNotes] = useState(article?.saved_notes || "");
  const [savedNotice, setSavedNotice] = useState(false);
  const [enrichedContent, setEnrichedContent] = useState<string | null>(null);
  const [loadingFull, setLoadingFull] = useState(false);

  useEffect(() => {
    setNotes(article?.saved_notes || "");
    setSavedNotice(false);
    setEnrichedContent(null);
    if (!article) {
      setLoadingFull(false);
      return;
    }
    const content = article.content_markdown || "";
    const isStub = !content || (content.length < 700 && content.includes("[Read complete publication on"));
    if (!isStub) {
      setLoadingFull(false);
      return;
    }
    let cancelled = false;
    setLoadingFull(true);
    fetch(`/api/blog-intelligence/articles/${encodeURIComponent(article.id)}`, {
      cache: "no-store",
    })
      .then(async (res) => {
        if (!res.ok) return null;
        return (await res.json()) as { article: BlogArticle };
      })
      .then((data) => {
        if (!cancelled && data?.article?.content_markdown) {
          setEnrichedContent(data.article.content_markdown);
        }
      })
      .catch(() => {
        // Keep existing summary/stub gracefully
      })
      .finally(() => {
        if (!cancelled) setLoadingFull(false);
      });
    return () => {
      cancelled = true;
    };
  }, [article?.id, article?.saved_notes, article?.content_markdown]);

  if (!article) return null;

  const handleSaveNotes = () => {
    onToggleSave(article.id, notes, article.saved_tags);
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2000);
  };

  return (
    <>
      {/* Backdrop */}
      <div
        className="fixed inset-0 z-40 bg-slate-900/40 dark:bg-black/70 backdrop-blur-xs transition-opacity"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Right Drawer */}
      <aside
        className="fixed inset-y-0 right-0 z-50 flex w-full max-w-2xl flex-col border-l border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] shadow-2xl transition-transform duration-200 ease-out sm:w-[640px]"
        role="dialog"
        aria-label="Article Reader View"
      >
        {/* Drawer Header */}
        <header className="flex h-13 shrink-0 items-center justify-between border-b border-slate-200/80 dark:border-zinc-800 px-5">
          <div className="flex items-center gap-2">
            <span className="rounded border border-slate-200 dark:border-zinc-800 bg-slate-100 dark:bg-zinc-800 px-2 py-0.5 font-mono text-[11px] font-medium text-slate-700 dark:text-zinc-300">
              {article.domain}
            </span>
            <span className="text-xs text-slate-400 dark:text-zinc-500">·</span>
            <span className="flex items-center gap-1 text-xs text-slate-500 dark:text-zinc-400 font-mono">
              <Clock size={12} /> {article.reading_time_minutes} min read
            </span>
          </div>

          <div className="flex items-center gap-2">
            <a
              href={article.canonical_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-slate-600 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800 hover:text-slate-900 dark:hover:text-zinc-100"
              title="Open canonical article in new tab"
            >
              <ExternalLink size={13} />
              Original
            </a>
            <button
              type="button"
              onClick={onClose}
              className="grid size-7.5 place-items-center rounded-md text-slate-400 dark:text-zinc-500 hover:bg-slate-100 dark:hover:bg-zinc-800 hover:text-slate-700 dark:hover:text-zinc-200"
              aria-label="Close reader"
            >
              <X size={16} />
            </button>
          </div>
        </header>

        {/* Action Toolbar */}
        <div className="flex items-center justify-between border-b border-slate-200/60 dark:border-zinc-800/80 bg-slate-50/60 dark:bg-[#17171B] px-5 py-2">
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant={article.is_saved ? "default" : "outline"}
              onClick={() => onToggleSave(article.id)}
              className={article.is_saved ? "bg-slate-900 dark:bg-white text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200 text-xs h-7.5 gap-1.5" : "text-xs h-7.5 gap-1.5 border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114]"}
            >
              <Bookmark size={12} className={article.is_saved ? "fill-white dark:fill-zinc-950" : ""} />
              {article.is_saved ? "Saved in Library" : "Bookmark Article"}
            </Button>
          </div>

          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => onDraftBlog(article.id)}
              className="h-7.5 text-xs gap-1 border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-900"
            >
              <PenSquare size={12} className="text-slate-500 dark:text-zinc-400" />
              Writing Pad
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => onDraftNewsletter(article.id)}
              className="h-7.5 text-xs gap-1 border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-900"
            >
              Newsletter
            </Button>
          </div>
        </div>

        {/* Content Body */}
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6 space-y-6">
          {/* Metadata */}
          <div>
            <h1 className="text-xl font-bold leading-snug text-slate-900 dark:text-zinc-100 sm:text-2xl">
              {article.title}
            </h1>
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-zinc-400">
              <span className="flex items-center gap-1">
                <User size={13} className="text-slate-400 dark:text-zinc-500" />
                {article.author}
              </span>
              <span className="flex items-center gap-1">
                <Calendar size={13} className="text-slate-400 dark:text-zinc-500" />
                {Number.isNaN(new Date(article.published_at).getTime())
                  ? "Unknown date"
                  : new Date(article.published_at).toLocaleDateString("en-IN", {
                      year: "numeric",
                      month: "short",
                      day: "numeric",
                    })}
              </span>
            </div>

            {/* Tags */}
            {Array.isArray(article.tags) && article.tags.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {article.tags.map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1 rounded bg-slate-100 dark:bg-zinc-800 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:text-zinc-400"
                  >
                    <Tag size={10} className="text-slate-400 dark:text-zinc-500" />
                    {tag}
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Executive Summary Card */}
          {article.summary && (
            <div className="rounded-lg border border-slate-200/80 dark:border-zinc-800 bg-slate-50/70 dark:bg-[#17171B] p-3.5">
              <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                Executive Synthesis
              </span>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-700 dark:text-zinc-300">
                {article.summary}
              </p>
            </div>
          )}

          {/* Article Markdown Body */}
          <div className="border-t border-slate-200/70 dark:border-zinc-800 pt-5">
            {loadingFull ? (
              <div className="flex min-h-[180px] items-center justify-center py-6">
                <MeshDefendLoader compact label="Loading full article..." />
              </div>
            ) : (
              <div className="prose prose-slate max-w-none text-[13px] leading-relaxed text-slate-800 dark:text-zinc-200 whitespace-pre-wrap">
                {enrichedContent || article.content_markdown || article.summary || "Full content unavailable."}
              </div>
            )}
          </div>

          {/* Private Notes Section */}
          <div className="mt-8 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-[#17171B] p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-800 dark:text-zinc-200">
                Private Analysis & Team Notes
              </span>
              {savedNotice && (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                  <Check size={12} /> Notes updated
                </span>
              )}
            </div>
            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-zinc-400">
              Annotate why this competitor disclosure or insight matters to MeshDefend positioning.
            </p>
            <textarea
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g., Note their emphasis on Active Directory golden tickets. Contrast with MeshDefend continuous autonomous cleanroom validation..."
              className="mt-2.5 w-full rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-2.5 text-xs text-slate-800 dark:text-zinc-200 outline-none focus:border-slate-400 dark:focus:border-zinc-600 focus:ring-1 focus:ring-slate-400"
            />
            <div className="mt-2 flex justify-end">
              <Button size="sm" onClick={handleSaveNotes} className="bg-slate-900 dark:bg-white text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200 text-xs h-7.5 px-3">
                Save Notes
              </Button>
            </div>
          </div>

          <div className="mt-4 space-y-3 pb-4">
            <OutreachLockBadge
              company={article.domain}
              sourceEntityType="blog_article"
              sourceEntityId={article.id}
            />
            <TeamCollabPanel
              entityType="blog_article"
              entityId={article.id}
              itemTitle={`${article.domain}: ${article.title}`}
              linkUrl="/blog-intelligence"
            />
          </div>
        </div>
      </aside>
    </>
  );
}
