import { z } from "zod";
import type { QueryResult, QueryResultRow } from "pg";
import type { CurrentUser } from "./types";

export const DEFAULT_NEWSLETTER_ALLOWED_ORIGINS = [
  "https://meshdefend.ai",
  "https://www.meshdefend.ai",
  "https://meshdefend.com",
  "https://www.meshdefend.com",
  "http://localhost:3000",
  "http://localhost:3001",
  "http://127.0.0.1:3001",
  "http://127.0.0.1:3011",
] as const;

export function isLoopbackDevOrigin(origin: string): boolean {
  try {
    const parsed = new URL(origin);
    const host = parsed.hostname.toLowerCase();
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      (host === "localhost" ||
        host.endsWith(".localhost") ||
        host === "127.0.0.1" ||
        host === "[::1]" ||
        host === "::1")
    );
  } catch {
    return false;
  }
}

export const newsletterSubscribeSchema = z.object({
  email: z
    .string()
    .trim()
    .min(3, "Enter a valid email address.")
    .max(254, "Email address must be 254 characters or fewer.")
    .email("Enter a valid email address.")
    .transform((v) => v.toLowerCase()),
  sourcePage: z.string().trim().max(200).optional(),
  website: z.string().max(200).optional(),
});

export const newsletterUpdateSchema = z.object({
  id: z.string().uuid("Invalid subscriber ID."),
  status: z.enum(["active", "unsubscribed"]),
});

export const newsletterIdSchema = z.string().uuid("Invalid subscriber ID.");

export type NewsletterSubscriberRow = {
  id: string;
  email: string;
  source_page: string;
  referrer: string;
  user_agent: string;
  status: "active" | "unsubscribed";
  submission_count: number;
  subscribed_at: string;
  last_subscribed_at: string;
  updated_at: string;
};

export type NewsletterSummary = {
  total: number;
  active: number;
  unsubscribed: number;
  last7Days: number;
};

export type QueryFn = <T extends QueryResultRow>(
  text: string,
  values?: readonly unknown[],
) => Promise<QueryResult<T>>;

export type ServiceResponse<T = unknown> = {
  status: number;
  body: T;
};

const CREATE_SUBSCRIBERS_DDL = `
CREATE TABLE IF NOT EXISTS newsletter_subscribers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  source_page TEXT NOT NULL DEFAULT '/',
  referrer TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'unsubscribed')),
  submission_count INTEGER NOT NULL DEFAULT 1,
  subscribed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_subscribed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_newsletter_subscribers_status_subscribed
  ON newsletter_subscribers(status, subscribed_at DESC);
CREATE INDEX IF NOT EXISTS idx_newsletter_subscribers_last_subscribed
  ON newsletter_subscribers(last_subscribed_at DESC);
`;

export function parseAllowedOrigins(rawEnv?: string | null): string[] {
  const configured = rawEnv?.trim();
  const list = configured
    ? configured.split(",")
    : [...DEFAULT_NEWSLETTER_ALLOWED_ORIGINS];
  return list
    .map((item) => item.trim().replace(/\/+$/, ""))
    .filter(Boolean);
}

export function buildNewsletterCorsHeaders(
  origin: string | null | undefined,
  rawEnv: string | null | undefined = process.env.NEWSLETTER_ALLOWED_ORIGINS,
): Record<string, string> {
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };

  const allowed = parseAllowedOrigins(rawEnv);
  if (allowed.includes("*")) {
    headers["Access-Control-Allow-Origin"] = "*";
    return headers;
  }

  const normalizedOrigin = (origin ?? "").trim().replace(/\/+$/, "");
  if (normalizedOrigin) {
    const matched =
      isLoopbackDevOrigin(normalizedOrigin) ||
      allowed.some(
        (candidate) => candidate.toLowerCase() === normalizedOrigin.toLowerCase(),
      );
    if (matched) {
      headers["Access-Control-Allow-Origin"] = origin!.trim();
    }
  }
  return headers;
}

export function normalizeSourcePage(raw?: string | null, referer?: string | null): string {
  const candidate = (raw ?? "").trim();
  if (candidate) {
    if (/^https?:\/\//i.test(candidate)) {
      try {
        const parsed = new URL(candidate);
        return `${parsed.pathname || "/"}${parsed.search}`.slice(0, 200) || "/";
      } catch {
        // Fallback to raw trimmed string below
      }
    }
    return (candidate.startsWith("/") ? candidate : `/${candidate}`).slice(0, 200);
  }

  const ref = (referer ?? "").trim();
  if (ref) {
    try {
      const parsed = new URL(ref);
      return `${parsed.pathname || "/"}${parsed.search}`.slice(0, 200) || "/";
    } catch {
      return "/";
    }
  }

  return "/";
}

export function escapeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? "" : String(value);
  const singleLine = raw.replace(/\r?\n|\r/g, " ").trim();
  const safe = /^[=+\-@\t\r]/.test(singleLine) ? `'${singleLine}` : singleLine;
  if (/[",\r\n]/.test(safe) || safe.startsWith("'")) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function formatSubscribersCsv(rows: NewsletterSubscriberRow[]): string {
  const headers = [
    "Email",
    "Status",
    "Source Page",
    "Submissions",
    "Subscribed At (UTC)",
    "Last Subscribed At (UTC)",
    "Referrer",
  ];
  const lines = [
    headers.map(escapeCsvCell).join(","),
    ...rows.map((row) =>
      [
        row.email,
        row.status,
        row.source_page || "/",
        row.submission_count,
        row.subscribed_at ? new Date(row.subscribed_at).toISOString() : "",
        row.last_subscribed_at ? new Date(row.last_subscribed_at).toISOString() : "",
        row.referrer || "",
      ]
        .map(escapeCsvCell)
        .join(","),
    ),
  ];
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

function isUndefinedTableError(err: unknown): boolean {
  return Boolean(
    err &&
      typeof err === "object" &&
      "code" in err &&
      (err as { code?: string }).code === "42P01",
  );
}

export async function withSubscribersSchema<T>(
  fn: () => Promise<T>,
  runQuery: QueryFn,
): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (!isUndefinedTableError(err)) throw err;
    await runQuery(CREATE_SUBSCRIBERS_DDL);
    return fn();
  }
}

export function canUserEditSubscribers(user: CurrentUser): boolean {
  return !user.preview && (user.roles.includes("admin") || user.roles.includes("approver") || user.roles.includes("member"));
}

export function canUserDeleteSubscribers(user: CurrentUser): boolean {
  return !user.preview && (user.roles.includes("admin") || user.roles.includes("approver"));
}

export async function processNewsletterSubscribe(
  rawBody: Record<string, unknown> | null,
  meta: { referer?: string | null; userAgent?: string | null },
  runQuery: QueryFn,
): Promise<ServiceResponse> {
  if (!rawBody) {
    return { status: 400, body: { error: "Invalid request payload." } };
  }

  // Silent honeypot sink: bots filling hidden "website" field get 200 without DB write.
  if (typeof rawBody.website === "string" && rawBody.website.trim().length > 0) {
    return { status: 200, body: { ok: true } };
  }

  const candidate = {
    email: typeof rawBody.email === "string" ? rawBody.email : "",
    sourcePage:
      typeof rawBody.sourcePage === "string"
        ? rawBody.sourcePage
        : typeof rawBody.source_page === "string"
          ? rawBody.source_page
          : undefined,
    website: typeof rawBody.website === "string" ? rawBody.website : undefined,
  };

  const parsed = newsletterSubscribeSchema.safeParse(candidate);
  if (!parsed.success) {
    return {
      status: 400,
      body: { error: parsed.error.issues[0]?.message ?? "Enter a valid email address." },
    };
  }

  const referer = (meta.referer ?? "").trim().slice(0, 500);
  const userAgent = (meta.userAgent ?? "").trim().slice(0, 500);
  const sourcePage = normalizeSourcePage(parsed.data.sourcePage, referer);

  const result = await withSubscribersSchema(
    () =>
      runQuery<{ inserted: boolean }>(
        `INSERT INTO newsletter_subscribers (
           email, source_page, referrer, user_agent, status, submission_count,
           subscribed_at, last_subscribed_at, updated_at
         )
         VALUES ($1, $2, $3, $4, 'active', 1, now(), now(), now())
         ON CONFLICT (email) DO UPDATE SET
           status = 'active',
           submission_count = newsletter_subscribers.submission_count + 1,
           last_subscribed_at = now(),
           source_page = CASE
             WHEN EXCLUDED.source_page <> '/' THEN EXCLUDED.source_page
             ELSE newsletter_subscribers.source_page
           END,
           referrer = CASE
             WHEN EXCLUDED.referrer <> '' THEN EXCLUDED.referrer
             ELSE newsletter_subscribers.referrer
           END,
           user_agent = CASE
             WHEN EXCLUDED.user_agent <> '' THEN EXCLUDED.user_agent
             ELSE newsletter_subscribers.user_agent
           END,
           updated_at = now()
         RETURNING (xmax = 0) AS inserted`,
        [parsed.data.email, sourcePage, referer, userAgent],
      ),
    runQuery,
  );

  const inserted = Boolean(result.rows[0]?.inserted);
  return {
    status: inserted ? 201 : 200,
    body: { ok: true, subscribed: true },
  };
}

export async function listNewsletterSubscribers(
  user: CurrentUser | null,
  filters: { search?: string; status?: string; format?: string },
  runQuery: QueryFn,
): Promise<ServiceResponse & { csv?: string }> {
  if (!user) {
    return { status: 401, body: { error: "Unauthorized. Sign in to view subscribers." } };
  }

  const search = (filters.search ?? "").trim().slice(0, 200);
  const statusParam = (filters.status ?? "all").trim().toLowerCase();
  const statusFilter = statusParam === "active" || statusParam === "unsubscribed" ? statusParam : "all";
  const format = (filters.format ?? "json").trim().toLowerCase();

  const conditions: string[] = [];
  const params: unknown[] = [];

  if (statusFilter !== "all") {
    params.push(statusFilter);
    conditions.push(`status = $${params.length}`);
  }
  if (search) {
    params.push(`%${search}%`);
    conditions.push(`(email ILIKE $${params.length} OR source_page ILIKE $${params.length})`);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const limit = format === "csv" ? 10_000 : 500;
  params.push(limit);

  const [rowsRes, summaryRes] = await withSubscribersSchema(
    () =>
      Promise.all([
        runQuery<NewsletterSubscriberRow>(
          `SELECT id, email, source_page, referrer, user_agent, status, submission_count,
                  subscribed_at, last_subscribed_at, updated_at
             FROM newsletter_subscribers
             ${whereClause}
            ORDER BY last_subscribed_at DESC, subscribed_at DESC
            LIMIT $${params.length}`,
          params,
        ),
        runQuery<{
          total: number;
          active: number;
          unsubscribed: number;
          last_7_days: number;
        }>(
          `SELECT
             count(*)::int AS total,
             count(*) FILTER (WHERE status = 'active')::int AS active,
             count(*) FILTER (WHERE status = 'unsubscribed')::int AS unsubscribed,
             count(*) FILTER (WHERE subscribed_at >= now() - interval '7 days')::int AS last_7_days
           FROM newsletter_subscribers`,
        ),
      ]),
    runQuery,
  );

  if (format === "csv") {
    return {
      status: 200,
      body: null,
      csv: formatSubscribersCsv(rowsRes.rows),
    };
  }

  const rawSummary = summaryRes.rows[0];
  return {
    status: 200,
    body: {
      subscribers: rowsRes.rows,
      summary: {
        total: rawSummary?.total ?? 0,
        active: rawSummary?.active ?? 0,
        unsubscribed: rawSummary?.unsubscribed ?? 0,
        last7Days: rawSummary?.last_7_days ?? 0,
      },
      permissions: {
        canEdit: canUserEditSubscribers(user),
        canDelete: canUserDeleteSubscribers(user),
        isPreview: Boolean(user.preview),
      },
    },
  };
}

export async function updateNewsletterSubscriberStatus(
  user: CurrentUser | null,
  body: unknown,
  runQuery: QueryFn,
): Promise<ServiceResponse> {
  if (!user) {
    return { status: 401, body: { error: "Unauthorized. Sign in to update subscribers." } };
  }
  if (user.preview) {
    return {
      status: 403,
      body: { error: "Preview mode is read-only. Sign in with a workspace account to edit subscribers." },
    };
  }
  if (!canUserEditSubscribers(user)) {
    return { status: 403, body: { error: "Your role does not allow updating subscriber status." } };
  }

  const parsed = newsletterUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return {
      status: 400,
      body: { error: parsed.error.issues[0]?.message ?? "Invalid subscriber update." },
    };
  }

  const updated = await withSubscribersSchema(
    () =>
      runQuery<NewsletterSubscriberRow>(
        `UPDATE newsletter_subscribers
            SET status = $2,
                updated_at = now()
          WHERE id = $1
          RETURNING id, email, source_page, referrer, user_agent, status, submission_count,
                    subscribed_at, last_subscribed_at, updated_at`,
        [parsed.data.id, parsed.data.status],
      ),
    runQuery,
  );

  const subscriber = updated.rows[0];
  if (!subscriber) {
    return { status: 404, body: { error: "Subscriber not found." } };
  }

  const action =
    parsed.data.status === "unsubscribed"
      ? "newsletter.subscriber_unsubscribed"
      : "newsletter.subscriber_reactivated";
  await runQuery(
    `INSERT INTO audit_events (actor_oid, action, entity_type, entity_id, details)
     VALUES ($1, $2, 'newsletter_subscribers', $3, $4::jsonb)`,
    [
      user.oid,
      action,
      subscriber.id,
      JSON.stringify({ email: subscriber.email, status: subscriber.status }),
    ],
  ).catch(() => {});

  return { status: 200, body: { ok: true, subscriber } };
}

export async function removeNewsletterSubscriber(
  user: CurrentUser | null,
  candidateId: unknown,
  runQuery: QueryFn,
): Promise<ServiceResponse> {
  if (!user) {
    return { status: 401, body: { error: "Unauthorized. Sign in to delete subscribers." } };
  }
  if (user.preview) {
    return {
      status: 403,
      body: { error: "Preview mode is read-only. Sign in with a workspace account to delete subscribers." },
    };
  }
  if (!canUserDeleteSubscribers(user)) {
    return { status: 403, body: { error: "Admin or approver role is required to delete subscribers." } };
  }

  const parsedId = newsletterIdSchema.safeParse(candidateId);
  if (!parsedId.success) {
    return {
      status: 400,
      body: { error: parsedId.error.issues[0]?.message ?? "Invalid subscriber ID." },
    };
  }

  const deleted = await withSubscribersSchema(
    () =>
      runQuery<{ id: string; email: string }>(
        `DELETE FROM newsletter_subscribers
          WHERE id = $1
          RETURNING id, email`,
        [parsedId.data],
      ),
    runQuery,
  );

  const removed = deleted.rows[0];
  if (!removed) {
    return { status: 404, body: { error: "Subscriber not found." } };
  }

  await runQuery(
    `INSERT INTO audit_events (actor_oid, action, entity_type, entity_id, details)
     VALUES ($1, 'newsletter.subscriber_deleted', 'newsletter_subscribers', $2, $3::jsonb)`,
    [user.oid, removed.id, JSON.stringify({ email: removed.email })],
  ).catch(() => {});

  return { status: 200, body: { ok: true, deletedId: removed.id } };
}
