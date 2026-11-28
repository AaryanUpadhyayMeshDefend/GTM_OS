import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import { getTejasStyleExamples, syncTejasKnowledge } from "../src/lib/agents/tejas-memory.js";
import { getTejasDraftReadiness } from "../src/lib/agents/linkedin-graph.js";
import { buildTejasFineTuneJsonl } from "../src/lib/training/finetune-pipeline.js";
import { saveDraftBatch } from "../src/lib/agents/draft-store.js";
import { queueCorpusPosts } from "../src/lib/agents/corpus-index.js";
import { parseProfilePage } from "../src/workers/linkedin-ingestion-worker.js";

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2,
  ssl: process.env.DATABASE_SSL === "true" ? { rejectUnauthorized: true,
    ...(process.env.DATABASE_SSL_CA_FILE ? { ca: await readFile(process.env.DATABASE_SSL_CA_FILE,"utf8") } : {}),
  } : undefined,
});
try {
  const readiness = await getTejasDraftReadiness(pool);
  assert.ok(readiness.draftingConfigured, readiness.draftingBlockers.join("; "));
  assert.equal(await syncTejasKnowledge(pool),0,"Unchanged knowledge must not be rewritten.");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const db = { query: client.query.bind(client) } as unknown as Pool;
    const owner = `verify-${randomUUID()}`;
    const approved = "I would start a recovery exercise with one question: who makes the decision? Write that down before discussing the technology. Then test the handoffs.";
    for (const [status,who,copy] of [["approved",owner,approved],["rejected",owner,"Rejected style must never be reused."],["approved","another-owner","Someone else's style must never be reused."]]) {
      await client.query(
        `INSERT INTO generated_drafts (run_id,variation_index,draft_text,edited_text,evidence_score,status,approved_at,owner_oid,user_prompt,use_as_style)
         VALUES ($1,1,$2,$2,1,$3,now(),$4,'Write practical recovery questions.',true)`,[randomUUID(),copy,status,who],
      );
    }
    const vector = (await client.query<{ embedding: string }>("SELECT embedding::text FROM linkedin_posts_corpus WHERE is_founder=true AND embedding IS NOT NULL LIMIT 1")).rows[0].embedding;
    const examples = await getTejasStyleExamples(db,vector,owner);
    assert.ok(examples.founder.length>0);
    assert.deepEqual(examples.approved.map(({ edited_text }) => edited_text),[approved]);
    const unselected="Approved for posting only. This wording must not be silently added to writing examples.";
    await client.query(`INSERT INTO generated_drafts (run_id,variation_index,draft_text,edited_text,evidence_score,status,approved_at,owner_oid)
      VALUES ($1,1,$2,$2,1,'approved',now(),$3)`,[randomUUID(),unselected,owner]);
    assert.ok(!(await getTejasStyleExamples(db,vector,owner)).approved.some((row)=>row.edited_text===unselected));
    const runId=randomUUID();
    const rows=[1,2,3].map((index)=>({run_id:runId,source_post_urn:null,variation_index:index,draft_text:`Practical recovery variation ${index}. Consider testing who owns each decision.`,
      evidence_score:index===1 ? 1 : 0,audit_details:{variation:(["A","B","C"] as const)[index-1],evidenceScore:index===1 ? 1 : null,
        totalClaims:index===1 ? 1 : 0,supportedClaims:index===1 ? 1 : 0,coverageComplete:true,passed:true,violations:[],segments:[]},
      grounded_citations:[],inferred_claims_warning:null,status:"pending_review",owner_oid:owner,source_urns:[],source_urls:[],audit_feedback:"",user_prompt:"Practical advice",selected_context:[]}));
    await client.query("SAVEPOINT atomic_batch");
    await assert.rejects(saveDraftBatch(db,rows.map((row,index)=>index===2 ? {...row,status:"invalid_status"} : row)));
    await client.query("ROLLBACK TO SAVEPOINT atomic_batch");
    assert.equal((await client.query("SELECT count(*)::int n FROM generated_drafts WHERE run_id=$1",[runId])).rows[0].n,0);
    await saveDraftBatch(db,rows);
    await client.query("UPDATE generated_drafts SET status='approved',edited_text='Human final wording' WHERE run_id=$1 AND variation_index=1",[runId]);
    await saveDraftBatch(db,rows.map((row)=>({...row,draft_text:"A retry must not replace a human approval."})));
    assert.equal((await client.query("SELECT edited_text,status FROM generated_drafts WHERE run_id=$1 AND variation_index=1",[runId])).rows[0].edited_text,"Human final wording");
    const queued=parseProfilePage([{urn:`urn:test:${randomUUID()}`,text:"A persisted raw technical post",posted_at:{date:new Date().toISOString()}}],"test-profile").posts;
    await queueCorpusPosts(db,queued);
    const first=(await client.query("SELECT version FROM linkedin_corpus_index_queue WHERE urn=$1",[queued[0].urn])).rows[0].version;
    await queueCorpusPosts(db,queued);
    assert.equal((await client.query("SELECT version FROM linkedin_corpus_index_queue WHERE urn=$1",[queued[0].urn])).rows[0].version,first);
    await queueCorpusPosts(db,[{...queued[0],raw_text:"Corrected raw technical post"}]);
    assert.notEqual((await client.query("SELECT version FROM linkedin_corpus_index_queue WHERE urn=$1",[queued[0].urn])).rows[0].version,first);
    const before = (await client.query("SELECT count(*)::int AS n FROM model_training_runs")).rows[0].n;
    const exportResult = await buildTejasFineTuneJsonl(db,owner);
    const records = exportResult.jsonl.trim().split("\n").map((line) => JSON.parse(line));
    assert.ok(records.some((record) => record.messages.at(-1).content===approved),"Prompt-only and saved-post edits must be included even without a corpus join.");
    assert.ok(!records.some((record) => /Rejected style|Someone else's style|silently added/.test(record.messages.at(-1).content)));
    assert.equal((await client.query("SELECT count(*)::int AS n FROM model_training_runs")).rows[0].n,before,"Export must not pretend a model training job was started.");
    console.log(JSON.stringify({readiness,founderExamples:examples.founder.length,approvedStyleReused:true,ownerIsolation:true,rejectedExcluded:true,exportExamples:records.length,trainingJobStarted:false}));
  } finally { await client.query("ROLLBACK"); client.release(); }
} finally { await pool.end(); }
