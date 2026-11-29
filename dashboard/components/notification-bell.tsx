"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Bell, Check, CheckCheck } from "lucide-react";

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

export function NotificationBell({ compact = false }: { compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [items, setItems] = useState<TeamNotification[]>([]);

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
    <div className="relative">
      <button
        type="button"
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) void load();
        }}
        aria-label="Team notifications"
        title="Notifications"
        className={`relative grid place-items-center rounded-lg border border-slate-200 bg-white text-slate-600 transition hover:bg-slate-50 hover:text-slate-900 cursor-pointer ${
          compact ? "size-8" : "h-8 w-full flex items-center justify-between px-2.5 text-xs font-medium"
        }`}
      >
        <span className="flex items-center gap-2">
          <Bell size={14} />
          {!compact && <span>Notifications</span>}
        </span>
        {unreadCount > 0 && (
          <span
            className={`${
              compact
                ? "absolute -right-1 -top-1 min-w-4 px-1 text-[9px]"
                : "px-1.5 py-0.5 text-[10px]"
            } rounded-full bg-orange-600 font-bold text-white leading-tight`}
          >
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          className={`fixed z-50 mt-2 w-80 rounded-2xl border border-slate-200 bg-white p-3 shadow-2xl ${
            compact ? "right-3 top-12" : "bottom-14 left-4"
          }`}
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-2">
            <span className="text-xs font-bold text-slate-900">
              Team Notifications {unreadCount > 0 ? `(${unreadCount})` : ""}
            </span>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={() => void markAllRead()}
                className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-orange-600 hover:underline"
              >
                <CheckCheck size={12} /> Mark all read
              </button>
            )}
          </div>

          <div className="mt-2 max-h-72 space-y-1.5 overflow-y-auto">
            {items.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-400">
                No notifications yet.
              </div>
            ) : (
              items.slice(0, 15).map((n) => (
                <div
                  key={n.id}
                  className={`rounded-xl border p-2.5 text-xs transition ${
                    n.readAt
                      ? "border-slate-100 bg-white text-slate-600"
                      : "border-orange-200/70 bg-orange-50/40 text-slate-900"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <Link
                      href={n.linkUrl || "/"}
                      onClick={() => {
                        if (!n.readAt) void markOneRead(n.id);
                        setOpen(false);
                      }}
                      className="font-semibold hover:text-orange-700 hover:underline"
                    >
                      {n.title}
                    </Link>
                    {!n.readAt && (
                      <button
                        type="button"
                        onClick={() => void markOneRead(n.id)}
                        title="Mark read"
                        className="shrink-0 cursor-pointer text-slate-400 hover:text-emerald-600"
                      >
                        <Check size={12} />
                      </button>
                    )}
                  </div>
                  {n.body && <p className="mt-0.5 line-clamp-2 text-[11px] text-slate-500">{n.body}</p>}
                  <div className="mt-1 text-[10px] text-slate-400">
                    {new Date(n.createdAt).toLocaleString()}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
