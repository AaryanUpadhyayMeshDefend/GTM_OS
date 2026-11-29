"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Lock, LoaderCircle, ShieldAlert, Unlock } from "lucide-react";

type OutreachLock = {
  id: string;
  normalizedCompany: string;
  companyDisplay: string;
  claimedByOid: string;
  claimedByName: string;
  status: "claimed" | "contacted" | "replied" | "won" | "closed";
  cooldownUntil: string;
  activeCooldown: boolean;
  isMine: boolean;
};

export function OutreachLockBadge({
  company,
  sourceEntityType,
  sourceEntityId,
}: {
  company: string;
  sourceEntityType: string;
  sourceEntityId: string;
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
    status: "claimed" | "contacted" | "replied" | "won" | "closed",
    forceOverride = false,
  ) {
    setBusy(true);
    setErrMsg("");
    try {
      const res = await fetch("/api/team/outreach-locks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          company: cleanCompany,
          status,
          cooldownDays: 14,
          sourceEntityType,
          sourceEntityId,
          forceOverride,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErrMsg(json?.error || "Outreach claim blocked by active cooldown.");
        return;
      }
      setLock(json.lock ?? null);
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
      const res = await fetch(`/api/team/outreach-locks?company=${encodeURIComponent(cleanCompany)}`, {
        method: "DELETE",
      });
      if (res.ok) setLock(null);
      else {
        const json = await res.json().catch(() => ({}));
        setErrMsg(json?.error || "Could not release claim.");
      }
    } finally {
      setBusy(false);
    }
  }

  if (loading && !lock) {
    return (
      <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] text-slate-500">
        <LoaderCircle size={12} className="animate-spin" />
        Checking 14d outreach lock…
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs">
          {lock?.activeCooldown ? (
            lock.isMine ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800">
                <CheckCircle2 size={12} />
                Claimed by You ({lock.status})
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-semibold text-amber-900">
                <ShieldAlert size={12} />
                Cooldown: {lock.claimedByName} ({lock.status}) until{" "}
                {new Date(lock.cooldownUntil).toLocaleDateString()}
              </span>
            )
          ) : (
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600">
              <Lock size={12} className="text-slate-400" />
              No active 14-day outreach claim on <strong className="text-slate-900">{cleanCompany}</strong>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(!lock || !lock.activeCooldown) && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void updateClaim("claimed")}
              className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-orange-600 disabled:opacity-60"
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
                className="h-7 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-800"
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
                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-600 hover:bg-slate-100"
              >
                <Unlock size={11} />
                Release
              </button>
            </>
          )}
        </div>
      </div>

      {errMsg && (
        <p className="rounded-lg bg-rose-50 px-2.5 py-1.5 text-[11px] font-medium text-rose-700">
          {errMsg}
        </p>
      )}
    </div>
  );
}
