"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CreatePublishBackLink } from "@/components/create-publish-back-link";
import {
  AlertCircle,
  BookOpen,
  Check,
  Database,
  FileText,
  History,
  Layers,
  LoaderCircle,
  Plus,
  Save,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Users,
  Wand2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";

export type BrainCategory =
  | "company_product"
  | "approved_claims"
  | "case_study"
  | "founder_story"
  | "voice_style"
  | "competitor_battlecard"
  | "audience_icp"
  | "content_playbook"
  | "transcript"
  | "custom";

export type BrainTrustTier = "verified_internal" | "author_work" | "external_blog";
export type BrainInjectMode = "always_core" | "rag_search" | "disabled";

export type BrainKnowledgeDoc = {
  id: string;
  slug: string;
  title: string;
  category: BrainCategory;
  trustTier: BrainTrustTier;
  authorProfileId: string | null;
  injectMode: BrainInjectMode;
  isActive: boolean;
  contentMarkdown: string;
  legacyPath: string | null;
  version: number;
  chunkCount?: number;
  updatedAt?: string;
};

export type BrainAuthor = {
  id: string;
  slug: string;
  displayName: string;
  roleTitle: string;
  linkedinProfileUrl: string;
  voiceSummary: string;
  stylePostUrns: string[];
  isDefault: boolean;
  active: boolean;
};

export type BrainBrandConfig = {
  companyName: string;
  ownedDomains: string[];
  competitorDomains: string[];
  positioningSummary: string;
  targetAudiences: Array<{ key: string; label: string; description: string }>;
  newsletterName: string;
  newsletterTagline: string;
  newsletterFooter: string;
  newsletterAccentHex: string;
  timezone: string;
  blogSyncCron: string;
  peopleSyncCron: string;
  socialSyncCron: string;
  blogLookbackDays: number;
};

export type BrainWritingRules = {
  bannedPhrases: string[];
  preferredTerms: Array<{ avoid: string; use_instead: string; reason?: string }>;
  editorialStandardsPrompt: string;
  blogSystemPrompt: string;
  newsletterSystemPrompt: string;
  requireClosingQuestion: boolean;
  allowQuestionHooks: boolean;
  maxPostChars: number;
  lengthPresets: {
    short: { min: number; max: number; label: string };
    standard: { min: number; max: number; label: string };
    deep: { min: number; max: number; label: string };
  };
  postTypes: Array<{ key: string; label: string; guidance: string }>;
};

export type BrainFramework = {
  id: string;
  code: string;
  kind: "formula" | "angle" | "preset";
  name: string;
  summary: string;
  skeleton: string;
  metadata: Record<string, unknown>;
  isActive: boolean;
  sortOrder: number;
};

export type HydratedBrain = {
  brand: BrainBrandConfig;
  authors: BrainAuthor[];
  activeAuthor: BrainAuthor;
  rules: BrainWritingRules;
  frameworks: BrainFramework[];
};

type KbChunk = {
  id: string;
  source_file: string;
  chunk_index: number;
  source_type: string;
  claim_type: string;
  content: string;
  metadata: Record<string, unknown>;
  updated_at: string;
};

type RetrievalTestResult = {
  coreBrandAuthorPrompt: string;
  alwaysCorePrompt: string;
  ragChunksPrompt: string;
  rulesPrompt: string;
  estimatedTokens: number;
  matchedDocs: Array<{ slug: string; title: string; category: string; trustTier: BrainTrustTier; snippet: string }>;
};

const categoryOptions: Array<{ value: BrainCategory; label: string }> = [
  { value: "company_product", label: "Company & Product" },
  { value: "approved_claims", label: "Approved Claims" },
  { value: "case_study", label: "Case Study" },
  { value: "founder_story", label: "Author Experience" },
  { value: "voice_style", label: "Voice & Style" },
  { value: "competitor_battlecard", label: "Competitor Battlecard" },
  { value: "audience_icp", label: "Audience / Buyer ICP" },
  { value: "content_playbook", label: "Content Playbook" },
  { value: "transcript", label: "Transcript" },
  { value: "custom", label: "Custom Category" },
];

const inputCls =
  "w-full rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-3 py-2 text-xs text-slate-900 dark:text-zinc-100 outline-none focus:border-slate-400 dark:focus:border-zinc-600 focus:ring-1 focus:ring-slate-400";

async function brainApi<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/knowledge-brain${path}`, {
    cache: "no-store",
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  const text = await res.text();
  let parsed: any = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    throw new Error(`Unexpected response from server (${res.status}).`);
  }
  if (!res.ok) {
    throw new Error(parsed?.error || `Request failed (${res.status}).`);
  }
  return parsed as T;
}

async function fileToBase64Payload(file: File) {
  return new Promise<{ name: string; mimeType: string; contentBase64: string }>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const raw = typeof reader.result === "string" ? reader.result : "";
      const b64 = raw.includes(",") ? raw.split(",")[1] : raw;
      resolve({ name: file.name, mimeType: file.type || "application/octet-stream", contentBase64: b64 });
    };
    reader.onerror = () => reject(new Error(`Failed to read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

export function KnowledgeBrainStudio({
  embedded = false,
  onBrainChanged,
}: {
  embedded?: boolean;
  onBrainChanged?: () => void;
}) {
  const [tab, setTab] = useState<"docs" | "chunks" | "brand" | "rules" | "presets">("docs");
  const [brain, setBrain] = useState<HydratedBrain | null>(null);
  const [docs, setDocs] = useState<BrainKnowledgeDoc[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Tab 1: Knowledge Library
  const [selectedDocId, setSelectedDocId] = useState("");
  const [docSearch, setDocSearch] = useState("");
  const [docCategoryFilter, setDocCategoryFilter] = useState<string>("all");
  const [docDraft, setDocDraft] = useState<BrainKnowledgeDoc | null>(null);
  const [docHistory, setDocHistory] = useState<Array<{ version: number; title: string; content_markdown: string }>>([]);
  const [showNewDocModal, setShowNewDocModal] = useState(false);
  const [newDocForm, setNewDocForm] = useState({
    title: "",
    category: "case_study" as BrainCategory,
    trustTier: "verified_internal" as BrainTrustTier,
    injectMode: "rag_search" as BrainInjectMode,
    authorProfileId: "",
    contentMarkdown: "",
  });

  // Tab 2: Files & Chunk Explorer
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploadMeta, setUploadMeta] = useState({
    title: "",
    category: "company_product" as BrainCategory,
    trustTier: "verified_internal" as BrainTrustTier,
    injectMode: "rag_search" as BrainInjectMode,
    authorProfileId: "",
  });
  const [chunks, setChunks] = useState<KbChunk[]>([]);
  const [chunkSearch, setChunkSearch] = useState("");
  const [chunkTypeFilter, setChunkTypeFilter] = useState("");
  const [editingChunkId, setEditingChunkId] = useState<string | null>(null);
  const [editingChunkText, setEditingChunkText] = useState("");
  const [ragQuery, setRagQuery] = useState("");
  const [ragAuthorId, setRagAuthorId] = useState("");
  const [ragResult, setRagResult] = useState<RetrievalTestResult | null>(null);

  // Tab 3: Brand, Authors & Newsletter
  const [brandForm, setBrandForm] = useState<BrainBrandConfig | null>(null);
  const [ownedDomainsInput, setOwnedDomainsInput] = useState("");
  const [competitorDomainsInput, setCompetitorDomainsInput] = useState("");
  const [authorForm, setAuthorForm] = useState<{
    id?: string;
    slug: string;
    displayName: string;
    roleTitle: string;
    linkedinProfileUrl: string;
    voiceSummary: string;
    isDefault: boolean;
    active: boolean;
  }>({
    slug: "",
    displayName: "",
    roleTitle: "",
    linkedinProfileUrl: "",
    voiceSummary: "",
    isDefault: false,
    active: true,
  });
  const [showAuthorForm, setShowAuthorForm] = useState(false);

  // Tab 4: Writing Rules & Frameworks
  const [rulesForm, setRulesForm] = useState<BrainWritingRules | null>(null);
  const [newBannedInput, setNewBannedInput] = useState("");
  const [newTermAvoid, setNewTermAvoid] = useState("");
  const [newTermUse, setNewTermUse] = useState("");
  const [newTermReason, setNewTermReason] = useState("");
  const [showNewFw, setShowNewFw] = useState(false);
  const [newFw, setNewFw] = useState({
    kind: "formula" as "formula" | "angle",
    code: "",
    name: "",
    summary: "",
    skeleton: "",
    goals: ["comments"] as string[],
    useWhen: "",
    caution: "",
  });

  // Tab 5: Prompt Starters & Learned Edits
  const [newPreset, setNewPreset] = useState({
    code: "",
    name: "",
    surface: "tools" as "tools" | "super_intelligence",
    skillId: "linkedin-interviewer",
    prompt: "",
  });
  const [editInsights, setEditInsights] = useState<{
    analyzedPairs: number;
    summaryNote: string;
    suggestedBannedPhrases: string[];
    suggestedPreferredTerms: Array<{ avoid: string; use_instead: string; reason: string }>;
    voicePatternsMarkdown: string;
  } | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await brainApi<{ brain: HydratedBrain; docs: BrainKnowledgeDoc[] }>("");
      setBrain(data.brain);
      setDocs(data.docs);
      setBrandForm(data.brain.brand);
      setOwnedDomainsInput(data.brain.brand.ownedDomains.join(", "));
      setCompetitorDomainsInput(data.brain.brand.competitorDomains.join(", "));
      setRulesForm(data.brain.rules);

      if (data.docs.length > 0) {
        const picked = data.docs.find((d) => d.id === selectedDocId) ?? data.docs[0];
        setSelectedDocId(picked.id);
        setDocDraft({ ...picked });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load Knowledge Brain.");
    } finally {
      setLoading(false);
    }
  }, [selectedDocId]);

  const loadChunks = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (chunkSearch.trim()) qs.set("search", chunkSearch.trim());
      if (chunkTypeFilter) qs.set("claimType", chunkTypeFilter);
      const res = await brainApi<{ chunks: KbChunk[] }>(`/chunks?${qs.toString()}`);
      setChunks(res.chunks);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load indexed chunks.");
    }
  }, [chunkSearch, chunkTypeFilter]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (tab === "chunks") {
      void loadChunks();
    }
  }, [tab, loadChunks]);

  const filteredDocs = useMemo(() => {
    return docs.filter((d) => {
      if (docCategoryFilter !== "all" && d.category !== docCategoryFilter) return false;
      if (docSearch.trim()) {
        const q = docSearch.toLowerCase();
        return (
          d.title.toLowerCase().includes(q) ||
          d.slug.toLowerCase().includes(q) ||
          d.contentMarkdown.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [docs, docCategoryFilter, docSearch]);

  const notifySaved = (msg: string) => {
    setNotice(msg);
    onBrainChanged?.();
  };

  async function saveCurrentDoc(overrideActive?: boolean) {
    if (!docDraft) return;
    setBusy(true);
    setError("");
    try {
      const payload = {
        id: docDraft.id,
        slug: docDraft.slug,
        title: docDraft.title,
        category: docDraft.category,
        trustTier: docDraft.category === "competitor_battlecard" ? "external_blog" : docDraft.trustTier,
        authorProfileId: docDraft.authorProfileId || null,
        injectMode: docDraft.injectMode,
        isActive: overrideActive !== undefined ? overrideActive : docDraft.isActive,
        contentMarkdown: docDraft.contentMarkdown,
        expectedVersion: docDraft.version,
      };
      const res = await brainApi<{ doc: BrainKnowledgeDoc }>("/docs", {
        method: "PUT",
        body: JSON.stringify(payload),
      });
      setDocs((prev) => prev.map((d) => (d.id === res.doc.id ? res.doc : d)));
      setDocDraft({ ...res.doc });
      notifySaved(
        res.doc.isActive
          ? `Saved "${res.doc.title}" (v${res.doc.version}, ${res.doc.chunkCount ?? 0} searchable chunks).`
          : `Deactivated "${res.doc.title}" and removed chunks from active retrieval.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save knowledge document.");
    } finally {
      setBusy(false);
    }
  }

  async function createNewDoc(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await brainApi<{ doc: BrainKnowledgeDoc }>("/docs", {
        method: "POST",
        body: JSON.stringify({
          title: newDocForm.title,
          category: newDocForm.category,
          trustTier: newDocForm.category === "competitor_battlecard" ? "external_blog" : newDocForm.trustTier,
          injectMode: newDocForm.injectMode,
          authorProfileId: newDocForm.authorProfileId || null,
          isActive: true,
          contentMarkdown: newDocForm.contentMarkdown,
        }),
      });
      setDocs((prev) => [res.doc, ...prev]);
      setSelectedDocId(res.doc.id);
      setDocDraft({ ...res.doc });
      setShowNewDocModal(false);
      setNewDocForm({
        title: "",
        category: "case_study",
        trustTier: "verified_internal",
        injectMode: "rag_search",
        authorProfileId: "",
        contentMarkdown: "",
      });
      notifySaved(`Created knowledge doc "${res.doc.title}" (${res.doc.chunkCount ?? 0} chunks indexed).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create knowledge doc.");
    } finally {
      setBusy(false);
    }
  }

  async function removeDoc(doc: BrainKnowledgeDoc) {
    setBusy(true);
    setError("");
    try {
      await brainApi(`/docs/${encodeURIComponent(doc.id)}`, { method: "DELETE" });
      const remaining = docs.filter((d) => d.id !== doc.id);
      setDocs(remaining);
      if (docDraft?.id === doc.id) {
        const next = remaining[0] ?? null;
        setSelectedDocId(next?.id ?? "");
        setDocDraft(next ? { ...next } : null);
      }
      notifySaved(`Deleted "${doc.title}" and its indexed chunks.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete document.");
    } finally {
      setBusy(false);
    }
  }

  async function uploadKnowledgeFiles(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    setError("");
    try {
      const attachments = await Promise.all(Array.from(files).slice(0, 8).map(fileToBase64Payload));
      const res = await brainApi<{ uploaded: Array<{ id: string; title: string; chunksIndexed: number; charCount: number }> }>("/upload", {
        method: "POST",
        body: JSON.stringify({
          title: uploadMeta.title.trim() || undefined,
          category: uploadMeta.category,
          trustTier: uploadMeta.category === "competitor_battlecard" ? "external_blog" : uploadMeta.trustTier,
          injectMode: uploadMeta.injectMode,
          authorProfileId: uploadMeta.authorProfileId || null,
          attachments,
        }),
      });
      setUploadMeta((prev) => ({ ...prev, title: "" }));
      await Promise.all([loadAll(), loadChunks()]);
      notifySaved(
        `Uploaded & indexed ${res.uploaded.length} file(s) (${res.uploaded.reduce((s, u) => s + u.chunksIndexed, 0)} chunks).`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setBusy(false);
    }
  }

  async function runRetrievalPreview(e: React.FormEvent) {
    e.preventDefault();
    if (!ragQuery.trim()) return;
    setBusy(true);
    setError("");
    try {
      const res = await brainApi<RetrievalTestResult>("/test-retrieval", {
        method: "POST",
        body: JSON.stringify({ query: ragQuery, authorProfileId: ragAuthorId || null }),
      });
      setRagResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Retrieval preview failed.");
    } finally {
      setBusy(false);
    }
  }

  async function saveChunkPatch(chunkId: string, patch: { content?: string; verified?: boolean; claimType?: string }) {
    setBusy(true);
    setError("");
    try {
      const res = await brainApi<{ chunk: KbChunk }>(`/chunks/${chunkId}`, {
        method: "PATCH",
        body: JSON.stringify(patch),
      });
      setChunks((prev) => prev.map((c) => (c.id === chunkId ? res.chunk : c)));
      setEditingChunkId(null);
      notifySaved("Updated Knowledge Base chunk.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update chunk.");
    } finally {
      setBusy(false);
    }
  }

  async function deleteChunk(chunkId: string) {
    setBusy(true);
    setError("");
    try {
      await brainApi(`/chunks/${chunkId}`, { method: "DELETE" });
      setChunks((prev) => prev.filter((c) => c.id !== chunkId));
      notifySaved("Removed chunk from Knowledge Base.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete chunk.");
    } finally {
      setBusy(false);
    }
  }

  async function saveBrandSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!brandForm) return;
    setBusy(true);
    setError("");
    try {
      const payload = {
        ...brandForm,
        ownedDomains: ownedDomainsInput.split(/[,\n]+/).map((s) => s.trim().toLowerCase()).filter(Boolean),
        competitorDomains: competitorDomainsInput.split(/[,\n]+/).map((s) => s.trim().toLowerCase()).filter(Boolean),
      };
      const res = await brainApi<{ brand: BrainBrandConfig }>("/brand", {
        method: "PUT",
        body: JSON.stringify(payload),
      });
      setBrandForm(res.brand);
      setBrain((prev) => (prev ? { ...prev, brand: res.brand } : prev));
      notifySaved("Saved brand identity, domains, newsletter styling & automation schedules.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save brand settings.");
    } finally {
      setBusy(false);
    }
  }

  async function saveAuthor(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await brainApi("/authors", {
        method: authorForm.id ? "PUT" : "POST",
        body: JSON.stringify(authorForm),
      });
      setShowAuthorForm(false);
      await loadAll();
      notifySaved(`Saved author voice "${authorForm.displayName}" and synced Watchlist / People Tracker.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save author persona.");
    } finally {
      setBusy(false);
    }
  }

  async function removeAuthor(id: string) {
    setBusy(true);
    setError("");
    try {
      await brainApi(`/authors/${id}`, { method: "DELETE" });
      await loadAll();
      notifySaved("Removed author persona.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete author.");
    } finally {
      setBusy(false);
    }
  }

  async function saveWritingRules(overrideRules?: BrainWritingRules) {
    const target = overrideRules ?? rulesForm;
    if (!target) return;
    setBusy(true);
    setError("");
    try {
      const res = await brainApi<{ rules: BrainWritingRules }>("/writing-rules", {
        method: "PUT",
        body: JSON.stringify(target),
      });
      setRulesForm(res.rules);
      setBrain((prev) => (prev ? { ...prev, rules: res.rules } : prev));
      notifySaved("Saved Editorial Guardrails, Terminology & Prompts across Writer and Compliance Auditor.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save writing rules.");
    } finally {
      setBusy(false);
    }
  }

  async function toggleFrameworkActive(fw: BrainFramework) {
    setBusy(true);
    setError("");
    try {
      const res = await brainApi<{ framework: BrainFramework }>("/frameworks", {
        method: "PUT",
        body: JSON.stringify({
          id: fw.id,
          code: fw.code,
          kind: fw.kind,
          name: fw.name,
          summary: fw.summary,
          skeleton: fw.skeleton,
          metadata: fw.metadata,
          isActive: !fw.isActive,
          sortOrder: fw.sortOrder,
        }),
      });
      setBrain((prev) =>
        prev ? { ...prev, frameworks: prev.frameworks.map((item) => (item.id === fw.id ? res.framework : item)) } : prev,
      );
      notifySaved(`${res.framework.isActive ? "Enabled" : "Disabled"} ${fw.code} (${fw.name}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to toggle framework.");
    } finally {
      setBusy(false);
    }
  }

  async function createCustomFramework(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const prefix = newFw.kind === "formula" ? "F_CUSTOM_" : "A_CUSTOM_";
      const code = (newFw.code.trim() || `${prefix}${Date.now().toString().slice(-4)}`).toUpperCase().replace(/[^A-Z0-9_-]/g, "_");
      const res = await brainApi<{ framework: BrainFramework }>("/frameworks", {
        method: "POST",
        body: JSON.stringify({
          code,
          kind: newFw.kind,
          name: newFw.name,
          summary: newFw.summary,
          skeleton: newFw.skeleton,
          metadata: newFw.kind === "formula"
            ? { goals: newFw.goals, useWhen: newFw.useWhen, caution: newFw.caution, referenceKind: "structural_no_single_reference" }
            : { tension: newFw.summary, when: newFw.useWhen, requires: newFw.caution },
          isActive: true,
          sortOrder: 200,
        }),
      });
      setBrain((prev) => (prev ? { ...prev, frameworks: [...prev.frameworks, res.framework] } : prev));
      setShowNewFw(false);
      setNewFw({ kind: "formula", code: "", name: "", summary: "", skeleton: "", goals: ["comments"], useWhen: "", caution: "" });
      notifySaved(`Added custom framework ${res.framework.code} (${res.framework.name}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add custom framework.");
    } finally {
      setBusy(false);
    }
  }

  async function createCustomPreset(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const code = (newPreset.code.trim() || `P_CUSTOM_${Date.now().toString().slice(-5)}`).toUpperCase().replace(/[^A-Z0-9_-]/g, "_");
      const res = await brainApi<{ framework: BrainFramework }>("/frameworks", {
        method: "POST",
        body: JSON.stringify({
          code,
          kind: "preset",
          name: newPreset.name,
          summary: newPreset.surface === "tools" ? newPreset.skillId : "super_intelligence",
          skeleton: newPreset.prompt,
          metadata: {
            surface: newPreset.surface,
            skillId: newPreset.surface === "tools" ? newPreset.skillId : null,
          },
          isActive: true,
          sortOrder: 220,
        }),
      });
      setBrain((prev) => (prev ? { ...prev, frameworks: [...prev.frameworks, res.framework] } : prev));
      setNewPreset({ code: "", name: "", surface: "tools", skillId: "linkedin-interviewer", prompt: "" });
      onBrainChanged?.();
      notifySaved(`Added starter prompt "${res.framework.name}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add prompt starter.");
    } finally {
      setBusy(false);
    }
  }

  async function deleteFw(id: string) {
    setBusy(true);
    setError("");
    try {
      await brainApi(`/frameworks/${id}`, { method: "DELETE" });
      setBrain((prev) => (prev ? { ...prev, frameworks: prev.frameworks.filter((f) => f.id !== id) } : prev));
      onBrainChanged?.();
      notifySaved("Removed framework item.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete framework item.");
    } finally {
      setBusy(false);
    }
  }

  async function runPromoteEdits() {
    setBusy(true);
    setError("");
    try {
      const res = await brainApi<typeof editInsights>("/promote-edits", { method: "POST", body: "{}" });
      setEditInsights(res);
      notifySaved(`Analyzed ${res?.analyzedPairs ?? 0} approved human-edited drafts via Groq.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not analyze approved draft edits.");
    } finally {
      setBusy(false);
    }
  }

  if (loading && !brain) {
    return (
      <div className="flex items-center justify-center py-16 text-xs text-slate-500 dark:text-zinc-400 gap-2">
        <LoaderCircle size={14} className="animate-spin" /> Loading Workspace Knowledge Brain...
      </div>
    );
  }

  const formulas = brain?.frameworks.filter((f) => f.kind === "formula") ?? [];
  const angles = brain?.frameworks.filter((f) => f.kind === "angle") ?? [];
  const presets = brain?.frameworks.filter((f) => f.kind === "preset") ?? [];

  return (
    <div className={embedded ? "space-y-4" : "min-h-screen bg-[#F9FAFB] dark:bg-[#09090B] p-4 text-[13px] text-slate-900 dark:text-zinc-100 sm:p-6 lg:p-8"}>
      <div className={embedded ? "space-y-4" : "mx-auto max-w-[1440px] space-y-5"}>
        {!embedded && (
          <header className="flex flex-wrap items-end justify-between gap-3 border-b border-slate-200/80 dark:border-zinc-800 pb-4">
            <div>
              <CreatePublishBackLink className="mb-2" />
              <h1 className="text-[22px] font-semibold tracking-tight text-slate-900 dark:text-zinc-100">
                {brain?.brand.companyName || "Workspace"} Writing Knowledge
              </h1>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-zinc-400">
                Manage company docs, file chunks, author voices, newsletter branding, editorial rules, and prompt starters.
              </p>
            </div>
          </header>
        )}

        {error && (
          <div role="alert" className="flex items-center justify-between gap-2 rounded-xl border border-rose-200 dark:border-rose-500/25 bg-rose-50 dark:bg-rose-500/12 px-3 py-2 text-xs text-rose-800 dark:text-rose-300">
            <span className="flex items-center gap-1.5"><AlertCircle size={14} /> {error}</span>
            <button type="button" onClick={() => setError("")}><X size={13} /></button>
          </div>
        )}
        {notice && (
          <div role="status" className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 dark:border-emerald-500/25 bg-emerald-50 dark:bg-emerald-500/12 px-3 py-2 text-xs text-emerald-900 dark:text-emerald-200">
            <span className="flex items-center gap-1.5"><Check size={14} /> {notice}</span>
            <button type="button" onClick={() => setNotice("")}><X size={13} /></button>
          </div>
        )}

        {/* Single-Line Navigation Sub-Tabs */}
        <nav className="flex items-center gap-1.5 overflow-x-auto border-b border-slate-200/80 dark:border-zinc-800 pb-2.5">
          {[
            { id: "docs", label: `Documents (${docs.length})`, icon: BookOpen },
            { id: "chunks", label: "Files & Chunks", icon: Database },
            { id: "brand", label: `Brand & Authors (${brain?.authors.length ?? 1})`, icon: Users },
            { id: "rules", label: "Rules & Frameworks", icon: ShieldCheck },
            { id: "presets", label: "Prompts & Edits", icon: Sparkles },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id as typeof tab)}
                className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                  active ? "bg-[#EEF2FF] dark:bg-indigo-500/15 text-[#4F46E5] dark:text-indigo-300" : "bg-white dark:bg-[#111114] border border-slate-200 dark:border-zinc-800 text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100 hover:bg-slate-50 dark:hover:bg-zinc-900"
                }`}
              >
                <Icon size={13} /> {item.label}
              </button>
            );
          })}
        </nav>

        {/* TAB 1: KNOWLEDGE LIBRARY */}
        {tab === "docs" && (
          <div className="grid gap-4 lg:grid-cols-[310px_minmax(0,1fr)]">
            <aside className="rounded-xl border border-slate-200/85 dark:border-zinc-800 bg-white dark:bg-[#111114] p-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-800 dark:text-zinc-200">All Documents</span>
                <Button size="sm" onClick={() => setShowNewDocModal(true)} className="h-7 bg-slate-950 dark:bg-white px-2.5 text-[11px] text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200 gap-1">
                  <Plus size={12} /> Create Doc
                </Button>
              </div>
              <div className="space-y-2">
                <div className="relative">
                  <Search size={12} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-zinc-500" />
                  <input
                    value={docSearch}
                    onChange={(e) => setDocSearch(e.target.value)}
                    placeholder="Filter documents..."
                    className={`${inputCls} pl-7 py-1.5`}
                  />
                </div>
                <select value={docCategoryFilter} onChange={(e) => setDocCategoryFilter(e.target.value)} className={`${inputCls} py-1.5`}>
                  <option value="all">All categories</option>
                  {categoryOptions.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                </select>
              </div>
              <div className="max-h-[540px] space-y-1.5 overflow-y-auto pr-1">
                {filteredDocs.map((d) => {
                  const selected = docDraft?.id === d.id;
                  return (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => {
                        setSelectedDocId(d.id);
                        setDocDraft({ ...d });
                        setDocHistory([]);
                      }}
                      className={`block w-full rounded-md border p-2.5 text-left transition-colors ${
                        selected ? "border-slate-900 dark:border-white bg-slate-900 dark:bg-white text-white dark:text-zinc-950" : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] hover:bg-slate-50 dark:hover:bg-zinc-900 text-slate-800 dark:text-zinc-200"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-semibold">{d.title}</span>
                        <span className={`shrink-0 rounded px-1.5 py-0.5 text-[9px] font-mono ${d.isActive ? (selected ? "bg-emerald-500/20 text-emerald-200" : "bg-emerald-50 dark:bg-emerald-500/12 text-emerald-700 dark:text-emerald-300") : (selected ? "bg-slate-700 text-slate-300 dark:text-zinc-600" : "bg-slate-100 dark:bg-zinc-800 text-slate-500 dark:text-zinc-400")}`}>
                          {d.isActive ? "ACTIVE" : "OFF"}
                        </span>
                      </div>
                      <p className={`mt-1 truncate text-[10px] ${selected ? "text-slate-300 dark:text-zinc-600" : "text-slate-500 dark:text-zinc-400"}`}>
                        {d.category.replaceAll("_", " ")} · {d.injectMode.replace("_", " ")} · v{d.version} · {d.chunkCount ?? 0} chunks
                      </p>
                    </button>
                  );
                })}
              </div>
            </aside>

            <div className="rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-4 space-y-4">
              {showNewDocModal && (
                <form onSubmit={createNewDoc} className="rounded-lg border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-[#17171B] p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold text-slate-900 dark:text-zinc-100">Create New Knowledge Document</h3>
                    <button type="button" onClick={() => setShowNewDocModal(false)}><X size={14} /></button>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="text-xs font-medium text-slate-700 dark:text-zinc-300">
                      Document Title
                      <input required value={newDocForm.title} onChange={(e) => setNewDocForm((p) => ({ ...p, title: e.target.value }))} placeholder="e.g. FinServ Customer Case Study" className={`${inputCls} mt-1`} />
                    </label>
                    <label className="text-xs font-medium text-slate-700 dark:text-zinc-300">
                      Category
                      <select
                        value={newDocForm.category}
                        onChange={(e) => {
                          const cat = e.target.value as BrainCategory;
                          setNewDocForm((p) => ({ ...p, category: cat, trustTier: cat === "competitor_battlecard" ? "external_blog" : p.trustTier }));
                        }}
                        className={`${inputCls} mt-1`}
                      >
                        {categoryOptions.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                      </select>
                    </label>
                    <label className="text-xs font-medium text-slate-700 dark:text-zinc-300">
                      Provenance Trust Tier
                      <select
                        value={newDocForm.category === "competitor_battlecard" ? "external_blog" : newDocForm.trustTier}
                        disabled={newDocForm.category === "competitor_battlecard"}
                        onChange={(e) => setNewDocForm((p) => ({ ...p, trustTier: e.target.value as BrainTrustTier }))}
                        className={`${inputCls} mt-1`}
                      >
                        <option value="verified_internal">Verified Internal (Product / Evidence)</option>
                        <option value="author_work">Author Experience / Perspective</option>
                        <option value="external_blog">External Competitor / Market Signal</option>
                      </select>
                    </label>
                    <label className="text-xs font-medium text-slate-700 dark:text-zinc-300">
                      Context Injection Mode
                      <select value={newDocForm.injectMode} onChange={(e) => setNewDocForm((p) => ({ ...p, injectMode: e.target.value as BrainInjectMode }))} className={`${inputCls} mt-1`}>
                        <option value="rag_search">Smart RAG (Top matching chunks only)</option>
                        <option value="always_core">Always Core (Compact summary in every turn)</option>
                        <option value="disabled">Disabled (Archive only)</option>
                      </select>
                    </label>
                  </div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300">
                    Markdown Content (unlimited indexing)
                    <textarea required rows={6} value={newDocForm.contentMarkdown} onChange={(e) => setNewDocForm((p) => ({ ...p, contentMarkdown: e.target.value }))} placeholder="Write structured markdown facts, specs, stories, or objection answers..." className={`${inputCls} mt-1 font-mono`} />
                  </label>
                  <div className="flex justify-end gap-2">
                    <Button type="button" variant="outline" size="sm" onClick={() => setShowNewDocModal(false)} className="h-8 text-xs">Cancel</Button>
                    <Button type="submit" size="sm" disabled={busy} className="h-8 bg-slate-900 dark:bg-white text-xs text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200">
                      {busy ? <LoaderCircle size={13} className="animate-spin" /> : <Save size={13} />} Create &amp; Index
                    </Button>
                  </div>
                </form>
              )}

              {!docDraft ? (
                <p className="py-12 text-center text-xs text-slate-500 dark:text-zinc-400">Select a document or create a custom category.</p>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-zinc-800/70 pb-3">
                    <div className="min-w-0 flex-1">
                      <input
                        value={docDraft.title}
                        onChange={(e) => setDocDraft((p) => (p ? { ...p, title: e.target.value } : p))}
                        className="w-full text-sm font-bold text-slate-900 dark:text-zinc-100 bg-transparent border-b border-transparent focus:border-slate-300 outline-none pb-0.5"
                      />
                      <p className="mt-1 truncate font-mono text-[11px] text-slate-400 dark:text-zinc-500">
                        {docDraft.slug} · v{docDraft.version} · {docDraft.contentMarkdown.length.toLocaleString()} chars · {docDraft.chunkCount ?? 0} chunks
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-zinc-800 px-2.5 py-1 text-xs cursor-pointer">
                        <input
                          type="checkbox"
                          checked={docDraft.isActive}
                          onChange={(e) => setDocDraft((p) => (p ? { ...p, isActive: e.target.checked } : p))}
                          className="accent-slate-900"
                        />
                        Active in AI
                      </label>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          const res = await brainApi<{ versions: typeof docHistory }>(`/docs/${docDraft.id}/history`);
                          setDocHistory(res.versions);
                          if (!res.versions.length) setNotice("No prior versions saved yet.");
                        }}
                        className="h-8 text-xs gap-1"
                      >
                        <History size={13} /> History
                      </Button>
                      {!docDraft.legacyPath && (
                        <Button type="button" size="sm" variant="outline" onClick={() => void removeDoc(docDraft)} className="h-8 text-xs text-red-600 dark:text-rose-400 hover:text-red-700 dark:hover:text-rose-300 border-red-200 dark:border-rose-500/25">
                          <Trash2 size={13} />
                        </Button>
                      )}
                      <Button type="button" size="sm" disabled={busy} onClick={() => void saveCurrentDoc()} className="h-8 bg-slate-900 dark:bg-white text-xs text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200 gap-1">
                        {busy ? <LoaderCircle size={13} className="animate-spin" /> : <Save size={13} />} Save Doc
                      </Button>
                    </div>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-3">
                    <label className="min-w-0 text-[11px] font-medium text-slate-600 dark:text-zinc-400">
                      Category
                      <select
                        value={docDraft.category}
                        onChange={(e) => {
                          const cat = e.target.value as BrainCategory;
                          setDocDraft((p) => (p ? { ...p, category: cat, trustTier: cat === "competitor_battlecard" ? "external_blog" : p.trustTier } : p));
                        }}
                        className={`${inputCls} mt-1 h-9 py-0`}
                      >
                        {categoryOptions.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                      </select>
                    </label>
                    <label className="min-w-0 text-[11px] font-medium text-slate-600 dark:text-zinc-400">
                      Trust Provenance
                      <select
                        value={docDraft.category === "competitor_battlecard" ? "external_blog" : docDraft.trustTier}
                        disabled={docDraft.category === "competitor_battlecard"}
                        onChange={(e) => setDocDraft((p) => (p ? { ...p, trustTier: e.target.value as BrainTrustTier } : p))}
                        className={`${inputCls} mt-1 h-9 py-0`}
                      >
                        <option value="verified_internal">Verified Internal</option>
                        <option value="author_work">Author Experience</option>
                        <option value="external_blog">External Signal</option>
                      </select>
                    </label>
                    <label className="min-w-0 text-[11px] font-medium text-slate-600 dark:text-zinc-400">
                      Injection Mode
                      <select
                        value={docDraft.injectMode}
                        onChange={(e) => setDocDraft((p) => (p ? { ...p, injectMode: e.target.value as BrainInjectMode } : p))}
                        className={`${inputCls} mt-1 h-9 py-0`}
                      >
                        <option value="always_core">Always Core (Summary)</option>
                        <option value="rag_search">Smart RAG (Top-K Search)</option>
                        <option value="disabled">Disabled</option>
                      </select>
                    </label>
                  </div>

                  {docDraft.category === "competitor_battlecard" && (
                    <p className="rounded border border-amber-200 dark:border-amber-500/25 bg-amber-50 dark:bg-amber-500/12 px-3 py-1.5 text-[11px] text-amber-900 dark:text-amber-200">
                      Provenance Guard: Competitor Battlecards automatically map to external attribution (`external_blog`) so competitor statements can never pass as verified internal product capabilities.
                    </p>
                  )}

                  {docHistory.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {docHistory.map((h) => (
                        <button
                          key={h.version}
                          type="button"
                          onClick={() => {
                            setDocDraft((p) => (p ? { ...p, contentMarkdown: h.content_markdown } : p));
                            setNotice(`Loaded v${h.version} into editor. Click Save Doc to publish.`);
                          }}
                          className="rounded border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] px-2 py-1 text-[11px] text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800"
                        >
                          Restore v{h.version}
                        </button>
                      ))}
                    </div>
                  )}

                  <textarea
                    rows={14}
                    value={docDraft.contentMarkdown}
                    onChange={(e) => setDocDraft((p) => (p ? { ...p, contentMarkdown: e.target.value } : p))}
                    className={`${inputCls} min-h-[280px] max-h-[52vh] font-mono leading-relaxed`}
                  />
                </>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: FILES & CHUNK EXPLORER */}
        {tab === "chunks" && (
          <div className="space-y-4">
            <div className="grid gap-4 lg:grid-cols-2">
              {/* Upload Structured Knowledge Files */}
              <section className="rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-xs font-bold text-slate-900 dark:text-zinc-100">Upload Structured Knowledge Files</h2>
                    <p className="text-[11px] text-slate-500 dark:text-zinc-400">Supports .pdf, .docx, .md, .txt, .csv, .json, .html (up to 6 MB per file).</p>
                  </div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept=".txt,.md,.markdown,.csv,.json,.yaml,.yml,.html,.htm,.pdf,.docx"
                    className="hidden"
                    onChange={(e) => {
                      void uploadKnowledgeFiles(e.target.files);
                      e.currentTarget.value = "";
                    }}
                  />
                  <Button size="sm" disabled={busy} onClick={() => fileInputRef.current?.click()} className="h-8 bg-slate-900 dark:bg-white text-xs text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200 gap-1">
                    {busy ? <LoaderCircle size={13} className="animate-spin" /> : <Upload size={13} />} Upload File(s)
                  </Button>
                </div>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  <input value={uploadMeta.title} onChange={(e) => setUploadMeta((p) => ({ ...p, title: e.target.value }))} placeholder="Optional Custom Doc Title" className={inputCls} />
                  <select value={uploadMeta.category} onChange={(e) => setUploadMeta((p) => ({ ...p, category: e.target.value as BrainCategory }))} className={inputCls}>
                    {categoryOptions.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                  </select>
                  <select value={uploadMeta.category === "competitor_battlecard" ? "external_blog" : uploadMeta.trustTier} disabled={uploadMeta.category === "competitor_battlecard"} onChange={(e) => setUploadMeta((p) => ({ ...p, trustTier: e.target.value as BrainTrustTier }))} className={inputCls}>
                    <option value="verified_internal">Verified Internal</option>
                    <option value="author_work">Author Perspective</option>
                    <option value="external_blog">External Signal</option>
                  </select>
                  <select value={uploadMeta.injectMode} onChange={(e) => setUploadMeta((p) => ({ ...p, injectMode: e.target.value as BrainInjectMode }))} className={inputCls}>
                    <option value="rag_search">Smart RAG Search</option>
                    <option value="always_core">Always Core Summary</option>
                  </select>
                </div>
              </section>

              {/* Live Test Retrieval Box */}
              <section className="rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-4 space-y-3">
                <h2 className="text-xs font-bold text-slate-900 dark:text-zinc-100">Test Groq Token-Budgeted Retrieval</h2>
                <form onSubmit={runRetrievalPreview} className="flex flex-wrap gap-2">
                  <input
                    value={ragQuery}
                    onChange={(e) => setRagQuery(e.target.value)}
                    placeholder="Ask a topic (e.g. ResOC business recovery readiness & PMVC)..."
                    className={`${inputCls} flex-1 min-w-[200px]`}
                  />
                  <select value={ragAuthorId} onChange={(e) => setRagAuthorId(e.target.value)} className={`${inputCls} w-44`}>
                    <option value="">Default Author</option>
                    {brain?.authors.map((a) => <option key={a.id} value={a.id}>{a.displayName}</option>)}
                  </select>
                  <Button type="submit" size="sm" disabled={busy} className="h-8 bg-slate-900 dark:bg-white text-xs text-white dark:text-zinc-950">Test RAG</Button>
                </form>
                {ragResult && (
                  <div className="rounded-md border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] p-3 space-y-2 text-[11px]">
                    <div className="flex items-center justify-between font-mono text-slate-600 dark:text-zinc-400">
                      <span>Matched Chunks: {ragResult.matchedDocs.length}</span>
                      <span className={ragResult.estimatedTokens <= 2350 ? "text-emerald-700 dark:text-emerald-300 font-semibold" : "text-amber-700 dark:text-amber-300 font-semibold"}>
                        Budget: ~{ragResult.estimatedTokens} / 2,350 tokens
                      </span>
                    </div>
                    <div className="max-h-40 overflow-y-auto space-y-1.5">
                      {ragResult.matchedDocs.map((m, idx) => (
                        <div key={idx} className="rounded border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-slate-900 dark:text-zinc-100">{m.title}</span>
                            <span className="rounded bg-slate-100 dark:bg-zinc-800 px-1.5 py-0.5 font-mono text-[9px] text-slate-600 dark:text-zinc-400">{m.trustTier}</span>
                          </div>
                          <p className="mt-1 line-clamp-2 text-slate-600 dark:text-zinc-400">{m.snippet}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </section>
            </div>

            {/* Live Chunk Inspector */}
            <section className="rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-xs font-bold text-slate-900 dark:text-zinc-100">Indexed Chunks Inspector ({chunks.length})</h2>
                <div className="flex flex-wrap gap-2">
                  <input value={chunkSearch} onChange={(e) => setChunkSearch(e.target.value)} placeholder="Search chunks..." className={`${inputCls} w-52 py-1`} />
                  <select value={chunkTypeFilter} onChange={(e) => setChunkTypeFilter(e.target.value)} className={`${inputCls} w-44 py-1`}>
                    <option value="">All claim types</option>
                    {["positioning", "approved_claim", "bio", "transcript", "voice_rule", "external_source"].map((t) => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </select>
                  <Button size="sm" variant="outline" onClick={() => void loadChunks()} className="h-8 text-xs">Refresh</Button>
                </div>
              </div>
              <div className="max-h-[460px] overflow-y-auto divide-y divide-slate-100 dark:divide-zinc-800/80">
                {chunks.map((c) => (
                  <div key={c.id} className="py-2.5 space-y-1.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono text-[10px] text-slate-500 dark:text-zinc-400 truncate max-w-[260px]">{c.source_file}#{c.chunk_index}</span>
                        <span className="rounded bg-slate-100 dark:bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-700 dark:text-zinc-300">{c.claim_type}</span>
                        <span className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${c.metadata?.verified ? "bg-emerald-50 dark:bg-emerald-500/12 text-emerald-700 dark:text-emerald-300" : "bg-amber-50 dark:bg-amber-500/12 text-amber-800 dark:text-amber-300"}`}>
                          {c.metadata?.verified ? "verified" : "unverified"}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {c.claim_type !== "external_source" && (
                          <button
                            type="button"
                            onClick={() => void saveChunkPatch(c.id, { verified: !c.metadata?.verified })}
                            className="rounded border border-slate-200 dark:border-zinc-800 px-2 py-0.5 text-[10px] hover:bg-slate-50 dark:hover:bg-zinc-900"
                          >
                            {c.metadata?.verified ? "Mark Unverified" : "Mark Verified"}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setEditingChunkId(c.id);
                            setEditingChunkText(c.content);
                          }}
                          className="rounded border border-slate-200 dark:border-zinc-800 px-2 py-0.5 text-[10px] hover:bg-slate-50 dark:hover:bg-zinc-900"
                        >
                          Edit
                        </button>
                        <button type="button" onClick={() => void deleteChunk(c.id)} className="text-slate-400 dark:text-zinc-500 hover:text-red-600 dark:hover:text-rose-400 p-1">
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                    {editingChunkId === c.id ? (
                      <div className="space-y-2">
                        <textarea rows={3} value={editingChunkText} onChange={(e) => setEditingChunkText(e.target.value)} className={`${inputCls} font-mono`} />
                        <div className="flex gap-2">
                          <Button size="sm" onClick={() => void saveChunkPatch(c.id, { content: editingChunkText })} className="h-7 bg-slate-900 dark:bg-white text-[11px] text-white dark:text-zinc-950">Save Chunk</Button>
                          <Button size="sm" variant="outline" onClick={() => setEditingChunkId(null)} className="h-7 text-[11px]">Cancel</Button>
                        </div>
                      </div>
                    ) : (
                      <p className="text-[11px] text-slate-600 dark:text-zinc-400 whitespace-pre-wrap line-clamp-3">{c.content}</p>
                    )}
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}

        {/* TAB 3: BRAND, AUTHORS & NEWSLETTER */}
        {tab === "brand" && brandForm && (
          <div className="grid gap-5 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
            <form onSubmit={saveBrandSettings} className="rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-4 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-zinc-800/70 pb-2.5">
                <h2 className="text-xs font-bold text-slate-900 dark:text-zinc-100 flex items-center gap-1.5"><Settings size={14} /> Brand, Newsletter &amp; Schedules</h2>
                <Button type="submit" size="sm" disabled={busy} className="h-8 bg-slate-900 dark:bg-white text-xs text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200 gap-1">
                  {busy ? <LoaderCircle size={13} className="animate-spin" /> : <Save size={13} />} Save Brand Settings
                </Button>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-xs font-medium text-slate-700 dark:text-zinc-300">
                  Company Name
                  <input value={brandForm.companyName} onChange={(e) => setBrandForm((p) => p && { ...p, companyName: e.target.value })} className={`${inputCls} mt-1`} />
                </label>
                <label className="text-xs font-medium text-slate-700 dark:text-zinc-300">
                  Owned Domains (comma separated)
                  <input value={ownedDomainsInput} onChange={(e) => setOwnedDomainsInput(e.target.value)} className={`${inputCls} mt-1 font-mono`} />
                </label>
                <label className="text-xs font-medium text-slate-700 dark:text-zinc-300 sm:col-span-2">
                  Competitor Domains (strictly isolated as external attribution)
                  <input value={competitorDomainsInput} onChange={(e) => setCompetitorDomainsInput(e.target.value)} className={`${inputCls} mt-1 font-mono`} />
                </label>
                <label className="text-xs font-medium text-slate-700 dark:text-zinc-300 sm:col-span-2">
                  Core Positioning Summary
                  <textarea rows={2} value={brandForm.positioningSummary} onChange={(e) => setBrandForm((p) => p && { ...p, positioningSummary: e.target.value })} className={`${inputCls} mt-1`} />
                </label>
              </div>

              <div className="border-t border-slate-100 dark:border-zinc-800/70 pt-3 grid gap-3 sm:grid-cols-2">
                <label className="text-xs font-medium text-slate-700 dark:text-zinc-300">
                  Newsletter Title
                  <input value={brandForm.newsletterName} onChange={(e) => setBrandForm((p) => p && { ...p, newsletterName: e.target.value })} className={`${inputCls} mt-1`} />
                </label>
                <label className="text-xs font-medium text-slate-700 dark:text-zinc-300">
                  Accent Color Hex
                  <div className="mt-1 flex items-center gap-2">
                    <input type="color" value={brandForm.newsletterAccentHex} onChange={(e) => setBrandForm((p) => p && { ...p, newsletterAccentHex: e.target.value })} className="h-8 w-10 rounded border border-slate-200 dark:border-zinc-800 cursor-pointer" />
                    <input value={brandForm.newsletterAccentHex} onChange={(e) => setBrandForm((p) => p && { ...p, newsletterAccentHex: e.target.value })} className={`${inputCls} font-mono`} />
                  </div>
                </label>
                <label className="text-xs font-medium text-slate-700 dark:text-zinc-300">
                  Newsletter Tagline
                  <input value={brandForm.newsletterTagline} onChange={(e) => setBrandForm((p) => p && { ...p, newsletterTagline: e.target.value })} className={`${inputCls} mt-1`} />
                </label>
                <label className="text-xs font-medium text-slate-700 dark:text-zinc-300">
                  Newsletter Footer
                  <input value={brandForm.newsletterFooter} onChange={(e) => setBrandForm((p) => p && { ...p, newsletterFooter: e.target.value })} className={`${inputCls} mt-1`} />
                </label>
              </div>

              <div className="border-t border-slate-100 dark:border-zinc-800/70 pt-3 grid gap-3 sm:grid-cols-3">
                <label className="text-xs font-medium text-slate-700 dark:text-zinc-300">
                  IANA Timezone
                  <input value={brandForm.timezone} onChange={(e) => setBrandForm((p) => p && { ...p, timezone: e.target.value })} placeholder="Asia/Kolkata" className={`${inputCls} mt-1 font-mono`} />
                </label>
                <label className="text-xs font-medium text-slate-700 dark:text-zinc-300">
                  Blog Sync Cron
                  <input value={brandForm.blogSyncCron} onChange={(e) => setBrandForm((p) => p && { ...p, blogSyncCron: e.target.value })} className={`${inputCls} mt-1 font-mono`} />
                </label>
                <label className="text-xs font-medium text-slate-700 dark:text-zinc-300">
                  Lookback Window (Days)
                  <input type="number" min={7} max={365} value={brandForm.blogLookbackDays} onChange={(e) => setBrandForm((p) => p && { ...p, blogLookbackDays: Number(e.target.value) || 95 })} className={`${inputCls} mt-1 font-mono`} />
                </label>
              </div>

              <div className="border-t border-slate-100 dark:border-zinc-800/70 pt-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-800 dark:text-zinc-200">Target Buyer Audiences ({brandForm.targetAudiences.length})</span>
                  <button
                    type="button"
                    onClick={() => setBrandForm((p) => p && { ...p, targetAudiences: [...p.targetAudiences, { key: `icp_${p.targetAudiences.length + 1}`, label: "New Buyer Persona", description: "" }] })}
                    className="text-[11px] font-medium text-slate-700 dark:text-zinc-300 hover:text-slate-950 dark:hover:text-zinc-100"
                  >
                    + Add Buyer
                  </button>
                </div>
                <div className="space-y-1.5">
                  {brandForm.targetAudiences.map((aud, idx) => (
                    <div key={idx} className="grid grid-cols-[110px_150px_1fr_28px] gap-1.5 items-center">
                      <input value={aud.key} onChange={(e) => setBrandForm((p) => p && { ...p, targetAudiences: p.targetAudiences.map((x, i) => i === idx ? { ...x, key: e.target.value } : x) })} className={`${inputCls} py-1 font-mono`} />
                      <input value={aud.label} onChange={(e) => setBrandForm((p) => p && { ...p, targetAudiences: p.targetAudiences.map((x, i) => i === idx ? { ...x, label: e.target.value } : x) })} className={`${inputCls} py-1`} />
                      <input value={aud.description} onChange={(e) => setBrandForm((p) => p && { ...p, targetAudiences: p.targetAudiences.map((x, i) => i === idx ? { ...x, description: e.target.value } : x) })} className={`${inputCls} py-1`} />
                      <button type="button" onClick={() => setBrandForm((p) => p && { ...p, targetAudiences: p.targetAudiences.filter((_, i) => i !== idx) })} className="text-slate-400 dark:text-zinc-500 hover:text-red-600 dark:hover:text-rose-400"><Trash2 size={12} /></button>
                    </div>
                  ))}
                </div>
              </div>
            </form>

            {/* Multi-Author Voices Manager */}
            <section className="rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-4 space-y-3 h-fit">
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-zinc-800/70 pb-2.5">
                <h2 className="text-xs font-bold text-slate-900 dark:text-zinc-100 flex items-center gap-1.5"><Users size={14} /> Executive / Author Voices</h2>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => {
                    setAuthorForm({ slug: "", displayName: "", roleTitle: "", linkedinProfileUrl: "", voiceSummary: "", isDefault: false, active: true });
                    setShowAuthorForm(true);
                  }}
                  className="h-7 bg-slate-900 dark:bg-white px-2.5 text-[11px] text-white dark:text-zinc-950 gap-1"
                >
                  <Plus size={12} /> Add Author
                </Button>
              </div>
              {showAuthorForm && (
                <form onSubmit={saveAuthor} className="rounded-md border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] p-3 space-y-2.5">
                  <div className="grid gap-2 sm:grid-cols-2">
                    <input required placeholder="Display Name (e.g. Ravi Sharma)" value={authorForm.displayName} onChange={(e) => setAuthorForm((p) => ({ ...p, displayName: e.target.value }))} className={inputCls} />
                    <input required placeholder="LinkedIn slug (e.g. ravisharma)" value={authorForm.slug} onChange={(e) => setAuthorForm((p) => ({ ...p, slug: e.target.value }))} className={`${inputCls} font-mono`} />
                    <input placeholder="Role (e.g. CTO)" value={authorForm.roleTitle} onChange={(e) => setAuthorForm((p) => ({ ...p, roleTitle: e.target.value }))} className={inputCls} />
                    <input placeholder="https://www.linkedin.com/in/..." value={authorForm.linkedinProfileUrl} onChange={(e) => setAuthorForm((p) => ({ ...p, linkedinProfileUrl: e.target.value }))} className={inputCls} />
                  </div>
                  <textarea rows={2} placeholder="Voice summary & writing tone..." value={authorForm.voiceSummary} onChange={(e) => setAuthorForm((p) => ({ ...p, voiceSummary: e.target.value }))} className={inputCls} />
                  <div className="flex items-center justify-between">
                    <label className="flex items-center gap-1.5 text-xs">
                      <input type="checkbox" checked={authorForm.isDefault} onChange={(e) => setAuthorForm((p) => ({ ...p, isDefault: e.target.checked }))} />
                      Set as Default Studio Author
                    </label>
                    <div className="flex gap-1.5">
                      <Button type="button" size="sm" variant="outline" onClick={() => setShowAuthorForm(false)} className="h-7 text-xs">Cancel</Button>
                      <Button type="submit" size="sm" disabled={busy} className="h-7 bg-slate-900 dark:bg-white text-xs text-white dark:text-zinc-950">Save Author</Button>
                    </div>
                  </div>
                </form>
              )}
              <div className="space-y-2">
                {brain?.authors.map((a) => (
                  <div key={a.id} className="rounded-md border border-slate-200 dark:border-zinc-800 p-3 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <span className="text-xs font-bold text-slate-900 dark:text-zinc-100">{a.displayName}</span>
                        {a.isDefault && <span className="ml-2 rounded bg-emerald-50 dark:bg-emerald-500/12 border border-emerald-200 dark:border-emerald-500/25 px-1.5 py-0.5 text-[10px] text-emerald-700 dark:text-emerald-300">Default</span>}
                        <p className="text-[11px] text-slate-500 dark:text-zinc-400">{a.roleTitle} · @{a.slug}</p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setAuthorForm({ ...a });
                            setShowAuthorForm(true);
                          }}
                          className="h-7 text-[11px]"
                        >
                          Edit
                        </Button>
                        {!a.isDefault && (
                          <button type="button" onClick={() => void removeAuthor(a.id)} className="p-1 text-slate-400 dark:text-zinc-500 hover:text-red-600 dark:hover:text-rose-400"><Trash2 size={12} /></button>
                        )}
                      </div>
                    </div>
                    {a.voiceSummary && <p className="text-[11px] text-slate-600 dark:text-zinc-400">{a.voiceSummary}</p>}
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}

        {/* TAB 4: EDITORIAL RULES & FRAMEWORKS */}
        {tab === "rules" && rulesForm && (
          <div className="space-y-5">
            <section className="rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-4 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-zinc-800/70 pb-2.5">
                <div>
                  <h2 className="text-xs font-bold text-slate-900 dark:text-zinc-100">Editorial Guardrails, Banned Words &amp; Terminology</h2>
                  <p className="text-[11px] text-slate-500 dark:text-zinc-400">Compiled into BOTH Groq writer/auditor prompts AND automated TypeScript checks.</p>
                </div>
                <Button type="button" size="sm" disabled={busy} onClick={() => void saveWritingRules()} className="h-8 bg-slate-900 dark:bg-white text-xs text-white dark:text-zinc-950 gap-1">
                  {busy ? <LoaderCircle size={13} className="animate-spin" /> : <Save size={13} />} Save All Rules
                </Button>
              </div>

              {/* Banned Phrases */}
              <div className="space-y-2">
                <span className="text-xs font-semibold text-slate-800 dark:text-zinc-200">Banned Phrases ({rulesForm.bannedPhrases.length}/50)</span>
                <div className="flex flex-wrap gap-1.5">
                  {rulesForm.bannedPhrases.map((phrase) => (
                    <span key={phrase} className="inline-flex items-center gap-1 rounded-full border border-red-200 dark:border-rose-500/25 bg-red-50 dark:bg-rose-500/12 px-2.5 py-0.5 text-[11px] text-red-800 dark:text-rose-300">
                      {phrase}
                      <button type="button" onClick={() => setRulesForm((p) => p && { ...p, bannedPhrases: p.bannedPhrases.filter((x) => x !== phrase) })}><X size={11} /></button>
                    </span>
                  ))}
                </div>
                <div className="flex gap-2 max-w-md">
                  <input value={newBannedInput} onChange={(e) => setNewBannedInput(e.target.value)} placeholder="Add banned phrase..." className={`${inputCls} py-1.5`} />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      if (!newBannedInput.trim()) return;
                      setRulesForm((p) => p && { ...p, bannedPhrases: [...new Set([...p.bannedPhrases, newBannedInput.trim()])].slice(0, 50) });
                      setNewBannedInput("");
                    }}
                    className="h-8 text-xs"
                  >
                    Add
                  </Button>
                </div>
              </div>

              {/* Preferred Terminology */}
              <div className="border-t border-slate-100 dark:border-zinc-800/70 pt-3 space-y-2">
                <span className="text-xs font-semibold text-slate-800 dark:text-zinc-200">Preferred Terminology Replacements ({rulesForm.preferredTerms.length}/30)</span>
                <div className="space-y-1.5">
                  {rulesForm.preferredTerms.map((t, i) => (
                    <div key={i} className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] px-3 py-1.5 text-xs">
                      <span>Avoid <strong>&ldquo;{t.avoid}&rdquo;</strong> &rarr; Say <strong className="text-emerald-700 dark:text-emerald-300">&ldquo;{t.use_instead}&rdquo;</strong> {t.reason ? <span className="text-slate-500 dark:text-zinc-400">({t.reason})</span> : null}</span>
                      <button type="button" onClick={() => setRulesForm((p) => p && { ...p, preferredTerms: p.preferredTerms.filter((_, idx) => idx !== i) })} className="text-slate-400 dark:text-zinc-500 hover:text-red-600 dark:hover:text-rose-400"><Trash2 size={12} /></button>
                    </div>
                  ))}
                </div>
                <div className="grid gap-2 sm:grid-cols-[1fr_1fr_1.4fr_80px]">
                  <input value={newTermAvoid} onChange={(e) => setNewTermAvoid(e.target.value)} placeholder="Avoid (e.g. utilize)" className={`${inputCls} py-1.5`} />
                  <input value={newTermUse} onChange={(e) => setNewTermUse(e.target.value)} placeholder="Say instead (e.g. use)" className={`${inputCls} py-1.5`} />
                  <input value={newTermReason} onChange={(e) => setNewTermReason(e.target.value)} placeholder="Why (optional)" className={`${inputCls} py-1.5`} />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      if (!newTermAvoid.trim() || !newTermUse.trim()) return;
                      setRulesForm((p) => p && { ...p, preferredTerms: [...p.preferredTerms, { avoid: newTermAvoid.trim(), use_instead: newTermUse.trim(), reason: newTermReason.trim() }].slice(0, 30) });
                      setNewTermAvoid("");
                      setNewTermUse("");
                      setNewTermReason("");
                    }}
                    className="h-8 text-xs"
                  >
                    Add
                  </Button>
                </div>
              </div>

              {/* Structural Toggles & System Prompts */}
              <div className="border-t border-slate-100 dark:border-zinc-800/70 pt-3 grid gap-4 sm:grid-cols-3">
                <label className="flex items-center gap-2 text-xs">
                  <input type="checkbox" checked={rulesForm.requireClosingQuestion} onChange={(e) => setRulesForm((p) => p && { ...p, requireClosingQuestion: e.target.checked })} />
                  Require specific closing question
                </label>
                <label className="flex items-center gap-2 text-xs">
                  <input type="checkbox" checked={rulesForm.allowQuestionHooks} onChange={(e) => setRulesForm((p) => p && { ...p, allowQuestionHooks: e.target.checked })} />
                  Allow opening question hooks
                </label>
                <label className="text-xs font-medium flex items-center gap-2">
                  Max Post Chars:
                  <input type="number" min={300} max={3000} value={rulesForm.maxPostChars} onChange={(e) => setRulesForm((p) => p && { ...p, maxPostChars: Number(e.target.value) || 3000 })} className={`${inputCls} w-24 py-1 font-mono`} />
                </label>
              </div>

              <div className="grid gap-3 lg:grid-cols-3">
                <label className="text-xs font-medium text-slate-700 dark:text-zinc-300">
                  LinkedIn Editorial Standards ({rulesForm.editorialStandardsPrompt.length}/1500)
                  <textarea maxLength={1500} rows={4} value={rulesForm.editorialStandardsPrompt} onChange={(e) => setRulesForm((p) => p && { ...p, editorialStandardsPrompt: e.target.value })} className={`${inputCls} mt-1 font-mono`} />
                </label>
                <label className="text-xs font-medium text-slate-700 dark:text-zinc-300">
                  Blog Generation System Instructions ({rulesForm.blogSystemPrompt.length}/1500)
                  <textarea maxLength={1500} rows={4} value={rulesForm.blogSystemPrompt} onChange={(e) => setRulesForm((p) => p && { ...p, blogSystemPrompt: e.target.value })} className={`${inputCls} mt-1 font-mono`} />
                </label>
                <label className="text-xs font-medium text-slate-700 dark:text-zinc-300">
                  Newsletter Editorial Instructions ({rulesForm.newsletterSystemPrompt.length}/1500)
                  <textarea maxLength={1500} rows={4} value={rulesForm.newsletterSystemPrompt} onChange={(e) => setRulesForm((p) => p && { ...p, newsletterSystemPrompt: e.target.value })} className={`${inputCls} mt-1 font-mono`} />
                </label>
              </div>
            </section>

            {/* Hook Formulas & Brand Angles */}
            <section className="rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-zinc-800/70 pb-2.5">
                <div>
                  <h2 className="text-xs font-bold text-slate-900 dark:text-zinc-100 flex items-center gap-1.5"><Layers size={14} /> Hook Formulas ({formulas.length}) &amp; Author Angles ({angles.length})</h2>
                  <p className="text-[11px] text-slate-500 dark:text-zinc-400">Toggle active frameworks or add custom proprietary structures (planner prioritizes top 22 active items safely within Groq 8K TPM).</p>
                </div>
                <Button size="sm" onClick={() => setShowNewFw((s) => !s)} className="h-8 bg-slate-900 dark:bg-white text-xs text-white dark:text-zinc-950 gap-1">
                  <Plus size={13} /> Add Custom Framework
                </Button>
              </div>

              {showNewFw && (
                <form onSubmit={createCustomFramework} className="rounded-md border border-slate-300 dark:border-zinc-700 bg-slate-50 dark:bg-[#17171B] p-3 space-y-2.5">
                  <div className="grid gap-2.5 sm:grid-cols-3">
                    <select value={newFw.kind} onChange={(e) => setNewFw((p) => ({ ...p, kind: e.target.value as "formula" | "angle" }))} className={inputCls}>
                      <option value="formula">Hook Formula (F21+)</option>
                      <option value="angle">Brand / Author Angle (A11+)</option>
                    </select>
                    <input placeholder="Code (e.g. F21 or A11)" value={newFw.code} onChange={(e) => setNewFw((p) => ({ ...p, code: e.target.value }))} className={`${inputCls} font-mono`} />
                    <input required placeholder="Framework Name" value={newFw.name} onChange={(e) => setNewFw((p) => ({ ...p, name: e.target.value }))} className={inputCls} />
                  </div>
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <input placeholder="Summary / Use When" value={newFw.summary} onChange={(e) => setNewFw((p) => ({ ...p, summary: e.target.value }))} className={inputCls} />
                    <input placeholder="Guardrail / Caution" value={newFw.caution} onChange={(e) => setNewFw((p) => ({ ...p, caution: e.target.value }))} className={inputCls} />
                  </div>
                  <textarea required rows={3} placeholder="Framework Skeleton / Structure..." value={newFw.skeleton} onChange={(e) => setNewFw((p) => ({ ...p, skeleton: e.target.value }))} className={`${inputCls} font-mono`} />
                  <div className="flex justify-end gap-2">
                    <Button type="button" size="sm" variant="outline" onClick={() => setShowNewFw(false)} className="h-7 text-xs">Cancel</Button>
                    <Button type="submit" size="sm" disabled={busy} className="h-7 bg-slate-900 dark:bg-white text-xs text-white dark:text-zinc-950">Create Framework</Button>
                  </div>
                </form>
              )}

              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {[...formulas, ...angles].map((fw) => (
                  <div key={fw.id} className={`rounded-md border p-2.5 text-xs space-y-1 ${fw.isActive ? "border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114]" : "border-slate-100 dark:border-zinc-800/70 bg-slate-50 dark:bg-[#17171B] opacity-60"}`}>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="rounded bg-slate-100 dark:bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-800 dark:text-zinc-200">{fw.code}</span>
                        <span className="truncate font-semibold text-slate-900 dark:text-zinc-100">{fw.name}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void toggleFrameworkActive(fw)}
                        className={`rounded px-2 py-0.5 text-[10px] font-medium ${fw.isActive ? "bg-emerald-50 dark:bg-emerald-500/12 text-emerald-700 dark:text-emerald-300" : "bg-slate-200 dark:bg-zinc-700 text-slate-600 dark:text-zinc-400"}`}
                      >
                        {fw.isActive ? "Active" : "Off"}
                      </button>
                    </div>
                    <p className="line-clamp-2 text-[11px] text-slate-500 dark:text-zinc-400">{fw.summary}</p>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}

        {/* TAB 5: PROMPT STARTERS & LEARNED MEMORY */}
        {tab === "presets" && (
          <div className="grid gap-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
            <section className="rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-4 space-y-4">
              <h2 className="text-xs font-bold text-slate-900 dark:text-zinc-100">Reusable AI Prompt Starters ({presets.length})</h2>
              <form onSubmit={createCustomPreset} className="rounded-md border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] p-3 space-y-2.5">
                <div className="grid gap-2 sm:grid-cols-3">
                  <input required placeholder="Button Label" value={newPreset.name} onChange={(e) => setNewPreset((p) => ({ ...p, name: e.target.value }))} className={inputCls} />
                  <select value={newPreset.surface} onChange={(e) => setNewPreset((p) => ({ ...p, surface: e.target.value as "tools" | "super_intelligence" }))} className={inputCls}>
                    <option value="tools">Content Workspace Tool</option>
                    <option value="super_intelligence">Super Intelligence Starter</option>
                  </select>
                  {newPreset.surface === "tools" && (
                    <select value={newPreset.skillId} onChange={(e) => setNewPreset((p) => ({ ...p, skillId: e.target.value }))} className={inputCls}>
                      {[
                        "linkedin-interviewer",
                        "linkedin-humanizer",
                        "linkedin-content-planner",
                        "linkedin-repurposer",
                        "linkedin-comment-drafter",
                        "linkedin-reply-handler",
                        "linkedin-engager-analytics",
                      ].map((s) => <option key={s} value={s}>{s}</option>)}
                    </select>
                  )}
                </div>
                <textarea required rows={2} placeholder="Prompt starter text..." value={newPreset.prompt} onChange={(e) => setNewPreset((p) => ({ ...p, prompt: e.target.value }))} className={inputCls} />
                <div className="flex justify-end">
                  <Button type="submit" size="sm" disabled={busy} className="h-8 bg-slate-900 dark:bg-white text-xs text-white dark:text-zinc-950 gap-1">
                    <Plus size={13} /> Add Prompt Starter
                  </Button>
                </div>
              </form>
              <div className="space-y-2 max-h-[420px] overflow-y-auto">
                {presets.map((p) => (
                  <div key={p.id} className="rounded-md border border-slate-200 dark:border-zinc-800 p-2.5 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-slate-900 dark:text-zinc-100">{p.name}</span>
                        <span className="rounded bg-slate-100 dark:bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:text-zinc-400">{String(p.metadata?.skillId || p.metadata?.surface || "tools")}</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button type="button" onClick={() => void toggleFrameworkActive(p)} className={`rounded px-2 py-0.5 text-[10px] ${p.isActive ? "bg-emerald-50 dark:bg-emerald-500/12 text-emerald-700 dark:text-emerald-300" : "bg-slate-200 dark:bg-zinc-700 text-slate-600 dark:text-zinc-400"}`}>
                          {p.isActive ? "Active" : "Off"}
                        </button>
                        <button type="button" onClick={() => void deleteFw(p.id)} className="text-slate-400 dark:text-zinc-500 hover:text-red-600 dark:hover:text-rose-400 p-1"><Trash2 size={12} /></button>
                      </div>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-zinc-400">{p.skeleton}</p>
                  </div>
                ))}
              </div>
            </section>

            <section className="rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-4 space-y-3 h-fit">
              <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-zinc-800/70 pb-2.5">
                <div>
                  <h2 className="text-xs font-bold text-slate-900 dark:text-zinc-100 flex items-center gap-1.5"><Wand2 size={14} /> Promote Approved Draft Edits &rarr; Knowledge</h2>
                  <p className="text-[11px] text-slate-500 dark:text-zinc-400">Analyze your human before/after edits in LinkedIn Studio with Groq to extract permanent style &amp; banned-word rules.</p>
                </div>
                <Button size="sm" disabled={busy} onClick={() => void runPromoteEdits()} className="h-8 bg-slate-900 dark:bg-white text-xs text-white dark:text-zinc-950">
                  {busy ? <LoaderCircle size={13} className="animate-spin" /> : "Extract Rules"}
                </Button>
              </div>
              {editInsights ? (
                <div className="space-y-3 text-xs">
                  <p className="rounded bg-slate-50 dark:bg-[#17171B] p-2.5 text-slate-700 dark:text-zinc-300">{editInsights.summaryNote}</p>
                  {editInsights.suggestedBannedPhrases.length > 0 && (
                    <div className="space-y-1">
                      <span className="font-semibold text-slate-800 dark:text-zinc-200">Suggested Banned Phrases:</span>
                      <div className="flex flex-wrap gap-1.5">
                        {editInsights.suggestedBannedPhrases.map((phrase) => (
                          <button
                            key={phrase}
                            type="button"
                            onClick={() => rulesForm && void saveWritingRules({ ...rulesForm, bannedPhrases: [...new Set([...rulesForm.bannedPhrases, phrase])].slice(0, 50) })}
                            className="rounded border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 py-0.5 text-[11px] hover:bg-slate-50 dark:hover:bg-zinc-900"
                          >
                            + Ban &ldquo;{phrase}&rdquo;
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  {editInsights.suggestedPreferredTerms.length > 0 && (
                    <div className="space-y-1">
                      <span className="font-semibold text-slate-800 dark:text-zinc-200">Suggested Replacements:</span>
                      {editInsights.suggestedPreferredTerms.map((term, i) => (
                        <div key={i} className="flex items-center justify-between rounded border border-slate-200 dark:border-zinc-800 px-2.5 py-1.5 text-[11px]">
                          <span>Avoid &ldquo;{term.avoid}&rdquo; &rarr; &ldquo;{term.use_instead}&rdquo;</span>
                          <button
                            type="button"
                            onClick={() => rulesForm && void saveWritingRules({ ...rulesForm, preferredTerms: [...rulesForm.preferredTerms, term].slice(0, 30) })}
                            className="font-medium text-emerald-700 dark:text-emerald-300 hover:underline"
                          >
                            + Apply Rule
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                  {editInsights.voicePatternsMarkdown && (
                    <div className="space-y-1">
                      <pre className="whitespace-pre-wrap rounded border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] p-2 text-[11px] font-mono">{editInsights.voicePatternsMarkdown}</pre>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          await brainApi("/docs", {
                            method: "POST",
                            body: JSON.stringify({
                              title: `Learned Style Patterns (${new Date().toISOString().slice(0, 10)})`,
                              category: "voice_style",
                              trustTier: "author_work",
                              injectMode: "always_core",
                              isActive: true,
                              contentMarkdown: editInsights.voicePatternsMarkdown,
                            }),
                          });
                          await loadAll();
                          notifySaved("Saved learned style patterns to Knowledge Library!");
                        }}
                        className="h-7 text-xs"
                      >
                        <FileText size={12} /> Save as Style Knowledge Doc
                      </Button>
                    </div>
                  )}
                </div>
              ) : (
                <p className="py-6 text-center text-xs text-slate-500 dark:text-zinc-400">Click &ldquo;Extract Rules&rdquo; to mine permanent style guidance from your approved Studio edits.</p>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
