import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { Pool } from "pg";
import { embedTexts, isEmbeddingConfigured, modelFor, vectorLiteral } from "../src/lib/llm.js";

const directory = process.env.TEJAS_KNOWLEDGE_DIR || process.argv[2];
if (!directory || !process.env.DATABASE_URL || !isEmbeddingConfigured()) {
  throw new Error("Set TEJAS_KNOWLEDGE_DIR and configure DATABASE_URL and GEMINI_API_KEY.");
}


function claimType(file: string) {
  const name = file.toLowerCase();
  if (name === "meshdefend_positioning.md") return "positioning";
  if (name === "approved_claims.yaml") return "approved_claim";
  if (name === "tejas_bio_and_opinions.md") return "bio";
  if (name === "tejas_voice_rules.yaml") return "voice_rule";
  if (/wtr|podcast|transcript/.test(name) || /\.(vtt|srt)$/.test(name)) return "transcript";
  return null;
}

function splitChunks(text: string, maxChars = 3500) {
  const paragraphs = text.replace(/\r/g, "").split(/\n\s*\n/).map((part) => part.trim()).filter(Boolean);
  const chunks: string[] = [];
  let current = "";
  for (const paragraph of paragraphs) {
    if (paragraph.length > maxChars) {
      if (current) chunks.push(current), current = "";
      for (let offset = 0; offset < paragraph.length; offset += maxChars) chunks.push(paragraph.slice(offset, offset + maxChars));
      continue;
    }
    if (current && current.length + paragraph.length + 2 > maxChars) chunks.push(current), current = "";
    current = current ? `${current}\n\n${paragraph}` : paragraph;
  }
  if (current) chunks.push(current);
  return chunks;
}

const chunkCheck = splitChunks(`${"A".repeat(4000)}\n\nshort source paragraph`);
assert.ok(chunkCheck.length > 1 && chunkCheck.every((chunk) => chunk.length <= 3500));

const files = (await readdir(directory, { withFileTypes: true }))
  .filter((entry) => entry.isFile() && claimType(entry.name))
  .map((entry) => entry.name)
  .sort();
for (const required of ["meshdefend_positioning.md", "approved_claims.yaml", "tejas_bio_and_opinions.md", "tejas_voice_rules.yaml"]) {
  if (!files.includes(required)) throw new Error(`Knowledge import stopped: required source file is missing: ${required}`);
}

const sources = await Promise.all(files.map(async (file) => ({
  file: basename(file),
  claimType: claimType(file)!,
  chunks: splitChunks(await readFile(join(directory, file), "utf8")),
})));
const rows = sources.flatMap(({ file, claimType: type, chunks }) => chunks.map((content, chunkIndex) => ({ file, type, content, chunkIndex })));
if (!rows.length) throw new Error("Knowledge import stopped: source files are empty.");
const ssl = process.env.DATABASE_SSL === "true"
  ? { rejectUnauthorized: true, ...(process.env.DATABASE_SSL_CA_FILE ? { ca: await readFile(process.env.DATABASE_SSL_CA_FILE, "utf8") } : {}) }
  : undefined;
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl, max: 2, connectionTimeoutMillis: 5_000 });
const runId = randomUUID();
try {
  let saved = 0;
  for (let offset = 0; offset < rows.length; offset += 10) {
    const batch = rows.slice(offset, offset + 10);
    const vectors = await embedTexts(batch.map(({ content }) => content), { pool, runId, agentName: "TejasKnowledgeImporter" });
    for (let index = 0; index < batch.length; index++) {
      const row = batch[index];
      const vector = vectors[index];
      if (!vector) throw new Error("LiteLLM returned an empty knowledge embedding; import stopped.");
      await pool.query(
        `INSERT INTO tejas_knowledge_base (source_file, chunk_index, content, claim_type, metadata, embedding, embedding_model, updated_at)
         VALUES ($1,$2,$3,$4,$5::jsonb,$6::vector,$7,now())
         ON CONFLICT (source_file, chunk_index) DO UPDATE SET content=EXCLUDED.content, claim_type=EXCLUDED.claim_type,
           metadata=EXCLUDED.metadata, embedding=EXCLUDED.embedding, embedding_model=EXCLUDED.embedding_model, updated_at=now()`,
        [row.file, row.chunkIndex, row.content, row.type, JSON.stringify({ verified: true, source_url: "" }), vectorLiteral(vector), modelFor("embedding")],
      );
      saved++;
    }
    console.log(`Imported ${saved}/${rows.length} knowledge chunks.`);
  }
  console.log(JSON.stringify({ files: files.length, chunks: saved, embeddingModel: modelFor("embedding") }));
} finally {
  await pool.end();
}
