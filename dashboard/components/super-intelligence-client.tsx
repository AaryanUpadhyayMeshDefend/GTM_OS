"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowUpRight,
  Bot,
  Check,
  ChevronDown,
  Copy,
  Database,
  ExternalLink,
  FileText,
  LoaderCircle,
  Lock,
  Paperclip,
  Pencil,
  Play,
  Plus,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { MarkdownMessage } from "@/components/markdown-message";
import { Button } from "@/components/ui/button";

type TrustTier = "verified_internal" | "author_work" | "external_blog" | "external_social";

type Telemetry = {
  crawledBlogSources: number;
  crawledBlogArticles: number;
  savedBlogArticles: number;
  createdBlogDrafts: number;
  createdNewsletters: number;
  linkedinFeedPosts: number;
  linkedinSavedPosts: number;
  peopleTargets: number;
  peoplePosts: number;
  founderKnowledgeChunks: number;
  filledMemoryDocs: number;
  linkedinDraftsApproved: number;
  latestPeopleRunStatus: string | null;
  latestBlogSyncAt: string | null;
  cyberIncidents?: number;
  savedIncidents?: number;
  activeOutreachLocks?: number;
  teamCollections?: number;
  ragMode?: string;
  ragSummary?: string;
  activeModel?: string;
};

type KnowledgeHit = {
  entityType: string;
  entityId: string;
  trustTier: TrustTier;
  title: string;
  sourceLabel: string;
  url: string;
  snippet: string;
  publishedAt?: string | null;
  score?: number;
};

type Citation = {
  entityType: string;
  entityId: string;
  trustTier: TrustTier;
  title: string;
  sourceLabel: string;
  url: string;
};

type SuperMessage = {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  authorOid?: string;
  authorName?: string;
  model?: string;
  ragMode?: string;
  latencyMs?: number;
  citations?: Citation[];
  retrievedSources?: KnowledgeHit[];
  createdAt: string;
};

type SuperAction = {
  id: string;
  tool: string;
  args: Record<string, unknown>;
  reason: string;
  status: "pending" | "executing" | "succeeded" | "failed" | "rejected";
  result?: { summary?: string; targetRoute?: string; error?: string } | null;
  created_at: string;
};

type SessionSummary = {
  id: string;
  title: string;
  scopes: string[];
  status: string;
  visibility?: "team" | "private";
  owner_oid?: string;
  owner_name?: string;
  messageCount?: number;
  updated_at: string;
};

type PendingSuperAttachment = {
  name: string;
  mimeType: string;
  size: number;
  contentBase64: string;
};

type MeUser = {
  oid: string;
  name: string;
  email: string;
  roles: string[];
};

const ADMIN_APPROVER_ONLY_TOOLS = new Set([
  "upsert_knowledge_doc",
  "add_writing_rule",
  "save_founder_memory",
  "sync_blog_sources",
  "retry_people_tracker",
]);

async function readSuperFileAsBase64(file: File): Promise<PendingSuperAttachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const raw = typeof reader.result === "string" ? reader.result : "";
      const b64 = raw.includes(",") ? raw.split(",")[1] : raw;
      resolve({
        name: file.name,
        mimeType: file.type || "application/octet-stream",
        size: file.size,
        contentBase64: b64,
      });
    };
    reader.onerror = () => reject(new Error(`Could not read file ${file.name}`));
    reader.readAsDataURL(file);
  });
}

const scopeOptions: Array<{ id: string; label: string }> = [
  { id: "all", label: "All Knowledge" },
  { id: "incidents", label: "Cyber Incidents" },
  { id: "rfps", label: "RFP Radar" },
  { id: "hiring", label: "Hiring Radar" },
  { id: "blogs", label: "Web & Competitor Blogs" },
  { id: "founder_truth", label: "Founder Truth" },
  { id: "linkedin", label: "LinkedIn Feed" },
  { id: "people", label: "People Tracker" },
  { id: "created_blogs", label: "Created Blogs" },
  { id: "newsletters", label: "Newsletters" },
  { id: "linkedin_drafts", label: "LinkedIn Drafts" },
];

const trustStyles: Record<TrustTier, { label: string; cls: string }> = {
  verified_internal: {
    label: "Internal Truth",
    cls: "border-emerald-200 bg-emerald-50 text-emerald-800",
  },
  author_work: {
    label: "Your Work",
    cls: "border-indigo-200 bg-indigo-50 text-indigo-800",
  },
  external_blog: {
    label: "External Blog",
    cls: "border-sky-200 bg-sky-50 text-sky-800",
  },
  external_social: {
    label: "Market Signal",
    cls: "border-slate-200 bg-slate-100 text-slate-700",
  },
};

const starterCommands = [
  "Summarize the biggest themes across recent Rubrik & Commvault blogs vs our LinkedIn signals.",
  "Summarize the last 7 days critical cyber incidents, outreach sensitivity, and active 14d claims.",
  "Compare what we have in Created Blogs vs our internal MeshDefend Knowledge Base on business recovery readiness.",
  "Create a new blog draft outline synthesizing recent ransomware trends with MeshDefend truth.",
];

async function superApi<T>(url: string, init?: RequestInit): Promise<T> {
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

export function SuperIntelligenceConsole({
  mode = "page",
  onNavigate,
}: {
  mode?: "page" | "drawer";
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const [me, setMe] = useState<MeUser | null>(null);
  const [telemetry, setTelemetry] = useState<Telemetry | null>(null);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [threadFilter, setThreadFilter] = useState<"all" | "team" | "private">("all");
  const [threadVisibility, setThreadVisibility] = useState<"team" | "private">("team");
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<SuperMessage[]>([]);
  const [actions, setActions] = useState<SuperAction[]>([]);
  const [selectedScopes, setSelectedScopes] = useState<string[]>(["all"]);

  const [consoleView, setConsoleView] = useState<"chat" | "search">("chat");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchHits, setSearchHits] = useState<KnowledgeHit[]>([]);
  const [searching, setSearching] = useState(false);

  const [input, setInput] = useState("");
  const [attachments, setAttachments] = useState<PendingSuperAttachment[]>([]);
  const [sending, setSending] = useState(false);
  const [streamStatus, setStreamStatus] = useState<string>("");
  const [streamingText, setStreamingText] = useState<string>("");
  const [streamingSources, setStreamingSources] = useState<KnowledgeHit[]>([]);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  const [editingActionId, setEditingActionId] = useState<string | null>(null);
  const [actionEdits, setActionEdits] = useState<Record<string, Record<string, string>>>({});
  const [expandedContextMsgIds, setExpandedContextMsgIds] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [companyName, setCompanyName] = useState("MeshDefend");
  const [dynamicStarters, setDynamicStarters] = useState<string[]>(starterCommands);

  const threadEndRef = useRef<HTMLDivElement | null>(null);
  const attachFileRef = useRef<HTMLInputElement | null>(null);
  const deepLinkInitRef = useRef<boolean>(false);

  const isPrivileged = Boolean(me?.roles?.some((r) => r === "admin" || r === "approver"));
  const isViewerOnly = Boolean(me && !me.roles?.some((r) => r === "admin" || r === "approver" || r === "member"));

  useEffect(() => {
    if (typeof window === "undefined") return;
    const initialQ = new URLSearchParams(window.location.search).get("q")?.trim();
    if (initialQ) {
      deepLinkInitRef.current = true;
      setInput((prev) => prev || initialQ);
      setActiveSessionId(null);
      setMessages([]);
      setActions([]);
      if (/incident|breach|ransomware|victim|attack|cyber/i.test(initialQ)) {
        setSelectedScopes(["incidents", "founder_truth"]);
      }
    }
  }, []);

  const loadBootstrap = useCallback(async () => {
    try {
      const [telRes, sessRes, brainRes, meRes] = await Promise.all([
        superApi<{ telemetry: Telemetry; recentKnowledge: KnowledgeHit[] }>(
          "/api/super-intelligence/telemetry",
        ),
        superApi<{ sessions: SessionSummary[] }>("/api/super-intelligence/sessions"),
        fetch("/api/knowledge-brain", { cache: "no-store" })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
        fetch("/api/me", { cache: "no-store" })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
      ]);
      if (meRes?.user) {
        setMe(meRes.user);
      }
      if (brainRes?.brain?.brand?.companyName) {
        setCompanyName(String(brainRes.brain.brand.companyName));
      }
      if (Array.isArray(brainRes?.brain?.frameworks)) {
        const siPresets = brainRes.brain.frameworks
          .filter((f: any) => f.kind === "preset" && f.isActive && f.metadata?.surface === "super_intelligence" && f.skeleton)
          .map((f: any) => String(f.skeleton));
        if (siPresets.length > 0) setDynamicStarters(siPresets);
      }
      setTelemetry(telRes.telemetry);
      setSearchHits(telRes.recentKnowledge || []);
      const list = sessRes.sessions || [];
      setSessions(list);
      if (list.length > 0 && !activeSessionId && !deepLinkInitRef.current) {
        setActiveSessionId(list[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to initialize Super Intelligence.");
    }
  }, [activeSessionId]);

  useEffect(() => {
    void loadBootstrap();
  }, [loadBootstrap]);

  const loadSessionDetail = useCallback(async (sessionId: string) => {
    try {
      const data = await superApi<{
        session: { id: string; messages: SuperMessage[]; scopes: string[]; visibility?: "team" | "private" };
        actions: SuperAction[];
      }>(`/api/super-intelligence/sessions/${encodeURIComponent(sessionId)}`);
      setMessages(data.session.messages || []);
      setActions(data.actions || []);
      if (data.session.visibility) {
        setThreadVisibility(data.session.visibility);
      }
      if (Array.isArray(data.session.scopes) && data.session.scopes.length) {
        setSelectedScopes(data.session.scopes);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load conversation.");
    }
  }, []);

  useEffect(() => {
    if (activeSessionId) {
      void loadSessionDetail(activeSessionId);
    } else {
      setMessages([]);
      setActions([]);
    }
  }, [activeSessionId, loadSessionDetail]);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [messages.length, actions.length, sending, streamingText]);

  const activeSessionMeta = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) ?? null,
    [sessions, activeSessionId],
  );

  const visibleSessions = useMemo(() => {
    if (threadFilter === "all") return sessions;
    return sessions.filter((s) => (s.visibility ?? "private") === threadFilter);
  }, [sessions, threadFilter]);

  const createNewSession = async (vis: "team" | "private" = threadVisibility) => {
    setError(null);
    deepLinkInitRef.current = false;
    const res = await superApi<{ session: SessionSummary }>("/api/super-intelligence/sessions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: vis === "team" ? "Team Intelligence Thread" : "Private Intelligence Thread",
        scopes: selectedScopes,
        visibility: vis,
      }),
    });
    setSessions((prev) => [res.session, ...prev]);
    setActiveSessionId(res.session.id);
    setMessages([]);
    setActions([]);
  };

  const toggleActiveSessionVisibility = async () => {
    if (!activeSessionId || !activeSessionMeta) return;
    const nextVis: "team" | "private" = activeSessionMeta.visibility === "team" ? "private" : "team";
    try {
      const res = await superApi<{ session: SessionSummary }>(
        `/api/super-intelligence/sessions/${encodeURIComponent(activeSessionId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ visibility: nextVis }),
        },
      );
      setThreadVisibility(nextVis);
      setSessions((prev) =>
        prev.map((s) => (s.id === activeSessionId ? { ...s, visibility: res.session.visibility } : s)),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update thread visibility.");
    }
  };

  const deleteSession = async (id: string) => {
    await superApi(`/api/super-intelligence/sessions/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
    setSessions((prev) => prev.filter((s) => s.id !== id));
    if (activeSessionId === id) {
      setActiveSessionId(null);
      setMessages([]);
      setActions([]);
    }
  };

  const toggleScope = (scopeId: string) => {
    if (scopeId === "all") {
      setSelectedScopes(["all"]);
      return;
    }
    setSelectedScopes((prev) => {
      const clean = prev.filter((s) => s !== "all");
      const next = clean.includes(scopeId)
        ? clean.filter((s) => s !== scopeId)
        : [...clean, scopeId];
      return next.length === 0 ? ["all"] : next;
    });
  };

  const handleAttachFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    setError(null);
    try {
      const loaded = await Promise.all(Array.from(files).slice(0, 6).map(readSuperFileAsBase64));
      setAttachments((prev) => [...prev, ...loaded].slice(0, 6));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to attach file.");
    }
  };

  async function streamTurn(
    sid: string,
    payload: Record<string, unknown>,
  ): Promise<{
    session: { id: string; title: string; messages: SuperMessage[] };
    actions: SuperAction[];
    telemetry: Telemetry;
  }> {
    const res = await fetch(`/api/super-intelligence/sessions/${encodeURIComponent(sid)}/messages/stream`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      cache: "no-store",
      body: JSON.stringify(payload),
    });

    const contentType = res.headers.get("content-type") || "";
    if (!res.ok || !contentType.includes("text/event-stream") || !res.body) {
      // Fall back cleanly to synchronous JSON endpoint if streaming route/proxy fails
      return superApi(`/api/super-intelligence/sessions/${encodeURIComponent(sid)}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let finalPayload: {
      session: { id: string; title: string; messages: SuperMessage[] };
      actions: SuperAction[];
      telemetry: Telemetry;
    } | null = null;
    let streamError: string | null = null;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split("\n\n");
      buffer = blocks.pop() ?? "";

      for (const block of blocks) {
        const lines = block.split("\n");
        let evtName = "message";
        const dataLines: string[] = [];
        for (const line of lines) {
          if (line.startsWith("event:")) evtName = line.slice(6).trim();
          else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
        }
        if (dataLines.length === 0) continue;
        let parsed: any = null;
        try {
          parsed = JSON.parse(dataLines.join("\n"));
        } catch {
          continue;
        }
        if (evtName === "status" && typeof parsed?.message === "string") {
          setStreamStatus(parsed.message);
        } else if (evtName === "sources") {
          if (Array.isArray(parsed?.sources)) setStreamingSources(parsed.sources);
          if (parsed?.telemetry) setTelemetry(parsed.telemetry);
        } else if (evtName === "delta" && typeof parsed?.text === "string") {
          setStreamingText((prev) => prev + parsed.text);
        } else if (evtName === "error") {
          streamError = parsed?.error || "Super Intelligence streaming error.";
        } else if (evtName === "done") {
          finalPayload = parsed;
        }
      }
    }

    if (streamError) {
      throw new Error(streamError);
    }
    if (!finalPayload) {
      return superApi(`/api/super-intelligence/sessions/${encodeURIComponent(sid)}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    }
    return finalPayload;
  }

  const handleSend = async (overrideText?: string) => {
    const text = (overrideText ?? input).trim();
    const pendingFiles = overrideText ? [] : attachments;
    if ((!text && pendingFiles.length === 0) || sending) return;
    setSending(true);
    setError(null);
    setStreamStatus("Initializing Super Intelligence...");
    setStreamingText("");
    setStreamingSources([]);
    deepLinkInitRef.current = false;

    const previewContent = [
      text,
      ...pendingFiles.map((f) => `📎 ${f.name} (${Math.max(1, Math.round(f.size / 1024))} KB)`),
    ]
      .filter(Boolean)
      .join("\n\n");

    const optimisticUser: SuperMessage = {
      id: `opt-${Date.now()}`,
      role: "user",
      content: previewContent,
      authorName: me?.name,
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticUser]);
    if (!overrideText) {
      setInput("");
      setAttachments([]);
    }

    try {
      let sid = activeSessionId;
      if (!sid) {
        const created = await superApi<{ session: SessionSummary }>(
          "/api/super-intelligence/sessions",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              title: (text || pendingFiles[0]?.name || "Attached Knowledge").slice(0, 68),
              scopes: selectedScopes,
              visibility: threadVisibility,
            }),
          },
        );
        sid = created.session.id;
        setActiveSessionId(sid);
        setSessions((prev) => [created.session, ...prev]);
      }

      const res = await streamTurn(sid, {
        text,
        attachments: pendingFiles.map((f) => ({
          name: f.name,
          mimeType: f.mimeType,
          contentBase64: f.contentBase64,
        })),
        scopes: selectedScopes,
        pageContext: { pathname },
      });

      setMessages(res.session.messages || []);
      setActions(res.actions || []);
      if (res.telemetry) setTelemetry(res.telemetry);
      setSessions((prev) =>
        prev.map((s) =>
          s.id === res.session.id
            ? { ...s, title: res.session.title, updated_at: new Date().toISOString() }
            : s,
        ),
      );
    } catch (err) {
      setMessages((prev) => prev.filter((m) => m.id !== optimisticUser.id));
      if (!overrideText && text) setInput((curr) => curr || text);
      if (!overrideText && pendingFiles.length) {
        setAttachments((curr) => (curr.length ? curr : pendingFiles));
      }
      setError(err instanceof Error ? err.message : "Super Intelligence failed to respond.");
    } finally {
      setSending(false);
      setStreamStatus("");
      setStreamingText("");
      setStreamingSources([]);
    }
  };

  const handleActionDecision = async (actionId: string, decision: "approve" | "reject") => {
    if (!activeSessionId || actionBusyId) return;
    setActionBusyId(actionId);
    setError(null);
    try {
      const editedArgs = decision === "approve" ? actionEdits[actionId] : undefined;
      const res = await superApi<{
        action: SuperAction;
        session: { messages: SuperMessage[] };
        actions: SuperAction[];
      }>(`/api/super-intelligence/sessions/${encodeURIComponent(activeSessionId)}/actions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          actionId,
          decision,
          ...(editedArgs && Object.keys(editedArgs).length > 0 ? { editedArgs } : {}),
        }),
      });
      setActions(res.actions || []);
      setEditingActionId((prev) => (prev === actionId ? null : prev));
      if (res.session?.messages) setMessages(res.session.messages);
      if (decision === "approve") {
        void superApi<{ telemetry: Telemetry }>("/api/super-intelligence/telemetry")
          .then((t) => t.telemetry && setTelemetry(t.telemetry))
          .catch(() => {});
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action execution failed.");
    } finally {
      setActionBusyId(null);
    }
  };

  const runKnowledgeSearch = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setSearching(true);
    setError(null);
    try {
      const res = await superApi<{ hits: KnowledgeHit[] }>(
        `/api/super-intelligence/search?q=${encodeURIComponent(searchQuery)}&scopes=${encodeURIComponent(selectedScopes.join(","))}`,
      );
      setSearchHits(res.hits || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unified search failed.");
    } finally {
      setSearching(false);
    }
  };

  const totalRecords = useMemo(() => {
    if (!telemetry) return 0;
    return (
      telemetry.crawledBlogArticles +
      (telemetry.cyberIncidents ?? 0) +
      telemetry.createdBlogDrafts +
      telemetry.createdNewsletters +
      telemetry.linkedinFeedPosts +
      telemetry.peoplePosts +
      telemetry.founderKnowledgeChunks +
      telemetry.linkedinDraftsApproved
    );
  }, [telemetry]);

  const editableFieldsForAction = (act: SuperAction): Array<{ key: string; label: string; multiline?: boolean }> => {
    if (act.tool === "create_blog_draft") {
      return [
        { key: "title", label: "Draft Title" },
        { key: "markdown_content", label: "Outline / Markdown", multiline: true },
      ];
    }
    if (act.tool === "queue_linkedin_post") {
      return [{ key: "prompt", label: "Studio Prompt", multiline: true }];
    }
    if (act.tool === "claim_outreach_lock") {
      return [
        { key: "company", label: "Company Name" },
        { key: "note", label: "Claim Note" },
      ];
    }
    if (act.tool === "create_newsletter_edition") {
      return [
        { key: "subject_line", label: "Subject Line" },
        { key: "preview_text", label: "Preview Text" },
      ];
    }
    if (act.tool === "add_to_collection") {
      return [
        { key: "collectionName", label: "Campaign Name" },
        { key: "note", label: "Note" },
      ];
    }
    return [];
  };

  return (
    <div
      className={
        mode === "page"
          ? "min-h-screen bg-[#F9FAFB] px-4 py-5 sm:px-6 lg:px-8"
          : "flex h-full flex-col bg-white"
      }
    >
      <div className={mode === "page" ? "mx-auto max-w-[1600px] space-y-4" : "flex h-full flex-col"}>
        {/* Top Bar (Page Mode) */}
        {mode === "page" && (
          <header className="space-y-3 border-b border-slate-200/80 pb-4">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 text-xs text-slate-500">
                  <span>Command Center</span>
                  <span className="text-slate-300">/</span>
                  <span className="font-medium text-slate-800">Super Intelligence</span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-2.5">
                  <h1 className="text-[22px] font-semibold tracking-tight text-slate-900">
                    {companyName} Super Intelligence
                  </h1>
                  <span
                    title={telemetry?.ragSummary || "Groq Multi-Query FTS + pg_trgm + Full Dossier Hydration"}
                    className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200/80 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700"
                  >
                    <Sparkles size={11} />
                    Groq Multi-Query RAG · {totalRecords.toLocaleString()} Indexed Records
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-slate-500 max-w-3xl">
                  Streamed cross-workspace AI across {telemetry?.cyberIncidents?.toLocaleString() ?? "all"} cyber incidents, outreach locks, competitor blogs, created blogs, newsletters, LinkedIn corpus, People Tracker &amp; Brand Brain.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs shadow-[0_1px_2px_rgba(15,23,42,0.02)]">
                  <button
                    type="button"
                    onClick={() => setConsoleView("chat")}
                    className={`rounded-md px-3 py-1 font-medium transition-colors ${
                      consoleView === "chat"
                        ? "bg-[#EEF2FF] text-[#4F46E5]"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    AI Orchestrator
                  </button>
                  <button
                    type="button"
                    onClick={() => setConsoleView("search")}
                    className={`rounded-md px-3 py-1 font-medium transition-colors ${
                      consoleView === "search"
                        ? "bg-[#EEF2FF] text-[#4F46E5]"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    Knowledge Explorer
                  </button>
                </div>

                <Button
                  size="sm"
                  onClick={() => void createNewSession(threadVisibility)}
                  className="h-8 gap-1.5 bg-slate-950 text-xs text-white hover:bg-slate-800"
                >
                  <Plus size={13} />
                  New Thread
                </Button>
              </div>
            </div>

            {/* Telemetry Bar */}
            {telemetry && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                <span className="font-medium text-slate-700">
                  {(telemetry.cyberIncidents ?? 0).toLocaleString()} cyber incidents
                  <span className="font-normal text-slate-400"> ({telemetry.savedIncidents ?? 0} saved)</span>
                </span>
                <span className="text-slate-300">·</span>
                <span className="font-medium text-slate-700">
                  {telemetry.crawledBlogArticles} blogs
                  <span className="font-normal text-slate-400"> ({telemetry.crawledBlogSources} sources)</span>
                </span>
                <span className="text-slate-300">·</span>
                <span>{telemetry.createdBlogDrafts} created blogs</span>
                <span className="text-slate-300">·</span>
                <span>
                  {telemetry.linkedinFeedPosts} LinkedIn
                  <span className="text-slate-400"> ({telemetry.linkedinSavedPosts} saved)</span>
                </span>
                <span className="text-slate-300">·</span>
                <span>
                  {telemetry.peoplePosts} leader posts
                  <span className="font-normal text-slate-400"> ({telemetry.peopleTargets} profiles)</span>
                </span>
                <span className="text-slate-300">·</span>
                <span>{telemetry.founderKnowledgeChunks} KB chunks</span>
                <span className="text-slate-300">·</span>
                <span>{telemetry.activeOutreachLocks ?? 0} 14d claims</span>
                <span className="text-slate-300">·</span>
                <span>{telemetry.teamCollections ?? 0} campaigns</span>
              </div>
            )}
          </header>
        )}

        {/* Multi-Scope Pill Bar (Active across Explorer, Drawer AND Chat Mode) */}
        <div
          className={`flex flex-wrap items-center gap-1.5 ${
            mode === "drawer" ? "border-b border-slate-200 bg-slate-50/70 px-4 py-2" : ""
          }`}
        >
          <span className="text-[11px] font-medium text-slate-500 mr-1">
            <Database size={11} className="inline mr-1 text-slate-400" />
            Scopes:
          </span>
          {scopeOptions.map((s) => {
            const active = selectedScopes.includes(s.id);
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => toggleScope(s.id)}
                className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                  active
                    ? "border-slate-900 bg-slate-900 text-white"
                    : "border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900"
                }`}
              >
                {s.label}
              </button>
            );
          })}
        </div>

        {/* Main Workspace Grid */}
        {consoleView === "search" && mode === "page" ? (
          <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 shadow-2xs">
            <form onSubmit={runKnowledgeSearch} className="flex gap-2">
              <div className="relative flex-1">
                <Search
                  size={14}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Instant federated search across 9,200+ incidents, blogs, created drafts, LinkedIn, People Tracker & Brand Brain..."
                  className="h-9 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 text-xs text-slate-900 outline-none focus:border-slate-400"
                />
              </div>
              <Button
                type="submit"
                disabled={searching}
                className="h-9 bg-slate-900 px-4 text-xs text-white hover:bg-slate-800"
              >
                {searching ? "Searching..." : "Search All Data"}
              </Button>
            </form>

            <div className="divide-y divide-slate-100">
              {searchHits.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-500">
                  No matching records across the selected scopes.
                </p>
              ) : (
                searchHits.map((hit) => {
                  const style = trustStyles[hit.trustTier] || trustStyles.external_social;
                  return (
                    <div key={`${hit.entityType}:${hit.entityId}`} className="py-3 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${style.cls}`}
                        >
                          {style.label}
                        </span>
                        <span className="text-[11px] font-medium text-slate-600">
                          {hit.sourceLabel}
                        </span>
                        {hit.publishedAt && (
                          <span className="text-[10px] text-slate-400">
                            {new Date(hit.publishedAt).toLocaleDateString("en-IN", {
                              day: "numeric",
                              month: "short",
                              year: "numeric",
                            })}
                          </span>
                        )}
                      </div>

                      <div className="flex items-start justify-between gap-3">
                        <p className="text-xs font-semibold text-slate-900">{hit.title}</p>
                        {hit.url && (
                          hit.url.startsWith("/") ? (
                            <Link
                              href={hit.url}
                              className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-slate-700 hover:text-slate-950"
                            >
                              Open <ArrowUpRight size={12} />
                            </Link>
                          ) : (
                            <a
                              href={hit.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-slate-900"
                            >
                              Source <ExternalLink size={11} />
                            </a>
                          )
                        )}
                      </div>

                      <p className="text-xs leading-relaxed text-slate-600 line-clamp-3">
                        {hit.snippet}
                      </p>
                    </div>
                  );
                })
              )}
            </div>
          </section>
        ) : (
          <div
            className={
              mode === "page"
                ? "grid gap-4 lg:grid-cols-[270px_minmax(0,1fr)] items-start"
                : "flex min-h-0 flex-1 flex-col"
            }
          >
            {/* Left Thread History (Page Mode) */}
            {mode === "page" && (
              <aside className="rounded-xl border border-slate-200 bg-white p-3 space-y-2.5 shadow-2xs lg:sticky lg:top-4 lg:max-h-[calc(100vh-13rem)] overflow-y-auto">
                <div className="flex items-center justify-between px-1">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Conversations
                  </span>
                  <button
                    type="button"
                    onClick={() => void createNewSession(threadVisibility)}
                    className="text-[11px] font-medium text-slate-700 hover:text-slate-950"
                  >
                    + New
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-0.5 text-[10px] font-medium">
                  {(["all", "team", "private"] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setThreadFilter(f)}
                      className={`rounded py-1 capitalize transition ${
                        threadFilter === f ? "bg-white text-slate-900 shadow-2xs" : "text-slate-500 hover:text-slate-800"
                      }`}
                    >
                      {f}
                    </button>
                  ))}
                </div>

                {visibleSessions.length === 0 ? (
                  <p className="px-2 py-4 text-xs text-slate-500">
                    Start typing below to create your first {threadVisibility === "team" ? "team" : "private"} thread.
                  </p>
                ) : (
                  <div className="space-y-1">
                    {visibleSessions.map((s) => (
                      <div
                        key={s.id}
                        className={`group flex items-center justify-between gap-1 rounded-lg px-2.5 py-2 text-xs transition-colors ${
                          activeSessionId === s.id
                            ? "bg-slate-900 text-white"
                            : "text-slate-700 hover:bg-slate-100"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            deepLinkInitRef.current = false;
                            setActiveSessionId(s.id);
                          }}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="flex items-center gap-1.5">
                            {s.visibility === "team" ? (
                              <Users size={11} className={activeSessionId === s.id ? "text-emerald-300 shrink-0" : "text-emerald-600 shrink-0"} />
                            ) : (
                              <Lock size={11} className={activeSessionId === s.id ? "text-slate-300 shrink-0" : "text-slate-400 shrink-0"} />
                            )}
                            <p className="truncate font-medium">{s.title}</p>
                          </div>
                          <p
                            className={`text-[10px] truncate ${
                              activeSessionId === s.id ? "text-slate-300" : "text-slate-400"
                            }`}
                          >
                            {s.owner_name ? `${s.owner_name} · ` : ""}
                            {new Date(s.updated_at).toLocaleDateString("en-IN", {
                              day: "numeric",
                              month: "short",
                            })}
                          </p>
                        </button>
                        <button
                          type="button"
                          onClick={() => void deleteSession(s.id)}
                          aria-label={`Delete ${s.title}`}
                          className={`opacity-0 group-hover:opacity-100 rounded p-1 transition-opacity ${
                            activeSessionId === s.id
                              ? "text-slate-300 hover:text-white"
                              : "text-slate-400 hover:text-red-600"
                          }`}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </aside>
            )}

            {/* Main Chat + Agent Execution Panel */}
            <section
              className={`flex flex-col rounded-2xl border border-slate-200/90 bg-white overflow-hidden shadow-xs ${
                mode === "page" ? "h-[calc(100vh-13rem)] min-h-[540px]" : "min-h-0 flex-1 rounded-none border-0 shadow-none"
              }`}
            >
              {/* Thread Visibility Bar */}
              <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/70 px-4 py-2 text-[11px]">
                <div className="flex items-center gap-2 text-slate-600">
                  {threadVisibility === "team" ? (
                    <>
                      <Users size={12} className="text-emerald-600" />
                      <span className="font-medium text-slate-800">Team Shared Thread</span>
                      <span className="text-slate-400">· @meshdefend.ai members can view &amp; collaborate</span>
                    </>
                  ) : (
                    <>
                      <Lock size={12} className="text-slate-500" />
                      <span className="font-medium text-slate-800">Private Thread</span>
                      <span className="text-slate-400">· visible only to you</span>
                    </>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (activeSessionId) {
                      void toggleActiveSessionVisibility();
                    } else {
                      setThreadVisibility((prev) => (prev === "team" ? "private" : "team"));
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[10px] font-medium text-slate-700 hover:border-slate-300 hover:text-slate-950"
                >
                  Switch to {threadVisibility === "team" ? "Private" : "Team Shared"}
                </button>
              </div>

              {/* Messages + Actions Thread */}
              <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
                {messages.length === 0 && !sending ? (
                  <div className="py-4 space-y-4">
                    <div className="rounded-xl border border-slate-200/80 bg-slate-50 p-4 space-y-2">
                      <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                        <Bot size={15} />
                        Groq Multi-Query Super Intelligence Ready
                      </div>
                      <p className="text-xs leading-relaxed text-slate-600">
                        Runs concept-expanded search across 9,200+ cyber incidents, active outreach locks, competitor blogs, created blogs, newsletters, LinkedIn corpus, People Tracker, and Shared Brand Brain — with live streaming, full dossier hydration, and 13 executable workflow tools.
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                        Command &amp; Research Starters
                      </span>
                      <div className="grid gap-2 sm:grid-cols-2">
                        {dynamicStarters.map((cmd) => (
                          <button
                            key={cmd}
                            type="button"
                            onClick={() => void handleSend(cmd)}
                            className="rounded-lg border border-slate-200 bg-white p-3 text-left text-xs text-slate-700 hover:border-slate-400 hover:bg-slate-50 transition-colors"
                          >
                            {cmd}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                ) : (
                  messages.map((msg) => (
                    <div
                      key={msg.id}
                      className={`flex flex-col ${
                        msg.role === "user" ? "items-end" : "items-start"
                      }`}
                    >
                      {msg.role === "user" && msg.authorName && (
                        <span className="mb-1 px-1 text-[10px] font-medium text-slate-500">
                          {msg.authorName}
                        </span>
                      )}

                      <div
                        className={
                          msg.role === "user"
                            ? "max-w-[85%] rounded-2xl bg-slate-900 px-4 py-2.5 text-[13px] leading-relaxed text-white whitespace-pre-wrap shadow-2xs"
                            : "w-full max-w-[94%] rounded-2xl border border-slate-200/90 bg-white px-4 py-3.5 shadow-2xs"
                        }
                      >
                        {msg.role === "assistant" ? (
                          <MarkdownMessage content={msg.content} />
                        ) : (
                          msg.content
                        )}
                      </div>

                      {msg.role === "assistant" && (
                        <div className="mt-1.5 w-full max-w-[92%] space-y-2">
                          {msg.citations && msg.citations.length > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                              {msg.citations.map((c, idx) => {
                                const badge = trustStyles[c.trustTier] || trustStyles.external_social;
                                const content = (
                                  <span
                                    className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-medium ${badge.cls}`}
                                    title={`${badge.label} · ${c.sourceLabel}`}
                                  >
                                    <span>{badge.label}:</span>
                                    <span className="max-w-[180px] truncate">{c.title}</span>
                                    {c.url && <ArrowUpRight size={10} />}
                                  </span>
                                );
                                if (!c.url) return <span key={idx}>{content}</span>;
                                return c.url.startsWith("/") ? (
                                  <Link key={idx} href={c.url} onClick={onNavigate}>
                                    {content}
                                  </Link>
                                ) : (
                                  <a
                                    key={idx}
                                    href={c.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                  >
                                    {content}
                                  </a>
                                );
                              })}
                            </div>
                          )}

                          {msg.retrievedSources && msg.retrievedSources.length > 0 && (
                            <div className="rounded-lg border border-slate-200/80 bg-slate-50/70">
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedContextMsgIds((prev) => ({
                                    ...prev,
                                    [msg.id]: !prev[msg.id],
                                  }))
                                }
                                className="flex w-full items-center justify-between px-3 py-1.5 text-[11px] font-medium text-slate-600 hover:text-slate-900"
                              >
                                <span>
                                  Retrieved RAG Sources ({msg.retrievedSources.length})
                                  {msg.latencyMs ? ` · ${(msg.latencyMs / 1000).toFixed(1)}s` : ""}
                                </span>
                                <ChevronDown
                                  size={13}
                                  className={`transition-transform ${expandedContextMsgIds[msg.id] ? "rotate-180" : ""}`}
                                />
                              </button>
                              {expandedContextMsgIds[msg.id] && (
                                <div className="divide-y divide-slate-200/60 border-t border-slate-200/70 px-3 py-2 space-y-2 max-h-64 overflow-y-auto">
                                  {msg.retrievedSources.map((src, sIdx) => {
                                    const badge = trustStyles[src.trustTier] || trustStyles.external_social;
                                    return (
                                      <div key={`${src.entityId}-${sIdx}`} className="pt-2 first:pt-0 text-[11px] space-y-0.5">
                                        <div className="flex flex-wrap items-center gap-1.5">
                                          <span className={`rounded border px-1.5 py-0.2 text-[9px] font-medium ${badge.cls}`}>
                                            {badge.label}
                                          </span>
                                          <span className="font-semibold text-slate-800">{src.title}</span>
                                          <span className="text-[10px] text-slate-400">({src.sourceLabel})</span>
                                        </div>
                                        <p className="text-[11px] leading-snug text-slate-600 line-clamp-2">
                                          {src.snippet}
                                        </p>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          )}

                          <div className="flex items-center gap-2 px-1 text-[10px] text-slate-400">
                            <span>
                              Groq Super Intelligence
                              {msg.model ? ` · ${msg.model}` : ""}
                            </span>
                            <button
                              type="button"
                              onClick={async () => {
                                await navigator.clipboard.writeText(msg.content);
                                setCopiedMsgId(msg.id);
                                setTimeout(() => setCopiedMsgId(null), 1500);
                              }}
                              className="inline-flex items-center gap-1 hover:text-slate-700"
                            >
                              {copiedMsgId === msg.id ? (
                                <>
                                  <Check size={10} className="text-emerald-600" />
                                  Copied
                                </>
                              ) : (
                                <>
                                  <Copy size={10} />
                                  Copy
                                </>
                              )}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))
                )}

                {/* Live Streaming Assistant Draft */}
                {sending && (
                  <div className="flex flex-col items-start space-y-2">
                    <div className="flex items-center gap-2 text-xs text-slate-500">
                      <LoaderCircle size={13} className="animate-spin" />
                      <span>{streamStatus || "Synthesizing with Groq..."}</span>
                      {streamingSources.length > 0 && (
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-700">
                          {streamingSources.length} sources retrieved
                        </span>
                      )}
                    </div>
                    {streamingText && (
                      <div className="w-full max-w-[94%] rounded-2xl border border-slate-200/90 bg-white px-4 py-3.5 shadow-2xs">
                        <MarkdownMessage content={streamingText} />
                      </div>
                    )}
                  </div>
                )}

                {/* Proposed & Executed Agent Command Cards */}
                {actions.length > 0 && (
                  <div className="space-y-2 border-t border-slate-100 pt-3">
                    <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Command Actions ({actions.length})
                    </span>
                    {actions.map((act) => {
                      const title =
                        typeof act.args?._actionTitle === "string"
                          ? act.args._actionTitle
                          : typeof act.args?.title === "string"
                            ? act.args.title
                            : act.tool.replaceAll("_", " ");
                      const visibleArgs = Object.fromEntries(
                        Object.entries(act.args || {}).filter(([k]) => k !== "_actionTitle"),
                      );
                      const requiresAdminApprover = ADMIN_APPROVER_ONLY_TOOLS.has(act.tool);
                      const blockedByRole = isViewerOnly || (requiresAdminApprover && !isPrivileged);
                      const editFields = editableFieldsForAction(act);
                      const currentEdit = actionEdits[act.id] ?? {};

                      return (
                        <div
                          key={act.id}
                          className={`rounded-lg border p-3.5 text-xs space-y-2 ${
                            act.status === "succeeded"
                              ? "border-emerald-200 bg-emerald-50/50"
                              : act.status === "failed"
                                ? "border-red-200 bg-red-50/50"
                                : act.status === "rejected"
                                  ? "border-slate-200 bg-slate-50 opacity-70"
                                  : "border-amber-200 bg-amber-50/50"
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <ShieldCheck size={14} className="text-slate-700" />
                              <span className="font-semibold text-slate-900">{title}</span>
                              <span className="rounded bg-white/80 border border-slate-200 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                                {act.tool}
                              </span>
                              {requiresAdminApprover && (
                                <span className="rounded bg-slate-900/5 border border-slate-300 px-1.5 py-0.5 text-[10px] font-medium text-slate-700">
                                  Approver / Admin
                                </span>
                              )}
                            </div>
                            <span className="font-mono text-[10px] uppercase font-semibold text-slate-600">
                              {act.status}
                            </span>
                          </div>

                          <p className="text-slate-600">{act.reason}</p>

                          {act.status === "pending" && editFields.length > 0 && (
                            <div className="space-y-2">
                              <button
                                type="button"
                                onClick={() =>
                                  setEditingActionId((prev) => (prev === act.id ? null : act.id))
                                }
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-700 hover:text-slate-950"
                              >
                                <Pencil size={11} />
                                {editingActionId === act.id ? "Hide parameter editor" : "Edit parameters"}
                              </button>
                              {editingActionId === act.id && (
                                <div className="space-y-2 rounded border border-slate-200 bg-white p-2.5">
                                  {editFields.map((f) => {
                                    const val = currentEdit[f.key] ?? String(visibleArgs[f.key] ?? "");
                                    return (
                                      <label key={f.key} className="block space-y-1">
                                        <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                                          {f.label}
                                        </span>
                                        {f.multiline ? (
                                          <textarea
                                            rows={3}
                                            value={val}
                                            onChange={(e) =>
                                              setActionEdits((prev) => ({
                                                ...prev,
                                                [act.id]: { ...prev[act.id], [f.key]: e.target.value },
                                              }))
                                            }
                                            className="w-full rounded border border-slate-200 px-2 py-1 text-xs text-slate-900 outline-none focus:border-slate-400"
                                          />
                                        ) : (
                                          <input
                                            type="text"
                                            value={val}
                                            onChange={(e) =>
                                              setActionEdits((prev) => ({
                                                ...prev,
                                                [act.id]: { ...prev[act.id], [f.key]: e.target.value },
                                              }))
                                            }
                                            className="h-8 w-full rounded border border-slate-200 px-2 text-xs text-slate-900 outline-none focus:border-slate-400"
                                          />
                                        )}
                                      </label>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          )}

                          <details className="text-[11px] text-slate-600">
                            <summary className="cursor-pointer font-medium text-slate-700 hover:text-slate-900">
                              Review action parameters
                            </summary>
                            <pre className="mt-1.5 max-h-40 overflow-auto rounded border border-slate-200 bg-white/80 p-2 font-mono text-[10px] text-slate-700 whitespace-pre-wrap break-words">
                              {JSON.stringify(visibleArgs, null, 2)}
                            </pre>
                          </details>

                          {act.status === "pending" && (
                            <div className="flex flex-wrap items-center gap-2 pt-1">
                              <Button
                                size="xs"
                                disabled={actionBusyId === act.id || blockedByRole}
                                onClick={() => void handleActionDecision(act.id, "approve")}
                                className="h-7 bg-slate-900 text-white hover:bg-slate-800 gap-1 disabled:opacity-50"
                              >
                                {actionBusyId === act.id ? (
                                  <LoaderCircle size={12} className="animate-spin" />
                                ) : (
                                  <Play size={11} />
                                )}
                                {blockedByRole ? "Requires Approver / Admin" : "Approve & Run"}
                              </Button>
                              {!isViewerOnly && (
                                <Button
                                  size="xs"
                                  variant="outline"
                                  disabled={actionBusyId === act.id}
                                  onClick={() => void handleActionDecision(act.id, "reject")}
                                  className="h-7"
                                >
                                  Dismiss
                                </Button>
                              )}
                            </div>
                          )}

                          {act.status === "succeeded" && act.result && (
                            <div className="flex flex-wrap items-center justify-between gap-2 rounded bg-white/80 px-2.5 py-1.5 border border-emerald-200">
                              <span className="text-emerald-900 font-medium">
                                {act.result.summary}
                              </span>
                              {act.result.targetRoute && (
                                <Link
                                  href={act.result.targetRoute}
                                  onClick={onNavigate}
                                  className="inline-flex items-center gap-1 rounded bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-slate-800"
                                >
                                  Open Workspace <ArrowUpRight size={12} />
                                </Link>
                              )}
                            </div>
                          )}

                          {act.status === "failed" && act.result?.error && (
                            <p className="text-red-700 font-medium">{act.result.error}</p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {error && (
                  <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                    {error}
                  </div>
                )}
                <div ref={threadEndRef} />
              </div>

              {/* Input Dock */}
              <div className="bg-gradient-to-t from-slate-50/80 via-white to-white px-4 pb-3.5 pt-2">
                <input
                  ref={attachFileRef}
                  type="file"
                  multiple
                  accept=".txt,.md,.markdown,.csv,.json,.yaml,.yml,.html,.htm,.pdf,.docx"
                  className="hidden"
                  onChange={(e) => {
                    void handleAttachFiles(e.target.files);
                    e.currentTarget.value = "";
                  }}
                />
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleSend();
                  }}
                  className="rounded-2xl border border-slate-200/90 bg-white px-3.5 py-2.5 shadow-sm transition focus-within:border-slate-400 focus-within:ring-4 focus-within:ring-slate-900/5"
                >
                  {attachments.length > 0 && (
                    <div className="mb-2 flex flex-wrap gap-1.5 border-b border-slate-100 pb-2">
                      {attachments.map((file, idx) => (
                        <span
                          key={`${file.name}-${idx}`}
                          className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-medium text-slate-700"
                        >
                          <FileText size={11} className="text-slate-500" />
                          <span className="max-w-[180px] truncate">{file.name}</span>
                          <span className="text-[10px] text-slate-400">
                            {Math.max(1, Math.round(file.size / 1024))}KB
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setAttachments((prev) => prev.filter((_, i) => i !== idx))
                            }
                            className="rounded-full p-0.5 text-slate-400 hover:bg-slate-200/60 hover:text-red-600"
                            aria-label={`Remove ${file.name}`}
                          >
                            <X size={11} />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}

                  <textarea
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        void handleSend();
                      }
                    }}
                    rows={2}
                    placeholder="Ask anything across 9,200+ incidents, blogs, LinkedIn corpus, campaigns, or Brand Brain..."
                    className="min-h-[48px] max-h-36 w-full resize-none border-0 bg-transparent px-0.5 py-1 text-[13.5px] leading-relaxed text-slate-900 placeholder:text-slate-400 outline-none"
                  />

                  <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={sending}
                        onClick={() => attachFileRef.current?.click()}
                        title="Attach MeshDefend docs (.txt, .md, .docx, .pdf, .csv, .json)"
                        aria-label="Attach files"
                        className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50/70 px-2.5 py-1 text-[11px] font-medium text-slate-600 transition hover:border-slate-300 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50"
                      >
                        <Paperclip size={12} />
                        <span>Attach docs</span>
                      </button>
                      <span className="text-[10px] text-slate-400">
                        Active scopes: {selectedScopes.includes("all") ? "All Knowledge" : selectedScopes.join(", ")}
                      </span>
                    </div>

                    <div className="flex items-center gap-2.5">
                      <span className="hidden sm:inline text-[10px] text-slate-400">
                        Enter to send · Shift+Enter newline
                      </span>
                      <button
                        type="submit"
                        disabled={(!input.trim() && attachments.length === 0) || sending}
                        aria-label="Send command"
                        className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-slate-900 px-3 text-xs font-medium text-white shadow-xs transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        {sending ? <LoaderCircle size={13} className="animate-spin" /> : <Send size={13} />}
                        <span>Send</span>
                      </button>
                    </div>
                  </div>
                </form>
              </div>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}

export function SuperIntelDrawer({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <button
        type="button"
        aria-label="Close Super Intelligence"
        onClick={onClose}
        className="fixed inset-0 bg-slate-950/35 backdrop-blur-xs"
      />
      <aside
        aria-label="Super Intelligence Copilot Drawer"
        className="relative z-10 flex h-full w-full max-w-2xl flex-col border-l border-slate-200 bg-white shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="flex size-7 items-center justify-center rounded-md bg-slate-900 text-white">
              <Sparkles size={14} />
            </span>
            <div>
              <h2 className="text-xs font-bold text-slate-900">
                Super Intelligence Copilot
              </h2>
              <p className="text-[10px] text-slate-500">
                Groq Multi-Query RAG · Streaming Knowledge &amp; 13 Team Tools
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Link
              href="/super-intelligence"
              onClick={onClose}
              className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
            >
              Full View <ArrowUpRight size={11} />
            </Link>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Copilot"
              className="grid size-7 place-items-center rounded text-slate-500 hover:bg-slate-100 hover:text-slate-900"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1">
          <SuperIntelligenceConsole mode="drawer" onNavigate={onClose} />
        </div>
      </aside>
    </div>
  );
}
