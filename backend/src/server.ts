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
import { syncTejasKnowledge } from "./lib/agents/tejas-memory.js";
import { handleBlogIntelligence } from "./routes/blog-intelligence.js";
import { handleFounderHub } from "./routes/founder-hub.js";
import { handleCyberIncidents } from "./routes/cyber-incidents.js";
import { handleKnowledgeBrain } from "./routes/knowledge-brain.js";
import { handleLinkedinSkills } from "./routes/linkedin-skills.js";
import { handlePeopleTracker } from "./routes/people-tracker.js";
import { createSocialIntelligenceController } from "./routes/social-intelligence.js";
import { handleSuperIntelligence } from "./routes/super-intelligence.js";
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

async function authorizedOwner(request: IncomingMessage) {
  if (localPreviewEnabled()) return "local-preview";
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
  const result = await pool.query(
    `SELECT 1 FROM app_users u JOIN app_user_roles r USING (entra_oid)
      WHERE u.entra_oid = $1 AND u.active = true LIMIT 1`,
    [oid],
  );
  if (!result.rowCount) throw new ApiError(403, "This account is not assigned to the MeshDefend dashboard.");
  return oid;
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

  const poolMax = Math.max(2, Number(process.env.DATABASE_POOL_MAX || 4));
  const bossMax = Math.max(1, Number(process.env.PGBOSS_POOL_MAX || 2));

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
  return { status: 500, body: { error: "The MeshDefend backend could not complete the request." } };
}

async function handle(request: IncomingMessage, response: ServerResponse) {
  const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "127.0.0.1"}`);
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
    const ownerOid = await authorizedOwner(request);

    if (await handleKnowledgeBrain({
      request,
      response,
      url,
      ownerOid,
      pool,
      boss,
    })) {
      return;
    }
    if (url.pathname.startsWith("/api/super-intelligence/")) {
      return await handleSuperIntelligence({
        request,
        response,
        url,
        ownerOid,
        pool,
        boss,
        peopleTracker,
      });
    }
    if (url.pathname.startsWith("/api/blog-intelligence/")) {
      return await handleBlogIntelligence(request, response, url, ownerOid, pool ?? null, boss ?? null);
    }
    if (url.pathname === "/api/cyber-incidents" || url.pathname.startsWith("/api/cyber-incidents/")) {
      return await handleCyberIncidents(request, response, url, ownerOid, pool ?? null);
    }
    if (url.pathname.startsWith("/api/linkedin-skills/")) {
      return await handleLinkedinSkills(request, response, url, ownerOid, pool, boss);
    }
    if (url.pathname.startsWith("/api/founder-hub/")) {
      return await handleFounderHub(request, response, url, ownerOid, pool, boss);
    }
    if (await handlePeopleTracker({ request, response, url, ownerOid, pool, boss, peopleTracker })) {
      return;
    }
    if (await socialController.handleSocialIntelligence(request, response, url, ownerOid)) {
      return;
    }

    return sendJson(response, 404, { error: "Backend route not found." });
  } catch (error) {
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
