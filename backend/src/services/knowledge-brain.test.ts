import assert from "node:assert/strict";
import test from "node:test";
import type { Pool } from "pg";
import {
  buildBudgetedBrainContext,
  compileDynamicRules,
  defaultBrandBrain,
  escapeRegexLiteral,
  isValidCronExpression,
  isValidIanaTimeZone,
  loadBrandBrain,
  projectFormulasForPlanner,
  resolveClaimMappingForDoc,
  slugifyBrainKey,
  syncDocChunksToKb,
} from "./knowledge-brain.js";

test("Knowledge Brain returns safe deterministic defaults when pool is null (offline test safety)", async () => {
  const brain = await loadBrandBrain(null, "owner-x");
  assert.equal(brain.brand.companyName, "MeshDefend");
  assert.equal(brain.brand.newsletterName, "What The Resilience (WTR Brief)");
  assert.equal(brain.activeAuthor.slug, "tejaspandit1");
  assert.ok(brain.rules.bannedPhrases.includes("game changer"));
  assert.equal(brain.frameworks.filter((f) => f.kind === "formula").length, 20);
  assert.equal(brain.frameworks.filter((f) => f.kind === "angle").length, 10);
});

test("Competitor battlecards map to external_blog and can never masquerade as verified_internal", () => {
  const mapped = resolveClaimMappingForDoc({
    category: "competitor_battlecard",
    trustTier: "verified_internal",
  });
  assert.equal(mapped.effectiveTrustTier, "external_blog");
  assert.equal(mapped.claimType, "external_source");
  assert.equal(mapped.sourceType, "external_blog");
  assert.equal(mapped.verified, false);

  const internal = resolveClaimMappingForDoc({
    category: "approved_claims",
    trustTier: "verified_internal",
  });
  assert.equal(internal.effectiveTrustTier, "verified_internal");
  assert.equal(internal.claimType, "approved_claim");
  assert.equal(internal.verified, true);
});

test("Deactivated or disabled knowledge docs remove chunks from tejas_knowledge_base immediately", async () => {
  const queries: Array<{ sql: string; args: unknown[] }> = [];
  const pool = {
    query: async (sql: string, args: unknown[] = []) => {
      queries.push({ sql, args });
      return { rows: [], rowCount: 1 };
    },
  } as unknown as Pool;

  const res = await syncDocChunksToKb(pool, "owner-a", {
    id: "11111111-1111-4111-8111-111111111111",
    ownerOid: "owner-a",
    slug: "secret-case-study",
    title: "Secret Case Study",
    category: "case_study",
    trustTier: "verified_internal",
    authorProfileId: null,
    injectMode: "rag_search",
    isActive: false,
    contentMarkdown: "Confidential customer metric that was toggled off.",
    legacyPath: null,
    version: 1,
  });

  assert.equal(res.chunksIndexed, 0);
  assert.equal(queries.length, 1);
  assert.match(queries[0].sql, /DELETE FROM tejas_knowledge_base/i);
  assert.equal(queries[0].args[0], "workspace-doc/owner-a/secret-case-study");
});

test("Budgeted Brain Context respects Groq 8,000 TPM ceiling even with massive always_core docs", async () => {
  const fakeBrain = defaultBrandBrain("owner-a");
  fakeBrain.alwaysCoreDocs = Array.from({ length: 12 }, (_, idx) => ({
    id: `doc-${idx}`,
    ownerOid: "owner-a",
    slug: `massive-doc-${idx}`,
    title: `Massive Playbook ${idx}`,
    category: "company_product" as const,
    trustTier: "verified_internal" as const,
    authorProfileId: null,
    injectMode: "always_core" as const,
    isActive: true,
    contentMarkdown: "Architectural detail ".repeat(500),
    legacyPath: null,
    version: 1,
  }));

  const pool = {
    query: async (sql: string) => {
      if (sql.includes("count(*)::int FROM workspace_brand_config")) {
        return { rows: [{ bc: 1, wr: 1, ap: 1 }] };
      }
      if (sql.includes("WITH b AS")) {
        return {
          rows: [
            {
              brand: {
                company_name: "AcmeCyber",
                owned_domains: ["acmecyber.io"],
                competitor_domains: ["legacy.com"],
                positioning_summary: "Autonomous cyber cleanroom recovery.",
                target_audiences: fakeBrain.brand.targetAudiences,
                newsletter_name: "Acme Dispatch",
                newsletter_tagline: "Weekly Intel",
                newsletter_footer: "AcmeCyber Labs",
                newsletter_accent_hex: "#1e293b",
                timezone: "Asia/Kolkata",
                blog_sync_cron: "0 9 * * *",
                people_sync_cron: "0 10 * * *",
                social_sync_cron: "0 9 * * *",
                blog_lookback_days: 95,
              },
              authors: [
                {
                  id: "00000000-0000-4000-8000-000000000002",
                  owner_oid: "owner-a",
                  slug: "ravi-cto",
                  display_name: "Ravi Sharma",
                  role_title: "CTO",
                  linkedin_profile_url: "https://www.linkedin.com/in/ravi-cto",
                  voice_summary: "Direct systems engineering perspective.",
                  style_post_urns: [],
                  is_default: true,
                  active: true,
                },
              ],
              rules: {
                banned_phrases: ["synergy"],
                preferred_terms: [],
                editorial_standards_prompt: "Keep sentences crisp.",
                blog_system_prompt: "Deep tech.",
                newsletter_system_prompt: "Weekly brief.",
                require_closing_question: false,
                allow_question_hooks: true,
                max_post_chars: 2200,
                length_presets: fakeBrain.rules.lengthPresets,
                post_types: fakeBrain.rules.postTypes,
              },
              frameworks: [],
              core_docs: fakeBrain.alwaysCoreDocs.map((d) => ({
                id: d.id,
                owner_oid: d.ownerOid,
                slug: d.slug,
                title: d.title,
                category: d.category,
                trust_tier: d.trustTier,
                author_profile_id: null,
                inject_mode: d.injectMode,
                is_active: true,
                content_markdown: d.contentMarkdown,
                legacy_path: null,
                version: 1,
              })),
            },
          ],
        };
      }
      return { rows: [] };
    },
    connect: async () => ({
      query: async () => ({ rows: [] }),
      release() {},
    }),
  } as unknown as Pool;

  const ctx = await buildBudgetedBrainContext(pool, "owner-a", "cleanroom AD recovery");
  assert.ok(ctx.estimatedTokens <= 2450, `Expected <= 2450 tokens, got ${ctx.estimatedTokens}`);
  assert.ok(ctx.coreBrandAuthorPrompt.includes("AcmeCyber"));
  assert.ok(ctx.coreBrandAuthorPrompt.includes("Ravi Sharma"));
});

test("Planner formula projection prioritizes goal and strictly caps at <= 22 items", () => {
  const brain = defaultBrandBrain("owner-a");
  for (let i = 21; i <= 35; i++) {
    brain.frameworks.push({
      id: `custom-${i}`,
      ownerOid: "owner-a",
      code: `F${i}`,
      kind: "formula",
      name: `Custom Formula ${i}`,
      summary: "Custom structure",
      skeleton: "Hook\nBody",
      metadata: { goals: ["saves"], useWhen: "Always", caution: "Check facts" },
      isActive: true,
      sortOrder: i,
    });
  }
  const projected = projectFormulasForPlanner(brain, "saves");
  assert.equal(projected.length, 22);
  assert.ok(projected.slice(0, 6).every((f) => f.goals.includes("saves")));
});

test("Validators for cron, IANA timezone, regex escaping, slugify, and compiled rules work", () => {
  assert.equal(isValidCronExpression("0 9 * * *"), true);
  assert.equal(isValidCronExpression("0 9 * *"), false);
  assert.equal(isValidCronExpression("invalid cron string !"), false);
  assert.equal(isValidIanaTimeZone("Asia/Kolkata"), true);
  assert.equal(isValidIanaTimeZone("Mars/Olympus_Mons"), false);
  assert.equal(slugifyBrainKey("references/company-knowledge.md"), "company-knowledge");
  assert.equal(escapeRegexLiteral("C++ / Acme.io (2026)"), "C\\+\\+ / Acme\\.io \\(2026\\)");

  const brain = defaultBrandBrain("owner-a");
  brain.brand.companyName = "A+ Security";
  brain.brand.ownedDomains = ["aplus-sec.io"];
  const compiled = compileDynamicRules(brain);
  assert.ok(compiled.companyNames.includes("A+ Security"));
  assert.ok(compiled.companyNames.includes("aplus-sec"));
});
