import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";
import test from "node:test";
import * as XLSX from "xlsx";
import {
  buildProposalAnalysisBatches,
  extractRfpDocumentBuffer,
  splitProposalIntoSections,
  verifyQuoteInPages,
} from "../lib/rfp-proposal-parser.js";
import {
  analyzeProposalClausesMapPhase,
  deterministicExtractProposalClauses,
  loadProposalCapabilitySnapshot,
  reduceProposalClausesToFit,
} from "./rfp-proposal-reasoner.js";
import { runDocAndLangParser, runMeshDefendFitAnalyst } from "./rfp-graph.js";
import { harvestIndonesiaPengadaanInfo, runCountryHarvest } from "./rfp-harvesters.js";
import { analyzeOpportunityProposal } from "./rfp-proposal-orchestrator.js";
import type { Pool } from "pg";

function buildStoredZip(entries: Array<{ name: string; content: string }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, "utf8");
    const rawBuf = Buffer.from(e.content, "utf8");
    const compBuf = deflateRawSync(rawBuf);

    const localHdr = Buffer.alloc(30);
    localHdr.writeUInt32LE(0x04034b50, 0);
    localHdr.writeUInt16LE(20, 4);
    localHdr.writeUInt16LE(0, 6);
    localHdr.writeUInt16LE(8, 8); // deflate
    localHdr.writeUInt16LE(0, 10);
    localHdr.writeUInt16LE(0, 12);
    localHdr.writeUInt32LE(0, 14);
    localHdr.writeUInt32LE(compBuf.length, 18);
    localHdr.writeUInt32LE(rawBuf.length, 22);
    localHdr.writeUInt16LE(nameBuf.length, 26);
    localHdr.writeUInt16LE(0, 28);

    const cdHdr = Buffer.alloc(46);
    cdHdr.writeUInt32LE(0x02014b50, 0);
    cdHdr.writeUInt16LE(20, 4);
    cdHdr.writeUInt16LE(20, 6);
    cdHdr.writeUInt16LE(0, 8);
    cdHdr.writeUInt16LE(8, 10);
    cdHdr.writeUInt16LE(0, 12);
    cdHdr.writeUInt16LE(0, 14);
    cdHdr.writeUInt32LE(0, 16);
    cdHdr.writeUInt32LE(compBuf.length, 20);
    cdHdr.writeUInt32LE(rawBuf.length, 24);
    cdHdr.writeUInt16LE(nameBuf.length, 28);
    cdHdr.writeUInt16LE(0, 30);
    cdHdr.writeUInt16LE(0, 32);
    cdHdr.writeUInt16LE(0, 34);
    cdHdr.writeUInt16LE(0, 36);
    cdHdr.writeUInt32LE(0, 38);
    cdHdr.writeUInt32LE(offset, 42);

    localParts.push(localHdr, nameBuf, compBuf);
    offset += localHdr.length + nameBuf.length + compBuf.length;
    centralParts.push(cdHdr, nameBuf);
  }

  const cdBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

test("splitProposalIntoSections strips running headers/footers, detects numbered SOW sections, and filters legal boilerplate", () => {
  const pages = [
    {
      page: 1,
      text: [
        "CONFIDENTIAL RFP DOCUMENT - STATE BANK",
        "1. Scope of Work",
        "The bidder must deploy unified observability and immutable backup validation across Veeam and Rubrik clusters.",
        "Page 1 of 4",
      ].join("\n"),
    },
    {
      page: 2,
      text: [
        "CONFIDENTIAL RFP DOCUMENT - STATE BANK",
        "2.1 Technical Architecture & Resilience",
        "Monitor 4-hour RTO / 15-minute RPO readiness across core banking application dependencies.",
        "Page 2 of 4",
      ].join("\n"),
    },
    {
      page: 3,
      text: [
        "CONFIDENTIAL RFP DOCUMENT - STATE BANK",
        "3. General Conditions of Contract",
        "Standard indemnification and arbitration governing laws apply to all commercial vendors submitting bids.",
        "Page 3 of 4",
      ].join("\n"),
    },
    {
      page: 4,
      text: [
        "CONFIDENTIAL RFP DOCUMENT - STATE BANK",
        "4. Eligibility Criteria",
        "Bidder shall hold CERT-In empanelment or OEM Manufacturer Authorization Form (MAF).",
        "Page 4 of 4",
      ].join("\n"),
    },
  ];

  const sections = splitProposalIntoSections(pages, { docName: "SBI-RFP.pdf" });
  assert.ok(sections.length >= 4);
  const scopeSec = sections.find((s) => /Scope of Work/i.test(s.section_ref));
  assert.ok(scopeSec);
  assert.equal(scopeSec.section_type, "technical_scope");
  assert.equal(scopeSec.text.includes("CONFIDENTIAL RFP DOCUMENT"), false);

  const legalSec = sections.find((s) => /General Conditions/i.test(s.section_ref));
  assert.ok(legalSec);
  assert.equal(legalSec.section_type, "boilerplate_legal");

  const batches = buildProposalAnalysisBatches(sections);
  assert.ok(batches.length >= 1);
  assert.equal(batches.some((b) => b.prompt_text.includes("Standard indemnification")), false);
});

test("extractRfpDocumentBuffer parses DOCX OOXML and XLSX BoQ files cleanly", async () => {
  const docxBuf = buildStoredZip([
    {
      name: "word/document.xml",
      content:
        "<w:document><w:body><w:p><w:r><w:t>Section 3.2: Immutable Backup Monitoring</w:t></w:r></w:p><w:p><w:r><w:t>Provide daily Veeam verification across 450 virtual machines.</w:t></w:r></w:p></w:body></w:document>",
    },
  ]);

  const parsedDocx = await extractRfpDocumentBuffer(docxBuf, { filename: "pws.docx" });
  assert.equal(parsedDocx.docFormat, "docx");
  assert.equal(parsedDocx.docRole, "sow_pws");
  assert.ok(parsedDocx.fullText.includes("Immutable Backup Monitoring"));
  assert.ok(parsedDocx.fullText.includes("450 virtual machines"));

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([
    ["Item", "Description", "Qty"],
    ["1", "Next-Gen Firewall Hardware Appliance", "12"],
    ["2", "SIEM & Resilience Telemetry Integration", "1"],
  ]);
  XLSX.utils.book_append_sheet(wb, ws, "Bill of Quantities");
  const xlsxBuf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;

  const parsedXlsx = await extractRfpDocumentBuffer(xlsxBuf, { filename: "boq.xlsx" });
  assert.equal(parsedXlsx.docFormat, "xlsx");
  assert.equal(parsedXlsx.docRole, "boq");
  assert.ok(parsedXlsx.fullText.includes("Next-Gen Firewall Hardware Appliance"));
});

test("verifyQuoteInPages grounds verbatim quotes across pages and detects fabricated claims", () => {
  const pages = [
    { page: 1, text: "Introduction to procurement timelines and EMD requirements." },
    {
      page: 2,
      text: "The vendor must correlate multi-vendor Veeam backup telemetry and validate Crown Jewels application dependencies.",
    },
  ];
  const hit = verifyQuoteInPages(
    "correlate multi-vendor Veeam backup telemetry and validate Crown Jewels application dependencies",
    pages,
    1, // Intentionally off-by-one preferred page
  );
  assert.equal(hit.verified, true);
  assert.equal(hit.matchedPage, 2);

  const fake = verifyQuoteInPages(
    "MeshDefend shall supply forty-eight Cisco Nexus hardware racks on site",
    pages,
    2,
  );
  assert.equal(fake.verified, false);
});

test("Map-Reduce reasoner maps discrete clauses with page citations, blocks roadmap inflation, and rejects AWS Water Supply / Explosive false positives", async () => {
  const snapshot = await loadProposalCapabilitySnapshot(null);

  // 1. Mixed SBI NGFW + DR Monitoring tender with custom LLM attempting a roadmap claim
  const sbiPages = [
    {
      page: 1,
      text: "Section 1: Supply and delivery of twelve (12) Next Generation Firewall physical appliances and rack mounting at DC and DR sites.",
    },
    {
      page: 2,
      text: "Section 2: Integrate firewall logs, multi-vendor backup readiness posture, and application dependency mapping for DC-DR failover.",
    },
    {
      page: 3,
      text: "Section 3: Autonomous zero-touch clean-room recovery orchestration shall restore all servers automatically.",
    },
  ];
  const sections = splitProposalIntoSections(sbiPages, { docName: "SBI-NGFW.pdf" });
  const batches = buildProposalAnalysisBatches(sections);

  const mapRes = await analyzeProposalClausesMapPhase({
    batches,
    sections,
    pages: sbiPages,
    country: "IN",
    rawLanguage: "en",
    opportunityTitle: "Procurement of 12 NGFW Appliances & Resilience Integration",
    buyerOrg: "State Bank of India (GITC)",
    sourceUrl: "https://sbi.bank.in/rfp/ngfw.pdf",
    snapshot,
    customLlmFn: async () => ({
      clauses: [
        {
          clause_id: "SOW-1",
          section_ref: "Section 1",
          page_number: 1,
          requirement: "Supply and install 12 physical Next Generation Firewall appliances at DC and DR sites.",
          source_quote: "Supply and delivery of twelve (12) Next Generation Firewall physical appliances",
          category: "hardware_infra",
          mandatory: true,
          fit_status: "direct_fit", // Deliberately wrong — guardrail must downgrade
          matched_capabilities: ["Unified Observability"],
          how_meshdefend_fits: "Physical hardware supply.",
        },
        {
          clause_id: "SOW-2",
          section_ref: "Section 2",
          page_number: 2,
          requirement: "Integrate firewall telemetry, backup readiness posture, and application dependency mapping for DC-DR failover.",
          source_quote: "Integrate firewall logs, multi-vendor backup readiness posture, and application dependency mapping",
          category: "resilience_dr",
          mandatory: true,
          fit_status: "direct_fit",
          matched_capabilities: ["Unified Observability", "Application Dependency Mapping"],
          how_meshdefend_fits: "Maps upstream/downstream banking service dependencies and correlates backup + firewall telemetry cleanly.",
        },
        {
          clause_id: "SOW-3",
          section_ref: "Section 3",
          page_number: 3,
          requirement: "Automated clean-room recovery orchestration across all servers.",
          source_quote: "Autonomous zero-touch clean-room recovery orchestration shall restore all servers automatically",
          category: "resilience_dr",
          mandatory: true,
          fit_status: "direct_fit", // Deliberately pitches roadmap — guardrail must block!
          matched_capabilities: ["Business Recovery Orchestration"],
          how_meshdefend_fits: "Full automated restoration.",
        },
      ],
    }),
  });

  const s1 = mapRes.clauses.find((c) => c.clause_id === "SOW-1");
  const s2 = mapRes.clauses.find((c) => c.clause_id === "SOW-2");
  const s3 = mapRes.clauses.find((c) => c.clause_id === "SOW-3");
  assert.ok(s1 && s2 && s3);
  assert.equal(s1.fit_status, "out_of_scope");
  assert.equal(s2.fit_status, "direct_fit");
  assert.equal(s2.quote_verified, true);
  assert.equal(s3.fit_status, "adjacent_discovery"); // Roadmap capability downgraded cleanly!
  assert.equal(s3.matched_capabilities?.includes("Business Recovery Orchestration"), false);

  const reduced = reduceProposalClausesToFit({
    clauses: mapRes.clauses,
    country: "IN",
    rawLanguage: "en",
    opportunityTitle: "Procurement of 12 NGFW Appliances & Resilience Integration",
    verificationTier: "PRIMARY_VERIFIED",
    isLateDiscovery: false,
    officialSourceUrl: "https://sbi.bank.in/rfp/ngfw.pdf",
    aggregatorUrl: "",
    combinedRawText: sbiPages.map((p) => p.text).join("\n"),
    capabilitiesVersion: snapshot.capabilitiesVersion,
    docSha256Bundle: "abc123",
    docsRead: 1,
    docsTotal: 1,
    pagesRead: 3,
    sectionsParsed: sections.length,
  });

  assert.equal(reduced.fit_route, "MSP_PARTNER_COSELL");
  assert.ok(reduced.meshdefend_fit_analysis.includes("Section 2"));

  // Contractual "Right to Audit" must never inflate into direct_fit software scope
  const auditPages = [
    {
      page: 33,
      text: "Section 34. RIGHT TO AUDIT: Service Provider shall furnish all relevant information, records/data to the Auditors.",
    },
  ];
  const auditSecs = splitProposalIntoSections(auditPages, { docName: "SBI-Audit.pdf" });
  const auditBatches = buildProposalAnalysisBatches(auditSecs);
  const auditMap = await analyzeProposalClausesMapPhase({
    batches: auditBatches,
    sections: auditSecs,
    pages: auditPages,
    country: "IN",
    rawLanguage: "en",
    opportunityTitle: "Hardware AMC Services",
    buyerOrg: "SBI",
    sourceUrl: "https://sbi.bank.in/amc.pdf",
    snapshot,
    customLlmFn: async () => ({
      clauses: [
        {
          clause_id: "RTA-1",
          section_ref: "Section 34. RIGHT TO AUDIT",
          page_number: 33,
          requirement: "Furnish relevant information and records to Bank auditors upon request.",
          source_quote: "Service Provider shall furnish all relevant information, records/data to the Auditors",
          category: "compliance_governance",
          mandatory: true,
          fit_status: "direct_fit",
          matched_capabilities: ["Unified Observability"],
          how_meshdefend_fits: "Exportable logs.",
        },
      ],
    }),
  });
  assert.equal(auditMap.clauses[0]?.fit_status, "out_of_scope");

  // Generic staffing/pension workflow without resilience/telemetry keywords must never be direct_fit
  const qaMap = await analyzeProposalClausesMapPhase({
    batches: auditBatches,
    sections: auditSecs,
    pages: [{ page: 1, text: "Provide 14 QA testing manpower staff and pension benefit calculator workflows." }],
    country: "IN",
    rawLanguage: "en",
    opportunityTitle: "QA Manpower",
    buyerOrg: "SBI",
    sourceUrl: "https://sbi.bank.in/qa.pdf",
    snapshot,
    customLlmFn: async () => ({
      clauses: [
        {
          clause_id: "QA-1",
          section_ref: "Scope",
          page_number: 1,
          requirement: "Provide 14 QA testing manpower staff and pension workflow enhancements.",
          source_quote: "Provide 14 QA testing manpower staff",
          category: "staffing_managed",
          mandatory: true,
          fit_status: "direct_fit",
          matched_capabilities: ["Unified Observability"],
          how_meshdefend_fits: "Supports QA.",
        },
      ],
    }),
  });
  assert.notEqual(qaMap.clauses[0]?.fit_status, "direct_fit");

  // 2. Physical false-positive rejection: "(AWS) Backup Debris Management" & "Bulk Fuel Storage Tanks"
  const waterFit = await runMeshDefendFitAnalyst({
    country: "US",
    rawLanguage: "en",
    opportunityTitle: "TDA Auxiliary Water Supply (AWS) Backup Debris Management",
    requirementsVerified: "Contractor shall clear river debris around Auxiliary Water Supply (AWS) backup intake structures.",
    statedTechIncumbent: "",
    techTags: [],
    incumbentName: "",
    estateSummary: "",
    verificationTier: "PRIMARY_VERIFIED",
    isLateDiscovery: false,
    officialSourceUrl: "https://sam.gov/opp/fake-aws/view",
    aggregatorUrl: "",
    rawText: "Auxiliary Water Supply (AWS) Backup Debris Management mechanical intake gates.",
  });
  assert.equal(waterFit.fit_route, "ARCHIVED_NO_FIT");
  assert.ok(waterFit.fit_score <= 20);
  assert.equal(waterFit.tech_tags.includes("AWS"), false);
  assert.equal(waterFit.tech_tags.includes("Backup & Recovery"), false);

  // 3. runDocAndLangParser extracts multiple structured clauses instead of collapsing into REQ-1
  const multiParsed = await runDocAndLangParser({
    sourceUrl: "https://sbi.bank.in/rfp/dr.pdf",
    opportunityTitle: "DC-DR Cyber Resilience & Backup Verification",
    rawText: [
      "1. Scope of Work",
      "Deploy unified observability and Veeam backup readiness monitoring with daily verification across core infrastructure.",
      "2. Service Dependencies",
      "Provide Application Dependency Mapping for Crown Jewels payment workloads.",
      "3. Eligibility Criteria",
      "Vendor must submit OEM MAF and CERT-In empanelment credentials.",
    ].join("\n"),
    skipLlm: true,
  });
  assert.ok((multiParsed.requirementClauses?.length ?? 0) >= 2);
});

test("harvesters reject GeM All-Bids portal index pages and strip trailing Indonesian LPSE buyer dashes", async () => {
  const mockFetch = (async (url: string | URL) => {
    const u = String(url);
    if (u.includes("bidplus.gem.gov.in/all-bids")) {
      return new Response(
        "<html><head><title>GeM | All Bids on GeM</title></head><body><a href='https://gem.gov.in/help/guide.pdf'>Help</a></body></html>",
        { status: 200, headers: { "content-type": "text/html" } },
      );
    }
    return new Response(
      `<div class="tender">
        <h4><a href="https://pengadaan.info/lelang/10185026000">Pengadaan Keamanan Jaringan & Backup</a></h4>
        <h5>LPSE Kabupaten Polewali Mandar - Sulawesi Barat</h5>
        <div>Satker : -</div>
        <a href="https://lpse.polmankab.go.id/eproc/lelang/tahap/10185026000">10 Nov 2026 s.d. 18 Des 2027</a>
      </div>`,
      { status: 200, headers: { "content-type": "text/html" } },
    );
  }) as unknown as typeof fetch;

  const mockDns = async () => [{ address: "93.184.216.34", family: 4 }];
  const idItems = await harvestIndonesiaPengadaanInfo("https://pengadaan.info/lelang", {
    fetchFn: mockFetch,
    dnsLookup: mockDns,
    now: new Date("2026-12-01T00:00:00Z"),
  });
  if (idItems[0]?.buyerOrg) {
    assert.equal(idItems[0].buyerOrg.endsWith("—"), false);
    assert.equal(idItems[0].buyerOrg.endsWith("-"), false);
  }

  const mockPool = {
    async query() {
      return {
        rows: [
          {
            id: "in-gem-index",
            name: "GeM Bids",
            source_type: "in_gem_cppp_probe",
            record_kind: "ACTIVE_TENDER",
            country: "IN",
            url: "https://bidplus.gem.gov.in/all-bids",
            is_active: true,
          },
        ],
      };
    },
  } as unknown as import("pg").Pool;

  const gemHarvested = await runCountryHarvest(mockPool, "IN", {
    fetchFn: mockFetch,
    dnsLookup: mockDns,
    sourceIds: ["in-gem-index"],
  });
  assert.equal(gemHarvested.length, 0);
});

test("reduceProposalClausesToFit clips summaries on word boundaries and caps appendix-only compliance matches below Direct Bid", () => {
  const longDirectFit =
    "MeshDefend's operational processes are built around NIST SP 800-53 and SP 800-34 controls, providing continuous monitoring, incident response, and immutable recovery validation across regulated workloads.";
  const longPartialFit =
    "Unified observability aggregates telemetry and feeds it into dashboards that can be consumed by existing BI tools, enabling compliance reporting with zero extra middleware.";

  const baseClauseFields = {
    raw_language: "en",
    citations: [],
    doc_name: "SAM-POI.txt",
    gap_or_boundary: "",
  };

  const clauses = [
    {
      ...baseClauseFields,
      clause_id: "APP-1",
      section_ref: "APPENDIX C",
      page_number: 4,
      requirement: "Comply with NIST SP 800-53 and SP 800-34 controls.",
      source_quote: "NIST SP 800-53 and SP 800-34 controls apply to vendor infrastructure.",
      quote_verified: true,
      category: "security_compliance" as const,
      mandatory: true,
      fit_status: "direct_fit" as const,
      confidence: "high" as const,
      matched_capabilities: ["Unified Observability"],
      how_meshdefend_fits: longDirectFit,
      gap_or_risk: "",
    },
    {
      ...baseClauseFields,
      clause_id: "APP-2",
      section_ref: "APPENDIX C",
      page_number: 4,
      requirement: "Require explicit human approval before executing corrective actions.",
      source_quote: "Human-in-the-loop authorization is mandatory prior to remediation.",
      quote_verified: true,
      category: "security_compliance" as const,
      mandatory: true,
      fit_status: "direct_fit" as const,
      confidence: "high" as const,
      matched_capabilities: ["Agentic Remediation"],
      how_meshdefend_fits: "Agentic Remediation requires explicit human approval.",
      gap_or_risk: "",
    },
    {
      ...baseClauseFields,
      clause_id: "SEC-2",
      section_ref: "Section 2",
      page_number: 2,
      requirement: "Provide dashboards consumed by enterprise BI tools.",
      source_quote: "Dashboards shall integrate with agency BI reporting.",
      quote_verified: true,
      category: "observability" as const,
      mandatory: true,
      fit_status: "partial_cosell" as const,
      confidence: "medium" as const,
      matched_capabilities: ["Unified Observability"],
      how_meshdefend_fits: longPartialFit,
      gap_or_risk: "",
    },
    ...Array.from({ length: 6 }, (_, idx) => ({
      ...baseClauseFields,
      clause_id: `OOS-${idx + 1}`,
      section_ref: "Section 1",
      page_number: 2,
      requirement: `Automate P&F pension claims adjudications workflow module ${idx + 1}.`,
      source_quote: `Automate P&F claims workflow module ${idx + 1}.`,
      quote_verified: true,
      category: "other_out_of_scope" as const,
      mandatory: true,
      fit_status: "out_of_scope" as const,
      confidence: "high" as const,
      matched_capabilities: [],
      how_meshdefend_fits: "MeshDefend does not automate pension claims adjudication.",
      gap_or_risk: "Core workflow out of scope.",
    })),
  ];

  const reduced = reduceProposalClausesToFit({
    clauses,
    country: "US",
    rawLanguage: "en",
    opportunityTitle: "R499--Pension Optimization Initiative (POI) Request for Information (RFI)",
    verificationTier: "PRIMARY_VERIFIED",
    isLateDiscovery: false,
    officialSourceUrl: "https://sam.gov/opp/5e6bd2f5/view",
    aggregatorUrl: "",
    combinedRawText: "",
    capabilitiesVersion: "v1",
    docSha256Bundle: "bundle-1",
    docsRead: 1,
    docsTotal: 1,
    pagesRead: 4,
    sectionsParsed: 5,
  });

  assert.equal(reduced.fit_route, "MSP_PARTNER_COSELL");
  assert.ok(reduced.fit_score <= 54, `expected capped score <= 54, got ${reduced.fit_score}`);
  assert.doesNotMatch(reduced.meshdefend_fit_analysis, /\ban;|wit\.|\s;/);
});

test("analyzeOpportunityProposal enriches World Bank detail URLs via procnotices API and TendersPlus via ng-state JSON", async () => {
  const wbOpp = {
    id: "77777777-7777-4777-8777-777777777777",
    buyer_org: "World Bank / State Digital Program",
    country: "IN",
    opportunity_title: "Setting up of State Data Centre 2.0 (SDC 2.0)",
    official_source_url: "https://projects.worldbank.org/en/projects-operations/procurement-detail/OP00483086",
    aggregator_url: "",
    verification_tier: "PRIMARY_VERIFIED",
    requirements_verified: "Initial short notice",
    requirement_clauses_json: [],
    raw_language: "en",
    attachment_urls: [],
    eligibility_flags: [],
    tech_tags: [],
    deep_analysis_status: "completed",
    deep_analysis_summary_json: null,
  };

  let upsertedPages: Array<{ page: number; text: string }> = [];
  const fetchedUrls: string[] = [];
  const wbPool = {
    async query(sql: string, params: unknown[] = []) {
      if (sql.includes("FROM rfp_opportunities") && sql.includes("WHERE id = $1::uuid")) {
        return { rows: [wbOpp], rowCount: 1 };
      }
      if (sql.includes("FROM rfp_documents") && sql.includes("ORDER BY created_at DESC")) {
        return {
          rows: [
            {
              id: "88888888-8888-4888-8888-888888888888",
              opportunity_id: wbOpp.id,
              source_url: wbOpp.official_source_url,
              filename: "OP00483086",
              doc_role: "notice",
              mime_type: "text/html",
              doc_sha256: "oldsha",
              page_count: 1,
              ocr_needed: false,
              fetch_status: "fetched",
              pages_json: [{ page: 1, text: "Français العربية" }],
            },
          ],
          rowCount: 1,
        };
      }
      if (sql.includes("INSERT INTO rfp_documents")) {
        upsertedPages = JSON.parse(String(params[11] ?? "[]"));
        return { rows: [{ id: "88888888-8888-4888-8888-888888888888", source_url: params[2], filename: params[3], doc_role: params[4], mime_type: params[5], fetch_status: params[9] }], rowCount: 1 };
      }
      if (sql.includes("UPDATE rfp_opportunities") && sql.includes("RETURNING *")) {
        return { rows: [{ ...wbOpp, deep_analysis_status: "completed", requirement_clauses_json: JSON.parse(String(params[1] ?? "[]")) }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
  } as unknown as Pool;

  const res = await analyzeOpportunityProposal(wbPool, wbOpp.id, {
    force: true,
    mockLlm: true,
    dnsLookup: async () => [{ address: "104.18.10.10", family: 4 }],
    fetchFn: (async (url: string | URL | Request) => {
      fetchedUrls.push(String(url));
      return new Response(
        JSON.stringify({
          procnotices: [
            {
              id: "OP00483086",
              bid_reference_no: "IN-CCML-575155-GO-RFB",
              bid_description: "Setting up of State Data Centre 2.0 (SDC 2.0)",
              project_name: "Manipur Infotech eNabled Development Project",
              procurement_method_name: "Request for Bids",
              notice_type: "Invitation for Bids",
              notice_text: "<p>Design, deploy, monitor and maintain immutable backup and SOC disaster recovery controls for State Data Centre 2.0 across 5 years.</p>",
              contact_email: "robert.sharma@gov.in",
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as unknown as typeof fetch,
  });

  assert.equal(res.status, "completed");
  assert.ok(fetchedUrls.some((u) => u.includes("search.worldbank.org/api/v2/procnotices?format=json&id=OP00483086")));
  assert.ok(upsertedPages.some((p) => p.text.includes("State Data Centre 2.0") && p.text.includes("disaster recovery")));
});

test("Map-Reduce proposal guardrails downgrade hallucinated single-app dev/support fits and block zero-direct-fit DIRECT_BID fallthrough", async () => {
  const snapshot = await loadProposalCapabilitySnapshot(null);

  const evPages = [
    {
      page: 1,
      text: "Design, Development, Deployment, Operation, and Maintenance of E-Mobility Portal and App (EV charging). Continuous monitoring and resilience assurance of the EV portal and app.",
    },
  ];
  const evSecs = splitProposalIntoSections(evPages, { docName: "EV-Portal.pdf" });
  const evBatches = buildProposalAnalysisBatches(evSecs);
  const evMap = await analyzeProposalClausesMapPhase({
    batches: evBatches,
    sections: evSecs,
    pages: evPages,
    country: "IN",
    rawLanguage: "en",
    opportunityTitle: "Design, Development, Deployment, Operation, and Maintenance of E-Mobility Portal and App (EV charging) for the State of West Bengal",
    buyerOrg: "World Bank / WBEDGM",
    sourceUrl: "https://projects.worldbank.org/opp/1",
    snapshot,
    customLlmFn: async () => ({
      clauses: [
        {
          clause_id: "EV-1",
          section_ref: "Document Overview",
          page_number: 1,
          requirement: "Operation of the E-Mobility Portal and app, including continuous monitoring and resilience assurance.",
          source_quote: "Continuous monitoring and resilience assurance of the EV portal and app",
          category: "observability_soc",
          mandatory: true,
          fit_status: "direct_fit",
          matched_capabilities: ["Unified Observability"],
          how_meshdefend_fits: "Monitors EV portal.",
        },
      ],
    }),
  });
  assert.equal(evMap.clauses[0]?.fit_status, "out_of_scope");

  const evReduced = reduceProposalClausesToFit({
    clauses: evMap.clauses,
    country: "IN",
    rawLanguage: "en",
    opportunityTitle: "Design, Development, Deployment, Operation, and Maintenance of E-Mobility Portal and App (EV charging) for the State of West Bengal",
    verificationTier: "PRIMARY_VERIFIED",
    isLateDiscovery: false,
    officialSourceUrl: "https://projects.worldbank.org/opp/1",
    aggregatorUrl: "",
    combinedRawText: evPages[0]!.text,
    capabilitiesVersion: snapshot.capabilitiesVersion,
    docSha256Bundle: "ev-1",
    docsRead: 1,
    docsTotal: 1,
    pagesRead: 1,
    sectionsParsed: evSecs.length,
  });
  assert.equal(evReduced.fit_route, "ARCHIVED_NO_FIT");
  assert.ok(evReduced.fit_score <= 20);

  // Offline deterministic extractor on L1 helpdesk / past-performance eligibility never falls through to DIRECT_BID
  const l1Pages = [
    {
      page: 1,
      text: "Post-go-live L1 application support, helpdesk, user assistance and training services. Bidder must submit 3 relevant past performance contracts and earnest money deposit.",
    },
  ];
  const l1Secs = splitProposalIntoSections(l1Pages, { docName: "CDAC-L1.pdf" });
  const l1Clauses = deterministicExtractProposalClauses({
    sections: l1Secs,
    pages: l1Pages,
    sourceUrl: "https://eprocure.gov.in/cdac-1",
    rawLanguage: "en",
    snapshot,
    opportunityTitle: "SELECTION OF AGENCY FOR POST-GO-LIVE L1 APPLICATION SUPPORT, HELPDESK, USER ASSISTANCE AND TRAINING SERVICES",
  });
  const l1Reduced = reduceProposalClausesToFit({
    clauses: l1Clauses,
    country: "IN",
    rawLanguage: "en",
    opportunityTitle: "SELECTION OF AGENCY FOR POST-GO-LIVE L1 APPLICATION SUPPORT, HELPDESK, USER ASSISTANCE AND TRAINING SERVICES",
    verificationTier: "PRIMARY_VERIFIED",
    isLateDiscovery: false,
    officialSourceUrl: "https://eprocure.gov.in/cdac-1",
    aggregatorUrl: "",
    combinedRawText: l1Pages[0]!.text,
    capabilitiesVersion: snapshot.capabilitiesVersion,
    docSha256Bundle: "l1-1",
    docsRead: 1,
    docsTotal: 1,
    pagesRead: 1,
    sectionsParsed: l1Secs.length,
  });
  assert.equal(l1Reduced.fit_route, "ARCHIVED_NO_FIT");

  // Single partial_cosell clause with 0 direct_fit clauses can never default to DIRECT_BID
  const partialOnlyReduced = reduceProposalClausesToFit({
    clauses: [
      {
        clause_id: "SEC-ONLY",
        category: "observability_soc",
        requirement: "Provide multi-vendor telemetry feeds to enterprise SIEM.",
        mandatory: true,
        raw_language: "en",
        citations: [],
        section_ref: "Scope",
        doc_name: "soc.pdf",
        page_number: 1,
        fit_status: "partial_cosell",
        matched_capabilities: ["Unified Observability"],
        how_meshdefend_fits: "Correlates telemetry with existing SIEM.",
        gap_or_boundary: "",
        confidence: "medium",
        quote_verified: true,
      },
    ],
    country: "US",
    rawLanguage: "en",
    opportunityTitle: "Enterprise Telemetry Integration Support",
    verificationTier: "PRIMARY_VERIFIED",
    isLateDiscovery: false,
    officialSourceUrl: "https://sam.gov/opp/soc-1",
    aggregatorUrl: "",
    combinedRawText: "Provide multi-vendor telemetry feeds to enterprise SIEM.",
    capabilitiesVersion: snapshot.capabilitiesVersion,
    docSha256Bundle: "soc-1",
    docsRead: 1,
    docsTotal: 1,
    pagesRead: 1,
    sectionsParsed: 1,
  });
  assert.notEqual(partialOnlyReduced.fit_route, "DIRECT_BID");
  assert.equal(partialOnlyReduced.fit_route, "MSP_PARTNER_COSELL");

  // System prompt passed to Gemini/LLM includes MeshDefend Core KB + workspace kbHighlights
  let seenSystemPrompt = "";
  const kbSnapshot = {
    ...snapshot,
    kbHighlights: ["MeshDefend | External-Facing Marketing Knowledge Base: ResOC complements existing SOC and backup tools."],
  };
  await analyzeProposalClausesMapPhase({
    batches: evBatches,
    sections: evSecs,
    pages: evPages,
    country: "US",
    rawLanguage: "en",
    opportunityTitle: "Enterprise DR Test",
    buyerOrg: "Test Org",
    sourceUrl: "https://sam.gov/opp/kb-check",
    snapshot: kbSnapshot,
    customLlmFn: async ({ systemPrompt }) => {
      seenSystemPrompt = systemPrompt;
      return { clauses: [] };
    },
  });
  assert.match(seenSystemPrompt, /Agent Mesh/);
  assert.match(seenSystemPrompt, /ResOC/);
  assert.match(seenSystemPrompt, /PMVC/);
  assert.match(seenSystemPrompt, /Verified Workspace Knowledge Base Excerpts/);
  assert.match(seenSystemPrompt, /ResOC complements existing SOC/);

  // Coerce stringified page_number (e.g. "3" or "Page 3") returned by Gemini instead of failing Zod validation
  const drPages = [
    {
      page: 3,
      text: "Continuous business resilience and automated disaster recovery orchestration across petabytes of multi-cloud infrastructure.",
    },
  ];
  const drSecs = splitProposalIntoSections(drPages, { docName: "DR-RFP.pdf" });
  const drBatches = buildProposalAnalysisBatches(drSecs);
  const pageCoerceMap = await analyzeProposalClausesMapPhase({
    batches: drBatches,
    sections: drSecs,
    pages: drPages,
    country: "US",
    rawLanguage: "en",
    opportunityTitle: "Enterprise Continuous Business Resilience & DR Orchestration",
    buyerOrg: "Enterprise Treasury",
    sourceUrl: "https://sam.gov/opp/dr-page-coerce",
    snapshot: kbSnapshot,
    customLlmFn: async () => ({
      clauses: [
        {
          clause_id: "DR-3.1",
          section_ref: "Section 3.1",
          doc_name: "DR-RFP.pdf",
          page_number: "3",
          requirement: "Continuous business resilience and automated disaster recovery orchestration across petabytes.",
          source_quote:
            "Continuous business resilience and automated disaster recovery orchestration across petabytes of multi-cloud infrastructure.",
          category: "resilience_dr",
          mandatory: true,
          fit_status: "direct_fit",
          matched_capabilities: ["Unified Observability"],
          how_meshdefend_fits: "Agent Mesh orchestrates recovery readiness across hybrid multi-cloud estates.",
          gap_or_boundary: "",
          confidence: "high",
        },
      ],
    }),
  });
  assert.equal(pageCoerceMap.warnings.length, 0);
  assert.equal(pageCoerceMap.clauses.length, 1);
  assert.equal(pageCoerceMap.clauses[0]?.page_number, 3);

  // Sparse early COOP DR discovery stays visible (RESELLER_ADJACENCY), while IT-out-of-scope does not mark non_it_rejected
  const sparseDrReduced = reduceProposalClausesToFit({
    clauses: [
      {
        clause_id: "DR-1",
        category: "resilience_dr",
        requirement: "Provisioning of an Incident Disaster Recovery Site (IDRS) to facilitate Continuity of Operations Plan (COOP).",
        mandatory: true,
        raw_language: "en",
        citations: [{ source_url: "https://sam.gov/opp/bea-dr", source_label: "SAM", page_or_section: "Overview", quote: "Incident Disaster Recovery Site (IDRS)" }],
        section_ref: "Document Overview",
        doc_name: "solicitation",
        page_number: 1,
        fit_status: "adjacent_discovery",
        matched_capabilities: ["Recovery Readiness Assessment"],
        how_meshdefend_fits: "Supports COOP disaster recovery readiness & dependency visibility.",
        gap_or_boundary: "Clarify IT vs physical IDRS scope.",
        confidence: "medium",
        quote_verified: true,
      },
    ],
    country: "US",
    rawLanguage: "en",
    opportunityTitle: "R--BEA Incident Disaster Recovery",
    verificationTier: "PRIMARY_VERIFIED",
    isLateDiscovery: false,
    officialSourceUrl: "https://sam.gov/opp/bea-dr",
    aggregatorUrl: "",
    combinedRawText: "Provisioning of an Incident Disaster Recovery Site (IDRS) to facilitate implementation of the Continuity of Operations Plan (COOP).",
    capabilitiesVersion: "v1",
    docSha256Bundle: "bundle-dr",
    docsRead: 2,
    docsTotal: 2,
    pagesRead: 2,
    sectionsParsed: 2,
  });
  assert.equal(sparseDrReduced.fit_route, "RESELLER_ADJACENCY");
  assert.ok(sparseDrReduced.fit_score >= 38);
  assert.ok(sparseDrReduced.buyer_need_summary.length > 10);
  assert.ok(sparseDrReduced.fit_summary_plain.length > 10);

  const itSocOutOnly = reduceProposalClausesToFit({
    clauses: [
      {
        clause_id: "SOC-1",
        category: "observability_soc",
        requirement: "Provision of Managed Service Security Operations Center (SOC) along with server and storage maintenance.",
        mandatory: true,
        raw_language: "id",
        citations: [],
        section_ref: "Document Overview",
        doc_name: "notice",
        page_number: 1,
        fit_status: "out_of_scope",
        matched_capabilities: [],
        how_meshdefend_fits: "Staffed SOC delivery sits with partner.",
        gap_or_boundary: "Staffing outside scope.",
        confidence: "medium",
        quote_verified: false,
      },
    ],
    country: "ID",
    rawLanguage: "id",
    opportunityTitle: "Procurement Sewa Services Managed Service SOC serta Pemeliharaan Server dan Storage KPK",
    verificationTier: "PRIMARY_VERIFIED",
    isLateDiscovery: false,
    officialSourceUrl: "https://inaproc.id/kpk-soc",
    aggregatorUrl: "",
    combinedRawText: "Managed Service Security Operations Center (SOC) server and storage maintenance.",
    capabilitiesVersion: "v1",
    docSha256Bundle: "bundle-soc",
    docsRead: 0,
    docsTotal: 1,
    pagesRead: 0,
    sectionsParsed: 1,
  });
  assert.equal(Boolean(itSocOutOnly.summary.score_breakdown?.non_it_rejected), false);
});

test("buildProposalAnalysisBatches accounts for header overhead and map phase keeps valid clauses when one clause has unknown category", async () => {
  const sections = Array.from({ length: 6 }, (_, idx) => ({
    section_id: `SEC-${idx}`,
    doc_name: "solicitation.pdf",
    source_url: "https://sam.gov/opp/test",
    section_ref: `${idx + 1}. Technical Scope ${idx}`,
    section_type: "technical_scope" as const,
    page_start: idx + 1,
    page_end: idx + 1,
    text: "Mandatory immutable cyber recovery and observability SLA validation. ".repeat(20),
    char_count: 1400,
    signal_score: 50 - idx,
  }));
  const batches = buildProposalAnalysisBatches(sections, { maxBatchChars: 3200, maxBatches: 3 });
  assert.ok(batches.length <= 3);
  const batchedIds = batches.flatMap((b) => b.sections.map((s) => s.section_id));
  assert.ok(batchedIds.includes("SEC-0"));
  for (const b of batches) {
    assert.ok(b.char_count <= 3600, `batch char_count unexpectedly bloated: ${b.char_count}`);
  }

  const snapshot = await loadProposalCapabilitySnapshot(null);
  const mapped = await analyzeProposalClausesMapPhase({
    batches: batches.slice(0, 1),
    sections: sections.slice(0, 1),
    pages: [{ page: 1, text: sections[0].text }],
    country: "US",
    rawLanguage: "en",
    opportunityTitle: "Cyber Recovery Assessment",
    buyerOrg: "Agency",
    sourceUrl: "https://sam.gov/opp/test",
    snapshot,
    customLlmFn: async () => ({
      clauses: [
        {
          clause_id: "REQ-VALID",
          section_ref: "SEC-0",
          doc_name: "solicitation.pdf",
          page_number: 1,
          requirement: "Provide automated immutable backup recovery verification with cleanroom posture checks.",
          source_quote: "Provide automated immutable backup recovery verification",
          category: "unknown_future_category",
          mandatory: true,
          fit_status: "direct_fit",
          matched_capabilities: ["Unified Observability"],
          how_meshdefend_fits: "Direct ResOC fit",
          gap_or_boundary: "",
          confidence: "high",
        },
        {
          clause_id: "REQ-TINY",
          requirement: "x",
          source_quote: "y",
        },
      ],
    }),
  });
  assert.equal(mapped.usedLlm, true);
  assert.equal(mapped.clauses.length, 1);
  assert.equal(mapped.clauses[0].clause_id, "REQ-VALID");
  assert.equal(mapped.clauses[0].category, "technical");
});
