import {
  extractLinks,
  extractText,
  getDocumentProxy,
  inspectPages,
  type PageInspection,
} from "unpdf";
import { isValidPdfMagicBytes } from "./rfp-ssrf.js";

export type ExtractedPdfPage = {
  page: number;
  text: string;
};

export type ExtractedRfpPdfResult = {
  totalPages: number;
  extractedPages: ExtractedPdfPage[];
  fullText: string;
  ocrNeeded: boolean;
  outboundLinks: string[];
};

export type DeterministicPdfSignals = {
  emails: Array<{ value: string; page: number; quote: string }>;
  noticeIds: Array<{ value: string; page: number }>;
  currencies: Array<{ value: string; page: number; quote: string }>;
  dates: Array<{ value: string; page: number; quote: string }>;
  techKeywords: Array<{ tag: string; page: number }>;
};

export type PdfTextWindow = {
  label: string;
  pages: number[];
  startPage: number;
  endPage: number;
  score: number;
  matchedKeywords: string[];
  text: string;
};

const WINDOW_SCORING_KEYWORDS = [
  "backup",
  "ransomware",
  "veeam",
  "restore",
  "sla",
  "deadline",
  "submission",
  "email",
  "contact",
  "eligibility",
  "insurance",
  "license",
  "tkdn",
  "kbli",
  "budget",
  "emd",
  "scope",
  "dr",
] as const;

const TECH_KEYWORD_PATTERNS: Array<{ tag: string; regex: RegExp }> = [
  { tag: "backup", regex: /\bbackups?\b/i },
  { tag: "ransomware", regex: /\bransomware\b/i },
  { tag: "veeam", regex: /\bveeam\b/i },
  { tag: "immutable", regex: /\bimmutab(?:le|ility)\b/i },
  { tag: "air-gap", regex: /\bair[\s-]?gap(?:ped)?\b/i },
  { tag: "disaster-recovery", regex: /\b(?:disaster\s+recovery|dr\s+plan|dr\s+site|bcdr)\b/i },
  { tag: "restore", regex: /\brestor(?:e|ation|ing)\b/i },
  { tag: "rpo-rto", regex: /\b(?:rpo|rto)\b/i },
  { tag: "sla", regex: /\bsla\b/i },
  { tag: "cyber-recovery", regex: /\bcyber\s+recovery\b/i },
  { tag: "cleanroom", regex: /\bclean\s*room\b/i },
  { tag: "resoc", regex: /\bresoc\b/i },
  { tag: "soc-mdr", regex: /\b(?:soc|siem|mdr|edr)\b/i },
  { tag: "snapshot", regex: /\bsnapshots?\b/i },
  { tag: "commvault", regex: /\bcommvault\b/i },
  { tag: "rubrik", regex: /\brubrik\b/i },
  { tag: "cohesity", regex: /\bcohesity\b/i },
  { tag: "acronis", regex: /\bacronis\b/i },
  { tag: "zerto", regex: /\bzerto\b/i },
  { tag: "tkdn", regex: /\btkdn\b/i },
  { tag: "kbli", regex: /\bkbli\b/i },
  { tag: "emd", regex: /\bemd\b|earnest\s+money\s+deposit/i },
  { tag: "compliance", regex: /\b(?:iso\s*27001|soc\s*2|hipaa|fedramp|cmmc|nist)\b/i },
];

function extractQuote(text: string, index: number, matchLen: number, maxLen = 140): string {
  const start = Math.max(0, index - 45);
  const end = Math.min(text.length, index + matchLen + 65);
  let snippet = text.slice(start, end).replace(/\s+/g, " ").trim();
  if (snippet.length > maxLen) {
    snippet = `${snippet.slice(0, maxLen - 1).trim()}…`;
  }
  return snippet;
}

/**
 * Extracts text page-by-page (capped at `maxPages`), detects scanned/OCR-needed PDFs,
 * and collects outbound annotation links using pure-Node `unpdf`.
 */
export async function extractRfpPdfPages(
  buffer: Buffer | Uint8Array,
  maxPages = 150,
): Promise<ExtractedRfpPdfResult> {
  if (!isValidPdfMagicBytes(buffer)) {
    throw new Error("Invalid PDF binary: missing %PDF- magic header.");
  }

  const effectiveMaxPages = Math.max(1, Math.floor(maxPages));
  const dataCopy = new Uint8Array(buffer.byteLength);
  dataCopy.set(buffer);

  const proxy = await getDocumentProxy(dataCopy);
  try {
    const totalPages = proxy.numPages;
    let rawPageTexts: string[] = [];

    if (totalPages <= effectiveMaxPages) {
      const textResult = await extractText(proxy, { mergePages: false });
      rawPageTexts = Array.isArray(textResult.text) ? textResult.text : [String(textResult.text ?? "")];
    } else {
      for (let pageNumber = 1; pageNumber <= effectiveMaxPages; pageNumber++) {
        const page = await proxy.getPage(pageNumber);
        const content = await page.getTextContent();
        const pageStr = content.items
          .flatMap((item) =>
            "str" in item && typeof item.str === "string"
              ? [item.str + ("hasEOL" in item && item.hasEOL ? "\n" : "")]
              : [],
          )
          .join("");
        rawPageTexts.push(pageStr);
        page.cleanup();
      }
    }

    const extractedPages: ExtractedPdfPage[] = rawPageTexts
      .slice(0, effectiveMaxPages)
      .map((text, idx) => ({
        page: idx + 1,
        text: String(text ?? "").replace(/\r\n/g, "\n").trim(),
      }));

    let inspectedPages: PageInspection[] = [];
    try {
      const inspected = await inspectPages(proxy);
      inspectedPages = inspected.pages ?? [];
    } catch {
      inspectedPages = [];
    }

    let outboundLinks: string[] = [];
    try {
      const linksResult = await extractLinks(proxy);
      const seenLinks = new Set<string>();
      for (const pageLinks of linksResult.links ?? []) {
        for (const link of pageLinks ?? []) {
          const clean = String(link ?? "").trim();
          if (clean && !seenLinks.has(clean)) {
            seenLinks.add(clean);
            outboundLinks.push(clean);
            if (outboundLinks.length >= 500) break;
          }
        }
        if (outboundLinks.length >= 500) break;
      }
    } catch {
      outboundLinks = [];
    }

    const samplePages = extractedPages.slice(0, 10);
    const avgNonWsChars =
      samplePages.length > 0
        ? samplePages.reduce((sum, p) => sum + p.text.replace(/\s+/g, "").length, 0) / samplePages.length
        : 0;

    let highImageLowVisibleText = false;
    const inspectedSample = inspectedPages.slice(0, 10);
    if (inspectedSample.length > 0) {
      const avgImageCoverage =
        inspectedSample.reduce((sum, p) => sum + (p.imageCoverage ?? 0), 0) / inspectedSample.length;
      const avgVisibleText =
        inspectedSample.reduce(
          (sum, p) => sum + Math.max(0, (p.textLength ?? 0) - (p.invisibleTextLength ?? 0)),
          0,
        ) / inspectedSample.length;
      highImageLowVisibleText = avgImageCoverage >= 0.65 && avgVisibleText < 40;
    }

    const ocrNeeded = avgNonWsChars < 40 || highImageLowVisibleText;

    const fullText = extractedPages
      .map((p) => (p.text ? `--- Page ${p.page} ---\n${p.text}` : `--- Page ${p.page} ---`))
      .join("\n\n");

    return {
      totalPages,
      extractedPages,
      fullText,
      ocrNeeded,
      outboundLinks,
    };
  } finally {
    await proxy.loadingTask.destroy().catch(() => {});
  }
}

/**
 * Deterministically extracts contact emails, procurement notice IDs, currencies,
 * deadline/date strings, and MeshDefend-relevant technology keywords with page citations.
 */
export function preExtractDeterministicSignals(
  pages: Array<{ page: number; text: string }>,
): DeterministicPdfSignals {
  const emails: DeterministicPdfSignals["emails"] = [];
  const noticeIds: DeterministicPdfSignals["noticeIds"] = [];
  const currencies: DeterministicPdfSignals["currencies"] = [];
  const dates: DeterministicPdfSignals["dates"] = [];
  const techKeywords: DeterministicPdfSignals["techKeywords"] = [];

  const seenEmails = new Set<string>();
  const seenNotices = new Set<string>();
  const seenCurrencies = new Set<string>();
  const seenDates = new Set<string>();
  const seenTech = new Set<string>();

  const emailRe = /\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\b/g;
  const noticePatterns = [
    /\bGEM\/\d{4}\/[A-Z]\/\d+\b/gi,
    /\b20\d{2}_[A-Z0-9_]{2,}_\d+_\d+\b/g,
    /\b(?:RUP|Kode[ \t]+(?:Tender|RUP|Paket))[ \t]*[:#-]?[ \t]*(\d{5,15})\b/gi,
    /\b(?:RFP|RFQ|RFI|IFB|NIT)-[A-Z0-9][A-Z0-9/._-]{2,36}\b/gi,
    /\b(?:Solicitation|Notice[ \t]*ID|Tender[ \t]*(?:ID|No\.?|Ref(?:\.[ \t]*No\.?)?)|NIT[ \t]*(?:No\.?)?|Bid[ \t]*(?:No\.?|Number)|RFP|RFQ|RFI|IFB)(?:[ \t]*(?:No\.?|Number|#))?[ \t]*[:#-]?[ \t]*([A-Z0-9][A-Z0-9/._-]{3,36})\b/gi,
    /\b(?:FA\d{4}|W\d{3}|47Q|140[A-Z0-9]|GS-\d{2}[A-Z]-)[A-Z0-9-]{3,28}\b/g,
  ];
  const currencyRe =
    /(?:(?:\$|USD\s*)\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?(?:\s*(?:M|K|B|million|billion|thousand))?|\b\d+(?:\.\d+)?\s*(?:USD|US\s*Dollars?)\b|(?:₹|INR\s*|Rs\.?\s*)\d[\d,]*(?:\.\d{1,2})?(?:\s*(?:Crores?|Cr\.?|Lakhs?|L|K|M))?|(?:Rp\.?\s*|IDR\s*)\d[\d.,]*(?:\s*(?:Juta|Miliar|Triliun|jt))?)/gi;
  const dateRe =
    /(?:\b20\d{2}-\d{2}-\d{2}(?:[T\s]\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:?\d{2})?)?\b|\b\d{1,2}[/-]\d{1,2}[/-]20\d{2}(?:\s+\d{1,2}[:.]\d{2}(?:\s*(?:AM|PM|WIB|WITA|WIT|IST|EST|EDT|PST|PDT|CST|CDT|UTC))?)?|\b(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?|Januari|Februari|Maret|Mei|Juni|Juli|Agustus|Oktober|Desember)\s+\d{1,2},?\s+20\d{2}(?:\s+\d{1,2}[:.]\d{2}(?:\s*(?:AM|PM|WIB|WITA|WIT|IST|EST|EDT|PST|PDT|UTC))?)?|\b\d{1,2}\s+(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?|Januari|Februari|Maret|Mei|Juni|Juli|Agustus|Oktober|Desember)\s+20\d{2}(?:\s+\d{1,2}[:.]\d{2}(?:\s*(?:AM|PM|WIB|WITA|WIT|IST|EST|EDT|PST|PDT|UTC))?)?)/gi;

  for (const { page, text } of pages) {
    if (!text) continue;

    for (const match of text.matchAll(emailRe)) {
      const value = match[0].trim();
      const key = value.toLowerCase();
      if (!seenEmails.has(key)) {
        seenEmails.add(key);
        emails.push({
          value,
          page,
          quote: extractQuote(text, match.index ?? 0, value.length),
        });
      }
    }

    for (const re of noticePatterns) {
      for (const match of text.matchAll(re)) {
        const rawCandidate = (match[1] ?? match[0]).trim().replace(/[.,;)]+$/, "");
        if (rawCandidate.length < 4 || !/\d/.test(rawCandidate)) continue;
        const normKey = rawCandidate.toUpperCase();
        if (!seenNotices.has(normKey)) {
          seenNotices.add(normKey);
          noticeIds.push({ value: rawCandidate, page });
        }
      }
    }

    for (const match of text.matchAll(currencyRe)) {
      const value = match[0].replace(/\s+/g, " ").trim();
      if (!/\d/.test(value)) continue;
      const key = `${page}:${value.toLowerCase()}`;
      if (!seenCurrencies.has(key)) {
        seenCurrencies.add(key);
        currencies.push({
          value,
          page,
          quote: extractQuote(text, match.index ?? 0, match[0].length),
        });
      }
    }

    for (const match of text.matchAll(dateRe)) {
      const value = match[0].replace(/\s+/g, " ").trim();
      const key = `${page}:${value.toLowerCase()}`;
      if (!seenDates.has(key)) {
        seenDates.add(key);
        dates.push({
          value,
          page,
          quote: extractQuote(text, match.index ?? 0, match[0].length),
        });
      }
    }

    for (const { tag, regex } of TECH_KEYWORD_PATTERNS) {
      if (regex.test(text)) {
        const key = `${page}:${tag}`;
        if (!seenTech.has(key)) {
          seenTech.add(key);
          techKeywords.push({ tag, page });
        }
      }
    }
  }

  return {
    emails,
    noticeIds,
    currencies,
    dates,
    techKeywords,
  };
}

function scorePageKeywords(text: string): { score: number; matchedKeywords: string[] } {
  if (!text.trim()) return { score: 0, matchedKeywords: [] };

  const matchedKeywords: string[] = [];
  let totalHits = 0;

  for (const kw of WINDOW_SCORING_KEYWORDS) {
    const re = new RegExp(`\\b${kw}\\b`, "gi");
    const matches = text.match(re);
    if (matches && matches.length > 0) {
      matchedKeywords.push(kw);
      totalHits += Math.min(matches.length, 6);
    }
  }

  const hasEmail = /\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\b/.test(text);
  const densityBonus =
    text.length > 0 ? Math.min(15, (totalHits / Math.max(1, text.length / 500)) * 4) : 0;
  const score = matchedKeywords.length * 12 + totalHits * 2 + (hasEmail ? 6 : 0) + densityBonus;

  return { score, matchedKeywords };
}

function formatPageBlock(page: number, text: string): string {
  return `[Page ${page}]\n${text.trim()}`;
}

function clampToMaxChars(input: string, maxChars: number): string {
  if (input.length <= maxChars) return input;
  if (maxChars <= 1) return input.slice(0, maxChars);
  return `${input.slice(0, maxChars - 1).trimEnd()}…`;
}

/**
 * Selects up to `maxWindows` context windows (always starting with the Page 1-2 header window),
 * packing the highest keyword-density remaining pages while capping every window strictly at
 * `maxCharsPerWindow` characters so Groq stays safely within TPM limits.
 */
export function selectRelevantPdfWindows(
  pages: Array<{ page: number; text: string }>,
  maxCharsPerWindow = 8_000,
  maxWindows = 3,
): PdfTextWindow[] {
  if (!pages || pages.length === 0 || maxWindows <= 0 || maxCharsPerWindow <= 0) {
    return [];
  }

  const ordered = [...pages].sort((a, b) => a.page - b.page);
  const windows: PdfTextWindow[] = [];
  const usedPages = new Set<number>();

  // Window 1: Always include Page 1-2 header window
  const headerPages = ordered.filter((p) => p.page <= 2);
  const initialPages = headerPages.length > 0 ? headerPages : [ordered[0]];
  let headerText = "";
  const headerPageNums: number[] = [];
  const headerKeywords = new Set<string>();
  let headerScore = 0;

  for (const p of initialPages) {
    const block = formatPageBlock(p.page, p.text);
    const candidate = headerText ? `${headerText}\n\n${block}` : block;
    if (candidate.length <= maxCharsPerWindow) {
      headerText = candidate;
      headerPageNums.push(p.page);
      usedPages.add(p.page);
      const scored = scorePageKeywords(p.text);
      headerScore += scored.score;
      for (const kw of scored.matchedKeywords) headerKeywords.add(kw);
    } else if (!headerText) {
      headerText = clampToMaxChars(block, maxCharsPerWindow);
      headerPageNums.push(p.page);
      usedPages.add(p.page);
      const scored = scorePageKeywords(p.text);
      headerScore += scored.score;
      for (const kw of scored.matchedKeywords) headerKeywords.add(kw);
      break;
    } else {
      const remainingBudget = maxCharsPerWindow - headerText.length - 2;
      if (remainingBudget > 120) {
        headerText = `${headerText}\n\n${clampToMaxChars(block, remainingBudget)}`;
        headerPageNums.push(p.page);
        usedPages.add(p.page);
        const scored = scorePageKeywords(p.text);
        headerScore += scored.score;
        for (const kw of scored.matchedKeywords) headerKeywords.add(kw);
      }
      break;
    }
  }

  windows.push({
    label: "header",
    pages: headerPageNums,
    startPage: headerPageNums[0],
    endPage: headerPageNums[headerPageNums.length - 1],
    score: Math.round(headerScore * 100) / 100,
    matchedKeywords: [...headerKeywords],
    text: headerText,
  });

  if (maxWindows === 1) return windows;

  const scoredRemaining = ordered
    .filter((p) => !usedPages.has(p.page))
    .map((p) => {
      const { score, matchedKeywords } = scorePageKeywords(p.text);
      return { page: p.page, text: p.text, score, matchedKeywords };
    })
    .sort((a, b) => b.score - a.score || a.page - b.page);

  for (let slot = 1; slot < maxWindows; slot++) {
    const available = scoredRemaining.filter((item) => !usedPages.has(item.page));
    if (available.length === 0) break;

    const anchor = available[0];
    if (anchor.score === 0 && windows.length >= 1) {
      // If no scored keyword hits remain, include one fallback excerpt window only if needed
      const fallbackText = clampToMaxChars(formatPageBlock(anchor.page, anchor.text), maxCharsPerWindow);
      usedPages.add(anchor.page);
      windows.push({
        label: `excerpt_${slot}`,
        pages: [anchor.page],
        startPage: anchor.page,
        endPage: anchor.page,
        score: 0,
        matchedKeywords: [],
        text: fallbackText,
      });
      continue;
    }

    const picked: typeof available = [];
    let currentLen = 0;

    for (const candidate of available) {
      if (candidate.score === 0 && picked.length > 0) continue;
      const block = formatPageBlock(candidate.page, candidate.text);
      const separatorLen = picked.length > 0 ? 2 : 0;

      if (picked.length === 0 && block.length > maxCharsPerWindow) {
        picked.push({
          ...candidate,
          text: clampToMaxChars(block, maxCharsPerWindow).replace(new RegExp(`^\\[Page ${candidate.page}\\]\\n`), ""),
        });
        usedPages.add(candidate.page);
        currentLen = maxCharsPerWindow;
        break;
      }

      if (currentLen + separatorLen + block.length <= maxCharsPerWindow) {
        picked.push(candidate);
        usedPages.add(candidate.page);
        currentLen += separatorLen + block.length;
      }
    }

    if (picked.length === 0) break;

    // Sort picked pages in ascending reading order inside the window
    picked.sort((a, b) => a.page - b.page);
    const windowText = clampToMaxChars(
      picked.map((p) => formatPageBlock(p.page, p.text)).join("\n\n"),
      maxCharsPerWindow,
    );
    const kwSet = new Set<string>();
    let totalScore = 0;
    for (const p of picked) {
      totalScore += p.score;
      for (const kw of p.matchedKeywords) kwSet.add(kw);
    }

    windows.push({
      label: `relevant_${slot}`,
      pages: picked.map((p) => p.page),
      startPage: picked[0].page,
      endPage: picked[picked.length - 1].page,
      score: Math.round(totalScore * 100) / 100,
      matchedKeywords: [...kwSet],
      text: windowText,
    });
  }

  return windows;
}
