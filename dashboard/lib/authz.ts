import { redirect } from "next/navigation";
import { auth, isDevLoginConfigured } from "@/auth";
import { query } from "@/lib/db";
import type { AppRole, CurrentUser } from "@/lib/types";

function formatEmailDisplayName(email?: string | null): string {
  const local = (email ?? "").split("@")[0]?.trim() ?? "";
  if (!local) return "";
  return local
    .split(/[._-]+/)
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join(" ");
}

/** Resolves the currently signed-in user (preferring live Auth.js session over local preview) without redirecting. */
export async function getShellUser(): Promise<CurrentUser | null> {
  try {
    const session = await auth();
    if (session?.user?.id) {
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
          roles: ["member"],
        };
      }
      try {
        const result = await query<{ display_name: string; email: string; role: AppRole }>(
          `SELECT u.display_name, u.email, r.role
             FROM app_users u JOIN app_user_roles r USING (entra_oid)
            WHERE u.entra_oid = $1 AND u.active = true`,
          [session.user.id],
        );
        if (result.rowCount && result.rows[0]) {
          const email = result.rows[0].email || session.user.email || "";
          return {
            oid: session.user.id,
            name:
              result.rows[0].display_name ||
              session.user.name ||
              formatEmailDisplayName(email) ||
              "MeshDefend team member",
            email,
            roles: [...new Set(result.rows.map((row) => row.role))],
          };
        }
      } catch {}
      const email = session.user.email ?? "";
      return {
        oid: session.user.id,
        name: session.user.name || formatEmailDisplayName(email) || "MeshDefend Member",
        email,
        roles: ["member"],
      };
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
      roles: ["admin", "approver"],
      preview: true,
    };
  }
  return null;
}

export async function requireUser(): Promise<CurrentUser> {
  if (process.env.NODE_ENV !== "production" && process.env.LOCAL_DASHBOARD_PREVIEW === "true") {
    const email = process.env.DEV_LOGIN_EMAIL?.trim() ?? "";
    return {
      oid: "local-preview",
      name:
        process.env.DEV_LOGIN_NAME?.trim() ||
        formatEmailDisplayName(email) ||
        "Local Preview",
      email,
      roles: ["admin", "approver"],
      preview: true,
    };
  }

  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  if (isDevLoginConfigured && session.user.id === "meshdefend-local-dev") {
    return {
      oid: session.user.id,
      name: session.user.name ?? "MeshDefend local member",
      email: session.user.email ?? "",
      roles: ["member"],
    };
  }

  try {
    const result = await query<{ display_name: string; email: string; role: AppRole }>(
      `SELECT u.display_name, u.email, r.role
       FROM app_users u JOIN app_user_roles r USING (entra_oid)
       WHERE u.entra_oid = $1 AND u.active = true`,
      [session.user.id],
    );
    if (result.rowCount === 0) redirect("/login?error=access");
    return {
      oid: session.user.id,
      name: result.rows[0].display_name || session.user.name || "MeshDefend team member",
      email: result.rows[0].email || session.user.email || "",
      roles: [...new Set(result.rows.map((row) => row.role))],
    };
  } catch {
    redirect("/login?error=setup");
  }
}

export function hasRole(user: CurrentUser, role: AppRole): boolean {
  return user.roles.includes(role);
}

export function requireRole(user: CurrentUser, role: AppRole): void {
  if (!hasRole(user, role)) throw new Error("Forbidden");
}
