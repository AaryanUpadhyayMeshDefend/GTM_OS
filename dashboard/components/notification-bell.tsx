"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell, Check, CheckCheck, Settings2, Trash2, X } from "lucide-react";

type NotificationPrefs = {
  morningDigestEnabled: boolean;
  digestEmail: boolean;
  mentionRealtime: boolean;
  followUpReminders: boolean;
};

type TeamNotification = {
  id: string;
  actorName: string;
  kind: string;
  title: string;
  body: string;
  linkUrl: string;
  readAt: string | null;
  createdAt: string;
};

type NotificationBellProps = {
  compact?: boolean;
  placement?: "sidebar" | "header";
};

const REFRESH_EVENT_NAME = "meshdefend:notifications-refresh";
const TOAST_STORAGE_KEY = "meshdefend_toasted_notifs_v1";
const TOAST_DURATION_MS = 4000;

export function triggerNotificationRefresh() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(REFRESH_EVENT_NAME));
}

function readSeenToastIds(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.sessionStorage.getItem(TOAST_STORAGE_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.filter((v) => typeof v === "string")) : new Set();
  } catch {
    return new Set();
  }
}

function writeSeenToastIds(ids: Set<string>) {
  if (typeof window === "undefined") return;
  try {
    const capped = [...ids].slice(-120);
    window.sessionStorage.setItem(TOAST_STORAGE_KEY, JSON.stringify(capped));
  } catch {
    // Non-fatal storage limit
  }
}

function getKindMeta(kind: string): { label: string; dotClass: string } {
  if (kind === "todo_due") {
    return { label: "To-Do Due", dotClass: "bg-violet-500 dark:bg-violet-400" };
  }
  if (kind === "followup_due") {
    return { label: "Follow-Up Due", dotClass: "bg-indigo-500 dark:bg-indigo-400" };
  }
  if (kind === "claim_expiring") {
    return { label: "Claim Ending", dotClass: "bg-amber-500 dark:bg-amber-400" };
  }
  if (kind === "rfp_closing") {
    return { label: "RFP Closing", dotClass: "bg-rose-500 dark:bg-rose-400" };
  }
  if (kind === "morning_digest") {
    return { label: "Daily Brief", dotClass: "bg-emerald-500 dark:bg-emerald-400" };
  }
  return { label: "Notification", dotClass: "bg-[#4F46E5] dark:bg-indigo-400" };
}

function formatNotificationTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function NotificationBell({
  compact = false,
  placement = "sidebar",
}: NotificationBellProps) {
  const pathname = usePathname();
  const showFloatingToasts = placement === "sidebar";

  const [open, setOpen] = useState(false);
  const [showPrefs, setShowPrefs] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [items, setItems] = useState<TeamNotification[]>([]);
  const [toasts, setToasts] = useState<TeamNotification[]>([]);
  const [prefs, setPrefs] = useState<NotificationPrefs>({
    morningDigestEnabled: true,
    digestEmail: false,
    mentionRealtime: true,
    followUpReminders: true,
  });
  const [prefsLoaded, setPrefsLoaded] = useState(false);
  const [savingPrefs, setSavingPrefs] = useState(false);
  const [prefsError, setPrefsError] = useState("");
  const [panelStyle, setPanelStyle] = useState<CSSProperties>({});

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const toastTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const dismissFloatingToast = useCallback((id: string) => {
    const timer = toastTimersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      toastTimersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const enqueueToasts = useCallback(
    (incoming: TeamNotification[]) => {
      if (!showFloatingToasts || incoming.length === 0) return;
      const seen = readSeenToastIds();
      const freshUnread = incoming.filter((n) => !n.readAt && !seen.has(n.id));
      if (freshUnread.length === 0) return;

      for (const n of freshUnread) {
        seen.add(n.id);
      }
      writeSeenToastIds(seen);

      const toShow = freshUnread.slice(0, 3);
      setToasts((prev) => {
        const existingIds = new Set(prev.map((t) => t.id));
        const merged = [...toShow.filter((n) => !existingIds.has(n.id)), ...prev];
        return merged.slice(0, 3);
      });

      for (const n of toShow) {
        if (toastTimersRef.current.has(n.id)) continue;
        const timer = setTimeout(() => {
          dismissFloatingToast(n.id);
        }, TOAST_DURATION_MS);
        toastTimersRef.current.set(n.id, timer);
      }
    },
    [dismissFloatingToast, showFloatingToasts],
  );

  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  const load = useCallback(
    async (opts?: { forceSweep?: boolean }) => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      try {
        const url = opts?.forceSweep
          ? "/api/team/notifications?sweep=1"
          : "/api/team/notifications";
        const res = await fetch(url, { cache: "no-store" });
        if (res.ok) {
          const json = await res.json();
          const list = (json.notifications ?? []) as TeamNotification[];
          setUnreadCount(Number(json.unreadCount ?? 0));
          setItems(list);
          enqueueToasts(list);
        }
      } catch {}
    },
    [enqueueToasts],
  );

  const loadPrefs = useCallback(async () => {
    try {
      const res = await fetch("/api/team/preferences", { cache: "no-store" });
      if (res.ok) {
        const json = await res.json();
        if (json?.prefs) setPrefs(json.prefs);
      }
    } catch {
      // Keep default prefs
    } finally {
      setPrefsLoaded(true);
    }
  }, []);

  async function togglePref(key: keyof NotificationPrefs) {
    const previous = prefs;
    const next = { ...prefs, [key]: !prefs[key] };
    setPrefs(next);
    setPrefsError("");
    setSavingPrefs(true);
    try {
      const res = await fetch("/api/team/preferences", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(next),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.error || "Could not save alert settings.");
      }
    } catch (err) {
      setPrefs(previous);
      setPrefsError(err instanceof Error ? err.message : "Could not save alert settings.");
    } finally {
      setSavingPrefs(false);
    }
  }

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 45_000);
    const onExternalRefresh = () => void load({ forceSweep: true });
    window.addEventListener(REFRESH_EVENT_NAME, onExternalRefresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener(REFRESH_EVENT_NAME, onExternalRefresh);
    };
  }, [load]);

  useEffect(() => {
    if (showPrefs && !prefsLoaded) {
      void loadPrefs();
    }
  }, [showPrefs, prefsLoaded, loadPrefs]);

  useEffect(() => {
    setOpen(false);
    setShowPrefs(false);
  }, [pathname]);

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const panelWidth = Math.min(340, vw - 24);

    if (placement === "header") {
      setPanelStyle({
        position: "fixed",
        top: Math.min(rect.bottom + 8, Math.max(12, vh - 180)),
        right: Math.max(12, vw - rect.right),
        width: panelWidth,
        maxHeight: Math.min(420, vh - rect.bottom - 20),
      });
      return;
    }

    if (vw >= 1024) {
      const asideRect = trigger.closest("aside")?.getBoundingClientRect();
      const leftAnchor = (asideRect?.right ?? rect.right) + 10;
      setPanelStyle({
        position: "fixed",
        left: Math.min(leftAnchor, vw - panelWidth - 12),
        bottom: Math.max(12, vh - rect.bottom),
        width: panelWidth,
        maxHeight: Math.min(440, vh - 24),
      });
      return;
    }

    setPanelStyle({
      position: "fixed",
      left: 12,
      bottom: Math.max(12, vh - rect.top + 8),
      width: panelWidth,
      maxHeight: Math.min(380, Math.max(200, rect.top - 20)),
    });
  }, [placement]);

  useEffect(() => {
    if (!open) return;
    updatePosition();

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (panelRef.current?.contains(target)) return;
      setOpen(false);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };

    const onViewportChange = () => updatePosition();

    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onViewportChange);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onViewportChange);
    };
  }, [open, updatePosition]);

  async function markOneRead(id: string) {
    try {
      await fetch("/api/team/notifications/read", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      setItems((prev) =>
        prev.map((n) => (n.id === id ? { ...n, readAt: n.readAt ?? new Date().toISOString() } : n)),
      );
      setUnreadCount((c) => Math.max(0, c - 1));
    } catch {}
  }

  async function markAllRead() {
    try {
      await fetch("/api/team/notifications/read", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ all: true }),
      });
      const now = new Date().toISOString();
      setItems((prev) => prev.map((n) => ({ ...n, readAt: n.readAt ?? now })));
      setUnreadCount(0);
    } catch {}
  }

  async function clearOneNotification(id: string, wasUnread: boolean) {
    setItems((prev) => prev.filter((n) => n.id !== id));
    if (wasUnread) setUnreadCount((c) => Math.max(0, c - 1));
    dismissFloatingToast(id);
    try {
      const res = await fetch("/api/team/notifications/clear", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      if (!res.ok) void load();
    } catch {
      void load();
    }
  }

  async function clearAllNotifications() {
    setItems([]);
    setUnreadCount(0);
    setToasts([]);
    try {
      const res = await fetch("/api/team/notifications/clear", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ all: true }),
      });
      if (!res.ok) void load();
    } catch {
      void load();
    }
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) void load();
        }}
        aria-label="Team notifications"
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Notifications"
        className={`relative cursor-pointer rounded-lg border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40 focus-visible:ring-offset-1 ${
          open
            ? "border-indigo-200 bg-[#EEF2FF] text-[#4F46E5] dark:border-indigo-500/35 dark:bg-indigo-500/15 dark:text-indigo-300"
            : "border-slate-200/90 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:border-zinc-700 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
        } ${
          compact
            ? "grid size-8 place-items-center"
            : "flex h-8.5 w-full items-center justify-between px-2.5 text-xs font-medium"
        }`}
      >
        <span className="flex items-center gap-2">
          <Bell size={14} className={open ? "text-[#4F46E5] dark:text-indigo-300" : "text-slate-400 dark:text-zinc-400"} />
          {!compact && <span>Notifications</span>}
        </span>
        {unreadCount > 0 && (
          <span
            className={`${
              compact
                ? "absolute -right-1 -top-1 min-w-4 px-1 text-[9px]"
                : "px-1.5 py-0.5 text-[10px]"
            } rounded-full bg-[#4F46E5] font-semibold leading-tight text-white tabular-nums dark:bg-indigo-500`}
          >
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>

      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={panelRef}
            role="dialog"
            aria-label="Team notifications"
            style={panelStyle}
            className="z-50 flex flex-col overflow-hidden rounded-xl border border-slate-200/90 bg-white shadow-xl dark:border-zinc-800 dark:bg-[#111114] dark:shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-100 bg-[#FAFAFB] px-3.5 py-2.5 dark:border-zinc-800 dark:bg-[#17171B]">
              <div className="flex items-center gap-2">
                {showPrefs ? (
                  <Settings2 size={13} className="text-[#4F46E5] dark:text-indigo-300" />
                ) : (
                  <Bell size={13} className="text-slate-600 dark:text-zinc-400" />
                )}
                <span className="text-xs font-semibold text-slate-900 dark:text-zinc-100">
                  {showPrefs ? "Alert Settings" : "Notifications"}
                </span>
                {!showPrefs && unreadCount > 0 && (
                  <span className="rounded-full bg-[#EEF2FF] px-1.5 py-0.5 text-[10px] font-semibold text-[#4F46E5] tabular-nums dark:bg-indigo-500/15 dark:text-indigo-300">
                    {unreadCount} unread
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1">
                {!showPrefs && unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={() => void markAllRead()}
                    className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-[#4F46E5] hover:bg-[#EEF2FF] hover:text-indigo-700 dark:text-indigo-300 dark:hover:bg-indigo-500/20"
                  >
                    <CheckCheck size={12} />
                    Mark all
                  </button>
                )}
                {!showPrefs && items.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void clearAllNotifications()}
                    aria-label="Clear all notifications"
                    title="Clear all notifications"
                    className="grid size-6 cursor-pointer place-items-center rounded-md text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600 dark:text-zinc-400 dark:hover:bg-rose-500/15 dark:hover:text-rose-400"
                  >
                    <Trash2 size={13} />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowPrefs((prev) => !prev)}
                  aria-label={showPrefs ? "Back to notifications" : "Notification settings"}
                  title={showPrefs ? "Back to notifications" : "Alert settings"}
                  aria-pressed={showPrefs}
                  className={`grid size-6 cursor-pointer place-items-center rounded-md transition-colors ${
                    showPrefs
                      ? "bg-[#EEF2FF] text-[#4F46E5] dark:bg-indigo-500/20 dark:text-indigo-300"
                      : "text-slate-400 hover:bg-slate-200/70 hover:text-slate-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                  }`}
                >
                  <Settings2 size={13} />
                </button>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="Close notifications"
                  title="Close"
                  className="grid size-6 cursor-pointer place-items-center rounded-md text-slate-400 transition-colors hover:bg-slate-200/70 hover:text-slate-900 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                >
                  <X size={13} />
                </button>
              </div>
            </div>

            {showPrefs ? (
              <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3.5 text-xs">
                <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                  Choose which alerts and daily digests you receive.
                </p>
                {prefsError && (
                  <p
                    role="alert"
                    className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-700 dark:border-rose-500/25 dark:bg-rose-500/12 dark:text-rose-300"
                  >
                    {prefsError}
                  </p>
                )}
                {[
                  { key: "morningDigestEnabled" as const, label: "Daily 09:30 IST Morning Digest" },
                  { key: "digestEmail" as const, label: "Send Email Copy of Morning Digest" },
                  { key: "followUpReminders" as const, label: "Due To-Do, Claim & Follow-Up Alerts" },
                  { key: "mentionRealtime" as const, label: "Real-Time @mention & Assignment Alerts" },
                ].map((item) => (
                  <label
                    key={item.key}
                    className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-slate-200/80 px-3 py-2 hover:bg-slate-50 dark:border-zinc-800 dark:hover:bg-zinc-900/70"
                  >
                    <span className="font-medium text-slate-800 dark:text-zinc-200">{item.label}</span>
                    <input
                      type="checkbox"
                      disabled={savingPrefs}
                      checked={prefs[item.key]}
                      onChange={() => void togglePref(item.key)}
                      className="size-4 accent-[#4F46E5]"
                    />
                  </label>
                ))}
              </div>
            ) : (
              <div className="min-h-0 flex-1 divide-y divide-slate-100 overflow-y-auto dark:divide-zinc-800/80">
              {items.length === 0 ? (
                <div className="px-4 py-8 text-center">
                  <p className="text-xs font-medium text-slate-600 dark:text-zinc-300">You&apos;re all caught up</p>
                  <p className="mt-0.5 text-[11px] text-slate-400 dark:text-zinc-500">
                    Due tasks, claims, mentions, and alerts appear here.
                  </p>
                </div>
              ) : (
                items.slice(0, 15).map((n) => (
                  <div
                    key={n.id}
                    className={`group px-3.5 py-2.5 text-xs transition-colors ${
                      n.readAt
                        ? "bg-white hover:bg-slate-50/70 dark:bg-[#111114] dark:hover:bg-zinc-900/70"
                        : "bg-[#EEF2FF]/45 hover:bg-[#EEF2FF]/75 dark:bg-indigo-500/10 dark:hover:bg-indigo-500/15"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-start gap-2">
                        {!n.readAt && (
                          <span
                            aria-hidden="true"
                            className="mt-1.5 size-1.5 shrink-0 rounded-full bg-[#4F46E5] dark:bg-indigo-400"
                          />
                        )}
                        <Link
                          href={n.linkUrl || "/activity"}
                          onClick={() => {
                            if (!n.readAt) void markOneRead(n.id);
                            setOpen(false);
                          }}
                          className="font-medium leading-snug text-slate-900 hover:text-[#4F46E5] hover:underline dark:text-zinc-100 dark:hover:text-indigo-300"
                        >
                          {n.title}
                        </Link>
                      </div>
                      <div className="flex shrink-0 items-center gap-0.5">
                        {!n.readAt && (
                          <button
                            type="button"
                            onClick={() => void markOneRead(n.id)}
                            title="Mark as read"
                            aria-label="Mark as read"
                            className="grid size-5 cursor-pointer place-items-center rounded text-slate-400 hover:bg-emerald-50 hover:text-emerald-600 dark:text-zinc-400 dark:hover:bg-emerald-500/15 dark:hover:text-emerald-300"
                          >
                            <Check size={12} />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void clearOneNotification(n.id, !n.readAt)}
                          title="Clear notification"
                          aria-label="Clear notification"
                          className="grid size-5 cursor-pointer place-items-center rounded text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:text-zinc-400 dark:hover:bg-rose-500/15 dark:hover:text-rose-400"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                    {n.body && (
                      <p className="mt-0.5 line-clamp-2 pl-3.5 text-[11px] leading-relaxed text-slate-500 dark:text-zinc-400">
                        {n.body}
                      </p>
                    )}
                    <div className={`mt-1 text-[10px] text-slate-400 dark:text-zinc-500 ${n.readAt ? "" : "pl-3.5"}`}>
                      {formatNotificationTime(n.createdAt)}
                    </div>
                  </div>
                ))
              )}
              </div>
            )}

            <div className="border-t border-slate-100 bg-[#FAFAFB] px-3.5 py-2 text-right dark:border-zinc-800 dark:bg-[#17171B]">
              <Link
                href="/activity"
                onClick={() => setOpen(false)}
                className="text-[11px] font-medium text-slate-600 hover:text-[#4F46E5] hover:underline dark:text-zinc-400 dark:hover:text-indigo-300"
              >
                View all team activity →
              </Link>
            </div>
          </div>,
          document.body,
        )}

      {/* Bottom-Right Floating 4s Notification Toast Cards */}
      {showFloatingToasts &&
        toasts.length > 0 &&
        typeof document !== "undefined" &&
        createPortal(
          <aside
            aria-live="polite"
            aria-label="Live alerts"
            className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-[328px] max-w-[calc(100vw-1.5rem)] flex-col gap-2"
          >
            {toasts.map((toast) => {
              const meta = getKindMeta(toast.kind);
              return (
                <div
                  key={toast.id}
                  role="status"
                  className="pointer-events-auto rounded-xl border border-slate-200/90 bg-white/95 p-3 shadow-xl backdrop-blur-sm transition-all duration-200 dark:border-zinc-800 dark:bg-[#111114]/95 dark:shadow-2xl"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-zinc-400">
                        <span className={`size-1.5 rounded-full ${meta.dotClass}`} />
                        <span>{meta.label}</span>
                      </div>
                      <Link
                        href={toast.linkUrl || "/activity"}
                        onClick={() => {
                          if (!toast.readAt) void markOneRead(toast.id);
                          dismissFloatingToast(toast.id);
                        }}
                        className="mt-1 block truncate text-xs font-semibold text-slate-900 hover:text-[#4F46E5] hover:underline dark:text-zinc-100 dark:hover:text-indigo-300"
                      >
                        {toast.title}
                      </Link>
                      {toast.body && (
                        <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-slate-500 dark:text-zinc-400">
                          {toast.body}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => dismissFloatingToast(toast.id)}
                      aria-label="Dismiss alert card"
                      className="grid size-5 shrink-0 cursor-pointer place-items-center rounded text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
                    >
                      <X size={12} />
                    </button>
                  </div>
                </div>
              );
            })}
          </aside>,
          document.body,
        )}
    </>
  );
}
