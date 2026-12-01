"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell, Check, CheckCheck, X } from "lucide-react";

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
  const [open, setOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [items, setItems] = useState<TeamNotification[]>([]);
  const [panelStyle, setPanelStyle] = useState<CSSProperties>({});

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  const load = useCallback(async () => {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    try {
      const res = await fetch("/api/team/notifications", { cache: "no-store" });
      if (res.ok) {
        const json = await res.json();
        setUnreadCount(Number(json.unreadCount ?? 0));
        setItems(json.notifications ?? []);
      }
    } catch {}
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 45_000);
    return () => clearInterval(timer);
  }, [load]);

  useEffect(() => {
    setOpen(false);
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
        className={`relative cursor-pointer rounded-lg border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-1 ${
          open
            ? "border-orange-300 bg-orange-50/70 text-slate-900"
            : "border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900"
        } ${
          compact
            ? "grid size-8 place-items-center"
            : "flex h-8.5 w-full items-center justify-between px-2.5 text-xs font-medium"
        }`}
      >
        <span className="flex items-center gap-2">
          <Bell size={14} className={open ? "text-orange-600" : "text-slate-500"} />
          {!compact && <span>Notifications</span>}
        </span>
        {unreadCount > 0 && (
          <span
            className={`${
              compact
                ? "absolute -right-1 -top-1 min-w-4 px-1 text-[9px]"
                : "px-1.5 py-0.5 text-[10px]"
            } rounded-full bg-orange-600 font-semibold leading-tight text-white tabular-nums`}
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
            className="z-50 flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/90 px-3.5 py-2.5">
              <div className="flex items-center gap-2">
                <Bell size={13} className="text-slate-600" />
                <span className="text-xs font-semibold text-slate-900">Notifications</span>
                {unreadCount > 0 && (
                  <span className="rounded-full bg-orange-100 px-1.5 py-0.5 text-[10px] font-semibold text-orange-700 tabular-nums">
                    {unreadCount} unread
                  </span>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={() => void markAllRead()}
                    className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-orange-600 hover:bg-orange-50 hover:text-orange-700"
                  >
                    <CheckCheck size={12} />
                    Mark all
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="Close notifications"
                  title="Close"
                  className="grid size-6 cursor-pointer place-items-center rounded-md text-slate-400 transition-colors hover:bg-slate-200/70 hover:text-slate-900"
                >
                  <X size={13} />
                </button>
              </div>
            </div>

            <div className="min-h-0 flex-1 divide-y divide-slate-100 overflow-y-auto">
              {items.length === 0 ? (
                <div className="px-4 py-8 text-center">
                  <p className="text-xs font-medium text-slate-600">You&apos;re all caught up</p>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    New mentions, outreach claims, and team updates appear here.
                  </p>
                </div>
              ) : (
                items.slice(0, 15).map((n) => (
                  <div
                    key={n.id}
                    className={`px-3.5 py-2.5 text-xs transition-colors ${
                      n.readAt ? "bg-white hover:bg-slate-50/70" : "bg-orange-50/40 hover:bg-orange-50/70"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-start gap-2">
                        {!n.readAt && (
                          <span
                            aria-hidden="true"
                            className="mt-1.5 size-1.5 shrink-0 rounded-full bg-orange-600"
                          />
                        )}
                        <Link
                          href={n.linkUrl || "/activity"}
                          onClick={() => {
                            if (!n.readAt) void markOneRead(n.id);
                            setOpen(false);
                          }}
                          className="font-medium leading-snug text-slate-900 hover:text-orange-700 hover:underline"
                        >
                          {n.title}
                        </Link>
                      </div>
                      {!n.readAt && (
                        <button
                          type="button"
                          onClick={() => void markOneRead(n.id)}
                          title="Mark as read"
                          aria-label="Mark as read"
                          className="grid size-5 shrink-0 cursor-pointer place-items-center rounded text-slate-400 hover:bg-emerald-50 hover:text-emerald-600"
                        >
                          <Check size={12} />
                        </button>
                      )}
                    </div>
                    {n.body && (
                      <p className="mt-0.5 line-clamp-2 pl-3.5 text-[11px] leading-relaxed text-slate-500">
                        {n.body}
                      </p>
                    )}
                    <div className={`mt-1 text-[10px] text-slate-400 ${n.readAt ? "" : "pl-3.5"}`}>
                      {formatNotificationTime(n.createdAt)}
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="border-t border-slate-100 bg-slate-50/70 px-3.5 py-2 text-right">
              <Link
                href="/activity"
                onClick={() => setOpen(false)}
                className="text-[11px] font-medium text-slate-600 hover:text-orange-600 hover:underline"
              >
                View all team activity →
              </Link>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
