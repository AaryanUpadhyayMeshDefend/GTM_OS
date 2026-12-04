"use client";

import Link from "next/link";
import { CreatePublishBackLink } from "@/components/create-publish-back-link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowUpRight,
  BookOpen,
  CalendarDays,
  Check,
  ChevronDown,
  Copy,
  FileSearch,
  FileText,
  History,
  LoaderCircle,
  MessageSquare,
  MessageSquarePlus,
  MessagesSquare,
  Paperclip,
  PenLine,
  Plus,
  RefreshCw,
  Reply,
  Send,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Users,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { MarkdownMessage } from "@/components/markdown-message";
import { Button } from "@/components/ui/button";

type Skill = { id: string; name: string; description: string };
type Summary = { id: string; skill: string; title: string; status: string; updated_at: string };
type Action = {
  id: string;
  tool: string;
  args: Record<string, unknown>;
  reason: string;
  status: string;
  result?: unknown;
};
type PendingAttachment = { name: string; mimeType: string; size: number; contentBase64: string };
type Conversation = {
  session: Summary & { writing_brief: string | null; messages: Array<{ role: string; text: string }> };
  actions: Action[];
};
type CatalogPreset = {
  code: string;
  name: string;
  surface: string;
  skillId: string | null;
  prompt: string;
};
type Catalog = {
  skills: Skill[];
  source: { repository: string; commit: string };
  model: string;
  brand?: { companyName: string; authorName: string; timezone: string } | null;
  presets?: CatalogPreset[];
  integrations: Record<string, boolean>;
};

const field =
  "w-full rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-3 py-2 text-[13px] outline-none focus:border-slate-400 dark:focus:border-zinc-600 focus:ring-1 focus:ring-slate-400";

const FALLBACK_SKILLS: Record<string, { name: string; description: string; icon: LucideIcon }> = {
  "linkedin-interviewer": {
    name: "Capture Experience",
    description: "Record product facts, architecture notes, and real author stories into Company Knowledge.",
    icon: BookOpen,
  },
  "linkedin-content-planner": {
    name: "Content Calendar",
    description: "Build structured 7-day LinkedIn content plans anchored to positioning and audience goals.",
    icon: CalendarDays,
  },
  "linkedin-repurposer": {
    name: "Adapt Existing Content",
    description: "Turn blog posts, technical notes, or transcripts into focused LinkedIn post briefs.",
    icon: RefreshCw,
  },
  "linkedin-humanizer": {
    name: "Review Writing",
    description: "Audit draft clarity, technical credibility, tone, and unsupported claims.",
    icon: ShieldCheck,
  },
  "linkedin-hook-extractor": {
    name: "Analyse Post Structure",
    description: "Break down opening hooks and structural pacing of reference posts without copying.",
    icon: FileSearch,
  },
  "linkedin-comment-drafter": {
    name: "Draft Comment",
    description: "Prepare thoughtful, technical comments on relevant LinkedIn posts.",
    icon: MessageSquarePlus,
  },
  "linkedin-reply-handler": {
    name: "Draft Replies",
    description: "Sweep post comment threads and prepare substantive replies for review.",
    icon: Reply,
  },
  "linkedin-thread-monitor": {
    name: "Conversation Follow-ups",
    description: "Check active LinkedIn discussions for author replies and follow-up opportunities.",
    icon: MessagesSquare,
  },
  "linkedin-engager-analytics": {
    name: "Audience Insights",
    description: "Assess how commenters and engagers match your target buyer ICP.",
    icon: Users,
  },
  "linkedin-profile-optimizer": {
    name: "Profile Review",
    description: "Sharpen LinkedIn profile headlines, summaries, and positioning for buyers.",
    icon: UserCheck,
  },
  "linkedin-employee-advocacy": {
    name: "Team Content Plan",
    description: "Organize a multi-author LinkedIn programme for leadership and team contributors.",
    icon: Sparkles,
  },
};

const TOOL_SECTIONS: Array<{
  id: string;
  label: string;
  collapsible?: boolean;
  ids: string[];
}> = [
  {
    id: "strategy",
    label: "Knowledge & Planning",
    ids: ["linkedin-interviewer", "linkedin-content-planner", "linkedin-repurposer"],
  },
  {
    id: "editorial",
    label: "Review & Analysis",
    ids: ["linkedin-humanizer", "linkedin-hook-extractor"],
  },
  {
    id: "engagement",
    label: "Conversations & Audience",
    ids: [
      "linkedin-comment-drafter",
      "linkedin-reply-handler",
      "linkedin-thread-monitor",
      "linkedin-engager-analytics",
    ],
  },
  {
    id: "growth",
    label: "Growth Tools",
    collapsible: true,
    ids: ["linkedin-profile-optimizer", "linkedin-employee-advocacy"],
  },
];

const DEFAULT_STARTERS: Record<string, string[]> = {
  "linkedin-interviewer": [
    "Tell me about your company architecture, capabilities, or target buyers — and save it to Company Knowledge.",
    "Help me record a real decision or engineering lesson for our Experience Library. Ask one question at a time.",
  ],
  "linkedin-humanizer": [
    "Review this draft for clarity, technical credibility, and unsupported claims:\n",
    "Extract writing guidelines from these approved example posts:\n",
  ],
  "linkedin-content-planner": [
    "Create a 7-day LinkedIn content plan covering resilience, technical architecture, and leadership. Ask about goals first.",
  ],
  "linkedin-hook-extractor": [
    "Analyse the opening hook and narrative structure of this reference post without copying its wording:\n",
  ],
  "linkedin-repurposer": [
    "Prepare a LinkedIn post brief from this article, technical note, or transcript:\n",
  ],
  "linkedin-comment-drafter": ["Draft a thoughtful, technical comment on this LinkedIn post URL:\n"],
  "linkedin-reply-handler": ["Sweep this post thread and prepare replies for substantive comments:\n"],
  "linkedin-thread-monitor": ["Check recent comment threads for replies. Ask for the post or profile URLs first."],
  "linkedin-engager-analytics": ["Assess how the audience of this post relates to our target buyer ICP:\n"],
  "linkedin-profile-optimizer": ["Review and sharpen my LinkedIn profile for our buyer audience. Ask for the current sections first."],
  "linkedin-employee-advocacy": ["Plan a 14-day LinkedIn programme for participating team members. Ask about team roles and approval steps."],
};

async function readFileAsBase64(file: File): Promise<PendingAttachment> {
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

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/linkedin-skills${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  const body = await response.text();
  let value: any;
  try {
    value = JSON.parse(body);
  } catch {
    throw new Error("The workspace server is unavailable. Try refreshing.");
  }
  if (!response.ok) throw new Error(value.error || "Workspace request failed.");
  return value as T;
}

export function LinkedInTools() {
  const router = useRouter();
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [sessions, setSessions] = useState<Summary[]>([]);
  const [skill, setSkill] = useState("linkedin-interviewer");
  const [id, setId] = useState("");
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<"workspace" | "setup">("workspace");
  const [notice, setNotice] = useState("");
  const [attachments, setAttachments] = useState<PendingAttachment[]>([]);
  const [saveToKnowledge, setSaveToKnowledge] = useState(false);
  const [sessionScope, setSessionScope] = useState<"skill" | "all">("skill");
  const [showGrowthTools, setShowGrowthTools] = useState(false);

  const end = useRef<HTMLDivElement>(null);
  const chatFileRef = useRef<HTMLInputElement>(null);

  const loadCatalog = useCallback(async () => {
    try {
      const result = await api<Catalog>("/catalog");
      setCatalog(result);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setCatalogLoading(false);
    }
  }, []);

  const refresh = useCallback(async (sessionId: string) => {
    const [list, current] = await Promise.all([
      api<{ sessions: Summary[] }>("/sessions"),
      sessionId ? api<Conversation>(`/sessions/${sessionId}`) : Promise.resolve(null),
    ]);
    setSessions(list.sessions);
    setConversation(current);
  }, []);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      if (params.get("tab") === "memory") {
        router.replace("/writing-knowledge");
        return;
      }
      const requestedSkill = params.get("skill");
      if (requestedSkill && FALLBACK_SKILLS[requestedSkill]) {
        setSkill(requestedSkill);
      }
    }
    void Promise.all([loadCatalog(), refresh("")]).catch((cause) => setError(cause.message));
  }, [refresh, loadCatalog, router]);

  useEffect(() => {
    if (!id) return;
    let active = true;
    const tick = () =>
      void api<Conversation>(`/sessions/${id}`)
        .then((result) => {
          if (active) setConversation(result);
        })
        .catch((cause) => {
          if (active) setError(cause.message);
        });
    tick();
    const timer = conversation?.session.status === "running" ? setInterval(tick, 2500) : undefined;
    return () => {
      active = false;
      if (timer) clearInterval(timer);
    };
  }, [id, conversation?.session.status]);

  useEffect(() => {
    end.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [conversation?.session.messages.length]);

  const skillMap = useMemo(() => {
    const map = new Map<string, Skill & { icon: LucideIcon }>();
    for (const [k, meta] of Object.entries(FALLBACK_SKILLS)) {
      map.set(k, { id: k, name: meta.name, description: meta.description, icon: meta.icon });
    }
    for (const s of catalog?.skills ?? []) {
      if (s.id === "linkedin-post-writer") continue;
      const existing = map.get(s.id);
      map.set(s.id, {
        id: s.id,
        name: s.name || existing?.name || s.id,
        description: s.description || existing?.description || "",
        icon: existing?.icon || Sparkles,
      });
    }
    return map;
  }, [catalog?.skills]);

  const currentSkill = skillMap.get(skill) ?? {
    id: skill,
    name: FALLBACK_SKILLS[skill]?.name || "Workspace Assistant",
    description: FALLBACK_SKILLS[skill]?.description || "",
    icon: FALLBACK_SKILLS[skill]?.icon || Sparkles,
  };
  const CurrentIcon = currentSkill.icon;
  const running = conversation?.session.status === "running";
  const companyLabel = catalog?.brand?.companyName || "MeshDefend";

  const dynamicStarters =
    catalog?.presets?.filter((p) => p.surface === "tools" && p.skillId === skill).map((p) => p.prompt) ?? [];
  const activeStarters = dynamicStarters.length > 0 ? dynamicStarters : (DEFAULT_STARTERS[skill] ?? []);

  const visibleSessions = useMemo(() => {
    return sessionScope === "all" ? sessions : sessions.filter((item) => item.skill === skill);
  }, [sessions, sessionScope, skill]);

  async function handleChatFiles(files: FileList | null) {
    if (!files?.length) return;
    setError("");
    try {
      const loaded = await Promise.all(Array.from(files).slice(0, 6).map(readFileAsBase64));
      setAttachments((prev) => [...prev, ...loaded].slice(0, 6));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to attach file.");
    }
  }

  async function newConversation(selected = skill) {
    setError("");
    setBusy(true);
    try {
      const result = await api<{ id: string }>("/sessions", {
        method: "POST",
        body: JSON.stringify({ skill: selected }),
      });
      setSkill(selected);
      setId(result.id);
      setText("");
      setAttachments([]);
      setConversation(null);
      await refresh(result.id);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function send() {
    if (!text.trim() && attachments.length === 0) return;
    setBusy(true);
    setError("");
    try {
      let sessionId = id;
      if (!sessionId) {
        const result = await api<{ id: string }>("/sessions", {
          method: "POST",
          body: JSON.stringify({ skill }),
        });
        sessionId = result.id;
        setId(sessionId);
      }
      const payloadAttachments = attachments.map((a) => ({
        name: a.name,
        mimeType: a.mimeType,
        contentBase64: a.contentBase64,
      }));
      const res = await api<{ attachmentsIndexed?: number }>(`/sessions/${sessionId}/messages`, {
        method: "POST",
        body: JSON.stringify({ text, saveToKnowledge, attachments: payloadAttachments }),
      });
      setText("");
      setAttachments([]);
      if ((res.attachmentsIndexed ?? 0) > 0 || saveToKnowledge) {
        setNotice(
          `Indexed ${res.attachmentsIndexed ?? 1} document source(s) directly into ${companyLabel} Knowledge Base.`,
        );
      }
      await refresh(sessionId);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function action(actionId: string, decision: "approve" | "reject") {
    setBusy(true);
    setError("");
    try {
      await api(`/sessions/${id}/actions`, {
        method: "POST",
        body: JSON.stringify({ actionId, decision }),
      });
      await refresh(id);
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setNotice("Copied to clipboard.");
    } catch {
      setError("Clipboard access failed. Select the text and copy it manually.");
    }
  }

  const integrationRows = catalog
    ? [
        {
          key: "apify",
          label: "LinkedIn Feed Collector",
          desc: "Reads monitored profiles and keyword search signals",
          ready: Boolean(catalog.integrations.apify),
          badge: catalog.integrations.apify ? "Connected" : "Not configured",
        },
        {
          key: "publora",
          label: "Publishing Account",
          desc: "Optional account bridge for scheduled LinkedIn publishing",
          ready: Boolean(catalog.integrations.publora),
          badge: catalog.integrations.publora ? "Configured" : "Manual copy workflow",
        },
        {
          key: "publishingEnabled",
          label: "Direct Auto-Publish Gate",
          desc: "Requires explicit workspace approval before any post leaves GTM",
          ready: Boolean(catalog.integrations.publishingEnabled),
          badge: catalog.integrations.publishingEnabled ? "Enabled (approval-gated)" : "Draft & copy only",
        },
        {
          key: "images",
          label: "Visual Assets",
          desc: "Image card & carousel prompt rendering support",
          ready: Boolean(catalog.integrations.images),
          badge: catalog.integrations.images ? "Enabled" : "Text prompts",
        },
        {
          key: "detectors",
          label: "Quality & Compliance Audit",
          desc: "Built-in claim grounding, voice check, and phrasing guards",
          ready: true,
          badge: catalog.integrations.detectors ? "External + Built-in" : "Built-in audit active",
        },
        {
          key: "knowledge",
          label: "Knowledge Brain Sync",
          desc: "Live company docs, rules, and author voices shared across all tools",
          ready: true,
          badge: "Active",
        },
      ]
    : [];

  return (
    <section className="min-h-screen bg-[#F9FAFB] dark:bg-[#09090B] px-4 py-5 text-[13px] text-slate-900 dark:text-zinc-100 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-[1440px] space-y-4">
        <header className="flex flex-col gap-3 border-b border-slate-200/80 dark:border-zinc-800 pb-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <CreatePublishBackLink className="mb-2" />
            <h1 className="text-[22px] font-semibold tracking-tight text-slate-900 dark:text-zinc-100">
              {companyLabel} Content Workspace
            </h1>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-zinc-400">
              Capture company &amp; author knowledge, plan calendars, review drafts, and prepare comment replies in one place.
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <Link
              href="/writing-knowledge"
              className="inline-flex h-8.5 items-center gap-1.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-3 text-xs font-medium text-slate-700 dark:text-zinc-300 shadow-[0_1px_2px_rgba(15,23,42,0.02)] hover:border-slate-300 dark:hover:border-zinc-700 hover:bg-slate-50 dark:hover:bg-zinc-900 hover:text-slate-900 dark:hover:text-zinc-100"
            >
              <BookOpen size={13} className="text-slate-400 dark:text-zinc-500" />
              Writing Knowledge
            </Link>
            <div className="inline-flex rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-0.5 shadow-[0_1px_2px_rgba(15,23,42,0.02)]">
              {(
                [
                  ["workspace", "Tools"],
                  ["setup", "Connections"],
                ] as const
              ).map(([tabKey, tabLabel]) => (
                <Button
                  key={tabKey}
                  type="button"
                  variant={view === tabKey ? "secondary" : "ghost"}
                  size="sm"
                  onClick={() => setView(tabKey)}
                  className={`h-7 text-xs ${view === tabKey ? "bg-[#EEF2FF] dark:bg-indigo-500/15 text-[#4F46E5] dark:text-indigo-300 hover:bg-indigo-100/80 dark:hover:bg-indigo-500/25 hover:text-[#4F46E5] dark:hover:text-indigo-200" : "text-slate-600 dark:text-zinc-400"}`}
                >
                  {tabLabel}
                </Button>
              ))}
            </div>
          </div>
        </header>

        {error && (
          <p role="alert" className="rounded-xl border border-rose-200 dark:border-rose-500/25 bg-rose-50 dark:bg-rose-500/12 px-3 py-2.5 text-xs text-rose-800 dark:text-rose-300">
            {error}
          </p>
        )}
        {notice && (
          <p
            role="status"
            className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 dark:border-emerald-500/25 bg-emerald-50 dark:bg-emerald-500/12 px-3 py-2 text-xs text-emerald-900 dark:text-emerald-200"
          >
            <span>{notice}</span>
            <button type="button" onClick={() => setNotice("")} aria-label="Dismiss" className="text-emerald-700 dark:text-emerald-300 hover:text-emerald-950">
              <X size={14} />
            </button>
          </p>
        )}

        {view === "workspace" && (
          <div className="grid gap-4 lg:h-[calc(100vh-148px)] lg:min-h-[600px] lg:grid-cols-[296px_minmax(0,1fr)]">
            {/* Left Rail: Organized Tools + Recent Sessions */}
            <aside className="flex min-h-0 flex-col gap-3">
              <div className="min-h-0 flex-1 overflow-y-auto rounded-xl border border-slate-200/85 dark:border-zinc-800 bg-white dark:bg-[#111114] p-2.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] space-y-3">
                {catalogLoading && !catalog && (
                  <div className="flex items-center gap-2 px-2 py-1 text-[11px] text-slate-400 dark:text-zinc-500">
                    <LoaderCircle size={12} className="animate-spin" /> Syncing workspace assistants…
                  </div>
                )}

                {TOOL_SECTIONS.map((section) => {
                  const items = section.ids.map((itemId) => skillMap.get(itemId)).filter((x): x is Skill & { icon: LucideIcon } => Boolean(x));
                  const isHiddenGrowth = section.collapsible && !showGrowthTools && !section.ids.includes(skill);

                  return (
                    <div key={section.id} className="space-y-1">
                      {section.collapsible ? (
                        <button
                          type="button"
                          aria-expanded={!isHiddenGrowth}
                          onClick={() => setShowGrowthTools((v) => !v)}
                          className="flex w-full items-center justify-between px-2 pt-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-zinc-500 hover:text-slate-700 dark:hover:text-zinc-200"
                        >
                          <span>
                            {section.label} ({items.length})
                          </span>
                          <ChevronDown size={12} className={`transition-transform ${!isHiddenGrowth ? "rotate-180" : ""}`} />
                        </button>
                      ) : (
                        <p className="px-2 pt-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
                          {section.label}
                        </p>
                      )}

                      {!isHiddenGrowth &&
                        items.map((item) => {
                          const Icon = item.icon;
                          const active = skill === item.id;
                          return (
                            <button
                              key={item.id}
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                setSkill(item.id);
                                setId("");
                                setConversation(null);
                                setText("");
                                setAttachments([]);
                              }}
                              className={`flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors ${
                                active
                                  ? "bg-[#EEF2FF] dark:bg-indigo-500/15 text-[#4F46E5] dark:text-indigo-300"
                                  : "text-slate-700 dark:text-zinc-300 hover:bg-slate-100/80 dark:hover:bg-zinc-800/80 hover:text-slate-900 dark:hover:text-zinc-100"
                              }`}
                            >
                              <Icon
                                size={14}
                                className={`mt-0.5 shrink-0 ${active ? "text-[#4F46E5] dark:text-indigo-300" : "text-slate-400 dark:text-zinc-500"}`}
                              />
                              <div className="min-w-0 flex-1">
                                <div className="truncate text-xs font-medium">{item.name}</div>
                                {active && (
                                  <p className="mt-0.5 line-clamp-2 text-[10px] leading-snug text-indigo-600/80 dark:text-indigo-300/80">
                                    {item.description}
                                  </p>
                                )}
                              </div>
                            </button>
                          );
                        })}
                    </div>
                  );
                })}
              </div>

              {/* Recent Sessions */}
              <div className="shrink-0 rounded-xl border border-slate-200/85 dark:border-zinc-800 bg-white dark:bg-[#111114] p-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-zinc-300">
                    <History size={13} className="text-slate-400 dark:text-zinc-500" />
                    Recent sessions
                  </span>
                  <div className="inline-flex rounded border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] p-0.5 text-[10px]">
                    <button
                      type="button"
                      onClick={() => setSessionScope("skill")}
                      className={`rounded px-1.5 py-0.5 font-medium ${sessionScope === "skill" ? "bg-white dark:bg-[#111114] text-slate-900 dark:text-zinc-100 shadow-2xs" : "text-slate-500 dark:text-zinc-400"}`}
                    >
                      This tool
                    </button>
                    <button
                      type="button"
                      onClick={() => setSessionScope("all")}
                      className={`rounded px-1.5 py-0.5 font-medium ${sessionScope === "all" ? "bg-white dark:bg-[#111114] text-slate-900 dark:text-zinc-100 shadow-2xs" : "text-slate-500 dark:text-zinc-400"}`}
                    >
                      All ({sessions.length})
                    </button>
                  </div>
                </div>

                {visibleSessions.length === 0 ? (
                  <p className="rounded-md bg-slate-50 dark:bg-[#17171B] px-2.5 py-3 text-center text-[11px] leading-relaxed text-slate-400 dark:text-zinc-500">
                    No saved sessions for {currentSkill.name} yet.
                  </p>
                ) : (
                  <div className="max-h-40 space-y-1 overflow-y-auto pr-0.5">
                    {visibleSessions.map((item) => {
                      const entryMeta = skillMap.get(item.skill);
                      const isSelected = id === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => {
                            if (item.skill !== skill && FALLBACK_SKILLS[item.skill]) {
                              setSkill(item.skill);
                            }
                            setConversation(null);
                            setId(item.id);
                            setText("");
                            setAttachments([]);
                          }}
                          className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors ${
                            isSelected ? "bg-slate-100 dark:bg-zinc-800 font-medium text-slate-900 dark:text-zinc-100" : "text-slate-600 dark:text-zinc-400 hover:bg-slate-50 dark:hover:bg-zinc-900"
                          }`}
                        >
                          <span className="truncate">{entryMeta?.name ?? item.title}</span>
                          <span className="shrink-0 text-[10px] font-mono text-slate-400 dark:text-zinc-500">
                            {item.status === "running"
                              ? "running"
                              : new Date(item.updated_at).toLocaleDateString("en-IN", { day: "2-digit", month: "short" })}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </aside>

            {/* Right Main Workbench */}
            <div className="flex min-h-[540px] min-w-0 flex-col overflow-hidden rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114]">
              {/* Workbench Header */}
              <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 dark:border-zinc-800 px-4 py-3 sm:flex-nowrap">
                <div className="flex min-w-0 flex-1 items-start gap-2.5">
                  <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] text-slate-700 dark:text-zinc-300">
                    <CurrentIcon size={15} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">{currentSkill.name}</h2>
                    <p className="mt-0.5 truncate text-[11px] text-slate-500 dark:text-zinc-400" title={currentSkill.description}>
                      {currentSkill.description}
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <Link
                    href="/social-intelligence/create-post"
                    className="inline-flex h-7.5 items-center gap-1 rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2.5 text-xs font-medium text-slate-600 dark:text-zinc-400 hover:bg-slate-50 dark:hover:bg-zinc-900 hover:text-slate-900 dark:hover:text-zinc-100"
                  >
                    <PenLine size={12} />
                    LinkedIn Studio
                    <ArrowUpRight size={11} className="text-slate-400 dark:text-zinc-500" />
                  </Link>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void newConversation()}
                    className="h-7.5 border-slate-200 dark:border-zinc-800 text-xs"
                  >
                    <Plus size={13} />
                    New Session
                  </Button>
                </div>
              </div>

              {/* Conversation Body */}
              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
                {!conversation?.session.messages.length && (
                  <div className="mx-auto flex h-full max-w-2xl flex-col justify-center py-4">
                    <div className="mb-3 flex items-center gap-2">
                      <MessageSquare size={16} className="text-slate-600 dark:text-zinc-400" />
                      <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-zinc-400">
                        Quick Starters for {currentSkill.name}
                      </h3>
                    </div>
                    <div className="grid gap-2.5 sm:grid-cols-2">
                      {activeStarters.map((starter) => (
                        <button
                          key={starter}
                          type="button"
                          onClick={() => setText(starter)}
                          className="group flex flex-col justify-between rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-[#17171B] p-3.5 text-left transition-all hover:border-slate-300 dark:hover:border-zinc-700 hover:bg-white dark:hover:bg-zinc-900 hover:shadow-2xs"
                        >
                          <span className="text-xs leading-relaxed text-slate-700 dark:text-zinc-300 group-hover:text-slate-900">
                            {starter.trim()}
                          </span>
                          <span className="mt-2 inline-flex items-center gap-1 text-[10px] font-medium text-slate-400 dark:text-zinc-500 group-hover:text-slate-700">
                            Use prompt <ArrowUpRight size={11} />
                          </span>
                        </button>
                      ))}
                    </div>
                    <p className="mt-4 text-[11px] text-slate-400 dark:text-zinc-500">
                      Tip: Attach PDFs, DOCX, Markdown, or paste full transcripts below — unlimited characters, optionally saving straight to the verified Knowledge Base.
                    </p>
                  </div>
                )}

                {conversation?.session.messages.map((message, index) => (
                  <article
                    key={index}
                    className={`rounded-lg border p-3.5 ${
                      message.role === "user"
                        ? "ml-8 border-slate-200 dark:border-zinc-800 bg-slate-100/75 dark:bg-zinc-800/75 text-slate-900 dark:text-zinc-100"
                        : message.role === "tool"
                          ? "border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] text-slate-700 dark:text-zinc-300"
                          : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-slate-800 dark:text-zinc-200 shadow-2xs"
                    }`}
                  >
                    <div className="mb-1.5 flex items-center justify-between">
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 dark:text-zinc-500">
                        {message.role === "user"
                          ? "You"
                          : message.role === "tool"
                            ? "Workspace Data"
                            : currentSkill.name}
                      </span>
                      <button
                        type="button"
                        aria-label="Copy message"
                        onClick={() => void copy(message.text)}
                        className="rounded p-1 text-slate-400 dark:text-zinc-500 hover:bg-slate-100 dark:hover:bg-zinc-800 hover:text-slate-700 dark:hover:text-zinc-200"
                      >
                        <Copy size={13} />
                      </button>
                    </div>
                    {message.role === "tool" ? (
                      <details>
                        <summary className="cursor-pointer text-xs font-medium text-slate-600 dark:text-zinc-400">
                          View returned data
                        </summary>
                        <pre className="mt-2 whitespace-pre-wrap break-words text-xs">{message.text}</pre>
                      </details>
                    ) : message.role === "assistant" ? (
                      <MarkdownMessage content={message.text} />
                    ) : (
                      <div className="whitespace-pre-wrap break-words text-xs leading-relaxed">{message.text}</div>
                    )}
                  </article>
                ))}

                {!running && conversation?.session.writing_brief && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-200 dark:border-emerald-500/25 bg-emerald-50/70 dark:bg-emerald-500/12 p-3.5">
                    <div>
                      <h3 className="text-xs font-semibold text-emerald-950 dark:text-emerald-100">Brief ready for LinkedIn Studio</h3>
                      <p className="mt-0.5 text-[11px] text-emerald-800 dark:text-emerald-300">
                        Continue with reference selection, writing formulas, claim verification, and approval history.
                      </p>
                    </div>
                    <Link
                      href={`/social-intelligence/create-post?brief=${id}`}
                      className="inline-flex h-8 items-center gap-1.5 rounded-md bg-slate-900 dark:bg-white px-3 text-xs font-medium text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200"
                    >
                      Open Brief in LinkedIn Studio
                      <ArrowUpRight size={13} />
                    </Link>
                  </div>
                )}

                {conversation?.actions.map((item) => (
                  <article key={item.id} className="rounded-lg border border-amber-200 dark:border-amber-500/25 bg-amber-50/50 dark:bg-amber-500/10 p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-semibold capitalize text-slate-900 dark:text-zinc-100">
                        {item.tool.replaceAll("_", " ")}
                      </h3>
                      <span className="rounded bg-amber-100 dark:bg-amber-500/18 px-2 py-0.5 font-mono text-[10px] font-medium text-amber-900 dark:text-amber-200">
                        {item.status}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-600 dark:text-zinc-400">{item.reason}</p>
                    <details className="mt-2 text-xs" open={item.status === "pending"}>
                      <summary className="cursor-pointer font-medium text-slate-700 dark:text-zinc-300">Review exact payload</summary>
                      <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap break-words rounded border border-amber-100 dark:border-amber-500/20 bg-white dark:bg-[#111114] p-2 font-mono text-[11px]">
                        {JSON.stringify(item.args, null, 2)}
                      </pre>
                    </details>
                    {item.result != null && (
                      <details className="mt-2 text-xs">
                        <summary className="cursor-pointer font-medium text-slate-700 dark:text-zinc-300">Result</summary>
                        <pre className="mt-2 max-h-56 overflow-auto whitespace-pre-wrap break-words rounded border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-2 font-mono text-[11px]">
                          {JSON.stringify(item.result, null, 2)}
                        </pre>
                      </details>
                    )}
                    {item.status === "pending" && (
                      <div className="mt-3 flex gap-2">
                        <Button
                          type="button"
                          size="sm"
                          disabled={busy || running}
                          onClick={() => void action(item.id, "approve")}
                          className="h-7.5 bg-slate-900 dark:bg-white px-3 text-xs text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200"
                        >
                          <Check size={13} />
                          Approve Action
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={busy || running}
                          onClick={() => void action(item.id, "reject")}
                          className="h-7.5 border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-xs"
                        >
                          Reject
                        </Button>
                      </div>
                    )}
                  </article>
                ))}

                {running && (
                  <p role="status" className="flex items-center gap-2 rounded-md bg-slate-50 dark:bg-[#17171B] px-3 py-2 text-xs text-slate-600 dark:text-zinc-400">
                    <LoaderCircle size={13} className="animate-spin text-slate-500 dark:text-zinc-400" />
                    Processing with {companyLabel} context and workspace rules…
                  </p>
                )}
                <div ref={end} />
              </div>

              {/* Docked Input Composer */}
              <form
                className="shrink-0 space-y-2 border-t border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-[#17171B] p-3.5"
                onSubmit={(event) => {
                  event.preventDefault();
                  void send();
                }}
              >
                {attachments.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {attachments.map((file, idx) => (
                      <span
                        key={`${file.name}-${idx}`}
                        className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 py-1 text-[11px] text-slate-700 dark:text-zinc-300"
                      >
                        <FileText size={12} className="text-slate-500 dark:text-zinc-400" />
                        <span className="max-w-[180px] truncate">{file.name}</span>
                        <span className="text-slate-400 dark:text-zinc-500">({Math.max(1, Math.round(file.size / 1024))}KB)</span>
                        <button
                          type="button"
                          onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                          className="text-slate-400 dark:text-zinc-500 hover:text-red-600 dark:hover:text-rose-400"
                          aria-label={`Remove ${file.name}`}
                        >
                          <X size={12} />
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                <textarea
                  aria-label="Message Content Workspace tool"
                  rows={3}
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                  className={`${field} resize-y`}
                  placeholder={`Ask ${currentSkill.name} or paste unlimited ${companyLabel} notes, transcripts, URLs, or drafts…`}
                />
                <input
                  ref={chatFileRef}
                  type="file"
                  multiple
                  accept=".txt,.md,.markdown,.csv,.json,.yaml,.yml,.html,.htm,.pdf,.docx"
                  className="hidden"
                  onChange={(e) => {
                    void handleChatFiles(e.target.files);
                    e.currentTarget.value = "";
                  }}
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-3">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busy || running}
                      onClick={() => chatFileRef.current?.click()}
                      className="h-7.5 border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2.5 text-xs"
                    >
                      <Paperclip size={13} />
                      Attach file(s)
                    </Button>
                    <label
                      className="flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-600 dark:text-zinc-400"
                      title="Save pasted input directly into your verified Knowledge Base (attached files are always indexed)"
                    >
                      <input
                        type="checkbox"
                        checked={saveToKnowledge}
                        onChange={(e) => setSaveToKnowledge(e.target.checked)}
                        className="size-3.5 accent-slate-900"
                      />
                      Save paste to Knowledge Base
                    </label>
                    <span className="font-mono text-[10px] text-slate-400 dark:text-zinc-500">
                      {text.length.toLocaleString()} chars · Unlimited input
                    </span>
                  </div>

                  <Button
                    type="submit"
                    size="sm"
                    disabled={busy || running || (!text.trim() && attachments.length === 0)}
                    className="h-7.5 bg-slate-900 dark:bg-white px-3.5 text-xs text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200"
                  >
                    {busy ? <LoaderCircle size={13} className="animate-spin" /> : <Send size={13} />}
                    Send
                  </Button>
                </div>
              </form>
            </div>
          </div>
        )}

        {view === "setup" && (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {integrationRows.map((item) => (
                <article
                  key={item.key}
                  className="flex flex-col justify-between rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-4"
                >
                  <div className="flex items-start justify-between gap-2">
                    <h2 className="text-xs font-semibold text-slate-900 dark:text-zinc-100">{item.label}</h2>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                        item.ready
                          ? "border border-emerald-200 dark:border-emerald-500/25 bg-emerald-50 dark:bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                          : "border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] text-slate-500 dark:text-zinc-400"
                      }`}
                    >
                      {item.badge}
                    </span>
                  </div>
                  <p className="mt-2 text-[11px] leading-relaxed text-slate-500 dark:text-zinc-400">{item.desc}</p>
                </article>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-4 py-3.5">
              <div className="space-y-0.5">
                <p className="text-xs font-medium text-slate-800 dark:text-zinc-200">
                  Brand Voices, Knowledge Docs &amp; Publishing Guardrails
                </p>
                <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                  All Content Workspace tools automatically enforce your active docs, author personas, banned phrases, and approval-first workflow.
                </p>
              </div>
              <Link
                href="/writing-knowledge"
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-slate-900 dark:bg-white px-3 text-xs font-medium text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200"
              >
                Open Writing Knowledge
                <ArrowUpRight size={13} />
              </Link>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
