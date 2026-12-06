import test from "node:test";
import assert from "node:assert/strict";
import {
  analyzeAndPersistRfp,
  detectDuplicateCandidate,
  generateRouteBriefMarkdown,
  isOfficialGovtDomain,
  runComplianceAudit,
  runDocAndLangParser,
  runMeshDefendFitAnalyst,
  runVerificationClassifier,
} from "./rfp-graph.js";
import { MAX_RFP_LLM_WINDOW_CHARS } from "./rfp-graph.js";
import { loadProposalCapabilitySnapshot, synthesizeProposalVerdictWithAi } from "./rfp-proposal-reasoner.js";

test("isOfficialGovtDomain recognizes US/IN/ID official procurement domains and rejects third-party blogs", () => {
  assert.equal(isOfficialGovtDomain("https://sam.gov/opp/abc123/view"), true);
  assert.equal(isOfficialGovtDomain("https://bidplus.gem.gov.in/bidlists"), true);
  assert.equal(isOfficialGovtDomain("https://lpse.jakarta.go.id/eproc4/lelang/123"), true);
  assert.equal(isOfficialGovtDomain("https://inaproc.id/tender/999"), true);
  assert.equal(isOfficialGovtDomain("https://www.tenderhut.in/tender/123"), false);
  assert.equal(isOfficialGovtDomain("https://washingtonapex.org/bid/456"), false);
});

test("runVerificationClassifier separates PRIMARY_VERIFIED, BUYER_ATTRIBUTED, and AGGREGATOR_ONLY timeouts deterministically", () => {
  const officialPdf = runVerificationClassifier({
    sourceUrl: "https://sam.gov/opp/123/view",
    httpStatus: 200,
    docSha256: "abcdef1234567890",
    budgetVerifiedHint: true,
    deadlineIsVerifiedHint: true,
  });
  assert.equal(officialPdf.verification_tier, "PRIMARY_VERIFIED");
  assert.equal(officialPdf.budget_verified, true);
  assert.equal(officialPdf.deadline_is_verified, true);

  const manualUpload = runVerificationClassifier({
    sourceKind: "manual_pdf_upload",
    sourceUrl: "https://www.tenderhut.in/tender/1",
    docSha256: "998877665544",
    budgetVerifiedHint: true,
    deadlineIsVerifiedHint: true,
  });
  assert.equal(manualUpload.verification_tier, "PRIMARY_VERIFIED");
  assert.equal(manualUpload.portal_status, "open");

  const apexBoard = runVerificationClassifier({
    sourceUrl: "https://washingtonapex.org/bids/2026-01",
    httpStatus: 200,
    docSha256: "1234",
    budgetVerifiedHint: true,
    deadlineIsVerifiedHint: true,
  });
  assert.equal(apexBoard.verification_tier, "BUYER_ATTRIBUTED");
  assert.equal(apexBoard.budget_verified, false);

  const timeoutResult = runVerificationClassifier({
    sourceUrl: "https://bidplus.gem.gov.in/bidlists",
    portalProbeStatus: "unverified_timeout",
    budgetVerifiedHint: true,
    deadlineIsVerifiedHint: true,
  });
  assert.equal(timeoutResult.verification_tier, "AGGREGATOR_ONLY");
  assert.equal(timeoutResult.portal_status, "unverified_timeout");
  assert.equal(timeoutResult.budget_verified, false);
  assert.equal(timeoutResult.deadline_is_verified, false);

  const aggregatorOnly = runVerificationClassifier({
    sourceUrl: "https://www.tenderhut.in/tenders/gem-8284644",
    httpStatus: 200,
    docSha256: "abcd",
    budgetVerifiedHint: true,
    deadlineIsVerifiedHint: true,
  });
  assert.equal(aggregatorOnly.verification_tier, "AGGREGATOR_ONLY");
  assert.equal(aggregatorOnly.budget_verified, false);
  assert.equal(aggregatorOnly.deadline_is_verified, false);
});

test("runComplianceAudit downgrades hallucinated contacts, locks corporate directory, scrubs bypass phrases, and enforces deadlines", () => {
  const now = new Date("2026-12-01T12:00:00Z");
  const pastDeadline = new Date("2026-11-28T17:00:00Z");

  const audited = runComplianceAudit({
    rawText:
      "Thurston EDC Backup & Recovery RFP. Primary Solicitation Contact: Taylor McEachern (tmceachern@thurstonedc.com). Submissions via procurement desk.",
    translatedText: "",
    contacts: [
      {
        kind: "verified_rfp_contact",
        name: "Taylor McEachern",
        role: "Procurement Officer",
        email: "tmceachern@thurstonedc.com",
        source_url: "https://thurstonedc.com/rfp",
        portal_verified: true,
        notes: "Official RFP point of contact",
      },
      {
        kind: "verified_rfp_contact",
        name: "Hallucinated Person",
        role: "VP Infrastructure",
        email: "fake@hallucinated.example",
        source_url: "https://thurstonedc.com/rfp",
        portal_verified: true,
        notes: "Should be downgraded",
      },
      {
        kind: "corporate_directory_only",
        name: "Michael Cade",
        role: "Executive Director",
        email: "mcade@thurstonedc.com",
        source_url: "https://thurstonedc.com/team",
        do_not_bypass_procurement: false as unknown as true,
        notes: "Directory executive",
      },
    ],
    buyerTeam: "Finance & IT",
    outreachRationale: "You should cold pitch director directly during blackout and bypass procurement to win fast.",
    procurementRoute: "Email tmceachern@thurstonedc.com or ignore official portal.",
    meshdefendFitAnalysis: "Strong Veeam & Microsoft 365 immutable recovery fit.",
    officialSourceUrl: "https://thurstonedc.com/rfp",
    portalStatus: "open",
    bidDeadlineUtc: pastDeadline,
    firstSeenAt: new Date("2026-11-22T12:00:00Z"),
    now,
  });

  assert.equal(audited.downgradedContactsCount, 1);
  assert.equal(audited.contacts_json[0]?.kind, "verified_rfp_contact");
  assert.equal(audited.contacts_json[1]?.kind, "unverified_role_target");
  assert.equal(audited.contacts_json[2]?.kind, "corporate_directory_only");
  if (audited.contacts_json[2]?.kind === "corporate_directory_only") {
    assert.equal(audited.contacts_json[2].do_not_bypass_procurement, true);
  }
  assert.ok(audited.redactedBypassCount >= 2);
  assert.equal(/bypass procurement/i.test(audited.outreach_rationale), false);
  assert.equal(/pitch director directly during blackout/i.test(audited.outreach_rationale), false);
  assert.equal(/ignore official portal/i.test(audited.procurement_route), false);
  assert.equal(audited.portal_status, "deadline_passed");
  assert.equal(audited.is_late_discovery, true);
});

test("runDocAndLangParser bounds LLM chunk windows to <= 8000 chars and translates Indonesian metadata cleanly", async () => {
  let maxWindowLen = 0;
  let observedLanguage = "";

  const longIdBody = [
    "Instansi: Kementerian Keuangan Republik Indonesia",
    "Nama Paket: Jasa Pengelolaan Keamanan Siber dan Pemulihan Bencana Backup Immutable",
    "Batas Akhir: 18 Desember 2026 17:00 WIB",
    "Syarat Teknis: Penyedia wajib menyediakan solusi pencadangan air-gapped, RPO 15 menit, RTO 2 jam, dan integrasi SIEM SOC.",
    "Kontak Panitia: pengadaan@kemenkeu.go.id",
    ...Array.from({ length: 180 }, (_, idx) => `Pasal ${idx + 1}: Evaluasi pemulihan cadangan data terenkripsi berkala.`),
  ].join("\n");

  const parsed = await runDocAndLangParser(
    {
      sourceUrl: "https://inaproc.id/tender/9911",
      rawText: longIdBody,
      rawTier: "OFFICIAL_PORTAL",
    },
    {
      llmFn: async ({ windows, rawLanguage }) => {
        maxWindowLen = Math.max(...windows.map((w) => w.text.length));
        observedLanguage = rawLanguage;
        return {
          raw_language: "id",
          opportunity_title: "Managed Cybersecurity & Immutable Disaster Recovery Backup Services",
          original_title: "Jasa Pengelolaan Keamanan Siber dan Pemulihan Bencana Backup Immutable",
          buyer_org: "Kementerian Keuangan Republik Indonesia",
          stable_notice_id: "INAPROC-2026-9911",
          issue_date_text: "2026-12-01",
          bid_deadline_display: "18 December 2026 17:00 WIB",
          bid_deadline_tz: "Asia/Jakarta",
          budget_emd_text: "IDR 2.5B",
          budget_verified: true,
          requirements_verified: "Provide air-gapped immutable backup recovery verification with 15-min RPO and SIEM SOC.",
          stated_tech_incumbent: "SIEM, Immutable Backup",
          tech_tags: ["Immutable Backup", "SIEM"],
          incumbent_name: "",
          estate_summary: "",
          buyer_team: "IT Security",
          candidate_contacts: [
            {
              name: "Procurement Committee",
              role: "Pokja Pemilihan",
              email: "pengadaan@kemenkeu.go.id",
              phone: "",
              kind: "verified_rfp_contact",
              notes: "Primary procurement committee desk",
            },
          ],
          citations: [
            {
              page_or_section: "Page 1",
              quote: "Penyedia wajib menyediakan solusi pencadangan air-gapped, RPO 15 menit",
            },
          ],
          procurement_route: "INAPROC SPSE electronic portal",
          submission_method: "electronic_portal",
          portal_name: "INAPROC",
          translated_text:
            "Procurement Committee: pengadaan@kemenkeu.go.id. Mandatory air-gapped immutable backup recovery testing and SIEM SOC.",
        };
      },
    },
  );

  assert.equal(observedLanguage, "id");
  assert.ok(maxWindowLen > 0 && maxWindowLen <= MAX_RFP_LLM_WINDOW_CHARS);
  assert.equal(parsed.country, "ID");
  assert.equal(parsed.rawLanguage, "id");
  assert.equal(parsed.opportunityTitle, "Managed Cybersecurity & Immutable Disaster Recovery Backup Services");
  assert.equal(parsed.bidDeadlineTz, "Asia/Jakarta");
  assert.ok((parsed.requirementClauses?.length ?? 0) >= 1);
});

test("runMeshDefendFitAnalyst routes high-fit partner/compliance bids to MSP_PARTNER_COSELL and out-of-scope bids to ARCHIVED_NO_FIT", async () => {
  const inFit = await runMeshDefendFitAnalyst({
    country: "IN",
    rawLanguage: "en",
    opportunityTitle: "GeM Managed Immutable Ransomware Recovery & SOC Monitoring (CERT-In Empanelled)",
    requirementsVerified: "Provide Veeam immutable backup restore testing, CERT-In empanelment, Make-in-India Class-I, EMD INR 2,00,000.",
    statedTechIncumbent: "Veeam Backup, Microsoft 365",
    techTags: ["Veeam", "Microsoft 365"],
    incumbentName: "",
    estateSummary: "450 endpoints",
    verificationTier: "AGGREGATOR_ONLY",
    isLateDiscovery: true,
    officialSourceUrl: "https://bidplus.gem.gov.in/bidlists",
    aggregatorUrl: "https://www.tenderhut.in/tender/1",
    rawText: "CERT-In empanelled vendor required with annual turnover criteria.",
    workspaceDocs: [
      {
        title: "MeshDefend ResOC Capability Overview",
        category: "approved_claims",
        content: "MeshDefend validates cleanroom ransomware recovery across Veeam and M365.",
      },
    ],
  });

  assert.ok(inFit.fit_score >= 70);
  assert.equal(inFit.fit_route, "MSP_PARTNER_COSELL");
  assert.ok(inFit.eligibility_flags.includes("CERTIFICATION_REQUIRED"));
  assert.ok(inFit.eligibility_flags.includes("LATE_DISCOVERY"));
  assert.ok(inFit.knowledge_sources_used.includes("approved_claims:MeshDefend ResOC Capability Overview"));
  assert.match(inFit.meshdefend_fit_analysis, /Unified Observability|Recovery Readiness/);

  const frontmatterFree = await runMeshDefendFitAnalyst({
    country: "US",
    rawLanguage: "en",
    opportunityTitle: "IT system security authorizations and assessments",
    requirementsVerified: "Provide security assessment support for Department information technology systems.",
    statedTechIncumbent: "",
    techTags: [],
    incumbentName: "",
    estateSummary: "",
    verificationTier: "PRIMARY_VERIFIED",
    isLateDiscovery: false,
    officialSourceUrl: "https://sam.gov/opp/ato-1",
    aggregatorUrl: "",
    rawText: "IT system security authorizations and assessments.",
    workspaceDocs: [
      {
        title: "MeshDefend | External-Facing Marketing Knowledge Base",
        category: "company_product",
        content: "---\ntitle: MeshDefend | External-Facing Marketing Knowledge Base\nversion: 1.0\npurpose: Source context\n---\nReal capability copy.",
      },
    ],
  });
  assert.equal(frontmatterFree.meshdefend_fit_analysis.includes("External-Facing Marketing Knowledge Base"), false);
  assert.equal(frontmatterFree.meshdefend_fit_analysis.includes("version: 1.0"), false);
  assert.match(frontmatterFree.meshdefend_fit_analysis, /Critical Service Mapping|Application Dependency Mapping/);

  const outOfScope = await runMeshDefendFitAnalyst({
    country: "US",
    rawLanguage: "en",
    opportunityTitle: "Municipal Road Paving, Asphalt Resurfacing, and Janitorial Custodial Services",
    requirementsVerified: "Annual asphalt paving and janitorial building maintenance.",
    statedTechIncumbent: "",
    techTags: [],
    incumbentName: "",
    estateSummary: "",
    verificationTier: "PRIMARY_VERIFIED",
    isLateDiscovery: false,
    officialSourceUrl: "https://sam.gov/opp/road-1",
    aggregatorUrl: "",
    rawText: "Road paving and custodial work only.",
    workspaceDocs: [],
  });

  assert.equal(outOfScope.fit_route, "ARCHIVED_NO_FIT");
  assert.ok(outOfScope.fit_score < 35);
});

test("detectDuplicateCandidate matches similar buyer+title within +/-7 days and ignores distant deadlines", async () => {
  const baseDeadline = "2026-12-20T17:00:00Z";
  const match = await detectDuplicateCandidate(null, {
    country: "US",
    buyer_org: "Thurston Economic Development Council",
    opportunity_title: "IT Managed Services & Cybersecurity Support RFP",
    bid_deadline_utc: baseDeadline,
    normalized_notice_key: "us-new-key",
    existingCandidates: [
      {
        id: "11111111-1111-4111-8111-111111111111",
        buyer_org: "Thurston EDC",
        opportunity_title: "IT Managed Services and Cybersecurity Support RFP",
        country: "US",
        bid_deadline_utc: "2026-12-22T17:00:00Z",
        normalized_notice_key: "us-thurston-edc-existing",
      },
    ],
  });

  assert.equal(match.duplicate_candidate_of, "11111111-1111-4111-8111-111111111111");
  assert.ok(match.similarity >= 0.7);

  const distant = await detectDuplicateCandidate(null, {
    country: "US",
    buyer_org: "Thurston Economic Development Council",
    opportunity_title: "IT Managed Services & Cybersecurity Support RFP",
    bid_deadline_utc: baseDeadline,
    normalized_notice_key: "us-new-key",
    existingCandidates: [
      {
        id: "22222222-2222-4222-8222-222222222222",
        buyer_org: "Thurston Economic Development Council",
        opportunity_title: "IT Managed Services & Cybersecurity Support RFP",
        country: "US",
        bid_deadline_utc: "2027-03-01T17:00:00Z",
        normalized_notice_key: "us-other-quarter",
      },
    ],
  });

  assert.equal(distant.duplicate_candidate_of, null);
});

test("analyzeAndPersistRfp end-to-end 4-node graph runs deterministically without DB and generates compliant brief", async () => {
  const res = await analyzeAndPersistRfp(null, {
    persist: false,
    mockLlm: true,
    sourceUrl: "https://sam.gov/opp/tx-recovery-2026/view",
    httpStatus: 200,
    docSha256: "f0e1d2c3b4a5",
    country: "US",
    buyerOrg: "City of Olympia",
    opportunityTitle: "Managed Backup Validation & Ransomware Recovery Services",
    rawText: [
      "City of Olympia — Managed Backup Validation & Ransomware Recovery Services",
      "Notice ID: OLY-2026-881",
      "Deadline: Dec 29, 2026 04:00 PM PST",
      "Scope: Immutable Veeam backup, Microsoft 365 backup, automated restore testing with 4-hour RTO.",
      "Primary Contact: Jane Doe (jdoe@olympiawa.gov)",
    ].join("\n"),
    deadlineUtc: new Date("2026-12-30T00:00:00Z"),
    now: new Date("2026-12-01T12:00:00Z"),
    workspaceDocs: [
      {
        title: "MeshDefend Cleanroom Recovery Playbook",
        category: "approved_claims",
        content: "Automated ransomware recovery verification across Veeam and Microsoft 365.",
      },
    ],
  });

  assert.equal(res.opportunity.verification_tier, "PRIMARY_VERIFIED");
  assert.equal(res.opportunity.country, "US");
  assert.ok(res.opportunity.fit_score >= 60);
  assert.ok(res.opportunity.tech_tags.includes("Veeam"));

  const brief = await generateRouteBriefMarkdown(res.opportunity, { mockLlm: true });
  assert.ok(brief.draftBody.includes("City of Olympia"));
  assert.ok(brief.draftBody.includes("OLY-2026-881"));
  assert.equal(/bypass procurement/i.test(brief.draftBody), false);
});

test("runMeshDefendFitAnalyst rejects single-app dev, L1 helpdesk, app support, and non-enterprise physical/medical RFPs as ARCHIVED_NO_FIT", async () => {
  const nonFitCases = [
    {
      opportunityTitle: "Design, Development, Deployment, Operation, and Maintenance of E-Mobility Portal and App (EV charging) for the State of West Bengal",
      rawText: "Design and develop EV charging web portal and mobile app with continuous monitoring and resilience assurance of the portal.",
    },
    {
      opportunityTitle: "SELECTION OF AGENCY FOR POST-GO-LIVE L1 APPLICATION SUPPORT, HELPDESK, USER ASSISTANCE AND TRAINING SERVICES",
      rawText: "Establish L1 helpdesk and user assistance service desk for portal application workflows and SLA reporting.",
    },
    {
      opportunityTitle: "USACE Aviation Program Office - Optic Application Development and Sustainment",
      rawText: "Full-stack application development, database management, and past performance references for Optic web software.",
    },
    {
      opportunityTitle: "Party Bus Operation Bridge 1 Justification and Approval",
      rawText: "Provide incident response, vulnerability remediation, configuration management, and platform sustainment for Party Bus DevSecOps platform.",
    },
    {
      opportunityTitle: "RFP: IT SUPPORT RESOURCES FOR MANAGED SERVICES FOR APPLICATIONS MAINTAINED BY IT-TREASURY SUPPORT & SERVICES DEPARTMENT",
      rawText: "Provide managed services IT support resources for Treasury applications including patch maintenance and VEX advisory drafting.",
    },
    {
      opportunityTitle: "R425--FY 27 Service (Base+4) | NYH Energy Control Procedures/LOTO Services | 630",
      rawText: "Lockout/Tagout energy control procedure inspection for hospital facility power panels.",
    },
    {
      opportunityTitle: "Long-Duration Energy Storage (LDES) Battery System",
      rawText: "Supply two battery modules for long-duration electrical energy storage facility.",
    },
  ];

  for (const tc of nonFitCases) {
    const res = await runMeshDefendFitAnalyst({
      country: "US",
      rawLanguage: "en",
      opportunityTitle: tc.opportunityTitle,
      requirementsVerified: tc.rawText,
      statedTechIncumbent: "",
      techTags: [],
      incumbentName: "",
      estateSummary: "",
      verificationTier: "PRIMARY_VERIFIED",
      isLateDiscovery: false,
      officialSourceUrl: "https://sam.gov/opp/test/view",
      aggregatorUrl: "",
      rawText: tc.rawText,
      workspaceDocs: [],
    });
    assert.equal(res.fit_route, "ARCHIVED_NO_FIT", `Expected ARCHIVED_NO_FIT for "${tc.opportunityTitle}", got ${res.fit_route} (${res.fit_score})`);
    assert.ok(res.fit_score < 36, `Expected low score < 36 for "${tc.opportunityTitle}", got ${res.fit_score}`);
  }
});

test("runMeshDefendFitAnalyst filters cleanroom labs, flight displays, SOC 1 CPA audits, dental EHR, DLA hardware CMMC boilerplate, and bounds license renewals", async () => {
  const falsePositiveCases = [
    {
      title: "NIST-SS27-02 - Sources Sought Notice for Class 100 Cleanroom Services",
      text: "Class 100 Cleanroom Services for semiconductor nanofabrication facility. Please see attached.",
      country: "US" as const,
    },
    {
      title: "Phoenix Indian Medical Center Comprehensive Calibration Verification and Certification Services for Pharmacy.",
      text: "Semiannual calibration, verification, testing, and certification services for Pharmacy laminar airflow cleanroom workbenches under USP 797.",
      country: "US" as const,
    },
    {
      title: "BACKUP FLIGHT DISPL",
      text: "DEPT OF DEFENSE DEFENSE LOGISTICS AGENCY ITEM UNIQUE IDENTIFICATION AND VALUATION | FMS DELIVERY AND SHIPPING INSTRUCTIONS | BACKUP FLIGHT DISPLAY",
      country: "US" as const,
    },
    {
      title: "Account Management Agent (AMA) Systems Operational Controls (SOC) 1 Type 2 Assessment",
      text: "Independent CPA assessment for Systems Operational Controls (SOC) 1 Type 2 report and examination.",
      country: "US" as const,
    },
    {
      title: "R617--(RFI Action):Enterprise Dental Clinical Record Platform (VA-27-00023254)",
      text: "Department of Veterans Affairs Enterprise Dental Record (EDR) clinical patient record platform RFI.",
      country: "US" as const,
    },
    {
      title: "BACKPLANE ASSEMBLY",
      text: "INSPECTION AND ACCEPTANCE - SHORT VERSION|8|X| WIDE AREA WORKFLOW | NOTICE OF CYBERSECURITY MATURITY MODEL CERTIFICATION LEVEL REQUIREMENTS |1|CMMC Level 1 (Self) | 334412",
      country: "US" as const,
    },
    {
      title: "C--Disaster Recovery Architecture & Engineering IDIQ",
      text: "USDA Forest Service special notice for post-wildfire Disaster Recovery Architecture and Engineering IDIQ construction services.",
      country: "US" as const,
    },
  ];

  for (const fc of falsePositiveCases) {
    const out = await runMeshDefendFitAnalyst({
      country: fc.country,
      rawLanguage: "en",
      opportunityTitle: fc.title,
      requirementsVerified: fc.text,
      statedTechIncumbent: "",
      techTags: [],
      incumbentName: "",
      estateSummary: "",
      verificationTier: "PRIMARY_VERIFIED",
      isLateDiscovery: false,
      officialSourceUrl: "https://sam.gov/opp/fp-test/view",
      aggregatorUrl: "",
      rawText: fc.text,
      workspaceDocs: [],
    });
    assert.equal(out.fit_route, "ARCHIVED_NO_FIT", `Expected ARCHIVED_NO_FIT for "${fc.title}", got ${out.fit_route} (${out.fit_score})`);
    assert.ok(out.fit_score <= 15, `Expected <= 15 for "${fc.title}", got ${out.fit_score}`);
    assert.equal(out.matched_capabilities?.length ?? 0, 0);
  }

  const backupLicense = await runMeshDefendFitAnalyst({
    country: "IN",
    rawLanguage: "en",
    opportunityTitle: "Procurement of Additional 50 TB Capacity Backup Software License with OEM Support",
    requirementsVerified: "GEM/2026/B/8238774: Procurement of Additional 50 TB Capacity Backup Software License with OEM Support.",
    statedTechIncumbent: "",
    techTags: ["Backup & Recovery"],
    incumbentName: "",
    estateSummary: "",
    verificationTier: "PRIMARY_VERIFIED",
    isLateDiscovery: false,
    officialSourceUrl: "https://gem.gov.in/bid/8238774",
    aggregatorUrl: "",
    rawText: "Additional 50 TB Capacity Backup Software License with OEM Support.",
    workspaceDocs: [],
  });
  assert.equal(backupLicense.fit_route, "RESELLER_ADJACENCY");
  assert.ok(backupLicense.fit_score >= 38 && backupLicense.fit_score <= 46);
  assert.match(backupLicense.fit_summary_plain || "", /overlay|license/i);

  // Semantic LLM clarity gate can cleanly veto subtle non-IT false positives and supply plain-English clarity
  const semanticVeto = await runMeshDefendFitAnalyst({
    country: "US",
    rawLanguage: "en",
    opportunityTitle: "Modular Cleanroom Disaster Preparedness Support",
    requirementsVerified: "General cleanroom operational preparedness support.",
    statedTechIncumbent: "",
    techTags: [],
    incumbentName: "",
    estateSummary: "",
    verificationTier: "PRIMARY_VERIFIED",
    isLateDiscovery: false,
    officialSourceUrl: "https://sam.gov/opp/semantic-veto",
    aggregatorUrl: "",
    rawText: "Provide physical air-locked cleanroom maintenance.",
    workspaceDocs: [],
    llmFitFn: async () => ({
      is_enterprise_it_or_cyber: false,
      buyer_need_summary: "Physical cleanroom containment room maintenance contract.",
      fit_summary_plain: "Physical cleanroom maintenance only, unrelated to cyber recovery software.",
      matched_capabilities: [],
    }),
  });
  assert.equal(semanticVeto.fit_route, "ARCHIVED_NO_FIT");
  assert.equal(semanticVeto.fit_score, 12);
  assert.equal(semanticVeto.buyer_need_summary, "Physical cleanroom containment room maintenance contract.");
});

test("Stage-1 AI assessment sets score/route/prose directly without heuristic leakage and rejects physical SCIF builds", async () => {
  // 1. Offline physical SCIF / turnkey secure enclosure construction must fail closed immediately
  const scifOffline = await runMeshDefendFitAnalyst({
    country: "US",
    rawLanguage: "en",
    opportunityTitle: "Interior Secure Area Enclosure",
    requirementsVerified:
      "Planning, design, build, delivery, installation, integration, and accreditation support of a turnkey secure space (see NIST definition of Sensitive Compartmented Information Facility) inside Building 16003.",
    statedTechIncumbent: "",
    techTags: ["NIST", "backup"],
    incumbentName: "",
    estateSummary: "",
    verificationTier: "PRIMARY_VERIFIED",
    isLateDiscovery: false,
    officialSourceUrl: "https://sam.gov/opp/scif-1/view",
    aggregatorUrl: "",
    rawText: "Turnkey SCIF interior secure space construction inside Building 16003.",
    workspaceDocs: [],
  });
  assert.equal(scifOffline.fit_route, "ARCHIVED_NO_FIT");
  assert.equal(scifOffline.fit_score, 12);
  assert.deepEqual(scifOffline.tech_tags, []);

  // 2. Stage-1 LLM receives NO Heuristic Route/score bias and controls final fit_score/route/statements
  let receivedPrompt = "";
  const aiStage1 = await runMeshDefendFitAnalyst({
    country: "US",
    rawLanguage: "en",
    opportunityTitle: "7A--Commvault Renewal - FY 26",
    requirementsVerified: "Commvault enterprise backup renewal and recovery posture monitoring at Southwestern Power Administration.",
    statedTechIncumbent: "Commvault",
    techTags: ["Commvault"],
    incumbentName: "Commvault",
    estateSummary: "",
    verificationTier: "PRIMARY_VERIFIED",
    isLateDiscovery: false,
    officialSourceUrl: "https://sam.gov/opp/commvault/view",
    aggregatorUrl: "",
    rawText: "Commvault license renewal and multi-site backup monitoring.",
    workspaceDocs: [],
    llmFitFn: async ({ prompt }) => {
      receivedPrompt = prompt;
      return {
        is_enterprise_it_or_cyber: true,
        fit_route: "RESELLER_ADJACENCY",
        fit_score: 48,
        buyer_need_summary: "Department of Energy is renewing existing Commvault backup software licensing for FY 26.",
        fit_summary_plain: "MeshDefend does not resell Commvault licenses directly, so position Unified Observability as an overlay via the prime partner.",
        meshdefend_fit_analysis: "Partner Overlay (48/100): Commvault license renewal creates an observability overlay hook without direct software-bid replacement.",
        outreach_rationale: "Qualify through an authorized Commvault partner rather than bidding on the storage license SKU directly.",
        matched_capabilities: ["Unified Observability", "Recovery Readiness Assessment"],
        relevant_tech_tags: ["Commvault", "Backup & Recovery"],
      };
    },
  });
  assert.equal(/Heuristic Route/i.test(receivedPrompt), false);
  assert.equal(aiStage1.fit_route, "RESELLER_ADJACENCY");
  assert.equal(aiStage1.fit_score, 48);
  assert.match(aiStage1.meshdefend_fit_analysis, /Partner Overlay \(48\/100\)/);
  assert.doesNotMatch(aiStage1.meshdefend_fit_analysis, /Directly matches MeshDefend Unified Observability and Recovery Readiness Assessment for enterprise/);
});

test("synthesizeProposalVerdictWithAi uses AI verdict prose & score while enforcing no-fit and partner guardrails", async () => {
  const snapshot = await loadProposalCapabilitySnapshot(null);
  const res = await synthesizeProposalVerdictWithAi({
    opportunityTitle: "Interior Secure Area Enclosure",
    buyerOrg: "DEPT OF DEFENSE",
    country: "US",
    verificationTier: "PRIMARY_VERIFIED",
    docsRead: 1,
    pagesRead: 4,
    clauses: [
      {
        clause_id: "REQ-1",
        section_ref: "SEC-1 Document Overview",
        doc_name: "SOW.pdf",
        page_number: 1,
        requirement: "Planning, design, build, and accreditation of a turnkey secure space inside Building 16003.",
        category: "technical",
        mandatory: true,
        raw_language: "en",
        fit_status: "out_of_scope",
        matched_capabilities: [],
        how_meshdefend_fits: "Physical SCIF construction outside software scope.",
        gap_or_boundary: "Physical construction contract.",
        confidence: "high",
        quote_verified: true,
        citations: [],
      },
    ],
    baselineScore: 12,
    baselineRoute: "ARCHIVED_NO_FIT",
    eligibilityFlags: [],
    technicalEligibilityRisks: "None",
    buyerNeedSummary: "Turnkey SCIF construction.",
    fitSummaryPlain: "Out of scope.",
    meshdefendFitAnalysis: "Low fit.",
    outreachRationale: "Archive.",
    matchedCapabilities: [],
    isNonItRejected: true,
    snapshot,
    customVerdictFn: async () => ({
      is_enterprise_it_or_cyber: false,
      fit_route: "DIRECT_BID",
      fit_score: 80,
      buyer_need_summary: "195th Wing seeks design-build delivery of a physical SCIF enclosure in Building 16003.",
      fit_summary_plain: "Turnkey physical SCIF construction and accreditation sit completely outside MeshDefend enterprise cyber resilience software.",
      meshdefend_fit_analysis: "All 4 pages cover physical SCIF construction and pricing under $7M with zero IT backup or cyber resilience scope.",
      outreach_rationale: "Archive this facility construction notice.",
      matched_capabilities: ["Unified Observability"],
      relevant_tech_tags: ["backup"],
    }),
  });

  // Non-IT physical guardrail overrides any stray high route/score/tags while keeping clear AI explanation
  assert.equal(res.fit_route, "ARCHIVED_NO_FIT");
  assert.ok(res.fit_score <= 18);
  assert.deepEqual(res.matched_capabilities, []);
  assert.deepEqual(res.relevant_tech_tags, []);
  assert.match(res.fit_summary_plain, /Turnkey physical SCIF construction/);
});
