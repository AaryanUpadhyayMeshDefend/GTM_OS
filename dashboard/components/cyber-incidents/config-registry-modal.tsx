"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertCircle, BarChart3, CheckCircle2, LoaderCircle, Play, Plus, RefreshCw, Settings2, ShieldCheck, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { CapabilityDefinition, WorkspaceConfig } from "./types";

function slugifyCapabilityId(label: string): string {
  return label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/^[^a-z]+/, "")
    .slice(0, 64);
}

function emptyCapability(): CapabilityDefinition {
  return {
    id: "",
    label: "",
    availability: "current",
    description: "",
    addressable_signals: [],
    boundaries: "",
    supported_integrations: [],
    prerequisites: "",
    active: true,
    registry_version: 1,
  };
}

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
  const [formMode, setFormMode] = useState<"create" | "edit" | null>(null);
  const [editingCap, setEditingCap] = useState<CapabilityDefinition | null>(null);
  const [idTouched, setIdTouched] = useState(false);
  const [signalsText, setSignalsText] = useState("");
  const [integrationsText, setIntegrationsText] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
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

  const openCreateForm = () => {
    const fresh = emptyCapability();
    setFormMode("create");
    setEditingCap(fresh);
    setIdTouched(false);
    setSignalsText("");
    setIntegrationsText("");
    setConfirmDeleteId(null);
    setError("");
    setNotice("");
  };

  const openEditForm = (cap: CapabilityDefinition) => {
    setFormMode("edit");
    setEditingCap({ ...cap });
    setIdTouched(true);
    setSignalsText((cap.addressable_signals ?? []).join(", "));
    setIntegrationsText((cap.supported_integrations ?? []).join(", "));
    setConfirmDeleteId(null);
    setError("");
    setNotice("");
  };

  const closeCapForm = () => {
    setFormMode(null);
    setEditingCap(null);
    setIdTouched(false);
  };

  const handleSaveCap = async () => {
    if (!editingCap || !formMode) return;
    const cleanLabel = editingCap.label.trim();
    const cleanDesc = editingCap.description.trim();
    const cleanId = (formMode === "create" ? (editingCap.id.trim() || slugifyCapabilityId(cleanLabel)) : editingCap.id).trim();
    if (cleanLabel.length < 2) {
      setError("Display label must be at least 2 characters.");
      return;
    }
    if (cleanDesc.length < 4) {
      setError("Description must be at least 4 characters.");
      return;
    }
    if (formMode === "create" && !/^[a-z][a-z0-9_]{1,63}$/.test(cleanId)) {
      setError("Capability ID must start with a letter and use lowercase letters, numbers, or underscores.");
      return;
    }

    const payload = {
      ...(formMode === "create" ? { id: cleanId } : {}),
      label: cleanLabel,
      availability: editingCap.availability,
      description: cleanDesc,
      addressable_signals: signalsText
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
      boundaries: editingCap.boundaries.trim(),
      supported_integrations: integrationsText
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
      prerequisites: editingCap.prerequisites.trim(),
      active: editingCap.active,
    };

    setSaving(true);
    setError("");
    setNotice("");
    try {
      if (formMode === "create") {
        await apiFetch("/api/cyber-incidents/capabilities", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        setNotice(`Created capability "${cleanLabel}".`);
      } else {
        await apiFetch(`/api/cyber-incidents/capabilities/${encodeURIComponent(cleanId)}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        setNotice(`Saved capability "${cleanLabel}".`);
      }
      closeCapForm();
      await loadAll();
      onUpdated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save capability.");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCap = async (cap: CapabilityDefinition) => {
    setDeletingId(cap.id);
    setError("");
    setNotice("");
    try {
      await apiFetch(`/api/cyber-incidents/capabilities/${encodeURIComponent(cap.id)}`, {
        method: "DELETE",
      });
      setConfirmDeleteId(null);
      setNotice(`Deleted capability "${cap.label}".`);
      await loadAll();
      onUpdated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete capability.");
    } finally {
      setDeletingId(null);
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 dark:bg-black/70 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Cyber Incidents Product Registry and GTM Configuration"
    >
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-zinc-800 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Settings2 size={18} className="text-slate-700 dark:text-zinc-300" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                MeshDefend Capability Registry &amp; Pipeline Metrics
              </h2>
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                Versioned capability boundaries, backfill tools, and pipeline metrics.
              </p>
            </div>
          </div>
          <Button variant="outline" size="sm" onClick={onClose} aria-label="Close settings modal">
            <X size={14} />
          </Button>
        </div>

        <div className="flex gap-1 border-b border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] px-5 pt-2.5 text-xs">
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
                  ? "border-slate-200 dark:border-zinc-800 border-b-white bg-white dark:bg-[#111114] text-slate-900 dark:text-zinc-100"
                  : "border-transparent text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
              }`}
            >
              <t.icon size={13} />
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          {error && (
            <div className="flex items-center gap-2 rounded-lg border border-rose-200 dark:border-rose-500/25 bg-rose-50 dark:bg-rose-500/12 px-3 py-2 text-rose-800 dark:text-rose-300">
              <AlertCircle size={14} />
              <span>{error}</span>
            </div>
          )}
          {notice && (
            <div className="flex items-center gap-2 rounded-lg border border-emerald-200 dark:border-emerald-500/25 bg-emerald-50 dark:bg-emerald-500/12 px-3 py-2 text-emerald-800 dark:text-emerald-300">
              <CheckCircle2 size={14} />
              <span>{notice}</span>
            </div>
          )}

          {loading ? (
            <div className="flex items-center justify-center py-12 text-slate-500 dark:text-zinc-400">
              <LoaderCircle size={18} className="mr-2 animate-spin" /> Loading configuration...
            </div>
          ) : tab === "capabilities" ? (
            <div className="space-y-3">
              {editingCap && formMode ? (
                <div className="space-y-3 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-[#17171B] p-4">
                  <div className="flex items-center justify-between">
                    <h3 className="font-semibold text-slate-900 dark:text-zinc-100">
                      {formMode === "create"
                        ? "Create Capability"
                        : `Edit Capability: ${editingCap.id}`}
                    </h3>
                    <button
                      type="button"
                      onClick={closeCapForm}
                      className="text-xs text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                    >
                      Cancel
                    </button>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div>
                      <label className="mb-1 block font-medium text-slate-700 dark:text-zinc-300">Display Label</label>
                      <input
                        value={editingCap.label}
                        placeholder="e.g. Immutable Backup Verification"
                        onChange={(e) => {
                          const nextLabel = e.target.value;
                          setEditingCap({
                            ...editingCap,
                            label: nextLabel,
                            id:
                              formMode === "create" && !idTouched
                                ? slugifyCapabilityId(nextLabel)
                                : editingCap.id,
                          });
                        }}
                        className="h-8 w-full rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2.5 text-xs"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block font-medium text-slate-700 dark:text-zinc-300">Capability ID (slug)</label>
                      <input
                        value={editingCap.id}
                        disabled={formMode === "edit"}
                        placeholder="e.g. immutable_backup_verification"
                        onChange={(e) => {
                          setIdTouched(true);
                          setEditingCap({ ...editingCap, id: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_") });
                        }}
                        className="h-8 w-full rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2.5 font-mono text-xs disabled:bg-slate-100 disabled:text-slate-500"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block font-medium text-slate-700 dark:text-zinc-300">Availability Baseline</label>
                      <select
                        value={editingCap.availability}
                        onChange={(e) =>
                          setEditingCap({ ...editingCap, availability: e.target.value as any })
                        }
                        className="h-8 w-full rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 text-xs"
                      >
                        <option value="current">CURRENT (Sellable Now)</option>
                        <option value="scoped">SCOPED (Supported Assessment Only)</option>
                        <option value="roadmap">ROADMAP (Strategic Only — Never Pitch as GA)</option>
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block font-medium text-slate-700 dark:text-zinc-300">Description</label>
                    <textarea
                      rows={2}
                      value={editingCap.description}
                      placeholder="Describe what MeshDefend verifies or delivers with this capability..."
                      onChange={(e) => setEditingCap({ ...editingCap, description: e.target.value })}
                      className="w-full rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block font-medium text-slate-700 dark:text-zinc-300">Mandatory Boundaries / Guardrails</label>
                    <textarea
                      rows={2}
                      value={editingCap.boundaries}
                      placeholder="Specify strict non-claims or scope guardrails..."
                      onChange={(e) => setEditingCap({ ...editingCap, boundaries: e.target.value })}
                      className="w-full rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-2 text-xs"
                    />
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block font-medium text-slate-700 dark:text-zinc-300">Addressable Signals (comma-separated)</label>
                      <input
                        value={signalsText}
                        placeholder="e.g. immutable backup, air-gap, vault verification"
                        onChange={(e) => setSignalsText(e.target.value)}
                        className="h-8 w-full rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2.5 text-xs"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block font-medium text-slate-700 dark:text-zinc-300">Supported Integrations (comma-separated)</label>
                      <input
                        value={integrationsText}
                        placeholder="e.g. Veeam, Rubrik, Cohesity, Commvault"
                        onChange={(e) => setIntegrationsText(e.target.value)}
                        className="h-8 w-full rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2.5 text-xs"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block font-medium text-slate-700 dark:text-zinc-300">Prerequisites</label>
                    <input
                      value={editingCap.prerequisites}
                      placeholder="Optional prerequisites (e.g. Read-only API telemetry access)"
                      onChange={(e) => setEditingCap({ ...editingCap, prerequisites: e.target.value })}
                      className="h-8 w-full rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2.5 text-xs"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-zinc-300">
                      <input
                        type="checkbox"
                        checked={editingCap.active !== false}
                        onChange={(e) => setEditingCap({ ...editingCap, active: e.target.checked })}
                      />
                      Active in scoring &amp; RFP analysis
                    </label>
                    <div className="flex justify-end gap-2">
                      <Button variant="outline" size="sm" onClick={closeCapForm}>
                        Cancel
                      </Button>
                      <Button size="sm" onClick={handleSaveCap} disabled={saving}>
                        {saving
                          ? "Saving..."
                          : formMode === "create"
                            ? "Create Capability (Admin/Approver)"
                            : "Save Capability (Admin/Approver)"}
                      </Button>
                    </div>
                  </div>
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs text-slate-500 dark:text-zinc-400">
                      {capabilities.length} capability {capabilities.length === 1 ? "entry" : "entries"} configured (shared across Cyber Incidents &amp; RFP Radar)
                    </span>
                    <Button
                      size="sm"
                      onClick={openCreateForm}
                      className="h-7 gap-1.5 bg-slate-900 dark:bg-white px-2.5 text-[11px] text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200"
                    >
                      <Plus size={13} />
                      Add Capability
                    </Button>
                  </div>
                  <div className="grid gap-3">
                    {capabilities.map((cap) => (
                      <div
                        key={cap.id}
                        className="rounded-xl border border-slate-200 dark:border-zinc-800 p-3.5 transition-colors hover:border-slate-300 dark:hover:border-zinc-700"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-slate-900 dark:text-zinc-100">{cap.label}</span>
                              <span
                                className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                                  cap.availability === "current"
                                    ? "border-emerald-300 dark:border-emerald-500/35 bg-emerald-50 dark:bg-emerald-500/12 text-emerald-900 dark:text-emerald-200"
                                    : cap.availability === "scoped"
                                      ? "border-amber-300 dark:border-amber-500/35 bg-amber-50 dark:bg-amber-500/12 text-amber-900 dark:text-amber-200"
                                      : "border-slate-300 dark:border-zinc-700 bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300"
                                }`}
                              >
                                {cap.availability}
                              </span>
                              <span className="text-[11px] text-slate-400 dark:text-zinc-500">v{cap.registry_version}</span>
                              {!cap.active && (
                                <span className="rounded border border-slate-200 dark:border-zinc-800 bg-slate-100 dark:bg-zinc-800 px-1.5 py-0.5 text-[10px] text-slate-500 dark:text-zinc-400">
                                  Inactive
                                </span>
                              )}
                            </div>
                            <p className="mt-1 text-slate-700 dark:text-zinc-300">{cap.description}</p>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => openEditForm(cap)}
                              className="h-7 px-2.5 text-[11px]"
                            >
                              Edit
                            </Button>
                            {confirmDeleteId === cap.id ? (
                              <>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={deletingId === cap.id}
                                  onClick={() => void handleDeleteCap(cap)}
                                  className="h-7 border-rose-300 dark:border-rose-500/35 bg-rose-50 dark:bg-rose-500/12 px-2 text-[11px] text-rose-800 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-500/25"
                                >
                                  {deletingId === cap.id ? (
                                    <LoaderCircle size={12} className="animate-spin" />
                                  ) : (
                                    "Confirm"
                                  )}
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={deletingId === cap.id}
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="h-7 px-2 text-[11px]"
                                >
                                  Cancel
                                </Button>
                              </>
                            ) : (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={capabilities.length <= 1 || deletingId === cap.id}
                                title={
                                  capabilities.length <= 1
                                    ? "At least one capability must remain in the registry"
                                    : `Delete ${cap.label}`
                                }
                                onClick={() => setConfirmDeleteId(cap.id)}
                                className="h-7 gap-1 border-slate-200 dark:border-zinc-800 px-2 text-[11px] text-rose-700 dark:text-rose-300 hover:border-rose-300 hover:bg-rose-50 dark:hover:bg-rose-500/15"
                              >
                                <Trash2 size={12} />
                                Delete
                              </Button>
                            )}
                          </div>
                        </div>
                        {cap.boundaries && (
                          <div className="mt-2 rounded bg-slate-50 dark:bg-[#17171B] px-2.5 py-1.5 text-[11px] text-slate-600 dark:text-zinc-400">
                            <strong className="text-slate-700 dark:text-zinc-300">Boundary:</strong> {cap.boundaries}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              {config && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 dark:border-amber-500/25 bg-amber-50/70 dark:bg-amber-500/12 p-3 text-xs text-amber-950 dark:text-amber-100">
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
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] p-3.5">
                <div>
                  <div className="font-semibold text-slate-900 dark:text-zinc-100">
                    Resumable Qualification Backfill &amp; Shadow Audit
                  </div>
                  <div className="mt-0.5 text-slate-600 dark:text-zinc-400">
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
                    className="gap-1.5 bg-slate-900 dark:bg-white text-xs text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200"
                  >
                    {runningBackfill ? <LoaderCircle size={13} className="animate-spin" /> : <Play size={13} />}
                    Run Safe Batch (120)
                  </Button>
                </div>
              </div>

              {metrics && (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="rounded-lg border border-slate-200 dark:border-zinc-800 p-3">
                    <div className="text-[11px] text-slate-500 dark:text-zinc-400">Raw Items</div>
                    <div className="mt-0.5 text-base font-semibold text-slate-900 dark:text-zinc-100">
                      {(metrics.raw?.total_raw ?? 0).toLocaleString()}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-zinc-800 p-3">
                    <div className="text-[11px] text-slate-500 dark:text-zinc-400">Title Deduped</div>
                    <div className="mt-0.5 text-base font-semibold text-slate-900 dark:text-zinc-100">
                      {(metrics.raw?.deduped_titles ?? 0).toLocaleString()}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-zinc-800 p-3">
                    <div className="text-[11px] text-slate-500 dark:text-zinc-400">Qualified (P1/P2)</div>
                    <div className="mt-0.5 text-base font-semibold text-slate-900 dark:text-zinc-100">
                      {(metrics.qualification?.qualified_count ?? 0).toLocaleString()}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-zinc-800 p-3">
                    <div className="text-[11px] text-slate-500 dark:text-zinc-400">Qualified Accounts</div>
                    <div className="mt-0.5 text-base font-semibold text-slate-900 dark:text-zinc-100">
                      {(metrics.qualification?.distinct_qualified_accounts ?? 0).toLocaleString()}
                    </div>
                  </div>
                </div>
              )}

              {backfillResult && (
                <div className="rounded-xl border border-indigo-200 dark:border-indigo-500/30 bg-indigo-50/40 dark:bg-indigo-500/10 p-3.5">
                  <div className="font-semibold text-indigo-950 dark:text-indigo-100">
                    Latest Run: {backfillResult.processed} evaluated · {backfillResult.shadowDiffCount} changed from legacy
                  </div>
                  <div className="mt-1 text-[11px] text-indigo-900 dark:text-indigo-200">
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
