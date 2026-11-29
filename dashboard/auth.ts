import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import MicrosoftEntraID from "next-auth/providers/microsoft-entra-id";
import { timingSafeEqual } from "node:crypto";
import { query } from "@/lib/db";
import {
  checkEmailEligibility,
  isBootstrapAdminEmail,
  normalizeEmail,
  verifyPasswordHash,
} from "@/lib/team-auth";

const tenantId = process.env.ENTRA_TENANT_ID;
const clientId = process.env.ENTRA_CLIENT_ID;
const clientSecret = process.env.ENTRA_CLIENT_SECRET;
const accessAppRole = process.env.ENTRA_ACCESS_APP_ROLE ?? "GTM OS Access";
const entraConfigured = Boolean(tenantId && clientId && clientSecret && process.env.AUTH_SECRET);

const devEmail = process.env.DEV_LOGIN_EMAIL?.trim().toLowerCase();
const devPassword = process.env.DEV_LOGIN_PASSWORD;
const devUserId = "meshdefend-local-dev";

export const isDevLoginConfigured =
  (process.env.NODE_ENV !== "production" || process.env.CREDENTIALS_LOGIN_ENABLED === "true")
  && process.env.DEV_LOGIN_ENABLED === "true"
  && Boolean(devEmail && devPassword && process.env.AUTH_SECRET);

export const isCredentialsWorkspaceConfigured = Boolean(
  process.env.AUTH_SECRET &&
  process.env.DATABASE_URL &&
  process.env.DISABLE_PASSWORD_LOGIN !== "true",
);

function formatNameFromEmail(email?: string | null): string {
  const local = (email ?? "").split("@")[0]?.trim() ?? "";
  if (!local) return "";
  return local
    .split(/[._-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function resolveDevDisplayName(email?: string | null): string {
  const configured = process.env.DEV_LOGIN_NAME?.trim();
  if (configured) return configured;
  return formatNameFromEmail(email) || "MeshDefend Member";
}

function matchesSecret(candidate: string, expected: string): boolean {
  const candidateBytes = Buffer.from(candidate);
  const expectedBytes = Buffer.from(expected);
  return candidateBytes.length === expectedBytes.length && timingSafeEqual(candidateBytes, expectedBytes);
}

async function resolveDefaultRoleForEmail(email: string): Promise<"admin" | "member"> {
  if (isBootstrapAdminEmail(email)) return "admin";
  try {
    const eligibility = await checkEmailEligibility(email);
    if (eligibility.defaultRole === "admin") return "admin";
    const admins = await query<{ cnt: number }>(
      "SELECT count(*)::int AS cnt FROM app_user_roles WHERE role = 'admin'",
    );
    if ((admins.rows[0]?.cnt ?? 0) === 0 && eligibility.allowed) {
      return "admin";
    }
  } catch {}
  return "member";
}

async function ensureLegacyDevUser(email: string): Promise<{ ok: boolean; oid: string; sessionVersion: number }> {
  const existing = await query<{ entra_oid: string; active: boolean; session_version: number }>(
    "SELECT entra_oid, active, COALESCE(session_version, 1) AS session_version FROM app_users WHERE entra_oid = $1 OR lower(email) = $2 LIMIT 1",
    [devUserId, normalizeEmail(email)],
  );
  const oid = existing.rows[0]?.entra_oid ?? devUserId;
  await query(
    `INSERT INTO app_users (entra_oid, display_name, email, email_verified_at, last_login_at)
     VALUES ($1, $2, $3, now(), now())
     ON CONFLICT (entra_oid) DO UPDATE
     SET display_name = COALESCE(NULLIF(app_users.display_name, ''), EXCLUDED.display_name),
         email = EXCLUDED.email,
         last_login_at = now(),
         updated_at = now()`,
    [oid, resolveDevDisplayName(email), normalizeEmail(email)],
  );
  const access = await query<{ active: boolean; session_version: number }>(
    "SELECT active, COALESCE(session_version, 1) AS session_version FROM app_users WHERE entra_oid = $1",
    [oid],
  );
  if (!access.rows[0]?.active) return { ok: false, oid, sessionVersion: 1 };
  const existingRole = await query("SELECT 1 FROM app_user_roles WHERE entra_oid = $1 LIMIT 1", [oid]);
  if (!existingRole.rowCount) {
    const role = await resolveDefaultRoleForEmail(email);
    await query(
      "INSERT INTO app_user_roles (entra_oid, role, granted_by) VALUES ($1, $2, 'dev-login') ON CONFLICT DO NOTHING",
      [oid, role],
    );
  }
  return { ok: true, oid, sessionVersion: access.rows[0]?.session_version ?? 1 };
}

type EntraProfile = Record<string, unknown> & {
  oid?: string;
  tid?: string;
  roles?: string[];
  name?: string;
  preferred_username?: string;
  email?: string;
};

async function ensureEntraUser(profile: EntraProfile): Promise<{
  ok: boolean;
  canonicalOid: string;
  name: string;
  email: string;
  sessionVersion: number;
}> {
  const oid = profile.oid;
  const email = normalizeEmail(
    typeof profile.preferred_username === "string"
      ? profile.preferred_username
      : typeof profile.email === "string"
        ? profile.email
        : "",
  );
  if (!tenantId || profile.tid !== tenantId || !oid) {
    return { ok: false, canonicalOid: "", name: "", email, sessionVersion: 1 };
  }

  const hasAppRole = Array.isArray(profile.roles) && profile.roles.includes(accessAppRole);
  const eligibility = email ? await checkEmailEligibility(email) : { allowed: false, defaultRole: "member" as const, department: "GTM / Sales", viaAllowlist: false };
  if (!hasAppRole && !eligibility.allowed) {
    return { ok: false, canonicalOid: "", name: "", email, sessionVersion: 1 };
  }

  const existing = await query<{ entra_oid: string }>(
    `SELECT entra_oid FROM app_users WHERE entra_oid = $1 OR ($2 <> '' AND lower(email) = $2) LIMIT 1`,
    [oid, email],
  );
  const canonicalOid = existing.rows[0]?.entra_oid ?? oid;
  const name =
    (typeof profile.name === "string" && profile.name.trim()) ||
    formatNameFromEmail(email) ||
    "MeshDefend Member";

  await query(
    `INSERT INTO app_users (entra_oid, display_name, email, department, email_verified_at, active, invited_by, last_login_at)
     VALUES ($1, $2, $3, $4, now(), true, 'entra-sso', now())
     ON CONFLICT (entra_oid) DO UPDATE
     SET display_name = COALESCE(NULLIF(app_users.display_name, ''), EXCLUDED.display_name),
         email = CASE WHEN EXCLUDED.email <> '' THEN EXCLUDED.email ELSE app_users.email END,
         email_verified_at = COALESCE(app_users.email_verified_at, now()),
         last_login_at = now(),
         updated_at = now()`,
    [canonicalOid, name, email, eligibility.department || "GTM / Sales"],
  );

  const access = await query<{ active: boolean; session_version: number; display_name: string }>(
    "SELECT active, COALESCE(session_version, 1) AS session_version, display_name FROM app_users WHERE entra_oid = $1",
    [canonicalOid],
  );
  if (!access.rows[0]?.active) {
    return { ok: false, canonicalOid, name, email, sessionVersion: 1 };
  }

  const existingRoles = await query("SELECT 1 FROM app_user_roles WHERE entra_oid = $1 LIMIT 1", [canonicalOid]);
  if (!existingRoles.rowCount) {
    const defaultRole =
      process.env.BOOTSTRAP_ADMIN_OID === oid || isBootstrapAdminEmail(email)
        ? "admin"
        : eligibility.allowed
          ? eligibility.defaultRole
          : "member";
    await query(
      "INSERT INTO app_user_roles (entra_oid, role, granted_by) VALUES ($1, $2, 'entra-sso') ON CONFLICT DO NOTHING",
      [canonicalOid, defaultRole],
    );
  }
  if (process.env.APPROVER_ENTRA_OID === oid) {
    await query(
      "INSERT INTO app_user_roles (entra_oid, role, granted_by) VALUES ($1, 'approver', 'bootstrap-env') ON CONFLICT DO NOTHING",
      [canonicalOid],
    );
  }

  return {
    ok: true,
    canonicalOid,
    name: access.rows[0].display_name || name,
    email,
    sessionVersion: access.rows[0].session_version ?? 1,
  };
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  secret: process.env.AUTH_SECRET,
  trustHost: true,
  pages: { signIn: "/login" },
  session: { strategy: "jwt", maxAge: 7 * 24 * 60 * 60, updateAge: 24 * 60 * 60 },
  providers: [
    ...(entraConfigured
      ? [
          MicrosoftEntraID({
            clientId: clientId!,
            clientSecret: clientSecret!,
            issuer: `https://login.microsoftonline.com/${tenantId}/v2.0`,
            authorization: { params: { scope: "openid profile email" } },
          }),
        ]
      : []),
    ...(isCredentialsWorkspaceConfigured || isDevLoginConfigured
      ? [
          Credentials({
            credentials: {
              email: { label: "Email", type: "email" },
              password: { label: "Password", type: "password" },
            },
            async authorize(credentials) {
              const email = typeof credentials.email === "string" ? normalizeEmail(credentials.email) : "";
              const password = typeof credentials.password === "string" ? credentials.password : "";
              if (!email || !password) return null;

              // 1) Check verified DB user first
              try {
                const res = await query<{
                  entra_oid: string;
                  display_name: string;
                  email: string;
                  password_hash: string | null;
                  email_verified_at: string | null;
                  active: boolean;
                  session_version: number;
                }>(
                  `SELECT entra_oid, display_name, email, password_hash, email_verified_at::text, active, COALESCE(session_version, 1) AS session_version
                     FROM app_users
                    WHERE lower(email) = $1
                    LIMIT 1`,
                  [email],
                );
                const dbUser = res.rows[0];
                if (dbUser?.password_hash) {
                  if (!dbUser.active || !dbUser.email_verified_at) return null;
                  if (!verifyPasswordHash(password, dbUser.password_hash)) return null;
                  await query("UPDATE app_users SET last_login_at = now(), updated_at = now() WHERE entra_oid = $1", [
                    dbUser.entra_oid,
                  ]).catch(() => {});
                  return {
                    id: dbUser.entra_oid,
                    email: dbUser.email,
                    name: dbUser.display_name || formatNameFromEmail(dbUser.email),
                    sessionVersion: dbUser.session_version ?? 1,
                  } as any;
                }
              } catch {}

              // 2) Legacy local/dev env credentials fallback
              if (isDevLoginConfigured && devEmail && devPassword && email === devEmail && matchesSecret(password, devPassword)) {
                const ensured = await ensureLegacyDevUser(devEmail).catch(() => null);
                if (!ensured?.ok) return null;
                return {
                  id: ensured.oid,
                  email: devEmail,
                  name: resolveDevDisplayName(devEmail),
                  sessionVersion: ensured.sessionVersion,
                } as any;
              }
              return null;
            },
          }),
        ]
      : []),
  ],
  callbacks: {
    async signIn({ user, profile, account }) {
      if (account?.provider === "credentials") {
        return Boolean(user?.id);
      }
      if (!entraConfigured || !profile) return false;
      try {
        const res = await ensureEntraUser(profile as EntraProfile);
        if (!res.ok) return false;
        (user as any).id = res.canonicalOid;
        (user as any).name = res.name;
        (user as any).email = res.email;
        (user as any).sessionVersion = res.sessionVersion;
        return true;
      } catch {
        return false;
      }
    },
    async jwt({ token, user, profile }) {
      if (user?.id) {
        token.sub = user.id;
        token.name = user.name;
        token.email = user.email;
        (token as any).sessionVersion =
          typeof (user as any).sessionVersion === "number" ? (user as any).sessionVersion : 1;
        return token;
      }
      const entra = profile as EntraProfile | undefined;
      if (entra?.oid && entra.tid === tenantId) token.sub = entra.oid;
      if (typeof entra?.name === "string" && entra.name.trim()) token.name = entra.name.trim();
      const entraEmail =
        typeof entra?.preferred_username === "string"
          ? entra.preferred_username
          : typeof entra?.email === "string"
            ? entra.email
            : "";
      if (entraEmail) token.email = entraEmail;
      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        if (token.sub) session.user.id = token.sub;
        if (typeof token.name === "string" && token.name) session.user.name = token.name;
        if (typeof token.email === "string" && token.email) session.user.email = token.email;
        if (typeof (token as any).sessionVersion === "number") {
          (session.user as any).sessionVersion = (token as any).sessionVersion;
        }
      }
      return session;
    },
  },
});

export const isEntraConfigured = entraConfigured;
