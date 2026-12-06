import { createHash, randomBytes, randomInt, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import nodemailer from "nodemailer";
import { getPool, query } from "@/lib/db";
import type { AppRole } from "@/lib/types";

export const WORKSPACE_DEPARTMENTS = [
  "GTM / Sales",
  "Security Intel",
  "Content",
  "Leadership",
] as const;

export type WorkspaceDepartment = typeof WORKSPACE_DEPARTMENTS[number];

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function allowedWorkspaceDomains(): string[] {
  const configured = process.env.ALLOWED_WORKSPACE_DOMAINS ?? "meshdefend.ai";
  return configured
    .split(",")
    .map((d) => d.trim().toLowerCase().replace(/^@/, ""))
    .filter(Boolean);
}

export function isDomainAllowedEmail(email: string): boolean {
  const normalized = normalizeEmail(email);
  const at = normalized.lastIndexOf("@");
  if (at <= 0) return false;
  const domain = normalized.slice(at + 1);
  return allowedWorkspaceDomains().includes(domain);
}

export function isBootstrapAdminEmail(email: string): boolean {
  const normalized = normalizeEmail(email);
  const raw = process.env.BOOTSTRAP_ADMIN_EMAILS ?? "";
  const admins = raw
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  return admins.includes(normalized);
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

export function verifyPasswordHash(password: string, storedHash: string | null | undefined): boolean {
  if (!storedHash || !storedHash.startsWith("scrypt$")) return false;
  const parts = storedHash.split("$");
  if (parts.length !== 3) return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, "hex");
    return derived.length === expected.length && timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function hashOtpCode(email: string, purpose: "signup" | "password_reset", code: string): string {
  const pepper = process.env.AUTH_SECRET || "meshdefend-otp-fallback";
  return createHash("sha256")
    .update(`${normalizeEmail(email)}\n${purpose}\n${code.trim()}\n${pepper}`)
    .digest("hex");
}

function timingSafeHexEquals(candidateHex: string, expectedHex: string): boolean {
  try {
    const a = Buffer.from(candidateHex, "hex");
    const b = Buffer.from(expectedHex, "hex");
    return a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

function generateSixDigitOtp(): string {
  return String(randomInt(100_000, 1_000_000));
}

export async function checkEmailEligibility(email: string): Promise<{
  allowed: boolean;
  defaultRole: AppRole;
  department: string;
  viaAllowlist: boolean;
}> {
  const normalized = normalizeEmail(email);
  const allowRes = await query<{
    default_role: AppRole;
    department: string;
    expires_at: string | null;
  }>(
    `SELECT default_role, department, expires_at::text
       FROM team_email_allowlist
      WHERE lower(email) = $1
        AND (expires_at IS NULL OR expires_at > now())
      LIMIT 1`,
    [normalized],
  ).catch(() => ({ rows: [] as Array<{ default_role: AppRole; department: string; expires_at: string | null }> }));

  const invited = allowRes.rows[0];
  const domainAllowed = isDomainAllowedEmail(normalized);
  const bootstrapAdmin = isBootstrapAdminEmail(normalized);

  if (!domainAllowed && !invited && !bootstrapAdmin) {
    return { allowed: false, defaultRole: "member", department: "GTM / Sales", viaAllowlist: false };
  }

  return {
    allowed: true,
    defaultRole: bootstrapAdmin ? "admin" : invited?.default_role ?? "member",
    department: invited?.department ?? "GTM / Sales",
    viaAllowlist: Boolean(invited),
  };
}

export async function dispatchOtpEmail(input: {
  to: string;
  name: string;
  code: string;
  purpose: "signup" | "password_reset";
}): Promise<{ delivered: boolean; mode: "resend" | "smtp" | "webhook" }> {
  const isSignup = input.purpose === "signup";
  const subject = isSignup
    ? "Your MeshDefend GTM OS verification code"
    : "Reset your MeshDefend GTM OS password";
  const greetingName = input.name?.trim() || "there";
  const textBody = [
    `Hi ${greetingName},`,
    "",
    `Your verification code is: ${input.code}`,
    "This code expires in 10 minutes.",
    "",
    "If you did not request this, you can safely ignore this email.",
  ].join("\n");

  const htmlBody = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 480px; margin: 0 auto; padding: 28px; background: #ffffff; border: 1px solid #e5e7eb; border-radius: 16px;">
      <div style="font-size: 16px; font-weight: 700; color: #09090b; margin-bottom: 16px;">MeshDefend GTM OS</div>
      <p style="font-size: 14px; color: #374151; line-height: 1.5; margin: 0 0 16px;">
        Hi ${greetingName.replace(/[<>&"]/g, "")}, use this verification code to ${isSignup ? "verify your @meshdefend.ai work email and join the team" : "reset your password"}:
      </p>
      <div style="background: #09090b; color: #ffffff; border-radius: 12px; padding: 18px; text-align: center; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 28px; font-weight: 700; letter-spacing: 8px; margin-bottom: 16px;">
        ${input.code}
      </div>
      <p style="font-size: 12px; color: #6b7280; margin: 0;">
        This code expires in 10 minutes. Never share it with anyone.
      </p>
    </div>
  `.trim();

  const resendKey = process.env.RESEND_API_KEY?.trim();
  const fromAddress =
    process.env.MAIL_FROM?.trim() ||
    process.env.RESEND_FROM?.trim() ||
    process.env.SMTP_USER?.trim() ||
    "MeshDefend GTM OS <onboarding@resend.dev>";

  if (resendKey) {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${resendKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: fromAddress,
        to: [input.to],
        subject,
        text: textBody,
        html: htmlBody,
      }),
    });
    if (!res.ok) {
      const msg = await res.text().catch(() => "");
      throw new Error(`Email delivery failed (HTTP ${res.status}): ${msg.slice(0, 160)}`);
    }
    return { delivered: true, mode: "resend" };
  }

  const smtpHost = process.env.SMTP_HOST?.trim();
  const smtpUser = process.env.SMTP_USER?.trim();
  const smtpPass = process.env.SMTP_PASS?.trim();
  if (smtpHost && smtpUser && smtpPass) {
    const smtpPort = Number(process.env.SMTP_PORT || 587);
    const secure = process.env.SMTP_SECURE === "true" || smtpPort === 465;
    const transporter = nodemailer.createTransport({
      host: smtpHost,
      port: Number.isFinite(smtpPort) ? smtpPort : 587,
      secure,
      auth: {
        user: smtpUser,
        pass: smtpPass,
      },
    });
    await transporter.sendMail({
      from: fromAddress,
      to: input.to,
      subject,
      text: textBody,
      html: htmlBody,
    });
    return { delivered: true, mode: "smtp" };
  }

  const webhookUrl = process.env.MAIL_WEBHOOK_URL?.trim();
  if (webhookUrl) {
    const res = await fetch(webhookUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(process.env.MAIL_WEBHOOK_SECRET ? { Authorization: `Bearer ${process.env.MAIL_WEBHOOK_SECRET}` } : {}),
      },
      body: JSON.stringify({
        to: input.to,
        subject,
        text: textBody,
        html: htmlBody,
        purpose: input.purpose,
      }),
    });
    if (!res.ok) {
      throw new Error(`Mail webhook delivery failed (HTTP ${res.status}).`);
    }
    return { delivered: true, mode: "webhook" };
  }

  throw new Error(
    "Email verification service is not configured yet. Ask your workspace admin to configure RESEND_API_KEY or SMTP credentials (SMTP_HOST, SMTP_USER, SMTP_PASS).",
  );
}

async function assertOtpRateLimit(email: string, purpose: "signup" | "password_reset") {
  const res = await query<{ cnt: number }>(
    `SELECT count(*)::int AS cnt
       FROM auth_otp_tokens
      WHERE lower(email) = $1
        AND purpose = $2
        AND created_at >= now() - interval '15 minutes'`,
    [normalizeEmail(email), purpose],
  );
  if ((res.rows[0]?.cnt ?? 0) >= 5) {
    throw new Error("Too many verification requests. Wait 15 minutes before trying again.");
  }
}

export async function createSignupOtp(input: {
  name: string;
  email: string;
  department: string;
  password: string;
}) {
  const email = normalizeEmail(input.email);
  const eligibility = await checkEmailEligibility(email);
  if (!eligibility.allowed) {
    throw new Error(`Only verified @${allowedWorkspaceDomains().join(" / @")} emails or invited teammates can sign up.`);
  }

  const existing = await query<{
    entra_oid: string;
    password_hash: string | null;
    email_verified_at: string | null;
    active: boolean;
  }>(
    `SELECT entra_oid, password_hash, email_verified_at::text, active
       FROM app_users
      WHERE lower(email) = $1
      LIMIT 1`,
    [email],
  );
  if (existing.rows[0]?.active === false) {
    throw new Error("This account has been deactivated. Contact a workspace admin to restore access.");
  }
  if (existing.rows[0]?.password_hash && existing.rows[0]?.email_verified_at) {
    throw new Error("An account already exists for this email. Sign in or use Forgot password.");
  }

  await assertOtpRateLimit(email, "signup");
  const code = generateSixDigitOtp();
  const codeHash = hashOtpCode(email, "signup", code);
  const passwordHash = hashPassword(input.password);

  await query(
    `UPDATE auth_otp_tokens
        SET consumed_at = now()
      WHERE lower(email) = $1 AND purpose = 'signup' AND consumed_at IS NULL`,
    [email],
  );

  await query(
    `INSERT INTO auth_otp_tokens (email, purpose, code_hash, payload_json, expires_at)
     VALUES ($1, 'signup', $2, $3::jsonb, now() + interval '10 minutes')`,
    [
      email,
      codeHash,
      JSON.stringify({
        displayName: input.name.trim(),
        department: input.department.trim() || eligibility.department,
        passwordHash,
      }),
    ],
  );

  return dispatchOtpEmail({ to: email, name: input.name.trim(), code, purpose: "signup" });
}

export async function verifySignupOtp(input: { email: string; code: string }) {
  const email = normalizeEmail(input.email);
  const client = await getPool().connect();
  let oid = "";
  let displayName = "";
  let department = "GTM / Sales";
  let role: "admin" | "approver" | "member" | "viewer" = "member";
  let passwordUpdated = false;

  try {
    await client.query("BEGIN");
    const res = await client.query<{
      id: string;
      code_hash: string;
      attempts: number;
      payload_json: { displayName?: string; department?: string; passwordHash?: string };
    }>(
      `SELECT id, code_hash, attempts, payload_json
         FROM auth_otp_tokens
        WHERE lower(email) = $1
          AND purpose = 'signup'
          AND consumed_at IS NULL
          AND expires_at > now()
        ORDER BY created_at DESC
        LIMIT 1
        FOR UPDATE`,
      [email],
    );

    const token = res.rows[0];
    if (!token) {
      await client.query("ROLLBACK");
      throw new Error("Verification code expired or not found. Request a new code.");
    }
    if (token.attempts >= 5) {
      await client.query("ROLLBACK");
      throw new Error("Too many invalid attempts. Request a new verification code.");
    }

    const candidateHash = hashOtpCode(email, "signup", input.code);
    if (!timingSafeHexEquals(candidateHash, token.code_hash)) {
      await client.query("UPDATE auth_otp_tokens SET attempts = attempts + 1 WHERE id = $1", [token.id]);
      await client.query("COMMIT");
      throw new Error("Incorrect verification code.");
    }

    const eligibility = await checkEmailEligibility(email);
    if (!eligibility.allowed) {
      await client.query("ROLLBACK");
      throw new Error("This email is no longer eligible for workspace sign-up.");
    }

    const payload = token.payload_json ?? {};
    const existing = await client.query<{ entra_oid: string; active: boolean }>(
      "SELECT entra_oid, active FROM app_users WHERE lower(email) = $1 LIMIT 1 FOR UPDATE",
      [email],
    );
    if (existing.rows[0]?.active === false) {
      await client.query("ROLLBACK");
      throw new Error("This account has been deactivated. Contact a workspace admin to restore access.");
    }

    oid = existing.rows[0]?.entra_oid ?? `email:${randomUUID()}`;
    displayName = (payload.displayName || email.split("@")[0] || "MeshDefend Member").trim();
    department = (payload.department || eligibility.department || "GTM / Sales").trim();
    role = eligibility.defaultRole;

    const consumed = await client.query(
      "UPDATE auth_otp_tokens SET consumed_at = now() WHERE id = $1 AND consumed_at IS NULL RETURNING id",
      [token.id],
    );
    if (!consumed.rowCount) {
      await client.query("ROLLBACK");
      throw new Error("Verification code has already been used. Request a new code.");
    }

    await client.query(
      `INSERT INTO app_users (entra_oid, display_name, email, department, password_hash, email_verified_at, active, invited_by, last_login_at)
       VALUES ($1, $2, $3, $4, $5, now(), true, 'self-signup', now())
       ON CONFLICT (entra_oid) DO UPDATE
         SET display_name = EXCLUDED.display_name,
             email = EXCLUDED.email,
             department = EXCLUDED.department,
             password_hash = EXCLUDED.password_hash,
             email_verified_at = COALESCE(app_users.email_verified_at, now()),
             active = app_users.active,
             session_version = app_users.session_version + 1,
             updated_at = now()`,
      [oid, displayName, email, department, payload.passwordHash ?? null],
    );

    await client.query(
      `INSERT INTO app_user_roles (entra_oid, role, granted_by)
       VALUES ($1, $2, 'self-signup')
       ON CONFLICT (entra_oid, role) DO NOTHING`,
      [oid, role],
    );

    await client.query("COMMIT");
    passwordUpdated = true;
  } catch (err) {
    if (!passwordUpdated) {
      await client.query("ROLLBACK").catch(() => {});
    }
    throw err;
  } finally {
    client.release();
  }

  await query(
    `INSERT INTO audit_events (actor_oid, action, entity_type, entity_id, details)
     VALUES ($1, 'team.member_joined', 'app_users', $1, $2::jsonb)`,
    [oid, JSON.stringify({ email, department, role, method: "email_otp" })],
  ).catch(() => {});

  return { oid, email, displayName, department, role };
}

export async function createPasswordResetOtp(rawEmail: string) {
  const email = normalizeEmail(rawEmail);
  const res = await query<{ entra_oid: string; display_name: string; active: boolean }>(
    "SELECT entra_oid, display_name, active FROM app_users WHERE lower(email) = $1 LIMIT 1",
    [email],
  );
  const user = res.rows[0];
  if (!user || !user.active) {
    // Silent generic return to prevent user enumeration
    return { delivered: true, mode: "noop" as const };
  }

  await assertOtpRateLimit(email, "password_reset");
  const code = generateSixDigitOtp();
  const codeHash = hashOtpCode(email, "password_reset", code);

  await query(
    `UPDATE auth_otp_tokens
        SET consumed_at = now()
      WHERE lower(email) = $1 AND purpose = 'password_reset' AND consumed_at IS NULL`,
    [email],
  );
  await query(
    `INSERT INTO auth_otp_tokens (email, purpose, code_hash, expires_at)
     VALUES ($1, 'password_reset', $2, now() + interval '10 minutes')`,
    [email, codeHash],
  );

  return dispatchOtpEmail({ to: email, name: user.display_name, code, purpose: "password_reset" });
}

export async function resetPasswordWithOtp(input: { email: string; code: string; newPassword: string }) {
  const email = normalizeEmail(input.email);
  const client = await getPool().connect();
  let committed = false;

  try {
    await client.query("BEGIN");
    const res = await client.query<{ id: string; code_hash: string; attempts: number }>(
      `SELECT id, code_hash, attempts
         FROM auth_otp_tokens
        WHERE lower(email) = $1
          AND purpose = 'password_reset'
          AND consumed_at IS NULL
          AND expires_at > now()
        ORDER BY created_at DESC
        LIMIT 1
        FOR UPDATE`,
      [email],
    );
    const token = res.rows[0];
    if (!token) {
      await client.query("ROLLBACK");
      throw new Error("Reset code expired or not found. Request a new code.");
    }
    if (token.attempts >= 5) {
      await client.query("ROLLBACK");
      throw new Error("Too many invalid attempts. Request a new reset code.");
    }

    const candidateHash = hashOtpCode(email, "password_reset", input.code);
    if (!timingSafeHexEquals(candidateHash, token.code_hash)) {
      await client.query("UPDATE auth_otp_tokens SET attempts = attempts + 1 WHERE id = $1", [token.id]);
      await client.query("COMMIT");
      throw new Error("Incorrect reset code.");
    }

    const consumed = await client.query(
      "UPDATE auth_otp_tokens SET consumed_at = now() WHERE id = $1 AND consumed_at IS NULL RETURNING id",
      [token.id],
    );
    if (!consumed.rowCount) {
      await client.query("ROLLBACK");
      throw new Error("Reset code has already been used. Request a new code.");
    }

    const passwordHash = hashPassword(input.newPassword);
    const updated = await client.query<{ entra_oid: string }>(
      `UPDATE app_users
          SET password_hash = $2,
              email_verified_at = COALESCE(email_verified_at, now()),
              session_version = session_version + 1,
              updated_at = now()
        WHERE lower(email) = $1 AND active = true
        RETURNING entra_oid`,
      [email, passwordHash],
    );
    if (!updated.rowCount) {
      await client.query("ROLLBACK");
      throw new Error("Account is inactive or unavailable.");
    }
    await client.query("COMMIT");
    committed = true;
    return { ok: true };
  } catch (err) {
    if (!committed) {
      await client.query("ROLLBACK").catch(() => {});
    }
    throw err;
  } finally {
    client.release();
  }
}
