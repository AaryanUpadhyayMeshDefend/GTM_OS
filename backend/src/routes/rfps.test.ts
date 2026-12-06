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

test("GET /api/rfps supports deadline filters (7D, NO_DEADLINE, EXPIRED) and rejects invalid deadline", async () => {
  const sample = makeSampleOpp();
  const capturedSqls: string[] = [];
  const mockPool = {
    async query(sql: string) {
      capturedSqls.push(sql);
      if (sql.includes("_total_count")) {
        return { rows: [{ ...sample, _total_count: 1 }], rowCount: 1 };
      }
      if (sql.includes("AS active_open")) {
        return {
          rows: [{ active_open: 1, closing_soon_7d: 1, late_discovery_closing_soon: 0, primary_verified: 1, partner_and_high_fit: 0 }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;

  // 7D window sorts by soonest deadline first and restricts to +7 days
  {
    const { req, url } = makeReq("GET", "/api/rfps?deadline=7D&hideExpired=true");
    const res = makeRes();
    await handleRfpRoutes({
      request: req,
      response: res.res,
      url,
      ownerOid: adminActor.oid,
      actor: adminActor,
      pool: mockPool,
      deps: { seedSources: async () => ({ inserted: 0, synced: 0 }) },
    });
    assert.equal(res.json().status, 200);
    const sql = capturedSqls.find((s) => s.includes("_total_count")) ?? "";
    assert.ok(sql.includes("INTERVAL '7 days'"));
    assert.ok(sql.includes("o.bid_deadline_utc ASC NULLS LAST"));
  }

  // NO_DEADLINE checks IS NULL
  {
    capturedSqls.length = 0;
    const { req, url } = makeReq("GET", "/api/rfps?deadline=NO_DEADLINE");
    const res = makeRes();
    await handleRfpRoutes({
      request: req,
      response: res.res,
      url,
      ownerOid: adminActor.oid,
      actor: adminActor,
      pool: mockPool,
      deps: { seedSources: async () => ({ inserted: 0, synced: 0 }) },
    });
    assert.equal(res.json().status, 200);
    const sql = capturedSqls.find((s) => s.includes("_total_count")) ?? "";
    assert.ok(sql.includes("o.bid_deadline_utc IS NULL"));
  }

  // Invalid deadline filter throws 400 ApiError
  {
    const { req, url } = makeReq("GET", "/api/rfps?deadline=INVALID_TOKEN");
    const res = makeRes();
    await assert.rejects(
      handleRfpRoutes({
        request: req,
        response: res.res,
        url,
        ownerOid: adminActor.oid,
        actor: adminActor,
        pool: mockPool,
        deps: { seedSources: async () => ({ inserted: 0, synced: 0 }) },
      }),
      (err: unknown) => err instanceof ApiError && err.status === 400,
    );
  }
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

test("POST /api/rfps/:id/analyze-proposal parses attached HTML/text proposals into clause mappings and GET /:id exposes documents", async () => {
  const targetId = "33333333-3333-4333-8333-333333333333";
  let currentOpp = makeSampleOpp({
    id: targetId,
    official_source_url: "https://procurement.example.gov/rfp-scope.html",
    requirements_verified: "Initial brief summary.",
  });

  const savedDocs: unknown[] = [];
  const mockPool = {
    async query(sql: string, params: unknown[] = []) {
      if (sql.includes("FROM rfp_opportunities WHERE id = $1::uuid") || sql.includes("FROM rfp_opportunities o WHERE o.id = $1::uuid")) {
        return { rows: [currentOpp], rowCount: 1 };
      }
      if (sql.includes("INSERT INTO rfp_documents")) {
        const docRow = {
          id: params[0],
          opportunity_id: params[1],
          source_url: params[2],
          filename: params[3],
          doc_role: params[4],
          mime_type: params[5],
          doc_sha256: params[6],
          page_count: params[7],
          ocr_needed: params[8],
          fetch_status: params[9],
          fetch_error: params[10],
          analyzed_at: new Date().toISOString(),
        };
        savedDocs.push(docRow);
        return { rows: [docRow], rowCount: 1 };
      }
      if (sql.includes("FROM rfp_documents")) {
        return { rows: savedDocs, rowCount: savedDocs.length };
      }
      if (sql.includes("UPDATE rfp_opportunities") && sql.includes("requirement_clauses_json = $2::jsonb")) {
        currentOpp = {
          ...currentOpp,
          requirement_clauses_json: JSON.parse(String(params[1] ?? "[]")),
          requirements_verified: String(params[2] ?? currentOpp.requirements_verified),
          meshdefend_fit_analysis: String(params[3] ?? currentOpp.meshdefend_fit_analysis),
          fit_route: String(params[4] ?? currentOpp.fit_route) as RfpOpportunityRecord["fit_route"],
          fit_score: Number(params[5] ?? currentOpp.fit_score),
          outreach_rationale: String(params[6] ?? currentOpp.outreach_rationale),
          deep_analysis_status: String(params[9] ?? "completed") as NonNullable<RfpOpportunityRecord["deep_analysis_status"]>,
          deep_analysis_summary_json: JSON.parse(String(params[10] ?? "{}")),
        };
        return { rows: [currentOpp], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;

  const mockHtmlFetch = (async () =>
    new Response(
      `<html><body>
        <h1>1. Scope of Work</h1>
        <p>The vendor must provide immutable backup readiness monitoring across Veeam clusters and daily recovery validation reporting.</p>
        <h1>2. Physical Cabling</h1>
        <p>Install physical copper structured cabling inside Rack A and Supply 12 NGFW hardware appliances.</p>
      </body></html>`,
      { status: 200, headers: { "content-type": "text/html" } },
    )) as unknown as typeof fetch;

  const analyzeReq = makeReq("POST", `/api/rfps/${targetId}/analyze-proposal`, {
    force: true,
    mockLlm: true,
  });
  const analyzeRes = makeRes();
  await handleRfpRoutes({
    request: analyzeReq.req,
    response: analyzeRes.res,
    url: analyzeReq.url,
    ownerOid: adminActor.oid,
    actor: adminActor,
    pool: mockPool,
    deps: {
      fetchFn: mockHtmlFetch,
      dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
    },
  });

  const payload = analyzeRes.json();
  assert.equal(payload.status, 200);
  assert.equal(payload.data.ok, true);
  assert.equal(payload.data.status, "completed");
  assert.ok(payload.data.opportunity.requirement_clauses_json.length >= 2);
  assert.ok(payload.data.opportunity.requirement_clauses_json.some((c: any) => c.fit_status === "direct_fit"));

  const getReq = makeReq("GET", `/api/rfps/${targetId}`);
  const getRes = makeRes();
  await handleRfpRoutes({
    request: getReq.req,
    response: getRes.res,
    url: getReq.url,
    ownerOid: memberActor.oid,
    actor: memberActor,
    pool: mockPool,
  });
  assert.equal(getRes.json().status, 200);
  assert.equal(getRes.json().data.documents.length, 1);
});

test("GET /api/rfps/:id/documents/:docId/download and /download-attachment stream PDFs, enforce IDOR/allowlist, and reject CAPTCHA HTML", async () => {
  const targetId = "11111111-1111-4111-8111-111111111111";
  const pdfDocId = "22222222-2222-4222-8222-222222222222";
  const captchaDocId = "33333333-3333-4333-8333-333333333333";
  const samNoticeDocId = "44444444-4444-4444-8444-444444444444";

  const sampleOpp = makeSampleOpp({
    id: targetId,
    official_source_url: "https://procurement.example.gov/tender.html",
    attachment_urls: ["https://procurement.example.gov/files/SOW-2026.pdf"],
  });

  const pdfBytes = Buffer.from("%PDF-1.5\n%MeshDefend test PDF payload\n%%EOF");
  const mockPool = {
    async query(sql: string, params: unknown[] = []) {
      if (sql.includes("FROM rfp_opportunities") && sql.includes("attachment_urls")) {
        return { rows: [sampleOpp], rowCount: 1 };
      }
      if (sql.includes("FROM rfp_documents") && sql.includes("WHERE id = $1::uuid")) {
        const docId = String(params[0]);
        if (docId === pdfDocId) {
          return {
            rows: [
              {
                id: pdfDocId,
                source_url: "https://procurement.example.gov/files/SOW-2026.pdf",
                filename: "SOW-2026.pdf",
                doc_role: "main_rfp",
                mime_type: "application/pdf",
                fetch_status: "fetched",
                pages_json: [{ page: 1, text: "Test PDF page", charCount: 13 }],
              },
            ],
            rowCount: 1,
          };
        }
        if (docId === captchaDocId) {
          return {
            rows: [
              {
                id: captchaDocId,
                source_url: "https://rbidocs.rbi.org.in/tender.pdf",
                filename: "tender.pdf",
                doc_role: "main_rfp",
                mime_type: "application/pdf",
                fetch_status: "blocked_captcha",
                pages_json: [],
              },
            ],
            rowCount: 1,
          };
        }
        if (docId === samNoticeDocId) {
          return {
            rows: [
              {
                id: samNoticeDocId,
                source_url: "https://sam.gov/opp/abc123/view",
                filename: "SAM-abc123.txt",
                doc_role: "main_rfp",
                mime_type: "text/plain",
                fetch_status: "fetched",
                pages_json: [{ page: 1, text: "Appendix C compliance text", charCount: 27 }],
              },
            ],
            rowCount: 1,
          };
        }
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes("FROM rfp_documents")) {
        return { rows: [], rowCount: 0 };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;

  const mockPdfFetch = (async () =>
    new Response(pdfBytes, {
      status: 200,
      headers: {
        "content-type": "application/pdf",
        "content-disposition": 'attachment; filename="VA-SOW-Final.pdf"',
      },
    })) as unknown as typeof fetch;

  // 1. Registered PDF document download
  const dlReq = makeReq("GET", `/api/rfps/${targetId}/documents/${pdfDocId}/download`);
  const dlRes = makeRes();
  await handleRfpRoutes({
    request: dlReq.req,
    response: dlRes.res,
    url: dlReq.url,
    ownerOid: memberActor.oid,
    actor: memberActor,
    pool: mockPool,
    deps: {
      fetchFn: mockPdfFetch,
      dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
    },
  });
  const dlRaw = dlRes.raw();
  assert.equal(dlRaw.status, 200);
  assert.equal(dlRaw.headers["Content-Type"], "application/pdf");
  assert.match(dlRaw.headers["Content-Disposition"] || "", /attachment; filename="VA-SOW-Final\.pdf"/);
  assert.ok(dlRaw.buffer.equals(pdfBytes));

  // 2. Registered SAM notice view returns cached readable pages text
  const samReq = makeReq("GET", `/api/rfps/${targetId}/documents/${samNoticeDocId}/download`);
  const samRes = makeRes();
  await handleRfpRoutes({
    request: samReq.req,
    response: samRes.res,
    url: samReq.url,
    ownerOid: memberActor.oid,
    actor: memberActor,
    pool: mockPool,
  });
  const samRaw = samRes.raw();
  assert.equal(samRaw.status, 200);
  assert.match(samRaw.headers["Content-Type"] || "", /text\/plain/);
  assert.match(samRaw.body, /--- Page 1 ---/);
  assert.match(samRaw.body, /Appendix C compliance text/);

  // 3. CAPTCHA-blocked document fails closed with 422
  const capReq = makeReq("GET", `/api/rfps/${targetId}/documents/${captchaDocId}/download`);
  const capRes = makeRes();
  await assert.rejects(
    handleRfpRoutes({
      request: capReq.req,
      response: capRes.res,
      url: capReq.url,
      ownerOid: memberActor.oid,
      actor: memberActor,
      pool: mockPool,
    }),
    (err: unknown) => err instanceof ApiError && err.status === 422,
  );

  // 4. Shared attachment URL on opp.attachment_urls downloads cleanly; arbitrary unlisted URL is blocked with 403
  const attReq = makeReq(
    "GET",
    `/api/rfps/${targetId}/download-attachment?url=${encodeURIComponent("https://procurement.example.gov/files/SOW-2026.pdf")}`,
  );
  const attRes = makeRes();
  await handleRfpRoutes({
    request: attReq.req,
    response: attRes.res,
    url: attReq.url,
    ownerOid: memberActor.oid,
    actor: memberActor,
    pool: mockPool,
    deps: {
      fetchFn: mockPdfFetch,
      dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
    },
  });
  assert.equal(attRes.raw().status, 200);

  const evilReq = makeReq(
    "GET",
    `/api/rfps/${targetId}/download-attachment?url=${encodeURIComponent("https://evil.example.com/steal.pdf")}`,
  );
  const evilRes = makeRes();
  await assert.rejects(
    handleRfpRoutes({
      request: evilReq.req,
      response: evilRes.res,
      url: evilReq.url,
      ownerOid: memberActor.oid,
      actor: memberActor,
      pool: mockPool,
    }),
    (err: unknown) => err instanceof ApiError && err.status === 403,
  );
});

test("POST /api/rfps/re-read-all re-reads open RFPs with force and GET /re-read-status reports completion", async () => {
  const id1 = "aaaaaaaa-1111-4111-8111-111111111111";
  const id2 = "bbbbbbbb-2222-4222-8222-222222222222";
  const analyzedIds: Array<{ id: string; force?: boolean }> = [];
  const sampleOpp1 = makeSampleOpp({ id: id1, country: "US", opportunity_title: "VA Backup & Cyber Audit" });
  const sampleOpp2 = makeSampleOpp({ id: id2, country: "IN", opportunity_title: "SEBI Software Assurance" });

  const mockPool = {
    async query(sql: string) {
      if (sql.includes("FROM rfp_opportunities o") && sql.includes("ORDER BY o.fit_score DESC")) {
        return {
          rows: [
            { id: id1, opportunity_title: sampleOpp1.opportunity_title },
            { id: id2, opportunity_title: sampleOpp2.opportunity_title },
          ],
          rowCount: 2,
        };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;

  const postReq = makeReq("POST", "/api/rfps/re-read-all", { scope: "all_open", country: "ALL", sync: true });
  const postRes = makeRes();
  await handleRfpRoutes({
    request: postReq.req,
    response: postRes.res,
    url: postReq.url,
    ownerOid: memberActor.oid,
    actor: memberActor,
    pool: mockPool,
    deps: {
      analyzeProposal: (async (_db: Pool, id: string, opts?: { force?: boolean }) => {
        analyzedIds.push({ id, force: opts?.force });
        if (id === id2) throw new Error("Simulated portal timeout");
        return {
          opportunity: sampleOpp1,
          documents: [],
          summary: {
            docs_read: 1,
            docs_total: 1,
            pages_read: 2,
            sections_parsed: 2,
            total_clauses: 1,
            direct_fit_count: 1,
            partial_cosell_count: 0,
            adjacent_count: 0,
            out_of_scope_count: 0,
            verified_quotes_count: 1,
            blockers_count: 0,
            ocr_needed_docs: 0,
            blocked_docs: 0,
            capabilities_version: "v1",
            doc_sha256_bundle: "abc",
            corrigendum_diff_notes: [],
          },
          status: "completed",
          reusedCache: false,
          warnings: [],
        };
      }) as unknown as typeof import("../services/rfp-proposal-orchestrator.js").analyzeOpportunityProposal,
    },
  });

  const postPayload = postRes.json();
  assert.equal(postPayload.status, 200);
  const parsed = postPayload.data as { ok: boolean; job: { total: number; processed: number; succeeded: number; failed: number; running: boolean } };
  assert.equal(parsed.ok, true);
  assert.equal(parsed.job.total, 2);
  assert.equal(parsed.job.processed, 2);
  assert.equal(parsed.job.succeeded, 1);
  assert.equal(parsed.job.failed, 1);
  assert.equal(parsed.job.running, false);
  assert.equal(analyzedIds.length, 2);
  assert.ok(analyzedIds.every((x) => x.force === true));

  const statusReq = makeReq("GET", "/api/rfps/re-read-status");
  const statusRes = makeRes();
  await handleRfpRoutes({
    request: statusReq.req,
    response: statusRes.res,
    url: statusReq.url,
    ownerOid: memberActor.oid,
    actor: memberActor,
    pool: mockPool,
  });
  const statusPayload = statusRes.json();
  assert.equal(statusPayload.status, 200);
  assert.equal((statusPayload.data as { job: { processed: number } }).job.processed, 2);
});

test("download-attachment resolves SEBI apex sebi_data URLs to www.sebi.gov.in", async () => {
  const targetId = "11111111-1111-4111-8111-111111111111";
  const fetchedUrls: string[] = [];
  const sampleOpp = makeSampleOpp({
    id: targetId,
    official_source_url: "https://sebi.gov.in/sebi_data/tenderfiles/nov-2026/1795003209250.pdf",
    attachment_urls: ["https://sebi.gov.in/sebi_data/tenderfiles/nov-2026/1795003209250.pdf"],
  });
  const mockPool = {
    async query(sql: string) {
      if (sql.includes("FROM rfp_opportunities")) return { rows: [sampleOpp], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;
  const pdfBytes = Buffer.from("%PDF-1.4\nSEBI Software Assurance\n%%EOF");
  const dlReq = makeReq(
    "GET",
    `/api/rfps/${targetId}/download-attachment?url=${encodeURIComponent("https://sebi.gov.in/sebi_data/tenderfiles/nov-2026/1795003209250.pdf")}`,
  );
  const dlRes = makeRes();
  await handleRfpRoutes({
    request: dlReq.req,
    response: dlRes.res,
    url: dlReq.url,
    ownerOid: memberActor.oid,
    actor: memberActor,
    pool: mockPool,
    deps: {
      dnsLookup: async () => [{ address: "104.18.1.1", family: 4 }],
      fetchFn: (async (url: string | URL | Request) => {
        fetchedUrls.push(String(url));
        return new Response(pdfBytes, { status: 200, headers: { "content-type": "application/pdf" } });
      }) as unknown as typeof fetch,
    },
  });
  assert.equal(dlRes.raw().status, 200);
  assert.equal(fetchedUrls[0], "https://www.sebi.gov.in/sebi_data/tenderfiles/nov-2026/1795003209250.pdf");
});

test("GET /api/rfps?strongFit=true filters to MSP_PARTNER_COSELL/DIRECT_BID with fit_score >= 70 matching partnerAndHighFit KPI", async () => {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const mockPool = {
    async query(sql: string, params: unknown[] = []) {
      queries.push({ sql, params });
      if (sql.includes("active_open")) {
        return {
          rows: [{ active_open: 2, closing_soon_7d: 1, late_discovery_closing_soon: 0, primary_verified: 1, partner_and_high_fit: 1 }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;

  const listReq = makeReq("GET", "/api/rfps?strongFit=true");
  const listRes = makeRes();
  await handleRfpRoutes({
    request: listReq.req,
    response: listRes.res,
    url: listReq.url,
    ownerOid: memberActor.oid,
    actor: memberActor,
    pool: mockPool,
  });
  assert.equal(listRes.raw().status, 200);
  const feedQ = queries.find((q) => q.sql.includes("FROM rfp_opportunities o") && q.sql.includes("LIMIT"));
  assert.ok(feedQ);
  assert.ok(feedQ.sql.includes("o.fit_route IN ('MSP_PARTNER_COSELL', 'DIRECT_BID')"));
  assert.ok(feedQ.sql.includes("o.fit_score >= 70"));
});
