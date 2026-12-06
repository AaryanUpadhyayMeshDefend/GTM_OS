"use client";

import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useAppShell } from "@/components/app-shell";
import { usePetUrlSync } from "@/components/workspace-pet-context";
import { CreatePublishBackLink } from "@/components/create-publish-back-link";
import { DraftClaimChecks } from "@/components/draft-claim-checks";
import { FounderHubPage } from "@/components/founder-hub-page";
import { MarkdownMessage } from "@/components/markdown-message";
import {
  STUDIO_PAPER_FONT_CLASS,
  STUDIO_PAPER_RULING_CLASS,
  STUDIO_PAPER_SIZE_CLASS,
  STUDIO_PAPER_TONE_CLASS,
  StudioPaperStyleButton,
  toggleLinkedInUnicodeStyle,
  useStudioPaperPrefs,
} from "@/components/studio-paper-controls";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  draftEvidenceLabel,
  orderDraftVariations,
  type DraftReviewFields,
} from "@/lib/draft-history";
import { savedKeywords, type SavedPost } from "@/lib/saved-post-library";
import {
  isRunningStatus,
  progressStages,
  studioProgress,
  type RunTrace,
} from "@/lib/studio-run";
import { useTextHistory } from "@/lib/text-history";
import type { CurrentUser } from "@/lib/types";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Bold,
  Bookmark,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCopy,
  Database,
  Download,
  ExternalLink,
  Eye,
  FilePlus2,
  FileText,
  History,
  Info,
  Italic,
  LoaderCircle,
  Maximize2,
  MessageSquare,
  Mic,
  MicOff,
  Minimize2,
  PenLine,
  Printer,
  Quote,
  Redo2,
  RefreshCw,
  Replace,
  Save,
  Search,
  Send,
  Sparkles,
  Trash2,
  Undo2,
  UserCheck,
  Wand2,
  X,
} from "lucide-react";

const LINKEDIN_STARTER_TEMPLATES: Array<{ label: string; title: string; text: string }> = [
  {
    label: "Contrarian POV",
    title: "Why standard playbooks miss the real bottleneck",
    text: "Most security teams optimize the wrong step.\n\nThey focus on detection alerts while recovery validation stays manual.\n\nHere is what breaks when speed matters:\n• Blind spots hide inside untouched snapshots\n• Unverified backups fail under time pressure\n→ Teams spend hours guessing instead of restoring\n\nWhere does your recovery workflow still rely on manual checks?",
  },
  {
    label: "Incident Lesson",
    title: "3 takeaways from analyzing real attack timelines",
    text: "Three patterns keep showing up in enterprise incidents:\n\n1. Initial access took hours; clean verification took days.\n2. Teams had backups, but no deterministic validation gate.\n3. Recovery stalls when identity and storage teams work blind.\n\nThe real differentiator is repeatable cleanroom validation before workloads return to production.\n\nWhat is the hardest part of validating recovery in your environment?",
  },
  {
    label: "3-Step Playbook",
    title: "A simple framework for verifiable resilience",
    text: "A practical 3-step check before your next recovery drill:\n\n→ Isolate recovery snapshots outside production blast radius\n→ Run deterministic malware and config integrity checks automatically\n→ Measure real time-to-clean, not just alert volume\n\nSimple shifts beat complex tool sprawl every quarter.\n\nWhich step gets skipped most often in your experience?",
  },
];

type AuthorOption = {
  id: string;
  slug: string;
  displayName: string;
  roleTitle: string;
  isDefault: boolean;
};

type PreferredTermRule = { avoid: string; use_instead: string; reason?: string };

type BrainStudioOptions = {
  companyName: string;
  authors: AuthorOption[];
  activeAuthorId: string;
  bannedPhrases: string[];
  preferredTerms: PreferredTermRule[];
  requireClosingQuestion: boolean;
  allowQuestionHooks: boolean;
  maxPostChars: number;
  postTypes: Array<{ key: string; label: string }>;
  lengthPresets: Record<"short" | "standard" | "deep", { min: number; max: number; label: string }>;
};

type GroundedEvidence = {
  id: string;
  claim: string;
  evidence: string;
  label: "VERIFIED_INTERNAL" | "VERIFIED_EXTERNAL" | "USER_APPROVED_EXPERIENCE";
  source_file: string;
  source_url: string;
};

type DraftVariation = DraftReviewFields & {
  id: string;
  variation: string;
  hook: string;
  text: string;
  edited_text: string | null;
  status: string;
  approved_at?: string | null;
  created_at?: string;
};

type AuditWarning = {
  retry_count?: number;
  evidence_score?: number;
  spans?: Array<{ variation: string; line: string; reason: string; kind: string }>;
} | null;

type ApprovalRun = {
  run_id: string;
  brief?: string;
  source_urns?: string[];
  source_urls: string[];
  grounded_evidence: GroundedEvidence[];
  variations: DraftVariation[];
  evidence_score: number;
  inferred_claims_warning: AuditWarning;
  audit_feedback: string;
  status: string;
  created_at: string;
};

type FormulaChoice = {
  angle_id: string;
  angle_name: string;
  formula_id: string;
  formula_name: string;
  rationale: string;
  fit_reason?: string;
  suggested_hook: string;
};

type FormulaCheckpoint = {
  runId: string;
  coreTension: string;
  targetPersona: string;
  contrarianAngle: string;
  choices: FormulaChoice[];
  selectedFormulaId?: string | null;
  selectedAngleId?: string | null;
};

type StudioTrace = RunTrace & {
  runId: string | null;
  entries: Array<{ agent_name: string; status: string; output_summary: Record<string, unknown> }>;
  formulaCheckpoint?: FormulaCheckpoint | null;
};

type StudioMetrics = {
  draftingConfigured: boolean;
  draftingBlockers: string[];
  corpusPosts: number;
  founderPosts: number;
  knowledgeChunks: number;
  voiceRuleChunks: number;
};

type ChatMessage = {
  role: "user" | "assistant";
  content: string;
  model?: string;
};

type FlatDraftItem = {
  id: string;
  runId: string;
  title: string;
  text: string;
  rawText: string;
  editedText: string | null;
  auditedText?: string | null;
  status: string;
  useAsStyle: boolean;
  createdAt: string;
  sourceUrls: string[];
  sourceUrns: string[];
  groundedEvidence: GroundedEvidence[];
  evidenceScore: number;
  warning?: AuditWarning;
  auditDetails?: DraftReviewFields["audit_details"];
  variation?: DraftVariation;
};

const fieldCls =
  "w-full rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-3 py-2 text-xs text-slate-800 dark:text-zinc-200 outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15";

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init });
  const text = await response.text();
  let payload: Record<string, unknown> = {};
  try {
    payload = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    throw new Error(`Unexpected server response (${response.status}).`);
  }
  if (!response.ok) {
    throw new Error(typeof payload.error === "string" ? payload.error : `Request failed (${response.status}).`);
  }
  return payload as T;
}

function formatDate(value?: string | null) {
  if (!value) return "";
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) return "";
  return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", year: "numeric" }).format(
    new Date(ms),
  );
}

function wordCount(text: string) {
  return text.trim() ? text.trim().split(/\s+/).length : 0;
}

/** Splits text at LinkedIn's ~210-character desktop feed "see more" fold cleanly without slicing inside words when near the fold. */
function splitLinkedInFold(text: string): { aboveFold: string; belowFold: string; folded: boolean } {
  const clean = text.trim();
  if (!clean) return { aboveFold: "", belowFold: "", folded: false };
  const lines = clean.split("\n");
  if (clean.length <= 210 && lines.length <= 3) {
    return { aboveFold: clean, belowFold: "", folded: false };
  }
  let acc = "";
  let lineIndex = 0;
  for (const line of lines) {
    const candidate = acc ? `${acc}\n${line}` : line;
    if (candidate.length > 215 || lineIndex >= 3) break;
    acc = candidate;
    lineIndex += 1;
  }
  if (!acc) {
    const cut = clean.slice(0, 210);
    const spaceIdx = cut.lastIndexOf(" ");
    const idx = spaceIdx > 140 ? spaceIdx : 210;
    return {
      aboveFold: clean.slice(0, idx),
      belowFold: clean.slice(idx).trimStart(),
      folded: true,
    };
  }
  const rest = lines.slice(lineIndex).join("\n").trimStart();
  return { aboveFold: acc, belowFold: rest, folded: Boolean(rest) };
}

function LinkedInPreviewCard({
  authorName,
  authorRole,
  text,
}: {
  authorName: string;
  authorRole: string;
  text: string;
}) {
  const { aboveFold, belowFold, folded } = useMemo(() => splitLinkedInFold(text), [text]);
  const initials = authorName
    .split(/\s+/)
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  if (!text.trim()) {
    return (
      <div className="flex min-h-[220px] items-center justify-center rounded-lg border border-dashed border-slate-200 dark:border-zinc-800 bg-slate-50/60 dark:bg-[#17171B] p-8 text-center text-xs text-slate-400 dark:text-zinc-500">
        Nothing on the writing pad yet. Switch to Write or ask AI Assistant to brainstorm a hook.
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[560px] rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-4 shadow-sm">
      <div className="flex items-start gap-3">
        <div className="grid size-11 shrink-0 place-items-center rounded-full bg-slate-900 dark:bg-white text-xs font-bold text-white dark:text-zinc-950">
          {initials || "LI"}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-slate-900 dark:text-zinc-100">{authorName || "Founder"}</p>
          <p className="truncate text-[11px] text-slate-500 dark:text-zinc-400">{authorRole || "Author"}</p>
          <p className="mt-0.5 text-[10px] text-slate-400 dark:text-zinc-500">Now · Public on LinkedIn</p>
        </div>
      </div>

      <div className="mt-3.5 whitespace-pre-wrap break-words text-[13.5px] leading-[1.55] text-slate-900 dark:text-zinc-100">
        {aboveFold}
        {folded && (
          <>
            <span className="ml-1.5 text-xs font-medium text-slate-400 dark:text-zinc-500">…see more</span>
            <div className="my-3 flex items-center gap-2 text-[10px] font-medium uppercase tracking-wider text-amber-700 dark:text-amber-300">
              <span className="h-px flex-1 bg-amber-200 dark:bg-amber-500/25" />
              <span>LinkedIn Feed Fold (~210 chars / 3 lines)</span>
              <span className="h-px flex-1 bg-amber-200 dark:bg-amber-500/25" />
            </div>
            <div>{belowFold}</div>
          </>
        )}
      </div>

      <div className="mt-4 flex items-center justify-between border-t border-slate-100 dark:border-zinc-800/70 pt-2.5 text-[11px] font-medium text-slate-400 dark:text-zinc-500">
        <span>Like</span>
        <span>Comment</span>
        <span>Repost</span>
        <span>Send</span>
      </div>
    </div>
  );
}

const quickPrompts = [
  "Critique my first 210 chars — would you click '...see more'?",
  "Give me 3 sharper opening hook alternatives without fluff.",
  "Sharpen this draft for MeshDefend's authentic voice and pacing.",
  "Pull the key insight from my linked posts and outline a practitioner take.",
  "Suggest a specific closing question based on this topic.",
];

export function CreatePostStudio({
  user,
  initialView = "studio",
}: {
  user: CurrentUser;
  initialView?: "studio" | "voice";
}) {
  const { setUser } = useAppShell();
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const chatBottomRef = useRef<HTMLDivElement>(null);
  const storageKey = useMemo(() => `meshdefend_active_studio_run_${user.oid}`, [user.oid]);

  const [viewMode, setViewMode] = useState<"studio" | "voice">(initialView);

  // Left Writing Pad State
  const [activeDraftId, setActiveDraftId] = useState<string | null>(null);
  const [padTitle, setPadTitle] = useState("");
  const {
    text: padText,
    canUndo,
    canRedo,
    commitTyping: commitPadTyping,
    commitAction: commitPadAction,
    undo: undoPadText,
    redo: redoPadText,
    reset: resetPadHistory,
  } = useTextHistory("");
  const [padStatus, setPadStatus] = useState<string>("pending_review");
  const [useAsStyle, setUseAsStyle] = useState(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [padMode, setPadMode] = useState<"write" | "preview">("write");
  const [expandPad, setExpandPad] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [paperPrefs, updatePaperPrefs] = useStudioPaperPrefs("meshdefend_pad_prefs_linkedin", {
    paperTone: "white",
    paperRuling: "plain",
    fontFamily: "sans",
    fontSize: "md",
    sheetWidth: "standard",
  });
  const [showFindBar, setShowFindBar] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [replaceQuery, setReplaceQuery] = useState("");
  const [findCursor, setFindCursor] = useState(0);
  const [listening, setListening] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(false);
  const speechRef = useRef<{
    continuous: boolean;
    interimResults: boolean;
    lang: string;
    onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
    onerror: (() => void) | null;
    onend: (() => void) | null;
    start: () => void;
    stop: () => void;
  } | null>(null);

  // Loaded AI Audit Metadata (preserved when loading a generated draft into pad)
  const [loadedMeta, setLoadedMeta] = useState<{
    rawText: string;
    auditedText?: string | null;
    groundedEvidence: GroundedEvidence[];
    evidenceScore: number;
    warning?: AuditWarning;
    auditDetails?: DraftReviewFields["audit_details"];
  } | null>(null);

  // Linked Reference Posts (Saved Posts + All Feeds)
  const [linkedPostIds, setLinkedPostIds] = useState<Set<string>>(new Set());

  // Workspace Brain + Saved/Feed Posts + Drafts
  const [brainOptions, setBrainOptions] = useState<BrainStudioOptions>({
    companyName: "MeshDefend",
    authors: [],
    activeAuthorId: "",
    bannedPhrases: [],
    preferredTerms: [],
    requireClosingQuestion: true,
    allowQuestionHooks: false,
    maxPostChars: 3000,
    postTypes: [
      { key: "insight", label: "Technical Insight" },
      { key: "contrarian", label: "Contrarian POV" },
      { key: "story", label: "Operator Lesson" },
      { key: "news_reaction", label: "Market Reaction" },
    ],
    lengthPresets: {
      short: { min: 450, max: 900, label: "Punchy (450-900 chars)" },
      standard: { min: 900, max: 1600, label: "Standard (900-1,600 chars)" },
      deep: { min: 1500, max: 2400, label: "Deep Dive (1,500-2,400 chars)" },
    },
  });
  const [selectedAuthorId, setSelectedAuthorId] = useState<string>("");

  const [savedPosts, setSavedPosts] = useState<SavedPost[]>([]);
  const [feedPosts, setFeedPosts] = useState<SavedPost[]>([]);
  const [postsLoading, setPostsLoading] = useState(true);
  const [postsError, setPostsError] = useState("");
  const [metrics, setMetrics] = useState<StudioMetrics | null>(null);

  const [approvalRuns, setApprovalRuns] = useState<ApprovalRun[]>([]);
  const [draftsLoading, setDraftsLoading] = useState(true);
  const [draftsFilter, setDraftsFilter] = useState<"all" | "review" | "approved">("all");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Right Sticky Side Screen
  const [sideTab, setSideTab] = useState<"posts" | "chat" | "drafts">("posts");
  const [postScope, setPostScope] = useState<"saved" | "linked" | "all">("saved");
  const [postSearch, setPostSearch] = useState("");
  const deferredPostSearch = useDeferredValue(postSearch);
  const [readingPostId, setReadingPostId] = useState<string | null>(null);

  // AI Assistant Tab State: Chat Co-Pilot vs Guided Pipeline
  const [aiMode, setAiMode] = useState<"chat" | "guided">("chat");
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [chatLoading, setChatLoading] = useState(false);
  const [sharePadWithChat, setSharePadWithChat] = useState(true);
  const [includeSuperKnowledge, setIncludeSuperKnowledge] = useState(true);

  // Guided AI Pipeline State
  const [contentBriefBanner, setContentBriefBanner] = useState<{ title: string; brief: string } | null>(null);
  const [pipelinePrompt, setPipelinePrompt] = useState("");
  const [postType, setPostType] = useState("insight");
  const [lengthPreset, setLengthPreset] = useState<"short" | "standard" | "deep">("standard");
  const [activeRunId, setActiveRunId] = useState("");
  const [submittingPipeline, setSubmittingPipeline] = useState(false);
  const [cancellingPipeline, setCancellingPipeline] = useState(false);
  const [selectingFormula, setSelectingFormula] = useState(false);
  const [chosenFormulaId, setChosenFormulaId] = useState("");
  const [trace, setTrace] = useState<StudioTrace>({ runId: null, entries: [] });

  // Header Action States
  const [savingPad, setSavingPad] = useState<"draft" | "approve" | null>(null);
  const [copiedPad, setCopiedPad] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  useEffect(() => setUser(user), [setUser, user]);
  useEffect(() => setViewMode(initialView), [initialView]);

  // Resume active guided pipeline run if one exists
  useEffect(() => {
    try {
      const savedRun = window.localStorage.getItem(storageKey);
      if (savedRun) setActiveRunId(savedRun);
    } catch {}
  }, [storageKey]);

  const loadBrain = useCallback(async (authorId?: string) => {
    try {
      const qs = authorId ? `?authorProfileId=${encodeURIComponent(authorId)}` : "";
      const res = await api<{
        brain: {
          brand?: { companyName?: string };
          authors?: AuthorOption[];
          activeAuthor?: AuthorOption;
          rules?: {
            bannedPhrases?: string[];
            preferredTerms?: PreferredTermRule[];
            requireClosingQuestion?: boolean;
            allowQuestionHooks?: boolean;
            maxPostChars?: number;
            postTypes?: Array<{ key: string; label: string }>;
            lengthPresets?: BrainStudioOptions["lengthPresets"];
          };
        };
      }>(`/api/knowledge-brain${qs}`);
      const brain = res?.brain;
      if (!brain) return;
      const nextAuthorId = brain.activeAuthor?.id || brain.authors?.[0]?.id || "";
      setBrainOptions((prev) => ({
        companyName: brain.brand?.companyName || prev.companyName,
        authors: brain.authors?.length ? brain.authors : prev.authors,
        activeAuthorId: nextAuthorId,
        bannedPhrases: brain.rules?.bannedPhrases ?? prev.bannedPhrases,
        preferredTerms: brain.rules?.preferredTerms ?? prev.preferredTerms,
        requireClosingQuestion: brain.rules?.requireClosingQuestion ?? prev.requireClosingQuestion,
        allowQuestionHooks: brain.rules?.allowQuestionHooks ?? prev.allowQuestionHooks,
        maxPostChars: brain.rules?.maxPostChars ?? prev.maxPostChars,
        postTypes: brain.rules?.postTypes?.length ? brain.rules.postTypes : prev.postTypes,
        lengthPresets: brain.rules?.lengthPresets ?? prev.lengthPresets,
      }));
      if (!authorId && nextAuthorId) {
        setSelectedAuthorId((curr) => curr || nextAuthorId);
      }
    } catch {}
  }, []);

  const loadPostsLibrary = useCallback(async () => {
    setPostsLoading(true);
    setPostsError("");
    try {
      const [savedRes, feedsRes] = await Promise.allSettled([
        api<{ savedPosts: SavedPost[] }>("/api/social-intelligence/linkedin/saved"),
        api<{
          posts: Array<{
            id: string;
            author: string;
            authorHeadline?: string;
            authorAvatarUrl?: string;
            text: string;
            postUrl: string;
            keyword: string;
            publishedAt?: string;
            likes: number | null;
            reactions: number | null;
          }>;
        }>("/api/social-intelligence/linkedin/posts?count=120&sort=date_posted&matchMode=any&group=all"),
      ]);

      if (savedRes.status === "fulfilled") {
        setSavedPosts(Array.isArray(savedRes.value.savedPosts) ? savedRes.value.savedPosts : []);
      } else {
        setPostsError(
          savedRes.reason instanceof Error ? savedRes.reason.message : "Could not load saved posts.",
        );
      }

      if (feedsRes.status === "fulfilled") {
        const mapped: SavedPost[] = (feedsRes.value.posts ?? []).map((p) => ({
          post: p,
          note: "",
          savedAt: p.publishedAt || "",
          source: "social-intelligence",
        }));
        setFeedPosts(mapped);
      }
    } finally {
      setPostsLoading(false);
    }
  }, []);

  const loadDrafts = useCallback(async () => {
    setDraftsLoading(true);
    try {
      const res = await api<{ approvals: ApprovalRun[] }>("/api/founder-hub/approvals");
      const normalized = Array.isArray(res.approvals)
        ? res.approvals.map((run) => ({
            ...run,
            variations: orderDraftVariations(run.variations),
          }))
        : [];
      setApprovalRuns(normalized);
    } catch {} finally {
      setDraftsLoading(false);
    }
  }, []);

  const loadMetrics = useCallback(async () => {
    try {
      const m = await api<StudioMetrics>("/api/founder-hub/metrics");
      setMetrics(m);
    } catch {}
  }, []);

  useEffect(() => {
    void loadBrain();
    void loadPostsLibrary();
    void loadDrafts();
    void loadMetrics();
  }, [loadBrain, loadPostsLibrary, loadDrafts, loadMetrics]);

  // Handle ?brief=<sessionId> or ?prompt=... handoff from Content Workspace / Pet Copilot
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const promptParam = params.get("prompt")?.trim();
    const titleParam = params.get("title")?.trim();
    if (promptParam) {
      setPipelinePrompt((prev) => prev || promptParam);
    }
    if (titleParam) {
      setPadTitle((prev) => prev || titleParam);
    }
    const briefId = params.get("brief");
    if (!briefId) return;
    void api<{ session: { title?: string; writing_brief?: string | null } }>(
      `/api/linkedin-skills/sessions/${encodeURIComponent(briefId)}`,
    )
      .then((res) => {
        const brief = res.session?.writing_brief?.trim();
        if (!brief) return;
        const title = res.session?.title?.trim() || "Content Workspace Brief";
        setContentBriefBanner({ title, brief });
        setPipelinePrompt((prev) => prev || brief);
        setPadTitle((prev) => prev || title);
      })
      .catch(() => {});
  }, []);

  usePetUrlSync((params) => {
    const promptParam = params.get("prompt")?.trim();
    const titleParam = params.get("title")?.trim();
    if (promptParam) {
      setPipelinePrompt(promptParam);
    }
    if (titleParam) {
      setPadTitle((prev) => (!padText.trim() ? titleParam : prev || titleParam));
    }
  });

  // Poll Guided AI Pipeline trace when activeRunId is running or awaiting selection
  const pipelineBusy = isRunningStatus(trace.status);
  const awaitingFormula = trace.status === "awaiting_formula_selection" && Boolean(trace.formulaCheckpoint);

  useEffect(() => {
    if (!activeRunId) return;
    let cancelled = false;
    let timer: number | undefined;

    const poll = async () => {
      try {
        const [nextTrace, nextApprovals] = await Promise.all([
          api<StudioTrace>(`/api/founder-hub/trace?runId=${encodeURIComponent(activeRunId)}`),
          api<{ approvals: ApprovalRun[] }>(`/api/founder-hub/approvals?runId=${encodeURIComponent(activeRunId)}`),
        ]);
        if (cancelled) return;
        setTrace(nextTrace);
        if (nextTrace.formulaCheckpoint?.choices?.[0]) {
          setChosenFormulaId((curr) => curr || nextTrace.formulaCheckpoint!.choices[0].formula_id);
        }

        if (nextTrace.status === "completed") {
          try {
            window.localStorage.removeItem(storageKey);
          } catch {}
          await loadDrafts();
          const completedRun = nextApprovals.approvals?.[0];
          const primaryVar = completedRun?.variations?.[0];
          if (primaryVar) {
            setActiveDraftId(primaryVar.id);
            setPadTitle((prev) => prev || completedRun.brief || "AI Generated LinkedIn Draft");
            resetPadHistory(primaryVar.edited_text ?? primaryVar.text);
            setPadStatus(primaryVar.status);
            setUseAsStyle(Boolean(primaryVar.use_as_style));
            setHasUnsavedChanges(false);
            setLoadedMeta({
              rawText: primaryVar.text,
              auditedText: primaryVar.audited_text,
              groundedEvidence: completedRun.grounded_evidence ?? [],
              evidenceScore: completedRun.evidence_score ?? 0,
              warning: completedRun.inferred_claims_warning,
              auditDetails: primaryVar.audit_details,
            });
            setNotice("AI draft generated and loaded into the Writing Pad.");
          }
          setActiveRunId("");
          return;
        }

        if (nextTrace.status === "failed" || nextTrace.status === "cancelled") {
          try {
            window.localStorage.removeItem(storageKey);
          } catch {}
          setActiveRunId("");
          return;
        }

        if (isRunningStatus(nextTrace.status) || nextTrace.status === "awaiting_formula_selection") {
          timer = window.setTimeout(() => void poll(), nextTrace.status === "awaiting_formula_selection" ? 6000 : 2800);
        }
      } catch {}
    };

    void poll();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [activeRunId, loadDrafts, storageKey]);

  // Unified post lookup map
  const allPostsMap = useMemo(() => {
    const map = new Map<string, SavedPost>();
    for (const item of feedPosts) map.set(item.post.id, item);
    for (const item of savedPosts) map.set(item.post.id, item);
    return map;
  }, [savedPosts, feedPosts]);

  const linkedPosts = useMemo(
    () =>
      Array.from(linkedPostIds)
        .map((id) => allPostsMap.get(id))
        .filter((item): item is SavedPost => Boolean(item)),
    [linkedPostIds, allPostsMap],
  );

  // Scoped & search-filtered posts for Tab 1
  const scopedPosts = useMemo(() => {
    const pool =
      postScope === "saved"
        ? savedPosts
        : postScope === "linked"
          ? linkedPosts
          : Array.from(allPostsMap.values());
    const q = deferredPostSearch.trim().toLowerCase();
    if (!q) return pool;
    return pool.filter((item) => {
      const hay = `${item.post.author} ${item.post.authorHeadline ?? ""} ${item.post.text} ${item.post.keyword ?? ""} ${item.note ?? ""}`.toLowerCase();
      return hay.includes(q);
    });
  }, [postScope, savedPosts, linkedPosts, allPostsMap, deferredPostSearch]);

  const readingPost = useMemo(
    () => (readingPostId ? allPostsMap.get(readingPostId) ?? null : null),
    [readingPostId, allPostsMap],
  );

  // Flatten runs into drafts for Tab 3 (My Drafts)
  const flatDrafts = useMemo<FlatDraftItem[]>(() => {
    const items: FlatDraftItem[] = [];
    for (const run of approvalRuns) {
      const ordered = orderDraftVariations(run.variations);
      for (const v of ordered) {
        const effectiveText = v.edited_text ?? v.text ?? v.draft_text ?? "";
        const firstLine = effectiveText.split(/\r?\n/)[0]?.trim() || "Untitled Draft";
        const runTitle =
          run.brief?.trim() || (ordered.length > 1 ? `${firstLine.slice(0, 70)} (Angle ${v.variation})` : firstLine.slice(0, 90));
        items.push({
          id: v.id,
          runId: run.run_id,
          title: runTitle,
          text: effectiveText,
          rawText: v.text,
          editedText: v.edited_text,
          auditedText: v.audited_text,
          status: v.status,
          useAsStyle: Boolean(v.use_as_style),
          createdAt: v.created_at || run.created_at,
          sourceUrls: run.source_urls ?? [],
          sourceUrns: run.source_urns ?? [],
          groundedEvidence: run.grounded_evidence ?? [],
          evidenceScore: run.evidence_score ?? 0,
          warning: run.inferred_claims_warning,
          auditDetails: v.audit_details,
          variation: v,
        });
      }
    }
    return items.filter((d) => {
      if (draftsFilter === "approved") return d.status === "approved";
      if (draftsFilter === "review") return d.status === "pending_review" || d.status === "flagged_warning";
      return true;
    });
  }, [approvalRuns, draftsFilter]);

  const activeAuthor = useMemo(
    () =>
      brainOptions.authors.find((a) => a.id === selectedAuthorId) ??
      brainOptions.authors[0] ?? {
        id: "",
        slug: "tejaspandit1",
        displayName: "Tejas Pandit",
        roleTitle: "Founder & CEO · MeshDefend",
        isDefault: true,
      },
    [brainOptions.authors, selectedAuthorId],
  );

  // Live Writing Rules Checks on current Pad
  const ruleWarnings = useMemo(() => {
    const lower = padText.toLowerCase();
    const bannedHits = brainOptions.bannedPhrases.filter((phrase) => {
      const clean = phrase.trim().toLowerCase();
      return clean.length >= 3 && lower.includes(clean);
    });
    const termHits = brainOptions.preferredTerms.filter((t) => {
      const avoid = t.avoid?.trim().toLowerCase();
      return avoid && avoid.length >= 2 && lower.includes(avoid);
    });
    const lastLine =
      padText
        .trim()
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .at(-1) ?? "";
    const missingClosingQuestion =
      Boolean(padText.trim()) && brainOptions.requireClosingQuestion && !lastLine.endsWith("?");
    return { bannedHits, termHits, missingClosingQuestion };
  }, [padText, brainOptions.bannedPhrases, brainOptions.preferredTerms, brainOptions.requireClosingQuestion]);

  const maxChars = brainOptions.maxPostChars || 3000;
  const charCount = padText.length;
  const overCharLimit = charCount > maxChars;
  const firstFold = useMemo(() => splitLinkedInFold(padText), [padText]);

  // Scroll chat to bottom when new message arrives
  useEffect(() => {
    chatBottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chatMessages, chatLoading]);

  function toggleLinkPost(id: string) {
    setLinkedPostIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setHasUnsavedChanges(true);
  }

  function handleUndoPad() {
    if (undoPadText() === null) return;
    setPadMode("write");
    setHasUnsavedChanges(true);
    requestAnimationFrame(() => editorRef.current?.focus());
  }

  function handleRedoPad() {
    if (redoPadText() === null) return;
    setPadMode("write");
    setHasUnsavedChanges(true);
    requestAnimationFrame(() => editorRef.current?.focus());
  }

  function insertAtCursor(snippet: string) {
    const textarea = editorRef.current;
    if (!textarea || padMode !== "write") {
      commitPadAction(padText ? `${padText}\n${snippet}` : snippet);
      setHasUnsavedChanges(true);
      setPadMode("write");
      return;
    }
    const start = textarea.selectionStart ?? padText.length;
    const end = textarea.selectionEnd ?? padText.length;
    const next = padText.slice(0, start) + snippet + padText.slice(end);
    commitPadAction(next);
    setHasUnsavedChanges(true);
    setPadMode("write");
    requestAnimationFrame(() => {
      textarea.focus();
      const pos = start + snippet.length;
      textarea.setSelectionRange(pos, pos);
    });
  }

  function applyUnicodeFormat(style: "bold" | "italic") {
    const textarea = editorRef.current;
    if (!textarea || padMode !== "write") return;
    const start = textarea.selectionStart ?? 0;
    const end = textarea.selectionEnd ?? 0;
    if (start === end) {
      setNotice(`Select a phrase first to format it in LinkedIn ${style}.`);
      return;
    }
    const selected = padText.slice(start, end);
    const transformed = toggleLinkedInUnicodeStyle(selected, style);
    const next = padText.slice(0, start) + transformed + padText.slice(end);
    commitPadAction(next);
    setHasUnsavedChanges(true);
    requestAnimationFrame(() => {
      textarea.focus();
      textarea.setSelectionRange(start, start + transformed.length);
    });
  }

  function toggleVoiceDictation() {
    if (listening && speechRef.current) {
      speechRef.current.stop();
      setListening(false);
      return;
    }
    const w = window as unknown as {
      SpeechRecognition?: new () => NonNullable<typeof speechRef.current>;
      webkitSpeechRecognition?: new () => NonNullable<typeof speechRef.current>;
    };
    const SpeechCtor = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SpeechCtor) return;
    const rec = new SpeechCtor();
    rec.continuous = true;
    rec.interimResults = false;
    rec.lang = "en-US";
    rec.onresult = (event) => {
      let spoken = "";
      for (let i = 0; i < event.results.length; i++) {
        const res = event.results[i];
        if (res?.isFinal && res[0]?.transcript) {
          spoken += `${res[0].transcript.trim()} `;
        }
      }
      if (spoken.trim()) {
        insertAtCursor(`${spoken.trim()} `);
      }
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    speechRef.current = rec;
    rec.start();
    setListening(true);
  }

  const findOffsets = useMemo(() => {
    const q = findQuery.trim().toLowerCase();
    if (!showFindBar || !q) return [];
    const haystack = padText.toLowerCase();
    const out: number[] = [];
    let idx = haystack.indexOf(q);
    while (idx !== -1) {
      out.push(idx);
      idx = haystack.indexOf(q, idx + q.length);
    }
    return out;
  }, [findQuery, padText, showFindBar]);

  function jumpToFindOffset(index: number) {
    if (findOffsets.length === 0 || !editorRef.current) return;
    const wrapped = (index + findOffsets.length) % findOffsets.length;
    const start = findOffsets[wrapped]!;
    setFindCursor(wrapped);
    setPadMode("write");
    requestAnimationFrame(() => {
      editorRef.current?.focus();
      editorRef.current?.setSelectionRange(start, start + findQuery.trim().length);
    });
  }

  function replaceCurrentFindMatch() {
    const q = findQuery.trim();
    if (!q || findOffsets.length === 0) return;
    const start = findOffsets[findCursor % findOffsets.length]!;
    const next = padText.slice(0, start) + replaceQuery + padText.slice(start + q.length);
    commitPadAction(next);
    setHasUnsavedChanges(true);
  }

  function replaceAllFindMatches() {
    const q = findQuery.trim();
    if (!q || findOffsets.length === 0) return;
    const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const next = padText.replace(new RegExp(escaped, "gi"), replaceQuery);
    commitPadAction(next);
    setHasUnsavedChanges(true);
  }

  function downloadPostTxt() {
    const full = padTitle.trim() ? `${padTitle.trim()}\n\n${padText}` : padText;
    const blob = new Blob([full], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "linkedin-post.txt";
    a.click();
    URL.revokeObjectURL(url);
  }

  function startNewBlankDraft() {
    setActiveDraftId(null);
    setPadTitle("");
    resetPadHistory("");
    setPadStatus("pending_review");
    setUseAsStyle(false);
    setHasUnsavedChanges(false);
    setLoadedMeta(null);
    setLinkedPostIds(new Set());
    setPadMode("write");
    setNotice("Started a fresh blank LinkedIn draft.");
    setError("");
  }

  function loadDraftIntoPad(item: FlatDraftItem) {
    setActiveDraftId(item.id);
    setPadTitle(item.title);
    resetPadHistory(item.text);
    setPadStatus(item.status);
    setUseAsStyle(item.useAsStyle);
    setHasUnsavedChanges(false);
    setLoadedMeta({
      rawText: item.rawText,
      auditedText: item.auditedText,
      groundedEvidence: item.groundedEvidence,
      evidenceScore: item.evidenceScore,
      warning: item.warning,
      auditDetails: item.auditDetails,
    });
    if (item.sourceUrns.length) {
      setLinkedPostIds(new Set(item.sourceUrns));
    }
    setPadMode("write");
    setNotice(`Loaded "${item.title.slice(0, 50)}" into the Writing Pad.`);
    setError("");
  }

  async function savePad(approve: boolean) {
    if (!padText.trim()) {
      setError("Write some LinkedIn copy before saving.");
      return;
    }
    setSavingPad(approve ? "approve" : "draft");
    setError("");
    setNotice("");
    try {
      const sourceUrns = Array.from(linkedPostIds);
      const sourceUrls = sourceUrns
        .map((id) => allPostsMap.get(id)?.post.postUrl)
        .filter((u): u is string => Boolean(u));

      const res = await api<{
        ok: boolean;
        draft: { id: string; title: string; text: string; status: string; use_as_style: boolean };
      }>("/api/founder-hub/manual-drafts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          draftId: activeDraftId,
          title: padTitle.trim(),
          text: padText.trim(),
          authorProfileId: selectedAuthorId || null,
          sourceUrns,
          sourceUrls,
          approve,
          useAsStyle,
        }),
      });
      setActiveDraftId(res.draft.id);
      setPadTitle(res.draft.title);
      setPadStatus(res.draft.status);
      setHasUnsavedChanges(false);
      await loadDrafts();
      setNotice(
        approve
          ? useAsStyle
            ? "Post approved, saved, and marked as a future author style example."
            : "Post approved and saved to My Drafts."
          : "Draft saved cleanly.",
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save draft.");
    } finally {
      setSavingPad(null);
    }
  }

  async function deleteDraft(draftId: string) {
    setError("");
    try {
      await api(`/api/founder-hub/manual-drafts/${encodeURIComponent(draftId)}`, { method: "DELETE" });
      if (activeDraftId === draftId) {
        setActiveDraftId(null);
        setPadStatus("pending_review");
        setHasUnsavedChanges(Boolean(padText.trim()));
      }
      setConfirmDeleteId(null);
      await loadDrafts();
      setNotice("Draft deleted.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete draft.");
    }
  }

  async function copyPadText(overrideText?: string) {
    const value = overrideText ?? padText;
    if (!value.trim()) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedPad(true);
      window.setTimeout(() => setCopiedPad(false), 1800);
      setNotice("Copied to clipboard.");
    } catch {
      setError("Clipboard permission unavailable — select and copy manually.");
    }
  }

  async function sendChatMessage(customPrompt?: string) {
    const text = (customPrompt ?? chatInput).trim();
    if (!text || chatLoading) return;

    const nextMessages: ChatMessage[] = [...chatMessages, { role: "user", content: text }];
    setChatMessages(nextMessages);
    if (!customPrompt) setChatInput("");
    setChatLoading(true);
    setError("");

    try {
      const referencePostIds = Array.from(linkedPostIds).slice(0, 8);
      const referencePosts = referencePostIds
        .map((id) => allPostsMap.get(id))
        .filter((item): item is SavedPost => Boolean(item))
        .map((item) => ({
          id: item.post.id,
          author: item.post.author || "LinkedIn member",
          authorHeadline: item.post.authorHeadline ?? undefined,
          text: (item.post.text || "").slice(0, 2200),
          postUrl: item.post.postUrl ?? undefined,
          keyword: item.post.keyword ?? undefined,
          notes: item.note || undefined,
        }));

      const res = await api<{ reply: string; model: string }>("/api/founder-hub/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: nextMessages.slice(-8).map((m) => ({ role: m.role, content: m.content })),
          referencePostIds,
          referencePosts,
          authorProfileId: selectedAuthorId || null,
          includeGlobalKnowledge: includeSuperKnowledge,
          currentDraft: sharePadWithChat ? { title: padTitle, text: padText.slice(0, 3500) } : undefined,
        }),
      });
      setChatMessages((prev) => [...prev, { role: "assistant", content: res.reply, model: res.model }]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "LinkedIn AI Chat failed.");
    } finally {
      setChatLoading(false);
    }
  }

  // Guided AI Pipeline handlers
  async function startGuidedPipeline() {
    if (!pipelinePrompt.trim() && linkedPostIds.size === 0) {
      setError("Link at least one post or enter a topic brief for the Guided AI Pipeline.");
      return;
    }
    setSubmittingPipeline(true);
    setError("");
    setNotice("");
    try {
      const res = await api<{ runId: string }>("/api/founder-hub/drafts/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          savedPostIds: Array.from(linkedPostIds).slice(0, 5),
          prompt: pipelinePrompt.trim(),
          postType,
          lengthPreset,
          authorProfileId: selectedAuthorId || undefined,
        }),
      });
      try {
        window.localStorage.setItem(storageKey, res.runId);
      } catch {}
      setActiveRunId(res.runId);
      setTrace({ runId: res.runId, status: "queued", entries: [] });
      setNotice("Guided AI pipeline started — preparing writing angle & hook formulas.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start guided drafting pipeline.");
    } finally {
      setSubmittingPipeline(false);
    }
  }

  async function submitFormulaSelection() {
    if (!activeRunId || !chosenFormulaId || !trace.formulaCheckpoint) return;
    const choice = trace.formulaCheckpoint.choices.find((c) => c.formula_id === chosenFormulaId);
    setSelectingFormula(true);
    setError("");
    try {
      await api("/api/founder-hub/drafts/select-formula", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          runId: activeRunId,
          formulaId: chosenFormulaId,
          angleId: choice?.angle_id ?? "",
        }),
      });
      setNotice("Formula locked — Evidence Grounder, Voice Writer & Auditor running.");
      setTrace((curr) => ({ ...curr, status: "running" }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not lock selected formula.");
    } finally {
      setSelectingFormula(false);
    }
  }

  async function cancelGuidedPipeline() {
    if (!activeRunId) return;
    setCancellingPipeline(true);
    try {
      await api("/api/founder-hub/drafts/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ runId: activeRunId }),
      });
      try {
        window.localStorage.removeItem(storageKey);
      } catch {}
      setActiveRunId("");
      setTrace((curr) => ({ ...curr, status: "cancelled" }));
      setNotice("Guided AI run cancelled.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not cancel run.");
    } finally {
      setCancellingPipeline(false);
    }
  }

  useEffect(() => {
    const w = window as unknown as Record<string, unknown>;
    setSpeechSupported(Boolean(w.SpeechRecognition || w.webkitSpeechRecognition));
    return () => {
      speechRef.current?.stop();
    };
  }, []);

  useEffect(() => {
    if (!focusMode) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFocusMode(false);
    };
    window.addEventListener("keydown", onEsc);
    return () => window.removeEventListener("keydown", onEsc);
  }, [focusMode]);

  if (viewMode === "voice") {
    return (
      <section className="mx-auto max-w-[1440px] space-y-4 px-4 py-5 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/85 dark:border-zinc-800 bg-white dark:bg-[#111114] px-5 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div>
            <CreatePublishBackLink className="mb-1.5" />
            <h1 className="text-base font-bold text-slate-900 dark:text-zinc-100">Voice Corpus, Training &amp; Agent Trace</h1>
            <p className="text-xs text-slate-500 dark:text-zinc-400">
              Sync founder LinkedIn posts, export JSONL fine-tuning examples, and inspect run traces.
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={() => setViewMode("studio")}>
            <PenLine size={14} className="mr-1.5" />
            Back to Writing Pad
          </Button>
        </div>
        <FounderHubPage user={user} embedded />
      </section>
    );
  }

  const progress = studioProgress(trace);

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
        {/* Clean Editorial Studio Header */}
        {!focusMode && (
          <header className="no-print flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200/80 dark:border-zinc-800 pb-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <CreatePublishBackLink />
              <span className="text-slate-300 dark:text-zinc-700">/</span>
              <h1 className="text-[16px] font-semibold tracking-tight text-slate-900 dark:text-zinc-100">
                LinkedIn Studio
              </h1>
              <span
                className={`rounded-full border px-2 py-0.5 text-[10.5px] font-medium ${
                  padStatus === "approved"
                    ? "border-emerald-200 dark:border-emerald-500/25 bg-emerald-50 dark:bg-emerald-500/12 text-emerald-800 dark:text-emerald-300"
                    : padStatus === "flagged_warning"
                      ? "border-amber-200 dark:border-amber-500/25 bg-amber-50 dark:bg-amber-500/12 text-amber-800 dark:text-amber-300"
                      : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-slate-600 dark:text-zinc-400"
                }`}
              >
                {padStatus.replaceAll("_", " ")}
              </span>
              {hasUnsavedChanges && (
                <span className="rounded-full border border-amber-200 dark:border-amber-500/25 bg-amber-50 dark:bg-amber-500/12 px-2 py-0.5 text-[10.5px] font-medium text-amber-800 dark:text-amber-300">
                  Unsaved
                </span>
              )}

              {brainOptions.authors.length > 0 && (
                <label className="inline-flex h-7 items-center gap-1.5 rounded-full border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2.5 text-[11px] text-slate-700 dark:text-zinc-300 hover:border-slate-300 dark:hover:border-zinc-700">
                  <UserCheck size={12} className="text-slate-500 dark:text-zinc-400" />
                  <span className="sr-only">Author voice profile</span>
                  <select
                    value={selectedAuthorId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setSelectedAuthorId(nextId);
                      void loadBrain(nextId);
                    }}
                    className="bg-transparent font-medium outline-none cursor-pointer"
                  >
                    {brainOptions.authors.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.displayName}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <button
                type="button"
                onClick={() => setViewMode("voice")}
                className="inline-flex h-7 items-center gap-1.5 rounded-full border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2.5 text-[11px] font-medium text-slate-600 dark:text-zinc-400 transition hover:border-slate-300 dark:hover:border-zinc-700 hover:text-slate-900 dark:hover:text-zinc-100"
              >
                <Database size={12} />
                Voice &amp; Sync
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setExpandPad((v) => !v)}
                className="hidden lg:inline-flex h-8 border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-xs text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-900"
              >
                {expandPad ? <Minimize2 size={13} className="mr-1.5" /> : <Maximize2 size={13} className="mr-1.5" />}
                {expandPad ? "Side Screen" : "Expand"}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setFocusMode(true)}
                className="h-8 border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-xs text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-900"
              >
                <Maximize2 size={12.5} className="mr-1.5" />
                Focus
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={startNewBlankDraft}
                className="h-8 border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-xs text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-900"
              >
                <FilePlus2 size={13} className="mr-1.5" />
                New Draft
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!padText.trim()}
                onClick={() => void copyPadText()}
                className="h-8 border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-xs text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-900"
              >
                {copiedPad ? (
                  <Check size={13} className="mr-1.5 text-emerald-700 dark:text-emerald-300" />
                ) : (
                  <ClipboardCopy size={13} className="mr-1.5" />
                )}
                {copiedPad ? "Copied" : "Copy"}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={Boolean(savingPad) || !padText.trim()}
                onClick={() => void savePad(false)}
                className="h-8 border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-xs text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-900"
              >
                {savingPad === "draft" ? (
                  <LoaderCircle size={13} className="mr-1.5 animate-spin" />
                ) : (
                  <Save size={13} className="mr-1.5" />
                )}
                Save Draft
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={Boolean(savingPad) || !padText.trim()}
                onClick={() => void savePad(true)}
                className="h-8 bg-slate-900 dark:bg-white text-xs text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200"
              >
                {savingPad === "approve" ? (
                  <LoaderCircle size={13} className="mr-1.5 animate-spin" />
                ) : (
                  <CheckCircle2 size={13} className="mr-1.5" />
                )}
                {padStatus === "approved" ? "Save Approved" : "Approve & Save"}
              </Button>
            </div>
          </header>
        )}

        {focusMode && (
          <div className="no-print fixed right-4 top-3 z-50 flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              disabled={Boolean(savingPad) || !padText.trim()}
              onClick={() => void savePad(false)}
              className="h-7.5 rounded-full bg-slate-900 dark:bg-white px-3 text-[11px] font-medium text-white dark:text-zinc-950 shadow-sm"
            >
              <Save size={11.5} className="mr-1" />
              {savingPad === "draft" ? "Saving..." : hasUnsavedChanges ? "Save Draft*" : "Saved"}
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

      {(notice || error) && !focusMode && (
        <div
          role={error ? "alert" : "status"}
          className={`no-print flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2 text-xs ${
            error
              ? "border-red-200 dark:border-rose-500/25 bg-red-50 dark:bg-rose-500/12 text-red-900 dark:text-rose-200"
              : "border-emerald-200 dark:border-emerald-500/25 bg-emerald-50 dark:bg-emerald-500/12 text-emerald-950 dark:text-emerald-100"
          }`}
        >
          <span className="flex items-center gap-2">
            {error ? <AlertCircle size={14} /> : <Check size={14} />}
            {error || notice}
          </span>
          <button
            type="button"
            aria-label="Dismiss notification"
            onClick={() => {
              setError("");
              setNotice("");
            }}
            className="rounded p-1 hover:bg-black/5"
          >
            <X size={13} />
          </button>
        </div>
      )}

      {contentBriefBanner && !focusMode && (
        <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 dark:border-sky-500/25 bg-blue-50/70 dark:bg-sky-500/12 px-4 py-2.5 text-xs text-blue-950 dark:text-sky-100">
          <div className="min-w-0 flex-1">
            <p className="font-semibold">Content Workspace Brief Loaded: {contentBriefBanner.title}</p>
            <p className="mt-0.5 line-clamp-2 text-[11px] text-blue-900/80 dark:text-sky-200/80">{contentBriefBanner.brief}</p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 bg-white dark:bg-[#111114] text-[11px]"
              onClick={() => insertAtCursor(contentBriefBanner.brief)}
            >
              Insert into Pad
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 bg-white dark:bg-[#111114] text-[11px]"
              onClick={() => {
                setSideTab("chat");
                setAiMode("chat");
                setExpandPad(false);
                void sendChatMessage(
                  `Help me outline and write a sharp LinkedIn post from this Content Workspace brief:\n\n${contentBriefBanner.brief}`,
                );
              }}
            >
              Draft in AI Chat
            </Button>
            <button
              type="button"
              aria-label="Close brief banner"
              onClick={() => setContentBriefBanner(null)}
              className="rounded p-1 hover:bg-blue-100 dark:hover:bg-sky-500/25"
            >
              <X size={13} />
            </button>
          </div>
        </div>
      )}

        {/* Main Split Studio */}
        <div
          className={
            focusMode
              ? "flex min-h-0 flex-1 flex-col overflow-hidden"
              : `grid min-h-0 flex-1 gap-3.5 ${
                  expandPad ? "grid-cols-1" : "grid-cols-1 lg:grid-cols-[minmax(0,1.45fr)_minmax(350px,1fr)]"
                }`
          }
        >
          {/* LEFT COLUMN: REAL TACTILE LINKEDIN STATIONERY PAD */}
          <section
            className={
              focusMode
                ? "flex min-h-0 flex-1 flex-col overflow-hidden bg-[#F4F3EF] dark:bg-[#09090B]"
                : "flex min-h-[540px] min-w-0 flex-col overflow-hidden rounded-2xl border border-slate-200/85 dark:border-zinc-800 bg-[#F4F3EF] dark:bg-[#09090B] shadow-2xs lg:h-full lg:min-h-0"
            }
          >
            {/* Unified Single-Row Composer Toolbar */}
            <div className="no-print relative z-20 flex shrink-0 flex-wrap items-center justify-between gap-1.5 border-b border-slate-200/80 dark:border-zinc-800 bg-white px-3 py-1.5 dark:bg-[#111114]">
              <div className="flex flex-wrap items-center gap-0.5">
                <div className="mr-1 inline-flex items-center rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50/80 dark:bg-zinc-900 p-0.5 text-[11px] font-medium">
                  <button
                    type="button"
                    onClick={() => setPadMode("write")}
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 transition ${
                      padMode === "write"
                        ? "bg-white dark:bg-zinc-800 text-slate-900 dark:text-zinc-100 shadow-2xs"
                        : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                    }`}
                  >
                    <PenLine size={11} />
                    Write
                  </button>
                  <button
                    type="button"
                    onClick={() => setPadMode("preview")}
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 transition ${
                      padMode === "preview"
                        ? "bg-[#EEF2FF] dark:bg-indigo-500/20 text-[#4F46E5] dark:text-indigo-300"
                        : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                    }`}
                  >
                    <Eye size={11} />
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
                      className="grid size-6.5 place-items-center rounded-md text-slate-600 dark:text-zinc-400 transition hover:bg-slate-100 dark:hover:bg-zinc-800 hover:text-slate-900 dark:hover:text-zinc-100 disabled:cursor-not-allowed disabled:opacity-35"
                    >
                      <Undo2 size={13} />
                    </button>
                    <button
                      type="button"
                      title="Redo (Ctrl+Y / Ctrl+Shift+Z)"
                      aria-label="Redo edit"
                      disabled={!canRedo}
                      onClick={handleRedoPad}
                      className="grid size-6.5 place-items-center rounded-md text-slate-600 dark:text-zinc-400 transition hover:bg-slate-100 dark:hover:bg-zinc-800 hover:text-slate-900 dark:hover:text-zinc-100 disabled:cursor-not-allowed disabled:opacity-35"
                    >
                      <Redo2 size={13} />
                    </button>
                    <span className="mx-0.5 h-4 w-px bg-slate-200 dark:bg-zinc-800" aria-hidden="true" />
                    <button
                      type="button"
                      title="LinkedIn Unicode Bold (select text first)"
                      aria-label="Bold selection for LinkedIn"
                      onClick={() => applyUnicodeFormat("bold")}
                      className="grid size-6.5 place-items-center rounded-md text-slate-600 dark:text-zinc-400 transition hover:bg-slate-100 dark:hover:bg-zinc-800 hover:text-slate-900 dark:hover:text-zinc-100"
                    >
                      <Bold size={13} />
                    </button>
                    <button
                      type="button"
                      title="LinkedIn Unicode Italic (select text first)"
                      aria-label="Italic selection for LinkedIn"
                      onClick={() => applyUnicodeFormat("italic")}
                      className="grid size-6.5 place-items-center rounded-md text-slate-600 dark:text-zinc-400 transition hover:bg-slate-100 dark:hover:bg-zinc-800 hover:text-slate-900 dark:hover:text-zinc-100"
                    >
                      <Italic size={13} />
                    </button>
                    <span className="mx-0.5 h-4 w-px bg-slate-200 dark:bg-zinc-800" aria-hidden="true" />
                    {[
                      { label: "¶", title: "Insert paragraph break", snippet: "\n\n" },
                      { label: "• Bullet", title: "Insert bullet point", snippet: "\n• " },
                      { label: "1. List", title: "Insert numbered item", snippet: "\n1. " },
                      { label: "Quote", title: "Insert pull quote", snippet: '\n> "' },
                      { label: "→", title: "Insert takeaway arrow", snippet: "\n→ " },
                      {
                        label: "? Hook",
                        title: "Insert closing question",
                        snippet: "\n\nWhat part of this still breaks in your environment?",
                      },
                    ].map((tool) => (
                      <button
                        key={tool.label}
                        type="button"
                        title={tool.title}
                        onClick={() => insertAtCursor(tool.snippet)}
                        className="rounded-md px-1.5 py-0.5 text-[11px] font-medium text-slate-600 dark:text-zinc-400 transition hover:bg-slate-100 dark:hover:bg-zinc-800 hover:text-slate-900 dark:hover:text-zinc-100"
                      >
                        {tool.label}
                      </button>
                    ))}
                    {speechSupported && (
                      <button
                        type="button"
                        onClick={toggleVoiceDictation}
                        title={listening ? "Stop voice dictation" : "Dictate post with mic"}
                        aria-label="Voice dictation"
                        className={`inline-flex h-6.5 cursor-pointer items-center gap-1 rounded-md px-1.5 text-[11px] font-medium transition ${
                          listening
                            ? "bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-300"
                            : "text-slate-600 hover:bg-slate-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
                        }`}
                      >
                        {listening ? <MicOff size={13} /> : <Mic size={13} />}
                        {listening && <span className="size-1.5 animate-pulse rounded-full bg-rose-500" />}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowFindBar((v) => !v)}
                      title="Find & Replace (Ctrl+F)"
                      aria-label="Find and Replace"
                      className={`grid size-6.5 place-items-center rounded-md transition ${
                        showFindBar
                          ? "bg-[#EEF2FF] text-[#4F46E5] dark:bg-indigo-500/20 dark:text-indigo-300"
                          : "text-slate-600 hover:bg-slate-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
                      }`}
                    >
                      <Search size={13} />
                    </button>
                  </>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                <span
                  className={
                    overCharLimit
                      ? "font-semibold text-red-700 dark:text-rose-300"
                      : charCount > maxChars * 0.88
                        ? "text-amber-700 dark:text-amber-300"
                        : ""
                  }
                >
                  {charCount.toLocaleString()}/{maxChars.toLocaleString()}
                </span>
                {ruleWarnings.bannedHits.length > 0 && (
                  <span className="rounded-full bg-red-50 dark:bg-rose-500/12 px-2 py-0.5 text-[10px] text-red-700 dark:text-rose-300">
                    Avoid: {ruleWarnings.bannedHits[0]}
                  </span>
                )}
                {ruleWarnings.termHits.length > 0 && (
                  <span className="rounded-full bg-amber-50 dark:bg-amber-500/12 px-2 py-0.5 text-[10px] text-amber-800 dark:text-amber-300">
                    Prefer &ldquo;{ruleWarnings.termHits[0].use_instead}&rdquo;
                  </span>
                )}
              </div>
            </div>

            {/* Compact Find & Replace Strip */}
            {showFindBar && padMode === "write" && (
              <div className="no-print flex shrink-0 flex-wrap items-center gap-1.5 border-b border-slate-200 dark:border-zinc-800 bg-slate-50/90 dark:bg-[#17171B] px-3.5 py-1.5 text-xs">
                <Search size={12} className="text-slate-400" />
                <input
                  type="text"
                  autoFocus
                  value={findQuery}
                  onChange={(e) => {
                    setFindQuery(e.target.value);
                    setFindCursor(0);
                  }}
                  placeholder="Find in post..."
                  className="h-7 w-36 rounded-md border border-slate-200 bg-white px-2 text-xs outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                />
                <span className="min-w-[40px] text-[10.5px] text-slate-500 dark:text-zinc-400">
                  {findQuery.trim()
                    ? findOffsets.length > 0
                      ? `${(findCursor % findOffsets.length) + 1}/${findOffsets.length}`
                      : "0/0"
                    : ""}
                </span>
                <button
                  type="button"
                  disabled={findOffsets.length === 0}
                  onClick={() => jumpToFindOffset(findCursor - 1)}
                  aria-label="Previous match"
                  className="grid size-6.5 place-items-center rounded border border-slate-200 bg-white disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-900"
                >
                  <ChevronUp size={12} />
                </button>
                <button
                  type="button"
                  disabled={findOffsets.length === 0}
                  onClick={() => jumpToFindOffset(findCursor + 1)}
                  aria-label="Next match"
                  className="grid size-6.5 place-items-center rounded border border-slate-200 bg-white disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-900"
                >
                  <ChevronDown size={12} />
                </button>
                <Replace size={12} className="ml-1 text-slate-400" />
                <input
                  type="text"
                  value={replaceQuery}
                  onChange={(e) => setReplaceQuery(e.target.value)}
                  placeholder="Replace..."
                  className="h-7 w-32 rounded-md border border-slate-200 bg-white px-2 text-xs outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                />
                <button
                  type="button"
                  disabled={findOffsets.length === 0}
                  onClick={replaceCurrentFindMatch}
                  className="h-7 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-900"
                >
                  Replace
                </button>
                <button
                  type="button"
                  disabled={findOffsets.length === 0}
                  onClick={replaceAllFindMatches}
                  className="h-7 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-900"
                >
                  All
                </button>
                <button
                  type="button"
                  onClick={() => setShowFindBar(false)}
                  aria-label="Close find"
                  className="ml-auto grid size-6.5 place-items-center text-slate-400 hover:text-slate-700"
                >
                  <X size={13} />
                </button>
              </div>
            )}

            {/* Centered Real Stationery Sheet */}
            <div
              className={`min-h-0 flex-1 overflow-y-auto ${
                focusMode || expandPad ? "px-3 py-4 sm:px-6 sm:py-6" : "px-2.5 py-2.5 sm:px-4 sm:py-3.5"
              }`}
            >
              <div
                className={`writer-print-sheet mx-auto flex min-h-full flex-col rounded-2xl border transition-colors ${
                  focusMode || expandPad
                    ? "px-6 py-6 shadow-[0_8px_30px_rgba(15,23,42,0.06)] sm:px-11 sm:py-8"
                    : "px-5 py-5 shadow-[0_6px_24px_rgba(15,23,42,0.055)] sm:px-8 sm:py-6"
                } ${STUDIO_PAPER_TONE_CLASS[paperPrefs.paperTone]} ${
                  STUDIO_PAPER_RULING_CLASS[paperPrefs.paperRuling]
                } ${STUDIO_PAPER_FONT_CLASS[paperPrefs.fontFamily]}`}
                style={{
                  maxWidth: paperPrefs.sheetWidth === "wide" ? "980px" : "740px",
                }}
              >
                {/* Stationery Sheet Top Meta & Paper Controls */}
                <div className="space-y-3 border-b border-current/10 pb-3.5">
                  <div className="no-print relative z-20 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="flex flex-wrap items-center gap-2 opacity-65">
                      <span>{activeAuthor.displayName}</span>
                      <span>·</span>
                      <span>{wordCount(padText)} words</span>
                      <span>·</span>
                      <span>
                        {padText.trim()
                          ? firstFold.folded
                            ? `Folded at 210c`
                            : `Fold ${firstFold.aboveFold.length}/210`
                          : "Fits above …see more"}
                      </span>
                    </div>

                    <div className="relative flex items-center gap-1">
                      <StudioPaperStyleButton prefs={paperPrefs} onChange={updatePaperPrefs} showWidthOption />
                      <button
                        type="button"
                        onClick={downloadPostTxt}
                        title="Download post (.txt)"
                        aria-label="Download post text"
                        className="grid size-7 cursor-pointer place-items-center rounded-md opacity-75 hover:bg-black/5 hover:opacity-100 dark:hover:bg-white/10"
                      >
                        <Download size={12.5} />
                      </button>
                      <button
                        type="button"
                        onClick={() => window.print()}
                        title="Print / Save PDF"
                        aria-label="Print post"
                        className="grid size-7 cursor-pointer place-items-center rounded-md opacity-75 hover:bg-black/5 hover:opacity-100 dark:hover:bg-white/10"
                      >
                        <Printer size={12.5} />
                      </button>
                    </div>
                  </div>

                  <input
                    type="text"
                    value={padTitle}
                    onChange={(e) => {
                      setPadTitle(e.target.value);
                      setHasUnsavedChanges(true);
                    }}
                    placeholder="Post headline, hook idea, or topic angle…"
                    aria-label="Draft angle or working title"
                    className="w-full bg-transparent text-2xl font-bold tracking-tight outline-none placeholder:opacity-35 sm:text-3xl"
                  />

                  {!padText.trim() && (
                    <div className="no-print flex flex-wrap items-center gap-1.5 pt-0.5">
                      <span className="text-[11px] opacity-55">Quick hooks:</span>
                      {LINKEDIN_STARTER_TEMPLATES.map((tpl) => (
                        <button
                          key={tpl.label}
                          type="button"
                          onClick={() => {
                            if (!padTitle.trim()) setPadTitle(tpl.title);
                            commitPadAction(tpl.text);
                            setHasUnsavedChanges(true);
                            requestAnimationFrame(() => editorRef.current?.focus());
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

                {/* Writing Canvas / LinkedIn Preview */}
                <div className="mt-4 flex flex-1 flex-col">
                  {padMode === "write" ? (
                    <textarea
                      ref={editorRef}
                      id="linkedin-writing-pad"
                      aria-label="LinkedIn post editor"
                      value={padText}
                      onChange={(e) => {
                        commitPadTyping(e.target.value);
                        setHasUnsavedChanges(true);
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
                          } else if (key === "f") {
                            e.preventDefault();
                            setShowFindBar(true);
                          }
                        }
                      }}
                      placeholder={`Start writing your LinkedIn post as ${activeAuthor.displayName}… Select text and click B / I for Unicode LinkedIn formatting. First ~210 chars show above "…see more".`}
                      className={`min-h-[220px] w-full flex-1 resize-none bg-transparent outline-none placeholder:opacity-45 ${
                        STUDIO_PAPER_SIZE_CLASS[paperPrefs.fontSize]
                      }`}
                    />
                  ) : (
                    <div className="flex-1 py-1 text-slate-900 dark:text-zinc-100">
                      <LinkedInPreviewCard
                        authorName={activeAuthor.displayName}
                        authorRole={activeAuthor.roleTitle || `${brainOptions.companyName}`}
                        text={padText}
                      />
                    </div>
                  )}
                </div>

                {/* Pad Footer: Linked Sources + Style Learning Toggle + Audit Notes */}
                <footer className="no-print mt-auto space-y-2.5 border-t border-current/10 pt-3.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-slate-500 dark:text-zinc-400">
                  Linked References ({linkedPosts.length}):
                </span>
                {linkedPosts.length === 0 ? (
                  <span className="text-[11px] text-slate-400 dark:text-zinc-500">
                    None linked yet — pick posts from Saved Posts tab.
                  </span>
                ) : (
                  linkedPosts.map((item) => (
                    <span
                      key={item.post.id}
                      className="inline-flex items-center gap-1 rounded-full border border-blue-200 dark:border-sky-500/25 bg-blue-50 dark:bg-sky-500/12 px-2.5 py-0.5 text-[11px] font-medium text-blue-900 dark:text-sky-200"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setReadingPostId(item.post.id);
                          setSideTab("posts");
                          setExpandPad(false);
                        }}
                        className="max-w-36 truncate hover:underline"
                      >
                        {item.post.author}
                      </button>
                      <button
                        type="button"
                        aria-label={`Unlink post by ${item.post.author}`}
                        onClick={() => toggleLinkPost(item.post.id)}
                        className="rounded-full p-0.5 hover:bg-blue-100 dark:hover:bg-sky-500/25"
                      >
                        <X size={11} />
                      </button>
                    </span>
                  ))
                )}
              </div>

              <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-600 dark:text-zinc-400">
                <input
                  type="checkbox"
                  checked={useAsStyle}
                  onChange={(e) => {
                    setUseAsStyle(e.target.checked);
                    setHasUnsavedChanges(true);
                  }}
                  className="accent-emerald-700"
                />
                Use final post as future style example
              </label>
            </div>

            {loadedMeta && (loadedMeta.groundedEvidence.length > 0 || loadedMeta.warning?.spans?.length) && (
              <details className="rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-3">
                <summary className="cursor-pointer font-medium text-slate-800 dark:text-zinc-200">
                  AI Evidence &amp; Claim Audit (
                  {draftEvidenceLabel(
                    {
                      draft_text: loadedMeta.rawText,
                      audited_text: loadedMeta.auditedText,
                      evidence_score: loadedMeta.evidenceScore,
                      audit_details: loadedMeta.auditDetails,
                    },
                    loadedMeta.evidenceScore,
                    padText,
                  )}
                  )
                </summary>
                <div className="mt-2 space-y-2">
                  {loadedMeta.groundedEvidence.map((ev, idx) => (
                    <div key={`${ev.id}-${idx}`} className="rounded bg-slate-50 dark:bg-[#17171B] p-2 text-[11px]">
                      <Badge variant="outline" className="mb-1 text-[10px]">
                        {ev.label === "VERIFIED_INTERNAL" ? "Internal Truth" : "External Attributed"}
                      </Badge>
                      <p className="font-medium text-slate-800 dark:text-zinc-200">{ev.claim}</p>
                      <p className="mt-0.5 text-slate-600 dark:text-zinc-400">{ev.evidence}</p>
                      {ev.source_url && (
                        <a
                          href={ev.source_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mt-1 inline-flex items-center gap-1 text-blue-700 dark:text-sky-300 underline"
                        >
                          <ExternalLink size={10} /> Source
                        </a>
                      )}
                    </div>
                  ))}
                  {padText === (loadedMeta.auditedText ?? loadedMeta.rawText) && (
                    <DraftClaimChecks
                      audit={loadedMeta.auditDetails}
                      sources={loadedMeta.groundedEvidence}
                    />
                  )}
                </div>
              </details>
            )}
            <p className="flex items-center gap-1.5 text-[10.5px] opacity-55">
              <Info size={11.5} className="shrink-0" />
              LinkedIn folds desktop posts around ~210 chars (~3 lines). Use Preview in the toolbar to inspect your hook.
            </p>
          </footer>
              </div>
            </div>
        </section>

        {/* RIGHT COLUMN: STICKY 3-TAB SIDE SCREEN */}
        {!expandPad && !focusMode && (
          <aside className="no-print flex min-h-[480px] flex-col overflow-hidden rounded-2xl border border-slate-200/85 dark:border-zinc-800 bg-white dark:bg-[#111114] shadow-2xs lg:h-full lg:min-h-0">
            {/* 3-Tab Header */}
            <nav
              aria-label="Studio workspace side screen"
              className="grid shrink-0 grid-cols-3 border-b border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-[#17171B] p-1"
            >
              {[
                {
                  key: "posts" as const,
                  label: `Saved Posts (${savedPosts.length})`,
                  icon: Bookmark,
                },
                {
                  key: "chat" as const,
                  label: "AI Assistant",
                  icon: Sparkles,
                },
                {
                  key: "drafts" as const,
                  label: `My Drafts (${flatDrafts.length})`,
                  icon: History,
                },
              ].map((tab) => {
                const Icon = tab.icon;
                const active = sideTab === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setSideTab(tab.key)}
                    className={`flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-[11px] font-semibold transition ${
                      active
                        ? "bg-white dark:bg-[#111114] text-slate-900 dark:text-zinc-100 shadow-xs"
                        : "text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-200"
                    }`}
                  >
                    <Icon size={13} />
                    <span className="truncate">{tab.label}</span>
                  </button>
                );
              })}
            </nav>

            {/* TAB 1: SAVED POSTS + POST READER */}
            {sideTab === "posts" && (
              <div className="flex min-h-0 flex-1 flex-col">
                {readingPost ? (
                  /* Full In-Panel Post Reader */
                  <div className="flex min-h-0 flex-1 flex-col">
                    <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-zinc-800/70 px-4 py-2.5">
                      <button
                        type="button"
                        onClick={() => setReadingPostId(null)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                      >
                        <ArrowLeft size={14} /> Back to list
                      </button>
                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          variant={linkedPostIds.has(readingPost.post.id) ? "default" : "outline"}
                          onClick={() => toggleLinkPost(readingPost.post.id)}
                          className={`h-7 text-[11px] ${
                            linkedPostIds.has(readingPost.post.id)
                              ? "bg-blue-700 text-white hover:bg-blue-800"
                              : ""
                          }`}
                        >
                          {linkedPostIds.has(readingPost.post.id) ? "Linked ✓" : "+ Link to Pad"}
                        </Button>
                        {readingPost.post.postUrl && (
                          <a
                            href={readingPost.post.postUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 dark:border-zinc-800 px-2 text-[11px] font-medium text-slate-600 dark:text-zinc-400 hover:bg-slate-50 dark:hover:bg-zinc-900"
                          >
                            <ExternalLink size={11} /> LinkedIn
                          </a>
                        )}
                      </div>
                    </div>

                    <div className="flex-1 space-y-3 overflow-y-auto p-4">
                      <div>
                        <p className="text-sm font-bold text-slate-900 dark:text-zinc-100">{readingPost.post.author}</p>
                        {readingPost.post.authorHeadline && (
                          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-zinc-400">{readingPost.post.authorHeadline}</p>
                        )}
                        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[10px] text-slate-500 dark:text-zinc-400">
                          {formatDate(readingPost.post.publishedAt || readingPost.savedAt) && (
                            <span>{formatDate(readingPost.post.publishedAt || readingPost.savedAt)}</span>
                          )}
                          {(readingPost.post.likes ?? readingPost.post.reactions) !== null && (
                            <span>
                              · {(readingPost.post.likes ?? readingPost.post.reactions)?.toLocaleString()} reactions
                            </span>
                          )}
                          {readingPost.post.keyword && (
                            <Badge variant="outline" className="text-[10px]">
                              {readingPost.post.keyword}
                            </Badge>
                          )}
                        </div>
                      </div>

                      {readingPost.note && (
                        <div className="rounded-md border border-amber-200 dark:border-amber-500/25 bg-amber-50 dark:bg-amber-500/12 p-2.5 text-[11px] text-amber-950 dark:text-amber-100">
                          <span className="font-semibold">Your Note: </span>
                          {readingPost.note}
                        </div>
                      )}

                      <div className="whitespace-pre-wrap rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50/60 dark:bg-[#17171B] p-3.5 text-xs leading-relaxed text-slate-800 dark:text-zinc-200">
                        {readingPost.post.text}
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2 border-t border-slate-100 dark:border-zinc-800/70 bg-slate-50 dark:bg-[#17171B] px-4 py-2.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="h-8 flex-1 text-[11px]"
                        onClick={() => {
                          const firstSentence =
                            readingPost.post.text.split(/\n/).find((l) => l.trim())?.slice(0, 180) || "";
                          insertAtCursor(
                            `\n\nAs ${readingPost.post.author} recently highlighted: "${firstSentence}"\n`,
                          );
                          if (!linkedPostIds.has(readingPost.post.id)) toggleLinkPost(readingPost.post.id);
                        }}
                      >
                        <Quote size={12} className="mr-1" /> Cite in Pad
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        className="h-8 flex-1 bg-slate-900 dark:bg-white text-[11px] text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200"
                        onClick={() => {
                          if (!linkedPostIds.has(readingPost.post.id)) toggleLinkPost(readingPost.post.id);
                          setSideTab("chat");
                          setAiMode("chat");
                          setChatInput(
                            `What contrarian or MeshDefend-grounded LinkedIn angle can we build around ${readingPost.post.author}'s post?`,
                          );
                        }}
                      >
                        <MessageSquare size={12} className="mr-1" /> Discuss with AI
                      </Button>
                    </div>
                  </div>
                ) : (
                  /* Saved & Feed Posts Browser */
                  <>
                    <div className="space-y-2 border-b border-slate-100 dark:border-zinc-800/70 p-3">
                      <div className="flex items-center gap-1 rounded-md border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] p-0.5 text-[11px] font-medium">
                        {[
                          { key: "saved" as const, label: `Saved (${savedPosts.length})` },
                          { key: "linked" as const, label: `Linked (${linkedPosts.length})` },
                          { key: "all" as const, label: `All Feeds (${allPostsMap.size})` },
                        ].map((s) => (
                          <button
                            key={s.key}
                            type="button"
                            onClick={() => setPostScope(s.key)}
                            className={`flex-1 rounded px-2 py-1 transition ${
                              postScope === s.key
                                ? "bg-white dark:bg-[#111114] text-slate-900 dark:text-zinc-100 shadow-xs"
                                : "text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-200"
                            }`}
                          >
                            {s.label}
                          </button>
                        ))}
                      </div>

                      <div className="flex items-center gap-1.5">
                        <label className="relative flex-1">
                          <Search
                            size={13}
                            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-zinc-500"
                          />
                          <input
                            type="search"
                            value={postSearch}
                            onChange={(e) => setPostSearch(e.target.value)}
                            placeholder="Search author, topic, post text, notes…"
                            className={`${fieldCls} h-8 pl-8`}
                          />
                        </label>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => void loadPostsLibrary()}
                          disabled={postsLoading}
                          aria-label="Refresh posts library"
                          className="h-8 px-2"
                        >
                          {postsLoading ? <LoaderCircle size={13} className="animate-spin" /> : <RefreshCw size={13} />}
                        </Button>
                      </div>
                    </div>

                    <div className="flex-1 space-y-2 overflow-y-auto p-3">
                      {postsError && <p className="text-xs text-red-700 dark:text-rose-300">{postsError}</p>}
                      {!postsLoading && scopedPosts.length === 0 ? (
                        <div className="rounded-lg border border-dashed border-slate-200 dark:border-zinc-800 p-6 text-center text-xs text-slate-400 dark:text-zinc-500">
                          {postScope === "linked"
                            ? "No posts linked yet. Click + Link on any Saved or Feed post."
                            : "No matching posts found. Sync feeds or bookmark posts in Social Intelligence."}
                        </div>
                      ) : (
                        scopedPosts.slice(0, 80).map((item) => {
                          const isLinked = linkedPostIds.has(item.post.id);
                          const keywords = savedKeywords(item);
                          return (
                            <article
                              key={item.post.id}
                              className={`rounded-lg border p-3 transition ${
                                isLinked
                                  ? "border-blue-300 dark:border-sky-500/35 bg-blue-50/40 dark:bg-sky-500/10"
                                  : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] hover:border-slate-300 dark:hover:border-zinc-700"
                              }`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <button
                                  type="button"
                                  onClick={() => setReadingPostId(item.post.id)}
                                  className="min-w-0 flex-1 text-left"
                                >
                                  <p className="truncate text-xs font-semibold text-slate-900 dark:text-zinc-100">
                                    {item.post.author}
                                  </p>
                                  {item.post.authorHeadline && (
                                    <p className="truncate text-[10px] text-slate-500 dark:text-zinc-400">
                                      {item.post.authorHeadline}
                                    </p>
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => toggleLinkPost(item.post.id)}
                                  className={`shrink-0 rounded px-2 py-1 text-[10px] font-semibold transition ${
                                    isLinked
                                      ? "bg-blue-700 text-white"
                                      : "border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800"
                                  }`}
                                >
                                  {isLinked ? "Linked ✓" : "+ Link"}
                                </button>
                              </div>

                              <button
                                type="button"
                                onClick={() => setReadingPostId(item.post.id)}
                                className="mt-1.5 block w-full text-left"
                              >
                                <p className="line-clamp-3 text-[11px] leading-relaxed text-slate-700 dark:text-zinc-300">
                                  {item.post.text}
                                </p>
                              </button>

                              <div className="mt-2 flex flex-wrap items-center justify-between gap-1 text-[10px] text-slate-400 dark:text-zinc-500">
                                <div className="flex items-center gap-1.5">
                                  {formatDate(item.post.publishedAt || item.savedAt) && (
                                    <span>{formatDate(item.post.publishedAt || item.savedAt)}</span>
                                  )}
                                  {keywords[0] && (
                                    <span className="rounded bg-slate-100 dark:bg-zinc-800 px-1.5 py-0.5 text-slate-600 dark:text-zinc-400">
                                      {keywords[0]}
                                    </span>
                                  )}
                                </div>
                                <button
                                  type="button"
                                  onClick={() => setReadingPostId(item.post.id)}
                                  className="font-medium text-blue-700 dark:text-sky-300 hover:underline"
                                >
                                  Read full →
                                </button>
                              </div>
                            </article>
                          );
                        })
                      )}
                    </div>
                  </>
                )}
              </div>
            )}

            {/* TAB 2: AI ASSISTANT (CHAT CO-PILOT + GUIDED AI PIPELINE) */}
            {sideTab === "chat" && (
              <div className="flex min-h-0 flex-1 flex-col">
                <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-zinc-800/70 bg-slate-50/70 dark:bg-[#17171B] px-3 py-2">
                  <div className="flex items-center gap-1 rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-0.5 text-[11px] font-medium">
                    <button
                      type="button"
                      onClick={() => setAiMode("chat")}
                      className={`inline-flex items-center gap-1 rounded px-2.5 py-1 transition ${
                        aiMode === "chat" ? "bg-slate-900 dark:bg-white text-white dark:text-zinc-950" : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                      }`}
                    >
                      <MessageSquare size={11} />
                      Chat Co-Pilot
                    </button>
                    <button
                      type="button"
                      onClick={() => setAiMode("guided")}
                      className={`inline-flex items-center gap-1 rounded px-2.5 py-1 transition ${
                        aiMode === "guided" ? "bg-emerald-700 text-white" : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                      }`}
                    >
                      <Wand2 size={11} />
                      Guided AI Pipeline
                    </button>
                  </div>

                  {aiMode === "chat" && chatMessages.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setChatMessages([])}
                      className="text-[11px] text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-200"
                    >
                      Clear chat
                    </button>
                  )}
                </div>

                {aiMode === "chat" ? (
                  <>
                    {/* Context Share Toggles */}
                    <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 dark:border-zinc-800/70 px-3 py-2 text-[10px]">
                      <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 py-1 text-slate-700 dark:text-zinc-300">
                        <input
                          type="checkbox"
                          checked={sharePadWithChat}
                          onChange={(e) => setSharePadWithChat(e.target.checked)}
                          className="accent-slate-900"
                        />
                        Share Pad
                      </label>
                      <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 py-1 text-slate-700 dark:text-zinc-300">
                        <input
                          type="checkbox"
                          checked={includeSuperKnowledge}
                          onChange={(e) => setIncludeSuperKnowledge(e.target.checked)}
                          className="accent-blue-700"
                        />
                        Super Knowledge
                      </label>
                      <span
                        title={
                          linkedPosts.length
                            ? `Linked posts: ${linkedPosts.map((p) => p.post.author).join(", ")}`
                            : "No posts linked yet"
                        }
                        className={`ml-auto truncate max-w-52 ${
                          linkedPosts.length ? "font-medium text-blue-700 dark:text-sky-300" : "text-slate-500 dark:text-zinc-400"
                        }`}
                      >
                        {linkedPosts.length
                          ? `${linkedPosts.length} linked (${linkedPosts
                              .slice(0, 2)
                              .map((p) => p.post.author.split(" ")[0])
                              .join(", ")}${linkedPosts.length > 2 ? ` +${linkedPosts.length - 2}` : ""})`
                          : "0 linked"}{" "}
                        · {activeAuthor.displayName}
                      </span>
                    </div>

                    {/* Chat Messages */}
                    <div className="flex-1 space-y-3 overflow-y-auto p-3">
                      {chatMessages.length === 0 ? (
                        <div className="space-y-3 py-2">
                          <div className="rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-[#17171B] p-3 text-xs leading-relaxed text-slate-600 dark:text-zinc-400">
                            Ask for opening hook alternatives, structural critiques of your first 210 characters,
                            grounded angles from your linked posts, or exact wording refinements in{" "}
                            <strong className="text-slate-900 dark:text-zinc-100">{activeAuthor.displayName}&apos;s</strong> voice.
                            Replies never overwrite your Writing Pad unless you click Insert.
                          </div>
                          <div className="space-y-1.5">
                            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400 dark:text-zinc-500">
                              Quick starters
                            </p>
                            {quickPrompts.map((q) => (
                              <button
                                key={q}
                                type="button"
                                onClick={() => void sendChatMessage(q)}
                                className="block w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-3 py-2 text-left text-[11px] font-medium text-slate-700 dark:text-zinc-300 hover:border-blue-300 hover:bg-blue-50/40"
                              >
                                {q}
                              </button>
                            ))}
                          </div>
                        </div>
                      ) : (
                        chatMessages.map((msg, idx) => (
                          <div
                            key={idx}
                            className={`rounded-2xl p-3.5 text-xs leading-relaxed ${
                              msg.role === "user"
                                ? "ml-6 bg-slate-900 dark:bg-white dark:bg-[#27272D] text-white dark:text-zinc-950 dark:text-zinc-100 whitespace-pre-wrap"
                                : "mr-1 border border-slate-200/90 dark:border-zinc-800 bg-white dark:bg-[#111114] text-slate-800 dark:text-zinc-200 shadow-2xs"
                            }`}
                          >
                            {msg.role === "assistant" ? (
                              <MarkdownMessage content={msg.content} />
                            ) : (
                              <div className="whitespace-pre-wrap break-words">{msg.content}</div>
                            )}
                            {msg.role === "assistant" && (
                              <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-slate-200/80 dark:border-zinc-800 pt-2">
                                <button
                                  type="button"
                                  onClick={() => void copyPadText(msg.content)}
                                  className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 py-0.5 text-[10px] font-medium text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-900"
                                >
                                  <ClipboardCopy size={10} /> Copy reply
                                </button>
                                <button
                                  type="button"
                                  onClick={() => insertAtCursor(`\n\n${msg.content}`)}
                                  className="inline-flex items-center gap-1 rounded border border-blue-200 dark:border-sky-500/25 bg-blue-50 dark:bg-sky-500/12 px-2 py-0.5 text-[10px] font-medium text-blue-800 dark:text-sky-300 hover:bg-blue-100 dark:hover:bg-sky-500/25"
                                >
                                  <ArrowRight size={10} /> Insert into Pad
                                </button>
                                {msg.model && (
                                  <span className="ml-auto text-[10px] text-slate-400 dark:text-zinc-500">{msg.model}</span>
                                )}
                              </div>
                            )}
                          </div>
                        ))
                      )}
                      {chatLoading && (
                        <div className="flex items-center gap-2 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] px-3 py-2.5 text-xs text-slate-600 dark:text-zinc-400">
                          <LoaderCircle size={14} className="animate-spin text-blue-700 dark:text-sky-300" />
                          Thinking against workspace knowledge &amp; author voice…
                        </div>
                      )}
                      <div ref={chatBottomRef} />
                    </div>

                    {/* Sleek Floating Chat Input */}
                    <div className="border-t border-slate-100 dark:border-zinc-800/70 bg-gradient-to-t from-slate-50/70 dark:from-[#111114] to-white dark:to-[#111114] px-3 pb-3 pt-2">
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          void sendChatMessage();
                        }}
                        className="rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-3 py-2 shadow-2xs transition focus-within:border-slate-400 dark:focus-within:border-zinc-600 focus-within:ring-2 focus-within:ring-slate-900/5 dark:focus-within:ring-white/10"
                      >
                        <textarea
                          rows={2}
                          value={chatInput}
                          onChange={(e) => setChatInput(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && !e.shiftKey) {
                              e.preventDefault();
                              void sendChatMessage();
                            }
                          }}
                          placeholder="Ask AI Co-Pilot about your hook, voice, or linked posts…"
                          className="min-h-[42px] max-h-28 w-full resize-none border-0 bg-transparent px-0.5 py-0.5 text-xs leading-relaxed text-slate-900 dark:text-zinc-100 placeholder:text-slate-400 dark:placeholder:text-zinc-500 outline-none"
                        />
                        <div className="mt-1 flex items-center justify-between border-t border-slate-100 dark:border-zinc-800/70 pt-1.5">
                          <span className="text-[10px] text-slate-400 dark:text-zinc-500">
                            Enter to send · Won&apos;t overwrite pad
                          </span>
                          <button
                            type="submit"
                            disabled={chatLoading || !chatInput.trim()}
                            aria-label="Send message"
                            className="inline-flex h-7 items-center gap-1 rounded-xl bg-slate-900 dark:bg-white px-2.5 text-[11px] font-medium text-white dark:text-zinc-950 shadow-2xs transition hover:bg-slate-800 dark:hover:bg-zinc-200 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            {chatLoading ? <LoaderCircle size={12} className="animate-spin" /> : <Send size={12} />}
                            <span>Send</span>
                          </button>
                        </div>
                      </form>
                    </div>
                  </>
                ) : (
                  /* Guided AI Pipeline Mode */
                  <div className="flex-1 space-y-4 overflow-y-auto p-3.5 text-xs">
                    {metrics && !metrics.draftingConfigured && metrics.draftingBlockers?.length > 0 && (
                      <div className="rounded-lg border border-amber-200 dark:border-amber-500/25 bg-amber-50 dark:bg-amber-500/12 p-3 text-amber-950 dark:text-amber-100">
                        <p className="font-semibold">Pipeline Setup Incomplete</p>
                        <ul className="mt-1 list-disc pl-4 text-[11px]">
                          {metrics.draftingBlockers.map((b) => (
                            <li key={b}>{b}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    <div className="space-y-3 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50/60 dark:bg-[#17171B] p-3">
                      <div>
                        <p className="font-semibold text-slate-900 dark:text-zinc-100">4-Agent Grounded Draft Generator</p>
                        <p className="mt-0.5 text-[11px] text-slate-500 dark:text-zinc-400">
                          Uses {linkedPostIds.size}/5 linked posts, picks structure formulas first, then grounds claims
                          and loads the draft right into your Left Writing Pad.
                        </p>
                      </div>

                      <div>
                        <label htmlFor="pipeline-brief" className="mb-1 block font-medium text-slate-700 dark:text-zinc-300">
                          Topic / Direction Brief
                        </label>
                        <textarea
                          id="pipeline-brief"
                          rows={4}
                          disabled={pipelineBusy || awaitingFormula}
                          value={pipelinePrompt}
                          onChange={(e) => setPipelinePrompt(e.target.value)}
                          placeholder="E.g. Contrast data restoration with business recovery readiness using one practitioner lesson..."
                          className={fieldCls}
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <label className="text-[11px] font-medium text-slate-700 dark:text-zinc-300">
                          Post Type
                          <select
                            disabled={pipelineBusy || awaitingFormula}
                            value={postType}
                            onChange={(e) => setPostType(e.target.value)}
                            className={`${fieldCls} mt-1`}
                          >
                            {brainOptions.postTypes.map((pt) => (
                              <option key={pt.key} value={pt.key}>
                                {pt.label}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="text-[11px] font-medium text-slate-700 dark:text-zinc-300">
                          Target Length
                          <select
                            disabled={pipelineBusy || awaitingFormula}
                            value={lengthPreset}
                            onChange={(e) => setLengthPreset(e.target.value as "short" | "standard" | "deep")}
                            className={`${fieldCls} mt-1`}
                          >
                            {(["short", "standard", "deep"] as const).map((k) => (
                              <option key={k} value={k}>
                                {brainOptions.lengthPresets[k]?.label || k}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>

                      <div className="flex flex-wrap gap-2 pt-1">
                        <Button
                          type="button"
                          disabled={submittingPipeline || pipelineBusy || awaitingFormula || (metrics?.draftingConfigured === false)}
                          onClick={() => void startGuidedPipeline()}
                          className="flex-1 bg-emerald-700 text-xs text-white hover:bg-emerald-800"
                        >
                          {submittingPipeline || pipelineBusy ? (
                            <LoaderCircle size={13} className="mr-1.5 animate-spin" />
                          ) : (
                            <Wand2 size={13} className="mr-1.5" />
                          )}
                          {pipelineBusy ? "Pipeline Running…" : "Prepare Writing Options"}
                        </Button>
                        {(pipelineBusy || awaitingFormula) && (
                          <Button
                            type="button"
                            variant="outline"
                            disabled={cancellingPipeline}
                            onClick={() => void cancelGuidedPipeline()}
                            className="text-xs text-red-700 dark:text-rose-300 hover:bg-red-50 dark:hover:bg-rose-500/15"
                          >
                            Cancel
                          </Button>
                        )}
                      </div>
                    </div>

                    {/* Progress Tracker */}
                    {(pipelineBusy || trace.status === "failed" || awaitingFormula) && (
                      <div className="rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-3">
                        <p className="font-semibold text-slate-800 dark:text-zinc-200">{progress.label}</p>
                        <div className="mt-2 grid grid-cols-4 gap-1.5">
                          {progressStages.map((st, idx) => {
                            const state = progress.states[idx];
                            return (
                              <div
                                key={st.name}
                                className={`rounded border px-2 py-1 text-center text-[10px] font-medium ${
                                  state === "done"
                                    ? "border-emerald-200 dark:border-emerald-500/25 bg-emerald-50 dark:bg-emerald-500/12 text-emerald-800 dark:text-emerald-300"
                                    : state === "active"
                                      ? "border-blue-200 dark:border-sky-500/25 bg-blue-50 dark:bg-sky-500/12 text-blue-800 dark:text-sky-300"
                                      : state === "failed"
                                        ? "border-red-200 dark:border-rose-500/25 bg-red-50 dark:bg-rose-500/12 text-red-800 dark:text-rose-300"
                                        : "border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] text-slate-400 dark:text-zinc-500"
                                }`}
                              >
                                {st.name}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Formula Selection Checkpoint */}
                    {awaitingFormula && trace.formulaCheckpoint && (
                      <div className="space-y-2.5 rounded-lg border border-emerald-200 dark:border-emerald-500/25 bg-emerald-50/40 dark:bg-emerald-500/10 p-3">
                        <div>
                          <p className="font-semibold text-emerald-950 dark:text-emerald-100">Pick Hook Formula to Complete Draft</p>
                          <p className="mt-0.5 text-[11px] text-slate-600 dark:text-zinc-400">
                            Tension: {trace.formulaCheckpoint.coreTension}
                          </p>
                        </div>
                        {trace.formulaCheckpoint.choices.map((c) => {
                          const selected = chosenFormulaId === c.formula_id;
                          return (
                            <label
                              key={`${c.angle_id}-${c.formula_id}`}
                              className={`block cursor-pointer rounded-lg border p-2.5 transition ${
                                selected
                                  ? "border-emerald-600 bg-white dark:bg-[#111114] ring-1 ring-emerald-600"
                                  : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] hover:border-slate-300 dark:hover:border-zinc-700"
                              }`}
                            >
                              <div className="flex items-start gap-2">
                                <input
                                  type="radio"
                                  name="formula-choice"
                                  checked={selected}
                                  onChange={() => setChosenFormulaId(c.formula_id)}
                                  className="mt-0.5 accent-emerald-700"
                                />
                                <div className="min-w-0 flex-1">
                                  <p className="font-semibold text-slate-900 dark:text-zinc-100">
                                    {c.formula_name} · <span className="text-slate-500 dark:text-zinc-400">{c.angle_name}</span>
                                  </p>
                                  <p className="mt-1 rounded bg-slate-50 dark:bg-[#17171B] px-2 py-1 text-[11px] italic text-slate-800 dark:text-zinc-200">
                                    &ldquo;{c.suggested_hook}&rdquo;
                                  </p>
                                  <p className="mt-1 text-[10px] text-slate-500 dark:text-zinc-400">{c.fit_reason || c.rationale}</p>
                                </div>
                              </div>
                            </label>
                          );
                        })}
                        <Button
                          type="button"
                          disabled={!chosenFormulaId || selectingFormula}
                          onClick={() => void submitFormulaSelection()}
                          className="w-full bg-emerald-700 text-xs text-white hover:bg-emerald-800"
                        >
                          {selectingFormula ? <LoaderCircle size={13} className="mr-1.5 animate-spin" /> : null}
                          Write &amp; Audit Selected Structure
                        </Button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* TAB 3: MY DRAFTS (SAVED MANUAL + AI GENERATED DRAFTS) */}
            {sideTab === "drafts" && (
              <div className="flex min-h-0 flex-1 flex-col">
                <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-zinc-800/70 p-3">
                  <div className="flex items-center gap-1 rounded-md border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] p-0.5 text-[11px] font-medium">
                    {[
                      { key: "all" as const, label: "All" },
                      { key: "review" as const, label: "In Review" },
                      { key: "approved" as const, label: "Approved" },
                    ].map((f) => (
                      <button
                        key={f.key}
                        type="button"
                        onClick={() => setDraftsFilter(f.key)}
                        className={`rounded px-2.5 py-1 transition ${
                          draftsFilter === f.key
                            ? "bg-white dark:bg-[#111114] text-slate-900 dark:text-zinc-100 shadow-xs"
                            : "text-slate-500 dark:text-zinc-400 hover:text-slate-800 dark:hover:text-zinc-200"
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void loadDrafts()}
                    disabled={draftsLoading}
                    aria-label="Refresh drafts"
                    className="h-8 px-2"
                  >
                    {draftsLoading ? <LoaderCircle size={13} className="animate-spin" /> : <RefreshCw size={13} />}
                  </Button>
                </div>

                <div className="flex-1 space-y-2.5 overflow-y-auto p-3">
                  {flatDrafts.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-slate-200 dark:border-zinc-800 p-6 text-center text-xs text-slate-400 dark:text-zinc-500">
                      <FileText size={20} className="mx-auto mb-2 text-slate-300 dark:text-zinc-600" />
                      No saved or generated LinkedIn drafts match this filter yet.
                    </div>
                  ) : (
                    flatDrafts.map((item) => {
                      const isActive = activeDraftId === item.id;
                      const confirmingDel = confirmDeleteId === item.id;
                      return (
                        <article
                          key={item.id}
                          className={`rounded-lg border p-3 transition ${
                            isActive
                              ? "border-emerald-400 bg-emerald-50/40 dark:bg-emerald-500/10"
                              : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] hover:border-slate-300 dark:hover:border-zinc-700"
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <p className="line-clamp-1 text-xs font-semibold text-slate-900 dark:text-zinc-100">{item.title}</p>
                            <Badge
                              variant="outline"
                              className={
                                item.status === "approved"
                                  ? "shrink-0 border-emerald-200 dark:border-emerald-500/25 bg-emerald-50 dark:bg-emerald-500/12 text-[10px] text-emerald-800 dark:text-emerald-300"
                                  : item.status === "flagged_warning"
                                    ? "shrink-0 border-amber-200 dark:border-amber-500/25 bg-amber-50 dark:bg-amber-500/12 text-[10px] text-amber-800 dark:text-amber-300"
                                    : "shrink-0 border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] text-[10px] text-slate-600 dark:text-zinc-400"
                              }
                            >
                              {item.status.replaceAll("_", " ")}
                            </Badge>
                          </div>

                          <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-slate-600 dark:text-zinc-400">
                            {item.text}
                          </p>

                          <div className="mt-2 flex flex-wrap items-center gap-2 text-[10px] text-slate-400 dark:text-zinc-500">
                            <span>{wordCount(item.text)} words</span>
                            {formatDate(item.createdAt) && <span>· {formatDate(item.createdAt)}</span>}
                            {item.useAsStyle && (
                              <span className="rounded bg-blue-50 dark:bg-sky-500/12 px-1.5 py-0.5 font-medium text-blue-700 dark:text-sky-300">
                                Style example
                              </span>
                            )}
                            {isActive && (
                              <span className="font-semibold text-emerald-700 dark:text-emerald-300">In Pad</span>
                            )}
                          </div>

                          <div className="mt-2.5 flex items-center gap-1.5 border-t border-slate-100 dark:border-zinc-800/70 pt-2">
                            <Button
                              type="button"
                              size="sm"
                              variant={isActive ? "outline" : "default"}
                              onClick={() => loadDraftIntoPad(item)}
                              className={`h-7 flex-1 text-[11px] ${
                                !isActive ? "bg-slate-900 dark:bg-white text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200" : ""
                              }`}
                            >
                              {isActive ? "Reload into Pad" : "Load into Pad"}
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              onClick={() => void copyPadText(item.text)}
                              aria-label="Copy draft text"
                              className="h-7 px-2"
                            >
                              <ClipboardCopy size={12} />
                            </Button>
                            {confirmingDel ? (
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => void deleteDraft(item.id)}
                                  className="rounded bg-red-600 px-2 py-1 text-[10px] font-semibold text-white hover:bg-red-700"
                                >
                                  Confirm
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="rounded border border-slate-200 dark:border-zinc-800 px-1.5 py-1 text-[10px] text-slate-600 dark:text-zinc-400 hover:bg-slate-50 dark:hover:bg-zinc-900"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() => setConfirmDeleteId(item.id)}
                                aria-label="Delete draft"
                                className="h-7 px-2 text-slate-500 dark:text-zinc-400 hover:border-red-200 hover:bg-red-50 dark:hover:bg-rose-500/15 hover:text-red-700 dark:hover:text-rose-300"
                              >
                                <Trash2 size={12} />
                              </Button>
                            )}
                          </div>
                        </article>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </aside>
        )}
        </div>
      </div>
    </div>
  );
}
