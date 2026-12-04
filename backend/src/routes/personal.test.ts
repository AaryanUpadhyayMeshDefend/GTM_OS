import assert from "node:assert/strict";
import { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import test from "node:test";
import type { Pool } from "pg";
import type { ActorContext } from "../lib/team-rbac.js";
import { classifyFollowUpBucket, handlePersonalRoutes } from "./personal.js";

function makeReq(method: string, path: string, body?: unknown) {
  const raw = body !== undefined ? Buffer.from(JSON.stringify(body), "utf8") : Buffer.alloc(0);
  const stream = Readable.from(raw.length ? [raw] : []);
  const req = Object.assign(stream, {
    method,
    url: path,
    headers: {
      host: "127.0.0.1:4100",
      ...(raw.length ? { "content-type": "application/json" } : {}),
    },
  }) as unknown as IncomingMessage;
  return { req, url: new URL(`http://127.0.0.1:4100${path}`) };
}

function makeRes() {
  let status = 200;
  let body = "";
  const res = {
    writeHead(code: number) {
      status = code;
      return res;
    },
    setHeader() {
      return res;
    },
    end(chunk?: string | Buffer) {
      if (chunk) body += chunk.toString();
      return res;
    },
  } as unknown as ServerResponse;
  return {
    res,
    get status() {
      return status;
    },
    json() {
      return body ? JSON.parse(body) : null;
    },
  };
}

const memberActor: ActorContext = {
  oid: "email:member-1",
  name: "Aaryan Member",
  email: "aaryan@meshdefend.ai",
  department: "GTM",
  roles: ["member"],
};

test("classifyFollowUpBucket handles local timezone day boundaries accurately", () => {
  const nowMs = Date.parse("2026-12-04T17:35:00.000Z");
  const istOffset = -330;

  assert.equal(classifyFollowUpBucket("2026-12-03T18:29:59.000Z", istOffset, nowMs), "overdue");
  assert.equal(classifyFollowUpBucket("2026-12-03T18:30:00.000Z", istOffset, nowMs), "today");
  assert.equal(classifyFollowUpBucket("2026-12-04T18:29:59.000Z", istOffset, nowMs), "today");
  assert.equal(classifyFollowUpBucket("2026-12-04T18:30:00.000Z", istOffset, nowMs), "upcoming");
});

test("GET /api/personal/follow-ups aggregates claimed accounts & manual follow-ups with claim types", async () => {
  const yesterday = new Date(Date.now() - 2 * 86_400_000).toISOString();
  const todayIso = new Date().toISOString();
  const future = new Date(Date.now() + 3 * 86_400_000).toISOString();

  const pool = {
    async query(sql: string, params?: unknown[]) {
      assert.equal(params?.[0], memberActor.oid);
      if (sql.includes("FROM account_outreach_locks")) {
        return {
          rows: [
            {
              id: "22222222-2222-2222-2222-222222222222",
              company_display: "Gamma Health",
              claim_status: "contacted",
              cooldown_until: yesterday,
              source_entity_type: "rfp_opportunity",
              source_entity_id: "rfp-9",
              note: "Awaiting CISO reply",
              created_at: yesterday,
            },
            {
              id: "77777777-7777-7777-7777-777777777777",
              company_display: "Rohit Executive",
              claim_status: "claimed",
              cooldown_until: future,
              source_entity_type: "people_post",
              source_entity_id: "person-post-1",
              note: "Follow up on AI post",
              created_at: todayIso,
            },
          ],
        };
      }
      if (sql.includes("FROM personal_follow_ups")) {
        return {
          rows: [
            {
              id: "33333333-3333-3333-3333-333333333333",
              title: "Ping partner lead",
              company: "Delta MSSP",
              note: "",
              due_at: todayIso,
              created_at: todayIso,
            },
          ],
        };
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    },
  } as unknown as Pool;

  const { req, url } = makeReq("GET", "/api/personal/follow-ups");
  const mockRes = makeRes();
  const handled = await handlePersonalRoutes({
    request: req,
    response: mockRes.res,
    url,
    actor: memberActor,
    pool,
  });

  assert.equal(handled, true);
  assert.equal(mockRes.status, 200);
  const payload = mockRes.json();
  assert.equal(payload.items.length, 3);
  assert.deepEqual(payload.counts, { all: 3, overdue: 1, today: 1, upcoming: 1 });
  assert.deepEqual(payload.sourceCounts, { all: 3, claims: 2, manual: 1 });
  const rfpClaim = payload.items.find((i: { id: string }) => i.id === "22222222-2222-2222-2222-222222222222");
  assert.equal(rfpClaim.claimStatus, "contacted");
  assert.equal(rfpClaim.claimSourceLabel, "RFP");
  assert.equal(rfpClaim.linkUrl, "/rfp-radar");
  const peopleClaim = payload.items.find((i: { id: string }) => i.id === "77777777-7777-7777-7777-777777777777");
  assert.equal(peopleClaim.claimSourceLabel, "People");
  assert.equal(peopleClaim.linkUrl, "/social-intelligence/people-tracker");
});

test("POST /api/personal/follow-ups creates manual reminder and audits", async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = [];
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString();

  const pool = {
    async query(sql: string, params?: unknown[]) {
      queries.push({ sql, params });
      if (sql.includes("INSERT INTO personal_follow_ups")) {
        return {
          rows: [
            {
              id: "44444444-4444-4444-4444-444444444444",
              title: "Ping HDFC CISO",
              company: "HDFC Bank",
              note: "Share deck",
              due_at: tomorrow,
              created_at: tomorrow,
            },
          ],
        };
      }
      return { rows: [] };
    },
  } as unknown as Pool;

  const { req, url } = makeReq("POST", "/api/personal/follow-ups", {
    title: "Ping HDFC CISO",
    company: "HDFC Bank",
    note: "Share deck",
    dueAt: tomorrow,
  });
  const mockRes = makeRes();
  await handlePersonalRoutes({ request: req, response: mockRes.res, url, actor: memberActor, pool });

  assert.equal(mockRes.status, 201);
  const payload = mockRes.json();
  assert.equal(payload.item.sourceKind, "manual");
  assert.equal(payload.item.company, "HDFC Bank");
  assert.ok(queries.some((q) => q.sql.includes("INSERT INTO audit_events")));
});

test("PATCH /api/personal/follow-ups handles claim stage, manual done/snooze, and DELETE manual", async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = [];
  const lockId = "55555555-5555-5555-5555-555555555555";
  const manualId = "66666666-6666-6666-6666-666666666666";

  const pool = {
    async query(sql: string, params?: unknown[]) {
      queries.push({ sql, params });
      if (sql.includes("UPDATE account_outreach_locks")) {
        return {
          rowCount: 1,
          rows: [{ normalized_company: "acme", company_display: "Acme" }],
        };
      }
      return { rowCount: 1, rows: [] };
    },
  } as unknown as Pool;

  // 1. Claim stage update
  {
    const { req, url } = makeReq("PATCH", `/api/personal/follow-ups/outreach_lock/${lockId}`, {
      action: "update_stage",
      claimStatus: "replied",
    });
    const mockRes = makeRes();
    await handlePersonalRoutes({ request: req, response: mockRes.res, url, actor: memberActor, pool });
    assert.equal(mockRes.status, 200);
    assert.equal(mockRes.json().claimStatus, "replied");
  }

  // 2. Manual snooze & done
  {
    const { req, url } = makeReq("PATCH", `/api/personal/follow-ups/manual/${manualId}`, {
      action: "snooze",
      snoozeDays: 3,
    });
    const mockRes = makeRes();
    await handlePersonalRoutes({ request: req, response: mockRes.res, url, actor: memberActor, pool });
    assert.equal(mockRes.status, 200);
    assert.ok(queries.some((q) => q.sql.includes("UPDATE personal_follow_ups")));
  }

  // 3. Unsupported source rejected with 404
  {
    const { req, url } = makeReq("PATCH", "/api/personal/follow-ups/unknown_kind/123", {
      action: "done",
    });
    const mockRes = makeRes();
    await assert.rejects(
      () => handlePersonalRoutes({ request: req, response: mockRes.res, url, actor: memberActor, pool }),
      { status: 404 },
    );
  }

  // 4. DELETE manual item
  {
    const { req, url } = makeReq("DELETE", `/api/personal/follow-ups/manual/${manualId}`);
    const mockRes = makeRes();
    await handlePersonalRoutes({ request: req, response: mockRes.res, url, actor: memberActor, pool });
    assert.equal(mockRes.status, 200);
    assert.equal(mockRes.json().deleted, true);
  }
});

test("GET /api/personal/todos sorts open tasks by due date, time, & priority and computes counts", async () => {
  const twoHoursAgoIso = new Date(Date.now() - 2 * 3_600_000).toISOString();
  const pool = {
    async query(sql: string, params?: unknown[]) {
      assert.equal(params?.[0], memberActor.oid);
      assert.ok(sql.includes("FROM personal_todos"));
      return {
        rows: [
          {
            id: "11111111-1111-1111-1111-111111111111",
            title: "Completed old task",
            note: "",
            priority: "high",
            recurrence: "one_time",
            due_date: "2026-12-03",
            due_time: null,
            is_completed: true,
            completed_at: twoHoursAgoIso,
            created_at: "2026-12-03T09:00:00.000Z",
            updated_at: twoHoursAgoIso,
          },
          {
            id: "22222222-2222-2222-2222-222222222222",
            title: "No date normal",
            note: "",
            priority: "normal",
            recurrence: "one_time",
            due_date: null,
            due_time: null,
            is_completed: false,
            completed_at: null,
            created_at: "2026-12-04T08:00:00.000Z",
            updated_at: "2026-12-04T08:00:00.000Z",
          },
          {
            id: "33333333-3333-3333-3333-333333333333",
            title: "Urgent no date",
            note: "Review SOC slides",
            priority: "urgent",
            recurrence: "one_time",
            due_date: null,
            due_time: null,
            is_completed: false,
            completed_at: null,
            created_at: "2026-12-04T07:00:00.000Z",
            updated_at: "2026-12-04T07:00:00.000Z",
          },
          {
            id: "44444444-4444-4444-4444-444444444444",
            title: "Overdue evening task",
            note: "",
            priority: "high",
            recurrence: "one_time",
            due_date: "2026-12-02",
            due_time: "17:00",
            is_completed: false,
            completed_at: null,
            created_at: "2026-12-01T10:00:00.000Z",
            updated_at: "2026-12-01T10:00:00.000Z",
          },
          {
            id: "55555555-5555-5555-5555-555555555555",
            title: "Overdue morning call",
            note: "",
            priority: "normal",
            recurrence: "one_time",
            due_date: "2026-12-02",
            due_time: "09:30",
            is_completed: false,
            completed_at: null,
            created_at: "2026-12-01T09:00:00.000Z",
            updated_at: "2026-12-01T09:00:00.000Z",
          },
        ],
      };
    },
  } as unknown as Pool;

  // tzOffsetMinutes=-330 -> local IST date; verifies chronological time tiebreaker on same date
  const { req, url } = makeReq("GET", "/api/personal/todos?tzOffsetMinutes=-330");
  const mockRes = makeRes();
  await handlePersonalRoutes({ request: req, response: mockRes.res, url, actor: memberActor, pool });

  assert.equal(mockRes.status, 200);
  const payload = mockRes.json();
  assert.equal(payload.items.length, 5);
  assert.deepEqual(
    payload.items.map((t: { title: string }) => t.title),
    [
      "Overdue morning call",
      "Overdue evening task",
      "Urgent no date",
      "No date normal",
      "Completed old task",
    ],
  );
  assert.equal(payload.counts.all, 5);
  assert.equal(payload.counts.open, 4);
  assert.equal(payload.counts.completed, 1);
  assert.equal(payload.items[0].dueBucket, "overdue");
  assert.equal(payload.items[0].dueTime, "09:30");
});

test("GET /api/personal/todos auto-deletes 24h+ completed one-time tasks and resets prior-day daily tasks", async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = [];
  const thirtyHoursAgoIso = new Date(Date.now() - 30 * 3_600_000).toISOString();
  const twoHoursAgoIso = new Date(Date.now() - 2 * 3_600_000).toISOString();
  const twoDaysAgoIso = new Date(Date.now() - 48 * 3_600_000).toISOString();
  const expiredId = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
  const recentDoneId = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
  const dailyDoneId = "cccccccc-cccc-cccc-cccc-cccccccccccc";

  const pool = {
    async query(sql: string, params?: unknown[]) {
      queries.push({ sql, params });
      if (sql.includes("FROM personal_todos")) {
        return {
          rows: [
            {
              id: expiredId,
              title: "Old finished one-time task",
              note: "",
              priority: "normal",
              recurrence: "one_time",
              due_date: "2026-12-01",
              due_time: null,
              is_completed: true,
              completed_at: thirtyHoursAgoIso,
              created_at: twoDaysAgoIso,
              updated_at: thirtyHoursAgoIso,
            },
            {
              id: recentDoneId,
              title: "Just finished one-time task",
              note: "",
              priority: "normal",
              recurrence: "one_time",
              due_date: "2026-12-04",
              due_time: "14:00",
              is_completed: true,
              completed_at: twoHoursAgoIso,
              created_at: twoHoursAgoIso,
              updated_at: twoHoursAgoIso,
            },
            {
              id: dailyDoneId,
              title: "Daily morning inbox check",
              note: "",
              priority: "high",
              recurrence: "daily",
              due_date: "2026-12-01",
              due_time: "09:30",
              is_completed: true,
              completed_at: twoDaysAgoIso,
              created_at: twoDaysAgoIso,
              updated_at: twoDaysAgoIso,
            },
          ],
        };
      }
      return { rowCount: 1, rows: [] };
    },
  } as unknown as Pool;

  const { req, url } = makeReq("GET", "/api/personal/todos?tzOffsetMinutes=-330");
  const mockRes = makeRes();
  await handlePersonalRoutes({ request: req, response: mockRes.res, url, actor: memberActor, pool });

  assert.equal(mockRes.status, 200);
  const payload = mockRes.json();
  // Expired (>24h) one-time deleted; recent (<24h) one-time stays in completed; prior-day daily resets to open
  assert.ok(queries.some((q) => q.sql.includes("DELETE FROM personal_todos") && (q.params?.[0] as string[])?.[0] === expiredId));
  assert.ok(queries.some((q) => q.sql.includes("UPDATE personal_todos") && (q.params?.[0] as string[])?.[0] === dailyDoneId));
  assert.equal(payload.items.length, 2);

  const dailyItem = payload.items.find((t: { id: string }) => t.id === dailyDoneId);
  assert.equal(dailyItem.isCompleted, false);
  assert.equal(dailyItem.recurrence, "daily");
  assert.equal(dailyItem.dueTime, "09:30");

  const recentItem = payload.items.find((t: { id: string }) => t.id === recentDoneId);
  assert.equal(recentItem.isCompleted, true);
  assert.equal(recentItem.recurrence, "one_time");
});

test("POST, PATCH, and DELETE /api/personal/todos validate time/recurrence inputs, allow untick, and persist updates", async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = [];
  const todoId = "88888888-8888-8888-8888-888888888888";

  const pool = {
    async query(sql: string, params?: unknown[]) {
      queries.push({ sql, params });
      if (sql.includes("INSERT INTO personal_todos") || sql.includes("UPDATE personal_todos")) {
        const isUpdate = sql.includes("UPDATE personal_todos");
        const markComplete = isUpdate && params?.includes(true);
        const markIncomplete = isUpdate && params?.includes(false);
        return {
          rowCount: 1,
          rows: [
            {
              id: todoId,
              title: "Daily prospecting sweep",
              note: "Check Tier-1 accounts",
              priority: "high",
              recurrence: sql.includes("INSERT INTO personal_todos") ? String(params?.[4] ?? "one_time") : "daily",
              due_date: sql.includes("INSERT INTO personal_todos") ? String(params?.[5] ?? "2026-12-04") : "2026-12-04",
              due_time: sql.includes("INSERT INTO personal_todos") ? (params?.[6] as string | null) ?? null : "16:30",
              is_completed: markComplete ? true : markIncomplete ? false : false,
              completed_at: markComplete ? "2026-12-04T18:00:00.000Z" : null,
              created_at: "2026-12-04T17:00:00.000Z",
              updated_at: "2026-12-04T18:00:00.000Z",
            },
          ],
        };
      }
      if (sql.includes("DELETE FROM personal_todos")) {
        return { rowCount: 2, rows: [] };
      }
      return { rowCount: 1, rows: [] };
    },
  } as unknown as Pool;

  // Invalid calendar date rejected cleanly
  {
    const { req, url } = makeReq("POST", "/api/personal/todos", {
      title: "Bad date task",
      dueDate: "2026-02-31",
    });
    const mockRes = makeRes();
    await assert.rejects(
      () => handlePersonalRoutes({ request: req, response: mockRes.res, url, actor: memberActor, pool }),
      { status: 400 },
    );
  }

  // Invalid time string rejected cleanly
  {
    const { req, url } = makeReq("POST", "/api/personal/todos", {
      title: "Bad time task",
      dueTime: "25:99",
    });
    const mockRes = makeRes();
    await assert.rejects(
      () => handlePersonalRoutes({ request: req, response: mockRes.res, url, actor: memberActor, pool }),
      { status: 400 },
    );
  }

  // Create daily todo with time (defaults dueDate to today automatically)
  {
    const { req, url } = makeReq("POST", "/api/personal/todos?tzOffsetMinutes=-330", {
      title: "Daily prospecting sweep",
      priority: "high",
      recurrence: "daily",
      dueTime: "16:30",
    });
    const mockRes = makeRes();
    await handlePersonalRoutes({ request: req, response: mockRes.res, url, actor: memberActor, pool });
    assert.equal(mockRes.status, 201);
    assert.equal(mockRes.json().item.priority, "high");
    assert.equal(mockRes.json().item.recurrence, "daily");
    assert.equal(mockRes.json().item.dueTime, "16:30");
    assert.ok(mockRes.json().item.dueDate);
    assert.ok(queries.some((q) => q.sql.includes("INSERT INTO audit_events")));
  }

  // Tick complete -> goes to completed (not deleted)
  {
    const { req, url } = makeReq("PATCH", `/api/personal/todos/${todoId}?tzOffsetMinutes=-330`, {
      isCompleted: true,
    });
    const mockRes = makeRes();
    await handlePersonalRoutes({ request: req, response: mockRes.res, url, actor: memberActor, pool });
    assert.equal(mockRes.status, 200);
    assert.equal(mockRes.json().item.isCompleted, true);
  }

  // Untick -> moves back to open
  {
    const { req, url } = makeReq("PATCH", `/api/personal/todos/${todoId}?tzOffsetMinutes=-330`, {
      isCompleted: false,
    });
    const mockRes = makeRes();
    await handlePersonalRoutes({ request: req, response: mockRes.res, url, actor: memberActor, pool });
    assert.equal(mockRes.status, 200);
    assert.equal(mockRes.json().item.isCompleted, false);
    assert.equal(mockRes.json().item.completedAt, null);
  }

  // Clear completed deletes only completed one_time tasks
  {
    const { req, url } = makeReq("DELETE", "/api/personal/todos/completed");
    const mockRes = makeRes();
    await handlePersonalRoutes({ request: req, response: mockRes.res, url, actor: memberActor, pool });
    assert.equal(mockRes.status, 200);
    assert.equal(mockRes.json().deletedCount, 2);
    assert.ok(queries.some((q) => q.sql.includes("recurrence = 'one_time'")));
  }

  // Delete single todo
  {
    const { req, url } = makeReq("DELETE", `/api/personal/todos/${todoId}`);
    const mockRes = makeRes();
    await handlePersonalRoutes({ request: req, response: mockRes.res, url, actor: memberActor, pool });
    assert.equal(mockRes.status, 200);
    assert.equal(mockRes.json().deleted, true);
  }
});

test("GET /api/personal/notes lists active & trashed notes, computes tags/counts, and purges 30d+ trash", async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = [];
  const activeId = "11111111-1111-4111-8111-111111111111";
  const recentTrashId = "22222222-2222-4222-8222-222222222222";
  const expiredTrashId = "33333333-3333-4333-8333-333333333333";
  const recentIso = new Date(Date.now() - 2 * 86_400_000).toISOString();
  const expiredIso = new Date(Date.now() - 35 * 86_400_000).toISOString();

  const pool = {
    async query(sql: string, params?: unknown[]) {
      queries.push({ sql, params });
      if (sql.includes("FROM personal_notes")) {
        return {
          rows: [
            {
              id: activeId,
              title: "CISO Call Notes",
              excerpt_raw: "Follow up on SOC maturity assessment and MDR rollout timeline.",
              tags: ["calls", "enterprise"],
              paper_tone: "ivory",
              paper_ruling: "ruled",
              font_family: "serif",
              font_size: "md",
              sheet_width: "standard",
              is_pinned: true,
              word_count: 10,
              is_trashed: false,
              trashed_at: null,
              created_at: recentIso,
              updated_at: recentIso,
            },
            {
              id: recentTrashId,
              title: "Draft idea",
              excerpt_raw: "Keep in trash briefly",
              tags: ["draft"],
              paper_tone: "white",
              paper_ruling: "plain",
              font_family: "sans",
              font_size: "md",
              sheet_width: "standard",
              is_pinned: false,
              word_count: 4,
              is_trashed: true,
              trashed_at: recentIso,
              created_at: recentIso,
              updated_at: recentIso,
            },
            {
              id: expiredTrashId,
              title: "Very old deleted note",
              excerpt_raw: "Purge me",
              tags: [],
              paper_tone: "white",
              paper_ruling: "plain",
              font_family: "sans",
              font_size: "md",
              sheet_width: "standard",
              is_pinned: false,
              word_count: 2,
              is_trashed: true,
              trashed_at: expiredIso,
              created_at: expiredIso,
              updated_at: expiredIso,
            },
          ],
        };
      }
      return { rowCount: 1, rows: [] };
    },
  } as unknown as Pool;

  const { req, url } = makeReq("GET", "/api/personal/notes");
  const mockRes = makeRes();
  await handlePersonalRoutes({ request: req, response: mockRes.res, url, actor: memberActor, pool });

  assert.equal(mockRes.status, 200);
  const payload = mockRes.json();
  assert.ok(queries.some((q) => q.sql.includes("DELETE FROM personal_notes") && (q.params?.[0] as string[])?.[0] === expiredTrashId));
  assert.equal(payload.notes.length, 2);
  assert.deepEqual(payload.counts, { active: 1, pinned: 1, trashed: 1 });
  assert.deepEqual(payload.allTags, ["calls", "enterprise"]);
  assert.equal(payload.notes[0].paperTone, "ivory");
  assert.equal(payload.notes[0].paperRuling, "ruled");
  assert.equal(payload.notes[0].fontFamily, "serif");
});

test("POST, GET /:id, PATCH, and DELETE /api/personal/notes manage rich doc, tags, paper style, and trash", async () => {
  const queries: Array<{ sql: string; params?: unknown[] }> = [];
  const noteId = "77777777-7777-4777-8777-777777777777";
  const sampleDoc = {
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text: "Hello writer pad world" }] }],
  };

  const pool = {
    async query(sql: string, params?: unknown[]) {
      queries.push({ sql, params });
      if (sql.includes("INSERT INTO personal_notes") || sql.includes("UPDATE personal_notes") || sql.includes("FROM personal_notes")) {
        const isTrash = sql.includes("is_trashed = true");
        return {
          rowCount: 1,
          rows: [
            {
              id: noteId,
              title: "Discovery Memo",
              content_json: sampleDoc,
              content_text: "Hello writer pad world",
              tags: ["memo", "rfp"],
              paper_tone: "sage",
              paper_ruling: "dots",
              font_family: "mono",
              font_size: "lg",
              sheet_width: "wide",
              is_pinned: !isTrash,
              word_count: 4,
              is_trashed: isTrash,
              trashed_at: isTrash ? "2026-12-05T00:00:00.000Z" : null,
              created_at: "2026-12-05T00:00:00.000Z",
              updated_at: "2026-12-05T00:00:00.000Z",
            },
          ],
        };
      }
      if (sql.includes("DELETE FROM personal_notes")) {
        return { rowCount: 1, rows: [] };
      }
      return { rowCount: 1, rows: [] };
    },
  } as unknown as Pool;

  // 1. Invalid doc rejected
  {
    const { req, url } = makeReq("POST", "/api/personal/notes", {
      title: "Bad doc",
      contentJson: { type: "invalid" },
    });
    const mockRes = makeRes();
    await assert.rejects(
      () => handlePersonalRoutes({ request: req, response: mockRes.res, url, actor: memberActor, pool }),
      { status: 400 },
    );
  }

  // 2. Create note extracts words & tags cleanly
  {
    const { req, url } = makeReq("POST", "/api/personal/notes", {
      title: "Discovery Memo",
      contentJson: sampleDoc,
      tags: ["#memo", "rfp", "MEMO"],
      paperTone: "sage",
      paperRuling: "dots",
      fontFamily: "mono",
      fontSize: "lg",
      sheetWidth: "wide",
    });
    const mockRes = makeRes();
    await handlePersonalRoutes({ request: req, response: mockRes.res, url, actor: memberActor, pool });
    assert.equal(mockRes.status, 201);
    assert.equal(mockRes.json().note.wordCount, 4);
    assert.deepEqual(mockRes.json().note.tags, ["memo", "rfp"]);
    assert.ok(queries.some((q) => q.sql.includes("INSERT INTO audit_events")));
  }

  // 3. Get detail
  {
    const { req, url } = makeReq("GET", `/api/personal/notes/${noteId}`);
    const mockRes = makeRes();
    await handlePersonalRoutes({ request: req, response: mockRes.res, url, actor: memberActor, pool });
    assert.equal(mockRes.status, 200);
    assert.equal(mockRes.json().note.contentJson.type, "doc");
  }

  // 4. Patch note updates paper & pin
  {
    const { req, url } = makeReq("PATCH", `/api/personal/notes/${noteId}`, {
      paperTone: "sage",
      isPinned: true,
    });
    const mockRes = makeRes();
    await handlePersonalRoutes({ request: req, response: mockRes.res, url, actor: memberActor, pool });
    assert.equal(mockRes.status, 200);
    assert.equal(mockRes.json().note.paperTone, "sage");
  }

  // 5. Soft delete moves to trash
  {
    const { req, url } = makeReq("DELETE", `/api/personal/notes/${noteId}`);
    const mockRes = makeRes();
    await handlePersonalRoutes({ request: req, response: mockRes.res, url, actor: memberActor, pool });
    assert.equal(mockRes.status, 200);
    assert.equal(mockRes.json().trashed, true);
  }

  // 6. Permanent delete & Empty trash
  {
    const { req, url } = makeReq("DELETE", `/api/personal/notes/${noteId}?permanent=true`);
    const mockRes = makeRes();
    await handlePersonalRoutes({ request: req, response: mockRes.res, url, actor: memberActor, pool });
    assert.equal(mockRes.status, 200);
    assert.equal(mockRes.json().permanent, true);
  }
  {
    const { req, url } = makeReq("DELETE", "/api/personal/notes/trash");
    const mockRes = makeRes();
    await handlePersonalRoutes({ request: req, response: mockRes.res, url, actor: memberActor, pool });
    assert.equal(mockRes.status, 200);
    assert.equal(mockRes.json().deletedCount, 1);
  }
});
