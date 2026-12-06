import assert from "node:assert/strict";
import test from "node:test";
import {
  canonicalRoleEquivalenceKey,
  extractHiringTechTags,
  HIRING_ROLE_CATALOG,
  matchHiringRole,
  OPENCLAWAI_CORE_BATCHES,
  OPENCLAWAI_EXEC_BATCHES,
} from "./hiring-taxonomy.js";

test("role catalog includes all major role families and > 230 unique roles", () => {
  assert.ok(HIRING_ROLE_CATALOG.length >= 235, `Expected >= 235 roles, got ${HIRING_ROLE_CATALOG.length}`);
  const families = new Set(HIRING_ROLE_CATALOG.map((r) => r.roleFamily));
  assert.equal(families.size, 12);
});

test("openclawai query batches obey the <= 5 searchTerms cap and exclude bare CRO/CIO", () => {
  for (const batch of [...OPENCLAWAI_CORE_BATCHES, ...OPENCLAWAI_EXEC_BATCHES]) {
    assert.ok(batch.length >= 1 && batch.length <= 5);
    for (const term of batch) {
      assert.notEqual(term.toUpperCase(), "CRO");
      assert.notEqual(term.toUpperCase(), "CIO");
      assert.equal(/\s+OR\s+/i.test(term), false);
    }
  }
});

test("matches exact titles across cyber resilience, continuity, risk, and C-suite", () => {
  const m1 = matchHiringRole("Global Head of Cyber Resilience");
  assert.equal(m1.matched, true);
  assert.equal(m1.roleFamily, "cyber_resilience");
  assert.equal(m1.seniorityTier, "vp_head");
  assert.equal(m1.needsLlmVerification, false);

  const m2 = matchHiringRole("VP, Business Continuity — Americas", "Enterprise ISO 22301 & DORA recovery.");
  assert.equal(m2.matched, true);
  assert.equal(m2.roleFamily, "business_continuity");
  assert.equal(m2.seniorityTier, "vp_head");

  const m3 = matchHiringRole("Deputy CISO");
  assert.equal(m3.matched, true);
  assert.equal(m3.roleFamily, "c_suite_executive");
  assert.equal(m3.seniorityTier, "c_suite");

  const m4 = matchHiringRole("Principal Technology Risk Consultant");
  assert.equal(m4.matched, true);
  assert.equal(m4.roleFamily, "technology_risk");
  assert.equal(m4.seniorityTier, "architect_specialist");

  const m5 = matchHiringRole("IT Service Continuity Specialist");
  assert.equal(m5.matched, true);
  assert.equal(m5.roleFamily, "it_service_continuity");
});

test("rejects Chief Revenue Officer, Chief Investment Officer, and Climate Resilience noise", () => {
  const revCro = matchHiringRole(
    "Chief Revenue Officer (CRO)",
    "Lead global sales pipeline, RevOps, and quota attainment across EMEA.",
  );
  assert.equal(revCro.matched, false);

  const invCio = matchHiringRole(
    "Chief Investment Officer (CIO)",
    "Oversee hedge fund asset allocation and private equity portfolio management.",
  );
  assert.equal(invCio.matched, false);

  const climate = matchHiringRole(
    "Director of Climate Resilience",
    "Lead coastal resilience and urban flood adaptation initiatives.",
  );
  assert.equal(climate.matched, false);
});

test("flags social hiring posts for LLM intent verification", () => {
  const postMatch = matchHiringRole(
    "We are hiring a VP of Cyber Resilience!",
    "DM me if you have led cleanroom cyber recovery with Rubrik and ServiceNow under DORA.",
    "linkedin_hiring_post",
  );
  assert.equal(postMatch.matched, true);
  assert.equal(postMatch.roleFamily, "cyber_resilience");
  assert.equal(postMatch.needsLlmVerification, true);
});

test("extractHiringTechTags identifies resilience vendors and regulations", () => {
  const tags = extractHiringTechTags(
    "Experience with Rubrik, Cohesity, ServiceNow BCM, ISO 22301, DORA, and cleanroom immutable backup.",
  );
  assert.deepEqual(tags, ["Rubrik", "Cohesity", "ServiceNow", "DORA", "ISO 22301", "Cleanroom Recovery", "Immutable Backup"]);
});

test("canonicalRoleEquivalenceKey collapses VP/Sr/GM/region variations", () => {
  assert.equal(
    canonicalRoleEquivalenceKey("VP, Cyber Resilience"),
    canonicalRoleEquivalenceKey("Vice President of Cyber Resilience (Remote)"),
  );
  assert.equal(
    canonicalRoleEquivalenceKey("Cyber Resilience VP — Americas"),
    canonicalRoleEquivalenceKey("VP, Cyber Resilience"),
  );
  assert.equal(
    canonicalRoleEquivalenceKey("Sr. Director of Business Continuity - India"),
    canonicalRoleEquivalenceKey("Senior Director, Business Continuity"),
  );
  assert.equal(
    canonicalRoleEquivalenceKey("GM of Technology Resilience"),
    canonicalRoleEquivalenceKey("General Manager of Technology Resilience"),
  );
});

test("word-boundary role matching avoids partial-word false positives like Credit Risk Manager -> IT Risk Manager", () => {
  const creditRisk = matchHiringRole(
    "Credit Risk Manager",
    "Manage retail consumer loan underwriting models and credit portfolio loss provisions.",
  );
  assert.equal(creditRisk.matched, false);

  const itRisk = matchHiringRole("Senior IT Risk Manager", "Enterprise technology risk governance.");
  assert.equal(itRisk.matched, true);
  assert.equal(itRisk.roleFamily, "it_risk");
});
