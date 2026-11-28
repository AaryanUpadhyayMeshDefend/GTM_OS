import test from "node:test";
import assert from "node:assert/strict";
import type {Pool} from "pg";
import {needsDraftReview} from "./review-edited-draft.js";
import {freezeRunContext} from "./run-context.js";
import {generateTurn} from "../skills/runtime.js";
import {createTrendSynthesizer} from "./trend-synthesizer.js";
import {EditorialOptionsSchema} from "./editorial.js";
import type {LinkedInPipelineState} from "./pipeline-state.js";
import type {invokeStructured} from "../llm.js";

test("review is bound to exact audited copy, including legacy unaudited rows",()=>{
  assert.equal(needsDraftReview({draft_text:"original",audit_details:{}},"original"),false);
  assert.equal(needsDraftReview({draft_text:"original",audit_details:{}},"new claim"),true);
  assert.equal(needsDraftReview({draft_text:"original",audited_text:"reviewed edit",audit_details:{}},"reviewed edit"),false);
  assert.equal(needsDraftReview({draft_text:"legacy"},"legacy"),true);
});

test("run freezes original handoff, full references and memory across phases",async()=>{
  let saved:any=null;let version=1;
  const query=async(sql:string,args:unknown[]=[])=>{
    if(sql.startsWith("SELECT context"))return {rows:saved?[{context:saved}]:[]};
    if(sql.startsWith("SELECT path"))return {rows:[{path:"references/story-bank.md",content:"filled: yes\nA real experience",version}]};
    if(sql.startsWith("SELECT messages"))return {rows:[{messages:[{role:"user",text:"Full original transcript "+"X".repeat(9000)}]}]};
    if(sql.startsWith("INSERT INTO linkedin_run_context"))saved=JSON.parse(args[2] as string);
    return {rows:[]};
  };
  const pool={query,connect:async()=>({query,release(){}})} as unknown as Pool;
  const posts=[{urn:"post-1",authorName:"Author",url:"https://www.linkedin.com/posts/test",rawText:"A".repeat(8000)}];
  const first=await freezeRunContext(pool,"run-1","owner",posts,"session-1");
  version=2;
  const resumed=await freezeRunContext(pool,"run-1","owner",[],"session-1");
  assert.deepEqual(first,resumed);assert.equal(resumed.documents[0].version,1);
  assert.equal(resumed.selectedSavedPosts[0].rawText.length,8000);assert.ok(resumed.handoff[0].text.length>9000);
});

test("invalid action batch cannot partially persist its response or earlier actions",async()=>{
  const writes:string[]=[];
  const pool={query:async(sql:string)=>{if(/^(UPDATE|INSERT)/.test(sql))writes.push(sql);return {rows:[]};},connect:async()=>{throw new Error("Must validate first");}} as unknown as Pool;
  const invoke=(async()=>({response:"Ready",writingBrief:null,readResources:[],actions:[{tool:"load_saved_posts",argsJson:"{}",reason:"Read"},{tool:"save_memory",argsJson:"invalid JSON",reason:"Save"}]})) as typeof invokeStructured;
  await assert.rejects(generateTurn(pool,{sessionId:"session",owner:"owner"},[{role:"user",text:"Capture an experience"}],"linkedin-interviewer",invoke));
  assert.deepEqual(writes,[]);
});

test("planner preserves full reference text and logs exactly its executable choices",async()=>{
  const previous=process.env.LINKEDIN_RETRIEVAL_MODE;process.env.LINKEDIN_RETRIEVAL_MODE="text";
  try{
    let logged:any;
    const post={urn:"post-1",authorName:"Author",url:"https://www.linkedin.com/posts/test",rawText:"A".repeat(8000)+"IMPORTANT ENDING"};
    const pool={query:async(sql:string,args:unknown[]=[])=>{if(sql.startsWith("UPDATE agent_execution_logs"))logged=JSON.parse(args[1] as string);return {rows:[]};}} as unknown as Pool;
    const invoke=(async(input:Parameters<typeof invokeStructured>[0])=>{
      const data=JSON.parse(input.messages.find(([role])=>role==="human")![1]);
      if(input.agentName==="EditorialPlanner"){
        assert.equal(data.research[0].rawText,post.rawText);
        return input.schema.parse({audience:"CISO",purpose:"Teach",central_message:"Test ownership",reader_takeaway:"Name the decision owner",angle_rationale:"Operating lesson",company_mention:"avoid",founder_angle:null,hook_formula_choices:[{formula_id:"F10",why_it_fits:"Challenge an assumption"},{formula_id:"F17",why_it_fits:"Compare two verified cases"}]});
      }
      return input.schema.parse({core_tension:"Recovery ownership",target_persona:"CISO",contrarian_angle:"Test the decision",source_urns:[post.urn],source_urls:[post.url]});
    }) as typeof invokeStructured;
    const input={runId:"run",ownerOid:"owner",sourceUrn:"",selectedSavedPosts:[post],userPrompt:"Discuss ownership",retryCount:0,webResearch:null,editorialOptions:EditorialOptionsSchema.parse({engagementGoal:"comments",webResearch:false})} as LinkedInPipelineState;
    const result=await createTrendSynthesizer(pool,{invokeStructured:invoke,embedTexts:async()=>[]})(input);
    assert.deepEqual(logged.hook_formula_choices,result.editorialBrief.hook_formula_choices);
    assert.equal(logged.hook_formula_choices.length,2);
  }finally{if(previous===undefined)delete process.env.LINKEDIN_RETRIEVAL_MODE;else process.env.LINKEDIN_RETRIEVAL_MODE=previous;}
});
