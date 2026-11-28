import test from "node:test";
import assert from "node:assert/strict";
import {
  buildInitialDossierDefaults,
  canonicalizeIncidentUrl,
  hashIncidentUrl,
  mapCisaKevToIncident,
  mapHibpBreachToIncident,
  mapRansomwareLiveToIncident,
  normalizeTitleForDedupe,
  normalizeUtcDate,
  normalizeVictimName,
  passesIncidentKeywordPrefilter,
  stripHtmlToSnippet,
  tokenSetRatio,
} from "./incident-utils.js";

test("URL canonicalization strips tracking params, sorts query keys, and preserves unique victim/breach identifiers", () => {
  const u1 = canonicalizeIncidentUrl("https://WWW.BleepingComputer.com/news/security/test/?utm_source=rss&b=2&a=1#comments");
  const u2 = canonicalizeIncidentUrl("https://bleepingcomputer.com/news/security/test?a=1&b=2&fbclid=xyz");
  assert.equal(u1, "https://bleepingcomputer.com/news/security/test?a=1&b=2");
  assert.equal(u1, u2);
  assert.equal(hashIncidentUrl(u1), hashIncidentUrl(u2));

  const hibp1 = canonicalizeIncidentUrl("https://haveibeenpwned.com/api/v3/breach/Careers360");
  const hibp2 = canonicalizeIncidentUrl("https://haveibeenpwned.com/api/v3/breach/Bromcom");
  const rl1 = canonicalizeIncidentUrl("https://www.ransomlook.io/group/qilin?victim=victim-1");
  const rl2 = canonicalizeIncidentUrl("https://www.ransomlook.io/group/qilin?victim=victim-2");
  assert.notEqual(hibp1, hibp2);
  assert.notEqual(rl1, rl2);
});

test("tokenSetRatio matches near-duplicate breach headlines and avoids false single-word merges", () => {
  const sim = tokenSetRatio("LockBit hits Acme Corp", "Acme Corp hit by LockBit ransomware");
  assert.ok(sim > 85, `Expected similarity > 85, got ${sim}`);

  const unrelated = tokenSetRatio("Microsoft patches Windows kernel bug", "Hospital hit by ransomware disruption");
  assert.ok(unrelated < 50, `Unrelated titles should not merge: ${unrelated}`);
});

test("Stage 5 keyword pre-filter keeps cyber incidents and drops AI product/deals/marketing noise", () => {
  assert.equal(
    passesIncidentKeywordPrefilter("Indian pharma giant hit by Akira ransomware disruption", "Production systems offline"),
    true,
  );
  assert.equal(
    passesIncidentKeywordPrefilter("Acme Security raises $25M Series A funding", "Cloud AI startup webinar tomorrow"),
    false,
  );
  assert.equal(
    passesIncidentKeywordPrefilter("OpenAI warns GPT-6.2 will hit usage limits after billing bug outage", "Product pricing alert for subscribers"),
    false,
  );
  assert.equal(
    passesIncidentKeywordPrefilter("Best antivirus deals for ransomware protection 2026", "Save 50% this week on endpoint security tools"),
    false,
  );
  assert.equal(
    passesIncidentKeywordPrefilter("How a Single API Flaw Exposed 6.2 TB of Sensitive Data Across 250+ Organisations", "CloudSEK research analysis"),
    true,
  );
  assert.equal(
    passesIncidentKeywordPrefilter("Company was religious about backups but sinned by leaving them exposed", "Exposed server backups leaked internal data"),
    true,
  );
  assert.equal(
    passesIncidentKeywordPrefilter("ThreatsDay: 10M NGINX Services at Risk, 250+ Malicious Extensions, AI Server Hijacking", "Security digest"),
    true,
  );
  assert.equal(
    passesIncidentKeywordPrefilter("Norwest Sells ₹262 Cr Stake In Amagi Through Block Deal", "Inc42 startup market report"),
    false,
  );
  assert.equal(
    passesIncidentKeywordPrefilter("Swiggy Instamart Lays Off 340 Employees Amid Organisational Restructuring", "Company statement"),
    false,
  );
});

test("Normalization cleans HTML snippets, UTC dates, and corporate victim suffixes", () => {
  const snippet = stripHtmlToSnippet("<p>Alert: <b>Acme Corp</b> &amp; partners saw &ldquo;downtime&rdquo;.</p><script>x()</script>");
  assert.equal(snippet, 'Alert: Acme Corp & partners saw "downtime".');
  assert.equal(normalizeVictimName("Acme Technologies Pvt. Ltd."), "acme-technologies");
  assert.equal(normalizeTitleForDedupe("Acme Hit by Breach - BleepingComputer"), "acme hit by breach");
  assert.equal(normalizeTitleForDedupe("1Password hacked: Customer names exposed - The Indian Express"), "1password hacked customer names exposed");

  const fallback = new Date("2026-11-27T06:00:00Z");
  assert.equal(normalizeUtcDate("invalid-date", fallback).toISOString(), fallback.toISOString());
});

test("Structured feeds map deterministically with zero LLM calls", () => {
  const kev = mapCisaKevToIncident({
    cveID: "CVE-2026-9999",
    vendorProject: "Ivanti",
    product: "Connect Secure",
    dateAdded: "2026-11-26",
    knownRansomwareCampaignUse: "Known",
  });
  assert.equal(kev.kind, "vulnerability");
  assert.equal(kev.severity, "critical");

  const rl = mapRansomwareLiveToIncident({
    victim: "Tata Power Subsidiary Ltd",
    group: "LockBit",
    country: "IN",
    sector: "Energy",
    discovered: "2026-11-26T10:00:00Z",
  });
  assert.equal(rl.kind, "incident");
  assert.equal(rl.country, "IN");
  assert.equal(rl.type, "ransomware");
  assert.equal(rl.is_material, true);

  const namedUnknownCountry = mapRansomwareLiveToIncident({ victim: "Thomas More University", group: "qilin" });
  assert.equal(namedUnknownCountry.is_material, true);

  const undisclosed = mapRansomwareLiveToIncident({ victim: "Undisclosed Victim", group: "alpha" });
  assert.equal(undisclosed.is_material, false);

  const hibpIndia = mapHibpBreachToIncident({
    Title: "Careers360",
    Domain: "careers360.com",
    PwnCount: 2_500_000,
    BreachDate: "2026-11-14",
    AddedDate: "2026-11-20",
    Description: "Indian higher education portal Careers360 exposed records.",
    DataClasses: ["Email addresses", "Phone numbers"],
  });
  assert.equal(hibpIndia.kind, "incident");
  assert.equal(hibpIndia.country, "IN");
  assert.equal(hibpIndia.type, "data_breach");
  assert.equal(hibpIndia.severity, "critical");
  assert.equal(hibpIndia.incident_date, "2026-11-14");
  assert.equal(hibpIndia.reported_date, "2026-11-20");

  const initDossier = buildInitialDossierDefaults(rl, "https://bleepingcomputer.com/news/tata-power");
  assert.equal(initDossier.outreach_sensitivity, "HIGH");
  assert.equal(initDossier.next_action, "DEFER UNTIL RECOVERY");
  assert.match(initDossier.not_confirmed, /pending deep verification/i);
});
