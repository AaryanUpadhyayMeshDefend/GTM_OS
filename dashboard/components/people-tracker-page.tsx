"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { ArrowLeft, Bookmark, ChevronDown, ChevronLeft, ChevronRight, ExternalLink, Heart, ImageOff, Linkedin, MessageCircle, Plus, Repeat2, Save, Search, Tag, Trash2, UsersRound, X } from "lucide-react";
import { useAppShell } from "@/components/app-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  CompactOutreachClaimButton,
  type OutreachLocksController,
  useOutreachLocksMap,
} from "@/components/outreach-lock-badge";
import { matchesKeywords, type MatchMode } from "@/lib/social-search";
import { PET_SPOTLIGHT_RING_CLASS, usePetUrlSync, useWorkspacePetOptional } from "@/components/workspace-pet-context";
import type { CurrentUser } from "@/lib/types";

type PostType = "regular" | "quote" | "article" | "document";
interface TrackedActivity {
  id: string;
  targetUrl: string;
  targetName: string;
  authorName: string;
  authorHeadline: string;
  authorProfileUrl: string;
  authorAvatar: string;
  postType: PostType;
  postedAt: string;
  text: string;
  url: string;
  stats: Record<string, number | undefined>;
  media: unknown;
  article: unknown;
  document: unknown;
  resharedPost: unknown;
  matchedTerms: string[];
  topic: string;
  relevanceReason: string;
}
type Target = { id: string; name: string; profileUrl: string; username: string; lastScrapedAt?: string | null };
const postsPerPage = 50;
const savedPostKey = (profileUrl: string, postId: string) => `${profileUrl}\u001f${postId}`;
type TrackerStatus = {
  llmConfigured: boolean;
  embeddingConfigured: boolean;
  draftingConfigured: boolean;
  draftingBlockers: string[];
  backfillRun: null | { id: string; status: string };
  latestRun: null | { id: string; type: string; status: string; warning: string; error: string | null };
};

async function trackerRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/people-tracker/${path}`, { ...init, cache: "no-store", headers: { ...(init?.body ? { "Content-Type": "application/json" } : {}), ...init?.headers } });
  const text = await response.text();
  let payload: Record<string, unknown> = {};
  try { payload = JSON.parse(text) as Record<string, unknown>; }
  catch { payload = { error: text.slice(0, 240) || `Request failed (${response.status}).` }; }
  if (!response.ok) throw new Error(typeof payload.error === "string" ? payload.error : `Request failed (${response.status}).`);
  return payload as T;
}

function mediaLinks(value: unknown) {
  const media = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const images = Array.isArray(media.images) ? media.images : [];
  const mediaType = typeof media.type === "string" ? media.type.toLowerCase() : "";
  const entries = images.length ? images : /image|photo/.test(mediaType) ? [media] : [];
  return entries.map((image): Record<string, unknown> => image && typeof image === "object" && !Array.isArray(image) ? image as Record<string, unknown> : { url: image })
    .map((image) => ({ url: typeof image.url === "string" ? image.url : "", thumbnail: typeof image.thumbnail === "string" ? image.thumbnail : typeof image.thumbnail_url === "string" ? image.thumbnail_url : "" }))
    .filter((image) => /^https:\/\//i.test(image.url));
}

function objectRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
const avatarTones = ["bg-emerald-100 dark:bg-emerald-500/18 text-emerald-800 dark:text-emerald-300", "bg-blue-100 dark:bg-sky-500/18 text-blue-800 dark:text-sky-300", "bg-amber-100 dark:bg-amber-500/18 text-amber-900 dark:text-amber-200", "bg-red-100 dark:bg-rose-500/18 text-red-800 dark:text-rose-300"];
const typeTone: Record<PostType, string> = {
  regular: "border-slate-200 dark:border-zinc-800 bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300",
  quote: "border-violet-200 dark:border-violet-500/25 bg-violet-50 dark:bg-violet-500/12 text-violet-800 dark:text-violet-300",
  article: "border-blue-200 dark:border-sky-500/25 bg-blue-50 dark:bg-sky-500/12 text-blue-800 dark:text-sky-300",
  document: "border-amber-200 dark:border-amber-500/25 bg-amber-50 dark:bg-amber-500/12 text-amber-900 dark:text-amber-200",
};
const focusClass = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2 motion-reduce:transition-none";

function initials(name: string) {
  return name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase() || "LI";
}

function avatarTone(name: string) {
  return avatarTones[[...initials(name)].reduce((sum, char) => sum + char.charCodeAt(0), 0) % avatarTones.length];
}

function formatPostedAt(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Date unavailable" : new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(date);
}

function parseLinkedInTarget(value: string): Target | null {
  try {
    const url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
    if (!['linkedin.com', 'www.linkedin.com'].includes(url.hostname.toLowerCase()) || !/^\/in\/[a-z0-9_-]+\/?$/i.test(url.pathname)) return null;
    const profileUrl = `https://www.linkedin.com${url.pathname.replace(/\/$/, "")}`;
    const slug = decodeURIComponent(url.pathname.split("/")[2]).replace(/[-_]+/g, " ");
    const name = slug.replace(/\b\p{L}/gu, (letter) => letter.toUpperCase());
    return { id: profileUrl.toLowerCase(), name, profileUrl, username: decodeURIComponent(url.pathname.split("/")[2]).toLowerCase() };
  } catch {
    return null;
  }
}

function TrackerAvatar({ name, src }: { name: string; src: string }) {
  const [failedSrc, setFailedSrc] = useState("");
  const imageSrc = src ? "/api/social-intelligence/linkedin/avatar?url=" + encodeURIComponent(src) : "";
  return <div className={`grid size-10 shrink-0 place-items-center overflow-hidden rounded-full text-sm font-semibold ${avatarTone(name)}`}>
    {imageSrc && failedSrc !== src ? <img src={imageSrc} alt="" loading="lazy" decoding="async" onError={() => setFailedSrc(src)} className="size-full object-cover" /> : initials(name)}
  </div>;
}

function TrackerMediaImage({ url, thumbnail }: { url: string; thumbnail: string }) {
  const sources = [...new Set([thumbnail, url].filter(Boolean))];
  const [sourceIndex, setSourceIndex] = useState(0);
  const source = sources[sourceIndex];
  return <a href={url} target="_blank" rel="noopener noreferrer" aria-label="Open LinkedIn media attachment" className={`grid size-16 shrink-0 place-items-center overflow-hidden rounded-md border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] ${focusClass}`}>
    {source ? <img src={`/api/social-intelligence/linkedin/avatar?url=${encodeURIComponent(source)}`} alt="LinkedIn post attachment" loading="lazy" decoding="async" onError={() => setSourceIndex((index) => index + 1)} className="size-full object-cover" /> : <span className="flex flex-col items-center gap-1 px-1 text-center text-[9px] leading-3 text-slate-500 dark:text-zinc-400"><ImageOff size={16} aria-hidden="true" />Preview unavailable</span>}
  </a>;
}

function TrackedPostCard({ activity, targetUrl, saved, expanded, locksMap, onToggleSaved, onToggleExpanded }: {
  activity: TrackedActivity; targetUrl: string; saved: boolean; expanded: boolean; locksMap: OutreachLocksController; onToggleSaved: () => void; onToggleExpanded: () => void;
}) {
  const metrics = [
    ["Likes", activity.stats.like ?? activity.stats.likes ?? 0],
    ["Support", activity.stats.support ?? 0],
    ["Love", activity.stats.love ?? 0],
    ["Insight", activity.stats.insight ?? 0],
    ["Celebrate", activity.stats.celebrate ?? 0],
    ["Comments", activity.stats.comments ?? 0],
    ["Reposts", activity.stats.reposts ?? 0],
  ] as const;
  const article = activity.article && typeof activity.article === "object" ? activity.article as Record<string, unknown> : {};
  const document = activity.document && typeof activity.document === "object" ? activity.document as Record<string, unknown> : {};
  const reshared = activity.resharedPost && typeof activity.resharedPost === "object" ? activity.resharedPost as Record<string, unknown> : {};
  const resharedAuthor = objectRecord(reshared.author);
  const images = mediaLinks(activity.media);
  const mediaRecord = objectRecord(activity.media);
  const mediaUrl = typeof mediaRecord.url === "string" && /^https:\/\//i.test(mediaRecord.url) ? mediaRecord.url : "";
  const mediaType = typeof mediaRecord.type === "string" ? mediaRecord.type.toLowerCase() : "";
  const petCtx = useWorkspacePetOptional();
  const isSpotlighted = Boolean(petCtx?.highlightedIds.has(activity.id));
  return <article data-pet-entity-id={activity.id} className={`group flex flex-col gap-2 rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-3 transition-colors hover:border-slate-300 dark:hover:border-zinc-700 ${isSpotlighted ? PET_SPOTLIGHT_RING_CLASS : ""}`}>
    <header className="flex items-start gap-3">
      <TrackerAvatar name={activity.authorName} src={activity.authorAvatar} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <div className="flex min-w-0 items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-zinc-100">
            <span className="truncate">{targetUrl ? <a href={targetUrl} target="_blank" rel="noopener noreferrer" className={`rounded-sm hover:underline ${focusClass}`}>{activity.authorName}</a> : activity.authorName}</span>
            {isSpotlighted && (
              <span className="shrink-0 rounded-full bg-[#f2562d] px-1.5 py-0.5 text-[9.5px] font-bold text-white shadow-xs">
                Pet Pick
              </span>
            )}
          </div>
          <span className="flex items-center gap-1.5 text-xs"><span className="inline-flex items-center gap-1 rounded-full border border-blue-200 dark:border-sky-500/25 bg-blue-50 dark:bg-sky-500/12 px-2 py-1 font-medium text-blue-800 dark:text-sky-300"><Linkedin size={13} aria-hidden="true" />LinkedIn</span><time className="text-slate-500 dark:text-zinc-400" dateTime={activity.postedAt}>{formatPostedAt(activity.postedAt)}</time><Badge className={`capitalize ${typeTone[activity.postType]}`}>{activity.postType}</Badge></span>
        </div>
        <p className="mt-1 truncate text-xs text-slate-600 dark:text-zinc-400">{activity.authorHeadline}</p>
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-slate-600 dark:text-zinc-400"><Tag size={13} className="text-yellow-700 dark:text-amber-300" aria-hidden="true" /><span>Topic</span><span title={activity.relevanceReason} className="rounded-full border border-yellow-200 dark:border-amber-500/25 bg-yellow-50 dark:bg-amber-500/12 px-2 py-0.5 font-medium text-yellow-900 dark:text-amber-200">{activity.topic || "Technical / semi-technical"}</span></div>
      </div>
    </header>
    <div className={`text-[13px] leading-5 text-slate-700 dark:text-zinc-300 ${expanded ? "" : "line-clamp-3"}`}>{activity.text}</div>
    {activity.text.length > 210 && <button type="button" onClick={onToggleExpanded} aria-expanded={expanded} className={`mt-1 self-start text-xs font-medium text-slate-900 dark:text-zinc-100 underline-offset-4 hover:underline ${focusClass}`}>{expanded ? "Read less" : "Read more"}</button>}
    {(images.length > 0 || Boolean(mediaUrl) || Boolean(article.url) || Boolean(document.url)) && <div className="mt-3 flex flex-wrap items-center gap-2">
      {images.map((image) => <TrackerMediaImage key={image.url} url={image.url} thumbnail={image.thumbnail} />)}
      {mediaUrl && !images.some((image) => image.url === mediaUrl) && <a href={mediaUrl} target="_blank" rel="noopener noreferrer" className={`inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] px-2 text-xs font-medium text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 ${focusClass}`}><ExternalLink size={13} />Open {mediaType || "media"} attachment</a>}
      {typeof article.url === "string" && /^https:\/\//i.test(article.url) && <a href={article.url} target="_blank" rel="noopener noreferrer" className={`inline-flex h-8 items-center gap-1 rounded-md border border-blue-200 dark:border-sky-500/25 bg-blue-50 dark:bg-sky-500/12 px-2 text-xs font-medium text-blue-800 dark:text-sky-300 hover:bg-blue-100 dark:hover:bg-sky-500/25 ${focusClass}`}><ExternalLink size={13} />{typeof article.title === "string" && article.title ? article.title : "Article attachment"}</a>}
      {typeof document.url === "string" && /^https:\/\//i.test(document.url) && <a href={document.url} target="_blank" rel="noopener noreferrer" className={`inline-flex h-8 items-center gap-1 rounded-md border border-amber-200 dark:border-amber-500/25 bg-amber-50 dark:bg-amber-500/12 px-2 text-xs font-medium text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-500/25 ${focusClass}`}><ExternalLink size={13} />{typeof document.title === "string" && document.title ? document.title : "Document attachment"}</a>}
    </div>}
    {typeof reshared.text === "string" && Boolean(reshared.text) && <details className="mt-3 rounded-md border border-slate-200 dark:border-zinc-800 bg-slate-50 dark:bg-[#17171B] p-2 text-xs text-slate-600 dark:text-zinc-400"><summary className="cursor-pointer font-medium text-slate-700 dark:text-zinc-300">Reshared post{typeof resharedAuthor.name === "string" ? ` by ${resharedAuthor.name}` : ""}</summary><p className="mt-2 whitespace-pre-wrap">{reshared.text}</p></details>}
    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600 dark:text-zinc-400" aria-label="Post engagement counts">
      {metrics.map(([label, value]) => <span key={label} title={label} className={`inline-flex items-center gap-1 rounded-full px-2 py-1 ${label === "Likes" ? "bg-red-50 dark:bg-rose-500/12 text-red-700 dark:text-rose-300" : label === "Comments" ? "bg-blue-50 dark:bg-sky-500/12 text-blue-700 dark:text-sky-300" : "bg-slate-100 dark:bg-zinc-800 text-slate-700 dark:text-zinc-300"}`}>
        {label === "Likes" ? <Heart size={12} aria-hidden="true" /> : label === "Comments" ? <MessageCircle size={12} aria-hidden="true" /> : label === "Reposts" ? <Repeat2 size={12} aria-hidden="true" /> : null}{Number(value).toLocaleString()} {label.toLowerCase()}
      </span>)}
    </div>
    <footer className="border-t border-slate-200 dark:border-zinc-800 pt-2"><div className="flex flex-wrap items-center justify-end gap-1.5">
      <CompactOutreachClaimButton
        company={(activity.authorName || activity.targetName).trim()}
        sourceEntityType="people_post"
        sourceEntityId={activity.id}
        locksMap={locksMap}
      />
      {activity.url ? <a href={activity.url} target="_blank" rel="noopener noreferrer" className={`inline-flex h-9 items-center justify-center rounded-md px-3 text-xs font-medium text-blue-800 dark:text-sky-300 hover:bg-blue-50 dark:hover:bg-sky-500/15 ${focusClass}`}><ExternalLink size={14} className="mr-1.5" aria-hidden="true" />View Source</a> : <Button variant="ghost" size="sm" disabled title="LinkedIn post URL unavailable" className="h-9 rounded-md px-3 text-xs"><ExternalLink size={14} />View Source</Button>}
      <Button variant="ghost" size="icon" onClick={onToggleSaved} aria-label={saved ? "Unsave LinkedIn post" : "Save LinkedIn post"} aria-pressed={saved} title={saved ? "Saved" : "Save post"} className={`size-8 rounded-md text-slate-600 dark:text-zinc-400 hover:bg-emerald-50 dark:hover:bg-emerald-500/15 hover:text-emerald-800 ${saved ? "bg-emerald-50 dark:bg-emerald-500/12 text-emerald-700 dark:text-emerald-300" : ""} ${focusClass}`}><Bookmark size={16} strokeWidth={1.5} fill={saved ? "currentColor" : "none"} /></Button>
    </div></footer>
  </article>;
}

export function PeopleTrackerPage({ user }: { user: CurrentUser }) {
  const { setUser } = useAppShell();
  const locksMap = useOutreachLocksMap();
  const [targets, setTargets] = useState<Target[]>([]);
  const [allActivities, setAllActivities] = useState<TrackedActivity[]>([]);
  const [nextPostOffset, setNextPostOffset] = useState(0);
  const [hasMorePosts, setHasMorePosts] = useState(false);
  const [totalStoredPosts, setTotalStoredPosts] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [trackerStatus, setTrackerStatus] = useState<TrackerStatus | null>(null);
  const [dataLoading, setDataLoading] = useState(true);
  const [dataError, setDataError] = useState("");
  const [targetsOpen, setTargetsOpen] = useState(false);
  const [targetFilterOpen, setTargetFilterOpen] = useState(false);
  const [selectedTargetIds, setSelectedTargetIds] = useState<string[] | null>(null);
  const targetFilterRef = useRef<HTMLDivElement>(null);
  const [keyword, setKeyword] = useState("");
  const [excludeKeyword, setExcludeKeyword] = useState("");
  const [appliedExcludeKeyword, setAppliedExcludeKeyword] = useState("");
  const [excludeOpen, setExcludeOpen] = useState(false);
  const [applyingExclude, setApplyingExclude] = useState(false);
  const [matchMode, setMatchMode] = useState<MatchMode>("any");
  const [profileUrl, setProfileUrl] = useState("");
  const [targetError, setTargetError] = useState("");
  const [targetSaving, setTargetSaving] = useState(false);
  const [backfillStarting, setBackfillStarting] = useState(false);
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [savedPostKeys, setSavedPostKeys] = useState<Set<string>>(() => new Set());
  const [postToSave, setPostToSave] = useState<TrackedActivity | null>(null);
  const [saveNote, setSaveNote] = useState("");
  const [saveError, setSaveError] = useState("");
  const [savingPost, setSavingPost] = useState(false);

  useEffect(() => setUser(user), [setUser, user]);
  function postsPath(offset: number, excluded = appliedExcludeKeyword, pinIdsParam?: string) {
    const params = new URLSearchParams({ limit: "200", offset: String(offset) });
    if (excluded.trim()) params.set("exclude", excluded.trim());
    const rawPins =
      pinIdsParam ??
      (typeof window !== "undefined"
        ? (() => {
            const sp = new URLSearchParams(window.location.search);
            return Array.from(
              new Set([sp.get("postId") || "", ...(sp.get("highlight") || "").split(",")].map((s) => s.trim()).filter(Boolean)),
            )
              .slice(0, 12)
              .join(",");
          })()
        : "");
    if (rawPins.trim() && offset === 0) params.set("pin_ids", rawPins.trim());
    return `posts?${params.toString()}`;
  }
  async function loadTrackerData(excluded = appliedExcludeKeyword) {
    setDataError("");
    const [targetData, postData, statusData, savedData] = await Promise.all([
      trackerRequest<{ targets: Target[] }>("targets"),
      trackerRequest<{ posts: TrackedActivity[]; nextOffset: number; total: number; hasMore: boolean }>(postsPath(0, excluded)),
      trackerRequest<TrackerStatus>("status"),
      trackerRequest<{ savedPosts: Array<{ profileUrl: string; postId: string }> }>("saved"),
    ]);
    setTargets(targetData.targets);
    setAllActivities(postData.posts);
    setNextPostOffset(postData.nextOffset);
    setTotalStoredPosts(postData.total);
    setHasMorePosts(postData.hasMore);
    setTrackerStatus(statusData);
    setSavedPostKeys(new Set(savedData.savedPosts.map(({ profileUrl, postId }) => savedPostKey(profileUrl, postId))));
  }
  useEffect(() => {
    let alive = true;
    void loadTrackerData().catch((error: unknown) => { if (alive) setDataError(error instanceof Error ? error.message : "Could not load People Tracker data."); })
      .finally(() => { if (alive) setDataLoading(false); });
    return () => { alive = false; };
  }, []);
  useEffect(() => {
    if (!trackerStatus?.latestRun || !["QUEUED", "RUNNING"].includes(trackerStatus.latestRun.status)) return;
    let alive = true;
    const timer = window.setInterval(() => {
      void trackerRequest<TrackerStatus>("status").then(async (status) => {
        if (!alive) return;
        setTrackerStatus(status);
        if (status.latestRun && !["QUEUED", "RUNNING"].includes(status.latestRun.status)) {
          const [targetData, postData] = await Promise.all([trackerRequest<{ targets: Target[] }>("targets"), trackerRequest<{ posts: TrackedActivity[]; nextOffset: number; total: number; hasMore: boolean }>(postsPath(0))]);
          if (alive) { setTargets(targetData.targets); setAllActivities(postData.posts); setNextPostOffset(postData.nextOffset); setTotalStoredPosts(postData.total); setHasMorePosts(postData.hasMore); }
        }
      }).catch((error: unknown) => { if (alive) setDataError(error instanceof Error ? error.message : "Could not refresh collection status."); });
    }, 7000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [trackerStatus?.latestRun?.status]);
  useEffect(() => {
    if (!targetFilterOpen) return;
    const closeOnPointerDown = (event: PointerEvent) => {
      if (!targetFilterRef.current?.contains(event.target as Node)) setTargetFilterOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setTargetFilterOpen(false);
    };
    document.addEventListener("pointerdown", closeOnPointerDown);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnPointerDown);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [targetFilterOpen]);

  const petCtx = useWorkspacePetOptional();
  const highlightedIdsSet = petCtx?.highlightedIds;

  usePetUrlSync((sp) => {
    const q = (sp.get("q") || "").trim();
    const postIdParam = (sp.get("postId") || "").trim();
    const hl = (sp.get("highlight") || "").trim();
    const pinList = Array.from(
      new Set([postIdParam, ...hl.split(",")].map((s) => s.trim()).filter(Boolean)),
    ).slice(0, 12);
    if (q) {
      setKeyword(q);
    } else if (pinList.length > 0) {
      setKeyword("");
      setFromDate("");
      setToDate("");
      setSelectedTargetIds(null);
      setExcludeKeyword("");
      setAppliedExcludeKeyword("");
    }
    if (pinList.length > 0) {
      setCurrentPage(1);
      const expandTarget = postIdParam || pinList[0];
      setExpandedIds((prev) => new Set([...prev, expandTarget]));
      const missing = pinList.some((id) => !allActivities.some((a) => a.id === id));
      if (missing) {
        void trackerRequest<{ posts: TrackedActivity[]; nextOffset: number; total: number; hasMore: boolean }>(
          postsPath(0, "", pinList.join(",")),
        )
          .then((postData) => {
            setAllActivities(postData.posts);
            setNextPostOffset(postData.nextOffset);
            setTotalStoredPosts(postData.total);
            setHasMorePosts(postData.hasMore);
          })
          .catch(() => {});
      }
    }
  });

  const activities = useMemo(() => {
    const base = allActivities.filter((activity) => {
      const day = activity.postedAt.slice(0, 10);
      const targetIds = selectedTargetIds ?? targets.map((item) => item.id);
      return targetIds.includes(activity.targetUrl)
        && (!fromDate || day >= fromDate)
        && (!toDate || day <= toDate)
        && matchesKeywords(activity.text, keyword, matchMode);
    });
    if (!highlightedIdsSet || highlightedIdsSet.size === 0) return base;
    return [
      ...base.filter((a) => highlightedIdsSet.has(a.id)),
      ...base.filter((a) => !highlightedIdsSet.has(a.id)),
    ];
  }, [allActivities, fromDate, keyword, matchMode, selectedTargetIds, targets, toDate, highlightedIdsSet]);
  const pageCount = Math.max(1, Math.ceil(activities.length / postsPerPage));
  const visibleActivities = activities.slice((currentPage - 1) * postsPerPage, currentPage * postsPerPage);
  useEffect(() => setCurrentPage(1), [fromDate, keyword, matchMode, selectedTargetIds, targets, toDate]);

  async function addTarget(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const target = parseLinkedInTarget(profileUrl.trim());
    if (!target) { setTargetError("Enter a valid linkedin.com/in/ profile URL."); return; }
    setTargetSaving(true);
    try {
      const result = await trackerRequest<{ target: Target }>("targets", { method: "POST", body: JSON.stringify({ profileUrl: target.profileUrl }) });
      setTargets((current) => [...current.filter((item) => item.id !== result.target.id), result.target]);
      setProfileUrl("");
      setTargetError("");
    } catch (error) { setTargetError(error instanceof Error ? error.message : "Target could not be added."); }
    finally { setTargetSaving(false); }
  }

  async function removeTarget(target: Target) {
    try {
      await trackerRequest("targets", { method: "DELETE", body: JSON.stringify({ profileUrl: target.profileUrl }) });
      const remainingTargets = targets.filter((item) => item.id !== target.id);
      setTargets(remainingTargets);
      setSelectedTargetIds((current) => {
        if (!current) return null;
        const next = current.filter((id) => id !== target.id);
        return next.length && next.length < remainingTargets.length ? next : null;
      });
    } catch (error) { setTargetError(error instanceof Error ? error.message : "Target could not be removed."); }
  }

  async function startBackfill() {
    setBackfillStarting(true);
    setDataError("");
    try {
      await trackerRequest("backfill", { method: "POST", body: "{}" });
      await loadTrackerData();
    } catch (error) { setDataError(error instanceof Error ? error.message : "The three-month import could not start."); }
    finally { setBackfillStarting(false); }
  }

  async function retryDailyCollection() {
    setBackfillStarting(true);
    setDataError("");
    try {
      await trackerRequest("retry-daily", { method: "POST", body: "{}" });
      await loadTrackerData();
    } catch (error) { setDataError(error instanceof Error ? error.message : "Could not retry the daily collection."); }
    finally { setBackfillStarting(false); }
  }

  async function loadMorePosts() {
    setLoadingMore(true);
    try {
      const page = await trackerRequest<{ posts: TrackedActivity[]; nextOffset: number; total: number; hasMore: boolean }>(postsPath(nextPostOffset));
      setAllActivities((current) => [...current, ...page.posts]);
      setNextPostOffset(page.nextOffset);
      setTotalStoredPosts(page.total);
      setHasMorePosts(page.hasMore);
    } catch (error) { setDataError(error instanceof Error ? error.message : "Could not load older posts."); }
    finally { setLoadingMore(false); }
  }

  async function applyExcludedKeywords(nextValue = excludeKeyword) {
    setApplyingExclude(true);
    setDataError("");
    try {
      const page = await trackerRequest<{ posts: TrackedActivity[]; nextOffset: number; total: number; hasMore: boolean }>(postsPath(0, nextValue));
      setAllActivities(page.posts);
      setNextPostOffset(page.nextOffset);
      setTotalStoredPosts(page.total);
      setHasMorePosts(page.hasMore);
      setAppliedExcludeKeyword(nextValue.trim());
      setCurrentPage(1);
    } catch (error) {
      setDataError(error instanceof Error ? error.message : "Could not apply excluded words.");
    } finally {
      setApplyingExclude(false);
    }
  }

  async function clearTrackerFilters() {
    setKeyword("");
    setMatchMode("any");
    setSelectedTargetIds(null);
    setFromDate("");
    setToDate("");
    setExcludeKeyword("");
    if (appliedExcludeKeyword) await applyExcludedKeywords("");
  }

  async function toggleSavedPost(activity: TrackedActivity) {
    const key = savedPostKey(activity.targetUrl, activity.id);
    if (savedPostKeys.has(key)) {
      try {
        await trackerRequest("saved", { method: "DELETE", body: JSON.stringify({ profileUrl: activity.targetUrl, postId: activity.id }) });
        setSavedPostKeys((current) => { const next = new Set(current); next.delete(key); return next; });
      } catch (error) { setDataError(error instanceof Error ? error.message : "Could not remove the saved post."); }
      return;
    }
    setPostToSave(activity);
    setSaveNote("");
    setSaveError("");
  }

  async function saveTrackerPost() {
    if (!postToSave) return;
    setSavingPost(true);
    setSaveError("");
    try {
      await trackerRequest("saved", { method: "POST", body: JSON.stringify({ profileUrl: postToSave.targetUrl, postId: postToSave.id, note: saveNote }) });
      setSavedPostKeys((current) => new Set(current).add(savedPostKey(postToSave.targetUrl, postToSave.id)));
      setPostToSave(null);
      setSaveNote("");
    } catch (error) { setSaveError(error instanceof Error ? error.message : "Could not save the post."); }
    finally { setSavingPost(false); }
  }

  function toggleTarget(targetId: string, checked: boolean) {
    setSelectedTargetIds((current) => {
      const allIds = targets.map((target) => target.id);
      const next = current === null
        ? checked ? allIds : allIds.filter((id) => id !== targetId)
        : checked ? [...current, targetId] : current.filter((id) => id !== targetId);
      return next.length === allIds.length ? null : next;
    });
  }

  const latestRun = trackerStatus?.latestRun;
  const failedBackfill = trackerStatus?.backfillRun?.status === "FAILED";
  const backfillExists = Boolean(trackerStatus?.backfillRun && !failedBackfill);
  const collectionRunning = latestRun ? ["QUEUED", "RUNNING"].includes(latestRun.status) : false;
  const backfillLabel = !trackerStatus?.llmConfigured ? "Configure AI gateway to import"
    : trackerStatus.backfillRun?.status === "CAP_REACHED" ? "Import cap reached"
      : failedBackfill ? "Retry failed import"
        : backfillExists ? "Import complete" : "Import last 3 months";

  return <>
    <DialogPrimitive.Root open={targetsOpen} onOpenChange={setTargetsOpen}>
    <section className="min-h-screen bg-[#F9FAFB] dark:bg-[#09090B] px-4 py-5 text-slate-900 dark:text-zinc-100 sm:px-6">
      <div className="mx-auto max-w-[1440px]">
        <header className="mb-5 flex flex-wrap items-end justify-between gap-4 border-b border-slate-200/80 dark:border-zinc-800 pb-4">
          <div>
            <Link href="/social-intelligence" className={`inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-zinc-400 transition-colors hover:text-slate-900 dark:hover:text-zinc-100 ${focusClass}`}><ArrowLeft size={13} aria-hidden="true" />Back to Social Signals</Link>
            <h1 className="mt-1.5 text-[22px] font-semibold tracking-tight text-slate-900 dark:text-zinc-100">People Tracker</h1>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-zinc-400">Executive Activity Monitoring across selected public LinkedIn profiles.</p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={() => setTargetsOpen(true)} className={`h-8.5 rounded-lg border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-3 text-xs ${focusClass}`}><UsersRound size={13} aria-hidden="true" className="text-slate-400 dark:text-zinc-500" />Targets<span className="rounded-full bg-[#EEF2FF] dark:bg-indigo-500/15 px-1.5 py-0.5 text-[10px] font-mono text-[#4F46E5] dark:text-indigo-300">{targets.length}</span></Button>
            <Button onClick={startBackfill} disabled={backfillStarting || collectionRunning || backfillExists || dataLoading || !trackerStatus?.llmConfigured} className="h-8.5 rounded-lg bg-slate-950 dark:bg-white px-3 text-xs text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200 disabled:opacity-50">
              {backfillStarting || trackerStatus?.backfillRun && ["QUEUED", "RUNNING"].includes(trackerStatus.backfillRun.status) ? "Importing…" : backfillLabel}
            </Button>
          </div>
        </header>


        {latestRun && ["QUEUED", "RUNNING", "FAILED"].includes(latestRun.status) && <div className={`mb-3 flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs ${latestRun.status === "FAILED" ? "border-red-200 dark:border-rose-500/25 bg-red-50 dark:bg-rose-500/12 text-red-800 dark:text-rose-300" : "border-blue-200 dark:border-sky-500/25 bg-blue-50 dark:bg-sky-500/12 text-blue-900 dark:text-sky-200"}`} role="status">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{latestRun.type === "backfill" ? "Three-month import" : "Daily collection"}: {latestRun.status.toLowerCase()}</span>
            {latestRun.status === "FAILED" && latestRun.warning && <span>{latestRun.warning}</span>}{latestRun.error && <span>{latestRun.error}</span>}
          </div>
          {latestRun.status === "FAILED" && latestRun.type === "daily" && trackerStatus?.llmConfigured && (
            <Button size="xs" variant="outline" disabled={backfillStarting} onClick={() => void retryDailyCollection()} className="border-red-300 dark:border-rose-500/35 bg-white dark:bg-[#111114] text-red-800 dark:text-rose-300 hover:bg-red-100 dark:hover:bg-rose-500/25">
              {backfillStarting ? "Retrying…" : "Retry daily collection"}
            </Button>
          )}
        </div>}
        {dataError && <p role="alert" className="mb-3 rounded-md border border-red-200 dark:border-rose-500/25 bg-red-50 dark:bg-rose-500/12 px-3 py-2 text-sm text-red-800 dark:text-rose-300">{dataError}</p>}

        <div className="sticky top-14 z-10 rounded-lg border border-slate-200/80 dark:border-zinc-800 bg-white/95 dark:bg-[#111114]/95 p-3 shadow-2xs backdrop-blur lg:top-2">
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative min-w-[220px] flex-1">
              <span className="sr-only">Search post words, separated by commas</span><Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400 dark:text-zinc-500" aria-hidden="true" />
              <input value={keyword} onChange={(event) => setKeyword(event.target.value)} maxLength={300} placeholder="e.g. data, cyber, resilience" aria-label="Search post words, separated by commas" className="h-9 w-full rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] pl-9 pr-3 text-xs text-slate-700 dark:text-zinc-300 outline-none placeholder:text-slate-400 dark:placeholder:text-zinc-500 hover:border-slate-300 dark:hover:border-zinc-700 focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-1" />
            </label>
            <label className="relative min-w-36">
              <span className="sr-only">How search words should match</span><select value={matchMode} onChange={(event) => setMatchMode(event.target.value as MatchMode)} aria-label="How search words should match" className="h-9 w-full appearance-none rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-3 pr-8 text-xs text-slate-700 dark:text-zinc-300 outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-1"><option value="any">Any phrase</option><option value="all">All phrases</option><option value="phrase">Exact phrase</option></select><ChevronDown className="pointer-events-none absolute right-3 top-1/2 size-3.5 -translate-y-1/2 text-slate-500 dark:text-zinc-400" aria-hidden="true" />
            </label>
            <div ref={targetFilterRef} className="relative w-full sm:w-56">
              <Button variant="outline" aria-label="Filter posts by target" aria-expanded={targetFilterOpen} aria-controls="people-target-filter" onClick={() => setTargetFilterOpen((open) => !open)} className={`h-9 w-full justify-between rounded-md px-3 text-sm ${focusClass}`}>
                <span className="truncate">{!selectedTargetIds ? "All Targets" : selectedTargetIds.length === 1 ? targets.find((target) => target.id === selectedTargetIds[0])?.name ?? "1 target" : `${selectedTargetIds.length} targets`}</span><ChevronDown size={14} aria-hidden="true" />
              </Button>
              {targetFilterOpen && <div id="people-target-filter" role="group" aria-label="Select one or more targets" className="absolute left-0 top-[calc(100%+4px)] z-30 max-h-72 w-full overflow-y-auto rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-1 shadow-lg">
                <label className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-2 text-sm font-medium text-slate-800 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800"><input type="checkbox" checked={!selectedTargetIds} onChange={() => setSelectedTargetIds(null)} className="size-4 rounded border-slate-300 dark:border-zinc-700 accent-slate-900 focus-visible:ring-2 focus-visible:ring-slate-900" />All Targets</label>
                <div className="my-1 border-t border-slate-100 dark:border-zinc-800/70" />
                {targets.map((target) => <label key={target.id} className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-2 text-sm text-slate-800 dark:text-zinc-200 hover:bg-slate-100 dark:hover:bg-zinc-800"><input type="checkbox" checked={!selectedTargetIds || selectedTargetIds.includes(target.id)} onChange={(event) => toggleTarget(target.id, event.target.checked)} className="size-4 rounded border-slate-300 dark:border-zinc-700 accent-slate-900 focus-visible:ring-2 focus-visible:ring-slate-900" />{target.name}</label>)}
                <p className="px-2 pb-1 pt-2 text-[11px] text-slate-500 dark:text-zinc-400">Choose one or more people; their posts are combined.</p>
              </div>}
            </div>
            <span className="mx-1 hidden h-8 border-l border-slate-300 dark:border-zinc-700 sm:block" aria-hidden="true" />
            <label className="flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-zinc-400"><span>From</span><input type="date" value={fromDate} max={toDate || undefined} onChange={(event) => setFromDate(event.target.value)} className="h-9 rounded-md border border-slate-300 dark:border-zinc-700 bg-white dark:bg-[#111114] px-2 text-xs text-slate-700 dark:text-zinc-300 outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-1" /></label>
            <label className="flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-zinc-400"><span>To</span><input type="date" value={toDate} min={fromDate || undefined} onChange={(event) => setToDate(event.target.value)} className="h-9 rounded-md border border-slate-300 dark:border-zinc-700 bg-white dark:bg-[#111114] px-2 text-xs text-slate-700 dark:text-zinc-300 outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-1" /></label>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button type="button" aria-expanded={excludeOpen} aria-controls="people-exclude-filter" onClick={() => setExcludeOpen((open) => !open)} className={`inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-zinc-800 hover:text-slate-900 dark:hover:text-zinc-100 ${focusClass}`}>
              Exclude words{appliedExcludeKeyword && <span className="rounded-full bg-slate-200 dark:bg-zinc-700 px-1.5 py-0.5 text-[10px] text-slate-900 dark:text-zinc-100">active</span>}<ChevronDown size={13} className={excludeOpen ? "rotate-180" : ""} aria-hidden="true" />
            </button>
            {excludeOpen && <div id="people-exclude-filter" className="flex min-w-[250px] flex-1 flex-wrap items-center gap-2">
              <label className="min-w-[220px] flex-1"><span className="sr-only">Exclude posts containing these comma-separated phrases</span><input value={excludeKeyword} onChange={(event) => setExcludeKeyword(event.target.value)} maxLength={300} placeholder="Exclude e.g. hiring, congratulations" aria-label="Exclude keywords or phrases, separated by commas" className="h-9 w-full rounded-md border border-slate-300 dark:border-zinc-700 bg-white dark:bg-[#111114] px-3 text-sm text-slate-700 dark:text-zinc-300 outline-none placeholder:text-slate-500 dark:placeholder:text-zinc-500 focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-1" /></label>
              <Button type="button" onClick={() => void applyExcludedKeywords()} disabled={applyingExclude} className="h-9 bg-slate-900 dark:bg-white px-3 text-xs text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200">{applyingExclude ? "Applying…" : "Apply"}</Button>
            </div>}
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm"><span className="font-medium text-slate-900 dark:text-zinc-100">{activities.length} matching posts <span className="font-normal text-slate-500 dark:text-zinc-400">· {allActivities.length} of {totalStoredPosts} loaded</span></span><div className="flex items-center gap-3">{(keyword || selectedTargetIds || fromDate || toDate || excludeKeyword || appliedExcludeKeyword) && <button type="button" onClick={() => void clearTrackerFilters()} className={`text-xs font-medium text-slate-800 dark:text-zinc-200 hover:underline ${focusClass}`}>Clear filters</button>}{activities.length > 0 && <nav aria-label="Post pagination" className="flex items-center gap-2"><Button variant="outline" size="sm" aria-label="Previous posts page" disabled={currentPage === 1} onClick={() => setCurrentPage((page) => Math.max(1, page - 1))} className="size-8 p-0"><ChevronLeft size={15} aria-hidden="true" /></Button><span className="whitespace-nowrap text-xs text-slate-600 dark:text-zinc-400">Page {currentPage} of {pageCount} <span className="text-slate-500 dark:text-zinc-400">· {postsPerPage} per page</span></span><Button variant="outline" size="sm" aria-label="Next posts page" disabled={currentPage >= pageCount} onClick={() => setCurrentPage((page) => Math.min(pageCount, page + 1))} className="size-8 p-0"><ChevronRight size={15} aria-hidden="true" /></Button></nav>}</div></div>
        {dataLoading ? <div className="mt-3 flex min-h-[260px] items-center justify-center rounded-[12px] border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-sm text-slate-600 dark:text-zinc-400">Loading collected profile posts…</div>
          : activities.length ? <div aria-label="Executive activity feed" aria-live="polite" className="mt-3 grid grid-cols-1 gap-2 pr-1">
          {visibleActivities.map((activity) => <TrackedPostCard key={`${activity.targetUrl}:${activity.id}`} activity={activity} targetUrl={activity.authorProfileUrl || activity.targetUrl} saved={savedPostKeys.has(savedPostKey(activity.targetUrl, activity.id))} expanded={expandedIds.has(activity.id)} locksMap={locksMap} onToggleSaved={() => void toggleSavedPost(activity)} onToggleExpanded={() => setExpandedIds((current) => { const next = new Set(current); if (next.has(activity.id)) next.delete(activity.id); else next.add(activity.id); return next; })} />)}
        </div> : <div className="mt-3 flex min-h-[260px] flex-col items-center justify-center rounded-[12px] border border-dashed border-slate-300 dark:border-zinc-700 bg-white dark:bg-[#111114] p-6 text-center"><h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">{dataError ? "Could not load profile posts" : allActivities.length ? "No posts match these filters" : "No relevant profile posts collected yet"}</h2><p className="mt-1 text-xs text-slate-600 dark:text-zinc-400">{allActivities.length ? "Try different words, another target, or a wider date range." : "Start the capped three-month import to collect activity from your tracked profiles."}</p></div>}
        {!dataLoading && hasMorePosts && <div className="mt-4 flex justify-center"><Button variant="outline" disabled={loadingMore} onClick={loadMorePosts} className="h-9 rounded-md px-4 text-sm">{loadingMore ? "Loading…" : `Load older posts (${Math.max(0, totalStoredPosts - allActivities.length)} remaining)`}</Button></div>}
      </div>
    </section>

    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-slate-950/35 dark:bg-black/70" />
      <DialogPrimitive.Content aria-describedby="target-manager-description" className="fixed left-1/2 top-1/2 z-50 max-h-[85vh] w-[calc(100%-2rem)] max-w-xl -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-5 shadow-xl focus:outline-none">
        <div className="flex items-start justify-between gap-4"><div><DialogPrimitive.Title className="text-base font-semibold text-slate-900 dark:text-zinc-100">Tracked targets</DialogPrimitive.Title><DialogPrimitive.Description id="target-manager-description" className="mt-1 text-xs leading-5 text-slate-600 dark:text-zinc-400">Add LinkedIn profiles and manage the targets available in the post filter.</DialogPrimitive.Description></div><DialogPrimitive.Close aria-label="Close target manager" className={`grid size-8 shrink-0 place-items-center rounded-md text-slate-500 dark:text-zinc-400 hover:bg-slate-100 dark:hover:bg-zinc-800 ${focusClass}`}><X size={16} /></DialogPrimitive.Close></div>
        <form onSubmit={addTarget} className="mt-4 flex flex-col gap-2 sm:flex-row">
          <label className="min-w-0 flex-1"><span className="sr-only">LinkedIn profile URL</span><input value={profileUrl} onChange={(event) => { setProfileUrl(event.target.value); setTargetError(""); }} placeholder="linkedin.com/in/johndoe" inputMode="url" autoComplete="url" className="h-9 w-full rounded-md border border-slate-300 dark:border-zinc-700 bg-white dark:bg-[#111114] px-3 text-sm outline-none placeholder:text-slate-500 dark:placeholder:text-zinc-500 focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-1" aria-describedby={targetError ? "target-error" : undefined} /></label>
          <Button type="submit" disabled={targetSaving} className="h-9 bg-slate-900 dark:bg-white text-xs text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200"><Plus size={14} aria-hidden="true" />{targetSaving ? "Adding…" : "Add Target"}</Button>
        </form>
        {targetError && <p id="target-error" role="alert" className="mt-2 text-xs text-red-700 dark:text-rose-300">{targetError}</p>}
        <div className="mt-4 flex items-center justify-between border-b border-slate-200 dark:border-zinc-800 pb-2 text-xs"><span className="font-medium text-slate-800 dark:text-zinc-200">Current targets</span><span className="text-slate-600 dark:text-zinc-400">{targets.length}</span></div>
        <ul className="mt-1 divide-y divide-slate-100 dark:divide-zinc-800/80">
          {targets.map((target) => <li key={target.id} className="flex items-center gap-3 py-2.5"><span className="grid size-8 shrink-0 place-items-center rounded-full bg-slate-100 dark:bg-zinc-800 text-[11px] font-semibold text-slate-700 dark:text-zinc-300">{initials(target.name)}</span><div className="min-w-0 flex-1"><p className="truncate text-sm font-medium text-slate-800 dark:text-zinc-200">{target.name}</p><a href={target.profileUrl} target="_blank" rel="noopener noreferrer" className={`inline-flex items-center gap-1 text-xs text-blue-800 dark:text-sky-300 hover:underline ${focusClass}`}><Linkedin size={12} aria-hidden="true" />Open LinkedIn profile</a></div><button type="button" onClick={() => void removeTarget(target)} aria-label={`Remove ${target.name}`} title="Stop tracking target" className={`grid size-8 place-items-center rounded-md text-slate-500 dark:text-zinc-400 hover:bg-red-50 dark:hover:bg-rose-500/15 hover:text-red-700 dark:hover:text-rose-300 ${focusClass}`}><Trash2 size={14} /></button></li>)}
          {!targets.length && <li className="py-6 text-center text-xs text-slate-600 dark:text-zinc-400">No targets yet. Add a LinkedIn profile above.</li>}
        </ul>
        <p className="mt-3 border-t border-slate-100 dark:border-zinc-800/70 pt-3 text-[11px] text-slate-500 dark:text-zinc-400">Targets are stored in the shared database. Removing one stops future collection and hides its posts; re-adding it restores them.</p>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
    <DialogPrimitive.Root open={Boolean(postToSave)} onOpenChange={(open) => { if (!open && !savingPost) { setPostToSave(null); setSaveError(""); } }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-slate-950/35 dark:bg-black/70" />
        <DialogPrimitive.Content className="fixed left-1/2 top-1/2 z-50 w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-5 shadow-xl outline-none">
          <DialogPrimitive.Title className="text-base font-semibold text-slate-900 dark:text-zinc-100">Save LinkedIn post</DialogPrimitive.Title>
          <DialogPrimitive.Description className="mt-1 line-clamp-2 text-sm text-slate-600 dark:text-zinc-400">Save a separate copy of “{postToSave?.authorName}”’s post to your collection.</DialogPrimitive.Description>
          <label className="mt-4 block text-sm font-medium text-slate-800 dark:text-zinc-200">Note <span className="font-normal text-slate-500 dark:text-zinc-400">(optional)</span>
            <textarea value={saveNote} onChange={(event) => setSaveNote(event.target.value)} maxLength={2000} rows={4} placeholder="Why is this post useful?" className="mt-1.5 w-full resize-y rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-3 py-2 text-sm font-normal text-slate-800 dark:text-zinc-200 outline-none placeholder:text-slate-500 dark:placeholder:text-zinc-500 focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-1" />
          </label>
          {saveError && <p role="alert" className="mt-2 text-xs text-red-700 dark:text-rose-300">{saveError}</p>}
          <div className="mt-4 flex flex-wrap justify-end gap-2 border-t border-slate-100 dark:border-zinc-800/70 pt-4"><Button variant="outline" onClick={() => setPostToSave(null)} disabled={savingPost}>Cancel</Button><Button onClick={() => void saveTrackerPost()} disabled={savingPost} className="min-w-28 bg-slate-900 dark:bg-white text-white dark:text-zinc-950 hover:bg-slate-800 dark:hover:bg-zinc-200">{savingPost ? "Saving…" : <><Save size={14} />Save post</>}</Button></div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  </>;
}
