import { cache } from "react";
import { redirect } from "next/navigation";
import { auth, isDevLoginConfigured } from "@/auth";
import { query } from "@/lib/db";
import type { AppRole, CurrentUser } from "@/lib/types";

const getRequestSession = cache(async () => auth());

function formatEmailDisplayName(email?: string | null): string {
  const local = (email ?? "").split("@")[0]?.trim() ?? "";
  if (!local) return "";
  return local
    .split(/[._-]+/)
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(" ");
}

const resolveSessionUserFromDb = cache(async (
  oid: string,
  sessionVersion: number | undefined,
  fallbackName?: string | null,
  fallbackEmail?: string | null,
): Promise<{ status: "ok"; user: CurrentUser } | { status: "revoked" } | { status: "missing" } | { status: "db_error" }> => {
  try {
    const result = await query<{
      display_name: string;
      email: string;
      department: string | null;
      active: boolean;
      session_version: number | null;
      role: AppRole | null;
    }>(
      `SELECT u.display_name, u.email, COALESCE(u.department, 'GTM / Sales') AS department,
              u.active, COALESCE(u.session_version, 1) AS session_version, r.role
         FROM app_users u
         LEFT JOIN app_user_roles r ON r.entra_oid = u.entra_oid
        WHERE u.entra_oid = $1`,
      [oid],
    );
    if (!result.rowCount) {
      return { status: "missing" };
    }
    const first = result.rows[0]!;
    if (!first.active) {
      return { status: "revoked" };
    }
    if (
      typeof sessionVersion === "number" &&
      Number.isFinite(sessionVersion) &&
      (first.session_version ?? 1) !== sessionVersion
    ) {
      return { status: "revoked" };
    }
    const roles = [...new Set(result.rows.map((r) => r.role).filter((r): r is AppRole => Boolean(r)))];
    if (roles.length === 0) {
      return { status: "revoked" };
    }
    const email = first.email || fallbackEmail || "";
    return {
      status: "ok",
      user: {
        oid,
        name: first.display_name || fallbackName || formatEmailDisplayName(email) || "MeshDefend Member",
        email,
        department: first.department || "GTM / Sales",
        roles,
      },
    };
  } catch (err) {
    console.error("[authz] resolveSessionUserFromDb failed:", err instanceof Error ? err.message : err);
    return { status: "db_error" };
  }
});

/** Resolves the currently signed-in user (preferring live Auth.js session over local preview) without redirecting. */
export const getShellUser = cache(async (): Promise<CurrentUser | null> => {
  try {
    const session = await getRequestSession();
    if (session?.user?.id) {
      const sv = typeof (session.user as any).sessionVersion === "number"
        ? ((session.user as any).sessionVersion as number)
        : undefined;
      const dbOut = await resolveSessionUserFromDb(
        session.user.id,
        sv,
        session.user.name,
        session.user.email,
      );
      if (dbOut.status === "ok") return dbOut.user;
      if (dbOut.status === "revoked") return null;

      if (isDevLoginConfigured && session.user.id === "meshdefend-local-dev") {
        const email = session.user.email ?? process.env.DEV_LOGIN_EMAIL ?? "";
        return {
          oid: session.user.id,
          name:
            session.user.name ||
            process.env.DEV_LOGIN_NAME?.trim() ||
            formatEmailDisplayName(email) ||
            "MeshDefend Member",
          email,
          department: "Leadership",
          roles: ["member"],
        };
      }
    }
  } catch {}

  if (process.env.NODE_ENV !== "production" && process.env.LOCAL_DASHBOARD_PREVIEW === "true") {
    const email = process.env.DEV_LOGIN_EMAIL?.trim() ?? "";
    const name =
      process.env.DEV_LOGIN_NAME?.trim() ||
      formatEmailDisplayName(email) ||
      "Local Preview";
    return {
      oid: "local-preview",
      name,
      email,
      department: "Leadership",
      roles: ["admin", "approver"],
      preview: true,
    };
  }
  return null;
});

export const requireUser = cache(async (): Promise<CurrentUser> => {
  if (process.env.NODE_ENV !== "production" && process.env.LOCAL_DASHBOARD_PREVIEW === "true") {
    try {
      const session = await getRequestSession();
      if (session?.user?.id) {
        const sv = typeof (session.user as any).sessionVersion === "number"
          ? ((session.user as any).sessionVersion as number)
          : undefined;
        const dbOut = await resolveSessionUserFromDb(
          session.user.id,
          sv,
          session.user.name,
          session.user.email,
        );
        if (dbOut.status === "ok") return dbOut.user;
      }
    } catch {}
    const email = process.env.DEV_LOGIN_EMAIL?.trim() ?? "";
    return {
      oid: "local-preview",
      name:
        process.env.DEV_LOGIN_NAME?.trim() ||
        formatEmailDisplayName(email) ||
        "Local Preview",
      email,
      department: "Leadership",
      roles: ["admin", "approver"],
      preview: true,
    };
  }

  const session = await getRequestSession();
  if (!session?.user?.id) redirect("/login");
  const sv = typeof (session.user as any).sessionVersion === "number"
    ? ((session.user as any).sessionVersion as number)
    : undefined;
  const dbOut = await resolveSessionUserFromDb(
    session.user.id,
    sv,
    session.user.name,
    session.user.email,
  );
  if (dbOut.status === "ok") return dbOut.user;
  if (dbOut.status === "revoked") redirect("/login?error=access");
  if (dbOut.status === "db_error") redirect("/login?error=db");
  redirect("/login?error=session");
});

export function hasRole(user: CurrentUser, role: AppRole): boolean {
  return user.roles.includes(role);
}

export function requireRole(user: CurrentUser, role: AppRole): void {
  if (!hasRole(user, role)) {
    redirect("/");
  }
}
