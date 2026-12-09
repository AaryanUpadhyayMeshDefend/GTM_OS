"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Globe, LoaderCircle, Lock, PenSquare, Sparkles, Trash2, Unlock, X } from "lucide-react";
import { WebsiteMediaField } from "@/components/website-media-field";
import {
  deriveExcerptFromMarkdown,
  estimateReadTimeMinutes,
  slugifyWebsiteValue,
  type WebsiteBlogLayoutTemplate,
  type WebsiteBlogPost,
  type WebsitePublishStatus,
} from "@/lib/website-cms-types";

type BlogPublishDrawerProps = {
  open: boolean;
  onClose: () => void;
  draftId: string | null;
  title: string;
  markdown: string;
  websiteBlog?: WebsiteBlogPost | null;
  canDelete?: boolean;
  onEnsureDraftSaved: () => Promise<string | null>;
  onOpenInPad?: (blog: WebsiteBlogPost) => void;
  onPublished?: (blog: WebsiteBlogPost) => void;
  onDeleted?: (deletedId: string) => void;
};

const CATEGORIES = ["Cyber Resilience", "Engineering", "Architecture", "Research", "Executive Brief"] as const;

export function BlogPublishDrawer({
  open,
  onClose,
  draftId,
  title,
  markdown,
  websiteBlog,
  canDelete = true,
  onEnsureDraftSaved,
  onOpenInPad,
  onPublished,
  onDeleted,
}: BlogPublishDrawerProps) {
  const [loadingExisting, setLoadingExisting] = useState(false);
  const [existingBlogId, setExistingBlogId] = useState<string | undefined>(undefined);
  const [postTitle, setPostTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [slugLocked, setSlugLocked] = useState(false);
  const [category, setCategory] = useState("Cyber Resilience");
  const [tagsText, setTagsText] = useState("");
  const [excerpt, setExcerpt] = useState("");
  const [contentMarkdown, setContentMarkdown] = useState("");
  const [coverImageUrl, setCoverImageUrl] = useState("");
  const [coverImageAlt, setCoverImageAlt] = useState("");
  const [authorName, setAuthorName] = useState("Tejas Pandit");
  const [authorRole, setAuthorRole] = useState("Co-Founder & CEO");
  const [authorAvatarUrl, setAuthorAvatarUrl] = useState("");
  const [readTimeMinutes, setReadTimeMinutes] = useState(5);
  const [readTimeCustom, setReadTimeCustom] = useState(false);
  const [layoutTemplate, setLayoutTemplate] = useState<WebsiteBlogLayoutTemplate>("editorial");
  const [showToc, setShowToc] = useState(false);
  const [isFeatured, setIsFeatured] = useState(false);
  const [status, setStatus] = useState<WebsitePublishStatus>("published");
  const [seoTitle, setSeoTitle] = useState("");
  const [seoDescription, setSeoDescription] = useState("");
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [generatingSummary, setGeneratingSummary] = useState(false);
  const [summaryErr, setSummaryErr] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [savedBlog, setSavedBlog] = useState<WebsiteBlogPost | null>(null);

  useEffect(() => {
    if (!open) return;
    setErr(null);
    setSummaryErr(null);
    setSavedBlog(null);

    const applyBlog = (match: WebsiteBlogPost, preferPadContent: boolean) => {
      setExistingBlogId(match.id);
      const nextTitle = preferPadContent && title.trim() ? title.trim() : match.title;
      const nextMarkdown =
        preferPadContent && markdown.trim() ? markdown : match.contentMarkdown;
      setPostTitle(nextTitle);
      setSlug(match.slug);
      setSlugLocked(true);
      setCategory(match.category || "Cyber Resilience");
      setTagsText(match.tags.join(", "));
      setContentMarkdown(nextMarkdown);
      setExcerpt(match.excerpt || deriveExcerptFromMarkdown(nextMarkdown));
      setCoverImageUrl(
        match.coverImageUrl && !/^\/images\/blog-[1-4]\.jpg$/i.test(match.coverImageUrl)
          ? match.coverImageUrl
          : "",
      );
      setCoverImageAlt(match.coverImageAlt);
      setAuthorName(match.authorName);
      setAuthorRole(match.authorRole);
      setAuthorAvatarUrl(
        match.authorAvatarUrl && match.authorAvatarUrl !== "/images/author-marcus.jpg"
          ? match.authorAvatarUrl
          : "",
      );
      setReadTimeMinutes(match.readTimeMinutes || estimateReadTimeMinutes(nextMarkdown));
      setReadTimeCustom(false);
      setLayoutTemplate(match.layoutTemplate === "split-hero" ? "split-hero" : "editorial");
      setShowToc(Boolean(match.showToc) || match.layoutTemplate === "with-toc");
      setIsFeatured(match.isFeatured);
      setStatus(match.status);
      setSeoTitle(match.seoTitle);
      setSeoDescription(match.seoDescription);
    };

    if (websiteBlog) {
      applyBlog(websiteBlog, false);
      return;
    }

    const cleanTitle = title.trim() || "Untitled Blog";
    setPostTitle(cleanTitle);
    setSlug(slugifyWebsiteValue(cleanTitle, "blog"));
    setSlugLocked(false);
    setCategory("Cyber Resilience");
    setTagsText("");
    setContentMarkdown(markdown);
    setExcerpt(deriveExcerptFromMarkdown(markdown));
    setCoverImageUrl("");
    setCoverImageAlt("");
    setAuthorName("Tejas Pandit");
    setAuthorRole("Co-Founder & CEO");
    setAuthorAvatarUrl("");
    setReadTimeMinutes(estimateReadTimeMinutes(markdown));
    setReadTimeCustom(false);
    setLayoutTemplate("editorial");
    setShowToc(false);
    setIsFeatured(false);
    setStatus("published");
    setSeoTitle("");
    setSeoDescription("");
    setExistingBlogId(undefined);

    if (!draftId) return;
    let active = true;
    setLoadingExisting(true);
    void fetch("/api/website/blogs", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((json: { blogs?: WebsiteBlogPost[] } | null) => {
        if (!active || !json?.blogs) return;
        const match = json.blogs.find((b) => b.sourceDraftId === draftId);
        if (match) applyBlog(match, true);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingExisting(false);
      });

    return () => {
      active = false;
    };
  }, [open, draftId, title, markdown, websiteBlog]);

  if (!open) return null;

  const wordCount = contentMarkdown.trim()
    ? contentMarkdown.trim().split(/\s+/).filter(Boolean).length
    : 0;
  const autoReadMins = estimateReadTimeMinutes(contentMarkdown);
  const readMins = readTimeCustom
    ? Math.max(1, Math.min(90, Math.round(readTimeMinutes || autoReadMins)))
    : autoReadMins;

  async function handleGenerateAiSummary() {
    const cleanTitle = postTitle.trim() || title.trim();
    const compactContent = contentMarkdown
      .replace(/!\[([^\]]*)\]\(data:image\/[^)]+\)/gi, " ")
      .replace(/<img[^>]*src=["']data:image\/[^"']+["'][^>]*>/gi, " ")
      .trim();
    if (!cleanTitle && !compactContent) {
      setSummaryErr("Add a headline or blog content before generating an AI summary.");
      return;
    }
    setGeneratingSummary(true);
    setSummaryErr(null);
    try {
      const res = await fetch("/api/blog-intelligence/summarize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: cleanTitle,
          category,
          contentMarkdown: compactContent,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { summary?: string; error?: string };
      if (!res.ok || !json.summary) {
        throw new Error(json.error || `AI summary failed (${res.status})`);
      }
      setExcerpt(json.summary);
    } catch (e) {
      setSummaryErr(e instanceof Error ? e.message : "Failed to generate AI summary.");
    } finally {
      setGeneratingSummary(false);
    }
  }

  async function handlePublish(nextStatus: WebsitePublishStatus) {
    setSaving(true);
    setErr(null);
    try {
      const cleanTitle = postTitle.trim() || title.trim();
      if (!cleanTitle) {
        throw new Error("Enter a blog headline before saving or publishing.");
      }
      if (nextStatus === "published" && !contentMarkdown.trim()) {
        throw new Error("Add blog content before publishing to the website.");
      }

      const resolvedDraftId = websiteBlog
        ? websiteBlog.sourceDraftId
        : draftId || (await onEnsureDraftSaved());
      const res = await fetch("/api/website/blogs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: existingBlogId,
          sourceDraftId: resolvedDraftId,
          title: cleanTitle,
          slug: slug.trim() || slugifyWebsiteValue(cleanTitle, "blog"),
          excerpt: excerpt.trim() || deriveExcerptFromMarkdown(contentMarkdown),
          category,
          tags: tagsText
            .split(",")
            .map((t) => t.trim())
            .filter(Boolean),
          contentMarkdown,
          coverImageUrl: /^\/images\/blog-[1-4]\.jpg$/i.test(coverImageUrl.trim())
            ? ""
            : coverImageUrl.trim(),
          coverImageAlt: coverImageAlt.trim() || cleanTitle,
          authorName: authorName.trim() || "MeshDefend Editorial",
          authorRole: authorRole.trim() || "Systems Architecture",
          authorAvatarUrl: authorAvatarUrl.trim(),
          readTimeMinutes: readMins,
          layoutTemplate,
          showToc,
          isFeatured,
          allowIndex: true,
          seoTitle: seoTitle.trim(),
          seoDescription: seoDescription.trim(),
          status: nextStatus,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { blog?: WebsiteBlogPost; error?: string };
      if (!res.ok || !json.blog) {
        throw new Error(json.error || `Failed (${res.status})`);
      }
      setSavedBlog(json.blog);
      setExistingBlogId(json.blog.id);
      setSlug(json.blog.slug);
      setStatus(json.blog.status);
      onPublished?.(json.blog);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not publish blog post.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!existingBlogId) return;
    if (!window.confirm(`Permanently remove "${postTitle}" from the website?`)) return;
    setDeleting(true);
    setErr(null);
    try {
      const res = await fetch(`/api/website/blogs?id=${encodeURIComponent(existingBlogId)}`, {
        method: "DELETE",
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        throw new Error(json.error || `Failed (${res.status})`);
      }
      const deleted = existingBlogId;
      setExistingBlogId(undefined);
      onDeleted?.(deleted);
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not remove blog post.");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[120] flex justify-end bg-black/50 backdrop-blur-xs">
      <div className="flex h-full w-full max-w-2xl flex-col border-l border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] shadow-2xl">
        <header className="flex items-center justify-between border-b border-slate-200 dark:border-zinc-800 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Globe size={16} className="text-violet-600 dark:text-violet-400" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                {existingBlogId ? "Manage Website Blog Post" : "Publish Blog to Website"}
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                Edit headline, content, cover, and publish status for <code className="font-mono">/resources/blog</code>
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {websiteBlog && onOpenInPad && (
              <button
                type="button"
                onClick={() => {
                  onOpenInPad({ ...websiteBlog, title: postTitle, contentMarkdown });
                  onClose();
                }}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-zinc-700 px-2.5 text-[11px] font-medium text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800"
              >
                <PenSquare size={12} />
                Edit in Full Pad
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-zinc-800 hover:text-slate-700"
              aria-label="Close publish panel"
            >
              <X size={16} />
            </button>
          </div>
        </header>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {loadingExisting && (
            <div className="flex items-center gap-2 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900 px-3 py-2 text-xs text-slate-600 dark:text-zinc-300">
              <LoaderCircle size={13} className="animate-spin" />
              Checking if this draft is already linked to a live website post...
            </div>
          )}

          {savedBlog && (
            <div className="rounded-xl border border-emerald-200 dark:border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/12 p-3.5 text-xs text-emerald-900 dark:text-emerald-200 space-y-1">
              <div className="flex items-center gap-1.5 font-semibold">
                <CheckCircle2 size={14} />
                <span>
                  {savedBlog.status === "published"
                    ? "Published live to Website!"
                    : savedBlog.status === "archived"
                      ? "Unpublished from Website."
                      : "Saved as Website Draft!"}
                </span>
              </div>
              <div className="text-[11px]">
                Route: <code className="font-mono">/resources/blog/{savedBlog.slug}</code>
                {" · "}
                <a
                  href={
                    typeof window !== "undefined" &&
                    (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1")
                      ? `http://localhost:3001/resources/blog/${encodeURIComponent(savedBlog.slug)}`
                      : `https://www.meshdefend.ai/resources/blog/read?slug=${encodeURIComponent(savedBlog.slug)}`
                  }
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-semibold underline hover:opacity-80"
                >
                  Open Live Post ↗
                </a>
              </div>
            </div>
          )}

          {err && (
            <div className="rounded-lg border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/12 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">
              {err}
            </div>
          )}

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-700 dark:text-zinc-300">Headline</label>
            <input
              type="text"
              value={postTitle}
              onChange={(e) => {
                const next = e.target.value;
                setPostTitle(next);
                if (!slugLocked) setSlug(slugifyWebsiteValue(next, "blog"));
              }}
              className="h-9 w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#17171B] px-3 text-sm text-slate-900 dark:text-zinc-100"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-slate-700 dark:text-zinc-300">URL Slug</label>
              <button
                type="button"
                onClick={() => setSlugLocked((v) => !v)}
                className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-800 dark:hover:text-zinc-200"
              >
                {slugLocked ? <Lock size={11} /> : <Unlock size={11} />}
                {slugLocked ? "Locked" : "Auto-syncing"}
              </button>
            </div>
            <input
              type="text"
              value={slug}
              onChange={(e) => {
                setSlugLocked(true);
                setSlug(slugifyWebsiteValue(e.target.value, "blog"));
              }}
              className="h-8 w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] px-3 font-mono text-xs text-slate-900 dark:text-zinc-100"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-700 dark:text-zinc-300">Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="h-8 w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#17171B] px-2.5 text-xs text-slate-900 dark:text-zinc-100"
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-700 dark:text-zinc-300">Header Style</label>
              <select
                value={layoutTemplate === "split-hero" ? "split-hero" : "editorial"}
                onChange={(e) => {
                  const nextLayout = e.target.value as WebsiteBlogLayoutTemplate;
                  setLayoutTemplate(nextLayout);
                }}
                className="h-8 w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#17171B] px-2.5 text-xs text-slate-900 dark:text-zinc-100"
              >
                <option value="editorial">Editorial (Centered Banner)</option>
                <option value="split-hero">Split Hero (2-Column Cover)</option>
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-slate-700 dark:text-zinc-300">
                Blog Content (Markdown)
              </label>
              <span className="text-[11px] text-slate-400">
                {wordCount} words · {readMins} min read
              </span>
            </div>
            <textarea
              rows={9}
              value={contentMarkdown}
              onChange={(e) => setContentMarkdown(e.target.value)}
              placeholder="Write or edit full blog Markdown content (# Headings, paragraphs, code blocks, checklists, callouts)..."
              className="w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#17171B] p-3 font-mono text-xs leading-relaxed text-slate-900 dark:text-zinc-100"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <label className="text-xs font-medium text-slate-700 dark:text-zinc-300">
                  Summary Excerpt
                </label>
                <span className={`text-[10.5px] ${excerpt.length > 165 ? "text-amber-600 dark:text-amber-400" : "text-slate-400"}`}>
                  {excerpt.length}/160
                </span>
              </div>
              <button
                type="button"
                disabled={
                  generatingSummary ||
                  saving ||
                  deleting ||
                  (!postTitle.trim() && !contentMarkdown.trim())
                }
                onClick={() => void handleGenerateAiSummary()}
                className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md border border-violet-200 dark:border-violet-500/35 bg-violet-50 dark:bg-violet-500/15 px-2 text-[11px] font-medium text-violet-700 dark:text-violet-300 hover:bg-violet-100 dark:hover:bg-violet-500/25 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {generatingSummary ? (
                  <LoaderCircle size={11} className="animate-spin" />
                ) : (
                  <Sparkles size={11} />
                )}
                {generatingSummary ? "Writing..." : "Write with AI"}
              </button>
            </div>
            <textarea
              rows={2}
              value={excerpt}
              onChange={(e) => {
                setExcerpt(e.target.value);
                if (summaryErr) setSummaryErr(null);
              }}
              placeholder="1–2 concise sentences (~120–160 characters) for /resources/blog cards and SEO meta description — no trailing ..."
              className="w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#17171B] px-3 py-2 text-xs text-slate-900 dark:text-zinc-100"
            />
            {summaryErr && (
              <p className="text-[11px] text-rose-600 dark:text-rose-400">{summaryErr}</p>
            )}
          </div>

          <WebsiteMediaField
            label="Cover Image"
            value={coverImageUrl}
            onChange={setCoverImageUrl}
            hint="Recommended: 16:10 or 16:9 landscape image (≥ 1200px wide, max 2.5 MB) or HTTPS URL. Leave empty to use the website's default MeshDefend cover art."
          />

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-700 dark:text-zinc-300">Cover Image Alt Text</label>
            <input
              type="text"
              value={coverImageAlt}
              onChange={(e) => setCoverImageAlt(e.target.value)}
              placeholder="Concise description of the cover visual (defaults to headline)"
              className="h-8 w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#17171B] px-3 text-xs text-slate-900 dark:text-zinc-100"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-700 dark:text-zinc-300">Author Name</label>
              <input
                type="text"
                value={authorName}
                onChange={(e) => setAuthorName(e.target.value)}
                className="h-8 w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#17171B] px-3 text-xs text-slate-900 dark:text-zinc-100"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-700 dark:text-zinc-300">Author Role</label>
              <input
                type="text"
                value={authorRole}
                onChange={(e) => setAuthorRole(e.target.value)}
                className="h-8 w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#17171B] px-3 text-xs text-slate-900 dark:text-zinc-100"
              />
            </div>
          </div>

          <WebsiteMediaField
            label="Author Profile Photo (PFP · optional)"
            value={authorAvatarUrl}
            onChange={setAuthorAvatarUrl}
            placeholder="Upload writer portrait or paste https://... URL"
            hint="Displayed beside the author name on blog cards and blog headers (defaults to initials)."
          />

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_170px]">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-700 dark:text-zinc-300">Tags (comma separated)</label>
              <input
                type="text"
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder="ResOC, Cleanroom, Air-Gap"
                className="h-8 w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#17171B] px-3 text-xs text-slate-900 dark:text-zinc-100"
              />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-slate-700 dark:text-zinc-300">
                  Read Time (min)
                </label>
                {readTimeCustom && (
                  <button
                    type="button"
                    onClick={() => {
                      setReadTimeCustom(false);
                      setReadTimeMinutes(autoReadMins);
                    }}
                    className="cursor-pointer text-[10.5px] font-medium text-violet-600 hover:underline dark:text-violet-400"
                  >
                    Auto (~{autoReadMins}m)
                  </button>
                )}
              </div>
              <input
                type="number"
                min={1}
                max={90}
                value={readMins}
                onChange={(e) => {
                  const val = Math.max(1, Math.min(90, Number(e.target.value) || 1));
                  setReadTimeCustom(true);
                  setReadTimeMinutes(val);
                }}
                className="h-8 w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#17171B] px-3 text-xs text-slate-900 dark:text-zinc-100"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-700 dark:text-zinc-300">SEO Title (optional)</label>
              <input
                type="text"
                value={seoTitle}
                onChange={(e) => setSeoTitle(e.target.value)}
                placeholder="Overrides <title> when shared"
                className="h-8 w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#17171B] px-3 text-xs text-slate-900 dark:text-zinc-100"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-700 dark:text-zinc-300">SEO Description (optional)</label>
              <input
                type="text"
                value={seoDescription}
                onChange={(e) => setSeoDescription(e.target.value)}
                placeholder="Overrides meta description"
                className="h-8 w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#17171B] px-3 text-xs text-slate-900 dark:text-zinc-100"
              />
            </div>
          </div>

          <div className="space-y-2 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] p-3 text-xs">
            <div className="flex flex-wrap gap-4">
              <label className="flex cursor-pointer items-center gap-2 text-slate-700 dark:text-zinc-200">
                <input
                  type="checkbox"
                  checked={isFeatured}
                  onChange={(e) => setIsFeatured(e.target.checked)}
                  className="rounded border-slate-300"
                />
                Feature as Highlighted Blog
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-slate-700 dark:text-zinc-200">
                <input
                  type="checkbox"
                  checked={showToc}
                  onChange={(e) => setShowToc(e.target.checked)}
                  className="rounded border-slate-300"
                />
                Table of Contents (± TOC)
              </label>
            </div>
            {showToc &&
              !/^\s*#{1,3}\s+\S+/m.test(contentMarkdown) && (
                <p className="text-[11px] text-amber-700 dark:text-amber-300">
                  Tip: Table of Contents needs at least one <code className="font-mono">## Heading</code> (Heading 2 or Heading 3) in the blog body to appear on the website.
                </p>
              )}
          </div>
        </div>

        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 dark:border-zinc-800 px-5 py-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={saving || deleting}
              onClick={() => void handlePublish("draft")}
              className="h-9 cursor-pointer rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 text-xs font-medium text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 disabled:opacity-50"
            >
              Save Draft
            </button>
            {existingBlogId && canDelete && (
              <button
                type="button"
                disabled={saving || deleting}
                onClick={() => void handleDelete()}
                className="inline-flex h-9 cursor-pointer items-center gap-1 rounded-lg border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 px-3 text-xs font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-500/20 disabled:opacity-50"
              >
                <Trash2 size={12} />
                {deleting ? "Removing..." : "Remove"}
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            {status === "published" && existingBlogId && (
              <button
                type="button"
                disabled={saving || deleting}
                onClick={() => void handlePublish("archived")}
                className="h-9 cursor-pointer rounded-lg border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 px-3 text-xs font-medium text-amber-800 dark:text-amber-300 disabled:opacity-50"
              >
                Unpublish
              </button>
            )}
            <button
              type="button"
              disabled={saving || deleting || !postTitle.trim()}
              onClick={() => void handlePublish("published")}
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg bg-violet-600 px-4 text-xs font-semibold text-white hover:bg-violet-700 disabled:opacity-50"
            >
              {saving ? <LoaderCircle size={13} className="animate-spin" /> : <Globe size={13} />}
              {existingBlogId ? "Publish / Update Live" : "Publish Live"}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
