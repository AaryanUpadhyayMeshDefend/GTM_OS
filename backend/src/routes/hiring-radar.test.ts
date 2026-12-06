import assert from "node:assert/strict";
import { Readable } from "node:stream";
import type { IncomingMessage, ServerResponse } from "node:http";
import test from "node:test";
import type { Pool } from "pg";
import { handleHiringRadarRoutes } from "./hiring-radar.js";
import { getApifyScheduleStatus } from "../services/hiring-pipeline.js";
import type { ActorContext } from "../lib/team-rbac.js";

function makeReq(method: string, path: string, body?: unknown): { req: IncomingMessage; url: URL } {
  const payload = body !== undefined ? [Buffer.from(JSON.stringify(body))] : [];
  const stream = Readable.from(payload) as unknown as IncomingMessage;
  stream.method = method;
  stream.url = path;
  stream.headers = { host: "127.0.0.1:4100" };
  return { req: stream, url: new URL(path, "http://127.0.0.1:4100") };
}

function makeRes() {
  let statusCode = 200;
  let body = "";
  const res = {
    writeHead(status: number) {
      statusCode = status;
      return this;
    },
    end(chunk?: string | Buffer) {
      if (chunk) body += String(chunk);
    },
  } as unknown as ServerResponse;
  return {
    res,
    getStatus: () => statusCode,
    getJson: () => (body ? JSON.parse(body) : null),
  };
}

function makeMockPool() {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const client = {
    query: async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      return { rows: [], rowCount: 0 };
    },
    release: () => {},
  };
  const pool = {
    query: async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (sql.includes("count(*)::int AS total")) {
        return { rows: [{ total: 1 }], rowCount: 1 };
      }
      if (sql.includes("AS new_24h")) {
        return {
          rows: [{ new_24h: 1, total_active: 1, active_companies: 1, c_suite_vp: 1, hiring_posts: 0, saved_count: 0, watched_companies: 1 }],
          rowCount: 1,
        };
      }
      if (sql.includes("FROM hiring_signals hs")) {
        return {
          rows: [
            {
              id: "11111111-1111-1111-1111-111111111111",
              company_name: "Acme Bank",
              raw_title: "VP, Cyber Resilience",
              role_family: "cyber_resilience",
              seniority_tier: "vp_head",
              platforms_seen: ["linkedin", "greenhouse"],
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes("INSERT INTO hiring_companies")) {
        return {
          rows: [{ id: "22222222-2222-2222-2222-222222222222", company_key: "acme", display_name: "Acme", ats_provider: "greenhouse", ats_slug: "acme", is_watched: true }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    },
    connect: async () => client,
  } as unknown as Pool;
  return { pool, queries };
}

const adminActor: ActorContext = {
  oid: "admin-1",
  name: "Admin",
  email: "admin@meshdefend.ai",
  department: "Leadership",
  roles: ["admin", "approver", "member"],
};

const memberActor: ActorContext = {
  oid: "member-1",
  name: "Member",
  email: "member@meshdefend.ai",
  department: "GTM / Sales",
  roles: ["member"],
};

test("GET /api/hiring-radar returns DB feed and KPI strip", async () => {
  const { pool } = makeMockPool();
  const { req, url } = makeReq("GET", "/api/hiring-radar?platform=linkedin&seniority=vp_head");
  const { res, getStatus, getJson } = makeRes();

  const handled = await handleHiringRadarRoutes({ request: req, response: res, url, ownerOid: adminActor.oid, actor: adminActor, pool });
  assert.equal(handled, true);
  assert.equal(getStatus(), 200);
  const payload = getJson();
  assert.equal(payload.total, 1);
  assert.equal(payload.signals[0].company_name, "Acme Bank");
  assert.equal(payload.kpis.cSuiteAndVp, 1);
});

test("POST /api/hiring-radar/companies/watch auto-detects Greenhouse ATS slug", async () => {
  const { pool, queries } = makeMockPool();
  const { req, url } = makeReq("POST", "/api/hiring-radar/companies/watch", {
    companyName: "Acme",
    atsUrlOrDomain: "https://boards.greenhouse.io/acme",
    hqCountry: "US",
  });
  const { res, getStatus, getJson } = makeRes();

  await handleHiringRadarRoutes({ request: req, response: res, url, ownerOid: adminActor.oid, actor: adminActor, pool });
  assert.equal(getStatus(), 200);
  const insertQ = queries.find((q) => q.sql.includes("INSERT INTO hiring_companies"));
  assert.ok(insertQ);
  assert.equal(insertQ.params[2], "greenhouse");
  assert.equal(insertQ.params[3], "acme");
  assert.equal(getJson().company.ats_provider, "greenhouse");
});

test("GET /api/hiring-radar/taxonomy returns all 12 role families", async () => {
  const { pool } = makeMockPool();
  const { req, url } = makeReq("GET", "/api/hiring-radar/taxonomy");
  const { res, getStatus, getJson } = makeRes();

  await handleHiringRadarRoutes({ request: req, response: res, url, ownerOid: adminActor.oid, actor: adminActor, pool });
  assert.equal(getStatus(), 200);
  assert.equal(getJson().families.length, 12);
  assert.ok(getJson().totalRoles >= 235);
});

test("DELETE /api/hiring-radar/:id rejects plain members with 403", async () => {
  const { pool } = makeMockPool();
  const { req, url } = makeReq("DELETE", "/api/hiring-radar/11111111-1111-1111-1111-111111111111");
  const { res } = makeRes();

  await assert.rejects(
    () => handleHiringRadarRoutes({ request: req, response: res, url, ownerOid: memberActor.oid, actor: memberActor, pool }),
    (err: unknown) => (err as { status?: number })?.status === 403,
  );
});

test("POST /api/hiring-radar/sync rejects duplicate one_time_backfill with 409", async () => {
  const pool = {
    query: async (sql: string) => {
      if (sql.includes("FROM hiring_pipeline_runs") && sql.includes("one_time_backfill")) {
        return { rows: [{ status: "SUCCEEDED" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    connect: async () => ({ query: async () => ({ rows: [], rowCount: 0 }), release: () => {} }),
  } as unknown as Pool;

  const { req, url } = makeReq("POST", "/api/hiring-radar/sync", { mode: "one_time_backfill" });
  const { res } = makeRes();

  await assert.rejects(
    () => handleHiringRadarRoutes({ request: req, response: res, url, ownerOid: adminActor.oid, actor: adminActor, pool }),
    (err: unknown) => (err as { status?: number })?.status === 409,
  );
});

test("getApifyScheduleStatus enforces >= 70h (3-day) cadence", async () => {
  const makePoolWithHoursAgo = (hoursAgo: number) =>
    ({
      query: async () => ({
        rows: [{ completed_at: new Date(Date.now() - hoursAgo * 3_600_000) }],
        rowCount: 1,
      }),
    }) as unknown as Pool;

  const recent = await getApifyScheduleStatus(makePoolWithHoursAgo(24));
  assert.equal(recent.due, false);

  const due = await getApifyScheduleStatus(makePoolWithHoursAgo(72));
  assert.equal(due.due, true);
});

test("GET /api/hiring-radar?signalKind=active_openings filters out historical exec news", async () => {
  const { pool, queries } = makeMockPool();
  const { req, url } = makeReq("GET", "/api/hiring-radar?signalKind=active_openings&windowDays=14");
  const { res, getStatus } = makeRes();

  await handleHiringRadarRoutes({ request: req, response: res, url, ownerOid: adminActor.oid, actor: adminActor, pool });
  assert.equal(getStatus(), 200);
  const feedQ = queries.find((q) => q.sql.includes("FROM hiring_signals hs"));
  assert.ok(feedQ);
  assert.ok(feedQ.sql.includes("hs.signal_kind IN ('job_listing', 'career_page_job', 'linkedin_hiring_post', 'x_hiring_post')"));
});

test("GET /api/hiring-radar supports sort=relevance and pin_ids ordering at offset 0", async () => {
  const { pool, queries } = makeMockPool();
  const pinId = "11111111-1111-1111-1111-111111111111";
  const { req, url } = makeReq("GET", `/api/hiring-radar?sort=relevance&pin_ids=${pinId}&offset=0`);
  const { res, getStatus } = makeRes();

  await handleHiringRadarRoutes({ request: req, response: res, url, ownerOid: adminActor.oid, actor: adminActor, pool });
  assert.equal(getStatus(), 200);
  const feedQ = queries.find((q) => q.sql.includes("FROM hiring_signals hs"));
  assert.ok(feedQ);
  assert.ok(feedQ.sql.includes("hs.relevance_score DESC"));
  assert.ok(feedQ.sql.includes("CASE WHEN hs.id = ANY("));
  assert.ok(feedQ.params.some((p) => Array.isArray(p) && p.includes(pinId)));
});

test("GET /api/hiring-radar/:id handles 200 match, 400 invalid UUID, and 404 missing", async () => {
  const captureRes = () => {
    let body = "";
    const headers: Record<string, string> = {};
    const res: any = {
      statusCode: 200,
      writeHead(status: number, hdrs?: Record<string, string>) {
        res.statusCode = status;
        if (hdrs) Object.assign(headers, hdrs);
      },
      setHeader(k: string, v: string) {
        headers[k.toLowerCase()] = String(v);
      },
      end(chunk?: string) {
        if (chunk) body += chunk;
      },
    };
    return { res, getStatus: () => res.statusCode, getJson: () => (body ? JSON.parse(body) : null) };
  };

  // 200 on matching signal
  {
    const { pool } = makeMockPool();
    const { req, url } = makeReq("GET", "/api/hiring-radar/11111111-1111-1111-1111-111111111111");
    const { res, getStatus, getJson } = captureRes();
    await handleHiringRadarRoutes({ request: req, response: res, url, ownerOid: adminActor.oid, actor: adminActor, pool });
    assert.equal(getStatus(), 200);
    assert.equal(getJson()?.signal?.id, "11111111-1111-1111-1111-111111111111");
  }

  // 400 on invalid UUID
  {
    const { pool } = makeMockPool();
    const { req, url } = makeReq("GET", "/api/hiring-radar/not-a-uuid");
    const { res, getStatus } = captureRes();
    let caughtStatus: number | undefined;
    try {
      await handleHiringRadarRoutes({ request: req, response: res, url, ownerOid: adminActor.oid, actor: adminActor, pool });
    } catch (err: any) {
      caughtStatus = err?.status;
    }
    assert.equal(caughtStatus ?? getStatus(), 400);
  }

  // 404 when no row exists
  {
    const emptyPool = { query: async () => ({ rows: [], rowCount: 0 }) } as any;
    const { req, url } = makeReq("GET", "/api/hiring-radar/22222222-2222-2222-2222-222222222222");
    const { res, getStatus } = captureRes();
    let caughtStatus: number | undefined;
    try {
      await handleHiringRadarRoutes({ request: req, response: res, url, ownerOid: adminActor.oid, actor: adminActor, pool: emptyPool });
    } catch (err: any) {
      caughtStatus = err?.status;
    }
    assert.equal(caughtStatus ?? getStatus(), 404);
  }
});

test("Hiring Radar handles windowDays=0/bad, multi-seniority, non-clobbering watchlist, save 404, and backfill Apify guard", async () => {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const pool = {
    query: async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (sql.includes("count(*)::int AS total")) return { rows: [{ total: 0 }], rowCount: 1 };
      if (sql.includes("AS new_24h")) {
        return {
          rows: [{ new_24h: 0, total_active: 0, active_companies: 0, c_suite_vp: 0, hiring_posts: 0, saved_count: 0, watched_companies: 0 }],
          rowCount: 1,
        };
      }
      if (sql.includes("FROM hiring_signals WHERE id = $1::uuid")) return { rows: [], rowCount: 0 };
      if (sql.includes("INSERT INTO hiring_companies")) {
        return { rows: [{ id: "co-1", company_key: "acme", display_name: "Acme", ats_provider: "greenhouse" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;

  // windowDays=0 (All Time) omits interval filter; seniority=c_suite,vp_head uses = ANY(...)
  {
    const { req, url } = makeReq("GET", "/api/hiring-radar?windowDays=0&seniority=c_suite,vp_head");
    const { res, getStatus } = makeRes();
    await handleHiringRadarRoutes({ request: req, response: res, url, ownerOid: adminActor.oid, actor: adminActor, pool });
    assert.equal(getStatus(), 200);
    const feedQ = queries.find((q) => q.sql.includes("FROM hiring_signals hs"));
    assert.ok(feedQ);
    assert.equal(feedQ.sql.includes("make_interval(days"), false);
    assert.ok(feedQ.sql.includes("hs.seniority_tier = ANY("));
    const kpiQ = queries.find((q) => q.sql.includes("AS saved_count"));
    assert.ok(kpiQ?.sql.includes("JOIN hiring_signals hs ON hs.id = s.signal_id"));
  }

  // windowDays=bad defaults to 30 days instead of 0
  {
    queries.length = 0;
    const { req, url } = makeReq("GET", "/api/hiring-radar?windowDays=invalid");
    const { res, getStatus } = makeRes();
    await handleHiringRadarRoutes({ request: req, response: res, url, ownerOid: adminActor.oid, actor: adminActor, pool });
    assert.equal(getStatus(), 200);
    const feedQ = queries.find((q) => q.sql.includes("FROM hiring_signals hs"));
    assert.ok(feedQ?.params.includes(30));
  }

  // POST /companies/watch uses CASE to avoid overwriting known ATS providers with custom
  {
    queries.length = 0;
    const { req, url } = makeReq("POST", "/api/hiring-radar/companies/watch", {
      companyName: "Acme",
      atsUrlOrDomain: "https://www.linkedin.com/jobs/view/123",
      isWatched: true,
    });
    const { res, getStatus } = makeRes();
    await handleHiringRadarRoutes({ request: req, response: res, url, ownerOid: adminActor.oid, actor: adminActor, pool });
    assert.equal(getStatus(), 200);
    const watchQ = queries.find((q) => q.sql.includes("INSERT INTO hiring_companies"));
    assert.ok(watchQ?.sql.includes("WHEN hiring_companies.ats_provider IN"));
  }

  // POST /:id/save returns 404 for nonexistent signal
  {
    const { req, url } = makeReq("POST", "/api/hiring-radar/33333333-3333-4333-8333-333333333333/save", {});
    const { res } = makeRes();
    await assert.rejects(
      () => handleHiringRadarRoutes({ request: req, response: res, url, ownerOid: adminActor.oid, actor: adminActor, pool }),
      (err: any) => err?.status === 404,
    );
  }

  // POST /sync mode=one_time_backfill returns 503 when APIFY_API_TOKEN is missing
  {
    const prevApify = process.env.APIFY_API_TOKEN;
    delete process.env.APIFY_API_TOKEN;
    try {
      const { req, url } = makeReq("POST", "/api/hiring-radar/sync", { mode: "one_time_backfill" });
      const { res } = makeRes();
      await assert.rejects(
        () => handleHiringRadarRoutes({ request: req, response: res, url, ownerOid: adminActor.oid, actor: adminActor, pool }),
        (err: any) => err?.status === 503,
      );
    } finally {
      if (prevApify !== undefined) process.env.APIFY_API_TOKEN = prevApify;
    }
  }
});
