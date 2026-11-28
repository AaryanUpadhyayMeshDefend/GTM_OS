import { createHash } from "node:crypto";
import type { Pool } from "pg";

// Run a schema file only when its contents change; serialize startup across server instances.
export async function applySchema(pool: Pool, name: string, sql: string) {
  const hash=createHash("sha256").update(sql).digest("hex");
  const client=await pool.connect();
  try {
    for(let attempt=0;attempt<3;attempt++) {
      try {
        await client.query("BEGIN");
        await client.query("SELECT pg_advisory_xact_lock(78241915)");
        await client.query("CREATE TABLE IF NOT EXISTS meshdefend_schema_versions (name text PRIMARY KEY, hash text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())");
        const current=await client.query("SELECT hash FROM meshdefend_schema_versions WHERE name=$1",[name]);
        if(current.rows[0]?.hash!==hash) {
          await client.query(sql);
          await client.query("INSERT INTO meshdefend_schema_versions (name,hash) VALUES ($1,$2) ON CONFLICT (name) DO UPDATE SET hash=EXCLUDED.hash,applied_at=now()",[name,hash]);
        }
        await client.query("COMMIT");
        return;
      } catch(error) {
        await client.query("ROLLBACK");
        if(attempt===2 || !(typeof error==="object" && error!==null && "code" in error && ["40P01","40001"].includes(String(error.code)))) throw error;
      }
    }
  } finally { client.release(); }
}
