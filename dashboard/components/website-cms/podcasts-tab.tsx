"use client";

import { useMemo, useState } from "react";
import {
  CheckCircle2,
  ExternalLink,
  LoaderCircle,
  Pencil,
  Play,
  Plus,
  Sparkles,
  Star,
  Trash2,
  Video,
  X,
} from "lucide-react";
import { WebsiteMediaField } from "@/components/website-media-field";
import {
  parseYoutubeVideoId,
  slugifyWebsiteValue,
  type WebsitePodcastChapter,
  type WebsitePodcastEpisode,
  type WebsitePublishStatus,
} from "@/lib/website-cms-types";

type PodcastsTabProps = {
  podcasts: WebsitePodcastEpisode[];
  canEdit: boolean;
  canDelete: boolean;
  websiteOrigin: string;
  onRefresh: () => Promise<void>;
  onNotice: (notice: { type: "ok" | "error"; text: string }) => void;
};

type PodcastFormState = {
  id?: string;
  episodeNumber: string;
  title: string;
  slug: string;
  category: string;
  guest: string;
  publishedLabel: string;
  durationLabel: string;
  youtubeUrl: string;
  thumbnailUrl: string;
  description: string;
  showNotesMarkdown: string;
  chapters: WebsitePodcastChapter[];
  isFeatured: boolean;
  status: WebsitePublishStatus;
  sortOrder: number;
};

const PODCAST_TOPICS = [
  "Autonomous Operations",
  "Agentic AI",
  "Continuous Posture",
  "Backup & Recovery",
  "Cyber Resilience",
] as const;

function computeNextEpisodeNumber(existing: WebsitePodcastEpisode[]): string {
  const maxNum = existing.reduce((max, item) => {
    const n = Number.parseInt(String(item.episodeNumber || "").replace(/\D+/g, ""), 10);
    return Number.isFinite(n) && n > max ? n : max;
  }, 0);
  return String(maxNum + 1).padStart(2, "0");
}

function parseChapterSeconds(timeLabel: string): number {
  const segs = timeLabel
    .trim()
    .split(":")
    .map((part) => {
      const n = Number(part.trim());
      return Number.isFinite(n) && n >= 0 ? n : 0;
    });
  if (segs.length === 3) return segs[0]! * 3600 + segs[1]! * 60 + segs[2]!;
  if (segs.length === 2) return segs[0]! * 60 + segs[1]!;
  return segs[0] ?? 0;
}

function toFormState(
  ep?: WebsitePodcastEpisode,
  existing: WebsitePodcastEpisode[] = [],
): PodcastFormState {
  if (!ep) {
    return {
      episodeNumber: computeNextEpisodeNumber(existing),
      title: "",
      slug: "",
      category: "Autonomous Operations",
      guest: "Tejas Pandit",
      publishedLabel: new Date().toLocaleDateString("en-US", {
        month: "long",
        day: "numeric",
        year: "numeric",
      }),
      durationLabel: "15 min",
      youtubeUrl: "",
      thumbnailUrl: "",
      description: "",
      showNotesMarkdown: "",
      chapters: [],
      isFeatured: false,
      status: "published",
      sortOrder: 0,
    };
  }
  return {
    id: ep.id,
    episodeNumber: ep.episodeNumber,
    title: ep.title,
    slug: ep.slug,
    category: ep.category,
    guest: ep.guest,
    publishedLabel: ep.publishedLabel,
    durationLabel: ep.durationLabel,
    youtubeUrl: ep.youtubeUrl,
    thumbnailUrl: ep.thumbnailUrl,
    description: ep.description,
    showNotesMarkdown: ep.showNotesMarkdown,
    chapters: ep.chapters,
    isFeatured: ep.isFeatured,
    status: ep.status,
    sortOrder: ep.sortOrder,
  };
}

export function WebsitePodcastsTab({
  podcasts,
  canEdit,
  canDelete,
  websiteOrigin,
  onRefresh,
  onNotice,
}: PodcastsTabProps) {
  const [editing, setEditing] = useState<PodcastFormState | null>(null);
  const [hydratingYt, setHydratingYt] = useState(false);
  const [saving, setSaving] = useState(false);
  const [sortBy, setSortBy] = useState<"default" | "newest" | "oldest">("default");

  const sortedPodcasts = useMemo(() => {
    if (sortBy === "default") return podcasts;
    const parseDateMs = (ep: WebsitePodcastEpisode): number => {
      const candidates = [ep.publishedLabel, ep.publishedAt ?? "", ep.createdAt];
      for (const raw of candidates) {
        const ms = Date.parse((raw || "").trim());
        if (!Number.isNaN(ms)) return ms;
      }
      return 0;
    };
    const dir = sortBy === "oldest" ? 1 : -1;
    return [...podcasts].sort((a, b) => {
      const diff = parseDateMs(a) - parseDateMs(b);
      if (diff !== 0) return diff * dir;
      const aNum = Number.parseInt(a.episodeNumber.replace(/\D+/g, ""), 10) || 0;
      const bNum = Number.parseInt(b.episodeNumber.replace(/\D+/g, ""), 10) || 0;
      return (aNum - bNum) * dir;
    });
  }, [podcasts, sortBy]);

  async function resolveFromYoutube(rawUrl: string) {
    setHydratingYt(true);
    try {
      const res = await fetch("/api/website/podcasts/resolve-youtube", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: rawUrl }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        youtubeUrl?: string;
        title?: string;
        thumbnailUrl?: string;
        durationLabel?: string;
        description?: string;
        chapters?: WebsitePodcastChapter[];
      };
      if (!res.ok) throw new Error(json.error || `YouTube fetch failed (${res.status})`);
      setEditing((prev) =>
        prev
          ? {
              ...prev,
              youtubeUrl: json.youtubeUrl || prev.youtubeUrl,
              title: prev.title.trim() ? prev.title : json.title || prev.title,
              slug:
                prev.id || prev.slug.trim()
                  ? prev.slug
                  : slugifyWebsiteValue(`ep-${prev.episodeNumber}-${json.title || "episode"}`, "episode"),
              thumbnailUrl: json.thumbnailUrl || prev.thumbnailUrl,
              durationLabel: json.durationLabel || prev.durationLabel,
              description: prev.description.trim() ? prev.description : (json.description || "").slice(0, 600),
              chapters: json.chapters && json.chapters.length > 0 ? json.chapters : prev.chapters,
            }
          : null,
      );
      onNotice({ type: "ok", text: "Fetched YouTube video metadata & thumbnail." });
    } catch (err) {
      onNotice({ type: "error", text: err instanceof Error ? err.message : "Could not fetch YouTube info." });
    } finally {
      setHydratingYt(false);
    }
  }

  async function savePodcast(form: PodcastFormState, overrideStatus?: WebsitePublishStatus) {
    setSaving(true);
    try {
      const res = await fetch("/api/website/podcasts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: form.id,
          episodeNumber: form.episodeNumber.trim() || "01",
          title: form.title.trim(),
          slug: form.slug.trim() || slugifyWebsiteValue(`ep-${form.episodeNumber}-${form.title}`, "episode"),
          category: form.category.trim() || "Autonomous Operations",
          guest: form.guest.trim() || "Tejas Pandit",
          publishedLabel: form.publishedLabel.trim(),
          durationLabel: form.durationLabel.trim() || "15 min",
          youtubeUrl: form.youtubeUrl.trim(),
          thumbnailUrl: form.thumbnailUrl.trim(),
          description: form.description.trim(),
          showNotesMarkdown: form.showNotesMarkdown,
          chapters: form.chapters,
          isFeatured: form.isFeatured,
          status: overrideStatus ?? form.status,
          sortOrder: form.sortOrder,
        }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; podcast?: WebsitePodcastEpisode };
      if (!res.ok || !json.podcast) throw new Error(json.error || `Failed (${res.status})`);
      setEditing(null);
      await onRefresh();
      onNotice({ type: "ok", text: `Saved episode "${json.podcast.title}".` });
    } catch (err) {
      onNotice({ type: "error", text: err instanceof Error ? err.message : "Could not save podcast." });
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(ep: WebsitePodcastEpisode) {
    if (!window.confirm(`Delete episode "${ep.title}"?`)) return;
    const res = await fetch(`/api/website/podcasts?id=${encodeURIComponent(ep.id)}`, { method: "DELETE" });
    if (!res.ok) {
      onNotice({ type: "error", text: "Failed to delete episode." });
      return;
    }
    await onRefresh();
    onNotice({ type: "ok", text: `Deleted episode "${ep.title}".` });
  }

  const previewYtId = editing ? parseYoutubeVideoId(editing.youtubeUrl) : "";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-3.5">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
            Podcast Episodes (YouTube)
          </h3>
          <p className="text-xs text-slate-500 dark:text-zinc-400">
            Paste any YouTube video URL to auto-hydrate metadata, thumbnail, and clickable chapters for{" "}
            <code className="font-mono">/resources/podcast</code>.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as "default" | "newest" | "oldest")}
            aria-label="Sort episodes by date"
            className="h-8 rounded-lg border border-slate-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-2.5 text-xs font-medium text-slate-700 dark:text-zinc-200"
          >
            <option value="default">Sort: Featured &amp; Order</option>
            <option value="newest">Sort: Date (Newest first)</option>
            <option value="oldest">Sort: Date (Oldest first)</option>
          </select>
          {websiteOrigin && (
            <a
              href={`${websiteOrigin.replace(/\/+$/, "")}/resources/podcast`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 dark:border-zinc-700 px-3 text-xs font-medium text-slate-700 dark:text-zinc-200 hover:bg-slate-50 dark:hover:bg-zinc-800"
            >
              Open Podcast Page <ExternalLink size={12} />
            </a>
          )}
          {canEdit && (
            <button
              type="button"
              onClick={() => setEditing(toFormState(undefined, podcasts))}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-white px-3 text-xs font-semibold text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200"
            >
              <Plus size={13} />
              Add YouTube Episode
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {sortedPodcasts.map((ep) => (
          <article
            key={ep.id}
            className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-4"
          >
            <div className="flex gap-3">
              <div className="relative h-20 w-32 shrink-0 overflow-hidden rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-900">
                <img
                  src={ep.thumbnailUrl || `https://i.ytimg.com/vi/${ep.youtubeId}/hqdefault.jpg`}
                  onError={(e) => {
                    const ytFallback = `https://i.ytimg.com/vi/${ep.youtubeId}/hqdefault.jpg`;
                    if (e.currentTarget.src !== ytFallback) {
                      e.currentTarget.src = ytFallback;
                    }
                  }}
                  alt={ep.title}
                  className="h-full w-full object-cover"
                />
                <div className="absolute inset-0 flex items-center justify-center bg-black/25">
                  <Play size={18} className="fill-white text-white" />
                </div>
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                      ep.status === "published"
                        ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300"
                        : "bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300"
                    }`}
                  >
                    {ep.status}
                  </span>
                  {ep.isFeatured && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-orange-100 dark:bg-orange-500/20 px-2 py-0.5 text-[10px] font-semibold text-orange-800 dark:text-orange-300">
                      <Star size={10} /> Featured
                    </span>
                  )}
                  <span className="text-[11px] text-slate-500 dark:text-zinc-400">
                    EP {ep.episodeNumber} · {ep.durationLabel}
                  </span>
                </div>
                <h4 className="line-clamp-2 text-sm font-semibold text-slate-900 dark:text-zinc-100">
                  {ep.title}
                </h4>
                <p className="truncate font-mono text-[11px] text-slate-500 dark:text-zinc-400">
                  YouTube: {ep.youtubeId} · {ep.category}
                </p>
              </div>
            </div>

            <p className="line-clamp-2 text-xs text-slate-600 dark:text-zinc-400">{ep.description}</p>

            <div className="flex items-center justify-between gap-2 border-t border-slate-100 dark:border-zinc-800/80 pt-2.5 text-[11px]">
              <span className="truncate text-slate-500">Guest: {ep.guest}</span>
              <div className="flex items-center gap-1.5">
                {canEdit && (
                  <>
                    <button
                      type="button"
                      onClick={() => void savePodcast({ ...toFormState(ep), isFeatured: !ep.isFeatured })}
                      className="inline-flex h-7 cursor-pointer items-center rounded-md border border-slate-200 dark:border-zinc-700 px-2 text-slate-600 dark:text-zinc-300"
                    >
                      <Star size={11} className={ep.isFeatured ? "fill-orange-500 text-orange-500" : ""} />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void savePodcast(toFormState(ep), ep.status === "published" ? "draft" : "published")
                      }
                      className="inline-flex h-7 cursor-pointer items-center rounded-md border border-slate-200 dark:border-zinc-700 px-2.5 font-medium text-slate-700 dark:text-zinc-200"
                    >
                      {ep.status === "published" ? "Unpublish" : "Publish"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditing(toFormState(ep))}
                      className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-md bg-slate-900 dark:bg-white px-2.5 font-medium text-white dark:text-zinc-950"
                    >
                      <Pencil size={11} /> Edit
                    </button>
                  </>
                )}
                {canDelete && (
                  <button
                    type="button"
                    onClick={() => void handleDelete(ep)}
                    className="inline-flex h-7 cursor-pointer items-center rounded-md border border-rose-200 dark:border-rose-500/30 px-2 text-rose-600 dark:text-rose-400"
                  >
                    <Trash2 size={12} />
                  </button>
                )}
              </div>
            </div>
          </article>
        ))}
      </div>

      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
          <div className="flex max-h-[92vh] w-full max-w-3xl flex-col rounded-2xl border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] shadow-2xl">
            <header className="flex items-center justify-between border-b border-slate-200 dark:border-zinc-800 px-5 py-3.5">
              <div className="flex items-center gap-2">
                <Video size={16} className="text-violet-600 dark:text-violet-400" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">
                  {editing.id ? `Edit Episode ${editing.episodeNumber}` : "New YouTube Podcast Episode"}
                </h3>
              </div>
              <button type="button" onClick={() => setEditing(null)} className="p-1 text-slate-400">
                <X size={16} />
              </button>
            </header>

            <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
              <div className="rounded-xl border border-violet-200 dark:border-violet-500/30 bg-violet-50/60 dark:bg-violet-500/10 p-3.5 space-y-2">
                <label className="text-xs font-semibold text-violet-950 dark:text-violet-200">
                  YouTube Video URL or ID
                </label>
                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={editing.youtubeUrl}
                    onChange={(e) => setEditing((p) => (p ? { ...p, youtubeUrl: e.target.value } : null))}
                    placeholder="https://www.youtube.com/watch?v=... or https://youtu.be/..."
                    className="h-9 min-w-[240px] flex-1 rounded-lg border border-violet-200 dark:border-violet-500/30 bg-white dark:bg-[#111114] px-3 text-xs"
                  />
                  <button
                    type="button"
                    disabled={hydratingYt || !editing.youtubeUrl.trim()}
                    onClick={() => void resolveFromYoutube(editing.youtubeUrl)}
                    className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg bg-violet-600 px-3.5 text-xs font-semibold text-white hover:bg-violet-700 disabled:opacity-50"
                  >
                    {hydratingYt ? <LoaderCircle size={13} className="animate-spin" /> : <Sparkles size={13} />}
                    Auto-Fetch Metadata
                  </button>
                </div>
                {editing.youtubeUrl.trim() && !previewYtId && (
                  <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
                    Enter a valid YouTube link or 11-character video ID.
                  </p>
                )}
                {previewYtId && (
                  <div className="aspect-video w-full overflow-hidden rounded-lg border border-slate-200 dark:border-zinc-800 bg-black">
                    <iframe
                      src={`https://www.youtube-nocookie.com/embed/${previewYtId}?rel=0`}
                      title="YouTube Preview"
                      className="h-full w-full"
                      allowFullScreen
                    />
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="space-y-1">
                  <label className="text-xs font-medium">Episode #</label>
                  <input
                    type="text"
                    value={editing.episodeNumber}
                    onChange={(e) => setEditing((p) => (p ? { ...p, episodeNumber: e.target.value } : null))}
                    className="h-8 w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#17171B] px-2.5 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium">Category</label>
                  <select
                    value={editing.category}
                    onChange={(e) => setEditing((p) => (p ? { ...p, category: e.target.value } : null))}
                    className="h-8 w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#17171B] px-2 text-xs"
                  >
                    {!PODCAST_TOPICS.some((t) => t === editing.category) && editing.category.trim() && (
                      <option value={editing.category}>{editing.category}</option>
                    )}
                    {PODCAST_TOPICS.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium">Status</label>
                  <select
                    value={editing.status}
                    onChange={(e) =>
                      setEditing((p) => (p ? { ...p, status: e.target.value as WebsitePublishStatus } : null))
                    }
                    className="h-8 w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#17171B] px-2 text-xs"
                  >
                    <option value="published">Published</option>
                    <option value="draft">Draft</option>
                    <option value="archived">Archived</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium">Episode Title</label>
                <input
                  type="text"
                  value={editing.title}
                  onChange={(e) => {
                    const next = e.target.value;
                    setEditing((p) =>
                      p
                        ? {
                            ...p,
                            title: next,
                            slug: p.id ? p.slug : slugifyWebsiteValue(`ep-${p.episodeNumber}-${next}`, "episode"),
                          }
                        : null,
                    );
                  }}
                  className="h-9 w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#17171B] px-3 text-xs"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="space-y-1">
                  <label className="text-xs font-medium">Guest(s)</label>
                  <input
                    type="text"
                    value={editing.guest}
                    onChange={(e) => setEditing((p) => (p ? { ...p, guest: e.target.value } : null))}
                    className="h-8 w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#17171B] px-2.5 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium">Duration</label>
                  <input
                    type="text"
                    value={editing.durationLabel}
                    onChange={(e) => setEditing((p) => (p ? { ...p, durationLabel: e.target.value } : null))}
                    className="h-8 w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#17171B] px-2.5 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium">Published Date Label</label>
                  <input
                    type="text"
                    value={editing.publishedLabel}
                    onChange={(e) => setEditing((p) => (p ? { ...p, publishedLabel: e.target.value } : null))}
                    className="h-8 w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#17171B] px-2.5 text-xs"
                  />
                </div>
              </div>

              <WebsiteMediaField
                label="Thumbnail Override (Optional)"
                value={editing.thumbnailUrl}
                onChange={(url) => setEditing((p) => (p ? { ...p, thumbnailUrl: url } : null))}
                hint="Leave blank or auto-fetched to use YouTube's thumbnail, or upload a custom 16:9 poster."
              />

              <div className="space-y-1">
                <label className="text-xs font-medium">Episode Summary</label>
                <textarea
                  rows={3}
                  value={editing.description}
                  onChange={(e) => setEditing((p) => (p ? { ...p, description: e.target.value } : null))}
                  className="w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#17171B] px-3 py-2 text-xs"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium">Show Notes (Markdown, Optional)</label>
                <textarea
                  rows={3}
                  value={editing.showNotesMarkdown}
                  onChange={(e) => setEditing((p) => (p ? { ...p, showNotesMarkdown: e.target.value } : null))}
                  placeholder="### Key Takeaways&#10;- Cleanroom validation eliminates silent recovery failures"
                  className="w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#17171B] px-3 py-2 font-mono text-xs"
                />
              </div>

              <div className="space-y-2 rounded-lg border border-slate-200 dark:border-zinc-800 p-3">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium">Clickable Video Chapters</label>
                  <button
                    type="button"
                    onClick={() =>
                      setEditing((p) =>
                        p
                          ? {
                              ...p,
                              chapters: [...p.chapters, { timeLabel: "00:00", seconds: 0, title: "Key Topic" }],
                            }
                          : null,
                      )
                    }
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-violet-600 dark:text-violet-400"
                  >
                    <Plus size={12} /> Add Chapter
                  </button>
                </div>
                {editing.chapters.map((ch, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      type="text"
                      value={ch.timeLabel}
                      onChange={(e) => {
                        const t = e.target.value;
                        const secs = parseChapterSeconds(t);
                        setEditing((p) =>
                          p
                            ? {
                                ...p,
                                chapters: p.chapters.map((item, i) =>
                                  i === idx ? { ...item, timeLabel: t, seconds: secs } : item,
                                ),
                              }
                            : null,
                        );
                      }}
                      placeholder="04:12"
                      className="h-7 w-20 rounded border border-slate-200 dark:border-zinc-700 px-2 font-mono text-xs"
                    />
                    <input
                      type="text"
                      value={ch.title}
                      onChange={(e) =>
                        setEditing((p) =>
                          p
                            ? {
                                ...p,
                                chapters: p.chapters.map((item, i) =>
                                  i === idx ? { ...item, title: e.target.value } : item,
                                ),
                              }
                            : null,
                        )
                      }
                      className="h-7 flex-1 rounded border border-slate-200 dark:border-zinc-700 px-2 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setEditing((p) =>
                          p ? { ...p, chapters: p.chapters.filter((_, i) => i !== idx) } : null,
                        )
                      }
                      className="p-1 text-slate-400 hover:text-rose-600"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))}
              </div>

              <label className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={editing.isFeatured}
                  onChange={(e) => setEditing((p) => (p ? { ...p, isFeatured: e.target.checked } : null))}
                />
                Feature as Lead Broadcast in Podcast Hero
              </label>
            </div>

            <footer className="flex items-center justify-end gap-2 border-t border-slate-200 dark:border-zinc-800 px-5 py-3">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="h-8 rounded-lg border border-slate-200 dark:border-zinc-700 px-3 text-xs font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving || !editing.title.trim() || !previewYtId}
                onClick={() => void savePodcast(editing)}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-violet-600 px-4 text-xs font-semibold text-white hover:bg-violet-700 disabled:opacity-50"
              >
                {saving ? <LoaderCircle size={13} className="animate-spin" /> : <CheckCircle2 size={13} />}
                Save Episode
              </button>
            </footer>
          </div>
        </div>
      )}
    </div>
  );
}
