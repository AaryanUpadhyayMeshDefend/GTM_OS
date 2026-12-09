import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Pool } from "pg";
import { ApiError } from "../http/json.js";
import { handleCyberIncidents } from "./cyber-incidents.js";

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

test("GET /api/cyber-incidents applies severity/source_count ranking, country/type filters, and attaches attribution sources", async () => {
  const capturedQueries: Array<{ sql: string; params: any[] }> = [];
  const mockPool = {
    async query(sql: string, params: any[] = []) {
      capturedQueries.push({ sql, params });
      if (sql.includes("FROM cyber_incidents ci")) {
        return {
          rows: [
            {
              id: "inc-1",
              group_key: "qilin-apollo-in",
              victim: "Apollo Clinic",
              victim_normalized: "apollo-clinic",
              title: "Qilin claims attack on Apollo Clinic",
              kind: "incident",
              attack_type: "ransomware",
              country: "IN",
              sector: "Healthcare",
              severity: "critical",
              incident_date: "2026-11-26",
              reported_date: "2026-11-27",
              first_seen_at: "2026-11-27T04:00:00Z",
              last_seen_at: "2026-11-27T05:00:00Z",
              summary: "Ransomware extortion listing referencing Apollo Clinic.",
              confidence: 0.94,
              source_count: 2,
              triage_status: "new",
              notes: null,
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes("FROM cyber_incident_sources")) {
        return {
          rows: [
            {
              id: "s-1",
              incident_id: "inc-1",
              source_name: "ransomware.live IN Victims",
              title: "Apollo Clinic",
              canonical_url: "https://ransomware.live/victim/apollo",
              published_at_utc: "2026-11-27T04:00:00Z",
              attribution_label: "Source: ransomware.live",
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes("total_24h")) {
        return {
          rows: [{ total_24h: 3, total_window: 10, critical_high: 4, india_count: 2, usa_count: 5 }],
          rowCount: 1,
        };
      }
      if (sql.includes("sources_healthy")) {
        return {
          rows: [{ sources_active: 55, sources_healthy: 54, active_alerts: 1 }],
          rowCount: 1,
        };
      }
      if (sql.includes("FROM saved_cyber_incidents")) {
        return { rows: [{ incident_id: "inc-1", saved_at: "2026-11-27T08:00:00Z" }], rowCount: 1 };
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    },
  } as unknown as Pool;

  const { req, url } = makeReq("GET", "/api/cyber-incidents?days=7&country=IN&type=ransomware&severity=critical");
  const mockOut = makeRes();

  await handleCyberIncidents(req, mockOut.res, url, "local-preview", mockPool, {
    seedSources: async () => {},
  });

  const { status, data } = mockOut.json();
  assert.equal(status, 200);
  assert.equal(data.incidents.length, 1);
  assert.equal(data.incidents[0].is_saved, true);
  assert.equal(data.incidents[0].sources[0].attribution_label, "Source: ransomware.live");
  assert.equal(data.telemetry.indiaCount, 2);
  assert.equal(data.telemetry.savedCount, 1);
  assert.equal(data.telemetry.activeAlerts, 1);
  const mainQuery = capturedQueries.find((q) => q.sql.includes("FROM cyber_incidents ci"))!;
  assert.match(mainQuery.sql, /ci\.reported_date/);
  assert.match(mainQuery.sql, /ORDER BY\s+ci\.reported_date DESC/i);
  assert.match(mainQuery.sql, /CASE ci\.severity WHEN 'critical' THEN 4/);
  assert.match(mainQuery.sql, /ci\.source_count DESC/);
  assert.deepEqual(mainQuery.params.slice(0, 4), [7, "ransomware", "IN", "critical"]);
});

test("POST /api/cyber-incidents/sources enforces SSRF validation and rejects private localhost URLs", async () => {
  const mockPool = { async query() { return { rows: [], rowCount: 0 }; } } as unknown as Pool;
  const { req, url } = makeReq("POST", "/api/cyber-incidents/sources", {
    name: "Localhost Probe",
    source_type: "rss",
    url: "http://127.0.0.1:4100/secret.xml",
  });
  const mockOut = makeRes();

  await assert.rejects(
    () =>
      handleCyberIncidents(req, mockOut.res, url, "local-preview", mockPool, {
        seedSources: async () => {},
      }),
    (err: unknown) => err instanceof ApiError && err.status === 400,
  );
});

test("POST /api/cyber-incidents/sources/:id/test dry-runs collector and returns sample titles", async () => {
  const mockPool = {
    async query(sql: string) {
      if (sql.includes("FROM incident_sources_registry")) {
        return {
          rows: [
            {
              id: "src-certin",
              name: "CERT-In Advisories (India)",
              source_type: "html_list",
              url: "https://www.cert-in.org.in/s2cMainServlet?pageid=PUBVLNOTES02",
              layer: 2,
              tier: 1,
              country_focus: "IN",
              lang: "en",
              etag: null,
              last_modified: null,
              requires_attribution: null,
            },
          ],
          rowCount: 1,
        };
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    },
  } as unknown as Pool;

  const { req, url } = makeReq("POST", "/api/cyber-incidents/sources/src-certin/test");
  const mockOut = makeRes();

  await handleCyberIncidents(req, mockOut.res, url, "local-preview", mockPool, {
    testCollectSource: async () => ({
      notModified: false,
      items: [
        {
          canonical_url: "https://www.cert-in.org.in/s2cMainServlet?pageid=PUBVLNOTES01&VLCODE=CIVN-2026-01",
          url_hash: "h1",
          title: "Multiple Vulnerabilities in Fortinet Products",
          normalized_title: "multiple vulnerabilities in fortinet products",
          snippet: "High severity advisory for enterprises.",
          published_at_utc: new Date("2026-11-27T00:00:00Z"),
          fetched_at: new Date("2026-11-27T00:01:00Z"),
          lang: "en",
          raw_meta: {},
        },
      ],
    }),
  });

  const { status, data } = mockOut.json();
  assert.equal(status, 200);
  assert.equal(data.ok, true);
  assert.equal(data.itemCount, 1);
  assert.deepEqual(data.sampleTitles, ["Multiple Vulnerabilities in Fortinet Products"]);
});

test("PATCH /api/cyber-incidents/:id updates triage status and analyst notes", async () => {
  const mockPool = {
    async query(sql: string, params: any[]) {
      if (sql.includes("UPDATE cyber_incidents")) {
        return {
          rows: [{ id: params[0], triage_status: params[1], notes: params[2] }],
          rowCount: 1,
        };
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    },
  } as unknown as Pool;

  const { req, url } = makeReq("PATCH", "/api/cyber-incidents/inc-99", {
    triage_status: "relevant",
    notes: "Use for India CISO briefing.",
  });
  const mockOut = makeRes();

  await handleCyberIncidents(req, mockOut.res, url, "local-preview", mockPool);

  const { status, data } = mockOut.json();
  assert.equal(status, 200);
  assert.equal(data.incident.triage_status, "relevant");
  assert.equal(data.incident.notes, "Use for India CISO briefing.");
});

test("GET /api/cyber-incidents/export.csv returns exact 19-column MeshDefend CSV format", async () => {
  const mockPool = {
    async query(sql: string) {
      if (sql.includes("FROM cyber_incidents ci")) {
        return {
          rows: [
            {
              reported_date: "2026-11-27",
              event_type: "UPDATE",
              victim: "Equinor ASA",
              country: "Norway",
              sector: "Energy",
              first_public_disclosure: "2026-11-17",
              material_update_date: "2026-11-20",
              verified_attack_facts: "VERIFIED: Attack stopped, production normal.",
              updates_detail: "MATERIAL UPDATE: Equinor stopped attack.",
              disruption_downtime: "CONFIRMED: No production stoppage.",
              recovery_status: "CONFIRMED: Attack stopped.",
              not_confirmed: "NOT CONFIRMED: Initial vector.",
              official_source_url: "https://www.equinor.com/news/test",
              additional_source_urls: "",
              resoc_operational_fit: "HYPOTHESIS: Resilience checks.",
              buyer_role_suggested: "Suggested roles only: CIO",
              people_to_contact: "Enterprise IT Resilience Lead (SUGGESTED JOB TITLES, NOT VERIFIED INDIVIDUALS).",
              outreach_sensitivity: "MODERATE",
              outreach_sensitivity_reason: "MODERATE: investigate without implying harm.",
              next_action: "INVESTIGATE",
            },
          ],
          rowCount: 1,
        };
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    },
  } as unknown as Pool;

  const { req, url } = makeReq("GET", "/api/cyber-incidents/export.csv?days=7&next_action=INVESTIGATE");
  const mockOut = makeRes();

  await handleCyberIncidents(req, mockOut.res, url, "local-preview", mockPool, {
    seedSources: async () => {},
  });

  const { status, headers, body } = mockOut.raw();
  assert.equal(status, 200);
  assert.match(headers["Content-Type"] || "", /text\/csv/);
  assert.equal(body.startsWith("\uFEFF"), true);
  assert.match(body, /^\uFEFFMESHDEFEND\s+\/\s+DAILY INTELLIGENCE\s+\/\s+CYBER INCIDENTS/);
  assert.match(body, /Victim Organization,Country,Sector,First Public Disclosure,Material Update Date/);
  assert.match(body, /Equinor ASA,Norway,Energy/);
  assert.match(body, /,INVESTIGATE\r\n$/);

  // Verify saved=true CSV filename & limit=10000 default + view=sources CSV export
  const savedPool = {
    async query(sql: string, params: any[] = []) {
      if (sql.includes("FROM cyber_incidents ci")) {
        assert.equal(params[params.length - 1], 10000);
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes("FROM incident_sources_registry")) {
        return {
          rows: [{
            name: "CloudSEK Threat Intel (India)",
            source_type: "rss",
            country_focus: "IN",
            layer: 5,
            tier: 1,
            is_active: true,
            url: "https://www.cloudsek.com/blog/rss.xml",
            fail_count: 0,
            consecutive_zero_runs: 0,
            last_ok_at: new Date("2026-11-27T10:00:00Z"),
            last_error: null,
          }],
          rowCount: 1,
        };
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    },
  } as unknown as Pool;

  const savedCsvReq = makeReq("GET", "/api/cyber-incidents/export.csv?saved=true&days=all");
  const savedCsvOut = makeRes();
  await handleCyberIncidents(savedCsvReq.req, savedCsvOut.res, savedCsvReq.url, "local-preview", savedPool, {
    seedSources: async () => {},
  });
  assert.match(savedCsvOut.raw().headers["Content-Disposition"] || "", /meshdefend-saved-cyber-incidents-/);

  const srcCsvReq = makeReq("GET", "/api/cyber-incidents/export.csv?view=sources");
  const srcCsvOut = makeRes();
  await handleCyberIncidents(srcCsvReq.req, srcCsvOut.res, srcCsvReq.url, "local-preview", savedPool, {
    seedSources: async () => {},
  });
  assert.match(srcCsvOut.raw().headers["Content-Disposition"] || "", /meshdefend-incident-sources-/);
  assert.match(srcCsvOut.raw().body, /CloudSEK Threat Intel \(India\),rss,IN,5,1,Active/);
});

test("POST /api/cyber-incidents/:id/deep-brief runs dossier extraction and returns updated incident", async () => {
  const mockPool = {
    async query(sql: string) {
      if (sql.includes("FROM cyber_incidents ci")) {
        return {
          rows: [
            {
              id: "inc-55",
              victim: "Equinor ASA",
              next_action: "INVESTIGATE",
              deep_brief_status: "ready",
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes("FROM cyber_incident_sources")) {
        return { rows: [], rowCount: 0 };
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    },
  } as unknown as Pool;

  const { req, url } = makeReq("POST", "/api/cyber-incidents/inc-55/deep-brief");
  const mockOut = makeRes();

  let generatedFor = "";
  await handleCyberIncidents(req, mockOut.res, url, "local-preview", mockPool, {
    generateDeepBrief: async (_pool, id) => {
      generatedFor = id;
      return { incidentId: id, dossier: {} as any };
    },
  });

  assert.equal(generatedFor, "inc-55");
  const { status, data } = mockOut.json();
  assert.equal(status, 200);
  assert.equal(data.incident.deep_brief_status, "ready");
});

test("POST & DELETE /api/cyber-incidents/:id/save persist to saved_cyber_incidents and days=all omits cutoff", async () => {
  const queries: Array<{ sql: string; params: any[] }> = [];
  const mockPool = {
    async query(sql: string, params: any[] = []) {
      queries.push({ sql, params });
      if (sql.includes("SELECT id FROM cyber_incidents")) {
        return { rows: [{ id: "inc-55" }], rowCount: 1 };
      }
      if (sql.includes("INSERT INTO saved_cyber_incidents")) {
        return { rows: [{ saved_at: "2026-11-27T08:30:00Z" }], rowCount: 1 };
      }
      if (sql.includes("DELETE FROM saved_cyber_incidents")) {
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes("FROM cyber_incidents ci")) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes("total_24h")) {
        return { rows: [{}], rowCount: 1 };
      }
      if (sql.includes("sources_healthy")) {
        return { rows: [{}], rowCount: 1 };
      }
      if (sql.includes("FROM saved_cyber_incidents")) {
        return { rows: [], rowCount: 0 };
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    },
  } as unknown as Pool;

  // Save incident
  const saveReq = makeReq("POST", "/api/cyber-incidents/inc-55/save", {});
  const saveOut = makeRes();
  await handleCyberIncidents(saveReq.req, saveOut.res, saveReq.url, "owner-1", mockPool);
  assert.equal(saveOut.json().status, 200);
  assert.equal(saveOut.json().data.saved, true);
  assert.ok(queries.some((q) => q.sql.includes("INSERT INTO saved_cyber_incidents")));

  // Unsave incident
  const delReq = makeReq("DELETE", "/api/cyber-incidents/inc-55/save");
  const delOut = makeRes();
  await handleCyberIncidents(delReq.req, delOut.res, delReq.url, "owner-1", mockPool);
  assert.equal(delOut.json().status, 200);
  assert.equal(delOut.json().data.saved, false);

  // days=all must omit make_interval date cutoff
  const allReq = makeReq("GET", "/api/cyber-incidents?days=all&saved=true");
  const allOut = makeRes();
  await handleCyberIncidents(allReq.req, allOut.res, allReq.url, "owner-1", mockPool, { seedSources: async () => {} });
  assert.equal(allOut.json().status, 200);
  const allSelect = queries.find((q) => q.sql.includes("FROM cyber_incidents ci"))!;
  assert.ok(!allSelect.sql.includes("make_interval"));
  assert.ok(allSelect.sql.includes("EXISTS (SELECT 1 FROM saved_cyber_incidents"));
});

test("GET /api/cyber-incidents supports 180-day window, offset pagination, and strips _total_count", async () => {
  const queries: Array<{ sql: string; params: any[] }> = [];
  const mockPool = {
    async query(sql: string, params: any[] = []) {
      queries.push({ sql, params });
      if (sql.includes("FROM cyber_incidents ci")) {
        return {
          rows: [
            {
              id: "inc-page-2",
              group_key: "play-medcorp-us",
              victim: "MedCorp",
              victim_normalized: "medcorp",
              title: "Play ransomware claims MedCorp",
              kind: "incident",
              attack_type: "ransomware",
              country: "US",
              sector: "Healthcare",
              severity: "high",
              incident_date: "2026-07-15",
              reported_date: "2026-07-15",
              first_public_disclosure: "2026-07-15",
              material_update_date: null,
              summary: "MedCorp disruption.",
              why_relevant: "Healthcare continuity gap.",
              buyer_role: "CISO",
              target_contacts: "IT Director",
              outreach_sensitivity: "MODERATE",
              next_action: "INVESTIGATE",
              event_type: "NEW",
              is_material: true,
              confidence_score: 0.9,
              source_count: 1,
              primary_source_url: "https://example.com/medcorp",
              triage_status: "new",
              notes: null,
              deep_brief_status: "pending",
              deep_brief: null,
              deep_brief_updated_at: null,
              first_seen_at: "2026-07-15T00:00:00Z",
              last_seen_at: "2026-07-15T00:00:00Z",
              _total_count: 410,
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes("FROM cyber_incident_sources")) {
        return { rows: [], rowCount: 0 };
      }
      if (sql.includes("total_24h")) {
        return { rows: [{ total_24h: 12, total_window: 410, critical_high: 90, india_count: 18, usa_count: 240, deep_briefs_ready: 10 }], rowCount: 1 };
      }
      if (sql.includes("sources_healthy")) {
        return { rows: [{ sources_active: 63, sources_healthy: 61, active_alerts: 0 }], rowCount: 1 };
      }
      if (sql.includes("FROM saved_cyber_incidents")) {
        return { rows: [], rowCount: 0 };
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    },
  } as unknown as Pool;

  const { req, url } = makeReq("GET", "/api/cyber-incidents?days=180&limit=50&offset=120&material=all");
  const out = makeRes();
  await handleCyberIncidents(req, out.res, url, "owner-1", mockPool, { seedSources: async () => {} });

  const res = out.json();
  assert.equal(res.status, 200);
  assert.equal(res.data.totalCount, 410);
  assert.equal(res.data.incidents.length, 1);
  assert.equal("_total_count" in res.data.incidents[0], false);
  const mainQuery = queries.find((q) => q.sql.includes("FROM cyber_incidents ci"))!;
  assert.equal(mainQuery.params[0], 180);
  assert.deepEqual(mainQuery.params.slice(-2), [50, 120]);
});

test("GET /api/cyber-incidents/backfill-180d/status and POST /api/cyber-incidents/backfill-180d expose backfill telemetry", async () => {
  const mockPool = { async query() { return { rows: [], rowCount: 0 }; } } as unknown as Pool;
  const fakeStatus = {
    running: true,
    startedAt: "2026-11-28T05:00:00Z",
    finishedAt: null,
    phase: "collecting" as const,
    lastError: null,
    collectSummary: null,
    structuredNew: 0,
    structuredMerged: 0,
    newsProcessed: 0,
    newsNew: 0,
    newsMerged: 0,
    pendingStructured: 0,
    pendingUnstructured: 120,
    totalIncidents: 6400,
    estimatedMinutesRemaining: 8,
  };

  const stReq = makeReq("GET", "/api/cyber-incidents/backfill-180d/status");
  const stOut = makeRes();
  await handleCyberIncidents(stReq.req, stOut.res, stReq.url, "owner-1", mockPool, {
    getBackfillStatus: async () => fakeStatus,
  });
  assert.equal(stOut.json().status, 200);
  assert.equal(stOut.json().data.totalIncidents, 6400);
  assert.equal(stOut.json().data.pendingUnstructured, 120);

  const postReq = makeReq("POST", "/api/cyber-incidents/backfill-180d", {});
  const postOut = makeRes();
  await handleCyberIncidents(postReq.req, postOut.res, postReq.url, "owner-1", mockPool, {
    startBackfill180d: async () => fakeStatus,
  });
  assert.equal(postOut.json().status, 202);
  assert.equal(postOut.json().data.started, true);
  assert.equal(postOut.json().data.running, true);
  assert.equal(postOut.json().data.phase, "collecting");
});

test("GET /api/cyber-incidents applies custom from/to date range, oldest sort order, and validates bad dates", async () => {
  const queries: Array<{ sql: string; params: any[] }> = [];
  const mockPool = {
    async query(sql: string, params: any[] = []) {
      queries.push({ sql, params });
      if (sql.includes("FROM cyber_incidents ci")) return { rows: [], rowCount: 0 };
      if (sql.includes("total_24h")) {
        return { rows: [{ total_24h: 5, total_window: 88, critical_high: 20, india_count: 4, usa_count: 50, deep_briefs_ready: 2 }], rowCount: 1 };
      }
      if (sql.includes("sources_healthy")) {
        return { rows: [{ sources_active: 64, sources_healthy: 63, active_alerts: 0 }], rowCount: 1 };
      }
      if (sql.includes("FROM saved_cyber_incidents")) return { rows: [], rowCount: 0 };
      throw new Error(`Unexpected SQL: ${sql}`);
    },
  } as unknown as Pool;

  // Notice reversed from > to normalizes cleanly to [2026-06-01, 2026-06-30]
  const { req, url } = makeReq("GET", "/api/cyber-incidents?from=2026-06-30&to=2026-06-01&sort=oldest");
  const out = makeRes();
  await handleCyberIncidents(req, out.res, url, "owner-1", mockPool, { seedSources: async () => {} });
  assert.equal(out.json().status, 200);
  assert.equal(out.json().data.telemetry.totalWindow, 88);

  const mainQ = queries.find((q) => q.sql.includes("FROM cyber_incidents ci"))!;
  assert.ok(!mainQ.sql.includes("make_interval"));
  assert.ok(mainQ.sql.includes("ci.reported_date ASC"));
  assert.deepEqual(mainQ.params.slice(0, 2), ["2026-06-01", "2026-06-30"]);

  const kpiQ = queries.find((q) => q.sql.includes("total_24h"))!;
  assert.deepEqual(kpiQ.params, ["2026-06-01", "2026-06-30"]);

  const badReq = makeReq("GET", "/api/cyber-incidents?from=2026-02-30");
  await assert.rejects(
    handleCyberIncidents(badReq.req, makeRes().res, badReq.url, "owner-1", mockPool, { seedSources: async () => {} }),
    (err: unknown) => err instanceof ApiError && err.status === 400,
  );
});

test("POST /api/cyber-incidents/sync-24h runs 2-day collect with autoDeepBrief and GET /sync/status exposes auto schedule", async () => {
  let capturedCollectDays: number | undefined;
  let capturedAutoBrief: boolean | undefined;
  const mockPool = {
    async query(sql: string) {
      if (sql.includes("FROM incident_pipeline_runs")) {
        return { rows: [{ completed_at: new Date("2026-11-28T08:05:00Z") }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;

  const { req, url } = makeReq("POST", "/api/cyber-incidents/sync-24h", {});
  const out = makeRes();
  await handleCyberIncidents(req, out.res, url, "owner-1", mockPool, {
    runCollect: async (_db, opts) => {
      capturedCollectDays = opts?.daysBack;
      return { sourcesChecked: 10, itemsFetched: 42, itemsNewRaw: 8, itemsDedupedUrl: 2, alerts: [], records: [] } as any;
    },
    runDigest: async (_db, opts) => {
      if (opts?.autoDeepBrief) capturedAutoBrief = true;
      return {
        runId: "r-1",
        windowStart: "2026-11-28T00:00:00Z",
        itemsScanned: 10,
        itemsDeduped: 0,
        itemsPassedFilter: 8,
        incidentsNew: 3,
        incidentsMerged: 2,
        alerts: [],
        errors: [],
      };
    },
  });
  assert.equal(out.json().status, 202);
  assert.equal(out.json().data.mode, "24h");
  assert.equal(out.json().data.daysBack, 2);

  await new Promise((r) => setTimeout(r, 25));
  assert.equal(capturedCollectDays, 2);
  assert.equal(capturedAutoBrief, true);

  const stReq = makeReq("GET", "/api/cyber-incidents/sync/status");
  const stOut = makeRes();
  await handleCyberIncidents(stReq.req, stOut.res, stReq.url, "owner-1", mockPool);
  assert.equal(stOut.json().status, 200);
  assert.match(stOut.json().data.autoSchedule, /Daily 08:00 IST/);
  assert.equal(stOut.json().data.lastAutoSyncAt !== null, true);
});

test("GET /api/cyber-incidents/export.csv type=legacy ignores export type in attack_type filter and supports selected/all scopes", async () => {
  let capturedSql = "";
  let capturedParams: any[] = [];
  const mockPool = {
    async query(sql: string, params: any[] = []) {
      if (sql.includes("FROM cyber_incidents ci")) {
        capturedSql = sql;
        capturedParams = params;
        return {
          rows: [{ id: "inc-legacy-1", reported_date: "2026-11-27", victim: "Beta Corp", country: "US", sector: "Tech" }],
          rowCount: 1,
        };
      }
      if (sql.includes("FROM cyber_incident_sources")) return { rows: [], rowCount: 0 };
      throw new Error(`Unexpected SQL: ${sql}`);
    },
  } as unknown as Pool;

  // Filtered legacy ignores type=legacy and limit defaults to 10000 when frontend omits limit
  const filteredReq = makeReq("GET", "/api/cyber-incidents/export.csv?type=legacy&scope=filtered&days=90-180");
  const filteredOut = makeRes();
  await handleCyberIncidents(filteredReq.req, filteredOut.res, filteredReq.url, "owner-1", mockPool, {
    seedSources: async () => {},
  });
  assert.equal(filteredOut.raw().status, 200);
  assert.equal(capturedSql.includes("ci.attack_type ="), false);
  assert.equal(capturedParams.includes("legacy"), false);
  assert.match(filteredOut.raw().body, /Beta Corp/);

  // Selected legacy respects ids
  const selectedReq = makeReq("GET", "/api/cyber-incidents/export.csv?type=legacy&scope=selected&ids=inc-legacy-1");
  const selectedOut = makeRes();
  await handleCyberIncidents(selectedReq.req, selectedOut.res, selectedReq.url, "owner-1", mockPool, {
    seedSources: async () => {},
  });
  assert.equal(selectedOut.raw().status, 200);
  assert.equal(capturedSql.includes("ci.id = ANY($1::text[])"), true);
  assert.deepEqual(capturedParams[0], ["inc-legacy-1"]);
  assert.equal(selectedOut.raw().headers["X-Export-Row-Count"], "1");
});
