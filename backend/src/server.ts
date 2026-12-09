import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { getToken } from "@auth/core/jwt";
import { Pool } from "pg";
import { PgBoss } from "pg-boss";
import { ApiError, sendJson } from "./http/json.js";
import { isChatModelConfigured } from "./lib/llm.js";
import { applySchema } from "./lib/migrate.js";
import {
  assertCanWrite,
  assertRole,
  consumeUserQuota,
  loadActorContext,
  recordAuditEvent,
  type ActorContext,
} from "./lib/team-rbac.js";
import { syncTejasKnowledge } from "./lib/agents/tejas-memory.js";
import { handleBlogIntelligence } from "./routes/blog-intelligence.js";
import { handleFounderHub } from "./routes/founder-hub.js";
import { handleCyberIncidents } from "./routes/cyber-incidents.js";
import { handleHiringRadarRoutes } from "./routes/hiring-radar.js";
import { handleRfpRoutes } from "./routes/rfps.js";
import { handleKnowledgeBrain } from "./routes/knowledge-brain.js";
import { handleLinkedinSkills } from "./routes/linkedin-skills.js";
import { handlePeopleTracker } from "./routes/people-tracker.js";
import { createSocialIntelligenceController } from "./routes/social-intelligence.js";
import { handleSuperIntelligence } from "./routes/super-intelligence.js";
import { handlePersonalRoutes } from "./routes/personal.js";
import { handleTeamRoutes } from "./routes/team.js";
import { createPeopleTrackerService } from "./services/people-tracker.js";
import { registerBackgroundSchedulers } from "./workers/scheduler.js";

let pool: Pool | undefined;
let boss: PgBoss | undefined;
let initDone = false;
let initError: string | null = null;
let initPromise: Promise<void> | null = null;

const socialController = createSocialIntelligenceController(() => pool);
const peopleTracker = () => createPeopleTrackerService(pool, boss, socialController.getWatchlists);

function localPreviewEnabled() {
  const authHost = new URL(process.env.AUTH_URL ?? "http://localhost").hostname;
  return (
    process.env.NODE_ENV !== "production" &&
    process.env.LOCAL_DASHBOARD_PREVIEW === "true" &&
    ["localhost", "127.0.0.1", "::1"].includes(authHost)
  );
}

async function resolveSslCa(): Promise<string | undefined> {
  const inlinePem = process.env.DATABASE_SSL_CA_PEM?.trim();
  if (inlinePem) return inlinePem.replace(/\\n/g, "\n");
  const caFile = process.env.DATABASE_SSL_CA_FILE?.trim();
  if (!caFile) return undefined;
  if (existsSync(caFile)) return readFile(caFile, "utf8");
  for (const fallback of [
    path.resolve(process.cwd(), "prod-ca-2021.crt"),
    path.resolve(process.cwd(), "..", "prod-ca-2021.crt"),
  ]) {
    if (existsSync(fallback)) return readFile(fallback, "utf8");
  }
  console.warn(`[Server] Ignoring missing DATABASE_SSL_CA_FILE path: ${caFile}`);
  return undefined;
}

async function authorizeActor(request: IncomingMessage): Promise<ActorContext> {
  if (localPreviewEnabled()) {
    return {
      oid: "local-preview",
      name: "Local Preview",
      email: process.env.LOCAL_PREVIEW_USER_EMAIL ?? "local-preview@meshdefend.ai",
      department: "Leadership",
      roles: ["admin", "approver", "member"],
    };
  }
  if (!pool) throw new ApiError(503, "PostgreSQL is required for assigned team access.");
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new ApiError(503, "AUTH_SECRET is not configured for the backend.");
  const headers = new Headers();
  for (const [key, value] of Object.entries(request.headers)) {
    if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join(", ") : value);
  }
  const cookieHeader = headers.get("cookie") ?? "";
  const defaultSecure = process.env.AUTH_URL
    ? process.env.AUTH_URL.startsWith("https://")
    : process.env.NODE_ENV === "production";
  let token = await getToken({ req: { headers }, secret, secureCookie: defaultSecure });
  if (!token?.sub) {
    const hasSecureCookie = /\b__Secure-authjs\.session-token=/.test(cookieHeader);
    const hasPlainCookie = /\bauthjs\.session-token=/.test(cookieHeader);
    if (hasSecureCookie && !defaultSecure) {
      token = await getToken({ req: { headers }, secret, secureCookie: true });
    } else if (hasPlainCookie && defaultSecure) {
      token = await getToken({ req: { headers }, secret, secureCookie: false });
    }
  }
  const oid = typeof token?.sub === "string" ? token.sub : "";
  if (!oid) throw new ApiError(401, "Sign in with an assigned MeshDefend account.");
  const tokenSessionVersion =
    typeof (token as Record<string, unknown>)?.sessionVersion === "number"
      ? ((token as Record<string, unknown>).sessionVersion as number)
      : undefined;
  return loadActorContext(pool, oid, tokenSessionVersion);
}

async function enforceRbacAndQuota(
  db: Pool | undefined,
  actor: ActorContext,
  rawMethod: string,
  rawPathname: string,
) {
  const method = rawMethod.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return;

  const pathname = rawPathname.replace(/\/+$/, "") || "/";
  if (
    pathname === "/api/team/presence" ||
    pathname === "/api/team/notifications/read" ||
    pathname === "/api/team/notifications/clear" ||
    pathname === "/api/team/preferences"
  ) {
    return;
  }

  assertCanWrite(actor);

  if (
    (pathname.startsWith("/api/knowledge-brain") && pathname !== "/api/knowledge-brain/test-retrieval") ||
    pathname === "/api/linkedin-skills/memory" ||
    pathname.startsWith("/api/linkedin-skills/memory/") ||
    pathname === "/api/linkedin-skills/knowledge-docs" ||
    pathname.startsWith("/api/linkedin-skills/knowledge-docs/") ||
    pathname === "/api/cyber-incidents/config" ||
    pathname.startsWith("/api/cyber-incidents/capabilities")
  ) {
    assertRole(actor, ["admin", "approver"], "Only Admins or Approvers can modify Shared Brand Brain settings, capability registry, and GTM configuration.");
  }

  if (
    method === "DELETE" &&
    (pathname.startsWith("/api/cyber-incidents/sources") ||
      pathname.startsWith("/api/blog-intelligence/sources") ||
      pathname.startsWith("/api/rfps/sources") ||
      pathname.startsWith("/api/hiring-radar/sources") ||
      /^\/api\/rfps\/[0-9a-f-]{36}$/i.test(pathname) ||
      /^\/api\/hiring-radar\/[0-9a-f-]{36}$/i.test(pathname))
  ) {
    assertRole(actor, ["admin", "approver"], "Only Admins or Approvers can remove intelligence sources.");
  }

  if (
    (method === "PATCH" && pathname === "/api/founder-hub/drafts") ||
    (method === "POST" && /^\/api\/linkedin-skills\/sessions\/[^/]+\/actions$/i.test(pathname))
  ) {
    assertRole(actor, ["admin", "approver"], "Only Admins or Approvers can approve or reject queued drafts and actions.");
  }

  if (method === "POST") {
    if (/^\/api\/cyber-incidents\/(sync|sync-24h|collect|backfill-180d|deep-briefs|digest)$/.test(pathname)) {
      await consumeUserQuota(db, actor.oid, "cyber_sync", Number(process.env.QUOTA_CYBER_SYNC_HOURLY ?? 20));
    } else if (
      pathname === "/api/social-intelligence/linkedin" ||
      /^\/api\/people-tracker\/(backfill|retry-daily)$/.test(pathname)
    ) {
      await consumeUserQuota(db, actor.oid, "social_scan", Number(process.env.QUOTA_SOCIAL_SCAN_HOURLY ?? 15));
    } else if (/^\/api\/blog-intelligence\/(scrape-live|schedule\/trigger)$/.test(pathname)) {
      await consumeUserQuota(db, actor.oid, "blog_scrape", Number(process.env.QUOTA_BLOG_SCRAPE_HOURLY ?? 25));
    } else if (
      /^\/api\/blog-intelligence\/(generate-blog|generate-newsletter|chat|summarize)$/.test(pathname) ||
      /^\/api\/founder-hub\/(drafts\/generate|chat)$/.test(pathname) ||
      pathname === "/api/knowledge-brain/promote-edits" ||
      /^\/api\/linkedin-skills\/sessions\/[^/]+\/messages$/i.test(pathname) ||
      /^\/api\/super-intelligence\/sessions\/[^/]+\/messages(\/stream)?$/i.test(pathname) ||
      pathname === "/api/super-intelligence/pet/turn" ||
      /^\/api\/(rfps|cyber-incidents)\/[^/]+\/ask-ai$/i.test(pathname)
    ) {
      await consumeUserQuota(db, actor.oid, "ai_generate", Number(process.env.QUOTA_AI_GENERATE_HOURLY ?? 50));
    } else if (
      /^\/api\/rfps\/(harvest|track-url|import\.xlsx|rescore|re-read-all)$/.test(pathname) ||
      /^\/api\/rfps\/[^/]+\/(reverify|draft-brief|upload-pdf|analyze-proposal)$/.test(pathname)
    ) {
      await consumeUserQuota(db, actor.oid, "rfp_ops", Number(process.env.QUOTA_RFP_OPS_HOURLY ?? 40));
    } else if (pathname === "/api/hiring-radar/sync") {
      await consumeUserQuota(db, actor.oid, "hiring_sync", Number(process.env.QUOTA_HIRING_SYNC_HOURLY ?? 20));
    }
  }
}

function maybeAuditAction(actor: ActorContext, method: string, pathname: string) {
  const m = method.toUpperCase();
  if (m === "GET" || m === "HEAD" || m === "OPTIONS" || pathname.startsWith("/api/team/")) return;
  let action = "";
  let entityType = "workspace";
  if (pathname.startsWith("/api/knowledge-brain")) {
    action = `knowledge_brain.${m.toLowerCase()}`;
    entityType = "knowledge_brain";
  } else if (m === "PATCH" && pathname === "/api/founder-hub/drafts") {
    action = "founder_draft.reviewed";
    entityType = "generated_draft";
  } else if (m === "POST" && /^\/api\/super-intelligence\/sessions\/[^/]+\/actions$/i.test(pathname)) {
    action = "super_intel.action_decided";
    entityType = "super_intel_action";
  } else if (/^\/api\/cyber-incidents\/(sync|sync-24h|collect|backfill-180d)$/.test(pathname)) {
    action = "cyber_incidents.sync_triggered";
    entityType = "cyber_incidents";
  } else if (m === "DELETE" && pathname.startsWith("/api/cyber-incidents/sources")) {
    action = "cyber_source.deleted";
    entityType = "cyber_source";
  } else if (m === "DELETE" && pathname.startsWith("/api/blog-intelligence/sources")) {
    action = "blog_source.deleted";
    entityType = "blog_source";
  } else if (m === "DELETE" && pathname === "/api/social-intelligence/linkedin/posts") {
    action = "social_post.deleted";
    entityType = "linkedin_post";
  } else if (/^\/api\/blog-intelligence\/(generate-blog|generate-newsletter)$/.test(pathname)) {
    action = "blog_intelligence.generated";
    entityType = "blog_content";
  }
  if (action) {
    void recordAuditEvent(pool, {
      actorOid: actor.oid,
      action,
      entityType,
      entityId: pathname,
      details: { actorName: actor.name, method: m, path: pathname },
    });
  }
}

async function loadLocalEnvFile() {
  try {
    const rawEnv = await readFile(new URL("../../.env", import.meta.url), "utf8");
    for (const line of rawEnv.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed.slice(eq + 1).trim();
      if (key && !process.env[key]) {
        process.env[key] = val;
      }
    }
  } catch {
    // Root .env is optional in containerized deployments where env vars are injected directly.
  }
}

async function initialize() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    if (!localPreviewEnabled()) {
      throw new Error("DATABASE_URL is required outside local dashboard preview.");
    }
    return;
  }

  const sslCa = process.env.DATABASE_SSL === "true" ? await resolveSslCa() : undefined;
  const ssl = process.env.DATABASE_SSL === "true"
    ? {
        rejectUnauthorized: process.env.DATABASE_SSL_ALLOW_SELF_SIGNED !== "true",
        ...(sslCa ? { ca: sslCa } : {}),
      }
    : undefined;

  const poolMax = Math.max(2, Number(process.env.DATABASE_POOL_MAX || 3));
  const bossMax = Math.max(1, Number(process.env.PGBOSS_POOL_MAX || 1));

  pool = new Pool({
    connectionString: databaseUrl,
    ssl,
    max: poolMax,
    connectionTimeoutMillis: 8_000,
  });

  const migrations: Array<[string, string]> = [
    ["001_linkedin_search", "../db/001_linkedin_search.sql"],
    ["002_social_watchlist", "../db/002_social_watchlist.sql"],
    ["003_social_saved_posts", "../db/003_social_saved_posts.sql"],
    ["004_people_tracker", "../db/004_people_tracker.sql"],
    ["005_saved_people_tracker_posts", "../db/005_saved_people_tracker_posts.sql"],
    ["006_linkedin_intelligence", "../db/006_linkedin_intelligence.sql"],
    ["schema", "../db/schema.sql"],
    ["007_linkedin_skills", "../db/007_linkedin_skills.sql"],
    ["008_blog_intelligence", "../db/008_blog_intelligence.sql"],
    ["009_super_intelligence", "../db/009_super_intelligence.sql"],
    ["010_workspace_knowledge_brain", "../db/010_workspace_knowledge_brain.sql"],
    ["011_cyber_incidents", "../db/011_cyber_incidents.sql"],
  ["012_cyber_incidents_briefs", "../db/012_cyber_incidents_briefs.sql"],
    ["013_cyber_incidents_saved", "../db/013_cyber_incidents_saved.sql"],
    ["014_cyber_incidents_dedupe", "../db/014_cyber_incidents_dedupe.sql"],
    ["015_team_auth_rbac", "../db/015_team_auth_rbac.sql"],
    ["016_team_saves_and_hygiene", "../db/016_team_saves_and_hygiene.sql"],
    ["017_team_collaboration_notifications", "../db/017_team_collaboration_notifications.sql"],
    ["018_campaigns_and_digests", "../db/018_campaigns_and_digests.sql"],
    ["019_super_intel_hybrid_rag", "../db/019_super_intel_hybrid_rag.sql"],
    ["020_newsletter_subscribers", "../db/020_newsletter_subscribers.sql"],
    ["021_rfp_radar", "../db/021_rfp_radar.sql"],
    ["022_hiring_radar", "../db/022_hiring_radar.sql"],
    ["023_hiring_radar_dedupe_and_schedule", "../db/023_hiring_radar_dedupe_and_schedule.sql"],
    ["024_company_management", "../db/024_company_management.sql"],
    ["025_company_careers_v2", "../db/025_company_careers_v2.sql"],
    ["026_contact_inquiries", "../db/026_contact_inquiries.sql"],
    ["027_cyber_incidents_sales_queue", "../db/027_cyber_incidents_sales_queue.sql"],
    ["028_cyber_incidents_extra_info", "../db/028_cyber_incidents_extra_info.sql"],
    ["029_rfp_deep_proposal_analysis", "../db/029_rfp_deep_proposal_analysis.sql"],
    ["030_notifications_dismissed_at", "../db/030_notifications_dismissed_at.sql"],
    ["031_personal_follow_ups", "../db/031_personal_follow_ups.sql"],
    ["032_personal_todos", "../db/032_personal_todos.sql"],
    ["033_personal_todos_time_recurrence", "../db/033_personal_todos_time_recurrence.sql"],
    ["034_personal_notes", "../db/034_personal_notes.sql"],
    ["035_rfp_fit_clarity", "../db/035_rfp_fit_clarity.sql"],
    ["036_contextual_ask_threads", "../db/036_contextual_ask_threads.sql"],
    ["037_global_pet_copilot", "../db/037_global_pet_copilot.sql"],
    ["038_website_cms", "../db/038_website_cms.sql"],
  ];

  for (const [name, relPath] of migrations) {
    const sql = await readFile(new URL(relPath, import.meta.url), "utf8");
    await applySchema(pool, name, sql);
  }
  console.log("[Boot] Database migrations verified.");

  const peopleAutoScan = process.env.PEOPLE_TRACKER_AUTO_SCAN_ENABLED === "true";
  if (peopleAutoScan && process.env.LINKEDIN_CORPUS_AUTO_SCAN_ENABLED === "true") {
    throw new Error("Enable only one scheduled Apify profile collector to avoid duplicate paid runs.");
  }
  if (peopleAutoScan && !process.env.APIFY_API_TOKEN) {
    throw new Error("APIFY_API_TOKEN is required when PEOPLE_TRACKER_AUTO_SCAN_ENABLED=true.");
  }
  if (peopleAutoScan && !isChatModelConfigured()) {
    throw new Error("GROQ_API_KEY, GEMINI_API_KEY, or a configured LiteLLM endpoint is required when PEOPLE_TRACKER_AUTO_SCAN_ENABLED=true.");
  }
  if (process.env.SOCIAL_AUTO_SCAN_ENABLED === "true" && !process.env.APIFY_API_TOKEN) {
    throw new Error("APIFY_API_TOKEN is required when SOCIAL_AUTO_SCAN_ENABLED=true.");
  }

  if (process.env.APIFY_API_TOKEN || isChatModelConfigured()) {
    boss = new PgBoss({
      connectionString: databaseUrl,
      ssl,
      max: bossMax,
      connectionTimeoutMillis: 8_000,
    });
    boss.on("error", (error: Error) => console.error("Background queue connection error:", error.message));
    await boss.start();
    console.log("[Boot] PgBoss started; registering background schedulers...");
    await registerBackgroundSchedulers({
      pool,
      boss,
      peopleTracker,
      runDailySocialScan: socialController.runDailySocialScan,
      peopleAutoScan,
    });
  }

  console.log("[Boot] Schedulers ready; syncing knowledge base...");
  await syncTejasKnowledge(pool);
}

function errorResponse(error: unknown) {
  if (error instanceof ApiError) return { status: error.status, body: { error: error.message } };
  console.error("[Server] Unhandled request error:", error);
  return { status: 500, body: { error: "The MeshDefend backend could not complete the request." } };
}

async function handle(request: IncomingMessage, response: ServerResponse) {
  let url: URL;
  try {
    url = new URL(request.url ?? "/", `http://${request.headers.host ?? "127.0.0.1"}`);
  } catch {
    return sendJson(response, 400, { error: "Malformed request URL or Host header." });
  }
  if (request.method === "GET" && url.pathname === "/health") {
    return sendJson(response, 200, {
      status: "ok",
      ready: initDone,
      ...(initError ? { error: initError } : {}),
    });
  }

  if (!initDone && initPromise) {
    await initPromise;
  }
  if (initError) {
    return sendJson(response, 503, { error: "The MeshDefend backend could not complete initialization." });
  }

  try {
    const actor = await authorizeActor(request);
    const ownerOid = actor.oid;
    const reqMethod = request.method ?? "GET";
    await enforceRbacAndQuota(pool, actor, reqMethod, url.pathname);

    if (await handleTeamRoutes({ request, response, url, actor, pool })) {
      return;
    }
    if (await handlePersonalRoutes({ request, response, url, actor, pool })) {
      return;
    }
    if (await handleKnowledgeBrain({
      request,
      response,
      url,
      ownerOid,
      pool,
      boss,
    })) {
      maybeAuditAction(actor, reqMethod, url.pathname);
      return;
    }
    if (url.pathname.startsWith("/api/super-intelligence/")) {
      await handleSuperIntelligence({
        request,
        response,
        url,
        ownerOid,
        actor,
        pool,
        boss,
        peopleTracker,
      });
      maybeAuditAction(actor, reqMethod, url.pathname);
      return;
    }
    if (url.pathname.startsWith("/api/blog-intelligence/")) {
      await handleBlogIntelligence(request, response, url, ownerOid, pool ?? null, boss ?? null, actor.name);
      maybeAuditAction(actor, reqMethod, url.pathname);
      return;
    }
    if (url.pathname === "/api/cyber-incidents" || url.pathname.startsWith("/api/cyber-incidents/")) {
      await handleCyberIncidents(request, response, url, ownerOid, pool ?? null, { triggeredByName: actor.name, actor });
      maybeAuditAction(actor, reqMethod, url.pathname);
      return;
    }
    if (await handleRfpRoutes({ request, response, url, ownerOid, actor, pool, boss })) {
      return;
    }
    if (await handleHiringRadarRoutes({ request, response, url, ownerOid, actor, pool, boss })) {
      return;
    }
    if (url.pathname.startsWith("/api/linkedin-skills/")) {
      await handleLinkedinSkills(request, response, url, ownerOid, pool, boss);
      maybeAuditAction(actor, reqMethod, url.pathname);
      return;
    }
    if (url.pathname.startsWith("/api/founder-hub/")) {
      await handleFounderHub(request, response, url, ownerOid, pool, boss, actor);
      maybeAuditAction(actor, reqMethod, url.pathname);
      return;
    }
    if (await handlePeopleTracker({ request, response, url, ownerOid, pool, boss, peopleTracker })) {
      maybeAuditAction(actor, reqMethod, url.pathname);
      return;
    }
    if (await socialController.handleSocialIntelligence(request, response, url, ownerOid)) {
      maybeAuditAction(actor, reqMethod, url.pathname);
      return;
    }

    return sendJson(response, 404, { error: "Backend route not found." });
  } catch (error) {
    if (response.headersSent) {
      if (!response.writableEnded) response.end();
      return;
    }
    const result = errorResponse(error);
    return sendJson(response, result.status, result.body);
  }
}

await loadLocalEnvFile();
const port = Number(process.env.PORT || process.env.BACKEND_PORT || 4100);
const host = process.env.BACKEND_HOST || (process.env.PORT ? "0.0.0.0" : "127.0.0.1");
const server = createServer((request, response) => {
  void handle(request, response);
});
server.listen(port, host, () => console.log(`MeshDefend backend listening at http://${host}:${port}`));

initPromise = initialize()
  .then(() => {
    initDone = true;
    console.log("[Boot] Backend initialization complete.");
  })
  .catch((err) => {
    initError = err instanceof Error ? err.message : String(err);
    console.error("[Boot] Backend initialization failed:", err);
  });

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => server.close(() => {
    void Promise.all([boss?.stop(), pool?.end()]).finally(() => process.exit(0));
  }));
}
