import type { IncomingMessage, ServerResponse } from "node:http";
import type { Pool } from "pg";
import { z } from "zod";
import { ApiError, readJson, sendJson } from "../http/json.js";
import { recordAuditEvent, type ActorContext } from "../lib/team-rbac.js";

export type FollowUpSourceKind = "outreach_lock" | "manual";

export type FollowUpBucket = "overdue" | "today" | "upcoming";
export type FollowUpSourceGroup = "claims" | "manual";

export type ClaimSourceLabel = "Incident" | "RFP" | "Hiring" | "LinkedIn" | "People" | "Web Intel";

export type FollowUpItem = {
  key: string;
  id: string;
  sourceKind: FollowUpSourceKind;
  sourceLabel: "Claim" | "Manual";
  claimSourceLabel: ClaimSourceLabel | null;
  sourceGroup: FollowUpSourceGroup;
  title: string;
  company: string;
  note: string;
  dueAt: string;
  bucket: FollowUpBucket;
  linkUrl: string | null;
  claimStatus: "claimed" | "contacted" | "replied" | null;
  createdAt: string;
};

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_YYYY_MM_DD_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const TIME_HH_MM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

export type TodoPriority = "normal" | "high" | "urgent";
export type TodoRecurrence = "one_time" | "daily";
export type TodoDueBucket = "overdue" | "today" | "upcoming" | null;

export type TodoItem = {
  id: string;
  title: string;
  note: string;
  priority: TodoPriority;
  recurrence: TodoRecurrence;
  dueDate: string | null;
  dueTime: string | null;
  dueBucket: TodoDueBucket;
  isCompleted: boolean;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

type TodoRow = {
  id: string;
  title: string;
  note: string;
  priority: TodoPriority;
  recurrence?: TodoRecurrence | null;
  due_date: string | null;
  due_time?: string | null;
  is_completed: boolean;
  completed_at: string | Date | null;
  created_at: string | Date;
  updated_at: string | Date;
};

const createTodoSchema = z
  .object({
    title: z.string().trim().min(1, "Enter a task title.").max(240),
    note: z.string().trim().max(1000).optional().default(""),
    priority: z.enum(["normal", "high", "urgent"]).optional().default("normal"),
    recurrence: z.enum(["one_time", "daily"]).optional().default("one_time"),
    dueDate: z.string().trim().nullable().optional().default(null),
    dueTime: z.string().trim().nullable().optional().default(null),
  })
  .strict();

const patchTodoSchema = z
  .object({
    title: z.string().trim().min(1, "Task title cannot be empty.").max(240).optional(),
    note: z.string().trim().max(1000).optional(),
    priority: z.enum(["normal", "high", "urgent"]).optional(),
    recurrence: z.enum(["one_time", "daily"]).optional(),
    dueDate: z.string().trim().nullable().optional(),
    dueTime: z.string().trim().nullable().optional(),
    isCompleted: z.boolean().optional(),
  })
  .strict();

function normalizeDueDateInput(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (!DATE_YYYY_MM_DD_REGEX.test(raw)) {
    throw new ApiError(400, "Provide due date as YYYY-MM-DD.");
  }
  const [y, m, d] = raw.split("-").map(Number);
  const check = new Date(Date.UTC(y!, m! - 1, d!));
  if (
    check.getUTCFullYear() !== y ||
    check.getUTCMonth() + 1 !== m ||
    check.getUTCDate() !== d
  ) {
    throw new ApiError(400, "Provide a valid calendar date.");
  }
  return raw;
}

function normalizeDueTimeInput(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (!TIME_HH_MM_REGEX.test(raw)) {
    throw new ApiError(400, "Provide due time as HH:MM (24-hour).");
  }
  return raw;
}

export function resolveLocalTodayDateString(tzOffsetMinutes = 0, nowMs = Date.now()): string {
  const clamped = Math.max(-840, Math.min(840, Math.trunc(tzOffsetMinutes)));
  const local = new Date(nowMs - clamped * 60_000);
  const y = local.getUTCFullYear();
  const m = String(local.getUTCMonth() + 1).padStart(2, "0");
  const d = String(local.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function resolveLocalNowTimeString(tzOffsetMinutes = 0, nowMs = Date.now()): string {
  const clamped = Math.max(-840, Math.min(840, Math.trunc(tzOffsetMinutes)));
  const local = new Date(nowMs - clamped * 60_000);
  const hh = String(local.getUTCHours()).padStart(2, "0");
  const mm = String(local.getUTCMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

export function classifyTodoDueBucket(
  dueDate: string | null,
  todayStr: string,
  dueTime?: string | null,
  nowTimeStr?: string,
): TodoDueBucket {
  if (!dueDate) return null;
  const clean = dueDate.slice(0, 10);
  if (clean < todayStr) return "overdue";
  if (clean > todayStr) return "upcoming";
  if (dueTime && TIME_HH_MM_REGEX.test(dueTime) && nowTimeStr && dueTime < nowTimeStr) {
    return "overdue";
  }
  return "today";
}

function mapTodoRow(row: TodoRow, todayStr: string, nowTimeStr?: string): TodoItem {
  const recurrence: TodoRecurrence = row.recurrence === "daily" ? "daily" : "one_time";
  const dueDate = row.due_date ? String(row.due_date).slice(0, 10) : null;
  const rawTime = row.due_time ? String(row.due_time).slice(0, 5) : null;
  const dueTime = rawTime && TIME_HH_MM_REGEX.test(rawTime) ? rawTime : null;
  return {
    id: row.id,
    title: row.title,
    note: row.note,
    priority: row.priority,
    recurrence,
    dueDate,
    dueTime,
    dueBucket: row.is_completed ? null : classifyTodoDueBucket(dueDate, todayStr, dueTime, nowTimeStr),
    isCompleted: row.is_completed,
    completedAt: row.completed_at ? toIso(row.completed_at) : null,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

const TODO_PRIORITY_RANK: Record<TodoPriority, number> = {
  urgent: 0,
  high: 1,
  normal: 2,
};

export type NotePaperTone = "white" | "ivory" | "sage" | "midnight";
export type NotePaperRuling = "plain" | "ruled" | "dots";
export type NoteFontFamily = "sans" | "serif" | "mono";
export type NoteFontSize = "sm" | "md" | "lg";
export type NoteSheetWidth = "standard" | "wide";

export type NoteSummary = {
  id: string;
  title: string;
  excerpt: string;
  tags: string[];
  paperTone: NotePaperTone;
  paperRuling: NotePaperRuling;
  fontFamily: NoteFontFamily;
  fontSize: NoteFontSize;
  sheetWidth: NoteSheetWidth;
  isPinned: boolean;
  wordCount: number;
  isTrashed: boolean;
  trashedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type NoteDetail = NoteSummary & {
  contentJson: Record<string, unknown>;
  contentText: string;
};

type NoteSummaryRow = {
  id: string;
  title: string;
  excerpt_raw?: string | null;
  content_text?: string | null;
  tags?: string[] | null;
  paper_tone?: NotePaperTone | null;
  paper_ruling?: NotePaperRuling | null;
  font_family?: NoteFontFamily | null;
  font_size?: NoteFontSize | null;
  sheet_width?: NoteSheetWidth | null;
  is_pinned: boolean;
  word_count?: number | null;
  is_trashed: boolean;
  trashed_at: string | Date | null;
  created_at: string | Date;
  updated_at: string | Date;
};

type NoteDetailRow = NoteSummaryRow & {
  content_json: Record<string, unknown> | string;
};

const EMPTY_TIPTAP_DOC: Record<string, unknown> = {
  type: "doc",
  content: [{ type: "paragraph" }],
};

const noteDocSchema = z
  .record(z.string(), z.unknown())
  .refine((val) => val.type === "doc", "Note document must be a valid TipTap doc.");

const createNoteSchema = z
  .object({
    title: z.string().max(240).optional().default(""),
    contentJson: noteDocSchema.optional().default(EMPTY_TIPTAP_DOC),
    contentText: z.string().max(400_000).optional(),
    tags: z.array(z.string()).max(20).optional().default([]),
    paperTone: z.enum(["white", "ivory", "sage", "midnight"]).optional().default("white"),
    paperRuling: z.enum(["plain", "ruled", "dots"]).optional().default("plain"),
    fontFamily: z.enum(["sans", "serif", "mono"]).optional().default("sans"),
    fontSize: z.enum(["sm", "md", "lg"]).optional().default("md"),
    sheetWidth: z.enum(["standard", "wide"]).optional().default("standard"),
    isPinned: z.boolean().optional().default(false),
  })
  .strict();

const patchNoteSchema = z
  .object({
    title: z.string().max(240).optional(),
    contentJson: noteDocSchema.optional(),
    contentText: z.string().max(400_000).optional(),
    tags: z.array(z.string()).max(20).optional(),
    paperTone: z.enum(["white", "ivory", "sage", "midnight"]).optional(),
    paperRuling: z.enum(["plain", "ruled", "dots"]).optional(),
    fontFamily: z.enum(["sans", "serif", "mono"]).optional(),
    fontSize: z.enum(["sm", "md", "lg"]).optional(),
    sheetWidth: z.enum(["standard", "wide"]).optional(),
    isPinned: z.boolean().optional(),
    isTrashed: z.boolean().optional(),
  })
  .strict();

function normalizeNoteTags(rawTags: string[] | null | undefined): string[] {
  if (!Array.isArray(rawTags)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const tag of rawTags) {
    const clean = String(tag).trim().replace(/^#+/, "").slice(0, 32);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= 12) break;
  }
  return out;
}

function extractTextFromTipTapDoc(node: unknown, depth = 0): string {
  if (depth > 40 || !node || typeof node !== "object") return "";
  const rec = node as { text?: unknown; content?: unknown; type?: unknown };
  if (typeof rec.text === "string") return rec.text;
  if (!Array.isArray(rec.content)) return "";
  const parts = rec.content.map((child) => extractTextFromTipTapDoc(child, depth + 1)).filter(Boolean);
  return parts.join(rec.type === "doc" || rec.type === "bulletList" || rec.type === "orderedList" || rec.type === "taskList" ? "\n" : " ");
}

function computeWordCount(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function buildNoteExcerpt(rawText: string | null | undefined): string {
  if (!rawText) return "";
  const singleLine = rawText.replace(/\s+/g, " ").trim();
  return singleLine.length > 140 ? `${singleLine.slice(0, 137).trimEnd()}...` : singleLine;
}

function parseNoteContentJson(raw: Record<string, unknown> | string | null | undefined): Record<string, unknown> {
  if (!raw) return EMPTY_TIPTAP_DOC;
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : EMPTY_TIPTAP_DOC;
    } catch {
      return EMPTY_TIPTAP_DOC;
    }
  }
  return raw;
}

function mapNoteSummaryRow(row: NoteSummaryRow): NoteSummary {
  return {
    id: row.id,
    title: row.title ?? "",
    excerpt: buildNoteExcerpt(row.excerpt_raw ?? row.content_text ?? ""),
    tags: normalizeNoteTags(row.tags),
    paperTone: row.paper_tone ?? "white",
    paperRuling: row.paper_ruling ?? "plain",
    fontFamily: row.font_family ?? "sans",
    fontSize: row.font_size ?? "md",
    sheetWidth: row.sheet_width ?? "standard",
    isPinned: Boolean(row.is_pinned),
    wordCount: Number.isFinite(Number(row.word_count)) ? Number(row.word_count) : 0,
    isTrashed: Boolean(row.is_trashed),
    trashedAt: row.trashed_at ? toIso(row.trashed_at) : null,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function mapNoteDetailRow(row: NoteDetailRow): NoteDetail {
  const summary = mapNoteSummaryRow(row);
  const contentJson = parseNoteContentJson(row.content_json);
  const contentText = typeof row.content_text === "string" ? row.content_text : extractTextFromTipTapDoc(contentJson);
  return {
    ...summary,
    excerpt: buildNoteExcerpt(contentText),
    contentJson,
    contentText,
  };
}

const createFollowUpSchema = z
  .object({
    title: z.string().trim().min(1, "Enter a follow-up title.").max(200),
    company: z.string().trim().max(160).optional().default(""),
    note: z.string().trim().max(600).optional().default(""),
    dueAt: z.string().trim().min(1, "Select a due date."),
  })
  .strict();

const patchFollowUpSchema = z
  .object({
    action: z.enum(["done", "snooze", "update_stage"]),
    dueAt: z.string().trim().optional(),
    snoozeDays: z.number().int().min(1).max(90).optional(),
    claimStatus: z.enum(["claimed", "contacted", "replied", "won", "closed"]).optional(),
  })
  .strict();

function resolveClaimSourceLabel(entityType: string | null): ClaimSourceLabel | null {
  if (!entityType) return null;
  const t = entityType.toLowerCase();
  if (t.includes("cyber")) return "Incident";
  if (t.includes("rfp")) return "RFP";
  if (t.includes("hiring")) return "Hiring";
  if (t.includes("people")) return "People";
  if (t.includes("linkedin")) return "LinkedIn";
  if (t.includes("blog")) return "Web Intel";
  return null;
}

function resolveEntityRoute(entityType: string | null, entityId: string | null): string | null {
  if (!entityType) return null;
  const t = entityType.toLowerCase();
  if (t.includes("cyber")) {
    return entityId ? `/cyber-incidents?id=${encodeURIComponent(entityId)}` : "/cyber-incidents";
  }
  if (t.includes("rfp")) return "/rfp-radar";
  if (t.includes("hiring")) return "/hiring-radar";
  if (t.includes("people")) return "/social-intelligence/people-tracker";
  if (t.includes("blog")) return "/blog-intelligence";
  if (t.includes("linkedin")) return "/social-intelligence";
  return null;
}

/**
 * Classifies a due timestamp into overdue / today / upcoming using the caller's timezone offset
 * (`Date.prototype.getTimezoneOffset()` convention: UTC - local in minutes, e.g. -330 for IST).
 */
export function classifyFollowUpBucket(
  dueAtIso: string | Date,
  tzOffsetMinutes = 0,
  nowMs = Date.now(),
): FollowUpBucket {
  const dueMs = new Date(dueAtIso).getTime();
  if (!Number.isFinite(dueMs)) return "today";

  const clampedOffset = Math.max(-840, Math.min(840, Math.trunc(tzOffsetMinutes)));
  const localNow = new Date(nowMs - clampedOffset * 60_000);
  const startOfTodayMs =
    Date.UTC(localNow.getUTCFullYear(), localNow.getUTCMonth(), localNow.getUTCDate()) +
    clampedOffset * 60_000;
  const endOfTodayMs = startOfTodayMs + 86_400_000 - 1;

  if (dueMs < startOfTodayMs) return "overdue";
  if (dueMs <= endOfTodayMs) return "today";
  return "upcoming";
}

function resolveDueDate(input: { dueAt?: string; snoozeDays?: number }): Date {
  if (input.dueAt) {
    const parsed = new Date(input.dueAt);
    if (Number.isNaN(parsed.getTime())) {
      throw new ApiError(400, "Provide a valid follow-up date.");
    }
    return parsed;
  }
  const days = input.snoozeDays ?? 1;
  return new Date(Date.now() + days * 86_400_000);
}

function toIso(value: string | Date): string {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

export async function handlePersonalRoutes(params: {
  request: IncomingMessage;
  response: ServerResponse;
  url: URL;
  actor: ActorContext;
  pool: Pool | undefined;
}): Promise<boolean> {
  const { request, response, url, actor, pool } = params;
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const method = (request.method ?? "GET").toUpperCase();

  if (!path.startsWith("/api/personal")) {
    return false;
  }

  // GET /api/personal/follow-ups
  if (method === "GET" && path === "/api/personal/follow-ups") {
    if (!pool) {
      sendJson(response, 200, {
        items: [],
        counts: { all: 0, overdue: 0, today: 0, upcoming: 0 },
        sourceCounts: { all: 0, claims: 0, manual: 0 },
      });
      return true;
    }

    const tzParam = Number(url.searchParams.get("tzOffsetMinutes") ?? 0);
    const tzOffsetMinutes = Number.isFinite(tzParam) ? tzParam : 0;
    const bucketFilter = (url.searchParams.get("bucket") ?? "all").toLowerCase();
    const sourceFilter = (url.searchParams.get("source") ?? "all").toLowerCase();
    const searchQ = (url.searchParams.get("q") ?? "").trim().toLowerCase();

    const [locksRes, manualRes] = await Promise.all([
      pool.query<{
        id: string;
        company_display: string;
        claim_status: "claimed" | "contacted" | "replied";
        cooldown_until: string | Date;
        source_entity_type: string | null;
        source_entity_id: string | null;
        note: string;
        created_at: string | Date;
      }>(
        `SELECT id::text, company_display, claim_status, cooldown_until::text,
                source_entity_type, source_entity_id, note, created_at::text
           FROM account_outreach_locks
          WHERE claimed_by_oid = $1
            AND claim_status IN ('claimed', 'contacted', 'replied')`,
        [actor.oid],
      ),
      pool.query<{
        id: string;
        title: string;
        company: string;
        note: string;
        due_at: string | Date;
        created_at: string | Date;
      }>(
        `SELECT id::text, title, company, note, due_at::text, created_at::text
           FROM personal_follow_ups
          WHERE owner_oid = $1
            AND status = 'open'`,
        [actor.oid],
      ),
    ]);

    const nowMs = Date.now();
    const allItems: FollowUpItem[] = [
      ...locksRes.rows.map((l): FollowUpItem => {
        const dueAt = toIso(l.cooldown_until);
        return {
          key: `outreach_lock:${l.id}`,
          id: l.id,
          sourceKind: "outreach_lock",
          sourceLabel: "Claim",
          claimSourceLabel: resolveClaimSourceLabel(l.source_entity_type),
          sourceGroup: "claims",
          title: l.company_display,
          company: l.company_display,
          note: l.note,
          dueAt,
          bucket: classifyFollowUpBucket(dueAt, tzOffsetMinutes, nowMs),
          linkUrl: resolveEntityRoute(l.source_entity_type, l.source_entity_id),
          claimStatus: l.claim_status,
          createdAt: toIso(l.created_at),
        };
      }),
      ...manualRes.rows.map((m): FollowUpItem => {
        const dueAt = toIso(m.due_at);
        return {
          key: `manual:${m.id}`,
          id: m.id,
          sourceKind: "manual",
          sourceLabel: "Manual",
          claimSourceLabel: null,
          sourceGroup: "manual",
          title: m.title,
          company: m.company,
          note: m.note,
          dueAt,
          bucket: classifyFollowUpBucket(dueAt, tzOffsetMinutes, nowMs),
          linkUrl: null,
          claimStatus: null,
          createdAt: toIso(m.created_at),
        };
      }),
    ];

    allItems.sort((a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime());

    const matchesQuery = (item: FollowUpItem) => {
      if (!searchQ) return true;
      return (
        item.title.toLowerCase().includes(searchQ) ||
        item.company.toLowerCase().includes(searchQ) ||
        item.note.toLowerCase().includes(searchQ) ||
        item.sourceLabel.toLowerCase().includes(searchQ) ||
        Boolean(item.claimSourceLabel?.toLowerCase().includes(searchQ))
      );
    };

    const sourceMatched = allItems.filter(
      (item) => (sourceFilter === "all" || item.sourceGroup === sourceFilter) && matchesQuery(item),
    );
    const counts = {
      all: sourceMatched.length,
      overdue: sourceMatched.filter((i) => i.bucket === "overdue").length,
      today: sourceMatched.filter((i) => i.bucket === "today").length,
      upcoming: sourceMatched.filter((i) => i.bucket === "upcoming").length,
    };

    const bucketMatched =
      bucketFilter === "overdue" || bucketFilter === "today" || bucketFilter === "upcoming"
        ? allItems.filter((i) => i.bucket === bucketFilter)
        : allItems;

    const queryMatchedForSources = bucketMatched.filter(matchesQuery);
    const sourceCounts = {
      all: queryMatchedForSources.length,
      claims: queryMatchedForSources.filter((i) => i.sourceGroup === "claims").length,
      manual: queryMatchedForSources.filter((i) => i.sourceGroup === "manual").length,
    };

    const filteredItems =
      bucketFilter === "overdue" || bucketFilter === "today" || bucketFilter === "upcoming"
        ? sourceMatched.filter((i) => i.bucket === bucketFilter)
        : sourceMatched;

    sendJson(response, 200, {
      items: filteredItems,
      counts,
      sourceCounts,
    });
    return true;
  }

  // POST /api/personal/follow-ups — Create manual follow-up
  if (method === "POST" && path === "/api/personal/follow-ups") {
    if (!pool) throw new ApiError(503, "PostgreSQL is required for personal follow-ups.");

    const parsed = createFollowUpSchema.safeParse(await readJson(request, 16_000));
    if (!parsed.success) {
      throw new ApiError(400, parsed.error.issues[0]?.message || "Invalid follow-up details.");
    }

    const dueDate = resolveDueDate({ dueAt: parsed.data.dueAt });
    const tzParam = Number(url.searchParams.get("tzOffsetMinutes") ?? 0);
    const tzOffsetMinutes = Number.isFinite(tzParam) ? tzParam : 0;

    const inserted = await pool.query<{
      id: string;
      title: string;
      company: string;
      note: string;
      due_at: string | Date;
      created_at: string | Date;
    }>(
      `INSERT INTO personal_follow_ups (owner_oid, title, company, note, due_at)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id::text, title, company, note, due_at::text, created_at::text`,
      [actor.oid, parsed.data.title, parsed.data.company, parsed.data.note, dueDate.toISOString()],
    );
    const row = inserted.rows[0]!;
    const dueIso = toIso(row.due_at);

    await recordAuditEvent(pool, {
      actorOid: actor.oid,
      action: "personal_followup.created",
      entityType: "personal_follow_up",
      entityId: row.id,
      details: { title: row.title, company: row.company, dueAt: dueIso },
    });

    sendJson(response, 201, {
      item: {
        key: `manual:${row.id}`,
        id: row.id,
        sourceKind: "manual",
        sourceLabel: "Manual",
        claimSourceLabel: null,
        sourceGroup: "manual",
        title: row.title,
        company: row.company,
        note: row.note,
        dueAt: dueIso,
        bucket: classifyFollowUpBucket(dueIso, tzOffsetMinutes),
        linkUrl: null,
        claimStatus: null,
        createdAt: toIso(row.created_at),
      } satisfies FollowUpItem,
    });
    return true;
  }

  // PATCH /api/personal/follow-ups/:sourceKind/:id — Done / Snooze / Stage update
  const patchMatch = path.match(/^\/api\/personal\/follow-ups\/([^/]+)\/([^/]+)$/);
  if (method === "PATCH" && patchMatch) {
    if (!pool) throw new ApiError(503, "PostgreSQL is required for personal follow-ups.");

    const sourceKind = decodeURIComponent(patchMatch[1]!);
    const itemId = decodeURIComponent(patchMatch[2]!);
    const parsed = patchFollowUpSchema.safeParse(await readJson(request, 16_000));
    if (!parsed.success) {
      throw new ApiError(400, parsed.error.issues[0]?.message || "Invalid follow-up update.");
    }

    if (sourceKind === "outreach_lock") {
      if (!UUID_REGEX.test(itemId)) throw new ApiError(400, "Invalid claim ID.");

      if (parsed.data.action === "done") {
        const res = await pool.query<{ normalized_company: string; company_display: string }>(
          `UPDATE account_outreach_locks
              SET claim_status = 'closed',
                  cooldown_until = now(),
                  updated_at = now()
            WHERE id = $1::uuid
              AND claimed_by_oid = $2
          RETURNING normalized_company, company_display`,
          [itemId, actor.oid],
        );
        const closed = res.rows[0];
        if (!closed) throw new ApiError(404, "Claimed account not found.");
        await recordAuditEvent(pool, {
          actorOid: actor.oid,
          action: "outreach_lock.closed",
          entityType: "outreach_lock",
          entityId: closed.normalized_company,
          details: { company: closed.company_display, status: "closed" },
        });
        sendJson(response, 200, { ok: true, id: itemId, sourceKind, action: "done", claimStatus: "closed" });
        return true;
      }

      if (parsed.data.action === "snooze") {
        const nextDue = resolveDueDate({ dueAt: parsed.data.dueAt, snoozeDays: parsed.data.snoozeDays });
        const res = await pool.query(
          `UPDATE account_outreach_locks
              SET cooldown_until = $3,
                  updated_at = now()
            WHERE id = $1::uuid
              AND claimed_by_oid = $2`,
          [itemId, actor.oid, nextDue.toISOString()],
        );
        if ((res.rowCount ?? 0) === 0) throw new ApiError(404, "Claimed account not found.");
        sendJson(response, 200, {
          ok: true,
          id: itemId,
          sourceKind,
          action: "snooze",
          dueAt: nextDue.toISOString(),
        });
        return true;
      }

      if (parsed.data.action === "update_stage") {
        const nextStatus = parsed.data.claimStatus;
        if (!nextStatus) throw new ApiError(400, "Provide claimStatus to update stage.");
        const res = await pool.query<{ normalized_company: string; company_display: string }>(
          `UPDATE account_outreach_locks
              SET claim_status = $3,
                  cooldown_until = CASE WHEN $3 IN ('won', 'closed') THEN now() ELSE cooldown_until END,
                  updated_at = now()
            WHERE id = $1::uuid
              AND claimed_by_oid = $2
          RETURNING normalized_company, company_display`,
          [itemId, actor.oid, nextStatus],
        );
        const updated = res.rows[0];
        if (!updated) throw new ApiError(404, "Claimed account not found.");
        await recordAuditEvent(pool, {
          actorOid: actor.oid,
          action: `outreach_lock.${nextStatus}`,
          entityType: "outreach_lock",
          entityId: updated.normalized_company,
          details: { company: updated.company_display, status: nextStatus },
        });
        sendJson(response, 200, { ok: true, id: itemId, sourceKind, action: "update_stage", claimStatus: nextStatus });
        return true;
      }
    }

    if (sourceKind === "manual") {
      if (!UUID_REGEX.test(itemId)) throw new ApiError(400, "Invalid follow-up ID.");

      if (parsed.data.action === "done") {
        const res = await pool.query(
          `UPDATE personal_follow_ups
              SET status = 'done',
                  completed_at = now(),
                  updated_at = now()
            WHERE id = $1::uuid
              AND owner_oid = $2`,
          [itemId, actor.oid],
        );
        if ((res.rowCount ?? 0) === 0) throw new ApiError(404, "Follow-up not found.");
        sendJson(response, 200, { ok: true, id: itemId, sourceKind, action: "done" });
        return true;
      }

      if (parsed.data.action === "snooze") {
        const nextDue = resolveDueDate({ dueAt: parsed.data.dueAt, snoozeDays: parsed.data.snoozeDays });
        const res = await pool.query(
          `UPDATE personal_follow_ups
              SET due_at = $3,
                  updated_at = now()
            WHERE id = $1::uuid
              AND owner_oid = $2`,
          [itemId, actor.oid, nextDue.toISOString()],
        );
        if ((res.rowCount ?? 0) === 0) throw new ApiError(404, "Follow-up not found.");
        sendJson(response, 200, {
          ok: true,
          id: itemId,
          sourceKind,
          action: "snooze",
          dueAt: nextDue.toISOString(),
        });
        return true;
      }
    }

    throw new ApiError(404, "Unsupported follow-up source or action.");
  }

  // DELETE /api/personal/follow-ups/manual/:id
  const deleteMatch = path.match(/^\/api\/personal\/follow-ups\/manual\/([^/]+)$/);
  if (method === "DELETE" && deleteMatch) {
    if (!pool) throw new ApiError(503, "PostgreSQL is required for personal follow-ups.");
    const itemId = decodeURIComponent(deleteMatch[1]!);
    if (!UUID_REGEX.test(itemId)) throw new ApiError(400, "Invalid follow-up ID.");
    const res = await pool.query(
      `DELETE FROM personal_follow_ups WHERE id = $1::uuid AND owner_oid = $2`,
      [itemId, actor.oid],
    );
    if ((res.rowCount ?? 0) === 0) throw new ApiError(404, "Follow-up not found.");
    sendJson(response, 200, { deleted: true, id: itemId });
    return true;
  }

  // Resolve caller local today string (`YYYY-MM-DD`) and local HH:MM once for To-Dos
  const tzRawTodo = url.searchParams.get("tzOffsetMinutes");
  const hasExplicitTzTodo = tzRawTodo !== null && tzRawTodo !== "" && Number.isFinite(Number(tzRawTodo));
  const tzOffsetTodo = hasExplicitTzTodo
    ? Math.max(-840, Math.min(840, Math.trunc(Number(tzRawTodo))))
    : 0;
  const dbTzOffsetTodo = hasExplicitTzTodo ? tzOffsetTodo : -330;
  const todayStr = resolveLocalTodayDateString(tzOffsetTodo);
  const nowTimeStr = resolveLocalNowTimeString(tzOffsetTodo);

  // GET /api/personal/todos
  if (method === "GET" && path === "/api/personal/todos") {
    if (!pool) {
      sendJson(response, 200, {
        items: [],
        counts: { all: 0, open: 0, today: 0, completed: 0 },
      });
      return true;
    }

    const res = await pool.query<TodoRow>(
      `SELECT id::text, title, note, priority, recurrence, due_date::text, due_time,
              is_completed, completed_at::text, created_at::text, updated_at::text
         FROM personal_todos
        WHERE owner_oid = $1`,
      [actor.oid],
    );

    const nowMs = Date.now();
    const COMPLETED_RETENTION_MS = 24 * 3_600_000;
    const expiredOneTimeIds: string[] = [];
    const rolloverIds: string[] = [];
    for (const row of res.rows) {
      const rec = row.recurrence === "daily" ? "daily" : "one_time";
      if (rec === "one_time") {
        if (row.is_completed && row.completed_at) {
          const completedMs = new Date(row.completed_at).getTime();
          if (Number.isFinite(completedMs) && nowMs - completedMs >= COMPLETED_RETENTION_MS) {
            expiredOneTimeIds.push(row.id);
          }
        }
        continue;
      }

      const rowDue = row.due_date ? String(row.due_date).slice(0, 10) : null;
      const completedLocalDate = row.completed_at
        ? resolveLocalTodayDateString(tzOffsetTodo, new Date(row.completed_at).getTime())
        : null;
      const completedOnPriorDay =
        row.is_completed &&
        (!completedLocalDate || completedLocalDate < todayStr) &&
        (!rowDue || rowDue <= todayStr);
      const missedOnPriorDay = !row.is_completed && (!rowDue || rowDue < todayStr);
      if (completedOnPriorDay || missedOnPriorDay) {
        rolloverIds.push(row.id);
      }
    }

    if (expiredOneTimeIds.length > 0) {
      await pool.query(
        `DELETE FROM personal_todos
          WHERE id = ANY($1::uuid[])
            AND owner_oid = $2`,
        [expiredOneTimeIds, actor.oid],
      );
    }

    if (rolloverIds.length > 0) {
      await pool.query(
        `UPDATE personal_todos
            SET is_completed = false,
                completed_at = NULL,
                due_date = $2::date,
                updated_at = now()
          WHERE id = ANY($1::uuid[])
            AND owner_oid = $3`,
        [rolloverIds, todayStr, actor.oid],
      );
      const rolloverSet = new Set(rolloverIds);
      for (const row of res.rows) {
        if (rolloverSet.has(row.id)) {
          row.is_completed = false;
          row.completed_at = null;
          row.due_date = todayStr;
        }
      }
    }

    const expiredSet = new Set(expiredOneTimeIds);
    const activeRows = expiredOneTimeIds.length > 0
      ? res.rows.filter((r) => !expiredSet.has(r.id))
      : res.rows;
    const items = activeRows.map((r) => mapTodoRow(r, todayStr, nowTimeStr));
    items.sort((a, b) => {
      if (a.isCompleted !== b.isCompleted) return a.isCompleted ? 1 : -1;
      if (!a.isCompleted) {
        if (a.dueDate && b.dueDate && a.dueDate !== b.dueDate) {
          return a.dueDate.localeCompare(b.dueDate);
        }
        if (Boolean(a.dueDate) !== Boolean(b.dueDate)) {
          return a.dueDate ? -1 : 1;
        }
        if (a.dueDate && b.dueDate && a.dueDate === b.dueDate) {
          const timeCmp = (a.dueTime ?? "99:99").localeCompare(b.dueTime ?? "99:99");
          if (timeCmp !== 0) return timeCmp;
        }
        const priDiff = TODO_PRIORITY_RANK[a.priority] - TODO_PRIORITY_RANK[b.priority];
        if (priDiff !== 0) return priDiff;
        return b.createdAt.localeCompare(a.createdAt);
      }
      return (b.completedAt ?? b.updatedAt).localeCompare(a.completedAt ?? a.updatedAt);
    });

    const openItems = items.filter((t) => !t.isCompleted);
    const counts = {
      all: items.length,
      open: openItems.length,
      today: openItems.filter((t) => t.dueBucket === "overdue" || t.dueBucket === "today").length,
      completed: items.length - openItems.length,
    };

    sendJson(response, 200, { items, counts });
    return true;
  }

  // POST /api/personal/todos
  if (method === "POST" && path === "/api/personal/todos") {
    if (!pool) throw new ApiError(503, "PostgreSQL is required for personal to-dos.");

    const parsed = createTodoSchema.safeParse(await readJson(request, 16_000));
    if (!parsed.success) {
      throw new ApiError(400, parsed.error.issues[0]?.message || "Invalid task details.");
    }

    const recurrence: TodoRecurrence = parsed.data.recurrence;
    const dueTime = normalizeDueTimeInput(parsed.data.dueTime);
    let dueDate = normalizeDueDateInput(parsed.data.dueDate);
    if ((recurrence === "daily" || dueTime !== null) && !dueDate) {
      dueDate = todayStr;
    }

    const inserted = await pool.query<TodoRow>(
      `INSERT INTO personal_todos (owner_oid, title, note, priority, recurrence, due_date, due_time, tz_offset_minutes)
       VALUES ($1, $2, $3, $4, $5, $6::date, $7, $8)
       RETURNING id::text, title, note, priority, recurrence, due_date::text, due_time,
                 is_completed, completed_at::text, created_at::text, updated_at::text`,
      [actor.oid, parsed.data.title, parsed.data.note, parsed.data.priority, recurrence, dueDate, dueTime, dbTzOffsetTodo],
    );
    const row = inserted.rows[0]!;
    await recordAuditEvent(pool, {
      actorOid: actor.oid,
      action: "personal_todo.created",
      entityType: "personal_todo",
      entityId: row.id,
      details: { title: row.title, priority: row.priority, recurrence, dueDate, dueTime },
    });

    sendJson(response, 201, { item: mapTodoRow(row, todayStr, nowTimeStr) });
    return true;
  }

  // DELETE /api/personal/todos/completed — Clear completed one-time tasks (keep daily tasks intact)
  if (method === "DELETE" && path === "/api/personal/todos/completed") {
    if (!pool) throw new ApiError(503, "PostgreSQL is required for personal to-dos.");
    const res = await pool.query(
      `DELETE FROM personal_todos
        WHERE owner_oid = $1
          AND is_completed = true
          AND recurrence = 'one_time'`,
      [actor.oid],
    );
    sendJson(response, 200, { deletedCount: res.rowCount ?? 0 });
    return true;
  }

  // PATCH / DELETE /api/personal/todos/:id
  const todoItemMatch = path.match(/^\/api\/personal\/todos\/([^/]+)$/);
  if (todoItemMatch) {
    if (!pool) throw new ApiError(503, "PostgreSQL is required for personal to-dos.");
    const todoId = decodeURIComponent(todoItemMatch[1]!);
    if (!UUID_REGEX.test(todoId)) throw new ApiError(400, "Invalid task ID.");

    if (method === "PATCH") {
      const parsed = patchTodoSchema.safeParse(await readJson(request, 16_000));
      if (!parsed.success) {
        throw new ApiError(400, parsed.error.issues[0]?.message || "Invalid task update.");
      }

      const updates: string[] = [];
      const params: unknown[] = [todoId, actor.oid];

      if (parsed.data.title !== undefined) {
        params.push(parsed.data.title);
        updates.push(`title = $${params.length}`);
      }
      if (parsed.data.note !== undefined) {
        params.push(parsed.data.note);
        updates.push(`note = $${params.length}`);
      }
      if (parsed.data.priority !== undefined) {
        params.push(parsed.data.priority);
        updates.push(`priority = $${params.length}`);
      }
      if (parsed.data.recurrence !== undefined) {
        params.push(parsed.data.recurrence);
        updates.push(`recurrence = $${params.length}`);
      }

      const normalizedDate =
        parsed.data.dueDate !== undefined ? normalizeDueDateInput(parsed.data.dueDate) : undefined;
      const normalizedTime =
        parsed.data.dueTime !== undefined ? normalizeDueTimeInput(parsed.data.dueTime) : undefined;

      if (normalizedDate !== undefined) {
        if (normalizedDate === null && (parsed.data.recurrence === "daily" || normalizedTime)) {
          params.push(todayStr);
          updates.push(`due_date = $${params.length}::date`);
        } else {
          params.push(normalizedDate);
          updates.push(`due_date = $${params.length}::date`);
          if (normalizedDate === null && normalizedTime === undefined && parsed.data.recurrence !== "daily") {
            updates.push(`due_time = NULL`);
          }
        }
      } else if (parsed.data.recurrence === "daily" || (normalizedTime !== undefined && normalizedTime !== null)) {
        params.push(todayStr);
        updates.push(`due_date = COALESCE(due_date, $${params.length}::date)`);
      }

      if (normalizedTime !== undefined) {
        params.push(normalizedTime);
        updates.push(`due_time = $${params.length}`);
      }
      if (hasExplicitTzTodo) {
        params.push(tzOffsetTodo);
        updates.push(`tz_offset_minutes = $${params.length}`);
      }
      if (parsed.data.isCompleted !== undefined) {
        params.push(parsed.data.isCompleted);
        updates.push(`is_completed = $${params.length}`);
        updates.push(
          parsed.data.isCompleted ? `completed_at = now()` : `completed_at = NULL`,
        );
      }

      if (updates.length === 0) {
        throw new ApiError(400, "No valid task fields to update.");
      }
      updates.push(`updated_at = now()`);

      const updated = await pool.query<TodoRow>(
        `UPDATE personal_todos
            SET ${updates.join(", ")}
          WHERE id = $1::uuid
            AND owner_oid = $2
        RETURNING id::text, title, note, priority, recurrence, due_date::text, due_time,
                  is_completed, completed_at::text, created_at::text, updated_at::text`,
        params,
      );
      const row = updated.rows[0];
      if (!row) throw new ApiError(404, "Task not found.");
      sendJson(response, 200, { item: mapTodoRow(row, todayStr, nowTimeStr) });
      return true;
    }

    if (method === "DELETE") {
      const deleted = await pool.query(
        `DELETE FROM personal_todos WHERE id = $1::uuid AND owner_oid = $2`,
        [todoId, actor.oid],
      );
      if ((deleted.rowCount ?? 0) === 0) throw new ApiError(404, "Task not found.");
      sendJson(response, 200, { deleted: true, id: todoId });
      return true;
    }
  }

  // GET /api/personal/notes — List note summaries + auto-purge 30d+ trashed notes
  if (method === "GET" && path === "/api/personal/notes") {
    if (!pool) {
      sendJson(response, 200, {
        notes: [],
        counts: { active: 0, pinned: 0, trashed: 0 },
        allTags: [],
      });
      return true;
    }

    const res = await pool.query<NoteSummaryRow>(
      `SELECT id::text, title, LEFT(content_text, 220) AS excerpt_raw, tags,
              paper_tone, paper_ruling, font_family, font_size, sheet_width,
              is_pinned, word_count, is_trashed, trashed_at::text,
              created_at::text, updated_at::text
         FROM personal_notes
        WHERE owner_oid = $1
        ORDER BY is_trashed ASC, is_pinned DESC, updated_at DESC
        LIMIT 250`,
      [actor.oid],
    );

    const nowMs = Date.now();
    const TRASH_RETENTION_MS = 30 * 86_400_000;
    const expiredTrashIds: string[] = [];
    for (const row of res.rows) {
      if (row.is_trashed && row.trashed_at) {
        const trashedMs = new Date(row.trashed_at).getTime();
        if (Number.isFinite(trashedMs) && nowMs - trashedMs >= TRASH_RETENTION_MS) {
          expiredTrashIds.push(row.id);
        }
      }
    }

    if (expiredTrashIds.length > 0) {
      await pool.query(
        `DELETE FROM personal_notes WHERE id = ANY($1::uuid[]) AND owner_oid = $2`,
        [expiredTrashIds, actor.oid],
      );
    }

    const expiredSet = new Set(expiredTrashIds);
    const activeRows =
      expiredTrashIds.length > 0 ? res.rows.filter((r) => !expiredSet.has(r.id)) : res.rows;
    const notes = activeRows.map(mapNoteSummaryRow);

    const tagSet = new Map<string, string>();
    for (const note of notes) {
      if (note.isTrashed) continue;
      for (const tag of note.tags) {
        const key = tag.toLowerCase();
        if (!tagSet.has(key)) tagSet.set(key, tag);
      }
    }

    const nonTrashed = notes.filter((n) => !n.isTrashed);
    const counts = {
      active: nonTrashed.length,
      pinned: nonTrashed.filter((n) => n.isPinned).length,
      trashed: notes.length - nonTrashed.length,
    };

    sendJson(response, 200, {
      notes,
      counts,
      allTags: [...tagSet.values()].sort((a, b) => a.localeCompare(b)),
    });
    return true;
  }

  // POST /api/personal/notes — Create new Writer Pad note
  if (method === "POST" && path === "/api/personal/notes") {
    if (!pool) throw new ApiError(503, "PostgreSQL is required for personal notes.");

    const parsed = createNoteSchema.safeParse(await readJson(request, 2_500_000));
    if (!parsed.success) {
      throw new ApiError(400, parsed.error.issues[0]?.message || "Invalid note payload.");
    }

    const contentJson = parsed.data.contentJson ?? EMPTY_TIPTAP_DOC;
    const contentText = (
      parsed.data.contentText !== undefined
        ? parsed.data.contentText
        : extractTextFromTipTapDoc(contentJson)
    ).slice(0, 400_000);
    const tags = normalizeNoteTags(parsed.data.tags);
    const wordCount = computeWordCount(contentText);

    const inserted = await pool.query<NoteDetailRow>(
      `INSERT INTO personal_notes (
         owner_oid, title, content_json, content_text, tags,
         paper_tone, paper_ruling, font_family, font_size, sheet_width,
         is_pinned, word_count
       )
       VALUES ($1, $2, $3::jsonb, $4, $5::text[], $6, $7, $8, $9, $10, $11, $12)
       RETURNING id::text, title, content_json, content_text, tags,
                 paper_tone, paper_ruling, font_family, font_size, sheet_width,
                 is_pinned, word_count, is_trashed, trashed_at::text,
                 created_at::text, updated_at::text`,
      [
        actor.oid,
        parsed.data.title.trim().slice(0, 240),
        JSON.stringify(contentJson),
        contentText,
        tags,
        parsed.data.paperTone,
        parsed.data.paperRuling,
        parsed.data.fontFamily,
        parsed.data.fontSize,
        parsed.data.sheetWidth,
        parsed.data.isPinned,
        wordCount,
      ],
    );
    const row = inserted.rows[0]!;
    await recordAuditEvent(pool, {
      actorOid: actor.oid,
      action: "personal_note.created",
      entityType: "personal_note",
      entityId: row.id,
      details: { title: row.title || "Untitled", tags },
    });

    sendJson(response, 201, { note: mapNoteDetailRow(row) });
    return true;
  }

  // DELETE /api/personal/notes/trash — Empty Trash permanently
  if (method === "DELETE" && path === "/api/personal/notes/trash") {
    if (!pool) throw new ApiError(503, "PostgreSQL is required for personal notes.");
    const res = await pool.query(
      `DELETE FROM personal_notes WHERE owner_oid = $1 AND is_trashed = true`,
      [actor.oid],
    );
    sendJson(response, 200, { deletedCount: res.rowCount ?? 0 });
    return true;
  }

  // GET / PATCH / DELETE /api/personal/notes/:id
  const noteItemMatch = path.match(/^\/api\/personal\/notes\/([^/]+)$/);
  if (noteItemMatch) {
    if (!pool) throw new ApiError(503, "PostgreSQL is required for personal notes.");
    const noteId = decodeURIComponent(noteItemMatch[1]!);
    if (!UUID_REGEX.test(noteId)) throw new ApiError(400, "Invalid note ID.");

    if (method === "GET") {
      const res = await pool.query<NoteDetailRow>(
        `SELECT id::text, title, content_json, content_text, tags,
                paper_tone, paper_ruling, font_family, font_size, sheet_width,
                is_pinned, word_count, is_trashed, trashed_at::text,
                created_at::text, updated_at::text
           FROM personal_notes
          WHERE id = $1::uuid
            AND owner_oid = $2`,
        [noteId, actor.oid],
      );
      const row = res.rows[0];
      if (!row) throw new ApiError(404, "Note not found.");
      sendJson(response, 200, { note: mapNoteDetailRow(row) });
      return true;
    }

    if (method === "PATCH") {
      const parsed = patchNoteSchema.safeParse(await readJson(request, 2_500_000));
      if (!parsed.success) {
        throw new ApiError(400, parsed.error.issues[0]?.message || "Invalid note update.");
      }

      const updates: string[] = [];
      const params: unknown[] = [noteId, actor.oid];

      if (parsed.data.title !== undefined) {
        params.push(parsed.data.title.trim().slice(0, 240));
        updates.push(`title = $${params.length}`);
      }
      if (parsed.data.contentJson !== undefined) {
        params.push(JSON.stringify(parsed.data.contentJson));
        updates.push(`content_json = $${params.length}::jsonb`);
      }
      if (parsed.data.contentText !== undefined || parsed.data.contentJson !== undefined) {
        const nextText = (
          parsed.data.contentText !== undefined
            ? parsed.data.contentText
            : extractTextFromTipTapDoc(parsed.data.contentJson)
        ).slice(0, 400_000);
        params.push(nextText);
        updates.push(`content_text = $${params.length}`);
        params.push(computeWordCount(nextText));
        updates.push(`word_count = $${params.length}`);
      }
      if (parsed.data.tags !== undefined) {
        params.push(normalizeNoteTags(parsed.data.tags));
        updates.push(`tags = $${params.length}::text[]`);
      }
      if (parsed.data.paperTone !== undefined) {
        params.push(parsed.data.paperTone);
        updates.push(`paper_tone = $${params.length}`);
      }
      if (parsed.data.paperRuling !== undefined) {
        params.push(parsed.data.paperRuling);
        updates.push(`paper_ruling = $${params.length}`);
      }
      if (parsed.data.fontFamily !== undefined) {
        params.push(parsed.data.fontFamily);
        updates.push(`font_family = $${params.length}`);
      }
      if (parsed.data.fontSize !== undefined) {
        params.push(parsed.data.fontSize);
        updates.push(`font_size = $${params.length}`);
      }
      if (parsed.data.sheetWidth !== undefined) {
        params.push(parsed.data.sheetWidth);
        updates.push(`sheet_width = $${params.length}`);
      }
      if (parsed.data.isPinned !== undefined) {
        params.push(parsed.data.isPinned);
        updates.push(`is_pinned = $${params.length}`);
      }
      if (parsed.data.isTrashed !== undefined) {
        params.push(parsed.data.isTrashed);
        updates.push(`is_trashed = $${params.length}`);
        updates.push(
          parsed.data.isTrashed ? `trashed_at = COALESCE(trashed_at, now()), is_pinned = false` : `trashed_at = NULL`,
        );
      }

      if (updates.length === 0) {
        throw new ApiError(400, "No valid note fields to update.");
      }
      updates.push(`updated_at = now()`);

      const updated = await pool.query<NoteDetailRow>(
        `UPDATE personal_notes
            SET ${updates.join(", ")}
          WHERE id = $1::uuid
            AND owner_oid = $2
        RETURNING id::text, title, content_json, content_text, tags,
                  paper_tone, paper_ruling, font_family, font_size, sheet_width,
                  is_pinned, word_count, is_trashed, trashed_at::text,
                  created_at::text, updated_at::text`,
        params,
      );
      const row = updated.rows[0];
      if (!row) throw new ApiError(404, "Note not found.");
      sendJson(response, 200, { note: mapNoteDetailRow(row) });
      return true;
    }

    if (method === "DELETE") {
      const permanent = url.searchParams.get("permanent") === "true";
      if (permanent) {
        const deleted = await pool.query(
          `DELETE FROM personal_notes WHERE id = $1::uuid AND owner_oid = $2`,
          [noteId, actor.oid],
        );
        if ((deleted.rowCount ?? 0) === 0) throw new ApiError(404, "Note not found.");
        sendJson(response, 200, { deleted: true, permanent: true, id: noteId });
        return true;
      }

      const trashed = await pool.query(
        `UPDATE personal_notes
            SET is_trashed = true,
                trashed_at = COALESCE(trashed_at, now()),
                is_pinned = false,
                updated_at = now()
          WHERE id = $1::uuid
            AND owner_oid = $2`,
        [noteId, actor.oid],
      );
      if ((trashed.rowCount ?? 0) === 0) throw new ApiError(404, "Note not found.");
      sendJson(response, 200, { deleted: false, trashed: true, id: noteId });
      return true;
    }
  }

  return false;
}
