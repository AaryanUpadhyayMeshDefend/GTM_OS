import { createHash } from "node:crypto";
import { inflateRawSync } from "node:zlib";
import * as XLSX from "xlsx";
import {
  extractRfpPdfPages,
  preExtractDeterministicSignals,
  type DeterministicPdfSignals,
  type ExtractedPdfPage,
} from "./rfp-pdf.js";
import { isValidPdfMagicBytes } from "./rfp-ssrf.js";

export type ProposalDocFormat = "pdf" | "docx" | "xlsx" | "html" | "text";
export type ProposalDocRole =
  | "notice"
  | "sow_pws"
  | "corrigendum"
  | "boq"
  | "uploaded"
  | "solicitation";

export type ExtractedProposalDocument = {
  docFormat: ProposalDocFormat;
  docRole: ProposalDocRole;
  filename: string;
  mimeType: string;
  docSha256: string;
  totalPages: number;
  extractedPages: ExtractedPdfPage[];
  fullText: string;
  ocrNeeded: boolean;
  outboundLinks: string[];
  signals: DeterministicPdfSignals;
};

export type ProposalSectionType =
  | "technical_scope"
  | "eligibility_compliance"
  | "commercial_schedule"
  | "boilerplate_legal";

export type ProposalSection = {
  section_id: string;
  section_ref: string;
  section_type: ProposalSectionType;
  page_start: number;
  page_end: number;
  text: string;
  char_count: number;
  signal_score: number;
  doc_name: string;
  source_url: string;
};

export type ProposalAnalysisBatch = {
  batch_id: string;
  char_count: number;
  sections: ProposalSection[];
  prompt_text: string;
};

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => {
      const cp = Number.parseInt(n, 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : " ";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, h) => {
      const cp = Number.parseInt(h, 16);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : " ";
    });
}

function isZipArchive(buf: Buffer): boolean {
  return buf.byteLength >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 0x03 || buf[2] === 0x05);
}

/**
 * Pure-Node ZIP entry reader (supports stored + deflate entries via Central Directory,
 * falling back cleanly to Local File Headers) so OOXML `.docx` files parse without extra deps.
 */
function readZipXmlEntries(zipBuf: Buffer, wantNames: RegExp): Array<{ name: string; content: string }> {
  const entries: Array<{ name: string; content: string }> = [];
  // Find End of Central Directory signature 0x06054b50 from tail (max comment 64KB + 22)
  const minPos = Math.max(0, zipBuf.length - 65_560);
  let eocdPos = -1;
  for (let i = zipBuf.length - 22; i >= minPos; i--) {
    if (
      zipBuf[i] === 0x50 &&
      zipBuf[i + 1] === 0x4b &&
      zipBuf[i + 2] === 0x05 &&
      zipBuf[i + 3] === 0x06
    ) {
      eocdPos = i;
      break;
    }
  }

  if (eocdPos >= 0) {
    const totalEntries = zipBuf.readUInt16LE(eocdPos + 10);
    const cdOffset = zipBuf.readUInt32LE(eocdPos + 16);
    let ptr = cdOffset;
    for (let idx = 0; idx < totalEntries && ptr + 46 <= zipBuf.length; idx++) {
      if (zipBuf.readUInt32LE(ptr) !== 0x02014b50) break;
      const compression = zipBuf.readUInt16LE(ptr + 10);
      const compSize = zipBuf.readUInt32LE(ptr + 20);
      const nameLen = zipBuf.readUInt16LE(ptr + 28);
      const extraLen = zipBuf.readUInt16LE(ptr + 30);
      const commentLen = zipBuf.readUInt16LE(ptr + 32);
      const localHeaderOffset = zipBuf.readUInt32LE(ptr + 42);
      const entryName = zipBuf.toString("utf8", ptr + 46, ptr + 46 + nameLen);
      ptr += 46 + nameLen + extraLen + commentLen;

      if (!wantNames.test(entryName)) continue;
      if (localHeaderOffset + 30 > zipBuf.length) continue;
      if (zipBuf.readUInt32LE(localHeaderOffset) !== 0x04034b50) continue;

      const lNameLen = zipBuf.readUInt16LE(localHeaderOffset + 26);
      const lExtraLen = zipBuf.readUInt16LE(localHeaderOffset + 28);
      const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
      const dataEnd = Math.min(zipBuf.length, dataStart + compSize);
      if (dataEnd <= dataStart || compSize > 25 * 1024 * 1024) continue;

      try {
        const compressed = zipBuf.subarray(dataStart, dataEnd);
        const raw = compression === 0 ? compressed : compression === 8 ? inflateRawSync(compressed) : null;
        if (raw) {
          entries.push({ name: entryName, content: raw.toString("utf8") });
        }
      } catch {
        // Skip malformed XML subfile
      }
    }
    return entries;
  }

  return entries;
}

function docxXmlToText(xml: string): string {
  return decodeXmlEntities(
    xml
      .replace(/<w:tab\b[^>]*\/>/gi, "\t")
      .replace(/<w:br\b[^>]*\/>/gi, "\n")
      .replace(/<\/w:tc>/gi, " | ")
      .replace(/<\/w:tr>/gi, "\n")
      .replace(/<\/w:p>/gi, "\n")
      .replace(/<[^>]+>/g, ""),
  )
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function paginateLogicalText(rawText: string, maxCharsPerPage = 3_600, maxPages = 200): ExtractedPdfPage[] {
  const clean = rawText.replace(/\r\n/g, "\n").trim();
  if (!clean) return [];
  const paragraphs = clean.split(/\n{2,}/);
  const pages: ExtractedPdfPage[] = [];
  let buf = "";

  for (const para of paragraphs) {
    const p = para.trim();
    if (!p) continue;
    if (buf && buf.length + p.length + 2 > maxCharsPerPage) {
      pages.push({ page: pages.length + 1, text: buf.trim() });
      if (pages.length >= maxPages) return pages;
      buf = p;
    } else {
      buf = buf ? `${buf}\n\n${p}` : p;
    }
  }
  if (buf.trim() && pages.length < maxPages) {
    pages.push({ page: pages.length + 1, text: buf.trim() });
  }
  return pages;
}

export function extractStructuredHtmlText(html: string): { text: string; outboundLinks: string[] } {
  const links: string[] = [];
  const seen = new Set<string>();
  for (const m of html.matchAll(/href=["']([^"']+)["']/gi)) {
    const href = m[1]?.trim();
    if (href && /^https?:\/\//i.test(href) && !seen.has(href)) {
      seen.add(href);
      links.push(href);
      if (links.length >= 250) break;
    }
  }

  const stripped = decodeXmlEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, "\n")
      .replace(/<style[\s\S]*?<\/style>/gi, "\n")
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, "\n")
      .replace(/<\/(?:h[1-6]|p|div|section|article|tr|blockquote|pre)>/gi, "\n")
      .replace(/<(?:br|hr)\b[^>]*\/?>/gi, "\n")
      .replace(/<li\b[^>]*>/gi, "\n- ")
      .replace(/<\/(?:td|th)>/gi, " | ")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return { text: stripped, outboundLinks: links };
}

export function inferProposalDocRole(urlOrFilename: string, titleHint = ""): ProposalDocRole {
  const hay = `${urlOrFilename} ${titleHint}`.toLowerCase();
  if (/\b(corrigend|addend|amend|errata|pre[\s-]*bid|minutes|clarification|q&a|q\s*&\s*a)\b/i.test(hay)) {
    return "corrigendum";
  }
  if (/\b(boq|bom|bill[\s_]+of[\s_]+(?:material|quantity|quantities)|price[\s_]+schedule|pricing)\b/i.test(hay) || /\.xlsx?$/i.test(hay)) {
    return "boq";
  }
  if (/\b(sow|pws|scope[\s_-]*of[\s_-]*work|statement[\s_-]*of[\s_-]*work|technical[\s_-]*spec|tor|terms[\s_-]*of[\s_-]*reference|kak)\b/i.test(hay)) {
    return "sow_pws";
  }
  if (/\b(nit|notice|rfp|rfq|rfi|tender|solicitation|pengumuman)\b/i.test(hay)) {
    return "notice";
  }
  return "solicitation";
}

export async function extractRfpDocumentBuffer(
  buffer: Buffer,
  opts: {
    filename?: string;
    mimeType?: string;
    url?: string;
    docRole?: ProposalDocRole;
    maxPages?: number;
  } = {},
): Promise<ExtractedProposalDocument> {
  const filename = opts.filename?.trim() || "document";
  const mimeType = (opts.mimeType ?? "").toLowerCase();
  const docSha256 = createHash("sha256").update(buffer).digest("hex");
  const maxPages = opts.maxPages ?? 200;
  const docRole = opts.docRole ?? inferProposalDocRole(`${filename} ${opts.url ?? ""}`);

  // 1. PDF binary
  if (isValidPdfMagicBytes(buffer)) {
    const pdf = await extractRfpPdfPages(buffer, maxPages);
    const signals = preExtractDeterministicSignals(pdf.extractedPages);
    return {
      docFormat: "pdf",
      docRole,
      filename,
      mimeType: mimeType || "application/pdf",
      docSha256,
      totalPages: pdf.totalPages,
      extractedPages: pdf.extractedPages,
      fullText: pdf.fullText,
      ocrNeeded: pdf.ocrNeeded,
      outboundLinks: pdf.outboundLinks,
      signals,
    };
  }

  // 2. OOXML ZIP (.docx / .xlsx)
  if (isZipArchive(buffer)) {
    const docxXmls = readZipXmlEntries(buffer, /^word\/(document|header\d+|footer\d+)\.xml$/i);
    if (docxXmls.length > 0 || mimeType.includes("wordprocessingml") || /\.docx$/i.test(filename)) {
      const combinedDocxText = docxXmls
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((e) => docxXmlToText(e.content))
        .filter(Boolean)
        .join("\n\n");
      const pages = paginateLogicalText(combinedDocxText, 3_600, maxPages);
      const fullText = pages.map((p) => `--- Page ${p.page} ---\n${p.text}`).join("\n\n");
      return {
        docFormat: "docx",
        docRole,
        filename,
        mimeType: mimeType || "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        docSha256,
        totalPages: pages.length,
        extractedPages: pages,
        fullText,
        ocrNeeded: false,
        outboundLinks: [],
        signals: preExtractDeterministicSignals(pages),
      };
    }

    // Spreadsheet BoQ / Pricing (.xlsx)
    if (mimeType.includes("spreadsheetml") || /\.xlsx?$/i.test(filename) || readZipXmlEntries(buffer, /^xl\/workbook\.xml$/i).length > 0) {
      const wb = XLSX.read(buffer, { type: "buffer" });
      const pages: ExtractedPdfPage[] = [];
      for (const sheetName of wb.SheetNames.slice(0, maxPages)) {
        const ws = wb.Sheets[sheetName];
        if (!ws) continue;
        const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, blankrows: false });
        const sheetLines = rows
          .map((row) =>
            (Array.isArray(row) ? row : [])
              .map((cell) => String(cell ?? "").replace(/\s+/g, " ").trim())
              .filter(Boolean)
              .join(" | "),
          )
          .filter(Boolean);
        if (sheetLines.length === 0) continue;
        const sheetText = `Sheet: ${sheetName}\n${sheetLines.join("\n")}`;
        for (const chunk of paginateLogicalText(sheetText, 3_800, maxPages - pages.length)) {
          pages.push({ page: pages.length + 1, text: chunk.text });
          if (pages.length >= maxPages) break;
        }
        if (pages.length >= maxPages) break;
      }
      const fullText = pages.map((p) => `--- Page ${p.page} ---\n${p.text}`).join("\n\n");
      return {
        docFormat: "xlsx",
        docRole: docRole === "solicitation" ? "boq" : docRole,
        filename,
        mimeType: mimeType || "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        docSha256,
        totalPages: pages.length,
        extractedPages: pages,
        fullText,
        ocrNeeded: false,
        outboundLinks: [],
        signals: preExtractDeterministicSignals(pages),
      };
    }
  }

  // 3. HTML / Text
  const utf8 = buffer.toString("utf8");
  const looksHtml =
    mimeType.includes("html") ||
    /<!doctype\s+html|<html\b|<body\b|<table\b|<div\b/i.test(utf8.slice(0, 2_000));

  if (looksHtml) {
    const { text, outboundLinks } = extractStructuredHtmlText(utf8);
    const pages = paginateLogicalText(text, 3_600, maxPages);
    const fullText = pages.map((p) => `--- Page ${p.page} ---\n${p.text}`).join("\n\n");
    return {
      docFormat: "html",
      docRole,
      filename,
      mimeType: mimeType || "text/html",
      docSha256,
      totalPages: pages.length,
      extractedPages: pages,
      fullText,
      ocrNeeded: false,
      outboundLinks,
      signals: preExtractDeterministicSignals(pages),
    };
  }

  const pages = paginateLogicalText(utf8, 3_600, maxPages);
  const fullText = pages.map((p) => `--- Page ${p.page} ---\n${p.text}`).join("\n\n");
  return {
    docFormat: "text",
    docRole,
    filename,
    mimeType: mimeType || "text/plain",
    docSha256,
    totalPages: pages.length,
    extractedPages: pages,
    fullText,
    ocrNeeded: false,
    outboundLinks: [],
    signals: preExtractDeterministicSignals(pages),
  };
}

const NUMBERED_HEADING_RE =
  /^(?:(?:section|part|chapter|article|clause|annex(?:ure)?|appendix|schedule|bab|pasal)\s+[a-z0-9IVXLC.\-]+(?:\s*[:.\-—–]\s*.+)?|\d+(?:\.\d+){0,3}\.?\s+[A-Z][^\n]{2,110})$/i;

const KEYWORD_HEADING_RE =
  /^(?:scope\s+of\s+work|statement\s+of\s+work|technical\s+(?:specifications?|requirements?|scope|evaluation|architecture)|functional\s+requirements?|service\s+level\s+agreement(?:\s*\(sla\))?|sla\s+(?:&|and)\s+penalties|deliverables?(?:\s+and\s+milestones?)?|eligibility\s+(?:criteria|requirements?)|pre[\s-]*qualification(?:\s+criteria)?|minimum\s+qualification|bill\s+of\s+(?:materials?|quantities)|boq|schedule\s+of\s+requirements?|pre[\s-]*bid\s+(?:clarifications?|minutes|queries)|corrigendum|instructions?\s+to\s+bidders?|general\s+conditions?\s+of\s+contract|special\s+conditions?\s+of\s+contract|indemnity|dispute\s+resolution|annexure|ruang\s+lingkup(?:\s+pekerjaan)?|spesifikasi\s+teknis|ketentuan\s+umum)\b/i;

const BOILERPLATE_HEADING_RE =
  /\b(?:general\s+conditions?\s+of\s+contract|standard\s+terms\s+and\s+conditions|indemnification|indemnity|force\s+majeure|arbitration|dispute\s+resolution|integrity\s+pact|right\s+to\s+audit|inspection\s+and\s+audit|confidentiality|conflict\s+of\s+interest|subcontracting|termination\s+for\s+default|limitation\s+of\s+liability|non[\s-]*disclosure\s+agreement\s+form|bid\s+form\s+template|bank\s+guarantee\s+format|power\s+of\s+attorney|undertaking\s+format|instructions?\s+for\s+online\s+bid\s+submission|table\s+of\s+contents)\b/i;

const ELIGIBILITY_HEADING_RE =
  /\b(?:eligib|pre[\s-]*qualification|qualification\s+criteria|past\s+performance|turnover|net\s*worth|cert-?in|iso\s*27001|fedramp|cmmc|oem\s+authoriz|maf\b|make\s+in\s+india|tkdn|nib|sikap|local\s+content|bidder\s+criteria|security\s+clearance)\b/i;

const COMMERCIAL_HEADING_RE =
  /\b(?:emd|earnest\s+money|bid\s+bond|payment\s+terms|schedule\s+of\s+dates|important\s+dates|key\s+dates|tender\s+fee|liquidated\s+damages|warranty\s+period|validity\s+of\s+bid)\b/i;

const TECHNICAL_SIGNAL_RE =
  /\b(?:backup|immutable|immutability|air[\s-]?gap|clean\s*room|ransomware|cyber|resilien|resoc|disaster\s+recovery|\bdr\b|\bbcdr\b|rpo|rto|restore|recovery|observability|monitoring|telemetry|dependency\s+map|topology|cmdb|\bsoc\b|\bsiem\b|\bmdr\b|\bedr\b|\bxdr\b|firewall|ngfw|ips|ids|zero\s*trust|veeam|rubrik|cohesity|commvault|zerto|varonis|vulnerability|patch|endpoint|server|storage|vmware|hyper-v|nutanix|cloud|aws|azure|m365|kubernetes|network|switch|router|software|subscription|licens|integration|maintenance|support|sla|uptime|deliverable|architecture|assessment|authorization)\b/gi;

function isStructuralHeading(line: string): boolean {
  const clean = line.trim();
  if (clean.length < 4 || clean.length > 130) return false;
  if (/^\d+$/.test(clean) || /^page\s+\d+/i.test(clean)) return false;
  if (/^(?:https?:\/\/|www\.)/i.test(clean)) return false;
  if (NUMBERED_HEADING_RE.test(clean)) {
    // Reject full prose sentences mistakenly starting with "1. The bank..."
    if (clean.length > 95 && /[.!?]$/.test(clean)) return false;
    return true;
  }
  if (KEYWORD_HEADING_RE.test(clean)) return true;
  // All-caps short section header line (at least 2 alpha words)
  if (
    clean.length >= 8 &&
    clean.length <= 75 &&
    !/[.;,]$/.test(clean) &&
    clean === clean.toUpperCase() &&
    /[A-Z]{3,}/.test(clean) &&
    clean.split(/\s+/).length >= 2 &&
    clean.split(/\s+/).length <= 10
  ) {
    return true;
  }
  return false;
}

function classifySectionType(heading: string, body: string): ProposalSectionType {
  const combinedHead = `${heading} ${body.slice(0, 350)}`;
  if (ELIGIBILITY_HEADING_RE.test(combinedHead) && !TECHNICAL_SIGNAL_RE.test(heading)) {
    return "eligibility_compliance";
  }
  if (BOILERPLATE_HEADING_RE.test(heading)) {
    return "boilerplate_legal";
  }
  if (COMMERCIAL_HEADING_RE.test(heading) && !TECHNICAL_SIGNAL_RE.test(body.slice(0, 600))) {
    return "commercial_schedule";
  }
  if (
    /\b(?:scope|technical|sow|pws|deliverable|specification|architecture|boq|bom|requirement|sla|pre[\s-]*bid|corrigendum|sheet:|observability|backup|security|firewall|recovery|software)\b/i.test(
      heading,
    ) ||
    (body.match(TECHNICAL_SIGNAL_RE)?.length ?? 0) >= 2
  ) {
    return "technical_scope";
  }
  if (ELIGIBILITY_HEADING_RE.test(body.slice(0, 800))) {
    return "eligibility_compliance";
  }
  if (COMMERCIAL_HEADING_RE.test(body.slice(0, 600))) {
    return "commercial_schedule";
  }
  return "technical_scope";
}

function scoreSectionSignal(sectionType: ProposalSectionType, heading: string, text: string): number {
  let score = 0;
  if (sectionType === "technical_scope") score += 25;
  else if (sectionType === "eligibility_compliance") score += 20;
  else if (sectionType === "commercial_schedule") score += 8;
  else score -= 30;

  if (
    /\b(?:scope|statement\s+of\s+work|technical\s+spec|deliverable|sla|boq|bom|pre[\s-]*bid|corrigendum)\b/i.test(
      heading,
    )
  ) {
    score += 30;
  }

  const matches = text.match(TECHNICAL_SIGNAL_RE) ?? [];
  const uniqueHits = new Set(matches.map((m) => m.toLowerCase()));
  score += Math.min(45, uniqueHits.size * 5 + matches.length * 1.5);

  if (/\b(?:backup|immutable|ransomware|resilien|resoc|rpo|rto|disaster\s+recovery|observability|dependency|soc|siem|mdr|veeam|rubrik|commvault)\b/i.test(text)) {
    score += 20;
  }
  return Math.round(score);
}

/**
 * Strips repeated headers/footers across pages and deterministically segments a proposal document
 * into ordered, page-tracked sections (`technical_scope`, `eligibility_compliance`, `commercial_schedule`, `boilerplate_legal`).
 */
export function splitProposalIntoSections(
  pages: ExtractedPdfPage[],
  opts: { docName?: string; sourceUrl?: string; maxSectionChars?: number } = {},
): ProposalSection[] {
  const docName = opts.docName?.trim() || "Solicitation Document";
  const sourceUrl = opts.sourceUrl?.trim() || "";
  const maxSectionChars = opts.maxSectionChars ?? 4_400;
  const nonEmptyPages = pages.filter((p) => p.text && p.text.trim().length > 0);
  if (nonEmptyPages.length === 0) return [];

  // Identify repeating page headers / footers when doc has >= 4 pages
  const lineFreq = new Map<string, number>();
  if (nonEmptyPages.length >= 4) {
    for (const p of nonEmptyPages) {
      const lines = p.text
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean);
      const edgeLines = [...lines.slice(0, 2), ...lines.slice(-2)];
      const seenOnPage = new Set<string>();
      for (const l of edgeLines) {
        const norm = l.toLowerCase().replace(/\d+/g, "#").trim();
        if (norm.length >= 6 && norm.length <= 120 && !seenOnPage.has(norm)) {
          seenOnPage.add(norm);
          lineFreq.set(norm, (lineFreq.get(norm) ?? 0) + 1);
        }
      }
    }
  }
  const minRepeatThreshold = Math.max(3, Math.ceil(nonEmptyPages.length * 0.45));

  const rawSections: Array<{
    section_ref: string;
    page_start: number;
    page_end: number;
    lines: string[];
  }> = [];

  let current = {
    section_ref: `Document Overview (p. ${nonEmptyPages[0].page})`,
    page_start: nonEmptyPages[0].page,
    page_end: nonEmptyPages[0].page,
    lines: [] as string[],
  };

  for (const pageObj of nonEmptyPages) {
    const rawLines = pageObj.text.split("\n");
    for (const rawLine of rawLines) {
      const line = rawLine.trim();
      if (!line) {
        if (current.lines.length > 0 && current.lines[current.lines.length - 1] !== "") {
          current.lines.push("");
        }
        continue;
      }
      if (/^(?:page\s+\d+(?:\s+of\s+\d+)?|\d+\s*\/\s*\d+)$/i.test(line)) continue;
      if (nonEmptyPages.length >= 4) {
        const norm = line.toLowerCase().replace(/\d+/g, "#").trim();
        if ((lineFreq.get(norm) ?? 0) >= minRepeatThreshold) continue;
      }

      if (isStructuralHeading(line) && current.lines.join("\n").trim().length >= 120) {
        rawSections.push(current);
        current = {
          section_ref: line.slice(0, 120),
          page_start: pageObj.page,
          page_end: pageObj.page,
          lines: [line],
        };
      } else {
        if (isStructuralHeading(line) && current.lines.filter(Boolean).length === 0) {
          current.section_ref = line.slice(0, 120);
        }
        current.page_end = pageObj.page;
        current.lines.push(line);
      }
    }
  }
  if (current.lines.join("\n").trim().length > 0) {
    rawSections.push(current);
  }

  const out: ProposalSection[] = [];
  for (const sec of rawSections) {
    const fullSecText = sec.lines
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    if (fullSecText.length < 25) continue;

    const sectionType = classifySectionType(sec.section_ref, fullSecText);
    if (fullSecText.length <= maxSectionChars) {
      out.push({
        section_id: `SEC-${out.length + 1}`,
        section_ref: sec.section_ref,
        section_type: sectionType,
        page_start: sec.page_start,
        page_end: sec.page_end,
        text: fullSecText,
        char_count: fullSecText.length,
        signal_score: scoreSectionSignal(sectionType, sec.section_ref, fullSecText),
        doc_name: docName,
        source_url: sourceUrl,
      });
    } else {
      // Split large section cleanly at line/paragraph boundaries
      const subChunks = paginateLogicalText(fullSecText, maxSectionChars, 25);
      const totalParts = subChunks.length;
      const pageSpan = Math.max(0, sec.page_end - sec.page_start);
      subChunks.forEach((chunk, idx) => {
        const pStart = sec.page_start + Math.floor((idx / totalParts) * pageSpan);
        const pEnd =
          idx === totalParts - 1
            ? sec.page_end
            : Math.min(sec.page_end, sec.page_start + Math.floor(((idx + 1) / totalParts) * pageSpan));
        const ref = totalParts > 1 ? `${sec.section_ref} (Part ${idx + 1}/${totalParts})` : sec.section_ref;
        out.push({
          section_id: `SEC-${out.length + 1}`,
          section_ref: ref,
          section_type: sectionType,
          page_start: pStart,
          page_end: Math.max(pStart, pEnd),
          text: chunk.text,
          char_count: chunk.text.length,
          signal_score: scoreSectionSignal(sectionType, ref, chunk.text),
          doc_name: docName,
          source_url: sourceUrl,
        });
      });
    }
  }

  return out;
}

/**
 * Selects the highest-value sections (skipping pure legal boilerplate) and packs them
 * into Groq-friendly structured batches preserving exact document, section, and page headers.
 */
export function buildProposalAnalysisBatches(
  sections: ProposalSection[],
  opts: { maxBatchChars?: number; maxBatches?: number } = {},
): ProposalAnalysisBatch[] {
  const maxBatchChars = opts.maxBatchChars ?? 5_200;
  const maxBatches = opts.maxBatches ?? 8;
  if (sections.length === 0) return [];

  // Filter out pure boilerplate unless no technical/eligibility sections exist
  const substantive = sections.filter((s) => s.section_type !== "boilerplate_legal");
  const pool = substantive.length > 0 ? substantive : sections;

  // Always keep section 0 (executive overview) + top signal-scored sections up to ~40K chars total
  const maxTotalChars = maxBatchChars * maxBatches;
  const ranked = [...pool].sort((a, b) => {
    if (a.section_id === pool[0]?.section_id) return -1;
    if (b.section_id === pool[0]?.section_id) return 1;
    if (b.signal_score !== a.signal_score) return b.signal_score - a.signal_score;
    return a.page_start - b.page_start;
  });

  const chosenIds = new Set<string>();
  let runningChars = 0;
  for (const s of ranked) {
    const weightedChars = s.char_count + 120;
    if (runningChars + weightedChars > maxTotalChars && chosenIds.size >= 1) continue;
    chosenIds.add(s.section_id);
    runningChars += weightedChars;
  }

  // Restore document reading order for LLM comprehension
  const ordered = pool.filter((s) => chosenIds.has(s.section_id));
  const batches: ProposalAnalysisBatch[] = [];
  let currentSecs: ProposalSection[] = [];
  let currentChars = 0;

  const flushBatch = () => {
    if (currentSecs.length === 0) return;
    const promptText = currentSecs
      .map(
        (s) =>
          `=== [${s.section_id}] Document: ${s.doc_name} | Section: ${s.section_ref} | Type: ${s.section_type} | Pages: ${s.page_start}-${s.page_end} ===\n${s.text}`,
      )
      .join("\n\n");
    batches.push({
      batch_id: `BATCH-${batches.length + 1}`,
      char_count: promptText.length,
      sections: currentSecs,
      prompt_text: promptText,
    });
    currentSecs = [];
    currentChars = 0;
  };

  for (const sec of ordered) {
    const weightedSecChars = sec.char_count + 120;
    if (
      currentSecs.length > 0 &&
      currentChars + weightedSecChars > maxBatchChars &&
      batches.length + 1 < maxBatches
    ) {
      flushBatch();
    }
    currentSecs.push(sec);
    currentChars += weightedSecChars;
  }
  if (batches.length < maxBatches) {
    flushBatch();
  }

  return batches;
}

function normalizeForQuoteMatch(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/[^\p{L}\p{N}%$₹.-]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Verifies whether an LLM-cited verbatim quote actually appears in the parsed proposal pages,
 * correcting the page number if found on a nearby or alternate page.
 */
export function verifyQuoteInPages(
  rawQuote: string,
  pages: ExtractedPdfPage[],
  preferredPage?: number | null,
): { verified: boolean; matchedPage: number | null; cleanQuote: string } {
  const cleanQuote = rawQuote.replace(/\s+/g, " ").trim().slice(0, 360);
  const normQuote = normalizeForQuoteMatch(cleanQuote);
  if (!normQuote || normQuote.length < 12 || pages.length === 0) {
    return { verified: false, matchedPage: preferredPage ?? null, cleanQuote };
  }

  const orderedPages = [...pages].sort((a, b) => {
    const da = preferredPage ? Math.abs(a.page - preferredPage) : a.page;
    const db = preferredPage ? Math.abs(b.page - preferredPage) : b.page;
    return da - db;
  });

  // Pass 1: full normalized substring or 7-word rolling anchor
  const words = normQuote.split(" ").filter((w) => w.length >= 2);
  for (const p of orderedPages) {
    const normPage = normalizeForQuoteMatch(p.text);
    if (!normPage) continue;
    if (normPage.includes(normQuote)) {
      return { verified: true, matchedPage: p.page, cleanQuote };
    }
    if (words.length >= 6) {
      const windowSize = Math.min(7, words.length);
      for (let i = 0; i <= words.length - windowSize; i += 2) {
        const probe = words.slice(i, i + windowSize).join(" ");
        if (normPage.includes(probe)) {
          return { verified: true, matchedPage: p.page, cleanQuote };
        }
      }
    }
  }

  // Pass 2: high token overlap (>= 75% of >=4-char quote words on a page)
  const sigWords = words.filter((w) => w.length >= 4);
  if (sigWords.length >= 4) {
    for (const p of orderedPages) {
      const normPage = normalizeForQuoteMatch(p.text);
      if (!normPage) continue;
      let hits = 0;
      for (const w of sigWords) {
        if (normPage.includes(w)) hits += 1;
      }
      if (hits / sigWords.length >= 0.75) {
        return { verified: true, matchedPage: p.page, cleanQuote };
      }
    }
  }

  return { verified: false, matchedPage: preferredPage ?? null, cleanQuote };
}
