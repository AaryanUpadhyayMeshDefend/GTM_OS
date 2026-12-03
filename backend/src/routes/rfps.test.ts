import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Pool } from "pg";
import { ApiError } from "../http/json.js";
import type { ActorContext } from "../lib/team-rbac.js";
import type { RfpOpportunityRecord } from "../lib/rfp-contracts.js";
import { handleRfpRoutes } from "./rfps.js";

function makeReq(method: string, path: string, body?: unknown): { req: IncomingMessage; url: URL } {
  const payload = body !== undefined ? JSON.stringify(body) : "";
  const stream = Readable.from(payload ? [payload] : []) as IncomingMessage;
  stream.method = method;
  stream.url = path;
  stream.headers = { "content-type": "application/json" };
  return {
    req: stream,
    url: new URL(`http://127.0.0.1:4100${path}`),
  };
}

function makeRes() {
  let statusCode = 200;
  let headers: Record<string, string> = {};
  const chunks: Buffer[] = [];
  const res = {
    headersSent: false,
    writeHead(this: { headersSent: boolean }, code: number, hdrs?: Record<string, string>) {
      statusCode = code;
      if (hdrs) headers = hdrs;
      this.headersSent = true;
      return this;
    },
    end(chunk?: string | Buffer) {
      if (chunk) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      return this;
    },
  } as unknown as ServerResponse;

  return {
    res,
    raw: () => {
      const buf = Buffer.concat(chunks);
      return { status: statusCode, headers, buffer: buf, body: buf.toString("utf8") };
    },
    json: () => {
      const body = Buffer.concat(chunks).toString("utf8");
      return { status: statusCode, data: body ? JSON.parse(body) : null };
    },
  };
}

const adminActor: ActorContext = {
  oid: "admin-1",
  name: "Aaryan Admin",
  email: "admin@meshdefend.com",
  department: "Executive",
  roles: ["admin", "approver", "member"],
};

const memberActor: ActorContext = {
  oid: "member-1",
  name: "Team Analyst",
  email: "analyst@meshdefend.com",
  department: "GTM",
  roles: ["member"],
};

function makeSampleOpp(overrides: Partial<RfpOpportunityRecord> = {}): RfpOpportunityRecord {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    buyer_org: "Thurston Economic Development Council",
    country: "US",
    opportunity_title: "Managed IT & Backup Recovery Services RFP",
    original_title: "Managed IT & Backup Recovery Services RFP",
    stable_notice_id: "THURSTON-2026-01",
    normalized_notice_key: "us-thurston-2026-01",
    is_internal_key: false,
    issue_date_text: "2026-11-25",
    issue_date_utc: "2026-11-25T00:00:00.000Z",
    first_seen_at: "2026-11-28T00:00:00.000Z",
    is_late_discovery: false,
    bid_deadline_utc: "2027-01-15T23:00:00.000Z",
    bid_deadline_display: "2027-01-15 15:00 PST",
    bid_deadline_tz: "America/Los_Angeles",
    deadline_is_verified: true,
    deadline_history: [],
    budget_emd_text: "$120,000/yr",
    budget_verified: true,
    verified_status_summary: "OPEN (PRIMARY_VERIFIED)",
    last_checked_at: "2026-12-01T12:00:00.000Z",
    portal_status: "open",
    notice_stage: "ACTIVE_TENDER",
    official_source_url: "https://sam.gov/opp/thurston-2026",
    canonical_url_hash: "hash-thurston",
    aggregator_url: "",
    verification_tier: "PRIMARY_VERIFIED",
    verification_flag_notes: "Verified via official portal",
    requirements_verified: "Veeam & M365 immutable backup recovery verification.",
    requirement_clauses_json: [],
    raw_language: "en",
    stated_tech_incumbent: "Veeam, Microsoft 365 (Incumbent: ITS)",
    tech_tags: ["Veeam", "Microsoft 365"],
    incumbent_name: "ITS",
    estate_summary: "21 staff, 1 server",
    buyer_team: "Operations",
    contacts_json: [
      {
        kind: "verified_rfp_contact",
        name: "Taylor McEachern",
        role: "Procurement Officer",
        email: "tmceachern@thurstonedc.com",
        source_url: "https://sam.gov/opp/thurston-2026",
        portal_verified: true,
        notes: "Primary solicitation desk",
      },
    ],
    contacts_display: "Taylor McEachern (tmceachern@thurstonedc.com)",
    meshdefend_fit_analysis: "Strong fit for ResOC continuous restore testing.",
    fit_route: "MSP_PARTNER_COSELL",
    fit_score: 88,
    technical_eligibility_risks: "WA license recommended",
    eligibility_flags: ["LOCAL_ENTITY_REQUIRED"],
    outreach_rationale: "Partner with local WA MSP prime via official portal.",
    procurement_route: "Email tmceachern@thurstonedc.com",
    submission_channel_json: {
      portal_name: "Thurston EDC Procurement",
      portal_url: "https://sam.gov/opp/thurston-2026",
      method: "email",
      registration_required: false,
      local_entity_required: false,
      notes: "Official submission email",
    },
    duplicate_candidate_of: null,
    is_bookmarked: false,
    archived_at: null,
    campaign_collection_id: null,
    version: 1,
    notes: "",
    raw_import_row: null,
    ...overrides,
  };
}

test("GET /api/rfps applies country, PLAN_RUP stage, hideExpired, hideNoFit filters and returns KPIs", async () => {
  const capturedQueries: Array<{ sql: string; params: unknown[] }> = [];
  const sample = makeSampleOpp({ notice_stage: "PLAN_RUP", country: "ID" });

  const mockPool = {
    async query(sql: string, params: unknown[] = []) {
      capturedQueries.push({ sql, params });
      if (sql.includes("FROM rfp_opportunities o") && sql.includes("_total_count")) {
        return { rows: [{ ...sample, _total_count: 1 }], rowCount: 1 };
      }
      if (sql.includes("active_open") && sql.includes("late_discovery_closing_soon")) {
        return {
          rows: [
            {
              active_open: 4,
              closing_soon_7d: 1,
              late_discovery_closing_soon: 1,
              primary_verified: 2,
              partner_and_high_fit: 3,
            },
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;

  const { req, url } = makeReq(
    "GET",
    "/api/rfps?country=ID&stage=PLAN_RUP&hideExpired=true&hideNoFit=true&q=backup",
  );
  const res = makeRes();

  const handled = await handleRfpRoutes({
    request: req,
    response: res.res,
    url,
    ownerOid: adminActor.oid,
    actor: adminActor,
    pool: mockPool,
    deps: { seedSources: async () => ({ inserted: 0, synced: 0 }) },
  });

  assert.equal(handled, true);
  const { status, data } = res.json();
  assert.equal(status, 200);
  assert.equal(data.totalCount, 1);
  assert.equal(data.opportunities[0].country, "ID");
  assert.equal(data.kpis.activeOpen, 4);

  const listQuery = capturedQueries.find((q) => q.sql.includes("_total_count"));
  assert.ok(listQuery);
  assert.ok(listQuery.sql.includes("o.country ="));
  assert.ok(listQuery.sql.includes("o.notice_stage ="));
  assert.ok(listQuery.sql.includes("o.fit_route <> 'ARCHIVED_NO_FIT'"));
  assert.ok(listQuery.sql.includes("o.bid_deadline_utc >= NOW()"));
});

test("POST /api/rfps/track-url blocks private SSRF IPs before any HTTP fetch", async () => {
  let fetchCalled = false;
  const mockPool = { async query() { return { rows: [], rowCount: 0 }; } } as unknown as Pool;

  const { req, url } = makeReq("POST", "/api/rfps/track-url", {
    url: "http://169.254.169.254/latest/meta-data/",
  });
  const res = makeRes();

  await assert.rejects(
    handleRfpRoutes({
      request: req,
      response: res.res,
      url,
      ownerOid: adminActor.oid,
      actor: adminActor,
      pool: mockPool,
      deps: {
        fetchFn: (async () => {
          fetchCalled = true;
          return new Response("no");
        }) as typeof fetch,
      },
    }),
    (err: unknown) => err instanceof ApiError && err.status === 400,
  );
  assert.equal(fetchCalled, false);
});

test("POST /api/rfps/import.xlsx sample fixtures and GET /api/rfps/export.xlsx return valid XLSX buffer", async () => {
  const sample = makeSampleOpp();
  const mockPool = {
    async query(sql: string) {
      if (sql.includes("INSERT INTO rfp_opportunities")) {
        return { rows: [{ ...sample, _inserted: true }], rowCount: 1 };
      }
      if (sql.includes("INSERT INTO team_audit_logs")) {
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes("FROM rfp_opportunities o")) {
        return { rows: [sample], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;

  const imp = makeReq("POST", "/api/rfps/import.xlsx", { loadSampleFixtures: true });
  const impRes = makeRes();
  await handleRfpRoutes({
    request: imp.req,
    response: impRes.res,
    url: imp.url,
    ownerOid: adminActor.oid,
    actor: adminActor,
    pool: mockPool,
  });
  const impJson = impRes.json();
  assert.equal(impJson.status, 200);
  assert.equal(impJson.data.importedCount, 3);

  const exp = makeReq("GET", "/api/rfps/export.xlsx?country=all");
  const expRes = makeRes();
  await handleRfpRoutes({
    request: exp.req,
    response: expRes.res,
    url: exp.url,
    ownerOid: adminActor.oid,
    actor: adminActor,
    pool: mockPool,
  });
  const raw = expRes.raw();
  assert.equal(raw.status, 200);
  assert.ok(raw.headers["Content-Type"]?.includes("spreadsheetml"));
  // Standard OOXML zip files start with PK\x03\x04
  assert.equal(raw.buffer[0], 0x50);
  assert.equal(raw.buffer[1], 0x4b);
});

test("POST /api/rfps/:id/upload-pdf blocks IDOR storage keys and non-PDF payloads, then upgrades valid scanned PDF with ocrNeeded=true", async () => {
  const targetId = "11111111-1111-4111-8111-111111111111";
  const otherId = "22222222-2222-4222-8222-222222222222";
  const sample = makeSampleOpp({ id: targetId, verification_tier: "AGGREGATOR_ONLY" });

  const mockPool = {
    async query(sql: string) {
      if (sql.includes("FROM rfp_opportunities o WHERE o.id = $1::uuid")) {
        return { rows: [sample], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;

  // 1. IDOR check (storageKey owned by otherId)
  const idorReq = makeReq("POST", `/api/rfps/${targetId}/upload-pdf`, {
    storageKey: `rfps/${otherId}/1700000-secret.pdf`,
    filename: "secret.pdf",
  });
  await assert.rejects(
    handleRfpRoutes({
      request: idorReq.req,
      response: makeRes().res,
      url: idorReq.url,
      ownerOid: adminActor.oid,
      actor: adminActor,
      pool: mockPool,
    }),
    (err: unknown) => err instanceof ApiError && err.status === 403,
  );

  // 2. Non-PDF binary content check
  const badMagicReq = makeReq("POST", `/api/rfps/${targetId}/upload-pdf`, {
    filename: "evil.pdf",
    contentBase64: Buffer.from("<html><script>alert(1)</script></html>").toString("base64"),
  });
  await assert.rejects(
    handleRfpRoutes({
      request: badMagicReq.req,
      response: makeRes().res,
      url: badMagicReq.url,
      ownerOid: adminActor.oid,
      actor: adminActor,
      pool: mockPool,
    }),
    (err: unknown) => err instanceof ApiError && err.status === 400,
  );

  // 3. Valid %PDF- magic bytes with 0 extracted text -> ocrNeeded=true + upgrades to PRIMARY_VERIFIED
  let capturedTier = "";
  const validPdfReq = makeReq("POST", `/api/rfps/${targetId}/upload-pdf`, {
    filename: "gem-official-bid.pdf",
    contentBase64: Buffer.from("%PDF-1.7\n%binary-scan-stream\n%%EOF").toString("base64"),
    mockLlm: true,
  });
  const validRes = makeRes();
  await handleRfpRoutes({
    request: validPdfReq.req,
    response: validRes.res,
    url: validPdfReq.url,
    ownerOid: adminActor.oid,
    actor: adminActor,
    pool: mockPool,
    deps: {
      extractPdf: async () => ({
        totalPages: 4,
        processedPages: 4,
        truncated: false,
        ocrNeeded: true,
        extractedPages: [{ page: 1, text: "", charCount: 0 }],
        fullText: "",
        outboundLinks: [],
      }),
      analyzeAndPersist: async (_db, input) => {
        capturedTier = input.sourceKind === "manual_pdf_upload" && input.docSha256 ? "PRIMARY_VERIFIED" : "AGGREGATOR_ONLY";
        return {
          opportunity: { ...sample, verification_tier: "PRIMARY_VERIFIED" },
          created: false,
          sourceId: "src-pdf-1",
          pipelineRunId: "run-pdf-1",
          warnings: [],
          duplicateMatch: { duplicate_candidate_of: null, similarity: 0, matched_reason: null },
          complianceFlags: [],
        };
      },
    },
  });

  const okJson = validRes.json();
  assert.equal(okJson.status, 200);
  assert.equal(okJson.data.ocrNeeded, true);
  assert.equal(okJson.data.opportunity.verification_tier, "PRIMARY_VERIFIED");
  assert.equal(capturedTier, "PRIMARY_VERIFIED");
});

test("POST /api/rfps/:id/draft-brief blocks direct outreach on AGGREGATOR_ONLY or closed bids, allows partner_cosell, and creates /rfp-radar notification", async () => {
  const aggOpp = makeSampleOpp({
    id: "11111111-1111-4111-8111-111111111111",
    verification_tier: "AGGREGATOR_ONLY",
    fit_route: "DIRECT_BID",
  });
  const notifications: unknown[][] = [];

  const mockPool = {
    async query(sql: string, params: unknown[] = []) {
      if (sql.includes("FROM rfp_opportunities o WHERE o.id = $1::uuid")) {
        return { rows: [aggOpp], rowCount: 1 };
      }
      if (sql.includes("INSERT INTO rfp_outreach_briefs")) {
        return {
          rows: [
            {
              id: params[0],
              opportunity_id: params[1],
              brief_type: params[2],
              target_route: params[3],
              title: params[4],
              executive_summary: params[5],
              draft_body: params[6],
              eligibility_checklist: JSON.parse(String(params[7])),
              citations_json: JSON.parse(String(params[8])),
              status: "draft",
              created_by_oid: params[9],
              approved_by_oid: null,
              approved_at: null,
              model_used: params[10],
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes("INSERT INTO team_notifications")) {
        notifications.push(params);
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes("FROM team_collections")) {
        return { rows: [{ id: "33333333-3333-4333-8333-333333333333" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    },
  } as unknown as Pool;

  // Direct buyer outreach blocked on AGGREGATOR_ONLY
  const blockedReq = makeReq("POST", `/api/rfps/${aggOpp.id}/draft-brief`, {
    briefType: "direct_bid",
    targetRoute: "DIRECT_BID",
    mockLlm: true,
  });
  await assert.rejects(
    handleRfpRoutes({
      request: blockedReq.req,
      response: makeRes().res,
      url: blockedReq.url,
      ownerOid: adminActor.oid,
      actor: adminActor,
      pool: mockPool,
    }),
    (err: unknown) => err instanceof ApiError && err.status === 400,
  );

  // Partner co-sell allowed & notifies with /rfp-radar link
  const partnerReq = makeReq("POST", `/api/rfps/${aggOpp.id}/draft-brief`, {
    briefType: "partner_cosell",
    targetRoute: "MSP_PARTNER_COSELL",
    assignToOid: "teammate-2",
    mockLlm: true,
  });
  const partnerRes = makeRes();
  await handleRfpRoutes({
    request: partnerReq.req,
    response: partnerRes.res,
    url: partnerReq.url,
    ownerOid: adminActor.oid,
    actor: adminActor,
    pool: mockPool,
  });
  const partnerJson = partnerRes.json();
  assert.equal(partnerJson.status, 201);
  assert.equal(partnerJson.data.brief.target_route, "MSP_PARTNER_COSELL");
  assert.equal(notifications.length, 1);
  assert.ok(String(notifications[0]?.[5]).startsWith("/rfp-radar"));
});

test("PATCH /api/rfps/:id returns 409 on version mismatch and DELETE routes enforce admin/approver RBAC", async () => {
  const targetId = "11111111-1111-4111-8111-111111111111";
  const mockPool = {
    async query(sql: string) {
      if (sql.includes("UPDATE rfp_opportunities o")) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes("SELECT version FROM rfp_opportunities")) {
        return { rows: [{ version: 2 }], rowCount: 1 };
      }
      if (sql.includes("DELETE FROM rfp_opportunities")) {
        return { rows: [{ id: targetId, buyer_org: "Test", stable_notice_id: "N1" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;

  // Version conflict -> 409
  const stalePatch = makeReq("PATCH", `/api/rfps/${targetId}`, {
    notes: "Concurrent update",
    version: 1,
  });
  await assert.rejects(
    handleRfpRoutes({
      request: stalePatch.req,
      response: makeRes().res,
      url: stalePatch.url,
      ownerOid: adminActor.oid,
      actor: adminActor,
      pool: mockPool,
    }),
    (err: unknown) => err instanceof ApiError && err.status === 409,
  );

  // Member cannot delete RFP opportunity or source
  const delMember = makeReq("DELETE", `/api/rfps/${targetId}`);
  await assert.rejects(
    handleRfpRoutes({
      request: delMember.req,
      response: makeRes().res,
      url: delMember.url,
      ownerOid: memberActor.oid,
      actor: memberActor,
      pool: mockPool,
    }),
    (err: unknown) => err instanceof ApiError && err.status === 403,
  );

  const delSourceMember = makeReq("DELETE", `/api/rfps/sources/us-sam-gov`);
  await assert.rejects(
    handleRfpRoutes({
      request: delSourceMember.req,
      response: makeRes().res,
      url: delSourceMember.url,
      ownerOid: memberActor.oid,
      actor: memberActor,
      pool: mockPool,
    }),
    (err: unknown) => err instanceof ApiError && err.status === 403,
  );

  // Admin can delete
  const delAdmin = makeReq("DELETE", `/api/rfps/${targetId}`);
  const delRes = makeRes();
  await handleRfpRoutes({
    request: delAdmin.req,
    response: delRes.res,
    url: delAdmin.url,
    ownerOid: adminActor.oid,
    actor: adminActor,
    pool: mockPool,
  });
  assert.equal(delRes.json().status, 200);
  assert.equal(delRes.json().data.deleted, true);
});
