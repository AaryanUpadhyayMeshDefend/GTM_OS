import assert from "node:assert/strict";
import { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import test from "node:test";
import type { ActorContext } from "../lib/team-rbac.js";
import { handleTeamRoutes } from "./team.js";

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

const adminActor: ActorContext = {
  oid: "email:admin-1",
  name: "Tejas Admin",
  email: "tejas@meshdefend.ai",
  department: "Leadership",
  roles: ["admin", "approver", "member"],
};

const memberActor: ActorContext = {
  oid: "email:member-1",
  name: "Aaryan Member",
  email: "aaryan@meshdefend.ai",
  department: "GTM / Sales",
  roles: ["member"],
};

test("GET /api/team/me returns active actor context", async () => {
  const { req, url } = makeReq("GET", "/api/team/me");
  const r = makeRes();
  const handled = await handleTeamRoutes({ request: req, response: r.res, url, actor: memberActor, pool: undefined });
  assert.equal(handled, true);
  assert.equal(r.status, 200);
  assert.equal(r.json().actor.email, "aaryan@meshdefend.ai");
});

test("GET /api/team/admin/users rejects non-admin actors with 403", async () => {
  const { req, url } = makeReq("GET", "/api/team/admin/users");
  const r = makeRes();
  await assert.rejects(
    () => handleTeamRoutes({ request: req, response: r.res, url, actor: memberActor, pool: undefined }),
    (err: unknown) => (err as { status?: number })?.status === 403,
  );
});

test("PATCH /api/team/admin/users/:oid blocks admin self-deactivation and bumps session_version on role update", async () => {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const fakePool = {
    async connect() {
      return {
        async query(sql: string, params: unknown[] = []) {
          queries.push({ sql: sql.trim(), params });
          if (sql.includes("FROM app_users u") && sql.includes("WHERE u.entra_oid = $1")) {
            return {
              rows: [
                {
                  entra_oid: "email:member-1",
                  email: "aaryan@meshdefend.ai",
                  display_name: "Aaryan",
                  active: true,
                  department: "GTM / Sales",
                  session_version: 2,
                  roles: ["member"],
                },
              ],
            };
          }
          return { rows: [], rowCount: 1 };
        },
        release() {},
      };
    },
    async query(sql: string, params: unknown[] = []) {
      queries.push({ sql: sql.trim(), params });
      return { rows: [], rowCount: 1 };
    },
  } as unknown as import("pg").Pool;

  // 1. Self-deactivation guard
  {
    const { req, url } = makeReq("PATCH", "/api/team/admin/users/email:admin-1", { active: false });
    const r = makeRes();
    await assert.rejects(
      () => handleTeamRoutes({ request: req, response: r.res, url, actor: adminActor, pool: fakePool }),
      (err: unknown) => (err as { status?: number })?.status === 400,
    );
  }

  // 2. Promoting member -> approver bumps session_version from 2 -> 3
  {
    const { req, url } = makeReq("PATCH", "/api/team/admin/users/email:member-1", {
      roles: ["approver", "member"],
      department: "Marketing",
    });
    const r = makeRes();
    const handled = await handleTeamRoutes({ request: req, response: r.res, url, actor: adminActor, pool: fakePool });
    assert.equal(handled, true);
    assert.equal(r.status, 200);
    assert.equal(r.json().user.sessionVersion, 3);
    assert.deepEqual(r.json().user.roles, ["approver", "member"]);
    assert.ok(queries.some((q) => q.sql.includes("INSERT INTO audit_events")));
  }
});

test("POST & DELETE /api/team/admin/allowlist manages external pre-approved emails", async () => {
  const queries: string[] = [];
  const fakePool = {
    async query(sql: string) {
      queries.push(sql.trim());
      if (sql.includes("DELETE FROM team_email_allowlist")) {
        return { rows: [{ email: "advisor@partner.com" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    },
  } as unknown as import("pg").Pool;

  const { req: postReq, url: postUrl } = makeReq("POST", "/api/team/admin/allowlist", {
    email: "Advisor@Partner.com",
    defaultRole: "viewer",
    note: "Board observer",
  });
  const postRes = makeRes();
  await handleTeamRoutes({ request: postReq, response: postRes.res, url: postUrl, actor: adminActor, pool: fakePool });
  assert.equal(postRes.status, 201);
  assert.equal(postRes.json().entry.email, "advisor@partner.com");

  const { req: delReq, url: delUrl } = makeReq("DELETE", "/api/team/admin/allowlist?email=advisor@partner.com");
  const delRes = makeRes();
  await handleTeamRoutes({ request: delReq, response: delRes.res, url: delUrl, actor: adminActor, pool: fakePool });
  assert.equal(delRes.status, 200);
  assert.equal(delRes.json().removed, true);
});

test("POST /api/team/outreach-locks enforces 14-day cooldown conflict across team members", async () => {
  const futureDate = new Date(Date.now() + 10 * 24 * 3600 * 1000).toISOString();
  const fakePool = {
    async query(sql: string) {
      if (sql.includes("FROM account_outreach_locks") && sql.includes("WHERE l.normalized_company = $1")) {
        return {
          rows: [
            {
              id: "lock-1",
              claimed_by_oid: "email:other-rep",
              claimed_by_name: "Priya Rep",
              claim_status: "contacted",
              cooldown_until: futureDate,
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes("INSERT INTO account_outreach_locks")) {
        return {
          rows: [
            {
              id: "lock-1",
              normalized_company: "acme",
              company_display: "Acme Corp",
              claimed_by_oid: adminActor.oid,
              claim_status: "claimed",
              cooldown_until: futureDate,
              source_entity_type: "cyber_incident",
              source_entity_id: "inc-1",
              note: "Admin override",
              updated_at: new Date().toISOString(),
            },
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as import("pg").Pool;

  // Non-override claim from another member hits 409 conflict
  {
    const { req, url } = makeReq("POST", "/api/team/outreach-locks", {
      company: "Acme Corp Inc.",
      status: "claimed",
      sourceEntityType: "cyber_incident",
      sourceEntityId: "inc-1",
    });
    const r = makeRes();
    const handled = await handleTeamRoutes({ request: req, response: r.res, url, actor: memberActor, pool: fakePool });
    assert.equal(handled, true);
    assert.equal(r.status, 409);
    assert.match(String(r.json().error), /Priya Rep/);
  }

  // Admin forceOverride succeeds
  {
    const { req, url } = makeReq("POST", "/api/team/outreach-locks", {
      company: "Acme Corp Inc.",
      status: "claimed",
      forceOverride: true,
      note: "Admin override",
    });
    const r = makeRes();
    const handled = await handleTeamRoutes({ request: req, response: r.res, url, actor: adminActor, pool: fakePool });
    assert.equal(handled, true);
    assert.equal(r.status, 200);
    assert.equal(r.json().lock.normalizedCompany, "acme");
  }
});

test("POST comments with @mention creates team_notifications and POST presence tracks active viewers", async () => {
  const insertedNotifications: unknown[][] = [];
  const fakePool = {
    async query(sql: string, params: unknown[] = []) {
      if (sql.includes("FROM app_users WHERE active = true")) {
        return {
          rows: [
            { entra_oid: "email:member-1", display_name: "Aaryan Member", email: "aaryan@meshdefend.ai" },
            { entra_oid: "email:admin-1", display_name: "Tejas Admin", email: "tejas@meshdefend.ai" },
          ],
        };
      }
      if (sql.includes("INSERT INTO entity_comments")) {
        return { rows: [{ id: "11111111-1111-4111-8111-111111111111", created_at: "2026-11-29T12:00:00Z" }] };
      }
      if (sql.includes("INSERT INTO team_notifications")) {
        insertedNotifications.push(params);
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    },
  } as unknown as import("pg").Pool;

  // Admin comments and mentions @aaryan
  {
    const { req, url } = makeReq("POST", "/api/team/cards/cyber_incident/inc-9/comments", {
      body: "Hey @aaryan check this cleanroom gap!",
      linkUrl: "/cyber-incidents?id=inc-9",
    });
    const r = makeRes();
    const handled = await handleTeamRoutes({ request: req, response: r.res, url, actor: adminActor, pool: fakePool });
    assert.equal(handled, true);
    assert.equal(r.status, 201);
    assert.deepEqual(r.json().comment.mentionedOids, ["email:member-1"]);
    assert.equal(insertedNotifications.length, 1);
    assert.equal(insertedNotifications[0][0], "email:member-1");
  }

  // Presence ping from member shows up for admin
  {
    const { req, url } = makeReq("POST", "/api/team/presence", {
      entityType: "cyber_incident",
      entityId: "inc-9",
    });
    await handleTeamRoutes({ request: req, response: makeRes().res, url, actor: memberActor, pool: fakePool });

    const { req: adminReq, url: adminUrl } = makeReq("POST", "/api/team/presence", {
      entityType: "cyber_incident",
      entityId: "inc-9",
    });
    const r = makeRes();
    await handleTeamRoutes({ request: adminReq, response: r.res, url: adminUrl, actor: adminActor, pool: fakePool });
    assert.equal(r.status, 200);
    assert.equal(r.json().viewers.length, 1);
    assert.equal(r.json().viewers[0].oid, "email:member-1");
  }
});

test("Phase 4 collections, notification prefs, and team analytics endpoints respond accurately", async () => {
  const fakePool = {
    async query(sql: string) {
      if (sql.includes("INSERT INTO team_collections")) {
        return {
          rows: [{ id: "22222222-2222-4222-8222-222222222222", updated_at: "2026-11-29T12:00:00Z" }],
        };
      }
      if (sql.includes("FROM team_collections") && sql.includes("WHERE id = $1::uuid")) {
        return {
          rows: [
            {
              id: "22222222-2222-4222-8222-222222222222",
              name: "Q4 Cleanroom Blitz",
              description: "",
              owner_oid: "email:member-1",
              visibility: "team",
            },
          ],
        };
      }
      if (sql.includes("INSERT INTO team_collection_items")) {
        return {
          rows: [{ id: "33333333-3333-4333-8333-333333333333", added_at: "2026-11-29T12:05:00Z" }],
        };
      }
      if (sql.includes("AS incidents_detected")) {
        return {
          rows: [
            {
              incidents_detected: 42,
              incidents_saved: 8,
              rfps_detected: 12,
              rfps_good_fit: 5,
              rfps_bookmarked: 3,
              rfps_briefs: 4,
              hiring_signals: 19,
              hiring_qualified: 6,
              hiring_saved: 4,
              blogs_ingested: 24,
              blogs_saved: 6,
              blogs_created: 3,
              newsletters_created: 2,
              social_posts_scanned: 55,
              social_posts_saved: 9,
              drafts_pending: 2,
              drafts_approved: 4,
              outreach_claimed: 5,
              outreach_contacted: 2,
              outreach_replied: 1,
              outreach_won: 1,
              outreach_closed: 1,
              replied_or_won: 2,
              subscribers_active: 140,
              subscribers_new: 15,
              inquiries_total: 7,
              inquiries_open: 2,
              ai_sessions: 18,
              ai_actions: 5,
              collections_active: 4,
              collection_items_added: 11,
            },
          ],
        };
      }
      if (sql.includes("FROM entity_reactions") && sql.includes("GROUP BY reaction")) {
        return { rows: [{ reaction: "outreach", cnt: 7 }] };
      }
      if (sql.includes("FROM entity_reactions") && sql.includes("AS mod_key")) {
        return { rows: [{ mod_key: "rfp", cnt: 4 }, { mod_key: "incident", cnt: 3 }] };
      }
      if (sql.includes("FROM account_outreach_locks") && sql.includes("AS mod_key")) {
        return { rows: [{ mod_key: "rfp", cnt: 3 }, { mod_key: "hiring", cnt: 2 }] };
      }
      if (sql.includes("AS saves_count")) {
        return {
          rows: [
            {
              oid: "email:member-1",
              display_name: "Aaryan Member",
              department: "GTM / Sales",
              saves_count: 4,
              created_count: 3,
              comments_count: 3,
              claims_count: 2,
              wins_count: 1,
            },
          ],
        };
      }
      return { rows: [], rowCount: 1 };
    },
  } as unknown as import("pg").Pool;

  // Create collection
  {
    const { req, url } = makeReq("POST", "/api/team/collections", { name: "Q4 Cleanroom Blitz" });
    const r = makeRes();
    await handleTeamRoutes({ request: req, response: r.res, url, actor: memberActor, pool: fakePool });
    assert.equal(r.status, 201);
    assert.equal(r.json().collection.name, "Q4 Cleanroom Blitz");
  }

  // Pin item to collection
  {
    const { req, url } = makeReq(
      "POST",
      "/api/team/collections/22222222-2222-4222-8222-222222222222/items",
      { entityType: "cyber_incident", entityId: "inc-1", titleSnapshot: "Acme Ransomware" },
    );
    const r = makeRes();
    await handleTeamRoutes({ request: req, response: r.res, url, actor: memberActor, pool: fakePool });
    assert.equal(r.status, 201);
    assert.equal(r.json().item.title, "Acme Ransomware");
  }

  // Fetch analytics
  {
    const { req, url } = makeReq("GET", "/api/team/analytics?days=30");
    const r = makeRes();
    await handleTeamRoutes({ request: req, response: r.res, url, actor: memberActor, pool: fakePool });
    assert.equal(r.status, 200);
    assert.equal(r.json().funnel.repliedOrWon, 2);
    assert.equal(r.json().funnel.rfpsGoodFit, 5);
    assert.equal(r.json().funnel.hiringQualified, 6);
    assert.equal(r.json().funnel.subscribersActive, 140);
    assert.equal(r.json().outreachBySource.rfp, 3);
    assert.equal(r.json().reactionsByModule.rfp, 4);
    assert.equal(r.json().signalMix.outreach, 7);
    assert.equal(r.json().leaderboard[0].created, 3);
    assert.equal(r.json().leaderboard[0].wins, 1);
    assert.equal(r.json().leaderboard[0].total, 12);
  }
});

test("POST /api/team/notifications/clear soft-dismisses individual or all notifications", async () => {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const fakePool = {
    async query(sql: string, params: unknown[] = []) {
      queries.push({ sql, params });
      if (sql.includes("UPDATE team_notifications")) {
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as import("pg").Pool;

  // Clear one notification by UUID
  {
    const id = "44444444-4444-4444-8444-444444444444";
    const { req, url } = makeReq("POST", "/api/team/notifications/clear", { id });
    const r = makeRes();
    const handled = await handleTeamRoutes({ request: req, response: r.res, url, actor: memberActor, pool: fakePool });
    assert.equal(handled, true);
    assert.equal(r.status, 200);
    assert.equal(r.json().cleared, 1);
    const upd = queries.find((q) => q.sql.includes("WHERE id = $1::uuid"));
    assert.ok(upd);
    assert.deepEqual(upd.params, [id, "email:member-1"]);
  }

  // Clear all notifications for recipient
  {
    const { req, url } = makeReq("POST", "/api/team/notifications/clear", { all: true });
    const r = makeRes();
    const handled = await handleTeamRoutes({ request: req, response: r.res, url, actor: memberActor, pool: fakePool });
    assert.equal(handled, true);
    assert.equal(r.status, 200);
    assert.equal(r.json().cleared, 1);
    const upd = queries.find((q) => q.sql.includes("WHERE recipient_oid = $1 AND dismissed_at IS NULL"));
    assert.ok(upd);
    assert.deepEqual(upd.params, ["email:member-1"]);
  }
});

test("GET /api/team/activity expands module groups & supports search, and PATCH /api/team/collections/:id updates collections", async () => {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const fakePool = {
    async query(sql: string, params: unknown[] = []) {
      queries.push({ sql, params });
      if (sql.includes("FROM audit_events")) {
        return {
          rows: [
            {
              id: "ev-1",
              actor_oid: "email:member-1",
              actor_name: "Aaryan Member",
              actor_email: "aaryan@meshdefend.ai",
              actor_department: "GTM / Sales",
              action: "cyber_incident.outreach_approved",
              entity_type: "cyber_incident",
              entity_id: "inc-99",
              details: { company: "Acme Corp" },
              created_at: "2026-12-04T10:00:00Z",
            },
          ],
        };
      }
      if (sql.includes("FROM team_collections") && sql.includes("WHERE id = $1::uuid")) {
        return {
          rows: [
            {
              id: "22222222-2222-4222-8222-222222222222",
              name: "Old Name",
              description: "",
              owner_oid: "email:member-1",
              visibility: "team",
            },
          ],
        };
      }
      if (sql.includes("UPDATE team_collections")) {
        return { rows: [{ updated_at: "2026-12-04T12:00:00Z" }] };
      }
      return { rows: [], rowCount: 1 };
    },
  } as unknown as import("pg").Pool;

  // 1. Activity category expansion ('incidents' matches cyber_incident + cyber_incidents)
  {
    const { req, url } = makeReq("GET", "/api/team/activity?entityType=incidents&q=Acme");
    const r = makeRes();
    const handled = await handleTeamRoutes({ request: req, response: r.res, url, actor: memberActor, pool: fakePool });
    assert.equal(handled, true);
    assert.equal(r.status, 200);
    assert.equal(r.json().events.length, 1);
    const evQuery = queries.find((q) => q.sql.includes("FROM audit_events"));
    assert.ok(evQuery);
    assert.ok(Array.isArray(evQuery.params[1]));
    assert.ok((evQuery.params[1] as string[]).includes("cyber_incident"));
    assert.ok((evQuery.params[1] as string[]).includes("cyber_incidents"));
    assert.equal(evQuery.params[3], "Acme");
  }

  // 2. Owner can rename/update collection via PATCH
  {
    const { req, url } = makeReq(
      "PATCH",
      "/api/team/collections/22222222-2222-4222-8222-222222222222",
      { name: "Healthcare Security Targets", visibility: "private" },
    );
    const r = makeRes();
    const handled = await handleTeamRoutes({ request: req, response: r.res, url, actor: memberActor, pool: fakePool });
    assert.equal(handled, true);
    assert.equal(r.status, 200);
    assert.equal(r.json().collection.name, "Healthcare Security Targets");
    assert.equal(r.json().collection.visibility, "private");
  }
});

test("GET /api/team/notifications?sweep=1 generates ending-soon To-Do, Claim, and RFP alerts", async () => {
  const insertedNotifs: Array<{ kind: string; title: string; linkUrl: string }> = [];
  const fakePool = {
    async query(sql: string, params: unknown[] = []) {
      if (sql.includes("FROM personal_todos")) {
        return {
          rows: [
            {
              owner_oid: "email:member-1",
              kind: "todo_due",
              entity_type: "personal_todo",
              entity_id: "todo-1",
              title: "Task due today: Finish deck",
              body: "Check Q4 slides",
              link_url: "/personal/todos",
            },
          ],
        };
      }
      if (sql.includes("FROM account_outreach_locks")) {
        return {
          rows: [
            {
              owner_oid: "email:member-1",
              kind: "claim_expiring",
              entity_type: "outreach_lock",
              entity_id: "lock-1",
              title: "Claim ending soon: Acme Corp",
              body: "14d outreach lock (claimed) expires within 48h.",
              link_url: "/personal/follow-ups",
            },
          ],
        };
      }
      if (sql.includes("FROM rfp_opportunities")) {
        return {
          rows: [
            {
              owner_oid: "email:member-1",
              kind: "rfp_closing",
              entity_type: "rfp_opportunity",
              entity_id: "rfp-1",
              title: "RFP closing soon: Bank of Baroda",
              body: "SOC RFP",
              link_url: "/rfp-radar",
            },
          ],
        };
      }
      if (sql.includes("INSERT INTO team_notifications")) {
        insertedNotifs.push({
          kind: String(params[1] ?? ""),
          title: String(params[2] ?? ""),
          linkUrl: String(params[4] ?? ""),
        });
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes("FROM team_notifications n")) {
        return {
          rows: [
            {
              id: "99999999-9999-4999-8999-999999999999",
              actor_oid: null,
              actor_name: "System",
              kind: "todo_due",
              title: "Task due today: Finish deck",
              body: "Check Q4 slides",
              link_url: "/personal/todos",
              entity_type: "personal_todo",
              entity_id: "todo-1",
              read_at: null,
              created_at: "2026-12-04T18:00:00Z",
            },
          ],
        };
      }
      if (sql.includes("SELECT COUNT(*)::int AS cnt FROM team_notifications")) {
        return { rows: [{ cnt: 1 }] };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as import("pg").Pool;

  const { req, url } = makeReq("GET", "/api/team/notifications?sweep=1");
  const r = makeRes();
  const handled = await handleTeamRoutes({
    request: req,
    response: r.res,
    url,
    actor: memberActor,
    pool: fakePool,
  });

  assert.equal(handled, true);
  assert.equal(r.status, 200);
  assert.equal(r.json().unreadCount, 1);
  assert.equal(r.json().notifications[0].kind, "todo_due");
  assert.ok(insertedNotifs.some((n) => n.kind === "todo_due" && n.linkUrl === "/personal/todos"));
  assert.ok(insertedNotifs.some((n) => n.kind === "claim_expiring" && n.linkUrl === "/personal/follow-ups"));
  assert.ok(insertedNotifs.some((n) => n.kind === "rfp_closing" && n.linkUrl === "/rfp-radar"));
});

test("POST /api/team/outreach-locks uses single pooled FOR UPDATE transaction and releases cleanly", async () => {
  const clientSqls: string[] = [];
  let releaseCount = 0;
  let simulateConflict = true;

  const mockPool = {
    async query(sql: string) {
      if (sql.includes("INSERT INTO audit_events")) return { rows: [], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    },
    async connect() {
      return {
        async query(sql: string) {
          clientSqls.push(sql.trim());
          if (sql.includes("FROM account_outreach_locks l") && sql.includes("FOR UPDATE")) {
            return simulateConflict
              ? {
                  rows: [{
                    id: "lock-1",
                    claimed_by_oid: "email:other-rep",
                    claimed_by_name: "Other Rep",
                    claim_status: "claimed",
                    cooldown_until: "2026-12-25T00:00:00.000Z",
                  }],
                  rowCount: 1,
                }
              : { rows: [], rowCount: 0 };
          }
          if (sql.includes("INSERT INTO account_outreach_locks")) {
            return {
              rows: [{
                id: "lock-2",
                normalized_company: "acme",
                company_display: "Acme Corp",
                claimed_by_oid: memberActor.oid,
                claim_status: "claimed",
                cooldown_until: "2026-12-25T00:00:00.000Z",
                source_entity_type: null,
                source_entity_id: null,
                note: "",
                updated_at: "2026-12-06T00:00:00.000Z",
              }],
              rowCount: 1,
            };
          }
          return { rows: [], rowCount: 0 };
        },
        release() {
          releaseCount += 1;
        },
      };
    },
  } as unknown as import("pg").Pool;

  const conflictReq = makeReq("POST", "/api/team/outreach-locks", { company: "Acme Corp", status: "claimed" });
  const conflictRes = makeRes();
  await handleTeamRoutes({ request: conflictReq.req, response: conflictRes.res, url: conflictReq.url, actor: memberActor, pool: mockPool });
  assert.equal(conflictRes.status, 409);
  assert.equal(releaseCount, 1);
  assert.ok(clientSqls.includes("BEGIN"));
  assert.ok(clientSqls.some((s) => s.includes("FOR UPDATE OF l")));
  assert.ok(clientSqls.includes("ROLLBACK"));

  simulateConflict = false;
  clientSqls.length = 0;
  const okReq = makeReq("POST", "/api/team/outreach-locks", { company: "Acme Corp", status: "claimed" });
  const okRes = makeRes();
  await handleTeamRoutes({ request: okReq.req, response: okRes.res, url: okReq.url, actor: memberActor, pool: mockPool });
  assert.equal(okRes.status, 200);
  assert.equal(releaseCount, 2);
  assert.ok(clientSqls.includes("COMMIT"));
});
