import nodemailer from "nodemailer";
import { z } from "zod";
import {
  buildNewsletterCorsHeaders,
  normalizeSourcePage,
  processNewsletterSubscribe,
  type QueryFn,
  type ServiceResponse,
} from "./newsletter";

export const DEFAULT_CONTACT_TO_EMAIL = "tejas.pandit@meshdefend.ai";
export const DEFAULT_CONTACT_FROM_EMAIL = "MeshDefend <contact@meshdefend.ai>";

const DISALLOWED_CONTACT_FROM_ADDRESSES = new Set([
  "tejas.pandit@meshdefend.ai",
  "tesh.pandit@meshdefend.ai",
]);

function extractBareEmailAddress(address: string): string {
  const match = address.match(/<([^>]+)>/);
  return (match ? match[1] : address).trim().toLowerCase();
}

export const contactInquirySchema = z.object({
  fullName: z
    .string()
    .trim()
    .min(1, "Please enter your full name.")
    .max(120, "Name must be 120 characters or fewer."),
  email: z
    .string()
    .trim()
    .min(3, "Please enter a valid work email address.")
    .max(254, "Email address must be 254 characters or fewer.")
    .email("Please enter a valid work email address.")
    .transform((v) => v.toLowerCase()),
  company: z
    .string()
    .trim()
    .min(1, "Please enter your company name.")
    .max(140, "Company name must be 140 characters or fewer."),
  jobTitle: z.string().trim().max(120, "Job title must be 120 characters or fewer.").default(""),
  topic: z.string().trim().min(1).max(160).default("General Inquiry"),
  message: z.string().trim().max(2500, "Message must be 2500 characters or fewer.").default(""),
  marketingOptIn: z.boolean().default(false),
  sourcePage: z.string().trim().max(200).optional(),
  website: z.string().max(200).optional(),
});

export type ContactDeliveryMode = "resend" | "smtp" | "webhook" | "db-only";

export type NormalizedContactInquiry = z.infer<typeof contactInquirySchema> & {
  sourcePage: string;
};

export interface EmailDispatchResult {
  delivered: boolean;
  mode: ContactDeliveryMode;
  error?: string;
}

export type InquiryMailerFn = (input: {
  to: string;
  replyTo: string;
  subject: string;
  text: string;
  html: string;
}) => Promise<EmailDispatchResult>;

const CREATE_CONTACT_INQUIRIES_DDL = `
CREATE TABLE IF NOT EXISTS contact_inquiries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name TEXT NOT NULL,
  email TEXT NOT NULL,
  company TEXT NOT NULL DEFAULT '',
  job_title TEXT NOT NULL DEFAULT '',
  topic TEXT NOT NULL DEFAULT 'General Inquiry',
  message TEXT NOT NULL DEFAULT '',
  marketing_opt_in BOOLEAN NOT NULL DEFAULT false,
  source_page TEXT NOT NULL DEFAULT '/company/contact',
  referrer TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  email_delivered BOOLEAN NOT NULL DEFAULT false,
  delivery_mode TEXT NOT NULL DEFAULT 'db-only'
    CHECK (delivery_mode IN ('resend', 'smtp', 'webhook', 'db-only')),
  delivery_error TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'new'
    CHECK (status IN ('new', 'replied', 'archived')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_contact_inquiries_created_at
  ON contact_inquiries(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_contact_inquiries_status
  ON contact_inquiries(status, created_at DESC);
`;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function isUndefinedTableError(err: unknown): boolean {
  return Boolean(
    err &&
      typeof err === "object" &&
      "code" in err &&
      (err as { code?: string }).code === "42P01",
  );
}

async function withContactSchema<T>(fn: () => Promise<T>, runQuery: QueryFn): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (!isUndefinedTableError(err)) throw err;
    await runQuery(CREATE_CONTACT_INQUIRIES_DDL);
    return fn();
  }
}

export function buildContactCorsHeaders(
  origin: string | null | undefined,
  rawEnv: string | null | undefined =
    process.env.CONTACT_ALLOWED_ORIGINS ?? process.env.NEWSLETTER_ALLOWED_ORIGINS,
): Record<string, string> {
  return buildNewsletterCorsHeaders(origin, rawEnv);
}

export function resolveContactRecipient(
  rawTo: string | undefined = process.env.CONTACT_TO_EMAIL,
): string {
  const candidate = (rawTo ?? "").trim();
  if (candidate && z.string().email().safeParse(candidate).success) {
    return candidate;
  }
  return DEFAULT_CONTACT_TO_EMAIL;
}

export function resolveContactSender(
  rawFrom: string | undefined = process.env.CONTACT_FROM_EMAIL,
): string {
  const candidate = (rawFrom ?? "").trim().replace(/^["']|["']$/g, "");
  if (!candidate) return DEFAULT_CONTACT_FROM_EMAIL;
  const bare = extractBareEmailAddress(candidate);
  if (DISALLOWED_CONTACT_FROM_ADDRESSES.has(bare)) {
    return DEFAULT_CONTACT_FROM_EMAIL;
  }
  return candidate;
}

export async function defaultInquiryMailer(input: {
  to: string;
  replyTo: string;
  subject: string;
  text: string;
  html: string;
}): Promise<EmailDispatchResult> {
  const resendKey = process.env.RESEND_API_KEY?.trim();
  const fromAddress = resolveContactSender();

  if (resendKey) {
    try {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: fromAddress,
          to: [input.to],
          reply_to: input.replyTo,
          subject: input.subject,
          text: input.text,
          html: input.html,
        }),
      });
      if (res.ok) {
        return { delivered: true, mode: "resend" };
      }
      const msg = await res.text().catch(() => "");
      return {
        delivered: false,
        mode: "db-only",
        error: `Resend HTTP ${res.status}: ${msg.slice(0, 180)}`,
      };
    } catch (err) {
      return {
        delivered: false,
        mode: "db-only",
        error: err instanceof Error ? err.message : "Resend request failed.",
      };
    }
  }

  const smtpHost = process.env.SMTP_HOST?.trim();
  const smtpUser = process.env.SMTP_USER?.trim();
  const smtpPass = process.env.SMTP_PASS?.trim();
  if (smtpHost && smtpUser && smtpPass) {
    try {
      const smtpPort = Number(process.env.SMTP_PORT || 587);
      const secure = process.env.SMTP_SECURE === "true" || smtpPort === 465;
      const transporter = nodemailer.createTransport({
        host: smtpHost,
        port: Number.isFinite(smtpPort) ? smtpPort : 587,
        secure,
        auth: { user: smtpUser, pass: smtpPass },
      });
      await transporter.sendMail({
        from: fromAddress,
        to: input.to,
        replyTo: input.replyTo,
        subject: input.subject,
        text: input.text,
        html: input.html,
      });
      return { delivered: true, mode: "smtp" };
    } catch (err) {
      return {
        delivered: false,
        mode: "db-only",
        error: err instanceof Error ? err.message : "SMTP delivery failed.",
      };
    }
  }

  const webhookUrl = process.env.MAIL_WEBHOOK_URL?.trim();
  if (webhookUrl) {
    try {
      const res = await fetch(webhookUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(process.env.MAIL_WEBHOOK_SECRET
            ? { Authorization: `Bearer ${process.env.MAIL_WEBHOOK_SECRET}` }
            : {}),
        },
        body: JSON.stringify({
          to: input.to,
          replyTo: input.replyTo,
          subject: input.subject,
          text: input.text,
          html: input.html,
          purpose: "website_contact_inquiry",
        }),
      });
      if (res.ok) {
        return { delivered: true, mode: "webhook" };
      }
      return {
        delivered: false,
        mode: "db-only",
        error: `Mail webhook HTTP ${res.status}`,
      };
    } catch (err) {
      return {
        delivered: false,
        mode: "db-only",
        error: err instanceof Error ? err.message : "Mail webhook request failed.",
      };
    }
  }

  return {
    delivered: false,
    mode: "db-only",
    error: "No RESEND_API_KEY, SMTP_HOST, or MAIL_WEBHOOK_URL configured.",
  };
}

function stripEmailHeaderBreaks(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

function buildInquiryEmailContent(inquiry: NormalizedContactInquiry) {
  const safeTopic = stripEmailHeaderBreaks(inquiry.topic);
  const safeCompany = stripEmailHeaderBreaks(inquiry.company);
  const safeName = stripEmailHeaderBreaks(inquiry.fullName);
  const subject = `[MeshDefend ${safeTopic}] ${safeCompany} — ${safeName}`;
  const textLines = [
    `New MeshDefend website inquiry`,
    "",
    `Name: ${inquiry.fullName}`,
    `Work Email: ${inquiry.email}`,
    `Company: ${inquiry.company}`,
    ...(inquiry.jobTitle ? [`Job Title: ${inquiry.jobTitle}`] : []),
    `Topic: ${inquiry.topic}`,
    `Source Page: ${inquiry.sourcePage}`,
    `Newsletter Opt-In: ${inquiry.marketingOptIn ? "Yes" : "No"}`,
    "",
    "Message:",
    inquiry.message || "(No message body provided)",
  ];

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; background: #ffffff; border: 1px solid #e5e7eb; border-radius: 12px; color: #18181b;">
      <div style="font-size: 12px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.08em; color: #f2562d; margin-bottom: 6px;">MeshDefend Website Inquiry</div>
      <h2 style="margin: 0 0 18px; font-size: 20px; color: #111827;">${escapeHtml(inquiry.topic)}</h2>
      <table style="width: 100%; border-collapse: collapse; font-size: 14px; margin-bottom: 18px;">
        <tr><td style="padding: 6px 0; color: #6b7280; width: 130px;">Name</td><td style="padding: 6px 0; font-weight: 500;">${escapeHtml(inquiry.fullName)}</td></tr>
        <tr><td style="padding: 6px 0; color: #6b7280;">Work Email</td><td style="padding: 6px 0;"><a href="mailto:${escapeHtml(inquiry.email)}" style="color: #d93a1a;">${escapeHtml(inquiry.email)}</a></td></tr>
        <tr><td style="padding: 6px 0; color: #6b7280;">Company</td><td style="padding: 6px 0;">${escapeHtml(inquiry.company)}</td></tr>
        ${inquiry.jobTitle ? `<tr><td style="padding: 6px 0; color: #6b7280;">Job Title</td><td style="padding: 6px 0;">${escapeHtml(inquiry.jobTitle)}</td></tr>` : ""}
        <tr><td style="padding: 6px 0; color: #6b7280;">Source Page</td><td style="padding: 6px 0;">${escapeHtml(inquiry.sourcePage)}</td></tr>
      </table>
      <div style="padding: 14px 16px; background: #f9fafb; border-left: 3px solid #f2562d; border-radius: 6px; font-size: 14px; line-height: 1.6; white-space: pre-wrap;">${escapeHtml(inquiry.message || "(No message body provided)")}</div>
    </div>
  `.trim();

  return { subject, text: textLines.join("\n"), html };
}

export async function processContactSubmit(
  rawBody: Record<string, unknown> | null,
  meta: { referer?: string | null; userAgent?: string | null },
  runQuery: QueryFn,
  deps?: { mailer?: InquiryMailerFn; slackWebhookUrl?: string },
): Promise<ServiceResponse> {
  if (!rawBody) {
    return { status: 400, body: { error: "Invalid contact inquiry payload." } };
  }

  // Silent honeypot sink: bots filling hidden "website" field get 200 without DB or mail dispatch.
  if (typeof rawBody.website === "string" && rawBody.website.trim().length > 0) {
    return { status: 200, body: { ok: true, skippedHoneypot: true } };
  }

  const firstName = typeof rawBody.firstName === "string" ? rawBody.firstName.trim() : "";
  const lastName = typeof rawBody.lastName === "string" ? rawBody.lastName.trim() : "";
  const derivedName =
    typeof rawBody.fullName === "string" && rawBody.fullName.trim()
      ? rawBody.fullName.trim()
      : [firstName, lastName].filter(Boolean).join(" ").trim();

  const rawEmail =
    typeof rawBody.email === "string"
      ? rawBody.email
      : typeof rawBody.workEmail === "string"
        ? rawBody.workEmail
        : "";

  const candidate = {
    fullName: derivedName,
    email: rawEmail,
    company:
      typeof rawBody.company === "string"
        ? rawBody.company
        : typeof rawBody.companyName === "string"
          ? rawBody.companyName
          : "",
    jobTitle: typeof rawBody.jobTitle === "string" ? rawBody.jobTitle : "",
    topic: typeof rawBody.topic === "string" && rawBody.topic.trim() ? rawBody.topic : "General Inquiry",
    message: typeof rawBody.message === "string" ? rawBody.message : "",
    marketingOptIn: Boolean(rawBody.marketingOptIn),
    sourcePage:
      typeof rawBody.sourcePage === "string"
        ? rawBody.sourcePage
        : typeof rawBody.source_page === "string"
          ? rawBody.source_page
          : "/company/contact",
    website: typeof rawBody.website === "string" ? rawBody.website : undefined,
  };

  const parsed = contactInquirySchema.safeParse(candidate);
  if (!parsed.success) {
    return {
      status: 400,
      body: { error: parsed.error.issues[0]?.message ?? "Please complete all required fields." },
    };
  }

  const referer = (meta.referer ?? "").trim().slice(0, 500);
  const userAgent = (meta.userAgent ?? "").trim().slice(0, 500);
  const sourcePage = normalizeSourcePage(parsed.data.sourcePage ?? "/company/contact", referer);
  const normalized: NormalizedContactInquiry = {
    ...parsed.data,
    sourcePage,
  };

  const toEmail = resolveContactRecipient();
  const { subject, text, html } = buildInquiryEmailContent(normalized);
  const sendMail = deps?.mailer ?? defaultInquiryMailer;
  const mailResult = await sendMail({
    to: toEmail,
    replyTo: stripEmailHeaderBreaks(normalized.email),
    subject,
    text,
    html,
  }).catch((err): EmailDispatchResult => ({
    delivered: false,
    mode: "db-only",
    error: err instanceof Error ? err.message : "Email dispatch threw an unexpected error.",
  }));

  let storedId: string | null = null;
  let stored = false;
  try {
    const insertRes = await withContactSchema(
      () =>
        runQuery<{ id: string }>(
          `INSERT INTO contact_inquiries (
             full_name, email, company, job_title, topic, message, marketing_opt_in,
             source_page, referrer, user_agent, email_delivered, delivery_mode, delivery_error
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
           RETURNING id::text`,
          [
            normalized.fullName,
            normalized.email,
            normalized.company,
            normalized.jobTitle,
            normalized.topic,
            normalized.message,
            normalized.marketingOptIn,
            normalized.sourcePage,
            referer,
            userAgent,
            mailResult.delivered,
            mailResult.mode,
            (mailResult.error ?? "").slice(0, 500),
          ],
        ),
      runQuery,
    );
    storedId = insertRes.rows[0]?.id ?? null;
    stored = true;
  } catch (err) {
    console.error("[contact/submit] Database insert failed:", err instanceof Error ? err.message : err);
  }

  if (normalized.marketingOptIn) {
    await processNewsletterSubscribe(
      { email: normalized.email, sourcePage: normalized.sourcePage },
      meta,
      runQuery,
    ).catch(() => undefined);
  }

  const slackUrl = (deps?.slackWebhookUrl ?? process.env.SLACK_TEAM_WEBHOOK_URL ?? "").trim();
  if (slackUrl) {
    await fetch(slackUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: `New Website Inquiry (${normalized.topic}) from ${normalized.fullName} <${normalized.email}> (${normalized.company}) -> ${toEmail} [${mailResult.delivered ? `emailed via ${mailResult.mode}` : "stored in DB"}]`,
      }),
    }).catch(() => undefined);
  }

  if (!stored && !mailResult.delivered) {
    return {
      status: 503,
      body: {
        error: `Unable to submit inquiry right now. Please email ${toEmail} directly.`,
        to: toEmail,
      },
    };
  }

  return {
    status: 201,
    body: {
      ok: true,
      id: storedId,
      stored,
      emailed: mailResult.delivered,
      mode: mailResult.mode,
      to: toEmail,
    },
  };
}
