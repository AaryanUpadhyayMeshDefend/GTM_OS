"use client";

import { useState, useEffect } from "react";
import {
  X,
  Plus,
  Globe,
  CheckCircle2,
  AlertCircle,
  Rss,
  Trash2,
  Pause,
  Play,
  RotateCw,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import type { BlogSource } from "@/lib/blog-types";

type SourceRegistryDialogProps = {
  sources: BlogSource[];
  isOpen: boolean;
  initialTab?: "sources" | "add";
  onClose: () => void;
  onAddSource: (newSource: Partial<BlogSource>) => Promise<void> | void;
  onToggleActive: (sourceId: string, active: boolean) => void;
  onDeleteSource: (sourceId: string) => void;
  onScrapeSource?: (sourceId: string) => Promise<void> | void;
};

export function SourceRegistryDialog({
  sources,
  isOpen,
  initialTab = "sources",
  onClose,
  onAddSource,
  onToggleActive,
  onDeleteSource,
  onScrapeSource,
}: SourceRegistryDialogProps) {
  const [activeTab, setActiveTab] = useState<"sources" | "add">(initialTab);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [syncingId, setSyncingId] = useState<string | null>(null);

  // Add source form state
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [category, setCategory] = useState<BlogSource["category"]>("competitor");
  const [storeFullText, setStoreFullText] = useState(true);
  const [error, setError] = useState("");
  const [successNotice, setSuccessNotice] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
      setError("");
      setSuccessNotice("");
    }
  }, [isOpen, initialTab]);

  if (!isOpen) return null;

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError("");
    setSuccessNotice("");

    try {
      const parsed = new URL(url.trim());
      if (parsed.protocol !== "https:") {
        throw new Error("Only secure HTTPS URLs are permitted.");
      }
      const host = parsed.hostname.toLowerCase();
      if (
        host === "localhost" ||
        host.startsWith("127.") ||
        host.startsWith("192.168.") ||
        host.startsWith("10.") ||
        host === "169.254.169.254" ||
        host.endsWith(".local") ||
        host.endsWith(".internal")
      ) {
        throw new Error("Localhost, internal IP addresses, and metadata endpoints are prohibited.");
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Enter a valid public HTTPS URL.");
      return;
    }

    const domain = new URL(url.trim()).hostname.replace(/^www\./, "");
    const generatedName = name.trim() || `${domain.charAt(0).toUpperCase() + domain.slice(1)} Blog`;

    setSubmitting(true);
    try {
      await onAddSource({
        name: generatedName,
        website_url: url.trim(),
        category,
        store_full_text: storeFullText,
        access_policy: storeFullText ? "public_fair_use" : "synopsis_only",
        feed_type: "rss",
        is_active: true,
        article_count: 0,
        last_status: "pending",
        favicon_url: `https://www.google.com/s2/favicons?domain=${domain}&sz=64`,
      });

      setUrl("");
      setName("");
      setSuccessNotice(`Source '${generatedName}' added and synced.`);
      setTimeout(() => {
        setSuccessNotice("");
        setActiveTab("sources");
      }, 1200);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to add website source.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleManualSync = async (sourceId: string) => {
    if (!onScrapeSource) return;
    setSyncingId(sourceId);
    try {
      await onScrapeSource(sourceId);
    } finally {
      setSyncingId(null);
    }
  };

  return (
    <>
      {/* Backdrop */}
      <div
        className="fixed inset-0 z-50 bg-slate-900/40 dark:bg-black/70 backdrop-blur-xs transition-opacity"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Modal Dialog */}
      <div
        className="fixed inset-0 z-50 flex items-center justify-center p-4"
        role="dialog"
        aria-label="Intelligence Sources Registry"
      >
        <div className="relative w-full max-w-2xl rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
          {/* Header */}
          <header className="flex h-13 shrink-0 items-center justify-between border-b border-slate-200/80 dark:border-zinc-800 px-6">
            <div className="flex items-center gap-2.5">
              <div className="flex size-7 items-center justify-center rounded-md bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300 border border-slate-200/60 dark:border-zinc-800/80">
                <Rss size={14} />
              </div>
              <div>
                <h2 className="text-xs font-semibold text-slate-900 dark:text-zinc-100 tracking-tight">
                  Intelligence Sources Registry
                </h2>
                <p className="text-[10px] text-slate-400 dark:text-zinc-500">
                  Shared competitor blogs, threat disclosures, and analyst feeds
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="grid size-7.5 place-items-center rounded-md text-slate-400 dark:text-zinc-500 hover:bg-slate-100 dark:hover:bg-zinc-800 hover:text-slate-700 dark:hover:text-zinc-200"
              aria-label="Close dialog"
            >
              <X size={15} />
            </button>
          </header>

          {/* Navigation Tabs (Strictly 2 Minimal Tabs) */}
          <div className="flex border-b border-slate-200/80 dark:border-zinc-800 bg-slate-50/70 dark:bg-[#17171B] px-6 pt-2 gap-1">
            <button
              type="button"
              onClick={() => setActiveTab("sources")}
              className={`border-b-2 px-3 py-2 text-xs font-medium transition-colors ${
                activeTab === "sources"
                  ? "border-slate-900 text-slate-950 dark:text-zinc-100 font-semibold"
                  : "border-transparent text-slate-500 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
              }`}
            >
              Active Sources ({sources.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("add")}
              className={`border-b-2 px-3 py-2 text-xs font-medium transition-colors flex items-center gap-1.5 ${
                activeTab === "add"
                  ? "border-slate-900 text-slate-950 dark:text-zinc-100 font-semibold"
                  : "border-transparent text-slate-500 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
              }`}
            >
              <Plus size={13} /> Add Website / Feed
            </button>
          </div>

          {/* Body */}
          <div className="min-h-0 flex-1 overflow-y-auto p-6">
            {activeTab === "sources" ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-zinc-400 mb-2">
                  <span>
                    Monitored competitor and industry websites (Auto-synced continuously)
                  </span>
                  <span className="font-mono text-[11px]">
                    {sources.filter((s) => s.is_active).length} Active
                  </span>
                </div>

                {sources.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-slate-200 dark:border-zinc-800 p-8 text-center bg-slate-50/50 dark:bg-[#17171B]/80">
                    <div className="mx-auto flex size-8 items-center justify-center rounded-md bg-slate-100 dark:bg-zinc-800 text-slate-500 dark:text-zinc-400 mb-2">
                      <Rss size={15} />
                    </div>
                    <p className="text-xs font-semibold text-slate-800 dark:text-zinc-200">No Intelligence Sources Configured</p>
                    <p className="text-[11px] text-slate-400 dark:text-zinc-500 mt-0.5 max-w-sm mx-auto">
                      Add competitor engineering blogs to extract all articles automatically.
                    </p>
                    <div className="mt-3">
                      <Button
                        type="button"
                        size="sm"
                        onClick={() => setActiveTab("add")}
                        className="h-7 text-xs bg-slate-900 dark:bg-white text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200 gap-1.5"
                      >
                        <Plus size={12} /> Add Website / Feed
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-zinc-800/80 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114]">
                    {sources.map((src) => (
                      <div
                        key={src.id}
                        className="flex items-center justify-between p-3.5 hover:bg-slate-50/60 transition-colors"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <img
                            src={src.favicon_url || "/favicon.ico"}
                            alt=""
                            className="size-5 shrink-0 rounded"
                            onError={(e) => {
                              (e.target as HTMLElement).style.display = "none";
                            }}
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="truncate text-xs font-semibold text-slate-900 dark:text-zinc-100">
                                {src.name}
                              </span>
                              <span className="rounded bg-slate-100 dark:bg-zinc-800 px-1.5 py-0.2 text-[10px] font-medium text-slate-600 dark:text-zinc-400 capitalize">
                                {src.category.replace("_", " ")}
                              </span>
                            </div>
                            <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-zinc-400 mt-0.5 truncate">
                              <span className="truncate">{src.website_url}</span>
                              <span>·</span>
                              <span className="font-semibold text-slate-700 dark:text-zinc-300">{src.article_count} articles</span>
                              <span>·</span>
                              <span className="capitalize">{src.feed_type}</span>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {/* Live Status indicator */}
                          {!src.is_active ? (
                            <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-slate-400 dark:text-zinc-500 mr-1">
                              <span className="size-1.5 rounded-full bg-slate-300 dark:bg-zinc-700" /> Paused
                            </span>
                          ) : src.last_status === "success" ? (
                            <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-slate-500 dark:text-zinc-400 mr-1">
                              <span className="size-1.5 rounded-full bg-emerald-500" /> Live
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-slate-400 dark:text-zinc-500 mr-1">
                              <span className="size-1.5 rounded-full bg-amber-400" /> Queued
                            </span>
                          )}

                          {/* Instant sync refresh icon */}
                          {onScrapeSource && (
                            <button
                              type="button"
                              onClick={() => handleManualSync(src.id)}
                              disabled={syncingId === src.id}
                              title="Sync latest articles now"
                              className="grid size-7 place-items-center rounded text-slate-400 dark:text-zinc-500 hover:bg-slate-100 dark:hover:bg-zinc-800 hover:text-slate-700 dark:hover:text-zinc-200 transition-colors disabled:opacity-50"
                            >
                              <RotateCw
                                size={12}
                                className={syncingId === src.id ? "animate-spin text-slate-900 dark:text-zinc-100" : ""}
                              />
                            </button>
                          )}

                          {/* Deactivate / Activate button */}
                          <button
                            type="button"
                            onClick={() => onToggleActive(src.id, !src.is_active)}
                            title={src.is_active ? "Deactivate / pause automated sync" : "Activate automated sync"}
                            className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium transition-colors border ${
                              src.is_active
                                ? "bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300 border-slate-200 dark:border-zinc-800 hover:bg-slate-200 dark:hover:bg-zinc-700 hover:text-slate-900 dark:hover:text-zinc-100"
                                : "bg-emerald-50 dark:bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/25 hover:bg-emerald-100 dark:hover:bg-emerald-500/25"
                            }`}
                          >
                            {src.is_active ? (
                              <>
                                <Pause size={11} className="text-slate-500 dark:text-zinc-400" /> Deactivate
                              </>
                            ) : (
                              <>
                                <Play size={11} className="text-emerald-600 dark:text-emerald-400" /> Activate
                              </>
                            )}
                          </button>

                          {/* Delete resource option */}
                          {confirmDeleteId === src.id ? (
                            <div className="flex items-center gap-1.5 rounded border border-red-200 dark:border-rose-500/25 bg-red-50/80 dark:bg-rose-500/12 px-2 py-0.5">
                              <span className="text-[11px] font-medium text-red-700 dark:text-rose-300">Delete?</span>
                              <button
                                type="button"
                                onClick={() => {
                                  onDeleteSource(src.id);
                                  setConfirmDeleteId(null);
                                }}
                                className="rounded bg-red-600 px-1.5 py-0.5 text-[10px] font-semibold text-white hover:bg-red-700 transition-colors"
                              >
                                Confirm
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="rounded border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-1.5 py-0.5 text-[10px] text-slate-600 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800 transition-colors"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(src.id)}
                              title="Delete active resource from registry"
                              aria-label="Delete resource"
                              className="grid size-7 place-items-center rounded text-slate-400 dark:text-zinc-500 hover:bg-red-50 dark:hover:bg-rose-500/15 hover:text-red-600 dark:hover:text-rose-400 transition-colors"
                            >
                              <Trash2 size={13} />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <form onSubmit={handleAddSubmit} className="max-w-xl mx-auto space-y-4">
                {error && (
                  <p className="flex items-center gap-2 rounded-md border border-red-200 dark:border-rose-500/25 bg-red-50 dark:bg-rose-500/12 p-3 text-xs text-red-800 dark:text-rose-300">
                    <AlertCircle size={14} className="shrink-0" />
                    {error}
                  </p>
                )}

                {successNotice && (
                  <p className="flex items-center gap-2 rounded-md border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] p-3 text-xs text-slate-800 dark:text-zinc-200">
                    <CheckCircle2 size={14} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
                    {successNotice}
                  </p>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300">
                    Website or Blog URL <span className="text-red-500 dark:text-rose-400">*</span>
                  </label>
                  <p className="text-[11px] text-slate-400 dark:text-zinc-500 mt-0.5">
                    Enter the website or blog URL (e.g., https://rubrick.in/blog/). The system automatically extracts all blogs and paginated articles.
                  </p>
                  <div className="mt-1.5 flex rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] focus-within:border-slate-400 dark:focus-within:border-zinc-600 focus-within:ring-1 focus-within:ring-slate-400">
                    <span className="flex items-center pl-3 text-slate-400 dark:text-zinc-500">
                      <Globe size={14} />
                    </span>
                    <input
                      type="url"
                      required
                      value={url}
                      onChange={(e) => setUrl(e.target.value)}
                      placeholder="https://rubrick.in/blog/"
                      className="w-full rounded-md p-2 text-xs text-slate-900 dark:text-zinc-100 outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300">
                    Label (Optional)
                  </label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Rubrik Engineering Blog"
                    className="mt-1.5 w-full rounded-md border border-slate-200 dark:border-zinc-800 p-2 text-xs text-slate-900 dark:text-zinc-100 outline-none focus:border-slate-400 dark:focus:border-zinc-600 focus:ring-1 focus:ring-slate-400"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-3">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={submitting}
                    onClick={() => setActiveTab("sources")}
                    className="h-8 text-xs border-slate-200 dark:border-zinc-800"
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    size="sm"
                    disabled={submitting}
                    className="bg-slate-900 dark:bg-white text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200 h-8 text-xs px-3.5"
                  >
                    {submitting ? "Adding & Crawling..." : "Add Website"}
                  </Button>
                </div>
              </form>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
