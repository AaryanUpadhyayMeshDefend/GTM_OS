import type { IncomingMessage, ServerResponse } from "node:http";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import { ApiError, readJson, sendJson } from "../http/json.js";
import {
  assertRole,
  hasAnyRole,
  recordAuditEvent,
  type ActorContext,
  type TeamRole,
} from "../lib/team-rbac.js";
import { isCooldownActive, normalizeCompanyKey } from "../lib/team-outreach.js";
import { runFollowUpReminderSweeper, runMorningTeamDigest } from "../services/team-digests.js";

type Queryable = Pick<Pool, "query"> | Pick<PoolClient, "query">;

type PresenceEntry = {
  oid: string;
  name: string;
  department: string;
  expiresAt: number;
};

const cardPresenceMap = new Map<string, Map<string, PresenceEntry>>();
const PRESENCE_TTL_MS = 45_000;
const recentNotificationSweeps = new Map<string, number>();
const NOTIFICATION_SWEEP_COOLDOWN_MS = 60_000;

function presenceKey(entityType: string, entityId: string): string {
  return `${entityType}:${entityId}`;
}

function pruneAndListPresence(entityType: string, entityId: string, excludeOid?: string) {
  const key = presenceKey(entityType, entityId);
  const bucket = cardPresenceMap.get(key);
  if (!bucket) return [];
  const now = Date.now();
  const active: Array<{ oid: string; name: string; department: string }> = [];
  for (const [oid, entry] of bucket.entries()) {
    if (entry.expiresAt <= now) {
      bucket.delete(oid);
    } else if (oid !== excludeOid) {
      active.push({ oid: entry.oid, name: entry.name, department: entry.department });
    }
  }
  if (bucket.size === 0) cardPresenceMap.delete(key);
  return active;
}

export async function createTeamNotification(
  pool: Pool | null | undefined,
  input: {
    recipientOid: string;
    actorOid?: string | null;
    kind: string;
    title: string;
    body?: string;
    linkUrl?: string;
    entityType?: string;
    entityId?: string;
  },
) {
  if (!pool || !input.recipientOid) return;
  try {
    await pool.query(
      `INSERT INTO team_notifications (recipient_oid, actor_oid, kind, title, body, link_url, entity_type, entity_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        input.recipientOid,
        input.actorOid ?? null,
        input.kind,
        input.title.slice(0, 200),
        (input.body ?? "").slice(0, 500),
        input.linkUrl ?? "/",
        input.entityType ?? null,
        input.entityId ?? null,
      ],
    );
  } catch {
    // Non-fatal notification insert
  }
}

async function resolveMentionedOids(pool: Pool, body: string, explicitOids: string[]): Promise<string[]> {
  const set = new Set<string>(explicitOids.filter(Boolean));
  const atMatches = [...body.matchAll(/@([a-zA-Z0-9._-]+@[a-zA-Z0-9.-]+|[a-zA-Z0-9._-]{2,40})/g)].map((m) =>
    m[1].toLowerCase(),
  );
  if (atMatches.length > 0) {
    const members = await pool
      .query<{ entra_oid: string; display_name: string; email: string }>(
        `SELECT entra_oid, display_name, email FROM app_users WHERE active = true AND NULLIF(trim(email), '') IS NOT NULL`,
      )
      .catch(() => ({ rows: [] as Array<{ entra_oid: string; display_name: string; email: string }> }));
    for (const m of members.rows) {
      const emailLower = m.email.toLowerCase();
      const handle = emailLower.split("@")[0] ?? "";
      const nameSlug = m.display_name.toLowerCase().replace(/\s+/g, "");
      const firstName = m.display_name.toLowerCase().split(/\s+/)[0] ?? "";
      if (
        atMatches.includes(emailLower) ||
        (handle && atMatches.includes(handle)) ||
        (nameSlug && atMatches.includes(nameSlug)) ||
        (firstName && firstName.length >= 2 && atMatches.includes(firstName))
      ) {
        set.add(m.entra_oid);
      }
    }
  }
  return [...set];
}

const teamRolesSchema = z
  .array(z.enum(["admin", "approver", "member", "viewer"]))
  .min(1, "Select at least one role.")
  .max(4);

const adminUserPatchSchema = z
  .object({
    roles: teamRolesSchema.optional(),
    active: z.boolean().optional(),
    department: z.string().trim().min(1).max(60).optional(),
    revokeSession: z.boolean().optional(),
  })
  .strict();

const allowlistUpsertSchema = z
  .object({
    email: z.string().trim().email("Enter a valid email address.").max(200),
    defaultRole: z.enum(["admin", "approver", "member", "viewer"]).default("member"),
    department: z.string().trim().min(1).max(60).optional().default("GTM / Sales"),
    note: z.string().trim().max(300).optional().default(""),
  })
  .strict();

function normalizePath(pathname: string): string {
  return pathname.replace(/\/+$/, "") || "/";
}

function uniqueRoles(roles: TeamRole[]): TeamRole[] {
  return [...new Set(roles)];
}

async function ensureAnotherActiveAdminExists(db: Queryable, targetOid: string) {
  const res = await db.query<{ cnt: number }>(
    `SELECT COUNT(DISTINCT u.entra_oid)::int AS cnt
       FROM app_users u
       JOIN app_user_roles r ON r.entra_oid = u.entra_oid
      WHERE u.active = true
        AND r.role = 'admin'
        AND u.entra_oid <> $1`,
    [targetOid],
  );
  if ((res.rows[0]?.cnt ?? 0) < 1) {
    throw new ApiError(400, "At least one active Admin must remain assigned to the workspace.");
  }
}

export async function handleTeamRoutes(params: {
  request: IncomingMessage;
  response: ServerResponse;
  url: URL;
  actor: ActorContext;
  pool: Pool | undefined;
}): Promise<boolean> {
  const { request, response, url, actor, pool } = params;
  const path = normalizePath(url.pathname);
  if (path !== "/api/team" && !path.startsWith("/api/team/")) {
    return false;
  }
  const method = (request.method ?? "GET").toUpperCase();

  // GET /api/team/me
  if (method === "GET" && path === "/api/team/me") {
    sendJson(response, 200, { actor });
    return true;
  }

  // GET /api/team/members/suggest
  if (method === "GET" && path === "/api/team/members/suggest") {
    if (!pool) {
      sendJson(response, 200, {
        members: [
          {
            oid: actor.oid,
            displayName: actor.name,
            email: actor.email,
            department: actor.department,
            roles: actor.roles,
          },
        ],
      });
      return true;
    }

    const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();
    const res = await pool.query<{
      entra_oid: string;
      display_name: string;
      email: string;
      department: string;
      roles: string[] | null;
    }>(
      `SELECT u.entra_oid,
              COALESCE(NULLIF(u.display_name, ''), u.email) AS display_name,
              u.email,
              COALESCE(u.department, 'GTM / Sales') AS department,
              COALESCE(array_agg(r.role) FILTER (WHERE r.role IS NOT NULL), '{}') AS roles
         FROM app_users u
         LEFT JOIN app_user_roles r ON r.entra_oid = u.entra_oid
        WHERE u.active = true
          AND NULLIF(trim(u.email), '') IS NOT NULL
          AND ($1 = '' OR lower(u.display_name) LIKE $2 OR lower(u.email) LIKE $2 OR lower(u.department) LIKE $2)
        GROUP BY u.entra_oid
        ORDER BY lower(COALESCE(NULLIF(u.display_name, ''), u.email)) ASC
        LIMIT 100`,
      [q, `%${q}%`],
    );

    sendJson(response, 200, {
      members: res.rows.map((row) => ({
        oid: row.entra_oid,
        displayName: row.display_name,
        email: row.email,
        department: row.department,
        roles: row.roles ?? [],
      })),
    });
    return true;
  }

  // GET /api/team/activity
  if (method === "GET" && path === "/api/team/activity") {
    if (!pool) {
      sendJson(response, 200, { events: [] });
      return true;
    }
    const rawLimit = Number(url.searchParams.get("limit") ?? 60);
    const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.trunc(rawLimit), 1), 200) : 60;
    const entityType = (url.searchParams.get("entityType") ?? "").trim();
    const actorOid = (url.searchParams.get("actorOid") ?? "").trim();
    const q = (url.searchParams.get("q") ?? "").trim();

    const ACTIVITY_ENTITY_GROUPS: Record<string, readonly string[]> = {
      incidents: [
        "cyber_incident",
        "cyber_incidents",
        "cyber_incident_config",
        "cyber_capability",
        "cyber_company",
        "cyber_source",
      ],
      cyber_incidents: [
        "cyber_incident",
        "cyber_incidents",
        "cyber_incident_config",
        "cyber_capability",
        "cyber_company",
        "cyber_source",
      ],
      rfps: ["rfp_opportunity", "rfp_source", "rfp_pipeline"],
      hiring: ["hiring_signal", "hiring_company", "hiring_radar"],
      blogs: ["blog_content", "blog_article", "blog_source"],
      blog_content: ["blog_content", "blog_article", "blog_source"],
      social: ["linkedin_post", "generated_draft"],
      generated_draft: ["generated_draft", "linkedin_post"],
      collections: ["team_collection", "outreach_lock"],
      brain: ["knowledge_brain", "super_intel_action"],
      knowledge_brain: ["knowledge_brain", "super_intel_action"],
      access: ["app_user", "team_email_allowlist"],
      app_user: ["app_user", "team_email_allowlist"],
    };

    const entityTypes = !entityType
      ? []
      : [...(ACTIVITY_ENTITY_GROUPS[entityType] ?? [entityType])];

    const res = await pool.query<{
      id: string;
      actor_oid: string | null;
      actor_name: string | null;
      actor_email: string | null;
      actor_department: string | null;
      action: string;
      entity_type: string;
      entity_id: string;
      details: Record<string, unknown> | null;
      created_at: string;
    }>(
      `SELECT a.id::text,
              a.actor_oid,
              COALESCE(NULLIF(u.display_name, ''), u.email, a.actor_oid, 'System') AS actor_name,
              COALESCE(u.email, '') AS actor_email,
              COALESCE(u.department, '') AS actor_department,
              a.action,
              a.entity_type,
              a.entity_id,
              a.details,
              a.created_at::text
         FROM audit_events a
         LEFT JOIN app_users u ON u.entra_oid = a.actor_oid
        WHERE ($1::int = 0 OR a.entity_type = ANY($2::text[]))
          AND ($3 = '' OR a.actor_oid = $3)
          AND (
            $4 = ''
            OR a.action ILIKE '%' || $4 || '%'
            OR a.entity_id ILIKE '%' || $4 || '%'
            OR a.entity_type ILIKE '%' || $4 || '%'
            OR COALESCE(a.details::text, '') ILIKE '%' || $4 || '%'
            OR COALESCE(u.display_name, '') ILIKE '%' || $4 || '%'
            OR COALESCE(u.email, '') ILIKE '%' || $4 || '%'
          )
        ORDER BY a.created_at DESC
        LIMIT $5`,
      [entityTypes.length, entityTypes, actorOid, q, limit],
    );

    sendJson(response, 200, {
      events: res.rows.map((row) => ({
        id: row.id,
        actorOid: row.actor_oid,
        actorName: row.actor_name ?? "System",
        actorEmail: row.actor_email ?? "",
        actorDepartment: row.actor_department ?? "",
        action: row.action,
        entityType: row.entity_type,
        entityId: row.entity_id,
        details: row.details ?? {},
        createdAt: row.created_at,
      })),
    });
    return true;
  }

  // Admin Console Routes
  if (path.startsWith("/api/team/admin")) {
    assertRole(actor, ["admin"], "Only workspace admins can manage team members, roles, or allowlists.");
    if (!pool) {
      throw new ApiError(503, "PostgreSQL is required for Team Admin management.");
    }

    // GET /api/team/admin/users
    if (method === "GET" && path === "/api/team/admin/users") {
      const [usersRes, allowlistRes] = await Promise.all([
        pool.query<{
          entra_oid: string;
          display_name: string;
          email: string;
          department: string | null;
          active: boolean;
          email_verified_at: string | null;
          session_version: number | null;
          last_login_at: string | null;
          created_at: string;
          roles: string[] | null;
        }>(
          `SELECT u.entra_oid,
                  u.display_name,
                  u.email,
                  COALESCE(u.department, 'GTM / Sales') AS department,
                  u.active,
                  u.email_verified_at::text,
                  COALESCE(u.session_version, 1) AS session_version,
                  u.last_login_at::text,
                  u.created_at::text,
                  COALESCE(array_agg(r.role) FILTER (WHERE r.role IS NOT NULL), '{}') AS roles
             FROM app_users u
             LEFT JOIN app_user_roles r ON r.entra_oid = u.entra_oid
            GROUP BY u.entra_oid
            ORDER BY u.active DESC, u.last_login_at DESC NULLS LAST, u.created_at DESC`,
        ),
        pool.query<{
          email: string;
          default_role: string;
          department: string;
          invited_by: string;
          note: string;
          created_at: string;
        }>(
          `SELECT email, default_role, department, invited_by, note, created_at::text
             FROM team_email_allowlist
            ORDER BY created_at DESC`,
        ),
      ]);

      sendJson(response, 200, {
        users: usersRes.rows.map((u) => ({
          oid: u.entra_oid,
          displayName: u.display_name || u.email,
          email: u.email,
          department: u.department || "GTM / Sales",
          active: u.active,
          emailVerifiedAt: u.email_verified_at,
          sessionVersion: u.session_version ?? 1,
          lastLoginAt: u.last_login_at,
          createdAt: u.created_at,
          roles: (u.roles ?? []) as TeamRole[],
        })),
        allowlist: allowlistRes.rows.map((a) => ({
          email: a.email,
          defaultRole: a.default_role as TeamRole,
          department: a.department,
          invitedBy: a.invited_by,
          note: a.note,
          createdAt: a.created_at,
        })),
      });
      return true;
    }

    // PATCH /api/team/admin/users/:oid
    const userMatch = path.match(/^\/api\/team\/admin\/users\/([^/]+)$/);
    if (method === "PATCH" && userMatch) {
      const targetOid = decodeURIComponent(userMatch[1]);
      const parsed = adminUserPatchSchema.safeParse(await readJson(request, 64_000));
      if (!parsed.success) {
        throw new ApiError(400, parsed.error.issues[0]?.message || "Invalid team user update.");
      }

      const nextRoles = parsed.data.roles ? uniqueRoles(parsed.data.roles) : undefined;
      const { active, department, revokeSession } = parsed.data;

      if (targetOid === actor.oid) {
        if (active === false) {
          throw new ApiError(400, "You cannot deactivate your own admin account.");
        }
        if (nextRoles && !nextRoles.includes("admin")) {
          throw new ApiError(400, "You cannot remove your own admin role.");
        }
      }

      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const existingRes = await client.query<{
          entra_oid: string;
          email: string;
          display_name: string;
          active: boolean;
          department: string;
          session_version: number;
          roles: string[] | null;
        }>(
          `SELECT u.entra_oid, u.email, u.display_name, u.active,
                  COALESCE(u.department, 'GTM / Sales') AS department,
                  COALESCE(u.session_version, 1) AS session_version,
                  COALESCE(array_agg(r.role) FILTER (WHERE r.role IS NOT NULL), '{}') AS roles
             FROM app_users u
             LEFT JOIN app_user_roles r ON r.entra_oid = u.entra_oid
            WHERE u.entra_oid = $1
            GROUP BY u.entra_oid`,
          [targetOid],
        );
        const existing = existingRes.rows[0];
        if (!existing) {
          throw new ApiError(404, "Team member not found.");
        }

        const wasAdmin = (existing.roles ?? []).includes("admin") && existing.active;
        const willRemainActive = active ?? existing.active;
        const willBeAdmin = nextRoles ? nextRoles.includes("admin") : (existing.roles ?? []).includes("admin");
        if (wasAdmin && (!willRemainActive || !willBeAdmin)) {
          await ensureAnotherActiveAdminExists(client, targetOid);
        }

        const shouldBumpSession = Boolean(revokeSession || active === false || nextRoles !== undefined);
        const nextSessionVersion = existing.session_version + (shouldBumpSession ? 1 : 0);

        await client.query(
          `UPDATE app_users
              SET active = COALESCE($2, active),
                  department = COALESCE($3, department),
                  session_version = $4,
                  updated_at = now()
            WHERE entra_oid = $1`,
          [targetOid, active ?? null, department ?? null, nextSessionVersion],
        );

        if (nextRoles) {
          await client.query(`DELETE FROM app_user_roles WHERE entra_oid = $1`, [targetOid]);
          for (const role of nextRoles) {
            await client.query(
              `INSERT INTO app_user_roles (entra_oid, role, granted_by) VALUES ($1, $2, $3)`,
              [targetOid, role, actor.oid],
            );
          }
        }

        await client.query("COMMIT");

        await recordAuditEvent(pool, {
          actorOid: actor.oid,
          action: "team.user_updated",
          entityType: "app_user",
          entityId: targetOid,
          details: {
            email: existing.email,
            roles: nextRoles ?? existing.roles ?? [],
            active: willRemainActive,
            department: department ?? existing.department,
            revokedSession: shouldBumpSession,
          },
        });

        sendJson(response, 200, {
          user: {
            oid: targetOid,
            displayName: existing.display_name || existing.email,
            email: existing.email,
            department: department ?? existing.department,
            active: willRemainActive,
            sessionVersion: nextSessionVersion,
            roles: (nextRoles ?? existing.roles ?? []) as TeamRole[],
          },
        });
        return true;
      } catch (err) {
        await client.query("ROLLBACK").catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    }

    // POST /api/team/admin/allowlist
    if (method === "POST" && path === "/api/team/admin/allowlist") {
      const parsed = allowlistUpsertSchema.safeParse(await readJson(request, 32_000));
      if (!parsed.success) {
        throw new ApiError(400, parsed.error.issues[0]?.message || "Invalid allowlist entry.");
      }
      const normalizedEmail = parsed.data.email.trim().toLowerCase();
      await pool.query(
        `INSERT INTO team_email_allowlist (email, default_role, department, invited_by, note)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (email) DO UPDATE
           SET default_role = EXCLUDED.default_role,
               department = EXCLUDED.department,
               invited_by = EXCLUDED.invited_by,
               note = EXCLUDED.note`,
        [
          normalizedEmail,
          parsed.data.defaultRole,
          parsed.data.department,
          actor.email || actor.oid,
          parsed.data.note,
        ],
      );

      await recordAuditEvent(pool, {
        actorOid: actor.oid,
        action: "team.allowlist_added",
        entityType: "team_email_allowlist",
        entityId: normalizedEmail,
        details: {
          email: normalizedEmail,
          defaultRole: parsed.data.defaultRole,
          department: parsed.data.department,
        },
      });

      sendJson(response, 201, {
        entry: {
          email: normalizedEmail,
          defaultRole: parsed.data.defaultRole,
          department: parsed.data.department,
          invitedBy: actor.email || actor.oid,
          note: parsed.data.note,
        },
      });
      return true;
    }

    // DELETE /api/team/admin/allowlist
    if (method === "DELETE" && path === "/api/team/admin/allowlist") {
      let email = (url.searchParams.get("email") ?? "").trim().toLowerCase();
      if (!email) {
        const body = (await readJson(request, 16_000).catch(() => null)) as { email?: string } | null;
        email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
      }
      if (!email) {
        throw new ApiError(400, "Provide the email to remove from the allowlist.");
      }
      const del = await pool.query(`DELETE FROM team_email_allowlist WHERE lower(email) = $1 RETURNING email`, [email]);
      if (!del.rowCount) {
        throw new ApiError(404, "Allowlist entry not found.");
      }
      await recordAuditEvent(pool, {
        actorOid: actor.oid,
        action: "team.allowlist_removed",
        entityType: "team_email_allowlist",
        entityId: email,
        details: { email },
      });
      sendJson(response, 200, { removed: true, email });
      return true;
    }

    // GET /api/team/admin/usage
    if (method === "GET" && path === "/api/team/admin/usage") {
      const rawHours = Number(url.searchParams.get("hours") ?? 24);
      const hours = Number.isFinite(rawHours) ? Math.min(Math.max(Math.trunc(rawHours), 1), 720) : 24;
      const res = await pool.query<{
        actor_oid: string;
        display_name: string | null;
        email: string | null;
        department: string | null;
        action_type: string;
        total_count: number;
        last_used_at: string;
      }>(
        `SELECT q.actor_oid,
                COALESCE(NULLIF(u.display_name, ''), u.email, q.actor_oid) AS display_name,
                COALESCE(u.email, '') AS email,
                COALESCE(u.department, '') AS department,
                q.action_type,
                SUM(q.count)::int AS total_count,
                MAX(q.updated_at)::text AS last_used_at
           FROM user_quota_usage q
           LEFT JOIN app_users u ON u.entra_oid = q.actor_oid
          WHERE q.bucket_hour >= now() - make_interval(hours => $1)
          GROUP BY q.actor_oid, u.display_name, u.email, u.department, q.action_type
          ORDER BY total_count DESC, display_name ASC`,
        [hours],
      );

      const totalRequests = res.rows.reduce((sum, row) => sum + Number(row.total_count || 0), 0);
      const limits: Record<string, number> = {
        cyber_sync: Number(process.env.QUOTA_CYBER_SYNC_HOURLY ?? 20),
        social_scan: Number(process.env.QUOTA_SOCIAL_SCAN_HOURLY ?? 15),
        blog_scrape: Number(process.env.QUOTA_BLOG_SCRAPE_HOURLY ?? 25),
        ai_generate: Number(process.env.QUOTA_AI_GENERATE_HOURLY ?? 50),
        rfp_ops: Number(process.env.QUOTA_RFP_OPS_HOURLY ?? 40),
        hiring_sync: Number(process.env.QUOTA_HIRING_SYNC_HOURLY ?? 20),
      };
      sendJson(response, 200, {
        hours,
        totalRequests,
        limits,
        rows: res.rows.map((r) => ({
          actorOid: r.actor_oid,
          displayName: r.display_name || r.actor_oid,
          email: r.email || "",
          department: r.department || "",
          actionType: r.action_type,
          count: r.total_count,
          hourlyLimit: limits[r.action_type] ?? null,
          lastUsedAt: r.last_used_at,
        })),
      });
      return true;
    }

    // GET /api/team/admin/deleted-posts (Recycle bin)
    if (method === "GET" && path === "/api/team/admin/deleted-posts") {
      const res = await pool.query<{
        post_id: string;
        author: string | null;
        post_text: string | null;
        published_at: string | null;
        deleted_at: string;
        deleted_by_oid: string | null;
        delete_reason: string | null;
        deleter_name: string | null;
      }>(
        `SELECT p.post_id,
                p.author,
                left(p.post_text, 280) AS post_text,
                p.published_at::text,
                p.deleted_at::text,
                p.deleted_by_oid,
                p.delete_reason,
                COALESCE(NULLIF(u.display_name, ''), u.email, p.deleted_by_oid) AS deleter_name
           FROM social_linkedin_posts p
           LEFT JOIN app_users u ON u.entra_oid = p.deleted_by_oid
          WHERE p.deleted_at IS NOT NULL
          ORDER BY p.deleted_at DESC
          LIMIT 100`,
      );
      sendJson(response, 200, {
        deletedPosts: res.rows.map((r) => ({
          postId: r.post_id,
          author: r.author || "Unknown Author",
          excerpt: r.post_text || "",
          publishedAt: r.published_at,
          deletedAt: r.deleted_at,
          deletedByOid: r.deleted_by_oid,
          deletedByName: r.deleter_name || "Team Member",
          reason: r.delete_reason || "",
        })),
      });
      return true;
    }

    // POST /api/team/admin/deleted-posts/restore
    if (method === "POST" && path === "/api/team/admin/deleted-posts/restore") {
      const body = (await readJson(request, 16_000).catch(() => ({}))) as { postId?: unknown };
      const postId = typeof body?.postId === "string" ? body.postId.trim() : "";
      if (!postId) throw new ApiError(400, "Provide postId to restore.");
      const restored = await pool.query(
        `UPDATE social_linkedin_posts
            SET deleted_at = NULL, deleted_by_oid = NULL, delete_reason = NULL
          WHERE post_id = $1 AND deleted_at IS NOT NULL
          RETURNING post_id`,
        [postId],
      );
      if (!restored.rowCount) throw new ApiError(404, "Soft-deleted post not found.");
      await recordAuditEvent(pool, {
        actorOid: actor.oid,
        action: "social_post.restored",
        entityType: "linkedin_post",
        entityId: postId,
        details: { postId },
      });
      sendJson(response, 200, { restored: true, postId });
      return true;
    }

    // DELETE /api/team/admin/deleted-posts (Permanent purge)
    if (method === "DELETE" && path === "/api/team/admin/deleted-posts") {
      let postId = (url.searchParams.get("postId") ?? "").trim();
      if (!postId) {
        const body = (await readJson(request, 16_000).catch(() => null)) as { postId?: string } | null;
        postId = typeof body?.postId === "string" ? body.postId.trim() : "";
      }
      if (!postId) throw new ApiError(400, "Provide postId to permanently remove.");
      const urnCandidates = /^urn:/.test(postId)
        ? [postId]
        : /^\d+$/.test(postId)
          ? [postId, `urn:li:activity:${postId}`]
          : [postId];
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const del = await client.query(`DELETE FROM social_linkedin_posts WHERE post_id = $1 RETURNING post_id`, [postId]);
        if (!del.rowCount) throw new ApiError(404, "Post not found.");
        await client.query(`DELETE FROM social_linkedin_saved_posts WHERE post_id = $1 AND source <> 'people-tracker'`, [postId]);
        await client.query(`DELETE FROM linkedin_corpus_index_queue WHERE urn = ANY($1::text[])`, [urnCandidates]);
        await client.query(`DELETE FROM linkedin_posts_corpus WHERE urn = ANY($1::text[])`, [urnCandidates]);
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK").catch(() => {});
        throw err;
      } finally {
        client.release();
      }
      await recordAuditEvent(pool, {
        actorOid: actor.oid,
        action: "social_post.purged",
        entityType: "linkedin_post",
        entityId: postId,
        details: { postId },
      });
      sendJson(response, 200, { purged: true, postId });
      return true;
    }

    // POST /api/team/admin/run-digest — On-demand trigger for Morning Digest + Follow-Up Sweeper
    if (method === "POST" && path === "/api/team/admin/run-digest") {
      const [digestRes, followUpRes] = await Promise.all([
        runMorningTeamDigest(pool),
        runFollowUpReminderSweeper(pool),
      ]);
      sendJson(response, 200, { ok: true, digest: digestRes, followUps: followUpRes });
      return true;
    }
  }

  // Cross-module 14-day Account Outreach Cooldown Locks
  if (path === "/api/team/outreach-locks") {
    if (!pool) {
      sendJson(response, 200, { locks: [] });
      return true;
    }

    if (method === "GET") {
      const companyRaw = (url.searchParams.get("company") ?? "").trim();
      if (companyRaw) {
        const key = normalizeCompanyKey(companyRaw);
        if (!key) {
          sendJson(response, 200, { lock: null });
          return true;
        }
        const res = await pool.query<{
          id: string;
          normalized_company: string;
          company_display: string;
          claimed_by_oid: string;
          claimed_by_name: string | null;
          claimed_by_email: string | null;
          claim_status: string;
          cooldown_until: string;
          source_entity_type: string | null;
          source_entity_id: string | null;
          note: string;
          updated_at: string;
        }>(
          `SELECT l.id::text, l.normalized_company, l.company_display, l.claimed_by_oid,
                  COALESCE(NULLIF(u.display_name, ''), u.email, l.claimed_by_oid) AS claimed_by_name,
                  COALESCE(u.email, '') AS claimed_by_email,
                  l.claim_status, l.cooldown_until::text, l.source_entity_type, l.source_entity_id,
                  l.note, l.updated_at::text
             FROM account_outreach_locks l
             LEFT JOIN app_users u ON u.entra_oid = l.claimed_by_oid
            WHERE l.normalized_company = $1
            LIMIT 1`,
          [key],
        );
        const row = res.rows[0];
        sendJson(response, 200, {
          lock: row
            ? {
                id: row.id,
                normalizedCompany: row.normalized_company,
                companyDisplay: row.company_display,
                claimedByOid: row.claimed_by_oid,
                claimedByName: row.claimed_by_name || "Team Member",
                claimedByEmail: row.claimed_by_email || "",
                status: row.claim_status,
                cooldownUntil: row.cooldown_until,
                activeCooldown: isCooldownActive(row.cooldown_until, row.claim_status),
                isMine: row.claimed_by_oid === actor.oid,
                sourceEntityType: row.source_entity_type,
                sourceEntityId: row.source_entity_id,
                note: row.note,
                updatedAt: row.updated_at,
              }
            : null,
        });
        return true;
      }

      const res = await pool.query<{
        id: string;
        normalized_company: string;
        company_display: string;
        claimed_by_oid: string;
        claimed_by_name: string | null;
        claimed_by_email: string | null;
        claim_status: string;
        cooldown_until: string;
        source_entity_type: string | null;
        source_entity_id: string | null;
        note: string;
        updated_at: string;
      }>(
        `SELECT l.id::text, l.normalized_company, l.company_display, l.claimed_by_oid,
                COALESCE(NULLIF(u.display_name, ''), u.email, l.claimed_by_oid) AS claimed_by_name,
                COALESCE(u.email, '') AS claimed_by_email,
                l.claim_status, l.cooldown_until::text, l.source_entity_type, l.source_entity_id,
                l.note, l.updated_at::text
           FROM account_outreach_locks l
           LEFT JOIN app_users u ON u.entra_oid = l.claimed_by_oid
          ORDER BY l.updated_at DESC
          LIMIT 250`,
      );
      sendJson(response, 200, {
        locks: res.rows.map((row) => ({
          id: row.id,
          normalizedCompany: row.normalized_company,
          companyDisplay: row.company_display,
          claimedByOid: row.claimed_by_oid,
          claimedByName: row.claimed_by_name || "Team Member",
          claimedByEmail: row.claimed_by_email || "",
          status: row.claim_status,
          cooldownUntil: row.cooldown_until,
          activeCooldown: isCooldownActive(row.cooldown_until, row.claim_status),
          isMine: row.claimed_by_oid === actor.oid,
          sourceEntityType: row.source_entity_type,
          sourceEntityId: row.source_entity_id,
          note: row.note,
          updatedAt: row.updated_at,
        })),
      });
      return true;
    }

    if (method === "POST") {
      const claimSchema = z.object({
        company: z.string().trim().min(1, "Company name is required.").max(200),
        status: z.enum(["claimed", "contacted", "replied", "won", "closed"]).default("claimed"),
        cooldownDays: z.number().int().min(1).max(90).default(14),
        sourceEntityType: z.string().trim().max(50).optional(),
        sourceEntityId: z.string().trim().max(200).optional(),
        note: z.string().trim().max(600).optional().default(""),
        forceOverride: z.boolean().optional().default(false),
      }).strict();

      const parsed = claimSchema.safeParse(await readJson(request, 32_000));
      if (!parsed.success) {
        throw new ApiError(400, parsed.error.issues[0]?.message || "Invalid outreach claim details.");
      }

      const key = normalizeCompanyKey(parsed.data.company);
      if (!key) {
        throw new ApiError(400, "Could not normalize company name.");
      }

      const poolWithConnect = pool as unknown as {
        connect?: () => Promise<{ query: Pool["query"]; release: () => void }>;
      };
      const client = typeof poolWithConnect.connect === "function" ? await poolWithConnect.connect() : null;
      const tx = (client ?? pool) as Pool;

      let lock!: {
        id: string;
        normalized_company: string;
        company_display: string;
        claimed_by_oid: string;
        claim_status: string;
        cooldown_until: string;
        source_entity_type: string | null;
        source_entity_id: string | null;
        note: string;
        updated_at: string;
      };

      await tx.query("BEGIN");
      try {
        const existingRes = await tx.query<{
          id: string;
          claimed_by_oid: string;
          claimed_by_name: string | null;
          claim_status: string;
          cooldown_until: string;
        }>(
          `SELECT l.id::text, l.claimed_by_oid,
                  COALESCE(NULLIF(u.display_name, ''), u.email, l.claimed_by_oid) AS claimed_by_name,
                  l.claim_status, l.cooldown_until::text
             FROM account_outreach_locks l
             LEFT JOIN app_users u ON u.entra_oid = l.claimed_by_oid
            WHERE l.normalized_company = $1
            FOR UPDATE`,
          [key],
        );
        const existing = existingRes.rows[0];
        if (
          existing &&
          existing.claimed_by_oid !== actor.oid &&
          isCooldownActive(existing.cooldown_until, existing.claim_status) &&
          !(parsed.data.forceOverride && hasAnyRole(actor, ["admin", "approver"]))
        ) {
          await tx.query("ROLLBACK").catch(() => {});
          sendJson(response, 409, {
            error: `${parsed.data.company} is already claimed by ${existing.claimed_by_name || "a teammate"} (${existing.claim_status}) until ${new Date(existing.cooldown_until).toLocaleDateString()}.`,
            existingLock: {
              normalizedCompany: key,
              claimedByOid: existing.claimed_by_oid,
              claimedByName: existing.claimed_by_name,
              status: existing.claim_status,
              cooldownUntil: existing.cooldown_until,
            },
          });
          return true;
        }

        const up = await tx.query<{
          id: string;
          normalized_company: string;
          company_display: string;
          claimed_by_oid: string;
          claim_status: string;
          cooldown_until: string;
          source_entity_type: string | null;
          source_entity_id: string | null;
          note: string;
          updated_at: string;
        }>(
          `INSERT INTO account_outreach_locks
             (normalized_company, company_display, claimed_by_oid, claim_status, cooldown_until, source_entity_type, source_entity_id, note)
           VALUES ($1, $2, $3, $4,
             CASE WHEN $4 IN ('closed', 'won') THEN now() ELSE now() + make_interval(days => $5) END,
             $6, $7, $8)
           ON CONFLICT (normalized_company) DO UPDATE
             SET company_display = EXCLUDED.company_display,
                 claimed_by_oid = EXCLUDED.claimed_by_oid,
                 claim_status = EXCLUDED.claim_status,
                 cooldown_until = EXCLUDED.cooldown_until,
                 source_entity_type = COALESCE(EXCLUDED.source_entity_type, account_outreach_locks.source_entity_type),
                 source_entity_id = COALESCE(EXCLUDED.source_entity_id, account_outreach_locks.source_entity_id),
                 note = CASE WHEN EXCLUDED.note <> '' THEN EXCLUDED.note ELSE account_outreach_locks.note END,
                 updated_at = now()
           RETURNING id::text, normalized_company, company_display, claimed_by_oid, claim_status,
                     cooldown_until::text, source_entity_type, source_entity_id, note, updated_at::text`,
          [
            key,
            parsed.data.company,
            actor.oid,
            parsed.data.status,
            parsed.data.cooldownDays,
            parsed.data.sourceEntityType ?? null,
            parsed.data.sourceEntityId ?? null,
            parsed.data.note,
          ],
        );
        lock = up.rows[0]!;
        await tx.query("COMMIT");
      } catch (err) {
        await tx.query("ROLLBACK").catch(() => {});
        throw err;
      } finally {
        client?.release();
      }
      await recordAuditEvent(pool, {
        actorOid: actor.oid,
        action: `outreach_lock.${parsed.data.status}`,
        entityType: "outreach_lock",
        entityId: key,
        details: { company: parsed.data.company, status: parsed.data.status, cooldownUntil: lock.cooldown_until },
      });

      sendJson(response, 200, {
        lock: {
          id: lock.id,
          normalizedCompany: lock.normalized_company,
          companyDisplay: lock.company_display,
          claimedByOid: lock.claimed_by_oid,
          claimedByName: actor.name,
          claimedByEmail: actor.email,
          status: lock.claim_status,
          cooldownUntil: lock.cooldown_until,
          activeCooldown: isCooldownActive(lock.cooldown_until, lock.claim_status),
          isMine: true,
          sourceEntityType: lock.source_entity_type,
          sourceEntityId: lock.source_entity_id,
          note: lock.note,
          updatedAt: lock.updated_at,
        },
      });
      return true;
    }

    if (method === "DELETE") {
      let company = (url.searchParams.get("company") ?? "").trim();
      if (!company) {
        const body = (await readJson(request, 16_000).catch(() => null)) as { company?: string } | null;
        company = typeof body?.company === "string" ? body.company.trim() : "";
      }
      const key = normalizeCompanyKey(company);
      if (!key) throw new ApiError(400, "Provide company name to release lock.");
      const existing = await pool.query<{ claimed_by_oid: string }>(
        `SELECT claimed_by_oid FROM account_outreach_locks WHERE normalized_company = $1 LIMIT 1`,
        [key],
      );
      const row = existing.rows[0];
      if (!row) throw new ApiError(404, "Outreach lock not found.");
      if (row.claimed_by_oid !== actor.oid && !hasAnyRole(actor, ["admin"])) {
        throw new ApiError(403, "Only the claim owner or an admin can release an active outreach lock.");
      }
      await pool.query(`DELETE FROM account_outreach_locks WHERE normalized_company = $1`, [key]);
      await recordAuditEvent(pool, {
        actorOid: actor.oid,
        action: "outreach_lock.released",
        entityType: "outreach_lock",
        entityId: key,
        details: { company },
      });
      sendJson(response, 200, { released: true, normalizedCompany: key });
      return true;
    }
  }

  // Phase 3: Presence Ping (45s ephemeral TTL)
  if (method === "POST" && path === "/api/team/presence") {
    const parsed = z
      .object({
        entityType: z.string().trim().min(1).max(60),
        entityId: z.string().trim().min(1).max(200),
      })
      .strict()
      .safeParse(await readJson(request, 8_000));
    if (!parsed.success) throw new ApiError(400, "Provide entityType and entityId.");
    const key = presenceKey(parsed.data.entityType, parsed.data.entityId);
    let bucket = cardPresenceMap.get(key);
    if (!bucket) {
      bucket = new Map();
      cardPresenceMap.set(key, bucket);
    }
    bucket.set(actor.oid, {
      oid: actor.oid,
      name: actor.name,
      department: actor.department,
      expiresAt: Date.now() + PRESENCE_TTL_MS,
    });
    const viewers = pruneAndListPresence(parsed.data.entityType, parsed.data.entityId, actor.oid);
    sendJson(response, 200, { viewers });
    return true;
  }

const ensuredNotificationDismissPools = new WeakSet<Pool>();

async function ensureNotificationDismissColumn(pool: Pool): Promise<void> {
  if (ensuredNotificationDismissPools.has(pool)) return;
  ensuredNotificationDismissPools.add(pool);
  try {
    await pool.query(`ALTER TABLE team_notifications ADD COLUMN IF NOT EXISTS dismissed_at TIMESTAMPTZ`);
  } catch {
    // Migration 030 handles schema in PostgreSQL; ignore in stripped test pools
  }
}

  // Phase 3: Team In-App Notifications
  if (method === "GET" && path === "/api/team/notifications") {
    if (!pool) {
      sendJson(response, 200, { notifications: [], unreadCount: 0 });
      return true;
    }
    await ensureNotificationDismissColumn(pool);
    const forceSweep = url.searchParams.get("sweep") === "1";
    const lastSweepAt = recentNotificationSweeps.get(actor.oid) ?? 0;
    if (forceSweep || Date.now() - lastSweepAt >= NOTIFICATION_SWEEP_COOLDOWN_MS) {
      recentNotificationSweeps.set(actor.oid, Date.now());
      await runFollowUpReminderSweeper(pool, { recipientOid: actor.oid }).catch(() => {});
    }
    const unreadOnly = url.searchParams.get("unreadOnly") === "true";
    const [rowsRes, unreadRes] = await Promise.all([
      pool.query<{
        id: string;
        actor_oid: string | null;
        actor_name: string | null;
        kind: string;
        title: string;
        body: string;
        link_url: string;
        entity_type: string | null;
        entity_id: string | null;
        read_at: string | null;
        created_at: string;
      }>(
        `SELECT n.id::text, n.actor_oid,
                COALESCE(NULLIF(u.display_name, ''), u.email, 'System') AS actor_name,
                n.kind, n.title, n.body, n.link_url, n.entity_type, n.entity_id,
                n.read_at::text, n.created_at::text
           FROM team_notifications n
           LEFT JOIN app_users u ON u.entra_oid = n.actor_oid
          WHERE n.recipient_oid = $1
            AND n.dismissed_at IS NULL
            ${unreadOnly ? "AND n.read_at IS NULL" : ""}
          ORDER BY n.created_at DESC
          LIMIT 50`,
        [actor.oid],
      ),
      pool.query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt FROM team_notifications WHERE recipient_oid = $1 AND dismissed_at IS NULL AND read_at IS NULL`,
        [actor.oid],
      ),
    ]);
    sendJson(response, 200, {
      unreadCount: unreadRes.rows[0]?.cnt ?? 0,
      notifications: rowsRes.rows.map((r) => ({
        id: r.id,
        actorOid: r.actor_oid,
        actorName: r.actor_name || "MeshDefend",
        kind: r.kind,
        title: r.title,
        body: r.body,
        linkUrl: r.link_url,
        entityType: r.entity_type,
        entityId: r.entity_id,
        readAt: r.read_at,
        createdAt: r.created_at,
      })),
    });
    return true;
  }

  if (method === "POST" && path === "/api/team/notifications/read") {
    if (!pool) {
      sendJson(response, 200, { updated: 0 });
      return true;
    }
    await ensureNotificationDismissColumn(pool);
    const body = (await readJson(request, 8_000).catch(() => ({}))) as { id?: string; all?: boolean };
    if (body?.all) {
      const upd = await pool.query(
        `UPDATE team_notifications SET read_at = now() WHERE recipient_oid = $1 AND dismissed_at IS NULL AND read_at IS NULL`,
        [actor.oid],
      );
      sendJson(response, 200, { updated: upd.rowCount ?? 0 });
      return true;
    }
    if (typeof body?.id === "string" && z.string().uuid().safeParse(body.id).success) {
      const upd = await pool.query(
        `UPDATE team_notifications SET read_at = now() WHERE id = $1::uuid AND recipient_oid = $2 AND read_at IS NULL`,
        [body.id, actor.oid],
      );
      sendJson(response, 200, { updated: upd.rowCount ?? 0 });
      return true;
    }
    throw new ApiError(400, "Provide a valid notification id or all: true.");
  }

  if (method === "POST" && path === "/api/team/notifications/clear") {
    if (!pool) {
      sendJson(response, 200, { cleared: 0 });
      return true;
    }
    await ensureNotificationDismissColumn(pool);
    const body = (await readJson(request, 8_000).catch(() => ({}))) as { id?: string; all?: boolean };
    if (body?.all) {
      const upd = await pool.query(
        `UPDATE team_notifications SET dismissed_at = COALESCE(dismissed_at, now()), read_at = COALESCE(read_at, now()) WHERE recipient_oid = $1 AND dismissed_at IS NULL`,
        [actor.oid],
      );
      sendJson(response, 200, { cleared: upd.rowCount ?? 0 });
      return true;
    }
    if (typeof body?.id === "string" && z.string().uuid().safeParse(body.id).success) {
      const upd = await pool.query(
        `UPDATE team_notifications SET dismissed_at = COALESCE(dismissed_at, now()), read_at = COALESCE(read_at, now()) WHERE id = $1::uuid AND recipient_oid = $2 AND dismissed_at IS NULL`,
        [body.id, actor.oid],
      );
      sendJson(response, 200, { cleared: upd.rowCount ?? 0 });
      return true;
    }
    throw new ApiError(400, "Provide a valid notification id or all: true.");
  }

  // Phase 3: Card Collaboration Hub (/api/team/cards/:entityType/:entityId/...)
  const cardMatch = path.match(/^\/api\/team\/cards\/([^/]+)\/([^/]+)\/(collab|comments|assignments|reactions)(?:\/([^/]+))?$/);
  if (cardMatch) {
    if (!pool) {
      if (method === "GET" && cardMatch[3] === "collab") {
        sendJson(response, 200, {
          comments: [],
          assignments: [],
          reactions: [],
          myReactions: [],
          viewers: pruneAndListPresence(decodeURIComponent(cardMatch[1]), decodeURIComponent(cardMatch[2]), actor.oid),
        });
        return true;
      }
      throw new ApiError(503, "PostgreSQL is required for team card collaboration.");
    }

    const entityType = decodeURIComponent(cardMatch[1]).slice(0, 60);
    const entityId = decodeURIComponent(cardMatch[2]).slice(0, 200);
    const subResource = cardMatch[3];
    const commentId = cardMatch[4] ? decodeURIComponent(cardMatch[4]) : null;

    if (method === "GET" && subResource === "collab") {
      const [commentsRes, assignRes, reactRes] = await Promise.all([
        pool.query<{
          id: string;
          author_oid: string;
          author_name: string | null;
          author_department: string | null;
          parent_id: string | null;
          body: string;
          mentioned_oids: string[];
          created_at: string;
        }>(
          `SELECT c.id::text, c.author_oid,
                  COALESCE(NULLIF(u.display_name, ''), u.email, c.author_oid) AS author_name,
                  COALESCE(u.department, '') AS author_department,
                  c.parent_id::text, c.body, c.mentioned_oids, c.created_at::text
             FROM entity_comments c
             LEFT JOIN app_users u ON u.entra_oid = c.author_oid
            WHERE c.entity_type = $1 AND c.entity_id = $2 AND c.deleted_at IS NULL
            ORDER BY c.created_at ASC
            LIMIT 100`,
          [entityType, entityId],
        ),
        pool.query<{
          id: string;
          assignee_oid: string;
          assignee_name: string | null;
          assignee_department: string | null;
          assigned_by_oid: string;
          assigned_by_name: string | null;
          status: string;
          due_at: string | null;
          note: string;
          updated_at: string;
        }>(
          `SELECT a.id::text, a.assignee_oid,
                  COALESCE(NULLIF(ua.display_name, ''), ua.email, a.assignee_oid) AS assignee_name,
                  COALESCE(ua.department, '') AS assignee_department,
                  a.assigned_by_oid,
                  COALESCE(NULLIF(ub.display_name, ''), ub.email, a.assigned_by_oid) AS assigned_by_name,
                  a.status, a.due_at::text, a.note, a.updated_at::text
             FROM entity_assignments a
             LEFT JOIN app_users ua ON ua.entra_oid = a.assignee_oid
             LEFT JOIN app_users ub ON ub.entra_oid = a.assigned_by_oid
            WHERE a.entity_type = $1 AND a.entity_id = $2
            ORDER BY a.updated_at DESC`,
          [entityType, entityId],
        ),
        pool.query<{ reaction: string; actor_oid: string }>(
          `SELECT reaction, actor_oid FROM entity_reactions WHERE entity_type = $1 AND entity_id = $2`,
          [entityType, entityId],
        ),
      ]);

      const reactionCounts: Record<string, number> = { useful: 0, outreach: 0, content: 0, urgent: 0 };
      const myReactions: string[] = [];
      for (const row of reactRes.rows) {
        reactionCounts[row.reaction] = (reactionCounts[row.reaction] ?? 0) + 1;
        if (row.actor_oid === actor.oid) myReactions.push(row.reaction);
      }

      sendJson(response, 200, {
        comments: commentsRes.rows.map((c) => ({
          id: c.id,
          authorOid: c.author_oid,
          authorName: c.author_name || "MeshDefend Member",
          authorDepartment: c.author_department || "",
          parentId: c.parent_id,
          body: c.body,
          mentionedOids: c.mentioned_oids ?? [],
          createdAt: c.created_at,
          isMine: c.author_oid === actor.oid,
        })),
        assignments: assignRes.rows.map((a) => ({
          id: a.id,
          assigneeOid: a.assignee_oid,
          assigneeName: a.assignee_name || "MeshDefend Member",
          assigneeDepartment: a.assignee_department || "",
          assignedByName: a.assigned_by_name || "",
          status: a.status,
          dueAt: a.due_at,
          note: a.note,
          updatedAt: a.updated_at,
        })),
        reactionCounts,
        myReactions,
        viewers: pruneAndListPresence(entityType, entityId, actor.oid),
      });
      return true;
    }

    if (method === "POST" && subResource === "comments") {
      const parsed = z
        .object({
          body: z.string().trim().min(1, "Enter a comment.").max(2000),
          parentId: z.string().uuid().nullable().optional(),
          mentionedOids: z.array(z.string().min(1).max(120)).max(20).optional().default([]),
          linkUrl: z.string().trim().max(400).optional().default("/"),
        })
        .strict()
        .safeParse(await readJson(request, 32_000));
      if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message || "Invalid comment payload.");

      const mentionedOids = await resolveMentionedOids(pool, parsed.data.body, parsed.data.mentionedOids);
      const ins = await pool.query<{ id: string; created_at: string }>(
        `INSERT INTO entity_comments (entity_type, entity_id, author_oid, parent_id, body, mentioned_oids)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id::text, created_at::text`,
        [entityType, entityId, actor.oid, parsed.data.parentId ?? null, parsed.data.body, mentionedOids],
      );

      for (const recipientOid of mentionedOids) {
        if (recipientOid === actor.oid) continue;
        await createTeamNotification(pool, {
          recipientOid,
          actorOid: actor.oid,
          kind: "mention",
          title: `${actor.name} mentioned you on ${entityType.replace(/_/g, " ")}`,
          body: parsed.data.body.slice(0, 180),
          linkUrl: parsed.data.linkUrl,
          entityType,
          entityId,
        });
      }

      await recordAuditEvent(pool, {
        actorOid: actor.oid,
        action: "card.commented",
        entityType,
        entityId,
        details: { commentId: ins.rows[0]?.id, mentions: mentionedOids.length },
      });

      sendJson(response, 201, {
        comment: {
          id: ins.rows[0]!.id,
          authorOid: actor.oid,
          authorName: actor.name,
          authorDepartment: actor.department,
          parentId: parsed.data.parentId ?? null,
          body: parsed.data.body,
          mentionedOids,
          createdAt: ins.rows[0]!.created_at,
          isMine: true,
        },
      });
      return true;
    }

    if (method === "DELETE" && subResource === "comments" && commentId) {
      if (!z.string().uuid().safeParse(commentId).success) throw new ApiError(400, "Invalid comment ID.");
      const existing = await pool.query<{ author_oid: string }>(
        `SELECT author_oid FROM entity_comments WHERE id = $1::uuid AND entity_type = $2 AND entity_id = $3 AND deleted_at IS NULL`,
        [commentId, entityType, entityId],
      );
      const row = existing.rows[0];
      if (!row) throw new ApiError(404, "Comment not found.");
      if (row.author_oid !== actor.oid && !hasAnyRole(actor, ["admin"])) {
        throw new ApiError(403, "Only the author or an admin can delete this comment.");
      }
      await pool.query(`UPDATE entity_comments SET deleted_at = now() WHERE id = $1::uuid`, [commentId]);
      sendJson(response, 200, { deleted: true, commentId });
      return true;
    }

    if (method === "POST" && subResource === "assignments") {
      const parsed = z
        .object({
          assigneeOid: z.string().trim().min(1).max(120).nullable(),
          status: z.enum(["open", "in_progress", "done"]).optional().default("open"),
          dueAt: z.string().trim().max(64).nullable().optional(),
          note: z.string().trim().max(400).optional().default(""),
          linkUrl: z.string().trim().max(400).optional().default("/"),
        })
        .strict()
        .safeParse(await readJson(request, 16_000));
      if (!parsed.success) throw new ApiError(400, "Invalid assignment payload.");

      if (!parsed.data.assigneeOid) {
        await pool.query(`DELETE FROM entity_assignments WHERE entity_type = $1 AND entity_id = $2`, [
          entityType,
          entityId,
        ]);
        sendJson(response, 200, { cleared: true });
        return true;
      }

      const dueAtIso =
        parsed.data.dueAt && !Number.isNaN(Date.parse(parsed.data.dueAt))
          ? new Date(parsed.data.dueAt).toISOString()
          : null;

      await pool.query(
        `DELETE FROM entity_assignments WHERE entity_type = $1 AND entity_id = $2 AND assignee_oid <> $3`,
        [entityType, entityId, parsed.data.assigneeOid],
      );
      const up = await pool.query<{ id: string; updated_at: string }>(
        `INSERT INTO entity_assignments (entity_type, entity_id, assignee_oid, assigned_by_oid, status, due_at, note)
         VALUES ($1, $2, $3, $4, $5, $6::timestamptz, $7)
         ON CONFLICT (entity_type, entity_id, assignee_oid) DO UPDATE
           SET assigned_by_oid = EXCLUDED.assigned_by_oid,
               status = EXCLUDED.status,
               due_at = EXCLUDED.due_at,
               note = CASE WHEN EXCLUDED.note <> '' THEN EXCLUDED.note ELSE entity_assignments.note END,
               updated_at = now()
         RETURNING id::text, updated_at::text`,
        [entityType, entityId, parsed.data.assigneeOid, actor.oid, parsed.data.status, dueAtIso, parsed.data.note],
      );

      if (parsed.data.assigneeOid !== actor.oid) {
        await createTeamNotification(pool, {
          recipientOid: parsed.data.assigneeOid,
          actorOid: actor.oid,
          kind: "assigned",
          title: `${actor.name} assigned you to a ${entityType.replace(/_/g, " ")}`,
          body: parsed.data.note || `Status: ${parsed.data.status}`,
          linkUrl: parsed.data.linkUrl,
          entityType,
          entityId,
        });
      }

      await recordAuditEvent(pool, {
        actorOid: actor.oid,
        action: "card.assigned",
        entityType,
        entityId,
        details: { assigneeOid: parsed.data.assigneeOid, status: parsed.data.status },
      });

      sendJson(response, 200, {
        assignment: {
          id: up.rows[0]!.id,
          assigneeOid: parsed.data.assigneeOid,
          status: parsed.data.status,
          dueAt: dueAtIso,
          note: parsed.data.note,
          updatedAt: up.rows[0]!.updated_at,
        },
      });
      return true;
    }

    if (method === "POST" && subResource === "reactions") {
      const parsed = z
        .object({ reaction: z.enum(["useful", "outreach", "content", "urgent"]) })
        .strict()
        .safeParse(await readJson(request, 8_000));
      if (!parsed.success) throw new ApiError(400, "Invalid reaction type.");

      const del = await pool.query(
        `DELETE FROM entity_reactions WHERE entity_type = $1 AND entity_id = $2 AND actor_oid = $3 AND reaction = $4`,
        [entityType, entityId, actor.oid, parsed.data.reaction],
      );
      let active = false;
      if (!del.rowCount) {
        await pool.query(
          `INSERT INTO entity_reactions (entity_type, entity_id, actor_oid, reaction)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT DO NOTHING`,
          [entityType, entityId, actor.oid, parsed.data.reaction],
        );
        active = true;
      }

      const reactRes = await pool.query<{ reaction: string; actor_oid: string }>(
        `SELECT reaction, actor_oid FROM entity_reactions WHERE entity_type = $1 AND entity_id = $2`,
        [entityType, entityId],
      );
      const reactionCounts: Record<string, number> = { useful: 0, outreach: 0, content: 0, urgent: 0 };
      const myReactions: string[] = [];
      for (const row of reactRes.rows) {
        reactionCounts[row.reaction] = (reactionCounts[row.reaction] ?? 0) + 1;
        if (row.actor_oid === actor.oid) myReactions.push(row.reaction);
      }
      sendJson(response, 200, { reaction: parsed.data.reaction, active, reactionCounts, myReactions });
      return true;
    }
  }

  // Phase 4: User Notification Preferences
  if (path === "/api/team/preferences") {
    if (!pool) {
      sendJson(response, 200, {
        prefs: {
          morningDigestEnabled: true,
          digestEmail: false,
          mentionRealtime: true,
          followUpReminders: true,
        },
      });
      return true;
    }

    if (method === "GET") {
      const res = await pool.query<{
        morning_digest_enabled: boolean;
        digest_email: boolean;
        mention_realtime: boolean;
        follow_up_reminders: boolean;
      }>(
        `SELECT morning_digest_enabled, digest_email, mention_realtime, follow_up_reminders
           FROM user_notification_prefs WHERE owner_oid = $1 LIMIT 1`,
        [actor.oid],
      );
      const r = res.rows[0];
      sendJson(response, 200, {
        prefs: {
          morningDigestEnabled: r?.morning_digest_enabled ?? true,
          digestEmail: r?.digest_email ?? false,
          mentionRealtime: r?.mention_realtime ?? true,
          followUpReminders: r?.follow_up_reminders ?? true,
        },
      });
      return true;
    }

    if (method === "PUT") {
      const parsed = z
        .object({
          morningDigestEnabled: z.boolean().optional().default(true),
          digestEmail: z.boolean().optional().default(false),
          mentionRealtime: z.boolean().optional().default(true),
          followUpReminders: z.boolean().optional().default(true),
        })
        .strict()
        .safeParse(await readJson(request, 8_000));
      if (!parsed.success) throw new ApiError(400, "Invalid notification preference settings.");
      await pool.query(
        `INSERT INTO user_notification_prefs
           (owner_oid, morning_digest_enabled, digest_email, mention_realtime, follow_up_reminders)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (owner_oid) DO UPDATE
           SET morning_digest_enabled = EXCLUDED.morning_digest_enabled,
               digest_email = EXCLUDED.digest_email,
               mention_realtime = EXCLUDED.mention_realtime,
               follow_up_reminders = EXCLUDED.follow_up_reminders,
               updated_at = now()`,
        [
          actor.oid,
          parsed.data.morningDigestEnabled,
          parsed.data.digestEmail,
          parsed.data.mentionRealtime,
          parsed.data.followUpReminders,
        ],
      );
      sendJson(response, 200, { prefs: parsed.data });
      return true;
    }
  }

  // Phase 4: Cross-Module Team Collections / Campaign Boards
  if (path === "/api/team/collections") {
    if (!pool) {
      sendJson(response, 200, { collections: [] });
      return true;
    }
    if (method === "GET") {
      const res = await pool.query<{
        id: string;
        name: string;
        description: string;
        owner_oid: string;
        owner_name: string | null;
        visibility: string;
        status: string;
        item_count: number;
        updated_at: string;
      }>(
        `SELECT c.id::text, c.name, c.description, c.owner_oid,
                COALESCE(NULLIF(u.display_name, ''), u.email, c.owner_oid) AS owner_name,
                c.visibility, c.status,
                COUNT(ci.id)::int AS item_count,
                c.updated_at::text
           FROM team_collections c
           LEFT JOIN app_users u ON u.entra_oid = c.owner_oid
           LEFT JOIN team_collection_items ci ON ci.collection_id = c.id
          WHERE (c.owner_oid = $1 OR c.visibility = 'team')
            AND c.status = 'active'
          GROUP BY c.id, u.display_name, u.email
          ORDER BY c.updated_at DESC
          LIMIT 60`,
        [actor.oid],
      );
      sendJson(response, 200, {
        collections: res.rows.map((r) => ({
          id: r.id,
          name: r.name,
          description: r.description,
          ownerOid: r.owner_oid,
          ownerName: r.owner_name || "MeshDefend",
          visibility: r.visibility,
          itemCount: r.item_count,
          isMine: r.owner_oid === actor.oid,
          updatedAt: r.updated_at,
        })),
      });
      return true;
    }

    if (method === "POST") {
      const parsed = z
        .object({
          name: z.string().trim().min(2, "Collection name must be at least 2 characters.").max(120),
          description: z.string().trim().max(400).optional().default(""),
          visibility: z.enum(["team", "private"]).optional().default("team"),
        })
        .strict()
        .safeParse(await readJson(request, 16_000));
      if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message || "Invalid collection.");
      const ins = await pool.query<{ id: string; updated_at: string }>(
        `INSERT INTO team_collections (name, description, owner_oid, visibility)
         VALUES ($1, $2, $3, $4)
         RETURNING id::text, updated_at::text`,
        [parsed.data.name, parsed.data.description, actor.oid, parsed.data.visibility],
      );
      await recordAuditEvent(pool, {
        actorOid: actor.oid,
        action: "collection.created",
        entityType: "team_collection",
        entityId: ins.rows[0]!.id,
        details: { name: parsed.data.name },
      });
      sendJson(response, 201, {
        collection: {
          id: ins.rows[0]!.id,
          name: parsed.data.name,
          description: parsed.data.description,
          ownerOid: actor.oid,
          ownerName: actor.name,
          visibility: parsed.data.visibility,
          itemCount: 0,
          isMine: true,
          updatedAt: ins.rows[0]!.updated_at,
        },
      });
      return true;
    }
  }

  const colMatch = path.match(/^\/api\/team\/collections\/([0-9a-f-]{36})(?:\/items(?:\/([0-9a-f-]{36}))?)?$/i);
  if (colMatch) {
    if (!pool) throw new ApiError(503, "PostgreSQL is required for Campaign Collections.");
    const collectionId = colMatch[1];
    const isItems = path.includes("/items");
    const itemId = colMatch[2];

    const colRes = await pool.query<{ id: string; name: string; description: string; owner_oid: string; visibility: string }>(
      `SELECT id::text, name, description, owner_oid, visibility
         FROM team_collections
        WHERE id = $1::uuid AND (owner_oid = $2 OR visibility = 'team')
        LIMIT 1`,
      [collectionId, actor.oid],
    );
    const col = colRes.rows[0];
    if (!col) throw new ApiError(404, "Campaign collection not found.");

    if (method === "GET" && !isItems) {
      const itemsRes = await pool.query<{
        id: string;
        entity_type: string;
        entity_id: string;
        title_snapshot: string;
        subtitle_snapshot: string;
        added_by_oid: string;
        added_by_name: string | null;
        note: string;
        added_at: string;
      }>(
        `SELECT ci.id::text, ci.entity_type, ci.entity_id, ci.title_snapshot, ci.subtitle_snapshot,
                ci.added_by_oid, COALESCE(NULLIF(u.display_name, ''), u.email, ci.added_by_oid) AS added_by_name,
                ci.note, ci.added_at::text
           FROM team_collection_items ci
           LEFT JOIN app_users u ON u.entra_oid = ci.added_by_oid
          WHERE ci.collection_id = $1::uuid
          ORDER BY ci.added_at DESC`,
        [collectionId],
      );
      sendJson(response, 200, {
        collection: col,
        items: itemsRes.rows.map((r) => ({
          id: r.id,
          entityType: r.entity_type,
          entityId: r.entity_id,
          title: r.title_snapshot || r.entity_id,
          subtitle: r.subtitle_snapshot,
          addedByName: r.added_by_name || "MeshDefend Member",
          note: r.note,
          addedAt: r.added_at,
        })),
      });
      return true;
    }

    if (method === "PATCH" && !isItems) {
      if (col.owner_oid !== actor.oid && !hasAnyRole(actor, ["admin"])) {
        throw new ApiError(403, "Only the owner or an admin can edit this collection.");
      }
      const parsed = z
        .object({
          name: z.string().trim().min(2, "Collection name must be at least 2 characters.").max(120).optional(),
          description: z.string().trim().max(400).optional(),
          visibility: z.enum(["team", "private"]).optional(),
        })
        .strict()
        .safeParse(await readJson(request, 16_000));
      if (!parsed.success) {
        throw new ApiError(400, parsed.error.issues[0]?.message || "Invalid collection update.");
      }
      const nextName = parsed.data.name ?? col.name;
      const nextDescription = parsed.data.description ?? col.description;
      const nextVisibility = parsed.data.visibility ?? (col.visibility === "private" ? "private" : "team");
      const upd = await pool.query<{ updated_at: string }>(
        `UPDATE team_collections
            SET name = $2, description = $3, visibility = $4, updated_at = now()
          WHERE id = $1::uuid
          RETURNING updated_at::text`,
        [collectionId, nextName, nextDescription, nextVisibility],
      );
      await recordAuditEvent(pool, {
        actorOid: actor.oid,
        action: "collection.updated",
        entityType: "team_collection",
        entityId: collectionId,
        details: { name: nextName, visibility: nextVisibility },
      });
      sendJson(response, 200, {
        collection: {
          id: collectionId,
          name: nextName,
          description: nextDescription,
          visibility: nextVisibility,
          updatedAt: upd.rows[0]?.updated_at ?? new Date().toISOString(),
        },
      });
      return true;
    }

    if (method === "DELETE" && !isItems) {
      if (col.owner_oid !== actor.oid && !hasAnyRole(actor, ["admin"])) {
        throw new ApiError(403, "Only the creator or an admin can delete this collection.");
      }
      await pool.query(`DELETE FROM team_collections WHERE id = $1::uuid`, [collectionId]);
      sendJson(response, 200, { deleted: true, id: collectionId });
      return true;
    }

    if (method === "POST" && isItems && !itemId) {
      const parsed = z
        .object({
          entityType: z.string().trim().min(1).max(60),
          entityId: z.string().trim().min(1).max(200),
          titleSnapshot: z.string().trim().max(300).optional().default(""),
          subtitleSnapshot: z.string().trim().max(300).optional().default(""),
          note: z.string().trim().max(500).optional().default(""),
        })
        .strict()
        .safeParse(await readJson(request, 24_000));
      if (!parsed.success) throw new ApiError(400, "Invalid collection item payload.");
      const ins = await pool.query<{ id: string; added_at: string }>(
        `INSERT INTO team_collection_items
           (collection_id, entity_type, entity_id, title_snapshot, subtitle_snapshot, added_by_oid, note)
         VALUES ($1::uuid, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (collection_id, entity_type, entity_id) DO UPDATE
           SET title_snapshot = CASE WHEN EXCLUDED.title_snapshot <> '' THEN EXCLUDED.title_snapshot ELSE team_collection_items.title_snapshot END,
               subtitle_snapshot = CASE WHEN EXCLUDED.subtitle_snapshot <> '' THEN EXCLUDED.subtitle_snapshot ELSE team_collection_items.subtitle_snapshot END,
               note = CASE WHEN EXCLUDED.note <> '' THEN EXCLUDED.note ELSE team_collection_items.note END
         RETURNING id::text, added_at::text`,
        [
          collectionId,
          parsed.data.entityType,
          parsed.data.entityId,
          parsed.data.titleSnapshot,
          parsed.data.subtitleSnapshot,
          actor.oid,
          parsed.data.note,
        ],
      );
      await pool.query(`UPDATE team_collections SET updated_at = now() WHERE id = $1::uuid`, [collectionId]);
      sendJson(response, 201, {
        item: {
          id: ins.rows[0]!.id,
          entityType: parsed.data.entityType,
          entityId: parsed.data.entityId,
          title: parsed.data.titleSnapshot || parsed.data.entityId,
          subtitle: parsed.data.subtitleSnapshot,
          addedByName: actor.name,
          note: parsed.data.note,
          addedAt: ins.rows[0]!.added_at,
        },
      });
      return true;
    }

    if (method === "DELETE" && isItems && itemId) {
      const del = await pool.query(
        `DELETE FROM team_collection_items WHERE id = $1::uuid AND collection_id = $2::uuid RETURNING id`,
        [itemId, collectionId],
      );
      if (!del.rowCount) {
        throw new ApiError(404, "Collection item not found.");
      }
      sendJson(response, 200, { removed: true, itemId });
      return true;
    }
  }

  // Phase 4: Team Funnel & Throughput Analytics
  if (method === "GET" && path === "/api/team/analytics") {
    const rawDays = Number(url.searchParams.get("days") ?? 30);
    const days = Number.isFinite(rawDays) ? Math.min(Math.max(Math.trunc(rawDays), 1), 365) : 30;
    if (!pool) {
      sendJson(response, 200, {
        days,
        funnel: {
          incidentsDetected: 0,
          incidentsSaved: 0,
          rfpsDetected: 0,
          rfpsGoodFit: 0,
          rfpsBookmarked: 0,
          rfpsBriefs: 0,
          hiringSignals: 0,
          hiringQualified: 0,
          hiringSaved: 0,
          blogsIngested: 0,
          blogsSaved: 0,
          blogsCreated: 0,
          newslettersCreated: 0,
          socialPostsScanned: 0,
          socialPostsSaved: 0,
          draftsPending: 0,
          draftsApproved: 0,
          outreachClaimed: 0,
          outreachContacted: 0,
          outreachReplied: 0,
          outreachWon: 0,
          outreachClosed: 0,
          repliedOrWon: 0,
          subscribersActive: 0,
          subscribersNew: 0,
          inquiriesTotal: 0,
          inquiriesOpen: 0,
          aiSessions: 0,
          aiActions: 0,
          collectionsActive: 0,
          collectionItemsAdded: 0,
        },
        outreachBySource: { incident: 0, rfp: 0, hiring: 0, blog: 0, linkedin: 0, other: 0 },
        signalMix: { useful: 0, outreach: 0, content: 0, urgent: 0 },
        reactionsByModule: { incident: 0, rfp: 0, hiring: 0, blog: 0, linkedin: 0, other: 0 },
        leaderboard: [],
      });
      return true;
    }

    const [funnelRes, signalsRes, reactionsByModRes, outreachSourceRes, boardRes] = await Promise.all([
      pool.query<{
        incidents_detected: number;
        incidents_saved: number;
        rfps_detected?: number;
        rfps_good_fit?: number;
        rfps_bookmarked?: number;
        rfps_briefs?: number;
        hiring_signals?: number;
        hiring_qualified?: number;
        hiring_saved?: number;
        blogs_ingested?: number;
        blogs_saved: number;
        blogs_created?: number;
        newsletters_created?: number;
        social_posts_scanned?: number;
        social_posts_saved?: number;
        drafts_pending?: number;
        drafts_approved: number;
        outreach_claimed: number;
        outreach_contacted?: number;
        outreach_replied?: number;
        outreach_won?: number;
        outreach_closed?: number;
        replied_or_won: number;
        subscribers_active?: number;
        subscribers_new?: number;
        inquiries_total?: number;
        inquiries_open?: number;
        ai_sessions?: number;
        ai_actions?: number;
        collections_active?: number;
        collection_items_added?: number;
      }>(
        `SELECT
           (SELECT COUNT(*)::int FROM cyber_incidents WHERE first_seen_at >= now() - make_interval(days => $1)) AS incidents_detected,
           (SELECT COUNT(*)::int FROM saved_cyber_incidents WHERE saved_at >= now() - make_interval(days => $1)) AS incidents_saved,
           (SELECT COUNT(*)::int FROM rfp_opportunities WHERE archived_at IS NULL AND first_seen_at >= now() - make_interval(days => $1)) AS rfps_detected,
           (SELECT COUNT(*)::int FROM rfp_opportunities WHERE archived_at IS NULL AND fit_score >= 70 AND (bid_deadline_utc IS NULL OR bid_deadline_utc >= NOW()) AND portal_status NOT IN ('deadline_passed', 'cancelled')) AS rfps_good_fit,
           (SELECT COUNT(*)::int FROM rfp_opportunities WHERE archived_at IS NULL AND is_bookmarked = true) AS rfps_bookmarked,
           (SELECT COUNT(*)::int FROM rfp_outreach_briefs WHERE created_at >= now() - make_interval(days => $1)) AS rfps_briefs,
           (SELECT COUNT(*)::int FROM hiring_signals WHERE first_seen_at >= now() - make_interval(days => $1)) AS hiring_signals,
           (SELECT COUNT(*)::int FROM hiring_signals WHERE first_seen_at >= now() - make_interval(days => $1) AND triage_status IN ('qualified', 'outreach_planned')) AS hiring_qualified,
           (SELECT COUNT(*)::int FROM hiring_saved_signals WHERE saved_at >= now() - make_interval(days => $1)) AS hiring_saved,
           (SELECT COUNT(*)::int FROM blog_articles WHERE created_at >= now() - make_interval(days => $1)) AS blogs_ingested,
           (SELECT COUNT(*)::int FROM saved_blog_articles WHERE saved_at >= now() - make_interval(days => $1)) AS blogs_saved,
           (SELECT COUNT(*)::int FROM blog_drafts WHERE created_at >= now() - make_interval(days => $1)) AS blogs_created,
           (SELECT COUNT(*)::int FROM blog_newsletters WHERE created_at >= now() - make_interval(days => $1)) AS newsletters_created,
           (SELECT COUNT(*)::int FROM social_linkedin_posts WHERE deleted_at IS NULL AND first_seen_at >= now() - make_interval(days => $1)) AS social_posts_scanned,
           (SELECT COUNT(*)::int FROM social_linkedin_saved_posts WHERE saved_at >= now() - make_interval(days => $1)) AS social_posts_saved,
           (SELECT COUNT(*)::int FROM generated_drafts WHERE status IN ('pending_review', 'flagged_warning') AND created_at >= now() - make_interval(days => $1)) AS drafts_pending,
           (SELECT COUNT(*)::int FROM generated_drafts WHERE status = 'approved' AND approved_at >= now() - make_interval(days => $1)) AS drafts_approved,
           (SELECT COUNT(*)::int FROM account_outreach_locks WHERE created_at >= now() - make_interval(days => $1)) AS outreach_claimed,
           (SELECT COUNT(*)::int FROM account_outreach_locks WHERE claim_status = 'contacted' AND updated_at >= now() - make_interval(days => $1)) AS outreach_contacted,
           (SELECT COUNT(*)::int FROM account_outreach_locks WHERE claim_status = 'replied' AND updated_at >= now() - make_interval(days => $1)) AS outreach_replied,
           (SELECT COUNT(*)::int FROM account_outreach_locks WHERE claim_status = 'won' AND updated_at >= now() - make_interval(days => $1)) AS outreach_won,
           (SELECT COUNT(*)::int FROM account_outreach_locks WHERE claim_status = 'closed' AND updated_at >= now() - make_interval(days => $1)) AS outreach_closed,
           (SELECT COUNT(*)::int FROM account_outreach_locks WHERE claim_status IN ('replied', 'won') AND updated_at >= now() - make_interval(days => $1)) AS replied_or_won,
           (SELECT COUNT(*)::int FROM newsletter_subscribers WHERE status = 'active') AS subscribers_active,
           (SELECT COUNT(*)::int FROM newsletter_subscribers WHERE status = 'active' AND subscribed_at >= now() - make_interval(days => $1)) AS subscribers_new,
           (SELECT COUNT(*)::int FROM contact_inquiries WHERE created_at >= now() - make_interval(days => $1)) AS inquiries_total,
           (SELECT COUNT(*)::int FROM contact_inquiries WHERE status = 'new') AS inquiries_open,
           (SELECT COUNT(*)::int FROM super_intel_sessions WHERE created_at >= now() - make_interval(days => $1)) AS ai_sessions,
           (SELECT COUNT(*)::int FROM super_intel_actions WHERE status = 'succeeded' AND created_at >= now() - make_interval(days => $1)) AS ai_actions,
           (SELECT COUNT(*)::int FROM team_collections WHERE status = 'active') AS collections_active,
           (SELECT COUNT(*)::int FROM team_collection_items WHERE added_at >= now() - make_interval(days => $1)) AS collection_items_added`,
        [days],
      ),
      pool.query<{ reaction: string; cnt: number }>(
        `SELECT reaction, COUNT(*)::int AS cnt
           FROM entity_reactions
          WHERE created_at >= now() - make_interval(days => $1)
          GROUP BY reaction`,
        [days],
      ),
      pool.query<{ mod_key: string; cnt: number }>(
        `SELECT
           CASE
             WHEN entity_type ILIKE '%cyber%' THEN 'incident'
             WHEN entity_type ILIKE '%rfp%' THEN 'rfp'
             WHEN entity_type ILIKE '%hiring%' THEN 'hiring'
             WHEN entity_type ILIKE '%blog%' THEN 'blog'
             WHEN entity_type ILIKE '%linkedin%' THEN 'linkedin'
             ELSE 'other'
           END AS mod_key,
           COUNT(*)::int AS cnt
          FROM entity_reactions
         WHERE created_at >= now() - make_interval(days => $1)
         GROUP BY 1`,
        [days],
      ),
      pool.query<{ mod_key: string; cnt: number }>(
        `SELECT
           CASE
             WHEN COALESCE(source_entity_type, '') ILIKE '%cyber%' THEN 'incident'
             WHEN COALESCE(source_entity_type, '') ILIKE '%rfp%' THEN 'rfp'
             WHEN COALESCE(source_entity_type, '') ILIKE '%hiring%' THEN 'hiring'
             WHEN COALESCE(source_entity_type, '') ILIKE '%blog%' THEN 'blog'
             WHEN COALESCE(source_entity_type, '') ILIKE '%linkedin%' OR COALESCE(source_entity_type, '') ILIKE '%people%' THEN 'linkedin'
             ELSE 'other'
           END AS mod_key,
           COUNT(*)::int AS cnt
          FROM account_outreach_locks
         WHERE created_at >= now() - make_interval(days => $1)
         GROUP BY 1`,
        [days],
      ),
      pool.query<{
        oid: string;
        display_name: string;
        department: string;
        saves_count: number;
        created_count?: number;
        comments_count: number;
        claims_count: number;
        wins_count?: number;
      }>(
        `WITH member_scores AS (
           SELECT u.entra_oid AS oid,
                  COALESCE(NULLIF(u.display_name, ''), u.email) AS display_name,
                  COALESCE(u.department, 'GTM / Sales') AS department,
                  (
                    (SELECT COUNT(*)::int FROM saved_cyber_incidents s WHERE s.owner_oid = u.entra_oid AND s.saved_at >= now() - make_interval(days => $1))
                    + (SELECT COUNT(*)::int FROM hiring_saved_signals hs WHERE hs.owner_oid = u.entra_oid AND hs.saved_at >= now() - make_interval(days => $1))
                    + (SELECT COUNT(*)::int FROM social_linkedin_saved_posts sp WHERE sp.owner_oid = u.entra_oid AND sp.saved_at >= now() - make_interval(days => $1))
                    + (SELECT COUNT(*)::int FROM saved_blog_articles sb WHERE sb.owner_oid = u.entra_oid AND sb.saved_at >= now() - make_interval(days => $1))
                    + (SELECT COUNT(*)::int FROM team_collection_items ci WHERE ci.added_by_oid = u.entra_oid AND ci.added_at >= now() - make_interval(days => $1))
                  ) AS saves_count,
                  (
                    (SELECT COUNT(*)::int FROM blog_drafts bd WHERE bd.author_oid = u.entra_oid AND bd.created_at >= now() - make_interval(days => $1))
                    + (SELECT COUNT(*)::int FROM blog_newsletters bn WHERE bn.author_oid = u.entra_oid AND bn.created_at >= now() - make_interval(days => $1))
                    + (SELECT COUNT(*)::int FROM generated_drafts gd WHERE gd.owner_oid = u.entra_oid AND gd.status = 'approved' AND gd.approved_at >= now() - make_interval(days => $1))
                    + (SELECT COUNT(*)::int FROM rfp_outreach_briefs rb WHERE rb.created_by_oid = u.entra_oid AND rb.created_at >= now() - make_interval(days => $1))
                  ) AS created_count,
                  (SELECT COUNT(*)::int FROM entity_comments c WHERE c.author_oid = u.entra_oid AND c.deleted_at IS NULL AND c.created_at >= now() - make_interval(days => $1)) AS comments_count,
                  (SELECT COUNT(*)::int FROM account_outreach_locks l WHERE l.claimed_by_oid = u.entra_oid AND l.updated_at >= now() - make_interval(days => $1)) AS claims_count,
                  (SELECT COUNT(*)::int FROM account_outreach_locks lw WHERE lw.claimed_by_oid = u.entra_oid AND lw.claim_status IN ('replied', 'won') AND lw.updated_at >= now() - make_interval(days => $1)) AS wins_count
             FROM app_users u
            WHERE u.active = true AND NULLIF(trim(u.email), '') IS NOT NULL
         )
         SELECT oid, display_name, department, saves_count, created_count, comments_count, claims_count, wins_count
           FROM member_scores
          ORDER BY (saves_count + created_count + comments_count + claims_count) DESC, display_name ASC
          LIMIT 30`,
        [days],
      ),
    ]);

    const f = funnelRes.rows[0];
    const signalMix: Record<string, number> = { useful: 0, outreach: 0, content: 0, urgent: 0 };
    for (const s of signalsRes.rows) {
      signalMix[s.reaction] = s.cnt;
    }

    const reactionsByModule: Record<string, number> = {
      incident: 0,
      rfp: 0,
      hiring: 0,
      blog: 0,
      linkedin: 0,
      other: 0,
    };
    for (const r of reactionsByModRes.rows) {
      reactionsByModule[r.mod_key] = r.cnt;
    }

    const outreachBySource: Record<string, number> = {
      incident: 0,
      rfp: 0,
      hiring: 0,
      blog: 0,
      linkedin: 0,
      other: 0,
    };
    for (const o of outreachSourceRes.rows) {
      outreachBySource[o.mod_key] = o.cnt;
    }

    sendJson(response, 200, {
      days,
      funnel: {
        incidentsDetected: f?.incidents_detected ?? 0,
        incidentsSaved: f?.incidents_saved ?? 0,
        rfpsDetected: f?.rfps_detected ?? 0,
        rfpsGoodFit: f?.rfps_good_fit ?? 0,
        rfpsBookmarked: f?.rfps_bookmarked ?? 0,
        rfpsBriefs: f?.rfps_briefs ?? 0,
        hiringSignals: f?.hiring_signals ?? 0,
        hiringQualified: f?.hiring_qualified ?? 0,
        hiringSaved: f?.hiring_saved ?? 0,
        blogsIngested: f?.blogs_ingested ?? 0,
        blogsSaved: f?.blogs_saved ?? 0,
        blogsCreated: f?.blogs_created ?? 0,
        newslettersCreated: f?.newsletters_created ?? 0,
        socialPostsScanned: f?.social_posts_scanned ?? 0,
        socialPostsSaved: f?.social_posts_saved ?? 0,
        draftsPending: f?.drafts_pending ?? 0,
        draftsApproved: f?.drafts_approved ?? 0,
        outreachClaimed: f?.outreach_claimed ?? 0,
        outreachContacted: f?.outreach_contacted ?? 0,
        outreachReplied: f?.outreach_replied ?? 0,
        outreachWon: f?.outreach_won ?? 0,
        outreachClosed: f?.outreach_closed ?? 0,
        repliedOrWon: f?.replied_or_won ?? 0,
        subscribersActive: f?.subscribers_active ?? 0,
        subscribersNew: f?.subscribers_new ?? 0,
        inquiriesTotal: f?.inquiries_total ?? 0,
        inquiriesOpen: f?.inquiries_open ?? 0,
        aiSessions: f?.ai_sessions ?? 0,
        aiActions: f?.ai_actions ?? 0,
        collectionsActive: f?.collections_active ?? 0,
        collectionItemsAdded: f?.collection_items_added ?? 0,
      },
      outreachBySource,
      signalMix,
      reactionsByModule,
      leaderboard: boardRes.rows.map((b) => {
        const saves = Number(b.saves_count ?? 0);
        const created = Number(b.created_count ?? 0);
        const comments = Number(b.comments_count ?? 0);
        const claims = Number(b.claims_count ?? 0);
        const wins = Number(b.wins_count ?? 0);
        return {
          oid: b.oid,
          displayName: b.display_name,
          department: b.department,
          saves,
          created,
          comments,
          claims,
          wins,
          total: saves + created + comments + claims,
        };
      }),
    });
    return true;
  }

  return false;
}
