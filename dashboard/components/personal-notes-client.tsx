"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Copy,
  Download,
  FileText,
  Hash,
  ListTree,
  Maximize2,
  Minimize2,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  Pin,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { MeshDefendLoader } from "@/components/meshdefend-loader";
import { triggerNotificationRefresh } from "@/components/notification-bell";
import { PersonalPageHeader } from "@/components/personal-subnav";
import { WriterPadEditor } from "@/components/writer-pad-editor";
import {
  EMPTY_TIPTAP_DOC,
  NOTE_TEMPLATES,
  extractHeadingsOutline,
  formatRelativeNoteTime,
  tipTapDocToMarkdown,
  type NoteDetail,
  type NoteFontFamily,
  type NoteFontSize,
  type NotePaperRuling,
  type NotePaperTone,
  type NoteSheetWidth,
  type NoteSummary,
  type NoteTemplateSpec,
} from "@/lib/personal-notes-utils";

type NotesViewTab = "all" | "pinned" | "trash";

type NotesCounts = {
  active: number;
  pinned: number;
  trashed: number;
};

const TONE_DOT_CLASS: Record<NotePaperTone, string> = {
  white: "bg-slate-200 border-slate-300 dark:bg-zinc-600 dark:border-zinc-500",
  ivory: "bg-amber-200 border-amber-400",
  sage: "bg-emerald-200 border-emerald-400",
  midnight: "bg-slate-800 border-slate-600",
};

const TONE_SWATCHES: Array<{ id: NotePaperTone; label: string; previewClass: string }> = [
  { id: "white", label: "White", previewClass: "bg-white border-slate-300 dark:bg-zinc-900 dark:border-zinc-700" },
  { id: "ivory", label: "Ivory", previewClass: "bg-[#FBF8F1] border-amber-300" },
  { id: "sage", label: "Sage", previewClass: "bg-[#F3F7F4] border-emerald-300" },
  { id: "midnight", label: "Midnight", previewClass: "bg-[#141923] border-slate-600" },
];

export function PersonalNotesClient() {
  const [summaries, setSummaries] = useState<NoteSummary[]>([]);
  const [counts, setCounts] = useState<NotesCounts>({ active: 0, pinned: 0, trashed: 0 });
  const [allTags, setAllTags] = useState<string[]>([]);
  const [activeNote, setActiveNote] = useState<NoteDetail | null>(null);
  const [docVersion, setDocVersion] = useState(0);

  const [loadingList, setLoadingList] = useState(true);
  const [loadingNote, setLoadingNote] = useState(false);
  const [creating, setCreating] = useState(false);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [error, setError] = useState("");

  const [viewTab, setViewTab] = useState<NotesViewTab>("all");
  const [tagFilter, setTagFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [focusMode, setFocusMode] = useState(false);

  const [showStyleMenu, setShowStyleMenu] = useState(false);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [showOutlineMenu, setShowOutlineMenu] = useState(false);
  const [tagDraft, setTagDraft] = useState("");
  const [addingTag, setAddingTag] = useState(false);
  const [copiedNotice, setCopiedNotice] = useState(false);

  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const headerMenuRef = useRef<HTMLDivElement | null>(null);
  const jumpToHeadingRef = useRef<((headingIndex: number) => void) | null>(null);
  const pendingPatchRef = useRef<Record<string, unknown> | null>(null);
  const pendingNoteIdRef = useRef<string | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeNoteRef = useRef<NoteDetail | null>(null);
  activeNoteRef.current = activeNote;

  const flushPendingSave = useCallback(async (keepalive = false) => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const targetId = pendingNoteIdRef.current;
    const payload = pendingPatchRef.current;
    pendingPatchRef.current = null;
    pendingNoteIdRef.current = null;
    if (!targetId || !payload || Object.keys(payload).length === 0) return;

    setSaveState("saving");
    try {
      const res = await fetch(`/api/personal/notes/${encodeURIComponent(targetId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        keepalive,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || "Could not save note.");
      const updated = json.note as NoteDetail;
      setSaveState("saved");
      setSummaries((prev) =>
        prev.map((n) =>
          n.id === updated.id
            ? {
                ...n,
                title: updated.title,
                excerpt: updated.excerpt,
                tags: updated.tags,
                paperTone: updated.paperTone,
                paperRuling: updated.paperRuling,
                fontFamily: updated.fontFamily,
                fontSize: updated.fontSize,
                sheetWidth: updated.sheetWidth,
                isPinned: updated.isPinned,
                wordCount: updated.wordCount,
                isTrashed: updated.isTrashed,
                trashedAt: updated.trashedAt,
                updatedAt: updated.updatedAt,
              }
            : n,
        ),
      );
      if (activeNoteRef.current?.id === updated.id) {
        setActiveNote((prev) =>
          prev
            ? {
                ...prev,
                updatedAt: updated.updatedAt,
                wordCount: updated.wordCount,
                excerpt: updated.excerpt,
              }
            : prev,
        );
      }
    } catch (err) {
      setSaveState("error");
      setError(err instanceof Error ? err.message : "Failed to save note.");
    }
  }, []);

  const schedulePatch = useCallback(
    (noteId: string, patch: Record<string, unknown>, immediate = false) => {
      if (pendingNoteIdRef.current && pendingNoteIdRef.current !== noteId) {
        void flushPendingSave();
      }
      pendingNoteIdRef.current = noteId;
      pendingPatchRef.current = { ...(pendingPatchRef.current ?? {}), ...patch };
      setSaveState("saving");

      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      if (immediate) {
        void flushPendingSave();
        return;
      }
      saveTimerRef.current = setTimeout(() => {
        void flushPendingSave();
      }, 650);
    },
    [flushPendingSave],
  );

  const openNoteById = useCallback(
    async (noteId: string) => {
      await flushPendingSave();
      setLoadingNote(true);
      setError("");
      setShowStyleMenu(false);
      setShowExportMenu(false);
      setShowOutlineMenu(false);
      try {
        const res = await fetch(`/api/personal/notes/${encodeURIComponent(noteId)}`, {
          cache: "no-store",
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json?.error || "Could not load note.");
        setActiveNote(json.note as NoteDetail);
        setDocVersion((v) => v + 1);
        setSaveState("saved");
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not load note.");
      } finally {
        setLoadingNote(false);
      }
    },
    [flushPendingSave],
  );

  const loadList = useCallback(
    async (opts?: { selectId?: string; silent?: boolean }) => {
      if (!opts?.silent) setLoadingList(true);
      setError("");
      try {
        const res = await fetch("/api/personal/notes", { cache: "no-store" });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json?.error || "Could not load notes.");
        const list = (json.notes ?? []) as NoteSummary[];
        setSummaries(list);
        setCounts(json.counts ?? { active: 0, pinned: 0, trashed: 0 });
        setAllTags(json.allTags ?? []);

        const targetId =
          opts?.selectId ??
          (activeNoteRef.current && list.some((n) => n.id === activeNoteRef.current?.id)
            ? activeNoteRef.current.id
            : list.find((n) => !n.isTrashed)?.id ?? list[0]?.id ?? null);

        if (targetId && (!activeNoteRef.current || opts?.selectId || activeNoteRef.current.id !== targetId)) {
          await openNoteById(targetId);
        } else if (!targetId) {
          setActiveNote(null);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load notes.");
      } finally {
        setLoadingList(false);
      }
    },
    [openNoteById],
  );

  useEffect(() => {
    const initialNoteId =
      typeof window !== "undefined"
        ? new URLSearchParams(window.location.search).get("noteId") || undefined
        : undefined;
    void loadList(initialNoteId ? { selectId: initialNoteId } : undefined);

    const onPetRefresh = (ev: Event) => {
      const detail = (ev as CustomEvent<{ targetRoute?: string; noteId?: string }>).detail;
      let targetNoteId = detail?.noteId;
      if (!targetNoteId && detail?.targetRoute) {
        const qIdx = detail.targetRoute.indexOf("?");
        if (qIdx >= 0) {
          targetNoteId = new URLSearchParams(detail.targetRoute.slice(qIdx + 1)).get("noteId") || undefined;
        }
      }
      if (!targetNoteId && typeof window !== "undefined") {
        targetNoteId = new URLSearchParams(window.location.search).get("noteId") || undefined;
      }
      void flushPendingSave().then(() => loadList({ selectId: targetNoteId, silent: true }));
    };

    window.addEventListener("meshdefend:personal-notes-refresh", onPetRefresh);
    return () => {
      window.removeEventListener("meshdefend:personal-notes-refresh", onPetRefresh);
      void flushPendingSave(true);
    };
  }, [loadList, flushPendingSave]);

  useEffect(() => {
    if (!showStyleMenu && !showExportMenu && !showOutlineMenu) return;
    const onPointerDown = (e: MouseEvent) => {
      if (headerMenuRef.current && !headerMenuRef.current.contains(e.target as Node)) {
        setShowStyleMenu(false);
        setShowExportMenu(false);
        setShowOutlineMenu(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowStyleMenu(false);
        setShowExportMenu(false);
        setShowOutlineMenu(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onEsc);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onEsc);
    };
  }, [showExportMenu, showOutlineMenu, showStyleMenu]);

  useEffect(() => {
    const onVisibilityOrUnload = () => {
      if (document.visibilityState === "hidden") {
        void flushPendingSave(true);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "\\") {
        e.preventDefault();
        setSidebarOpen((v) => !v);
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setFocusMode((v) => !v);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void flushPendingSave();
      } else if (e.key === "Escape" && focusMode) {
        setFocusMode(false);
      }
    };
    window.addEventListener("visibilitychange", onVisibilityOrUnload);
    window.addEventListener("beforeunload", onVisibilityOrUnload);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("visibilitychange", onVisibilityOrUnload);
      window.removeEventListener("beforeunload", onVisibilityOrUnload);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [flushPendingSave, focusMode]);

  const handleCreateNote = async (template?: NoteTemplateSpec) => {
    if (creating) return;
    await flushPendingSave();
    setCreating(true);
    setError("");
    try {
      const inheritedStyle = activeNote
        ? {
            paperTone: activeNote.paperTone,
            paperRuling: activeNote.paperRuling,
            fontFamily: activeNote.fontFamily,
            fontSize: activeNote.fontSize,
            sheetWidth: activeNote.sheetWidth,
          }
        : {};
      const res = await fetch("/api/personal/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: template?.title ?? "",
          contentJson: template?.doc ?? EMPTY_TIPTAP_DOC,
          tags: template?.tags ?? [],
          ...inheritedStyle,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || "Could not create note.");
      const created = json.note as NoteDetail;
      if (viewTab === "trash" || viewTab === "pinned") setViewTab("all");
      setTagFilter("all");
      setActiveNote(created);
      setDocVersion((v) => v + 1);
      setSaveState("saved");
      await loadList({ selectId: created.id, silent: true });
      setTimeout(() => titleInputRef.current?.focus(), 40);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create note.");
    } finally {
      setCreating(false);
    }
  };

  const handleApplyTemplateOnCurrent = (tpl: NoteTemplateSpec) => {
    if (!activeNote || activeNote.isTrashed) return;
    const mergedTags = Array.from(new Set([...activeNote.tags, ...tpl.tags]));
    const nextTitle = activeNote.title.trim() ? activeNote.title : tpl.title;
    setActiveNote((prev) =>
      prev
        ? {
            ...prev,
            title: nextTitle,
            tags: mergedTags,
            contentJson: tpl.doc,
          }
        : prev,
    );
    setDocVersion((v) => v + 1);
    schedulePatch(
      activeNote.id,
      {
        title: nextTitle,
        tags: mergedTags,
        contentJson: tpl.doc,
      },
      true,
    );
  };

  const handleTitleChange = (nextTitle: string) => {
    if (!activeNote) return;
    setActiveNote((prev) => (prev ? { ...prev, title: nextTitle } : prev));
    setSummaries((prev) => prev.map((n) => (n.id === activeNote.id ? { ...n, title: nextTitle } : n)));
    schedulePatch(activeNote.id, { title: nextTitle });
  };

  const handleEditorContentChange = useCallback(
    (doc: Record<string, unknown>, text: string, wordCount: number) => {
      const current = activeNoteRef.current;
      if (!current) return;
      const singleLine = text.replace(/\s+/g, " ").trim();
      const excerpt = singleLine.length > 140 ? `${singleLine.slice(0, 137)}...` : singleLine;
      setActiveNote((prev) =>
        prev
          ? {
              ...prev,
              contentJson: doc,
              contentText: text,
              wordCount,
              excerpt,
            }
          : prev,
      );
      setSummaries((prev) =>
        prev.map((n) =>
          n.id === current.id ? { ...n, excerpt, wordCount, updatedAt: new Date().toISOString() } : n,
        ),
      );
      schedulePatch(current.id, { contentJson: doc, contentText: text });
    },
    [schedulePatch],
  );

  const handleUpdateStyle = (
    patch: Partial<{
      paperTone: NotePaperTone;
      paperRuling: NotePaperRuling;
      fontFamily: NoteFontFamily;
      fontSize: NoteFontSize;
      sheetWidth: NoteSheetWidth;
    }>,
  ) => {
    if (!activeNote) return;
    setActiveNote((prev) => (prev ? { ...prev, ...patch } : prev));
    setSummaries((prev) => prev.map((n) => (n.id === activeNote.id ? { ...n, ...patch } : n)));
    schedulePatch(activeNote.id, patch, true);
  };

  const handleTogglePin = async (note: NoteSummary) => {
    await flushPendingSave();
    const nextPinned = !note.isPinned;
    if (activeNote?.id === note.id) {
      setActiveNote((prev) => (prev ? { ...prev, isPinned: nextPinned } : prev));
    }
    setSummaries((prev) => prev.map((n) => (n.id === note.id ? { ...n, isPinned: nextPinned } : n)));
    await fetch(`/api/personal/notes/${encodeURIComponent(note.id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isPinned: nextPinned }),
    });
    await loadList({ selectId: activeNote?.id ?? note.id, silent: true });
  };

  const handleTrashNote = async (noteId: string, permanent = false) => {
    if (pendingNoteIdRef.current === noteId) {
      pendingPatchRef.current = null;
      pendingNoteIdRef.current = null;
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    }
    try {
      const res = await fetch(
        `/api/personal/notes/${encodeURIComponent(noteId)}${permanent ? "?permanent=true" : ""}`,
        { method: "DELETE" },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || "Could not delete note.");
      if (activeNote?.id === noteId) {
        setActiveNote(null);
      }
      await loadList({ silent: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete note.");
    }
  };

  const handleRestoreNote = async (noteId: string) => {
    try {
      const res = await fetch(`/api/personal/notes/${encodeURIComponent(noteId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isTrashed: false }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || "Could not restore note.");
      setViewTab("all");
      await loadList({ selectId: noteId, silent: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not restore note.");
    }
  };

  const handleEmptyTrash = async () => {
    try {
      const res = await fetch("/api/personal/notes/trash", { method: "DELETE" });
      if (!res.ok) throw new Error("Could not empty trash.");
      if (activeNote?.isTrashed) setActiveNote(null);
      await loadList({ silent: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not empty trash.");
    }
  };

  const handleAddTag = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeNote) return;
    const clean = tagDraft.trim().replace(/^#+/, "").slice(0, 32);
    if (!clean) {
      setAddingTag(false);
      return;
    }
    const exists = activeNote.tags.some((t) => t.toLowerCase() === clean.toLowerCase());
    if (!exists) {
      const nextTags = [...activeNote.tags, clean].slice(0, 12);
      setActiveNote((prev) => (prev ? { ...prev, tags: nextTags } : prev));
      setSummaries((prev) =>
        prev.map((n) => (n.id === activeNote.id ? { ...n, tags: nextTags } : n)),
      );
      setAllTags((prev) =>
        Array.from(new Set([...prev, clean])).sort((a, b) => a.localeCompare(b)),
      );
      schedulePatch(activeNote.id, { tags: nextTags }, true);
    }
    setTagDraft("");
    setAddingTag(false);
  };

  const handleRemoveTag = (tagToRemove: string) => {
    if (!activeNote) return;
    const nextTags = activeNote.tags.filter((t) => t !== tagToRemove);
    setActiveNote((prev) => (prev ? { ...prev, tags: nextTags } : prev));
    setSummaries((prev) =>
      prev.map((n) => (n.id === activeNote.id ? { ...n, tags: nextTags } : n)),
    );
    schedulePatch(activeNote.id, { tags: nextTags }, true);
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
        note: activeNote?.title ? `From note: ${activeNote.title}` : "Created from Notes",
        priority: "normal",
        recurrence: "one_time",
        dueDate: todayStr,
      }),
    });
    triggerNotificationRefresh();
  };

  const handleCopyMarkdown = async () => {
    if (!activeNote) return;
    const md = tipTapDocToMarkdown(activeNote.contentJson, activeNote.title);
    await navigator.clipboard.writeText(md);
    setCopiedNotice(true);
    setShowExportMenu(false);
    setTimeout(() => setCopiedNotice(false), 1800);
  };

  const handleDownloadMarkdown = () => {
    if (!activeNote) return;
    const md = tipTapDocToMarkdown(activeNote.contentJson, activeNote.title);
    const slug = (activeNote.title || "note")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "");
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${slug || "note"}.md`;
    a.click();
    URL.revokeObjectURL(url);
    setShowExportMenu(false);
  };

  const visibleNotes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return summaries.filter((note) => {
      if (viewTab === "trash") {
        if (!note.isTrashed) return false;
      } else {
        if (note.isTrashed) return false;
        if (viewTab === "pinned" && !note.isPinned) return false;
      }
      if (tagFilter !== "all" && viewTab !== "trash") {
        if (!note.tags.some((t) => t.toLowerCase() === tagFilter.toLowerCase())) return false;
      }
      if (!q) return true;
      return (
        note.title.toLowerCase().includes(q) ||
        note.excerpt.toLowerCase().includes(q) ||
        note.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [search, summaries, tagFilter, viewTab]);

  const outlineHeadings = useMemo(
    () => (activeNote ? extractHeadingsOutline(activeNote.contentJson) : []),
    [activeNote],
  );

  const isBlankActiveNote = Boolean(
    activeNote && !activeNote.isTrashed && activeNote.wordCount === 0 && !activeNote.contentText.trim(),
  );

  const readingMinutes = activeNote ? Math.max(1, Math.ceil(activeNote.wordCount / 200)) : 1;

  return (
    <div
      className={`flex flex-col bg-[#F4F3EF] dark:bg-[#09090B] lg:h-screen lg:overflow-hidden ${
        focusMode ? "fixed inset-0 z-40 p-0" : "px-3 py-2.5 sm:px-5 sm:py-3 space-y-2.5"
      }`}
    >
      {!focusMode && (
        <PersonalPageHeader
          title="Notes"
          tabs={
            <div className="flex flex-wrap items-center gap-1 text-xs">
              {(
                [
                  { id: "all", label: "All", count: counts.active },
                  { id: "pinned", label: "Pinned", count: counts.pinned },
                  { id: "trash", label: "Trash", count: counts.trashed },
                ] as Array<{ id: NotesViewTab; label: string; count: number }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setViewTab(tab.id)}
                  className={`inline-flex h-7.5 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 font-medium transition-colors ${
                    viewTab === tab.id
                      ? "border-indigo-200/90 bg-[#EEF2FF] text-[#4F46E5] dark:border-indigo-500/35 dark:bg-indigo-500/15 dark:text-indigo-300"
                      : "border-transparent text-slate-600 hover:bg-slate-200/60 hover:text-slate-900 dark:text-zinc-400 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-100"
                  }`}
                >
                  <span>{tab.label}</span>
                  <span className="rounded-full bg-slate-200/80 px-1.5 py-0.2 text-[10px] font-semibold text-slate-700 dark:bg-zinc-800 dark:text-zinc-300">
                    {tab.count}
                  </span>
                </button>
              ))}
            </div>
          }
          actions={
            <>
              <button
                type="button"
                onClick={() => setSidebarOpen((v) => !v)}
                title="Toggle notebook binder (Ctrl+\)"
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-zinc-800 dark:bg-[#111114] dark:text-zinc-300 dark:hover:bg-zinc-900"
              >
                {sidebarOpen ? <PanelLeftClose size={13} /> : <PanelLeftOpen size={13} />}
                <span className="hidden sm:inline">Binder</span>
              </button>

              {activeNote && (
                <button
                  type="button"
                  onClick={() => setFocusMode(true)}
                  title="Distraction-free focus mode (Ctrl+Shift+F)"
                  className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-zinc-800 dark:bg-[#111114] dark:text-zinc-300 dark:hover:bg-zinc-900"
                >
                  <Maximize2 size={12.5} />
                  <span className="hidden sm:inline">Focus</span>
                </button>
              )}

              <button
                type="button"
                disabled={creating}
                onClick={() => void handleCreateNote()}
                className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg bg-slate-950 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200"
              >
                <Plus size={13} />
                {creating ? "Creating..." : "New Note"}
              </button>
            </>
          }
        />
      )}

      {error && (
        <div
          role="alert"
          className="no-print flex shrink-0 items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/12 dark:text-rose-300"
        >
          <span>{error}</span>
          <button type="button" onClick={() => setError("")} aria-label="Dismiss error">
            <X size={13} />
          </button>
        </div>
      )}

      {/* Main 2-Pane Writer Pad Studio */}
      <div
        className={`flex min-h-[540px] flex-1 overflow-hidden lg:min-h-0 ${
          focusMode
            ? "rounded-none border-0"
            : "rounded-xl border border-slate-200/85 bg-[#F4F3EF] shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-zinc-800 dark:bg-[#09090B]"
        }`}
      >
        {/* Left Notebook Binder */}
        {sidebarOpen && !focusMode && (
          <aside className="no-print flex w-64 shrink-0 flex-col border-r border-slate-200/85 bg-white/90 dark:border-zinc-800 dark:bg-[#111114] lg:w-72">
            <div className="space-y-2 border-b border-slate-100 p-3 dark:border-zinc-800/80">
              <div className="relative">
                <Search
                  size={12.5}
                  className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-zinc-500"
                />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search notes or #tags..."
                  className="h-8 w-full rounded-lg border border-slate-200 bg-slate-50/70 pl-7.5 pr-2.5 text-xs text-slate-900 outline-none placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white dark:border-zinc-800 dark:bg-[#17171B] dark:text-zinc-100 dark:placeholder:text-zinc-500"
                />
              </div>

              {viewTab !== "trash" && allTags.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  <button
                    type="button"
                    onClick={() => setTagFilter("all")}
                    className={`cursor-pointer rounded-md px-2 py-0.5 text-[10.5px] font-medium transition ${
                      tagFilter === "all"
                        ? "bg-slate-900 text-white dark:bg-zinc-100 dark:text-zinc-950"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-zinc-800 dark:text-zinc-300"
                    }`}
                  >
                    All
                  </button>
                  {allTags.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => setTagFilter((cur) => (cur === tag ? "all" : tag))}
                      className={`inline-flex cursor-pointer items-center gap-0.5 rounded-md px-2 py-0.5 text-[10.5px] font-medium transition ${
                        tagFilter === tag
                          ? "bg-[#EEF2FF] text-[#4F46E5] dark:bg-indigo-500/20 dark:text-indigo-300"
                          : "bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-zinc-800 dark:text-zinc-300"
                      }`}
                    >
                      <Hash size={9} />
                      {tag}
                    </button>
                  ))}
                </div>
              )}

              {viewTab === "trash" && counts.trashed > 0 && (
                <button
                  type="button"
                  onClick={() => void handleEmptyTrash()}
                  className="flex h-7 w-full cursor-pointer items-center justify-center gap-1 rounded-lg border border-rose-200 bg-rose-50/80 text-[11px] font-medium text-rose-700 hover:bg-rose-100 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300"
                >
                  <Trash2 size={11.5} />
                  Empty Trash
                </button>
              )}
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-2 space-y-1">
              {loadingList ? (
                <div className="py-12">
                  <MeshDefendLoader label="Loading notes..." />
                </div>
              ) : visibleNotes.length === 0 ? (
                <div className="px-3 py-10 text-center">
                  <p className="text-xs font-medium text-slate-600 dark:text-zinc-400">
                    {viewTab === "trash" ? "Trash is empty" : "No matching notes"}
                  </p>
                  {viewTab !== "trash" && (
                    <button
                      type="button"
                      onClick={() => void handleCreateNote()}
                      className="mt-2.5 inline-flex h-7.5 cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200"
                    >
                      <Plus size={12} /> New Note
                    </button>
                  )}
                </div>
              ) : (
                visibleNotes.map((note) => {
                  const selected = activeNote?.id === note.id;
                  return (
                    <div
                      key={note.id}
                      onClick={() => void openNoteById(note.id)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          void openNoteById(note.id);
                        }
                      }}
                      className={`group cursor-pointer rounded-xl border p-2.5 transition ${
                        selected
                          ? "border-indigo-200/90 bg-[#EEF2FF]/75 dark:border-indigo-500/35 dark:bg-indigo-500/12"
                          : "border-transparent hover:border-slate-200/80 hover:bg-slate-50 dark:hover:border-zinc-800 dark:hover:bg-zinc-900/50"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span
                            className={`size-2 shrink-0 rounded-full border ${TONE_DOT_CLASS[note.paperTone]}`}
                          />
                          <p className="truncate text-xs font-semibold text-slate-900 dark:text-zinc-100">
                            {note.title.trim() || "Untitled Note"}
                          </p>
                        </div>
                        {note.isPinned && !note.isTrashed && (
                          <Pin size={11} className="mt-0.5 shrink-0 text-[#4F46E5] dark:text-indigo-400" />
                        )}
                      </div>

                      <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-slate-500 dark:text-zinc-400">
                        {note.excerpt || "Blank page..."}
                      </p>

                      <div className="mt-1.5 flex items-center justify-between text-[10px] text-slate-400 dark:text-zinc-500">
                        <span>
                          {formatRelativeNoteTime(note.updatedAt)} · {note.wordCount}w
                        </span>
                        {note.tags.length > 0 && (
                          <span className="truncate max-w-[110px]">
                            #{note.tags[0]}
                            {note.tags.length > 1 ? ` +${note.tags.length - 1}` : ""}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </aside>
        )}

        {/* Right Writer Desk & Tactile Sheet */}
        <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-[#F4F3EF] dark:bg-[#09090B]">
          {focusMode && (
            <div className="no-print fixed right-4 top-3 z-50 flex items-center gap-2">
              <span className="rounded-full border border-slate-200/90 bg-white/90 px-2.5 py-1 text-[11px] font-medium text-slate-500 shadow-xs backdrop-blur-xs dark:border-zinc-800 dark:bg-zinc-900/90 dark:text-zinc-400">
                {saveState === "saving" ? "Saving..." : "Saved ✓"}
              </span>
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

          {loadingNote ? (
            <div className="flex flex-1 items-center justify-center">
              <MeshDefendLoader label="Opening page..." />
            </div>
          ) : !activeNote ? (
            <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
              <div className="grid size-12 place-items-center rounded-2xl border border-slate-200/90 bg-white text-indigo-600 shadow-xs dark:border-zinc-800 dark:bg-[#111114] dark:text-indigo-400">
                <FileText size={22} />
              </div>
              <h2 className="mt-4 text-base font-semibold tracking-tight text-slate-900 dark:text-zinc-100">
                Your Real Writer’s Pad
              </h2>
              <p className="mt-1 max-w-sm text-xs text-slate-500 dark:text-zinc-400">
                Clean stationery pages with highlights, checklists, tables, callouts, voice dictation, and instant auto-save.
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCreateNote()}
                  className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-lg bg-slate-950 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-white dark:text-zinc-950"
                >
                  <Plus size={13} />
                  Blank Page
                </button>
                {NOTE_TEMPLATES.slice(0, 3).map((tpl) => (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => void handleCreateNote(tpl)}
                    className="inline-flex h-8.5 cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-zinc-800 dark:bg-[#111114] dark:text-zinc-200 dark:hover:bg-zinc-900"
                  >
                    <Sparkles size={11.5} className="text-indigo-500" />
                    {tpl.label}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <WriterPadEditor
              noteId={activeNote.id}
              docVersion={docVersion}
              initialDoc={activeNote.contentJson}
              paperTone={activeNote.paperTone}
              paperRuling={activeNote.paperRuling}
              fontFamily={activeNote.fontFamily}
              fontSize={activeNote.fontSize}
              sheetWidth={activeNote.sheetWidth}
              editable={!activeNote.isTrashed}
              onContentChange={handleEditorContentChange}
              onSendToTodo={handleSendToTodo}
              onJumpReady={(fn) => {
                jumpToHeadingRef.current = fn;
              }}
              headerSlot={
                <div className="space-y-3 border-b border-current/10 pb-4">
                  {/* Trash Recovery Banner */}
                  {activeNote.isTrashed && (
                    <div className="no-print flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300/70 bg-amber-50/90 px-3 py-2 text-xs text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-200">
                      <span>Note in Trash (auto-deletes after 30 days). Restore to edit.</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleRestoreNote(activeNote.id)}
                          className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md bg-white px-2.5 text-[11px] font-semibold text-slate-800 shadow-xs hover:bg-slate-50 dark:bg-zinc-900 dark:text-zinc-100"
                        >
                          <RotateCcw size={11.5} />
                          Restore
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleTrashNote(activeNote.id, true)}
                          className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md bg-rose-600 px-2.5 text-[11px] font-semibold text-white hover:bg-rose-700"
                        >
                          <Trash2 size={11.5} />
                          Delete Forever
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Subtle Stationery Header Line */}
                  <div className="no-print relative z-20 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="flex flex-wrap items-center gap-2 opacity-65">
                      <span>
                        {new Date(activeNote.updatedAt).toLocaleString("en-US", {
                          month: "short",
                          day: "numeric",
                          year: "numeric",
                          hour: "numeric",
                          minute: "2-digit",
                        })}
                      </span>
                      <span>·</span>
                      <span>
                        {activeNote.wordCount} words · {readingMinutes} min read
                      </span>
                      <span>·</span>
                      <span>
                        {saveState === "saving"
                          ? "Saving..."
                          : saveState === "error"
                            ? "Save failed"
                            : "Saved ✓"}
                      </span>
                    </div>

                    {!activeNote.isTrashed && (
                      <div ref={headerMenuRef} className="relative flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void handleTogglePin(activeNote)}
                          title={activeNote.isPinned ? "Unpin note" : "Pin note"}
                          className={`inline-flex h-7 cursor-pointer items-center gap-1 rounded-md px-2 text-[11px] font-medium transition hover:bg-black/5 dark:hover:bg-white/10 ${
                            activeNote.isPinned ? "text-[#4F46E5] dark:text-indigo-400" : "opacity-75 hover:opacity-100"
                          }`}
                        >
                          <Pin size={12} />
                          {activeNote.isPinned ? "Pinned" : "Pin"}
                        </button>

                        {/* Document Outline Jump Menu */}
                        {outlineHeadings.length > 0 && (
                          <div className="relative">
                            <button
                              type="button"
                              onClick={() => {
                                setShowOutlineMenu((v) => !v);
                                setShowStyleMenu(false);
                                setShowExportMenu(false);
                              }}
                              title="Headings Outline"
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

                        {/* Paper & Typography Popover */}
                        <div className="relative">
                          <button
                            type="button"
                            onClick={() => {
                              setShowStyleMenu((v) => !v);
                              setShowExportMenu(false);
                              setShowOutlineMenu(false);
                            }}
                            title="Paper & Typography"
                            className={`inline-flex h-7 cursor-pointer items-center gap-1 rounded-md px-2 text-[11px] font-medium hover:bg-black/5 dark:hover:bg-white/10 ${
                              showStyleMenu ? "bg-black/5 opacity-100 dark:bg-white/10" : "opacity-75 hover:opacity-100"
                            }`}
                          >
                            <Palette size={12} />
                            Paper & Aa
                          </button>
                          {showStyleMenu && (
                            <div className="absolute right-0 top-8 z-50 w-64 space-y-3 rounded-xl border border-slate-200 bg-white p-3.5 text-slate-800 shadow-2xl ring-1 ring-slate-900/5 dark:border-zinc-800 dark:bg-[#17171B] dark:text-zinc-200 dark:ring-white/10">
                              <div>
                                <p className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
                                  Paper Tone
                                </p>
                                <div className="grid grid-cols-4 gap-1.5">
                                  {TONE_SWATCHES.map((sw) => (
                                    <button
                                      key={sw.id}
                                      type="button"
                                      onClick={() => handleUpdateStyle({ paperTone: sw.id })}
                                      className={`flex cursor-pointer flex-col items-center gap-1 rounded-lg border p-1.5 text-[10px] font-medium transition ${
                                        activeNote.paperTone === sw.id
                                          ? "border-indigo-500 ring-1 ring-indigo-500"
                                          : "border-slate-200 dark:border-zinc-800"
                                      }`}
                                    >
                                      <span className={`size-4 rounded-full border ${sw.previewClass}`} />
                                      {sw.label}
                                    </button>
                                  ))}
                                </div>
                              </div>

                              <div>
                                <p className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
                                  Paper Texture
                                </p>
                                <div className="grid grid-cols-3 gap-1">
                                  {(["plain", "ruled", "dots"] as NotePaperRuling[]).map((r) => (
                                    <button
                                      key={r}
                                      type="button"
                                      onClick={() => handleUpdateStyle({ paperRuling: r })}
                                      className={`cursor-pointer rounded-md border py-1 text-[11px] font-medium capitalize ${
                                        activeNote.paperRuling === r
                                          ? "border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300"
                                          : "border-slate-200 dark:border-zinc-800"
                                      }`}
                                    >
                                      {r}
                                    </button>
                                  ))}
                                </div>
                              </div>

                              <div>
                                <p className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
                                  Font Voice
                                </p>
                                <div className="grid grid-cols-3 gap-1">
                                  {(
                                    [
                                      { id: "sans", label: "Sans" },
                                      { id: "serif", label: "Serif" },
                                      { id: "mono", label: "Mono" },
                                    ] as Array<{ id: NoteFontFamily; label: string }>
                                  ).map((f) => (
                                    <button
                                      key={f.id}
                                      type="button"
                                      onClick={() => handleUpdateStyle({ fontFamily: f.id })}
                                      className={`cursor-pointer rounded-md border py-1 text-[11px] font-medium ${
                                        activeNote.fontFamily === f.id
                                          ? "border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300"
                                          : "border-slate-200 dark:border-zinc-800"
                                      }`}
                                    >
                                      {f.label}
                                    </button>
                                  ))}
                                </div>
                              </div>

                              <div className="grid grid-cols-2 gap-2">
                                <div>
                                  <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                                    Size
                                  </p>
                                  <div className="grid grid-cols-3 gap-1">
                                    {(["sm", "md", "lg"] as NoteFontSize[]).map((sz) => (
                                      <button
                                        key={sz}
                                        type="button"
                                        onClick={() => handleUpdateStyle({ fontSize: sz })}
                                        className={`cursor-pointer rounded border py-0.5 text-[10.5px] font-semibold uppercase ${
                                          activeNote.fontSize === sz
                                            ? "border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300"
                                            : "border-slate-200 dark:border-zinc-800"
                                        }`}
                                      >
                                        {sz}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                                <div>
                                  <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                                    Width
                                  </p>
                                  <div className="grid grid-cols-2 gap-1">
                                    {(["standard", "wide"] as NoteSheetWidth[]).map((w) => (
                                      <button
                                        key={w}
                                        type="button"
                                        onClick={() => handleUpdateStyle({ sheetWidth: w })}
                                        className={`cursor-pointer rounded border py-0.5 text-[10.5px] font-medium capitalize ${
                                          activeNote.sheetWidth === w
                                            ? "border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300"
                                            : "border-slate-200 dark:border-zinc-800"
                                        }`}
                                      >
                                        {w === "standard" ? "Std" : "Wide"}
                                      </button>
                                    ))}
                                  </div>
                                </div>
                              </div>
                            </div>
                          )}
                        </div>

                        {/* Export & Print Menu */}
                        <div className="relative">
                          <button
                            type="button"
                            onClick={() => {
                              setShowExportMenu((v) => !v);
                              setShowStyleMenu(false);
                              setShowOutlineMenu(false);
                            }}
                            title="Export or Print"
                            className={`inline-flex h-7 cursor-pointer items-center gap-1 rounded-md px-2 text-[11px] font-medium hover:bg-black/5 dark:hover:bg-white/10 ${
                              showExportMenu ? "bg-black/5 opacity-100 dark:bg-white/10" : "opacity-75 hover:opacity-100"
                            }`}
                          >
                            {copiedNotice ? <Check size={12} /> : <Download size={12} />}
                            {copiedNotice ? "Copied" : "Export"}
                          </button>
                          {showExportMenu && (
                            <div className="absolute right-0 top-8 z-50 w-44 rounded-xl border border-slate-200 bg-white p-1.5 text-xs text-slate-700 shadow-2xl ring-1 ring-slate-900/5 dark:border-zinc-800 dark:bg-[#17171B] dark:text-zinc-200 dark:ring-white/10">
                              <button
                                type="button"
                                onClick={() => void handleCopyMarkdown()}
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

                        <button
                          type="button"
                          onClick={() => void handleTrashNote(activeNote.id)}
                          title="Move note to Trash"
                          aria-label="Move note to Trash"
                          className="grid size-7 cursor-pointer place-items-center rounded-md opacity-75 hover:bg-rose-500/15 hover:text-rose-600 hover:opacity-100"
                        >
                          <Trash2 size={12.5} />
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Sheet Document Title */}
                  <input
                    ref={titleInputRef}
                    type="text"
                    readOnly={activeNote.isTrashed}
                    value={activeNote.title}
                    onChange={(e) => handleTitleChange(e.target.value)}
                    placeholder="Untitled Note"
                    className="w-full bg-transparent text-2xl font-bold tracking-tight outline-none placeholder:opacity-35 sm:text-3xl"
                  />

                  {/* Subtle Inline #Tag Chips */}
                  <div className="no-print flex flex-wrap items-center gap-1.5">
                    {activeNote.tags.map((tag) => (
                      <span
                        key={tag}
                        className="inline-flex items-center gap-1 rounded-full border border-current/15 bg-black/[0.03] px-2 py-0.5 text-[11px] font-medium dark:bg-white/[0.06]"
                      >
                        <Hash size={10} className="opacity-60" />
                        {tag}
                        {!activeNote.isTrashed && (
                          <button
                            type="button"
                            onClick={() => handleRemoveTag(tag)}
                            aria-label={`Remove tag ${tag}`}
                            className="ml-0.5 cursor-pointer opacity-60 hover:opacity-100"
                          >
                            <X size={10} />
                          </button>
                        )}
                      </span>
                    ))}

                    {!activeNote.isTrashed &&
                      (addingTag ? (
                        <form onSubmit={handleAddTag} className="inline-flex items-center">
                          <input
                            type="text"
                            autoFocus
                            value={tagDraft}
                            onChange={(e) => setTagDraft(e.target.value)}
                            onBlur={() => {
                              if (!tagDraft.trim()) setAddingTag(false);
                            }}
                            placeholder="tag name..."
                            className="h-6 w-28 rounded-full border border-indigo-400 bg-transparent px-2.5 text-[11px] outline-none"
                          />
                        </form>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setAddingTag(true)}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-dashed border-current/20 px-2 py-0.5 text-[11px] opacity-60 transition hover:opacity-100"
                        >
                          <Plus size={10} />
                          Add tag
                        </button>
                      ))}
                  </div>

                  {/* Empty-Page 1-Click Starter Templates (vanish once typing starts) */}
                  {isBlankActiveNote && (
                    <div className="no-print flex flex-wrap items-center gap-1.5 pt-1">
                      <span className="text-[11px] opacity-55">Quick starters:</span>
                      {NOTE_TEMPLATES.map((tpl) => (
                        <button
                          key={tpl.id}
                          type="button"
                          onClick={() => handleApplyTemplateOnCurrent(tpl)}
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
            />
          )}
        </div>
      </div>
    </div>
  );
}
