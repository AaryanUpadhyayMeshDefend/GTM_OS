import assert from "node:assert/strict";
import { test } from "node:test";
import type { QueryResult, QueryResultRow } from "pg";
import {
  buildContactCorsHeaders,
  DEFAULT_CONTACT_FROM_EMAIL,
  DEFAULT_CONTACT_TO_EMAIL,
  processContactSubmit,
  resolveContactRecipient,
  resolveContactSender,
  type InquiryMailerFn,
} from "./contact.js";
import type { QueryFn } from "./newsletter.js";

function makeResult<T extends QueryResultRow>(rows: T[]): QueryResult<T> {
  return { rows, rowCount: rows.length, command: "SELECT", oid: 0, fields: [] };
}

test("buildContactCorsHeaders allows MeshDefend origins cleanly", () => {
  const ok = buildContactCorsHeaders(
    "https://www.meshdefend.ai",
    "https://www.meshdefend.ai,http://127.0.0.1:3011",
  );
  assert.equal(ok["Access-Control-Allow-Origin"], "https://www.meshdefend.ai");

  const blocked = buildContactCorsHeaders("https://evil.example", "https://meshdefend.ai");
  assert.equal(blocked["Access-Control-Allow-Origin"], undefined);

  for (const localOrig of [
    "http://localhost:3000",
    "http://localhost:3001",
    "http://localhost:5173",
    "http://127.0.0.1:4321",
    "http://[::1]:3005",
  ]) {
    const localCors = buildContactCorsHeaders(localOrig, "https://meshdefend.ai");
    assert.equal(localCors["Access-Control-Allow-Origin"], localOrig);
  }

  assert.equal(resolveContactRecipient(undefined), "tejas.pandit@meshdefend.ai");
  assert.equal(resolveContactSender(undefined), DEFAULT_CONTACT_FROM_EMAIL);
  assert.equal(
    resolveContactSender('"MeshDefend <contact@meshdefend.ai>"'),
    "MeshDefend <contact@meshdefend.ai>",
  );
  // Guarantee no email is ever sent FROM tejas.pandit@meshdefend.ai / tesh.pandit@meshdefend.ai
  assert.equal(
    resolveContactSender('"MeshDefend <tejas.pandit@meshdefend.ai>"'),
    DEFAULT_CONTACT_FROM_EMAIL,
  );
  assert.equal(resolveContactSender("tesh.pandit@meshdefend.ai"), DEFAULT_CONTACT_FROM_EMAIL);
  assert.ok(!resolveContactSender(undefined).toLowerCase().includes("tejas.pandit@"));
  assert.ok(!resolveContactSender(undefined).toLowerCase().includes("tesh.pandit@"));
  assert.ok(!resolveContactSender(undefined).includes("noreply"));
  assert.ok(!resolveContactSender(undefined).includes("hello@"));
});

test("processContactSubmit sends email to tejas.pandit@meshdefend.ai with reply-to and stores DB row", async () => {
  const sentEmails: Array<{ to: string; replyTo: string; subject: string }> = [];
  let ddlExecuted = false;
  let newsletterOptedIn = false;

  const mailer: InquiryMailerFn = async (input) => {
    sentEmails.push({ to: input.to, replyTo: input.replyTo, subject: input.subject });
    return { delivered: true, mode: "resend" };
  };

  const runQuery: QueryFn = async (sql) => {
    if (sql.includes("CREATE TABLE IF NOT EXISTS contact_inquiries")) {
      ddlExecuted = true;
      return makeResult([]) as never;
    }
    if (sql.includes("INSERT INTO contact_inquiries")) {
      if (!ddlExecuted) {
        const err = new Error('relation "contact_inquiries" does not exist') as Error & { code: string };
        err.code = "42P01";
        throw err;
      }
      return makeResult([{ id: "inq-1" }]) as never;
    }
    if (sql.includes("INSERT INTO newsletter_subscribers")) {
      newsletterOptedIn = true;
      return makeResult([{ inserted: true }]) as never;
    }
    return makeResult([]) as never;
  };

  const res = await processContactSubmit(
    {
      firstName: "Jane",
      lastName: "Doe",
      email: "JANE@ACME.COM",
      companyName: "Acme Corp",
      jobTitle: "VP Infrastructure",
      topic: "Demo or Technical Walkthrough",
      message: "Need RVA assessment.",
      marketingOptIn: true,
      sourcePage: "/company/contact",
      website: "",
    },
    { referer: "https://www.meshdefend.ai/company/contact", userAgent: "test" },
    runQuery,
    { mailer },
  );

  assert.equal(res.status, 201);
  assert.deepEqual(res.body, {
    ok: true,
    id: "inq-1",
    stored: true,
    emailed: true,
    mode: "resend",
    to: DEFAULT_CONTACT_TO_EMAIL,
  });
  assert.equal(sentEmails.length, 1);
  assert.equal(sentEmails[0].to, "tejas.pandit@meshdefend.ai");
  assert.equal(sentEmails[0].replyTo, "jane@acme.com");
  assert.equal(ddlExecuted, true);
  assert.equal(newsletterOptedIn, true);
});

test("processContactSubmit reports emailed: false honestly when no mail provider is configured", async () => {
  const mailer: InquiryMailerFn = async () => ({
    delivered: false,
    mode: "db-only",
    error: "No mail provider configured",
  });
  const runQuery: QueryFn = async () => makeResult([{ id: "inq-2" }]) as never;

  const res = await processContactSubmit(
    {
      fullName: "Ravi Kumar",
      workEmail: "ravi@enterprise.io",
      company: "Enterprise Corp",
      topic: "Technical support",
      message: "Support request.",
    },
    {},
    runQuery,
    { mailer },
  );

  assert.equal(res.status, 201);
  assert.equal((res.body as { emailed: boolean }).emailed, false);
  assert.equal((res.body as { stored: boolean }).stored, true);
});

test("processContactSubmit short-circuits honeypot bots and rejects invalid emails", async () => {
  const runQuery: QueryFn = async () => {
    throw new Error("Should not hit DB");
  };

  const botRes = await processContactSubmit(
    { email: "bot@spam.com", website: "https://spam.invalid" },
    {},
    runQuery,
  );
  assert.equal(botRes.status, 200);
  assert.deepEqual(botRes.body, { ok: true, skippedHoneypot: true });

  const badRes = await processContactSubmit(
    { fullName: "Test", email: "not-an-email", company: "Corp" },
    {},
    runQuery,
  );
  assert.equal(badRes.status, 400);
});

test("processContactSubmit strips CRLF header injection characters from subject and rejects CRLF in email", async () => {
  const sentEmails: Array<{ to: string; replyTo: string; subject: string }> = [];
  const mailer: InquiryMailerFn = async (input) => {
    sentEmails.push({ to: input.to, replyTo: input.replyTo, subject: input.subject });
    return { delivered: true, mode: "smtp" };
  };
  const runQuery: QueryFn = async () => makeResult([{ id: "inq-crlf" }]) as never;

  const injectedEmailRes = await processContactSubmit(
    {
      firstName: "Alice",
      email: "alice@example.com\r\nCc: leak@attacker.test",
      companyName: "Safe Corp",
      topic: "Demo",
    },
    {},
    runQuery,
    { mailer },
  );
  assert.equal(injectedEmailRes.status, 400);

  const res = await processContactSubmit(
    {
      firstName: "Alice\r\nBcc: evil@attacker.test",
      lastName: "Smith",
      email: "alice@example.com",
      companyName: "Safe\r\nCorp",
      topic: "Demo\r\nContent-Type: text/html",
      message: "Checking resilience workflow.",
    },
    {},
    runQuery,
    { mailer },
  );

  assert.equal(res.status, 201);
  assert.equal(sentEmails.length, 1);
  assert.doesNotMatch(sentEmails[0].subject, /[\r\n]/);
  assert.doesNotMatch(sentEmails[0].replyTo, /[\r\n]/);
});
