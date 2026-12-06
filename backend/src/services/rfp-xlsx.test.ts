import test from "node:test";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import {
  buildDeterministicNoticeKey,
  canonicalizeRfpUrl,
  computeCanonicalUrlHash,
  computeIsLateDiscovery,
  ContactEntrySchema,
  countryCodeToExcelLabel,
  hashUrl,
  normalizeRfpCountry,
  parseDeadlineWithTimezone,
  RFP_XLSX_HEADERS,
  RfpOpportunityInputSchema,
  sanitizeSpreadsheetCell,
  tokenSetRatio,
} from "../lib/rfp-contracts.js";
import {
  buildRfpWorkbookBuffer,
  parseRfpWorkbookBuffer,
  SAMPLE_RFP_FIXTURES,
} from "./rfp-xlsx.js";

test("Country normalization & Excel label mapping for US, IN, and ID", () => {
  assert.equal(normalizeRfpCountry("USA"), "US");
  assert.equal(normalizeRfpCountry("United States"), "US");
  assert.equal(normalizeRfpCountry("United States of America"), "US");
  assert.equal(normalizeRfpCountry("India"), "IN");
  assert.equal(normalizeRfpCountry("Indonesia"), "ID");
  assert.equal(normalizeRfpCountry("Republik Indonesia"), "ID");
  assert.equal(normalizeRfpCountry("Germany"), null);
  assert.equal(normalizeRfpCountry("Unknown", "US"), "US");

  assert.equal(countryCodeToExcelLabel("US"), "USA");
  assert.equal(countryCodeToExcelLabel("IN"), "India");
  assert.equal(countryCodeToExcelLabel("ID"), "Indonesia");
});

test("IANA timezone & US DST deadline parsing across PST, PDT, PT, EST, EDT, IST, WIB, WITA, WIT, and open RFIs", () => {
  // Winter PST (-08:00)
  const pst = parseDeadlineWithTimezone("2026-01-15 17:00 PST", "US");
  assert.equal(pst.tz, "America/Los_Angeles");
  assert.equal(pst.utc?.toISOString(), "2026-01-16T01:00:00.000Z");
  assert.equal(pst.isVerifiedHint, true);

  // Summer PDT (-07:00)
  const pdt = parseDeadlineWithTimezone("2026-07-15 17:00 PDT", "US");
  assert.equal(pdt.tz, "America/Los_Angeles");
  assert.equal(pdt.utc?.toISOString(), "2026-07-16T00:00:00.000Z");
  assert.equal(pdt.isVerifiedHint, true);

  // Generic PT respects US DST transitions by date (2026 DST: Mar 8 -> Nov 1)
  const ptWinter = parseDeadlineWithTimezone("2026-01-15 17:00 PT", "US");
  const ptSummer = parseDeadlineWithTimezone("2026-07-15 17:00 PT", "US");
  const ptAfterSpringForward = parseDeadlineWithTimezone("2026-03-08 17:00 PT", "US");
  const ptAfterFallBack = parseDeadlineWithTimezone("2026-11-01 17:00 PT", "US");
  assert.equal(ptWinter.utc?.toISOString(), "2026-01-16T01:00:00.000Z");
  assert.equal(ptSummer.utc?.toISOString(), "2026-07-16T00:00:00.000Z");
  assert.equal(ptAfterSpringForward.utc?.toISOString(), "2026-03-09T00:00:00.000Z");
  assert.equal(ptAfterFallBack.utc?.toISOString(), "2026-11-02T01:00:00.000Z");

  // Explicit IANA & US Eastern EST/EDT
  const laIana = parseDeadlineWithTimezone("2026-07-15 17:00 America/Los_Angeles", "US");
  assert.equal(laIana.utc?.toISOString(), "2026-07-16T00:00:00.000Z");
  const est = parseDeadlineWithTimezone("December 18, 2026 at 5:00 PM EST", "US");
  assert.equal(est.tz, "America/New_York");
  assert.equal(est.utc?.toISOString(), "2026-12-18T22:00:00.000Z");
  const edt = parseDeadlineWithTimezone("July 15, 2026 5:00 PM EDT", "US");
  assert.equal(edt.tz, "America/New_York");
  assert.equal(edt.utc?.toISOString(), "2026-07-15T21:00:00.000Z");

  // India IST (+05:30)
  const ist = parseDeadlineWithTimezone("10-Dec-2026 15:00 IST", "IN");
  assert.equal(ist.tz, "Asia/Kolkata");
  assert.equal(ist.utc?.toISOString(), "2026-12-10T09:30:00.000Z");
  assert.equal(ist.isVerifiedHint, true);

  // Indonesia WIB (+07:00), WITA (+08:00), WIT (+09:00) including Indonesian month names
  const wib = parseDeadlineWithTimezone("15 Desember 2026 17:00 WIB", "ID");
  assert.equal(wib.tz, "Asia/Jakarta");
  assert.equal(wib.utc?.toISOString(), "2026-12-15T10:00:00.000Z");

  const wita = parseDeadlineWithTimezone("2026-12-15 17:00 WITA", "ID");
  assert.equal(wita.tz, "Asia/Makassar");
  assert.equal(wita.utc?.toISOString(), "2026-12-15T09:00:00.000Z");

  const wit = parseDeadlineWithTimezone("2026-12-15 17:00 WIT", "ID");
  assert.equal(wit.tz, "Asia/Jayapura");
  assert.equal(wit.utc?.toISOString(), "2026-12-15T08:00:00.000Z");

  // Null open/continuous RFIs and tentative deadlines
  const openRfi = parseDeadlineWithTimezone("Open / Continuous (RFI)", "US");
  assert.equal(openRfi.utc, null);
  assert.equal(openRfi.isVerifiedHint, false);

  const tentative = parseDeadlineWithTimezone("2026-12-18 (tentative)", "US");
  assert.ok(tentative.utc instanceof Date);
  assert.equal(tentative.isVerifiedHint, false);
});

test("Deterministic normalized_notice_key vs GeM portal ID (GEM/2026/B/8284644)", () => {
  // Real public portal ID preserves formatting and normalizes deterministically
  const gem1 = buildDeterministicNoticeKey({
    country: "IN",
    stableNoticeId: "GEM/2026/B/8284644",
    buyerOrg: "NIELIT",
    opportunityTitle: "Managed SOC Services",
    deadlineUtc: new Date("2026-12-10T09:30:00.000Z"),
  });
  const gem2 = buildDeterministicNoticeKey({
    country: "IN",
    stableNoticeId: "gem-2026-b-8284644 ",
    buyerOrg: "Different Formatting Inc",
    opportunityTitle: "Different Title",
    deadlineUtc: null,
  });
  assert.equal(gem1.isInternalKey, false);
  assert.equal(gem1.stableNoticeId, "GEM/2026/B/8284644");
  assert.equal(gem1.normalizedNoticeKey, "IN:gem-2026-b-8284644");
  assert.equal(gem1.normalizedNoticeKey, gem2.normalizedNoticeKey);

  // Missing or internal-key notice IDs derive deterministic SHA256 independent of discovery time
  const missing1 = buildDeterministicNoticeKey({
    country: "US",
    stableNoticeId: "",
    buyerOrg: "Thurston Economic Development Council",
    opportunityTitle: "Managed Cybersecurity Operations",
    deadlineUtc: new Date("2026-12-19T01:00:00.000Z"),
  });
  const missing2 = buildDeterministicNoticeKey({
    country: "US",
    stableNoticeId: "No public notice ID (internal key)",
    buyerOrg: "Thurston Economic Development Council",
    opportunityTitle: "Managed Cybersecurity Operations",
    deadlineUtc: "2026-12-19T01:00:00.000Z",
  });
  // Re-importing the synthesized INT-... ID still produces the identical internal key
  const reimportedSynthetic = buildDeterministicNoticeKey({
    country: "US",
    stableNoticeId: missing1.stableNoticeId,
    buyerOrg: "Thurston Economic Development Council",
    opportunityTitle: "Managed Cybersecurity Operations",
    deadlineUtc: new Date("2026-12-19T01:00:00.000Z"),
  });

  assert.equal(missing1.isInternalKey, true);
  assert.equal(missing2.isInternalKey, true);
  assert.match(missing1.stableNoticeId, /^INT-[0-9A-F]{12}$/);
  assert.match(missing1.normalizedNoticeKey, /^internal:US:[0-9a-f]{24}$/);
  assert.equal(missing1.normalizedNoticeKey, missing2.normalizedNoticeKey);
  assert.equal(missing1.normalizedNoticeKey, reimportedSynthetic.normalizedNoticeKey);

  // Changing deadline date changes the deterministic internal key (not discovery date)
  const differentDeadline = buildDeterministicNoticeKey({
    country: "US",
    stableNoticeId: "internal key",
    buyerOrg: "Thurston Economic Development Council",
    opportunityTitle: "Managed Cybersecurity Operations",
    deadlineUtc: new Date("2026-12-25T01:00:00.000Z"),
  });
  assert.notEqual(missing1.normalizedNoticeKey, differentDeadline.normalizedNoticeKey);
});

test("Late discovery calculation and non-URL official column fallback to aggregator hash", () => {
  const firstSeen = new Date("2026-12-01T00:00:00.000Z");
  assert.equal(
    computeIsLateDiscovery({
      taggedLate: false,
      deadlineUtc: new Date("2026-12-11T00:00:00.000Z"), // exactly 10 days
      firstSeenAt: firstSeen,
    }),
    true,
  );
  assert.equal(
    computeIsLateDiscovery({
      taggedLate: false,
      deadlineUtc: new Date("2026-12-11T00:00:01.000Z"), // 10 days + 1s
      firstSeenAt: firstSeen,
    }),
    false,
  );
  assert.equal(
    computeIsLateDiscovery({
      taggedLate: false,
      deadlineUtc: null, // open/continuous RFI
      firstSeenAt: firstSeen,
    }),
    false,
  );
  assert.equal(
    computeIsLateDiscovery({
      taggedLate: true,
      deadlineUtc: new Date("2027-06-01T00:00:00.000Z"),
      firstSeenAt: firstSeen,
    }),
    true,
  );

  // Non-URL status prose in official column returns "" and falls back to aggregator URL hash
  const nonUrlStatus = "No direct public buyer portal URL posted (see BidNet aggregator)";
  const aggUrl = "https://WWW.bidnetdirect.com/washington/thurston-edc/?utm_source=email&b=2&a=1#top";
  const aggUrlClean = "https://bidnetdirect.com/washington/thurston-edc?a=1&b=2";

  assert.equal(canonicalizeRfpUrl(nonUrlStatus), "");
  assert.equal(hashUrl(nonUrlStatus), "");
  assert.equal(canonicalizeRfpUrl(aggUrl), aggUrlClean);
  assert.equal(
    computeCanonicalUrlHash(nonUrlStatus, aggUrl),
    hashUrl(aggUrlClean),
  );
  assert.notEqual(computeCanonicalUrlHash(nonUrlStatus, aggUrl), "");
  assert.equal(computeCanonicalUrlHash("", "Not a URL either"), "");
});

test("Excel formula injection sanitization protects .xlsx string cells and .csv", () => {
  assert.equal(sanitizeSpreadsheetCell("=CMD|'/C calc'!A0"), "'=CMD|'/C calc'!A0");
  assert.equal(sanitizeSpreadsheetCell("+123"), "'+123");
  assert.equal(sanitizeSpreadsheetCell("-1+1"), "'-1+1");
  assert.equal(sanitizeSpreadsheetCell("@SUM(A1:A5)"), "'@SUM(A1:A5)");
  assert.equal(sanitizeSpreadsheetCell("\t=1+1"), "'\t=1+1");
  assert.equal(sanitizeSpreadsheetCell("\r+123"), "'\r+123");
  // Idempotent on already-escaped cells
  assert.equal(sanitizeSpreadsheetCell("'=CMD"), "'=CMD");

  const maliciousFixture = {
    ...SAMPLE_RFP_FIXTURES[0],
    buyer_org: "=CMD|'/C calc'!A0",
    budget_emd_text: "+123",
    notes: "@SUM(A1:A2)",
    requirements_verified: "@SUM(1,2)",
    stated_tech_incumbent: "-2+3",
  };
  const buf = buildRfpWorkbookBuffer([maliciousFixture]);
  const wb = XLSX.read(buf, { type: "buffer" });
  const ws = wb.Sheets[wb.SheetNames[0]];

  // A2 = Buyer Organization, H2 = Budget / EMD, N2 = Verified Requirements, O2 = Stated Tech
  assert.equal(ws["A2"]?.f, undefined);
  assert.equal(ws["A2"]?.t, "s");
  assert.equal(ws["A2"]?.v, "'=CMD|'/C calc'!A0");
  assert.equal(ws["H2"]?.v, "'+123");
  assert.equal(ws["N2"]?.v, "'@SUM(1,2)");
  assert.equal(ws["O2"]?.v, "'-2+3");
});

test("Lossless 19-column .xlsx export -> re-import round-trip parity across Thurston EDC, GEM/2026/B/8284644, and Indonesia INAPROC", () => {
  assert.equal(RFP_XLSX_HEADERS.length, 19);

  const buf1 = buildRfpWorkbookBuffer(SAMPLE_RFP_FIXTURES);
  const wb1 = XLSX.read(buf1, { type: "buffer" });
  const headerRows = XLSX.utils.sheet_to_json<string[]>(wb1.Sheets[wb1.SheetNames[0]], {
    header: 1,
  });
  assert.deepEqual(headerRows[0], [...RFP_XLSX_HEADERS]);

  const parsed1 = parseRfpWorkbookBuffer(buf1);
  assert.equal(parsed1.length, 3);

  const buf2 = buildRfpWorkbookBuffer(parsed1);
  const parsed2 = parseRfpWorkbookBuffer(buf2);
  assert.equal(parsed2.length, 3);

  for (let i = 0; i < SAMPLE_RFP_FIXTURES.length; i++) {
    const orig = SAMPLE_RFP_FIXTURES[i];
    const p1 = parsed1[i];
    const p2 = parsed2[i];

    assert.equal(p1.buyer_org, orig.buyer_org);
    assert.equal(p1.country, orig.country);
    assert.equal(p1.opportunity_title, orig.opportunity_title);
    assert.equal(p1.original_title, orig.original_title);
    assert.equal(p1.stable_notice_id, orig.stable_notice_id);
    assert.equal(p1.normalized_notice_key, orig.normalized_notice_key);
    assert.equal(p1.is_internal_key, orig.is_internal_key);
    assert.equal(p1.issue_date_text, orig.issue_date_text);
    assert.equal(p1.is_late_discovery, orig.is_late_discovery);
    assert.equal(p1.bid_deadline_display, orig.bid_deadline_display);
    assert.equal(p1.bid_deadline_tz, orig.bid_deadline_tz);
    assert.equal(
      (p1.bid_deadline_utc as Date | null)?.toISOString(),
      new Date(orig.bid_deadline_utc as Date).toISOString(),
    );
    assert.equal(p1.deadline_is_verified, orig.deadline_is_verified);
    assert.equal(p1.budget_emd_text, orig.budget_emd_text);
    assert.equal(p1.budget_verified, orig.budget_verified);
    assert.equal(p1.verified_status_summary, orig.verified_status_summary);
    assert.equal(p1.portal_status, orig.portal_status);
    assert.equal(p1.notice_stage, orig.notice_stage);
    assert.equal(p1.official_source_url, orig.official_source_url);
    assert.equal(p1.aggregator_url, orig.aggregator_url);
    assert.equal(p1.canonical_url_hash, orig.canonical_url_hash);
    assert.equal(p1.verification_tier, orig.verification_tier);
    assert.equal(p1.verification_flag_notes, orig.verification_flag_notes);
    assert.equal(p1.requirements_verified, orig.requirements_verified);
    assert.equal(p1.stated_tech_incumbent, orig.stated_tech_incumbent);
    assert.deepEqual(p1.tech_tags, orig.tech_tags);
    assert.equal(p1.buyer_team, orig.buyer_team);
    assert.equal(p1.contacts_display, orig.contacts_display);
    assert.equal(p1.fit_route, orig.fit_route);
    assert.equal(p1.fit_score, orig.fit_score);
    assert.equal(p1.meshdefend_fit_analysis, orig.meshdefend_fit_analysis);
    assert.equal(p1.technical_eligibility_risks, orig.technical_eligibility_risks);
    assert.equal(p1.procurement_route, orig.procurement_route);
    assert.equal(p1.outreach_rationale, orig.outreach_rationale);
    assert.equal(p1.submission_channel_json.method, orig.submission_channel_json.method);
    assert.equal(p1.submission_channel_json.portal_url, orig.submission_channel_json.portal_url);

    // Second round-trip parity
    assert.deepEqual(p2.raw_import_row, p1.raw_import_row);
    assert.equal(p2.normalized_notice_key, p1.normalized_notice_key);
    assert.equal(p2.canonical_url_hash, p1.canonical_url_hash);
  }

  // Verify Thurston EDC specific behaviors
  assert.equal(parsed1[0].is_internal_key, true);
  assert.equal(parsed1[0].budget_verified, false);
  assert.equal(
    parsed1[0].canonical_url_hash,
    hashUrl("https://www.bidnetdirect.com/washington/thurston-edc-managed-cybersecurity-rfp"),
  );
  assert.ok(
    parsed1[0].contacts_json.some(
      (c) => c.kind === "corporate_directory_only" && c.do_not_bypass_procurement === true,
    ),
  );

  // Verify India GeM specific behaviors
  assert.equal(parsed1[1].stable_notice_id, "GEM/2026/B/8284644");
  assert.equal(parsed1[1].normalized_notice_key, "IN:gem-2026-b-8284644");
  assert.equal(parsed1[1].budget_verified, true);
  assert.equal(parsed1[1].contacts_json[0]?.kind, "verified_rfp_contact");

  // Verify Indonesia INAPROC specific behaviors
  assert.equal(parsed1[2].raw_language, "id");
  assert.equal(parsed1[2].is_late_discovery, true);
  assert.equal(parsed1[2].notice_stage, "PLAN_RUP");
});

test("Flexible header aliases, empty-row skipping, and selective lossless raw_import_row preservation", () => {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([
    ["MESHDEFEND RFP RADAR EXPORT"], // banner row before actual headers
    [
      "Agency",
      "Jurisdiction",
      "RFP Title",
      "Solicitation Number",
      "Bid End Date",
      "Budget",
      "Source URL",
      "Fit Analysis",
    ],
    ["", "", "", "", "", "", "", ""], // empty row to skip
    [
      "City of Olympia",
      "United States",
      "SOC & MDR Renewal",
      "COL-2026-09",
      "2026-12-20 14:00 PST",
      "USD 250,000",
      "https://olympiawa.gov/rfp/col-2026-09",
      "MSP_PARTNER_COSELL (79/100) Partner with regional VAR",
    ],
  ]);
  XLSX.utils.book_append_sheet(wb, ws, "Imported");
  const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });

  const parsed = parseRfpWorkbookBuffer(buf);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].buyer_org, "City of Olympia");
  assert.equal(parsed[0].country, "US");
  assert.equal(parsed[0].stable_notice_id, "COL-2026-09");
  assert.equal(parsed[0].fit_route, "MSP_PARTNER_COSELL");
  assert.equal(parsed[0].fit_score, 79);
  assert.equal(parsed[0].budget_verified, true);
  assert.equal(parsed[0].raw_import_row?.["Country"], "United States");

  // Unmodified country preserves raw "United States"; modified fit_route synthesizes new value
  const edited = {
    ...parsed[0],
    fit_route: "DIRECT_BID" as const,
    fit_score: 91,
    meshdefend_fit_analysis: "Direct MeshDefend SOC bid approved",
  };
  const exportedBuf = buildRfpWorkbookBuffer([edited]);
  const exportedWb = XLSX.read(exportedBuf, { type: "buffer" });
  const exportedRows = XLSX.utils.sheet_to_json<Record<string, string>>(
    exportedWb.Sheets[exportedWb.SheetNames[0]],
  );
  assert.equal(exportedRows[0]["Country"], "United States");
  assert.match(exportedRows[0]["MeshDefend Fit & Route"], /^\[DIRECT_BID \(91\/100\)\]/);
});

test("Zod contracts enforce corporate_directory_only anti-bypass guardrails and tokenSetRatio dedupe", () => {
  assert.throws(() =>
    ContactEntrySchema.parse({
      kind: "corporate_directory_only",
      name: "Jane Doe",
      do_not_bypass_procurement: false,
    }),
  );

  const valid = ContactEntrySchema.parse({
    kind: "corporate_directory_only",
    name: "Jane Doe",
    role: "CISO",
    do_not_bypass_procurement: true,
  });
  assert.equal(valid.kind, "corporate_directory_only");

  const validRecord = RfpOpportunityInputSchema.parse({
    buyer_org: "NIELIT",
    country: "IN",
    opportunity_title: "Managed SOC & SIEM Services",
  });
  assert.equal(validRecord.country, "IN");
  assert.equal(validRecord.verification_tier, "AGGREGATOR_ONLY");

  const sim = tokenSetRatio(
    "Managed Security Operations Center SOC and MDR Services",
    "SOC and MDR Managed Security Operations Center Services",
  );
  assert.ok(sim > 90, `Expected tokenSetRatio > 90, got ${sim}`);
});

test("parseRfpWorkbookBuffer marks Open rows with past deadlines as deadline_passed and unwraps formula guards", () => {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([
    [
      "Buyer Organization",
      "Country",
      "Opportunity Title",
      "Notice / Tender ID",
      "Bid Deadline",
      "Verified Portal Status",
      "Official Source URL",
    ],
    [
      "'-ACME Cyber Corp",
      "USA",
      "Ransomware Readiness Assessment",
      "ACME-PAST-01",
      "2025-01-15 17:00 EST",
      "Open on official portal",
      "https://example.gov/rfp/1",
    ],
  ]);
  XLSX.utils.book_append_sheet(wb, ws, "RFP Radar");
  const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
  const parsed = parseRfpWorkbookBuffer(buf);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].buyer_org, "-ACME Cyber Corp");
  assert.equal(parsed[0].portal_status, "deadline_passed");
});
