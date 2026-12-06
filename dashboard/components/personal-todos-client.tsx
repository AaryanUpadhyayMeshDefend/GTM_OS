"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  Check,
  ListTodo,
  Pencil,
  Plus,
  RefreshCw,
  Repeat,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { MeshDefendLoader } from "@/components/meshdefend-loader";
import { triggerNotificationRefresh } from "@/components/notification-bell";
import { PersonalPageHeader } from "@/components/personal-subnav";

type TodoPriority = "normal" | "high" | "urgent";
type TodoRecurrence = "one_time" | "daily";
type TodoDueBucket = "overdue" | "today" | "upcoming" | null;
type TodoViewTab = "open" | "today" | "completed" | "all";
type PriorityFilter = "all" | TodoPriority;
type RecurrenceFilter = "all" | TodoRecurrence;

type TodoItem = {
  id: string;
  title: string;
  note: string;
  priority: TodoPriority;
  recurrence: TodoRecurrence;
  dueDate: string | null;
  dueTime: string | null;
  dueBucket: TodoDueBucket;
  isCompleted: boolean;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

type TodoCounts = {
  all: number;
  open: number;
  today: number;
  completed: number;
};

function toLocalDateStr(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function addLocalDaysStr(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return toLocalDateStr(d);
}

function formatTime12h(dueTime: string | null): string | null {
  if (!dueTime) return null;
  const parts = dueTime.split(":");
  if (parts.length !== 2) return null;
  const h = Number(parts[0]);
  const m = Number(parts[1]);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
  const period = h >= 12 ? "PM" : "AM";
  const hour12 = h % 12 || 12;
  return `${hour12}:${String(m).padStart(2, "0")} ${period}`;
}

function formatDueChip(
  dueDate: string | null,
  dueTime: string | null,
  dueBucket: TodoDueBucket,
): { label: string; className: string } | null {
  if (!dueDate) return null;
  const timeLabel = formatTime12h(dueTime);
  const withTime = (base: string) => (timeLabel ? `${base} · ${timeLabel}` : base);

  if (dueBucket === "overdue") {
    return {
      label: withTime("Overdue"),
      className:
        "border-rose-200/80 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300",
    };
  }
  if (dueBucket === "today") {
    return {
      label: withTime("Today"),
      className:
        "border-amber-200/80 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300",
    };
  }
  const tomorrowStr = addLocalDaysStr(1);
  if (dueDate === tomorrowStr) {
    return {
      label: withTime("Tomorrow"),
      className:
        "border-slate-200/90 bg-slate-50 text-slate-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300",
    };
  }
  const [y, m, d] = dueDate.split("-").map(Number);
  const dateLabel =
    y && m && d
      ? new Date(y, m - 1, d).toLocaleDateString("en-US", { month: "short", day: "numeric" })
      : dueDate;
  return {
    label: withTime(dateLabel),
    className:
      "border-slate-200/90 bg-slate-50 text-slate-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300",
  };
}

function formatCompletedHint(todo: TodoItem): string | null {
  if (!todo.isCompleted) return null;
  if (todo.recurrence === "daily") {
    return "Resets tomorrow";
  }
  if (!todo.completedAt) return null;
  const completedMs = new Date(todo.completedAt).getTime();
  if (!Number.isFinite(completedMs)) return null;
  const remainingMs = 24 * 3_600_000 - (Date.now() - completedMs);
  if (remainingMs <= 3_600_000) return "Deletes <1h";
  const hours = Math.ceil(remainingMs / 3_600_000);
  return `Deletes ${hours}h`;
}

const PRIORITY_BADGE_CLASS: Record<Exclude<TodoPriority, "normal">, string> = {
  urgent:
    "border-rose-200/80 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300",
  high: "border-amber-200/80 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300",
};

export function PersonalTodosClient() {
  const [items, setItems] = useState<TodoItem[]>([]);
  const [counts, setCounts] = useState<TodoCounts>({
    all: 0,
    open: 0,
    today: 0,
    completed: 0,
  });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  const [viewTab, setViewTab] = useState<TodoViewTab>("open");
  const [priorityFilter, setPriorityFilter] = useState<PriorityFilter>("all");
  const [recurrenceFilter, setRecurrenceFilter] = useState<RecurrenceFilter>("all");
  const [search, setSearch] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [clearingDone, setClearingDone] = useState(false);

  // Quick inline add form
  const [quickTitle, setQuickTitle] = useState("");
  const [quickPriority, setQuickPriority] = useState<TodoPriority>("normal");
  const [quickRecurrence, setQuickRecurrence] = useState<TodoRecurrence>("one_time");
  const [quickDueDate, setQuickDueDate] = useState("");
  const [quickDueTime, setQuickDueTime] = useState("");
  const [creating, setCreating] = useState(false);

  // Edit modal state
  const [editingTodo, setEditingTodo] = useState<TodoItem | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editNote, setEditNote] = useState("");
  const [editPriority, setEditPriority] = useState<TodoPriority>("normal");
  const [editRecurrence, setEditRecurrence] = useState<TodoRecurrence>("one_time");
  const [editDueDate, setEditDueDate] = useState("");
  const [editDueTime, setEditDueTime] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  const quickInputRef = useRef<HTMLInputElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const loadTodos = useCallback(async (opts?: { silent?: boolean }) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    if (opts?.silent) setRefreshing(true);
    else setLoading(true);
    setError("");

    try {
      const tzOffset = new Date().getTimezoneOffset();
      const res = await fetch(
        `/api/personal/todos?tzOffsetMinutes=${encodeURIComponent(String(tzOffset))}`,
        { cache: "no-store", signal: controller.signal },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || "Could not load to-dos.");

      if (!controller.signal.aborted) {
        setItems(json.items ?? []);
        setCounts(json.counts ?? { all: 0, open: 0, today: 0, completed: 0 });
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setError(err instanceof Error ? err.message : "Failed to load to-dos.");
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadTodos();
    const onPetRefresh = () => {
      void loadTodos({ silent: true });
    };
    window.addEventListener("meshdefend:personal-todos-refresh", onPetRefresh);
    return () => {
      window.removeEventListener("meshdefend:personal-todos-refresh", onPetRefresh);
      abortRef.current?.abort();
    };
  }, [loadTodos]);

  useEffect(() => {
    if (!editingTodo) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !savingEdit) setEditingTodo(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [editingTodo, savingEdit]);

  const queryAndPriorityMatched = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (priorityFilter !== "all" && item.priority !== priorityFilter) return false;
      if (recurrenceFilter !== "all" && item.recurrence !== recurrenceFilter) return false;
      if (!q) return true;
      return item.title.toLowerCase().includes(q) || item.note.toLowerCase().includes(q);
    });
  }, [items, priorityFilter, recurrenceFilter, search]);

  const displayedCounts = useMemo<TodoCounts>(() => {
    if (!search.trim() && priorityFilter === "all" && recurrenceFilter === "all") return counts;
    const open = queryAndPriorityMatched.filter((t) => !t.isCompleted);
    return {
      all: queryAndPriorityMatched.length,
      open: open.length,
      today: open.filter((t) => t.dueBucket === "overdue" || t.dueBucket === "today").length,
      completed: queryAndPriorityMatched.length - open.length,
    };
  }, [counts, priorityFilter, queryAndPriorityMatched, recurrenceFilter, search]);

  const visibleItems = useMemo(() => {
    return queryAndPriorityMatched.filter((item) => {
      if (viewTab === "open") return !item.isCompleted;
      if (viewTab === "today") {
        return !item.isCompleted && (item.dueBucket === "overdue" || item.dueBucket === "today");
      }
      if (viewTab === "completed") return item.isCompleted;
      return true;
    });
  }, [queryAndPriorityMatched, viewTab]);

  const handleQuickRecurrenceChange = (next: TodoRecurrence) => {
    setQuickRecurrence(next);
    if (next === "daily" && !quickDueDate) {
      setQuickDueDate(toLocalDateStr(new Date()));
    }
  };

  const handleQuickTimeChange = (nextTime: string) => {
    setQuickDueTime(nextTime);
    if (nextTime && !quickDueDate) {
      setQuickDueDate(toLocalDateStr(new Date()));
    }
  };

  const handleQuickCreate = async (e: FormEvent) => {
    e.preventDefault();
    const title = quickTitle.trim();
    if (!title || creating) return;

    setCreating(true);
    setError("");
    try {
      const tzOffset = new Date().getTimezoneOffset();
      const effectiveDate =
        quickDueDate || (quickRecurrence === "daily" || quickDueTime ? toLocalDateStr(new Date()) : "");
      const res = await fetch(
        `/api/personal/todos?tzOffsetMinutes=${encodeURIComponent(String(tzOffset))}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title,
            priority: quickPriority,
            recurrence: quickRecurrence,
            dueDate: effectiveDate || null,
            dueTime: quickDueTime || null,
          }),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || "Could not create task.");
      setQuickTitle("");
      setQuickPriority("normal");
      setQuickRecurrence("one_time");
      setQuickDueDate("");
      setQuickDueTime("");
      if (viewTab === "completed") setViewTab("open");
      await loadTodos({ silent: true });
      triggerNotificationRefresh();
      quickInputRef.current?.focus();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create task.");
    } finally {
      setCreating(false);
    }
  };

  const handleToggleTodo = async (todo: TodoItem) => {
    setBusyId(todo.id);
    setError("");
    try {
      const tzOffset = new Date().getTimezoneOffset();
      const res = await fetch(
        `/api/personal/todos/${encodeURIComponent(todo.id)}?tzOffsetMinutes=${encodeURIComponent(String(tzOffset))}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ isCompleted: !todo.isCompleted }),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || "Could not update task.");
      await loadTodos({ silent: true });
      triggerNotificationRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update task.");
    } finally {
      setBusyId(null);
    }
  };

  const openEditModal = (todo: TodoItem) => {
    setEditingTodo(todo);
    setEditTitle(todo.title);
    setEditNote(todo.note);
    setEditPriority(todo.priority);
    setEditRecurrence(todo.recurrence);
    setEditDueDate(todo.dueDate ?? "");
    setEditDueTime(todo.dueTime ?? "");
  };

  const handleSaveEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingTodo || !editTitle.trim() || savingEdit) return;
    setSavingEdit(true);
    setError("");
    try {
      const tzOffset = new Date().getTimezoneOffset();
      const effectiveDate =
        editDueDate || (editRecurrence === "daily" || editDueTime ? toLocalDateStr(new Date()) : "");
      const res = await fetch(
        `/api/personal/todos/${encodeURIComponent(editingTodo.id)}?tzOffsetMinutes=${encodeURIComponent(String(tzOffset))}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: editTitle.trim(),
            note: editNote.trim(),
            priority: editPriority,
            recurrence: editRecurrence,
            dueDate: effectiveDate || null,
            dueTime: editDueTime || null,
          }),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || "Could not save task.");
      setEditingTodo(null);
      await loadTodos({ silent: true });
      triggerNotificationRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save task.");
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeleteTodo = async (todo: TodoItem) => {
    setBusyId(todo.id);
    setError("");
    try {
      const res = await fetch(`/api/personal/todos/${encodeURIComponent(todo.id)}`, {
        method: "DELETE",
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || "Could not delete task.");
      await loadTodos({ silent: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete task.");
    } finally {
      setBusyId(null);
    }
  };

  const handleClearCompleted = async () => {
    if (clearingDone || counts.completed === 0) return;
    setClearingDone(true);
    setError("");
    try {
      const res = await fetch("/api/personal/todos/completed", { method: "DELETE" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || "Could not clear completed tasks.");
      await loadTodos({ silent: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not clear completed tasks.");
    } finally {
      setClearingDone(false);
    }
  };

  return (
    <div className="flex flex-col space-y-2.5 bg-[#F9FAFB] px-3 py-2.5 dark:bg-[#09090B] sm:px-5 sm:py-3 lg:h-screen lg:overflow-hidden">
      <PersonalPageHeader
        title="To-Dos"
        tabs={
          <div className="flex flex-wrap items-center gap-1 text-xs">
            {(
              [
                { id: "open", label: "Open", count: displayedCounts.open },
                { id: "today", label: "Today", count: displayedCounts.today, tone: "amber" },
                { id: "completed", label: "Completed", count: displayedCounts.completed },
                { id: "all", label: "All", count: displayedCounts.all },
              ] as Array<{ id: TodoViewTab; label: string; count: number; tone?: "amber" }>
            ).map((tab) => {
              const active = viewTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setViewTab(tab.id)}
                  className={`inline-flex h-7.5 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 font-medium transition-colors ${
                    active
                      ? "border-indigo-200/90 bg-[#EEF2FF] text-[#4F46E5] dark:border-indigo-500/35 dark:bg-indigo-500/15 dark:text-indigo-300"
                      : "border-transparent text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-zinc-400 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-100"
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`rounded-full px-1.5 py-0.2 text-[10px] font-semibold ${
                      tab.tone === "amber" && tab.count > 0
                        ? "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300"
                        : "bg-slate-100 text-slate-600 dark:bg-zinc-800 dark:text-zinc-300"
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>
        }
        actions={
          <>
            {(viewTab === "completed" || viewTab === "all") &&
              items.some((t) => t.isCompleted && t.recurrence === "one_time") && (
                <button
                  type="button"
                  disabled={clearingDone}
                  title="Deletes completed one-time tasks (Daily tasks stay)"
                  onClick={() => void handleClearCompleted()}
                  className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-600 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 disabled:opacity-60 dark:border-zinc-800 dark:bg-[#111114] dark:text-zinc-300 dark:hover:border-rose-500/30 dark:hover:bg-rose-500/15 dark:hover:text-rose-300"
                >
                  <Trash2 size={12.5} />
                  Clear Done
                </button>
              )}
            <button
              type="button"
              onClick={() => void loadTodos({ silent: true })}
              disabled={loading || refreshing}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:border-slate-300 hover:bg-slate-50 disabled:opacity-60 dark:border-zinc-800 dark:bg-[#111114] dark:text-zinc-300 dark:hover:border-zinc-700 dark:hover:bg-zinc-900"
            >
              <RefreshCw size={13} className={loading || refreshing ? "animate-spin" : ""} />
              Refresh
            </button>
          </>
        }
      />

      {error && (
        <div
          role="alert"
          className="flex shrink-0 items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/12 dark:text-rose-300"
        >
          <span>{error}</span>
          <button type="button" onClick={() => setError("")} aria-label="Dismiss error">
            <X size={13} />
          </button>
        </div>
      )}

      {/* Main 90% Checklist Workbench */}
      <section className="flex min-h-[460px] flex-1 flex-col overflow-hidden rounded-xl border border-slate-200/85 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:border-zinc-800 dark:bg-[#111114] lg:min-h-0">
        {/* Quick Inline Add Bar */}
        <form
          onSubmit={handleQuickCreate}
          className="flex shrink-0 flex-wrap items-center gap-2 border-b border-slate-100 bg-[#FAFAFB]/70 px-4 py-2.5 dark:border-zinc-800/80 dark:bg-[#151519]"
        >
          <input
            ref={quickInputRef}
            type="text"
            value={quickTitle}
            onChange={(e) => setQuickTitle(e.target.value)}
            placeholder="Add a task and press Enter..."
            className="h-8 min-w-[200px] flex-1 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 outline-none placeholder:text-slate-400 focus:border-indigo-500 dark:border-zinc-800 dark:bg-[#111114] dark:text-zinc-100 dark:placeholder:text-zinc-500"
          />

          <div
            role="group"
            aria-label="Task schedule"
            className="inline-flex h-8 items-center rounded-lg border border-slate-200 bg-white p-0.5 dark:border-zinc-800 dark:bg-[#111114]"
          >
            <button
              type="button"
              onClick={() => handleQuickRecurrenceChange("one_time")}
              className={`h-6.5 cursor-pointer rounded-md px-2 text-[11px] font-medium transition ${
                quickRecurrence === "one_time"
                  ? "bg-slate-900 text-white dark:bg-zinc-100 dark:text-zinc-950"
                  : "text-slate-500 hover:text-slate-800 dark:text-zinc-400 dark:hover:text-zinc-200"
              }`}
            >
              One-time
            </button>
            <button
              type="button"
              onClick={() => handleQuickRecurrenceChange("daily")}
              className={`inline-flex h-6.5 cursor-pointer items-center gap-1 rounded-md px-2 text-[11px] font-medium transition ${
                quickRecurrence === "daily"
                  ? "bg-[#4F46E5] text-white dark:bg-indigo-500"
                  : "text-slate-500 hover:text-slate-800 dark:text-zinc-400 dark:hover:text-zinc-200"
              }`}
            >
              <Repeat size={10.5} />
              Daily
            </button>
          </div>

          <select
            aria-label="Task priority"
            value={quickPriority}
            onChange={(e) => setQuickPriority(e.target.value as TodoPriority)}
            className="h-8 cursor-pointer rounded-lg border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 outline-none focus:border-indigo-500 dark:border-zinc-800 dark:bg-[#111114] dark:text-zinc-200"
          >
            <option value="normal">Normal</option>
            <option value="high">High</option>
            <option value="urgent">Urgent</option>
          </select>

          <input
            type="date"
            aria-label="Task due date"
            title={quickRecurrence === "daily" ? "Starts on date" : "Due date"}
            value={quickDueDate}
            onChange={(e) => setQuickDueDate(e.target.value)}
            className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700 outline-none focus:border-indigo-500 dark:border-zinc-800 dark:bg-[#111114] dark:text-zinc-200"
          />

          <input
            type="time"
            aria-label="Task due time"
            title="Optional time"
            value={quickDueTime}
            onChange={(e) => handleQuickTimeChange(e.target.value)}
            className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700 outline-none focus:border-indigo-500 dark:border-zinc-800 dark:bg-[#111114] dark:text-zinc-200"
          />

          <button
            type="submit"
            disabled={!quickTitle.trim() || creating}
            className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg bg-slate-950 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200"
          >
            <Plus size={13} />
            {creating ? "Adding..." : "Add"}
          </button>
        </form>

        {/* Compact Priority, Schedule & Search Strip */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-2 dark:border-zinc-800/80">
          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                { id: "all", label: "All Priorities" },
                { id: "urgent", label: "Urgent" },
                { id: "high", label: "High" },
                { id: "normal", label: "Normal" },
              ] as const
            ).map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => setPriorityFilter(pill.id)}
                className={`cursor-pointer rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                  priorityFilter === pill.id
                    ? "bg-[#EEF2FF] text-[#4F46E5] dark:bg-indigo-500/20 dark:text-indigo-300"
                    : "text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                }`}
              >
                {pill.label}
              </button>
            ))}

            <span className="mx-1 h-3.5 w-px bg-slate-200 dark:bg-zinc-800" />

            {(
              [
                { id: "all", label: "All" },
                { id: "daily", label: "Daily" },
                { id: "one_time", label: "One-time" },
              ] as const
            ).map((pill) => (
              <button
                key={pill.id}
                type="button"
                onClick={() => setRecurrenceFilter(pill.id)}
                className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition ${
                  recurrenceFilter === pill.id
                    ? "bg-slate-900 text-white dark:bg-zinc-100 dark:text-zinc-950"
                    : "text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                }`}
              >
                {pill.id === "daily" && <Repeat size={10} />}
                {pill.label}
              </button>
            ))}
          </div>

          <div className="relative">
            <Search
              size={12}
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-zinc-500"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search tasks..."
              className="h-7.5 w-52 rounded-md border border-slate-200 bg-slate-50/70 pl-7 pr-2.5 text-[11px] text-slate-900 outline-none placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white dark:border-zinc-800 dark:bg-[#17171B] dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:bg-[#1B1C21]"
            />
          </div>
        </div>

        {/* Scrollable Checklist Rows */}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {loading ? (
            <div className="flex h-full min-h-[280px] items-center justify-center">
              <MeshDefendLoader label="Loading to-dos..." />
            </div>
          ) : visibleItems.length === 0 ? (
            <div className="flex h-full min-h-[280px] flex-col items-center justify-center px-6 py-10 text-center">
              <div className="grid size-10 place-items-center rounded-xl border border-slate-200/80 bg-[#FAFAFB] text-slate-400 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-500">
                <ListTodo size={18} />
              </div>
              <p className="mt-3 text-xs font-semibold text-slate-800 dark:text-zinc-200">
                {items.length === 0 ? "No tasks yet" : "Nothing matches this filter"}
              </p>
              <button
                type="button"
                onClick={() => quickInputRef.current?.focus()}
                className="mt-3 inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-zinc-800 dark:bg-[#17171B] dark:text-zinc-200 dark:hover:bg-zinc-800"
              >
                <Plus size={13} />
                Add a task
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-zinc-800/80">
              {visibleItems.map((todo) => {
                const busy = busyId === todo.id;
                const dueMeta = todo.isCompleted
                  ? null
                  : formatDueChip(todo.dueDate, todo.dueTime, todo.dueBucket);
                const completedHint = formatCompletedHint(todo);

                return (
                  <div
                    key={todo.id}
                    className="group flex items-center justify-between gap-3 px-4 py-2.5 transition-colors hover:bg-slate-50/75 dark:hover:bg-zinc-900/45"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleToggleTodo(todo)}
                        title={todo.isCompleted ? "Untick to move back to Open" : "Mark complete"}
                        aria-label={todo.isCompleted ? `Mark ${todo.title} incomplete` : `Mark ${todo.title} complete`}
                        aria-pressed={todo.isCompleted}
                        className={`grid size-5 shrink-0 cursor-pointer place-items-center rounded-md border transition disabled:opacity-50 ${
                          todo.isCompleted
                            ? "border-emerald-500 bg-emerald-500 text-white dark:border-emerald-500 dark:bg-emerald-500"
                            : "border-slate-300 bg-white text-transparent hover:border-indigo-500 dark:border-zinc-700 dark:bg-[#17171B] dark:hover:border-indigo-400"
                        }`}
                      >
                        <Check size={12} strokeWidth={2.5} />
                      </button>

                      <div className="min-w-0 flex-1">
                        <p
                          className={`truncate text-[13px] font-medium ${
                            todo.isCompleted
                              ? "text-slate-400 line-through dark:text-zinc-500"
                              : "text-slate-900 dark:text-zinc-100"
                          }`}
                        >
                          {todo.title}
                        </p>
                        {todo.note && (
                          <p className="truncate text-[11px] text-slate-500 dark:text-zinc-400">
                            {todo.note}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      {todo.recurrence === "daily" && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-indigo-200/80 bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-300">
                          <Repeat size={9.5} />
                          Daily
                        </span>
                      )}

                      {todo.priority !== "normal" && !todo.isCompleted && (
                        <span
                          className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold capitalize ${PRIORITY_BADGE_CLASS[todo.priority]}`}
                        >
                          {todo.priority}
                        </span>
                      )}

                      {dueMeta && (
                        <span
                          className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${dueMeta.className}`}
                        >
                          {dueMeta.label}
                        </span>
                      )}

                      {completedHint && (
                        <span className="rounded-md border border-slate-200/80 bg-slate-50 px-2 py-0.5 text-[10px] font-medium text-slate-500 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
                          {completedHint}
                        </span>
                      )}

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => openEditModal(todo)}
                        title="Edit task"
                        aria-label={`Edit ${todo.title}`}
                        className="grid size-7 cursor-pointer place-items-center rounded-md border border-transparent text-slate-400 opacity-80 hover:border-slate-200 hover:bg-white hover:text-slate-700 group-hover:opacity-100 disabled:opacity-40 dark:text-zinc-500 dark:hover:border-zinc-800 dark:hover:bg-zinc-900 dark:hover:text-zinc-200"
                      >
                        <Pencil size={12.5} />
                      </button>

                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleDeleteTodo(todo)}
                        title="Delete task"
                        aria-label={`Delete ${todo.title}`}
                        className="grid size-7 cursor-pointer place-items-center rounded-md border border-transparent text-slate-400 opacity-80 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 group-hover:opacity-100 disabled:opacity-40 dark:text-zinc-500 dark:hover:border-rose-500/30 dark:hover:bg-rose-500/15 dark:hover:text-rose-300"
                      >
                        <Trash2 size={12.5} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* Compact Edit Task Modal */}
      {editingTodo && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-xs dark:bg-black/70"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-todo-title"
          onClick={() => !savingEdit && setEditingTodo(null)}
        >
          <form
            onSubmit={handleSaveEdit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-3.5 rounded-xl border border-slate-200/90 bg-white p-5 shadow-xl dark:border-zinc-800 dark:bg-[#111114]"
          >
            <div className="flex items-center justify-between">
              <h2
                id="edit-todo-title"
                className="text-sm font-semibold tracking-tight text-slate-900 dark:text-zinc-100"
              >
                Edit Task
              </h2>
              <button
                type="button"
                onClick={() => !savingEdit && setEditingTodo(null)}
                aria-label="Close modal"
                className="grid size-7 cursor-pointer place-items-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
              >
                <X size={15} />
              </button>
            </div>

            <div className="space-y-2.5">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-zinc-400">
                  Task Title
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 outline-none focus:border-indigo-500 dark:border-zinc-800 dark:bg-[#17171B] dark:text-zinc-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-zinc-400">
                    Priority
                  </label>
                  <select
                    value={editPriority}
                    onChange={(e) => setEditPriority(e.target.value as TodoPriority)}
                    className="h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-900 outline-none focus:border-indigo-500 dark:border-zinc-800 dark:bg-[#17171B] dark:text-zinc-100"
                  >
                    <option value="normal">Normal</option>
                    <option value="high">High</option>
                    <option value="urgent">Urgent</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-zinc-400">
                    Repeat
                  </label>
                  <div className="grid h-9 grid-cols-2 rounded-lg border border-slate-200 bg-slate-50/70 p-0.5 dark:border-zinc-800 dark:bg-[#17171B]">
                    <button
                      type="button"
                      onClick={() => setEditRecurrence("one_time")}
                      className={`cursor-pointer rounded-md text-xs font-medium transition ${
                        editRecurrence === "one_time"
                          ? "bg-white text-slate-900 shadow-xs dark:bg-zinc-800 dark:text-zinc-100"
                          : "text-slate-500 hover:text-slate-800 dark:text-zinc-400"
                      }`}
                    >
                      One-time
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditRecurrence("daily");
                        if (!editDueDate) setEditDueDate(toLocalDateStr(new Date()));
                      }}
                      className={`inline-flex cursor-pointer items-center justify-center gap-1 rounded-md text-xs font-medium transition ${
                        editRecurrence === "daily"
                          ? "bg-[#4F46E5] text-white shadow-xs dark:bg-indigo-500"
                          : "text-slate-500 hover:text-slate-800 dark:text-zinc-400"
                      }`}
                    >
                      <Repeat size={11} />
                      Daily
                    </button>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-zinc-400">
                    {editRecurrence === "daily" ? "Starts On" : "Due Date"}
                  </label>
                  <div className="flex items-center gap-1">
                    <input
                      type="date"
                      value={editDueDate}
                      onChange={(e) => setEditDueDate(e.target.value)}
                      className="h-9 min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-900 outline-none focus:border-indigo-500 dark:border-zinc-800 dark:bg-[#17171B] dark:text-zinc-100"
                    />
                    {editDueDate && editRecurrence === "one_time" && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditDueDate("");
                          setEditDueTime("");
                        }}
                        title="Clear date"
                        className="grid size-9 shrink-0 cursor-pointer place-items-center rounded-lg border border-slate-200 text-slate-400 hover:text-slate-700 dark:border-zinc-800 dark:text-zinc-500 dark:hover:text-zinc-200"
                      >
                        <X size={13} />
                      </button>
                    )}
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-zinc-400">
                    Time (optional)
                  </label>
                  <div className="flex items-center gap-1">
                    <input
                      type="time"
                      value={editDueTime}
                      onChange={(e) => {
                        const val = e.target.value;
                        setEditDueTime(val);
                        if (val && !editDueDate) setEditDueDate(toLocalDateStr(new Date()));
                      }}
                      className="h-9 min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-900 outline-none focus:border-indigo-500 dark:border-zinc-800 dark:bg-[#17171B] dark:text-zinc-100"
                    />
                    {editDueTime && (
                      <button
                        type="button"
                        onClick={() => setEditDueTime("")}
                        title="Clear time"
                        className="grid size-9 shrink-0 cursor-pointer place-items-center rounded-lg border border-slate-200 text-slate-400 hover:text-slate-700 dark:border-zinc-800 dark:text-zinc-500 dark:hover:text-zinc-200"
                      >
                        <X size={13} />
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-zinc-400">
                  Short Note (optional)
                </label>
                <input
                  type="text"
                  value={editNote}
                  onChange={(e) => setEditNote(e.target.value)}
                  placeholder="Optional note..."
                  className="h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900 outline-none focus:border-indigo-500 dark:border-zinc-800 dark:bg-[#17171B] dark:text-zinc-100"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => !savingEdit && setEditingTodo(null)}
                className="h-8 cursor-pointer rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-600 hover:bg-slate-50 dark:border-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-900"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingEdit || !editTitle.trim()}
                className="h-8 cursor-pointer rounded-lg bg-slate-950 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-white dark:text-zinc-950 dark:hover:bg-zinc-200"
              >
                {savingEdit ? "Saving..." : "Save Changes"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
