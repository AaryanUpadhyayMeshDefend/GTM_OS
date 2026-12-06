"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Lock, LoaderCircle, ShieldAlert, Unlock } from "lucide-react";
import { triggerNotificationRefresh } from "@/components/notification-bell";

export type OutreachLock = {
  id: string;
  normalizedCompany: string;
  companyDisplay: string;
  claimedByOid: string;
  claimedByName: string;
  status: "claimed" | "contacted" | "replied" | "won" | "closed";
  cooldownUntil: string;
  activeCooldown: boolean;
  isMine: boolean;
  sourceEntityType?: string | null;
  sourceEntityId?: string | null;
};

const CORPORATE_SUFFIX_REGEX =
  /\b(incorporated|inc|limited|ltd|llc|llp|corp|corporation|plc|gmbh|ag|sa|sarl|bv|nv|pty|pvt|co|company|group|holdings|technologies|technology|solutions|systems|services|labs|security|cybersecurity|software)\b/gi;

export function normalizeCompanyKeyClient(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/https?:\/\/(?:www\.)?/g, "")
    .replace(/\.[a-z]{2,10}(?:\/.*)?$/g, "")
    .replace(CORPORATE_SUFFIX_REGEX, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function claimCompanyRequest(params: {
  company: string;
  status: OutreachLock["status"];
  sourceEntityType: string;
  sourceEntityId: string;
  forceOverride?: boolean;
}): Promise<{ lock: OutreachLock | null; error?: string }> {
  const res = await fetch("/api/team/outreach-locks", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      company: params.company,
      status: params.status,
      cooldownDays: 14,
      sourceEntityType: params.sourceEntityType,
      sourceEntityId: params.sourceEntityId,
      forceOverride: params.forceOverride ?? false,
    }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      lock: json?.existingLock ?? null,
      error: json?.error || "Outreach claim blocked by active cooldown.",
    };
  }
  triggerNotificationRefresh();
  return { lock: json.lock ?? null };
}

async function releaseClaimRequest(company: string): Promise<{ ok: boolean; error?: string }> {
  const res = await fetch(`/api/team/outreach-locks?company=${encodeURIComponent(company)}`, {
    method: "DELETE",
  });
  if (res.ok) return { ok: true };
  const json = await res.json().catch(() => ({}));
  return { ok: false, error: json?.error || "Could not release claim." };
}

export type OutreachLocksController = {
  lockFor: (company: string) => OutreachLock | null;
  upsertLock: (lock: OutreachLock) => void;
  removeLock: (company: string) => void;
  refresh: () => Promise<void>;
};

/**
 * Fetches team-wide active outreach claims once per page so tables and feed cards
 * render claim status without per-row network requests.
 */
export function useOutreachLocksMap(): OutreachLocksController {
  const [locksByKey, setLocksByKey] = useState<Record<string, OutreachLock>>({});

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/team/outreach-locks", { cache: "no-store" });
      if (!res.ok) return;
      const json = await res.json().catch(() => ({}));
      const next: Record<string, OutreachLock> = {};
      for (const lock of (json.locks ?? []) as OutreachLock[]) {
        if (lock?.normalizedCompany) next[lock.normalizedCompany] = lock;
      }
      setLocksByKey(next);
    } catch {
      // Non-fatal
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const lockFor = useCallback(
    (company: string) => {
      const key = normalizeCompanyKeyClient(company);
      if (!key) return null;
      return locksByKey[key] ?? null;
    },
    [locksByKey],
  );

  const upsertLock = useCallback((lock: OutreachLock) => {
    if (!lock?.normalizedCompany) return;
    setLocksByKey((prev) => ({ ...prev, [lock.normalizedCompany]: lock }));
  }, []);

  const removeLock = useCallback((company: string) => {
    const key = normalizeCompanyKeyClient(company);
    if (!key) return;
    setLocksByKey((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }, []);

  return { lockFor, upsertLock, removeLock, refresh };
}

export function CompactOutreachClaimButton({
  company,
  sourceEntityType,
  sourceEntityId,
  locksMap,
  onError,
}: {
  company: string;
  sourceEntityType: string;
  sourceEntityId: string;
  locksMap: OutreachLocksController;
  onError?: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState("");
  const cleanCompany = company.trim();
  if (!cleanCompany) return null;

  const lock = locksMap.lockFor(cleanCompany);

  async function handleStage(status: OutreachLock["status"]) {
    setBusy(true);
    setLocalError("");
    try {
      const result = await claimCompanyRequest({
        company: cleanCompany,
        status,
        sourceEntityType,
        sourceEntityId,
      });
      if (result.error) {
        setLocalError(result.error);
        onError?.(result.error);
        if (result.lock) void locksMap.refresh();
        return;
      }
      if (result.lock) locksMap.upsertLock(result.lock);
    } catch {
      const msg = "Could not update outreach claim.";
      setLocalError(msg);
      onError?.(msg);
    } finally {
      setBusy(false);
    }
  }

  async function handleRelease() {
    setBusy(true);
    setLocalError("");
    try {
      const result = await releaseClaimRequest(cleanCompany);
      if (!result.ok) {
        const msg = result.error || "Could not release claim.";
        setLocalError(msg);
        onError?.(msg);
        return;
      }
      locksMap.removeLock(cleanCompany);
    } finally {
      setBusy(false);
    }
  }

  if (lock?.activeCooldown) {
    if (lock.isMine) {
      return (
        <div
          className="inline-flex max-w-full items-center gap-1"
          onClick={(e) => e.stopPropagation()}
          title={localError || `Claimed by you (${lock.status}) until ${new Date(lock.cooldownUntil).toLocaleDateString()}`}
        >
          <select
            aria-label={`Outreach stage for ${cleanCompany}`}
            value={lock.status}
            disabled={busy}
            onChange={(e) => void handleStage(e.target.value as OutreachLock["status"])}
            className="h-7 max-w-[88px] cursor-pointer rounded-md border border-emerald-200/90 bg-emerald-50 px-1 text-[11px] font-medium text-emerald-800 outline-none focus:border-emerald-400 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300"
          >
            <option value="claimed">Claimed</option>
            <option value="contacted">Contacted</option>
            <option value="replied">Replied</option>
            <option value="won">Won</option>
            <option value="closed">Closed</option>
          </select>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleRelease()}
            title="Release outreach claim"
            aria-label={`Release claim on ${cleanCompany}`}
            className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-md border border-slate-200 bg-white text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50 dark:border-zinc-800 dark:bg-[#111114] dark:text-zinc-500 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
          >
            {busy ? <LoaderCircle size={11} className="animate-spin" /> : <Unlock size={11} />}
          </button>
        </div>
      );
    }

    const firstName = lock.claimedByName.split(/\s+/)[0] || lock.claimedByName;
    return (
      <span
        onClick={(e) => e.stopPropagation()}
        title={`Claimed by ${lock.claimedByName} (${lock.status}) until ${new Date(lock.cooldownUntil).toLocaleDateString()}`}
        className="inline-flex h-7 items-center gap-1 rounded-md border border-amber-200/80 bg-amber-50 px-2 text-[11px] font-medium text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-200"
      >
        <ShieldAlert size={11} className="shrink-0" />
        <span className="max-w-[82px] truncate">{firstName}</span>
      </span>
    );
  }

  return (
    <button
      type="button"
      disabled={busy}
      onClick={(e) => {
        e.stopPropagation();
        void handleStage("claimed");
      }}
      title={localError || `Claim 14d outreach on ${cleanCompany}`}
      className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 transition hover:border-indigo-300 hover:bg-[#EEF2FF] hover:text-[#4F46E5] disabled:opacity-50 dark:border-zinc-800 dark:bg-[#111114] dark:text-zinc-300 dark:hover:border-indigo-500/40 dark:hover:bg-indigo-500/15 dark:hover:text-indigo-300"
    >
      {busy ? <LoaderCircle size={11} className="animate-spin" /> : <Lock size={11} />}
      <span>Claim</span>
    </button>
  );
}

export function OutreachLockBadge({
  company,
  sourceEntityType,
  sourceEntityId,
  onChanged,
}: {
  company: string;
  sourceEntityType: string;
  sourceEntityId: string;
  onChanged?: (lock: OutreachLock | null) => void;
}) {
  const [lock, setLock] = useState<OutreachLock | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errMsg, setErrMsg] = useState("");

  const cleanCompany = company.trim();

  const loadLock = useCallback(async () => {
    if (!cleanCompany) return;
    setLoading(true);
    setErrMsg("");
    try {
      const res = await fetch(`/api/team/outreach-locks?company=${encodeURIComponent(cleanCompany)}`, {
        cache: "no-store",
      });
      if (res.ok) {
        const json = await res.json();
        setLock(json.lock ?? null);
      }
    } catch {
      // Ignore silent load errors
    } finally {
      setLoading(false);
    }
  }, [cleanCompany]);

  useEffect(() => {
    void loadLock();
  }, [loadLock]);

  if (!cleanCompany) return null;

  async function updateClaim(
    status: OutreachLock["status"],
    forceOverride = false,
  ) {
    setBusy(true);
    setErrMsg("");
    try {
      const result = await claimCompanyRequest({
        company: cleanCompany,
        status,
        sourceEntityType,
        sourceEntityId,
        forceOverride,
      });
      if (result.error) {
        setErrMsg(result.error);
        return;
      }
      setLock(result.lock);
      onChanged?.(result.lock);
    } catch {
      setErrMsg("Could not update outreach claim.");
    } finally {
      setBusy(false);
    }
  }

  async function releaseLock() {
    setBusy(true);
    setErrMsg("");
    try {
      const result = await releaseClaimRequest(cleanCompany);
      if (result.ok) {
        setLock(null);
        onChanged?.(null);
      } else {
        setErrMsg(result.error || "Could not release claim.");
      }
    } finally {
      setBusy(false);
    }
  }

  if (loading && !lock) {
    return (
      <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] px-2.5 py-1 text-[11px] text-slate-500 dark:text-zinc-400">
        <LoaderCircle size={12} className="animate-spin" />
        Checking 14d outreach lock…
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-[#17171B] p-2.5 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs">
          {lock?.activeCooldown ? (
            lock.isMine ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 dark:bg-emerald-500/18 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800 dark:text-emerald-300">
                <CheckCircle2 size={12} />
                Claimed by You ({lock.status})
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 dark:bg-amber-500/18 px-2.5 py-0.5 text-[11px] font-semibold text-amber-900 dark:text-amber-200">
                <ShieldAlert size={12} />
                Cooldown: {lock.claimedByName} ({lock.status}) until{" "}
                {new Date(lock.cooldownUntil).toLocaleDateString()}
              </span>
            )
          ) : (
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 dark:text-zinc-400">
              <Lock size={12} className="text-slate-400 dark:text-zinc-500" />
              No active 14-day outreach claim on <strong className="text-slate-900 dark:text-zinc-100">{cleanCompany}</strong>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(!lock || !lock.activeCooldown) && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void updateClaim("claimed")}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-slate-950 dark:bg-white px-2.5 py-1 text-[11px] font-semibold text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200 disabled:opacity-60"
            >
              {busy && <LoaderCircle size={11} className="animate-spin" />}
              Claim 14d Outreach
            </button>
          )}

          {lock?.activeCooldown && lock.isMine && (
            <>
              <select
                aria-label="Update outreach stage"
                value={lock.status}
                disabled={busy}
                onChange={(e) =>
                  void updateClaim(e.target.value as OutreachLock["status"])
                }
                className="h-7 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 text-[11px] font-medium text-slate-800 dark:text-zinc-200"
              >
                <option value="claimed">Claimed</option>
                <option value="contacted">Contacted</option>
                <option value="replied">Replied</option>
                <option value="won">Won</option>
                <option value="closed">Closed</option>
              </select>
              <button
                type="button"
                disabled={busy}
                onClick={() => void releaseLock()}
                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 text-[11px] font-medium text-slate-600 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800"
              >
                <Unlock size={11} />
                Release
              </button>
            </>
          )}
        </div>
      </div>

      {errMsg && (
        <p className="rounded-lg bg-rose-50 dark:bg-rose-500/12 px-2.5 py-1.5 text-[11px] font-medium text-rose-700 dark:text-rose-300">
          {errMsg}
        </p>
      )}
    </div>
  );
}
