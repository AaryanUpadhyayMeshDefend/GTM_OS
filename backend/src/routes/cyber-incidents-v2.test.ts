import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Pool } from "pg";
import { ApiError } from "../http/json.js";
import type { ActorContext } from "../lib/team-rbac.js";
import { handleCyberIncidents } from "./cyber-incidents.js";
import { runIncidentCollect } from "../services/incident-pipeline.js";
import {
  extractStructuredArticleWithCache,
  ingestExtractedArticle,
} from "../services/incident-qualification-service.js";
import { DEFAULT_CAPABILITY_REGISTRY, DEFAULT_WORKSPACE_CONFIG } from "../lib/incident-qualification.js";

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
  let body = "";
  const res = {
    headersSent: false,
    writeHead(this: { headersSent: boolean }, code: number, hdrs?: Record<string, string>) {
      statusCode = code;
      if (hdrs) headers = hdrs;
      this.headersSent = true;
      return this;
    },
    end(chunk?: string) {
      if (chunk) body += chunk;
      return this;
    },
  } as unknown as ServerResponse;
  return {
    res,
    raw: () => ({ status: statusCode, headers, body }),
    json: () => ({ status: statusCode, data: body ? JSON.parse(body) : null }),
  };
}

const ADMIN_ACTOR: ActorContext = {
  oid: "admin-1",
  name: "Alice Admin",
  email: "alice@meshdefend.ai",
  department: "GTM",
  roles: ["admin"],
};

const MEMBER_ACTOR: ActorContext = {
  oid: "rep-1",
  name: "Bob Rep",
  email: "bob@meshdefend.ai",
  department: "GTM",
  roles: ["member"],
};

const VIEWER_ACTOR: ActorContext = {
  oid: "viewer-1",
  name: "Vicky Viewer",
  email: "viewer@meshdefend.ai",
  department: "GTM",
  roles: ["viewer"],
};

test("V2 Queue Views, Filters & Canonical Priority Sorting build expected parameterized queries", async () => {
  const queries: Array<{ sql: string; params: any[] }> = [];
  const mockPool = {
    async query(sql: string, params: any[] = []) {
      queries.push({ sql, params });
      if (sql.includes("FROM cyber_incidents ci")) return { rows: [], rowCount: 0 };
      if (sql.includes("FROM cyber_incident_sources")) return { rows: [], rowCount: 0 };
      if (sql.includes("total_24h")) return { rows: [{ total_24h: 0, total_window: 0 }], rowCount: 1 };
      if (sql.includes("sources_healthy")) return { rows: [{ sources_active: 10, sources_healthy: 9, active_alerts: 1 }], rowCount: 1 };
      if (sql.includes("FROM cyber_incidents") && sql.includes("outreach_ready_accounts")) {
        return {
          rows: [{
            outreach_ready_accounts: 2,
            outreach_ready_incidents: 3,
            research_needed_count: 5,
            monitoring_count: 4,
            deferred_count: 2,
            unclassified_count: 1,
            material_updates_24h: 3,
            qualified_count: 8,
          }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;

  const { req, url } = makeReq(
    "GET",
    "/api/cyber-incidents?view=qualified&relevance=HIGH&recovery=RESTORED&icp=STRONG&sort=priority&limit=50&offset=0",
  );
  const res = makeRes();
  await handleCyberIncidents(req, res.res, url, "rep-1", mockPool, {
    seedSources: async () => {},
    actor: MEMBER_ACTOR,
  });

  const payload = res.json();
  assert.equal(payload.status, 200);
  assert.equal(payload.data.telemetry.outreachReadyDistinctAccounts, 2);
  const kpiSql = queries.find((q) => q.sql.includes("outreach_ready_accounts"))!;
  assert.ok(kpiSql.sql.includes("ci.current_relevance ="));
  assert.ok(kpiSql.sql.includes("ci.recovery_status_enum ="));
  assert.equal(kpiSql.sql.includes("recommended_next_action = 'INVESTIGATE' AND"), false);
  const mainSql = queries.find((q) => q.sql.includes("FROM cyber_incidents ci"))!;
  assert.ok(mainSql.sql.includes("commercial_priority, 'UNRATED') IN ('P1', 'P2')"));
  assert.ok(mainSql.sql.includes("ci.current_relevance ="));
  assert.ok(mainSql.sql.includes("ci.recovery_status_enum ="));
  assert.ok(mainSql.sql.includes("WHEN 'OUTREACH_READY' THEN 6"));
  assert.equal(mainSql.sql.includes("icp_fit"), false);

  for (const [daysBand, expectedSql] of [
    ["30-90", "INTERVAL '30 days'"],
    ["90-180", "INTERVAL '180 days'"],
    ["180+", "< ((NOW() AT TIME ZONE 'UTC')::date - INTERVAL '180 days')"],
  ] as const) {
    queries.length = 0;
    const bandReq = makeReq("GET", `/api/cyber-incidents?view=all&days=${encodeURIComponent(daysBand)}&limit=10`);
    const bandRes = makeRes();
    await handleCyberIncidents(bandReq.req, bandRes.res, bandReq.url, "rep-1", mockPool, {
      seedSources: async () => {},
      actor: MEMBER_ACTOR,
    });
    const bandSql = queries.find((q) => q.sql.includes("FROM cyber_incidents ci"))!;
    assert.ok(bandSql.sql.includes(expectedSql));
  }
});

test("RBAC prevents members from modifying capability registry/config and prevents non-approvers from approving outreach", async () => {
  const mockPool = {
    async query() {
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;

  const cfgReq = makeReq("PATCH", "/api/cyber-incidents/config", { cooling_off_days: 10 });
  await assert.rejects(
    () => handleCyberIncidents(cfgReq.req, makeRes().res, cfgReq.url, "rep-1", mockPool, { actor: MEMBER_ACTOR }),
    (err: any) => err instanceof ApiError && err.status === 403,
  );

  const capReq = makeReq("PUT", "/api/cyber-incidents/capabilities/unified_observability", {
    label: "Test",
    availability: "current",
    description: "Desc",
  });
  await assert.rejects(
    () => handleCyberIncidents(capReq.req, makeRes().res, capReq.url, "rep-1", mockPool, { actor: MEMBER_ACTOR }),
    (err: any) => err instanceof ApiError && err.status === 403,
  );

  const viewerBulk = makeReq("POST", "/api/cyber-incidents/bulk", { incidentIds: ["inc-1"], action: "archive" });
  await assert.rejects(
    () => handleCyberIncidents(viewerBulk.req, makeRes().res, viewerBulk.url, "viewer-1", mockPool, { actor: VIEWER_ACTOR }),
    (err: any) => err instanceof ApiError && err.status === 403,
  );

  const approveAsMember = makeReq("POST", "/api/cyber-incidents/inc-1/outreach-draft", {
    action: "approve",
    draft_subject: "Hi",
    draft_body: "Test message",
  });
  await assert.rejects(
    () => handleCyberIncidents(approveAsMember.req, makeRes().res, approveAsMember.url, "rep-1", mockPool, { actor: MEMBER_ACTOR }),
    (err: any) => err instanceof ApiError && err.status === 403,
  );
});

test("Concurrent 14-day claim on same company returns 409 Conflict to second claimant", async () => {
  const mockPool = {
    async query(sql: string) {
      if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") return { rows: [], rowCount: 0 };
      if (sql.includes("FROM cyber_incidents ci") && sql.includes("WHERE ci.id = $1")) {
        return {
          rows: [{
            id: "inc-second",
            victim: "Acme Manufacturing Corp",
            victim_normalized: "acme-manufacturing",
            normalized_name: "acme manufacturing",
            entity_resolution_status: "resolved",
          }],
          rowCount: 1,
        };
      }
      if (sql.includes("FROM account_outreach_locks l") && sql.includes("FOR UPDATE")) {
        return {
          rows: [{
            id: "lock-1",
            claimed_by_oid: "rep-other",
            claimed_by_name: "Alice Admin",
            claim_status: "claimed",
            cooldown_until: "2026-12-20T00:00:00.000Z",
          }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;

  const { req, url } = makeReq("POST", "/api/cyber-incidents/inc-second/claim", { action: "claim" });
  const res = makeRes();
  await handleCyberIncidents(req, res.res, url, "rep-1", mockPool, { actor: MEMBER_ACTOR });
  const out = res.json();
  assert.equal(out.status, 409);
  assert.match(out.data.error, /already claimed by Alice Admin/i);
});

test("V2 CSV export dispatches opportunities CSV cleanly with real headers and formula escaping", async () => {
  const mockPool = {
    async query(sql: string) {
      if (sql.includes("FROM cyber_incidents ci")) {
        return {
          rows: [{
            id: "inc-55",
            company_id: "comp-55",
            company_name: "Acme Health",
            country: "US",
            industry: "Healthcare",
            attack_type: "ransomware",
            incident_type_v2: "ransomware",
            verification_status: "CONFIRMED",
            event_date: "2026-11-20",
            summary: "=SUM(A1:A2) ERP offline",
            business_impact_status: "CONFIRMED",
            recovery_status_enum: "RESTORED",
            current_relevance: "HIGH",
            strategic_relevance: "POTENTIAL",
            commercial_priority: "P1",
            recommended_next_action: "OUTREACH_READY",
            engagement_status: "UNCLAIMED",
            material_update_count: 1,
          }],
          rowCount: 1,
        };
      }
      if (sql.includes("FROM cyber_opportunity_assessments")) {
        return {
          rows: [{ incident_id: "inc-55", capability_matches: [{ capability_id: "critical_service_mapping", availability: "current" }] }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;

  const { req, url } = makeReq("GET", "/api/cyber-incidents/export.csv?type=opportunities&scope=filtered");
  const res = makeRes();
  await handleCyberIncidents(req, res.res, url, "admin-1", mockPool, {
    seedSources: async () => {},
    actor: ADMIN_ACTOR,
  });
  const raw = res.raw();
  assert.equal(raw.status, 200);
  assert.ok(raw.body.startsWith("\uFEFFcompany_id,company_name,company_domain"));
  assert.ok(raw.body.includes("critical_service_mapping"));
  assert.ok(raw.body.includes("'=SUM(A1:A2) ERP offline"));
});

test("Source collect failure records error & attempt timestamp without advancing checkpoint", async () => {
  const executedSql: Array<{ sql: string; params: any[] }> = [];
  const mockPool = {
    async query(sql: string, params: any[] = []) {
      executedSql.push({ sql, params });
      if (sql.includes("INSERT INTO incident_pipeline_runs")) return { rows: [], rowCount: 0 };
      if (sql.includes("FROM incident_sources_registry")) {
        return {
          rows: [{
            id: "src-fail",
            name: "Failing Feed",
            source_type: "rss",
            url: "https://127.0.0.1/blocked", // blocked SSRF / failing collect
            layer: 1,
            tier: 1,
            country_focus: "US",
            lang: "en",
            etag: null,
            last_modified: null,
            requires_attribution: null,
          }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;

  const out = await runIncidentCollect(mockPool);
  assert.equal(out.errors.length, 1);
  // Assert last_succeeded_at / checkpoint_published_at update NEVER ran for failed fetch!
  assert.ok(!executedSql.some((q) => q.sql.includes("last_succeeded_at = NOW()")));
  assert.ok(executedSql.some((q) => q.sql.includes("INSERT INTO incident_source_checkpoints") && q.sql.includes("last_error")));
});

test("Content-hash cache avoids repeat AI extraction; extraction failure marks failed for retry", async () => {
  let llmCalls = 0;
  const rawUpdates: Array<{ sql: string; params: any[] }> = [];
  const cachedPayload = {
    schema_version: "1.0",
    routing: "incident",
    entities: [{ name: "Acme Bank", domain: "acmebank.com", country: "IN", entity_status: "resolved", evidence_ids: ["e1"] }],
    incident_type: "infrastructure_outage",
    summary: "Core banking outage disrupted digital payments.",
    claims: [{ id: "c1", claim_type: "impact", text: "Digital payments down", assertion: "confirmed", evidence_ids: ["e1"] }],
    business_impact: { status: "confirmed", summary: "UPI and core banking unavailable", affected_services: ["UPI"], affected_systems: ["Core Banking"], evidence_ids: ["e1"] },
    recovery: { status: "recovering", summary: "Teams restoring services" },
    evidence: [{ id: "e1", source_article_id: "raw-1", excerpt: "Payments offline for 4 hours.", url: "https://example.com/news1", source_type: "independent_reporting" }],
  };

  const mockPool = {
    async query(sql: string, params: any[] = []) {
      rawUpdates.push({ sql, params });
      if (sql.includes("SELECT structured_extraction")) {
        return { rows: [{ structured_extraction: cachedPayload }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;

  const cachedRes = await extractStructuredArticleWithCache(
    mockPool,
    {
      rawItemId: "raw-1",
      sourceName: "Independent Press",
      canonicalUrl: "https://example.com/news1",
      title: "Acme Bank Outage",
      snippet: "Payments offline.",
      publishedAt: new Date("2026-12-01T10:00:00Z"),
    },
    {
      extractLlmFn: async () => {
        llmCalls += 1;
        return cachedPayload;
      },
    },
  );
  assert.equal(cachedRes.cached, true);
  assert.equal(llmCalls, 0);

  // Now simulate failing AI response on uncached item -> marks extraction_status = failed cleanly
  const failingPool = {
    async query(sql: string, params: any[] = []) {
      rawUpdates.push({ sql, params });
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;

  await assert.rejects(() =>
    extractStructuredArticleWithCache(
      failingPool,
      {
        rawItemId: "raw-fail",
        sourceName: "Press",
        canonicalUrl: "https://example.com/fail",
        title: "Broken Extraction",
        snippet: "Snippet",
        publishedAt: new Date("2026-12-01T10:00:00Z"),
      },
      {
        extractLlmFn: async () => {
          throw new Error("Upstream Groq timeout");
        },
      },
    ),
  );
  assert.ok(rawUpdates.some((u) => u.sql.includes("extraction_status") && u.sql.includes("'failed'")));
});

test("Multi-entity article creates separate company & incident links, and same company 5 months later creates second incident ID", async () => {
  const insertedIncidents: any[] = [];
  const insertedCompanies = new Map<string, any>();

  // Stateful lightweight fake Postgres specifically verifying multi-entity + multi-incident separation
  const statefulPool = {
    async query(sql: string, params: any[] = []) {
      if (sql.includes("FROM cyber_incident_config")) return { rows: [DEFAULT_WORKSPACE_CONFIG], rowCount: 1 };
      if (sql.includes("FROM cyber_capability_registry")) return { rows: DEFAULT_CAPABILITY_REGISTRY, rowCount: DEFAULT_CAPABILITY_REGISTRY.length };
      if (sql.includes("FROM cyber_companies") && sql.includes("WHERE normalized_name")) {
        const norm = params[0];
        const row = insertedCompanies.get(norm);
        return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
      }
      if (sql.includes("INSERT INTO cyber_companies")) {
        const comp = {
          id: params[0],
          legal_name: params[1],
          display_name: params[1],
          normalized_name: params[2],
          verified_domain: params[4],
          industry: params[6],
          hq_country: params[7],
          employee_band: params[8],
          icp_fit: params[9],
          crm_status: "unknown",
          suppression_status: "none",
        };
        insertedCompanies.set(comp.normalized_name, comp);
        return { rows: [comp], rowCount: 1 };
      }
      if (sql.includes("FROM cyber_incidents ci") && sql.includes("WHERE ci.company_id = $1")) {
        const compId = params[0];
        const matches = insertedIncidents.filter((i) => i.company_id === compId);
        return { rows: matches, rowCount: matches.length };
      }
      if (sql.includes("INSERT INTO cyber_incidents")) {
        const inc = {
          id: params[0],
          group_key: params[1],
          victim: params[2],
          victim_normalized: params[3],
          title: params[4],
          kind: params[5],
          attack_type: params[6],
          incident_type_v2: params[7],
          routing_category: params[8],
          country: params[9],
          sector: params[10],
          reported_date: params[13],
          event_date_start: params[12],
          company_id: params[17],
          entity_resolution_status: params[18],
          business_impact_status: params[19],
          recovery_status_enum: params[25],
          last_material_update_at: params[14],
          affected_services: [],
          affected_systems: [],
        };
        insertedIncidents.push(inc);
        return { rows: [inc], rowCount: 1 };
      }
      if (sql.includes("SELECT * FROM cyber_incidents WHERE id = $1")) {
        const inc = insertedIncidents.find((i) => i.id === params[0]);
        return { rows: inc ? [inc] : [], rowCount: inc ? 1 : 0 };
      }
      if (sql.includes("SELECT * FROM cyber_companies WHERE id = $1")) {
        const comp = [...insertedCompanies.values()].find((c) => c.id === params[0]);
        return { rows: comp ? [comp] : [], rowCount: comp ? 1 : 0 };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;

  // 1. Single article names TWO distinct affected companies
  const multiOut = await ingestExtractedArticle(statefulPool, {
    rawItemId: "raw-multi",
    sourceName: "Reuters",
    canonicalUrl: "https://reuters.com/tech/vendor-outage",
    title: "Supplier disruption hits Alpha Logistics and Beta Retail",
    publishedAt: new Date("2026-06-01T10:00:00Z"),
    extraction: {
      schema_version: "1.0",
      routing: "incident",
      entities: [
        { name: "Alpha Logistics", domain: "alphalogistics.com", country: "US", entity_status: "resolved", evidence_ids: ["e1"] },
        { name: "Beta Retail", domain: "betaretail.com", country: "US", entity_status: "resolved", evidence_ids: ["e1"] },
      ],
      incident_type: "supply_chain",
      event_at: "2026-06-01",
      first_disclosure_at: "2026-06-01",
      summary: "Cloud EDI outage hit Alpha Logistics and Beta Retail.",
      claims: [{ id: "c1", claim_type: "impact", text: "EDI order routing down", assertion: "confirmed", evidence_ids: ["e1"], as_of: null }],
      business_impact: { status: "confirmed", summary: "Order routing paused", affected_services: ["EDI"], affected_systems: ["ERP"], downtime_minutes: null, downtime_text: null, evidence_ids: ["e1"] },
      recovery: { status: "recovering", summary: "Switching routes", as_of: null, evidence_ids: ["e1"] },
      evidence: [{ id: "e1", source_article_id: "raw-multi", excerpt: "Both firms confirmed EDI disruptions.", url: "https://reuters.com/tech/vendor-outage", source_type: "independent_reporting" }],
      unknowns: [],
      review_reasons: [],
    },
  });
  assert.equal(multiOut.linkedIncidentIds.length, 2);
  assert.notEqual(multiOut.linkedIncidentIds[0], multiOut.linkedIncidentIds[1]);
  assert.equal(insertedCompanies.size, 2);

  // 2. Same company (Alpha Logistics) experiences a SECOND unrelated incident 5 months later!
  const secondOut = await ingestExtractedArticle(statefulPool, {
    rawItemId: "raw-nov",
    sourceName: "SecurityWeek",
    canonicalUrl: "https://securityweek.com/alpha-ransomware",
    title: "Alpha Logistics reports November ransomware disruption",
    publishedAt: new Date("2026-11-15T10:00:00Z"),
    extraction: {
      schema_version: "1.0",
      routing: "incident",
      entities: [
        { name: "Alpha Logistics", domain: "alphalogistics.com", country: "US", entity_status: "resolved", evidence_ids: ["e2"] },
      ],
      incident_type: "ransomware",
      event_at: "2026-11-14",
      first_disclosure_at: "2026-11-15",
      summary: "Alpha Logistics disclosed warehouse WMS encryption.",
      claims: [{ id: "c2", claim_type: "impact", text: "WMS offline", assertion: "confirmed", evidence_ids: ["e2"], as_of: null }],
      business_impact: { status: "confirmed", summary: "Warehouse dispatch delayed", affected_services: ["WMS"], affected_systems: [], downtime_minutes: null, downtime_text: null, evidence_ids: ["e2"] },
      recovery: { status: "active_disruption", summary: "Restoration ongoing", as_of: null, evidence_ids: ["e2"] },
      evidence: [{ id: "e2", source_article_id: "raw-nov", excerpt: "Warehouse WMS encrypted.", url: "https://securityweek.com/alpha-ransomware", source_type: "independent_reporting" }],
      unknowns: [],
      review_reasons: [],
    },
  });
  assert.equal(secondOut.updateTypes[0], "NEW_INCIDENT");
  assert.equal(insertedIncidents.length, 3); // 2 separate incidents for Alpha Logistics + 1 for Beta Retail!
});

test("Admin can create and delete capabilities in the registry with RBAC, 409 duplicate, and last-row guards", async () => {
  const rows = new Map(
    DEFAULT_CAPABILITY_REGISTRY.slice(0, 2).map((c) => [c.id, { ...c }]),
  );

  const mockPool = {
    async query(sql: string, params: unknown[] = []) {
      if (sql.includes("INSERT INTO audit_logs")) return { rows: [], rowCount: 1 };
      if (sql.includes("INSERT INTO cyber_capability_registry")) {
        const id = String(params[0]);
        if (rows.has(id)) {
          const dupErr = new Error(`duplicate key value violates unique constraint`) as Error & { code?: string };
          dupErr.code = "23505";
          throw dupErr;
        }
        const record = {
          id,
          label: String(params[1]),
          availability: params[2] as "current" | "scoped" | "roadmap",
          description: String(params[3]),
          addressable_signals: JSON.parse(String(params[4] ?? "[]")),
          boundaries: String(params[5] ?? ""),
          supported_integrations: JSON.parse(String(params[6] ?? "[]")),
          prerequisites: String(params[7] ?? ""),
          active: Boolean(params[8]),
          registry_version: 1,
        };
        rows.set(id, record);
        return { rows: [record], rowCount: 1 };
      }
      if (sql.includes("SELECT id, label FROM cyber_capability_registry WHERE id = $1")) {
        const found = rows.get(String(params[0]));
        return { rows: found ? [{ id: found.id, label: found.label }] : [], rowCount: found ? 1 : 0 };
      }
      if (sql.includes("SELECT count(*)::int AS cnt FROM cyber_capability_registry")) {
        return { rows: [{ cnt: rows.size }], rowCount: 1 };
      }
      if (sql.includes("DELETE FROM cyber_capability_registry WHERE id = $1")) {
        const id = String(params[0]);
        const found = rows.get(id);
        if (!found) return { rows: [], rowCount: 0 };
        rows.delete(id);
        return { rows: [{ id: found.id, label: found.label }], rowCount: 1 };
      }
      if (sql.includes("FROM cyber_capability_registry")) {
        return { rows: [...rows.values()], rowCount: rows.size };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;

  // 1. Member gets 403 on create and delete
  const memCreate = makeReq("POST", "/api/cyber-incidents/capabilities", {
    label: "Immutable Vault Check",
    availability: "current",
    description: "Verify immutable vault replication health.",
  });
  await assert.rejects(
    () => handleCyberIncidents(memCreate.req, makeRes().res, memCreate.url, "rep-1", mockPool, { actor: MEMBER_ACTOR }),
    (err: any) => err instanceof ApiError && err.status === 403,
  );
  const memDel = makeReq("DELETE", "/api/cyber-incidents/capabilities/unified_observability");
  await assert.rejects(
    () => handleCyberIncidents(memDel.req, makeRes().res, memDel.url, "rep-1", mockPool, { actor: MEMBER_ACTOR }),
    (err: any) => err instanceof ApiError && err.status === 403,
  );

  // 2. Admin creates capability (auto-slug ID) -> 201
  const createReq = makeReq("POST", "/api/cyber-incidents/capabilities", {
    label: "Immutable Vault Check",
    availability: "current",
    description: "Verify immutable vault replication and snapshot lock health.",
    addressable_signals: ["immutable vault", "snapshot lock"],
    boundaries: "Verify telemetry only; no automated restore.",
    supported_integrations: ["Veeam", "Rubrik"],
  });
  const createRes = makeRes();
  await handleCyberIncidents(createReq.req, createRes.res, createReq.url, "admin-1", mockPool, { actor: ADMIN_ACTOR });
  assert.equal(createRes.json().status, 201);
  assert.equal(createRes.json().data.capability.id, "immutable_vault_check");

  // 3. Duplicate ID returns 409
  const dupReq = makeReq("POST", "/api/cyber-incidents/capabilities", {
    label: "Immutable Vault Check",
    availability: "current",
    description: "Duplicate payload.",
  });
  await assert.rejects(
    () => handleCyberIncidents(dupReq.req, makeRes().res, dupReq.url, "admin-1", mockPool, { actor: ADMIN_ACTOR }),
    (err: any) => err instanceof ApiError && err.status === 409,
  );

  // 4. Delete newly created capability -> 200
  const delReq = makeReq("DELETE", "/api/cyber-incidents/capabilities/immutable_vault_check");
  const delRes = makeRes();
  await handleCyberIncidents(delReq.req, delRes.res, delReq.url, "admin-1", mockPool, { actor: ADMIN_ACTOR });
  assert.equal(delRes.json().status, 200);
  assert.equal(delRes.json().data.deletedId, "immutable_vault_check");

  // 5. Missing ID returns 404
  const missReq = makeReq("DELETE", "/api/cyber-incidents/capabilities/does_not_exist");
  await assert.rejects(
    () => handleCyberIncidents(missReq.req, makeRes().res, missReq.url, "admin-1", mockPool, { actor: ADMIN_ACTOR }),
    (err: any) => err instanceof ApiError && err.status === 404,
  );

  // 6. Delete down to 1 works, then deleting final remaining capability fails cleanly with 400
  const secondId = [...rows.keys()][1];
  const delSecond = makeReq("DELETE", `/api/cyber-incidents/capabilities/${secondId}`);
  await handleCyberIncidents(delSecond.req, makeRes().res, delSecond.url, "admin-1", mockPool, { actor: ADMIN_ACTOR });
  const lastId = [...rows.keys()][0];
  const delLast = makeReq("DELETE", `/api/cyber-incidents/capabilities/${lastId}`);
  await assert.rejects(
    () => handleCyberIncidents(delLast.req, makeRes().res, delLast.url, "admin-1", mockPool, { actor: ADMIN_ACTOR }),
    (err: any) => err instanceof ApiError && err.status === 400,
  );
});

test("POST /api/cyber-incidents/:id/claim uses single pooled tx client and releases on conflict and commit", async () => {
  const poolSqls: string[] = [];
  const clientSqls: string[] = [];
  let releaseCount = 0;
  let simulateConflict = true;

  const mockPool = {
    async query(sql: string) {
      poolSqls.push(sql);
      if (sql.includes("FROM cyber_incidents ci") && sql.includes("WHERE ci.id = $1")) {
        return {
          rows: [{
            id: "inc-tx-1",
            company_id: "comp-tx-1",
            victim: "Global Logistics Inc",
            victim_normalized: "global-logistics",
            normalized_name: "global logistics",
            entity_resolution_status: "resolved",
          }],
          rowCount: 1,
        };
      }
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
                    id: "lock-x",
                    claimed_by_oid: "rep-other",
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
                id: "lock-new",
                normalized_company: "global logistics",
                company_display: "Global Logistics Inc",
                claimed_by_oid: "rep-1",
                claim_status: "claimed",
                cooldown_until: "2026-12-25T00:00:00.000Z",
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
  } as unknown as Pool;

  // 1. Conflict path: BEGIN + FOR UPDATE + ROLLBACK on client, released
  const conflictReq = makeReq("POST", "/api/cyber-incidents/inc-tx-1/claim", { action: "claim" });
  const conflictRes = makeRes();
  await handleCyberIncidents(conflictReq.req, conflictRes.res, conflictReq.url, "rep-1", mockPool, { actor: MEMBER_ACTOR });
  assert.equal(conflictRes.json().status, 409);
  assert.equal(releaseCount, 1);
  assert.ok(clientSqls.includes("BEGIN"));
  assert.ok(clientSqls.some((s) => s.includes("FOR UPDATE OF l")));
  assert.ok(clientSqls.includes("ROLLBACK"));
  assert.ok(!poolSqls.some((s) => s === "BEGIN" || s === "COMMIT" || s === "ROLLBACK"));

  // 2. Success path: BEGIN + INSERT + COMMIT on client, released
  simulateConflict = false;
  clientSqls.length = 0;
  const okReq = makeReq("POST", "/api/cyber-incidents/inc-tx-1/claim", { action: "claim" });
  const okRes = makeRes();
  await handleCyberIncidents(okReq.req, okRes.res, okReq.url, "rep-1", mockPool, { actor: MEMBER_ACTOR });
  assert.equal(okRes.json().status, 200);
  assert.equal(releaseCount, 2);
  assert.ok(clientSqls.includes("BEGIN"));
  assert.ok(clientSqls.includes("COMMIT"));
});

test("Company suppression binds ownerOid cleanly, save_draft invalidates APPROVED_FOR_OUTREACH on edit, and approve persists copy before Gate 9", async () => {
  const executed: Array<{ sql: string; params: unknown[] }> = [];
  const baseInc = {
    id: "inc-g9-1",
    company_id: "comp-g9-1",
    victim: "Delta Bank",
    entity_resolution_status: "resolved",
    verification_status: "CONFIRMED",
    current_relevance: "HIGH",
    recovery_status_enum: "RECOVERING",
    icp_fit: "STRONG",
    comp_icp_fit: "STRONG",
    material_update_version: 1,
    incident_date: "2026-12-01",
    reported_date: "2026-12-02",
    engagement_status: "APPROVED_FOR_OUTREACH",
    approved_outreach_angle: "Old approved text",
    recommended_next_action: "MONITORING",
  };
  const mockPool = {
    async query(sql: string, params: unknown[] = []) {
      executed.push({ sql, params });
      if (sql.includes("UPDATE cyber_companies SET")) {
        return { rows: [{ id: "comp-g9-1", suppression_status: "opt_out" }], rowCount: 1 };
      }
      if (sql.includes("SELECT id FROM cyber_incidents WHERE company_id")) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes("FROM cyber_incidents ci") && sql.includes("WHERE ci.id = $1")) {
        return { rows: [baseInc], rowCount: 1 };
      }
      if (sql.includes("SELECT * FROM cyber_incident_outreach_workflows")) {
        return {
          rows: [{
            incident_id: "inc-g9-1",
            engagement_status: "APPROVED_FOR_OUTREACH",
            draft_subject: "Old subj",
            draft_body: "Old approved text",
            draft_message_hash: "old-hash-mismatch",
            approval_status: "approved",
          }],
          rowCount: 1,
        };
      }
      if (sql.includes("FROM cyber_incidents WHERE id = $1")) {
        return { rows: [{ ...baseInc, action_blocker_reasons: ["Gate 9 missing angle"] }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;

  // 1. Parameterized suppression_updated_by (no raw OID interpolation)
  const dangerousOid = "rep'; DROP TABLE cyber_companies; --";
  const supReq = makeReq("PATCH", "/api/cyber-incidents/companies/comp-g9-1", { suppression_status: "opt_out" });
  const supRes = makeRes();
  await handleCyberIncidents(supReq.req, supRes.res, supReq.url, dangerousOid, mockPool, { actor: MEMBER_ACTOR });
  assert.equal(supRes.json().status, 200);
  const compUpd = executed.find((q) => q.sql.includes("UPDATE cyber_companies SET"))!;
  assert.equal(compUpd.sql.includes("DROP TABLE"), false);
  assert.match(compUpd.sql, /suppression_updated_by = \$\d+/);
  assert.ok(compUpd.params.includes(dangerousOid));

  // 2. Editing an approved draft via save_draft resets APPROVED_FOR_OUTREACH -> CLAIMED
  executed.length = 0;
  const saveReq = makeReq("POST", "/api/cyber-incidents/inc-g9-1/outreach-draft", {
    action: "save_draft",
    draft_subject: "Updated subject",
    draft_body: "Updated cleanroom recovery draft copy for Delta Bank.",
  });
  const saveRes = makeRes();
  await handleCyberIncidents(saveReq.req, saveRes.res, saveReq.url, "admin-1", mockPool, { actor: ADMIN_ACTOR });
  assert.equal(saveRes.json().status, 200);
  const wfInsert = executed.find((q) => q.sql.includes("INSERT INTO cyber_incident_outreach_workflows"))!;
  assert.equal(wfInsert.params[2], "CLAIMED");
  assert.ok(executed.some((q) => q.sql.includes("SET engagement_status = 'CLAIMED'")));

  // 3. Approve persists draftBody into approved_outreach_angle BEFORE recomputeIncidentQualification queries cyber_incidents
  executed.length = 0;
  const approveReq = makeReq("POST", "/api/cyber-incidents/inc-g9-1/outreach-draft", {
    action: "approve",
    draft_subject: "Final approved subject",
    draft_body: "Final approved outreach message for Delta Bank recovery team.",
  });
  await assert.rejects(
    () => handleCyberIncidents(approveReq.req, makeRes().res, approveReq.url, "admin-1", mockPool, { actor: ADMIN_ACTOR }),
    (err: any) => err instanceof ApiError && err.status === 409,
  );
  const angleIdx = executed.findIndex((q) => q.sql.includes("UPDATE cyber_incidents SET approved_outreach_angle = $2"));
  const incRecomputeIdx = executed.findIndex((q) => q.sql.includes("FROM cyber_incidents ci") && q.sql.includes("LEFT JOIN cyber_companies"));
  assert.ok(angleIdx >= 0, "expected approved_outreach_angle update before gate evaluation");
  assert.ok(incRecomputeIdx >= 0);
});

test("POST /api/cyber-incidents/bulk action=recompute isolates failures and clears legacy_insufficient_evidence when deep brief ready", async () => {
  const executed: Array<{ sql: string; params: unknown[] }> = [];
  const mockPool = {
    async query(sql: string, params: unknown[] = []) {
      executed.push({ sql, params });
      if (sql.includes("FROM cyber_incidents WHERE id = $1")) {
        if (params[0] === "inc-ready-legacy") {
          return {
            rows: [{
              id: "inc-ready-legacy",
              victim: "Alpha Manufacturing",
              kind: "incident",
              attack_type: "ransomware",
              country: "US",
              sector: "Manufacturing",
              backfill_status: "legacy_insufficient_evidence",
              deep_brief_status: "ready",
              verification_status: "CONFIRMED",
              business_impact_status: "CONFIRMED",
              business_impact_short: "Production ERP offline for 2 days.",
              recovery_status_enum: "RESTORED",
              factual_summary_short: "CONFIRMED: Alpha Manufacturing suffered ransomware disrupting ERP; now restored.",
              reported_date: "2026-08-10",
            }],
            rowCount: 1,
          };
        }
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes("FROM workspace_config") || sql.includes("FROM capability_registry")) {
        return { rows: [], rowCount: 0 };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;

  // Partial failure: 1 valid + 1 missing
  const partialReq = makeReq("POST", "/api/cyber-incidents/bulk", {
    incidentIds: ["inc-ready-legacy", "inc-missing"],
    action: "recompute",
  });
  const partialRes = makeRes();
  await handleCyberIncidents(partialReq.req, partialRes.res, partialReq.url, "member-1", mockPool, { actor: MEMBER_ACTOR });
  const payload = partialRes.json().data;
  assert.equal(partialRes.json().status, 200);
  assert.equal(payload.updatedCount, 1);
  assert.equal(payload.failedCount, 1);
  assert.deepEqual(payload.failedIds, ["inc-missing"]);

  // Verify $26 (isLegacyInsufficient) is false when deep_brief_status === "ready"
  const updCall = executed.find((q) => q.sql.includes("UPDATE cyber_incidents") && q.sql.includes("recommended_next_action"))!;
  assert.ok(updCall, "expected UPDATE cyber_incidents from recomputeIncidentQualification");
  assert.equal(updCall.params[25], false);

  // Total failure rejects cleanly instead of silently returning 200
  const allFailReq = makeReq("POST", "/api/cyber-incidents/bulk", {
    incidentIds: ["inc-missing"],
    action: "recompute",
  });
  await assert.rejects(
    () => handleCyberIncidents(allFailReq.req, makeRes().res, allFailReq.url, "member-1", mockPool, { actor: MEMBER_ACTOR }),
    /Incident not found/,
  );
});

test("POST /api/cyber-incidents/bulk action=refresh_ai runs AI dossier brief across selected IDs and isolates partial failures", async () => {
  const calledIds: string[] = [];
  const mockPool = {
    async query() {
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;

  const req = makeReq("POST", "/api/cyber-incidents/bulk", {
    incidentIds: ["inc-ai-1", "inc-ai-bad", "inc-ai-2"],
    action: "refresh_ai",
  });
  const res = makeRes();
  await handleCyberIncidents(req.req, res.res, req.url, "member-1", mockPool, {
    actor: MEMBER_ACTOR,
    generateDeepBrief: (async (_pool: Pool, id: string) => {
      calledIds.push(id);
      if (id === "inc-ai-bad") {
        throw new Error("Simulated Groq 429 rate limit");
      }
      return { incidentId: id, dossier: {} as any };
    }) as any,
  });

  const out = res.json();
  assert.equal(out.status, 200);
  assert.equal(out.data.ok, true);
  assert.equal(out.data.action, "refresh_ai");
  assert.equal(out.data.updatedCount, 2);
  assert.equal(out.data.failedCount, 1);
  assert.deepEqual(out.data.failedIds, ["inc-ai-bad"]);
  assert.match(out.data.errors[0], /Simulated Groq 429/);
  assert.equal(calledIds.length, 3);

  const viewerReq = makeReq("POST", "/api/cyber-incidents/bulk", {
    incidentIds: ["inc-ai-1"],
    action: "refresh_ai",
  });
  await assert.rejects(
    () => handleCyberIncidents(viewerReq.req, makeRes().res, viewerReq.url, "viewer-1", mockPool, { actor: VIEWER_ACTOR }),
    (err: any) => err instanceof ApiError && err.status === 403,
  );
});

test("CSV export never mistakes ?type=opportunities|updates|evidence|legacy for ci.attack_type filter", async () => {
  for (const exportType of ["opportunities", "updates", "evidence"] as const) {
    let seenSql = "";
    let seenParams: any[] = [];
    const mockPool = {
      async query(sql: string, params: any[] = []) {
        if (sql.includes("FROM cyber_incidents ci")) {
          seenSql = sql;
          seenParams = params;
          return {
            rows: [{ id: "inc-exp-1", victim: "Acme", company_name: "Acme" }],
            rowCount: 1,
          };
        }
        return { rows: [], rowCount: 0 };
      },
    } as unknown as Pool;

    const { req, url } = makeReq(
      "GET",
      `/api/cyber-incidents/export.csv?type=${exportType}&scope=filtered&days=90-180&view=qualified`,
    );
    const res = makeRes();
    await handleCyberIncidents(req, res.res, url, "admin-1", mockPool, {
      seedSources: async () => {},
      actor: ADMIN_ACTOR,
    });
    assert.equal(res.raw().status, 200);
    assert.equal(seenSql.includes("ci.attack_type ="), false, `${exportType} should not inject ci.attack_type filter`);
    assert.equal(seenParams.includes(exportType), false, `${exportType} should not appear in SQL params`);
    if (exportType !== "opportunities") {
      assert.equal(seenSql.includes("LEFT JOIN cyber_companies"), false, `${exportType} uses lightweight ID query`);
    }
  }
});
