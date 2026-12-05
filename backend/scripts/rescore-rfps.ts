import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { Pool } from "pg";
import { applySchema } from "../src/lib/migrate.js";
import { rescoreRfpOpportunitiesBatch } from "../src/services/rfp-graph.js";

async function resolveSsl() {
  const sslEnabled = process.env.DATABASE_SSL === "true";
  if (!sslEnabled) return false as const;
  const inlinePem = process.env.DATABASE_SSL_CA_PEM?.trim();
  if (inlinePem) return { rejectUnauthorized: true, ca: inlinePem.replace(/\\n/g, "\n") };
  const caFile = process.env.DATABASE_SSL_CA_FILE?.trim();
  if (caFile) {
    for (const candidate of [caFile, path.resolve(process.cwd(), "prod-ca-2021.crt"), path.resolve(process.cwd(), "..", "prod-ca-2021.crt")]) {
      if (existsSync(candidate)) {
        return { rejectUnauthorized: true, ca: await readFile(candidate, "utf8") };
      }
    }
  }
  return { rejectUnauthorized: false };
}

async function main() {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) throw new Error("DATABASE_URL is required.");
  const pool = new Pool({ connectionString: databaseUrl, ssl: await resolveSsl() });

  try {
    const sql = await readFile(new URL("../db/035_rfp_fit_clarity.sql", import.meta.url), "utf8");
    await applySchema(pool, "035_rfp_fit_clarity", sql);

    const summary = await rescoreRfpOpportunitiesBatch(pool, {
      country: "ALL",
      limit: 1000,
      enableLlmClarity: true,
    });
    console.log("[RFP Rescore Summary]", JSON.stringify(summary));

    const afterCounts = await pool.query(
      `SELECT fit_route, count(*)::int AS count FROM rfp_opportunities WHERE archived_at IS NULL GROUP BY 1 ORDER BY 1`,
    );
    console.log("[Post-Rescore Fit Routes]", JSON.stringify(afterCounts.rows));

    const active = await pool.query(
      `SELECT country, buyer_org, opportunity_title, fit_score, fit_route, tech_tags, matched_capabilities, left(buyer_need_summary, 180) AS need, left(fit_summary_plain, 180) AS fit
         FROM rfp_opportunities
        WHERE archived_at IS NULL AND fit_route <> 'ARCHIVED_NO_FIT'
        ORDER BY fit_score DESC, updated_at DESC`,
    );
    console.log("[Active Positive RFPs]", JSON.stringify(active.rows, null, 2));
  } finally {
    await pool.end();
  }
}

void main().catch((err) => {
  console.error("[rescore-rfps] Failed:", err);
  process.exitCode = 1;
});
