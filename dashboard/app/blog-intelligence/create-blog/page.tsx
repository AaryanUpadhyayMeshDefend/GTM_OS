"use client";

import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Link from "next/link";
import { CreatePublishBackLink } from "@/components/create-publish-back-link";
import { triggerNotificationRefresh } from "@/components/notification-bell";
import { usePetUrlSync } from "@/components/workspace-pet-context";
import { useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  BookOpen,
  Bookmark,
  Check,
  Code,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Globe,
  ListTree,
  LoaderCircle,
  Maximize2,
  MessageSquare,
  Minimize2,
  PenSquare,
  Plus,
  Printer,
  RotateCcw,
  Save,
  Search,
  Send,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { BlogPublishDrawer } from "@/components/blog-publish-drawer";
import { resolveWebsitePreviewUrl } from "@/components/website-media-field";
import { WebsiteBlogPreview } from "@/components/website-blog-preview";
import { MarkdownMessage } from "@/components/markdown-message";
import {
  STUDIO_PAPER_TONE_CLASS,
  StudioPaperStyleButton,
  useStudioPaperPrefs,
} from "@/components/studio-paper-controls";
import { WriterPadEditor } from "@/components/writer-pad-editor";
import {
  EMPTY_TIPTAP_DOC,
  extractHeadingsOutline,
  markdownToTipTapDoc,
  tipTapDocToMarkdown,
} from "@/lib/personal-notes-utils";
import type { BlogArticle } from "@/lib/blog-types";
import {
  estimateReadTimeMinutes,
  extractFirstMarkdownImageUrl,
  getDefaultWebsiteBlogCover,
  type WebsiteBlogPost,
} from "@/lib/website-cms-types";

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { cache: "no-store", ...init });
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    throw new Error(data?.error || data?.message || `Request failed (${res.status})`);
  }
  return data as T;
}

type ManualBlogDraft = {
  id: string;
  title: string;
  markdown_content: string;
  reference_article_ids: string[];
  version: number;
  created_at: string;
  updated_at: string;
};

type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  model?: string;
};

type SideTab = "saved" | "chat" | "drafts" | "website";
type ArticleScope = "saved" | "attached" | "all";

const BLOG_STARTER_TEMPLATES: Array<{ label: string; title: string; markdown: string }> = [
  {
    label: "Technical Deep Dive",
    title: "Why Legacy Controls Fail Under Real Attack Timing",
    markdown: [
      "> [!NOTE]",
      "> Core thesis: Summarize the concrete engineering failure mode in 2 lines.",
      "",
      "## Context & Operational Trigger",
      "",
      "- What real incident or architecture gap makes this urgent right now",
      "",
      "## Architectural Walkthrough",
      "",
      "Break down the exact mechanism with evidence.",
      "",
      "## Key Takeaways",
      "",
      "- [ ] Actionable control for security teams",
    ].join("\n"),
  },
  {
    label: "Threat Advisory",
    title: "Advisory Breakdown: Practical Defense Signals",
    markdown: [
      "> [!WARN]",
      "> High-signal summary of exposure window and immediate priority.",
      "",
      "## Affected Stack & Scope",
      "",
      "## Observed Indicators & Sequence",
      "",
      "## Verification Checklist",
      "",
      "- [ ] Validate isolation / cleanroom recovery path",
      "- [ ] Audit privileged identity telemetry",
    ].join("\n"),
  },
  {
    label: "Comparison Matrix",
    title: "Evaluating Detection vs Cleanroom Recovery Approaches",
    markdown: [
      "## Why Teams Re-evaluate This Layer",
      "",
      "| Dimension | Legacy Approach | Modern Architecture |",
      "| --- | --- | --- |",
      "| Recovery Validation | Manual sampling | Automated deterministic checks |",
      "| Blast Radius | Slow containment | Rapid isolation |",
      "",
      "## Recommendation",
      "",
    ].join("\n"),
  },
];

function CreateBlogWorkspaceContent() {
  const searchParams = useSearchParams();
  const refParam = searchParams.get("ref") || "";
  const urlDraftId = searchParams.get("draft") || "";
  const urlPrompt = searchParams.get("prompt")?.trim() || "";
  const urlTitle = searchParams.get("title")?.trim() || "";
  const urlRefIds = useMemo(
    () =>
      refParam
        ? refParam
            .split(",")
            .map((id) => id.trim())
            .filter(Boolean)
        : [],
    [refParam],
  );

  // Articles & Saved Drafts Data
  const [articles, setArticles] = useState<BlogArticle[]>([]);
  const [drafts, setDrafts] = useState<ManualBlogDraft[]>([]);
  const [websiteBlogs, setWebsiteBlogs] = useState<WebsiteBlogPost[]>([]);
  const [activeWebsiteBlogId, setActiveWebsiteBlogId] = useState<string | null>(null);
  const [websiteStatusFilter, setWebsiteStatusFilter] = useState<"all" | "published" | "draft" | "archived">("all");
  const [editingWebsiteBlog, setEditingWebsiteBlog] = useState<WebsiteBlogPost | null>(null);
  const [websiteBusyId, setWebsiteBusyId] = useState<string | null>(null);
  const [loadingData, setLoadingData] = useState(true);

  // Manual Writing Pad State (Rich TipTap Stationery Sheet <-> Markdown sync)
  const [activeDraftId, setActiveDraftId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftMarkdown, setDraftMarkdown] = useState("");
  const [padDocSeed, setPadDocSeed] = useState<Record<string, unknown>>(EMPTY_TIPTAP_DOC);
  const [padSyncVersion, setPadSyncVersion] = useState(0);
  const [padWordCount, setPadWordCount] = useState(0);
  const [paperPrefs, updatePaperPrefs] = useStudioPaperPrefs("meshdefend_pad_prefs_blog", {
    paperTone: "white",
    paperRuling: "plain",
    fontFamily: "serif",
    fontSize: "md",
    sheetWidth: "standard",
  });

  const [attachedArticleIds, setAttachedArticleIds] = useState<string[]>(urlRefIds);
  const [padMode, setPadMode] = useState<"write" | "preview" | "raw">("write");
  const [padExpanded, setPadExpanded] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [showOutlineMenu, setShowOutlineMenu] = useState(false);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [dirty, setDirty] = useState(false);

  const [savingDraft, setSavingDraft] = useState(false);
  const [publishDrawerOpen, setPublishDrawerOpen] = useState(false);
  const [saveNotice, setSaveNotice] = useState<{ type: "ok" | "error"; text: string } | null>(null);
  const [copiedPad, setCopiedPad] = useState(false);

  // Side Panel State (Saved Blogs Reader + Groq AI Chat + Saved Drafts)
  const [sideTab, setSideTab] = useState<SideTab>(urlPrompt ? "chat" : "saved");
  const [articleScope, setArticleScope] = useState<ArticleScope>(
    urlRefIds.length > 0 ? "attached" : "saved",
  );
  const [articleSearch, setArticleSearch] = useState("");
  const [inspectArticleId, setInspectArticleId] = useState<string | null>(
    urlRefIds[0] || null,
  );
  const [loadingFullArticleId, setLoadingFullArticleId] = useState<string | null>(null);

  // Groq AI Chat State (Conversational research & feedback only; never writes pad)
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [chatLoading, setChatLoading] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [sharePadWithAi, setSharePadWithAi] = useState(true);
  const [includeGlobalKnowledge, setIncludeGlobalKnowledge] = useState(true);
  const [copiedReplyId, setCopiedReplyId] = useState<string | null>(null);

  const padInsertRef = useRef<((markdownSnippet: string) => void) | null>(null);
  const jumpToHeadingRef = useRef<((headingIndex: number) => void) | null>(null);
  const rawEditorRef = useRef<HTMLTextAreaElement | null>(null);
  const padTitleInputRef = useRef<HTMLInputElement | null>(null);
  const sheetMenuRef = useRef<HTMLDivElement | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const activeWebsiteBlog = useMemo(
    () =>
      websiteBlogs.find((b) => b.id === activeWebsiteBlogId) ||
      (activeDraftId
        ? websiteBlogs.find((b) => b.sourceDraftId === activeDraftId)
        : undefined) ||
      null,
    [activeDraftId, activeWebsiteBlogId, websiteBlogs],
  );

  const loadMarkdownIntoPad = useCallback((md: string) => {
    setDraftMarkdown(md);
    setPadDocSeed(markdownToTipTapDoc(md));
    setPadWordCount(md.trim().split(/\s+/).filter(Boolean).length);
    setPadSyncVersion((v) => v + 1);
  }, []);

  useEffect(() => {
    if (!showOutlineMenu && !showExportMenu) return;
    const onPointerDown = (e: MouseEvent) => {
      if (sheetMenuRef.current && !sheetMenuRef.current.contains(e.target as Node)) {
        setShowOutlineMenu(false);
        setShowExportMenu(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowOutlineMenu(false);
        setShowExportMenu(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onEsc);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onEsc);
    };
  }, [showExportMenu, showOutlineMenu]);

  useEffect(() => {
    if (!focusMode) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFocusMode(false);
    };
    window.addEventListener("keydown", onEsc);
    return () => window.removeEventListener("keydown", onEsc);
  }, [focusMode]);

  // Sync URL ?ref= once if initial list was empty
  useEffect(() => {
    if (urlRefIds.length > 0) {
      setAttachedArticleIds((prev) => (prev.length === 0 ? urlRefIds : prev));
      setInspectArticleId((prev) => prev || urlRefIds[0]);
      setArticleScope((prev) => (prev === "saved" ? "attached" : prev));
    }
  }, [urlRefIds]);

  // Pre-fill AI writing brief and draft title from URL (?prompt=&title=) and Pet handoffs
  useEffect(() => {
    if (urlTitle) {
      setDraftTitle((prev) => prev || urlTitle);
    }
    if (urlPrompt) {
      setChatInput((prev) => prev || urlPrompt);
      setSideTab("chat");
    }
  }, [urlPrompt, urlTitle]);

  usePetUrlSync((params) => {
    const promptParam = params.get("prompt")?.trim();
    const titleParam = params.get("title")?.trim();
    const refRaw = params.get("ref")?.trim();
    if (titleParam) {
      setDraftTitle((prev) => (dirty && prev ? prev : titleParam));
    }
    if (promptParam) {
      setChatInput(promptParam);
      setSideTab("chat");
    }
    if (refRaw) {
      const nextRefs = refRaw
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean);
      if (nextRefs.length > 0) {
        setAttachedArticleIds((prev) => Array.from(new Set([...prev, ...nextRefs])));
        setInspectArticleId(nextRefs[0]);
        setArticleScope("attached");
      }
    }
  });

  const refreshWebsiteBlogs = useCallback(async () => {
    try {
      const res = await fetch("/api/website/blogs", { cache: "no-store" });
      if (!res.ok) return;
      const json = (await res.json().catch(() => ({}))) as { blogs?: WebsiteBlogPost[] };
      if (Array.isArray(json.blogs)) {
        setWebsiteBlogs(json.blogs);
      }
    } catch {
      // Ignore transient refresh failure.
    }
  }, []);

  const loadWorkspaceData = useCallback(async () => {
    setLoadingData(true);
    try {
      const [articlesRes, draftsRes, websiteRes] = await Promise.all([
        apiJson<{ articles: BlogArticle[] }>("/api/blog-intelligence/articles"),
        apiJson<{ drafts: ManualBlogDraft[] }>("/api/blog-intelligence/drafts"),
        fetch("/api/website/blogs", { cache: "no-store" })
          .then((r) => (r.ok ? r.json() : { blogs: [] }))
          .catch(() => ({ blogs: [] })),
      ]);
      const loadedArticles = articlesRes.articles || [];
      const loadedDrafts = draftsRes.drafts || [];
      setArticles(loadedArticles);
      setDrafts(loadedDrafts);
      setWebsiteBlogs(Array.isArray(websiteRes?.blogs) ? websiteRes.blogs : []);

      if (urlDraftId) {
        const requestedDraft = loadedDrafts.find((d) => d.id === urlDraftId);
        if (requestedDraft) {
          setActiveDraftId(requestedDraft.id);
          setDraftTitle(requestedDraft.title);
          loadMarkdownIntoPad(requestedDraft.markdown_content);
          setAttachedArticleIds(requestedDraft.reference_article_ids || urlRefIds);
          setDirty(false);
        }
      }

      // If no ?ref was passed and there are saved blogs, pre-select first saved blog in reader
      if (urlRefIds.length === 0) {
        const firstSaved = loadedArticles.find((a) => a.is_saved);
        if (firstSaved) {
          setInspectArticleId((prev) => prev || firstSaved.id);
        }
      }
    } catch (err) {
      setSaveNotice({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to load saved blogs or drafts.",
      });
    } finally {
      setLoadingData(false);
    }
  }, [urlDraftId, urlRefIds]);

  useEffect(() => {
    void loadWorkspaceData();
  }, [loadWorkspaceData]);

  // Fetch complete article body on demand when reading a saved blog in the side screen
  const inspectedArticle = useMemo(
    () => articles.find((a) => a.id === inspectArticleId) || null,
    [articles, inspectArticleId],
  );

  useEffect(() => {
    if (!inspectedArticle) return;
    const content = inspectedArticle.content_markdown || "";
    const looksStubbed =
      !content || (content.length < 700 && content.includes("[Read complete publication on"));
    if (!looksStubbed) return;

    let cancelled = false;
    setLoadingFullArticleId(inspectedArticle.id);
    apiJson<{ article: BlogArticle }>(
      `/api/blog-intelligence/articles/${encodeURIComponent(inspectedArticle.id)}`,
    )
      .then((res) => {
        if (!cancelled && res.article) {
          setArticles((prev) =>
            prev.map((a) => (a.id === res.article.id ? res.article : a)),
          );
        }
      })
      .catch(() => {
        // Keep stub silently if remote page blocked
      })
      .finally(() => {
        if (!cancelled) setLoadingFullArticleId(null);
      });

    return () => {
      cancelled = true;
    };
  }, [inspectedArticle?.id]);

  // Scroll chat to latest reply
  useEffect(() => {
    if (sideTab === "chat" && chatEndRef.current) {
      chatEndRef.current.scrollIntoView({ behavior: "smooth" });
    }
  }, [chatMessages, chatLoading, sideTab]);

  const savedArticles = useMemo(
    () => articles.filter((a) => a.is_saved),
    [articles],
  );

  const attachedSet = useMemo(() => new Set(attachedArticleIds), [attachedArticleIds]);

  const attachedArticles = useMemo(
    () => articles.filter((a) => attachedSet.has(a.id)),
    [articles, attachedSet],
  );

  // Saved articles + explicitly attached articles available for chat context
  const chatContextArticles = useMemo(() => {
    const map = new Map<string, BlogArticle>();
    for (const a of attachedArticles) map.set(a.id, a);
    for (const a of savedArticles) map.set(a.id, a);
    return Array.from(map.values());
  }, [attachedArticles, savedArticles]);

  const filteredSideArticles = useMemo(() => {
    const base =
      articleScope === "saved"
        ? savedArticles
        : articleScope === "attached"
          ? attachedArticles
          : articles;
    const q = articleSearch.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (a) =>
        a.title.toLowerCase().includes(q) ||
        a.domain.toLowerCase().includes(q) ||
        (a.summary || "").toLowerCase().includes(q) ||
        (a.saved_notes || "").toLowerCase().includes(q) ||
        (a.tags || []).some((t) => t.toLowerCase().includes(q)),
    );
  }, [articles, savedArticles, attachedArticles, articleScope, articleSearch]);

  const wordCount = useMemo(() => {
    const cleanText = draftMarkdown
      .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
      .replace(/<img[^>]*>/gi, " ")
      .trim();
    if (!cleanText) return 0;
    return cleanText.split(/\s+/).filter(Boolean).length;
  }, [draftMarkdown]);

  const estimatedMinutes = useMemo(
    () => estimateReadTimeMinutes(draftMarkdown),
    [draftMarkdown],
  );
  const outlineHeadings = useMemo(() => extractHeadingsOutline(markdownToTipTapDoc(draftMarkdown)), [draftMarkdown]);

  const toggleAttachArticle = (articleId: string) => {
    setAttachedArticleIds((prev) =>
      prev.includes(articleId)
        ? prev.filter((id) => id !== articleId)
        : [...prev, articleId],
    );
    setDirty(true);
  };

  const insertAtCursor = (snippet: string) => {
    if (padMode === "write" && padInsertRef.current) {
      padInsertRef.current(snippet);
      setDirty(true);
      return;
    }
    const textarea = rawEditorRef.current;
    if (!textarea || padMode !== "raw") {
      const next = draftMarkdown ? `${draftMarkdown}\n\n${snippet}` : snippet;
      loadMarkdownIntoPad(next);
      setDirty(true);
      setPadMode("write");
      return;
    }
    const start = textarea.selectionStart ?? draftMarkdown.length;
    const end = textarea.selectionEnd ?? draftMarkdown.length;
    const before = draftMarkdown.slice(0, start);
    const after = draftMarkdown.slice(end);
    const prefix = before.length > 0 && !before.endsWith("\n") ? "\n\n" : "";
    const next = `${before}${prefix}${snippet}${after}`;
    setDraftMarkdown(next);
    setDirty(true);
    requestAnimationFrame(() => {
      textarea.focus();
      const cursor = before.length + prefix.length + snippet.length;
      textarea.setSelectionRange(cursor, cursor);
    });
  };

  const handleCiteArticle = (article: BlogArticle) => {
    const quoteText = (article.summary || article.title).trim();
    const citation = `> ${quoteText}\n> — *${article.domain}* ([${article.title}](${article.canonical_url}))`;
    if (!attachedSet.has(article.id)) {
      setAttachedArticleIds((prev) => [...prev, article.id]);
    }
    setPadMode("write");
    insertAtCursor(citation);
  };

  const handleSaveDraft = async (): Promise<string | null> => {
    if (!draftTitle.trim() && !draftMarkdown.trim()) {
      setSaveNotice({ type: "error", text: "Enter a headline or body text before saving." });
      return null;
    }
    setSavingDraft(true);
    setSaveNotice(null);
    try {
      const payload = {
        title: draftTitle.trim() || "Untitled Blog Draft",
        markdown_content: draftMarkdown,
        reference_article_ids: attachedArticleIds,
      };
      if (activeDraftId) {
        const res = await apiJson<{ draft: ManualBlogDraft }>(
          `/api/blog-intelligence/drafts/${encodeURIComponent(activeDraftId)}`,
          {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          },
        );
        setDrafts((prev) =>
          prev.map((d) => (d.id === res.draft.id ? res.draft : d)),
        );
        setDirty(false);
        setSaveNotice({ type: "ok", text: `Updated draft (v${res.draft.version}).` });
        return res.draft.id;
      } else {
        const res = await apiJson<{ draft: ManualBlogDraft }>(
          "/api/blog-intelligence/drafts",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          },
        );
        setActiveDraftId(res.draft.id);
        setDrafts((prev) => [res.draft, ...prev]);
        setDirty(false);
        setSaveNotice({ type: "ok", text: "Saved new blog draft." });
        return res.draft.id;
      }
    } catch (err) {
      setSaveNotice({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to save draft.",
      });
      return null;
    } finally {
      setSavingDraft(false);
    }
  };

  const handleLoadDraft = (draft: ManualBlogDraft) => {
    setActiveDraftId(draft.id);
    const linked = websiteBlogs.find((b) => b.sourceDraftId === draft.id) || null;
    setActiveWebsiteBlogId(linked?.id ?? null);
    setDraftTitle(draft.title);
    loadMarkdownIntoPad(draft.markdown_content);
    setAttachedArticleIds(draft.reference_article_ids || []);
    setPadMode("write");
    setDirty(false);
    setSaveNotice({ type: "ok", text: `Loaded "${draft.title}" into pad.` });
  };

  const handleNewBlankDraft = () => {
    setActiveDraftId(null);
    setActiveWebsiteBlogId(null);
    setDraftTitle("");
    loadMarkdownIntoPad("");
    setPadMode("write");
    setDirty(false);
    setSaveNotice(null);
  };

  const handleDownloadMarkdown = () => {
    const fullDoc = draftTitle.trim() ? `# ${draftTitle.trim()}\n\n${draftMarkdown}` : draftMarkdown;
    const slug = (draftTitle || "blog-draft")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "");
    const blob = new Blob([fullDoc], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${slug || "blog-draft"}.md`;
    a.click();
    URL.revokeObjectURL(url);
    setShowExportMenu(false);
  };

  const handleSendToTodo = async (selectedText: string) => {
    const tzOffset = new Date().getTimezoneOffset();
    const today = new Date();
    const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    await fetch(`/api/personal/todos?tzOffsetMinutes=${encodeURIComponent(String(tzOffset))}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: selectedText,
        note: draftTitle.trim() ? `Blog Pad: ${draftTitle.trim()}` : "From Blog Pad",
        priority: "normal",
        recurrence: "one_time",
        dueDate: todayStr,
      }),
    });
    triggerNotificationRefresh();
  };

  const handleLoadWebsiteBlogIntoPad = (blog: WebsiteBlogPost) => {
    setActiveWebsiteBlogId(blog.id);
    setActiveDraftId(blog.sourceDraftId);
    setDraftTitle(blog.title);
    loadMarkdownIntoPad(blog.contentMarkdown || "");
    setPadMode("write");
    setDirty(false);
    setSaveNotice({
      type: "ok",
      text: `Loaded "${blog.title}" into Note Pad. Edit directly below or open "Edit Cover & Meta" for cover/author details.`,
    });
    requestAnimationFrame(() => {
      padTitleInputRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      padTitleInputRef.current?.focus();
    });
  };

  const handleToggleWebsiteBlogStatus = async (blog: WebsiteBlogPost) => {
    setWebsiteBusyId(blog.id);
    try {
      const nextStatus = blog.status === "published" ? "draft" : "published";
      const res = await fetch("/api/website/blogs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: blog.id,
          sourceDraftId: blog.sourceDraftId,
          title: blog.title,
          slug: blog.slug,
          excerpt: blog.excerpt,
          category: blog.category,
          tags: blog.tags,
          contentMarkdown: blog.contentMarkdown,
          coverImageUrl: blog.coverImageUrl,
          coverImageAlt: blog.coverImageAlt,
          authorName: blog.authorName,
          authorRole: blog.authorRole,
          authorAvatarUrl: blog.authorAvatarUrl,
          readTimeMinutes: blog.readTimeMinutes,
          layoutTemplate: blog.layoutTemplate,
          showToc: blog.showToc,
          isFeatured: blog.isFeatured,
          allowIndex: blog.allowIndex,
          seoTitle: blog.seoTitle,
          seoDescription: blog.seoDescription,
          status: nextStatus,
          sortOrder: blog.sortOrder,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; blog?: WebsiteBlogPost };
      if (!res.ok || !json.blog) throw new Error(json.error || `Failed (${res.status})`);
      await refreshWebsiteBlogs();
      setSaveNotice({
        type: "ok",
        text:
          nextStatus === "published"
            ? `Published "${json.blog.title}" live to website!`
            : `Unpublished "${json.blog.title}" (moved to draft).`,
      });
    } catch (err) {
      setSaveNotice({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to update blog status.",
      });
    } finally {
      setWebsiteBusyId(null);
    }
  };

  const handlePushActiveWebsiteBlogUpdate = async (blog: WebsiteBlogPost) => {
    const cleanTitle = draftTitle.trim() || blog.title;
    if (!cleanTitle) {
      setSaveNotice({ type: "error", text: "Enter a blog headline before updating the website." });
      return;
    }
    setWebsiteBusyId(blog.id);
    try {
      const res = await fetch("/api/website/blogs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: blog.id,
          sourceDraftId: activeDraftId ?? blog.sourceDraftId,
          title: cleanTitle,
          slug: blog.slug,
          excerpt: blog.excerpt,
          category: blog.category,
          tags: blog.tags,
          contentMarkdown: draftMarkdown,
          coverImageUrl: blog.coverImageUrl,
          coverImageAlt: blog.coverImageAlt || cleanTitle,
          authorName: blog.authorName,
          authorRole: blog.authorRole,
          authorAvatarUrl: blog.authorAvatarUrl,
          readTimeMinutes: estimateReadTimeMinutes(draftMarkdown),
          layoutTemplate: blog.layoutTemplate,
          showToc: blog.showToc,
          isFeatured: blog.isFeatured,
          allowIndex: blog.allowIndex,
          seoTitle: blog.seoTitle,
          seoDescription: blog.seoDescription,
          status: blog.status,
          sortOrder: blog.sortOrder,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; blog?: WebsiteBlogPost };
      if (!res.ok || !json.blog) throw new Error(json.error || `Failed (${res.status})`);
      setDirty(false);
      await refreshWebsiteBlogs();
      setSaveNotice({
        type: "ok",
        text: `Saved & synced "${json.blog.title}" to website.`,
      });
    } catch (err) {
      setSaveNotice({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to push blog update.",
      });
    } finally {
      setWebsiteBusyId(null);
    }
  };

  const handleDeleteWebsiteBlog = async (blog: WebsiteBlogPost) => {
    if (!window.confirm(`Remove "${blog.title}" permanently from the website?`)) return;
    setWebsiteBusyId(blog.id);
    try {
      const res = await fetch(`/api/website/blogs?id=${encodeURIComponent(blog.id)}`, {
        method: "DELETE",
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(json.error || `Failed (${res.status})`);
      setWebsiteBlogs((prev) => prev.filter((item) => item.id !== blog.id));
      setSaveNotice({ type: "ok", text: `Removed "${blog.title}" from website.` });
    } catch (err) {
      setSaveNotice({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to remove blog from website.",
      });
    } finally {
      setWebsiteBusyId(null);
    }
  };

  const handleDeleteDraft = async (draftId: string) => {
    try {
      await apiJson(`/api/blog-intelligence/drafts/${encodeURIComponent(draftId)}`, {
        method: "DELETE",
      });
      setDrafts((prev) => prev.filter((d) => d.id !== draftId));
      if (activeDraftId === draftId) {
        setActiveDraftId(null);
      }
    } catch (err) {
      setSaveNotice({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to delete draft.",
      });
    }
  };

  const handleCopyMarkdown = async () => {
    const fullDoc = draftTitle.trim()
      ? `# ${draftTitle.trim()}\n\n${draftMarkdown}`
      : draftMarkdown;
    await navigator.clipboard.writeText(fullDoc);
    setCopiedPad(true);
    setTimeout(() => setCopiedPad(false), 1800);
  };

  const sendChatMessage = async (overrideText?: string) => {
    const text = (overrideText ?? chatInput).trim();
    if (!text || chatLoading) return;

    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      role: "user",
      content: text,
    };
    const nextHistory = [...chatMessages, userMsg];
    setChatMessages(nextHistory);
    if (!overrideText) setChatInput("");
    setChatLoading(true);
    setChatError(null);

    try {
      const refIdsForChat =
        attachedArticleIds.length > 0
          ? attachedArticleIds
          : savedArticles.slice(0, 6).map((a) => a.id);

      const res = await apiJson<{ reply: string; model: string }>(
        "/api/blog-intelligence/chat",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            messages: nextHistory.map((m) => ({ role: m.role, content: m.content })),
            referenceArticleIds: refIdsForChat,
            includeGlobalKnowledge,
            currentDraft: sharePadWithAi
              ? {
                  title: draftTitle,
                  markdown: draftMarkdown,
                }
              : undefined,
          }),
        },
      );

      setChatMessages((prev) => [
        ...prev,
        {
          id: `assistant-${Date.now()}`,
          role: "assistant",
          content: res.reply,
          model: res.model,
        },
      ]);
    } catch (err) {
      setChatError(
        err instanceof Error ? err.message : "Groq chat request failed. Check backend API key.",
      );
    } finally {
      setChatLoading(false);
    }
  };

  const handleAskAiAboutArticle = (article: BlogArticle) => {
    if (!attachedSet.has(article.id)) {
      setAttachedArticleIds((prev) => [...prev, article.id]);
    }
    setSideTab("chat");
    setChatInput(`What are the strongest technical takeaways and angles in "${article.title}"?`);
  };

  return (
    <div
      className={
        focusMode
          ? "fixed inset-0 z-40 flex flex-col overflow-hidden bg-[#F4F3EF] dark:bg-[#09090B]"
          : "flex flex-col bg-[#F4F3EF] dark:bg-[#09090B] px-3 py-2.5 sm:px-5 sm:py-3 lg:h-screen lg:overflow-hidden"
      }
    >
      <div
        className={
          focusMode
            ? "flex min-h-0 flex-1 flex-col"
            : "mx-auto flex min-h-0 w-full max-w-[1620px] flex-1 flex-col gap-2.5"
        }
      >
        {/* Top Studio Bar */}
        {!focusMode && (
          <header className="no-print flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200/80 dark:border-zinc-800 pb-2.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <CreatePublishBackLink />
              <span className="text-slate-300 dark:text-zinc-700">/</span>
              <Link
                href="/blog-intelligence"
                className="text-xs text-slate-500 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100 transition-colors"
              >
                Web Intel
              </Link>
              <span className="text-slate-300 dark:text-zinc-700">/</span>
              <h1 className="text-[16px] font-semibold tracking-tight text-slate-900 dark:text-zinc-100">
                Blog Pad
              </h1>

              {dirty && (
                <span className="rounded-full border border-amber-200 dark:border-amber-500/25 bg-amber-50 dark:bg-amber-500/12 px-2 py-0.5 text-[10.5px] font-medium text-amber-800 dark:text-amber-300">
                  Unsaved
                </span>
              )}
              {saveNotice && (
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-[10.5px] font-medium ${
                    saveNotice.type === "error"
                      ? "border-red-200 dark:border-rose-500/25 bg-red-50 dark:bg-rose-500/12 text-red-700 dark:text-rose-300"
                      : "border-emerald-200 dark:border-emerald-500/25 bg-emerald-50 dark:bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                  }`}
                >
                  {saveNotice.text}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPadExpanded((v) => !v)}
                className="hidden lg:inline-flex h-8 gap-1.5 border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-xs text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-900"
              >
                {padExpanded ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
                {padExpanded ? "Side Screen" : "Expand"}
              </Button>

              <Button
                variant="outline"
                size="sm"
                onClick={() => setFocusMode(true)}
                className="h-8 gap-1.5 border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-xs text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-900"
              >
                <Maximize2 size={12.5} />
                Focus
              </Button>

              <Button
                variant="outline"
                size="sm"
                onClick={handleNewBlankDraft}
                className="h-8 gap-1.5 border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-xs text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-900"
              >
                <Plus size={13} />
                New Draft
              </Button>

              <Button
                variant="outline"
                size="sm"
                onClick={() => void handleCopyMarkdown()}
                className="h-8 gap-1.5 border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-xs text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-900"
              >
                {copiedPad ? <Check size={13} className="text-emerald-600 dark:text-emerald-400" /> : <Copy size={13} />}
                {copiedPad ? "Copied" : "Copy MD"}
              </Button>

              <Button
                size="sm"
                onClick={() => void handleSaveDraft()}
                disabled={savingDraft}
                className="h-8 gap-1.5 bg-slate-900 dark:bg-white px-3.5 text-xs font-medium text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200"
              >
                <Save size={13} />
                {savingDraft
                  ? "Saving..."
                  : activeDraftId
                    ? "Update Draft"
                    : "Save Draft"}
              </Button>

              <Button
                size="sm"
                onClick={() => {
                  setEditingWebsiteBlog(
                    activeWebsiteBlog
                      ? {
                          ...activeWebsiteBlog,
                          title: draftTitle.trim() || activeWebsiteBlog.title,
                          contentMarkdown: draftMarkdown,
                        }
                      : null,
                  );
                  setPublishDrawerOpen(true);
                }}
                className="h-8 gap-1.5 bg-violet-600 px-3.5 text-xs font-medium text-white hover:bg-violet-700"
              >
                <Globe size={13} />
                {activeWebsiteBlog ? "Update Website Blog" : "Publish to Website"}
              </Button>
            </div>
          </header>
        )}

        {focusMode && (
          <div className="no-print fixed right-4 top-3 z-50 flex items-center gap-2">
            <Button
              size="sm"
              onClick={() => void handleSaveDraft()}
              disabled={savingDraft}
              className="h-7.5 gap-1 rounded-full bg-slate-900 dark:bg-white px-3 text-[11px] font-medium text-white dark:text-zinc-950 shadow-sm"
            >
              <Save size={11.5} />
              {savingDraft ? "Saving..." : dirty ? "Save Draft*" : "Saved"}
            </Button>
            <button
              type="button"
              onClick={() => setFocusMode(false)}
              className="inline-flex h-7.5 cursor-pointer items-center gap-1.5 rounded-full border border-slate-200/90 bg-white/95 px-3 text-xs font-medium text-slate-700 shadow-sm backdrop-blur-xs hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900/95 dark:text-zinc-200"
            >
              <Minimize2 size={12} />
              Exit Focus
            </button>
          </div>
        )}

        {/* Main Split Workspace: Real Writer Stationery Pad + Side Screen */}
        <div
          className={
            focusMode
              ? "flex min-h-0 flex-1 flex-col overflow-hidden"
              : `grid min-h-0 flex-1 gap-3.5 ${
                  padExpanded
                    ? "grid-cols-1"
                    : "grid-cols-1 lg:grid-cols-[minmax(0,1.45fr)_minmax(350px,1fr)]"
                }`
          }
        >
          {/* Left: Real Tactile Blog Writing Pad */}
          <section
            aria-label="Manual blog writing pad"
            className={
              focusMode
                ? "flex min-h-0 flex-1 flex-col overflow-hidden bg-[#F4F3EF] dark:bg-[#09090B]"
                : "flex min-h-[540px] flex-col rounded-2xl border border-slate-200/85 dark:border-zinc-800 bg-[#F4F3EF] dark:bg-[#09090B] shadow-2xs overflow-hidden lg:h-full lg:min-h-0"
            }
          >
            {padMode === "write" ? (
              <WriterPadEditor
                noteId={activeDraftId ?? (activeWebsiteBlogId ? `web-${activeWebsiteBlogId}` : "blog-pad")}
                docVersion={padSyncVersion}
                initialDoc={padDocSeed}
                paperTone={paperPrefs.paperTone}
                paperRuling={paperPrefs.paperRuling}
                fontFamily={paperPrefs.fontFamily}
                fontSize={paperPrefs.fontSize}
                sheetWidth={paperPrefs.sheetWidth}
                embedded={!focusMode && !padExpanded}
                placeholder="Start writing your technical blog in real rich text, or type '/' for blocks, tables, callouts & checklists..."
                onContentChange={(doc, _text, words) => {
                  const md = tipTapDocToMarkdown(doc);
                  setDraftMarkdown(md);
                  setPadWordCount(words);
                  setDirty(true);
                }}
                onSendToTodo={handleSendToTodo}
                onJumpReady={(fn) => {
                  jumpToHeadingRef.current = fn;
                }}
                externalInsertRef={padInsertRef}
                headerSlot={
                  <div className="space-y-3 border-b border-current/10 pb-4">
                    <div className="no-print relative z-20 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <div className="flex flex-wrap items-center gap-2 opacity-65">
                        <span>{wordCount} words · ~{estimatedMinutes} min read</span>
                        <span>·</span>
                        <span>{attachedArticles.length} linked sources</span>
                      </div>

                      <div ref={sheetMenuRef} className="relative flex flex-wrap items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setPadMode("preview")}
                          title="Preview exact MeshDefend website layout"
                          className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-violet-500/25 bg-violet-500/[0.08] px-2 text-[11px] font-medium text-violet-700 hover:bg-violet-500/15 dark:text-violet-300"
                        >
                          <Eye size={12} />
                          Website Preview
                        </button>
                        <button
                          type="button"
                          onClick={() => setPadMode("raw")}
                          title="Inspect / Edit Raw Markdown"
                          className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md px-2 text-[11px] font-medium opacity-75 hover:bg-black/5 hover:opacity-100 dark:hover:bg-white/10"
                        >
                          <Code size={12} />
                          Raw MD
                        </button>

                        {outlineHeadings.length > 0 && (
                          <div className="relative">
                            <button
                              type="button"
                              onClick={() => {
                                setShowOutlineMenu((v) => !v);
                                setShowExportMenu(false);
                              }}
                              className={`inline-flex h-7 cursor-pointer items-center gap-1 rounded-md px-2 text-[11px] font-medium hover:bg-black/5 dark:hover:bg-white/10 ${
                                showOutlineMenu ? "bg-black/5 opacity-100 dark:bg-white/10" : "opacity-75 hover:opacity-100"
                              }`}
                            >
                              <ListTree size={12} />
                              Outline
                            </button>
                            {showOutlineMenu && (
                              <div className="absolute right-0 top-8 z-50 w-56 rounded-xl border border-slate-200 bg-white p-1.5 text-slate-800 shadow-2xl ring-1 ring-slate-900/5 dark:border-zinc-800 dark:bg-[#17171B] dark:text-zinc-200 dark:ring-white/10">
                                <p className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                                  Jump to Section
                                </p>
                                <div className="max-h-56 space-y-0.5 overflow-y-auto">
                                  {outlineHeadings.map((h) => (
                                    <button
                                      key={`${h.index}-${h.text}`}
                                      type="button"
                                      onClick={() => {
                                        jumpToHeadingRef.current?.(h.index);
                                        setShowOutlineMenu(false);
                                      }}
                                      style={{ paddingLeft: `${(h.level - 1) * 10 + 8}px` }}
                                      className="block w-full cursor-pointer truncate rounded-md py-1 pr-2 text-left text-xs hover:bg-slate-100 dark:hover:bg-zinc-800"
                                    >
                                      {h.text}
                                    </button>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        )}

                        <StudioPaperStyleButton prefs={paperPrefs} onChange={updatePaperPrefs} showWidthOption />

                        <div className="relative">
                          <button
                            type="button"
                            onClick={() => {
                              setShowExportMenu((v) => !v);
                              setShowOutlineMenu(false);
                            }}
                            className={`inline-flex h-7 cursor-pointer items-center gap-1 rounded-md px-2 text-[11px] font-medium hover:bg-black/5 dark:hover:bg-white/10 ${
                              showExportMenu ? "bg-black/5 opacity-100 dark:bg-white/10" : "opacity-75 hover:opacity-100"
                            }`}
                          >
                            <Download size={12} />
                            Export
                          </button>
                          {showExportMenu && (
                            <div className="absolute right-0 top-8 z-50 w-44 rounded-xl border border-slate-200 bg-white p-1.5 text-xs text-slate-700 shadow-2xl ring-1 ring-slate-900/5 dark:border-zinc-800 dark:bg-[#17171B] dark:text-zinc-200 dark:ring-white/10">
                              <button
                                type="button"
                                onClick={() => {
                                  setShowExportMenu(false);
                                  void handleCopyMarkdown();
                                }}
                                className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-zinc-800"
                              >
                                <Copy size={12.5} />
                                Copy Markdown
                              </button>
                              <button
                                type="button"
                                onClick={handleDownloadMarkdown}
                                className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-zinc-800"
                              >
                                <Download size={12.5} />
                                Download .md
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setShowExportMenu(false);
                                  window.print();
                                }}
                                className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-zinc-800"
                              >
                                <Printer size={12.5} />
                                Print / Save PDF
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    <input
                      ref={padTitleInputRef}
                      type="text"
                      value={draftTitle}
                      onChange={(e) => {
                        setDraftTitle(e.target.value);
                        setDirty(true);
                      }}
                      placeholder="Write your blog headline..."
                      className="w-full bg-transparent text-2xl font-bold tracking-tight outline-none placeholder:opacity-35 sm:text-3xl"
                    />

                    {activeWebsiteBlog && (
                      <div className="no-print flex flex-wrap items-start gap-3 rounded-xl border border-violet-500/25 bg-violet-500/[0.05] p-3 text-xs">
                        {(() => {
                          const bannerImg =
                            activeWebsiteBlog.coverImageUrl ||
                            extractFirstMarkdownImageUrl(draftMarkdown || activeWebsiteBlog.contentMarkdown);
                          const isDefaultCover = !bannerImg;
                          const displaySrc = bannerImg
                            ? resolveWebsitePreviewUrl(bannerImg)
                            : getDefaultWebsiteBlogCover(activeWebsiteBlog.slug || activeWebsiteBlog.id);
                          return (
                            <div className="relative h-14 w-24 shrink-0 overflow-hidden rounded-lg border border-current/10 bg-slate-100 dark:bg-zinc-900">
                              <img
                                src={displaySrc}
                                alt={activeWebsiteBlog.coverImageAlt || activeWebsiteBlog.title}
                                className="h-full w-full object-cover"
                              />
                              {isDefaultCover && (
                                <span className="absolute right-1 bottom-1 rounded bg-black/65 px-1 py-0.5 text-[9px] font-medium text-white">
                                  Default
                                </span>
                              )}
                            </div>
                          );
                        })()}
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded-full bg-violet-600 px-2 py-0.5 text-[10px] font-semibold uppercase text-white">
                              {activeWebsiteBlog.status}
                            </span>
                            <span className="font-semibold opacity-90">{activeWebsiteBlog.category}</span>
                            <span className="opacity-50">·</span>
                            <span className="opacity-80">
                              {activeWebsiteBlog.authorName} ({activeWebsiteBlog.authorRole})
                            </span>
                            <span className="opacity-50">·</span>
                            <span className="font-mono text-[10.5px] opacity-70">
                              /resources/blog/{activeWebsiteBlog.slug}
                            </span>
                          </div>
                          {activeWebsiteBlog.excerpt && (
                            <p className="line-clamp-2 text-[11px] opacity-75">
                              {activeWebsiteBlog.excerpt}
                            </p>
                          )}
                          {activeWebsiteBlog.tags.length > 0 && (
                            <div className="flex flex-wrap gap-1 pt-0.5">
                              {activeWebsiteBlog.tags.map((t) => (
                                <span
                                  key={t}
                                  className="rounded-full border border-current/15 px-2 py-0.5 text-[10px] opacity-75"
                                >
                                  {t}
                                </span>
                              ))}
                            </div>
                          )}
                          <div className="flex flex-wrap items-center gap-1.5 pt-1">
                            <button
                              type="button"
                              disabled={websiteBusyId === activeWebsiteBlog.id}
                              onClick={() => void handlePushActiveWebsiteBlogUpdate(activeWebsiteBlog)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-violet-600 px-2.5 py-0.5 text-[11px] font-medium text-white hover:bg-violet-700 disabled:opacity-50"
                            >
                              <Globe size={10.5} />
                              {websiteBusyId === activeWebsiteBlog.id
                                ? "Syncing..."
                                : dirty
                                  ? "Save & Push Live*"
                                  : "Save & Push Live"}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingWebsiteBlog({
                                  ...activeWebsiteBlog,
                                  title: draftTitle.trim() || activeWebsiteBlog.title,
                                  contentMarkdown: draftMarkdown,
                                });
                                setPublishDrawerOpen(true);
                              }}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-current/20 bg-white/70 px-2 py-0.5 text-[11px] font-medium hover:bg-white dark:bg-zinc-900/70 dark:hover:bg-zinc-900"
                            >
                              <PenSquare size={10.5} />
                              Edit Cover, Meta &amp; Summary
                            </button>
                            <button
                              type="button"
                              disabled={websiteBusyId === activeWebsiteBlog.id}
                              onClick={() => void handleToggleWebsiteBlogStatus(activeWebsiteBlog)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-current/20 px-2 py-0.5 text-[11px] font-medium hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-50"
                            >
                              {activeWebsiteBlog.status === "published" ? "Unpublish" : "Publish"}
                            </button>
                            <a
                              href={
                                typeof window !== "undefined" &&
                                (window.location.hostname === "localhost" ||
                                  window.location.hostname === "127.0.0.1")
                                  ? `http://localhost:3001/resources/blog/${encodeURIComponent(activeWebsiteBlog.slug)}`
                                  : `https://www.meshdefend.ai/resources/blog/read?slug=${encodeURIComponent(activeWebsiteBlog.slug)}`
                              }
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 rounded-md border border-current/20 px-2 py-0.5 text-[11px] font-medium hover:bg-black/5 dark:hover:bg-white/10"
                            >
                              <ExternalLink size={10.5} />
                              View on Site
                            </a>
                            <button
                              type="button"
                              title="Unlink the Note Pad from this website post so you can write a new separate blog (does not delete anything from the website)"
                              onClick={() => setActiveWebsiteBlogId(null)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] opacity-65 hover:opacity-100"
                            >
                              Unlink Pad
                            </button>
                          </div>
                        </div>
                      </div>
                    )}

                    {!draftMarkdown.trim() && (
                      <div className="no-print flex flex-wrap items-center gap-1.5 pt-0.5">
                        <span className="text-[11px] opacity-55">Quick starters:</span>
                        {BLOG_STARTER_TEMPLATES.map((tpl) => (
                          <button
                            key={tpl.label}
                            type="button"
                            onClick={() => {
                              if (!draftTitle.trim()) setDraftTitle(tpl.title);
                              loadMarkdownIntoPad(tpl.markdown);
                              setDirty(true);
                            }}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-current/15 bg-black/[0.025] px-2 py-0.5 text-[11px] font-medium opacity-80 transition hover:border-indigo-400/50 hover:opacity-100 dark:bg-white/[0.04]"
                          >
                            <Sparkles size={10} className="text-indigo-500" />
                            {tpl.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                }
                footerSlot={
                  attachedArticles.length > 0 ? (
                    <div className="no-print mt-auto flex flex-wrap items-center gap-1.5 border-t border-current/10 pt-3.5">
                      <span className="mr-1 text-[11px] font-medium opacity-65">Linked Sources:</span>
                      {attachedArticles.map((art) => (
                        <span
                          key={art.id}
                          className="inline-flex items-center gap-1.5 rounded-full border border-current/15 bg-black/[0.03] px-2.5 py-0.5 text-[11px] dark:bg-white/[0.06]"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setInspectArticleId(art.id);
                              setSideTab("saved");
                              if (padExpanded) setPadExpanded(false);
                              if (focusMode) setFocusMode(false);
                            }}
                            className="max-w-[190px] truncate hover:underline"
                            title={art.title}
                          >
                            {art.domain}: {art.title}
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleAttachArticle(art.id)}
                            aria-label={`Detach ${art.title}`}
                            className="opacity-60 hover:opacity-100"
                          >
                            <X size={11} />
                          </button>
                        </span>
                      ))}
                    </div>
                  ) : null
                }
              />
            ) : padMode === "preview" ? (
              <div className="flex min-h-0 flex-1 flex-col bg-[#fefdfd]">
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-3.5 py-1.5 text-xs">
                  <span className="font-medium text-slate-600 dark:text-zinc-400">
                    Website Preview (Read-only mirror of meshdefend.ai · {wordCount} words · {estimatedMinutes} min read)
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPadMode("raw")}
                      className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-slate-200 dark:border-zinc-700 px-2.5 text-[11px] font-medium text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800"
                    >
                      <Code size={12} />
                      Raw MD
                    </button>
                    <button
                      type="button"
                      onClick={() => setPadMode("write")}
                      className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md bg-slate-900 dark:bg-white px-2.5 text-[11px] font-medium text-white dark:text-zinc-950"
                    >
                      <PenSquare size={12} />
                      Back to Edit Pad
                    </button>
                  </div>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto">
                  <WebsiteBlogPreview
                    slug={activeWebsiteBlog?.slug}
                    title={draftTitle}
                    markdown={draftMarkdown}
                    excerpt={activeWebsiteBlog?.excerpt}
                    category={activeWebsiteBlog?.category}
                    coverImageUrl={activeWebsiteBlog?.coverImageUrl}
                    coverImageAlt={activeWebsiteBlog?.coverImageAlt}
                    authorName={activeWebsiteBlog?.authorName}
                    authorRole={activeWebsiteBlog?.authorRole}
                    authorAvatarUrl={activeWebsiteBlog?.authorAvatarUrl}
                    readTimeMinutes={
                      activeWebsiteBlog && !dirty
                        ? activeWebsiteBlog.readTimeMinutes
                        : estimatedMinutes
                    }
                    publishedLabel={activeWebsiteBlog?.publishedLabel}
                    tags={activeWebsiteBlog?.tags}
                    layoutTemplate={activeWebsiteBlog?.layoutTemplate}
                    showToc={activeWebsiteBlog?.showToc}
                    relatedPosts={websiteBlogs.filter(
                      (b) => b.id !== activeWebsiteBlog?.id && b.status === "published",
                    )}
                  />
                </div>
              </div>
            ) : (
              <div className="flex min-h-0 flex-1 flex-col">
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-3.5 py-1.5 text-xs">
                  <span className="font-medium text-slate-600 dark:text-zinc-400">
                    Raw Markdown View (Synced · {wordCount} words)
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        loadMarkdownIntoPad(draftMarkdown);
                        setPadMode("preview");
                      }}
                      className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-violet-500/25 bg-violet-500/[0.08] px-2.5 text-[11px] font-medium text-violet-700 dark:text-violet-300"
                    >
                      <Eye size={12} />
                      Website Preview
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        loadMarkdownIntoPad(draftMarkdown);
                        setPadMode("write");
                      }}
                      className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md bg-slate-900 dark:bg-white px-2.5 text-[11px] font-medium text-white dark:text-zinc-950"
                    >
                      <PenSquare size={12} />
                      Back to Stationery Pad
                    </button>
                  </div>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto px-2.5 py-2.5 sm:px-4 sm:py-3.5">
                  <div
                    className={`mx-auto flex min-h-full flex-col rounded-2xl border px-5 py-5 shadow-[0_6px_24px_rgba(15,23,42,0.055)] sm:px-8 sm:py-6 ${
                      STUDIO_PAPER_TONE_CLASS[paperPrefs.paperTone]
                    }`}
                    style={{
                      maxWidth: paperPrefs.sheetWidth === "wide" ? "1020px" : "780px",
                    }}
                  >
                    <p className="mb-3 border-b border-current/10 pb-2 text-lg font-bold tracking-tight opacity-85">
                      {draftTitle.trim() || "Untitled Blog Draft"}
                    </p>
                    <textarea
                      ref={rawEditorRef}
                      value={draftMarkdown}
                      onChange={(e) => {
                        setDraftMarkdown(e.target.value);
                        setDirty(true);
                      }}
                      placeholder="# Heading&#10;&#10;Edit raw Markdown directly..."
                      className="min-h-[260px] w-full flex-1 resize-none bg-transparent font-mono text-[13px] leading-6 outline-none placeholder:opacity-45"
                    />
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* Right Side Screen: Saved Blogs Reader + Groq AI Chat + Saved Drafts */}
          {!padExpanded && !focusMode && (
            <aside
              aria-label="Saved blogs and Groq AI research chat"
              className="no-print flex min-h-[480px] flex-col rounded-2xl border border-slate-200/85 dark:border-zinc-800 bg-white dark:bg-[#111114] shadow-2xs overflow-hidden lg:h-full lg:min-h-0"
            >
              {/* Side Screen Tabs */}
              <div className="grid grid-cols-4 border-b border-slate-200 dark:border-zinc-800 bg-slate-50/80 dark:bg-[#17171B] p-1 text-xs">
                <button
                  type="button"
                  onClick={() => setSideTab("saved")}
                  className={`flex items-center justify-center gap-1 rounded-lg py-2 font-medium transition-all ${
                    sideTab === "saved"
                      ? "bg-white dark:bg-[#111114] text-slate-900 dark:text-zinc-100 shadow-2xs"
                      : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                  }`}
                >
                  <Bookmark size={12.5} />
                  <span>Saved</span>
                  <span className="rounded-full bg-slate-100 dark:bg-zinc-800 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 dark:text-zinc-300">
                    {savedArticles.length}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setSideTab("chat")}
                  className={`flex items-center justify-center gap-1 rounded-lg py-2 font-medium transition-all ${
                    sideTab === "chat"
                      ? "bg-white dark:bg-[#111114] text-slate-900 dark:text-zinc-100 shadow-2xs"
                      : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                  }`}
                >
                  <MessageSquare size={12.5} />
                  <span>AI Chat</span>
                </button>

                <button
                  type="button"
                  onClick={() => setSideTab("drafts")}
                  className={`flex items-center justify-center gap-1 rounded-lg py-2 font-medium transition-all ${
                    sideTab === "drafts"
                      ? "bg-white dark:bg-[#111114] text-slate-900 dark:text-zinc-100 shadow-2xs"
                      : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                  }`}
                >
                  <FileText size={12.5} />
                  <span>Drafts</span>
                  <span className="rounded-full bg-slate-100 dark:bg-zinc-800 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 dark:text-zinc-300">
                    {drafts.length}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setSideTab("website")}
                  className={`flex items-center justify-center gap-1 rounded-lg py-2 font-medium transition-all ${
                    sideTab === "website"
                      ? "bg-white dark:bg-[#111114] text-slate-900 dark:text-zinc-100 shadow-2xs"
                      : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                  }`}
                >
                  <Globe size={12.5} className="text-violet-600 dark:text-violet-400" />
                  <span>Website</span>
                  <span className="rounded-full bg-violet-50 dark:bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700 dark:text-violet-300">
                    {websiteBlogs.filter((b) => b.status === "published").length}
                  </span>
                </button>
              </div>

              {/* TAB 1: SAVED BLOGS & SIDE-BY-SIDE FULL CONTENT READER */}
              {sideTab === "saved" && (
                <div className="flex min-h-0 flex-1 flex-col">
                  {inspectedArticle ? (
                    /* Full Content Reader for Selected Saved Blog */
                    <div className="flex min-h-0 flex-1 flex-col">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-zinc-800/70 bg-slate-50/50 dark:bg-[#17171B]/80 px-4 py-2.5">
                        <button
                          type="button"
                          onClick={() => setInspectArticleId(null)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                        >
                          <ArrowLeft size={13} />
                          All Saved Blogs ({filteredSideArticles.length})
                        </button>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => toggleAttachArticle(inspectedArticle.id)}
                            className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                              attachedSet.has(inspectedArticle.id)
                                ? "border-emerald-200 dark:border-emerald-500/25 bg-emerald-50 dark:bg-emerald-500/12 text-emerald-800 dark:text-emerald-300"
                                : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-900"
                            }`}
                          >
                            {attachedSet.has(inspectedArticle.id)
                              ? "Linked ✓"
                              : "+ Link Source"}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleCiteArticle(inspectedArticle)}
                            className="rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-900"
                          >
                            Cite Quote
                          </button>
                          <button
                            type="button"
                            onClick={() => handleAskAiAboutArticle(inspectedArticle)}
                            className="inline-flex items-center gap-1 rounded-md bg-slate-900 dark:bg-white px-2.5 py-1 text-[11px] font-medium text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200"
                          >
                            <MessageSquare size={11} />
                            Discuss
                          </button>
                        </div>
                      </div>

                      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 space-y-4">
                        <div>
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="rounded border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] px-2 py-0.5 font-medium text-slate-700 dark:text-zinc-300">
                              {inspectedArticle.domain}
                            </span>
                            <a
                              href={inspectedArticle.canonical_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-slate-500 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                            >
                              Original <ExternalLink size={11} />
                            </a>
                          </div>

                          <h2 className="mt-2.5 text-base font-bold leading-snug text-slate-900 dark:text-zinc-100">
                            {inspectedArticle.title}
                          </h2>
                          <p className="mt-1 text-[11px] text-slate-500 dark:text-zinc-400">
                            {inspectedArticle.author} ·{" "}
                            {new Date(inspectedArticle.published_at).toLocaleDateString("en-IN", {
                              day: "numeric",
                              month: "short",
                              year: "numeric",
                            })}{" "}
                            · {inspectedArticle.reading_time_minutes}m read
                          </p>
                        </div>

                        {inspectedArticle.saved_notes && (
                          <div className="rounded-lg border border-amber-200 dark:border-amber-500/25 bg-amber-50/70 dark:bg-amber-500/12 p-3">
                            <span className="block text-[10px] font-semibold uppercase tracking-wider text-amber-800 dark:text-amber-300">
                              Your Saved Notes
                            </span>
                            <p className="mt-1 text-xs leading-relaxed text-amber-950 dark:text-amber-100 whitespace-pre-wrap">
                              {inspectedArticle.saved_notes}
                            </p>
                          </div>
                        )}

                        {inspectedArticle.summary && (
                          <div className="rounded-lg border border-slate-200/80 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] p-3">
                            <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-zinc-400">
                              Summary
                            </span>
                            <p className="mt-1 text-xs leading-relaxed text-slate-700 dark:text-zinc-300">
                              {inspectedArticle.summary}
                            </p>
                          </div>
                        )}

                        <div className="border-t border-slate-100 dark:border-zinc-800/70 pt-3">
                          {loadingFullArticleId === inspectedArticle.id && (
                            <p className="mb-2 text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                              Fetching complete article content...
                            </p>
                          )}
                          <div className="whitespace-pre-wrap text-[13px] leading-relaxed text-slate-800 dark:text-zinc-200">
                            {inspectedArticle.content_markdown ||
                              inspectedArticle.summary ||
                              "No full body available for this article."}
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : (
                    /* List of Saved / Attached / All Blogs */
                    <div className="flex min-h-0 flex-1 flex-col">
                      <div className="border-b border-slate-100 dark:border-zinc-800/70 p-3 space-y-2.5">
                        <div className="flex items-center gap-1 rounded-md border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] p-0.5 text-[11px]">
                          {[
                            { id: "saved", label: `Saved (${savedArticles.length})` },
                            { id: "attached", label: `Attached (${attachedArticles.length})` },
                            { id: "all", label: `All Feeds (${articles.length})` },
                          ].map((scope) => (
                            <button
                              key={scope.id}
                              type="button"
                              onClick={() => setArticleScope(scope.id as ArticleScope)}
                              className={`flex-1 rounded py-1 font-medium transition-colors ${
                                articleScope === scope.id
                                  ? "bg-white dark:bg-[#111114] text-slate-900 dark:text-zinc-100 shadow-2xs"
                                  : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                              }`}
                            >
                              {scope.label}
                            </button>
                          ))}
                        </div>

                        <div className="relative">
                          <Search
                            size={13}
                            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-zinc-500"
                          />
                          <input
                            type="text"
                            value={articleSearch}
                            onChange={(e) => setArticleSearch(e.target.value)}
                            placeholder="Filter saved blogs by title, keyword, source..."
                            className="h-8 w-full rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] pl-8 pr-3 text-xs text-slate-800 dark:text-zinc-200 placeholder:text-slate-400 dark:placeholder:text-zinc-500 outline-none focus:border-slate-400 dark:focus:border-zinc-600"
                          />
                        </div>
                      </div>

                      <div className="min-h-0 flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-zinc-800/80">
                        {loadingData ? (
                          <div className="p-6 text-center text-xs text-slate-500 dark:text-zinc-400">
                            Loading saved blogs...
                          </div>
                        ) : filteredSideArticles.length === 0 ? (
                          <div className="p-6 text-center space-y-2">
                            <BookOpen size={20} className="mx-auto text-slate-300 dark:text-zinc-600" />
                            <p className="text-xs font-medium text-slate-700 dark:text-zinc-300">
                              {articleScope === "saved"
                                ? "No saved blogs yet"
                                : "No matching articles"}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                              {articleScope === "saved"
                                ? "Bookmark any blog on Blog Intelligence, or switch to All Feeds above to read any crawled article."
                                : "Try a different search filter."}
                            </p>
                            {articleScope === "saved" && articles.length > 0 && (
                              <Button
                                variant="outline"
                                size="xs"
                                onClick={() => setArticleScope("all")}
                              >
                                Browse All Feeds ({articles.length})
                              </Button>
                            )}
                          </div>
                        ) : (
                          filteredSideArticles.map((art) => (
                            <div
                              key={art.id}
                              className="p-3.5 hover:bg-slate-50/70 dark:hover:bg-zinc-900/65 dark:hover:bg-zinc-900/70 transition-colors space-y-1.5"
                            >
                              <div className="flex items-center justify-between gap-2 text-[10px]">
                                <span className="rounded border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] px-1.5 py-0.5 font-medium text-slate-700 dark:text-zinc-300">
                                  {art.domain}
                                </span>
                                <span className="text-slate-400 dark:text-zinc-500">
                                  {new Date(art.published_at).toLocaleDateString("en-IN", {
                                    day: "numeric",
                                    month: "short",
                                  })}
                                </span>
                              </div>

                              <button
                                type="button"
                                onClick={() => setInspectArticleId(art.id)}
                                className="block w-full text-left text-xs font-semibold leading-snug text-slate-900 dark:text-zinc-100 hover:underline"
                              >
                                {art.title}
                              </button>

                              {art.summary && (
                                <p className="line-clamp-2 text-[11px] leading-relaxed text-slate-500 dark:text-zinc-400">
                                  {art.summary}
                                </p>
                              )}

                              <div className="flex flex-wrap items-center gap-2 pt-1">
                                <button
                                  type="button"
                                  onClick={() => setInspectArticleId(art.id)}
                                  className="text-[11px] font-medium text-slate-900 dark:text-zinc-100 hover:underline"
                                >
                                  Read Full Content
                                </button>
                                <span className="text-slate-300 dark:text-zinc-600">·</span>
                                <button
                                  type="button"
                                  onClick={() => toggleAttachArticle(art.id)}
                                  className={`text-[11px] font-medium ${
                                    attachedSet.has(art.id)
                                      ? "text-emerald-700 dark:text-emerald-300"
                                      : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                                  }`}
                                >
                                  {attachedSet.has(art.id) ? "Linked ✓" : "+ Link"}
                                </button>
                                <span className="text-slate-300 dark:text-zinc-600">·</span>
                                <button
                                  type="button"
                                  onClick={() => handleAskAiAboutArticle(art)}
                                  className="text-[11px] font-medium text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                                >
                                  Chat with AI
                                </button>
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 2: GROQ AI RESEARCH & BRAINSTORM CHAT (NEVER OVERWRITES PAD) */}
              {sideTab === "chat" && (
                <div className="flex min-h-0 flex-1 flex-col">
                  {/* Context Banner */}
                  <div className="border-b border-slate-100 dark:border-zinc-800/70 bg-slate-50/70 dark:bg-[#17171B] px-4 py-2.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700 dark:text-zinc-300">
                        <Sparkles size={12} className="text-emerald-600 dark:text-emerald-400" />
                        Groq Research Chat · Won&apos;t overwrite your pad
                      </span>
                      {chatMessages.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setChatMessages([]);
                            setChatError(null);
                          }}
                          className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                        >
                          <RotateCcw size={11} />
                          Clear
                        </button>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <div className="flex flex-wrap items-center gap-3">
                        <label className="flex cursor-pointer items-center gap-1.5 text-slate-600 dark:text-zinc-400">
                          <input
                            type="checkbox"
                            checked={sharePadWithAi}
                            onChange={(e) => setSharePadWithAi(e.target.checked)}
                            className="size-3.5 rounded border-slate-300 dark:border-zinc-700 accent-slate-900"
                          />
                          Share current pad ({wordCount}w) for feedback
                        </label>
                        <label
                          className="flex cursor-pointer items-center gap-1.5 text-slate-700 dark:text-zinc-300 font-medium"
                          title="Include LinkedIn feed, People Tracker leaders, newsletters, and founder voice memory"
                        >
                          <input
                            type="checkbox"
                            checked={includeGlobalKnowledge}
                            onChange={(e) => setIncludeGlobalKnowledge(e.target.checked)}
                            className="size-3.5 rounded border-slate-300 dark:border-zinc-700 accent-slate-900"
                          />
                          Full Super Knowledge
                        </label>
                      </div>
                      <span className="text-slate-500 dark:text-zinc-400">
                        Context:{" "}
                        {attachedArticles.length > 0
                          ? `${attachedArticles.length} linked blog${attachedArticles.length > 1 ? "s" : ""}`
                          : `${Math.min(6, savedArticles.length)} saved blog${savedArticles.length === 1 ? "" : "s"}`}
                      </span>
                    </div>
                  </div>

                  {/* Conversation Feed */}
                  <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 space-y-3">
                    {chatMessages.length === 0 ? (
                      <div className="space-y-3 py-4">
                        <div className="rounded-lg border border-slate-200/80 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] p-3.5 text-xs leading-relaxed text-slate-600 dark:text-zinc-400">
                          Ask questions about your{" "}
                          <strong className="text-slate-800 dark:text-zinc-200">
                            {chatContextArticles.length} saved / linked blogs
                          </strong>
                          , brainstorm technical angles, compare vendor claims, or ask for critique on what you wrote on the Writing Pad. I will discuss ideas with you without writing or overwriting your draft.
                        </div>

                        <div className="space-y-1.5">
                          <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
                            Quick Discussion Starters
                          </span>
                          {[
                            "Summarize the main technical insights across my saved blogs.",
                            "What competitor claims or gaps should I challenge in my post?",
                            "Suggest 3 sharp architectural angles based on these sources.",
                            "Review what I've written so far and suggest where it can be stronger.",
                          ].map((starter) => (
                            <button
                              key={starter}
                              type="button"
                              onClick={() => void sendChatMessage(starter)}
                              className="block w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-3 py-2 text-left text-xs text-slate-700 dark:text-zinc-300 hover:border-slate-400 dark:hover:border-zinc-600 hover:bg-slate-50 dark:hover:bg-zinc-900 transition-colors"
                            >
                              {starter}
                            </button>
                          ))}
                        </div>
                      </div>
                    ) : (
                      chatMessages.map((msg) => (
                        <div
                          key={msg.id}
                          className={`flex flex-col ${
                            msg.role === "user" ? "items-end" : "items-start"
                          }`}
                        >
                          <div
                            className={`max-w-[94%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
                              msg.role === "user"
                                ? "bg-slate-900 dark:bg-white dark:bg-[#27272D] text-white dark:text-zinc-950 dark:text-zinc-100 whitespace-pre-wrap"
                                : "border border-slate-200/90 dark:border-zinc-800 bg-white dark:bg-[#111114] text-slate-800 dark:text-zinc-200 shadow-2xs"
                            }`}
                          >
                            {msg.role === "assistant" ? (
                              <MarkdownMessage content={msg.content} />
                            ) : (
                              msg.content
                            )}
                          </div>

                          {msg.role === "assistant" && (
                            <div className="mt-1 flex items-center gap-2 px-1 text-[10px] text-slate-400 dark:text-zinc-500">
                              <span>Groq{msg.model ? ` · ${msg.model}` : ""}</span>
                              <button
                                type="button"
                                onClick={async () => {
                                  await navigator.clipboard.writeText(msg.content);
                                  setCopiedReplyId(msg.id);
                                  setTimeout(() => setCopiedReplyId(null), 1500);
                                }}
                                className="inline-flex items-center gap-1 hover:text-slate-700 dark:hover:text-zinc-200"
                              >
                                {copiedReplyId === msg.id ? (
                                  <>
                                    <Check size={10} className="text-emerald-600 dark:text-emerald-400" />
                                    Copied
                                  </>
                                ) : (
                                  <>
                                    <Copy size={10} />
                                    Copy reply
                                  </>
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => insertAtCursor(msg.content)}
                                className="inline-flex items-center gap-1 font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
                              >
                                <Plus size={10} />
                                Insert into Pad
                              </button>
                            </div>
                          )}
                        </div>
                      ))
                    )}

                    {chatLoading && (
                      <div className="flex items-start">
                        <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] px-3.5 py-2.5 text-xs text-slate-500 dark:text-zinc-400">
                          Thinking with Groq...
                        </div>
                      </div>
                    )}

                    {chatError && (
                      <div className="rounded-lg border border-red-200 dark:border-rose-500/25 bg-red-50 dark:bg-rose-500/12 px-3 py-2 text-xs text-red-700 dark:text-rose-300">
                        {chatError}
                      </div>
                    )}
                    <div ref={chatEndRef} />
                  </div>

                  {/* Chat Composer */}
                  <div className="border-t border-slate-100 dark:border-zinc-800/70 bg-gradient-to-t from-slate-50/70 dark:from-[#111114] to-white dark:to-[#111114] px-3 pb-3 pt-2">
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void sendChatMessage();
                      }}
                      className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-3 py-2 shadow-2xs transition focus-within:border-slate-400 dark:focus-within:border-zinc-600 focus-within:ring-2 focus-within:ring-slate-900/5 dark:focus-within:ring-white/10"
                    >
                      <textarea
                        value={chatInput}
                        onChange={(e) => setChatInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !e.shiftKey) {
                            e.preventDefault();
                            void sendChatMessage();
                          }
                        }}
                        rows={2}
                        placeholder="Ask Groq about saved blogs, angles, claims, or your draft..."
                        className="min-h-[42px] max-h-28 w-full resize-none border-0 bg-transparent px-0.5 py-0.5 text-xs leading-relaxed text-slate-900 dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500 outline-none"
                      />
                      <div className="mt-1 flex items-center justify-between border-t border-slate-100 dark:border-zinc-800/70 pt-1.5">
                        <span className="text-[10px] text-slate-400 dark:text-zinc-500">
                          Enter to send · Won&apos;t overwrite pad
                        </span>
                        <button
                          type="submit"
                          disabled={!chatInput.trim() || chatLoading}
                          aria-label="Send message"
                          className="inline-flex h-7 items-center gap-1 rounded-xl bg-slate-900 dark:bg-white px-2.5 text-[11px] font-medium text-white dark:text-zinc-950 shadow-2xs transition hover:bg-slate-800 dark:hover:bg-zinc-200 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          {chatLoading ? <LoaderCircle size={12} className="animate-spin" /> : <Send size={12} />}
                          <span>Send</span>
                        </button>
                      </div>
                    </form>
                  </div>
                </div>
              )}

              {/* TAB 3: SAVED MANUAL DRAFTS */}
              {sideTab === "drafts" && (
                <div className="min-h-0 flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-zinc-800/80">
                  {drafts.length === 0 ? (
                    <div className="p-6 text-center space-y-1.5">
                      <FileText size={20} className="mx-auto text-slate-300 dark:text-zinc-600" />
                      <p className="text-xs font-medium text-slate-700 dark:text-zinc-300">
                        No saved blog drafts yet
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                        Write your blog on the pad and click Save Draft above.
                      </p>
                    </div>
                  ) : (
                    drafts.map((d) => (
                      <div
                        key={d.id}
                        className={`p-3.5 transition-colors ${
                          activeDraftId === d.id ? "bg-slate-50 dark:bg-[#17171B]" : "hover:bg-slate-50/70 dark:hover:bg-zinc-900/65 dark:hover:bg-zinc-900/70"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-semibold text-slate-900 dark:text-zinc-100">
                              {d.title}
                            </p>
                            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-zinc-400">
                              v{d.version} · {d.markdown_content.split(/\s+/).filter(Boolean).length} words ·{" "}
                              {new Date(d.updated_at).toLocaleDateString("en-IN", {
                                day: "numeric",
                                month: "short",
                              })}
                            </p>
                          </div>
                          <div className="flex items-center gap-1">
                            <Button
                              variant="outline"
                              size="xs"
                              onClick={() => handleLoadDraft(d)}
                            >
                              Load
                            </Button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteDraft(d.id)}
                              aria-label={`Delete ${d.title}`}
                              className="grid size-6 place-items-center rounded text-slate-400 dark:text-zinc-500 hover:bg-red-50 dark:hover:bg-rose-500/15 hover:text-red-600 dark:hover:text-rose-400"
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}
              {/* TAB 4: WEBSITE PUBLISHED & DRAFT BLOGS */}
              {sideTab === "website" && (
                <div className="flex min-h-0 flex-1 flex-col">
                  <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-slate-100 dark:border-zinc-800/80 bg-slate-50/70 dark:bg-[#17171B] px-3 py-2">
                    <div className="flex flex-wrap items-center gap-1">
                      {(["all", "published", "draft", "archived"] as const).map((st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => setWebsiteStatusFilter(st)}
                          className={`h-6 cursor-pointer rounded-md border px-2 text-[10.5px] font-medium capitalize ${
                            websiteStatusFilter === st
                              ? "border-violet-300 bg-violet-50 text-violet-800 dark:border-violet-500/40 dark:bg-violet-500/15 dark:text-violet-200"
                              : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-slate-600 dark:text-zinc-300"
                          }`}
                        >
                          {st}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => void refreshWebsiteBlogs()}
                      className="text-[11px] font-medium text-violet-600 dark:text-violet-400 hover:underline"
                    >
                      Refresh
                    </button>
                  </div>

                  <div className="min-h-0 flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-zinc-800/80">
                    {(() => {
                      const visibleBlogs = websiteBlogs.filter(
                        (b) => websiteStatusFilter === "all" || b.status === websiteStatusFilter,
                      );
                      if (visibleBlogs.length === 0) {
                        return (
                          <div className="p-6 text-center space-y-1.5">
                            <Globe size={20} className="mx-auto text-slate-300 dark:text-zinc-600" />
                            <p className="text-xs font-medium text-slate-700 dark:text-zinc-300">
                              No website blogs in this filter
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                              Write on the pad and click Publish to Website above.
                            </p>
                          </div>
                        );
                      }
                      return visibleBlogs.map((blog, idx) => {
                        const busy = websiteBusyId === blog.id;
                        const isLoadedInPad = activeWebsiteBlogId === blog.id;
                        return (
                          <div
                            key={blog.id}
                            className={`p-3.5 space-y-2 transition-colors ${
                              isLoadedInPad
                                ? "bg-violet-50/70 dark:bg-violet-500/10 border-l-2 border-l-violet-500"
                                : "hover:bg-slate-50/70 dark:hover:bg-zinc-900/65"
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2.5">
                              {(() => {
                                const cardImg =
                                  blog.coverImageUrl ||
                                  extractFirstMarkdownImageUrl(blog.contentMarkdown);
                                const thumbSrc = cardImg
                                  ? resolveWebsitePreviewUrl(cardImg)
                                  : getDefaultWebsiteBlogCover(blog.slug || blog.id, idx);
                                return (
                                  <img
                                    src={thumbSrc}
                                    alt={blog.coverImageAlt || blog.title}
                                    className="mt-0.5 h-12 w-16 shrink-0 rounded-md border border-slate-200 dark:border-zinc-700 object-cover"
                                  />
                                );
                              })()}
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span
                                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                                      blog.status === "published"
                                        ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                                        : "bg-slate-100 text-slate-600 dark:bg-zinc-800 dark:text-zinc-300"
                                    }`}
                                  >
                                    {blog.status}
                                  </span>
                                  {isLoadedInPad && (
                                    <span className="rounded-full bg-violet-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                                      Loaded in Pad
                                    </span>
                                  )}
                                  <span className="truncate text-[10.5px] text-slate-500 dark:text-zinc-400">
                                    {blog.category}
                                  </span>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleLoadWebsiteBlogIntoPad(blog)}
                                  className="mt-1 block w-full cursor-pointer text-left text-xs font-semibold text-slate-900 dark:text-zinc-100 hover:text-violet-600 dark:hover:text-violet-400 line-clamp-2"
                                >
                                  {blog.title}
                                </button>
                                <p className="mt-0.5 line-clamp-2 text-[11px] text-slate-500 dark:text-zinc-400">
                                  {blog.excerpt || blog.contentMarkdown.slice(0, 120)}
                                </p>
                                <p className="mt-0.5 truncate font-mono text-[10px] text-slate-400">
                                  {blog.authorName} · /resources/blog/{blog.slug}
                                </p>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              <Button
                                variant={isLoadedInPad ? "default" : "outline"}
                                size="xs"
                                onClick={() => handleLoadWebsiteBlogIntoPad(blog)}
                              >
                                {isLoadedInPad ? "Reload Pad" : "Load in Pad"}
                              </Button>
                              <Button
                                variant="outline"
                                size="xs"
                                onClick={() => {
                                  setEditingWebsiteBlog(blog);
                                  setPublishDrawerOpen(true);
                                }}
                              >
                                Edit All Details
                              </Button>
                              <Button
                                variant="outline"
                                size="xs"
                                disabled={busy}
                                onClick={() => void handleToggleWebsiteBlogStatus(blog)}
                              >
                                {busy ? "..." : blog.status === "published" ? "Unpublish" : "Publish"}
                              </Button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleDeleteWebsiteBlog(blog)}
                                aria-label={`Remove ${blog.title} from website`}
                                title="Remove permanently from website"
                                className="inline-flex h-6 items-center gap-1 rounded border border-rose-200 dark:border-rose-500/30 px-2 text-[10.5px] font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/15 disabled:opacity-50"
                              >
                                <Trash2 size={11} />
                                Remove
                              </button>
                            </div>
                          </div>
                        );
                      });
                    })()}
                  </div>
                </div>
              )}
            </aside>
          )}
        </div>
      </div>

      <BlogPublishDrawer
        open={publishDrawerOpen}
        onClose={() => {
          setPublishDrawerOpen(false);
          setEditingWebsiteBlog(null);
        }}
        draftId={activeDraftId}
        title={draftTitle}
        markdown={draftMarkdown}
        websiteBlog={editingWebsiteBlog}
        onEnsureDraftSaved={handleSaveDraft}
        onOpenInPad={handleLoadWebsiteBlogIntoPad}
        onPublished={(blog) => {
          void refreshWebsiteBlogs();
          if (!editingWebsiteBlog || activeWebsiteBlogId === blog.id || !activeWebsiteBlogId) {
            setActiveWebsiteBlogId(blog.id);
            if (blog.title && blog.title !== draftTitle) {
              setDraftTitle(blog.title);
            }
            if (blog.contentMarkdown !== draftMarkdown) {
              loadMarkdownIntoPad(blog.contentMarkdown);
            }
            setDirty(false);
          }
          setSaveNotice({
            type: "ok",
            text:
              blog.status === "published"
                ? `Published "${blog.title}" to website!`
                : `Saved website draft "${blog.title}".`,
          });
        }}
        onDeleted={(deletedId) => {
          setWebsiteBlogs((prev) => prev.filter((item) => item.id !== deletedId));
          if (activeWebsiteBlogId === deletedId) {
            setActiveWebsiteBlogId(null);
          }
          setSaveNotice({
            type: "ok",
            text: "Removed blog from website.",
          });
        }}
      />
    </div>
  );
}

export default function CreateBlogPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-slate-50 dark:bg-[#17171B] px-4 py-8 sm:px-6 text-xs text-slate-500 dark:text-zinc-400">
          Loading Blog Writing Pad...
        </div>
      }
    >
      <CreateBlogWorkspaceContent />
    </Suspense>
  );
}
