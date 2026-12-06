import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { z } from "zod";
import { getRunContext } from "../agents/run-context.js";
import { memoryPaths } from "./catalog.js";
import { textSearchQuery } from "../agents/retrieval.js";
import { resolveSharedBrandOwner } from "../../services/knowledge-brain.js";

export const memoryUpdateSchema=z.object({path:z.enum(memoryPaths),content:z.string().max(500000),expectedVersion:z.number().int().min(0)}).strict();
export const isFilledMemory=(content:string)=>/(?:^|\n)\s*-?\s*filled:\s*yes\b/i.test(content);

export async function saveMemory(pool:Pool,rawOwner:string,value:unknown) {
  const owner = resolveSharedBrandOwner(rawOwner);
  const update=memoryUpdateSchema.parse(value),client=await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))",[owner,update.path]);
    const current=(await client.query("SELECT version,content FROM linkedin_skill_memory WHERE owner_oid=$1 AND path=$2 FOR UPDATE",[owner,update.path])).rows[0];
    if((current?.version??0)!==update.expectedVersion) throw new Error("Memory changed in another request. Reload the document and merge your changes before saving.");
    if(current) await client.query("INSERT INTO linkedin_skill_memory_history(owner_oid,path,version,content) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",[owner,update.path,current.version,current.content]);
    const version=update.expectedVersion+1;
    await client.query("INSERT INTO linkedin_skill_memory(owner_oid,path,content,version) VALUES($1,$2,$3,$4) ON CONFLICT(owner_oid,path) DO UPDATE SET content=EXCLUDED.content,version=EXCLUDED.version,updated_at=now()",[owner,update.path,update.content,version]);
    await client.query("COMMIT");return {path:update.path,version};
  } catch(error){await client.query("ROLLBACK");throw error;} finally {client.release();}
}

export async function privateStoryEvidence(pool:Pool,owner:string,runId?:string,authorProfileId?:string|null) {
  const brandOwner = resolveSharedBrandOwner(owner);
  const frozen=runId?await getRunContext(pool,runId,owner):null;
  const result=frozen?{rows:frozen.documents.filter(doc=>doc.path==="references/story-bank.md")}:await pool.query<{content:string;version:number}>("SELECT content,version FROM linkedin_skill_memory WHERE owner_oid=$1 AND path='references/story-bank.md'",[brandOwner]);
  const out: Array<{ id: string; source_file: string; claim_type: string; content: string; metadata: Record<string, unknown> }> = [];
  const memory=result.rows[0];
  if(memory && isFilledMemory(memory.content)) {
    const parts=Array.from({length:Math.ceil(memory.content.length/4000)},(_,index)=>memory.content.slice(index*4000,(index+1)*4000));
    out.push(...parts.map((content,index)=>({id:randomUUID(),source_file:`private-story-bank/v${memory.version}/${index}`,claim_type:"founder_story",content,metadata:{verified:false,user_approved:true,evidence_scope:"User-approved personal experience only. This does not independently establish product capabilities, customer results or performance statistics."} as Record<string,unknown>})));
  }

  // Also include active custom workspace knowledge docs of verified/experience types (never competitor_battlecard)
  const extraDocs = frozen?.workspaceDocs
    ? frozen.workspaceDocs.filter((d) => ["founder_story", "case_study", "approved_claims", "company_product"].includes(d.category) && d.slug !== "story-bank" && (!authorProfileId || !d.author_profile_id || d.author_profile_id === authorProfileId))
    : await pool.query<{ slug: string; title: string; category: string; trust_tier: string; content_markdown: string; version: number }>(
        `SELECT slug, title, category, trust_tier, content_markdown, version
           FROM workspace_knowledge_docs
          WHERE (owner_oid = $1 OR owner_oid = $3)
            AND is_active = true
            AND slug <> 'story-bank'
            AND category IN ('founder_story', 'case_study', 'approved_claims', 'company_product')
            AND ($2::uuid IS NULL OR author_profile_id IS NULL OR author_profile_id = $2::uuid)
          ORDER BY (owner_oid = $1) DESC, updated_at DESC
          LIMIT 12`,
        [brandOwner, authorProfileId ?? null, owner],
      )
      .then((r) => r.rows.filter((row) => typeof row.slug === "string" && typeof row.content_markdown === "string"))
      .catch(() => []);

  for (const doc of extraDocs) {
    const body = doc.content_markdown?.trim();
    if (!body) continue;
    const isPersonal = doc.category === "founder_story";
    const isVerified = !isPersonal && doc.trust_tier === "verified_internal";
    out.push({
      id: randomUUID(),
      source_file: `workspace-doc/${doc.slug}/v${doc.version}`,
      claim_type: isPersonal ? "founder_story" : isVerified ? "approved_claim" : "bio",
      content: `[${doc.title}]\n${body.slice(0, 3500)}`,
      metadata: {
        verified: isVerified,
        user_approved: true,
        doc_title: doc.title,
        evidence_scope: isPersonal
          ? "User-approved personal experience only. This does not independently establish product capabilities, customer results or performance statistics."
          : isVerified
            ? "Verified internal company / case-study documentation from Workspace Knowledge Brain."
            : "Author-approved perspective only.",
      },
    });
  }
  return out;
}

export async function relevantKnowledge(pool:Pool,query:string,limit=8,ownerOid?:string) {
  if (!query.trim()) return [];
  const brandOwner = ownerOid ? resolveSharedBrandOwner(ownerOid) : null;
  return (await pool.query("SELECT id::text,source_file,claim_type,left(content,1600) AS content,metadata FROM tejas_knowledge_base WHERE claim_type<>'voice_rule' AND ($3::text IS NULL OR metadata->>'owner_oid' IS NULL OR metadata->>'owner_oid' IN ($3, $4)) ORDER BY ts_rank(to_tsvector('english',content),"+textSearchQuery("$1")+") DESC,updated_at DESC LIMIT $2",[query,limit,brandOwner,ownerOid ?? null])).rows;
}
