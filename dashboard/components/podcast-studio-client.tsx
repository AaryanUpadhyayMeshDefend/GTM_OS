"use client";

import { useCallback, useEffect, useState } from "react";
import { LoaderCircle, Mic, RefreshCw } from "lucide-react";
import { CreatePublishBackLink } from "@/components/create-publish-back-link";
import { WebsitePodcastsTab } from "@/components/website-cms/podcasts-tab";
import type { WebsitePodcastEpisode } from "@/lib/website-cms-types";

type PodcastStudioClientProps = {
  initialCanEdit: boolean;
  initialCanDelete: boolean;
};

const DEFAULT_WEBSITE_ORIGIN = "https://www.meshdefend.ai";

export function PodcastStudioClient({
  initialCanEdit,
  initialCanDelete,
}: PodcastStudioClientProps) {
  const [podcasts, setPodcasts] = useState<WebsitePodcastEpisode[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ type: "ok" | "error"; text: string } | null>(null);
  const [websiteOrigin, setWebsiteOrigin] = useState(DEFAULT_WEBSITE_ORIGIN);

  useEffect(() => {
    const h = window.location.hostname;
    if (h === "localhost" || h === "127.0.0.1") {
      setWebsiteOrigin("http://localhost:3001");
    }
  }, []);

  const loadPodcasts = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/website/podcasts", { cache: "no-store" });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        podcasts?: WebsitePodcastEpisode[];
      };
      if (!res.ok) {
        throw new Error(json.error || `Failed (${res.status})`);
      }
      setPodcasts(Array.isArray(json.podcasts) ? json.podcasts : []);
    } catch (err) {
      setNotice({
        type: "error",
        text: err instanceof Error ? err.message : "Failed to load podcast episodes.",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPodcasts();
  }, [loadPodcasts]);

  const liveCount = podcasts.filter((ep) => ep.status === "published").length;

  return (
    <div className="min-h-screen bg-slate-50/70 dark:bg-[#09090B]">
      <div className="mx-auto w-full max-w-6xl space-y-4 px-4 py-5 sm:px-6">
        <header className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/85 dark:border-zinc-800 bg-white dark:bg-[#111114] px-4 py-3 shadow-2xs">
          <div className="flex flex-wrap items-center gap-2.5">
            <CreatePublishBackLink />
            <span className="text-slate-300 dark:text-zinc-700">/</span>
            <div className="flex items-center gap-2">
              <Mic size={16} className="text-violet-600 dark:text-violet-400" />
              <h1 className="text-[16px] font-semibold tracking-tight text-slate-900 dark:text-zinc-100">
                Podcast Studio
              </h1>
            </div>
            <span className="rounded-full border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-zinc-900 px-2.5 py-0.5 text-[11px] font-medium text-slate-600 dark:text-zinc-300">
              {liveCount} live / {podcasts.length} episodes
            </span>
          </div>

          <button
            type="button"
            onClick={() => void loadPodcasts()}
            disabled={loading}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-3 text-xs font-medium text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800 disabled:opacity-50"
          >
            <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
            Refresh
          </button>
        </header>

        {!initialCanEdit && (
          <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 px-4 py-2.5 text-xs text-amber-800 dark:text-amber-200">
            You have read-only access to Podcast Studio.
          </div>
        )}

        {notice && (
          <div
            className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-xs ${
              notice.type === "ok"
                ? "border-emerald-200 dark:border-emerald-900/60 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-200"
                : "border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300"
            }`}
          >
            <span>{notice.text}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="text-[11px] font-semibold underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {loading && podcasts.length === 0 ? (
          <div className="flex items-center justify-center gap-2 rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] py-16 text-xs text-slate-500 dark:text-zinc-400">
            <LoaderCircle size={15} className="animate-spin" />
            Loading podcast episodes...
          </div>
        ) : (
          <WebsitePodcastsTab
            podcasts={podcasts}
            canEdit={initialCanEdit}
            canDelete={initialCanDelete}
            websiteOrigin={websiteOrigin}
            onRefresh={loadPodcasts}
            onNotice={setNotice}
          />
        )}
      </div>
    </div>
  );
}
