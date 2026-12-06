"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import {
  CompactOutreachClaimButton,
  type OutreachLocksController,
  useOutreachLocksMap,
} from "@/components/outreach-lock-badge";
import { TeamCollabPanel } from "@/components/team-collab-panel";
import { PET_SPOTLIGHT_RING_CLASS, usePetUrlSync, useWorkspacePetOptional } from "@/components/workspace-pet-context";
import { getMatchedKeywords, type MatchMode } from "@/lib/social-search";
import {
  Bookmark, ChevronDown, ChevronLeft, ChevronRight, Heart, Linkedin,
  LoaderCircle, MessageCircle, PenLine, Save, Search, SearchX, Settings2, Tag,
  Trash2, UsersRound,
} from "lucide-react";

type LinkedInPost = {
  id: string;
  author: string;
  authorHeadline: string;
  authorCompany: string;
  authorProfileUrl: string;
  authorAvatarUrl?: string;
  text: string;
  postUrl: string;
  publishedAt: string;
  keyword: string;
  reactions: number | null;
  likes: number | null;
  comments: number | null;
  hashtags: string[];
  mediaUrls: string[];
};
type DbSearchResponse = { posts?: LinkedInPost[]; resultCount?: number; fetchedCount?: number; earliestPostDate?: string | null; latestPostDate?: string | null; error?: string };
type SavedPost = {
  post: LinkedInPost;
  note: string;
  savedAt: string;
  source?: string;
  savedByOid?: string;
  savedByName?: string;
  visibility?: "team" | "private";
  followUpAt?: string | null;
  isMine?: boolean;
};
type SavedPostsResponse = { savedPosts?: SavedPost[]; savedPost?: SavedPost; error?: string };
type WatchlistGroup = { key: string; label: string; terms: string[] };
type ScanStatus = {
  scheduleEnabled: boolean;
  nextRunAt: string | null;
  maxNewPostsPerScan: number;
  latestScan: { run_date: string; status: string; requested_count: number; total_posts: number; new_posts: number; error: string | null; started_at: string; completed_at: string | null } | null;
};
type SortType = "date_posted" | "likes" | "comments";

const designTokens = {
  "--social-canvas": "#f8fafc",
  "--social-brand": "#0f172a",
  "--social-brand-hover": "#1e293b",
  "--social-brand-soft": "#f1f5f9",
  "--social-radius-control": "8px",
  "--social-radius-card": "10px",
  "--social-radius-pill": "999px",
  "--social-shadow-hover": "0 6px 20px rgb(15 23 42 / 0.06)",
} as CSSProperties;
const controlClass = "h-7.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2.5 text-[11.5px] text-slate-700 dark:text-zinc-300 outline-none transition-colors duration-150 hover:border-slate-300 dark:hover:border-zinc-700 focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50";
const focusClass = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-2 motion-reduce:transition-none";
const avatarTones = ["bg-emerald-100 dark:bg-emerald-500/18 text-emerald-800 dark:text-emerald-300", "bg-blue-100 dark:bg-sky-500/18 text-blue-800 dark:text-sky-300", "bg-amber-100 dark:bg-amber-500/18 text-amber-900 dark:text-amber-200", "bg-red-100 dark:bg-rose-500/18 text-red-800 dark:text-rose-300"];
const legacySavedPostsStorageKey = "meshdefend-social-intelligence-saved";

function getAvatarTone(name: string) {
  const initials = name.split(" ").map((part) => part[0]).join("");
  return avatarTones[[...initials].reduce((sum, char) => sum + char.charCodeAt(0), 0) % avatarTones.length];
}
function getInitials(name: string) {
  return name.split(/\s+/).map((part) => part[0]).join("").replaceAll(".", "").slice(0, 2).toUpperCase() || "LI";
}
function formatDate(value: string) {
  if (!value) return "Date unavailable";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Date unavailable" : new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }).format(date);
}
async function readApiJson<T>(response: Response): Promise<T> {
  try {
    return JSON.parse(await response.text()) as T;
  } catch {
    throw new Error(response.status >= 500
      ? "The backend is unavailable. Check the backend server and database connection."
      : `The server returned an unexpected response (HTTP ${response.status}).`);
  }
}
function sortPosts(posts: LinkedInPost[], sortType: SortType) {
  return [...posts].sort((a, b) => {
    if (sortType === "date_posted") return (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0);
    const score = sortType === "likes" ? (b.likes ?? b.reactions ?? -1) - (a.likes ?? a.reactions ?? -1) : (b.comments ?? -1) - (a.comments ?? -1);
    return score || (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0);
  });
}
function HighlightedText({ text, keywords }: { text: string; keywords: string[] }) {
  const keyword = keywords.find((item) => item && text.toLowerCase().includes(item.toLowerCase()));
  if (!keyword) return text;
  const start = text.toLowerCase().indexOf(keyword.toLowerCase());
  return <>{text.slice(0, start)}<mark className="rounded-[2px] bg-yellow-100 dark:bg-amber-500/18 px-0.5 text-inherit [box-decoration-break:clone]">{text.slice(start, start + keyword.length)}</mark>{text.slice(start + keyword.length)}</>;
}
function PostSkeleton() {
  return <article aria-hidden="true" className="min-h-[260px] animate-pulse rounded-[var(--social-radius-card)] border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-5 motion-reduce:animate-none">
    <div className="flex items-center gap-3"><div className="size-9 rounded-full bg-slate-200 dark:bg-zinc-700" /><div className="flex-1 space-y-2"><div className="h-3 w-1/3 rounded bg-slate-200 dark:bg-zinc-700" /><div className="h-3 w-1/4 rounded bg-slate-100 dark:bg-zinc-800" /></div></div>
    <div className="mt-5 h-4 w-1/2 rounded bg-slate-200 dark:bg-zinc-700" /><div className="mt-4 space-y-2"><div className="h-3 rounded bg-slate-100 dark:bg-zinc-800" /><div className="h-3 w-5/6 rounded bg-slate-100 dark:bg-zinc-800" /><div className="h-3 w-2/3 rounded bg-slate-100 dark:bg-zinc-800" /></div>
    <div className="mt-8 border-t border-slate-100 dark:border-zinc-800/70 pt-3"><div className="ml-auto h-8 w-40 rounded bg-slate-100 dark:bg-zinc-800" /></div>
  </article>;
}

function AuthorAvatar({ name, src }: { name: string; src?: string }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const imageSrc = src ? "/api/social-intelligence/linkedin/avatar?url=" + encodeURIComponent(src) : "";
  return <div className={"grid size-10 shrink-0 place-items-center overflow-hidden rounded-full text-sm font-semibold " + getAvatarTone(name)} aria-hidden="true">
    {imageSrc && failedSrc !== src ? <img src={imageSrc} alt="" loading="lazy" decoding="async" onError={() => setFailedSrc(src ?? null)} className="size-full object-cover" /> : getInitials(name)}
  </div>;
}

function SocialPostCard({ post, searchKeyword, searchMode, saved, note, expanded, deleting = false, locksMap, onToggleSaved, onToggleExpanded, onDelete }: {
  post: LinkedInPost; searchKeyword: string; searchMode: MatchMode; saved: boolean; note?: string; expanded: boolean; deleting?: boolean; locksMap: OutreachLocksController; onToggleSaved: () => void; onToggleExpanded: () => void; onDelete?: () => void;
}) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const [isClamped, setIsClamped] = useState(false);
  const [collabOpen, setCollabOpen] = useState(false);
  const petCtx = useWorkspacePetOptional();
  const isSpotlighted = Boolean(petCtx?.highlightedIds.has(post.id));
  const matchedKeywords = getMatchedKeywords([post.text, ...post.hashtags].join(" "), searchKeyword, searchMode);
  const keywords = [...matchedKeywords, ...post.hashtags];
  useEffect(() => {
    const body = bodyRef.current;
    if (!body || expanded) return;
    const check = () => setIsClamped(body.scrollHeight > body.clientHeight + 1);
    check();
    const observer = new ResizeObserver(check);
    observer.observe(body);
    return () => observer.disconnect();
  }, [expanded, post.text]);

  return <article data-pet-entity-id={post.id} className={`group flex h-full min-h-[260px] flex-col rounded-[var(--social-radius-card)] border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-5 transition-[border-color,box-shadow] duration-150 ease-out hover:border-slate-300 dark:hover:border-zinc-700 hover:shadow-[var(--social-shadow-hover)] motion-reduce:transition-none ${isSpotlighted ? PET_SPOTLIGHT_RING_CLASS : ""}`}>
    <header className="flex items-start gap-3">
      <AuthorAvatar name={post.author} src={post.authorAvatarUrl} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <div className="flex min-w-0 items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-zinc-100">
            <span className="truncate">{post.authorProfileUrl ? <a href={post.authorProfileUrl} target="_blank" rel="noreferrer" className={"rounded-sm hover:underline " + focusClass}>{post.author}</a> : post.author}</span>
            {isSpotlighted && (
              <span className="shrink-0 rounded-full bg-[#f2562d] px-1.5 py-0.5 text-[9.5px] font-bold text-white shadow-xs">
                Pet Pick
              </span>
            )}
          </div>
          <span className="flex items-center gap-1.5 text-xs"><span className="inline-flex items-center gap-1 rounded-full border border-blue-200 dark:border-sky-500/25 bg-blue-50 dark:bg-sky-500/12 px-2 py-1 font-medium text-blue-800 dark:text-sky-300"><Linkedin size={13} strokeWidth={1.75} aria-hidden="true" />LinkedIn</span><time className="text-slate-500 dark:text-zinc-400" dateTime={post.publishedAt || undefined}>{formatDate(post.publishedAt)}</time></span>
        </div>
        {(post.authorHeadline || post.authorCompany) && <p className="mt-1 truncate text-xs text-slate-600 dark:text-zinc-400">{[post.authorHeadline, post.authorCompany].filter(Boolean).join(" · ")}</p>}
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-slate-600 dark:text-zinc-400"><Tag size={13} strokeWidth={1.5} aria-hidden="true" className="text-yellow-700 dark:text-amber-300" /><span>Matched</span><span className="rounded-full border border-yellow-200 dark:border-amber-500/25 bg-yellow-50 dark:bg-amber-500/12 px-2 py-0.5 font-medium text-yellow-900 dark:text-amber-200">{matchedKeywords.join(", ") || searchKeyword || "LinkedIn search"}</span></div>
      </div>
    </header>
    <div id={"post-body-" + post.id} ref={bodyRef} className={"mt-3 text-sm leading-[1.5] text-slate-700 dark:text-zinc-300 " + (expanded ? "" : "line-clamp-3")}>
      {post.text.split(/\n+/).filter(Boolean).map((paragraph, index) => <Fragment key={index}>{index > 0 && <><br /><br /></>}<HighlightedText text={paragraph} keywords={keywords} /></Fragment>)}
    </div>
    {note && <p className="mt-3 rounded-md border border-yellow-200 dark:border-amber-500/25 bg-yellow-50 dark:bg-amber-500/12 px-3 py-2 text-xs leading-5 text-slate-700 dark:text-zinc-300"><span className="font-semibold text-slate-900 dark:text-zinc-100">Your note:</span> {note}</p>}
    {(expanded || isClamped) && <button type="button" onClick={onToggleExpanded} aria-expanded={expanded} aria-controls={"post-body-" + post.id} className={"mt-1 self-start text-xs font-medium text-slate-900 dark:text-zinc-100 underline-offset-4 hover:underline " + focusClass}>{expanded ? "Read less" : "Read more"}</button>}
    {(post.likes !== null || post.reactions !== null || post.comments !== null || post.hashtags.length > 0 || post.mediaUrls.length > 0) && <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 dark:text-zinc-400">
      {post.likes !== null ? <span className="inline-flex items-center gap-1 rounded-full bg-red-50 dark:bg-rose-500/12 px-2 py-1 text-red-700 dark:text-rose-300"><Heart size={13} strokeWidth={1.75} aria-hidden="true" />{post.likes.toLocaleString()} likes</span> : post.reactions !== null && <span className="inline-flex items-center gap-1 rounded-full bg-red-50 dark:bg-rose-500/12 px-2 py-1 text-red-700 dark:text-rose-300"><Heart size={13} strokeWidth={1.75} aria-hidden="true" />{post.reactions.toLocaleString()} reactions</span>}
      {post.comments !== null && <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 dark:bg-sky-500/12 px-2 py-1 text-blue-700 dark:text-sky-300"><MessageCircle size={13} strokeWidth={1.75} aria-hidden="true" />{post.comments.toLocaleString()} comments</span>}
      {post.mediaUrls.map((url, index) => <a key={url} href={url} target="_blank" rel="noopener noreferrer" className={"text-blue-700 dark:text-sky-300 underline-offset-4 hover:underline " + focusClass}>Attachment {index + 1}</a>)}
      {post.hashtags.slice(0, 3).map((tag) => <span key={tag} className="text-blue-700 dark:text-sky-300">#{tag.replace(/^#/, "")}</span>)}
    </div>}
    <footer className="mt-auto pt-3"><div className="mb-3 border-t border-slate-200 dark:border-zinc-800" />
      <div className="flex items-center justify-between gap-2">
        <div>
          {onDelete && <Button variant="ghost" size="sm" onClick={onDelete} disabled={deleting} aria-label={"Delete LinkedIn post by " + post.author} title="Remove post from database" className={"h-8 gap-1.5 rounded-[var(--social-radius-control)] px-2.5 text-xs font-medium text-slate-500 dark:text-zinc-400 hover:bg-rose-50 dark:hover:bg-rose-500/15 hover:text-rose-700 " + focusClass}>{deleting ? <LoaderCircle size={13} className="animate-spin motion-reduce:animate-none" /> : <Trash2 size={14} strokeWidth={1.6} />}{deleting ? "Deleting…" : "Delete"}</Button>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <CompactOutreachClaimButton
            company={post.authorCompany?.trim() || post.author.trim()}
            sourceEntityType="linkedin_post"
            sourceEntityId={post.id}
            locksMap={locksMap}
          />
          <button
            type="button"
            onClick={() => setCollabOpen((v) => !v)}
            className={`inline-flex h-8 cursor-pointer items-center gap-1 rounded-[var(--social-radius-control)] border px-2.5 text-xs font-medium transition ${
              collabOpen
                ? "border-indigo-200 dark:border-indigo-500/30 bg-[#EEF2FF] dark:bg-indigo-500/15 text-[#4F46E5] dark:text-indigo-300"
                : "border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] text-slate-600 dark:text-zinc-400 hover:bg-slate-50 dark:hover:bg-zinc-900"
            }`}
          >
            Team Notes
          </button>
          {post.postUrl ? <a href={post.postUrl} target="_blank" rel="noopener noreferrer" aria-label={"Open LinkedIn post by " + post.author} className={"inline-flex h-9 items-center justify-center rounded-[var(--social-radius-control)] px-3 text-xs font-medium text-blue-800 dark:text-sky-300 hover:bg-blue-50 dark:hover:bg-sky-500/15 " + focusClass}>View</a> : <Button variant="ghost" size="sm" disabled title="LinkedIn post URL unavailable" className="h-9 rounded-[var(--social-radius-control)] px-3 text-xs">View</Button>}
          <Button variant="ghost" size="icon" onClick={onToggleSaved} aria-label={saved ? "Unsave LinkedIn post" : "Save LinkedIn post"} aria-pressed={saved} title={saved ? "Saved" : "Save post"} className={"size-8 rounded-[var(--social-radius-control)] text-slate-600 dark:text-zinc-400 hover:bg-emerald-50 dark:hover:bg-emerald-500/15 hover:text-emerald-800 " + (saved ? "bg-[var(--social-brand-soft)] text-[var(--social-brand)] " : "") + focusClass}><Bookmark size={16} strokeWidth={1.5} fill={saved ? "currentColor" : "none"} /></Button>
        </div>
      </div>
      {collabOpen && (
        <div className="mt-3">
          <TeamCollabPanel
            entityType="linkedin_post"
            entityId={post.id}
            itemTitle={`${post.author}: ${post.text.slice(0, 80)}`}
            linkUrl="/social-intelligence"
          />
        </div>
      )}
    </footer>
  </article>;
}

export function SocialIntelligencePage({ loading: initialLoading = false }: { loading?: boolean } = {}) {
  const locksMap = useOutreachLocksMap();
  const [keyword, setKeyword] = useState("");
  const [excludeKeyword, setExcludeKeyword] = useState("");
  const [excludeOpen, setExcludeOpen] = useState(false);
  const [groupKey, setGroupKey] = useState("all");
  const [watchlists, setWatchlists] = useState<WatchlistGroup[]>([]);
  const [scanStatus, setScanStatus] = useState<ScanStatus | null>(null);
  const [matchMode, setMatchMode] = useState<MatchMode>("any");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [availableDateRange, setAvailableDateRange] = useState({ earliest: "", latest: "" });
  const [sortType, setSortType] = useState<SortType>("likes");
  const [limit, setLimit] = useState(30);
  const [minLikes, setMinLikes] = useState("");
  const [posts, setPosts] = useState<LinkedInPost[]>([]);
  const [resultCount, setResultCount] = useState(0);
  const [fetchedCount, setFetchedCount] = useState(0);
  const [searchedKeyword, setSearchedKeyword] = useState("");
  const [searchedMatchMode, setSearchedMatchMode] = useState<MatchMode>("any");
  const [searchedGroupKey, setSearchedGroupKey] = useState("all");
  const [loading, setLoading] = useState(initialLoading);
  const [pageNumber, setPageNumber] = useState(1);
  const [error, setError] = useState("");
  const [savedPosts, setSavedPosts] = useState<SavedPost[]>([]);
  const [showSaved, setShowSaved] = useState(false);
  const [savedScope, setSavedScope] = useState<"team" | "my">("team");
  const [saveVisibility, setSaveVisibility] = useState<"team" | "private">("team");
  const [saveFollowUpDays, setSaveFollowUpDays] = useState<string>("");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [keywordManagerOpen, setKeywordManagerOpen] = useState(false);
  const [draftWatchlists, setDraftWatchlists] = useState<WatchlistGroup[]>([]);
  const [savingWatchlists, setSavingWatchlists] = useState(false);
  const [watchlistError, setWatchlistError] = useState("");
  const [postToSave, setPostToSave] = useState<LinkedInPost | null>(null);
  const [saveNote, setSaveNote] = useState("");
  const [saveError, setSaveError] = useState("");
  const [savingPost, setSavingPost] = useState(false);
  const [deletingPostId, setDeletingPostId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string[]>([]);
  const petCtx = useWorkspacePetOptional();
  const initialMountHandledRef = useRef(false);
  const latestScan = scanStatus?.latestScan;
  useEffect(() => {
    let active = true;
    const sp = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : new URLSearchParams();
    const urlQ = (sp.get("q") || sp.get("keyword") || "").trim();
    const urlFrom = sp.get("from") || sp.get("from_date") || "";
    const urlTo = sp.get("to") || sp.get("to_date") || "";
    const urlView = sp.get("view") || "";
    const urlPostId = sp.get("postId") || "";
    const urlHighlight = sp.get("highlight") || "";

    if (urlQ) {
      setKeyword(urlQ);
      setSearchedKeyword(urlQ);
    }
    if (urlFrom) setFromDate(urlFrom);
    if (urlTo) setToDate(urlTo);
    if (urlView === "saved") setShowSaved(true);
    if (urlView === "approachable") setSortType("date_posted");
    if (urlPostId) setExpanded((prev) => [...new Set([...prev, urlPostId])]);

    const pinIds = Array.from(
      new Set([urlPostId, ...urlHighlight.split(",")].map((s) => s.trim()).filter(Boolean)),
    ).slice(0, 12);
    const feedQs = new URLSearchParams({
      count: urlPostId || urlHighlight || urlView === "approachable" ? "120" : "30",
      sort: urlView === "approachable" ? "date_posted" : "likes",
      matchMode: "any",
      group: "all",
    });
    if (pinIds.length > 0) feedQs.set("pin_ids", pinIds.join(","));
    if (urlQ) feedQs.set("keyword", urlQ);
    if (urlFrom) feedQs.set("from_date", urlFrom);
    if (urlTo) feedQs.set("to_date", urlTo);

    async function loadDashboardData() {
      setLoading(true);
      try {
        const [watchlistResponse, statusResponse, feedResponse, savedResponse] = await Promise.all([
          fetch("/api/social-intelligence/linkedin/watchlists", { cache: "no-store" }),
          fetch("/api/social-intelligence/linkedin/status", { cache: "no-store" }),
          fetch(`/api/social-intelligence/linkedin/posts?${feedQs.toString()}`, { cache: "no-store" }),
          fetch("/api/social-intelligence/linkedin/saved", { cache: "no-store" }),
        ]);
        const [watchlistData, statusData, feedData, savedData] = await Promise.all([
          readApiJson<{ groups?: WatchlistGroup[]; error?: string }>(watchlistResponse),
          readApiJson<ScanStatus & { error?: string }>(statusResponse),
          readApiJson<DbSearchResponse>(feedResponse),
          readApiJson<SavedPostsResponse>(savedResponse),
        ]);
        if (!active) return;
        if (!watchlistResponse.ok) throw new Error(watchlistData.error || "Could not load saved topics.");
        if (!statusResponse.ok) throw new Error(statusData.error || "Could not load scheduled scan status.");
        if (!feedResponse.ok) throw new Error(feedData.error || "Could not load posts from the database.");
        setWatchlists(watchlistData.groups ?? []);
        setScanStatus(statusData);
        setPosts(feedData.posts ?? []);
        setResultCount(feedData.resultCount ?? 0);
        setFetchedCount(feedData.fetchedCount ?? 0);
        setAvailableDateRange({ earliest: feedData.earliestPostDate ?? "", latest: feedData.latestPostDate ?? "" });
        if (savedResponse.ok) {
          let loadedSavedPosts = savedData.savedPosts ?? [];
          try {
            const stored: unknown = JSON.parse(window.localStorage.getItem(legacySavedPostsStorageKey) || "[]");
            const legacyIds = Array.isArray(stored) ? [...new Set(stored.filter((id): id is string => typeof id === "string" && id.length > 0 && id.length <= 2048))] : [];
            const legacyBatches: string[][] = [];
            let batch: string[] = [];
            for (const id of legacyIds) {
              const candidate = [...batch, id];
              if (batch.length && (candidate.length > 500 || new TextEncoder().encode(JSON.stringify({ postIds: candidate })).length > 12_000)) {
                legacyBatches.push(batch);
                batch = [id];
              } else batch = candidate;
            }
            if (batch.length) legacyBatches.push(batch);
            for (const postIds of legacyBatches) {
              const response = await fetch("/api/social-intelligence/linkedin/saved/import", {
                method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ postIds }),
              });
              const imported = await readApiJson<SavedPostsResponse>(response);
              if (!response.ok) throw new Error(imported.error || "Could not restore browser-saved posts.");
              loadedSavedPosts = imported.savedPosts ?? loadedSavedPosts;
            }
            if (Array.isArray(stored)) window.localStorage.removeItem(legacySavedPostsStorageKey);
          } catch (cause) {
            setError(cause instanceof Error ? cause.message : "Could not restore browser-saved posts.");
          }
          if (active) setSavedPosts(loadedSavedPosts);
        } else setError(savedData.error || "Could not load your saved posts.");
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : "Could not load the Social Intelligence feed.");
      } finally {
        if (active) setLoading(false);
      }
    }
    void loadDashboardData();
    return () => { active = false; };
  }, []);

  usePetUrlSync((sp) => {
    if (!initialMountHandledRef.current) {
      initialMountHandledRef.current = true;
      return;
    }
    const urlQ = (sp.get("q") || sp.get("keyword") || "").trim();
    const urlFrom = sp.get("from") || sp.get("from_date") || "";
    const urlTo = sp.get("to") || sp.get("to_date") || "";
    const urlView = sp.get("view") || "";
    const urlPostId = sp.get("postId") || "";
    const urlHighlight = sp.get("highlight") || "";
    if (!urlQ && !urlFrom && !urlTo && !urlView && !urlPostId && !urlHighlight) return;

    setKeyword(urlQ);
    setSearchedKeyword(urlQ);
    setFromDate(urlFrom);
    setToDate(urlTo);
    setMinLikes("");
    setExcludeKeyword("");
    setSearchedMatchMode("any");
    setSearchedGroupKey("all");
    setShowSaved(urlView === "saved");
    if (urlView === "approachable") setSortType("date_posted");
    if (urlPostId) setExpanded((prev) => [...new Set([...prev, urlPostId])]);
    setPageNumber(1);

    if (urlView !== "saved") {
      const pinIds = Array.from(
        new Set([urlPostId, ...urlHighlight.split(",")].map((s) => s.trim()).filter(Boolean)),
      ).slice(0, 12);
      const qs = new URLSearchParams({
        keyword: urlQ,
        matchMode: "any",
        from_date: urlFrom,
        to_date: urlTo,
        sort: urlView === "approachable" ? "date_posted" : sortType,
        count: "120",
        group: "all",
        exclude: "",
      });
      if (pinIds.length > 0) qs.set("pin_ids", pinIds.join(","));
      setLoading(true);
      void fetch(`/api/social-intelligence/linkedin/posts?${qs.toString()}`, { cache: "no-store" })
        .then((r) => readApiJson<DbSearchResponse>(r).then((d) => ({ ok: r.ok, d })))
        .then(({ ok, d }) => {
          if (ok && Array.isArray(d.posts)) {
            setPosts(d.posts);
            setResultCount(d.resultCount ?? 0);
            setFetchedCount(d.fetchedCount ?? 0);
          }
        })
        .catch(() => {})
        .finally(() => setLoading(false));
    }
  });

  const savedIds = useMemo(() => new Set(savedPosts.map(({ post }) => post.id)), [savedPosts]);
  const highlightedIdsSet = petCtx?.highlightedIds;
  const visiblePosts = useMemo(() => {
    const base = sortPosts(
      posts.filter((post) =>
        minLikes === "" || ((post.likes ?? post.reactions) !== null && (post.likes ?? post.reactions)! >= Number(minLikes)),
      ),
      sortType,
    );
    if (!highlightedIdsSet || highlightedIdsSet.size === 0) return base;
    return [
      ...base.filter((p) => highlightedIdsSet.has(p.id)),
      ...base.filter((p) => !highlightedIdsSet.has(p.id)),
    ];
  }, [posts, minLikes, sortType, highlightedIdsSet]);
  const displayPosts = showSaved ? savedPosts.map(({ post }) => post) : visiblePosts;
  const resultPageCount = Math.max(1, Math.ceil(displayPosts.length / 50));
  const currentResultPage = Math.min(pageNumber, resultPageCount);
  const pagePosts = displayPosts.slice((currentResultPage - 1) * 50, currentResultPage * 50);
  const filtersActive = minLikes !== "" || fromDate !== "" || toDate !== "" || excludeKeyword.trim() !== "";
  const clearFilters = () => { setMinLikes(""); setFromDate(""); setToDate(""); setExcludeKeyword(""); void runSearch({ minLikes: "", fromDate: "", toDate: "", excludeKeyword: "" }); };
  const toggleExpanded = (id: string) => setExpanded((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);

  async function runSearch(overrides: { minLikes?: string; fromDate?: string; toDate?: string; excludeKeyword?: string } = {}) {
    const searchTerm = keyword.trim();
    const selectedMinLikes = overrides.minLikes ?? minLikes;
    const selectedFromDate = overrides.fromDate ?? fromDate;
    const selectedToDate = overrides.toDate ?? toDate;
    const selectedExcludeKeyword = overrides.excludeKeyword ?? excludeKeyword;
    setLoading(true);
    setError("");
    setSearchedKeyword(searchTerm);
    setSearchedMatchMode(matchMode);
    setSearchedGroupKey(groupKey);
    setPageNumber(1);
    try {
      const parameters = new URLSearchParams({
        keyword: searchTerm,
        matchMode,
        from_date: selectedFromDate,
        to_date: selectedToDate,
        sort: sortType,
        count: String(limit),
        group: groupKey,
        exclude: selectedExcludeKeyword,
      });
      if (selectedMinLikes !== "") parameters.set("min_likes", selectedMinLikes);
      const response = await fetch("/api/social-intelligence/linkedin/posts?" + parameters, { cache: "no-store" });
      const result = await readApiJson<DbSearchResponse>(response);
      if (!response.ok) throw new Error(result.error || "Could not search the collected LinkedIn posts.");
      setPosts(result.posts ?? []);
      setResultCount(result.resultCount ?? 0);
      setFetchedCount(result.fetchedCount ?? 0);
      setAvailableDateRange({ earliest: result.earliestPostDate ?? "", latest: result.latestPostDate ?? "" });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Database search failed.");
    } finally {
      setLoading(false);
    }
  }

  async function removeSaved(postId: string) {
    try {
      const response = await fetch("/api/social-intelligence/linkedin/saved", {
        method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ postId }),
      });
      const result = await readApiJson<{ error?: string }>(response);
      if (!response.ok) throw new Error(result.error || "Could not remove the saved post.");
      setSavedPosts((current) => current.filter(({ post }) => post.id !== postId));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not remove the saved post.");
    }
  }

  async function deleteFeedPost(postId: string) {
    setDeletingPostId(postId);
    setError("");
    try {
      const response = await fetch("/api/social-intelligence/linkedin/posts", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ postId }),
      });
      const result = await readApiJson<{ error?: string }>(response);
      if (!response.ok) throw new Error(result.error || "Could not delete the post from the database.");
      setPosts((current) => current.filter((item) => item.id !== postId));
      setSavedPosts((current) => current.filter(({ post, source }) => post.id !== postId || source === "people-tracker"));
      setResultCount((current) => Math.max(0, current - 1));
      setFetchedCount((current) => Math.max(0, current - 1));
      setExpanded((current) => current.filter((id) => id !== postId));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not delete the post.");
    } finally {
      setDeletingPostId((current) => (current === postId ? null : current));
    }
  }

  async function switchSavedScope(nextScope: "team" | "my") {
    setSavedScope(nextScope);
    try {
      const response = await fetch(`/api/social-intelligence/linkedin/saved?scope=${nextScope}`, {
        cache: "no-store",
      });
      const result = await readApiJson<SavedPostsResponse>(response);
      if (response.ok) setSavedPosts(result.savedPosts ?? []);
    } catch {}
  }

  async function savePost() {
    if (!postToSave) return;
    setSavingPost(true);
    setSaveError("");
    try {
      const followUpAt =
        saveFollowUpDays && Number.isFinite(Number(saveFollowUpDays))
          ? new Date(Date.now() + Number(saveFollowUpDays) * 86_400_000).toISOString()
          : null;
      const response = await fetch("/api/social-intelligence/linkedin/saved", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          postId: postToSave.id,
          note: saveNote,
          visibility: saveVisibility,
          ...(followUpAt ? { followUpAt } : {}),
        }),
      });
      const result = await readApiJson<SavedPostsResponse>(response);
      if (!response.ok || !result.savedPost) throw new Error(result.error || "Could not save the post.");
      const savedPost = result.savedPost;
      setSavedPosts((current) => [savedPost, ...current.filter(({ post }) => post.id !== savedPost.post.id)]);
      setPostToSave(null);
      setSaveNote("");
      setSaveFollowUpDays("");
    } catch (cause) {
      setSaveError(cause instanceof Error ? cause.message : "Could not save the post.");
    } finally {
      setSavingPost(false);
    }
  }

  function editCollectionKeywords() {
    setDraftWatchlists(watchlists.map((group) => ({ ...group, terms: [...group.terms] })));
    setWatchlistError("");
    setSettingsOpen(false);
    setKeywordManagerOpen(true);
  }

  async function saveCollectionKeywords() {
    setSavingWatchlists(true);
    setWatchlistError("");
    try {
      const response = await fetch("/api/social-intelligence/linkedin/watchlists", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ groups: draftWatchlists.map(({ key, label, terms }) => ({ key, label, terms: terms.filter((term) => term.trim()) })) }),
      });
      const result = await readApiJson<{ groups?: WatchlistGroup[]; error?: string }>(response);
      if (!response.ok || !result.groups) throw new Error(result.error || "Could not update the collection keywords.");
      setWatchlists(result.groups);
      if (groupKey !== "all" && !result.groups.find((group) => group.key === groupKey)?.terms.length) setGroupKey("all");
      setKeywordManagerOpen(false);
    } catch (cause) {
      setWatchlistError(cause instanceof Error ? cause.message : "Could not update the collection keywords.");
    } finally {
      setSavingWatchlists(false);
    }
  }

  return <section style={designTokens} className="flex flex-col bg-[#F9FAFB] dark:bg-[#09090B] px-3 py-2.5 text-slate-900 dark:text-zinc-100 sm:px-5 sm:py-3 lg:h-screen lg:overflow-hidden">
    <div className="mx-auto flex w-full max-w-[1620px] min-h-0 flex-1 flex-col gap-2.5">
      {/* COMPACT SINGLE-ROW EXECUTIVE HEADER (Main Card covers 80%+) */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 dark:border-zinc-800 pb-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1
            title={showSaved ? "Your saved LinkedIn posts and notes." : "Browse collected public LinkedIn posts and monitor engagement signals."}
            className="text-[15px] font-semibold tracking-tight text-slate-900 dark:text-zinc-100"
          >
            Social Signals
          </h1>

          <span aria-hidden="true" className="hidden h-4 w-px bg-slate-200 dark:bg-zinc-800 sm:block" />

          <nav aria-label="Social Signals Views" className="flex flex-wrap items-center gap-1 text-xs">
            <button
              type="button"
              onClick={() => {
                setShowSaved(false);
                setPageNumber(1);
              }}
              className={`inline-flex h-7.5 cursor-pointer items-center rounded-lg border px-2.5 text-xs font-medium transition-colors ${
                !showSaved
                  ? "border-indigo-200/90 bg-[#EEF2FF] text-[#4F46E5] dark:border-indigo-500/35 dark:bg-indigo-500/15 dark:text-indigo-300"
                  : "border-transparent text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-zinc-400 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-100"
              }`}
            >
              Feed
            </button>
            <button
              type="button"
              onClick={() => {
                setShowSaved(true);
                setPageNumber(1);
              }}
              className={`inline-flex h-7.5 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors ${
                showSaved
                  ? "border-indigo-200/90 bg-[#EEF2FF] text-[#4F46E5] dark:border-indigo-500/35 dark:bg-indigo-500/15 dark:text-indigo-300"
                  : "border-transparent text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-zinc-400 dark:hover:bg-zinc-800/80 dark:hover:text-zinc-100"
              }`}
            >
              <Bookmark size={12} />
              <span>Saved ({savedPosts.length})</span>
            </button>
          </nav>

          {!showSaved && (
            <span
              title={latestScan?.completed_at ? "Last collection " + formatDate(latestScan.completed_at) : undefined}
              className="hidden 2xl:inline-flex items-center gap-1.5 rounded-full border border-slate-200/80 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 py-0.5 text-[11px] text-slate-500 dark:text-zinc-400"
            >
              <span className={`size-1.5 rounded-full ${scanStatus?.scheduleEnabled ? "bg-emerald-500" : "bg-slate-300 dark:bg-zinc-700"}`} />
              <span>{fetchedCount} loaded · {resultCount} matching</span>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Link href="/social-intelligence/people-tracker" className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2.5 text-xs font-medium text-slate-700 dark:text-zinc-300 transition-colors hover:border-slate-300 dark:hover:border-zinc-700 hover:bg-slate-50 dark:hover:bg-zinc-900 hover:text-slate-900 dark:hover:text-zinc-100 shadow-[0_1px_2px_rgba(15,23,42,0.02)]"><UsersRound size={12.5} aria-hidden="true" className="text-slate-400 dark:text-zinc-500" />People Tracker</Link>
          <Link href="/social-intelligence/tools" className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2.5 text-xs font-medium text-slate-700 dark:text-zinc-300 hover:border-slate-300 dark:hover:border-zinc-700 hover:bg-slate-50 dark:hover:bg-zinc-900 hover:text-slate-900 dark:hover:text-zinc-100 shadow-[0_1px_2px_rgba(15,23,42,0.02)]">Content Workspace</Link>
          <div className="relative flex" onKeyDown={(event) => { if (event.key === "Escape") setSettingsOpen(false); }} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setSettingsOpen(false); }}>
            <Button variant="outline" size="sm" aria-expanded={settingsOpen} onClick={() => setSettingsOpen((open) => !open)} className={"h-8 rounded-r-none rounded-l-md border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2.5 text-xs shadow-2xs " + focusClass}><Settings2 size={13} strokeWidth={1.5} className="text-slate-500 dark:text-zinc-400" />Settings</Button>
            <Button variant="outline" size="icon" aria-label="More settings" aria-expanded={settingsOpen} onClick={() => setSettingsOpen((open) => !open)} className={"h-8 w-7 rounded-l-none rounded-r-md border-l-0 border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] shadow-2xs " + focusClass}><ChevronDown size={12} strokeWidth={1.5} /></Button>
            {settingsOpen && <div role="group" aria-label="Social Intelligence settings" className="absolute right-0 top-9 z-30 w-56 rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-1 shadow-lg">
              <button type="button" disabled={!watchlists.length} onClick={editCollectionKeywords} className="flex w-full items-center gap-2 rounded px-3 py-2 text-left text-xs text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-900 disabled:cursor-not-allowed disabled:opacity-50"><Settings2 size={14} aria-hidden="true" />Manage collection keywords</button>
            </div>}
          </div>
          <Link href="/social-intelligence/create-post" className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-slate-950 dark:bg-white px-3 text-xs font-medium text-white dark:text-zinc-950 transition-colors hover:bg-slate-800 dark:hover:bg-zinc-200 shadow-[0_1px_2px_rgba(15,23,42,0.06)]"><PenLine size={12.5} aria-hidden="true" />Create Post</Link>
        </div>
      </header>

      {error && <div role="alert" className="shrink-0 rounded-md border border-rose-200 dark:border-rose-500/25 bg-rose-50 dark:bg-rose-500/12 px-3 py-1.5 text-xs text-rose-800 dark:text-rose-300">{error}</div>}

      {/* UNIFIED MAIN WORKSPACE CARD (80%+ Viewport Coverage with Internal Scroll) */}
      <div className="flex min-h-[460px] flex-1 flex-col overflow-hidden rounded-xl border border-slate-200/85 dark:border-zinc-800 bg-white dark:bg-[#111114] shadow-[0_1px_2px_rgba(15,23,42,0.03)] lg:min-h-0">
        {/* Compact Filter + Pagination Controls inside Top of Main Card */}
        <div className="shrink-0 space-y-2 border-b border-slate-100 dark:border-zinc-800/80 px-3 py-2">
          {!showSaved ? (
            <form onSubmit={(event) => { event.preventDefault(); void runSearch(); }} className="space-y-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <label className="relative min-w-[200px] flex-1">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-slate-400 dark:text-zinc-500" aria-hidden="true" />
                  <input value={keyword} onChange={(event) => setKeyword(event.target.value)} maxLength={300} className="h-8 w-full rounded-lg border border-slate-200 dark:border-zinc-800 bg-slate-50/70 dark:bg-[#17171B] pl-8 pr-2.5 text-xs text-slate-800 dark:text-zinc-200 outline-none placeholder:text-slate-400 dark:placeholder:text-zinc-500 focus:border-indigo-500 focus:bg-white dark:focus:bg-[#111114]" placeholder="Search keywords (e.g. data, cyber, resilience)..." aria-label="LinkedIn keywords, separated by commas" />
                </label>
                <Button type="submit" disabled={loading} className={"h-8 whitespace-nowrap rounded-lg bg-[var(--social-brand)] px-3 text-xs text-white hover:bg-[var(--social-brand-hover)] " + focusClass}>
                  {loading ? <LoaderCircle size={13} className="animate-spin motion-reduce:animate-none" /> : <Search size={13} />}
                  {loading ? "Searching…" : "Search"}
                </Button>
                <button type="button" aria-expanded={excludeOpen} aria-controls="social-exclude-filter" onClick={() => setExcludeOpen((open) => !open)} className={"inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 text-[11px] font-medium text-slate-600 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-zinc-900 " + focusClass}>
                  Exclude{excludeKeyword.trim() && <span className="rounded-full bg-slate-200 dark:bg-zinc-700 px-1.5 py-0.2 text-[10px] text-slate-900 dark:text-zinc-100">on</span>}
                  <ChevronDown size={11} className={excludeOpen ? "rotate-180" : ""} aria-hidden="true" />
                </button>
                {filtersActive && <button type="button" onClick={clearFilters} className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300 hover:underline px-1">Clear</button>}

                <div className="ml-auto flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-zinc-400">
                  <span aria-live="polite" className="hidden sm:inline font-medium text-slate-700 dark:text-zinc-300">
                    {loading ? "Loading…" : `${displayPosts.length} shown`}
                  </span>
                  <Button variant="outline" size="icon" disabled={loading || currentResultPage <= 1} onClick={() => setPageNumber((current) => Math.max(1, current - 1))} aria-label="Previous result page" className="size-6.5 border-slate-200 dark:border-zinc-800"><ChevronLeft size={12} /></Button>
                  <span className="whitespace-nowrap font-mono text-[10.5px]">{currentResultPage}/{resultPageCount}</span>
                  <Button variant="outline" size="icon" disabled={loading || currentResultPage >= resultPageCount} onClick={() => setPageNumber((current) => Math.min(resultPageCount, current + 1))} aria-label="Next result page" className="size-6.5 border-slate-200 dark:border-zinc-800"><ChevronRight size={12} /></Button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-7">
                <label className="relative min-w-0"><span className="sr-only">Saved topic list</span><select value={groupKey} onChange={(event) => setGroupKey(event.target.value)} className={controlClass + " w-full appearance-none pr-7"} aria-label="Filter by saved topic list"><option value="all">All topics</option>{watchlists.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}</select><ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 size-3 -translate-y-1/2 text-slate-500 dark:text-zinc-400" aria-hidden="true" /></label>
                <label className="relative min-w-0"><span className="sr-only">How keywords should match</span><select value={matchMode} onChange={(event) => setMatchMode(event.target.value as MatchMode)} className={controlClass + " w-full appearance-none pr-7"} aria-label="How keywords should match"><option value="any">Any phrase</option><option value="all">All phrases</option><option value="phrase">Exact phrase</option></select><ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 size-3 -translate-y-1/2 text-slate-500 dark:text-zinc-400" aria-hidden="true" /></label>
                <label className="relative min-w-0"><span className="sr-only">Sort LinkedIn results</span><select value={sortType} onChange={(event) => { setSortType(event.target.value as SortType); setPageNumber(1); }} className={controlClass + " w-full appearance-none pr-7"} aria-label="Sort LinkedIn results"><option value="date_posted">Newest first</option><option value="likes">Most likes</option><option value="comments">Most comments</option></select><ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 size-3 -translate-y-1/2 text-slate-500 dark:text-zinc-400" aria-hidden="true" /></label>
                <label className={"flex h-7.5 min-w-0 items-center gap-1 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 text-[11.5px] text-slate-700 dark:text-zinc-300 " + (!availableDateRange.latest ? "cursor-not-allowed opacity-50" : "")}><span className="shrink-0 text-[10.5px] text-slate-400 dark:text-zinc-500">From</span><input type="date" value={fromDate} min={availableDateRange.earliest || undefined} max={toDate || availableDateRange.latest || undefined} disabled={!availableDateRange.latest} onChange={(event) => setFromDate(event.target.value)} className="h-full w-0 min-w-0 flex-1 border-0 bg-transparent p-0 text-[11px] outline-none" aria-label="Start date" /></label>
                <label className={"flex h-7.5 min-w-0 items-center gap-1 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2 text-[11.5px] text-slate-700 dark:text-zinc-300 " + (!availableDateRange.latest ? "cursor-not-allowed opacity-50" : "")}><span className="shrink-0 text-[10.5px] text-slate-400 dark:text-zinc-500">To</span><input type="date" value={toDate} min={fromDate || availableDateRange.earliest || undefined} max={availableDateRange.latest || undefined} disabled={!availableDateRange.latest} onChange={(event) => setToDate(event.target.value)} className="h-full w-0 min-w-0 flex-1 border-0 bg-transparent p-0 text-[11px] outline-none" aria-label="End date" /></label>
                <label className="relative min-w-0"><span className="sr-only">Minimum likes or reactions</span><input type="number" min={0} step={1} value={minLikes} onChange={(event) => { setMinLikes(event.target.value); setPageNumber(1); }} placeholder="Min likes" className={controlClass + " w-full placeholder:text-slate-400 dark:placeholder:text-zinc-500"} aria-label="Minimum likes or reactions" /></label>
                <div className="flex min-w-0 items-center gap-1.5"><label className="min-w-0 flex-1"><span className="sr-only">Maximum posts to collect, from 1 to 500</span><input type="number" inputMode="numeric" min={1} max={500} step={1} required value={limit} onChange={(event) => { const value = event.currentTarget.valueAsNumber; if (Number.isInteger(value) && value >= 1 && value <= 500) setLimit(value); }} className={controlClass + " w-full text-center"} aria-label="Maximum posts to collect" /></label><span className="shrink-0 text-[11px] text-slate-500 dark:text-zinc-400">posts</span></div>
              </div>

              {excludeOpen && (
                <label id="social-exclude-filter" className="block">
                  <span className="sr-only">Exclude posts containing these comma-separated phrases</span>
                  <input value={excludeKeyword} onChange={(event) => setExcludeKeyword(event.target.value)} maxLength={300} className={controlClass + " w-full placeholder:text-slate-400 dark:placeholder:text-zinc-500"} placeholder="Exclude posts containing e.g. hiring, congratulations" aria-label="Exclude keywords or phrases, separated by commas" />
                </label>
              )}
            </form>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                <span aria-live="polite" className="font-semibold text-slate-800 dark:text-zinc-200">
                  {loading ? "Loading…" : `${displayPosts.length} saved posts`}
                </span>
                <div className="inline-flex items-center gap-0.5 rounded-lg border border-slate-200 dark:border-zinc-800 bg-[#FAFAFB] dark:bg-[#17171B] p-0.5 text-[11px] font-semibold">
                  <button
                    type="button"
                    onClick={() => void switchSavedScope("team")}
                    className={`cursor-pointer rounded-md px-2.5 py-0.5 transition ${
                      savedScope === "team" ? "bg-slate-900 dark:bg-white text-white dark:text-zinc-950" : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                    }`}
                  >
                    Team Saved
                  </button>
                  <button
                    type="button"
                    onClick={() => void switchSavedScope("my")}
                    className={`cursor-pointer rounded-md px-2.5 py-0.5 transition ${
                      savedScope === "my" ? "bg-slate-900 dark:bg-white text-white dark:text-zinc-950" : "text-slate-600 dark:text-zinc-400 hover:text-slate-900 dark:hover:text-zinc-100"
                    }`}
                  >
                    My Saved
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-zinc-400">
                <Button variant="outline" size="icon" disabled={loading || currentResultPage <= 1} onClick={() => setPageNumber((current) => Math.max(1, current - 1))} aria-label="Previous result page" className="size-6.5 border-slate-200 dark:border-zinc-800"><ChevronLeft size={12} /></Button>
                <span className="whitespace-nowrap font-mono text-[10.5px]">{currentResultPage}/{resultPageCount}</span>
                <Button variant="outline" size="icon" disabled={loading || currentResultPage >= resultPageCount} onClick={() => setPageNumber((current) => Math.min(resultPageCount, current + 1))} aria-label="Next result page" className="size-6.5 border-slate-200 dark:border-zinc-800"><ChevronRight size={12} /></Button>
              </div>
            </div>
          )}
        </div>

        {/* SCROLLABLE FEED GRID FILLING REMAINING CARD HEIGHT */}
        <div className="min-h-0 flex-1 overflow-auto feed-scrollbar bg-[#FAFAFB]/70 dark:bg-[#0D0D11] p-3">
          <div aria-busy={loading} className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {loading ? Array.from({ length: 4 }, (_, index) => <PostSkeleton key={index} />) : pagePosts.length ? pagePosts.map((post) => <SocialPostCard key={post.id} post={post} note={showSaved ? savedPosts.find((item) => item.post.id === post.id)?.note : undefined} searchKeyword={searchedKeyword || post.keyword || (searchedGroupKey !== "all" ? watchlists.find((item) => item.key === searchedGroupKey)?.terms.join(", ") ?? "" : "")} searchMode={searchedMatchMode} saved={savedIds.has(post.id)} expanded={expanded.includes(post.id)} deleting={deletingPostId === post.id} locksMap={locksMap} onToggleSaved={() => { if (savedIds.has(post.id)) void removeSaved(post.id); else { setPostToSave(post); setSaveNote(""); setSaveError(""); } }} onToggleExpanded={() => toggleExpanded(post.id)} onDelete={!showSaved ? () => void deleteFeedPost(post.id) : undefined} />) : <div className="col-span-full flex min-h-[260px] flex-col items-center justify-center rounded-[var(--social-radius-card)] border border-dashed border-slate-300 dark:border-zinc-700 bg-white dark:bg-[#111114] p-6 text-center">
              <span className="mb-3 grid size-10 place-items-center rounded-full bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-400"><SearchX size={18} aria-hidden="true" /></span><h2 className="text-sm font-semibold text-slate-900 dark:text-zinc-100">{showSaved ? "No saved posts yet" : posts.length ? "No posts match these filters" : searchedKeyword ? `No posts found for “${searchedKeyword}”` : "No collected posts match this view"}</h2><p className="mt-1 text-xs text-slate-600 dark:text-zinc-400">{showSaved ? "Save a post with the bookmark icon to keep a copy here and add a note." : posts.length ? "Clear the result filters or try another search." : resultCount > 0 ? `The database has ${resultCount} matches, but none were loaded for this selection. Increase the database result limit.` : searchedKeyword || searchedGroupKey !== "all" ? "Try a different phrase or topic group. Search only reads posts collected by the daily scan." : "Posts will appear here after the scheduled collector stores them in PostgreSQL."}</p>{!showSaved && posts.length > 0 && filtersActive && <Button variant="outline" size="sm" onClick={clearFilters} className={"mt-4 h-9 " + focusClass}>Clear filters</Button>}
            </div>}
          </div>
        </div>
      </div>
    </div>
    <DialogPrimitive.Root open={Boolean(postToSave)} onOpenChange={(open) => { if (!open) { setPostToSave(null); setSaveError(""); } }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-slate-950/35 dark:bg-black/70" />
        <DialogPrimitive.Content className="fixed left-1/2 top-1/2 z-50 w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-5 shadow-xl outline-none">
          <DialogPrimitive.Title className="text-base font-semibold text-slate-900 dark:text-zinc-100">Save LinkedIn post</DialogPrimitive.Title>
          <DialogPrimitive.Description className="mt-1 line-clamp-2 text-sm text-slate-600 dark:text-zinc-400">Save a separate copy of “{postToSave?.author}”’s post to your collection.</DialogPrimitive.Description>
          <label className="mt-4 block text-sm font-medium text-slate-800 dark:text-zinc-200">Note <span className="font-normal text-slate-500 dark:text-zinc-400">(optional)</span>
            <textarea value={saveNote} onChange={(event) => setSaveNote(event.target.value)} maxLength={2000} rows={4} placeholder="Why is this post useful?" className="mt-1.5 w-full resize-y rounded-[var(--social-radius-control)] border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-3 py-2 text-sm font-normal text-slate-800 dark:text-zinc-200 outline-none placeholder:text-slate-500 dark:placeholder:text-zinc-500 focus-visible:ring-2 focus-visible:ring-emerald-700 focus-visible:ring-offset-1" />
          </label>
          <div className="mt-3 grid grid-cols-2 gap-2.5">
            <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300">
              Visibility
              <select
                value={saveVisibility}
                onChange={(e) => setSaveVisibility(e.target.value as "team" | "private")}
                className="mt-1 h-9 w-full rounded-[var(--social-radius-control)] border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2.5 text-xs text-slate-900 dark:text-zinc-100"
              >
                <option value="team">Team Saved (Shared)</option>
                <option value="private">Private (Only Me)</option>
              </select>
            </label>
            <label className="block text-xs font-medium text-slate-700 dark:text-zinc-300">
              Follow-up Reminder
              <select
                value={saveFollowUpDays}
                onChange={(e) => setSaveFollowUpDays(e.target.value)}
                className="mt-1 h-9 w-full rounded-[var(--social-radius-control)] border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-2.5 text-xs text-slate-900 dark:text-zinc-100"
              >
                <option value="">None</option>
                <option value="3">In 3 days</option>
                <option value="7">In 7 days</option>
                <option value="14">In 14 days</option>
              </select>
            </label>
          </div>
          {saveError && <p role="alert" className="mt-2 text-xs text-rose-700 dark:text-rose-300">{saveError}</p>}
          <div className="mt-4 flex flex-wrap justify-end gap-2 border-t border-slate-100 dark:border-zinc-800/70 pt-4"><Button variant="outline" onClick={() => setPostToSave(null)} disabled={savingPost}>Cancel</Button><Button variant="default" size="default" onClick={() => void savePost()} disabled={savingPost} className="min-w-28 bg-emerald-700 text-white hover:bg-emerald-800">{savingPost ? <LoaderCircle size={14} className="animate-spin" /> : <Save size={14} />}{savingPost ? "Saving…" : "Save post"}</Button></div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
    <DialogPrimitive.Root open={keywordManagerOpen} onOpenChange={(open) => { if (!savingWatchlists) setKeywordManagerOpen(open); }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-slate-950/35 dark:bg-black/70" />
        <DialogPrimitive.Content className="fixed left-1/2 top-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-3xl -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] p-5 shadow-xl outline-none">
          <DialogPrimitive.Title className="text-base font-semibold text-slate-900 dark:text-zinc-100">Daily collection keywords</DialogPrimitive.Title>
          <DialogPrimitive.Description className="mt-1 text-sm text-slate-600 dark:text-zinc-400">Edit the phrases used by the daily LinkedIn collector. Enter one keyword or phrase per line, with 1–100 active phrases total. Changes apply to the next scan.</DialogPrimitive.Description>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {draftWatchlists.map((group) => <div key={group.key} className="rounded-md border border-slate-200 dark:border-zinc-800 p-3">
              <label className="block text-xs font-medium text-slate-600 dark:text-zinc-400">Group name<input type="text" value={group.label} onChange={(event) => setDraftWatchlists((current) => current.map((item) => item.key === group.key ? { ...item, label: event.target.value } : item))} maxLength={80} aria-label={"Group name for " + group.key} className="mt-1.5 w-full rounded-[var(--social-radius-control)] border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-3 py-2 text-sm font-semibold text-slate-900 dark:text-zinc-100 outline-none focus-visible:ring-2 focus-visible:ring-emerald-700 focus-visible:ring-offset-1" /></label>
              <label className="mt-3 block text-xs font-medium text-slate-600 dark:text-zinc-400">Keywords<textarea value={group.terms.join("\n")} onChange={(event) => setDraftWatchlists((current) => current.map((item) => item.key === group.key ? { ...item, terms: event.target.value.split(/\r?\n/) } : item))} rows={5} spellCheck={false} aria-label={group.label + " keywords"} className="mt-1.5 w-full resize-y rounded-[var(--social-radius-control)] border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#111114] px-3 py-2 font-mono text-xs leading-5 text-slate-800 dark:text-zinc-200 outline-none placeholder:text-slate-500 dark:placeholder:text-zinc-500 focus-visible:ring-2 focus-visible:ring-emerald-700 focus-visible:ring-offset-1" placeholder="Add one phrase per line" /></label>
            </div>)}
          </div>
          {watchlistError && <p role="alert" className="mt-3 rounded-md border border-rose-200 dark:border-rose-500/25 bg-rose-50 dark:bg-rose-500/12 px-3 py-2 text-sm text-rose-800 dark:text-rose-300">{watchlistError}</p>}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 dark:border-zinc-800/70 pt-4">
            <p className="text-xs text-slate-500 dark:text-zinc-400">{draftWatchlists.reduce((count, group) => count + group.terms.filter((term) => term.trim()).length, 0)} active phrases · a running scan keeps its current list</p>
            <div className="flex gap-2"><Button variant="outline" onClick={() => setKeywordManagerOpen(false)} disabled={savingWatchlists}>Cancel</Button><Button onClick={() => void saveCollectionKeywords()} disabled={savingWatchlists || !draftWatchlists.some((group) => group.terms.some((term) => term.trim()))} className="bg-emerald-700 text-white hover:bg-emerald-800">{savingWatchlists ? <LoaderCircle size={14} className="animate-spin motion-reduce:animate-none" /> : <Save size={14} />}{savingWatchlists ? "Saving…" : "Save keywords"}</Button></div>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  </section>;
}
