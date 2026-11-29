import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { Pool, type QueryResult, type QueryResultRow } from "pg";

let pool: Pool | undefined;

function resolveConnectionString(rawUrl: string): string {
  if (process.env.DATABASE_FORCE_SESSION_POOLER === "true") return rawUrl;
  try {
    const parsed = new URL(rawUrl);
    // Vercel/Next.js runs stateless SQL queries; use Supabase Transaction Pooler (6543) to avoid exhausting Session Mode (pool_size: 15).
    if (parsed.hostname.endsWith(".pooler.supabase.com") && (!parsed.port || parsed.port === "5432")) {
      parsed.port = "6543";
      return parsed.toString();
    }
  } catch {}
  return rawUrl;
}

function isTransientDbError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const code = "code" in err && typeof err.code === "string" ? err.code : "";
  const msg = "message" in err && typeof err.message === "string" ? err.message : "";
  if (code === "XX000" || code === "53300" || code === "57P01" || code === "ECONNRESET" || code === "ETIMEDOUT") {
    return true;
  }
  return /EMAXCONNSESSION|max clients reached|timeout exceeded|connection terminated/i.test(msg);
}

function resolveSslCa(): string | undefined {
  const inlinePem = process.env.DATABASE_SSL_CA_PEM?.trim();
  if (inlinePem) return inlinePem.replace(/\\n/g, "\n");
  const caFile = process.env.DATABASE_SSL_CA_FILE?.trim();
  if (!caFile) return undefined;
  if (existsSync(caFile)) return readFileSync(caFile, "utf8");
  for (const fallback of [
    path.resolve(process.cwd(), "prod-ca-2021.crt"),
    path.resolve(process.cwd(), "..", "prod-ca-2021.crt"),
  ]) {
    if (existsSync(fallback)) return readFileSync(fallback, "utf8");
  }
  console.warn(`[DB] Ignoring missing DATABASE_SSL_CA_FILE path: ${caFile}`);
  return undefined;
}

export function getPool(): Pool {
  const rawUrl = process.env.DATABASE_URL;
  if (!rawUrl) throw new Error("DATABASE_URL is not configured.");
  if (!pool) {
    const connectionString = resolveConnectionString(rawUrl);
    const ca = process.env.DATABASE_SSL === "true" ? resolveSslCa() : undefined;
    const poolMax = Math.max(1, Number(process.env.DATABASE_POOL_MAX || (process.env.VERCEL ? 2 : 3)));
    pool = new Pool({
      connectionString,
      ssl: process.env.DATABASE_SSL === "true"
        ? {
            rejectUnauthorized: process.env.DATABASE_SSL_ALLOW_SELF_SIGNED !== "true",
            ...(ca ? { ca } : {}),
          }
        : undefined,
      max: poolMax,
      idleTimeoutMillis: process.env.VERCEL ? 5_000 : 15_000,
      connectionTimeoutMillis: 10_000,
    });
  }
  return pool;
}

export async function query<T extends QueryResultRow>(
  text: string,
  values: readonly unknown[] = [],
): Promise<QueryResult<T>> {
  const params = [...values];
  try {
    return await getPool().query<T>(text, params);
  } catch (err) {
    if (!isTransientDbError(err)) throw err;
    await new Promise((resolve) => setTimeout(resolve, 250));
    return getPool().query<T>(text, params);
  }
}
