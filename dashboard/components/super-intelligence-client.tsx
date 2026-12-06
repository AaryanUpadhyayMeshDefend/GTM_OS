"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ArrowUp,
  ArrowUpRight,
  Check,
  ChevronDown,
  Copy,
  Database,
  ExternalLink,
  FileText,
  LoaderCircle,
  Lock,
  MessageSquare,
  Paperclip,
  Pencil,
  Play,
  Plus,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { MarkdownMessage } from "@/components/markdown-message";
import { MeshDefendLoader } from "@/components/meshdefend-loader";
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
    cls: "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/12 dark:text-emerald-300",
  },
  author_work: {
    label: "Your Work",
    cls: "border-indigo-200 bg-indigo-50 text-indigo-800 dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300",
  },
  external_blog: {
    label: "External Blog",
    cls: "border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-500/30 dark:bg-sky-500/12 dark:text-sky-300",
  },
  external_social: {
    label: "Market Signal",
    cls: "border-slate-200 bg-slate-100 text-slate-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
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
    const gatewayMsg =
      !data && (res.status === 502 || res.status === 503 || res.status === 504)
        ? `Backend service is unavailable (HTTP ${res.status}). Check that the backend server is running and not suspended.`
        : null;
    throw new Error(data?.error || data?.message || gatewayMsg || `Request failed (${res.status})`);
  }
  return data as T;
}

export function SuperIntelligenceConsole({
  mode = "page",
  onNavigate,
  initialUserName,
}: {
  mode?: "page" | "drawer";
  onNavigate?: () => void;
  initialUserName?: string;
}) {
  const pathname = usePathname();
  const [me, setMe] = useState<MeUser | null>(null);
  const [telemetry, setTelemetry] = useState<Telemetry | null>(null);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [initializingSessions, setInitializingSessions] = useState(true);
  const [loadingSession, setLoadingSession] = useState(false);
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
  const activeSessionIdRef = useRef<string | null>(null);
  const skipNextDetailFetchIdRef = useRef<string | null>(null);
  const activeDetailReqRef = useRef<string | null>(null);

  activeSessionIdRef.current = activeSessionId;

  const isPrivileged = Boolean(me?.roles?.some((r) => r === "admin" || r === "approver"));
  const isViewerOnly = Boolean(me && !me.roles?.some((r) => r === "admin" || r === "approver" || r === "member"));
  const rawGreetingSource = (me?.name || initialUserName || "").trim();
  const isGenericPlaceholderName = /^(meshdefend\s+(member|team)|local\s+preview)$/i.test(rawGreetingSource);
  const normalizedFirstName = isGenericPlaceholderName
    ? ""
    : rawGreetingSource.includes("@")
      ? rawGreetingSource.split("@")[0]?.split(/[._-]+/).find(Boolean) || ""
      : rawGreetingSource.split(/\s+/).find(Boolean) || "";
  const greetingName = normalizedFirstName
    ? normalizedFirstName.charAt(0).toUpperCase() + normalizedFirstName.slice(1)
    : "";

  useEffect(() => {
    if (typeof window === "undefined") return;
    const initialQ = new URLSearchParams(window.location.search).get("q")?.trim();
    if (initialQ) {
      deepLinkInitRef.current = true;
      activeDetailReqRef.current = null;
      setInput((prev) => prev || initialQ);
      setActiveSessionId(null);
      setMessages([]);
      setActions([]);
      setInitializingSessions(false);
      setLoadingSession(false);
      if (/incident|breach|ransomware|victim|attack|cyber/i.test(initialQ)) {
        setSelectedScopes(["incidents", "founder_truth"]);
      }
    }
  }, []);

  useEffect(() => {
    let active = true;

    // Fetch chat sessions immediately without waiting on heavy telemetry counts
    superApi<{ sessions: SessionSummary[] }>("/api/super-intelligence/sessions")
      .then((sessRes) => {
        if (!active) return;
        const list = sessRes.sessions || [];
        setSessions(list);
        if (list.length > 0 && !activeSessionIdRef.current && !deepLinkInitRef.current) {
          if ((list[0].messageCount ?? 1) > 0) {
            setLoadingSession(true);
          }
          setActiveSessionId(list[0].id);
        }
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : "Failed to initialize Super Intelligence.");
      })
      .finally(() => {
        if (active) setInitializingSessions(false);
      });

    // Hydrate workspace telemetry, brand config, and user profile in background
    superApi<{ telemetry: Telemetry; recentKnowledge: KnowledgeHit[] }>(
      "/api/super-intelligence/telemetry",
    )
      .then((telRes) => {
        if (!active) return;
        setTelemetry(telRes.telemetry);
        setSearchHits(telRes.recentKnowledge || []);
      })
      .catch(() => {});

    fetch("/api/knowledge-brain", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((brainRes) => {
        if (!active || !brainRes?.brain) return;
        if (brainRes.brain.brand?.companyName) {
          setCompanyName(String(brainRes.brain.brand.companyName));
        }
        if (Array.isArray(brainRes.brain.frameworks)) {
          const siPresets = brainRes.brain.frameworks
            .filter(
              (f: any) =>
                f.kind === "preset" &&
                f.isActive &&
                f.metadata?.surface === "super_intelligence" &&
                f.skeleton,
            )
            .map((f: any) => String(f.skeleton));
          if (siPresets.length > 0) setDynamicStarters(siPresets);
        }
      })
      .catch(() => {});

    fetch("/api/me", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((meRes) => {
        if (active && meRes?.user) setMe(meRes.user);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, []);

  const loadSessionDetail = useCallback(async (sessionId: string) => {
    activeDetailReqRef.current = sessionId;
    setLoadingSession(true);
    try {
      const data = await superApi<{
        session: { id: string; messages: SuperMessage[]; scopes: string[]; visibility?: "team" | "private" };
        actions: SuperAction[];
      }>(`/api/super-intelligence/sessions/${encodeURIComponent(sessionId)}`);
      if (activeDetailReqRef.current !== sessionId) return;
      setMessages(data.session.messages || []);
      setActions(data.actions || []);
      if (data.session.visibility) {
        setThreadVisibility(data.session.visibility);
      }
      if (Array.isArray(data.session.scopes) && data.session.scopes.length) {
        setSelectedScopes(data.session.scopes);
      }
    } catch (err) {
      if (activeDetailReqRef.current === sessionId) {
        setError(err instanceof Error ? err.message : "Failed to load conversation.");
      }
    } finally {
      if (activeDetailReqRef.current === sessionId) {
        setLoadingSession(false);
      }
    }
  }, []);

  useEffect(() => {
    if (activeSessionId) {
      if (skipNextDetailFetchIdRef.current === activeSessionId) {
        skipNextDetailFetchIdRef.current = null;
        setLoadingSession(false);
        return;
      }
      void loadSessionDetail(activeSessionId);
    } else {
      activeDetailReqRef.current = null;
      setLoadingSession(false);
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
    skipNextDetailFetchIdRef.current = res.session.id;
    activeDetailReqRef.current = null;
    setLoadingSession(false);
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
        skipNextDetailFetchIdRef.current = sid;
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

  const isLoadingChatView =
    (initializingSessions && !deepLinkInitRef.current && !sending) ||
    (loadingSession && messages.length === 0 && !sending);
  const isEmptyChat = !isLoadingChatView && messages.length === 0 && !sending;

  const composerBox = (
    <>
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
        className="w-full rounded-2xl border border-slate-200/90 bg-white px-4 py-3 shadow-[0_2px_12px_rgba(15,23,42,0.04)] transition focus-within:border-slate-300 dark:border-zinc-700/80 dark:bg-[#1B1C21] dark:shadow-[0_4px_20px_rgba(0,0,0,0.45)] dark:focus-within:border-zinc-600"
      >
        {attachments.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1.5 border-b border-slate-100 pb-2 dark:border-zinc-800">
            {attachments.map((file, idx) => (
              <span
                key={`${file.name}-${idx}`}
                className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-[#FAFAFB] px-2.5 py-0.5 text-[11px] font-medium text-slate-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
              >
                <FileText size={11} className="text-slate-500 dark:text-zinc-400" />
                <span className="max-w-[180px] truncate">{file.name}</span>
                <span className="text-[10px] text-slate-400 dark:text-zinc-500">
                  {Math.max(1, Math.round(file.size / 1024))}KB
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setAttachments((prev) => prev.filter((_, i) => i !== idx))
                  }
                  className="rounded-full p-0.5 text-slate-400 hover:bg-slate-200/60 hover:text-rose-600 dark:text-zinc-400 dark:hover:bg-zinc-700 dark:hover:text-rose-400"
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
          rows={isEmptyChat ? 2 : 1}
          placeholder="Message Ask AI across incidents, blogs, LinkedIn corpus, or Brand Brain..."
          className="min-h-[44px] max-h-36 w-full resize-none border-0 bg-transparent px-0.5 py-1 text-[13.5px] leading-relaxed text-slate-900 placeholder:text-slate-400 outline-none focus:outline-none focus-visible:outline-none dark:text-zinc-100 dark:placeholder:text-zinc-500"
        />

        <div className="mt-1.5 flex items-center justify-between gap-3 pt-1.5">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <button
              type="button"
              disabled={sending}
              onClick={() => attachFileRef.current?.click()}
              title="Attach MeshDefend docs (.txt, .md, .docx, .pdf, .csv, .json)"
              aria-label="Attach files"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200/80 bg-[#FAFAFB] px-2.5 py-1 text-[11px] font-medium text-slate-600 transition hover:border-slate-300 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50 dark:border-zinc-700/80 dark:bg-zinc-800/80 dark:text-zinc-300 dark:hover:border-zinc-600 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
            >
              <Paperclip size={12} />
              <span>Attach docs</span>
            </button>
            <span
              className="truncate text-[11px] text-slate-400 dark:text-zinc-500"
              title={selectedScopes.includes("all") ? "All Knowledge" : selectedScopes.join(", ")}
            >
              {selectedScopes.includes("all")
                ? "All Knowledge"
                : selectedScopes.length > 2
                  ? `${selectedScopes.length} scopes active`
                  : selectedScopes.join(", ")}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2.5">
            <span className="hidden sm:inline text-[10px] text-slate-400 dark:text-zinc-500">
              Enter to send · Shift+Enter newline
            </span>
            <button
              type="submit"
              disabled={(!input.trim() && attachments.length === 0) || sending}
              aria-label="Send command"
              className="grid size-8 shrink-0 place-items-center rounded-full bg-slate-950 text-white shadow-xs transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-400 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200 dark:disabled:bg-zinc-800 dark:disabled:text-zinc-600"
            >
              {sending ? <LoaderCircle size={14} className="animate-spin" /> : <ArrowUp size={15} strokeWidth={2.2} />}
            </button>
          </div>
        </div>
      </form>
    </>
  );

  return (
    <div
      className={
        mode === "page"
          ? "flex flex-col space-y-2.5 bg-[#F9FAFB] px-3 py-2.5 dark:bg-[#09090B] sm:px-5 sm:py-3 lg:h-screen lg:overflow-hidden"
          : "flex h-full flex-col bg-white dark:bg-[#111114]"
      }
    >
      <div className={mode === "page" ? "flex min-h-0 flex-1 flex-col space-y-2.5" : "flex h-full flex-col"}>
        {/* Top Bar (Page Mode) */}
        {mode === "page" && (
          <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 pb-2.5 dark:border-zinc-800">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1
                title="Cross-workspace AI across cyber incidents, outreach claims, competitor blogs, LinkedIn signals, and Brand Brain."
                className="text-[15px] font-semibold tracking-tight text-slate-900 dark:text-zinc-100"
              >
                Ask AI
              </h1>
              {totalRecords > 0 && (
                <span
                  title={telemetry?.ragSummary || "Groq Multi-Query FTS + pg_trgm + Full Dossier Hydration"}
                  className="inline-flex items-center gap-1 rounded-full border border-emerald-200/80 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/12 dark:text-emerald-300"
                >
                  <Sparkles size={10.5} />
                  {totalRecords.toLocaleString()} Indexed Records
                </span>
              )}
              <span aria-hidden="true" className="hidden h-4 w-px bg-slate-200 dark:bg-zinc-800 sm:block" />
              <div className="inline-flex items-center gap-1 text-xs">
                <button
                  type="button"
                  onClick={() => setConsoleView("chat")}
                  className={`inline-flex h-7.5 cursor-pointer items-center rounded-lg border px-2.5 font-medium transition-colors ${
                    consoleView === "chat"
                      ? "border-indigo-200/90 bg-[#EEF2FF] text-[#4F46E5] dark:border-indigo-500/35 dark:bg-indigo-500/15 dark:text-indigo-300"
                      : "border-transparent text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-zinc-400 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-100"
                  }`}
                >
                  AI Chat
                </button>
                <button
                  type="button"
                  onClick={() => setConsoleView("search")}
                  className={`inline-flex h-7.5 cursor-pointer items-center rounded-lg border px-2.5 font-medium transition-colors ${
                    consoleView === "search"
                      ? "border-indigo-200/90 bg-[#EEF2FF] text-[#4F46E5] dark:border-indigo-500/35 dark:bg-indigo-500/15 dark:text-indigo-300"
                      : "border-transparent text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-zinc-400 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-100"
                  }`}
                >
                  Knowledge Explorer
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                onClick={() => void createNewSession(threadVisibility)}
                className="h-8 gap-1.5 bg-slate-950 px-3 text-xs text-white hover:bg-slate-800 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200"
              >
                <Plus size={13} />
                New Chat
              </Button>
            </div>
          </header>
        )}

        {/* Main Workspace Grid */}
        {consoleView === "search" && mode === "page" ? (
          <section className="flex min-h-[460px] flex-1 flex-col space-y-3 overflow-hidden rounded-xl border border-slate-200/85 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-zinc-800 dark:bg-[#111114] lg:min-h-0">
            <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-100 pb-3 dark:border-zinc-800">
              <span className="mr-1 text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                <Database size={11} className="mr-1 inline text-slate-400 dark:text-zinc-500" />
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
                        ? "border-indigo-200/80 bg-[#EEF2FF] text-[#4F46E5] dark:border-indigo-500/35 dark:bg-indigo-500/15 dark:text-indigo-300"
                        : "border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:text-zinc-100"
                    }`}
                  >
                    {s.label}
                  </button>
                );
              })}
            </div>

            <form onSubmit={runKnowledgeSearch} className="flex gap-2">
              <div className="relative flex-1">
                <Search
                  size={14}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 dark:text-zinc-500"
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Instant federated search across incidents, blogs, created drafts, LinkedIn, People Tracker & Brand Brain..."
                  className="h-9 w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 text-xs text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:placeholder:text-zinc-500"
                />
              </div>
              <Button
                type="submit"
                disabled={searching}
                className="h-9 bg-slate-950 px-4 text-xs text-white hover:bg-slate-800 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200"
              >
                {searching ? "Searching..." : "Search All Data"}
              </Button>
            </form>

            <div className="min-h-0 flex-1 divide-y divide-slate-100 overflow-y-auto pr-1 dark:divide-zinc-800/80">
              {searchHits.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-500 dark:text-zinc-400">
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
                        <span className="text-[11px] font-medium text-slate-600 dark:text-zinc-400">
                          {hit.sourceLabel}
                        </span>
                        {hit.publishedAt && (
                          <span className="text-[10px] text-slate-400 dark:text-zinc-500">
                            {new Date(hit.publishedAt).toLocaleDateString("en-IN", {
                              day: "numeric",
                              month: "short",
                              year: "numeric",
                            })}
                          </span>
                        )}
                      </div>

                      <div className="flex items-start justify-between gap-3">
                        <p className="text-xs font-semibold text-slate-900 dark:text-zinc-100">{hit.title}</p>
                        {hit.url && (
                          hit.url.startsWith("/") ? (
                            <Link
                              href={hit.url}
                              className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-[#4F46E5] hover:underline dark:text-indigo-400"
                            >
                              Open <ArrowUpRight size={12} />
                            </Link>
                          ) : (
                            <a
                              href={hit.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                            >
                              Source <ExternalLink size={11} />
                            </a>
                          )
                        )}
                      </div>

                      <p className="text-xs leading-relaxed text-slate-600 line-clamp-3 dark:text-zinc-400">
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
                ? "grid min-h-[460px] flex-1 gap-3 lg:min-h-0 lg:grid-cols-[260px_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)]"
                : "flex min-h-0 flex-1 flex-col"
            }
          >
            {/* Left Thread History (Page Mode) */}
            {mode === "page" && (
              <aside className="flex min-h-[260px] flex-col rounded-xl border border-slate-200/85 bg-white p-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-zinc-800/90 dark:bg-[#111114] lg:h-full lg:min-h-0">
                <div className="flex shrink-0 items-center justify-between px-1 pb-2.5">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
                    Chats
                  </span>
                  <button
                    type="button"
                    onClick={() => void createNewSession(threadVisibility)}
                    className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium text-[#4F46E5] hover:bg-[#EEF2FF] dark:text-indigo-300 dark:hover:bg-indigo-500/15"
                  >
                    <Plus size={12} />
                    New
                  </button>
                </div>

                <div className="grid shrink-0 grid-cols-3 gap-1 rounded-lg bg-slate-100/80 p-0.5 text-[11px] font-medium dark:bg-zinc-900">
                  {(["all", "team", "private"] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setThreadFilter(f)}
                      className={`rounded-md py-1 capitalize transition ${
                        threadFilter === f
                          ? "bg-white text-slate-900 shadow-[0_1px_2px_rgba(15,23,42,0.04)] dark:bg-zinc-800 dark:text-zinc-100"
                          : "text-slate-500 hover:text-slate-800 dark:text-zinc-400 dark:hover:text-zinc-200"
                      }`}
                    >
                      {f}
                    </button>
                  ))}
                </div>

                {initializingSessions && visibleSessions.length === 0 ? (
                  <div className="mt-3 space-y-2 px-0.5" aria-label="Loading chat history">
                    {Array.from({ length: 5 }).map((_, idx) => (
                      <div
                        key={idx}
                        className="space-y-1.5 rounded-lg border border-slate-100 bg-[#FAFAFB] px-2.5 py-2.5 dark:border-zinc-800/70 dark:bg-zinc-900/50"
                      >
                        <div className="h-3 w-4/5 animate-pulse rounded bg-slate-200/80 dark:bg-zinc-800" />
                        <div className="h-2 w-1/2 animate-pulse rounded bg-slate-200/60 dark:bg-zinc-800/70" />
                      </div>
                    ))}
                  </div>
                ) : visibleSessions.length === 0 ? (
                  <div className="flex flex-1 flex-col items-center justify-center px-3 py-8 text-center">
                    <div className="grid size-9 place-items-center rounded-xl border border-slate-200/80 bg-[#FAFAFB] text-slate-400 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-500">
                      <MessageSquare size={15} />
                    </div>
                    <p className="mt-2.5 text-xs font-medium text-slate-700 dark:text-zinc-300">No chats yet</p>
                    <p className="mt-1 text-[11px] leading-relaxed text-slate-400 dark:text-zinc-500">
                      Start a conversation on the right to save your {threadVisibility === "team" ? "team" : "private"} threads here.
                    </p>
                  </div>
                ) : (
                  <div className="mt-2.5 min-h-0 flex-1 space-y-1 overflow-y-auto pr-0.5">
                    {visibleSessions.map((s) => (
                      <div
                        key={s.id}
                        className={`group flex items-center justify-between gap-1 rounded-lg px-2.5 py-2 text-xs transition-colors ${
                          activeSessionId === s.id
                            ? "bg-[#EEF2FF] text-[#4F46E5] dark:bg-indigo-500/15 dark:text-indigo-300"
                            : "text-slate-700 hover:bg-slate-100/80 dark:text-zinc-300 dark:hover:bg-zinc-800/70"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            deepLinkInitRef.current = false;
                            if (s.id !== activeSessionId) {
                              setMessages([]);
                              setActions([]);
                              setLoadingSession(true);
                              setActiveSessionId(s.id);
                            }
                          }}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="flex items-center gap-1.5">
                            {s.visibility === "team" ? (
                              <Users size={11} className={activeSessionId === s.id ? "text-[#4F46E5] dark:text-indigo-300 shrink-0" : "text-emerald-600 dark:text-emerald-400 shrink-0"} />
                            ) : (
                              <Lock size={11} className={activeSessionId === s.id ? "text-[#4F46E5] dark:text-indigo-300 shrink-0" : "text-slate-400 dark:text-zinc-500 shrink-0"} />
                            )}
                            <p className="truncate font-medium">{s.title}</p>
                          </div>
                          <p
                            className={`truncate text-[10px] ${
                              activeSessionId === s.id ? "text-indigo-500/80 dark:text-indigo-300/75" : "text-slate-400 dark:text-zinc-500"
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
                              ? "text-[#4F46E5] hover:bg-indigo-100 dark:text-indigo-300 dark:hover:bg-indigo-500/25"
                              : "text-slate-400 hover:text-rose-600 dark:text-zinc-500 dark:hover:text-rose-400"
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

            {/* Main ChatGPT-Style Chat Surface */}
            <section
              className={`flex flex-col overflow-hidden bg-white dark:bg-[#111114] ${
                mode === "page"
                  ? "min-h-[500px] rounded-xl border border-slate-200/85 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-zinc-800/90 lg:h-full lg:min-h-0"
                  : "min-h-0 flex-1"
              }`}
            >
              {/* Top Thread & Scope Controls Bar */}
              <div className="shrink-0 space-y-2 border-b border-slate-100 bg-[#FAFAFB]/80 px-4 py-2.5 dark:border-zinc-800/80 dark:bg-[#16171B]">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex items-center gap-2 text-slate-600 dark:text-zinc-400">
                    {threadVisibility === "team" ? (
                      <>
                        <Users size={12} className="text-emerald-600 dark:text-emerald-400" />
                        <span className="font-medium text-slate-800 dark:text-zinc-200">Team Shared</span>
                        <span className="hidden sm:inline text-slate-400 dark:text-zinc-500">· @meshdefend.ai workspace</span>
                      </>
                    ) : (
                      <>
                        <Lock size={12} className="text-slate-500 dark:text-zinc-400" />
                        <span className="font-medium text-slate-800 dark:text-zinc-200">Private Chat</span>
                        <span className="hidden sm:inline text-slate-400 dark:text-zinc-500">· visible only to you</span>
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
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-0.5 text-[11px] font-medium text-slate-700 hover:border-slate-300 hover:text-slate-950 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:border-zinc-600 dark:hover:text-zinc-100"
                  >
                    Switch to {threadVisibility === "team" ? "Private" : "Team Shared"}
                  </button>
                </div>

                {/* Compact Scope Chips */}
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                  <span className="mr-0.5 shrink-0 text-[10.5px] font-medium text-slate-400 dark:text-zinc-500">
                    Scopes:
                  </span>
                  {scopeOptions.map((s) => {
                    const active = selectedScopes.includes(s.id);
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => toggleScope(s.id)}
                        className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                          active
                            ? "border-indigo-200/80 bg-[#EEF2FF] text-[#4F46E5] dark:border-indigo-500/35 dark:bg-indigo-500/15 dark:text-indigo-300"
                            : "border-slate-200/90 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400 dark:hover:border-zinc-700 dark:hover:text-zinc-100"
                        }`}
                      >
                        {s.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Scrollable Messages Area */}
              <div className="min-h-0 flex-1 overflow-y-auto">
                {isLoadingChatView ? (
                  <div className="flex min-h-full w-full items-center justify-center px-4 py-12">
                    <MeshDefendLoader
                      compact={mode === "drawer"}
                      label={initializingSessions ? "Loading chat history..." : "Loading conversation..."}
                    />
                  </div>
                ) : isEmptyChat ? (
                  <div className="mx-auto flex min-h-full w-full max-w-2xl flex-col items-center justify-center px-4 py-8">
                    <div className="grid size-11 place-items-center rounded-2xl border border-indigo-200/80 bg-[#EEF2FF] text-[#4F46E5] shadow-2xs dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300">
                      <Sparkles size={20} />
                    </div>
                    <h2 className="mt-4 text-center text-xl font-semibold tracking-tight text-slate-900 dark:text-zinc-100 sm:text-2xl">
                      {greetingName
                        ? `What can I help you research, ${greetingName}?`
                        : "What can I help you research?"}
                    </h2>
                    <p className="mt-1.5 max-w-lg text-center text-xs leading-relaxed text-slate-500 dark:text-zinc-400">
                      Search across cyber incidents, outreach claims, competitor blogs, LinkedIn signals, and Brand Brain.
                    </p>

                    <div className="mt-6 w-full">{composerBox}</div>

                    <div className="mt-4 grid w-full gap-2 sm:grid-cols-2">
                      {dynamicStarters.map((cmd) => (
                        <button
                          key={cmd}
                          type="button"
                          onClick={() => void handleSend(cmd)}
                          className="group flex items-start justify-between gap-2 rounded-xl border border-slate-200/85 bg-[#FAFAFB]/70 p-3 text-left text-xs leading-relaxed text-slate-700 transition hover:border-indigo-200 hover:bg-[#EEF2FF]/45 hover:text-slate-900 dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-300 dark:hover:border-indigo-500/35 dark:hover:bg-indigo-500/10 dark:hover:text-zinc-100"
                        >
                          <span>{cmd}</span>
                          <ArrowUpRight
                            size={13}
                            className="mt-0.5 shrink-0 text-slate-300 transition-colors group-hover:text-[#4F46E5] dark:text-zinc-600 dark:group-hover:text-indigo-300"
                          />
                        </button>
                      ))}
                    </div>

                    {error && (
                      <div className="mt-4 w-full rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/12 dark:text-rose-300">
                        {error}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="mx-auto w-full max-w-3xl space-y-5 px-4 py-5 sm:px-6">
                    {messages.map((msg) => (
                      <div
                        key={msg.id}
                        className={`flex flex-col ${
                          msg.role === "user" ? "items-end" : "items-start"
                        }`}
                      >
                        {msg.role === "user" ? (
                          <div className="flex max-w-[82%] flex-col items-end">
                            {msg.authorName && (
                              <span className="mb-1 px-1 text-[10px] font-medium text-slate-400 dark:text-zinc-500">
                                {msg.authorName}
                              </span>
                            )}
                            <div className="rounded-2xl bg-[#F3F4F6] px-4 py-2.5 text-[13.5px] leading-relaxed text-slate-900 whitespace-pre-wrap dark:bg-[#27272D] dark:text-zinc-100">
                              {msg.content}
                            </div>
                          </div>
                        ) : (
                          <div className="flex w-full items-start gap-3">
                            <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full border border-indigo-200/80 bg-[#EEF2FF] text-[#4F46E5] dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300">
                              <Sparkles size={13} />
                            </span>
                            <div className="min-w-0 flex-1 space-y-2">
                              <div className="text-[13.5px] leading-relaxed text-slate-800 dark:text-zinc-200">
                                <MarkdownMessage content={msg.content} />
                              </div>

                              {msg.citations && msg.citations.length > 0 && (
                                <div className="flex flex-wrap gap-1.5 pt-1">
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
                                <div className="rounded-xl border border-slate-200/80 bg-[#FAFAFB] dark:border-zinc-800 dark:bg-[#17171B]">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setExpandedContextMsgIds((prev) => ({
                                        ...prev,
                                        [msg.id]: !prev[msg.id],
                                      }))
                                    }
                                    className="flex w-full items-center justify-between px-3 py-1.5 text-[11px] font-medium text-slate-600 hover:text-slate-900 dark:text-zinc-400 dark:hover:text-zinc-100"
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
                                    <div className="max-h-64 space-y-2 divide-y divide-slate-200/60 overflow-y-auto border-t border-slate-200/70 px-3 py-2 dark:divide-zinc-800 dark:border-zinc-800">
                                      {msg.retrievedSources.map((src, sIdx) => {
                                        const badge = trustStyles[src.trustTier] || trustStyles.external_social;
                                        return (
                                          <div key={`${src.entityId}-${sIdx}`} className="space-y-0.5 pt-2 text-[11px] first:pt-0">
                                            <div className="flex flex-wrap items-center gap-1.5">
                                              <span className={`rounded border px-1.5 py-0.2 text-[9px] font-medium ${badge.cls}`}>
                                                {badge.label}
                                              </span>
                                              <span className="font-semibold text-slate-800 dark:text-zinc-200">{src.title}</span>
                                              <span className="text-[10px] text-slate-400 dark:text-zinc-500">({src.sourceLabel})</span>
                                            </div>
                                            <p className="text-[11px] leading-snug text-slate-600 line-clamp-2 dark:text-zinc-400">
                                              {src.snippet}
                                            </p>
                                          </div>
                                        );
                                      })}
                                    </div>
                                  )}
                                </div>
                              )}

                              <div className="flex items-center gap-2 text-[10px] text-slate-400 dark:text-zinc-500">
                                <span>
                                  Ask AI
                                  {msg.model ? ` · ${msg.model}` : ""}
                                </span>
                                <button
                                  type="button"
                                  onClick={async () => {
                                    await navigator.clipboard.writeText(msg.content);
                                    setCopiedMsgId(msg.id);
                                    setTimeout(() => setCopiedMsgId(null), 1500);
                                  }}
                                  className="inline-flex items-center gap-1 hover:text-slate-700 dark:hover:text-zinc-200"
                                >
                                  {copiedMsgId === msg.id ? (
                                    <>
                                      <Check size={10} className="text-emerald-600 dark:text-emerald-400" />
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
                          </div>
                        )}
                      </div>
                    ))}

                    {/* Live Streaming Assistant Draft */}
                    {sending && (
                      <div className="flex items-start gap-3">
                        <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full border border-indigo-200/80 bg-[#EEF2FF] text-[#4F46E5] dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300">
                          <LoaderCircle size={13} className="animate-spin" />
                        </span>
                        <div className="min-w-0 flex-1 space-y-2">
                          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-zinc-400">
                            <span>{streamStatus || "Synthesizing response..."}</span>
                            {streamingSources.length > 0 && (
                              <span className="rounded-full bg-[#EEF2FF] px-2 py-0.5 text-[10px] font-medium text-[#4F46E5] dark:bg-indigo-500/15 dark:text-indigo-300">
                                {streamingSources.length} sources retrieved
                              </span>
                            )}
                          </div>
                          {streamingText && (
                            <div className="text-[13.5px] leading-relaxed text-slate-800 dark:text-zinc-200">
                              <MarkdownMessage content={streamingText} />
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Proposed & Executed Agent Command Cards */}
                    {actions.length > 0 && (
                      <div className="space-y-2 border-t border-slate-100 pt-3 dark:border-zinc-800">
                        <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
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
                              className={`space-y-2 rounded-xl border p-3.5 text-xs ${
                                act.status === "succeeded"
                                  ? "border-emerald-200 bg-emerald-50/50 dark:border-emerald-500/30 dark:bg-emerald-500/10"
                                  : act.status === "failed"
                                    ? "border-rose-200 bg-rose-50/50 dark:border-rose-500/30 dark:bg-rose-500/10"
                                    : act.status === "rejected"
                                      ? "border-slate-200 bg-slate-50 opacity-70 dark:border-zinc-800 dark:bg-zinc-900"
                                      : "border-amber-200 bg-amber-50/50 dark:border-amber-500/30 dark:bg-amber-500/10"
                              }`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-2">
                                  <ShieldCheck size={14} className="text-slate-700 dark:text-zinc-300" />
                                  <span className="font-semibold text-slate-900 dark:text-zinc-100">{title}</span>
                                  <span className="rounded border border-slate-200 bg-white/80 px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300">
                                    {act.tool}
                                  </span>
                                  {requiresAdminApprover && (
                                    <span className="rounded border border-slate-300 bg-slate-900/5 px-1.5 py-0.5 text-[10px] font-medium text-slate-700 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                                      Approver / Admin
                                    </span>
                                  )}
                                </div>
                                <span className="font-mono text-[10px] uppercase font-semibold text-slate-600 dark:text-zinc-400">
                                  {act.status}
                                </span>
                              </div>

                              <p className="text-slate-600 dark:text-zinc-400">{act.reason}</p>

                              {act.status === "pending" && editFields.length > 0 && (
                                <div className="space-y-2">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setEditingActionId((prev) => (prev === act.id ? null : act.id))
                                    }
                                    className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-700 hover:text-slate-950 dark:text-zinc-300 dark:hover:text-zinc-100"
                                  >
                                    <Pencil size={11} />
                                    {editingActionId === act.id ? "Hide parameter editor" : "Edit parameters"}
                                  </button>
                                  {editingActionId === act.id && (
                                    <div className="space-y-2 rounded-lg border border-slate-200 bg-white p-2.5 dark:border-zinc-800 dark:bg-zinc-900">
                                      {editFields.map((f) => {
                                        const val = currentEdit[f.key] ?? String(visibleArgs[f.key] ?? "");
                                        return (
                                          <label key={f.key} className="block space-y-1">
                                            <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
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
                                                className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-900 outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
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
                                                className="h-8 w-full rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-900 outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                                              />
                                            )}
                                          </label>
                                        );
                                      })}
                                    </div>
                                  )}
                                </div>
                              )}

                              <details className="text-[11px] text-slate-600 dark:text-zinc-400">
                                <summary className="cursor-pointer font-medium text-slate-700 hover:text-slate-900 dark:text-zinc-300 dark:hover:text-zinc-100">
                                  Review action parameters
                                </summary>
                                <pre className="mt-1.5 max-h-40 overflow-auto rounded-lg border border-slate-200 bg-white/80 p-2 font-mono text-[10px] text-slate-700 whitespace-pre-wrap break-words dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300">
                                  {JSON.stringify(visibleArgs, null, 2)}
                                </pre>
                              </details>

                              {act.status === "pending" && (
                                <div className="flex flex-wrap items-center gap-2 pt-1">
                                  <Button
                                    size="xs"
                                    disabled={actionBusyId === act.id || blockedByRole}
                                    onClick={() => void handleActionDecision(act.id, "approve")}
                                    className="h-7 gap-1 bg-slate-950 text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200"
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
                                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-white/80 px-2.5 py-1.5 dark:border-emerald-500/30 dark:bg-zinc-900/80">
                                  <span className="font-medium text-emerald-900 dark:text-emerald-300">
                                    {act.result.summary}
                                  </span>
                                  {act.result.targetRoute && (
                                    <Link
                                      href={act.result.targetRoute}
                                      onClick={onNavigate}
                                      className="inline-flex items-center gap-1 rounded-lg bg-slate-950 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-slate-800 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200"
                                    >
                                      Open Workspace <ArrowUpRight size={12} />
                                    </Link>
                                  )}
                                </div>
                              )}

                              {act.status === "failed" && act.result?.error && (
                                <p className="font-medium text-rose-700 dark:text-rose-400">{act.result.error}</p>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {error && (
                      <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/12 dark:text-rose-300">
                        {error}
                      </div>
                    )}
                    <div ref={threadEndRef} />
                  </div>
                )}
              </div>

              {/* Bottom Docked Input (Active Chat) */}
              {!isLoadingChatView && !isEmptyChat && (
                <div className="shrink-0 bg-gradient-to-t from-white via-white to-transparent px-4 pb-3.5 pt-2 dark:from-[#111114] dark:via-[#111114]">
                  <div className="mx-auto w-full max-w-3xl">{composerBox}</div>
                </div>
              )}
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
  userName,
}: {
  open: boolean;
  onClose: () => void;
  userName?: string;
}) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <button
        type="button"
        aria-label="Close Ask AI"
        onClick={onClose}
        className="fixed inset-0 bg-slate-950/35 backdrop-blur-xs dark:bg-black/65"
      />
      <aside
        aria-label="Ask AI Copilot Drawer"
        className="relative z-10 flex h-full w-full max-w-2xl flex-col border-l border-slate-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-[#111114]"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-zinc-800">
          <div className="flex items-center gap-2">
            <span className="flex size-7 items-center justify-center rounded-lg border border-indigo-200/80 bg-[#EEF2FF] text-[#4F46E5] dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300">
              <Sparkles size={14} />
            </span>
            <div>
              <h2 className="text-xs font-bold text-slate-900 dark:text-zinc-100">
                Ask AI
              </h2>
              <p className="text-[10px] text-slate-500 dark:text-zinc-400">
                Multi-Query RAG · Streaming Knowledge &amp; 13 Team Tools
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Link
              href="/super-intelligence"
              onClick={onClose}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
            >
              Full View <ArrowUpRight size={11} />
            </Link>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Copilot"
              className="grid size-7 place-items-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1">
          <SuperIntelligenceConsole
            mode="drawer"
            onNavigate={onClose}
            initialUserName={userName}
          />
        </div>
      </aside>
    </div>
  );
}
