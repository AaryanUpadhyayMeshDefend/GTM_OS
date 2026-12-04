"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { AtSign, Eye, Flame, FolderPlus, LoaderCircle, MessageSquare, Send, Target, Trash2, UserPlus, Zap, PenLine } from "lucide-react";

type TeamMember = {
  oid: string;
  displayName: string;
  email: string;
  department: string;
};

type CollabComment = {
  id: string;
  authorOid: string;
  authorName: string;
  authorDepartment: string;
  body: string;
  createdAt: string;
  isMine: boolean;
};

type CollabAssignment = {
  id: string;
  assigneeOid: string;
  assigneeName: string;
  assigneeDepartment: string;
  status: "open" | "in_progress" | "done";
  dueAt: string | null;
  note: string;
};

type Viewer = {
  oid: string;
  name: string;
  department: string;
};

const REACTIONS: Array<{ id: "useful" | "outreach" | "content" | "urgent"; label: string; icon: typeof Flame }> = [
  { id: "useful", label: "Useful", icon: Flame },
  { id: "outreach", label: "Outreach", icon: Target },
  { id: "content", label: "Content", icon: PenLine },
  { id: "urgent", label: "Urgent", icon: Zap },
];

export function TeamCollabPanel({
  entityType,
  entityId,
  linkUrl = "/",
  itemTitle,
}: {
  entityType: string;
  entityId: string;
  linkUrl?: string;
  itemTitle?: string;
}) {
  const [comments, setComments] = useState<CollabComment[]>([]);
  const [assignments, setAssignments] = useState<CollabAssignment[]>([]);
  const [reactionCounts, setReactionCounts] = useState<Record<string, number>>({});
  const [myReactions, setMyReactions] = useState<string[]>([]);
  const [viewers, setViewers] = useState<Viewer[]>([]);
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [collections, setCollections] = useState<Array<{ id: string; name: string }>>([]);
  const [pinNotice, setPinNotice] = useState("");
  const [commentText, setCommentText] = useState("");
  const [mentionedOids, setMentionedOids] = useState<string[]>([]);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const encodedType = encodeURIComponent(entityType);
  const encodedId = encodeURIComponent(entityId);

  const loadCollab = useCallback(async () => {
    setLoading(true);
    try {
      const [collabRes, membersRes, colsRes] = await Promise.all([
        fetch(`/api/team/cards/${encodedType}/${encodedId}/collab`, { cache: "no-store" }),
        fetch("/api/team/members/suggest", { cache: "no-store" }),
        fetch("/api/team/collections", { cache: "no-store" }),
      ]);
      if (collabRes.ok) {
        const json = await collabRes.json();
        setComments(json.comments ?? []);
        setAssignments(json.assignments ?? []);
        setReactionCounts(json.reactionCounts ?? {});
        setMyReactions(json.myReactions ?? []);
        setViewers(json.viewers ?? []);
      }
      if (membersRes.ok) {
        const json = await membersRes.json();
        setMembers(json.members ?? []);
      }
      if (colsRes.ok) {
        const json = await colsRes.json();
        setCollections(json.collections ?? []);
      }
    } catch {
      // Non-fatal
    } finally {
      setLoading(false);
    }
  }, [encodedType, encodedId]);

  useEffect(() => {
    void loadCollab();
  }, [loadCollab]);

  // 25s heartbeat for soft live presence (45s server TTL)
  useEffect(() => {
    let active = true;
    const ping = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      void fetch("/api/team/presence", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entityType, entityId }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (active && Array.isArray(d?.viewers)) {
            setViewers(d.viewers);
          }
        })
        .catch(() => {});
    };
    ping();
    const timer = setInterval(ping, 25_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [entityType, entityId]);

  async function toggleReaction(reaction: "useful" | "outreach" | "content" | "urgent") {
    try {
      const res = await fetch(`/api/team/cards/${encodedType}/${encodedId}/reactions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reaction }),
      });
      if (res.ok) {
        const json = await res.json();
        setReactionCounts(json.reactionCounts ?? {});
        setMyReactions(json.myReactions ?? []);
      }
    } catch {}
  }

  async function assignOwner(assigneeOid: string, status: "open" | "in_progress" | "done" = "open") {
    try {
      const res = await fetch(`/api/team/cards/${encodedType}/${encodedId}/assignments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          assigneeOid: assigneeOid || null,
          status,
          linkUrl,
        }),
      });
      if (res.ok) {
        void loadCollab();
      }
    } catch {}
  }

  async function pinToCollection(collectionId: string) {
    if (!collectionId) return;
    setPinNotice("");
    try {
      const res = await fetch(`/api/team/collections/${encodeURIComponent(collectionId)}/items`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entityType,
          entityId,
          titleSnapshot: itemTitle || entityId,
        }),
      });
      if (res.ok) {
        const colName = collections.find((c) => c.id === collectionId)?.name || "Campaign";
        setPinNotice(`Pinned to ${colName}`);
        setTimeout(() => setPinNotice(""), 2500);
      }
    } catch {}
  }

  function onCommentInput(val: string) {
    setCommentText(val);
    const match = val.match(/(?:^|\s)@([a-zA-Z0-9._-]{0,30})$/);
    setMentionQuery(match ? match[1].toLowerCase() : null);
  }

  function pickMention(m: TeamMember) {
    const handle = m.email.split("@")[0] || m.displayName.split(/\s+/)[0] || m.displayName;
    setCommentText((prev) => prev.replace(/@([a-zA-Z0-9._-]{0,30})$/, `@${handle} `));
    setMentionedOids((prev) => [...new Set([...prev, m.oid])]);
    setMentionQuery(null);
  }

  async function submitComment(e: FormEvent) {
    e.preventDefault();
    const body = commentText.trim();
    if (!body) return;
    setSubmitting(true);
    try {
      const res = await fetch(`/api/team/cards/${encodedType}/${encodedId}/comments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body, mentionedOids, linkUrl }),
      });
      const json = await res.json().catch(() => ({}));
      if (res.ok && json.comment) {
        setComments((prev) => [...prev, json.comment]);
        setCommentText("");
        setMentionedOids([]);
        setMentionQuery(null);
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function deleteComment(commentId: string) {
    try {
      const res = await fetch(
        `/api/team/cards/${encodedType}/${encodedId}/comments/${encodeURIComponent(commentId)}`,
        { method: "DELETE" },
      );
      if (res.ok) {
        setComments((prev) => prev.filter((c) => c.id !== commentId));
      }
    } catch {}
  }

  const currentAssignee = assignments[0] ?? null;
  const filteredMentions =
    mentionQuery === null
      ? []
      : members
          .filter(
            (m) =>
              m.displayName.toLowerCase().includes(mentionQuery) ||
              m.email.toLowerCase().includes(mentionQuery),
          )
          .slice(0, 6);

  return (
    <section className="rounded-xl border border-slate-200/85 bg-[#FAFAFB] p-3.5 space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 font-semibold text-slate-800">
          <MessageSquare size={14} className="text-[#4F46E5]" />
          <span>Team Collaboration</span>
          <span className="text-[10px] font-normal text-slate-400">
            Internal only — never exported or sent to AI
          </span>
        </div>

        {viewers.length > 0 && (
          <div className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[10.5px] font-medium text-amber-800">
            <Eye size={11} />
            <span>Also viewing: {viewers.map((v) => v.name.split(" ")[0]).join(", ")}</span>
          </div>
        )}
      </div>

      {/* Reactions + Owner Assignment */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-y border-slate-200/80 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {REACTIONS.map(({ id, label, icon: Icon }) => {
            const active = myReactions.includes(id);
            const count = reactionCounts[id] ?? 0;
            return (
              <button
                key={id}
                type="button"
                onClick={() => void toggleReaction(id)}
                className={`inline-flex cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition ${
                  active
                    ? "border-indigo-200 bg-[#EEF2FF] text-[#4F46E5]"
                    : "border-slate-200 bg-white text-slate-600 hover:border-slate-300"
                }`}
              >
                <Icon size={11} />
                <span>{label}</span>
                {count > 0 && <span className="font-mono text-[10px]">{count}</span>}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5">
          <UserPlus size={12} className="text-slate-400" />
          <select
            aria-label="Assign card owner"
            value={currentAssignee?.assigneeOid ?? ""}
            onChange={(e) => void assignOwner(e.target.value, currentAssignee?.status ?? "open")}
            className="h-7 rounded-md border border-slate-200 bg-white px-2 text-[11px] text-slate-800"
          >
            <option value="">Unassigned</option>
            {members.map((m) => (
              <option key={m.oid} value={m.oid}>
                {m.displayName} ({m.department})
              </option>
            ))}
          </select>
          {currentAssignee && (
            <select
              aria-label="Assignment status"
              value={currentAssignee.status}
              onChange={(e) =>
                void assignOwner(
                  currentAssignee.assigneeOid,
                  e.target.value as CollabAssignment["status"],
                )
              }
              className="h-7 rounded-md border border-slate-200 bg-white px-1.5 text-[11px] text-slate-700"
            >
              <option value="open">Open</option>
              <option value="in_progress">In Progress</option>
              <option value="done">Done</option>
            </select>
          )}
          {collections.length > 0 && (
            <div className="inline-flex items-center gap-1">
              <FolderPlus size={12} className="text-slate-400" />
              <select
                aria-label="Pin to Campaign"
                value=""
                onChange={(e) => void pinToCollection(e.target.value)}
                className="h-7 rounded-md border border-slate-200 bg-white px-2 text-[11px] text-slate-700"
              >
                <option value="">Pin to Campaign…</option>
                {collections.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          {pinNotice && <span className="text-[10.5px] font-semibold text-emerald-700">{pinNotice}</span>}
        </div>
      </div>

      {/* Comments Thread */}
      {loading && comments.length === 0 ? (
        <div className="flex items-center gap-1.5 py-2 text-[11px] text-slate-400">
          <LoaderCircle size={12} className="animate-spin" /> Loading team notes…
        </div>
      ) : (
        comments.length > 0 && (
          <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
            {comments.map((c) => (
              <div key={c.id} className="rounded-lg border border-slate-200/80 bg-white px-3 py-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold text-slate-900">{c.authorName}</span>
                    {c.authorDepartment && (
                      <span className="rounded bg-slate-100 px-1 py-0.5 text-[9.5px] text-slate-500">
                        {c.authorDepartment}
                      </span>
                    )}
                    <span className="text-[10px] text-slate-400">
                      {new Date(c.createdAt).toLocaleString()}
                    </span>
                  </div>
                  {c.isMine && (
                    <button
                      type="button"
                      onClick={() => void deleteComment(c.id)}
                      className="cursor-pointer text-slate-300 hover:text-rose-600"
                      title="Delete comment"
                    >
                      <Trash2 size={12} />
                    </button>
                  )}
                </div>
                <p className="mt-1 whitespace-pre-wrap text-xs text-slate-700">{c.body}</p>
              </div>
            ))}
          </div>
        )
      )}

      {/* Comment Composer + @mention autocomplete */}
      <form onSubmit={(e) => void submitComment(e)} className="relative flex items-start gap-2">
        <div className="relative flex-1">
          <textarea
            rows={2}
            value={commentText}
            onChange={(e) => onCommentInput(e.target.value)}
            placeholder="Write an internal team comment… type @ to mention a colleague"
            className="w-full resize-none rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 outline-none placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/15"
          />
          {filteredMentions.length > 0 && (
            <div className="absolute bottom-full left-0 z-30 mb-1 w-64 rounded-xl border border-slate-200 bg-white p-1 shadow-xl">
              <div className="flex items-center gap-1 px-2 py-1 text-[10px] font-semibold uppercase text-slate-400">
                <AtSign size={10} /> Mention Teammate
              </div>
              {filteredMentions.map((m) => (
                <button
                  key={m.oid}
                  type="button"
                  onClick={() => pickMention(m)}
                  className="flex w-full cursor-pointer items-center justify-between rounded-lg px-2 py-1.5 text-left text-xs hover:bg-[#EEF2FF]"
                >
                  <span className="font-medium text-slate-900">{m.displayName}</span>
                  <span className="text-[10px] text-slate-400">{m.department}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <button
          type="submit"
          disabled={submitting || !commentText.trim()}
          className="inline-flex h-11 cursor-pointer items-center gap-1 rounded-lg bg-slate-950 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
        >
          {submitting ? <LoaderCircle size={13} className="animate-spin" /> : <Send size={13} />}
        </button>
      </form>
    </section>
  );
}
