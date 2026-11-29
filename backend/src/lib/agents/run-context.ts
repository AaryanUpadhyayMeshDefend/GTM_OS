import type {Pool} from "pg";
import type {SelectedSavedPost} from "./pipeline-state.js";
import { resolveSharedBrandOwner } from "../../services/knowledge-brain.js";
export type FrozenWorkspaceDoc={id:string;slug:string;title:string;category:string;trust_tier:string;author_profile_id:string|null;content_markdown:string;version:number};
export type RunContext={documents:Array<{path:string;content:string;version:number}>;workspaceDocs?:FrozenWorkspaceDoc[];knowledge:Array<{id:string;source_file:string;claim_type:string;content:string;metadata:Record<string,unknown>;embedding?:string|null;embedding_model?:string|null}>;handoff:Array<{role:string;text:string}>;selectedSavedPosts:SelectedSavedPost[]};
export async function getRunContext(pool:Pool,runId:string,owner:string):Promise<RunContext|null>{return (await pool.query("SELECT context FROM linkedin_run_context WHERE run_id=$1 AND owner_oid=$2",[runId,owner])).rows[0]?.context??null;}
export async function freezeRunContext(pool:Pool,runId:string,owner:string,selectedSavedPosts:SelectedSavedPost[],sessionId?:string){
  const existing=await getRunContext(pool,runId,owner);if(existing)return existing;
  const brandOwner = resolveSharedBrandOwner(owner);
  const client=await pool.connect();
  try{
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
    const documents=(await client.query("SELECT path,content,version FROM linkedin_skill_memory WHERE owner_oid=$1",[brandOwner])).rows;
    const workspaceDocs = await client
      .query<FrozenWorkspaceDoc>(
        `SELECT id::text, slug, title, category, trust_tier, author_profile_id::text, content_markdown, version
           FROM workspace_knowledge_docs
          WHERE owner_oid = $1 AND is_active = true`,
        [brandOwner],
      )
      .then((r) => r.rows)
      .catch(() => [] as FrozenWorkspaceDoc[]);
    const knowledge=(await client.query(
      `SELECT id::text,source_file,claim_type,content,metadata,embedding::text AS embedding,embedding_model
         FROM tejas_knowledge_base
        WHERE metadata->>'owner_oid' IS NULL OR metadata->>'owner_oid' = $1`,
      [brandOwner],
    )).rows;
    let handoff:RunContext["handoff"]=[];
    if(sessionId){const row=(await client.query("SELECT messages FROM linkedin_skill_sessions WHERE id=$1 AND owner_oid=$2",[sessionId,owner])).rows[0];if(!row)throw new Error("Writing brief not found or access denied.");handoff=row.messages;}
    const context:RunContext={documents,workspaceDocs,knowledge,handoff,selectedSavedPosts};
    await client.query("INSERT INTO linkedin_run_context(run_id,owner_oid,context) VALUES($1,$2,$3::jsonb) ON CONFLICT DO NOTHING",[runId,owner,JSON.stringify(context)]);
    await client.query("COMMIT");return await getRunContext(pool,runId,owner)??context;
  }catch(error){await client.query("ROLLBACK");throw error;}finally{client.release();}
}
export function rankSources<T extends {content:string;embedding?:string|null}>(rows:T[],query:string,limit:number,vector?:number[]){
  const terms=[...new Set(query.toLowerCase().match(/[a-z0-9]{3,}/g)??[])];
  const score=(row:T)=>{if(vector && row.embedding){const values=JSON.parse(row.embedding) as number[];if(values.length===vector.length){const dot=values.reduce((sum,n,i)=>sum+n*vector[i],0);const norm=Math.sqrt(values.reduce((sum,n)=>sum+n*n,0)*vector.reduce((sum,n)=>sum+n*n,0));return norm?dot/norm:0;}}return vector?-10:terms.reduce((sum,term)=>sum+(row.content.toLowerCase().includes(term)?1:0),0);};
  return rows.map((row,index)=>({row,index,score:score(row)})).sort((a,b)=>b.score-a.score||a.index-b.index).slice(0,limit).map(item=>item.row);
}
