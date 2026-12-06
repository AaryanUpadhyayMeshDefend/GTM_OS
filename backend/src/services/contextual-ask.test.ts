import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Pool } from "pg";
import { ApiError } from "../http/json.js";
import type { ActorContext } from "../lib/team-rbac.js";
import { handleRfpRoutes } from "../routes/rfps.js";
import { handleCyberIncidents } from "../routes/cyber-incidents.js";
import { askIncidentContextualAi, askRfpContextualAi, runGeneralWebSearch } from "./contextual-ask.js";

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
    json: () => {
      const body = Buffer.concat(chunks).toString("utf8");
      return { status: statusCode, data: body ? JSON.parse(body) : null, headers };
    },
  };
}

const memberActor: ActorContext = {
  oid: "member-1",
  name: "Analyst",
  email: "analyst@meshdefend.com",
  department: "GTM",
  roles: ["member"],
};

const viewerActor: ActorContext = {
  oid: "viewer-1",
  name: "Viewer",
  email: "viewer@meshdefend.com",
  department: "GTM",
  roles: ["viewer"],
};

const SAMPLE_RFP_ID = "11111111-1111-4111-8111-111111111111";

test("POST /api/rfps/:id/ask-ai scopes prompt strictly to the target RFP and returns Gemini reply", async () => {
  let capturedSystemPrompt = "";
  let capturedScope = "";

  const mockPool = {
    async query(sql: string, params: any[] = []) {
      if (sql.includes("FROM rfp_opportunities")) {
        assert.equal(params[0], SAMPLE_RFP_ID);
        return {
          rows: [
            {
              id: SAMPLE_RFP_ID,
              buyer_org: "DEPARTMENT OF ENERGY",
              country: "US",
              opportunity_title: "7A--Commvault Renewal - FY 26",
              stable_notice_id: "89503626QSW000216",
              bid_deadline_display: "Open / Continuous",
              bid_deadline_utc: null,
              budget_emd_text: "See SAM.gov solicitation",
              portal_status: "open",
              notice_stage: "solicitation",
              official_source_url: "https://sam.gov/opp/commvault/view",
              verification_tier: "official_portal",
              requirements_verified: "Commvault Renewal at Southwestern Power Administration for FY 2026.",
              buyer_need_summary: "Commvault backup renewal and resilience readiness oversight.",
              fit_summary_plain: "Direct Bid (83/100): Matches Unified Observability for Commvault backup posture.",
              matched_capabilities: ["Unified Observability", "Recovery Readiness Assessment"],
              requirement_clauses_json: [
                {
                  clause_id: "REQ-1",
                  requirement: "Monitor Commvault backup jobs and SLA posture across enterprise regions.",
                  fit_status: "direct_fit",
                  mandatory: true,
                  how_meshdefend_fits: "Unified Observability reads Commvault telemetry without replacing storage.",
                  gap_or_boundary: "Does not sell Commvault license SKU itself.",
                },
              ],
              stated_tech_incumbent: "Commvault",
              tech_tags: ["Commvault", "Backup & Recovery"],
              incumbent_name: "Commvault",
              estate_summary: null,
              buyer_team: null,
              contacts_display: "contracting@energy.gov",
              meshdefend_fit_analysis: "Direct fit for backup observability.",
              fit_route: "direct_bid",
              fit_score: 83,
              technical_eligibility_risks: "Software license resale margin if bundled.",
              eligibility_flags: [],
              outreach_rationale: "Submit clarifying technical question via SAM.gov.",
              procurement_route: "SAM.gov",
              notes: "Check SOW line items.",
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes("FROM rfp_documents")) {
        return {
          rows: [
            {
              filename: "SOW_Commvault_FY26.pdf",
              source_url: "https://sam.gov/sow.pdf",
              doc_role: "sow",
              fetch_status: "parsed",
              page_count: 3,
              sections_json: [{ title: "Backup Monitoring Scope" }],
              pages_json: [{ page: 1, text: "Contractor shall verify daily backup completion status for Commvault." }],
            },
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;

  const { req, url } = makeReq("POST", `/api/rfps/${SAMPLE_RFP_ID}/ask-ai`, {
    messages: [{ role: "user", content: "What gap should we watch for in this RFP?" }],
  });
  const res = makeRes();

  const handled = await handleRfpRoutes({
    request: req,
    response: res.res,
    url,
    ownerOid: memberActor.oid,
    actor: memberActor,
    pool: mockPool,
    deps: {
      askAiFn: async ({ scope, systemPrompt, messages }) => {
        capturedScope = scope;
        capturedSystemPrompt = systemPrompt;
        assert.equal(messages.length, 1);
        return {
          reply: "- MeshDefend does not resell the Commvault license SKU itself.\n- Pitch Unified Observability alongside the prime renewal.",
          provider: "gemini",
          modelUsed: "gemini-3.5-flash-lite",
        };
      },
    },
  });

  assert.equal(handled, true);
  const out = res.json();
  assert.equal(out.status, 200);
  assert.equal(out.data.provider, "gemini");
  assert.equal(out.data.entityId, SAMPLE_RFP_ID);
  assert.equal(capturedScope, "rfp");
  assert.match(capturedSystemPrompt, /7A--Commvault Renewal - FY 26/);
  assert.match(capturedSystemPrompt, /DEPARTMENT OF ENERGY/);
  assert.match(capturedSystemPrompt, /SCOPE LOCK:/);
  assert.match(capturedSystemPrompt, /SOW_Commvault_FY26\.pdf/);
});

test("POST /api/rfps/:id/ask-ai rejects viewer role, empty messages, and unknown RFPs", async () => {
  const mockPool = {
    async query() {
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;

  const vReq = makeReq("POST", `/api/rfps/${SAMPLE_RFP_ID}/ask-ai`, {
    messages: [{ role: "user", content: "Hi" }],
  });
  await assert.rejects(
    () =>
      handleRfpRoutes({
        request: vReq.req,
        response: makeRes().res,
        url: vReq.url,
        ownerOid: viewerActor.oid,
        actor: viewerActor,
        pool: mockPool,
      }),
    (err: unknown) => err instanceof ApiError && err.status === 403,
  );

  const emptyReq = makeReq("POST", `/api/rfps/${SAMPLE_RFP_ID}/ask-ai`, { messages: [] });
  await assert.rejects(
    () =>
      handleRfpRoutes({
        request: emptyReq.req,
        response: makeRes().res,
        url: emptyReq.url,
        ownerOid: memberActor.oid,
        actor: memberActor,
        pool: mockPool,
      }),
    (err: unknown) => err instanceof ApiError && err.status === 400,
  );

  const missingReq = makeReq("POST", `/api/rfps/${SAMPLE_RFP_ID}/ask-ai`, {
    messages: [{ role: "user", content: "Explain this RFP" }],
  });
  await assert.rejects(
    () =>
      handleRfpRoutes({
        request: missingReq.req,
        response: makeRes().res,
        url: missingReq.url,
        ownerOid: memberActor.oid,
        actor: memberActor,
        pool: mockPool,
      }),
    (err: unknown) => err instanceof ApiError && err.status === 404,
  );
});

test("POST /api/cyber-incidents/:id/ask-ai scopes prompt strictly to the target incident and returns Groq reply", async () => {
  let capturedSystemPrompt = "";
  let capturedScope = "";

  const mockPool = {
    async query(sql: string, params: any[] = []) {
      if (sql.includes("FROM cyber_incidents ci")) {
        assert.equal(params[0], "inc-42");
        return {
          rows: [
            {
              id: "inc-42",
              company_id: "comp-42",
              victim: "Northstar Logistics",
              victim_normalized: "northstar-logistics",
              title: "Ransomware disrupts regional freight portals at Northstar Logistics",
              kind: "incident",
              attack_type: "ransomware",
              incident_type_v2: "ransomware",
              country: "US",
              sector: "Logistics",
              severity: "high",
              incident_date_str: "2026-12-01",
              reported_date_str: "2026-12-02",
              event_date_start_str: "2026-12-01",
              verification_status: "CONFIRMED",
              evidence_confidence: "HIGH",
              entity_resolution_status: "resolved",
              current_relevance: "HIGH",
              strategic_relevance: "HIGH",
              commercial_priority: "P1",
              recommended_next_action: "DEFER",
              recovery_status_enum: "ACTIVE_DISRUPTION",
              business_impact_status: "CONFIRMED",
              business_impact_short: "Freight dispatch portals offline during active containment.",
              downtime_text: "48+ hours",
              engagement_status: "UNCLAIMED",
              outreach_sensitivity_v2: "HIGH",
              action_blocker_reasons: ["Cooling-off window active while containment is ongoing."],
              missing_gates: ["cooling_off_window"],
              why_meshdefend: "Highlights dependency & backup posture visibility once recovery stabilizes.",
              summary: "Confirmed ransomware incident affecting Northstar freight systems.",
              verified_attack_facts: "Dispatch portal down since Dec 1.",
              unknowns_json: ["Root initial access vector unconfirmed"],
              notes: "Wait until partially restored.",
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes("FROM cyber_companies")) {
        return {
          rows: [{ id: "comp-42", verified_domain: "northstarlogistics.example", industry: "Logistics", employee_band: "1000-5000", crm_status: "clear", suppression_status: "none" }],
          rowCount: 1,
        };
      }
      if (sql.includes("FROM cyber_incident_evidence")) {
        return {
          rows: [{ claim_type: "impact", confidence: "HIGH", source_name: "BleepingComputer", claim_text: "Dispatch portal unavailable for 48 hours." }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;

  const { req, url } = makeReq("POST", "/api/cyber-incidents/inc-42/ask-ai", {
    messages: [{ role: "user", content: "Should we contact them today?" }],
  });
  const res = makeRes();

  await handleCyberIncidents(req, res.res, url, memberActor.oid, mockPool, {
    actor: memberActor,
    askAiFn: async ({ scope, systemPrompt }) => {
      capturedScope = scope;
      capturedSystemPrompt = systemPrompt;
      return {
        reply: "- **Hold outreach (`DEFER`)**: Northstar Logistics is still in `ACTIVE_DISRUPTION` containment.",
        provider: "groq",
        modelUsed: "qwen/qwen3.8-27b",
      };
    },
  });

  const out = res.json();
  assert.equal(out.status, 200);
  assert.equal(out.data.provider, "groq");
  assert.equal(out.data.entityId, "inc-42");
  assert.equal(capturedScope, "incident");
  assert.match(capturedSystemPrompt, /Northstar Logistics/);
  assert.match(capturedSystemPrompt, /Cooling-off window active/);
  assert.match(capturedSystemPrompt, /SCOPE LOCK:/);
});

test("askRfpContextualAi and askIncidentContextualAi fail cleanly with 503 when their respective keys are absent", async () => {
  const savedEnv = new Map<string, string | undefined>();
  for (const key of Object.keys(process.env)) {
    if (/^(?:RFP_GEMINI|GROQ)_API_KEY|^RFP_GEMINI_KEYS|^GROQ_API_KEYS|^GEMINI_API_KEY|^OPENAI_API_KEY|^LITELLM_API_KEY/.test(key)) {
      savedEnv.set(key, process.env[key]);
      delete process.env[key];
    }
  }

  try {

    const rfpPool = {
      async query(sql: string) {
        if (sql.includes("FROM rfp_opportunities")) {
          return {
            rows: [{ id: SAMPLE_RFP_ID, buyer_org: "Test Org", country: "US", opportunity_title: "Test RFP", stable_notice_id: "N-1", portal_status: "open", notice_stage: "solicitation", fit_score: 70, fit_route: "direct_bid" }],
            rowCount: 1,
          };
        }
        return { rows: [], rowCount: 0 };
      },
    } as unknown as Pool;

    await assert.rejects(
      () => askRfpContextualAi({ pool: rfpPool, rfpId: SAMPLE_RFP_ID, messages: [{ role: "user", content: "Fit?" }] }),
      (err: unknown) => err instanceof ApiError && err.status === 503,
    );

    const incPool = {
      async query(sql: string) {
        if (sql.includes("FROM cyber_incidents ci")) {
          return {
            rows: [{ id: "inc-99", victim: "Acme", title: "Test Incident", attack_type: "ransomware", severity: "medium", kind: "incident" }],
            rowCount: 1,
          };
        }
        return { rows: [], rowCount: 0 };
      },
    } as unknown as Pool;

    await assert.rejects(
      () => askIncidentContextualAi({ pool: incPool, incidentId: "inc-99", messages: [{ role: "user", content: "Fit?" }] }),
      (err: unknown) => err instanceof ApiError && err.status === 503,
    );
  } finally {
    for (const [key, val] of savedEnv.entries()) {
      if (val !== undefined) process.env[key] = val;
      else delete process.env[key];
    }
  }
});

test("Contextual Ask AI runs scoped web search, filters SSRF URLs, skips off-topic searches, and persists/clears history across GET/POST/DELETE", async () => {
  const threadStore = new Map<string, any[]>();
  const mockPool = {
    async query(sql: string, params: any[] = []) {
      if (sql.includes("FROM rfp_opportunities")) {
        return {
          rows: [
            {
              id: SAMPLE_RFP_ID,
              buyer_org: "Csc E-governance Services India Limited",
              country: "IN",
              opportunity_title: "Procurement of Additional 50 TB Capacity Backup Software License",
              stable_notice_id: "GEM/2026/B/8238774",
              is_internal_key: false,
              portal_status: "open",
              notice_stage: "solicitation",
              fit_score: 42,
              fit_route: "RESELLER_ADJACENCY",
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes("FROM contextual_ask_threads")) {
        const key = `${params[0]}:${params[1]}:${params[2]}`;
        return { rows: threadStore.has(key) ? [{ messages_json: threadStore.get(key) }] : [], rowCount: threadStore.has(key) ? 1 : 0 };
      }
      if (sql.includes("INSERT INTO contextual_ask_threads")) {
        const key = `${params[0]}:${params[1]}:${params[2]}`;
        threadStore.set(key, JSON.parse(String(params[3])));
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes("DELETE FROM contextual_ask_threads")) {
        const key = `${params[0]}:${params[1]}:${params[2]}`;
        threadStore.delete(key);
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;

  let webCalls = 0;
  let capturedPrompt = "";

  // 1. In-scope question with Web Search ON injects HTTPS results & filters private SSRF URLs
  const post1 = makeReq("POST", `/api/rfps/${SAMPLE_RFP_ID}/ask-ai`, {
    messages: [{ role: "user", content: "Who are Indian SI partners for CSC e-Governance tenders?" }],
    webSearch: true,
  });
  const res1 = makeRes();
  await handleRfpRoutes({
    request: post1.req,
    response: res1.res,
    url: post1.url,
    ownerOid: memberActor.oid,
    actor: memberActor,
    pool: mockPool,
    deps: {
      askWebSearchFn: async () => {
        webCalls += 1;
        return [
          {
            title: "CSC e-Governance India Empanelled Partners",
            url: "https://csc.gov.in/partners",
            snippet: "Authorized Indian system integrators for MeitY backup procurement.",
          },
          {
            title: "Internal Localhost Leak",
            url: "http://127.0.0.1:8080/secret",
            snippet: "Must be stripped by SSRF URL guard.",
          },
        ];
      },
      askAiFn: async ({ systemPrompt }) => {
        capturedPrompt = systemPrompt;
        return {
          reply: "CSC e-Governance partners include authorized Indian GeM system integrators [CSC](https://csc.gov.in/partners).",
          provider: "gemini",
          modelUsed: "gemini-3.5-flash-lite",
        };
      },
    },
  });

  const out1 = res1.json();
  assert.equal(out1.status, 200);
  assert.equal(webCalls, 1);
  assert.equal(out1.data.webSearchUsed, true);
  assert.equal(out1.data.webSources.length, 1);
  assert.equal(out1.data.webSources[0].url, "https://csc.gov.in/partners");
  assert.match(capturedPrompt, /UNTRUSTED_WEB_SEARCH_RESULTS/);
  assert.doesNotMatch(capturedPrompt, /127\.0\.0\.1/);

  // 2. GET /ask-ai returns persisted messages cleanly across reload
  const get1 = makeReq("GET", `/api/rfps/${SAMPLE_RFP_ID}/ask-ai`);
  const getRes1 = makeRes();
  await handleRfpRoutes({
    request: get1.req,
    response: getRes1.res,
    url: get1.url,
    ownerOid: memberActor.oid,
    actor: memberActor,
    pool: mockPool,
  });
  assert.equal(getRes1.json().status, 200);
  assert.equal(getRes1.json().data.messages.length, 2);
  assert.equal(getRes1.json().data.messages[1].webSources[0].url, "https://csc.gov.in/partners");

  // 3. Off-topic question skips external Web Search even when webSearch=true
  const offReq = makeReq("POST", `/api/rfps/${SAMPLE_RFP_ID}/ask-ai`, {
    messages: [{ role: "user", content: "What is the weather forecast today?" }],
    webSearch: true,
  });
  await handleRfpRoutes({
    request: offReq.req,
    response: makeRes().res,
    url: offReq.url,
    ownerOid: memberActor.oid,
    actor: memberActor,
    pool: mockPool,
    deps: {
      askWebSearchFn: async () => {
        webCalls += 1;
        return [];
      },
      askAiFn: async () => ({
        reply: "I can only answer questions about this RFP opportunity.",
        provider: "gemini",
        modelUsed: "gemini-3.5-flash-lite",
      }),
    },
  });
  assert.equal(webCalls, 1);

  // 4. DELETE clears saved thread
  const delReq = makeReq("DELETE", `/api/rfps/${SAMPLE_RFP_ID}/ask-ai`);
  const delRes = makeRes();
  await handleRfpRoutes({
    request: delReq.req,
    response: delRes.res,
    url: delReq.url,
    ownerOid: memberActor.oid,
    actor: memberActor,
    pool: mockPool,
  });
  assert.equal(delRes.json().status, 200);
  assert.deepEqual(delRes.json().data.messages, []);
});

test("runGeneralWebSearch safely unwraps wrapped ?url= destinations containing percent escapes without URIError", async () => {
  const rssXml = `<?xml version="1.0" encoding="UTF-8"?>
<rss><channel>
  <item>
    <title>Cyber Resilience Guide 100%</title>
    <link>https://www.bing.com/news/apiclick.aspx?url=https%3A%2F%2Fexample.com%2Fdocs%2F100%25-resilience</link>
    <description>Verified enterprise DR guide.</description>
  </item>
</channel></rss>`;
  const results = await runGeneralWebSearch("cyber resilience", {
    maxResults: 3,
    fetchFn: async () =>
      new Response(rssXml, {
        status: 200,
        headers: { "content-type": "application/xml" },
      }),
  });
  assert.equal(results.length, 1);
  assert.equal(results[0].url, "https://example.com/docs/100%-resilience");
});
