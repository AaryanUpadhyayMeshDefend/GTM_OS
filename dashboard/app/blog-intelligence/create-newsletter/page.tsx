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
import { useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  Bold,
  BookOpen,
  Check,
  Code,
  Copy,
  Eye,
  FileText,
  Heading2,
  Heading3,
  Link2,
  List,
  LoaderCircle,
  Mail,
  Maximize2,
  MessageSquare,
  Minimize2,
  PenSquare,
  Plus,
  Quote,
  RotateCcw,
  Save,
  Search,
  Send,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import type { BlogArticle } from "@/lib/blog-types";

type CreatedBlogDraft = {
  id: string;
  title: string;
  markdown_content: string;
  reference_article_ids: string[];
  version: number;
  created_at: string;
  updated_at: string;
};

type SavedNewsletter = {
  id: string;
  issue_number: number;
  subject_line: string;
  preview_text: string;
  full_markdown: string;
  rendered_html: string;
  reference_article_ids: string[];
  created_at: string;
};

type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  model?: string;
};

type SideTab = "blogs" | "chat" | "saved";
type LibraryView = "created" | "intel";
type PadTab = "write" | "email" | "markdown";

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

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatInlineHtml(text: string): string {
  let escaped = escapeHtml(text);
  escaped = escaped.replace(
    /\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g,
    '<a href="$2" style="color:#0f172a;text-decoration:underline;">$1</a>',
  );
  escaped = escaped.replace(
    /\*\*([^*]+)\*\*/g,
    '<strong style="color:#0f172a;">$1</strong>',
  );
  escaped = escaped.replace(
    /`([^`]+)`/g,
    '<code style="background:#f1f5f9;padding:1px 4px;border-radius:3px;font-size:12px;">$1</code>',
  );
  return escaped;
}

function buildNewsletterEmailHtml(input: {
  issueNumber: number;
  subjectLine: string;
  previewText: string;
  fullMarkdown: string;
}): string {
  const safeSubject = escapeHtml(
    input.subjectLine.trim() || `What The Resilience — Issue #${input.issueNumber}`,
  );
  const safePreview = escapeHtml(input.previewText.trim());
  const lines = (input.fullMarkdown || "").split(/\r?\n/);
  const blocks: string[] = [];
  let inList = false;

  const closeList = () => {
    if (inList) {
      blocks.push("</ul>");
      inList = false;
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      closeList();
      continue;
    }
    if (trimmed === "---") {
      closeList();
      blocks.push('<hr style="border:none;border-top:1px solid #e2e8f0;margin:20px 0;" />');
      continue;
    }
    if (trimmed.startsWith("### ")) {
      closeList();
      blocks.push(
        `<h3 style="margin:18px 0 8px;font-size:14px;font-weight:700;color:#0f172a;">${formatInlineHtml(trimmed.slice(4))}</h3>`,
      );
      continue;
    }
    if (trimmed.startsWith("## ")) {
      closeList();
      blocks.push(
        `<h2 style="margin:22px 0 10px;font-size:16px;font-weight:700;color:#0f172a;border-bottom:1px solid #f1f5f9;padding-bottom:6px;">${formatInlineHtml(trimmed.slice(3))}</h2>`,
      );
      continue;
    }
    if (trimmed.startsWith("# ")) {
      closeList();
      blocks.push(
        `<h1 style="margin:0 0 12px;font-size:18px;font-weight:700;color:#0f172a;">${formatInlineHtml(trimmed.slice(2))}</h1>`,
      );
      continue;
    }
    if (trimmed.startsWith("> ")) {
      closeList();
      blocks.push(
        `<blockquote style="margin:12px 0;padding:10px 14px;background:#f8fafc;border-left:3px solid #0f172a;font-size:13px;color:#334155;font-style:italic;">${formatInlineHtml(trimmed.slice(2))}</blockquote>`,
      );
      continue;
    }
    if (/^[-*]\s+/.test(trimmed)) {
      if (!inList) {
        blocks.push(
          '<ul style="margin:8px 0 14px;padding-left:20px;color:#334155;font-size:13px;line-height:1.6;">',
        );
        inList = true;
      }
      blocks.push(
        `<li style="margin-bottom:6px;">${formatInlineHtml(trimmed.replace(/^[-*]\s+/, ""))}</li>`,
      );
      continue;
    }
    closeList();
    blocks.push(
      `<p style="margin:0 0 12px;font-size:13px;line-height:1.65;color:#334155;">${formatInlineHtml(rawLine)}</p>`,
    );
  }
  closeList();

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${safeSubject}</title>
</head>
<body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;background-color:#f8fafc;color:#0f172a;margin:0;padding:16px;">
  <div style="display:none;font-size:1px;color:#f8fafc;line-height:1px;max-height:0px;max-width:0px;opacity:0;overflow:hidden;">${safePreview}</div>
  <div style="max-width:620px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;">
    <div style="background:#0f172a;color:#ffffff;padding:24px 32px;">
      <p style="margin:0 0 4px;font-size:11px;text-transform:uppercase;letter-spacing:1px;color:#94a3b8;">Issue #${input.issueNumber} · MeshDefend Newsletter</p>
      <h1 style="margin:0;font-size:18px;font-weight:700;color:#ffffff;">${safeSubject}</h1>
    </div>
    <div style="padding:28px 32px;">
      ${
        blocks.join("\n      ") ||
        '<p style="font-size:13px;color:#64748b;">Add your created blogs or write your newsletter manually in the pad to preview the formatted email.</p>'
      }
    </div>
    <div style="background:#f8fafc;border-top:1px solid #e2e8f0;padding:18px 32px;font-size:11px;color:#64748b;text-align:center;">
      MeshDefend Intelligence Engine · Cyber Resilience Dispatch
    </div>
  </div>
</body>
</html>`;
}

function CreateNewsletterStudioContent() {
  const searchParams = useSearchParams();
  const refParam = searchParams.get("ref") || "";
  const urlEditionId = searchParams.get("edition") || "";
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

  // Loaded data
  const [createdDrafts, setCreatedDrafts] = useState<CreatedBlogDraft[]>([]);
  const [articles, setArticles] = useState<BlogArticle[]>([]);
  const [savedNewsletters, setSavedNewsletters] = useState<SavedNewsletter[]>([]);
  const [loadingData, setLoadingData] = useState(true);

  // Newsletter Pad State (Manual + Built from Created Blogs)
  const [activeNewsletterId, setActiveNewsletterId] = useState<string | null>(null);
  const [issueNumber, setIssueNumber] = useState<number>(42);
  const [subjectLine, setSubjectLine] = useState("");
  const [previewText, setPreviewText] = useState("");
  const [newsletterMarkdown, setNewsletterMarkdown] = useState("");
  const [selectedDraftIds, setSelectedDraftIds] = useState<string[]>([]);
  const [attachedArticleIds, setAttachedArticleIds] = useState<string[]>(urlRefIds);
  const [padTab, setPadTab] = useState<PadTab>("write");
  const [padExpanded, setPadExpanded] = useState(false);
  const [dirty, setDirty] = useState(false);

  // Generation & Saving Feedback
  const [isGenerating, setIsGenerating] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [notice, setNotice] = useState<{ type: "ok" | "error"; text: string } | null>(null);
  const [copiedHtml, setCopiedHtml] = useState(false);
  const [copiedMarkdown, setCopiedMarkdown] = useState(false);

  // Side Screen State (Created Blogs + Saved Intel + Groq AI Chat + Saved Editions)
  const [sideTab, setSideTab] = useState<SideTab>("blogs");
  const [libraryView, setLibraryView] = useState<LibraryView>("created");
  const [searchQuery, setSearchQuery] = useState("");
  const [inspectDraftId, setInspectDraftId] = useState<string | null>(null);
  const [inspectArticleId, setInspectArticleId] = useState<string | null>(null);

  // Groq AI Chat State (Conversational Help & Questions Only)
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [chatLoading, setChatLoading] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [sharePadWithAi, setSharePadWithAi] = useState(true);
  const [includeGlobalKnowledge, setIncludeGlobalKnowledge] = useState(true);
  const [copiedReplyId, setCopiedReplyId] = useState<string | null>(null);

  const editorRef = useRef<HTMLTextAreaElement | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (urlRefIds.length > 0) {
      setAttachedArticleIds((prev) => (prev.length === 0 ? urlRefIds : prev));
    }
  }, [urlRefIds]);

  const loadWorkspaceData = useCallback(async () => {
    setLoadingData(true);
    try {
      const [draftsRes, articlesRes, newslettersRes] = await Promise.all([
        apiJson<{ drafts: CreatedBlogDraft[] }>("/api/blog-intelligence/drafts"),
        apiJson<{ articles: BlogArticle[] }>("/api/blog-intelligence/articles"),
        apiJson<{ newsletters: SavedNewsletter[] }>("/api/blog-intelligence/newsletters"),
      ]);
      const loadedDrafts = draftsRes.drafts || [];
      setCreatedDrafts(loadedDrafts);
      const loadedArticles = articlesRes.articles || [];
      setArticles(loadedArticles);
      const editions = newslettersRes.newsletters || [];
      setSavedNewsletters(editions);

      if (urlEditionId) {
        const requestedEdition = editions.find((e) => e.id === urlEditionId);
        if (requestedEdition) {
          setActiveNewsletterId(requestedEdition.id);
          setIssueNumber(requestedEdition.issue_number);
          setSubjectLine(requestedEdition.subject_line);
          setPreviewText(requestedEdition.preview_text || "");
          setNewsletterMarkdown(requestedEdition.full_markdown || "");
          const knownDraftSet = new Set(loadedDrafts.map((d) => d.id));
          const knownArtSet = new Set(loadedArticles.map((a) => a.id));
          const refs = requestedEdition.reference_article_ids || [];
          setSelectedDraftIds(refs.filter((id) => knownDraftSet.has(id)));
          setAttachedArticleIds(refs.filter((id) => knownArtSet.has(id)));
          setDirty(false);
        }
      } else if (editions.length > 0 && !activeNewsletterId) {
        const maxIssue = Math.max(...editions.map((e) => Number(e.issue_number) || 0), 41);
        setIssueNumber(maxIssue + 1);
      }
    } catch (err) {
      setNotice({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to load created blogs or newsletters.",
      });
    } finally {
      setLoadingData(false);
    }
  }, [activeNewsletterId, urlEditionId]);

  useEffect(() => {
    void loadWorkspaceData();
  }, [loadWorkspaceData]);

  useEffect(() => {
    if (sideTab === "chat" && chatEndRef.current) {
      chatEndRef.current.scrollIntoView({ behavior: "smooth" });
    }
  }, [chatMessages, chatLoading, sideTab]);

  const selectedDraftSet = useMemo(() => new Set(selectedDraftIds), [selectedDraftIds]);
  const attachedArticleSet = useMemo(() => new Set(attachedArticleIds), [attachedArticleIds]);

  const selectedCreatedDrafts = useMemo(
    () => createdDrafts.filter((d) => selectedDraftSet.has(d.id)),
    [createdDrafts, selectedDraftSet],
  );

  const savedArticles = useMemo(
    () => articles.filter((a) => a.is_saved),
    [articles],
  );

  const inspectedDraft = useMemo(
    () => createdDrafts.find((d) => d.id === inspectDraftId) || null,
    [createdDrafts, inspectDraftId],
  );

  const inspectedArticle = useMemo(
    () => articles.find((a) => a.id === inspectArticleId) || null,
    [articles, inspectArticleId],
  );

  const filteredCreatedDrafts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return createdDrafts;
    return createdDrafts.filter(
      (d) =>
        d.title.toLowerCase().includes(q) ||
        d.markdown_content.toLowerCase().includes(q),
    );
  }, [createdDrafts, searchQuery]);

  const filteredIntelArticles = useMemo(() => {
    const base = savedArticles.length > 0 ? savedArticles : articles;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (a) =>
        a.title.toLowerCase().includes(q) ||
        a.domain.toLowerCase().includes(q) ||
        (a.summary || "").toLowerCase().includes(q),
    );
  }, [articles, savedArticles, searchQuery]);

  const liveRenderedHtml = useMemo(
    () =>
      buildNewsletterEmailHtml({
        issueNumber,
        subjectLine,
        previewText,
        fullMarkdown: newsletterMarkdown,
      }),
    [issueNumber, subjectLine, previewText, newsletterMarkdown],
  );

  const wordCount = useMemo(() => {
    return newsletterMarkdown.trim().split(/\s+/).filter(Boolean).length;
  }, [newsletterMarkdown]);

  const toggleSelectDraft = (draftId: string) => {
    setSelectedDraftIds((prev) =>
      prev.includes(draftId)
        ? prev.filter((id) => id !== draftId)
        : [...prev, draftId],
    );
    setDirty(true);
  };

  const toggleSelectArticle = (articleId: string) => {
    setAttachedArticleIds((prev) =>
      prev.includes(articleId)
        ? prev.filter((id) => id !== articleId)
        : [...prev, articleId],
    );
    setDirty(true);
  };

  const insertAtCursor = (snippet: string) => {
    const textarea = editorRef.current;
    if (!textarea || padTab !== "write") {
      setNewsletterMarkdown((prev) => (prev ? `${prev}\n\n${snippet}` : snippet));
      setDirty(true);
      return;
    }
    const start = textarea.selectionStart ?? newsletterMarkdown.length;
    const end = textarea.selectionEnd ?? newsletterMarkdown.length;
    const before = newsletterMarkdown.slice(0, start);
    const after = newsletterMarkdown.slice(end);
    const prefix = before.length > 0 && !before.endsWith("\n") ? "\n\n" : "";
    const next = `${before}${prefix}${snippet}${after}`;
    setNewsletterMarkdown(next);
    setDirty(true);
    requestAnimationFrame(() => {
      textarea.focus();
      const cursor = before.length + prefix.length + snippet.length;
      textarea.setSelectionRange(cursor, cursor);
    });
  };

  const handleAddCreatedBlogToPad = (draft: CreatedBlogDraft) => {
    if (!selectedDraftSet.has(draft.id)) {
      setSelectedDraftIds((prev) => [...prev, draft.id]);
    }
    const block = `## ${draft.title}\n\n${draft.markdown_content.trim() || "_Summarize takeaways from this blog here._"}`;
    if (!subjectLine.trim()) {
      setSubjectLine(`Issue #${issueNumber}: ${draft.title}`);
    }
    setPadTab("write");
    insertAtCursor(block);
    setNotice({ type: "ok", text: `Added "${draft.title}" to your manual newsletter pad.` });
  };

  const handleAddArticleToPad = (article: BlogArticle) => {
    if (!attachedArticleSet.has(article.id)) {
      setAttachedArticleIds((prev) => [...prev, article.id]);
    }
    const excerpt = (article.summary || article.title).trim();
    const block = `### ${article.title} (${article.domain})\n\n${excerpt}\n\n[Read source](${article.canonical_url})`;
    setPadTab("write");
    insertAtCursor(block);
  };

  const handleAssembleFromCreatedBlogs = async () => {
    if (selectedDraftIds.length === 0 && attachedArticleIds.length === 0) {
      setNotice({
        type: "error",
        text: "Select at least one Created Blog from the side screen first.",
      });
      return;
    }
    setIsGenerating(true);
    setNotice(null);
    try {
      const data = await apiJson<{
        issueNumber: number;
        subjectLines: string[];
        previewText: string;
        fullMarkdown: string;
      }>("/api/blog-intelligence/generate-newsletter", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          issueNumber,
          selectedDraftIds,
          referenceArticleIds: attachedArticleIds,
          subjectLine: subjectLine.trim() || undefined,
          previewText: previewText.trim() || undefined,
        }),
      });
      if (!subjectLine.trim() && data.subjectLines?.[0]) {
        setSubjectLine(data.subjectLines[0]);
      }
      if (!previewText.trim() && data.previewText) {
        setPreviewText(data.previewText);
      }
      setNewsletterMarkdown((prev) =>
        prev.trim()
          ? `${prev.trim()}\n\n---\n\n${data.fullMarkdown}`
          : data.fullMarkdown,
      );
      setPadTab("write");
      setDirty(true);
      setNotice({
        type: "ok",
        text: `Generated newsletter structure from ${selectedDraftIds.length} created blog(s). Edit freely below!`,
      });
    } catch (err) {
      setNotice({
        type: "error",
        text: err instanceof Error ? err.message : "Could not generate newsletter from selected blogs.",
      });
    } finally {
      setIsGenerating(false);
    }
  };

  const handleSaveNewsletter = async () => {
    if (!subjectLine.trim() && !newsletterMarkdown.trim()) {
      setNotice({ type: "error", text: "Enter a subject line or newsletter body before saving." });
      return;
    }
    setIsSaving(true);
    setNotice(null);
    try {
      const payload = {
        issue_number: issueNumber,
        subject_line: subjectLine.trim() || `Newsletter Issue #${issueNumber}`,
        preview_text: previewText.trim(),
        full_markdown: newsletterMarkdown,
        rendered_html: liveRenderedHtml,
        reference_article_ids: [...selectedDraftIds, ...attachedArticleIds],
      };

      if (activeNewsletterId) {
        const res = await apiJson<{ newsletter: SavedNewsletter }>(
          `/api/blog-intelligence/newsletters/${encodeURIComponent(activeNewsletterId)}`,
          {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          },
        );
        setSavedNewsletters((prev) =>
          prev.map((n) => (n.id === res.newsletter.id ? res.newsletter : n)),
        );
        setDirty(false);
        setNotice({ type: "ok", text: `Updated Issue #${res.newsletter.issue_number}.` });
      } else {
        const res = await apiJson<{ newsletter: SavedNewsletter }>(
          "/api/blog-intelligence/newsletters",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          },
        );
        setActiveNewsletterId(res.newsletter.id);
        setSavedNewsletters((prev) => [res.newsletter, ...prev]);
        setDirty(false);
        setNotice({ type: "ok", text: `Saved Issue #${res.newsletter.issue_number}.` });
      }
    } catch (err) {
      setNotice({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to save newsletter edition.",
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleLoadNewsletter = (edition: SavedNewsletter) => {
    setActiveNewsletterId(edition.id);
    setIssueNumber(edition.issue_number);
    setSubjectLine(edition.subject_line);
    setPreviewText(edition.preview_text || "");
    setNewsletterMarkdown(edition.full_markdown || "");
    const knownDraftIds = new Set(createdDrafts.map((d) => d.id));
    const knownArticleIds = new Set(articles.map((a) => a.id));
    const refs = edition.reference_article_ids || [];
    setSelectedDraftIds(refs.filter((id) => knownDraftIds.has(id)));
    setAttachedArticleIds(refs.filter((id) => knownArticleIds.has(id)));
    setDirty(false);
    setNotice({ type: "ok", text: `Loaded Issue #${edition.issue_number} into pad.` });
  };

  const handleDeleteNewsletter = async (editionId: string) => {
    try {
      await apiJson(`/api/blog-intelligence/newsletters/${encodeURIComponent(editionId)}`, {
        method: "DELETE",
      });
      setSavedNewsletters((prev) => prev.filter((n) => n.id !== editionId));
      if (activeNewsletterId === editionId) {
        setActiveNewsletterId(null);
      }
    } catch (err) {
      setNotice({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to delete newsletter.",
      });
    }
  };

  const handleNewEdition = () => {
    setActiveNewsletterId(null);
    setSubjectLine("");
    setPreviewText("");
    setNewsletterMarkdown("");
    setDirty(false);
    setNotice(null);
  };

  const handleCopyHtml = async () => {
    await navigator.clipboard.writeText(liveRenderedHtml);
    setCopiedHtml(true);
    setTimeout(() => setCopiedHtml(false), 1800);
  };

  const handleCopyMarkdown = async () => {
    await navigator.clipboard.writeText(newsletterMarkdown);
    setCopiedMarkdown(true);
    setTimeout(() => setCopiedMarkdown(false), 1800);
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
      const draftContextIds =
        selectedDraftIds.length > 0
          ? selectedDraftIds
          : createdDrafts.slice(0, 5).map((d) => d.id);

      const res = await apiJson<{ reply: string; model: string }>(
        "/api/blog-intelligence/chat",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mode: "newsletter",
            messages: nextHistory.map((m) => ({ role: m.role, content: m.content })),
            referenceDraftIds: draftContextIds,
            referenceArticleIds: attachedArticleIds,
            includeGlobalKnowledge,
            currentDraft: sharePadWithAi
              ? {
                  title: subjectLine || `Issue #${issueNumber}`,
                  markdown: newsletterMarkdown,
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

  const handleAskAiAboutDraft = (draft: CreatedBlogDraft) => {
    if (!selectedDraftSet.has(draft.id)) {
      setSelectedDraftIds((prev) => [...prev, draft.id]);
    }
    setSideTab("chat");
    setChatInput(
      `Suggest an executive summary, 2 key takeaways, and a subject line angle from my created blog "${draft.title}".`,
    );
  };

  return (
    <div className="min-h-screen bg-[#F9FAFB] px-4 py-4 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-[1600px] space-y-4">
        {/* Top Header */}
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
              <span className="font-medium text-slate-800">Newsletter Studio</span>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-[22px] font-semibold tracking-tight text-slate-900">
                Newsletter Studio
              </h1>
              <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[11px] font-medium text-slate-700">
                <Mail size={11} className="text-slate-500" />
                From Created Blogs · Manual Pad · Groq AI Chat
              </span>
              {dirty && (
                <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                  Unsaved changes
                </span>
              )}
              {notice && (
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                    notice.type === "error"
                      ? "border-red-200 bg-red-50 text-red-700"
                      : "border-emerald-200 bg-emerald-50 text-emerald-700"
                  }`}
                >
                  {notice.text}
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/blog-intelligence/create-blog"
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors"
            >
              <PenSquare size={13} className="text-slate-500" />
              Blog Pad
            </Link>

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
              onClick={handleNewEdition}
              className="h-8 gap-1.5 border-slate-200 bg-white text-xs text-slate-700 hover:bg-slate-50"
            >
              <Plus size={13} />
              New Edition
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={() => void handleCopyMarkdown()}
              className="h-8 gap-1.5 border-slate-200 bg-white text-xs text-slate-700 hover:bg-slate-50"
            >
              {copiedMarkdown ? <Check size={13} className="text-emerald-600" /> : <Copy size={13} />}
              {copiedMarkdown ? "Copied MD" : "Copy MD"}
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={() => void handleCopyHtml()}
              className="h-8 gap-1.5 border-slate-200 bg-white text-xs text-slate-700 hover:bg-slate-50"
            >
              {copiedHtml ? <Check size={13} className="text-emerald-600" /> : <Code size={13} />}
              {copiedHtml ? "Copied HTML" : "Copy HTML"}
            </Button>

            <Button
              size="sm"
              onClick={() => void handleSaveNewsletter()}
              disabled={isSaving}
              className="h-8 gap-1.5 bg-slate-900 px-3.5 text-xs font-medium text-white hover:bg-slate-800"
            >
              <Save size={13} />
              {isSaving ? "Saving..." : activeNewsletterId ? "Update Edition" : "Save Edition"}
            </Button>
          </div>
        </header>

        {/* Main Split Workspace */}
        <div
          className={`grid gap-4 items-start ${
            padExpanded
              ? "grid-cols-1"
              : "grid-cols-1 lg:grid-cols-[minmax(0,7fr)_minmax(410px,5fr)]"
          }`}
        >
          {/* Left: Manual Newsletter Writing Pad */}
          <section
            aria-label="Manual newsletter writing pad"
            className="flex flex-col rounded-xl border border-slate-200 bg-white shadow-2xs overflow-hidden"
          >
            {/* Issue #, Subject Line, Preheader */}
            <div className="border-b border-slate-100 p-4 space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-[110px_minmax(0,1fr)]">
                <div>
                  <label className="block text-[11px] font-medium text-slate-500">
                    Issue #
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={issueNumber}
                    onChange={(e) => {
                      setIssueNumber(Number(e.target.value) || 1);
                      setDirty(true);
                    }}
                    className="mt-1 h-9 w-full rounded-md border border-slate-200 bg-slate-50/50 px-2.5 font-mono text-xs font-semibold text-slate-900 outline-none focus:border-slate-400 focus:bg-white"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-500">
                    Newsletter Subject Line
                  </label>
                  <input
                    type="text"
                    value={subjectLine}
                    onChange={(e) => {
                      setSubjectLine(e.target.value);
                      setDirty(true);
                    }}
                    placeholder="e.g. Issue #42: Why Cleanroom Validation Beats Static Immutability"
                    className="mt-1 h-9 w-full rounded-md border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-900 placeholder:text-slate-400 outline-none focus:border-slate-400"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-end gap-3">
                <div className="flex-1 min-w-[240px]">
                  <label className="block text-[11px] font-medium text-slate-500">
                    Inbox Preview Text (Preheader)
                  </label>
                  <input
                    type="text"
                    maxLength={140}
                    value={previewText}
                    onChange={(e) => {
                      setPreviewText(e.target.value);
                      setDirty(true);
                    }}
                    placeholder="Optional short inbox summary shown under subject line..."
                    className="mt-1 h-8.5 w-full rounded-md border border-slate-200 bg-white px-3 text-xs text-slate-800 placeholder:text-slate-400 outline-none focus:border-slate-400"
                  />
                </div>

                <Button
                  size="sm"
                  onClick={() => void handleAssembleFromCreatedBlogs()}
                  disabled={isGenerating}
                  className="h-8.5 gap-1.5 bg-slate-900 px-3 text-xs font-medium text-white hover:bg-slate-800"
                >
                  {isGenerating ? (
                    <>
                      <LoaderCircle size={13} className="animate-spin" />
                      Building...
                    </>
                  ) : (
                    <>
                      <FileText size={13} />
                      Generate from Selected Blogs ({selectedCreatedDrafts.length})
                    </>
                  )}
                </Button>
              </div>
            </div>

            {/* Formatting & View Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/70 px-4 py-2">
              <div className="flex flex-wrap items-center gap-1">
                <div className="mr-2 inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setPadTab("write")}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition-colors ${
                      padTab === "write"
                        ? "bg-[#EEF2FF] text-[#4F46E5]"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    <PenSquare size={12} />
                    Write Manually
                  </button>
                  <button
                    type="button"
                    onClick={() => setPadTab("email")}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition-colors ${
                      padTab === "email"
                        ? "bg-[#EEF2FF] text-[#4F46E5]"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    <Eye size={12} />
                    Email Preview
                  </button>
                  <button
                    type="button"
                    onClick={() => setPadTab("markdown")}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition-colors ${
                      padTab === "markdown"
                        ? "bg-[#EEF2FF] text-[#4F46E5]"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    <Code size={12} />
                    HTML Source
                  </button>
                </div>

                {padTab === "write" && (
                  <>
                    <button
                      type="button"
                      title="Insert H2 Section"
                      onClick={() => insertAtCursor("## Executive Highlight\n")}
                      className="grid size-7 place-items-center rounded text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
                    >
                      <Heading2 size={14} />
                    </button>
                    <button
                      type="button"
                      title="Insert H3 Subheading"
                      onClick={() => insertAtCursor("### Key Takeaway\n")}
                      className="grid size-7 place-items-center rounded text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
                    >
                      <Heading3 size={14} />
                    </button>
                    <button
                      type="button"
                      title="Bold"
                      onClick={() => insertAtCursor("**key insight**")}
                      className="grid size-7 place-items-center rounded text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
                    >
                      <Bold size={13} />
                    </button>
                    <button
                      type="button"
                      title="Bullet Item"
                      onClick={() => insertAtCursor("- Bullet point")}
                      className="grid size-7 place-items-center rounded text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
                    >
                      <List size={14} />
                    </button>
                    <button
                      type="button"
                      title="Blockquote"
                      onClick={() => insertAtCursor("> Quoted highlight")}
                      className="grid size-7 place-items-center rounded text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
                    >
                      <Quote size={13} />
                    </button>
                    <button
                      type="button"
                      title="Insert Link / CTA"
                      onClick={() => insertAtCursor("[Read the full deep dive](https://example.com)")}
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
                <span>{selectedCreatedDrafts.length} created blogs selected</span>
              </div>
            </div>

            {/* Editor / Email Preview / HTML Source */}
            {padTab === "write" && (
              <textarea
                ref={editorRef}
                value={newsletterMarkdown}
                onChange={(e) => {
                  setNewsletterMarkdown(e.target.value);
                  setDirty(true);
                }}
                placeholder="Write and customize your newsletter manually here in Markdown... Click '+ Add to Pad' on any Created Blog in the side panel to include it cleanly, or ask Groq AI Chat on the right for help and questions."
                className="min-h-[calc(100vh-22.5rem)] w-full flex-1 resize-none bg-white px-6 py-5 text-[14px] leading-7 text-slate-800 placeholder:text-slate-400 outline-none"
              />
            )}

            {padTab === "email" && (
              <div className="min-h-[calc(100vh-22.5rem)] max-h-[calc(100vh-18rem)] overflow-y-auto bg-slate-100/80 p-4">
                <div dangerouslySetInnerHTML={{ __html: liveRenderedHtml }} />
              </div>
            )}

            {padTab === "markdown" && (
              <pre className="min-h-[calc(100vh-22.5rem)] max-h-[calc(100vh-18rem)] overflow-auto bg-slate-950 p-5 font-mono text-[11px] leading-relaxed text-slate-200 whitespace-pre-wrap">
                {liveRenderedHtml}
              </pre>
            )}

            {/* Selected Created Blogs Footer Strip */}
            {(selectedCreatedDrafts.length > 0 || attachedArticleIds.length > 0) && (
              <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 bg-slate-50/70 px-5 py-2.5">
                <span className="text-[11px] font-medium text-slate-500 mr-1">
                  Included Sources:
                </span>
                {selectedCreatedDrafts.map((d) => (
                  <span
                    key={d.id}
                    className="inline-flex items-center gap-1.5 rounded-full border border-slate-300 bg-white px-2.5 py-0.5 text-[11px] font-medium text-slate-800"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setInspectDraftId(d.id);
                        setInspectArticleId(null);
                        setLibraryView("created");
                        setSideTab("blogs");
                        if (padExpanded) setPadExpanded(false);
                      }}
                      className="max-w-[180px] truncate hover:underline"
                    >
                      Blog: {d.title}
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleSelectDraft(d.id)}
                      aria-label={`Remove ${d.title}`}
                      className="text-slate-400 hover:text-slate-900"
                    >
                      <X size={11} />
                    </button>
                  </span>
                ))}
                {attachedArticleIds.map((id) => {
                  const art = articles.find((a) => a.id === id);
                  if (!art) return null;
                  return (
                    <span
                      key={id}
                      className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-[11px] text-slate-700"
                    >
                      <span className="max-w-[150px] truncate">{art.domain}: {art.title}</span>
                      <button
                        type="button"
                        onClick={() => toggleSelectArticle(id)}
                        className="text-slate-400 hover:text-slate-900"
                      >
                        <X size={11} />
                      </button>
                    </span>
                  );
                })}
              </div>
            )}
          </section>

          {/* Right Sticky Side Screen: Our Created Blogs + Groq AI Chat + Saved Editions */}
          {!padExpanded && (
            <aside
              aria-label="Created blogs library and Groq newsletter chat"
              className="flex flex-col rounded-xl border border-slate-200 bg-white shadow-2xs overflow-hidden lg:sticky lg:top-4 lg:h-[calc(100vh-6.75rem)]"
            >
              {/* Side Tabs */}
              <div className="grid grid-cols-3 border-b border-slate-200 bg-slate-50/80 p-1 text-xs">
                <button
                  type="button"
                  onClick={() => setSideTab("blogs")}
                  className={`flex items-center justify-center gap-1.5 rounded-lg py-2 font-medium transition-all ${
                    sideTab === "blogs"
                      ? "bg-white text-slate-900 shadow-2xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <FileText size={13} />
                  <span>Created Blogs</span>
                  <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                    {createdDrafts.length}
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
                  <span className="rounded-full border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                    Groq
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setSideTab("saved")}
                  className={`flex items-center justify-center gap-1.5 rounded-lg py-2 font-medium transition-all ${
                    sideTab === "saved"
                      ? "bg-white text-slate-900 shadow-2xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  <Mail size={13} />
                  <span>Editions</span>
                  <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                    {savedNewsletters.length}
                  </span>
                </button>
              </div>

              {/* TAB 1: OUR CREATED BLOGS (Default) + SAVED INTEL */}
              {sideTab === "blogs" && (
                <div className="flex min-h-0 flex-1 flex-col">
                  {inspectedDraft ? (
                    /* Full Reader for Selected Created Blog */
                    <div className="flex min-h-0 flex-1 flex-col">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/50 px-4 py-2.5">
                        <button
                          type="button"
                          onClick={() => setInspectDraftId(null)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900"
                        >
                          <ArrowLeft size={13} />
                          All Created Blogs ({createdDrafts.length})
                        </button>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => toggleSelectDraft(inspectedDraft.id)}
                            className={`rounded-md border px-2 py-1 text-[11px] font-medium ${
                              selectedDraftSet.has(inspectedDraft.id)
                                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                            }`}
                          >
                            {selectedDraftSet.has(inspectedDraft.id) ? "Selected ✓" : "Select"}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleAddCreatedBlogToPad(inspectedDraft)}
                            className="rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-slate-800"
                          >
                            + Add to Pad
                          </button>
                          <button
                            type="button"
                            onClick={() => handleAskAiAboutDraft(inspectedDraft)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <MessageSquare size={11} />
                            Ask AI
                          </button>
                        </div>
                      </div>

                      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 space-y-3">
                        <span className="inline-block rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-medium text-slate-600">
                          Created Blog · v{inspectedDraft.version}
                        </span>
                        <h2 className="text-base font-bold text-slate-900">
                          {inspectedDraft.title}
                        </h2>
                        <div className="border-t border-slate-100 pt-3 whitespace-pre-wrap text-[13px] leading-relaxed text-slate-800">
                          {inspectedDraft.markdown_content || "No content written in this blog yet."}
                        </div>
                      </div>
                    </div>
                  ) : inspectedArticle ? (
                    /* Full Reader for Saved Intel */
                    <div className="flex min-h-0 flex-1 flex-col">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/50 px-4 py-2.5">
                        <button
                          type="button"
                          onClick={() => setInspectArticleId(null)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900"
                        >
                          <ArrowLeft size={13} />
                          Back to List
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAddArticleToPad(inspectedArticle)}
                          className="rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-slate-800"
                        >
                          + Add to Pad
                        </button>
                      </div>

                      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 space-y-3">
                        <span className="inline-block rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-medium text-slate-600">
                          {inspectedArticle.domain}
                        </span>
                        <h2 className="text-base font-bold text-slate-900">
                          {inspectedArticle.title}
                        </h2>
                        <div className="border-t border-slate-100 pt-3 whitespace-pre-wrap text-[13px] leading-relaxed text-slate-800">
                          {inspectedArticle.content_markdown || inspectedArticle.summary}
                        </div>
                      </div>
                    </div>
                  ) : (
                    /* List View: Created Blogs vs Saved Intel */
                    <div className="flex min-h-0 flex-1 flex-col">
                      <div className="border-b border-slate-100 p-3 space-y-2.5">
                        <div className="flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 p-0.5 text-[11px]">
                          <button
                            type="button"
                            onClick={() => setLibraryView("created")}
                            className={`flex-1 rounded py-1 font-medium transition-colors ${
                              libraryView === "created"
                                ? "bg-white text-slate-900 shadow-2xs"
                                : "text-slate-600 hover:text-slate-900"
                            }`}
                          >
                            Our Created Blogs ({createdDrafts.length})
                          </button>
                          <button
                            type="button"
                            onClick={() => setLibraryView("intel")}
                            className={`flex-1 rounded py-1 font-medium transition-colors ${
                              libraryView === "intel"
                                ? "bg-white text-slate-900 shadow-2xs"
                                : "text-slate-600 hover:text-slate-900"
                            }`}
                          >
                            Saved Intel ({savedArticles.length || articles.length})
                          </button>
                        </div>

                        <div className="relative">
                          <Search
                            size={13}
                            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400"
                          />
                          <input
                            type="text"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            placeholder={
                              libraryView === "created"
                                ? "Search your created blogs..."
                                : "Search saved research articles..."
                            }
                            className="h-8 w-full rounded-md border border-slate-200 bg-white pl-8 pr-3 text-xs text-slate-800 placeholder:text-slate-400 outline-none focus:border-slate-400"
                          />
                        </div>
                      </div>

                      <div className="min-h-0 flex-1 overflow-y-auto divide-y divide-slate-100">
                        {loadingData ? (
                          <div className="p-6 text-center text-xs text-slate-500">
                            Loading your created blogs...
                          </div>
                        ) : libraryView === "created" ? (
                          filteredCreatedDrafts.length === 0 ? (
                            <div className="p-6 text-center space-y-2.5">
                              <BookOpen size={22} className="mx-auto text-slate-300" />
                              <p className="text-xs font-medium text-slate-700">
                                No created blogs found yet
                              </p>
                              <p className="text-[11px] text-slate-500 max-w-xs mx-auto">
                                Write a blog in the Blog Writing Pad and click Save Draft — your created blogs appear here so you can add them straight into your newsletter.
                              </p>
                              <Link
                                href="/blog-intelligence/create-blog"
                                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-slate-900 px-3 text-xs font-medium text-white hover:bg-slate-800"
                              >
                                <PenSquare size={12} />
                                Open Blog Writing Pad
                              </Link>
                            </div>
                          ) : (
                            filteredCreatedDrafts.map((draft) => (
                              <div
                                key={draft.id}
                                className="p-3.5 hover:bg-slate-50/70 transition-colors space-y-1.5"
                              >
                                <div className="flex items-center justify-between gap-2 text-[10px]">
                                  <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-medium text-slate-700">
                                    v{draft.version} · {draft.markdown_content.split(/\s+/).filter(Boolean).length} words
                                  </span>
                                  <span className="text-slate-400">
                                    {new Date(draft.updated_at).toLocaleDateString("en-IN", {
                                      day: "numeric",
                                      month: "short",
                                    })}
                                  </span>
                                </div>

                                <button
                                  type="button"
                                  onClick={() => setInspectDraftId(draft.id)}
                                  className="block w-full text-left text-xs font-semibold text-slate-900 hover:underline"
                                >
                                  {draft.title}
                                </button>

                                <p className="line-clamp-2 text-[11px] leading-relaxed text-slate-500">
                                  {draft.markdown_content || "No body content yet."}
                                </p>

                                <div className="flex flex-wrap items-center gap-2 pt-1">
                                  <button
                                    type="button"
                                    onClick={() => handleAddCreatedBlogToPad(draft)}
                                    className="rounded bg-slate-900 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-slate-800"
                                  >
                                    + Add to Pad
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => toggleSelectDraft(draft.id)}
                                    className={`text-[11px] font-medium ${
                                      selectedDraftSet.has(draft.id)
                                        ? "text-emerald-700"
                                        : "text-slate-600 hover:text-slate-900"
                                    }`}
                                  >
                                    {selectedDraftSet.has(draft.id) ? "Selected ✓" : "Select"}
                                  </button>
                                  <span className="text-slate-300">·</span>
                                  <button
                                    type="button"
                                    onClick={() => setInspectDraftId(draft.id)}
                                    className="text-[11px] font-medium text-slate-600 hover:text-slate-900"
                                  >
                                    Read
                                  </button>
                                  <span className="text-slate-300">·</span>
                                  <button
                                    type="button"
                                    onClick={() => handleAskAiAboutDraft(draft)}
                                    className="text-[11px] font-medium text-slate-600 hover:text-slate-900"
                                  >
                                    Ask AI
                                  </button>
                                </div>
                              </div>
                            ))
                          )
                        ) : filteredIntelArticles.length === 0 ? (
                          <div className="p-6 text-center text-xs text-slate-500">
                            No matching research articles.
                          </div>
                        ) : (
                          filteredIntelArticles.map((art) => (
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
                                className="block w-full text-left text-xs font-semibold text-slate-900 hover:underline"
                              >
                                {art.title}
                              </button>
                              <div className="flex items-center gap-2 pt-0.5">
                                <button
                                  type="button"
                                  onClick={() => handleAddArticleToPad(art)}
                                  className="rounded bg-slate-900 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-slate-800"
                                >
                                  + Add to Pad
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setInspectArticleId(art.id)}
                                  className="text-[11px] font-medium text-slate-600 hover:text-slate-900"
                                >
                                  Read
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

              {/* TAB 2: GROQ AI CHAT BOX FOR HELP & QUESTIONS */}
              {sideTab === "chat" && (
                <div className="flex min-h-0 flex-1 flex-col">
                  <div className="border-b border-slate-100 bg-slate-50/70 px-4 py-2.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700">
                        <Sparkles size={12} className="text-emerald-600" />
                        Groq Newsletter Assistant · Help &amp; Q&amp;A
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
                          Share newsletter pad ({wordCount}w) for feedback
                        </label>
                        <label
                          className="flex cursor-pointer items-center gap-1.5 text-slate-700 font-medium"
                          title="Include LinkedIn feed, People Tracker leaders, saved blogs, and founder voice memory"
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
                        Blogs:{" "}
                        {selectedCreatedDrafts.length > 0
                          ? `${selectedCreatedDrafts.length} selected`
                          : `${Math.min(5, createdDrafts.length)} created`}
                      </span>
                    </div>
                  </div>

                  <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 space-y-3">
                    {chatMessages.length === 0 ? (
                      <div className="space-y-3 py-4">
                        <div className="rounded-lg border border-slate-200/80 bg-slate-50 p-3.5 text-xs leading-relaxed text-slate-600">
                          Ask Groq for help while drafting your newsletter manually from{" "}
                          <strong className="text-slate-800">
                            {selectedCreatedDrafts.length || Math.min(5, createdDrafts.length)} created blog(s)
                          </strong>
                          . Ask for subject lines, preheader ideas, executive summaries, or clarity feedback.
                        </div>

                        <div className="space-y-1.5">
                          <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                            Ask for Newsletter Help
                          </span>
                          {[
                            "Suggest 5 sharp newsletter subject lines and preheaders from my created blogs.",
                            "How can I weave my selected created blogs into one cohesive weekly theme?",
                            "Give me 3 concise CISO takeaway bullets I can add manually.",
                            "Review my current newsletter draft and suggest how to improve the opening.",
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
                            className={`max-w-[92%] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                              msg.role === "user"
                                ? "bg-slate-900 text-white"
                                : "border border-slate-200 bg-slate-50 text-slate-800"
                            }`}
                          >
                            {msg.content}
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

                  <div className="border-t border-slate-200 bg-white p-3">
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void sendChatMessage();
                      }}
                      className="flex items-end gap-2"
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
                        placeholder="Ask Groq any question about your created blogs or newsletter draft..."
                        className="min-h-[42px] max-h-28 flex-1 resize-none rounded-lg border border-slate-200 bg-slate-50/50 px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 outline-none focus:border-slate-400 focus:bg-white"
                      />
                      <Button
                        type="submit"
                        size="sm"
                        disabled={!chatInput.trim() || chatLoading}
                        className="h-[42px] bg-slate-900 px-3 text-white hover:bg-slate-800"
                        aria-label="Send message"
                      >
                        <Send size={14} />
                      </Button>
                    </form>
                  </div>
                </div>
              )}

              {/* TAB 3: SAVED NEWSLETTER EDITIONS */}
              {sideTab === "saved" && (
                <div className="min-h-0 flex-1 overflow-y-auto divide-y divide-slate-100">
                  {savedNewsletters.length === 0 ? (
                    <div className="p-6 text-center space-y-1.5">
                      <Mail size={20} className="mx-auto text-slate-300" />
                      <p className="text-xs font-medium text-slate-700">
                        No saved newsletter editions yet
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Draft your newsletter from your created blogs and click Save Edition above.
                      </p>
                    </div>
                  ) : (
                    savedNewsletters.map((ed) => (
                      <div
                        key={ed.id}
                        className={`p-3.5 transition-colors ${
                          activeNewsletterId === ed.id ? "bg-slate-50" : "hover:bg-slate-50/70"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-semibold text-slate-900">
                              #{ed.issue_number} · {ed.subject_line}
                            </p>
                            <p className="mt-0.5 text-[11px] text-slate-500">
                              {ed.full_markdown.split(/\s+/).filter(Boolean).length} words ·{" "}
                              {new Date(ed.created_at).toLocaleDateString("en-IN", {
                                day: "numeric",
                                month: "short",
                              })}
                            </p>
                          </div>
                          <div className="flex items-center gap-1">
                            <Button
                              variant="outline"
                              size="xs"
                              onClick={() => handleLoadNewsletter(ed)}
                            >
                              Load
                            </Button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteNewsletter(ed.id)}
                              aria-label={`Delete ${ed.subject_line}`}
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

export default function CreateNewsletterPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-slate-50 px-4 py-8 sm:px-6 text-xs text-slate-500">
          Loading Newsletter Studio...
        </div>
      }
    >
      <CreateNewsletterStudioContent />
    </Suspense>
  );
}
