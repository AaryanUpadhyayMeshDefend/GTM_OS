import assert from "node:assert/strict";
import { test } from "node:test";
import type { QueryResult, QueryResultRow } from "pg";
import {
  buildNewsletterCorsHeaders,
  escapeCsvCell,
  formatSubscribersCsv,
  listNewsletterSubscribers,
  normalizeSourcePage,
  processNewsletterSubscribe,
  removeNewsletterSubscriber,
  updateNewsletterSubscriberStatus,
  type NewsletterSubscriberRow,
  type QueryFn,
} from "./newsletter.js";
import type { CurrentUser } from "./types.js";

function makeResult<T extends QueryResultRow>(rows: T[], rowCount = rows.length): QueryResult<T> {
  return {
    rows,
    rowCount,
    command: "SELECT",
    oid: 0,
    fields: [],
  };
}

const adminUser: CurrentUser = {
  oid: "oid-admin",
  name: "Aaryan Admin",
  email: "aaryan@meshdefend.ai",
  roles: ["admin"],
};

const memberUser: CurrentUser = {
  oid: "oid-member",
  name: "Team Member",
  email: "member@meshdefend.ai",
  roles: ["member"],
};

const viewerUser: CurrentUser = {
  oid: "oid-viewer",
  name: "Read Only",
  email: "viewer@meshdefend.ai",
  roles: ["viewer"],
};

const previewUser: CurrentUser = {
  oid: "local-preview",
  name: "Local Preview",
  email: "",
  roles: ["admin", "approver"],
  preview: true,
};

test("buildNewsletterCorsHeaders allows configured origins, wildcard, and omits unknown origin", () => {
  const prod = buildNewsletterCorsHeaders("https://meshdefend.ai");
  assert.equal(prod["Access-Control-Allow-Origin"], "https://meshdefend.ai");
  assert.equal(prod["Access-Control-Allow-Methods"], "POST, OPTIONS");
  assert.equal(prod["Access-Control-Allow-Headers"], "Content-Type");
  assert.equal(prod.Vary, "Origin");

  const custom = buildNewsletterCorsHeaders("https://landing.meshdefend.ai", "https://landing.meshdefend.ai,https://a.test");
  assert.equal(custom["Access-Control-Allow-Origin"], "https://landing.meshdefend.ai");

  const wildcard = buildNewsletterCorsHeaders("https://anywhere.example", "*");
  assert.equal(wildcard["Access-Control-Allow-Origin"], "*");

  const blocked = buildNewsletterCorsHeaders("https://evil.example", "https://meshdefend.ai");
  assert.equal(blocked["Access-Control-Allow-Origin"], undefined);

  for (const localOrig of [
    "http://localhost:3000",
    "http://localhost:3001",
    "http://localhost:5173",
    "http://127.0.0.1:4321",
    "http://[::1]:3005",
  ]) {
    const localCors = buildNewsletterCorsHeaders(localOrig, "https://meshdefend.ai");
    assert.equal(localCors["Access-Control-Allow-Origin"], localOrig);
  }
});

test("processNewsletterSubscribe handles honeypot, validation, new insert (201), and re-subscribe (200)", async () => {
  let dbCalls = 0;
  const honeypotQuery: QueryFn = async () => {
    dbCalls += 1;
    return makeResult([]);
  };

  const botOut = await processNewsletterSubscribe(
    { email: "bot@spam.test", website: "https://spam.example" },
    {},
    honeypotQuery,
  );
  assert.equal(botOut.status, 200);
  assert.deepEqual(botOut.body, { ok: true });
  assert.equal(dbCalls, 0);

  const badEmail = await processNewsletterSubscribe({ email: "not-an-email" }, {}, honeypotQuery);
  assert.equal(badEmail.status, 400);

  const recorded: Array<{ sql: string; values: readonly unknown[] | undefined }> = [];
  let undefinedTableThrown = false;
  const mockQuery: QueryFn = async (sql, values) => {
    recorded.push({ sql, values });
    if (!undefinedTableThrown && sql.includes("INSERT INTO newsletter_subscribers")) {
      undefinedTableThrown = true;
      const err = new Error('relation "newsletter_subscribers" does not exist') as Error & { code: string };
      err.code = "42P01";
      throw err;
    }
    if (sql.includes("INSERT INTO newsletter_subscribers")) {
      return makeResult([{ inserted: true }] as unknown as never[]);
    }
    return makeResult([]);
  };

  const created = await processNewsletterSubscribe(
    { email: "  Alice.Doe@Example.COM ", sourcePage: "https://meshdefend.ai/wtr?utm=hero" },
    { referer: "https://meshdefend.ai/wtr", userAgent: "Mozilla/5.0" },
    mockQuery,
  );
  assert.equal(created.status, 201);
  assert.deepEqual(created.body, { ok: true, subscribed: true });
  assert.ok(recorded.some((r) => r.sql.includes("CREATE TABLE IF NOT EXISTS newsletter_subscribers")));
  const insertCall = recorded.find((r) => r.sql.includes("INSERT INTO newsletter_subscribers") && r.values?.[0] === "alice.doe@example.com");
  assert.equal(insertCall?.values?.[1], "/wtr?utm=hero");

  const conflictQuery: QueryFn = async () => makeResult([{ inserted: false }] as unknown as never[]);
  const updated = await processNewsletterSubscribe({ email: "alice.doe@example.com" }, {}, conflictQuery);
  assert.equal(updated.status, 200);
  assert.deepEqual(updated.body, { ok: true, subscribed: true });
});

test("list, update, and delete enforce auth and RBAC rules cleanly", async () => {
  const sampleRow: NewsletterSubscriberRow = {
    id: "11111111-1111-4111-8111-111111111111",
    email: "ciso@acme.com",
    source_page: "/newsletter",
    referrer: "",
    user_agent: "",
    status: "active",
    submission_count: 2,
    subscribed_at: "2026-11-28T10:00:00.000Z",
    last_subscribed_at: "2026-11-30T10:00:00.000Z",
    updated_at: "2026-11-30T10:00:00.000Z",
  };
  const queries: Array<{ sql: string; values: readonly unknown[] | undefined }> = [];
  const mockQuery: QueryFn = async (sql, values) => {
    queries.push({ sql, values });
    if (sql.includes("count(*)::int AS total")) {
      return makeResult([{ total: 10, active: 8, unsubscribed: 2, last_7_days: 4 }] as unknown as never[]);
    }
    if (sql.includes("FROM newsletter_subscribers")) {
      return makeResult([sampleRow] as unknown as never[]);
    }
    if (sql.includes("UPDATE newsletter_subscribers")) {
      return makeResult([{ ...sampleRow, status: "unsubscribed" }] as unknown as never[]);
    }
    if (sql.includes("DELETE FROM newsletter_subscribers")) {
      return makeResult([{ id: sampleRow.id, email: sampleRow.email }] as unknown as never[]);
    }
    return makeResult([]);
  };

  assert.equal((await listNewsletterSubscribers(null, {}, mockQuery)).status, 401);
  const viewerList = await listNewsletterSubscribers(viewerUser, { search: "acme", status: "active" }, mockQuery);
  assert.equal(viewerList.status, 200);
  assert.equal((viewerList.body as { permissions: { canEdit: boolean } }).permissions.canEdit, false);

  assert.equal(
    (await updateNewsletterSubscriberStatus(previewUser, { id: sampleRow.id, status: "unsubscribed" }, mockQuery)).status,
    403,
  );
  assert.equal(
    (await updateNewsletterSubscriberStatus(viewerUser, { id: sampleRow.id, status: "unsubscribed" }, mockQuery)).status,
    403,
  );
  const memberPatch = await updateNewsletterSubscriberStatus(
    memberUser,
    { id: sampleRow.id, status: "unsubscribed" },
    mockQuery,
  );
  assert.equal(memberPatch.status, 200);
  assert.ok(queries.some((q) => q.sql.includes("INSERT INTO audit_events")));

  assert.equal((await removeNewsletterSubscriber(memberUser, sampleRow.id, mockQuery)).status, 403);
  assert.equal((await removeNewsletterSubscriber(adminUser, "bad-uuid", mockQuery)).status, 400);
  assert.equal((await removeNewsletterSubscriber(adminUser, sampleRow.id, mockQuery)).status, 200);
});

test("escapeCsvCell and formatSubscribersCsv sanitize spreadsheet formulas and include BOM", () => {
  assert.equal(escapeCsvCell("=CMD|'/C calc'!A0"), `"${"'=CMD|'/C calc'!A0"}"`);
  assert.equal(escapeCsvCell("+1234"), `"'+1234"`);
  assert.equal(escapeCsvCell("@SUM(A1:A2)"), `"'@SUM(A1:A2)"`);
  assert.equal(normalizeSourcePage("/wtr", null), "/wtr");

  const csv = formatSubscribersCsv([
    {
      id: "id-1",
      email: "user@example.com",
      source_page: "/wtr",
      referrer: "https://meshdefend.ai/wtr",
      user_agent: "",
      status: "active",
      submission_count: 1,
      subscribed_at: "2026-11-30T10:00:00.000Z",
      last_subscribed_at: "2026-11-30T10:00:00.000Z",
      updated_at: "2026-11-30T10:00:00.000Z",
    },
  ]);
  assert.ok(csv.startsWith("\uFEFFEmail,Status,Source Page"));
  assert.ok(csv.includes("user@example.com,active,/wtr,1"));
});
