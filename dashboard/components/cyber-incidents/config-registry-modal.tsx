"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertCircle, BarChart3, CheckCircle2, LoaderCircle, Play, RefreshCw, Settings2, ShieldCheck, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { CapabilityDefinition, WorkspaceConfig } from "./types";

async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { cache: "no-store", ...init });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error || `Request failed (${res.status})`);
  return body as T;
}

export function ConfigRegistryModal({
  open,
  onClose,
  onUpdated,
}: {
  open: boolean;
  onClose: () => void;
  onUpdated?: () => void;
}) {
  const [tab, setTab] = useState<"capabilities" | "metrics">("capabilities");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [capabilities, setCapabilities] = useState<CapabilityDefinition[]>([]);
  const [editingCap, setEditingCap] = useState<CapabilityDefinition | null>(null);
  const [config, setConfig] = useState<WorkspaceConfig | null>(null);
  const [metrics, setMetrics] = useState<any>(null);
  const [backfillResult, setBackfillResult] = useState<any>(null);
  const [runningBackfill, setRunningBackfill] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [capRes, cfgRes, metRes] = await Promise.all([
        apiFetch<{ capabilities: CapabilityDefinition[] }>("/api/cyber-incidents/capabilities"),
        apiFetch<{ config: WorkspaceConfig }>("/api/cyber-incidents/config"),
        apiFetch<any>("/api/cyber-incidents/metrics"),
      ]);
      setCapabilities(capRes.capabilities ?? []);
      setConfig(cfgRes.config);
      setMetrics(metRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load configuration.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) void loadAll();
  }, [open, loadAll]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const handleSaveCap = async () => {
    if (!editingCap) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await apiFetch(`/api/cyber-incidents/capabilities/${encodeURIComponent(editingCap.id)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(editingCap),
      });
      setNotice(`Saved capability "${editingCap.label}".`);
      setEditingCap(null);
      await loadAll();
      onUpdated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update capability.");
    } finally {
      setSaving(false);
    }
  };

  const handleSaveConfig = async () => {
    if (!config) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const res = await apiFetch<{ config: WorkspaceConfig }>("/api/cyber-incidents/config", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(config),
      });
      setConfig(res.config);
      setNotice(`Saved workspace config v${res.config.config_version}.`);
      onUpdated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save workspace config.");
    } finally {
      setSaving(false);
    }
  };

  const handleRunBackfill = async (dryRunShadow: boolean) => {
    setRunningBackfill(true);
    setError("");
    try {
      const out = await apiFetch<any>("/api/cyber-incidents/backfill-qualification", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ limit: 120, dryRunShadow }),
      });
      setBackfillResult(out);
      setNotice(
        dryRunShadow
          ? `Shadow evaluation checked ${out.processed} records (${out.shadowDiffCount} differed from legacy).`
          : `Classified ${out.processed} records (${out.remainingLegacyPending} legacy pending remaining).`,
      );
      await loadAll();
      onUpdated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Backfill failed.");
    } finally {
      setRunningBackfill(false);
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Cyber Incidents Product Registry and GTM Configuration"
    >
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Settings2 size={18} className="text-slate-700" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                MeshDefend Capability Registry &amp; Pipeline Metrics
              </h2>
              <p className="text-xs text-slate-500">
                Versioned capability boundaries, backfill tools, and pipeline metrics.
              </p>
            </div>
          </div>
          <Button variant="outline" size="sm" onClick={onClose} aria-label="Close settings modal">
            <X size={14} />
          </Button>
        </div>

        <div className="flex gap-1 border-b border-slate-200 bg-slate-50 px-5 pt-2.5 text-xs">
          {[
            { id: "capabilities", label: "Capability Registry", icon: ShieldCheck },
            { id: "metrics", label: "Pipeline Metrics & Backfill", icon: BarChart3 },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as any)}
              className={`inline-flex items-center gap-1.5 rounded-t-lg border px-3 py-2 font-medium transition-colors ${
                tab === t.id
                  ? "border-slate-200 border-b-white bg-white text-slate-900"
                  : "border-transparent text-slate-600 hover:text-slate-900"
              }`}
            >
              <t.icon size={13} />
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          {error && (
            <div className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-rose-800">
              <AlertCircle size={14} />
              <span>{error}</span>
            </div>
          )}
          {notice && (
            <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-emerald-800">
              <CheckCircle2 size={14} />
              <span>{notice}</span>
            </div>
          )}

          {loading ? (
            <div className="flex items-center justify-center py-12 text-slate-500">
              <LoaderCircle size={18} className="mr-2 animate-spin" /> Loading configuration...
            </div>
          ) : tab === "capabilities" ? (
            <div className="space-y-3">
              {editingCap ? (
                <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                  <div className="flex items-center justify-between">
                    <h3 className="font-semibold text-slate-900">Edit Capability: {editingCap.id}</h3>
                    <button
                      type="button"
                      onClick={() => setEditingCap(null)}
                      className="text-xs text-slate-600 hover:text-slate-900"
                    >
                      Cancel
                    </button>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block font-medium text-slate-700">Display Label</label>
                      <input
                        value={editingCap.label}
                        onChange={(e) => setEditingCap({ ...editingCap, label: e.target.value })}
                        className="h-8 w-full rounded-md border border-slate-200 bg-white px-2.5 text-xs"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block font-medium text-slate-700">Availability Baseline</label>
                      <select
                        value={editingCap.availability}
                        onChange={(e) =>
                          setEditingCap({ ...editingCap, availability: e.target.value as any })
                        }
                        className="h-8 w-full rounded-md border border-slate-200 bg-white px-2 text-xs"
                      >
                        <option value="current">CURRENT (Sellable Now)</option>
                        <option value="scoped">SCOPED (Supported Assessment Only)</option>
                        <option value="roadmap">ROADMAP (Strategic Only — Never Pitch as GA)</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block font-medium text-slate-700">Description</label>
                    <textarea
                      rows={2}
                      value={editingCap.description}
                      onChange={(e) => setEditingCap({ ...editingCap, description: e.target.value })}
                      className="w-full rounded-md border border-slate-200 bg-white p-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-medium text-slate-700">Mandatory Boundaries / Guardrails</label>
                    <textarea
                      rows={2}
                      value={editingCap.boundaries}
                      onChange={(e) => setEditingCap({ ...editingCap, boundaries: e.target.value })}
                      className="w-full rounded-md border border-slate-200 bg-white p-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-medium text-slate-700">Supported Integrations (comma-separated)</label>
                    <input
                      value={editingCap.supported_integrations.join(", ")}
                      onChange={(e) =>
                        setEditingCap({
                          ...editingCap,
                          supported_integrations: e.target.value
                            .split(",")
                            .map((s) => s.trim())
                            .filter(Boolean),
                        })
                      }
                      className="h-8 w-full rounded-md border border-slate-200 bg-white px-2.5 text-xs"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button variant="outline" size="sm" onClick={() => setEditingCap(null)}>
                      Cancel
                    </Button>
                    <Button size="sm" onClick={handleSaveCap} disabled={saving}>
                      {saving ? "Saving..." : "Save Capability (Admin/Approver)"}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="grid gap-3">
                  {capabilities.map((cap) => (
                    <div
                      key={cap.id}
                      className="rounded-xl border border-slate-200 p-3.5 transition-colors hover:border-slate-300"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-slate-900">{cap.label}</span>
                            <span
                              className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                                cap.availability === "current"
                                  ? "border-emerald-300 bg-emerald-50 text-emerald-900"
                                  : cap.availability === "scoped"
                                    ? "border-amber-300 bg-amber-50 text-amber-900"
                                    : "border-slate-300 bg-slate-100 text-slate-700"
                              }`}
                            >
                              {cap.availability}
                            </span>
                            <span className="text-[11px] text-slate-400">v{cap.registry_version}</span>
                          </div>
                          <p className="mt-1 text-slate-700">{cap.description}</p>
                        </div>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setEditingCap(cap)}
                          className="h-7 px-2.5 text-[11px]"
                        >
                          Edit
                        </Button>
                      </div>
                      <div className="mt-2 rounded bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-600">
                        <strong className="text-slate-700">Boundary:</strong> {cap.boundaries}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {config && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-950">
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={config.disable_auto_outreach_readiness}
                      onChange={(e) =>
                        setConfig({ ...config, disable_auto_outreach_readiness: e.target.checked })
                      }
                    />
                    <span>
                      <strong>Safety / Backfill Kill-Switch:</strong> Temporarily pause automatic{" "}
                      <code>OUTREACH_READY</code> promotions during backfill review.
                    </span>
                  </label>
                  <Button size="sm" variant="outline" onClick={handleSaveConfig} disabled={saving} className="h-7 text-[11px]">
                    {saving ? "Saving..." : "Save Toggle"}
                  </Button>
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                <div>
                  <div className="font-semibold text-slate-900">
                    Resumable Qualification Backfill &amp; Shadow Audit
                  </div>
                  <div className="mt-0.5 text-slate-600">
                    Legacy pending records: <strong>{metrics?.qualification?.legacy_pending_backfill ?? 0}</strong> ·
                    Missing source evidence: <strong>{metrics?.qualification?.missing_source_evidence ?? 0}</strong> ·
                    Extraction failed: <strong>{metrics?.raw?.extraction_failed ?? 0}</strong>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void handleRunBackfill(true)}
                    disabled={runningBackfill}
                    className="gap-1.5 text-xs"
                  >
                    {runningBackfill ? <LoaderCircle size={13} className="animate-spin" /> : <RefreshCw size={13} />}
                    Dry-Run Shadow Compare
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => void handleRunBackfill(false)}
                    disabled={runningBackfill}
                    className="gap-1.5 bg-slate-900 text-xs text-white hover:bg-slate-800"
                  >
                    {runningBackfill ? <LoaderCircle size={13} className="animate-spin" /> : <Play size={13} />}
                    Run Safe Batch (120)
                  </Button>
                </div>
              </div>

              {metrics && (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="rounded-lg border border-slate-200 p-3">
                    <div className="text-[11px] text-slate-500">Raw Items</div>
                    <div className="mt-0.5 text-base font-semibold text-slate-900">
                      {(metrics.raw?.total_raw ?? 0).toLocaleString()}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 p-3">
                    <div className="text-[11px] text-slate-500">Title Deduped</div>
                    <div className="mt-0.5 text-base font-semibold text-slate-900">
                      {(metrics.raw?.deduped_titles ?? 0).toLocaleString()}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 p-3">
                    <div className="text-[11px] text-slate-500">Qualified (P1/P2)</div>
                    <div className="mt-0.5 text-base font-semibold text-slate-900">
                      {(metrics.qualification?.qualified_count ?? 0).toLocaleString()}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 p-3">
                    <div className="text-[11px] text-slate-500">Qualified Accounts</div>
                    <div className="mt-0.5 text-base font-semibold text-slate-900">
                      {(metrics.qualification?.distinct_qualified_accounts ?? 0).toLocaleString()}
                    </div>
                  </div>
                </div>
              )}

              {backfillResult && (
                <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3.5">
                  <div className="font-semibold text-indigo-950">
                    Latest Run: {backfillResult.processed} evaluated · {backfillResult.shadowDiffCount} changed from legacy
                  </div>
                  <div className="mt-1 text-[11px] text-indigo-900">
                    Relevance: {JSON.stringify(backfillResult.countsByRelevance)} · Actions:{" "}
                    {JSON.stringify(backfillResult.countsByAction)}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
