import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import MicrosoftEntraID from "next-auth/providers/microsoft-entra-id";
import { timingSafeEqual } from "node:crypto";
import { query } from "@/lib/db";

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

async function ensureCredentialsUser(email: string): Promise<boolean> {
  await query(
    `INSERT INTO app_users (entra_oid, display_name, email)
     VALUES ($1, $2, $3)
     ON CONFLICT (entra_oid) DO UPDATE
     SET display_name = EXCLUDED.display_name, email = EXCLUDED.email, updated_at = now()`,
    [devUserId, resolveDevDisplayName(email), email],
  );
  const access = await query<{ active: boolean }>(
    "SELECT active FROM app_users WHERE entra_oid = $1",
    [devUserId],
  );
  if (!access.rows[0]?.active) return false;
  await query(
    "INSERT INTO app_user_roles (entra_oid, role) VALUES ($1, 'member') ON CONFLICT DO NOTHING",
    [devUserId],
  );
  return true;
}

function matchesSecret(candidate: string, expected: string): boolean {
  const candidateBytes = Buffer.from(candidate);
  const expectedBytes = Buffer.from(expected);
  return candidateBytes.length === expectedBytes.length && timingSafeEqual(candidateBytes, expectedBytes);
}

type EntraProfile = Record<string, unknown> & {
  oid?: string;
  tid?: string;
  roles?: string[];
  name?: string;
  preferred_username?: string;
  email?: string;
};

async function ensureUser(profile: EntraProfile): Promise<boolean> {
  const oid = profile.oid;
  if (!tenantId || profile.tid !== tenantId || !oid) return false;
  if (!Array.isArray(profile.roles) || !profile.roles.includes(accessAppRole)) return false;

  const name = typeof profile.name === "string" ? profile.name : "MeshDefend team member";
  const email = typeof profile.preferred_username === "string"
    ? profile.preferred_username
    : typeof profile.email === "string" ? profile.email : "";

  await query(
    `INSERT INTO app_users (entra_oid, display_name, email)
     VALUES ($1, $2, $3)
     ON CONFLICT (entra_oid) DO UPDATE
     SET display_name = EXCLUDED.display_name, email = EXCLUDED.email, updated_at = now()`,
    [oid, name, email],
  );

  const access = await query<{ active: boolean }>(
    "SELECT active FROM app_users WHERE entra_oid = $1",
    [oid],
  );
  if (!access.rows[0]?.active) return false;

  const defaultRole = process.env.BOOTSTRAP_ADMIN_OID === oid ? "admin" : "member";
  await query(
    "INSERT INTO app_user_roles (entra_oid, role) VALUES ($1, $2) ON CONFLICT DO NOTHING",
    [oid, defaultRole],
  );
  if (process.env.APPROVER_ENTRA_OID === oid) {
    await query(
      "INSERT INTO app_user_roles (entra_oid, role) VALUES ($1, 'approver') ON CONFLICT DO NOTHING",
      [oid],
    );
  }
  return true;
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  secret: process.env.AUTH_SECRET,
  trustHost: true,
  pages: { signIn: "/login" },
  session: { strategy: "jwt", maxAge: 7 * 24 * 60 * 60, updateAge: 24 * 60 * 60 },
  providers: [
    ...(entraConfigured ? [MicrosoftEntraID({
      clientId: clientId!,
      clientSecret: clientSecret!,
      issuer: `https://login.microsoftonline.com/${tenantId}/v2.0`,
      authorization: { params: { scope: "openid profile email" } },
    })] : []),
    ...(isDevLoginConfigured ? [Credentials({
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials) {
        const email = typeof credentials.email === "string" ? credentials.email.trim().toLowerCase() : "";
        const password = typeof credentials.password === "string" ? credentials.password : "";
        if (!devEmail || !devPassword || email !== devEmail || !matchesSecret(password, devPassword)) return null;
        return { id: devUserId, email: devEmail, name: resolveDevDisplayName(devEmail) };
      },
    })] : []),
  ],
  callbacks: {
    async signIn({ user, profile, account }) {
      if (account?.provider === "credentials") {
        if (!isDevLoginConfigured || user.id !== devUserId || user.email?.toLowerCase() !== devEmail) {
          return false;
        }
        try {
          return await ensureCredentialsUser(user.email ?? devEmail ?? "");
        } catch {
          return false;
        }
      }
      if (!entraConfigured || !profile) return false;
      try {
        return await ensureUser(profile as EntraProfile);
      } catch {
        return false;
      }
    },
    async jwt({ token, profile, user }) {
      if (user?.id === devUserId) {
        token.sub = user.id;
        token.email = user.email;
        token.name = user.name;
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
      }
      return session;
    },
  },
});

export const isEntraConfigured = entraConfigured;
