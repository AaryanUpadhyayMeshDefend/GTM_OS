import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { Pool, type QueryResult, type QueryResultRow } from "pg";

let pool: Pool | undefined;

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
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is not configured.");
  if (!pool) {
    const ca = process.env.DATABASE_SSL === "true" ? resolveSslCa() : undefined;
    pool = new Pool({
      connectionString,
      ssl: process.env.DATABASE_SSL === "true"
        ? {
            rejectUnauthorized: process.env.DATABASE_SSL_ALLOW_SELF_SIGNED !== "true",
            ...(ca ? { ca } : {}),
          }
        : undefined,
      max: 8,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
    });
  }
  return pool;
}

export async function query<T extends QueryResultRow>(
  text: string,
  values: readonly unknown[] = [],
): Promise<QueryResult<T>> {
  return getPool().query<T>(text, [...values]);
}
