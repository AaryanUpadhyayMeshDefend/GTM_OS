import type { Pool } from "pg";
import { ApiError } from "../http/json.js";

export type TeamRole = "admin" | "approver" | "member" | "viewer";

export type ActorContext = {
  oid: string;
  name: string;
  email: string;
  department: string;
  roles: TeamRole[];
};

export function hasAnyRole(actor: Pick<ActorContext, "roles">, allowed: readonly TeamRole[]): boolean {
  return actor.roles.some((r) => allowed.includes(r));
}

export function assertCanWrite(actor: ActorContext) {
  if (!hasAnyRole(actor, ["admin", "approver", "member"])) {
    throw new ApiError(403, "Read-only viewers cannot modify workspace data.");
  }
}

export function assertRole(actor: ActorContext, allowed: readonly TeamRole[], message?: string) {
  if (!hasAnyRole(actor, allowed)) {
    throw new ApiError(403, message || `Requires one of roles: ${allowed.join(", ")}.`);
  }
}

export async function loadActorContext(
  pool: Pool,
  oid: string,
  tokenSessionVersion?: number,
): Promise<ActorContext> {
  const res = await pool.query<{
    entra_oid: string;
    display_name: string;
    email: string;
    department: string | null;
    active: boolean;
    session_version: number | null;
    roles: string[] | null;
  }>(
    `SELECT u.entra_oid,
            u.display_name,
            u.email,
            COALESCE(u.department, 'GTM / Sales') AS department,
            u.active,
            COALESCE(u.session_version, 1) AS session_version,
            COALESCE(array_agg(r.role) FILTER (WHERE r.role IS NOT NULL), '{}') AS roles
       FROM app_users u
       LEFT JOIN app_user_roles r ON r.entra_oid = u.entra_oid
      WHERE u.entra_oid = $1
      GROUP BY u.entra_oid`,
    [oid],
  );

  const row = res.rows[0];
  if (!row || !row.active) {
    throw new ApiError(403, "This account is deactivated or not assigned to MeshDefend.");
  }
  if (
    typeof tokenSessionVersion === "number" &&
    Number.isFinite(tokenSessionVersion) &&
    row.session_version !== tokenSessionVersion
  ) {
    throw new ApiError(401, "Your session has expired or been revoked. Please sign in again.");
  }
  const roles = (row.roles ?? []).filter((r): r is TeamRole =>
    r === "admin" || r === "approver" || r === "member" || r === "viewer",
  );
  if (roles.length === 0) {
    throw new ApiError(403, "This account has no assigned workspace role.");
  }
  return {
    oid: row.entra_oid,
    name: row.display_name || row.email || "MeshDefend Member",
    email: row.email || "",
    department: row.department || "GTM / Sales",
    roles,
  };
}

export async function recordAuditEvent(
  pool: Pool | null | undefined,
  input: {
    actorOid: string;
    action: string;
    entityType: string;
    entityId: string;
    details?: Record<string, unknown>;
  },
) {
  if (!pool) return;
  try {
    await pool.query(
      `INSERT INTO audit_events (actor_oid, action, entity_type, entity_id, details)
       VALUES ($1, $2, $3, $4, $5::jsonb)`,
      [
        input.actorOid,
        input.action,
        input.entityType,
        input.entityId,
        JSON.stringify(input.details ?? {}),
      ],
    );
  } catch {
    // Audit logging should never block primary requests
  }
}

export async function consumeUserQuota(
  pool: Pool | null | undefined,
  actorOid: string,
  actionType: string,
  hourlyLimit: number,
) {
  if (!pool || hourlyLimit <= 0) return;
  const now = new Date();
  now.setUTCMinutes(0, 0, 0);
  const bucketHour = now.toISOString();
  const res = await pool.query<{ count: number }>(
    `INSERT INTO user_quota_usage (actor_oid, bucket_hour, action_type, count, updated_at)
     VALUES ($1, $2::timestamptz, $3, 1, now())
     ON CONFLICT (actor_oid, bucket_hour, action_type) DO UPDATE
       SET count = user_quota_usage.count + 1, updated_at = now()
     RETURNING count`,
    [actorOid, bucketHour, actionType],
  );
  const count = res.rows[0]?.count ?? 1;
  if (count > hourlyLimit) {
    throw new ApiError(
      429,
      `Hourly team guardrail reached (${hourlyLimit}/hr for ${actionType}). Try again in the next hour.`,
    );
  }
}
