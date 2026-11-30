import { createHash } from "node:crypto";
import { inflateRawSync, inflateSync } from "node:zlib";
import type { Pool } from "pg";
import { ApiError } from "../../http/json.js";

export type IncomingAttachment = {
  name: string;
  mimeType?: string;
  contentBase64?: string;
  textContent?: string;
};

export type ExtractedDocument = {
  fileName: string;
  format: string;
  text: string;
  charCount: number;
};

const maxAttachmentBytes = 6 * 1024 * 1024; // 6 MB decoded per file

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'");
}

function sanitizeFileName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? "document.txt";
  return base.replace(/[^\w.\- ()]+/g, "_").slice(0, 140) || "document.txt";
}

function extractZipEntry(buffer: Buffer, targetEntryPath: string): Buffer | null {
  // Locate End of Central Directory (PK\x05\x06)
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) return null;

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  let offset = buffer.readUInt32LE(eocdOffset + 16);

  for (let i = 0; i < totalEntries && offset + 46 <= buffer.length; i++) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) break;
    const compressionMethod = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const fileNameLen = buffer.readUInt16LE(offset + 28);
    const extraLen = buffer.readUInt16LE(offset + 30);
    const commentLen = buffer.readUInt16LE(offset + 32);
    const localHeaderOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString("utf8", offset + 46, offset + 46 + fileNameLen);

    if (name === targetEntryPath && localHeaderOffset + 30 <= buffer.length) {
      if (buffer.readUInt32LE(localHeaderOffset) !== 0x04034b50) return null;
      const localNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
      const localExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
      const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
      const slice = buffer.subarray(dataStart, dataStart + compressedSize);
      if (compressionMethod === 0) return slice;
      if (compressionMethod === 8) return inflateRawSync(slice);
      return null;
    }

    offset += 46 + fileNameLen + extraLen + commentLen;
  }
  return null;
}

function extractDocxText(buffer: Buffer): string {
  const xmlBuf = extractZipEntry(buffer, "word/document.xml");
  if (!xmlBuf) {
    throw new ApiError(400, "Could not read DOCX archive (missing word/document.xml).");
  }
  const xml = xmlBuf.toString("utf8");
  const withBreaks = xml
    .replace(/<w:tab\b[^>]*\/>/gi, "\t")
    .replace(/<w:br\b[^>]*\/>/gi, "\n")
    .replace(/<\/w:p>/gi, "\n\n")
    .replace(/<\/w:tr>/gi, "\n")
    .replace(/<\/w:tc>/gi, " | ")
    .replace(/<[^>]+>/g, "");
  return decodeXmlEntities(withBreaks)
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function unescapePdfLiteral(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch !== "\\") {
      out += ch;
      continue;
    }
    const next = raw[++i];
    if (next === undefined) break;
    if (next === "n") out += "\n";
    else if (next === "r") out += "\r";
    else if (next === "t") out += "\t";
    else if (next === "b") out += "\b";
    else if (next === "f") out += "\f";
    else if (next === "(" || next === ")" || next === "\\") out += next;
    else if (/[0-7]/.test(next)) {
      let oct = next;
      if (i + 1 < raw.length && /[0-7]/.test(raw[i + 1])) oct += raw[++i];
      if (i + 1 < raw.length && /[0-7]/.test(raw[i + 1])) oct += raw[++i];
      out += String.fromCharCode(parseInt(oct, 8));
    } else if (next !== "\r" && next !== "\n") {
      out += next;
    }
  }
  return out;
}

function extractPdfOperatorsText(contentStream: string): string[] {
  const chunks: string[] = [];
  const textBlocks = contentStream.match(/BT[\s\S]*?ET/g) ?? [contentStream];
  for (const block of textBlocks) {
    // Capture Tj and TJ array strings
    const lineParts: string[] = [];
    const opRegex = /(\((?:\\.|[^\\()])*\))\s*Tj|\[((?:\\.|[^\]])*?)\]\s*TJ/g;
    let match: RegExpExecArray | null;
    while ((match = opRegex.exec(block)) !== null) {
      if (match[1]) {
        const inner = match[1].slice(1, -1);
        lineParts.push(unescapePdfLiteral(inner));
      } else if (match[2]) {
        const arrayStrRegex = /\(((?:\\.|[^\\()])*)\)/g;
        let partMatch: RegExpExecArray | null;
        while ((partMatch = arrayStrRegex.exec(match[2])) !== null) {
          lineParts.push(unescapePdfLiteral(partMatch[1]));
        }
      }
    }
    const joined = lineParts.join("").replace(/\s+/g, " ").trim();
    if (joined && /[\p{L}\p{N}]/u.test(joined)) {
      chunks.push(joined);
    }
  }
  return chunks;
}

function extractPdfText(buffer: Buffer): string {
  const rawLatin = buffer.toString("latin1");
  const allParts: string[] = [];
  const streamRegex = /stream\r?\n([\s\S]*?)endstream/g;
  let match: RegExpExecArray | null;

  while ((match = streamRegex.exec(rawLatin)) !== null) {
    const startOffset = match.index + match[0].indexOf(match[1]);
    const rawSlice = buffer.subarray(startOffset, startOffset + match[1].length);

    let decoded = "";
    try {
      decoded = inflateSync(rawSlice).toString("latin1");
    } catch {
      try {
        decoded = inflateRawSync(rawSlice).toString("latin1");
      } catch {
        decoded = rawSlice.toString("latin1");
      }
    }
    if (decoded.includes("Tj") || decoded.includes("TJ") || decoded.includes("BT")) {
      allParts.push(...extractPdfOperatorsText(decoded));
    }
  }

  const combined = allParts
    .join("\n")
    .replace(/[^\S\n]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  if (combined.length < 20) {
    throw new ApiError(
      400,
      "Could not extract selectable text from this PDF (it may be scanned images or use custom font encoding). Export/save it as .txt, .md, or .docx, or paste the text directly.",
    );
  }
  return combined;
}

function extractHtmlText(raw: string): string {
  const clean = raw
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article|blockquote)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  return decodeXmlEntities(clean)
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function extractDocumentText(input: IncomingAttachment): ExtractedDocument {
  const fileName = sanitizeFileName(input.name || "document.txt");
  const ext = fileName.includes(".") ? fileName.split(".").pop()!.toLowerCase() : "txt";

  if (typeof input.textContent === "string" && input.textContent.trim()) {
    const text = ext === "html" || ext === "htm" ? extractHtmlText(input.textContent) : input.textContent.trim();
    return { fileName, format: ext, text, charCount: text.length };
  }

  if (typeof input.contentBase64 !== "string" || !input.contentBase64.trim()) {
    throw new ApiError(400, `Attachment "${fileName}" is empty.`);
  }

  const cleanB64 = input.contentBase64.replace(/^data:[^;]+;base64,/i, "");
  const buffer = Buffer.from(cleanB64, "base64");
  if (buffer.length === 0) {
    throw new ApiError(400, `Attachment "${fileName}" could not be decoded.`);
  }
  if (buffer.length > maxAttachmentBytes) {
    throw new ApiError(413, `Attachment "${fileName}" exceeds the 6 MB per-file limit.`);
  }

  let text = "";
  if (ext === "docx" || input.mimeType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") {
    text = extractDocxText(buffer);
  } else if (ext === "pdf" || input.mimeType === "application/pdf") {
    text = extractPdfText(buffer);
  } else if (ext === "html" || ext === "htm" || input.mimeType === "text/html") {
    text = extractHtmlText(buffer.toString("utf8"));
  } else {
    // Reject obvious unsupported binaries like images/zips/executables masquerading as text
    const sample = buffer.subarray(0, Math.min(2048, buffer.length));
    const hasNull = sample.includes(0);
    if (hasNull) {
      throw new ApiError(400, `Unsupported binary format for "${fileName}". Upload .txt, .md, .csv, .json, .html, .docx, or text-based .pdf.`);
    }
    text = buffer.toString("utf8").trim();
  }

  if (!text.trim()) {
    throw new ApiError(400, `No readable text was found inside "${fileName}".`);
  }

  return { fileName, format: ext, text: text.trim(), charCount: text.trim().length };
}

export function chunkDocumentText(text: string, maxChunkChars = 1500): string[] {
  const clean = text.replace(/\r\n/g, "\n").trim();
  if (!clean) return [];
  if (clean.length <= maxChunkChars) return [clean];

  const paragraphs = clean.split(/\n{2,}/);
  const chunks: string[] = [];
  let current = "";

  for (const rawPara of paragraphs) {
    const para = rawPara.trim();
    if (!para) continue;

    if (para.length > maxChunkChars) {
      if (current) {
        chunks.push(current);
        current = "";
      }
      // Split oversized single block along line or sentence boundaries
      let remaining = para;
      while (remaining.length > maxChunkChars) {
        let cut = remaining.lastIndexOf("\n", maxChunkChars);
        if (cut < maxChunkChars * 0.4) cut = remaining.lastIndexOf(". ", maxChunkChars);
        if (cut < maxChunkChars * 0.4) cut = remaining.lastIndexOf(" ", maxChunkChars);
        if (cut < 200) cut = maxChunkChars;
        chunks.push(remaining.slice(0, cut + 1).trim());
        remaining = remaining.slice(cut + 1).trim();
      }
      if (remaining) current = remaining;
      continue;
    }

    if ((current ? current.length + 2 : 0) + para.length <= maxChunkChars) {
      current = current ? `${current}\n\n${para}` : para;
    } else {
      if (current) chunks.push(current);
      current = para;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

function slugifyDocTitle(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  const hash = createHash("sha256").update(title).digest("hex").slice(0, 8);
  return `company-doc/${slug || "meshdefend-doc"}-${hash}`;
}

export async function ingestCompanyDocumentToKb(
  pool: Pool | undefined,
  ownerOid: string,
  input: {
    title: string;
    rawText: string;
    claimType?: "positioning" | "approved_claim" | "bio" | "transcript";
    fileName?: string;
    sourceLabel?: string;
  },
): Promise<{ sourceFile: string; chunksIndexed: number; charCount: number }> {
  const cleanTitle = input.title.trim().slice(0, 140) || "MeshDefend Company Document";
  const cleanText = input.rawText.trim();
  const chunks = chunkDocumentText(cleanText, 1500);
  const sourceFile = slugifyDocTitle(`${ownerOid}:${input.fileName || cleanTitle}`);

  if (!pool || chunks.length === 0) {
    return { sourceFile, chunksIndexed: chunks.length, charCount: cleanText.length };
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const baseMetadata = {
      verified: true,
      owner_oid: ownerOid,
      doc_title: cleanTitle,
      file_name: input.fileName || cleanTitle,
      source_kind: "company_knowledge_upload",
      evidence_scope: input.sourceLabel || "Verified MeshDefend company/product documentation supplied in workspace.",
      total_chars: cleanText.length,
    };
    const claimType = input.claimType || "positioning";

    for (let idx = 0; idx < chunks.length; idx++) {
      await client.query(
        `INSERT INTO tejas_knowledge_base (source_file, chunk_index, source_type, claim_type, content, metadata, updated_at)
         VALUES ($1, $2, 'internal_truth', $3, $4, $5::jsonb, NOW())
         ON CONFLICT (source_file, chunk_index) DO UPDATE SET
           source_type = EXCLUDED.source_type,
           claim_type = EXCLUDED.claim_type,
           content = EXCLUDED.content,
           metadata = EXCLUDED.metadata,
           updated_at = NOW()`,
        [
          sourceFile,
          idx,
          claimType,
          chunks[idx],
          JSON.stringify({ ...baseMetadata, chunk_index: idx, total_chunks: chunks.length }),
        ],
      );
    }

    await client.query(
      `DELETE FROM tejas_knowledge_base WHERE source_file = $1 AND chunk_index >= $2`,
      [sourceFile, chunks.length],
    );
    await client.query("COMMIT");
    return { sourceFile, chunksIndexed: chunks.length, charCount: cleanText.length };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function listUploadedKnowledgeDocs(pool: Pool | undefined, ownerOid: string) {
  if (!pool) return [];
  const res = await pool.query<{
    source_file: string;
    title: string;
    claim_type: string;
    chunks: number;
    total_chars: number;
    updated_at: string;
    preview: string;
  }>(
    `SELECT
       source_file,
       COALESCE(MAX(metadata->>'doc_title'), source_file) AS title,
       MAX(claim_type) AS claim_type,
       COUNT(*)::int AS chunks,
       MAX(COALESCE((metadata->>'total_chars')::int, length(content))) AS total_chars,
       to_char(MAX(updated_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at,
       left(MIN(content), 260) AS preview
     FROM tejas_knowledge_base
     WHERE source_file LIKE 'company-doc/%'
       AND (
         metadata->>'owner_oid' = $1
         OR ($1 = 'workspace' AND metadata->>'owner_oid' = 'local-preview')
       )
     GROUP BY source_file
     ORDER BY MAX(updated_at) DESC`,
    [ownerOid],
  );
  return res.rows;
}

export async function deleteUploadedKnowledgeDoc(
  pool: Pool | undefined,
  ownerOid: string,
  sourceFile: string,
): Promise<boolean> {
  if (!pool) return false;
  if (!sourceFile.startsWith("company-doc/")) {
    throw new ApiError(400, "Only uploaded workspace documents can be deleted here.");
  }
  const del = await pool.query(
    `DELETE FROM tejas_knowledge_base
      WHERE source_file = $1
        AND (
          metadata->>'owner_oid' = $2
          OR ($2 = 'workspace' AND metadata->>'owner_oid' = 'local-preview')
        )`,
    [sourceFile, ownerOid],
  );
  return (del.rowCount ?? 0) > 0;
}

export function compactLongTextForPrompt(text: string, maxChars = 3200): string {
  const clean = text.trim();
  if (clean.length <= maxChars) return clean;
  const half = Math.floor((maxChars - 180) / 2);
  return `${clean.slice(0, half)}\n\n[... middle excerpt (${clean.length.toLocaleString()} total chars indexed verbatim in MeshDefend Knowledge Base for exact search) ...]\n\n${clean.slice(-half)}`;
}
