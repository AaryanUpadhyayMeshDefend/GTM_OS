"use client";

import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import Link from "next/link";
import { CreatePublishBackLink } from "@/components/create-publish-back-link";
import { useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  Bold,
  BookOpen,
  Bookmark,
  Check,
  Copy,
  ExternalLink,
  Eye,
  FileText,
  Heading2,
  Heading3,
  Link2,
  List,
  LoaderCircle,
  Maximize2,
  MessageSquare,
  Minimize2,
  PenSquare,
  Plus,
  Quote,
  Redo2,
  RotateCcw,
  Save,
  Search,
  Send,
  Sparkles,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { MarkdownMessage } from "@/components/markdown-message";
import type { BlogArticle } from "@/lib/blog-types";
import { useTextHistory } from "@/lib/text-history";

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

type SideTab = "saved" | "chat" | "drafts";
type ArticleScope = "saved" | "attached" | "all";

function renderInlineMarkdown(text: string): ReactNode[] {
  const parts = text.split(/(\[[^\]]+\]\([^)]+\)|\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
    if (linkMatch) {
      const href = /^https?:\/\//i.test(linkMatch[2]) ? linkMatch[2] : "#";
      return (
        <a
          key={idx}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="text-blue-700 underline underline-offset-2 hover:text-blue-900"
        >
          {linkMatch[1]}
        </a>
      );
    }
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-slate-900">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={idx}
          className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[12px] text-slate-800"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

function SimpleMarkdownPreview({ title, markdown }: { title: string; markdown: string }) {
  const lines = markdown.split("\n");
  return (
    <article className="mx-auto max-w-3xl space-y-4 px-2 py-2 text-[15px] leading-7 text-slate-800">
      {title.trim() ? (
        <h1 className="border-b border-slate-200 pb-3 text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
          {title}
        </h1>
      ) : (
        <p className="italic text-slate-400">Untitled blog post</p>
      )}

      {!markdown.trim() ? (
        <p className="text-sm italic text-slate-400">
          Your Markdown draft preview will appear here as you write on the pad.
        </p>
      ) : (
        <div className="space-y-3">
          {lines.map((line, i) => {
            const trimmed = line.trim();
            if (!trimmed) return <div key={i} className="h-2" />;
            if (trimmed.startsWith("### ")) {
              return (
                <h3 key={i} className="pt-2 text-lg font-semibold text-slate-900">
                  {renderInlineMarkdown(trimmed.slice(4))}
                </h3>
              );
            }
            if (trimmed.startsWith("## ")) {
              return (
                <h2 key={i} className="pt-3 text-xl font-bold text-slate-900">
                  {renderInlineMarkdown(trimmed.slice(3))}
                </h2>
              );
            }
            if (trimmed.startsWith("# ")) {
              return (
                <h1 key={i} className="pt-3 text-2xl font-bold text-slate-900">
                  {renderInlineMarkdown(trimmed.slice(2))}
                </h1>
              );
            }
            if (trimmed.startsWith("> ")) {
              return (
                <blockquote
                  key={i}
                  className="border-l-2 border-slate-300 bg-slate-50 py-1.5 pl-3.5 pr-2 text-sm italic text-slate-700"
                >
                  {renderInlineMarkdown(trimmed.slice(2))}
                </blockquote>
              );
            }
            if (/^[-*]\s+/.test(trimmed)) {
              return (
                <div key={i} className="flex items-start gap-2 pl-2">
                  <span className="mt-2.5 size-1.5 shrink-0 rounded-full bg-slate-500" />
                  <p className="flex-1">{renderInlineMarkdown(trimmed.replace(/^[-*]\s+/, ""))}</p>
                </div>
              );
            }
            return <p key={i}>{renderInlineMarkdown(line)}</p>;
          })}
        </div>
      )}
    </article>
  );
}

function CreateBlogWorkspaceContent() {
  const searchParams = useSearchParams();
  const refParam = searchParams.get("ref") || "";
  const urlDraftId = searchParams.get("draft") || "";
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
  const [loadingData, setLoadingData] = useState(true);

  // Manual Writing Pad State (100% Human Authored)
  const [activeDraftId, setActiveDraftId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const {
    text: draftMarkdown,
    canUndo,
    canRedo,
    commitTyping: commitBlogTyping,
    commitAction: commitBlogAction,
    undo: undoBlogText,
    redo: redoBlogText,
    reset: resetBlogHistory,
  } = useTextHistory("");
  const [attachedArticleIds, setAttachedArticleIds] = useState<string[]>(urlRefIds);
  const [padMode, setPadMode] = useState<"write" | "preview">("write");
  const [padExpanded, setPadExpanded] = useState(false);
  const [dirty, setDirty] = useState(false);

  const [savingDraft, setSavingDraft] = useState(false);
  const [saveNotice, setSaveNotice] = useState<{ type: "ok" | "error"; text: string } | null>(null);
  const [copiedPad, setCopiedPad] = useState(false);

  // Side Panel State (Saved Blogs Reader + Groq AI Chat + Saved Drafts)
  const [sideTab, setSideTab] = useState<SideTab>("saved");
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

  const editorRef = useRef<HTMLTextAreaElement | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  // Sync URL ?ref= once if initial list was empty
  useEffect(() => {
    if (urlRefIds.length > 0) {
      setAttachedArticleIds((prev) => (prev.length === 0 ? urlRefIds : prev));
      setInspectArticleId((prev) => prev || urlRefIds[0]);
      setArticleScope((prev) => (prev === "saved" ? "attached" : prev));
    }
  }, [urlRefIds]);

  const loadWorkspaceData = useCallback(async () => {
    setLoadingData(true);
    try {
      const [articlesRes, draftsRes] = await Promise.all([
        apiJson<{ articles: BlogArticle[] }>("/api/blog-intelligence/articles"),
        apiJson<{ drafts: ManualBlogDraft[] }>("/api/blog-intelligence/drafts"),
      ]);
      const loadedArticles = articlesRes.articles || [];
      const loadedDrafts = draftsRes.drafts || [];
      setArticles(loadedArticles);
      setDrafts(loadedDrafts);

      if (urlDraftId) {
        const requestedDraft = loadedDrafts.find((d) => d.id === urlDraftId);
        if (requestedDraft) {
          setActiveDraftId(requestedDraft.id);
          setDraftTitle(requestedDraft.title);
          resetBlogHistory(requestedDraft.markdown_content);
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
    const words = draftMarkdown.trim().split(/\s+/).filter(Boolean);
    return words.length;
  }, [draftMarkdown]);

  const estimatedMinutes = Math.max(1, Math.round(wordCount / 220));

  const toggleAttachArticle = (articleId: string) => {
    setAttachedArticleIds((prev) =>
      prev.includes(articleId)
        ? prev.filter((id) => id !== articleId)
        : [...prev, articleId],
    );
    setDirty(true);
  };

  const handleUndoPad = () => {
    if (undoBlogText() === null) return;
    setPadMode("write");
    setDirty(true);
    requestAnimationFrame(() => editorRef.current?.focus());
  };

  const handleRedoPad = () => {
    if (redoBlogText() === null) return;
    setPadMode("write");
    setDirty(true);
    requestAnimationFrame(() => editorRef.current?.focus());
  };

  const insertAtCursor = (snippet: string) => {
    const textarea = editorRef.current;
    if (!textarea || padMode !== "write") {
      commitBlogAction(draftMarkdown ? `${draftMarkdown}\n\n${snippet}` : snippet);
      setDirty(true);
      setPadMode("write");
      return;
    }
    const start = textarea.selectionStart ?? draftMarkdown.length;
    const end = textarea.selectionEnd ?? draftMarkdown.length;
    const before = draftMarkdown.slice(0, start);
    const after = draftMarkdown.slice(end);
    const needsLeadingNewline =
      before.length > 0 && !before.endsWith("\n") && snippet.startsWith("\n") === false;
    const prefix =
      snippet.startsWith("##") || snippet.startsWith(">") || snippet.startsWith("- ")
        ? needsLeadingNewline
          ? "\n\n"
          : ""
        : "";
    const next = `${before}${prefix}${snippet}${after}`;
    commitBlogAction(next);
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

  const handleSaveDraft = async () => {
    if (!draftTitle.trim() && !draftMarkdown.trim()) {
      setSaveNotice({ type: "error", text: "Enter a headline or body text before saving." });
      return;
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
      }
    } catch (err) {
      setSaveNotice({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to save draft.",
      });
    } finally {
      setSavingDraft(false);
    }
  };

  const handleLoadDraft = (draft: ManualBlogDraft) => {
    setActiveDraftId(draft.id);
    setDraftTitle(draft.title);
    resetBlogHistory(draft.markdown_content);
    setAttachedArticleIds(draft.reference_article_ids || []);
    setDirty(false);
    setSaveNotice({ type: "ok", text: `Loaded "${draft.title}" into pad.` });
  };

  const handleNewBlankDraft = () => {
    setActiveDraftId(null);
    setDraftTitle("");
    resetBlogHistory("");
    setDirty(false);
    setSaveNotice(null);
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
    <div className="min-h-screen bg-[#F9FAFB] px-4 py-4 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-[1600px] space-y-4">
        {/* Top Studio Bar */}
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 pb-3.5">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <CreatePublishBackLink />
              <span className="text-slate-300">/</span>
              <Link
                href="/blog-intelligence/draft"
                className="inline-flex items-center gap-1 font-medium text-slate-600 hover:text-slate-900 transition-colors"
              >
                <ArrowLeft size={13} />
                Draft Studio
              </Link>
              <span className="text-slate-300">/</span>
              <Link
                href="/blog-intelligence"
                className="hover:text-slate-900 transition-colors"
              >
                Blog Intelligence
              </Link>
              <span className="text-slate-300">/</span>
              <span className="font-medium text-slate-800">Blog Writing Pad</span>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-[22px] font-semibold tracking-tight text-slate-900">
                Blog Writing Pad
              </h1>
              <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[11px] font-medium text-slate-700">
                <PenSquare size={11} className="text-slate-500" />
                Manual Authoring · Research Side Screen
              </span>
              {dirty && (
                <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                  Unsaved changes
                </span>
              )}
              {saveNotice && (
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                    saveNotice.type === "error"
                      ? "border-red-200 bg-red-50 text-red-700"
                      : "border-emerald-200 bg-emerald-50 text-emerald-700"
                  }`}
                >
                  {saveNotice.text}
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPadExpanded((v) => !v)}
              className="hidden lg:inline-flex h-8 gap-1.5 border-slate-200 bg-white text-xs text-slate-700 hover:bg-slate-50"
            >
              {padExpanded ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
              {padExpanded ? "Show Side Screen" : "Full-Width Pad"}
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={handleNewBlankDraft}
              className="h-8 gap-1.5 border-slate-200 bg-white text-xs text-slate-700 hover:bg-slate-50"
            >
              <Plus size={13} />
              New Blank Draft
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={() => void handleCopyMarkdown()}
              className="h-8 gap-1.5 border-slate-200 bg-white text-xs text-slate-700 hover:bg-slate-50"
            >
              {copiedPad ? <Check size={13} className="text-emerald-600" /> : <Copy size={13} />}
              {copiedPad ? "Copied" : "Copy Markdown"}
            </Button>

            <Button
              size="sm"
              onClick={() => void handleSaveDraft()}
              disabled={savingDraft}
              className="h-8 gap-1.5 bg-slate-900 px-3.5 text-xs font-medium text-white hover:bg-slate-800"
            >
              <Save size={13} />
              {savingDraft
                ? "Saving..."
                : activeDraftId
                  ? "Update Draft"
                  : "Save Draft"}
            </Button>
          </div>
        </header>

        {/* Main Split Workspace: Big Writing Pad + Side Screen */}
        <div
          className={`grid gap-4 items-start ${
            padExpanded
              ? "grid-cols-1"
              : "grid-cols-1 lg:grid-cols-[minmax(0,7fr)_minmax(410px,5fr)]"
          }`}
        >
          {/* Left: Big-Screen Distraction-Free Writing Pad */}
          <section
            aria-label="Manual blog writing pad"
            className="flex flex-col rounded-xl border border-slate-200 bg-white shadow-2xs overflow-hidden"
          >
            {/* Title Area */}
            <div className="border-b border-slate-100 px-6 pt-5 pb-3.5">
              <input
                type="text"
                value={draftTitle}
                onChange={(e) => {
                  setDraftTitle(e.target.value);
                  setDirty(true);
                }}
                placeholder="Write your blog headline..."
                className="w-full bg-transparent text-xl font-bold tracking-tight text-slate-900 placeholder:text-slate-300 outline-none sm:text-2xl"
              />
            </div>

            {/* Markdown Formatting & Mode Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/70 px-4 py-2">
              <div className="flex flex-wrap items-center gap-1">
                <div className="mr-2 inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setPadMode("write")}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition-colors ${
                      padMode === "write"
                        ? "bg-[#EEF2FF] text-[#4F46E5]"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    <PenSquare size={12} />
                    Write
                  </button>
                  <button
                    type="button"
                    onClick={() => setPadMode("preview")}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition-colors ${
                      padMode === "preview"
                        ? "bg-[#EEF2FF] text-[#4F46E5]"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    <Eye size={12} />
                    Preview
                  </button>
                </div>

                {padMode === "write" && (
                  <>
                    <button
                      type="button"
                      title="Undo (Ctrl+Z)"
                      aria-label="Undo edit"
                      disabled={!canUndo}
                      onClick={handleUndoPad}
                      className="grid size-7 place-items-center rounded text-slate-600 hover:bg-slate-200/70 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-35"
                    >
                      <Undo2 size={14} />
                    </button>
                    <button
                      type="button"
                      title="Redo (Ctrl+Y / Ctrl+Shift+Z)"
                      aria-label="Redo edit"
                      disabled={!canRedo}
                      onClick={handleRedoPad}
                      className="grid size-7 place-items-center rounded text-slate-600 hover:bg-slate-200/70 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-35"
                    >
                      <Redo2 size={14} />
                    </button>
                    <span className="mx-1 h-4 w-px bg-slate-200" aria-hidden="true" />
                    <button
                      type="button"
                      title="Insert H2 Heading"
                      onClick={() => insertAtCursor("## Section Heading\n")}
                      className="grid size-7 place-items-center rounded text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
                    >
                      <Heading2 size={14} />
                    </button>
                    <button
                      type="button"
                      title="Insert H3 Subheading"
                      onClick={() => insertAtCursor("### Subsection\n")}
                      className="grid size-7 place-items-center rounded text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
                    >
                      <Heading3 size={14} />
                    </button>
                    <button
                      type="button"
                      title="Insert Bold Text"
                      onClick={() => insertAtCursor("**key phrase**")}
                      className="grid size-7 place-items-center rounded text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
                    >
                      <Bold size={13} />
                    </button>
                    <button
                      type="button"
                      title="Insert Bullet Point"
                      onClick={() => insertAtCursor("- Bullet point")}
                      className="grid size-7 place-items-center rounded text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
                    >
                      <List size={14} />
                    </button>
                    <button
                      type="button"
                      title="Insert Blockquote"
                      onClick={() => insertAtCursor("> Quoted insight")}
                      className="grid size-7 place-items-center rounded text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
                    >
                      <Quote size={13} />
                    </button>
                    <button
                      type="button"
                      title="Insert Link"
                      onClick={() => insertAtCursor("[source title](https://example.com)")}
                      className="grid size-7 place-items-center rounded text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
                    >
                      <Link2 size={14} />
                    </button>
                  </>
                )}
              </div>

              <div className="flex items-center gap-3 text-[11px] font-medium text-slate-500">
                <span>{wordCount} words</span>
                <span className="text-slate-300">·</span>
                <span>~{estimatedMinutes} min read</span>
                <span className="text-slate-300">·</span>
                <span>{attachedArticles.length} attached sources</span>
              </div>
            </div>

            {/* Editor or Preview Canvas */}
            {padMode === "write" ? (
              <textarea
                ref={editorRef}
                value={draftMarkdown}
                onChange={(e) => {
                  commitBlogTyping(e.target.value);
                  setDirty(true);
                }}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && !e.altKey) {
                    const key = e.key.toLowerCase();
                    if (key === "z" && !e.shiftKey) {
                      e.preventDefault();
                      handleUndoPad();
                    } else if ((key === "z" && e.shiftKey) || (key === "y" && !e.shiftKey)) {
                      e.preventDefault();
                      handleRedoPad();
                    }
                  }
                }}
                placeholder="Start writing your technical blog post here in Markdown... Read full saved competitor blogs or brainstorm with Groq AI in the side screen on the right."
                className="min-h-[calc(100vh-19rem)] w-full flex-1 resize-none bg-white px-6 py-5 text-[15px] leading-7 text-slate-800 placeholder:text-slate-400 outline-none"
              />
            ) : (
              <div className="min-h-[calc(100vh-19rem)] w-full flex-1 overflow-y-auto bg-white px-6 py-5">
                <SimpleMarkdownPreview title={draftTitle} markdown={draftMarkdown} />
              </div>
            )}

            {/* Attached Reference Chips Footer */}
            {attachedArticles.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 bg-slate-50/70 px-5 py-2.5">
                <span className="text-[11px] font-medium text-slate-500 mr-1">
                  Linked Sources:
                </span>
                {attachedArticles.map((art) => (
                  <span
                    key={art.id}
                    className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[11px] text-slate-700"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setInspectArticleId(art.id);
                        setSideTab("saved");
                        if (padExpanded) setPadExpanded(false);
                      }}
                      className="max-w-[190px] truncate hover:text-slate-950 hover:underline"
                      title={art.title}
                    >
                      {art.domain}: {art.title}
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleAttachArticle(art.id)}
                      aria-label={`Detach ${art.title}`}
                      className="text-slate-400 hover:text-slate-800"
                    >
                      <X size={11} />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </section>

          {/* Right Side Screen: Saved Blogs Reader + Groq AI Chat + Saved Drafts */}
          {!padExpanded && (
            <aside
              aria-label="Saved blogs and Groq AI research chat"
              className="flex flex-col rounded-xl border border-slate-200 bg-white shadow-2xs overflow-hidden lg:sticky lg:top-4 lg:h-[calc(100vh-6.75rem)]"
            >
              {/* Side Screen Tabs */}
              <div className="grid grid-cols-3 border-b border-slate-200 bg-slate-50/80 p-1 text-xs">
                <button
                  type="button"
                  onClick={() => setSideTab("saved")}
                  className={`flex items-center justify-center gap-1.5 rounded-lg py-2 font-medium transition-all ${
                    sideTab === "saved"
                      ? "bg-white text-slate-900 shadow-2xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <Bookmark size={13} />
                  <span>Saved Blogs</span>
                  <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                    {savedArticles.length}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setSideTab("chat")}
                  className={`flex items-center justify-center gap-1.5 rounded-lg py-2 font-medium transition-all ${
                    sideTab === "chat"
                      ? "bg-white text-slate-900 shadow-2xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <MessageSquare size={13} />
                  <span>AI Chat</span>
                  <span className="rounded-full bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                    Groq
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setSideTab("drafts")}
                  className={`flex items-center justify-center gap-1.5 rounded-lg py-2 font-medium transition-all ${
                    sideTab === "drafts"
                      ? "bg-white text-slate-900 shadow-2xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <FileText size={13} />
                  <span>My Drafts</span>
                  <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                    {drafts.length}
                  </span>
                </button>
              </div>

              {/* TAB 1: SAVED BLOGS & SIDE-BY-SIDE FULL CONTENT READER */}
              {sideTab === "saved" && (
                <div className="flex min-h-0 flex-1 flex-col">
                  {inspectedArticle ? (
                    /* Full Content Reader for Selected Saved Blog */
                    <div className="flex min-h-0 flex-1 flex-col">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/50 px-4 py-2.5">
                        <button
                          type="button"
                          onClick={() => setInspectArticleId(null)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900"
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
                                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                            }`}
                          >
                            {attachedSet.has(inspectedArticle.id)
                              ? "Linked ✓"
                              : "+ Link Source"}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleCiteArticle(inspectedArticle)}
                            className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                          >
                            Cite Quote
                          </button>
                          <button
                            type="button"
                            onClick={() => handleAskAiAboutArticle(inspectedArticle)}
                            className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-slate-800"
                          >
                            <MessageSquare size={11} />
                            Discuss
                          </button>
                        </div>
                      </div>

                      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 space-y-4">
                        <div>
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-medium text-slate-700">
                              {inspectedArticle.domain}
                            </span>
                            <a
                              href={inspectedArticle.canonical_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-900"
                            >
                              Original <ExternalLink size={11} />
                            </a>
                          </div>

                          <h2 className="mt-2.5 text-base font-bold leading-snug text-slate-900">
                            {inspectedArticle.title}
                          </h2>
                          <p className="mt-1 text-[11px] text-slate-500">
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
                          <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3">
                            <span className="block text-[10px] font-semibold uppercase tracking-wider text-amber-800">
                              Your Saved Notes
                            </span>
                            <p className="mt-1 text-xs leading-relaxed text-amber-950 whitespace-pre-wrap">
                              {inspectedArticle.saved_notes}
                            </p>
                          </div>
                        )}

                        {inspectedArticle.summary && (
                          <div className="rounded-lg border border-slate-200/80 bg-slate-50 p-3">
                            <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                              Summary
                            </span>
                            <p className="mt-1 text-xs leading-relaxed text-slate-700">
                              {inspectedArticle.summary}
                            </p>
                          </div>
                        )}

                        <div className="border-t border-slate-100 pt-3">
                          {loadingFullArticleId === inspectedArticle.id && (
                            <p className="mb-2 text-[11px] font-medium text-slate-500">
                              Fetching complete article content...
                            </p>
                          )}
                          <div className="whitespace-pre-wrap text-[13px] leading-relaxed text-slate-800">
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
                      <div className="border-b border-slate-100 p-3 space-y-2.5">
                        <div className="flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 p-0.5 text-[11px]">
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
                                  ? "bg-white text-slate-900 shadow-2xs"
                                  : "text-slate-600 hover:text-slate-900"
                              }`}
                            >
                              {scope.label}
                            </button>
                          ))}
                        </div>

                        <div className="relative">
                          <Search
                            size={13}
                            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400"
                          />
                          <input
                            type="text"
                            value={articleSearch}
                            onChange={(e) => setArticleSearch(e.target.value)}
                            placeholder="Filter saved blogs by title, keyword, source..."
                            className="h-8 w-full rounded-md border border-slate-200 bg-white pl-8 pr-3 text-xs text-slate-800 placeholder:text-slate-400 outline-none focus:border-slate-400"
                          />
                        </div>
                      </div>

                      <div className="min-h-0 flex-1 overflow-y-auto divide-y divide-slate-100">
                        {loadingData ? (
                          <div className="p-6 text-center text-xs text-slate-500">
                            Loading saved blogs...
                          </div>
                        ) : filteredSideArticles.length === 0 ? (
                          <div className="p-6 text-center space-y-2">
                            <BookOpen size={20} className="mx-auto text-slate-300" />
                            <p className="text-xs font-medium text-slate-700">
                              {articleScope === "saved"
                                ? "No saved blogs yet"
                                : "No matching articles"}
                            </p>
                            <p className="text-[11px] text-slate-500">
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
                              className="p-3.5 hover:bg-slate-50/70 transition-colors space-y-1.5"
                            >
                              <div className="flex items-center justify-between gap-2 text-[10px]">
                                <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-medium text-slate-700">
                                  {art.domain}
                                </span>
                                <span className="text-slate-400">
                                  {new Date(art.published_at).toLocaleDateString("en-IN", {
                                    day: "numeric",
                                    month: "short",
                                  })}
                                </span>
                              </div>

                              <button
                                type="button"
                                onClick={() => setInspectArticleId(art.id)}
                                className="block w-full text-left text-xs font-semibold leading-snug text-slate-900 hover:underline"
                              >
                                {art.title}
                              </button>

                              {art.summary && (
                                <p className="line-clamp-2 text-[11px] leading-relaxed text-slate-500">
                                  {art.summary}
                                </p>
                              )}

                              <div className="flex flex-wrap items-center gap-2 pt-1">
                                <button
                                  type="button"
                                  onClick={() => setInspectArticleId(art.id)}
                                  className="text-[11px] font-medium text-slate-900 hover:underline"
                                >
                                  Read Full Content
                                </button>
                                <span className="text-slate-300">·</span>
                                <button
                                  type="button"
                                  onClick={() => toggleAttachArticle(art.id)}
                                  className={`text-[11px] font-medium ${
                                    attachedSet.has(art.id)
                                      ? "text-emerald-700"
                                      : "text-slate-600 hover:text-slate-900"
                                  }`}
                                >
                                  {attachedSet.has(art.id) ? "Linked ✓" : "+ Link"}
                                </button>
                                <span className="text-slate-300">·</span>
                                <button
                                  type="button"
                                  onClick={() => handleAskAiAboutArticle(art)}
                                  className="text-[11px] font-medium text-slate-600 hover:text-slate-900"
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
                  <div className="border-b border-slate-100 bg-slate-50/70 px-4 py-2.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700">
                        <Sparkles size={12} className="text-emerald-600" />
                        Groq Research Chat · Won&apos;t overwrite your pad
                      </span>
                      {chatMessages.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setChatMessages([]);
                            setChatError(null);
                          }}
                          className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-900"
                        >
                          <RotateCcw size={11} />
                          Clear
                        </button>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <div className="flex flex-wrap items-center gap-3">
                        <label className="flex cursor-pointer items-center gap-1.5 text-slate-600">
                          <input
                            type="checkbox"
                            checked={sharePadWithAi}
                            onChange={(e) => setSharePadWithAi(e.target.checked)}
                            className="size-3.5 rounded border-slate-300 accent-slate-900"
                          />
                          Share current pad ({wordCount}w) for feedback
                        </label>
                        <label
                          className="flex cursor-pointer items-center gap-1.5 text-slate-700 font-medium"
                          title="Include LinkedIn feed, People Tracker leaders, newsletters, and founder voice memory"
                        >
                          <input
                            type="checkbox"
                            checked={includeGlobalKnowledge}
                            onChange={(e) => setIncludeGlobalKnowledge(e.target.checked)}
                            className="size-3.5 rounded border-slate-300 accent-slate-900"
                          />
                          Full Super Knowledge
                        </label>
                      </div>
                      <span className="text-slate-500">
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
                        <div className="rounded-lg border border-slate-200/80 bg-slate-50 p-3.5 text-xs leading-relaxed text-slate-600">
                          Ask questions about your{" "}
                          <strong className="text-slate-800">
                            {chatContextArticles.length} saved / linked blogs
                          </strong>
                          , brainstorm technical angles, compare vendor claims, or ask for critique on what you wrote on the Writing Pad. I will discuss ideas with you without writing or overwriting your draft.
                        </div>

                        <div className="space-y-1.5">
                          <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400">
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
                              className="block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-left text-xs text-slate-700 hover:border-slate-400 hover:bg-slate-50 transition-colors"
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
                                ? "bg-slate-900 text-white whitespace-pre-wrap"
                                : "border border-slate-200/90 bg-white text-slate-800 shadow-2xs"
                            }`}
                          >
                            {msg.role === "assistant" ? (
                              <MarkdownMessage content={msg.content} />
                            ) : (
                              msg.content
                            )}
                          </div>

                          {msg.role === "assistant" && (
                            <div className="mt-1 flex items-center gap-2 px-1 text-[10px] text-slate-400">
                              <span>Groq{msg.model ? ` · ${msg.model}` : ""}</span>
                              <button
                                type="button"
                                onClick={async () => {
                                  await navigator.clipboard.writeText(msg.content);
                                  setCopiedReplyId(msg.id);
                                  setTimeout(() => setCopiedReplyId(null), 1500);
                                }}
                                className="inline-flex items-center gap-1 hover:text-slate-700"
                              >
                                {copiedReplyId === msg.id ? (
                                  <>
                                    <Check size={10} className="text-emerald-600" />
                                    Copied
                                  </>
                                ) : (
                                  <>
                                    <Copy size={10} />
                                    Copy reply
                                  </>
                                )}
                              </button>
                            </div>
                          )}
                        </div>
                      ))
                    )}

                    {chatLoading && (
                      <div className="flex items-start">
                        <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-500">
                          Thinking with Groq...
                        </div>
                      </div>
                    )}

                    {chatError && (
                      <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                        {chatError}
                      </div>
                    )}
                    <div ref={chatEndRef} />
                  </div>

                  {/* Chat Composer */}
                  <div className="border-t border-slate-100 bg-gradient-to-t from-slate-50/70 to-white px-3 pb-3 pt-2">
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void sendChatMessage();
                      }}
                      className="rounded-2xl border border-slate-200 bg-white px-3 py-2 shadow-2xs transition focus-within:border-slate-400 focus-within:ring-2 focus-within:ring-slate-900/5"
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
                        className="min-h-[42px] max-h-28 w-full resize-none border-0 bg-transparent px-0.5 py-0.5 text-xs leading-relaxed text-slate-900 placeholder:text-slate-400 outline-none"
                      />
                      <div className="mt-1 flex items-center justify-between border-t border-slate-100 pt-1.5">
                        <span className="text-[10px] text-slate-400">
                          Enter to send · Won&apos;t overwrite pad
                        </span>
                        <button
                          type="submit"
                          disabled={!chatInput.trim() || chatLoading}
                          aria-label="Send message"
                          className="inline-flex h-7 items-center gap-1 rounded-xl bg-slate-900 px-2.5 text-[11px] font-medium text-white shadow-2xs transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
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
                <div className="min-h-0 flex-1 overflow-y-auto divide-y divide-slate-100">
                  {drafts.length === 0 ? (
                    <div className="p-6 text-center space-y-1.5">
                      <FileText size={20} className="mx-auto text-slate-300" />
                      <p className="text-xs font-medium text-slate-700">
                        No saved blog drafts yet
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Write your blog on the pad and click Save Draft above.
                      </p>
                    </div>
                  ) : (
                    drafts.map((d) => (
                      <div
                        key={d.id}
                        className={`p-3.5 transition-colors ${
                          activeDraftId === d.id ? "bg-slate-50" : "hover:bg-slate-50/70"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-semibold text-slate-900">
                              {d.title}
                            </p>
                            <p className="mt-0.5 text-[11px] text-slate-500">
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
                              className="grid size-6 place-items-center rounded text-slate-400 hover:bg-red-50 hover:text-red-600"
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
            </aside>
          )}
        </div>
      </div>
    </div>
  );
}

export default function CreateBlogPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-slate-50 px-4 py-8 sm:px-6 text-xs text-slate-500">
          Loading Blog Writing Pad...
        </div>
      }
    >
      <CreateBlogWorkspaceContent />
    </Suspense>
  );
}
