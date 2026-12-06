import { randomUUID } from "node:crypto";
import type { IncomingMessage,ServerResponse } from "node:http";
import type { Pool } from "pg";
import type { PgBoss } from "pg-boss";
import { z } from "zod";
import { ApiError,readJson,sendJson } from "../http/json.js";
import { skillCatalog,memoryPaths,type SkillId } from "../lib/skills/catalog.js";
import { readResource,upstreamRoot } from "../lib/skills/sources.js";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { enqueueSkillTurn } from "../lib/skills/runtime.js";
import { modelFor } from "../lib/llm.js";
import { memoryUpdateSchema,saveMemory } from "../lib/skills/memory.js";
import { compactLongTextForPrompt, deleteUploadedKnowledgeDoc, extractDocumentText, ingestCompanyDocumentToKb, listUploadedKnowledgeDocs, type IncomingAttachment } from "../lib/skills/ingest-document.js";
import { loadBrandBrain, SHARED_WORKSPACE_OID, upsertWorkspaceKnowledgeDoc } from "../services/knowledge-brain.js";

export async function handleLinkedinSkills(request:IncomingMessage,response:ServerResponse,url:URL,owner:string,pool:Pool|undefined,boss:PgBoss|undefined) {
  if(!pool) throw new ApiError(503,"PostgreSQL is required for LinkedIn workspaces.");
  const route=url.pathname.replace("/api/linkedin-skills","");
  if(request.method==="GET" && route==="/catalog") {
    const brain = await loadBrandBrain(pool, SHARED_WORKSPACE_OID).catch(() => null);
    const dynamicPresets = (brain?.frameworks ?? [])
      .filter((f) => f.kind === "preset" && f.isActive)
      .map((f) => ({
        code: f.code,
        name: f.name,
        surface: String(f.metadata.surface ?? "tools"),
        skillId: f.metadata.skillId ? String(f.metadata.skillId) : null,
        prompt: f.skeleton,
      }));
    return sendJson(response,200,{
      skills:skillCatalog.map(([id,name,description])=>({id,name,description})),
      source:JSON.parse(await readFile(path.join(upstreamRoot,"UPSTREAM.json"),"utf8")),
      model:modelFor("voice"),
      brand: brain ? { companyName: brain.brand.companyName, authorName: brain.activeAuthor.displayName, timezone: brain.brand.timezone } : null,
      presets: dynamicPresets,
      integrations:{apify:Boolean(process.env.APIFY_TOKEN||process.env.APIFY_API_TOKEN||process.env.APIFY_API_KEY),publora:Boolean(process.env.PUBLORA_API_KEY&&process.env.LINKEDIN_PLATFORM_ID),publishingEnabled:process.env.LINKEDIN_SKILLS_ALLOW_PUBLISH==="true",images:Boolean(process.env.PIXFARO_API_KEY||process.env.PIXFARO_TOKEN),detectors:Boolean(process.env.GPTZERO_API_KEY||process.env.ORIGINALITY_API_KEY||process.env.ZEROGPT_API_KEY||process.env.SAPLING_API_KEY||process.env.COPYLEAKS_API_KEY)},
    });
  }
  if(request.method==="GET" && route==="/memory") {
    const versions=(await pool.query("SELECT path,content,version FROM linkedin_skill_memory WHERE owner_oid=$1",[SHARED_WORKSPACE_OID])).rows;
    return sendJson(response,200,{documents:await Promise.all(memoryPaths.map(async resource=>({path:resource,version:versions.find(row=>row.path===resource)?.version??0,content:versions.find(row=>row.path===resource)?.content??await readResource(pool,SHARED_WORKSPACE_OID,resource)})))});
  }
  if(request.method==="GET" && route==="/memory/history") {
    const resource=z.enum(memoryPaths).safeParse(url.searchParams.get("path"));
    if(!resource.success)throw new ApiError(400,"Choose a valid memory document.");
    return sendJson(response,200,{versions:(await pool.query("SELECT version,content,created_at FROM linkedin_skill_memory_history WHERE owner_oid=$1 AND path=$2 ORDER BY version DESC LIMIT 20",[SHARED_WORKSPACE_OID,resource.data])).rows});
  }
  if(request.method==="PUT" && route==="/memory") {
    const parsed=memoryUpdateSchema.safeParse(await readJson(request,2_000_000));
    if(!parsed.success) throw new ApiError(400,"Choose a valid memory document and keep it under 500,000 characters.");
    try {
      const saved=await saveMemory(pool,SHARED_WORKSPACE_OID,parsed.data);
      if (parsed.data.path === "references/company-knowledge.md") {
        await upsertWorkspaceKnowledgeDoc(pool, SHARED_WORKSPACE_OID, {
          slug: "company-knowledge",
          title: "Company & Product Knowledge",
          category: "company_product",
          trustTier: "verified_internal",
          injectMode: "always_core",
          isActive: /(?:^|\n)\s*-?\s*filled:\s*yes\b/i.test(parsed.data.content),
          contentMarkdown: parsed.data.content.replace(/^[ \t]*-?[ \t]*filled:[ \t]*(?:yes|no)[^\r\n]*(?:\r?\n|$)/gim, "").trim(),
        }).catch(() => {});
      }
      return sendJson(response,200,{saved:true,...saved});
    }catch(error){throw new ApiError(409,error instanceof Error?error.message:"Memory update conflicted.");}
  }
  if(request.method==="GET" && route==="/knowledge-docs") {
    return sendJson(response,200,{docs:await listUploadedKnowledgeDocs(pool,SHARED_WORKSPACE_OID)});
  }
  if(request.method==="POST" && route==="/knowledge-docs") {
    const body = await readJson(request, 8_000_000);
    const parsed = z.object({
      title: z.string().trim().max(140).optional(),
      text: z.string().max(500_000).optional(),
      claimType: z.enum(["positioning", "approved_claim", "bio", "transcript"]).optional().default("positioning"),
      attachments: z.array(z.object({
        name: z.string().min(1).max(200),
        mimeType: z.string().max(150).optional(),
        contentBase64: z.string().optional(),
        textContent: z.string().optional(),
      })).max(8).optional().default([]),
    }).strict().safeParse(body);
    if (!parsed.success) throw new ApiError(400, "Invalid knowledge upload payload.");
    const results: Array<{ sourceFile: string; title: string; chunksIndexed: number; charCount: number }> = [];
    for (const att of parsed.data.attachments) {
      const extracted = extractDocumentText(att as IncomingAttachment);
      const indexed = await ingestCompanyDocumentToKb(pool, SHARED_WORKSPACE_OID, {
        title: parsed.data.title || extracted.fileName,
        fileName: extracted.fileName,
        rawText: extracted.text,
        claimType: parsed.data.claimType,
      });
      results.push({ ...indexed, title: parsed.data.title || extracted.fileName });
    }
    if (parsed.data.text?.trim()) {
      const title = parsed.data.title || `MeshDefend Note (${new Date().toISOString().slice(0, 10)})`;
      const indexed = await ingestCompanyDocumentToKb(pool, SHARED_WORKSPACE_OID, {
        title,
        rawText: parsed.data.text.trim(),
        claimType: parsed.data.claimType,
      });
      results.push({ ...indexed, title });
    }
    if (!results.length) throw new ApiError(400, "Provide text or attach at least one document.");
    return sendJson(response, 201, { uploaded: results });
  }
  if(request.method==="DELETE" && route==="/knowledge-docs") {
    const sourceFile = url.searchParams.get("sourceFile") || "";
    const removed = await deleteUploadedKnowledgeDoc(pool, SHARED_WORKSPACE_OID, sourceFile);
    if (!removed) throw new ApiError(404, "Uploaded document not found.");
    return sendJson(response, 200, { ok: true, sourceFile });
  }
  if(request.method==="GET" && route==="/sessions") return sendJson(response,200,{sessions:(await pool.query("SELECT id,skill,title,status,updated_at FROM linkedin_skill_sessions WHERE owner_oid=$1 ORDER BY updated_at DESC LIMIT 100",[owner])).rows});
  if(request.method==="POST" && route==="/sessions") {
    const parsed=z.object({skill:z.enum(skillCatalog.map(([id])=>id) as [SkillId,...SkillId[]])}).strict().safeParse(await readJson(request,256000));
    if(!parsed.success) throw new ApiError(400,"Choose a supported LinkedIn skill.");
    if(parsed.data.skill==="linkedin-post-writer") throw new ApiError(409,"Use Create Post Studio for writing. It provides the shared evidence checks and draft history.");
    const id=randomUUID();
    await pool.query("INSERT INTO linkedin_skill_sessions(id,owner_oid,skill,title) VALUES($1,$2,$3,$4)",[id,owner,parsed.data.skill,skillCatalog.find(([key])=>key===parsed.data.skill)?.[1]]);
    return sendJson(response,201,{id});
  }
  const match=route.match(/^\/sessions\/([0-9a-f-]{36})(?:\/(messages|actions))?$/i);
  if(!match || !z.string().uuid().safeParse(match[1]).success) throw new ApiError(404,"Workspace route not found.");
  const sessionId=match[1];
  const session=(await pool.query("SELECT id,skill,title,messages,status,writing_brief,active_job_id,updated_at FROM linkedin_skill_sessions WHERE id=$1 AND owner_oid=$2",[sessionId,owner])).rows[0];
  if(!session) throw new ApiError(404,"Conversation not found.");
  if(session.status==="running") {
    const job=(await pool.query("SELECT state::text FROM pgboss.job WHERE name='linkedin-skills-workspace' AND data->>'sessionId'=$1 AND data->>'owner'=$2 ORDER BY created_on DESC LIMIT 1",[sessionId,owner])).rows[0];
    if(job && ["failed","cancelled","completed"].includes(job.state)) {
      const warning={role:"assistant",text:"The previous request stopped before this conversation finished. You can continue. Check any integration action's result before retrying a paid request or LinkedIn write."};
      const recovered=await pool.query("UPDATE linkedin_skill_sessions SET status='idle',active_job_id=NULL,messages=messages || $3::jsonb,updated_at=now() WHERE id=$1 AND owner_oid=$2 AND status='running' AND active_job_id IS NOT DISTINCT FROM $4::uuid",[sessionId,owner,JSON.stringify([warning]),session.active_job_id]);
      if(!recovered.rowCount) return sendJson(response,409,{error:"Request state changed. Refresh this conversation."});
      await pool.query("UPDATE linkedin_skill_actions SET status='unknown',updated_at=now() WHERE session_id=$1 AND owner_oid=$2 AND status='executing'",[sessionId,owner]);
      session.status="idle";session.messages.push(warning);
    }
  }
  if(request.method==="GET" && !match[2]) return sendJson(response,200,{session,actions:(await pool.query("SELECT id,tool,args,reason,status,result,created_at FROM linkedin_skill_actions WHERE session_id=$1 AND owner_oid=$2 ORDER BY created_at",[sessionId,owner])).rows});
  if(!boss) throw new ApiError(503,"The workspace worker is unavailable. Restart the backend.");
  if(request.method==="POST" && match[2]==="messages") {
    const body = await readJson(request, 8_000_000);
    const parsed=z.object({
      text:z.string().max(500_000).optional().default(""),
      saveToKnowledge:z.boolean().optional().default(false),
      attachments:z.array(z.object({
        name:z.string().min(1).max(200),
        mimeType:z.string().max(150).optional(),
        contentBase64:z.string().optional(),
        textContent:z.string().optional(),
      })).max(6).optional().default([]),
    }).strict().safeParse(body);
    if(!parsed.success) throw new ApiError(400,"Provide message text (up to 500,000 characters) or readable file attachments.");

    const rawText = parsed.data.text.trim();
    const extractedDocs = parsed.data.attachments.map((att) =>
      extractDocumentText(att as IncomingAttachment),
    );
    if (!rawText && extractedDocs.length === 0) {
      throw new ApiError(400, "Enter a message or attach at least one readable document.");
    }

    const indexedSummaries: string[] = [];
    for (const doc of extractedDocs) {
      const idx = await ingestCompanyDocumentToKb(pool, SHARED_WORKSPACE_OID, {
        title: doc.fileName,
        fileName: doc.fileName,
        rawText: doc.text,
        claimType: "positioning",
      });
      indexedSummaries.push(
        `[Attached File Indexed to MeshDefend KB: ${doc.fileName} (${idx.charCount.toLocaleString()} chars, ${idx.chunksIndexed} chunks)]\n${compactLongTextForPrompt(doc.text, 1600)}`,
      );
    }

    if (
      rawText &&
      (parsed.data.saveToKnowledge ||
        (session.skill === "linkedin-interviewer" && rawText.length > 2400 && /meshdefend|company|product|cleanroom|backup|save/i.test(rawText)))
    ) {
      await ingestCompanyDocumentToKb(pool, SHARED_WORKSPACE_OID, {
        title: `Workspace Note (${new Date().toISOString().slice(0, 10)})`,
        rawText,
        claimType: "positioning",
      }).catch(() => {});
    }

    const composedPrompt = [
      rawText ? compactLongTextForPrompt(rawText, 3800) : "Please review and organize the attached MeshDefend document(s).",
      ...indexedSummaries,
    ]
      .filter(Boolean)
      .join("\n\n");

    try {await enqueueSkillTurn(pool,boss,owner,sessionId,composedPrompt);} catch(error){throw new ApiError(409,error instanceof Error?error.message:"Could not queue message.");}
    return sendJson(response,202,{queued:true,attachmentsIndexed:extractedDocs.length});
  }
  if(request.method==="POST" && match[2]==="actions") {
    const parsed=z.object({actionId:z.string().uuid(),decision:z.enum(["approve","reject"])}).strict().safeParse(await readJson(request,256000));
    if(!parsed.success) throw new ApiError(400,"Choose a valid action.");
    if(parsed.data.decision==="reject") {
      await pool.query("UPDATE linkedin_skill_actions SET status='rejected',updated_at=now() WHERE id=$1 AND session_id=$2 AND owner_oid=$3 AND status='pending'",[parsed.data.actionId,sessionId,owner]);
    } else {
      try {await enqueueSkillTurn(pool,boss,owner,sessionId,undefined,parsed.data.actionId);} catch(error){throw new ApiError(409,error instanceof Error?error.message:"Could not queue action.");}
    }
    return sendJson(response,202,{queued:parsed.data.decision==="approve"});
  }
  throw new ApiError(405,"Method not supported.");
}
