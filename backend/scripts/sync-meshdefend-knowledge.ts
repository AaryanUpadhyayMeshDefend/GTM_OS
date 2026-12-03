import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { Pool } from "pg";
import {
  CANONICAL_COMPANY_KNOWLEDGE_SUMMARY,
  CANONICAL_VOICE_PROFILE,
} from "../src/lib/skills/templates.js";
import {
  defaultBrandBrain,
  loadBrandBrain,
  updateWorkspaceBrandConfig,
  updateWorkspaceWritingRules,
  upsertWorkspaceKnowledgeDoc,
} from "../src/services/knowledge-brain.js";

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
  return undefined;
}

async function main() {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL must be configured.");
  }

  const sslCa = await resolveSslCa();
  const ssl =
    process.env.DATABASE_SSL_NO_VERIFY === "true"
      ? { rejectUnauthorized: false }
      : sslCa
        ? { rejectUnauthorized: true, ca: sslCa }
        : undefined;

  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl,
    max: 4,
    connectionTimeoutMillis: 10_000,
  });

  try {
    const kbPath = path.resolve(process.cwd(), "..", "MESHDEFEND_KNOWLEDGE_BASE.md");
    const fullMarketingKbMarkdown = await readFile(kbPath, "utf8");

    const ownerRows = await pool.query<{ owner_oid: string }>(
      `SELECT DISTINCT owner_oid FROM workspace_brand_config`,
    );
    const owners = new Set<string>([
      "workspace",
      "local-preview",
      "meshdefend-local-dev",
      ...ownerRows.rows.map((r) => r.owner_oid).filter(Boolean),
    ]);

    const report: Array<Record<string, unknown>> = [];

    for (const ownerOid of owners) {
      const existing = await loadBrandBrain(pool, ownerOid);
      const canonical = defaultBrandBrain(ownerOid);

      await updateWorkspaceBrandConfig(pool, ownerOid, {
        companyName: canonical.brand.companyName,
        ownedDomains: canonical.brand.ownedDomains,
        competitorDomains:
          existing.brand.competitorDomains.length > 0
            ? existing.brand.competitorDomains
            : canonical.brand.competitorDomains,
        positioningSummary: canonical.brand.positioningSummary,
        targetAudiences: canonical.brand.targetAudiences,
        newsletterName: canonical.brand.newsletterName,
        newsletterTagline: canonical.brand.newsletterTagline,
        newsletterFooter: canonical.brand.newsletterFooter,
        newsletterAccentHex: existing.brand.newsletterAccentHex || canonical.brand.newsletterAccentHex,
        timezone: existing.brand.timezone || canonical.brand.timezone,
        blogSyncCron: existing.brand.blogSyncCron || canonical.brand.blogSyncCron,
        peopleSyncCron: existing.brand.peopleSyncCron || canonical.brand.peopleSyncCron,
        socialSyncCron: existing.brand.socialSyncCron || canonical.brand.socialSyncCron,
        blogLookbackDays: existing.brand.blogLookbackDays || canonical.brand.blogLookbackDays,
      });

      await updateWorkspaceWritingRules(pool, ownerOid, {
        bannedPhrases: canonical.rules.bannedPhrases,
        preferredTerms: canonical.rules.preferredTerms,
        editorialStandardsPrompt: canonical.rules.editorialStandardsPrompt,
        blogSystemPrompt: canonical.rules.blogSystemPrompt,
        newsletterSystemPrompt: canonical.rules.newsletterSystemPrompt,
        requireClosingQuestion: existing.rules.requireClosingQuestion,
        allowQuestionHooks: existing.rules.allowQuestionHooks,
        maxPostChars: existing.rules.maxPostChars,
        lengthPresets: existing.rules.lengthPresets,
        postTypes: existing.rules.postTypes,
      });

      const companyDoc = await upsertWorkspaceKnowledgeDoc(pool, ownerOid, {
        slug: "company-knowledge",
        title: "Company & Product Knowledge",
        category: "company_product",
        trustTier: "verified_internal",
        injectMode: "always_core",
        isActive: true,
        contentMarkdown: CANONICAL_COMPANY_KNOWLEDGE_SUMMARY,
      });

      const voiceDoc = await upsertWorkspaceKnowledgeDoc(pool, ownerOid, {
        slug: "voice-profile",
        title: "Writing Guidelines",
        category: "voice_style",
        trustTier: "author_work",
        injectMode: "always_core",
        isActive: true,
        contentMarkdown: CANONICAL_VOICE_PROFILE,
      });

      const fullKbDoc = await upsertWorkspaceKnowledgeDoc(pool, ownerOid, {
        slug: "meshdefend-marketing-kb",
        title: "MeshDefend | External-Facing Marketing Knowledge Base",
        category: "company_product",
        trustTier: "verified_internal",
        injectMode: "rag_search",
        isActive: true,
        contentMarkdown: fullMarketingKbMarkdown,
      });

      report.push({
        ownerOid,
        companyDocChunks: companyDoc.chunksIndexed,
        voiceDocChunks: voiceDoc.chunksIndexed,
        fullKbChunks: fullKbDoc.chunksIndexed,
      });
    }

    // Remove outdated November draft upload chunks containing unverified claims
    const purgedStaleKb = await pool.query(
      `DELETE FROM tejas_knowledge_base
        WHERE source_file = 'company-doc/local-preview-workspace-note-2026-11-25-84369322'
           OR content ILIKE '%Upto to 80% Lower MMTR%'
           OR (source_file LIKE 'workspace-doc/%' AND content ILIKE '%automated cleanroom recovery validation%')`,
    );

    const updatedRfps = await pool.query(
      `UPDATE rfp_opportunities
          SET meshdefend_fit_analysis = regexp_replace(
                regexp_replace(
                  regexp_replace(
                    meshdefend_fit_analysis,
                    'MeshDefend Continuous Cyber Resilience Baseline',
                    'MeshDefend ResOC Platform Positioning',
                    'g'
                  ),
                  'automated cleanroom recovery validation',
                  'business recovery readiness and service-dependency visibility',
                  'gi'
                ),
                'Aligned with Company & Product Knowledge:[^.]*',
                'Aligned with MeshDefend ResOC business recovery readiness across IT, data protection, and security operations',
                'gi'
              ),
              updated_at = NOW()
        WHERE meshdefend_fit_analysis ILIKE '%MeshDefend Continuous Cyber Resilience Baseline%'
           OR meshdefend_fit_analysis ILIKE '%automated cleanroom recovery validation%'
           OR meshdefend_fit_analysis ILIKE '%cleanroom recovery architecture%'`,
    );

    console.log(
      JSON.stringify(
        {
          ok: true,
          syncedOwners: report,
          purgedStaleKbChunks: purgedStaleKb.rowCount ?? 0,
          updatedRfpSummaries: updatedRfps.rowCount ?? 0,
        },
        null,
        2,
      ),
    );
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
