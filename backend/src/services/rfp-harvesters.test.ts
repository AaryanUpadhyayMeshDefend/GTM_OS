import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { Pool } from "pg";
import {
  extractRfpPdfPages,
  preExtractDeterministicSignals,
  selectRelevantPdfWindows,
} from "../lib/rfp-pdf.js";
import {
  isBlockedIp,
  isValidPdfMagicBytes,
  ssrfSafeFetch,
  SsrfBlockedError,
  validatePublicUrlWithDns,
  type DnsLookupFn,
} from "../lib/rfp-ssrf.js";
import {
  buildRfpPdfStorageKey,
  createSignedPdfUploadUrl,
  deleteRfpObject,
  downloadRfpObject,
  ensureRfpBucket,
  isRfpBlobStorageConfigured,
  isStorageKeyOwnedByRfp,
  readLocalRfpObject,
  saveLocalRfpObject,
  deleteLocalRfpObject,
} from "../lib/rfp-storage.js";
import {
  harvestIndiaAggregators,
  harvestIndiaBobTenders,
  harvestIndiaCdacTenders,
  harvestIndiaRailtelTenders,
  harvestIndiaRbiTenders,
  harvestIndiaSbiTenders,
  harvestIndiaSebiTenders,
  harvestIndiaTendersPlus,
  harvestIndonesiaInaproc,
  harvestIndonesiaPengadaanInfo,
  harvestManualUrl,
  harvestUsApexOrHtml,
  harvestUsGrantsGov,
  harvestUsNaspoValuePoint,
  harvestUsNycCityRecord,
  harvestUsSamGov,
  harvestUsSamPublic,
  harvestWorldBankNotices,
  parseProcurementBudget,
  parseProcurementDateToUtc,
  probeIndiaGemCppp,
  runCountryHarvest,
} from "./rfp-harvesters.js";
import {
  DEFAULT_RFP_SOURCES,
  getDefaultRfpSources,
  resetRfpSourcesSeedState,
  seedRfpSources,
} from "./rfp-sources-seed.js";

function wrapPdfLines(txt: string, maxCols = 78): string[] {
  const lines: string[] = [];
  for (const rawLine of txt.split("\n")) {
    let cur = rawLine.trim();
    if (!cur) {
      lines.push(" ");
      continue;
    }
    while (cur.length > maxCols) {
      let cut = cur.lastIndexOf(" ", maxCols);
      if (cut <= 10) cut = maxCols;
      lines.push(cur.slice(0, cut).trim());
      cur = cur.slice(cut).trim();
    }
    if (cur) lines.push(cur);
  }
  return lines;
}

function makeSyntheticPdf(pagesText: string[]): Buffer {
  const objects: string[] = [];
  const addObj = (body: string) => {
    objects.push(body);
    return objects.length;
  };
  const fontId = addObj("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const pageIds: number[] = [];
  const pagesObjId = objects.length + 1 + pagesText.length * 2;

  for (const txt of pagesText) {
    const wrapped = wrapPdfLines(txt);
    const ops = ["BT /F1 10 Tf 50 740 Td"];
    for (const line of wrapped) {
      const escaped = line.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
      ops.push(`(${escaped}) Tj 0 -14 Td`);
    }
    ops.push("ET");
    const stream = ops.join("\n");
    const contentId = addObj(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesObjId} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`,
    );
    pageIds.push(pageId);
  }

  const kids = pageIds.map((id) => `${id} 0 R`).join(" ");
  addObj(`<< /Type /Pages /Kids [${kids}] /Count ${pageIds.length} >>`);
  const catalogId = addObj(`<< /Type /Catalog /Pages ${pagesObjId} 0 R >>`);

  let pdf = "%PDF-1.7\n";
  const offsets: number[] = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(pdf, "latin1"));
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}

const publicDnsMock: DnsLookupFn = async () => [{ address: "93.184.216.34", family: 4 }];

// ============================================================================
// 1. SSRF Protection & PDF Magic Bytes
// ============================================================================

test("isBlockedIp rejects private, loopback, metadata, CGNAT, ULA, link-local, and IPv4-mapped IPv6 addresses", () => {
  const blocked = [
    "0.0.0.0",
    "0.1.2.3",
    "127.0.0.1",
    "127.255.0.1",
    "169.254.169.254",
    "10.0.0.5",
    "100.64.1.1",
    "100.127.255.254",
    "172.16.0.1",
    "172.31.255.254",
    "192.168.1.10",
    "224.0.0.1",
    "255.255.255.255",
    "::",
    "::1",
    "fc00::1",
    "fd12:3456:789a::1",
    "fe80::1",
    "fe80::1%eth0",
    "::ffff:127.0.0.1",
    "::ffff:169.254.169.254",
    "::ffff:10.0.0.5",
    "::ffff:7f00:1",
    "",
    "not-an-ip",
  ];
  for (const ip of blocked) {
    assert.equal(isBlockedIp(ip), true, `Expected IP ${ip} to be blocked`);
  }

  const allowed = [
    "93.184.216.34",
    "1.1.1.1",
    "8.8.8.8",
    "100.63.255.254",
    "100.128.0.1",
    "172.15.255.254",
    "172.32.0.1",
    "198.51.100.42",
    "2606:4700:4700::1111",
    "::ffff:93.184.216.34",
  ];
  for (const ip of allowed) {
    assert.equal(isBlockedIp(ip), false, `Expected public IP ${ip} to be allowed`);
  }
});

test("validatePublicUrlWithDns blocks unsafe protocols, credentials, internal domains, private IPs, and DNS rebinding", async () => {
  await assert.rejects(() => validatePublicUrlWithDns("file:///etc/passwd", publicDnsMock), SsrfBlockedError);
  await assert.rejects(() => validatePublicUrlWithDns("ftp://ftp.example.com/file.pdf", publicDnsMock), SsrfBlockedError);
  await assert.rejects(() => validatePublicUrlWithDns("javascript:alert(1)", publicDnsMock), SsrfBlockedError);
  await assert.rejects(() => validatePublicUrlWithDns("https://admin:secret@example.com/rfp", publicDnsMock), SsrfBlockedError);
  await assert.rejects(() => validatePublicUrlWithDns("http://printer.local/doc.pdf", publicDnsMock), SsrfBlockedError);
  await assert.rejects(() => validatePublicUrlWithDns("https://metadata.google.internal/computeMetadata/v1/", publicDnsMock), SsrfBlockedError);
  await assert.rejects(() => validatePublicUrlWithDns("http://127.0.0.1/secret", publicDnsMock), SsrfBlockedError);
  await assert.rejects(() => validatePublicUrlWithDns("http://169.254.169.254/latest/meta-data/", publicDnsMock), SsrfBlockedError);
  await assert.rejects(() => validatePublicUrlWithDns("http://10.0.0.5/internal", publicDnsMock), SsrfBlockedError);
  await assert.rejects(() => validatePublicUrlWithDns("http://100.64.1.1/cgnat", publicDnsMock), SsrfBlockedError);
  await assert.rejects(() => validatePublicUrlWithDns("http://[::1]/loopback", publicDnsMock), SsrfBlockedError);
  await assert.rejects(() => validatePublicUrlWithDns("http://[fc00::1]/ula", publicDnsMock), SsrfBlockedError);

  // DNS-rebinding mock: evil.example resolves to 192.168.1.10
  const rebindDns: DnsLookupFn = async (hostname) => {
    if (hostname === "evil.example") {
      return [{ address: "192.168.1.10", family: 4 }];
    }
    return [{ address: "93.184.216.34", family: 4 }];
  };
  await assert.rejects(
    () => validatePublicUrlWithDns("https://evil.example/tender.pdf", rebindDns),
    /192\.168\.1\.10/,
  );

  // Public LPSE portal over http: is allowed when DNS resolves to public IP
  const valid = await validatePublicUrlWithDns("http://lpse.jakarta.go.id/eproc4/lelang", publicDnsMock);
  assert.equal(valid.hostname, "lpse.jakarta.go.id");
});

test("ssrfSafeFetch blocks redirect hops to 127.0.0.1 and enforces streaming maxBytes limit", async () => {
  let hopCalls = 0;
  const redirectFetch: typeof fetch = async (input) => {
    hopCalls += 1;
    const url = String(input);
    if (url.includes("public.example")) {
      return new Response(null, {
        status: 302,
        headers: { location: "http://127.0.0.1/secret" },
      });
    }
    throw new Error("Should never execute fetch against blocked redirect target");
  };

  await assert.rejects(
    () =>
      ssrfSafeFetch("https://public.example/start", {
        fetchFn: redirectFetch,
        dnsLookup: publicDnsMock,
      }),
    SsrfBlockedError,
  );
  assert.equal(hopCalls, 1);

  // Streaming size cap enforcement
  const oversizedFetch: typeof fetch = async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(600));
        controller.enqueue(new Uint8Array(600));
        controller.close();
      },
    });
    return new Response(stream, { status: 200 });
  };

  await assert.rejects(
    () =>
      ssrfSafeFetch("https://public.example/huge.pdf", {
        fetchFn: oversizedFetch,
        dnsLookup: publicDnsMock,
        maxBytes: 1024,
      }),
    /exceeded maxBytes/,
  );
});

test("isValidPdfMagicBytes accepts valid PDFs with optional leading whitespace and rejects HTML/EXE masquerading", () => {
  assert.equal(isValidPdfMagicBytes(Buffer.from("%PDF-1.7\n1 0 obj")), true);
  assert.equal(isValidPdfMagicBytes(Buffer.from("   \r\n  %PDF-1.4\n")), true);
  assert.equal(isValidPdfMagicBytes(Buffer.from("                 %PDF-1.7")), false); // 17 leading spaces
  assert.equal(isValidPdfMagicBytes(Buffer.from("<html><body>Not a PDF</body></html>")), false);
  assert.equal(isValidPdfMagicBytes(Buffer.from("MZ\x90\x00\x03\x00\x00\x00")), false);
  assert.equal(isValidPdfMagicBytes(Buffer.alloc(0)), false);
});

// ============================================================================
// 2. Supabase Storage & Ownership Guards
// ============================================================================

test("buildRfpPdfStorageKey and isStorageKeyOwnedByRfp prevent IDOR and path traversal", () => {
  const key = buildRfpPdfStorageKey("rfp-42", "../../evil/Backup RFP (Final).pdf", 1733050000000);
  assert.equal(key, "rfps/rfp-42/1733050000000-Backup-RFP-Final.pdf");
  assert.equal(isStorageKeyOwnedByRfp(key, "rfp-42"), true);
  assert.equal(isStorageKeyOwnedByRfp("rfps/rfp-42/doc.pdf", "rfp-42"), true);

  assert.equal(isStorageKeyOwnedByRfp("../other/file.pdf", "rfp-42"), false);
  assert.equal(isStorageKeyOwnedByRfp("rfps/other-id/doc.pdf", "rfp-42"), false);
  assert.equal(isStorageKeyOwnedByRfp("rfps/rfp-42/../other-id/doc.pdf", "rfp-42"), false);
  assert.equal(isStorageKeyOwnedByRfp("rfps/rfp-42/%2e%2e/doc.pdf", "rfp-42"), false);
  assert.equal(isStorageKeyOwnedByRfp("rfps/rfp-42/sub/doc.pdf", "rfp-42"), false);
  assert.equal(isStorageKeyOwnedByRfp("rfps/rfp-42/payload.exe", "rfp-42"), false);
  assert.equal(isStorageKeyOwnedByRfp("rfps/rfp-42/.pdf", "rfp-42"), false);
  assert.equal(isStorageKeyOwnedByRfp("rfps/rfp-42/doc.pdf", "../rfp-42"), false);
});

test("Supabase storage operations call REST endpoints cleanly and local fallback enforces byte limits", async () => {
  const prevUrl = process.env.SUPABASE_URL;
  const prevSecret = process.env.SUPABASE_SECRET_KEY;
  const prevDir = process.env.RFP_LOCAL_STORAGE_DIR;

  const tmpRoot = await mkdtemp(path.join(os.tmpdir(), "rfp-storage-test-"));
  try {
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SECRET_KEY;
    process.env.RFP_LOCAL_STORAGE_DIR = tmpRoot;
    assert.equal(isRfpBlobStorageConfigured(), false);

    // Local fallback flow
    const localBucket = await ensureRfpBucket();
    assert.equal(localBucket.mode, "local");
    const localKey = buildRfpPdfStorageKey("rfp-local", "tender.pdf", 1234);
    await saveLocalRfpObject(localKey, Buffer.from("%PDF-1.7 local"));
    const readBack = await downloadRfpObject(localKey, 1024);
    assert.equal(readBack.toString("utf8"), "%PDF-1.7 local");
    await assert.rejects(() => readLocalRfpObject(localKey, 5), /exceeds maxBytes/);
    await deleteRfpObject(localKey);
    await deleteLocalRfpObject(localKey); // idempotent missing file delete

    // Supabase REST flow with mock fetch
    process.env.SUPABASE_URL = "https://proj.supabase.co";
    process.env.SUPABASE_SECRET_KEY = "sb_secret_test_123";
    assert.equal(isRfpBlobStorageConfigured(), true);

    const calls: Array<{ method: string; url: string; body?: string }> = [];
    const mockSupabaseFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push({ method, url, body: typeof init?.body === "string" ? init.body : undefined });

      if (method === "GET" && url.endsWith("/bucket/rfp-pdfs")) {
        return new Response(JSON.stringify({ message: "Bucket not found" }), { status: 404 });
      }
      if (method === "POST" && url.endsWith("/bucket")) {
        return new Response(JSON.stringify({ name: "rfp-pdfs" }), { status: 200 });
      }
      if (method === "POST" && url.includes("/object/upload/sign/rfp-pdfs/")) {
        return new Response(
          JSON.stringify({ url: "/object/upload/sign/rfp-pdfs/rfps/rfp-99/1-spec.pdf?token=tok_abc" }),
          { status: 200 },
        );
      }
      if (method === "GET" && url.includes("/object/authenticated/rfp-pdfs/")) {
        return new Response(Buffer.from("%PDF-1.7 remote"), {
          status: 200,
          headers: { "content-type": "application/pdf" },
        });
      }
      if (method === "DELETE" && url.includes("/object/rfp-pdfs/")) {
        return new Response(JSON.stringify({ message: "Deleted" }), { status: 200 });
      }
      return new Response("Unexpected", { status: 500 });
    };

    const ensured = await ensureRfpBucket(mockSupabaseFetch);
    assert.equal(ensured.created, true);
    assert.equal(ensured.mode, "supabase");

    const signed = await createSignedPdfUploadUrl("rfp-99", "spec.pdf", mockSupabaseFetch);
    assert.equal(signed.token, "tok_abc");
    assert.match(signed.signedUrl, /^https:\/\/proj\.supabase\.co\/storage\/v1\/object\/upload\/sign\//);

    const downloaded = await downloadRfpObject(signed.storageKey, 1024, mockSupabaseFetch);
    assert.equal(downloaded.toString("utf8"), "%PDF-1.7 remote");

    await assert.rejects(
      () => downloadRfpObject(signed.storageKey, 4, mockSupabaseFetch),
      /exceeded maxBytes/,
    );

    await deleteRfpObject(signed.storageKey, mockSupabaseFetch);
    assert.equal(calls.some((c) => c.method === "DELETE" && c.url.includes(encodeURIComponent("rfps").replace("rfps", "rfps"))), true);
  } finally {
    if (prevUrl === undefined) delete process.env.SUPABASE_URL;
    else process.env.SUPABASE_URL = prevUrl;
    if (prevSecret === undefined) delete process.env.SUPABASE_SECRET_KEY;
    else process.env.SUPABASE_SECRET_KEY = prevSecret;
    if (prevDir === undefined) delete process.env.RFP_LOCAL_STORAGE_DIR;
    else process.env.RFP_LOCAL_STORAGE_DIR = prevDir;
    await rm(tmpRoot, { recursive: true, force: true });
  }
});

// ============================================================================
// 3. Pure-Node PDF Page Extractor & Window Selector
// ============================================================================

test("extractRfpPdfPages, preExtractDeterministicSignals, and selectRelevantPdfWindows extract signals and cap Groq windows <= 8000 chars", async () => {
  const longPadding = "Standard general municipal administrative clause regarding office stationery supplies. ".repeat(70);
  const pagesText = [
    "RFP-2026-8841 County Enterprise Cyber Resilience and Backup Modernization",
    "Issuing Agency: King County IT Services. Contact: procurement@kingcounty.gov",
    `Page 3 ${longPadding}`,
    `Page 4 ${longPadding}`,
    `Page 5 ${longPadding}`,
    "Scope of Work: Immutable Veeam backup restore SLA with 4-hour RTO and ransomware air-gap DR validation. Budget $450,000 USD.",
    `Page 7 ${longPadding}`,
    "Submission Deadline: 2026-12-22 17:00 PST. Email bids to security-rfp@kingcounty.gov. Eligibility requires cyber insurance and ISO 27001 license.",
  ];

  const pdfBuf = makeSyntheticPdf(pagesText);
  const extracted = await extractRfpPdfPages(pdfBuf, 150);

  assert.equal(extracted.totalPages, 8);
  assert.equal(extracted.extractedPages.length, 8);
  assert.equal(extracted.ocrNeeded, false);

  const signals = preExtractDeterministicSignals(extracted.extractedPages);
  assert.equal(signals.emails.some((e) => e.value === "procurement@kingcounty.gov" && e.page === 2), true);
  assert.equal(signals.emails.some((e) => e.value === "security-rfp@kingcounty.gov" && e.page === 8), true);
  assert.equal(signals.noticeIds.some((n) => n.value.includes("2026-8841")), true);
  assert.equal(signals.currencies.some((c) => c.value.includes("$450,000")), true);
  assert.equal(signals.dates.some((d) => d.value.includes("2026-12-22")), true);
  assert.equal(signals.techKeywords.some((k) => k.tag === "veeam" && k.page === 6), true);

  const windows = selectRelevantPdfWindows(extracted.extractedPages, 8_000, 3);
  assert.ok(windows.length >= 2 && windows.length <= 3);
  assert.deepEqual(windows[0].pages, [1, 2]);
  for (const w of windows) {
    assert.ok(w.text.length <= 8_000, `Window ${w.label} exceeded 8000 chars (${w.text.length})`);
  }

  const allSelectedPages = windows.flatMap((w) => w.pages);
  assert.equal(allSelectedPages.includes(6), true, "Scope/Veeam/Ransomware/Budget page 6 must be selected");
  assert.equal(allSelectedPages.includes(8), true, "Deadline/Contact/Eligibility page 8 must be selected");

  // Sparse scanned PDF triggers ocrNeeded = true
  const scannedLikePdf = makeSyntheticPdf(["   ", "Scan 2"]);
  const scannedRes = await extractRfpPdfPages(scannedLikePdf);
  assert.equal(scannedRes.ocrNeeded, true);

  // maxPages cap stops extraction cleanly while preserving totalPages
  const capped = await extractRfpPdfPages(pdfBuf, 3);
  assert.equal(capped.totalPages, 8);
  assert.equal(capped.extractedPages.length, 3);

  // Reject HTML disguised as PDF
  await assert.rejects(() => extractRfpPdfPages(Buffer.from("<html>fake</html>")), /Invalid PDF/);
});

// ============================================================================
// 4. Country Source Seeding & Harvesters (US, IN, ID, Manual URL)
// ============================================================================

test("DEFAULT_RFP_SOURCES gates SAM.gov on SAM_GOV_API_KEY and seedRfpSources honors seed_version + user_overridden", async () => {
  const withoutKey = getDefaultRfpSources({});
  const samWithoutKey = withoutKey.find((s) => s.source_type === "sam_gov_api");
  assert.equal(samWithoutKey?.is_active, false);

  const withKey = getDefaultRfpSources({ SAM_GOV_API_KEY: "sam_live_key" });
  const samWithKey = withKey.find((s) => s.source_type === "sam_gov_api");
  assert.equal(samWithKey?.is_active, true);
  assert.ok(DEFAULT_RFP_SOURCES.some((s) => s.country === "IN"));
  assert.ok(DEFAULT_RFP_SOURCES.some((s) => s.country === "ID" && s.record_kind === "PLAN_RUP"));

  // Simulated DB table honoring ON CONFLICT DO NOTHING + user_overridden + seed_version
  const dbRows = new Map<
    string,
    { url: string; is_active: boolean; user_overridden: boolean; seed_version: number }
  >([
    [
      "Washington APEX Bid Match",
      { url: "https://old.washingtonapex.org/", is_active: true, user_overridden: false, seed_version: 1 },
    ],
    [
      "INAPROC Pengadaan Nasional",
      { url: "https://custom-admin.inaproc.id/", is_active: false, user_overridden: true, seed_version: 1 },
    ],
  ]);

  const mockPool = {
    async query(sql: string, params: any[] = []) {
      if (sql.includes("INSERT INTO rfp_sources_registry")) {
        const name = params[1] as string;
        if (dbRows.has(name)) return { rows: [], rowCount: 0 };
        dbRows.set(name, {
          url: params[5],
          is_active: params[7],
          user_overridden: false,
          seed_version: params[8],
        });
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes("UPDATE rfp_sources_registry")) {
        const [name, url, isActive, , , , , version] = params;
        const row = dbRows.get(name);
        if (!row || row.user_overridden || row.seed_version >= version) {
          return { rows: [], rowCount: 0 };
        }
        row.url = url;
        row.is_active = isActive;
        row.seed_version = version;
        return { rows: [], rowCount: 1 };
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    },
  } as unknown as Pool;

  resetRfpSourcesSeedState();
  const bumpedSources = getDefaultRfpSources({}).map((s) => ({ ...s, seed_version: 2 }));
  const res = await seedRfpSources(mockPool, true, {}, bumpedSources);
  assert.ok(res.inserted >= 1);
  assert.equal(res.synced, 1, "Only non-user_overridden row with older seed_version should sync");
  assert.equal(dbRows.get("Washington APEX Bid Match")?.url, "https://washingtonapex.org/resources/bid-match/");
  assert.equal(dbRows.get("INAPROC Pengadaan Nasional")?.url, "https://custom-admin.inaproc.id/");
  assert.equal(dbRows.get("INAPROC Pengadaan Nasional")?.is_active, false);
});

test("US harvesters: SAM.gov gates on key and Washington APEX HTML normalizes to BUYER_ATTRIBUTED", async () => {
  const skipped = await harvestUsSamGov({ apiKey: "" });
  assert.deepEqual(skipped, []);

  const samRes = await harvestUsSamGov({
    apiKey: "sam_test_123",
    dnsLookup: publicDnsMock,
    fetchFn: async () =>
      new Response(
        JSON.stringify({
          opportunitiesData: [
            {
              noticeId: "SAM-9911",
              solicitationNumber: "FA8721-26-R-0009",
              title: "Air Force Immutable Cyber Backup & Ransomware Recovery",
              fullParentPathName: "DEPT OF DEFENSE.DEPT OF THE AIR FORCE",
              description: "Enterprise Veeam immutable backup and cleanroom DR testing.",
              uiLink: "https://sam.gov/opp/SAM-9911/view",
              resourceLinks: ["https://sam.gov/api/prod/opps/v1/opportunities/resources/files/spec.pdf"],
              postedDate: "2026-11-28",
              responseDeadLine: "2026-12-20T17:00:00-05:00",
              naicsCode: "541512",
              pointOfContact: [{ email: "contracting@us.af.mil" }],
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
  });
  assert.equal(samRes.length, 1);
  assert.equal(samRes[0].verificationTier, "OFFICIAL_API");
  assert.equal(samRes[0].recordKind, "ACTIVE_TENDER");
  assert.equal(samRes[0].externalNoticeId, "SAM-9911");
  assert.deepEqual(samRes[0].contactEmails, ["contracting@us.af.mil"]);
  assert.equal(samRes[0].pdfUrls.length, 1);

  const apexHtml = `
    <html><body>
      <article class="bid-card">
        <h3><a href="/bids/wa-backup-2026">Immutable Cloud Backup & Disaster Recovery RFP</a></h3>
        <div>Agency: Washington State Department of Enterprise Services</div>
        <div>Solicitation: RFP-DES-2026-04</div>
        <div>Due Date: December 22, 2026 2:00 PM PST</div>
        <div>Budget: $325,000</div>
        <a href="/docs/rfp-des-2026-04.pdf">Download Solicitation PDF</a>
        <p>Contact: bids@des.wa.gov</p>
      </article>
    </body></html>
  `;
  const apexItems = await harvestUsApexOrHtml("https://washingtonapex.org/resources/bid-match/", {
    dnsLookup: publicDnsMock,
    fetchFn: async () => new Response(apexHtml, { status: 200, headers: { "content-type": "text/html" } }),
  });
  assert.equal(apexItems.length, 1);
  assert.equal(apexItems[0].verificationTier, "BUYER_ATTRIBUTED");
  assert.equal(apexItems[0].buyerOrg, "Washington State Department of Enterprise Services");
  assert.equal(apexItems[0].externalNoticeId, "RFP-DES-2026-04");
  assert.equal(apexItems[0].budgetAmount, 325_000);
  assert.equal(apexItems[0].budgetCurrency, "USD");
  assert.equal(apexItems[0].deadlineAt, "2026-12-22T22:00:00.000Z");
  assert.deepEqual(apexItems[0].pdfUrls, ["https://washingtonapex.org/docs/rfp-des-2026-04.pdf"]);
});

test("India harvesters: TenderHut stays AGGREGATOR_ONLY and GeM/CPPP probe returns unverified_timeout on CAPTCHA, 403, or timeout", async () => {
  const aggregatorHtml = `
    <div class="tender-card">
      <h4><a href="https://www.tenderhut.in/tenders/gem-2026-b-9912">Veeam Ransomware Recovery & Backup Infrastructure</a></h4>
      <div>Buyer: National Informatics Centre</div>
      <div>Tender ID: GEM/2026/B/9912</div>
      <div>Estimated Value: ₹ 45 Lakh</div>
      <div>Deadline: 20-Dec-2026 17:00 IST</div>
    </div>
  `;
  const aggItems = await harvestIndiaAggregators("https://www.tenderhut.in/search?q=cyber+backup", {
    dnsLookup: publicDnsMock,
    fetchFn: async () => new Response(aggregatorHtml, { status: 200, headers: { "content-type": "text/html" } }),
  });
  assert.equal(aggItems.length, 1);
  assert.equal(aggItems[0].country, "IN");
  assert.equal(aggItems[0].verificationTier, "AGGREGATOR_ONLY");
  assert.equal(aggItems[0].budgetVerified, false);
  assert.equal(aggItems[0].budgetAmount, 4_500_000);
  assert.equal(aggItems[0].budgetCurrency, "INR");
  assert.equal(aggItems[0].deadlineAt, "2026-12-20T11:30:00.000Z");

  // CAPTCHA gate -> zero CAPTCHA solving -> clean unverified_timeout
  const captchaProbe = await probeIndiaGemCppp("https://etenders.gov.in/eprocure/app", {
    dnsLookup: publicDnsMock,
    fetchFn: async () =>
      new Response("<html><form><img src='/captcha'/><input name='validateCaptcha'/></form></html>", {
        status: 200,
      }),
  });
  assert.equal(captchaProbe.portalStatus, "unverified_timeout");
  assert.equal(captchaProbe.verificationTier, "AGGREGATOR_ONLY");
  assert.equal(captchaProbe.budgetVerified, false);

  // HTTP 403 -> clean unverified_timeout
  const forbiddenProbe = await probeIndiaGemCppp("https://bidplus.gem.gov.in/all-bids", {
    dnsLookup: publicDnsMock,
    fetchFn: async () => new Response("Access Denied", { status: 403 }),
  });
  assert.equal(forbiddenProbe.portalStatus, "unverified_timeout");
  assert.equal(forbiddenProbe.verificationTier, "AGGREGATOR_ONLY");
  assert.equal(forbiddenProbe.budgetVerified, false);

  // Timeout -> clean unverified_timeout
  const timeoutProbe = await probeIndiaGemCppp("https://bidplus.gem.gov.in/all-bids", {
    dnsLookup: publicDnsMock,
    timeoutMs: 150,
    fetchFn: async (_url, init) =>
      new Promise((_, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("Aborted due to timeout")));
      }),
  });
  assert.equal(timeoutProbe.portalStatus, "unverified_timeout");
  assert.equal(timeoutProbe.verificationTier, "AGGREGATOR_ONLY");
  assert.equal(timeoutProbe.budgetVerified, false);

  // SSRF block still throws cleanly on private URL
  await assert.rejects(
    () => probeIndiaGemCppp("http://127.0.0.1/eprocure", { dnsLookup: publicDnsMock }),
    SsrfBlockedError,
  );
});

test("Indonesia harvesters: WIB/WITA/WIT timezone parsing, IDR budgets, and ACTIVE_TENDER vs PLAN_RUP separation", async () => {
  assert.equal(parseProcurementDateToUtc("20 Desember 2026 14:00 WIB", "ID"), "2026-12-20T07:00:00.000Z");
  assert.equal(parseProcurementDateToUtc("20 Desember 2026 14:00 WITA", "ID"), "2026-12-20T06:00:00.000Z");
  assert.equal(parseProcurementDateToUtc("20 Desember 2026 14:00 WIT", "ID"), "2026-12-20T05:00:00.000Z");
  assert.equal(
    parseProcurementDateToUtc("10 Des 2026 08:00 WIB s.d. 22 Des 2026 16:30 WITA", "ID"),
    "2026-12-22T08:30:00.000Z",
  );
  assert.equal(parseProcurementBudget("Rp 1.500.000.000,00", "ID").amount, 1_500_000_000);
  assert.equal(parseProcurementBudget("Rp 2,5 Miliar", "ID").amount, 2_500_000_000);

  const lpseJson = {
    data: [
      {
        kode_tender: "LPSE-JKT-901",
        nama_paket: "Pengadaan Sistem Backup Immutability & Pemulihan Ransomware",
        nama_klpd: "Pemerintah Provinsi DKI Jakarta",
        hps: "Rp 3.250.000.000,00",
        batas_akhir: "20 Desember 2026 14:00 WIB",
        url: "https://lpse.jakarta.go.id/eproc4/lelang/901/pengumumanlelang",
        kbli: "62029",
      },
    ],
  };

  const lpseItems = await harvestIndonesiaInaproc("https://lpse.jakarta.go.id/eproc4/lelang", {
    sourceType: "id_lpse",
    dnsLookup: publicDnsMock,
    fetchFn: async () => new Response(JSON.stringify(lpseJson), { status: 200 }),
  });
  assert.equal(lpseItems.length, 1);
  assert.equal(lpseItems[0].country, "ID");
  assert.equal(lpseItems[0].recordKind, "ACTIVE_TENDER");
  assert.equal(lpseItems[0].deadlineAt, "2026-12-20T07:00:00.000Z");
  assert.equal(lpseItems[0].budgetAmount, 3_250_000_000);
  assert.equal(lpseItems[0].budgetCurrency, "IDR");
  assert.equal(lpseItems[0].verificationTier, "OFFICIAL_PORTAL");

  const sirupHtml = `
    <table>
      <tr>
        <td>RUP-55443322</td>
        <td><a href="/sirup/ro/paket/55443322">Rencana Pengadaan Disaster Recovery Center & Backup</a></td>
        <td>Kementerian Komunikasi dan Digital</td>
        <td>Pagu: Rp 4,5 Miliar</td>
        <td>Jadwal Penutupan: 28 Desember 2026 15:00 WITA</td>
      </tr>
    </table>
  `;
  const sirupItems = await harvestIndonesiaInaproc("https://sirup.lkpp.go.id/sirup/ro", {
    sourceType: "id_sirup_rup",
    dnsLookup: publicDnsMock,
    fetchFn: async () => new Response(sirupHtml, { status: 200 }),
  });
  assert.equal(sirupItems.length, 1);
  assert.equal(sirupItems[0].recordKind, "PLAN_RUP");
  assert.equal(sirupItems[0].deadlineAt, "2026-12-28T07:00:00.000Z");
  assert.equal(sirupItems[0].budgetAmount, 4_500_000_000);
});

test("harvestManualUrl handles valid PDFs, rejects disguised HTML as PDF, and runCountryHarvest orchestrates DB sources", async () => {
  const pdfBuf = makeSyntheticPdf([
    "RFP-MANUAL-771 Municipal Cyber Backup Modernization",
    "Agency: City of Tacoma. Contact: rfp@tacoma.gov. Budget: $200,000 USD. Deadline: 2026-12-29",
  ]);
  const manualPdf = await harvestManualUrl("https://files.example.org/tacoma-rfp.pdf", {
    dnsLookup: publicDnsMock,
    fetchFn: async () =>
      new Response(new Uint8Array(pdfBuf), {
        status: 200,
        headers: { "content-type": "application/pdf" },
      }),
  });
  assert.equal(manualPdf.verificationTier, "MANUAL_UPLOAD");
  assert.equal(manualPdf.externalNoticeId, "RFP-MANUAL-771");
  assert.deepEqual(manualPdf.contactEmails, ["rfp@tacoma.gov"]);
  assert.equal(manualPdf.budgetAmount, 200_000);
  assert.equal(manualPdf.budgetCurrency, "USD");
  assert.equal(manualPdf.extractedPdf?.totalPages, 2);

  await assert.rejects(
    () =>
      harvestManualUrl("https://files.example.org/malware.pdf", {
        dnsLookup: publicDnsMock,
        fetchFn: async () =>
          new Response("MZ_FAKE_BINARY_DATA", {
            status: 200,
            headers: { "content-type": "application/pdf" },
          }),
      }),
    /magic byte/,
  );

  // runCountryHarvest orchestration with mockPool
  const mockPool = {
    async query(sql: string) {
      if (sql.includes("FROM rfp_sources_registry")) {
        return {
          rows: [
            {
              id: "src-apex",
              name: "Washington APEX Bid Match",
              country: "US",
              source_type: "us_apex_html",
              record_kind: "ACTIVE_TENDER",
              url: "https://washingtonapex.org/resources/bid-match/",
            },
            {
              id: "src-bad",
              name: "Failing State Feed",
              country: "US",
              source_type: "us_state_feed",
              record_kind: "ACTIVE_TENDER",
              url: "https://broken.state.gov/rss",
            },
          ],
        };
      }
      if (sql.includes("UPDATE rfp_sources_registry")) {
        return { rows: [], rowCount: 1 };
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    },
  } as unknown as Pool;

  const countryResults = await runCountryHarvest(mockPool, "US", {
    skipSeed: true,
    dnsLookup: publicDnsMock,
    fetchFn: async (input) => {
      const url = String(input);
      if (url.includes("washingtonapex.org")) {
        return new Response(
          `<article class="bid"><h3><a href="/opp/1">Immutable Backup & DR RFP-2026-10</a></h3><div>Agency: WA State Patrol</div></article>`,
          { status: 200 },
        );
      }
      return new Response("Upstream error", { status: 502 });
    },
  });

  assert.equal(countryResults.length, 1);
  assert.equal(countryResults[0].verificationTier, "BUYER_ATTRIBUTED");
  assert.equal(countryResults[0].buyerOrg, "WA State Patrol");
});

test("Real live harvesters strip nav chrome and parse SAM public, NYC City Record, Grants.gov, SBI, RBI, and Pengadaan.info", async () => {
  // Nav links stripped from HTML blocks
  const noisyHtml = `
    <header><nav><li class="menu-item post"><a href="https://washingtonapex.org/become-a-client/">Become A Client</a></li></nav></header>
    <main><article class="bid-card"><h3><a href="/opp/real">Municipal Backup Security RFP</a></h3><div>Agency: City of Redmond</div></article></main>
  `;
  const cleanHtmlItems = await harvestUsApexOrHtml("https://washingtonapex.org/resources/bid-match/", {
    dnsLookup: publicDnsMock,
    fetchFn: async () => new Response(noisyHtml, { status: 200 }),
  });
  assert.equal(cleanHtmlItems.length, 1);
  assert.equal(cleanHtmlItems[0].title, "Municipal Backup Security RFP");

  // US SAM Public + detail enrichment
  const samItems = await harvestUsSamPublic("https://sam.gov/api/prod/sgs/v1/search/?index=opp", {
    dnsLookup: publicDnsMock,
    queries: ["cybersecurity"],
    fetchFn: async (url) => {
      if (String(url).includes("/opps/v2/opportunities/")) {
        return new Response(
          JSON.stringify({
            data2: { pointOfContact: [{ email: "officer@dot.gov" }] },
            description: [{ body: "Enterprise cybersecurity assessment and immutable backup review." }],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          _embedded: {
            results: [
              {
                _id: "opp-123",
                title: "IT System Cybersecurity Authorizations",
                solicitationNumber: "DOT-2026-01",
                organizationHierarchy: [{ name: "DEPT OF TRANSPORTATION" }],
                responseDate: "2026-12-20T17:00:00Z",
                naics: [{ code: "541512" }],
              },
            ],
          },
        }),
        { status: 200 },
      );
    },
  });
  assert.equal(samItems.length, 1);
  assert.equal(samItems[0].externalNoticeId, "DOT-2026-01");
  assert.deepEqual(samItems[0].contactEmails, ["officer@dot.gov"]);

  // NYC City Record JSON
  const nycItems = await harvestUsNycCityRecord("https://data.cityofnewyork.us/resource/dg92-zbpx.json", {
    dnsLookup: publicDnsMock,
    now: new Date("2026-12-01T00:00:00Z"),
    fetchFn: async () =>
      new Response(
        JSON.stringify([
          {
            request_id: "20261201001",
            short_title: "Varonis Data Security Software Licensing",
            agency_name: "NYC Health + Hospitals",
            type_of_notice_description: "Solicitation",
            due_date: "2026-12-18T17:00:00.000",
            pin: "MHP-900",
            email: "procurement@nychhc.org",
          },
        ]),
        { status: 200 },
      ),
  });
  assert.equal(nycItems.length, 1);
  assert.equal(nycItems[0].externalNoticeId, "NYC-MHP-900");
  assert.deepEqual(nycItems[0].contactEmails, ["procurement@nychhc.org"]);

  // Grants.gov API
  const grants = await harvestUsGrantsGov("https://api.grants.gov/v1/api/search2", {
    dnsLookup: publicDnsMock,
    now: new Date("2026-12-01T00:00:00Z"),
    fetchFn: async () =>
      new Response(
        JSON.stringify({
          data: {
            oppHits: [{ id: "358004", number: "25-531", title: "Cybersecurity Innovation for Cyberinfrastructure", agency: "NSF", closeDate: "01/20/2027" }],
          },
        }),
        { status: 200 },
      ),
  });
  assert.equal(grants.length, 1);
  assert.equal(grants[0].externalNoticeId, "25-531");

  // SBI India + RBI India
  const sbiHtml = `<table><tr><td>SBI, GITC SBI/GITC/2026/1518: REQUEST FOR PROPOSAL FOR 12 NGFW FIREWALLS & IPS 30-Nov-2026 22-Dec-2026 <a href="/documents/rfp.pdf">RFP</a></td></tr></table>`;
  const sbiItems = await harvestIndiaSbiTenders("https://sbi.bank.in/web/sbi-in-the-news/procurement-news", {
    dnsLookup: publicDnsMock,
    now: new Date("2026-12-01T00:00:00Z"),
    fetchFn: async () => new Response(sbiHtml, { status: 200 }),
  });
  assert.equal(sbiItems.length, 1);
  assert.equal(sbiItems[0].country, "IN");
  assert.equal(sbiItems[0].externalNoticeId, "SBI/GITC/2026/1518");

  const rbiHtml = `<table><tr><td>Dec 02, 2026 RFP for Network Traffic Analysis Software Solution Dec 18, 2026 <a href="https://rbidocs.rbi.org.in/rdocs/Tenders/PDFs/NTA123.PDF">PDF</a></td></tr></table>`;
  const rbiItems = await harvestIndiaRbiTenders("https://www.rbi.org.in/Scripts/bs_viewTenders.aspx", {
    dnsLookup: publicDnsMock,
    now: new Date("2026-12-01T00:00:00Z"),
    fetchFn: async () => new Response(rbiHtml, { status: 200 }),
  });
  assert.equal(rbiItems.length, 1);
  assert.equal(rbiItems[0].buyerOrg, "Reserve Bank of India (RBI)");

  // Pengadaan.info Indonesia
  const pengHtml = `
    <div class="col-md-11">
      <h4><a href="https://pengadaan.info/detail/pengadaan-alat-pengolah-data">Pengadaan Alat Pengolah Data & Backup Server</a></h4>
      <h5>LPSE Kementerian Keuangan - DKI Jakarta</h5>
      <p>Metode: Tender<br>Satker : KANTOR STAF PRESIDEN<br></p>
      <a class="btn">Hps Rp 292.715.325,00</a>
      <a href="https://lpse.kemenkeu.go.id/eproc/lelang/tahap/10185470000">30 November 2026 22:00:00 s/d 11 December 2026 16:00:00</a>
    </div>
  `;
  const pengItems = await harvestIndonesiaPengadaanInfo("https://pengadaan.info/lelang", {
    dnsLookup: publicDnsMock,
    now: new Date("2026-12-01T00:00:00Z"),
    maxPages: 1,
    fetchFn: async () => new Response(pengHtml, { status: 200 }),
  });
  assert.equal(pengItems.length, 1);
  assert.equal(pengItems[0].verificationTier, "AGGREGATOR_ONLY");
  assert.equal(pengItems[0].budgetVerified, false);
  assert.equal(pengItems[0].budgetAmount, 292_715_325);

  // Bank of Baroda Corporate Office HTML + Detail Page PDFs + Noise/Expired Filter
  const bobListHtml = `
    <a href="/tenders/corporate-office/rfp-for-renewal-of-amc-of-ibm-qradar-network-insight-qni-tool-28-12">RFP for Renewal of AMC of IBM Qradar Network Insight (QNI) Tool</a>
    <a href="/tenders/corporate-office/maintenance-contract-of-addressable-fire-alarm-system">Maintenance Contract of Addressable Fire Alarm System at Sun Tower</a>
    <a href="/tenders/corporate-office/old-siem-archived">RFP for Old SIEM (Archived)</a>
  `;
  const bobDetailHtml = `
    <main>
      Publish Date: November 25, 2026
      Last Date of Submission: December 28, 2026
      <a href="/-/media/Project/BOB/CountryWebsites/India/tenders2/2026/26-12/RFP-QRadar.pdf">RFP.pdf</a>
    </main>
  `;
  const bobItems = await harvestIndiaBobTenders("https://bankofbaroda.bank.in/tenders/corporate-office", {
    dnsLookup: publicDnsMock,
    now: new Date("2026-12-01T00:00:00Z"),
    fetchFn: async (input) => {
      const u = String(input);
      if (u.includes("qradar")) return new Response(bobDetailHtml, { status: 200 });
      return new Response(bobListHtml, { status: 200 });
    },
  });
  assert.equal(bobItems.length, 1);
  assert.equal(bobItems[0].country, "IN");
  assert.equal(bobItems[0].verificationTier, "OFFICIAL_PORTAL");
  assert.equal(bobItems[0].pdfUrls.length, 1);
  assert.match(bobItems[0].pdfUrls[0], /RFP-QRadar\.pdf/);

  // C-DAC MeitY Tenders HTML
  const cdacHtml = `
    <table>
      <tr><td><a href="/index.aspx?id=tenders_details&token=Njk1MzAwMDc=">Supply and Operationalisation of AI Cloud Infrastructure and DC Infrastructure</a> --&gt; --&gt; 2026-12-10 15:00:00</td></tr>
      <tr><td>Expired Notice --&gt; 2026-11-01 12:00:00</td></tr>
    </table>
  `;
  const cdacItems = await harvestIndiaCdacTenders("https://www.cdac.in/index.aspx?id=tenders", {
    dnsLookup: publicDnsMock,
    now: new Date("2026-12-04T00:00:00Z"),
    fetchFn: async () => new Response(cdacHtml, { status: 200 }),
  });
  assert.equal(cdacItems.length, 1);
  assert.equal(cdacItems[0].country, "IN");
  assert.match(cdacItems[0].externalNoticeId ?? "", /^CDAC-/);
  assert.doesNotMatch(cdacItems[0].title, /-->/);

  // RailTel PSU Active Tenders HTML
  const railtelHtml = `
    <table>
      <tr><td>5 Southern Supply GEM/2026/B/8337668 23/12/2026 Supply of Enterprise Security Routers &amp; Network Switches as per Technical Specification. <a href="/tenders/active-tenders/gem-2026-b-8337668.html">View</a></td></tr>
    </table>
  `;
  const railtelItems = await harvestIndiaRailtelTenders("https://www.railtel.in/tenders/active-tenders.html", {
    dnsLookup: publicDnsMock,
    now: new Date("2026-12-04T00:00:00Z"),
    fetchFn: async () => new Response(railtelHtml, { status: 200 }),
  });
  assert.equal(railtelItems.length, 1);
  assert.equal(railtelItems[0].externalNoticeId, "GEM/2026/B/8337668");
  assert.match(railtelItems[0].sourceUrl, /railtel\.in/);

  // SEBI doTender HTML (skips Drinking Water / Awarded contracts, keeps Microsoft Software Assurance + PDF)
  const sebiHtml = `
    <table>
      <tr><td></td><td>30 Nov, 2026</td><td></td><td><a onclick="javascript: setIframeTender('https://www.sebi.gov.in/sebi_data/tenderfiles/nov-2026/award.pdf', 'List of awarded contracts');">List</a></td></tr>
      <tr><td>GEM/2026/B/8289861</td><td>18 Nov, 2026</td><td>24 Dec, 2026</td><td><a onclick="javascript: setIframeTender('https://www.sebi.gov.in/sebi_data/tenderfiles/nov-2026/sw.pdf', 'Bid document for Renewal of Software Assurance for Microsoft Products');" title="Bid document for Renewal of Software Assurance for Microsoft Products">Bid</a></td></tr>
    </table>
  `;
  const sebiItems = await harvestIndiaSebiTenders("https://www.sebi.gov.in/sebiweb/about/AboutAction.do?doTender=yes", {
    dnsLookup: publicDnsMock,
    now: new Date("2026-12-04T00:00:00Z"),
    fetchFn: async () => new Response(sebiHtml, { status: 200 }),
  });
  assert.equal(sebiItems.length, 1);
  assert.equal(sebiItems[0].externalNoticeId, "GEM/2026/B/8289861");
  assert.equal(sebiItems[0].pdfUrls.length, 1);

  // NASPO ValuePoint HTML (extracts IT/Storage portfolios, skips Office Furniture)
  const naspoHtml = `
    <div id="solicitations-open_opportunities">
      <article class="card5">
        <h3>Office Furniture & Related Services</h3>
        <p><strong>Close Date:</strong> <time datetime="2027-01-07">Jan 7, 2027</time></p>
      </article>
      <article class="card5">
        <h3>Computer and Storage Solutions</h3>
        <p><strong>Close Date:</strong> <time datetime="2027-01-15">Jan 15, 2027</time></p>
        <ul><li><strong>Lead State:</strong> Minnesota</li><li><strong>Solicitation Number:</strong> MN-2027-01</li></ul>
        <a href="https://example.state.mn.us/rfp" class="button1">View RFP</a>
      </article>
    </div>
  `;
  const naspoItems = await harvestUsNaspoValuePoint("https://www.naspovaluepoint.org/solicitations/", {
    dnsLookup: publicDnsMock,
    now: new Date("2026-12-04T00:00:00Z"),
    fetchFn: async () => new Response(naspoHtml, { status: 200 }),
  });
  assert.equal(naspoItems.length, 1);
  assert.equal(naspoItems[0].externalNoticeId, "MN-2027-01");
  assert.match(naspoItems[0].buyerOrg ?? "", /Minnesota/);

  // World Bank Procurement Notices API (excludes Contract Awards, civil works, and KAP surveys; keeps Digital/DC)
  const wbJson = {
    procnotices: [
      { id: "OP00485185", notice_type: "Contract Award", bid_description: "Procurement of Bitumen Sprayer", submission_deadline_date: "2027-01-01T00:00:00Z" },
      { id: "OP00482342", notice_type: "Request for Expression of Interest", bid_description: "Knowledge Attitude and Practice (KAP) Assessment for SBCC", notice_text: "health system behavioral survey", submission_deadline_date: "2027-01-05T00:00:00Z" },
      { id: "OP00483086", notice_type: "Invitation for Bids", project_id: "P180001", project_name: "State Digital Program", bid_description: "Setting up of State Data Centre 2.0 (SDC 2.0)", submission_deadline_date: "2027-01-07T00:00:00Z", noticedate: "02-Dec-2026" },
    ],
  };
  const wbItems = await harvestWorldBankNotices("https://search.worldbank.org/api/v2/procnotices?format=json&project_ctry_code=IN", {
    dnsLookup: publicDnsMock,
    country: "IN",
    now: new Date("2026-12-04T00:00:00Z"),
    fetchFn: async () => new Response(JSON.stringify(wbJson), { status: 200 }),
  });
  assert.equal(wbItems.length, 1);
  assert.equal(wbItems[0].country, "IN");
  assert.match(wbItems[0].title, /State Data Centre/);

  // TendersPlus active feed Angular SSR JSON + HTML fallback (keeps IT/PKI/NICSI, skips Spares/Toners, strictly AGGREGATOR_ONLY)
  const tpSsrHtml = `
    <script id="ng-state" type="application/json">${JSON.stringify({
      'tender-{"page":"meity"}': {
        data: {
          tpsTenderTables: {
            content: [
              {
                tenderId: "GEM/2026/B/8350780",
                uuid: "34fdf1f4-8f2f-4f58-817f-5537c8775779",
                organization_name: "Controller of Certifying Authorities",
                ministry: "MeitY",
                state: "Delhi",
                external_source: "GEM",
                startDate: "04 Dec 2026",
                endDate: "25 Dec 2026",
                summary: "Root CA and Internal CA Software with Migration and Support",
                product_category: "Root CA Software",
                estimated_bid_value: "75.00 Lacs",
              },
              {
                tenderId: "GEM/2026/B/8240905",
                uuid: "c3c7b722-9c2d-49f9-adc5-2b89e24a266d",
                organization_name: "National Informatics Centre",
                ministry: "MeitY",
                state: "Delhi",
                external_source: "GEM",
                endDate: "25 Dec 2026",
                summary: "Toner Cartridges / Ink Cartridges / Consumables for Printers",
              },
            ],
          },
        },
      },
    })}</script>
  `;
  const tpSsrItems = await harvestIndiaTendersPlus("https://tendersplus.com/India-tenders/meity-tenders/active", {
    dnsLookup: publicDnsMock,
    maxPages: 1,
    now: new Date("2026-12-04T00:00:00Z"),
    fetchFn: async () => new Response(tpSsrHtml, { status: 200 }),
  });
  assert.equal(tpSsrItems.length, 1);
  assert.equal(tpSsrItems[0].externalNoticeId, "GEM/2026/B/8350780");
  assert.equal(tpSsrItems[0].verificationTier, "AGGREGATOR_ONLY");
  assert.match(tpSsrItems[0].sourceUrl, /td-GEM-34fdf1f4/);

  const tpHtml = `
    <a class="card-left" data-href="https://tendersplus.com/delhi/nic/td-epr-111111">
      <span class="heading-text">NIC Tender</span> PROCUREMENT OF RANSOMWARE BACKUP &amp; SOC MONITORING Closing Date 24 Dec 2026
    </a>
    <a class="card-left" data-href="https://tendersplus.com/delhi/pwd/td-epr-222222">
      <span class="heading-text">PWD Tender</span> ROAD ASPHALT PAVING WORKS Closing Date 24 Dec 2026
    </a>
  `;
  const tpItems = await harvestIndiaTendersPlus("https://tendersplus.com/active-tender", {
    dnsLookup: publicDnsMock,
    maxPages: 1,
    now: new Date("2026-12-04T00:00:00Z"),
    fetchFn: async () => new Response(tpHtml, { status: 200 }),
  });
  assert.equal(tpItems.length, 1);
  assert.equal(tpItems[0].verificationTier, "AGGREGATOR_ONLY");
  assert.equal(tpItems[0].buyerOrg, "NIC");
});

test("parseProcurementDateToUtc rejects calendar overflow, respects US Eastern time, and budget parser ignores non-unit words", () => {
  assert.equal(parseProcurementDateToUtc("2026-02-31 17:00 UTC", "US"), null);
  assert.equal(parseProcurementDateToUtc("2026-04-31", "IN"), null);
  // US winter timestamp without explicit TZ defaults to EST (-05:00) instead of UTC
  assert.equal(parseProcurementDateToUtc("2026-12-15 17:00", "US"), "2026-12-15T22:00:00.000Z");
  // Word-boundary budget guard prevents "Maintenance" matching "M" or "Total" matching "T"
  assert.equal(parseProcurementBudget("INR 500 Maintenance", "IN").amount, 500);
  assert.equal(parseProcurementBudget("IDR 50000000 Total", "ID").amount, 50_000_000);
});
