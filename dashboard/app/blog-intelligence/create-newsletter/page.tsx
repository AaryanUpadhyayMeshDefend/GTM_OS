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
import { useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  BookOpen,
  Check,
  Code,
  Copy,
  Download,
  Eye,
  FileText,
  ListTree,
  LoaderCircle,
  Mail,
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
import { StudioPaperStyleButton, useStudioPaperPrefs } from "@/components/studio-paper-controls";
import { WriterPadEditor } from "@/components/writer-pad-editor";
import {
  EMPTY_TIPTAP_DOC,
  extractHeadingsOutline,
  markdownToTipTapDoc,
  tipTapDocToMarkdown,
} from "@/lib/personal-notes-utils";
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
    /\*([^*]+)\*/g,
    '<em>$1</em>',
  );
  escaped = escaped.replace(
    /==([^=]+)==/g,
    '<mark style="background:#fef08a;padding:0 3px;border-radius:2px;">$1</mark>',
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
  let listTag: "ul" | "ol" | null = null;

  const closeList = () => {
    if (listTag) {
      blocks.push(`</${listTag}>`);
      listTag = null;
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
    if (/^>\s*\[!(NOTE|TIP|IDEA|WARN)\]\s*$/i.test(trimmed)) {
      closeList();
      const toneLabel = trimmed.replace(/^>\s*\[!([^\]]+)\]\s*$/i, "$1").toUpperCase();
      blocks.push(
        `<p style="margin:12px 0 4px;font-size:10px;font-weight:700;letter-spacing:0.8px;color:#4f46e5;">${toneLabel}</p>`,
      );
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
        `<blockquote style="margin:6px 0 12px;padding:10px 14px;background:#f8fafc;border-left:3px solid #0f172a;font-size:13px;color:#334155;">${formatInlineHtml(trimmed.slice(2))}</blockquote>`,
      );
      continue;
    }
    const taskMatch = trimmed.match(/^-\s*\[([ xX])\]\s+(.*)$/);
    if (taskMatch) {
      if (listTag !== "ul") {
        closeList();
        blocks.push(
          '<ul style="margin:8px 0 14px;padding-left:6px;list-style:none;color:#334155;font-size:13px;line-height:1.6;">',
        );
        listTag = "ul";
      }
      const checked = taskMatch[1].toLowerCase() === "x";
      blocks.push(
        `<li style="margin-bottom:6px;">${checked ? "☑" : "☐"} ${formatInlineHtml(taskMatch[2])}</li>`,
      );
      continue;
    }
    if (/^\d+\.\s+/.test(trimmed)) {
      if (listTag !== "ol") {
        closeList();
        blocks.push(
          '<ol style="margin:8px 0 14px;padding-left:20px;color:#334155;font-size:13px;line-height:1.6;">',
        );
        listTag = "ol";
      }
      blocks.push(
        `<li style="margin-bottom:6px;">${formatInlineHtml(trimmed.replace(/^\d+\.\s+/, ""))}</li>`,
      );
      continue;
    }
    if (/^[-*]\s+/.test(trimmed)) {
      if (listTag !== "ul") {
        closeList();
        blocks.push(
          '<ul style="margin:8px 0 14px;padding-left:20px;color:#334155;font-size:13px;line-height:1.6;">',
        );
        listTag = "ul";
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

const NEWSLETTER_STARTERS: Array<{
  label: string;
  subject: string;
  preview: string;
  markdown: string;
}> = [
  {
    label: "Weekly CISO Brief",
    subject: "Cyber Resilience Weekly: What Broke & What Held",
    preview: "3 tactical lessons from this week's recovery & security shifts.",
    markdown: [
      "> [!NOTE]",
      "> Editorial Note: Welcome readers with 2 crisp lines on why this week matters.",
      "",
      "## 1. Signal of the Week",
      "",
      "Summarize the core development with real operational impact.",
      "",
      "## 2. Executive Takeaways",
      "",
      "- **Detection vs Recovery:** Key distinction",
      "- **Board Metric:** What security leaders are verifying now",
      "",
      "## 3. Recommended Action Checklist",
      "",
      "- [ ] Review privileged identity & immutable recovery paths",
    ].join("\n"),
  },
  {
    label: "Incident Roundup",
    subject: "Threat Roundup: Recovery Timelines & Exposure Patterns",
    preview: "Quick scan of notable breaches and containment takeaways.",
    markdown: [
      "## What Happened This Week",
      "",
      "| Incident / Trend | Root Vector | Lesson for Defender Teams |",
      "| --- | --- | --- |",
      "| | | |",
      "",
      "## Deep Dive Spotlight",
      "",
    ].join("\n"),
  },
  {
    label: "Editorial Dispatch",
    subject: "One Architectural Truth Security Teams Keep Learning Late",
    preview: "Short essay + curated links from MeshDefend Research.",
    markdown: [
      "## The Hidden Bottleneck",
      "",
      "> Quote or core insight worth highlighting.",
      "",
      "---",
      "",
      "## Worth Reading",
      "",
      "- ",
    ].join("\n"),
  },
];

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

  // Newsletter Pad State (Rich TipTap Stationery <-> Markdown sync)
  const [activeNewsletterId, setActiveNewsletterId] = useState<string | null>(null);
  const [issueNumber, setIssueNumber] = useState<number>(42);
  const [subjectLine, setSubjectLine] = useState("");
  const [previewText, setPreviewText] = useState("");
  const [newsletterMarkdown, setNewsletterMarkdown] = useState("");
  const [padDocSeed, setPadDocSeed] = useState<Record<string, unknown>>(EMPTY_TIPTAP_DOC);
  const [padSyncVersion, setPadSyncVersion] = useState(0);
  const [padWordCount, setPadWordCount] = useState(0);
  const [paperPrefs, updatePaperPrefs] = useStudioPaperPrefs("meshdefend_pad_prefs_newsletter", {
    paperTone: "ivory",
    paperRuling: "plain",
    fontFamily: "sans",
    fontSize: "md",
    sheetWidth: "standard",
  });

  const [selectedDraftIds, setSelectedDraftIds] = useState<string[]>([]);
  const [attachedArticleIds, setAttachedArticleIds] = useState<string[]>(urlRefIds);
  const [padTab, setPadTab] = useState<PadTab>("write");
  const [padExpanded, setPadExpanded] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [showOutlineMenu, setShowOutlineMenu] = useState(false);
  const [showExportMenu, setShowExportMenu] = useState(false);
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

  const padInsertRef = useRef<((markdownSnippet: string) => void) | null>(null);
  const jumpToHeadingRef = useRef<((headingIndex: number) => void) | null>(null);
  const sheetMenuRef = useRef<HTMLDivElement | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const loadMarkdownIntoPad = useCallback((md: string) => {
    setNewsletterMarkdown(md);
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
          loadMarkdownIntoPad(requestedEdition.full_markdown || "");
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
    if (padTab === "write" && padWordCount > 0) return padWordCount;
    return newsletterMarkdown.trim().split(/\s+/).filter(Boolean).length;
  }, [newsletterMarkdown, padTab, padWordCount]);

  const outlineHeadings = useMemo(
    () => extractHeadingsOutline(markdownToTipTapDoc(newsletterMarkdown)),
    [newsletterMarkdown],
  );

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
    if (padTab === "write" && padInsertRef.current) {
      padInsertRef.current(snippet);
      setDirty(true);
      return;
    }
    const next = newsletterMarkdown ? `${newsletterMarkdown}\n\n${snippet}` : snippet;
    loadMarkdownIntoPad(next);
    setPadTab("write");
    setDirty(true);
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
      const nextMd = newsletterMarkdown.trim()
        ? `${newsletterMarkdown.trim()}\n\n---\n\n${data.fullMarkdown}`
        : data.fullMarkdown;
      loadMarkdownIntoPad(nextMd);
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
    loadMarkdownIntoPad(edition.full_markdown || "");
    setPadTab("write");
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
    loadMarkdownIntoPad("");
    setPadTab("write");
    setDirty(false);
    setNotice(null);
  };

  const handleDownloadMarkdown = () => {
    const fullDoc = subjectLine.trim()
      ? `# Issue #${issueNumber}: ${subjectLine.trim()}\n\n${newsletterMarkdown}`
      : newsletterMarkdown;
    const blob = new Blob([fullDoc], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `issue-${issueNumber}.md`;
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
        note: `Issue #${issueNumber}${subjectLine.trim() ? `: ${subjectLine.trim()}` : ""}`,
        priority: "normal",
        recurrence: "one_time",
        dueDate: todayStr,
      }),
    });
    triggerNotificationRefresh();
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
                Newsletter Studio
              </h1>

              {dirty && (
                <span className="rounded-full border border-amber-200 dark:border-amber-500/25 bg-amber-50 dark:bg-amber-500/12 px-2 py-0.5 text-[10.5px] font-medium text-amber-800 dark:text-amber-300">
                  Unsaved
                </span>
              )}
              {notice && (
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-[10.5px] font-medium ${
                    notice.type === "error"
                      ? "border-red-200 dark:border-rose-500/25 bg-red-50 dark:bg-rose-500/12 text-red-700 dark:text-rose-300"
                      : "border-emerald-200 dark:border-emerald-500/25 bg-emerald-50 dark:bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                  }`}
                >
                  {notice.text}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <Link
                href="/blog-intelligence/create-blog"
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2.5 text-xs font-medium text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-900 transition-colors"
              >
                <PenSquare size={13} className="text-slate-500 dark:text-zinc-400" />
                Blog Pad
              </Link>

              <Link
                href="/subscribers"
                className="inline-flex h-8 items-center gap-1.5 rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2.5 text-xs font-medium text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-900 transition-colors"
              >
                <Mail size={13} className="text-violet-600 dark:text-violet-400" />
                WTR Subscribers
              </Link>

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
                onClick={() => {
                  setPadTab("write");
                  setFocusMode(true);
                }}
                className="h-8 gap-1.5 border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-xs text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-900"
              >
                <Maximize2 size={12.5} />
                Focus
              </Button>

              <Button
                variant="outline"
                size="sm"
                onClick={handleNewEdition}
                className="h-8 gap-1.5 border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-xs text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-900"
              >
                <Plus size={13} />
                New Edition
              </Button>

              <Button
                variant="outline"
                size="sm"
                onClick={() => void handleCopyHtml()}
                className="h-8 gap-1.5 border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-xs text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-900"
              >
                {copiedHtml ? <Check size={13} className="text-emerald-600 dark:text-emerald-400" /> : <Code size={13} />}
                {copiedHtml ? "Copied HTML" : "Copy HTML"}
              </Button>

              <Button
                size="sm"
                onClick={() => void handleSaveNewsletter()}
                disabled={isSaving}
                className="h-8 gap-1.5 bg-slate-900 dark:bg-white px-3.5 text-xs font-medium text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200"
              >
                <Save size={13} />
                {isSaving ? "Saving..." : activeNewsletterId ? "Update Edition" : "Save Edition"}
              </Button>
            </div>
          </header>
        )}

        {focusMode && (
          <div className="no-print fixed right-4 top-3 z-50 flex items-center gap-2">
            <Button
              size="sm"
              onClick={() => void handleSaveNewsletter()}
              disabled={isSaving}
              className="h-7.5 gap-1 rounded-full bg-slate-900 dark:bg-white px-3 text-[11px] font-medium text-white dark:text-zinc-950 shadow-sm"
            >
              <Save size={11.5} />
              {isSaving ? "Saving..." : dirty ? "Save Edition*" : "Saved"}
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

        {/* Main Split Workspace */}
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
          {/* Left: Real Stationery Newsletter Pad */}
          <section
            aria-label="Manual newsletter writing pad"
            className={
              focusMode
                ? "flex min-h-0 flex-1 flex-col overflow-hidden bg-[#F4F3EF] dark:bg-[#09090B]"
                : "flex min-h-[540px] flex-col rounded-2xl border border-slate-200/85 dark:border-zinc-800 bg-[#F4F3EF] dark:bg-[#09090B] shadow-2xs overflow-hidden lg:h-full lg:min-h-0"
            }
          >
            {padTab === "write" ? (
              <WriterPadEditor
                noteId={activeNewsletterId ?? "newsletter-pad"}
                docVersion={padSyncVersion}
                initialDoc={padDocSeed}
                paperTone={paperPrefs.paperTone}
                paperRuling={paperPrefs.paperRuling}
                fontFamily={paperPrefs.fontFamily}
                fontSize={paperPrefs.fontSize}
                sheetWidth={paperPrefs.sheetWidth}
                embedded={!focusMode && !padExpanded}
                placeholder="Write your newsletter issue here, or type '/' for sections, callouts, checklists & tables..."
                onContentChange={(doc, _text, words) => {
                  const md = tipTapDocToMarkdown(doc);
                  setNewsletterMarkdown(md);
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
                    {/* Issue Meta + Stationery Controls Row */}
                    <div className="no-print relative z-20 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="inline-flex items-center gap-1 rounded-md border border-current/15 bg-black/[0.03] px-2 py-0.5 font-mono text-[11px] font-semibold dark:bg-white/[0.06]">
                          <span>Issue #</span>
                          <input
                            type="number"
                            min={1}
                            value={issueNumber}
                            onChange={(e) => {
                              setIssueNumber(Number(e.target.value) || 1);
                              setDirty(true);
                            }}
                            className="w-11 bg-transparent font-mono outline-none"
                          />
                        </label>
                        <span className="opacity-65">
                          {wordCount} words · {selectedCreatedDrafts.length} blogs selected
                        </span>
                      </div>

                      <div ref={sheetMenuRef} className="relative flex flex-wrap items-center gap-1">
                        <div className="mr-1 inline-flex rounded-lg border border-current/15 bg-black/[0.03] p-0.5 text-[11px] dark:bg-white/[0.05]">
                          <button
                            type="button"
                            onClick={() => setPadTab("write")}
                            className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-0.5 font-medium text-slate-900 shadow-2xs dark:bg-zinc-800 dark:text-zinc-100"
                          >
                            <PenSquare size={10.5} />
                            Pad
                          </button>
                          <button
                            type="button"
                            onClick={() => setPadTab("email")}
                            className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium opacity-70 hover:opacity-100"
                          >
                            <Eye size={10.5} />
                            Email
                          </button>
                          <button
                            type="button"
                            onClick={() => setPadTab("markdown")}
                            className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium opacity-70 hover:opacity-100"
                          >
                            <Code size={10.5} />
                            HTML
                          </button>
                        </div>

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
                                onClick={() => {
                                  setShowExportMenu(false);
                                  void handleCopyHtml();
                                }}
                                className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-zinc-800"
                              >
                                <Code size={12.5} />
                                Copy HTML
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

                    {/* Subject Line Title */}
                    <input
                      type="text"
                      value={subjectLine}
                      onChange={(e) => {
                        setSubjectLine(e.target.value);
                        setDirty(true);
                      }}
                      placeholder={`Issue #${issueNumber} subject line...`}
                      className="w-full bg-transparent text-2xl font-bold tracking-tight outline-none placeholder:opacity-35 sm:text-3xl"
                    />

                    {/* Stationery Preheader Strip + Assemble Action */}
                    <div className="no-print flex flex-wrap items-center gap-2 border-t border-dashed border-current/15 pt-2">
                      <span className="text-[11px] font-medium opacity-55">Preheader:</span>
                      <input
                        type="text"
                        maxLength={140}
                        value={previewText}
                        onChange={(e) => {
                          setPreviewText(e.target.value);
                          setDirty(true);
                        }}
                        placeholder="Short inbox preview snippet..."
                        className="min-w-[180px] flex-1 bg-transparent py-0.5 text-xs outline-none placeholder:opacity-45"
                      />
                      <Button
                        size="sm"
                        onClick={() => void handleAssembleFromCreatedBlogs()}
                        disabled={isGenerating}
                        className="h-7 gap-1.5 rounded-lg bg-slate-900 dark:bg-white px-2.5 text-[11px] font-medium text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200"
                      >
                        {isGenerating ? (
                          <>
                            <LoaderCircle size={12} className="animate-spin" />
                            Building...
                          </>
                        ) : (
                          <>
                            <FileText size={12} />
                            Assemble ({selectedCreatedDrafts.length})
                          </>
                        )}
                      </Button>
                    </div>

                    {!newsletterMarkdown.trim() && (
                      <div className="no-print flex flex-wrap items-center gap-1.5 pt-0.5">
                        <span className="text-[11px] opacity-55">Quick starters:</span>
                        {NEWSLETTER_STARTERS.map((tpl) => (
                          <button
                            key={tpl.label}
                            type="button"
                            onClick={() => {
                              if (!subjectLine.trim()) setSubjectLine(tpl.subject);
                              if (!previewText.trim()) setPreviewText(tpl.preview);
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
                  selectedCreatedDrafts.length > 0 || attachedArticleIds.length > 0 ? (
                    <div className="no-print mt-auto flex flex-wrap items-center gap-1.5 border-t border-current/10 pt-3.5">
                      <span className="mr-1 text-[11px] font-medium opacity-65">Included Sources:</span>
                      {selectedCreatedDrafts.map((d) => (
                        <span
                          key={d.id}
                          className="inline-flex items-center gap-1.5 rounded-full border border-current/15 bg-black/[0.03] px-2.5 py-0.5 text-[11px] font-medium dark:bg-white/[0.06]"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setInspectDraftId(d.id);
                              setInspectArticleId(null);
                              setLibraryView("created");
                              setSideTab("blogs");
                              if (padExpanded) setPadExpanded(false);
                              if (focusMode) setFocusMode(false);
                            }}
                            className="max-w-[180px] truncate hover:underline"
                          >
                            Blog: {d.title}
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleSelectDraft(d.id)}
                            aria-label={`Remove ${d.title}`}
                            className="opacity-60 hover:opacity-100"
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
                            className="inline-flex items-center gap-1.5 rounded-full border border-current/15 bg-black/[0.03] px-2.5 py-0.5 text-[11px] dark:bg-white/[0.06]"
                          >
                            <span className="max-w-[150px] truncate">
                              {art.domain}: {art.title}
                            </span>
                            <button
                              type="button"
                              onClick={() => toggleSelectArticle(id)}
                              className="opacity-60 hover:opacity-100"
                            >
                              <X size={11} />
                            </button>
                          </span>
                        );
                      })}
                    </div>
                  ) : null
                }
              />
            ) : (
              <div className="flex min-h-0 flex-1 flex-col">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-4 py-2 text-xs">
                  <div className="inline-flex rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900 p-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setPadTab("write")}
                      className="inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                    >
                      <PenSquare size={12} />
                      Stationery Pad
                    </button>
                    <button
                      type="button"
                      onClick={() => setPadTab("email")}
                      className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium ${
                        padTab === "email"
                          ? "bg-[#EEF2FF] text-[#4F46E5] dark:bg-indigo-500/20 dark:text-indigo-300"
                          : "text-slate-600 dark:text-zinc-400"
                      }`}
                    >
                      <Eye size={12} />
                      Email Preview
                    </button>
                    <button
                      type="button"
                      onClick={() => setPadTab("markdown")}
                      className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium ${
                        padTab === "markdown"
                          ? "bg-[#EEF2FF] text-[#4F46E5] dark:bg-indigo-500/20 dark:text-indigo-300"
                          : "text-slate-600 dark:text-zinc-400"
                      }`}
                    >
                      <Code size={12} />
                      HTML Source
                    </button>
                  </div>
                  <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                    Issue #{issueNumber} · {wordCount} words
                  </span>
                </div>

                {padTab === "email" && (
                  <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-2.5 sm:p-4">
                    <iframe
                      title="Newsletter Email Preview"
                      sandbox=""
                      srcDoc={liveRenderedHtml}
                      className="h-full min-h-[480px] w-full flex-1 rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-zinc-800"
                    />
                  </div>
                )}

                {padTab === "markdown" && (
                  <div className="flex min-h-0 flex-1 flex-col p-2.5 sm:p-4">
                    <pre className="min-h-0 flex-1 overflow-auto rounded-2xl border border-slate-800 bg-slate-950 dark:bg-[#0B0B0E] p-5 font-mono text-[11px] leading-relaxed text-slate-200 whitespace-pre-wrap">
                      {liveRenderedHtml}
                    </pre>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Right Sticky Side Screen: Our Created Blogs + Groq AI Chat + Saved Editions */}
          {!padExpanded && !focusMode && (
            <aside
              aria-label="Created blogs library and Groq newsletter chat"
              className="no-print flex min-h-[480px] flex-col rounded-2xl border border-slate-200/85 dark:border-zinc-800 bg-white dark:bg-[#111114] shadow-2xs overflow-hidden lg:h-full lg:min-h-0"
            >
              {/* Side Tabs */}
              <div className="grid grid-cols-3 border-b border-slate-200 dark:border-zinc-800 bg-slate-50/80 dark:bg-[#17171B] p-1 text-xs">
                <button
                  type="button"
                  onClick={() => setSideTab("blogs")}
                  className={`flex items-center justify-center gap-1.5 rounded-lg py-2 font-medium transition-all ${
                    sideTab === "blogs"
                      ? "bg-white dark:bg-[#111114] text-slate-900 dark:text-zinc-100 shadow-2xs"
                      : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                  }`}
                >
                  <FileText size={13} />
                  <span>Created Blogs</span>
                  <span className="rounded-full bg-slate-100 dark:bg-zinc-800 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 dark:text-zinc-300">
                    {createdDrafts.length}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setSideTab("chat")}
                  className={`flex items-center justify-center gap-1.5 rounded-lg py-2 font-medium transition-all ${
                    sideTab === "chat"
                      ? "bg-white dark:bg-[#111114] text-slate-900 dark:text-zinc-100 shadow-2xs"
                      : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                  }`}
                >
                  <MessageSquare size={13} />
                  <span>AI Chat</span>
                  <span className="rounded-full border border-emerald-200 dark:border-emerald-500/25 bg-emerald-50 dark:bg-emerald-500/12 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                    Groq
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setSideTab("saved")}
                  className={`flex items-center justify-center gap-1.5 rounded-lg py-2 font-medium transition-all ${
                    sideTab === "saved"
                      ? "bg-white dark:bg-[#111114] text-slate-900 dark:text-zinc-100 shadow-2xs"
                      : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                  }`}
                >
                  <Mail size={13} />
                  <span>Editions</span>
                  <span className="rounded-full bg-slate-100 dark:bg-zinc-800 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 dark:text-zinc-300">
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
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-zinc-800/70 bg-slate-50/50 dark:bg-[#17171B]/80 px-4 py-2.5">
                        <button
                          type="button"
                          onClick={() => setInspectDraftId(null)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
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
                                ? "border-emerald-200 dark:border-emerald-500/25 bg-emerald-50 dark:bg-emerald-500/12 text-emerald-800 dark:text-emerald-300"
                                : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-900"
                            }`}
                          >
                            {selectedDraftSet.has(inspectedDraft.id) ? "Selected ✓" : "Select"}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleAddCreatedBlogToPad(inspectedDraft)}
                            className="rounded-md bg-slate-900 dark:bg-white px-2.5 py-1 text-[11px] font-medium text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200"
                          >
                            + Add to Pad
                          </button>
                          <button
                            type="button"
                            onClick={() => handleAskAiAboutDraft(inspectedDraft)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-900"
                          >
                            <MessageSquare size={11} />
                            Ask AI
                          </button>
                        </div>
                      </div>

                      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 space-y-3">
                        <span className="inline-block rounded border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] px-2 py-0.5 text-[10px] font-medium text-slate-600 dark:text-zinc-400">
                          Created Blog · v{inspectedDraft.version}
                        </span>
                        <h2 className="text-base font-bold text-slate-900 dark:text-zinc-100">
                          {inspectedDraft.title}
                        </h2>
                        <div className="border-t border-slate-100 dark:border-zinc-800/70 pt-3 whitespace-pre-wrap text-[13px] leading-relaxed text-slate-800 dark:text-zinc-200">
                          {inspectedDraft.markdown_content || "No content written in this blog yet."}
                        </div>
                      </div>
                    </div>
                  ) : inspectedArticle ? (
                    /* Full Reader for Saved Intel */
                    <div className="flex min-h-0 flex-1 flex-col">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-zinc-800/70 bg-slate-50/50 dark:bg-[#17171B]/80 px-4 py-2.5">
                        <button
                          type="button"
                          onClick={() => setInspectArticleId(null)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                        >
                          <ArrowLeft size={13} />
                          Back to List
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAddArticleToPad(inspectedArticle)}
                          className="rounded-md bg-slate-900 dark:bg-white px-2.5 py-1 text-[11px] font-medium text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200"
                        >
                          + Add to Pad
                        </button>
                      </div>

                      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 space-y-3">
                        <span className="inline-block rounded border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] px-2 py-0.5 text-[10px] font-medium text-slate-600 dark:text-zinc-400">
                          {inspectedArticle.domain}
                        </span>
                        <h2 className="text-base font-bold text-slate-900 dark:text-zinc-100">
                          {inspectedArticle.title}
                        </h2>
                        <div className="border-t border-slate-100 dark:border-zinc-800/70 pt-3 whitespace-pre-wrap text-[13px] leading-relaxed text-slate-800 dark:text-zinc-200">
                          {inspectedArticle.content_markdown || inspectedArticle.summary}
                        </div>
                      </div>
                    </div>
                  ) : (
                    /* List View: Created Blogs vs Saved Intel */
                    <div className="flex min-h-0 flex-1 flex-col">
                      <div className="border-b border-slate-100 dark:border-zinc-800/70 p-3 space-y-2.5">
                        <div className="flex items-center gap-1 rounded-md border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] p-0.5 text-[11px]">
                          <button
                            type="button"
                            onClick={() => setLibraryView("created")}
                            className={`flex-1 rounded py-1 font-medium transition-colors ${
                              libraryView === "created"
                                ? "bg-white dark:bg-[#111114] text-slate-900 dark:text-zinc-100 shadow-2xs"
                                : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                            }`}
                          >
                            Our Created Blogs ({createdDrafts.length})
                          </button>
                          <button
                            type="button"
                            onClick={() => setLibraryView("intel")}
                            className={`flex-1 rounded py-1 font-medium transition-colors ${
                              libraryView === "intel"
                                ? "bg-white dark:bg-[#111114] text-slate-900 dark:text-zinc-100 shadow-2xs"
                                : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                            }`}
                          >
                            Saved Intel ({savedArticles.length || articles.length})
                          </button>
                        </div>

                        <div className="relative">
                          <Search
                            size={13}
                            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-zinc-500"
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
                            className="h-8 w-full rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] pl-8 pr-3 text-xs text-slate-800 dark:text-zinc-200 placeholder:text-slate-400 dark:placeholder:text-zinc-500 outline-none focus:border-slate-400 dark:focus:border-zinc-600"
                          />
                        </div>
                      </div>

                      <div className="min-h-0 flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-zinc-800/80">
                        {loadingData ? (
                          <div className="p-6 text-center text-xs text-slate-500 dark:text-zinc-400">
                            Loading your created blogs...
                          </div>
                        ) : libraryView === "created" ? (
                          filteredCreatedDrafts.length === 0 ? (
                            <div className="p-6 text-center space-y-2.5">
                              <BookOpen size={22} className="mx-auto text-slate-300 dark:text-zinc-600" />
                              <p className="text-xs font-medium text-slate-700 dark:text-zinc-300">
                                No created blogs found yet
                              </p>
                              <p className="text-[11px] text-slate-500 dark:text-zinc-400 max-w-xs mx-auto">
                                Write a blog in the Blog Writing Pad and click Save Draft — your created blogs appear here so you can add them straight into your newsletter.
                              </p>
                              <Link
                                href="/blog-intelligence/create-blog"
                                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-slate-900 dark:bg-white px-3 text-xs font-medium text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200"
                              >
                                <PenSquare size={12} />
                                Open Blog Writing Pad
                              </Link>
                            </div>
                          ) : (
                            filteredCreatedDrafts.map((draft) => (
                              <div
                                key={draft.id}
                                className="p-3.5 hover:bg-slate-50/70 dark:hover:bg-zinc-900/65 dark:hover:bg-zinc-900/70 transition-colors space-y-1.5"
                              >
                                <div className="flex items-center justify-between gap-2 text-[10px]">
                                  <span className="rounded border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] px-1.5 py-0.5 font-medium text-slate-700 dark:text-zinc-300">
                                    v{draft.version} · {draft.markdown_content.split(/\s+/).filter(Boolean).length} words
                                  </span>
                                  <span className="text-slate-400 dark:text-zinc-500">
                                    {new Date(draft.updated_at).toLocaleDateString("en-IN", {
                                      day: "numeric",
                                      month: "short",
                                    })}
                                  </span>
                                </div>

                                <button
                                  type="button"
                                  onClick={() => setInspectDraftId(draft.id)}
                                  className="block w-full text-left text-xs font-semibold text-slate-900 dark:text-zinc-100 hover:underline"
                                >
                                  {draft.title}
                                </button>

                                <p className="line-clamp-2 text-[11px] leading-relaxed text-slate-500 dark:text-zinc-400">
                                  {draft.markdown_content || "No body content yet."}
                                </p>

                                <div className="flex flex-wrap items-center gap-2 pt-1">
                                  <button
                                    type="button"
                                    onClick={() => handleAddCreatedBlogToPad(draft)}
                                    className="rounded bg-slate-900 dark:bg-white px-2 py-0.5 text-[11px] font-medium text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200"
                                  >
                                    + Add to Pad
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => toggleSelectDraft(draft.id)}
                                    className={`text-[11px] font-medium ${
                                      selectedDraftSet.has(draft.id)
                                        ? "text-emerald-700 dark:text-emerald-300"
                                        : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                                    }`}
                                  >
                                    {selectedDraftSet.has(draft.id) ? "Selected ✓" : "Select"}
                                  </button>
                                  <span className="text-slate-300 dark:text-zinc-600">·</span>
                                  <button
                                    type="button"
                                    onClick={() => setInspectDraftId(draft.id)}
                                    className="text-[11px] font-medium text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                                  >
                                    Read
                                  </button>
                                  <span className="text-slate-300 dark:text-zinc-600">·</span>
                                  <button
                                    type="button"
                                    onClick={() => handleAskAiAboutDraft(draft)}
                                    className="text-[11px] font-medium text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                                  >
                                    Ask AI
                                  </button>
                                </div>
                              </div>
                            ))
                          )
                        ) : filteredIntelArticles.length === 0 ? (
                          <div className="p-6 text-center text-xs text-slate-500 dark:text-zinc-400">
                            No matching research articles.
                          </div>
                        ) : (
                          filteredIntelArticles.map((art) => (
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
                                className="block w-full text-left text-xs font-semibold text-slate-900 dark:text-zinc-100 hover:underline"
                              >
                                {art.title}
                              </button>
                              <div className="flex items-center gap-2 pt-0.5">
                                <button
                                  type="button"
                                  onClick={() => handleAddArticleToPad(art)}
                                  className="rounded bg-slate-900 dark:bg-white px-2 py-0.5 text-[11px] font-medium text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200"
                                >
                                  + Add to Pad
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setInspectArticleId(art.id)}
                                  className="text-[11px] font-medium text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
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
                  <div className="border-b border-slate-100 dark:border-zinc-800/70 bg-slate-50/70 dark:bg-[#17171B] px-4 py-2.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700 dark:text-zinc-300">
                        <Sparkles size={12} className="text-emerald-600 dark:text-emerald-400" />
                        Groq Newsletter Assistant · Help &amp; Q&amp;A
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
                          Share newsletter pad ({wordCount}w) for feedback
                        </label>
                        <label
                          className="flex cursor-pointer items-center gap-1.5 text-slate-700 dark:text-zinc-300 font-medium"
                          title="Include LinkedIn feed, People Tracker leaders, saved blogs, and founder voice memory"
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
                        <div className="rounded-lg border border-slate-200/80 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] p-3.5 text-xs leading-relaxed text-slate-600 dark:text-zinc-400">
                          Ask Groq for help while drafting your newsletter manually from{" "}
                          <strong className="text-slate-800 dark:text-zinc-200">
                            {selectedCreatedDrafts.length || Math.min(5, createdDrafts.length)} created blog(s)
                          </strong>
                          . Ask for subject lines, preheader ideas, executive summaries, or clarity feedback.
                        </div>

                        <div className="space-y-1.5">
                          <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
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
                            className={`max-w-[92%] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                              msg.role === "user"
                                ? "bg-slate-900 dark:bg-white text-white dark:text-zinc-950"
                                : "border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] text-slate-800 dark:text-zinc-200"
                            }`}
                          >
                            {msg.content}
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

                  <div className="border-t border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-3">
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
                        className="min-h-[42px] max-h-28 flex-1 resize-none rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50/50 dark:bg-[#17171B]/80 px-3 py-2 text-xs text-slate-900 dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500 outline-none focus:border-slate-400 dark:focus:border-zinc-600 focus:bg-white dark:focus:bg-[#111114]"
                      />
                      <Button
                        type="submit"
                        size="sm"
                        disabled={!chatInput.trim() || chatLoading}
                        className="h-[42px] bg-slate-900 dark:bg-white px-3 text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200"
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
                <div className="min-h-0 flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-zinc-800/80">
                  {savedNewsletters.length === 0 ? (
                    <div className="p-6 text-center space-y-1.5">
                      <Mail size={20} className="mx-auto text-slate-300 dark:text-zinc-600" />
                      <p className="text-xs font-medium text-slate-700 dark:text-zinc-300">
                        No saved newsletter editions yet
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                        Draft your newsletter from your created blogs and click Save Edition above.
                      </p>
                    </div>
                  ) : (
                    savedNewsletters.map((ed) => (
                      <div
                        key={ed.id}
                        className={`p-3.5 transition-colors ${
                          activeNewsletterId === ed.id ? "bg-slate-50 dark:bg-[#17171B]" : "hover:bg-slate-50/70 dark:hover:bg-zinc-900/65 dark:hover:bg-zinc-900/70"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-xs font-semibold text-slate-900 dark:text-zinc-100">
                              #{ed.issue_number} · {ed.subject_line}
                            </p>
                            <p className="mt-0.5 text-[11px] text-slate-500 dark:text-zinc-400">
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
        <div className="min-h-screen bg-slate-50 dark:bg-[#17171B] px-4 py-8 sm:px-6 text-xs text-slate-500 dark:text-zinc-400">
          Loading Newsletter Studio...
        </div>
      }
    >
      <CreateNewsletterStudioContent />
    </Suspense>
  );
}
