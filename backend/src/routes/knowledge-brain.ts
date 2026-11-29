import type { IncomingMessage, ServerResponse } from "node:http";
import type { Pool } from "pg";
import type { PgBoss } from "pg-boss";
import { z } from "zod";
import { ApiError, readJson, sendJson } from "../http/json.js";
import { extractDocumentText, type IncomingAttachment } from "../lib/skills/ingest-document.js";
import {
  buildBudgetedBrainContext,
  deleteAuthorProfile,
  deleteKbChunk,
  deleteWorkspaceFramework,
  deleteWorkspaceKnowledgeDoc,
  docCategories,
  injectModes,
  listKbChunksForOwner,
  listWorkspaceDocHistory,
  listWorkspaceKnowledgeDocs,
  loadBrandBrain,
  promoteApprovedEditsToKnowledge,
  SHARED_WORKSPACE_OID,
  trustTiers,
  updateKbChunk,
  updateWorkspaceBrandConfig,
  updateWorkspaceWritingRules,
  upsertAuthorProfile,
  upsertWorkspaceFramework,
  upsertWorkspaceKnowledgeDoc,
} from "../services/knowledge-brain.js";

function mapValidationError(err: unknown): never {
  if (err instanceof ApiError) throw err;
  if (err instanceof z.ZodError) {
    const issue = err.issues[0];
    throw new ApiError(400, issue ? `${issue.path.join(".") || "Payload"}: ${issue.message}` : "Invalid Knowledge Brain payload.");
  }
  const msg = err instanceof Error ? err.message : "Knowledge Brain request failed.";
  if (/not found/i.test(msg)) throw new ApiError(404, msg);
  if (/changed in another request|Cannot delete/i.test(msg)) throw new ApiError(409, msg);
  throw new ApiError(400, msg);
}

export async function handleKnowledgeBrain(input: {
  request: IncomingMessage;
  response: ServerResponse;
  url: URL;
  ownerOid: string;
  pool: Pool | undefined;
  boss: PgBoss | undefined;
}): Promise<boolean> {
  const { request, response, url, pool, boss } = input;
  // Shared single-tenant company Brand Brain across all @meshdefend.ai team members
  const ownerOid = SHARED_WORKSPACE_OID;
  const path = url.pathname;
  if (!path.startsWith("/api/knowledge-brain")) return false;
  if (!pool) throw new ApiError(503, "PostgreSQL is required for Workspace Knowledge Brain.");

  const method = request.method ?? "GET";
  const sub = path.replace(/^\/api\/knowledge-brain/, "") || "/";

  // 1. GET /api/knowledge-brain — Full hydrated brain + docs list
  if (method === "GET" && (sub === "/" || sub === "")) {
    const authorProfileId = url.searchParams.get("authorProfileId") || undefined;
    const [brain, docs] = await Promise.all([
      loadBrandBrain(pool, ownerOid, authorProfileId),
      listWorkspaceKnowledgeDocs(pool, ownerOid),
    ]);
    sendJson(response, 200, { brain, docs });
    return true;
  }

  // 2. PUT /api/knowledge-brain/brand — Update Brand, Domains, Newsletter & Schedules
  if (method === "PUT" && sub === "/brand") {
    try {
      const body = await readJson(request, 512_000);
      const brand = await updateWorkspaceBrandConfig(pool, ownerOid, body, boss);
      sendJson(response, 200, { brand });
      return true;
    } catch (err) {
      mapValidationError(err);
    }
  }

  // 3. POST / PUT /api/knowledge-brain/authors — Upsert author profile + sync watchlist/targets
  if ((method === "POST" || method === "PUT") && sub === "/authors") {
    try {
      const body = await readJson(request, 512_000);
      const author = await upsertAuthorProfile(pool, ownerOid, body);
      sendJson(response, method === "POST" ? 201 : 200, { author });
      return true;
    } catch (err) {
      mapValidationError(err);
    }
  }

  // 4. DELETE /api/knowledge-brain/authors/:id
  const authorDelMatch = sub.match(/^\/authors\/([0-9a-f-]{36})$/i);
  if (method === "DELETE" && authorDelMatch) {
    try {
      const removed = await deleteAuthorProfile(pool, ownerOid, authorDelMatch[1]);
      if (!removed) throw new ApiError(404, "Author profile not found.");
      sendJson(response, 200, { ok: true, id: authorDelMatch[1] });
      return true;
    } catch (err) {
      mapValidationError(err);
    }
  }

  // 5. PUT /api/knowledge-brain/writing-rules — Update banned words, preferred terms, structure & prompts
  if (method === "PUT" && sub === "/writing-rules") {
    try {
      const body = await readJson(request, 512_000);
      const rules = await updateWorkspaceWritingRules(pool, ownerOid, body);
      sendJson(response, 200, { rules });
      return true;
    } catch (err) {
      mapValidationError(err);
    }
  }

  // 6. GET /api/knowledge-brain/docs
  if (method === "GET" && sub === "/docs") {
    const docs = await listWorkspaceKnowledgeDocs(pool, ownerOid);
    sendJson(response, 200, { docs });
    return true;
  }

  // 7. POST / PUT /api/knowledge-brain/docs — Create/update custom or starter knowledge doc + auto sync chunks
  if ((method === "POST" || method === "PUT") && sub === "/docs") {
    try {
      const body = await readJson(request, 2_000_000);
      const doc = await upsertWorkspaceKnowledgeDoc(pool, ownerOid, body);
      sendJson(response, method === "POST" ? 201 : 200, { doc });
      return true;
    } catch (err) {
      mapValidationError(err);
    }
  }

  // 8. GET /api/knowledge-brain/docs/:id/history
  const docHistMatch = sub.match(/^\/docs\/([0-9a-f-]{36})\/history$/i);
  if (method === "GET" && docHistMatch) {
    const versions = await listWorkspaceDocHistory(pool, ownerOid, docHistMatch[1]);
    sendJson(response, 200, { versions });
    return true;
  }

  // 9. DELETE /api/knowledge-brain/docs/:id
  const docDelMatch = sub.match(/^\/docs\/([^/]+)$/i);
  if (method === "DELETE" && docDelMatch) {
    try {
      const removed = await deleteWorkspaceKnowledgeDoc(pool, ownerOid, decodeURIComponent(docDelMatch[1]));
      if (!removed) throw new ApiError(404, "Knowledge document not found.");
      sendJson(response, 200, { ok: true, id: docDelMatch[1] });
      return true;
    } catch (err) {
      mapValidationError(err);
    }
  }

  // 10. POST /api/knowledge-brain/upload — Parse files (.pdf, .docx, .md, .txt, .csv, .json, .html) -> structured Knowledge Docs
  if (method === "POST" && sub === "/upload") {
    const body = await readJson(request, 8_000_000);
    const parsed = z
      .object({
        title: z.string().trim().max(160).optional(),
        text: z.string().max(500_000).optional(),
        category: z.enum(docCategories).default("company_product"),
        trustTier: z.enum(trustTiers).default("verified_internal"),
        injectMode: z.enum(injectModes).default("rag_search"),
        authorProfileId: z.string().uuid().nullable().optional().default(null),
        attachments: z
          .array(
            z.object({
              name: z.string().min(1).max(200),
              mimeType: z.string().max(150).optional(),
              contentBase64: z.string().optional(),
              textContent: z.string().optional(),
            }),
          )
          .max(8)
          .optional()
          .default([]),
      })
      .strict()
      .safeParse(body);

    if (!parsed.success) {
      throw new ApiError(400, "Invalid knowledge upload payload.");
    }

    const uploaded: Array<{ id: string; slug: string; title: string; chunksIndexed: number; charCount: number }> = [];
    for (const att of parsed.data.attachments) {
      const extracted = extractDocumentText(att as IncomingAttachment);
      const docTitle = parsed.data.title || extracted.fileName;
      const saved = await upsertWorkspaceKnowledgeDoc(pool, ownerOid, {
        title: docTitle,
        category: parsed.data.category,
        trustTier: parsed.data.trustTier,
        injectMode: parsed.data.injectMode,
        authorProfileId: parsed.data.authorProfileId ?? null,
        isActive: true,
        contentMarkdown: extracted.text,
      });
      uploaded.push({
        id: saved.id,
        slug: saved.slug,
        title: saved.title,
        chunksIndexed: saved.chunksIndexed,
        charCount: extracted.charCount,
      });
    }

    if (parsed.data.text?.trim()) {
      const docTitle = parsed.data.title || `Workspace Note (${new Date().toISOString().slice(0, 10)})`;
      const saved = await upsertWorkspaceKnowledgeDoc(pool, ownerOid, {
        title: docTitle,
        category: parsed.data.category,
        trustTier: parsed.data.trustTier,
        injectMode: parsed.data.injectMode,
        authorProfileId: parsed.data.authorProfileId ?? null,
        isActive: true,
        contentMarkdown: parsed.data.text.trim(),
      });
      uploaded.push({
        id: saved.id,
        slug: saved.slug,
        title: saved.title,
        chunksIndexed: saved.chunksIndexed,
        charCount: parsed.data.text.trim().length,
      });
    }

    if (!uploaded.length) {
      throw new ApiError(400, "Provide text or attach at least one readable document.");
    }
    sendJson(response, 201, { uploaded });
    return true;
  }

  // 11. GET / PATCH / DELETE /api/knowledge-brain/chunks
  if (method === "GET" && sub === "/chunks") {
    const search = url.searchParams.get("search") || "";
    const claimType = url.searchParams.get("claimType") || "";
    const limit = Number(url.searchParams.get("limit") || "80");
    const chunks = await listKbChunksForOwner(pool, ownerOid, { search, claimType, limit });
    sendJson(response, 200, { chunks });
    return true;
  }

  const chunkMatch = sub.match(/^\/chunks\/([0-9a-f-]{36})$/i);
  if (chunkMatch && method === "PATCH") {
    try {
      const body = await readJson(request, 200_000);
      const parsed = z
        .object({
          content: z.string().min(1).max(8000).optional(),
          verified: z.boolean().optional(),
          claimType: z.enum(["positioning", "approved_claim", "voice_rule", "bio", "transcript", "external_source"]).optional(),
        })
        .strict()
        .parse(body);
      const chunk = await updateKbChunk(pool, ownerOid, chunkMatch[1], parsed);
      if (!chunk) throw new ApiError(404, "Knowledge chunk not found.");
      sendJson(response, 200, { chunk });
      return true;
    } catch (err) {
      mapValidationError(err);
    }
  }
  if (chunkMatch && method === "DELETE") {
    const removed = await deleteKbChunk(pool, ownerOid, chunkMatch[1]);
    if (!removed) throw new ApiError(404, "Knowledge chunk not found.");
    sendJson(response, 200, { ok: true, id: chunkMatch[1] });
    return true;
  }

  // 12. POST /api/knowledge-brain/test-retrieval — Live token-budgeted RAG & Brain preview
  if (method === "POST" && sub === "/test-retrieval") {
    const body = (await readJson(request, 64_000)) as { query?: string; authorProfileId?: string | null };
    const query = typeof body?.query === "string" ? body.query.trim().slice(0, 1200) : "";
    const preview = await buildBudgetedBrainContext(pool, ownerOid, query, {
      authorProfileId: typeof body?.authorProfileId === "string" ? body.authorProfileId : null,
      ragLimit: 6,
    });
    sendJson(response, 200, preview);
    return true;
  }

  // 13. POST / PUT / DELETE /api/knowledge-brain/frameworks — Formulas, Angles & Prompt Starters
  if ((method === "POST" || method === "PUT") && sub === "/frameworks") {
    try {
      const body = await readJson(request, 256_000);
      const framework = await upsertWorkspaceFramework(pool, ownerOid, body);
      sendJson(response, method === "POST" ? 201 : 200, { framework });
      return true;
    } catch (err) {
      mapValidationError(err);
    }
  }
  const fwDelMatch = sub.match(/^\/frameworks\/([0-9a-f-]{36})$/i);
  if (method === "DELETE" && fwDelMatch) {
    const removed = await deleteWorkspaceFramework(pool, ownerOid, fwDelMatch[1]);
    if (!removed) throw new ApiError(404, "Framework item not found.");
    sendJson(response, 200, { ok: true, id: fwDelMatch[1] });
    return true;
  }

  // 14. POST /api/knowledge-brain/promote-edits — Extract voice rules / replacements from approved LinkedIn edits
  if (method === "POST" && sub === "/promote-edits") {
    try {
      const insights = await promoteApprovedEditsToKnowledge(pool, ownerOid);
      sendJson(response, 200, insights);
      return true;
    } catch (err) {
      throw new ApiError(400, err instanceof Error ? err.message : "Could not analyze approved draft edits.");
    }
  }

  throw new ApiError(404, `Knowledge Brain route not found: ${method} ${path}`);
}
